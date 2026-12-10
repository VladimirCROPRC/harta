const colors = {
  "cable-mobile": "#e32732", "cable-fix": "#1867df", "cable-iss": "#198b43",
  "cable-third-party": "#e9a23c", underground: "#ad63dc", site: "#1f83e0",
  pole: "#159e93", manhole: "#e86172", inflexion: "#788596", "radio-only": "#4969ec"
};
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

const activeLayers = new Map();
const visibleParts = new Map();
const pendingParts = new Map();
let refreshTimer, generation = 0, currentPopup = null;

function setPanelCollapsed(value) {
  panel.classList.toggle("collapsed", value);
  toggle.textContent = value ? "Layere" : "Închide";
  toggle.setAttribute("aria-expanded", String(!value));
}

setPanelCollapsed(mobile.matches);
mobile.addEventListener("change", () => setPanelCollapsed(mobile.matches));
toggle.addEventListener("click", () => setPanelCollapsed(!panel.classList.contains("collapsed")));

function popup(feature, layer) {
  const section = document.createElement("section");
  section.className = "feature-popup";
  const isPoint = feature.geometry.type === "Point";
  const pointName = value => String(value).replace(/^(?:SITE|PIL)-/i, "");
  const heading = document.createElement("h2");
  heading.textContent = isPoint ? pointName(feature.properties.name) : feature.properties.name;
  section.append(heading);
  const list = document.createElement("dl");
  list.className = "popup-properties";
  const fields = layer.kind.startsWith("cable-")
    ? cableFields
    : Object.keys(feature.properties).filter(key => key !== "name").map(key => [key, key]);
  for (const [key, title] of fields) {
    const value = feature.properties[key] ?? "—";
    const term = document.createElement("dt");
    const detail = document.createElement("dd");
    term.textContent = title;
    detail.textContent = isPoint && (key === "Unique identifier" || key === "PIL Name")
      ? pointName(value) : value;
    list.append(term, detail);
  }
  section.append(list);
  return section;
}

function layerView(data, layer) {
  const color = colors[layer.kind];
  const isCable = layer.kind.startsWith("cable-");
  return L.geoJSON(data, {
    style: feature => {
      if (feature.geometry.type === "Point") {
        return {color: "#13202b", weight: 1, fillColor: color, fillOpacity: .88};
      }
      const {properties} = feature;
      const placement = properties["Installation placement"] || properties["Installation type"] || "";
      const underground = layer.kind === "underground" || (isCable && /underground/i.test(placement));
      return {color, weight: 2.8, opacity: .9, dashArray: underground ? "7 6" : null};
    },
    pointToLayer: (_, latlng) => L.circleMarker(latlng, {radius: 4}),
    onEachFeature: (feature, leaf) => leaf.bindPopup(() => popup(feature, layer), {maxWidth: 400})
  });
}

function intersects(bounds, viewport) {
  return bounds && viewport.intersects(L.latLngBounds([bounds[1], bounds[0]], [bounds[3], bounds[2]]));
}

function readPart(file) {
  if (pendingParts.has(file)) return pendingParts.get(file);
  const result = (async () => {
    const response = await fetch(file);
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
  for (const layer of activeLayers.values()) {
    if (!intersects(layer.bounds, viewport)) continue;
    for (const part of layer.parts) {
      if (intersects(part.bounds, viewport)) wanted.set(part.file, layer);
    }
  }
  for (const [file, leaf] of visibleParts) {
    if (!wanted.has(file)) {
      leaf.remove();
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
        visibleParts.set(file, layerView(data, layer).addTo(map));
      } catch {
        failed = true;
      }
    }
  }
  await Promise.all(Array.from({length: Math.min(6, queue.length)}, load));
  if (run === generation) {
    status.textContent = failed ? "Unele date nu s-au încărcat. Mută harta pentru a reîncerca."
      : activeLayers.size ? "" : "Alege un județ sau activează Radio Only.";
  }
}

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  if (!currentPopup) refreshTimer = setTimeout(refreshParts, 90);
}

map.on("moveend", scheduleRefresh);
map.on("popupopen", ({popup}) => {currentPopup = popup; clearTimeout(refreshTimer);});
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

function layerRow(layer, onChange) {
  const label = document.createElement("label");
  label.className = "layer-row";
  label.style.setProperty("--layer-color", colors[layer.kind]);
  const input = document.createElement("input");
  input.type = "checkbox";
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

function selectLayer(layer, checked) {
  if (checked && layer.features) activeLayers.set(layer.id, layer);
  else activeLayers.delete(layer.id);
}

function countySection(county) {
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
      if (checked && !intersects(layer.bounds, map.getBounds())) zoomTo(county.bounds);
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
    zoomTo(county.bounds);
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

async function init() {
  try {
    const response = await fetch("layers.json");
    if (!response.ok) throw new Error("Lista layerelor nu este disponibilă.");
    const {groups, radio} = await response.json();
    const radioRow = layerRow(radio, checked => {selectLayer(radio, checked); scheduleRefresh();});
    document.getElementById("radio-layer").append(radioRow.label);
    const list = document.getElementById("county-list");
    const sections = groups.map(group => ({name: normalized(group.name), element: countySection(group)}));
    list.append(...sections.map(section => section.element));
    document.getElementById("county-search").addEventListener("input", event => {
      const query = normalized(event.target.value);
      for (const section of sections) section.element.hidden = !section.name.includes(query);
    });
    scheduleRefresh();
  } catch (error) {
    status.textContent = error.message || "Harta nu a putut fi inițializată.";
  }
}

init();
