const fs = require("node:fs");
const path = require("node:path");
const {gzipSync, gunzipSync} = require("node:zlib");
const XLSX = require("./dist/vendor/xlsx/xlsx.full.min.js");

const source = process.argv[2];
if (!source) throw new Error("Usage: node import_optix_sites.cjs <Optix Sites.xlsx>");

const workbook = XLSX.read(fs.readFileSync(source));
const sheet = workbook.Sheets["Optix Sites"];
if (!sheet) throw new Error("Missing worksheet: Optix Sites");
const [headers, ...rows] = XLSX.utils.sheet_to_json(sheet, {header: 1});
const required = ["Site Name", "Latitude Decimal", "Longitude Decimal", "Description", "Address"];
const columns = required.map(name => headers.indexOf(name));
if (columns.includes(-1)) throw new Error("Missing columns: " + required.filter((_, i) => columns[i] < 0).join(", "));

const clean = value => String(value ?? "").trim();
const siteKey = value => clean(value).replace(/^(?:SITE|PIL)-/i, "").trim().toUpperCase();
const byName = new Map();
for (const row of rows) {
  const [name, lat, lon, description, address] = columns.map(col => clean(row[col]));
  const key = siteKey(name);
  if (!key || !lat || !lon || !Number.isFinite(+lat) || !Number.isFinite(+lon)) continue;
  const entries = byName.get(key) ?? [];
  entries.push({lat: Number(lat), lon: Number(lon), description, address});
  byName.set(key, entries);
}

const indexPath = path.join(__dirname, "dist", "sites-index.json.gz");
const index = JSON.parse(gunzipSync(fs.readFileSync(indexPath)));
const counts = {total: index.length, matched: 0, description: 0, address: 0};
const enriched = index.map(row => {
  const [name, lon, lat] = row;
  const base = row.slice(0, 5);
  // Require the same site name and proximity. Conflicting candidates stay blank.
  const nearby = (byName.get(siteKey(name)) ?? []).filter(entry =>
    Math.hypot(entry.lat - lat, entry.lon - lon) < 0.001);
  const match = nearby[0];
  if (!match || nearby.some(entry => entry.description !== match.description || entry.address !== match.address)) return base;
  counts.matched++;
  counts.description += Number(Boolean(match.description));
  counts.address += Number(Boolean(match.address));
  return [...base, match.description, match.address];
});
if (!counts.matched) throw new Error("No matching sites. The index was left intact.");
fs.writeFileSync(indexPath, gzipSync(JSON.stringify(enriched), {level: 5}));
console.log(counts);
