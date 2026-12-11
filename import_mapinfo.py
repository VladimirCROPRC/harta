"""Merge the cable and fiber geometries from the infra map into MapInfo."""

import argparse
import gzip
import json
import math
import re
from collections import Counter, defaultdict
from pathlib import Path

from shapely.geometry import mapping, shape
from shapely.ops import unary_union
from shapely.strtree import STRtree

from build_map import geometry_bounds, slug, union_bounds
from county_boundaries import line_parts, load_boundaries


COLORS = ("#52e0ff", "#f8c85a", "#ff7d8e", "#8ee58b", "#b795ff", "#ff9f5a",
          "#66b3ff", "#ef70d1", "#d7e66c", "#72e0c1", "#ffbdde")
OPTIX_LINES = {
    "xConnectAggregatedFiberLinks",
    "xConnectOptixCables",
    "xConnectOptixCableSegments",
    "xConnectOptixUndergroundSubsegments",
}


def is_cable(layer):
    if layer["group"] == "Optix":
        return layer["name"] in OPTIX_LINES
    name = layer["name"].casefold()
    return bool(re.search(r"fiber|cable|(?:^|_)fo(?:_|$)|client_?links|site_pop_links", name))


def color_for(layer, properties, default):
    if layer["group"] != "Optix":
        return default
    if layer["name"] == "xConnectOptixUndergroundSubsegments":
        return "#000000"
    if layer["name"] == "xConnectOptixCableSegments":
        name = str(properties.get("CableName", "")).upper()
        if "JU" in name:
            return "#1767dc"
        if "J" in name:
            return "#e1252e"
    return default


def read_features(source, layer):
    for part in layer.get("parts", [layer]):
        data = (source / part["file"]).read_bytes()
        if data.startswith(bytes((31, 139))):
            data = gzip.decompress(data)
        yield from json.loads(data)["features"]


def partition(geometry, ids, polygons, tree):
    candidates = sorted(tree.query(geometry))
    for index in candidates:
        if polygons[index].covers(geometry):
            yield ids[index], geometry
            return
    coverage = []
    length = 0
    for index in candidates:
        polygon = polygons[index]
        if not polygon.intersects(geometry):
            continue
        part = geometry.intersection(polygon)
        if part.length:
            coverage.append(polygon)
            length += part.length
            yield ids[index], part
    if not coverage:
        yield None, geometry
    elif length < geometry.length - 1e-10:
        remaining = geometry.difference(unary_union(coverage))
        if remaining.length:
            yield None, remaining


def geometry_object(geometry):
    parts = line_parts(geometry)
    if len(parts) == 1:
        return mapping(parts[0])
    return {"type": "MultiLineString", "coordinates": [list(part.coords) for part in parts]}


def write_parts(output, buckets, totals):
    parts = []
    for (county, x, y), items in sorted(buckets.items()):
        for start in range(0, len(items), 6000):
            batch = items[start:start + 6000]
            name = f"data/mapinfo-{county}-{x}-{y}-{start // 6000}.geojson.gz"
            body = {"type": "FeatureCollection", "features": [item for item, _ in batch]}
            payload = json.dumps(body, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
            (output / name).write_bytes(gzip.compress(payload, compresslevel=5, mtime=0))
            parts.append({"file": name, "countyId": county if county != "outside" else None,
                          "bounds": union_bounds([bounds for _, bounds in batch]), "features": len(batch)})
    return {"id": "mapinfo", "kind": "mapinfo", "name": "MapInfo", "features": totals["source lines"],
            "bounds": union_bounds([part["bounds"] for part in parts]), "parts": parts}


def main(source, output):
    layers = json.loads((source / "layers.json").read_bytes())["layers"]
    groups = sorted({layer["group"] for layer in layers})
    boundaries = load_boundaries(slug)
    ids, polygons = list(boundaries), list(boundaries.values())
    tree = STRtree(polygons)
    buckets = defaultdict(list)
    totals = Counter()
    for layer in layers:
        if not is_cable(layer):
            continue
        fallback = COLORS[groups.index(layer["group"]) % len(COLORS)]
        for feature in read_features(source, layer):
            original = feature.get("geometry")
            if not original or original["type"] not in {"LineString", "MultiLineString"}:
                continue
            geom = shape(original)
            if geom.is_empty or not geom.length:
                continue
            properties = (feature.get("properties") or {}).copy()
            properties["name"] = next((str(value) for key, value in properties.items()
                                       if key.casefold() in {"cablename", "sitelinkname", "linkname"}
                                       and value), layer["name"])
            properties["Layer MapInfo"] = layer["name"]
            properties["Grup MapInfo"] = layer["group"]
            color = color_for(layer, properties, fallback)
            totals["source lines"] += 1
            totals["color " + color] += 1
            for county, geography in partition(geom, ids, polygons, tree):
                geometry = geometry_object(geography)
                bounds = geometry_bounds(geometry)
                item = {"type": "Feature", "properties": properties, "geometry": geometry, "stroke": color}
                x = math.floor((bounds[0] + bounds[2]) * 2)
                y = math.floor((bounds[1] + bounds[3]) * 2)
                buckets[county or "outside", x, y].append((item, bounds))
                totals["fragments"] += 1
        print("Read", layer["group"], layer["name"], flush=True)
    (output / "data").mkdir(parents=True, exist_ok=True)
    manifest = output / "mapinfo.json"
    result = write_parts(output, buckets, totals)
    manifest.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(json.dumps(totals, sort_keys=True))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("infra_dist", type=Path)
    parser.add_argument("--output", type=Path, default=Path(__file__).parent / "dist")
    args = parser.parse_args()
    main(args.infra_dist, args.output)
