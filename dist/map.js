const colors = {
  "cable-mobile": "#e32732", "cable-fix": "#1867df", "cable-iss": "#198b43",
  "cable-third-party": "#e9a23c", underground: "#ad63dc", site: "#1f83e0",
  pole: "#159e93", manhole: "#e86172", "radio-only": "#4969ec"
};
const pointRadius = 4;
const mapInfoMinZoom = 10;
const cableFields = [
  ["CableName", "CableName"],
  ["Owner / Lessor", "Owner"],
  ["Cable length", "Lungime"],
  ["Optical fiber count", "Număr fire"],
  ["Installation type", "Installation type"],
  ["Installation placement", "Installation placement"]
];
const count = new Intl.NumberFormat("ro-RO");
const status = document.getElementById("map-status");
const panel = document.getElementById("panel");
const toggle = document.getElementById("panel-toggle");
const mobile = matchMedia("(max-width: 720px)");
const map = L.map("map", {zoomControl: false, renderer: L.canvas({tolerance: 7}), minZoom: 5}).setView([45.8, 24.9], 7);
L.control.zoom({position: "topright"}).addTo(map);
L.control.scale({imperial: false}).addTo(map);
const streets = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 20, maxNativeZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
}).addTo(map);
const satellite = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
  maxZoom: 20, attribution: "Imagery &copy; Esri"
});
L.control.layers({OpenStreetMap: streets, Satelit: satellite}).addTo(map);
map.attributionControl.addAttribution('Limite: <a href="https://www.geoboundaries.org/">geoBoundaries / World Bank</a>');

const activeLayers = new Map();
const countyBounds = new Map();
const layerInputs = new Map();
const visibleParts = new Map();
const pendingParts = new Map();
const popupOwners = new WeakMap();
let refreshTimer, generation = 0, currentPopup = null;
let cableIndex, siteIndex, cableDetails, cableHighlight, cableSelection = 0, locationPin;
let activeCounties = new Set();
let measuring = false, measurePoints = [], measureLayer = L.layerGroup().addTo(map);
const measureButton = document.getElementById("measure-distance");
const clearMeasurementButton = document.getElementById("clear-measurement");
const measureStatus = document.getElementById("measure-status");

function formatDistance(metres) {
  return metres >= 1000 ? `${(metres / 1000).toFixed(2)} km` : `${Math.round(metres)} m`;
}

function renderMeasurement() {
  measureLayer.clearLayers();
  if (!measurePoints.length) return;
  let total = 0;
  if (measurePoints.length > 1) L.polyline(measurePoints, {color: "#f8c85a", weight: 4, dashArray: "8 7"}).addTo(measureLayer);
  measurePoints.forEach((point, index) => {
    if (index) total += point.distanceTo(measurePoints[index - 1]);
    L.circleMarker(point, {radius: 6, color: "#07131a", weight: 2, fillColor: "#f8c85a", fillOpacity: 1})
      .bindTooltip(index ? formatDistance(total) : "Start", {permanent: true, direction: "top", offset: [0, -4], className: "measure-tooltip"})
      .addTo(measureLayer);
  });
  measureStatus.textContent = `Distanță totală: ${formatDistance(total)} · ${measurePoints.length} puncte`;
  measureStatus.hidden = false;
}

function setMeasuring(value) {
  measuring = value;
  measureButton.classList.toggle("active", value);
  measureButton.textContent = value ? "✓ Măsurare activă (oprește)" : "📏 Măsoară distanța";
  map.getContainer().style.cursor = value ? "crosshair" : "";
  if (value) {
    if (map._popup) map.closePopup();
    currentPopup = null;
    measurePoints = [];
    measureLayer.clearLayers();
    measureStatus.textContent = "Apasă succesiv pe hartă pentru a adăuga puncte.";
    measureStatus.hidden = false;
  } else if (measurePoints.length) {
    renderMeasurement();
  }
}

