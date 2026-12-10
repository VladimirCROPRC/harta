"""Convert the county exports into the static map's GeoJSON and layer index."""

import argparse
import gzip
import io
import json
import math
import posixpath
import re
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

from build_lookup import build_lookup
from county_boundaries import clip_features, load_boundaries, tag_radio_counties


XLSX = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
IGNORED = {"radio", "router", "errors", "erors", "error"}
SHEETS = {
    "poles": ("Stâlpi", "pole"),
    "manholes": ("Cămine", "manhole"),
    "inflexion points": ("Puncte de inflexiune", "inflexion"),
    "underground network": ("Rețea subterană", "underground"),
    "sites": ("Site-uri", "site"),
    "pil": ("Radio Only", "radio-only"),
    "sheet1": ("Stâlpi Adjud", "pole"),
}
CABLE_LAYERS = {
    "vodafone": ("Mobil", "cable-mobile"),
    "vodafone fixed": ("FIX", "cable-fix"),
    "vodafone_iss": ("ISS", "cable-iss"),
}
THIRD_PARTY = ("3th Party", "cable-third-party")
COUNTIES = {
    "Arges": "Argeș", "Bacau": "Bacău", "Bistrita-Nasaud": "Bistrița-Năsăud",
    "Botosani": "Botoșani", "Braila": "Brăila", "Brasov": "Brașov",
    "Bucuresti": "București", "Buzau": "Buzău", "Calarasi": "Călărași",
    "Caras-Severin": "Caraș-Severin", "Constanta": "Constanța",
    "Dambovita": "Dâmbovița", "Galati": "Galați", "Ialomita": "Ialomița",
    "Iasi": "Iași", "Maramures": "Maramureș", "Mehedinti": "Mehedinți",
    "Mures": "Mureș", "Neamt": "Neamț", "Salaj": "Sălaj",
    "Satu-Mare": "Satu Mare", "Timis": "Timiș", "Valcea": "Vâlcea",
}


def slug(value):
    letters = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", letters.casefold()).strip("-")


def cell_text(cell, strings):
    value = cell.findtext(XLSX + "v", "")
    if cell.get("t") == "s":
        return strings[int(value)].strip()
    if cell.get("t") == "inlineStr":
        return "".join(t.text or "" for t in cell.iter(XLSX + "t")).strip()
    return value.strip()


def read_sheet(archive, path, strings):
    with archive.open(path) as file:
        header = None
        for _, row in ET.iterparse(file, events=("end",)):
            if row.tag != XLSX + "row":
                continue
            values = {re.match(r"[A-Z]+", cell.get("r")).group(): cell_text(cell, strings) for cell in row}
            values = {key: value for key, value in values.items() if value}
            if header is None and values:
                header = values
            elif values:
                yield {header[key]: value for key, value in values.items() if key in header}
            row.clear()


def read_workbook(data):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        rels = {rel.get("Id"): rel.get("Target")
                for rel in ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))}
        strings = []
        if "xl/sharedStrings.xml" in archive.namelist():
            strings = ["".join(t.text or "" for t in entry.iter(XLSX + "t"))
                       for entry in ET.fromstring(archive.read("xl/sharedStrings.xml"))]
        root = ET.fromstring(archive.read("xl/workbook.xml"))
        for sheet in root.iter(XLSX + "sheet"):
            name = sheet.get("name").strip().casefold()
            if name in IGNORED:
                continue
            if name != "cables" and name not in SHEETS:
                raise ValueError(f"Foaie necunoscută: {name}")
            target = rels[sheet.get(REL + "id")]
            path = target.lstrip("/") if target.startswith("/") else posixpath.join("xl", target)
            yield name, list(read_sheet(archive, path, strings))


def point(row):
    try:
        lat = float((row.get("Latitude") or row["Latitude Decimal"]).replace(",", "."))
        lon = float((row.get("Longitude") or row["Longitude Decimal"]).replace(",", "."))
    except (ValueError, KeyError):
        return None
    if math.isfinite(lat) and math.isfinite(lon) and 42 <= lat <= 49 and 19 <= lon <= 31:
        return round(lon, 8), round(lat, 8)


def identifier(row):
    return row.get("Unique identifier") or row.get("PIL Name") or row.get("Pole ID") or ""


def feature(name, properties, geometry):
    return {"type": "Feature", "properties": {"name": name, **properties}, "geometry": geometry}


def geometry_bounds(geometry):
    kind, coords = geometry["type"], geometry["coordinates"]
    points = [coords] if kind == "Point" else coords if kind == "LineString" else [
        point for line in coords for point in line
    ]
    xs, ys = zip(*points)
    return min(xs), min(ys), max(xs), max(ys)


def union_bounds(bounds):
    if not bounds:
        return None
    west, south, east, north = zip(*bounds)
    return [min(west), min(south), max(east), max(north)]


