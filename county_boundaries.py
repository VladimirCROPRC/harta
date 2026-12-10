"""Use the published ADM1 polygons to keep features inside their county."""

import gzip
import json
from pathlib import Path

from shapely import make_valid, prepare
from shapely.geometry import mapping, shape
from shapely.ops import unary_union
from shapely.strtree import STRtree


BOUNDARIES = Path(__file__).parent / "boundaries" / "rou-adm1.geojson.gz"


def load_boundaries(slug):
    collection = json.loads(gzip.decompress(BOUNDARIES.read_bytes()))
    boundaries = {}
    for feature in collection["features"]:
        polygon = shape(feature["geometry"])
        if not polygon.is_valid:
            polygon = make_valid(polygon)
        if polygon.geom_type == "GeometryCollection":
            polygon = unary_union([part for part in polygon.geoms
                                   if part.geom_type in {"Polygon", "MultiPolygon"}])
        prepare(polygon)
        boundaries[slug(feature["properties"]["shapeName"])] = polygon
    return boundaries


def line_parts(geometry):
    if geometry.is_empty:
        return []
    if geometry.geom_type == "LineString":
        return [geometry]
    if geometry.geom_type in {"MultiLineString", "GeometryCollection"}:
        return [part for item in geometry.geoms for part in line_parts(item)]
    return []


def clip_features(features, polygon, audit):
    clipped = []
    for feature in features:
        geometry = shape(feature["geometry"])
        if polygon.covers(geometry):
            clipped.append(feature)
            continue
        if geometry.geom_type == "Point" or not polygon.intersects(geometry):
            audit["outside county"] += 1
            continue
        inside = line_parts(polygon.intersection(geometry))
        if not inside:
            audit["outside county"] += 1
            continue
        if len(inside) == 1:
            clipped.append({**feature, "geometry": mapping(inside[0])})
        else:
            clipped.append({**feature, "geometry": {
                "type": "MultiLineString", "coordinates": [list(part.coords) for part in inside]
            }})
        audit["clipped county lines"] += 1
    return clipped


def tag_radio_counties(features, boundaries):
    names = list(boundaries)
    tree = STRtree(list(boundaries.values()))
    for feature in features:
        point = shape(feature["geometry"])
        feature["counties"] = [names[index] for index in tree.query(point, predicate="covered_by")]