function addMeasurementPoint(latlng) {
  if (!measuring) return;
  measurePoints.push(latlng);
  renderMeasurement();
}

measureButton.addEventListener("click", () => setMeasuring(!measuring));
clearMeasurementButton.addEventListener("click", () => {
  measurePoints = [];
  measureLayer.clearLayers();
  measureStatus.textContent = "Măsurătoarea a fost ștearsă.";
  measureStatus.hidden = false;
});
map.on("click", event => {
  addMeasurementPoint(event.latlng);
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && measuring) setMeasuring(false);
});

function setPanelCollapsed(value) {
  panel.classList.toggle("collapsed", value);
  toggle.textContent = value ? "Layere" : "Închide";
  toggle.setAttribute("aria-expanded", String(!value));
}

setPanelCollapsed(mobile.matches);
mobile.addEventListener("change", () => setPanelCollapsed(mobile.matches));
toggle.addEventListener("click", () => setPanelCollapsed(!panel.classList.contains("collapsed")));

function siteName(value) {
  return String(value).replace(/^(?:SITE|PIL)-/i, "");
}

function siteColor(name) {
  const key = siteName(name).trim().toUpperCase();
  if (key.startsWith("JU")) return "#1867df";
  if (key.startsWith("J")) return "#e32732";
  if (key.startsWith("ON")) return "#8d44d2";
  return "#000000";
}

function infrastructurePointStyle(fillColor) {
  return {color: "#ffffff", weight: 1, fillColor, fillOpacity: .96};
}

function mapLinks(lat, lon) {
  const container = document.createElement("div");
  container.className = "popup-links";
  const coords = encodeURIComponent(`${lat},${lon}`);
  const links = [
    ["Google Maps", `https://www.google.com/maps/search/?api=1&query=${coords}`],
    ["Street View", `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${coords}`]
  ];
  for (const [label, url] of links) {
    const link = document.createElement("a");
    link.textContent = label;
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    container.append(link);
  }
  return container;
}

function popup(feature, layer) {
  const section = document.createElement("section");
  section.className = "feature-popup";
  const isPoint = feature.geometry.type === "Point";
  const heading = document.createElement("h2");
  heading.textContent = isPoint ? siteName(feature.properties.name) : feature.properties.name;
  section.append(heading);
  const list = document.createElement("dl");
  list.className = "popup-properties";
  const fields = layer.kind.startsWith("cable-")
    ? cableFields
    : Object.keys(feature.properties)
      .filter(key => key !== "name" && key.replace(/\s+/g, "").toLowerCase() !== "ancomdata")
      .map(key => [key, key]);
  for (const [key, title] of fields) {
    const value = feature.properties[key] ?? "—";
    const term = document.createElement("dt");
    const detail = document.createElement("dd");
    term.textContent = title;
    detail.textContent = isPoint && (key === "Unique identifier" || key === "PIL Name")
      ? siteName(value) : value;
    list.append(term, detail);
  }
  section.append(list);
  if (isPoint && layer.kind === "site") {
    const [lon, lat] = feature.geometry.coordinates;
    showSiteDetails(heading, feature.properties.name, lat, lon);
    section.append(mapLinks(lat, lon));
  }
  if (layer.kind.startsWith("cable-") && !isPoint) {
    showCableDetails(section, heading, feature.properties.CableName || feature.properties.name);
    const links = document.createElement("div");
    links.className = "popup-links";
    const fit = document.createElement("button");
    fit.type = "button";
    fit.textContent = "Încadrează traseul";
    fit.addEventListener("click", () => {
      if (cableHighlight?.getBounds().isValid()) {
        map.fitBounds(cableHighlight.getBounds(), {padding: [35, 40], maxZoom: 17});
      }
    });
    links.append(fit);
    section.append(links);
  }
  return section;
}