def write_layer(output, layer_id, name, kind, features):
    tiles = defaultdict(list)
    for item in features:
        bounds = geometry_bounds(item["geometry"])
        key = math.floor((bounds[0] + bounds[2]) * 2), math.floor((bounds[1] + bounds[3]) * 2)
        tiles[key].append((item, bounds))
    parts = []
    for (x, y), items in sorted(tiles.items()):
        filename = f"data/{layer_id}-{x}-{y}.geojson.gz"
        content = {"type": "FeatureCollection", "features": [item for item, _ in items]}
        encoded = json.dumps(content, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
        (output / filename).write_bytes(gzip.compress(encoded, compresslevel=5, mtime=0))
        parts.append({"file": filename, "bounds": union_bounds([bounds for _, bounds in items]),
                      "features": len(items)})
    return {"id": layer_id, "name": name, "kind": kind, "features": len(features),
            "bounds": union_bounds([part["bounds"] for part in parts]), "parts": parts}


def trace_cable(points):
    runs, run = [], []
    for position in [*points, None]:
        if position is None:
            if len(set(run)) >= 2:
                runs.append(run)
            run = []
        elif not run or run[-1] != position:
            run.append(position)
    if len(runs) > 1:
        return {"type": "MultiLineString", "coordinates": runs}
    if runs:
        return {"type": "LineString", "coordinates": runs[0]}
    known = {position for position in points if position is not None}
    if len(known) == 1 and None not in points:
        return {"type": "Point", "coordinates": known.pop()}


def main(source, output):
    boundaries = load_boundaries(slug)
    books = {}
    with zipfile.ZipFile(source) as archive:
        for path in sorted(archive.namelist()):
            if Path(path).suffix.casefold() == ".xlsx" and not Path(path).name.startswith("~$"):
                name = Path(path).stem
                books[name] = dict(read_workbook(archive.read(path)))
                print("Citit", name, flush=True)
    if not books:
        raise ValueError("Arhiva nu conține fișiere .xlsx")

    all_coords = defaultdict(set)
    local_coords = defaultdict(lambda: defaultdict(set))
    pil = {}
    points_by_layer = {}
    audit = Counter()
    for book, sheets in books.items():
        county = "Vrancea" if book == "Adjud" else COUNTIES.get(book, book)
        for sheet, rows in sheets.items():
            if sheet in ("cables", "underground network"):
                continue
            features = []
            for row in rows:
                coords, name = point(row), identifier(row)
                if coords is None or not name:
                    audit[f"{sheet}: rânduri fără poziție"] += 1
                    continue
                item = feature(name, row, {"type": "Point", "coordinates": coords})
                if sheet == "pil":
                    key = (name.casefold(), coords)
                    if key in pil:
                        audit["PIL: duplicate reunite"] += 1
                    if key not in pil or (row.get("ANCOM Data") and not pil[key]["properties"].get("ANCOM Data")):
                        pil[key] = item
                    continue
                features.append(item)
                if sheet != "sheet1":
                    local_coords[book][name.casefold()].add(coords)
                    all_coords[name.casefold()].add(coords)
            if sheet != "pil":
                points_by_layer[county, sheet] = features

    def resolve(book, name):
        key = name.strip().casefold()
        local = local_coords[book].get(key, set())
        global_matches = all_coords.get(key, set())
        matches = local or global_matches
        return next(iter(matches)) if len(matches) == 1 else None

    (output / "data").mkdir(parents=True, exist_ok=True)
    groups = []
    for book, sheets in books.items():
        if book == "Adjud":
            continue
        county = COUNTIES.get(book, book)
        county_id = slug(county)
        polygon = boundaries[county_id]
        for sheet in ("cables", "underground network"):
            features = []
            for row in sheets.get(sheet, []):
                if sheet == "cables":
                    name = row.get("CableName") or row.get("Item code", "Cablu")
                    tokens = [token for token in row.get("Segment path", "").split("|") if token.strip()]
                else:
                    name = identifier(row)
                    tokens = re.split(r"-(?=(?:CAM|SITE|PI|STP|PIL)-)", name, maxsplit=1, flags=re.I)
                coords = [resolve(book, token) for token in tokens]
                geometry = trace_cable(coords)
                if geometry is None:
                    audit[f"{sheet}: rânduri fără geometrie"] += 1
                    continue
                details = row.copy()
                if None in coords:
                    details["Notă"] = "Traseu parțial. Puncte fără coordonate confirmate: " + ", ".join(
                        token for token, coordinate in zip(tokens, coords) if coordinate is None
                    )
                    audit[f"{sheet}: trasee parțiale"] += 1
                if geometry["type"] == "Point":
                    details["Notă"] = "Punctele traseului au aceleași coordonate."
                    audit[f"{sheet}: trasee reprezentate ca puncte"] += 1
                features.append(feature(name, details, geometry))
            points_by_layer[county, sheet] = features
        cable_features = points_by_layer[county, "cables"]
        cable_groups = {layer: [] for layer in [*CABLE_LAYERS.values(), THIRD_PARTY]}
        for item in cable_features:
            owner = item["properties"].get("Owner / Lessor", "").strip().casefold()
            cable_groups[CABLE_LAYERS.get(owner, THIRD_PARTY)].append(item)
        layers = [
            write_layer(output, f"{county_id}-{kind}", title, kind, clip_features(features, polygon, audit))
            for (title, kind), features in cable_groups.items()
        ]
        layers.extend(
            write_layer(output, f"{county_id}-{slug(sheet)}", *SHEETS[sheet],
                        clip_features(points_by_layer[county, sheet], polygon, audit))
            for sheet in ("underground network", "sites", "poles", "manholes", "inflexion points", "sheet1")
            if (county, sheet) in points_by_layer
        )
        for layer in layers:
            layer["countyId"] = county_id
        groups.append({"id": county_id, "name": county, "bounds": list(polygon.bounds), "layers": layers})
    groups.sort(key=lambda group: slug(group["name"]))
    radio_features = list(pil.values())
    tag_radio_counties(radio_features, boundaries)
    radio = write_layer(output, "radio-only", *SHEETS["pil"], radio_features)
    manifest = {"groups": groups, "radio": radio}
    (output / "layers.json").write_text(json.dumps(manifest, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    build_lookup(output, manifest)
    print(json.dumps({"workbooks": len(books), "groups": len(groups), "radio": radio["features"],
                      "features": radio["features"] + sum(layer["features"] for group in groups for layer in group["layers"]),
                      "audit": audit}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--output", type=Path, default=Path(__file__).parent / "dist")
    args = parser.parse_args()
    main(args.archive, args.output)
