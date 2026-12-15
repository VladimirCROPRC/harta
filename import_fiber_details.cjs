const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const XLSX = require("./dist/vendor/xlsx/xlsx.full.min.js");

const source = process.argv[2];
if (!source) throw new Error("Usage: node import_fiber_details.cjs <Detalii fire.xlsx>");
const workbook = XLSX.read(fs.readFileSync(source));
const sheet = workbook.Sheets["Report Optix Owner Cable"];
if (!sheet) throw new Error("Missing worksheet: Report Optix Owner Cable");
const rows = XLSX.utils.sheet_to_json(sheet, {header: 1, defval: ""});
const headers = rows.shift();
const columns = ["Link Description", "CID", "Fiber Number", "Fiber Name", "Owner", "Owner Type", "User", "Log Date"]
  .map(name => headers.indexOf(name));
if (columns.some(index => index < 0)) throw new Error("Missing expected columns");

const details = Object.create(null);
let matchedRows = 0;
for (const row of rows) {
  const values = columns.map(index => String(row[index] ?? "").trim());
  const fiberName = values[3];
  const tokens = [...fiberName.matchAll(/\[([^\]]+)\]/g)].map(match => match[1].trim());
  const cableName = tokens.at(-1);
  if (!cableName) continue;
  const key = cableName.toLowerCase();
  (details[key] ??= []).push({
    link: values[0], cid: values[1], number: values[2], fiber: values[3],
    owner: values[4], ownerType: values[5], user: values[6], date: values[7]
  });
  matchedRows++;
}
const output = path.join(__dirname, "dist", "cable-details.json.gz");
fs.writeFileSync(output, zlib.gzipSync(JSON.stringify(details), {level: 6, mtime: 0}));
console.log({rows: rows.length, matchedRows, cableNames: Object.keys(details).length, bytes: fs.statSync(output).size});