async function showCableDetails(section, heading, name) {
  try {
    cableDetails ??= readPart("cable-details.json.gz").catch(error => {cableDetails = null; throw error;});
    const data = await cableDetails;
    const rows = data[String(name || "").trim().toLowerCase()] || [];
    if (!rows.length) return;
    const title = document.createElement("h3");
    title.textContent = `Fire și legături (${count.format(rows.length)})`;
    const table = document.createElement("table");
    table.className = "cable-details-table";
    const header = document.createElement("tr");
    for (const label of ["Fir", "Nume fir", "Legătură", "Proprietar", "Tip", "Utilizator"]) {
      const cell = document.createElement("th");
      cell.textContent = label;
      header.append(cell);
    }
    table.append(header);
    for (const row of rows) {
      const line = document.createElement("tr");
      for (const value of [row.number, row.fiber, row.link, row.owner, row.ownerType, row.user]) {
        const cell = document.createElement("td");
        cell.textContent = value || "—";
        line.append(cell);
      }
      table.append(line);
    }
    const details = document.createElement("div");
    details.className = "cable-details";
    details.append(title, table);
    heading.after(details);
  } catch {
    // The cable popup remains usable if the optional details file cannot load.
  }
}

function layerView(data, layer) {
  const color = colors[layer.kind];
  const isCable = layer.kind.startsWith("cable-");
  if (layer.kind === "radio-only" && activeCounties.size) {
    data = {...data, features: data.features.filter(feature => feature.counties.some(id => activeCounties.has(id)))};
  }
  const view = L.geoJSON(null, {
    ...(layer.kind === "mapinfo" ? {smoothFactor: 0} : {}),
    style: feature => {
      if (feature.geometry.type === "Point") {
        if (["site", "pole", "manhole"].includes(layer.kind)) {
          return infrastructurePointStyle(layer.kind === "site" ? siteColor(feature.properties.name) : color);
        }
        return {color: "#13202b", weight: 1, fillColor: color, fillOpacity: .88};
      }
      const {properties} = feature;
      if (layer.kind === "mapinfo") return {color: feature.stroke, weight: 2.6, opacity: .92};
      const placement = properties["Installation placement"] || "";
      const installation = properties["Installation type"] || "";
      const underground = layer.kind === "underground"
        || (isCable && [placement, installation].some(value => /underground/i.test(value)));
      return {color, weight: 2.8, opacity: .9, dashArray: underground ? "7 6" : null};
    },
    pointToLayer: (_, latlng) => L.circleMarker(latlng, {radius: pointRadius}),
    onEachFeature: (feature, leaf) => {
      const isLine = feature.geometry.type === "LineString" || feature.geometry.type === "MultiLineString";
      // Measurement mode has priority over every feature interaction.
      leaf.on("click", event => {
        if (!measuring) return;
        L.DomEvent.stop(event.originalEvent);
        addMeasurementPoint(event.latlng);
      });
      // Leaflet Canvas gives the topmost matching path the click.
      if (isLine) leaf.on("add", () => leaf.bringToBack());
      if (isCable && isLine) {
        leaf.on("click", event => {
          if (measuring) return;
          pickCable(event.latlng, feature, layer);
        });
      } else {
        leaf.bindPopup(() => popup(feature, layer), {maxWidth: 400});
        popupOwners.set(leaf.getPopup(), view);
      }
    }
  });
  return view.addData(data);
}

function cableKey(feature) {
  const name = feature.properties.CableName?.trim().toLowerCase();
  const owner = feature.properties["Owner / Lessor"]?.trim().toLowerCase() || "";
  return name ? [name, owner].join(String.fromCharCode(31)) : null;
}

function isCountyCablePart(file) {
  const countyId = file.slice("data/".length).split("-cable-", 1)[0];
  return !activeCounties.size || activeCounties.has(countyId);
}

