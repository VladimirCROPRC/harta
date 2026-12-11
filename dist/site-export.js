function siteExportControls() {
  const start = document.getElementById("site-export-start");
  const controls = document.getElementById("site-export-tools");
  const message = document.getElementById("site-export-status");
  const download = document.getElementById("site-export-download");
  const container = map.getContainer();
  let firstCorner, selection, drawing, restoreDoubleClickZoom;

  function stopDrawing() {
    if (!drawing) return;
    drawing = false;
    container.classList.remove("selecting-sites");
    if (restoreDoubleClickZoom) map.doubleClickZoom.enable();
  }

  function cancel() {
    stopDrawing();
    selection?.remove();
    selection = null;
    controls.hidden = true;
  }

  function begin() {
    cancel();
    map.closePopup();
    if (mobile.matches) setPanelCollapsed(true);
    firstCorner = null;
    drawing = true;
    restoreDoubleClickZoom = map.doubleClickZoom.enabled();
    map.doubleClickZoom.disable();
    container.classList.add("selecting-sites");
    download.disabled = true;
    controls.hidden = false;
    message.textContent = "Alege primul colț al zonei.";
  }

  function showSelection(corner) {
    const bounds = L.latLngBounds(firstCorner, corner);
    if (selection) selection.setBounds(bounds);
    else selection = L.rectangle(bounds, {color: "#73d6cd", weight: 2, interactive: false}).addTo(map);
  }

  start.addEventListener("click", begin);
  document.getElementById("site-export-cancel").addEventListener("click", cancel);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !controls.hidden) cancel();
  });

  map.on("mousemove", ({latlng}) => {
    if (drawing && firstCorner) showSelection(latlng);
  });

  map.on("click", ({latlng}) => {
    if (!drawing) return;
    if (!firstCorner) {
      firstCorner = latlng;
      message.textContent = "Alege colțul opus al zonei.";
      return;
    }
    if (firstCorner.lat === latlng.lat || firstCorner.lng === latlng.lng) return;
    showSelection(latlng);
    stopDrawing();
    download.disabled = false;
    message.textContent = "Zonă selectată.";
  });

  download.addEventListener("click", async () => {
    const selected = selection;
    download.disabled = true;
    message.textContent = "Se caută site-urile din zonă…";
    try {
      const index = await readSiteIndex();
      if (selection !== selected) return;
      const rows = selectedSiteRows(index, selected.getBounds());
      if (!rows.length) {
        message.textContent = "Zona nu conține site-uri al căror nume să respecte filtrul.";
        return;
      }
      const workbook = XLSX.utils.book_new();
      const sheet = XLSX.utils.aoa_to_sheet([["Nume site", "Latitudine", "Longitudine", "Descriere", "Adresă"], ...rows]);
      sheet["!cols"] = [{wch: 28}, {wch: 17}, {wch: 17}, {wch: 48}, {wch: 48}];
      XLSX.utils.book_append_sheet(workbook, sheet, "Site-uri");
      XLSX.writeFile(workbook, "site-uri-selectate.xlsx");
      message.textContent = count.format(rows.length) + " site-uri exportate.";
    } catch (error) {
      if (selection === selected) message.textContent = "Exportul a eșuat. Încearcă din nou.";
    } finally {
      if (selection === selected) download.disabled = false;
    }
  });
}

function selectedSiteRows(index, bounds) {
  const seen = new Set();
  const rows = [];
  for (const [original, lon, lat, , , description = "", address = ""] of index) {
    const name = siteName(original).trim();
    if (!name || /^J/i.test(name) || !bounds.contains([lat, lon])) continue;
    const identity = JSON.stringify([name.toUpperCase(), lat, lon]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    rows.push([name, lat, lon, description, address]);
  }
  return rows.sort((a, b) => a[0].localeCompare(b[0], "ro", {numeric: true}));
}
