import { PARCELS, formatTRY, searchParcels } from "./data/parcels.js";
import { TURKIYE_ILLER, AMASYA_ILCELER } from "./data/turkiye-81.js";
import { initAsistan } from "./asistan.js";

function haversineM([lon1, lat1], [lon2, lat2]) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function polygonAreaM2(pts) {
  if (pts.length < 3) return 0;
  const meanLat = pts.reduce((s, c) => s + c[1], 0) / pts.length;
  const mLat = 111320;
  const mLon = 111320 * Math.cos((meanLat * Math.PI) / 180);
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = [pts[i][0] * mLon, pts[i][1] * mLat];
    const [x2, y2] = [pts[(i + 1) % pts.length][0] * mLon, pts[(i + 1) % pts.length][1] * mLat];
    area += x1 * y2 - x2 * y1;
  }
  return Math.round(Math.abs(area) / 2);
}

document.addEventListener("DOMContentLoaded", () => {
  initAsistan();

  const toggle = document.querySelector("[data-drawer-open]");
  const drawer = document.getElementById("mobile-drawer");
  if (toggle && drawer) {
    toggle.addEventListener("click", () => drawer.classList.toggle("open"));
    drawer.addEventListener("click", (e) => {
      if (e.target === drawer) drawer.classList.remove("open");
    });
  }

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
  const btnScopeToggle = document.getElementById("btn-scope-toggle");
  const pillLayers = document.getElementById("pill-layers");
  const layerDrawer = document.getElementById("layer-drawer");
  const pillHistory = document.getElementById("pill-history");
  const pillMeasure = document.getElementById("pill-measure");
  const measureBox = document.getElementById("measure-box");
  const measureOutput = document.getElementById("measure-output");
  const btnMeasureClear = document.getElementById("btn-measure-clear");

  let is3D = true;
  let isSatellite = true;
  let isTurkeyScope = false;
  let clickQueryEnabled = true;
  let measureMode = false;
  let measurePoints = [];
  let currentParcel = PARCELS[0];
  const queriedIds = new Set([PARCELS[0].id]);

  TURKIYE_ILLER.forEach((il) => {
    const opt = document.createElement("option");
    opt.value = il.ad;
    opt.textContent = il.ad === "Amasya" ? "Amasya ★ (Öncelikli Vitrin)" : `${il.ad} (${il.ilceSayisi} ilçe)`;
    ilSel.appendChild(opt);
  });
  ilSel.value = "Amasya";

  function populateIlce(ilAd) {
    ilceSel.innerHTML = '<option value="">İlçe seçin</option>';
    mahSel.innerHTML = '<option value="">Mahalle seçin</option>';
    if (ilAd === "Amasya") {
      AMASYA_ILCELER.forEach((c) => {
        const opt = document.createElement("option");
        opt.value = c.ad;
        opt.textContent = c.ad;
        ilceSel.appendChild(opt);
      });
      return;
    }
    const foundIl = TURKIYE_ILLER.find((x) => x.ad === ilAd);
    const ilceler = foundIl ? foundIl.ornekIlceler : [...new Set(PARCELS.map((p) => p.ilce))];
    ilceler.forEach((c) => {
      const opt = document.createElement("option");
      opt.value = c;
      opt.textContent = c;
      ilceSel.appendChild(opt);
    });
  }

  function populateMahalle(ilAd, ilceAd) {
    mahSel.innerHTML = '<option value="">Mahalle seçin</option>';
    if (ilAd === "Amasya") {
      const dist = AMASYA_ILCELER.find((c) => c.ad === ilceAd);
      if (dist) {
        dist.mahalleler.forEach((m) => {
          const opt = document.createElement("option");
          opt.value = m;
          opt.textContent = m;
          mahSel.appendChild(opt);
        });
        return;
      }
    }
    const mahs = [...new Set(PARCELS.filter((p) => (!ilAd || p.il === ilAd) && (!ilceAd || p.ilce === ilceAd)).map((p) => p.mahalle))];
    mahs.forEach((m) => {
      const opt = document.createElement("option");
      opt.value = m;
      opt.textContent = m;
      mahSel.appendChild(opt);
    });
  }

  populateIlce("Amasya");
  ilSel.addEventListener("change", () => {
    populateIlce(ilSel.value);
    const ilObj = TURKIYE_ILLER.find((x) => x.ad === ilSel.value);
    if (ilObj) map.flyTo({ center: ilObj.center, zoom: ilObj.ad === "Amasya" ? 13 : 10.5, pitch: is3D ? 45 : 0 });
  });
  ilceSel.addEventListener("change", () => {
    populateMahalle(ilSel.value, ilceSel.value);
    const amDist = AMASYA_ILCELER.find((c) => c.ad === ilceSel.value);
    if (ilSel.value === "Amasya" && amDist) {
      map.flyTo({ center: amDist.center, zoom: 14.5, pitch: is3D ? 50 : 0 });
    }
  });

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

  function updateMeasureLayer() {
    const src = map.getSource("measure-src");
    if (!src) return;
    const features = [];
    if (measurePoints.length >= 2) {
      features.push({ type: "Feature", geometry: { type: "LineString", coordinates: measurePoints } });
    }
    if (measurePoints.length >= 3) {
      features.push({
        type: "Feature",
        geometry: { type: "Polygon", coordinates: [[...measurePoints, measurePoints[0]]] }
      });
    }
    src.setData({ type: "FeatureCollection", features });

    if (measurePoints.length < 2) {
      measureOutput.textContent = `${measurePoints.length} nokta seçildi. Mesafe için 2, alan için 3+ nokta tıklayın.`;
      return;
    }
    let dist = 0;
    for (let i = 0; i < measurePoints.length - 1; i++) {
      dist += haversineM(measurePoints[i], measurePoints[i + 1]);
    }
    const area = polygonAreaM2(measurePoints);
    measureOutput.innerHTML = `<b>Toplam Mesafe:</b> ${Math.round(dist).toLocaleString("tr-TR")} m` +
      (area > 0 ? ` · <b>Poligon Alanı:</b> ${area.toLocaleString("tr-TR")} m²` : "");
  }

  map.on("load", () => {
    map.addSource("parcels", { type: "geojson", data: buildGeoJSON() });
    map.addLayer({
      id: "parcel-fill",
      type: "fill",
      source: "parcels",
      paint: { "fill-color": "#E31A1C", "fill-opacity": 0.42 }
    });
    map.addLayer({
      id: "parcel-line",
      type: "line",
      source: "parcels",
      paint: { "line-color": "#FFEDA0", "line-width": 3 }
    });

    map.addSource("measure-src", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "measure-fill",
      type: "fill",
      source: "measure-src",
      paint: { "fill-color": "#F08A3C", "fill-opacity": 0.28 }
    });
    map.addLayer({
      id: "measure-line",
      type: "line",
      source: "measure-src",
      paint: { "line-color": "#FFEDA0", "line-width": 2.5, "line-dasharray": [2, 2] }
    });

    map.on("click", (e) => {
      if (measureMode) {
        measurePoints.push([e.lngLat.lng, e.lngLat.lat]);
        updateMeasureLayer();
      }
    });

    map.on("click", "parcel-fill", (e) => {
      if (measureMode || !clickQueryEnabled) return;
      const id = e.features?.[0]?.properties?.id;
      const found = PARCELS.find((p) => p.id === id);
      if (found) selectParcel(found);
    });

    map.on("mouseenter", "parcel-fill", () => {
      if (clickQueryEnabled && !measureMode) map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", "parcel-fill", () => {
      map.getCanvas().style.cursor = measureMode ? "crosshair" : "";
    });

    const params = new URLSearchParams(window.location.search);
    const qParam = params.get("q");
    const idParam = params.get("id");
    if (idParam) {
      const found = PARCELS.find((p) => p.id === idParam);
      if (found) selectParcel(found);
    } else if (qParam) {
      topSearchInput.value = qParam;
      const hits = searchParcels(qParam);
      if (hits.length) selectParcel(hits[0]);
      else {
        const ilHit = TURKIYE_ILLER.find((x) => x.ad.toLowerCase().includes(qParam.toLowerCase()));
        if (ilHit) map.flyTo({ center: ilHit.center, zoom: 11, pitch: is3D ? 45 : 0 });
      }
    }
  });

  async function selectParcel(p) {
    currentParcel = p;
    queriedIds.add(p.id);
    map.flyTo({ center: p.center, zoom: 16.5, pitch: is3D ? 52 : 0, bearing: -18, duration: 900 });

    let enriched = p;
    try {
      const res = await fetch(`/api/parsel/${encodeURIComponent(p.id)}`);
      if (res.ok) enriched = await res.json();
    } catch {}

    findForm.style.display = "none";
    panelBody.style.display = "block";
    btnBackSearch.style.display = "inline-flex";
    panelTitle.textContent = `${enriched.il} / ${enriched.ilce} · ${enriched.ada}/${enriched.parsel}`;

    const poiHtml = (enriched.cbs?.poi || enriched.poi || [])
      .map((item) => `<div style="display:flex;justify-content:space-between;font-size:12px;padding:4px 0;border-bottom:1px dashed var(--line);"><span>${item.tur}: <b>${item.ad}</b></span><span>${item.mesafeM} m</span></div>`)
      .join("");

    const elev = enriched.cbs?.elevation;
    const elevText = elev
      ? `${elev.ortalamaRakimM} m (${elev.rakimMinM}–${elev.rakimMaxM} m) · %${elev.egimYuzde} (${elev.egimSinifi})`
      : `${enriched.rakimM || 410} m · %${enriched.egimYuzde}`;

    panelBody.innerHTML = `
      <div style="font-size:12px;color:var(--ink-3);margin-bottom:8px;">${enriched.mahalle} Mah. · ${enriched.nitelik}</div>
      <div class="kpi-grid" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;">
        <div class="kpi-box" style="padding:10px;"><strong style="font-size:16px;">${enriched.alanM2.toLocaleString("tr-TR")} m²</strong><span>Tapu Alanı</span></div>
        <div class="kpi-box" style="padding:10px;"><strong style="font-size:16px;">${formatTRY(enriched.tasinmazDeger)}</strong><span>Tahmini Değer</span></div>
        <div class="kpi-box" style="padding:10px;"><strong style="font-size:15px;">TAKS ${enriched.taks} / KAKS ${enriched.kaks}</strong><span>${enriched.imarDurumu}</span></div>
        <div class="kpi-box" style="padding:10px;"><strong style="font-size:15px;">${enriched.depremRiski}</strong><span>Fay: ${enriched.fayMesafesiKm} km</span></div>
      </div>
      <div style="background:var(--paper);border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:10px;font-size:12px;">
        <strong style="display:block;color:var(--navy);margin-bottom:3px;">Rakım &amp; Eğim Profili</strong>
        <span>${elevText}</span>
      </div>
      ${poiHtml ? `<div style="background:var(--s1);border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:10px;"><strong style="display:block;font-size:12px;color:var(--navy);margin-bottom:4px;">Yakın Çevre (OSM POI)</strong>${poiHtml}</div>` : ""}
      ${enriched.kanun5403 ? `<div class="tag-warn" style="margin-bottom:10px;width:100%;justify-content:center;">5403 Toprak Koruma Kanunu Tabi Tarım Parseli</div>` : ""}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <a href="drone.html?id=${encodeURIComponent(enriched.id)}" class="btn btn-accent btn-sm">Drone Videosu</a>
        <a href="belge-merkezi.html?id=${encodeURIComponent(enriched.id)}" class="btn btn-primary btn-sm">Ekspertiz Karnesi</a>
        <a href="imar-durumu.html?id=${encodeURIComponent(enriched.id)}" class="btn btn-ghost btn-sm">İmar &amp; DOP</a>
        <a href="fiyat-analizi.html?id=${encodeURIComponent(enriched.id)}" class="btn btn-ghost btn-sm">IQR Analiz</a>
      </div>
    `;
  }

  btnBackSearch.addEventListener("click", () => {
    panelBody.style.display = "none";
    findForm.style.display = "block";
    btnBackSearch.style.display = "none";
    panelTitle.textContent = "Parseli bulun";
  });

  toggleClickQuery.addEventListener("change", () => {
    clickQueryEnabled = toggleClickQuery.checked;
  });

  findForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const il = ilSel.value;
    const ilce = ilceSel.value;
    const mah = mahSel.value;
    const ada = adaInput.value.trim();
    const parsel = parselInput.value.trim();
    const match = PARCELS.find(
      (p) =>
        (!il || p.il === il) &&
        (!ilce || p.ilce === ilce) &&
        (!mah || p.mahalle === mah) &&
        (!ada || p.ada === ada) &&
        (!parsel || p.parsel === parsel)
    );
    if (match) {
      selectParcel(match);
    } else {
      const ilObj = TURKIYE_ILLER.find((x) => x.ad === il);
      if (ilObj) map.flyTo({ center: ilObj.center, zoom: 12, pitch: is3D ? 45 : 0 });
    }
  });

  topSearchForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = topSearchInput.value.trim();
    const hits = searchParcels(q);
    if (hits.length) selectParcel(hits[0]);
    else {
      const ilHit = TURKIYE_ILLER.find((x) => x.ad.toLowerCase().includes(q.toLowerCase()));
      if (ilHit) map.flyTo({ center: ilHit.center, zoom: 11, pitch: is3D ? 45 : 0 });
    }
  });

  btnScopeToggle.addEventListener("click", () => {
    isTurkeyScope = !isTurkeyScope;
    if (isTurkeyScope) {
      btnScopeToggle.textContent = "Amasya Odak";
      map.flyTo({ center: [35.2433, 39.0], zoom: 5.4, pitch: 0, bearing: 0, duration: 900 });
    } else {
      btnScopeToggle.textContent = "Türkiye (81 İl)";
      map.flyTo({ center: PARCELS[0].center, zoom: 16.2, pitch: is3D ? 52 : 0, bearing: -18, duration: 900 });
    }
  });

  pillMeasure.addEventListener("click", () => {
    measureMode = !measureMode;
    pillMeasure.classList.toggle("active", measureMode);
    measureBox.style.display = measureMode ? "block" : "none";
    map.getCanvas().style.cursor = measureMode ? "crosshair" : "";
  });

  btnMeasureClear.addEventListener("click", () => {
    measurePoints = [];
    updateMeasureLayer();
  });

  pillLayers.addEventListener("click", () => {
    layerDrawer.style.display = layerDrawer.style.display === "none" ? "block" : "none";
  });

  document.getElementById("chk-parcel-layer")?.addEventListener("change", (e) => {
    const vis = e.target.checked ? "visible" : "none";
    if (map.getLayer("parcel-fill")) map.setLayoutProperty("parcel-fill", "visibility", vis);
    if (map.getLayer("parcel-line")) map.setLayoutProperty("parcel-line", "visibility", vis);
  });

  pillHistory.addEventListener("click", () => {
    findForm.style.display = "none";
    panelBody.style.display = "block";
    btnBackSearch.style.display = "inline-flex";
    panelTitle.textContent = "Sorgulanan Parseller";
    const items = PARCELS.filter((p) => queriedIds.has(p.id));
    panelBody.innerHTML = items
      .map(
        (p) => `<button type="button" class="btn btn-ghost btn-sm" data-pick="${p.id}" style="width:100%;justify-content:space-between;margin-bottom:6px;">
          <span>${p.il} / ${p.ilce} ${p.ada}/${p.parsel}</span><span>${p.alanM2} m² →</span>
        </button>`
      )
      .join("");
    panelBody.querySelectorAll("[data-pick]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = PARCELS.find((x) => x.id === btn.dataset.pick);
        if (found) selectParcel(found);
      });
    });
  });

  btnLocate.addEventListener("click", () => {
    map.flyTo({ center: currentParcel.center, zoom: 16.5, pitch: is3D ? 52 : 0 });
  });
  btnZoomIn.addEventListener("click", () => map.zoomIn());
  btnZoomOut.addEventListener("click", () => map.zoomOut());
  btn3D.addEventListener("click", () => {
    is3D = !is3D;
    btn3D.classList.toggle("active-3d", is3D);
    map.easeTo({ pitch: is3D ? 52 : 0, bearing: is3D ? -18 : 0 });
  });
  btnBasemap.addEventListener("click", () => {
    isSatellite = !isSatellite;
    btnBasemap.textContent = isSatellite ? "Uydu" : "OSM";
    map.setLayoutProperty("layer-esri", "visibility", isSatellite ? "visible" : "none");
    map.setLayoutProperty("layer-osm", "visibility", isSatellite ? "none" : "visible");
  });
});