function cablesAt(latlng, feature, layer) {
  const tolerance = 9;
  const pixel = map.latLngToLayerPoint(latlng);
  const bounds = L.latLngBounds(
    map.layerPointToLatLng(pixel.subtract([tolerance, tolerance])),
    map.layerPointToLatLng(pixel.add([tolerance, tolerance]))
  );
  const fallback = {feature, layer, distance: 0};
  const matches = new Map();
  for (const {view, layer} of visibleParts.values()) {
    if (!layer.kind.startsWith("cable-") || !view.getBounds().intersects(bounds)) continue;
    view.eachLayer(leaf => {
      if (!leaf.closestLayerPoint || !leaf.getBounds().intersects(bounds)) return;
      const closest = leaf.closestLayerPoint(pixel);
      if (!closest || closest.distance > tolerance) return;
      const key = cableKey(leaf.feature) || leaf.feature;
      const existing = matches.get(key);
      if (!existing || closest.distance < existing.distance) {
        matches.set(key, {feature: leaf.feature, layer, distance: closest.distance});
      }
    });
  }
  const clicked = cableKey(feature) || feature;
  if (!matches.has(clicked)) matches.set(clicked, fallback);
  return [...matches.values()].sort((a, b) => a.distance - b.distance);
}

function openCable(latlng, {feature, layer}) {
  const detail = L.popup({maxWidth: 400}).setLatLng(latlng).setContent(popup(feature, layer));
  detail.on("remove", clearCableHighlight);
  detail.openOn(map);
  highlightCable(feature);
}

function pickCable(latlng, feature, layer) {
  const choices = cablesAt(latlng, feature, layer);
  if (choices.length === 1) {
    openCable(latlng, choices[0]);
    return;
  }
  const content = document.createElement("section");
  content.className = "feature-popup";
  const heading = document.createElement("h2");
  heading.textContent = "Alege cablul";
  const list = document.createElement("div");
  list.className = "cable-choices";
  for (const choice of choices) {
    const {properties} = choice.feature;
    const option = document.createElement("button");
    option.type = "button";
    const name = document.createElement("strong");
    name.textContent = properties.CableName || properties.name;
    const detail = document.createElement("span");
    const fibers = properties["Optical fiber count"];
    detail.textContent = fibers == null || fibers === "" ? "Număr de fire necunoscut" : `${fibers} fire`;
    option.append(name, detail);
    option.addEventListener("click", () => openCable(latlng, choice));
    list.append(option);
  }
  content.append(heading, list);
  L.popup({maxWidth: 400}).setLatLng(latlng).setContent(content).openOn(map);
}

function clearCableHighlight() {
  ++cableSelection;
  cableHighlight?.remove();
  cableHighlight = null;
}

async function highlightCable(feature) {
  clearCableHighlight();
  const run = cableSelection;
  const key = cableKey(feature);
  const seen = new Set([JSON.stringify(feature.geometry)]);
  cableHighlight = L.geoJSON(feature, {interactive: false, style: {color: "#ffe654", weight: 6, opacity: .94}}).addTo(map);
  if (!key) return;
  try {
    cableIndex ??= readPart("cables-index.json.gz").catch(error => {cableIndex = null; throw error;});
    const {files, cables} = await cableIndex;
    const parts = (cables[key] || []).filter(index => isCountyCablePart(files[index]));
    let next = 0;
    async function readSegments() {
      while (run === cableSelection && next < parts.length) {
        const data = await readPart(files[parts[next++]]);
        if (run !== cableSelection) return;
        for (const segment of data.features) {
          if (segment.geometry.type === "Point" || cableKey(segment) !== key) continue;
          const geometry = JSON.stringify(segment.geometry);
          if (seen.has(geometry)) continue;
          seen.add(geometry);
          cableHighlight.addData(segment);
        }
      }
    }
    await Promise.all(Array.from({length: Math.min(6, parts.length)}, readSegments));
  } catch {
    if (run === cableSelection) status.textContent = "O parte din traseu nu s-a putut încărca.";
  }
}

