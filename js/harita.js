import { PARCELS, formatTRY, searchParcels } from "./data/parcels.js";
import { TURKIYE_ILLER, AMASYA_ILCELER } from "./data/turkiye-81.js";
import { initAsistan } from "./asistan.js";

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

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

function downloadTextFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function parcelToKml(p) {
  const ring = (p.polygon || []).map(([lon, lat]) => `${lon},${lat},0`).join(" ");
  const title = `${p.il} ${p.ilce} ${p.mahalle} ${p.ada}/${p.parsel}`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${esc(title)}</name>
    <Placemark>
      <name>${esc(title)}</name>
      <description>${esc(`${p.alanM2} m² · ${p.nitelik} · Saray Emlak Gayrimenkul (Yetki: 0500073)`)}</description>
      <Style><LineStyle><color>ff00daff</color><width>3</width></LineStyle><PolyStyle><color>661c1ae3</color></PolyStyle></Style>
      <Polygon><outerBoundaryIs><LinearRing><coordinates>${ring}</coordinates></LinearRing></outerBoundaryIs></Polygon>
    </Placemark>
  </Document>
</kml>`;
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
  const coordForm = document.getElementById("coord-find-form");
  const modeTabs = document.getElementById("search-mode-tabs");
  const topSearchForm = document.getElementById("top-search-form");
  const topSearchInput = document.getElementById("top-search-input");
  const panelBody = document.getElementById("panel-body");
  const panelTitle = document.getElementById("panel-title");
  const btnBackSearch = document.getElementById("btn-back-search");
  const statusEl = document.getElementById("query-status");
  const toggleClickQuery = document.getElementById("toggle-click-query");
  const btn3D = document.getElementById("btn-3d");
  const btnBasemap = document.getElementById("btn-basemap");
  const btnZoomIn = document.getElementById("btn-zoom-in");
  const btnZoomOut = document.getElementById("btn-zoom-out");
  const btnLocate = document.getElementById("btn-locate");
  const btnGps = document.getElementById("btn-gps");
  const btnScopeToggle = document.getElementById("btn-scope-toggle");
  const pillLayers = document.getElementById("pill-layers");
  const layerDrawer = document.getElementById("layer-drawer");
  const pillHistory = document.getElementById("pill-history");
  const pillMeasure = document.getElementById("pill-measure");
  const measureBox = document.getElementById("measure-box");
  const measureOutput = document.getElementById("measure-output");
  const btnMeasureClear = document.getElementById("btn-measure-clear");

  let is3D = true;
  let basemapIndex = 0; // 0: Uydu, 1: Hibrit, 2: Harita, 3: Gece
  const basemapLabels = ["Uydu", "Hibrit", "Harita", "Gece"];
  let activeSearchMode = "admin";
  let isTurkeyScope = false;
  let clickQueryEnabled = true;
  let measureMode = false;
  let measurePoints = [];
  let tkgmLiveMode = false;
  let currentParcel = PARCELS[0];
  const queriedMap = new Map([[PARCELS[0].id, PARCELS[0]]]);

  function setStatus(msg, tone = "info") {
    if (!statusEl) return;
    if (!msg) {
      statusEl.style.display = "none";
      return;
    }
    const tones = {
      info: { bg: "var(--info-bg)", fg: "var(--info)" },
      ok: { bg: "var(--ok-bg)", fg: "var(--ok)" },
      warn: { bg: "var(--warn-bg)", fg: "var(--warn)" },
      risk: { bg: "var(--risk-bg)", fg: "var(--risk)" }
    };
    const t = tones[tone] || tones.info;
    statusEl.style.background = t.bg;
    statusEl.style.color = t.fg;
    statusEl.textContent = msg;
    statusEl.style.display = "block";
  }

  function showSearchForms(show) {
    if (!show) {
      findForm.style.display = "none";
      coordForm.style.display = "none";
      modeTabs.style.display = "none";
      return;
    }
    modeTabs.style.display = "flex";
    findForm.style.display = activeSearchMode === "admin" ? "block" : "none";
    coordForm.style.display = activeSearchMode === "coord" ? "block" : "none";
  }

  modeTabs?.querySelectorAll("[data-smode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      modeTabs.querySelectorAll("[data-smode]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeSearchMode = btn.dataset.smode;
      showSearchForms(true);
    });
  });

  async function loadIller() {
    ilSel.innerHTML = '<option value="">İl seçin</option>';
    try {
      const res = await fetch("/api/tkgm/iller");
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.iller) && data.iller.length) {
          tkgmLiveMode = true;
          let amasyaId = "";
          data.iller.forEach((il) => {
            const opt = document.createElement("option");
            opt.value = il.id;
            opt.dataset.name = il.ad;
            opt.textContent = il.ad === "Amasya" ? "Amasya ★ (Canlı TKGM)" : il.ad;
            if (il.ad === "Amasya") amasyaId = il.id;
            ilSel.appendChild(opt);
          });
          if (amasyaId) {
            ilSel.value = amasyaId;
            await loadIlceler(amasyaId);
          }
          return;
        }
      }
    } catch {
      // fallback below
    }

    tkgmLiveMode = false;
    TURKIYE_ILLER.forEach((il) => {
      const opt = document.createElement("option");
      opt.value = il.ad;
      opt.dataset.name = il.ad;
      opt.textContent = il.ad === "Amasya" ? "Amasya ★ (Öncelikli Vitrin)" : `${il.ad} (${il.ilceSayisi} ilçe)`;
      ilSel.appendChild(opt);
    });
    ilSel.value = "Amasya";
    loadIlceler("Amasya");
  }

  async function loadIlceler(ilVal) {
    ilceSel.innerHTML = '<option value="">İlçe yükleniyor...</option>';
    mahSel.innerHTML = '<option value="">—</option>';
    if (!ilVal) {
      ilceSel.innerHTML = '<option value="">—</option>';
      return;
    }

    if (tkgmLiveMode) {
      try {
        const res = await fetch(`/api/tkgm/ilceler?ilId=${encodeURIComponent(ilVal)}`);
        if (res.ok) {
          const data = await res.json();
          ilceSel.innerHTML = '<option value="">İlçe seçin</option>';
          (data.ilceler || []).forEach((c) => {
            const opt = document.createElement("option");
            opt.value = c.id;
            opt.dataset.name = c.ad;
            opt.textContent = c.ad;
            ilceSel.appendChild(opt);
          });
          return;
        }
      } catch {}
    }

    ilceSel.innerHTML = '<option value="">İlçe seçin</option>';
    const ilName = ilSel.selectedOptions[0]?.dataset?.name || ilVal;
    const list = ilName === "Amasya" ? AMASYA_ILCELER.map((x) => x.ad) : (TURKIYE_ILLER.find((x) => x.ad === ilName)?.ornekIlceler || []);
    list.forEach((ad) => {
      const opt = document.createElement("option");
      opt.value = ad;
      opt.dataset.name = ad;
      opt.textContent = ad;
      ilceSel.appendChild(opt);
    });
  }

  async function loadMahalleler(ilceVal) {
    mahSel.innerHTML = '<option value="">Mahalle yükleniyor...</option>';
    if (!ilceVal) {
      mahSel.innerHTML = '<option value="">—</option>';
      return;
    }

    if (tkgmLiveMode) {
      try {
        const res = await fetch(`/api/tkgm/mahalleler?ilceId=${encodeURIComponent(ilceVal)}`);
        if (res.ok) {
          const data = await res.json();
          mahSel.innerHTML = '<option value="">Mahalle / köy seçin</option>';
          (data.mahalleler || []).forEach((m) => {
            const opt = document.createElement("option");
            opt.value = m.id;
            opt.dataset.name = m.ad;
            opt.textContent = m.ad;
            mahSel.appendChild(opt);
          });
          return;
        }
      } catch {}
    }

    mahSel.innerHTML = '<option value="">Mahalle seçin</option>';
    const ilceName = ilceSel.selectedOptions[0]?.dataset?.name || ilceVal;
    const dist = AMASYA_ILCELER.find((c) => c.ad === ilceName);
    const list = dist ? dist.mahalleler : [...new Set(PARCELS.filter((p) => p.ilce === ilceName).map((p) => p.mahalle))];
    list.forEach((m) => {
      const opt = document.createElement("option");
      opt.value = m;
      opt.dataset.name = m;
      opt.textContent = m;
      mahSel.appendChild(opt);
    });
  }

  ilSel.addEventListener("change", async () => {
    const ilName = ilSel.selectedOptions[0]?.dataset?.name || "";
    const ilObj = TURKIYE_ILLER.find((x) => x.ad.toLowerCase() === ilName.toLowerCase());
    if (ilObj) map.flyTo({ center: ilObj.center, zoom: ilObj.ad === "Amasya" ? 13 : 10.5, pitch: is3D ? 45 : 0 });
    await loadIlceler(ilSel.value);
  });

  ilceSel.addEventListener("change", async () => {
    const ilceName = ilceSel.selectedOptions[0]?.dataset?.name || "";
    const amDist = AMASYA_ILCELER.find((c) => c.ad.toLowerCase() === ilceName.toLowerCase());
    if (amDist) map.flyTo({ center: amDist.center, zoom: 14.5, pitch: is3D ? 50 : 0 });
    await loadMahalleler(ilceSel.value);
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
          maxzoom: 17,
          attribution: "Esri World Imagery"
        },
        labels: {
          type: "raster",
          tiles: ["https://basemaps.cartocdn.com/light_only_labels/{z}/{x}/{y}.png"],
          tileSize: 256
        },
        light: {
          type: "raster",
          tiles: ["https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png"],
          tileSize: 256,
          attribution: "© CARTO / OpenStreetMap"
        },
        dark: {
          type: "raster",
          tiles: ["https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png"],
          tileSize: 256,
          attribution: "© CARTO Dark"
        }
      },
      layers: [
        { id: "layer-esri", type: "raster", source: "esri", layout: { visibility: "visible" } },
        { id: "layer-light", type: "raster", source: "light", layout: { visibility: "none" } },
        { id: "layer-dark", type: "raster", source: "dark", layout: { visibility: "none" } },
        { id: "layer-labels", type: "raster", source: "labels", layout: { visibility: "none" } }
      ]
    }
  });

  function applyBasemap(idx) {
    basemapIndex = idx % 4;
    btnBasemap.textContent = basemapLabels[basemapIndex];
    map.setLayoutProperty("layer-esri", "visibility", basemapIndex === 0 || basemapIndex === 1 ? "visible" : "none");
    map.setLayoutProperty("layer-labels", "visibility", basemapIndex === 1 ? "visible" : "none");
    map.setLayoutProperty("layer-light", "visibility", basemapIndex === 2 ? "visible" : "none");
    map.setLayoutProperty("layer-dark", "visibility", basemapIndex === 3 ? "visible" : "none");
  }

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

  function highlightLiveParcel(p) {
    const src = map.getSource("live-parcel");
    if (!src || !p?.polygon?.length) return;
    src.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { label: `${p.ada}/${p.parsel}` },
          geometry: { type: "Polygon", coordinates: [p.polygon] }
        }
      ]
    });
    if (p.bbox && p.bbox.length === 4) {
      map.fitBounds([[p.bbox[0], p.bbox[1]], [p.bbox[2], p.bbox[3]]], {
        padding: { top: 80, bottom: 80, left: 420, right: 80 },
        maxZoom: 17,
        pitch: is3D ? 50 : 0,
        duration: 900
      });
    } else if (p.center) {
      map.flyTo({ center: p.center, zoom: 17, pitch: is3D ? 52 : 0, bearing: -18, duration: 900 });
    }
  }

  function updateMeasureLayer() {
    const src = map.getSource("measure-src");
    if (!src) return;
    const features = [];
    if (measurePoints.length >= 2) features.push({ type: "Feature", geometry: { type: "LineString", coordinates: measurePoints } });
    if (measurePoints.length >= 3) features.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [[...measurePoints, measurePoints[0]]] } });
    src.setData({ type: "FeatureCollection", features });

    if (measurePoints.length < 2) {
      measureOutput.textContent = `${measurePoints.length} nokta seçildi. Mesafe için 2, alan için 3+ nokta tıklayın.`;
      return;
    }
    let dist = 0;
    for (let i = 0; i < measurePoints.length - 1; i++) dist += haversineM(measurePoints[i], measurePoints[i + 1]);
    const area = polygonAreaM2(measurePoints);
    const donum = (area / 1000).toFixed(2);
    measureOutput.innerHTML = `<b>Mesafe:</b> ${Math.round(dist).toLocaleString("tr-TR")} m` +
      (area > 0 ? ` · <b>Alan:</b> ${area.toLocaleString("tr-TR")} m² (${donum} dönüm)` : "");
  }

  function renderParcelKarne(enriched) {
    currentParcel = enriched;
    queriedMap.set(enriched.id, enriched);
    highlightLiveParcel(enriched);

    if (enriched.center?.length === 2) {
      const nextUrl = `${window.location.pathname}?lat=${enriched.center[1].toFixed(6)}&lon=${enriched.center[0].toFixed(6)}`;
      window.history.replaceState({}, "", nextUrl);
    }

    showSearchForms(false);
    panelBody.style.display = "block";
    btnBackSearch.style.display = "inline-flex";
    panelTitle.textContent = `${enriched.il} / ${enriched.ilce} · ${enriched.ada}/${enriched.parsel}`;

    const poiHtml = (enriched.cbs?.poi || enriched.poi || [])
      .map((item) => `<div style="display:flex;justify-content:space-between;font-size:12px;padding:4px 0;border-bottom:1px dashed var(--line);"><span>${esc(item.tur)}: <b>${esc(item.ad)}</b></span><span>${esc(item.mesafeM)} m</span></div>`)
      .join("");

    const elev = enriched.cbs?.elevation;
    const elevText = elev
      ? `${elev.ortalamaRakimM} m (${elev.rakimMinM}–${elev.rakimMaxM} m) · %${elev.egimYuzde} (${esc(elev.egimSinifi)})`
      : `${enriched.rakimM || 410} m · %${enriched.egimYuzde || 3}`;

    const sourceBadge = enriched.isLiveTkgm
      ? `<span style="display:inline-block;background:var(--ok-bg);color:var(--ok);font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;margin-bottom:6px;">● TKGM MEGSİS Canlı</span>`
      : `<span style="display:inline-block;background:var(--info-bg);color:var(--info);font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;margin-bottom:6px;">● Vitrin Parseli</span>`;

    const skor = Number(enriched.yatirimSkoru || enriched.keos?.yatirimSkoru || 78);
    const keosUrl = enriched.keos?.keosUrl || enriched.keosUrl || "https://keos.amasya.bel.tr/imardurumu/";
    const alan = Number(enriched.alanM2 || 0);
    const donum = (alan / 1000).toFixed(2);
    const gmapsUrl = `https://www.google.com/maps?q=${enriched.center[1]},${enriched.center[0]}`;

    panelBody.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
        ${sourceBadge}
        <span style="font-size:11px;font-weight:800;color:var(--navy);">Yatırım Skoru: ${skor}/100</span>
      </div>
      <div style="height:6px;background:var(--s2);border-radius:99px;overflow:hidden;margin-bottom:8px;">
        <div style="height:100%;width:${skor}%;background:linear-gradient(90deg,#F08A3C,#11795F);"></div>
      </div>
      <div style="font-size:12px;color:var(--ink-3);margin-bottom:8px;">${esc(enriched.mahalle)} Mah. · ${esc(enriched.nitelik)}${enriched.pafta ? ` · Pafta: ${esc(enriched.pafta)}` : ""}</div>

      <div class="kpi-grid" style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px;">
        <div class="kpi-box" style="padding:10px;"><strong style="font-size:15px;">${alan.toLocaleString("tr-TR")} m²</strong><span>${donum} Dönüm</span></div>
        <div class="kpi-box" style="padding:10px;"><strong style="font-size:15px;">${formatTRY(enriched.tasinmazDeger || 0)}</strong><span>Tahmini Değer</span></div>
      </div>

      <div style="background:var(--paper);border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:10px;font-size:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <strong style="color:var(--navy);">KEOS İmar Simülasyonu</strong>
          <a href="${esc(keosUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--hot-yazi);font-weight:700;">KEOS ↗</a>
        </div>
        <div style="margin-bottom:6px;color:var(--ink-2);">${esc(enriched.imarDurumu)}</div>
        <label style="display:flex;justify-content:space-between;"><span>TAKS</span><b id="sim-taks-val">${Number(enriched.taks || 0.35).toFixed(2)}</b></label>
        <input type="range" id="sim-taks" min="0.05" max="0.80" step="0.05" value="${Number(enriched.taks || 0.35)}" style="width:100%;margin-bottom:6px;" />
        <label style="display:flex;justify-content:space-between;"><span>KAKS (Emsal)</span><b id="sim-kaks-val">${Number(enriched.kaks || 1.4).toFixed(2)}</b></label>
        <input type="range" id="sim-kaks" min="0.10" max="3.00" step="0.05" value="${Number(enriched.kaks || 1.4)}" style="width:100%;margin-bottom:6px;" />
        <div id="sim-imar-out" style="font-weight:700;color:var(--navy);"></div>
      </div>

      <div style="background:var(--paper);border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:10px;font-size:12px;">
        <strong style="display:block;color:var(--navy);margin-bottom:3px;">Rakım &amp; Eğim · Deprem</strong>
        <span>${elevText} · ${esc(enriched.depremRiski)}</span>
      </div>
      ${poiHtml ? `<div style="background:var(--s1);border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:10px;"><strong style="display:block;font-size:12px;color:var(--navy);margin-bottom:4px;">Yakın Çevre (OSM POI)</strong>${poiHtml}</div>` : ""}
      ${enriched.kanun5403 ? `<div class="tag-warn" style="margin-bottom:10px;width:100%;justify-content:center;">5403 Toprak Koruma Kanunu Tabi Tarım Parseli</div>` : ""}

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">
        <button type="button" id="btn-ai-analyze" class="btn btn-accent btn-sm">✦ AI ile Analiz Et</button>
        <a href="${gmapsUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">Google Haritalar ↗</a>
        <button type="button" id="btn-dl-kml" class="btn btn-ghost btn-sm">KML İndir</button>
        <button type="button" id="btn-dl-geojson" class="btn btn-ghost btn-sm">GeoJSON İndir</button>
        <button type="button" id="btn-copy-link" class="btn btn-ghost btn-sm">Link Kopyala</button>
        <a href="araclar.html" class="btn btn-ghost btn-sm">İlan Oluştur</a>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <a href="drone.html?id=${encodeURIComponent(enriched.id)}" class="btn btn-ghost btn-sm">Drone Videosu</a>
        <a href="belge-merkezi.html?id=${encodeURIComponent(enriched.id)}" class="btn btn-ghost btn-sm">Ekspertiz PDF</a>
      </div>
    `;

    const simTaks = document.getElementById("sim-taks");
    const simKaks = document.getElementById("sim-kaks");
    const simOut = document.getElementById("sim-imar-out");
    function updateImarSim() {
      const t = Number(simTaks.value);
      const k = Number(simKaks.value);
      document.getElementById("sim-taks-val").textContent = t.toFixed(2);
      document.getElementById("sim-kaks-val").textContent = k.toFixed(2);
      const taban = Math.round(alan * t);
      const insaat = Math.round(alan * k);
      const kat = Math.max(1, Math.round(k / Math.max(0.05, t)));
      const daire = Math.max(1, Math.floor(insaat / 115));
      simOut.textContent = `Taban: ${taban.toLocaleString("tr-TR")} m² · İnşaat: ${insaat.toLocaleString("tr-TR")} m² (${kat} Kat · ~${daire} Daire)`;
    }
    simTaks?.addEventListener("input", updateImarSim);
    simKaks?.addEventListener("input", updateImarSim);
    updateImarSim();

    document.getElementById("btn-ai-analyze")?.addEventListener("click", () => {
      const q = `${enriched.il} ${enriched.ilce} ${enriched.mahalle} ${enriched.ada}/${enriched.parsel} (${alan} m², ${enriched.nitelik}, eğim %${enriched.egimYuzde}, Yatırım Skoru ${skor}/100) parselini yatırım, imar ve risk açısından değerlendir.`;
      if (typeof window.sarayAsistanAsk === "function") window.sarayAsistanAsk(q);
    });
    document.getElementById("btn-dl-kml")?.addEventListener("click", () => {
      downloadTextFile(`${enriched.ada}-${enriched.parsel}.kml`, parcelToKml(enriched), "application/vnd.google-earth.kml+xml");
    });
    document.getElementById("btn-dl-geojson")?.addEventListener("click", () => {
      const geo = enriched.rawGeoJson || {
        type: "Feature",
        properties: { il: enriched.il, ilce: enriched.ilce, mahalle: enriched.mahalle, ada: enriched.ada, parsel: enriched.parsel, alanM2: alan },
        geometry: { type: "Polygon", coordinates: [enriched.polygon] }
      };
      downloadTextFile(`${enriched.ada}-${enriched.parsel}.geojson`, JSON.stringify(geo, null, 2), "application/geo+json");
    });
    document.getElementById("btn-copy-link")?.addEventListener("click", async () => {
      await navigator.clipboard?.writeText(window.location.href);
      setStatus("✓ Parsel bağlantısı panoya kopyalandı.", "ok");
    });
  }

  async function selectLocalParcel(p) {
    let enriched = p;
    try {
      const res = await fetch(`/api/parsel/${encodeURIComponent(p.id)}`);
      if (res.ok) enriched = await res.json();
    } catch {}
    setStatus("");
    renderParcelKarne(enriched);
  }

  async function queryLiveTkgmByCoord(lat, lon) {
    setStatus("TKGM MEGSİS + Amasya KEOS sorgulanıyor...", "info");
    try {
      const res = await fetch(`/api/tkgm/parsel/koordinat?lat=${lat}&lon=${lon}`);
      if (res.ok) {
        const data = await res.json();
        setStatus("");
        renderParcelKarne(data);
        return true;
      }
      if (res.status === 404) {
        setStatus("Tıklanan noktada kayıtlı kadastro parseli bulunamadı (yol/dere/boşluk olabilir).", "warn");
        return false;
      }
    } catch {}
    setStatus("Canlı TKGM bağlantısı kurulamadı; vitrin parsellerini kullanabilirsiniz.", "risk");
    return false;
  }

  map.on("load", async () => {
    map.addSource("mvt-parcels", {
      type: "vector",
      tiles: [`${window.location.origin}/api/tiles/{z}/{x}/{y}.pbf`],
      minzoom: 13,
      maxzoom: 20
    });
    map.addLayer({
      id: "mvt-parcel-line",
      type: "line",
      source: "mvt-parcels",
      "source-layer": "parcels",
      paint: { "line-color": "#FFEDA0", "line-width": 1.5, "line-opacity": 0.7 }
    });

    map.addSource("parcels", { type: "geojson", data: buildGeoJSON() });
    map.addLayer({ id: "parcel-fill", type: "fill", source: "parcels", paint: { "fill-color": "#E31A1C", "fill-opacity": 0.34 } });
    map.addLayer({ id: "parcel-line", type: "line", source: "parcels", paint: { "line-color": "#FFEDA0", "line-width": 2.5 } });

    map.addSource("live-parcel", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: "live-parcel-fill", type: "fill", source: "live-parcel", paint: { "fill-color": "#F08A3C", "fill-opacity": 0.44 } });
    map.addLayer({ id: "live-parcel-line", type: "line", source: "live-parcel", paint: { "line-color": "#FFEDA0", "line-width": 4 } });

    map.addSource("measure-src", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: "measure-fill", type: "fill", source: "measure-src", paint: { "fill-color": "#F08A3C", "fill-opacity": 0.28 } });
    map.addLayer({ id: "measure-line", type: "line", source: "measure-src", paint: { "line-color": "#FFEDA0", "line-width": 2.5, "line-dasharray": [2, 2] } });

    map.on("click", async (e) => {
      if (measureMode) {
        measurePoints.push([e.lngLat.lng, e.lngLat.lat]);
        updateMeasureLayer();
        return;
      }
      if (!clickQueryEnabled) return;

      const hit = map.queryRenderedFeatures(e.point, { layers: ["parcel-fill"] });
      if (hit.length) {
        const local = PARCELS.find((p) => p.id === hit[0].properties?.id);
        if (local) {
          await selectLocalParcel(local);
          return;
        }
      }
      await queryLiveTkgmByCoord(e.lngLat.lat, e.lngLat.lng);
    });

    map.on("mouseenter", "parcel-fill", () => {
      if (clickQueryEnabled && !measureMode) map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", "parcel-fill", () => {
      map.getCanvas().style.cursor = measureMode ? "crosshair" : "";
    });

    await loadIller();

    const params = new URLSearchParams(window.location.search);
    const latP = Number(params.get("lat"));
    const lonP = Number(params.get("lon") || params.get("lng"));
    const qParam = params.get("q");
    const idParam = params.get("id");

    if (Number.isFinite(latP) && Number.isFinite(lonP) && latP >= 34 && latP <= 43 && lonP >= 25 && lonP <= 46) {
      await queryLiveTkgmByCoord(latP, lonP);
    } else if (idParam) {
      const found = PARCELS.find((p) => p.id === idParam);
      if (found) await selectLocalParcel(found);
    } else if (qParam) {
      topSearchInput.value = qParam;
      await handleTopSearch(qParam);
    }
  });

  async function handleTopSearch(rawQ) {
    const q = (rawQ || "").trim();
    if (!q) return;

    const coordMatch = q.match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lon = Number(coordMatch[2]);
      if (lat >= 34 && lat <= 43 && lon >= 25 && lon <= 46) {
        map.flyTo({ center: [lon, lat], zoom: 17, pitch: is3D ? 50 : 0 });
        await queryLiveTkgmByCoord(lat, lon);
        return;
      }
    }

    const hits = searchParcels(q);
    if (hits.length) {
      await selectLocalParcel(hits[0]);
      return;
    }

    setStatus(`"${q}" konumu aranıyor...`, "info");
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`);
      if (res.ok) {
        const data = await res.json();
        if (data.results?.length) {
          const first = data.results[0];
          setStatus(`Konum bulundu: ${first.label}`, "ok");
          map.flyTo({ center: [first.lon, first.lat], zoom: 16, pitch: is3D ? 48 : 0, duration: 900 });
          await queryLiveTkgmByCoord(first.lat, first.lon);
          return;
        }
      }
    } catch {}

    const ilHit = TURKIYE_ILLER.find((x) => x.ad.toLowerCase().includes(q.toLowerCase()));
    if (ilHit) {
      setStatus(`${ilHit.ad} iline odaklanıldı. Haritada parsel seçebilirsiniz.`, "info");
      map.flyTo({ center: ilHit.center, zoom: 12, pitch: is3D ? 45 : 0 });
    } else {
      setStatus("Sonuç bulunamadı. Örn: 'Amasya 124/12' veya '40.6539, 35.8331' deneyin.", "warn");
    }
  }

  btnBackSearch.addEventListener("click", () => {
    panelBody.style.display = "none";
    showSearchForms(true);
    btnBackSearch.style.display = "none";
    panelTitle.textContent = "Parseli bulun";
    setStatus("");
  });

  toggleClickQuery.addEventListener("change", () => {
    clickQueryEnabled = toggleClickQuery.checked;
  });

  findForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const mahId = mahSel.value;
    const ada = adaInput.value.trim();
    const parselNo = parselInput.value.trim();

    if (tkgmLiveMode && mahId && ada && parselNo) {
      setStatus("TKGM MEGSİS + Amasya KEOS sorgulanıyor...", "info");
      try {
        const res = await fetch(
          `/api/tkgm/parsel/ada?mahalleId=${encodeURIComponent(mahId)}&ada=${encodeURIComponent(ada)}&parsel=${encodeURIComponent(parselNo)}`
        );
        if (res.ok) {
          const data = await res.json();
          setStatus("");
          renderParcelKarne(data);
          return;
        }
        if (res.status === 404) {
          setStatus(`Seçili mahallede ${ada}/${parselNo} parseli bulunamadı.`, "warn");
          return;
        }
      } catch {
        setStatus("Canlı TKGM isteği zaman aşımına uğradı.", "risk");
      }
    }

    const ilName = ilSel.selectedOptions[0]?.dataset?.name || ilSel.value;
    const ilceName = ilceSel.selectedOptions[0]?.dataset?.name || ilceSel.value;
    const mahName = mahSel.selectedOptions[0]?.dataset?.name || mahSel.value;
    const localMatch = PARCELS.find(
      (p) =>
        (!ilName || p.il === ilName) &&
        (!ilceName || p.ilce === ilceName) &&
        (!mahName || p.mahalle === mahName) &&
        (!ada || p.ada === ada) &&
        (!parselNo || p.parsel === parselNo)
    );
    if (localMatch) {
      await selectLocalParcel(localMatch);
    } else if (!ada || !parselNo) {
      setStatus("Lütfen Mahalle, Ada ve Parsel numarasını eksiksiz girin veya haritaya tıklayın.", "warn");
    }
  });

  coordForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const zemin = document.getElementById("inp-zemin").value.trim();
    if (zemin) {
      setStatus(`Zemin Ref (${zemin}) sorgulanıyor...`, "info");
      try {
        const res = await fetch(`/api/parcels?zeminRef=${encodeURIComponent(zemin)}`);
        if (res.ok) {
          const fc = await res.json();
          if (fc.features?.length) {
            setStatus("");
            renderParcelKarne(fc.features[0].properties);
            return;
          }
        }
      } catch {}
      setStatus("Zemin Referans No bulunamadı.", "warn");
      return;
    }

    const lat = Number(document.getElementById("inp-lat").value);
    const lon = Number(document.getElementById("inp-lon").value);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      setStatus("Geçerli Enlem ve Boylam girin.", "warn");
      return;
    }
    await queryLiveTkgmByCoord(lat, lon);
  });

  topSearchForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    await handleTopSearch(topSearchInput.value);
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
    ["parcel-fill", "parcel-line", "live-parcel-fill", "live-parcel-line", "mvt-parcel-line"].forEach((lid) => {
      if (map.getLayer(lid)) map.setLayoutProperty(lid, "visibility", vis);
    });
  });

  pillHistory.addEventListener("click", () => {
    showSearchForms(false);
    panelBody.style.display = "block";
    btnBackSearch.style.display = "inline-flex";
    panelTitle.textContent = "Sorgulanan Parseller";
    const items = [...queriedMap.values()];
    panelBody.innerHTML = items
      .map(
        (p) => `<button type="button" class="btn btn-ghost btn-sm" data-pick="${esc(p.id)}" style="width:100%;justify-content:space-between;margin-bottom:6px;">
          <span>${esc(p.il)} / ${esc(p.ilce)} ${esc(p.ada)}/${esc(p.parsel)}</span><span>${Number(p.alanM2 || 0).toLocaleString("tr-TR")} m² →</span>
        </button>`
      )
      .join("");
    panelBody.querySelectorAll("[data-pick]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = queriedMap.get(btn.dataset.pick);
        if (found) renderParcelKarne(found);
      });
    });
  });

  btnGps?.addEventListener("click", () => {
    if (!navigator.geolocation) {
      setStatus("Tarayıcınız GPS konumunu desteklemiyor.", "warn");
      return;
    }
    setStatus("Konumunuz alınıyor...", "info");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        await queryLiveTkgmByCoord(pos.coords.latitude, pos.coords.longitude);
      },
      () => setStatus("Konum izni reddedildi veya alınamadı.", "warn"),
      { timeout: 6000 }
    );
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
  btnBasemap.addEventListener("click", () => applyBasemap(basemapIndex + 1));
});
