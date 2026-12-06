import { PARCELS, formatTRY, searchParcels } from "./data/parcels.js";
import { initAsistan } from "./asistan.js";

document.addEventListener("DOMContentLoaded", () => {
  initAsistan();

  const ilSel = document.getElementById("sel-il");
  const ilceSel = document.getElementById("sel-ilce");
  const mahSel = document.getElementById("sel-mahalle");
  const adaInput = document.getElementById("inp-ada");
  const parselInput = document.getElementById("inp-parsel");
  const findForm = document.getElementById("parcel-find-form");
  const topSearchForm = document.getElementById("top-search-form");
  const topSearchInput = document.getElementById("top-search-input");
  const panelBody = document.getElementById("panel-body");
  const panelTitle = document.getElementById("panel-title");
  const btnBackSearch = document.getElementById("btn-back-search");
  const toggleClickQuery = document.getElementById("toggle-click-query");
  const btn3D = document.getElementById("btn-3d");
  const btnBasemap = document.getElementById("btn-basemap");
  const btnZoomIn = document.getElementById("btn-zoom-in");
  const btnZoomOut = document.getElementById("btn-zoom-out");
  const btnLocate = document.getElementById("btn-locate");
  const pillLayers = document.getElementById("pill-layers");
  const layerDrawer = document.getElementById("layer-drawer");
  const pillHistory = document.getElementById("pill-history");

  let is3D = true;
  let isSatellite = true;
  let clickQueryEnabled = true;
  let currentParcel = PARCELS[0];
  const queriedIds = new Set([PARCELS[0].id]);

  // Populate İl dropdown
  const ills = [...new Set(PARCELS.map((p) => p.il))];
  ills.forEach((il) => {
    const opt = document.createElement("option");
    opt.value = il;
    opt.textContent = il;
    ilSel.appendChild(opt);
  });

  function populateIlce(il) {
    ilceSel.innerHTML = '<option value="">İlçe seçin</option>';
    mahSel.innerHTML = '<option value="">Mahalle seçin</option>';
    const ilceler = [...new Set(PARCELS.filter((p) => !il || p.il === il).map((p) => p.ilce))];
    ilceler.forEach((c) => {
      const opt = document.createElement("option");
      opt.value = c;
      opt.textContent = c;
      ilceSel.appendChild(opt);
    });
  }

  function populateMahalle(il, ilce) {
    mahSel.innerHTML = '<option value="">Mahalle seçin</option>';
    const mahs = [...new Set(PARCELS.filter((p) => (!il || p.il === il) && (!ilce || p.ilce === ilce)).map((p) => p.mahalle))];
    mahs.forEach((m) => {
      const opt = document.createElement("option");
      opt.value = m;
      opt.textContent = m;
      mahSel.appendChild(opt);
    });
  }

  populateIlce("");
  ilSel.addEventListener("change", () => populateIlce(ilSel.value));
  ilceSel.addEventListener("change", () => populateMahalle(ilSel.value, ilceSel.value));

  // Initialize MapLibre GL JS
  const map = new maplibregl.Map({
    container: "map",
    center: PARCELS[0].center,
    zoom: 16.2,
    pitch: 52,
    bearing: -18,
    style: {
      version: 8,
      sources: {
        esri: {
          type: "raster",
          tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
          tileSize: 256,
          attribution: "Esri World Imagery"
        },
        osm: {
          type: "raster",
          tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
          tileSize: 256,
          attribution: "© OpenStreetMap"
        }
      },
      layers: [
        { id: "layer-esri", type: "raster", source: "esri", layout: { visibility: "visible" } },
        { id: "layer-osm", type: "raster", source: "osm", layout: { visibility: "none" } }
      ]
    }
  });

  function buildGeoJSON() {
    return {
      type: "FeatureCollection",
      features: PARCELS.map((p) => ({
        type: "Feature",
        properties: { id: p.id, label: `${p.ada}/${p.parsel}` },
        geometry: { type: "Polygon", coordinates: [p.polygon] }
      }))
    };
  }

  map.on("load", () => {
    map.addSource("parcels", { type: "geojson", data: buildGeoJSON() });
    map.addLayer({
      id: "parcel-fill",
      type: "fill",
      source: "parcels",
      paint: {
        "fill-color": "#E31A1C",
        "fill-opacity": 0.42
      }
    });
    map.addLayer({
      id: "parcel-line",
      type: "line",
      source: "parcels",
      paint: {
        "line-color": "#FFEDA0",
        "line-width": 3
      }
    });

    map.on("click", "parcel-fill", (e) => {
      if (!clickQueryEnabled) return;
      const id = e.features?.[0]?.properties?.id;
      const found = PARCELS.find((p) => p.id === id);
      if (found) selectParcel(found);
    });

    map.on("mouseenter", "parcel-fill", () => {
      if (clickQueryEnabled) map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", "parcel-fill", () => {
      map.getCanvas().style.cursor = "";
    });

    // Check URL ?q=... or ?id=...
    const params = new URLSearchParams(window.location.search);
    const qParam = params.get("q");
    const idParam = params.get("id");
    if (idParam) {
      const p = PARCELS.find((x) => x.id === idParam);
      if (p) selectParcel(p);
    } else if (qParam) {
      topSearchInput.value = qParam;
      const matches = searchParcels(qParam);
      if (matches.length) selectParcel(matches[0]);
    } else {
      renderKarne(PARCELS[0]);
    }
  });

  function selectParcel(p) {
    currentParcel = p;
    queriedIds.add(p.id);
    map.flyTo({ center: p.center, zoom: 17, pitch: is3D ? 52 : 0, duration: 900 });
    renderKarne(p);
  }

  function renderKarne(p) {
    panelTitle.textContent = "Parsel Karnesi";
    btnBackSearch.style.display = "inline-flex";
    const maxTaban = Math.round(p.alanM2 * p.taks);
    const maxInsaat = Math.round(p.alanM2 * p.kaks);
    const riskClass = p.depremRiski.includes("Düşük") ? "risk-ok" : p.depremRiski.includes("Yüksek") ? "risk-high" : "risk-warn";

    panelBody.innerHTML = `
      <div class="karne-box">
        <div class="karne-head">
          <small>${p.il} / ${p.ilce} · ${p.mahalle}</small>
          <strong>Ada ${p.ada} / Parsel ${p.parsel} — ${p.alanM2.toLocaleString("tr-TR")} m²</strong>
        </div>
        <div class="karne-grid">
          <div class="karne-stat"><span>Nitelik</span><b>${p.nitelik}</b></div>
          <div class="karne-stat"><span>İmar Durumu</span><b>${p.imarDurumu}</b></div>
          <div class="karne-stat"><span>TAKS / KAKS</span><b>${p.taks} / ${p.kaks}</b></div>
          <div class="karne-stat"><span>Maks. İnşaat</span><b>${maxInsaat.toLocaleString("tr-TR")} m² (Taban ${maxTaban} m²)</b></div>
          <div class="karne-stat"><span>Tahmini Değer</span><b>${formatTRY(p.tasinmazDeger)}</b></div>
          <div class="karne-stat"><span>Bölge Emsal</span><b>${p.emsalBand}</b></div>
        </div>
        <div class="risk-badges">
          <span class="risk-badge ${riskClass}">Deprem: ${p.depremRiski}</span>
          <span class="risk-badge risk-ok">Fay Uzaklığı: ${p.fayMesafesiKm} km</span>
          <span class="risk-badge risk-ok">Yol Cephesi: ${p.yolCephesiM} m</span>
          <span class="risk-badge risk-ok">Eğim: %${p.egimYuzde}</span>
        </div>
        <p style="margin:0;font-size:12px;color:var(--ink-2)">${p.ozet}</p>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:4px;">
          <a href="drone.html?id=${encodeURIComponent(p.id)}" class="btn btn-accent btn-sm">Sanal Drone Videosu</a>
          <a href="fiyat-analizi.html?id=${encodeURIComponent(p.id)}" class="btn btn-primary btn-sm">Detaylı Fiyat Analizi</a>
        </div>
      </div>
    `;
  }

  btnBackSearch.addEventListener("click", () => {
    panelTitle.textContent = "Parseli bulun";
    btnBackSearch.style.display = "none";
    panelBody.style.display = "none";
    findForm.style.display = "block";
  });

  // Toggle between form and karne properly
  const origRenderKarne = renderKarne;
  renderKarne = (p) => {
    findForm.style.display = "none";
    panelBody.style.display = "block";
    origRenderKarne(p);
  };

  findForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const il = ilSel.value;
    const ilce = ilceSel.value;
    const mah = mahSel.value;
    const ada = adaInput.value.trim();
    const parsel = parselInput.value.trim();

    const match = PARCELS.find((p) =>
      (!il || p.il === il) &&
      (!ilce || p.ilce === ilce) &&
      (!mah || p.mahalle === mah) &&
      (!ada || p.ada === ada) &&
      (!parsel || p.parsel === parsel)
    ) || PARCELS[0];

    selectParcel(match);
  });

  topSearchForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const matches = searchParcels(topSearchInput.value);
    if (matches.length) selectParcel(matches[0]);
  });

  toggleClickQuery.addEventListener("change", () => {
    clickQueryEnabled = toggleClickQuery.checked;
  });

  btn3D.addEventListener("click", () => {
    is3D = !is3D;
    btn3D.classList.toggle("active-3d", is3D);
    btn3D.textContent = is3D ? "3B" : "2B";
    map.easeTo({ pitch: is3D ? 52 : 0, duration: 500 });
  });

  btnBasemap.addEventListener("click", () => {
    isSatellite = !isSatellite;
    map.setLayoutProperty("layer-esri", "visibility", isSatellite ? "visible" : "none");
    map.setLayoutProperty("layer-osm", "visibility", isSatellite ? "none" : "visible");
    btnBasemap.textContent = isSatellite ? "Uydu" : "Harita";
  });

  btnZoomIn.addEventListener("click", () => map.zoomIn());
  btnZoomOut.addEventListener("click", () => map.zoomOut());
  btnLocate.addEventListener("click", () => selectParcel(currentParcel));

  pillLayers.addEventListener("click", () => {
    const show = layerDrawer.style.display === "none";
    layerDrawer.style.display = show ? "grid" : "none";
    pillLayers.classList.toggle("active", show);
  });

  document.getElementById("chk-parcel-layer")?.addEventListener("change", (e) => {
    const vis = e.target.checked ? "visible" : "none";
    map.setLayoutProperty("parcel-fill", "visibility", vis);
    map.setLayoutProperty("parcel-line", "visibility", vis);
  });

  pillHistory.addEventListener("click", () => {
    findForm.style.display = "none";
    panelBody.style.display = "block";
    panelTitle.textContent = "Sorgulanan Parseller";
    btnBackSearch.style.display = "inline-flex";
    const list = [...queriedIds].map((id) => PARCELS.find((p) => p.id === id)).filter(Boolean);
    panelBody.innerHTML = list.map((p) => `
      <button type="button" class="btn btn-ghost" style="width:100%;justify-content:space-between;margin-bottom:6px;" data-pick="${p.id}">
        <span><b>${p.il} ${p.ilce}</b> ${p.ada}/${p.parsel}</span>
        <span>${p.alanM2} m²</span>
      </button>
    `).join("");
    panelBody.querySelectorAll("[data-pick]").forEach((b) => {
      b.addEventListener("click", () => {
        const p = PARCELS.find((x) => x.id === b.dataset.pick);
        if (p) selectParcel(p);
      });
    });
  });
});