function intersects(bounds, viewport) {
  return bounds && viewport.intersects(L.latLngBounds([bounds[1], bounds[0]], [bounds[3], bounds[2]]));
}

function readPart(file) {
  if (pendingParts.has(file)) return pendingParts.get(file);
  const result = (async () => {
    const response = await fetch(`${file}?v=${file === "sites-index.json.gz" ? 15 : file === "cable-details.json.gz" ? 18 : file.startsWith("data/mapinfo-") ? 13 : 9}`);
    if (!response.ok) throw new Error("Un fișier de hartă nu a putut fi încărcat.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    const blob = new Blob([bytes]);
    const stream = bytes[0] === 31 && bytes[1] === 139
      ? blob.stream().pipeThrough(new DecompressionStream("gzip"))
      : blob.stream();
    return new Response(stream).json();
  })().finally(() => pendingParts.delete(file));
  pendingParts.set(file, result);
  return result;
}

async function refreshParts() {
  const run = ++generation;
  const viewport = map.getBounds().pad(.12);
  const wanted = new Map();
  let mapInfoZoomNeeded = false;
  for (const layer of activeLayers.values()) {
    if (layer.kind === "mapinfo" && map.getZoom() < mapInfoMinZoom) {
      mapInfoZoomNeeded = true;
      continue;
    }
    if (!intersects(layer.bounds, viewport)) continue;
    for (const part of layer.parts) {
      if (layer.kind === "mapinfo" && activeCounties.size && !activeCounties.has(part.countyId)) continue;
      if (intersects(part.bounds, viewport)) wanted.set(part.file, layer);
    }
  }
  const popupView = currentPopup && popupOwners.get(currentPopup);
  for (const [file, {view, layer}] of visibleParts) {
    // Keep the source of a bound popup until the popup closes.
    if (!wanted.has(file) && !(popupView === view && activeLayers.has(layer.id))) {
      view.remove();
      visibleParts.delete(file);
    }
  }
  const queue = [...wanted].filter(([file]) => !visibleParts.has(file));
  let next = 0, failed = false;
  if (queue.length) status.textContent = "Se încarcă layerele vizibile…";
  async function load() {
    while (run === generation && next < queue.length) {
      const [file, layer] = queue[next++];
      try {
        const data = await readPart(file);
        if (run !== generation) return;
        visibleParts.set(file, {view: layerView(data, layer).addTo(map), layer});
        cableHighlight?.bringToFront();
      } catch {
        failed = true;
      }
    }
  }
  await Promise.all(Array.from({length: Math.min(6, queue.length)}, load));
  if (run === generation) {
    status.textContent = failed ? "Unele date nu s-au încărcat. Mută harta pentru a reîncerca."
      : mapInfoZoomNeeded ? "Apropie harta pentru a vedea cablurile MapInfo."
      : activeLayers.size ? "" : "Alege un județ sau activează un layer comun.";
  }
}

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refreshParts, 90);
}

map.on("moveend", scheduleRefresh);
map.on("popupopen", ({popup}) => {
  if (measuring) {
    map.closePopup(popup);
    return;
  }
  currentPopup = popup;
});
map.on("popupclose", ({popup}) => {
  if (popup !== currentPopup) return;
  currentPopup = null;
  scheduleRefresh();
});

function zoomTo(bounds) {
  if (!bounds) return;
  if (mobile.matches) setPanelCollapsed(true);
  map.fitBounds([[bounds[1], bounds[0]], [bounds[3], bounds[2]]], {
    paddingTopLeft: mobile.matches ? [24, 55] : [370, 28],
    paddingBottomRight: [28, 28],
    maxZoom: 15
  });
}

function zoomToSelectedCounties() {
  const bounds = L.latLngBounds([]);
  for (const id of activeCounties) {
    const [west, south, east, north] = countyBounds.get(id);
    bounds.extend([[south, west], [north, east]]);
  }
  if (bounds.isValid()) zoomTo([bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()]);
}

