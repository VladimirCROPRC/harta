"""Build lookup indexes from the exported site and cable layers."""

import gzip
import json
from collections import defaultdict
from pathlib import Path


def build_lookup(root, manifest):
    sites, files = [], []
    cables = defaultdict(list)
    for group in manifest["groups"]:
        for layer in group["layers"]:
            is_site = layer["kind"] == "site"
            if not is_site and not layer["kind"].startswith("cable-"):
                continue
            for part in layer["parts"]:
                path = part["file"]
                data = json.loads(gzip.decompress((root / path).read_bytes()))
                if is_site:
                    sites.extend([f["properties"]["name"], *f["geometry"]["coordinates"],
                                  layer["id"], group["name"]] for f in data["features"])
                    continue
                index = len(files)
                files.append(path)
                keys = set()
                for f in data["features"]:
                    props = f["properties"]
                    name = props.get("CableName", "").strip().lower()
                    if name:
                        owner = props.get("Owner / Lessor", "").strip().lower()
                        keys.add(name + "\x1f" + owner)
                for key in sorted(keys):
                    cables[key].append(index)
    for name, data in [("sites-index", sites), ("cables-index", {"files": files, "cables": cables})]:
        encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        (root / f"{name}.json.gz").write_bytes(gzip.compress(encoded, compresslevel=5, mtime=0))
    print(f"Indexed {len(sites)} sites and {len(cables)} cable names/owners.")


if __name__ == "__main__":
    output = Path(__file__).parent / "dist"
    build_lookup(output, json.loads((output / "layers.json").read_bytes()))