function layerRow(layer, onChange) {
  const label = document.createElement("label");
  label.className = "layer-row";
  label.style.setProperty("--layer-color", colors[layer.kind]);
  const input = document.createElement("input");
  input.type = "checkbox";
  layerInputs.set(layer.id, input);
  input.disabled = !layer.features;
  input.addEventListener("change", () => onChange(input.checked));
  const swatch = document.createElement("span");
  swatch.className = "swatch";
  swatch.setAttribute("aria-hidden", "true");
  const name = document.createElement("span");
  name.textContent = layer.name;
  const total = document.createElement("span");
  total.className = "feature-count";
  total.textContent = count.format(layer.features);
  label.append(input, swatch, name, total);
  return {label, input};
}

function syncActiveCounties() {
  const next = new Set([...activeLayers.values()].map(layer => layer.countyId).filter(Boolean));
  if (next.size === activeCounties.size && [...next].every(id => activeCounties.has(id))) return;
  activeCounties = next;
  ++generation;
  map.closePopup();
  for (const [file, {view, layer}] of visibleParts) {
    if (layer.kind !== "radio-only" && (!layer.countyId || activeCounties.has(layer.countyId))) continue;
    view.remove();
    visibleParts.delete(file);
  }
}

function selectLayer(layer, checked) {
  if (checked && layer.features) activeLayers.set(layer.id, layer);
  else activeLayers.delete(layer.id);
  if (layer.countyId) syncActiveCounties();
}

function countySection(county) {
  countyBounds.set(county.id, county.bounds);
  const section = document.createElement("details");
  section.className = "county";
  const summary = document.createElement("summary");
  summary.append(county.name);
  const indicator = document.createElement("span");
  indicator.className = "county-count";
  indicator.textContent = `${county.layers.length} layere`;
  summary.append(indicator);
  const tools = document.createElement("div");
  tools.className = "county-tools";
  const show = document.createElement("button");
  show.type = "button";
  show.textContent = "Arată județul";
  const clear = document.createElement("button");
  clear.type = "button";
  clear.textContent = "Debifează toate";
  tools.append(show, clear);
  section.append(summary, tools);
  const rows = county.layers.map(layer => {
    const row = layerRow(layer, checked => {
      selectLayer(layer, checked);
      if (checked && !intersects(layer.bounds, map.getBounds())) zoomToSelectedCounties();
      scheduleRefresh();
    });
    section.append(row.label);
    return row;
  });
  show.addEventListener("click", () => {
    county.layers.forEach((layer, index) => {
      selectLayer(layer, true);
      rows[index].input.checked = Boolean(layer.features);
    });
    zoomToSelectedCounties();
    scheduleRefresh();
  });
  clear.addEventListener("click", () => {
    county.layers.forEach((layer, index) => {
      selectLayer(layer, false);
      rows[index].input.checked = false;
    });
    scheduleRefresh();
  });
  return section;
}

function normalized(value) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
}

function validCoordinates(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

function parseCoordinates(query) {
  const pair = query.trim().split(/\s*;\s*/);
  const text = pair.length === 2 ? pair.map(value => value.replace(",", ".")).join(" ") : query;
  const match = text.match(/^\s*([+-]?\d+(?:\.\d+)?)\s*[, ]\s*([+-]?\d+(?:\.\d+)?)\s*$/);
  if (!match) return null;
  const [lat, lon] = match.slice(1).map(Number);
  return validCoordinates(lat, lon) ? [lat, lon] : null;
}

function placePin(lat, lon, name, showLinks = false) {
  if (mobile.matches) setPanelCollapsed(true);
  map.closePopup();
  locationPin?.remove();
  map.setView([lat, lon], 16);
  const content = document.createElement("section");
  const title = document.createElement("strong");
  title.textContent = name;
  content.append(title);
  if (showLinks) {
    showSiteDetails(title, name, lat, lon);
    content.append(mapLinks(lat, lon));
  }
  const marker = showLinks
    ? L.circleMarker([lat, lon], {
        radius: 9,
        color: "#ffd400",
        weight: 3,
        fillColor: siteColor(name),
        fillOpacity: 1,
        bubblingMouseEvents: false
      })
    : L.marker([lat, lon], {title: name});
  locationPin = marker.addTo(map).bindPopup(content).openPopup();
  scheduleRefresh();
}

function readSiteIndex() {
  siteIndex ??= readPart("sites-index.json.gz").catch(error => {siteIndex = null; throw error;});
  return siteIndex;
}

function siteKey(name) {
  return siteName(String(name).trim()).trim().toUpperCase();
}

async function showSiteDetails(title, name, lat, lon) {
  try {
    const index = await readSiteIndex();
    const key = siteKey(name);
    const details = index.find(row => row[1] === lon && row[2] === lat && siteKey(row[0]) === key);
    if (!details?.[5] && !details?.[6]) return;
    const list = document.createElement("dl");
    list.className = "popup-properties optix-site-details";
    for (const [label, value] of [["Descriere", details[5]], ["Adresă", details[6]]]) {
      if (!value) continue;
      const term = document.createElement("dt");
      const detail = document.createElement("dd");
      term.textContent = label;
      detail.textContent = value;
      list.append(term, detail);
    }
    title.after(list);
  } catch {
    // The existing popup remains usable if the index cannot be loaded.
  }
}

function searchControls(groups) {
  const form = document.getElementById("map-search");
  const mode = document.getElementById("search-mode");
  const input = document.getElementById("map-query");
  const results = document.getElementById("search-results");
  const notice = document.getElementById("search-status");
  const locateButton = document.getElementById("my-location");
  const layers = new Map(groups.flatMap(group => group.layers.map(layer => [layer.id, layer])));
  const placeholders = {site: "Ex. JRDS_4748", address: "Ex. Piața Unirii, Alba Iulia", coordinates: "Ex. 44.4268, 26.1025"};
  const addressCache = new Map();
  let lastAddressRequest = 0;

  function showResults(matches, select) {
    results.replaceChildren();
    results.hidden = !matches.length;
    for (const match of matches) {
      const option = document.createElement("button");
      option.type = "button";
      option.textContent = match.label;
      option.addEventListener("click", () => {
        results.hidden = true;
        notice.textContent = "";
        select(match);
      });
      results.append(option);
    }
  }

  function showSite({lat, lon, name, layerId}) {
    const layer = layers.get(layerId);
    if (layer) {
      selectLayer(layer, true);
      layerInputs.get(layer.id).checked = true;
    }
    placePin(lat, lon, name, true);
  }

  mode.addEventListener("change", () => {
    input.placeholder = placeholders[mode.value];
    document.getElementById("address-attribution").hidden = mode.value !== "address";
    results.hidden = true;
    notice.textContent = "";
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const query = input.value.trim();
    const kind = mode.value;
    const submit = form.querySelector('button[type="submit"]');
    if (!query) return;
    results.hidden = true;
    notice.textContent = "Se caută…";
    submit.disabled = true;
    try {
      if (kind === "coordinates") {
        const coords = parseCoordinates(query);
        if (!coords) throw new Error("Introdu latitudinea și longitudinea, de exemplu 44.4268, 26.1025.");
        placePin(...coords, coords.join(", "));
        notice.textContent = "";
      } else if (kind === "site") {
        const index = await readSiteIndex();
        const normalizedQuery = normalized(siteName(query));
        const exact = [], partial = [], seen = new Set();
        for (const row of index) {
          const [original, lon, lat, layerId, county] = row;
          const name = siteName(original);
          const key = normalized(name);
          if (!key.includes(normalizedQuery)) continue;
          const identity = JSON.stringify([key, lon, lat, county]);
          if (seen.has(identity)) continue;
          seen.add(identity);
          if (key === normalizedQuery) exact.push({lat, lon, name, layerId, label: `${name} · ${county}`});
          else if (partial.length < 20) partial.push({lat, lon, name, layerId, label: `${name} · ${county}`});
        }
        if (exact.length === 1) {
          showSite(exact[0]);
          notice.textContent = "";
        } else {
          const matches = (exact.length ? exact : partial).slice(0, 20);
          showResults(matches, showSite);
          notice.textContent = matches.length ? "Alege un site din rezultate." : "Niciun site găsit.";
        }
      } else {
        const key = normalized(query);
        let matches = addressCache.get(key);
        if (!matches) {
          if (Date.now() - lastAddressRequest < 1000) throw new Error("Așteaptă o secundă înainte de o nouă căutare.");
          lastAddressRequest = Date.now();
          const url = new URL("https://photon.komoot.io/api/");
          url.search = new URLSearchParams({q: query, limit: 6, bbox: "19,42,31,49"});
          const response = await fetch(url);
          if (!response.ok) throw new Error("Serviciul de adrese nu este disponibil momentan.");
          const data = await response.json();
          matches = (data.features || []).flatMap(feature => {
            const [lon, lat] = feature.geometry.coordinates;
            if (!validCoordinates(lat, lon)) return [];
            const p = feature.properties;
            const street = [p.street, p.housenumber].filter(Boolean).join(" ");
            const label = [...new Set([p.name, street, p.city, p.county].filter(Boolean))].join(", ");
            return [{lat, lon, label: label || `${lat}, ${lon}`}];
          });
          addressCache.set(key, matches);
        }
        if (matches.length === 1) {
          const match = matches[0];
          placePin(match.lat, match.lon, match.label);
          notice.textContent = "";
        } else {
          showResults(matches, match => placePin(match.lat, match.lon, match.label));
          notice.textContent = matches.length ? "Alege o adresă din rezultate." : "Nicio adresă găsită.";
        }
      }
    } catch (error) {
      notice.textContent = error.message || "Căutarea nu a reușit.";
    } finally {
      submit.disabled = false;
    }
  });

  locateButton.addEventListener("click", () => {
    if (!navigator.geolocation) {
      status.textContent = "Browserul nu oferă acces la locație.";
      return;
    }
    locateButton.disabled = true;
    status.textContent = "Se determină locația…";
    navigator.geolocation.getCurrentPosition(({coords}) => {
      locateButton.disabled = false;
      placePin(coords.latitude, coords.longitude, "Locația mea");
    }, error => {
      locateButton.disabled = false;
      status.textContent = error.code === 1 ? "Permisiunea pentru locație a fost refuzată." : "Locația nu a putut fi determinată.";
      notice.textContent = status.textContent;
    }, {enableHighAccuracy: true, timeout: 12000, maximumAge: 60000});
  });
}

async function init() {
  try {
    const response = await fetch("layers.json?v=10");
    if (!response.ok) throw new Error("Lista layerelor nu este disponibilă.");
    const {groups, radio} = await response.json();
    const radioRow = layerRow(radio, checked => {selectLayer(radio, checked); scheduleRefresh();});
    document.getElementById("radio-layer").append(radioRow.label);
    loadMapInfoControl();
    const list = document.getElementById("county-list");
    list.append(...groups.map(countySection));
    searchControls(groups);
    siteExportControls();
    scheduleRefresh();
  } catch (error) {
    status.textContent = error.message || "Harta nu a putut fi inițializată.";
  }
}

async function loadMapInfoControl() {
  const control = document.getElementById("mapinfo-layer");
  try {
    const response = await fetch("mapinfo.json?v=13");
    if (!response.ok) throw new Error();
    const layer = await response.json();
    const row = layerRow(layer, checked => {selectLayer(layer, checked); scheduleRefresh();});
    control.append(row.label);
  } catch {
    control.textContent = "Layerul MapInfo nu a putut fi încărcat.";
  }
}

init();
