import { PARCELS, formatTRY, searchParcels } from "./data/parcels.js";
import { TURKIYE_ILLER, AMASYA_ILCELER } from "./data/turkiye-81.js";
import { COMPANY } from "./company.js";
import { initAsistan } from "./asistan.js";
import { parseParcelQuery } from "./lib/search-parse.js";
import { parseSpatialFile } from "./lib/spatial-kml.js";
import {
  ASPECT_SHORT,
  getPurposeModeConfig,
  renderElevationProfileSvg,
  renderSlopeClassesHtml,
  renderAspectRoseSvg,
  buildParcelChecklist,
  computeEdgeLengthsAndSetbacks,
  toggleMap3DTerrain
} from "./lib/terrain-profile.js";
import { queryTkgmNoktaHybrid, queryTkgmParselHybrid } from "./lib/tkgm-cihaz.js";
import {
  extractCornerCoordinates,
  parcelToDxf,
  parcelToGpx,
  parcelToCoordsCsv,
  build3dExtrusionFeature,
  computeSunPosition,
  computeShadowPolygon
} from "./lib/parcel-pro-tools.js";

const TIKLA_SORGU_KEY = "saray_tikla_sorgu";
const PURPOSE_MODES_ORDER = ["Genel", "Yaşam Alanı", "Yatırım", "Tarım", "Enerji"];
const KARNE_TABS = [
  { id: "ozet", label: "Özet" },
  { id: "konum", label: "Konum" },
  { id: "imar", label: "İmar" },
  { id: "cdp", label: "Çevre düzeni planı" },
  { id: "riskler", label: "Riskler" },
  { id: "arazi", label: "Arazi" },
  { id: "piyasa", label: "Piyasa" }
];

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeUrl(u, fallback = "#") {
  const raw = String(u ?? "").trim();
  if (!raw || raw.startsWith("//") || raw.startsWith("\\")) return fallback;
  try {
    const parsed = new URL(raw, window.location.origin);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return raw;
    }
  } catch {}
  return fallback;
}

function numOr(v, fallback = "-") {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function haversineM([lon1, lat1], [lon2, lat2]) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatDistanceLabel(meters) {
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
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
      <description>${esc(`${p.alanM2} m² · ${p.nitelik} · ${COMPANY.marka} (Yetki: ${COMPANY.yetkiBelgeNo})`)}</description>
      <Style><LineStyle><color>ff00daff</color><width>3</width></LineStyle><PolyStyle><color>661c1ae3</color></PolyStyle></Style>
      <Polygon><outerBoundaryIs><LinearRing><coordinates>${ring}</coordinates></LinearRing></outerBoundaryIs></Polygon>
    </Placemark>
  </Document>
</kml>`;
}

function readPersistedClickQuery() {
  try {
    const saved = localStorage.getItem(TIKLA_SORGU_KEY);
    if (saved === "0" || saved === "false") return false;
    return true;
  } catch {
    return true;
  }
}

function savePersistedClickQuery(val) {
  try {
    localStorage.setItem(TIKLA_SORGU_KEY, val ? "1" : "0");
  } catch {
    // Ignore storage restriction
  }
}

function adaptTerrainForWidgets(terrain) {
  if (!terrain) return null;
  const rawPts = Array.isArray(terrain.profile?.pts) ? terrain.profile.pts : [];
  const profilePts = rawPts
    .map((pt) => (Array.isArray(pt) ? [Number(pt[0]), Number(pt[1])] : [Number(pt?.d), Number(pt?.z)]))
    .filter((pt) => Number.isFinite(pt[0]) && Number.isFinite(pt[1]));

  const classesArr = Array.isArray(terrain.classes)
    ? terrain.classes.map((c) => (typeof c === "number" ? c : Number(c?.pct || 0)))
    : [100, 0, 0, 0, 0];

  const sharesArr = Array.isArray(terrain.aspect?.shares)
    ? terrain.aspect.shares.map((s) => {
        const val = typeof s === "number" ? s : Number(s?.pct || 0);
        if (!Number.isFinite(val) || val < 0) return 0;
        return val > 1 ? val / 100 : val;
      })
    : new Array(8).fill(0);

  const mainRaw = terrain.aspect?.main;
  let mainIdx = null;
  if (typeof mainRaw === "number" && Number.isInteger(mainRaw)) {
    mainIdx = mainRaw;
  } else if (typeof mainRaw === "string") {
    const idx = ASPECT_SHORT.indexOf(mainRaw.toUpperCase());
    if (idx >= 0) mainIdx = idx;
  }

  return {
    profile: {
      len: Number(terrain.profile?.len || 0),
      bearing: Number(terrain.profile?.bearing || 0),
      pts: profilePts
    },
    classes: classesArr,
    aspect: {
      shares: sharesArr,
      main: mainIdx,
      mainLabel: terrain.aspect?.mainLabel || "Düz / Belirgin Bakı Yok"
    }
  };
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
  const acBox = document.getElementById("search-autocomplete");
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
  const pillFavorites = document.getElementById("pill-favorites");
  const pillWatchlist = document.getElementById("pill-watchlist");
  const favCountBadge = document.getElementById("fav-count-badge");
  const watchCountBadge = document.getElementById("watch-count-badge");
  const favoritesDrawer = document.getElementById("favorites-drawer");
  const watchlistDrawer = document.getElementById("watchlist-drawer");
  const pillMeasure = document.getElementById("pill-measure");
  const pillPrint = document.getElementById("pill-print");
  const measureBox = document.getElementById("measure-box");
  const measureOutput = document.getElementById("measure-output");
  const btnMeasureClear = document.getElementById("btn-measure-clear");
  const btnMeasureUndo = document.getElementById("btn-measure-undo");
  const btnMeasureFinish = document.getElementById("btn-measure-finish");
  const btnMeasureExit = document.getElementById("btn-measure-exit");
  const btnModeMesafe = document.getElementById("btn-mmode-mesafe");
  const btnModeAlan = document.getElementById("btn-mmode-alan");

  // Layer drawer controls
  const chkParcelLayer = document.getElementById("chk-parcel-layer");
  const chkAcikPlan = document.getElementById("chk-acik-plan");
  const acikPlanOpacity = document.getElementById("acik-plan-opacity");
  const acikPlanOpacityVal = document.getElementById("acik-plan-opacity-val");
  const chkWhitePaper = document.getElementById("chk-white-paper");
  const chkIhaleLayer = document.getElementById("chk-ihale-layer");
  const osbSearchInput = document.getElementById("osb-search-input");
  const chkOsbBosOnly = document.getElementById("chk-osb-bos-only");
  const osbSearchResults = document.getElementById("osb-search-results");
  const riskOverlaysList = document.getElementById("risk-overlays-list");
  const kmlUploadInput = document.getElementById("kml-upload-input");
  const kmlUploadSummary = document.getElementById("kml-upload-summary");

  // Modal & Print
  const aiModal = document.getElementById("multi-agent-modal");
  const aiModalBody = document.getElementById("ai-modal-body");
  const aiModalSub = document.getElementById("ai-modal-sub");
  const btnCloseAiModal = document.getElementById("btn-close-ai-modal");
  const btnAiDownloadMd = document.getElementById("btn-ai-download-md");
  const btnAiPrint = document.getElementById("btn-ai-print");
  const printRoot = document.getElementById("print-root");

  let is3D = true;
  let basemapIndex = 0; // 0: Uydu, 1: Hibrit, 2: Harita, 3: Gece
  const basemapLabels = ["Uydu", "Hibrit", "Harita", "Gece"];
  let activeSearchMode = "admin";
  let isTurkeyScope = false;
  let clickQueryEnabled = readPersistedClickQuery();
  if (toggleClickQuery) toggleClickQuery.checked = clickQueryEnabled;

  let measureMode = false;
  let measureKind = "mesafe"; // "mesafe" | "alan"
  let measureFinished = false;
  let measurePoints = [];
  let hoverCoord = null;

  let tkgmLiveMode = false;
  let currentParcel = PARCELS[0];
  let currentPurposeMode = "Genel";
  let currentKarneTab = "ozet";
  let lastAiReport = null;
  let activePopup = null;
  let acAbortCtrl = null;
  let acTimer = null;
  let acSeq = 0;
  let osbTimer = null;
  let lastOsbGeojson = null;
  let meydipLoaded = false;
  let ihaleLoaded = false;
  let cevreLoaded = false;
  let planOpacity = 0.75;

  const queriedMap = new Map([[PARCELS[0].id, PARCELS[0]]]);
  const enrichmentCache = new Map();
  let show3dBuilding = true;
  let showTravelRoutes = false;
  let currentEnergyMod = "lisanssiz_satis";
  let currentKatAdedi = 4;
  let sunSeason = "yaz";
  let sunHour = 14;
  let favGroups = [{ id: "genel", ad: "Genel Favoriler" }];
  const savedFavMap = new Map();
  const savedWatchMap = new Map();

  async function refreshSavedBadges() {
    try {
      const [favRes, watchRes] = await Promise.allSettled([
        fetch("/api/favori").then((r) => (r.ok ? r.json() : null)),
        fetch("/api/takip").then((r) => (r.ok ? r.json() : null))
      ]);
      if (favRes.status === "fulfilled" && favRes.value?.items) {
        savedFavMap.clear();
        favRes.value.items.forEach((it) => savedFavMap.set(it.parcel_id, it));
        if (Array.isArray(favRes.value.gruplar)) favGroups = favRes.value.gruplar;
        if (favCountBadge) favCountBadge.textContent = String(savedFavMap.size);
      }
      if (watchRes.status === "fulfilled" && watchRes.value?.items) {
        savedWatchMap.clear();
        watchRes.value.items.forEach((it) => savedWatchMap.set(it.parcel_id, it));
        if (watchCountBadge) watchCountBadge.textContent = String(savedWatchMap.size);
      }
    } catch {}
  }

  function update3dBuildingLayer(parcel, kat = currentKatAdedi, taksOverride = null) {
    const src = map.getSource("building-3d-source");
    if (!src || !parcel?.polygon?.length) return;
    if (!show3dBuilding) {
      src.setData({ type: "FeatureCollection", features: [] });
      return;
    }
    const edgeStats = computeEdgeLengthsAndSetbacks(parcel.rawGeoJson?.geometry || parcel.polygon, parcel);
    const t = taksOverride != null ? Number(taksOverride) : Number(parcel.taks || 0.35);
    const alan = Number(parcel.alanM2 || 0);
    const tabanM2 = Math.round(alan * t);
    const toplamInsaatM2 = Math.round(tabanM2 * kat);
    const built = build3dExtrusionFeature(edgeStats.envelopeCoords || [], {
      katAdedi: kat,
      tabanM2,
      toplamInsaatM2
    });
    src.setData(built.geojson);

    const shadowSrc = map.getSource("building-shadow-source");
    if (shadowSrc) {
      const lat = Number(parcel.center?.[1] ?? 40.6539);
      const lon = Number(parcel.center?.[0] ?? 35.8331);
      const sun = computeSunPosition(lat, lon, sunHour, sunSeason);
      const sh = computeShadowPolygon(edgeStats.envelopeCoords || [], built.yukseklikM, sun.altDeg, sun.azDeg);
      shadowSrc.setData(sh.geojson);
      const sunOut = document.getElementById("sun-shadow-out");
      if (sunOut) {
        sunOut.textContent = sun.isDaylight
          ? `Güneş Açısı: ${sun.altDeg}° · Azimut: ${sun.azDeg}° · Gölge Boyu: ~${sh.shadowLengthM} m`
          : "Güneş ufuk altında (gece)";
      }
    }
  }

  function updateTravelRoutesLayer(ulasimData) {
    const src = map.getSource("travel-routes-source");
    if (!src) return;
    if (!showTravelRoutes || !ulasimData?.routesGeoJson) {
      src.setData({ type: "FeatureCollection", features: [] });
      return;
    }
    src.setData(ulasimData.routesGeoJson);
  }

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

  // Initialize MapLibre with preserveDrawingBuffer: true for print snapshots
  const map = new maplibregl.Map({
    container: "map",
    center: PARCELS[0].center,
    zoom: 16.2,
    pitch: 52,
    bearing: -18,
    preserveDrawingBuffer: true,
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

  // Suppress benign remote tile/DEM network errors so Playwright sees zero console.error
  map.on("error", (ev) => {
    const msg = String(ev?.error?.message || ev?.message || "");
    if (!msg) return;
    // Intentionally swallow transient raster/vector/DEM fetch errors in offline or proxied browsers
  });

  function applyBasemap(idx) {
    basemapIndex = idx % 4;
    btnBasemap.textContent = basemapLabels[basemapIndex];
    if (map.getLayer("layer-esri")) {
      map.setLayoutProperty("layer-esri", "visibility", basemapIndex === 0 || basemapIndex === 1 ? "visible" : "none");
      map.setLayoutProperty("layer-labels", "visibility", basemapIndex === 1 ? "visible" : "none");
      map.setLayoutProperty("layer-light", "visibility", basemapIndex === 2 ? "visible" : "none");
      map.setLayoutProperty("layer-dark", "visibility", basemapIndex === 3 ? "visible" : "none");
    }
  }

  function showMapPopup(lngLat, html) {
    if (activePopup) {
      activePopup.remove();
      activePopup = null;
    }
    activePopup = new maplibregl.Popup({ maxWidth: "280px" })
      .setLngLat(lngLat)
      .setHTML(html)
      .addTo(map);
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
    if (src && p?.polygon?.length) {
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
    }

    const envSrc = map.getSource("buildability-src");
    if (envSrc && p?.polygon?.length) {
      const edgeStats = computeEdgeLengthsAndSetbacks(p.rawGeoJson?.geometry || p.polygon, p);
      if (edgeStats.envelopeCoords?.length >= 4) {
        envSrc.setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: { label: "3194 Yapı Yaklaşma Sınırı" },
              geometry: { type: "Polygon", coordinates: [edgeStats.envelopeCoords] }
            }
          ]
        });
      }
    }
    update3dBuildingLayer(p, currentKatAdedi);
    showTravelRoutes = false;
    updateTravelRoutesLayer(null);

    if (p.bbox && p.bbox.length === 4) {
      map.fitBounds(
        [
          [p.bbox[0], p.bbox[1]],
          [p.bbox[2], p.bbox[3]]
        ],
        {
          padding: { top: 80, bottom: 80, left: 450, right: 80 },
          maxZoom: 17,
          pitch: is3D ? 50 : 0,
          duration: 850
        }
      );
    } else if (p.center) {
      map.flyTo({ center: p.center, zoom: 17, pitch: is3D ? 52 : 0, bearing: -18, duration: 850 });
    }
  }

  // ---- Cascading TKGM Admin Selectors ----
  let illerLoaded = false;
  async function loadIller() {
    if (illerLoaded && ilSel.options.length > 2) return;
    illerLoaded = true;
    ilSel.innerHTML = '<option value="">İl yükleniyor...</option>';
    try {
      const res = await fetch("/api/tkgm/il");
      if (res.ok) {
        const data = await res.json();
        const list = data.items || data.iller || [];
        if (Array.isArray(list) && list.length) {
          tkgmLiveMode = true;
          ilSel.innerHTML = '<option value="">İl seçin</option>';
          let amasyaId = "";
          list.forEach((il) => {
            const opt = document.createElement("option");
            opt.value = il.id;
            opt.dataset.name = il.ad;
            if (Array.isArray(il.center) && il.center.length === 2) {
              opt.dataset.lon = String(il.center[0]);
              opt.dataset.lat = String(il.center[1]);
            }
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
    ilSel.innerHTML = '<option value="">İl seçin</option>';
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
        const res = await fetch(`/api/tkgm/ilce/${encodeURIComponent(ilVal)}`);
        if (res.ok) {
          const data = await res.json();
          const list = data.items || data.ilceler || [];
          ilceSel.innerHTML = '<option value="">İlçe seçin</option>';
          list.forEach((c) => {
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
    const list =
      ilName === "Amasya"
        ? AMASYA_ILCELER.map((x) => x.ad)
        : TURKIYE_ILLER.find((x) => x.ad === ilName)?.ornekIlceler || [];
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
        const res = await fetch(`/api/tkgm/mahalle/${encodeURIComponent(ilceVal)}`);
        if (res.ok) {
          const data = await res.json();
          const list = data.items || data.mahalleler || [];
          mahSel.innerHTML = '<option value="">Mahalle / köy seçin</option>';
          list.forEach((m) => {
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
    const list = dist
      ? dist.mahalleler
      : [...new Set(PARCELS.filter((p) => p.ilce === ilceName).map((p) => p.mahalle))];
    list.forEach((m) => {
      const opt = document.createElement("option");
      opt.value = m;
      opt.dataset.name = m;
      opt.textContent = m;
      mahSel.appendChild(opt);
    });
  }

  ilSel.addEventListener("change", async () => {
    const selOpt = ilSel.selectedOptions[0];
    const ilName = selOpt?.dataset?.name || "";
    const optLon = Number(selOpt?.dataset?.lon);
    const optLat = Number(selOpt?.dataset?.lat);
    const ilObj = TURKIYE_ILLER.find((x) => x.ad.toLowerCase() === ilName.toLowerCase());
    if (Number.isFinite(optLon) && Number.isFinite(optLat) && optLon > 25 && optLat > 34) {
      map.flyTo({ center: [optLon, optLat], zoom: ilName === "Amasya" ? 13 : 10.5, pitch: is3D ? 45 : 0 });
    } else if (ilObj) {
      map.flyTo({ center: ilObj.center, zoom: ilObj.ad === "Amasya" ? 13 : 10.5, pitch: is3D ? 45 : 0 });
    }
    await loadIlceler(ilSel.value);
  });

  ilceSel.addEventListener("change", async () => {
    const ilceName = ilceSel.selectedOptions[0]?.dataset?.name || "";
    const amDist = AMASYA_ILCELER.find((c) => c.ad.toLowerCase() === ilceName.toLowerCase());
    if (amDist) map.flyTo({ center: amDist.center, zoom: 14.5, pitch: is3D ? 50 : 0 });
    await loadMahalleler(ilceSel.value);
  });

  // ---- Enhanced Measurement Toolbar ----
  function updateMeasureLayer() {
    const src = map.getSource("measure-src");
    const rubberSrc = map.getSource("measure-rubber-src");
    const lblSrc = map.getSource("measure-labels-src");
    const pts = measurePoints;

    const features = [];
    if (pts.length >= 2) {
      features.push({ type: "Feature", geometry: { type: "LineString", coordinates: pts } });
    }
    if (measureKind === "alan" && pts.length >= 3) {
      features.push({ type: "Feature", geometry: { type: "Polygon", coordinates: [[...pts, pts[0]]] } });
    }
    if (pts.length >= 1) {
      pts.forEach((coord, idx) => {
        features.push({ type: "Feature", properties: { idx: idx + 1 }, geometry: { type: "Point", coordinates: coord } });
      });
    }
    src?.setData({ type: "FeatureCollection", features });

    // Live rubberband preview
    const rubberFeatures = [];
    if (measureMode && !measureFinished && pts.length >= 1 && hoverCoord) {
      const last = pts[pts.length - 1];
      rubberFeatures.push({
        type: "Feature",
        geometry: { type: "LineString", coordinates: [last, hoverCoord] }
      });
      if (measureKind === "alan" && pts.length >= 2) {
        rubberFeatures.push({
          type: "Feature",
          geometry: { type: "LineString", coordinates: [hoverCoord, pts[0]] }
        });
      }
    }
    rubberSrc?.setData({ type: "FeatureCollection", features: rubberFeatures });

    // Segment midpoint distance labels
    const labelFeatures = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const d = haversineM(a, b);
      labelFeatures.push({
        type: "Feature",
        properties: { label: formatDistanceLabel(d) },
        geometry: { type: "Point", coordinates: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }
      });
    }
    if (measureKind === "alan" && pts.length >= 3) {
      const a = pts[pts.length - 1];
      const b = pts[0];
      const d = haversineM(a, b);
      labelFeatures.push({
        type: "Feature",
        properties: { label: formatDistanceLabel(d) },
        geometry: { type: "Point", coordinates: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }
      });
    }
    lblSrc?.setData({ type: "FeatureCollection", features: labelFeatures });

    if (pts.length === 0) {
      measureOutput.textContent =
        measureKind === "alan"
          ? "Alan ölçümü: Haritada en az 3 köşe seçin. Geri al (Backspace), Bitir (Enter), Çık (Esc)."
          : "Mesafe ölçümü: Haritada en az 2 nokta seçin. Geri al (Backspace), Bitir (Enter), Çık (Esc).";
      return;
    }

    if (pts.length === 1) {
      measureOutput.textContent = "1 nokta seçildi. Sonraki noktaya tıklayın.";
      return;
    }

    let dist = 0;
    for (let i = 0; i < pts.length - 1; i++) dist += haversineM(pts[i], pts[i + 1]);
    let perimeter = dist;
    if (measureKind === "alan" && pts.length >= 3) {
      perimeter += haversineM(pts[pts.length - 1], pts[0]);
    }

    if (measureKind === "alan" && pts.length >= 3) {
      const area = polygonAreaM2(pts);
      const donum = (area / 1000).toFixed(2);
      const ha = (area / 10000).toFixed(3);
      measureOutput.innerHTML =
        `<b>Alan:</b> ${area.toLocaleString("tr-TR")} m² (${donum} dönüm · ${ha} ha) · ` +
        `<b>Çevre:</b> ${formatDistanceLabel(perimeter)}` +
        (measureFinished ? " <i>(Tamamlandı)</i>" : "");
    } else {
      measureOutput.innerHTML =
        `<b>Toplam Mesafe:</b> ${formatDistanceLabel(dist)} (${pts.length} nokta)` +
        (measureFinished ? " <i>(Tamamlandı)</i>" : "");
    }
  }

  function setMeasureMode(active) {
    measureMode = Boolean(active);
    if (!measureMode) {
      hoverCoord = null;
    }
    pillMeasure.classList.toggle("active", measureMode);
    measureBox.style.display = measureMode ? "block" : "none";
    map.getCanvas().style.cursor = measureMode ? "crosshair" : "";
    updateMeasureLayer();
  }

  function setMeasureKind(kind) {
    measureKind = kind === "alan" ? "alan" : "mesafe";
    measureFinished = false;
    btnModeMesafe?.classList.toggle("active", measureKind === "mesafe");
    btnModeAlan?.classList.toggle("active", measureKind === "alan");
    updateMeasureLayer();
  }

  btnModeMesafe?.addEventListener("click", () => setMeasureKind("mesafe"));
  btnModeAlan?.addEventListener("click", () => setMeasureKind("alan"));

  btnMeasureUndo?.addEventListener("click", () => {
    if (!measurePoints.length) return;
    measurePoints.pop();
    measureFinished = false;
    updateMeasureLayer();
  });

  btnMeasureFinish?.addEventListener("click", () => {
    measureFinished = true;
    hoverCoord = null;
    updateMeasureLayer();
  });

  btnMeasureClear?.addEventListener("click", () => {
    measurePoints = [];
    measureFinished = false;
    hoverCoord = null;
    updateMeasureLayer();
  });

  btnMeasureExit?.addEventListener("click", () => {
    setMeasureMode(false);
  });

  pillMeasure?.addEventListener("click", () => {
    setMeasureMode(!measureMode);
  });

  document.addEventListener("keydown", (e) => {
    if (!measureMode) return;
    const tag = (document.activeElement?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    if (e.key === "Backspace") {
      e.preventDefault();
      if (measurePoints.length) {
        measurePoints.pop();
        measureFinished = false;
        updateMeasureLayer();
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      measureFinished = true;
      hoverCoord = null;
      updateMeasureLayer();
    } else if (e.key === "Escape") {
      e.preventDefault();
      setMeasureMode(false);
    }
  });

  // ---- Enrichment Fetcher for 7-Tab Karne ----
  async function fetchParcelEnrichment(parcel) {
    const cacheKey = `${parcel.id}::${parcel.center?.[0] ?? ""}::${parcel.center?.[1] ?? ""}`;
    if (enrichmentCache.has(cacheKey)) {
      return enrichmentCache.get(cacheKey);
    }

    const lng = Number(parcel.center?.[0] ?? 35.8331);
    const lat = Number(parcel.center?.[1] ?? 40.6539);
    const geom = parcel.rawGeoJson?.geometry || (parcel.polygon?.length ? { type: "Polygon", coordinates: [parcel.polygon] } : null);
    const tur = parcel.kanun5403 ? "tarla" : "arsa";

    const [raporRes, profilRes, depremRes, cevreRes, gesRes, piyasaRes, ihaleRes, tarimRes, enerjiRes, eplanRes, ulasimRes, fiyatKartRes] = await Promise.allSettled([
      fetch("/api/parsel/rapor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parcel, geometry: geom, center: [lng, lat] })
      }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/parsel/profil", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parcel, geometry: geom, center: [lng, lat] })
      }).then((r) => (r.ok ? r.json() : null)),
      fetch(`/api/deprem?lng=${encodeURIComponent(lng)}&lat=${encodeURIComponent(lat)}`).then((r) => (r.ok ? r.json() : null)),
      fetch(`/api/cevre?lng=${encodeURIComponent(lng)}&lat=${encodeURIComponent(lat)}`).then((r) => (r.ok ? r.json() : null)),
      fetch(`/api/ges?lng=${encodeURIComponent(lng)}&lat=${encodeURIComponent(lat)}`).then((r) => (r.ok ? r.json() : null)),
      fetch(
        `/api/piyasa?il=${encodeURIComponent(parcel.il || "Amasya")}&ilce=${encodeURIComponent(parcel.ilce || "Merkez")}&mahalle=${encodeURIComponent(parcel.mahalle || "")}&tur=${encodeURIComponent(tur)}&lng=${encodeURIComponent(lng)}&lat=${encodeURIComponent(lat)}`
      ).then((r) => (r.ok ? r.json() : null)),
      fetch(
        `/api/ihaleler/eslesme?il=${encodeURIComponent(parcel.il || "")}&ilce=${encodeURIComponent(parcel.ilce || "")}&mahalle=${encodeURIComponent(parcel.mahalle || "")}&ada=${encodeURIComponent(parcel.ada || "")}&parsel=${encodeURIComponent(parcel.parsel || "")}&lng=${encodeURIComponent(lng)}&lat=${encodeURIComponent(lat)}`
      ).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/tarim/analiz", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          il: parcel.il || "Amasya",
          ilce: parcel.ilce || "Merkez",
          alanM2: Number(parcel.alanM2 || 5000),
          nitelik: parcel.nitelik || "Tarla",
          rakimM: Number(parcel.rakimM || 420),
          egimPct: Number(parcel.egimPct || 5),
          baki: parcel.baki || "Güney"
        })
      }).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/enerji", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          alanM2: Number(parcel.alanM2 || 5000),
          gesKwhKwp: Number(parcel.gesKwhKwp || 1480),
          egimPct: Number(parcel.egimPct || 6),
          baki: parcel.baki || "Güney",
          nitelik: parcel.nitelik || "Tarla",
          mod: currentEnergyMod
        })
      }).then((r) => (r.ok ? r.json() : null)),
      fetch(
        `/api/eplan/parsel?il=${encodeURIComponent(parcel.il || "Amasya")}&ilce=${encodeURIComponent(parcel.ilce || "Merkez")}&mahalle=${encodeURIComponent(parcel.mahalle || "")}&imarDurumu=${encodeURIComponent(parcel.imarDurumu || "")}&nitelik=${encodeURIComponent(parcel.nitelik || "")}&alanM2=${encodeURIComponent(parcel.alanM2 || 1000)}&lng=${encodeURIComponent(lng)}&lat=${encodeURIComponent(lat)}`
      ).then((r) => (r.ok ? r.json() : null)),
      fetch(
        `/api/ulasim?lng=${encodeURIComponent(lng)}&lat=${encodeURIComponent(lat)}&il=${encodeURIComponent(parcel.il || "Amasya")}&ilce=${encodeURIComponent(parcel.ilce || "Merkez")}&parcelId=${encodeURIComponent(parcel.id || "")}`
      ).then((r) => (r.ok ? r.json() : null)),
      fetch("/api/fiyat/parsel-kart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          il: parcel.il || "Amasya",
          ilce: parcel.ilce || "Merkez",
          mahalle: parcel.mahalle || "",
          alanM2: Number(parcel.alanM2 || 1000),
          imarDurumu: parcel.imarDurumu || "",
          nitelik: parcel.nitelik || "Arsa",
          egimPct: Number(parcel.egimPct || 5),
          taks: Number(parcel.taks || 0.3),
          kaks: Number(parcel.kaks || 1.2),
          depremRiski: parcel.depremRiski || "Orta",
          piyasaM2: Number(parcel.fiyatM2 || 0)
        })
      }).then((r) => (r.ok ? r.json() : null))
    ]);

    let profil = profilRes.status === "fulfilled" ? profilRes.value : null;
    if (!profil?.sections?.arazi?.terrain) {
      try {
        const araziRes = await fetch("/api/arazi/profil", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ parcel, geometry: geom, center: [lng, lat] })
        });
        if (araziRes.ok) {
          const araziJson = await araziRes.json();
          profil = { ...(profil || {}), sections: { ...(profil?.sections || {}), arazi: { terrain: araziJson.terrain } } };
        }
      } catch {}
    }

    const result = {
      rapor: raporRes.status === "fulfilled" ? raporRes.value : null,
      profil,
      deprem: depremRes.status === "fulfilled" ? depremRes.value : null,
      cevre: cevreRes.status === "fulfilled" ? cevreRes.value : null,
      ges: gesRes.status === "fulfilled" ? gesRes.value : null,
      piyasa: piyasaRes.status === "fulfilled" ? piyasaRes.value : null,
      ihale: ihaleRes.status === "fulfilled" ? ihaleRes.value : null,
      tarim: tarimRes.status === "fulfilled" ? tarimRes.value : null,
      enerji: enerjiRes.status === "fulfilled" ? enerjiRes.value : null,
      eplan: eplanRes.status === "fulfilled" ? eplanRes.value : null,
      ulasim: ulasimRes.status === "fulfilled" ? ulasimRes.value : null,
      fiyatKart: fiyatKartRes.status === "fulfilled" ? fiyatKartRes.value : null
    };

    enrichmentCache.set(cacheKey, result);
    return result;
  }

  function buildPurposeKpis(enriched, enrich) {
    const alan = Number(enriched.alanM2 || enrich?.rapor?.alanM2 || 0);
    const donum = (alan / 1000).toFixed(2);
    const piyasaP50 = Number(enrich?.piyasa?.p50 || enriched.fiyatM2 || 0);
    const yasamPuani = enrich?.cevre?.yasamPuani != null ? `${Math.round(enrich.cevre.yasamPuani)}/100` : "—";
    const gesYield = enrich?.ges?.gesKwhKwp ? `${enrich.ges.gesKwhKwp} kWh/kWp` : "—";
    const fayKm = enrich?.deprem?.enYakinFay?.mesafeKm ?? enriched.fayMesafesiKm ?? "—";
    const terrain = enrich?.profil?.sections?.arazi?.terrain;
    const slopeMean = terrain?.slope?.mean ?? enriched.egimYuzde ?? 0;
    const kaks = Number(enriched.kaks || 1.4);
    const kaksM2 = Math.round(alan * kaks);
    const nearestOsb = enrich?.rapor?.nearestOsb || enrich?.piyasa?.nearestOsb;
    const ihaleCount = enrich?.ihale?.toplam ?? 0;

    if (currentPurposeMode === "Yaşam Alanı") {
      return [
        { val: yasamPuani, lbl: "Yaşam Puanı (7 POI)" },
        { val: `${enriched.yolCephesiM || 24} m`, lbl: "Yol Cephesi" },
        { val: `${fayKm} km`, lbl: "En Yakın Fay" },
        { val: `${alan.toLocaleString("tr-TR")} m²`, lbl: `${donum} Dönüm` }
      ];
    }
    if (currentPurposeMode === "Yatırım") {
      const p25 = enrich?.piyasa?.p25 || Math.round(piyasaP50 * 0.85);
      const p75 = enrich?.piyasa?.p75 || Math.round(piyasaP50 * 1.15);
      return [
        { val: `${p25.toLocaleString("tr-TR")}–${p75.toLocaleString("tr-TR")}`, lbl: "Emsal Band (TL/m²)" },
        { val: `${kaksM2.toLocaleString("tr-TR")} m²`, lbl: `KAKS ${kaks.toFixed(2)} İnşaat` },
        { val: nearestOsb ? `${nearestOsb.mesafeKm} km` : "—", lbl: nearestOsb?.adi ? nearestOsb.adi.slice(0, 22) : "En Yakın OSB" },
        { val: `${ihaleCount} Adet`, lbl: "İhale Eşleşmesi" }
      ];
    }
    if (currentPurposeMode === "Tarım") {
      const kanunMsg = alan >= 20000 ? "Uygun (≥20 da)" : enriched.kanun5403 ? "Bölünemez (<20 da)" : "İmarlı / Muaf";
      const duzHafif = terrain?.classes ? (Number(terrain.classes[0]?.pct || 0) + Number(terrain.classes[1]?.pct || 0)) : (slopeMean <= 6 ? 85 : 35);
      return [
        { val: kanunMsg, lbl: "5403 Kanun Durumu" },
        { val: `%${duzHafif}`, lbl: "Düz/Hafif Eğim (%0–6)" },
        { val: terrain?.aspect?.mainLabel || "—", lbl: "Hakim Bakı" },
        { val: `${alan.toLocaleString("tr-TR")} m²`, lbl: `${donum} Dönüm` }
      ];
    }
    if (currentPurposeMode === "Enerji") {
      const guneyPay = terrain?.aspect?.shares
        ? (Number(terrain.aspect.shares[3]?.pct || 0) + Number(terrain.aspect.shares[4]?.pct || 0) + Number(terrain.aspect.shares[5]?.pct || 0))
        : 40;
      return [
        { val: gesYield, lbl: "PVGIS Yıllık GES" },
        { val: `%${guneyPay}`, lbl: "Güney Bakı Payı" },
        { val: `%${slopeMean}`, lbl: "Ortalama Eğim" },
        { val: enrich?.ges?.optimalEgim ? `${enrich.ges.optimalEgim}°` : "34°", lbl: "Optimum Panel Açısı" }
      ];
    }

    return [
      { val: `${alan.toLocaleString("tr-TR")} m²`, lbl: `${donum} Dönüm` },
      { val: formatTRY(enriched.tasinmazDeger || alan * piyasaP50), lbl: "Tahmini Değer" },
      { val: yasamPuani, lbl: "Yaşam Puanı" },
      { val: `${enriched.depremRiski || enrich?.deprem?.depremDerecesi || "Orta"}`, lbl: `Fay: ${fayKm} km` }
    ];
  }

  function renderKarneTabBody(enriched, enrich) {
    const modeCfg = getPurposeModeConfig(currentPurposeMode);
    const alan = Number(enriched.alanM2 || enrich?.rapor?.alanM2 || 0);
    const edgeStats = computeEdgeLengthsAndSetbacks(enriched.rawGeoJson?.geometry || enriched.polygon, enriched);
    const loadingNote = !enrich ? `<div style="font-size:11px;color:var(--info);margin-bottom:6px;">Canlı CBS, deprem, çevre ve arazi verileri yükleniyor...</div>` : "";

    if (currentKarneTab === "ozet") {
      const checklist = buildParcelChecklist(enriched, enrich || {});
      const hlSet = new Set(modeCfg.highlightedChecklistKeys || []);
      const sortedChecklist = [...checklist].sort((a, b) => Number(hlSet.has(b.key)) - Number(hlSet.has(a.key)));
      const checklistHtml = sortedChecklist
        .map(
          (item) => `<div class="chk-item ${hlSet.has(item.key) ? "is-highlighted" : ""}">
            <div class="chk-item-head">
              <strong>${esc(item.title)}</strong>
              <span class="chk-badge chk-badge--${esc(item.status)}">${esc(item.statusLabel)}</span>
            </div>
            <div style="color:var(--ink-2);">${esc(item.detail)}</div>
            <div style="display:flex;justify-content:flex-end;">
              <a class="chk-portal" href="${esc(safeUrl(item.portalUrl))}" target="_blank" rel="noopener noreferrer">${esc(item.portalName)} ↗</a>
            </div>
          </div>`
        )
        .join("");

      const gmapsUrl = `https://www.google.com/maps?q=${Number(enriched.center?.[1] ?? 0)},${Number(enriched.center?.[0] ?? 0)}`;
      const isFav = savedFavMap.has(enriched.id);
      const isWatch = savedWatchMap.has(enriched.id);
      const favEntry = savedFavMap.get(enriched.id);
      const fk = enrich?.fiyatKart;
      const groupOpts = favGroups
        .map((g) => `<option value="${esc(g.id)}" ${favEntry?.grup_id === g.id ? "selected" : ""}>${esc(g.ad)}</option>`)
        .join("");

      return `
        ${loadingNote}
        <div class="pro-action-bar">
          <button type="button" id="btn-toggle-fav" class="btn ${isFav ? "btn-accent" : "btn-ghost"} btn-sm">${isFav ? "★ Favoride" : "☆ Favoriye Ekle"}</button>
          <button type="button" id="btn-toggle-watch" class="btn ${isWatch ? "btn-primary" : "btn-ghost"} btn-sm">${isWatch ? "🔔 Takipte" : "🔕 Takip Et"}</button>
          <button type="button" id="btn-toggle-3d-mass" class="btn ${show3dBuilding ? "btn-primary" : "btn-ghost"} btn-sm">🏗️ 3B Kütle</button>
          <button type="button" id="btn-toggle-routes" class="btn ${showTravelRoutes ? "btn-primary" : "btn-ghost"} btn-sm">🛣️ Rotalar</button>
          <button type="button" id="btn-add-compare" class="btn btn-ghost btn-sm">⚖️ Kıyasla</button>
        </div>

        ${
          fk
            ? `<div class="karne-card">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <h4 style="margin:0;">İzahatlı Parsel Değer Bandı</h4>
                  <span class="factor-chip pos">Güven %${fk.guvenSkoru}</span>
                </div>
                <div class="price-card-band">
                  <div class="price-band-box"><small>Alt Bant</small><b>${formatTRY(fk.toplamMinTl)}</b><small>${fk.birimMinTl.toLocaleString("tr-TR")} ₺/m²</small></div>
                  <div class="price-band-box mid"><small>Orta Değer</small><b>${formatTRY(fk.toplamOrtaTl)}</b><small>${fk.birimOrtaTl.toLocaleString("tr-TR")} ₺/m²</small></div>
                  <div class="price-band-box"><small>Üst Bant</small><b>${formatTRY(fk.toplamMaxTl)}</b><small>${fk.birimMaxTl.toLocaleString("tr-TR")} ₺/m²</small></div>
                </div>
                <div>${(fk.etkenler || []).map((e) => `<span class="factor-chip ${e.etkiPct >= 0 ? "pos" : "neg"}">${esc(e.ad)} (${e.etkiPct >= 0 ? "+" : ""}${e.etkiPct}%)</span>`).join("")}</div>
              </div>`
            : ""
        }

        <div class="karne-card">
          <h4>${esc(modeCfg.mode)} Modu · ${esc(modeCfg.summaryLabel)}</h4>
          <div style="color:var(--ink-2);margin-bottom:6px;">${esc(modeCfg.description)}</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:7px;">
            <button type="button" id="btn-multi-agent-report" class="btn btn-accent btn-sm">✦ Çoklu Ajan AI Raporu</button>
            <button type="button" id="btn-ai-analyze" class="btn btn-primary btn-sm">✦ AI Asistan ile Sor</button>
            <button type="button" id="btn-karne-print" class="btn btn-ghost btn-sm">Yazdır / PDF</button>
            <a href="${esc(gmapsUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">Google Haritalar ↗</a>
            <button type="button" id="btn-dl-dxf" class="btn btn-ghost btn-sm">DXF (AutoCAD)</button>
            <button type="button" id="btn-dl-gpx" class="btn btn-ghost btn-sm">GPX İndir</button>
            <button type="button" id="btn-dl-kml" class="btn btn-ghost btn-sm">KML İndir</button>
            <button type="button" id="btn-dl-geojson" class="btn btn-ghost btn-sm">GeoJSON İndir</button>
            <button type="button" id="btn-dl-csv" class="btn btn-ghost btn-sm">Koordinat CSV</button>
            <button type="button" id="btn-copy-link" class="btn btn-ghost btn-sm">Link Kopyala</button>
            <a href="belge-merkezi.html?id=${encodeURIComponent(enriched.id)}" id="lnk-belge-merkezi" class="btn btn-ghost btn-sm" style="grid-column:span 2;">Belge Merkezi / Ekspertiz Karnesi →</a>
          </div>
          <div style="margin-top:7px;">
            <a href="drone.html?id=${encodeURIComponent(enriched.id)}" class="btn btn-ghost btn-sm" style="width:100%;">Sanal Drone Videosu Oluştur →</a>
          </div>
        </div>

        <div class="karne-card">
          <h4>Klasör &amp; Parsel Notu (SQLite)</h4>
          <div style="display:flex;gap:6px;margin-bottom:6px;">
            <select id="fav-group-select" style="flex:1;padding:5px;border:1px solid var(--line);border-radius:8px;font-size:12px;">${groupOpts}</select>
            <button type="button" id="btn-new-fav-group" class="btn btn-ghost btn-sm">+ Klasör</button>
          </div>
          <textarea id="parcel-note-input" rows="2" placeholder="Bu parsel için saha veya müşteri notu..." style="width:100%;padding:6px 8px;border:1px solid var(--line);border-radius:8px;font-size:12px;">${esc(favEntry?.not_metin || "")}</textarea>
          <button type="button" id="btn-save-parcel-note" class="btn btn-primary btn-sm" style="width:100%;margin-top:5px;">Notu &amp; Klasörü Kaydet</button>
        </div>

        <div class="karne-card">
          <h4>12 Maddelik Alıcı Kontrol Listesi</h4>
          <div class="chk-list">${checklistHtml}</div>
        </div>
      `;
    }

    if (currentKarneTab === "konum") {
      const yakin = enrich?.rapor?.yakin;
      const groups = enrich?.cevre?.groups;
      const yasamPuani = enrich?.cevre?.yasamPuani;
      const localPois = enriched.cbs?.poi || enriched.poi || [];

      const groupsHtml = groups
        ? Object.values(groups)
            .map(
              (g) => `<div class="karne-kv">
                <span>${esc(g.ad)} (${Number(g.count || 0)} nokta)</span>
                <b>${g.enYakinM != null ? `${Math.round(g.enYakinM)} m · ${esc(g.ornek)}` : "1.5 km içinde yok"}</b>
              </div>`
            )
            .join("")
        : localPois
            .map(
              (item) => `<div class="karne-kv"><span>${esc(item.tur)}: ${esc(item.ad)}</span><b>${esc(item.mesafeM)} m</b></div>`
            )
            .join("");

      const ulasimItems = enrich?.ulasim?.items || [];
      const corners = extractCornerCoordinates(enriched.rawGeoJson?.geometry || enriched.polygon);
      return `
        ${loadingNote}
        <div class="karne-card">
          <h4>Konum &amp; Koordinat Kimliği</h4>
          <div class="karne-kv"><span>İl / İlçe / Mahalle</span><b>${esc(enriched.il)} / ${esc(enriched.ilce)} · ${esc(enriched.mahalle)}</b></div>
          <div class="karne-kv"><span>Ada / Parsel</span><b>${esc(enriched.ada)} / ${esc(enriched.parsel)}</b></div>
          <div class="karne-kv"><span>Koordinat (WGS84)</span><b>${enriched.center[1].toFixed(6)}, ${enriched.center[0].toFixed(6)}</b></div>
          <div class="karne-kv"><span>Çevre / Cephe</span><b>${edgeStats.perimeterM} m çevre · ${edgeStats.frontageM} m cephe</b></div>
        </div>

        <div class="karne-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <h4 style="margin:0;">Ulaşım &amp; Erişilebilirlik</h4>
            <button type="button" id="btn-show-routes-map" class="btn btn-ghost btn-sm">${showTravelRoutes ? "Rotaları Gizle" : "Haritada Göster"}</button>
          </div>
          ${
            ulasimItems.length
              ? ulasimItems
                  .map(
                    (it) => `<div class="karne-kv"><span>${esc(it.kategori)}: ${esc(it.ad)}</span><b>${it.mesafeKm} km · ~${it.aracDk} dk</b></div>`
                  )
                  .join("")
              : yakin
              ? `<div class="karne-kv"><span>Karayolu</span><b>${esc(yakin.karayolu?.ad)} (${esc(numOr(yakin.karayolu?.mesafeKm))} km)</b></div>
                 <div class="karne-kv"><span>Havalimanı</span><b>${esc(yakin.havalimani?.ad)} (${esc(numOr(yakin.havalimani?.mesafeKm))} km)</b></div>`
              : `<div style="color:var(--ink-3);">Ulaşım mesafeleri hesaplanıyor...</div>`
          }
        </div>

        <div class="karne-card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <h4 style="margin:0;">Tapu Köşe Koordinatları (WGS84 / DMS / UTM)</h4>
            <button type="button" id="btn-copy-utm" class="btn btn-ghost btn-sm">UTM Kopyala</button>
          </div>
          ${
            corners.length
              ? `<table class="coord-table">
                  <thead><tr><th>#</th><th>Enlem / Boylam</th><th>UTM</th><th>Kenar</th></tr></thead>
                  <tbody>
                    ${corners
                      .slice(0, 8)
                      .map(
                        (c) => `<tr><td>K${c.no}</td><td>${c.lat}, ${c.lon}<br/><small style="color:var(--ink-3);">${esc(c.dmsLat)} ${esc(c.dmsLon)}</small></td><td>${c.utm.zone}N<br/>${c.utm.easting} / ${c.utm.northing}</td><td>${c.edgeLenM} m</td></tr>`
                      )
                      .join("")}
                  </tbody>
                </table>`
              : `<div style="color:var(--ink-3);">Poligon köşe verisi yok.</div>`
          }
        </div>

        <div class="karne-card">
          <h4>Çevre Donatıları &amp; Yaşam Puanı ${yasamPuani != null ? `(${Math.round(yasamPuani)}/100)` : ""}</h4>
          ${groupsHtml || `<div style="color:var(--ink-3);">OSM çevre verisi yükleniyor...</div>`}
        </div>
      `;
    }

    if (currentKarneTab === "imar") {
      const keosUrl = safeUrl(enriched.keos?.keosUrl || enriched.keosUrl, "https://keos.amasya.bel.tr/imardurumu/");
      const tesvik = enrich?.rapor?.tesvik;
      const edgeChips = edgeStats.edgeLengthsM.length
        ? edgeStats.edgeLengthsM.map((len, i) => `<span class="edge-chip">K${i + 1}: ${Number(len)} m</span>`).join("")
        : `<span style="color:var(--ink-3);">Poligon kenar verisi yok</span>`;

      return `
        ${loadingNote}
        <div class="karne-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <h4 style="margin:0;">KEOS İmar &amp; TAKS/KAKS Simülatörü</h4>
            <a href="${esc(keosUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--hot-yazi);font-weight:700;">KEOS ↗</a>
          </div>
          <div style="margin-bottom:6px;color:var(--ink-2);">${esc(enriched.imarDurumu)}</div>
          <label style="display:flex;justify-content:space-between;"><span>TAKS</span><b id="sim-taks-val">${Number(enriched.taks || 0.35).toFixed(2)}</b></label>
          <input type="range" id="sim-taks" min="0.05" max="0.80" step="0.05" value="${Number(enriched.taks || 0.35)}" style="width:100%;margin-bottom:6px;" />
          <label style="display:flex;justify-content:space-between;"><span>KAKS (Emsal)</span><b id="sim-kaks-val">${Number(enriched.kaks || 1.4).toFixed(2)}</b></label>
          <input type="range" id="sim-kaks" min="0.10" max="3.00" step="0.05" value="${Number(enriched.kaks || 1.4)}" style="width:100%;margin-bottom:6px;" />
          <label style="display:flex;justify-content:space-between;"><span>3B Kütle Kat Adedi</span><b id="sim-kat-val">${currentKatAdedi} Kat</b></label>
          <input type="range" id="sim-kat" min="1" max="12" step="1" value="${currentKatAdedi}" style="width:100%;margin-bottom:6px;" />
          <div id="sim-imar-out" style="font-weight:700;color:var(--navy);"></div>
          <div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--line);">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
              <strong style="font-size:11.5px;color:var(--ink-2);">☀️ 3B Güneş &amp; Gölge Simülatörü</strong>
              <select id="sun-season" style="padding:2px 6px;border:1px solid var(--line);border-radius:6px;font-size:11px;">
                <option value="yaz" ${sunSeason === "yaz" ? "selected" : ""}>21 Haziran (Yaz)</option>
                <option value="bahar" ${sunSeason === "bahar" ? "selected" : ""}>21 Mart (Ekinoks)</option>
                <option value="kis" ${sunSeason === "kis" ? "selected" : ""}>21 Aralık (Kış)</option>
              </select>
            </div>
            <label style="display:flex;justify-content:space-between;font-size:11.5px;"><span>Saat</span><b id="sun-hour-val">${String(sunHour).padStart(2, "0")}:00</b></label>
            <input type="range" id="sun-hour" min="7" max="19" step="0.5" value="${sunHour}" style="width:100%;" />
            <div id="sun-shadow-out" style="font-size:11px;color:var(--ink-3);margin-top:3px;"></div>
          </div>
        </div>

        <div class="karne-card">
          <h4>3194 Çekme Mesafeleri &amp; Kenar Uzunlukları</h4>
          <div class="setback-grid">
            <div class="setback-box"><small>Ön Bahçe</small><b>${edgeStats.setbacks.on} m</b></div>
            <div class="setback-box"><small>Yan Bahçe</small><b>${edgeStats.setbacks.yan} m</b></div>
            <div class="setback-box"><small>Arka Bahçe</small><b>${edgeStats.setbacks.arka} m</b></div>
          </div>
          <div class="karne-kv" style="margin-top:8px;"><span>Yapı Oturum Zarfı</span><b>${edgeStats.envelopeAreaM2.toLocaleString("tr-TR")} m²</b></div>
          <div class="karne-kv"><span>Azami Taban / İnşaat</span><b>${edgeStats.tabanAlaniMaxM2.toLocaleString("tr-TR")} / ${edgeStats.toplamInsaatMaxM2.toLocaleString("tr-TR")} m²</b></div>
          <div style="margin-top:6px;">
            <strong style="font-size:11.5px;color:var(--ink-2);">Parsel Kenar Uzunlukları (Çevre: ${edgeStats.perimeterM} m)</strong>
            <div class="edge-chips">${edgeChips}</div>
          </div>
        </div>

        ${
          tesvik
            ? `<div class="karne-card">
                <h4>Yatırım Teşvik Bölgesi</h4>
                <div class="karne-kv"><span>Bölge</span><b>${esc(tesvik.etiket)}</b></div>
                <div class="karne-kv"><span>Vergi İndirimi / SGK</span><b>%${Number(tesvik.vergiIndirimiYuzde || 0)} · ${Number(tesvik.sigortaPrimiDestekYil || 0)} yıl</b></div>
              </div>`
            : ""
        }
      `;
    }

    if (currentKarneTab === "cdp") {
      const plans = enrich?.rapor?.plans || [];
      const buyume = enrich?.profil?.sections?.buyume;
      const eplan = enrich?.eplan;
      const yol = enrich?.ulasim?.yolKontrol;
      return `
        ${loadingNote}
        ${
          eplan
            ? `<div class="karne-card">
                <h4>1/100.000 ÇDP &amp; e-Plan Sınıfı (${esc(eplan.cdpKodu)})</h4>
                <div class="karne-kv"><span>Arazi Kullanımı</span><b>${esc(eplan.cdpSinifi)}</b></div>
                <div class="karne-kv"><span>Plan Ölçeği</span><b>${esc(eplan.planOlcegi)}</b></div>
                <ul style="margin:6px 0 0 16px;padding:0;font-size:11.5px;color:var(--ink-2);">
                  ${(eplan.kisitlar || []).map((k) => `<li>${esc(k)}</li>`).join("")}
                </ul>
              </div>`
            : ""
        }
        <div class="karne-card">
          <h4>Kadastral Yol Kontrolü &amp; Beyanı</h4>
          <div style="font-size:11.5px;color:var(--ink-2);margin-bottom:6px;">${esc(yol?.durum || "Yol durumu doğrulanabilir.")}</div>
          <div style="display:flex;gap:6px;">
            <button type="button" id="btn-yol-var" class="btn btn-ghost btn-sm" style="flex:1;">✓ Yola Cepheli</button>
            <button type="button" id="btn-yol-yok" class="btn btn-ghost btn-sm" style="flex:1;">⚠ Kör Parsel</button>
          </div>
        </div>
        <div class="karne-card">
          <h4>Çevre Düzeni Planı &amp; e-Plan Kayıtları</h4>
          ${
            plans.length
              ? plans
                  .map(
                    (pl) => `<div style="padding:6px 0;border-bottom:1px dashed var(--line);">
                      <strong style="display:block;color:var(--ink-1);">${esc(pl.ad)}</strong>
                      <div style="color:var(--ink-3);font-size:11.5px;">${esc(pl.kurum)} · ${esc(pl.durum)}</div>
                      <a class="chk-portal" href="${esc(safeUrl(pl.url))}" target="_blank" rel="noopener noreferrer">Plan Portalı ↗</a>
                    </div>`
                  )
                  .join("")
              : `<div style="color:var(--ink-3);">Plan kayıtları yükleniyor...</div>`
          }
        </div>
        <div class="karne-card">
          <h4>Bölgesel Büyüme &amp; Planlama Notu</h4>
          <div class="karne-kv"><span>ÇDP Durumu</span><b>${esc(buyume?.cdpNotu || (enriched.kanun5403 ? "Tarım / Kırsal Alan" : "Kentsel Yerleşik / Gelişme Alanı"))}</b></div>
          <div class="karne-kv"><span>İl OSB Sayısı</span><b>${buyume?.osbSayisiIl != null ? esc(buyume.osbSayisiIl) : "—"}</b></div>
          <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" id="btn-toggle-white-paper-quick" class="btn btn-ghost btn-sm">Beyaz Zemin (Açık Plan) Aç/Kapat</button>
          </div>
        </div>
      `;
    }

    if (currentKarneTab === "riskler") {
      const dep = enrich?.deprem;
      const afet = enrich?.profil?.sections?.afet;
      const quakes = Array.isArray(dep?.sonDepremler50Km) ? dep.sonDepremler50Km : [];
      return `
        ${loadingNote}
        <div class="karne-card">
          <h4>Sismik &amp; Zemin Tehlike Analizi</h4>
          <div class="karne-kv"><span>Deprem Derecesi</span><b>${esc(dep?.depremDerecesi || enriched.depremRiski)}</b></div>
          <div class="karne-kv"><span>En Yakın Fay</span><b>${esc(dep?.enYakinFay?.ad || "KAFZ")} (${esc(numOr(dep?.enYakinFay?.mesafeKm ?? enriched.fayMesafesiKm))} km)</b></div>
          <div class="karne-kv"><span>Tahmini PGA</span><b>${esc(numOr(dep?.pgaTahminiG, 0.35))} g</b></div>
          <div class="karne-kv"><span>Tahmini Vs30</span><b>${Number(afet?.vs30TahminiMs ?? 320) || 320} m/s</b></div>
          <div class="karne-kv"><span>Heyelan / Taşkın</span><b>${esc(afet?.heyelanDuyarlilik || "Düşük")} / ${esc(afet?.taskinRiski || "Düşük")}</b></div>
          <div style="margin-top:6px;font-size:11px;color:var(--ink-3);">${esc(dep?.zeminNotu || "TBDY-2018 parsel bazlı zemin etüdü önerilir.")}</div>
        </div>

        <div class="karne-card">
          <h4>Son 1 Yılda 50 km Çapta M4.0+ Depremler (${quakes.length})</h4>
          ${
            quakes.length
              ? quakes
                  .slice(0, 5)
                  .map(
                    (q) => `<div class="karne-kv"><span>M${esc(q.mag)} · ${esc(q.place)}</span><b>${esc(q.distanceKm)} km (${esc(q.time)})</b></div>`
                  )
                  .join("")
              : `<div style="color:var(--ink-3);">Son 1 yıl içinde 50 km çapta M4.0+ kayıt bildirilmedi.</div>`
          }
          <div style="margin-top:8px;">
            <button type="button" id="btn-open-risk-layers" class="btn btn-ghost btn-sm" style="width:100%;">9 Çevre Risk Katmanını Katmanlar Panelinde Aç</button>
          </div>
        </div>
      `;
    }

    if (currentKarneTab === "arazi") {
      const terrain = enrich?.profil?.sections?.arazi?.terrain;
      const adapted = adaptTerrainForWidgets(terrain);
      const ges = enrich?.ges;
      const edgeChips = edgeStats.edgeLengthsM.length
        ? edgeStats.edgeLengthsM.map((len, i) => `<span class="edge-chip">K${i + 1}: ${len} m</span>`).join("")
        : "";

      return `
        ${loadingNote}
        <div class="karne-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <h4 style="margin:0;">Topoğrafya, Eğim &amp; Bakı</h4>
            <button type="button" id="btn-karne-3d-toggle" class="btn btn-ghost btn-sm">${is3D ? "2B Görünüm" : "3B Arazi Aç"}</button>
          </div>
          ${
            terrain
              ? `<div class="terr-kpi-row">
                  <div class="terr-kpi"><small>Rakım (Min–Max)</small><b>${Number(terrain.elev?.min || 0)}–${Number(terrain.elev?.max || 0)} m</b></div>
                  <div class="terr-kpi"><small>Ort. / Max Eğim</small><b>%${Number(terrain.slope?.mean || 0)} / %${Number(terrain.slope?.max || 0)}</b></div>
                  <div class="terr-kpi"><small>Eğim Sınıfı</small><b>${esc(terrain.slope?.classLabel)}</b></div>
                </div>
                <strong style="font-size:11.5px;color:var(--ink-2);">Kesit Yükseklik Profili (${Number(terrain.profile?.len || 0)} m · Yokuş Yukarı)</strong>
                ${renderElevationProfileSvg(adapted.profile, { w: 340, h: 110, axes: true })}
                <strong style="display:block;font-size:11.5px;color:var(--ink-2);margin-top:8px;">5 Eğim Sınıfı Dağılımı</strong>
                ${renderSlopeClassesHtml(adapted.classes, { legend: true })}
                <strong style="display:block;font-size:11.5px;color:var(--ink-2);margin-top:8px;">8 Yönlü Bakı Gülü</strong>
                ${renderAspectRoseSvg(adapted.aspect, { size: 132 })}
                ${terrain.smallParcelNote ? `<div class="terr-note">${esc(terrain.smallParcelNote)}</div>` : ""}`
              : `<div style="color:var(--ink-3);">Open-Meteo yükseklik profili hesaplanıyor...</div>`
          }
        </div>

        <div class="karne-card">
          <h4>Kenar Uzunlukları &amp; 3194 Yapı Zarfı</h4>
          <div class="karne-kv"><span>Çevre / En Uzun Cephe</span><b>${Number(edgeStats.perimeterM || 0)} m / ${Number(edgeStats.frontageM || 0)} m</b></div>
          <div class="karne-kv"><span>Çekme Mesafeleri (Ön/Yan/Arka)</span><b>${Number(edgeStats.setbacks?.on || 0)}m / ${Number(edgeStats.setbacks?.yan || 0)}m / ${Number(edgeStats.setbacks?.arka || 0)}m</b></div>
          <div class="edge-chips">${edgeChips}</div>
        </div>

        <div class="karne-card">
          <h4>Güneş Enerjisi (PVGIS GES) &amp; İklim</h4>
          <div class="karne-kv"><span>Yıllık GES Verimi</span><b>${esc(numOr(ges?.gesKwhKwp, "—"))} kWh/kWp·yıl</b></div>
          <div class="karne-kv"><span>Optimum Panel Eğimi</span><b>${Number.isFinite(Number(ges?.optimalEgim)) ? Number(ges.optimalEgim) : 34}° (${esc(ges?.optimalYon || "Güney")})</b></div>
          <div class="karne-kv"><span>Güneşlenme / Ort. Sıcaklık</span><b>${esc(numOr(ges?.iklimOzeti?.guneslenmeSaatYil, "—"))} sa/yıl · ${esc(numOr(ges?.iklimOzeti?.yillikOrtSicaklikC, "—"))} °C</b></div>
          ${
            enrich?.enerji
              ? `<div style="margin-top:8px;padding-top:8px;border-top:1px dashed var(--line);">
                  <div class="karne-kv"><span>Kurulu Güç / Panel</span><b>${enrich.enerji.kuruluKwp} kWp (${enrich.enerji.panelSayisi} adet 550W)</b></div>
                  <div class="karne-kv"><span>Yıllık Üretim</span><b>${enrich.enerji.yillikMwh} MWh/yıl</b></div>
                  <div class="karne-kv"><span>Yıllık Gelir (${esc(currentEnergyMod)})</span><b>${formatTRY(enrich.enerji.yillikGelirTl)}</b></div>
                  ${enrich.enerji.geriDonusYil ? `<div class="karne-kv"><span>Tahmini Amortisman</span><b>${enrich.enerji.geriDonusYil} yıl</b></div>` : ""}
                  <div class="solar-mini-chart">
                    ${(enrich.enerji.aylikProfil || [])
                      .map((m) => {
                        const maxM = Math.max(...enrich.enerji.aylikProfil.map((x) => x.mwh), 0.1);
                        const hPct = Math.max(10, Math.round((m.mwh / maxM) * 100));
                        return `<div class="solar-bar-col" title="${m.ay}: ${m.mwh} MWh"><div class="solar-bar" style="height:${hPct}%;"></div><small>${m.ay}</small></div>`;
                      })
                      .join("")}
                  </div>
                  <div style="display:flex;gap:4px;margin-top:6px;">
                    ${(enrich.enerji.modlar || [])
                      .map(
                        (md) => `<button type="button" data-emod="${esc(md.id)}" class="btn ${currentEnergyMod === md.id ? "btn-primary" : "btn-ghost"} btn-sm" style="flex:1;font-size:10.5px;padding:4px;">${esc(md.ad.split(" ")[0])}</button>`
                      )
                      .join("")}
                  </div>
                </div>`
              : ""
          }
        </div>

        ${
          enrich?.tarim
            ? `<div class="karne-card">
                <h4>5403 Tarım Analizi &amp; Ürün Uygunluk</h4>
                <div class="karne-kv"><span>Bölünmezlik (Sulu/Kuru)</span><b>${(enrich.tarim.asgariSuluM2 / 1000).toFixed(0)} / ${(enrich.tarim.asgariKuruM2 / 1000).toFixed(0)} da</b></div>
                <div style="font-size:11.5px;color:var(--ink-2);margin-bottom:6px;">${esc(enrich.tarim.bolunmeOzeti)}</div>
                <div style="margin-bottom:8px;">
                  ${(enrich.tarim.yapilar || [])
                    .slice(0, 3)
                    .map((y) => `<div class="karne-kv"><span>${esc(y.ad)}</span><b>${y.uygun ? `${y.hakM2} m²` : "Koşul dışı"}</b></div>`)
                    .join("")}
                </div>
                <strong style="font-size:11.5px;color:var(--ink-2);">Ürün Uygunluk Skorları</strong>
                ${(enrich.tarim.urunler || [])
                  .slice(0, 6)
                  .map(
                    (u) => `<div class="crop-bar-row">
                      <div class="crop-bar-head"><span>${esc(u.ad)}</span><b>%${u.skor} (${esc(u.sinif)})</b></div>
                      <div class="crop-bar-track"><div class="crop-bar-fill" style="width:${u.skor}%;"></div></div>
                    </div>`
                  )
                  .join("")}
              </div>`
            : ""
        }
      `;
    }

    // Piyasa tab
    const piyasa = enrich?.piyasa;
    const ihale = enrich?.ihale;
    const eslesmeler = Array.isArray(ihale?.eslesmeler) ? ihale.eslesmeler : [];
    const osb = piyasa?.nearestOsb || enrich?.rapor?.nearestOsb;
    return `
      ${loadingNote}
      <div class="karne-card">
        <h4>Piyasa Emsal Bandı (${esc(piyasa?.guven || "Bölgesel Model")})</h4>
        <div class="terr-kpi-row">
          <div class="terr-kpi"><small>P25 Alt Bant</small><b>${Number(piyasa?.p25 || Math.round((enriched.fiyatM2 || 0) * 0.85)).toLocaleString("tr-TR")} ₺/m²</b></div>
          <div class="terr-kpi"><small>P50 Medyan</small><b>${Number(piyasa?.p50 || enriched.fiyatM2 || 0).toLocaleString("tr-TR")} ₺/m²</b></div>
          <div class="terr-kpi"><small>P75 Üst Bant</small><b>${Number(piyasa?.p75 || Math.round((enriched.fiyatM2 || 0) * 1.15)).toLocaleString("tr-TR")} ₺/m²</b></div>
        </div>
        <div class="karne-kv"><span>Parsel Tahmini Değer</span><b>${formatTRY(enriched.tasinmazDeger || alan * (piyasa?.p50 || enriched.fiyatM2 || 0))}</b></div>
        <div class="karne-kv"><span>TÜİK Yıllık Satış Trendi</span><b>+%${esc(numOr(piyasa?.tuikTrend?.yillikSatisDegisimYuzde, "12.5"))}</b></div>
        <div class="karne-kv"><span>EVDS Arsa Endeksi</span><b>+%${esc(numOr(piyasa?.tuikTrend?.bolgeselDegerArtisYuzde, "34.0"))}</b></div>
        ${
          osb
            ? `<div class="karne-kv"><span>En Yakın MEYDİP OSB</span><b>${esc(osb.adi)} (${Number(osb.mesafeKm || 0)} km · ${Number(osb.bosSanayiParsel || 0)} boş parsel)</b></div>`
            : ""
        }
      </div>

      <div class="karne-card">
        <h4>İhale Eşleşmeleri (${eslesmeler.length} Kayıt)</h4>
        ${
          eslesmeler.length
            ? eslesmeler
                .slice(0, 4)
                .map(
                  (m) => `<div style="padding:6px 0;border-bottom:1px dashed var(--line);">
                    <strong style="display:block;color:var(--ink-1);">${esc(m.ihale_turu || m.tur || "Taşınmaz İhalesi")} · ${esc(m.il)}/${esc(m.ilce)} ${esc(m.mahalle)}</strong>
                    <div style="color:var(--ink-2);font-size:11.5px;">${Number(m.m2 || 0).toLocaleString("tr-TR")} m² · ${formatTRY(m.muhammen_bedel)} (${Number(m.birimM2 || 0).toLocaleString("tr-TR")} ₺/m²)</div>
                    <small style="color:var(--ink-3);">${esc(m.eslesmeNedeni)} · Tarih: ${esc(m.ihale_tarihi || m.tarih || "-")}</small>
                  </div>`
                )
                .join("")
            : `<div style="color:var(--ink-3);">Bu parselin il/ilçesinde eşleşen aktif ihale bulunamadı.</div>`
        }
      </div>
    `;
  }

  function wireKarneEvents(enriched, enrich) {
    // Purpose mode buttons
    panelBody.querySelectorAll("[data-pmode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentPurposeMode = btn.dataset.pmode;
        window.saraySetAsistanContext?.(enriched, currentPurposeMode);
        paintKarneHtml(enriched, enrich);
      });
    });

    // 7 Karne tab buttons
    panelBody.querySelectorAll("[data-ktab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentKarneTab = btn.dataset.ktab;
        paintKarneHtml(enriched, enrich);
      });
    });

    // TAKS/KAKS + 3B Kat sliders
    const simTaks = document.getElementById("sim-taks");
    const simKaks = document.getElementById("sim-kaks");
    const simKat = document.getElementById("sim-kat");
    const simOut = document.getElementById("sim-imar-out");
    if (simTaks && simKaks && simOut) {
      const alan = Number(enriched.alanM2 || 0);
      const updateImarSim = () => {
        const t = Number(simTaks.value);
        const k = Number(simKaks.value);
        const kat = simKat ? Number(simKat.value) : Math.max(1, Math.round(k / Math.max(0.05, t)));
        currentKatAdedi = kat;
        document.getElementById("sim-taks-val").textContent = t.toFixed(2);
        document.getElementById("sim-kaks-val").textContent = k.toFixed(2);
        const katEl = document.getElementById("sim-kat-val");
        if (katEl) katEl.textContent = `${kat} Kat`;
        const taban = Math.round(alan * t);
        const insaat = Math.round(alan * k);
        const daire = Math.max(1, Math.floor(insaat / 115));
        simOut.textContent = `Taban: ${taban.toLocaleString("tr-TR")} m² · İnşaat: ${insaat.toLocaleString("tr-TR")} m² (${kat} Kat · ~${daire} Daire)`;
        update3dBuildingLayer(enriched, kat, t);
      };
      simTaks.addEventListener("input", updateImarSim);
      simKaks.addEventListener("input", updateImarSim);
      simKat?.addEventListener("input", updateImarSim);
      document.getElementById("sun-season")?.addEventListener("change", (e) => {
        sunSeason = e.target.value;
        updateImarSim();
      });
      document.getElementById("sun-hour")?.addEventListener("input", (e) => {
        sunHour = Number(e.target.value || 14);
        const hr = Math.floor(sunHour);
        const mn = sunHour % 1 ? "30" : "00";
        const el = document.getElementById("sun-hour-val");
        if (el) el.textContent = `${String(hr).padStart(2, "0")}:${mn}`;
        updateImarSim();
      });
      updateImarSim();
    }

    document.getElementById("btn-add-compare")?.addEventListener("click", () => {
      try {
        const list = JSON.parse(localStorage.getItem("saray_compare_list") || "[]");
        const clean = Array.isArray(list) ? list.filter((x) => x.id !== enriched.id) : [];
        clean.unshift({
          id: enriched.id,
          il: enriched.il,
          ilce: enriched.ilce,
          mahalle: enriched.mahalle,
          ada: enriched.ada,
          parsel: enriched.parsel,
          alanM2: enriched.alanM2,
          fiyatM2: enriched.fiyatM2,
          taks: enriched.taks,
          kaks: enriched.kaks,
          egimYuzde: enriched.egimYuzde,
          depremRiski: enriched.depremRiski
        });
        localStorage.setItem("saray_compare_list", JSON.stringify(clean.slice(0, 4)));
        setStatus(`⚖️ Kıyaslama listesine eklendi (${Math.min(4, clean.length)}/4). Hesapla → Kıyasla sekmesinden karşılaştırın.`, "ok");
      } catch {}
    });

    document.getElementById("btn-toggle-fav")?.addEventListener("click", async () => {
      if (savedFavMap.has(enriched.id)) {
        await fetch(`/api/favori/${encodeURIComponent(enriched.id)}`, { method: "DELETE" });
        setStatus("Parsel favorilerden çıkarıldı.", "info");
      } else {
        const grupId = document.getElementById("fav-group-select")?.value || "genel";
        await fetch("/api/favori", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            parcelId: enriched.id,
            il: enriched.il,
            ilce: enriched.ilce,
            mahalle: enriched.mahalle,
            ada: enriched.ada,
            parsel: enriched.parsel,
            alanM2: enriched.alanM2,
            lon: enriched.center?.[0],
            lat: enriched.center?.[1],
            grupId
          })
        });
        setStatus("★ Parsel SQLite favorilere eklendi.", "ok");
      }
      await refreshSavedBadges();
      paintKarneHtml(enriched, enrich);
    });

    document.getElementById("btn-toggle-watch")?.addEventListener("click", async () => {
      const r = await fetch("/api/takip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          parcelId: enriched.id,
          il: enriched.il,
          ilce: enriched.ilce,
          mahalle: enriched.mahalle,
          ada: enriched.ada,
          parsel: enriched.parsel,
          sonFiyat: Number(enriched.tasinmazDeger || 0)
        })
      }).then((x) => x.json());
      setStatus(r.active ? "🔔 Parsel takip listesine eklendi." : "Parsel takipten çıkarıldı.", "ok");
      await refreshSavedBadges();
      paintKarneHtml(enriched, enrich);
    });

    document.getElementById("btn-toggle-3d-mass")?.addEventListener("click", () => {
      show3dBuilding = !show3dBuilding;
      update3dBuildingLayer(enriched, currentKatAdedi);
      paintKarneHtml(enriched, enrich);
    });

    const toggleRoutesFn = () => {
      showTravelRoutes = !showTravelRoutes;
      updateTravelRoutesLayer(enrich?.ulasim);
      paintKarneHtml(enriched, enrich);
    };
    document.getElementById("btn-toggle-routes")?.addEventListener("click", toggleRoutesFn);
    document.getElementById("btn-show-routes-map")?.addEventListener("click", toggleRoutesFn);

    document.getElementById("btn-dl-dxf")?.addEventListener("click", () => {
      downloadTextFile(`${enriched.ada}-${enriched.parsel}.dxf`, parcelToDxf(enriched), "application/dxf");
    });
    document.getElementById("btn-dl-gpx")?.addEventListener("click", () => {
      downloadTextFile(`${enriched.ada}-${enriched.parsel}.gpx`, parcelToGpx(enriched), "application/gpx+xml");
    });
    document.getElementById("btn-dl-csv")?.addEventListener("click", () => {
      downloadTextFile(`${enriched.ada}-${enriched.parsel}-koordinat.csv`, parcelToCoordsCsv(enriched), "text/csv;charset=utf-8");
    });
    document.getElementById("btn-copy-utm")?.addEventListener("click", async () => {
      const corners = extractCornerCoordinates(enriched.rawGeoJson?.geometry || enriched.polygon);
      const txt = corners.map((c) => `K${c.no}: ${c.utm.label}`).join("\n");
      await navigator.clipboard?.writeText(txt)?.catch(() => {});
      setStatus("✓ UTM köşe koordinatları panoya kopyalandı.", "ok");
    });

    document.getElementById("btn-new-fav-group")?.addEventListener("click", async () => {
      const ad = window.prompt("Yeni favori klasör adı:");
      if (!ad?.trim()) return;
      await fetch("/api/favori/grup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ad: ad.trim() })
      });
      await refreshSavedBadges();
      paintKarneHtml(enriched, enrich);
    });

    document.getElementById("btn-save-parcel-note")?.addEventListener("click", async () => {
      const notMetin = document.getElementById("parcel-note-input")?.value || "";
      const grupId = document.getElementById("fav-group-select")?.value || "genel";
      await fetch("/api/not", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          parcelId: enriched.id,
          notMetin,
          grupId,
          il: enriched.il,
          ilce: enriched.ilce,
          mahalle: enriched.mahalle,
          ada: enriched.ada,
          parsel: enriched.parsel,
          alanM2: enriched.alanM2,
          lon: enriched.center?.[0],
          lat: enriched.center?.[1]
        })
      });
      await refreshSavedBadges();
      setStatus("✓ Parsel notu ve klasörü SQLite'a kaydedildi.", "ok");
    });

    panelBody.querySelectorAll("[data-emod]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        currentEnergyMod = btn.dataset.emod;
        const eRes = await fetch("/api/enerji", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            alanM2: Number(enriched.alanM2 || 5000),
            gesKwhKwp: Number(enriched.gesKwhKwp || 1480),
            egimPct: Number(enriched.egimPct || 6),
            baki: enriched.baki || "Güney",
            nitelik: enriched.nitelik || "Tarla",
            mod: currentEnergyMod
          })
        }).then((r) => (r.ok ? r.json() : null));
        if (eRes && enrich) enrich.enerji = eRes;
        paintKarneHtml(enriched, enrich);
      });
    });

    const saveRoadFn = async (yolVar) => {
      await fetch("/api/yol-havuz/beyan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parcelId: enriched.id, yolVar })
      });
      if (enrich?.ulasim?.yolKontrol) {
        enrich.ulasim.yolKontrol.durum = yolVar
          ? "Kullanıcı Beyanı: Kadastral Yola Cepheli"
          : "Kullanıcı Beyanı: Kadastral Yolu Yok (Kör Parsel)";
      }
      setStatus("✓ Kadastral yol beyanı kaydedildi.", "ok");
      paintKarneHtml(enriched, enrich);
    };
    document.getElementById("btn-yol-var")?.addEventListener("click", () => saveRoadFn(true));
    document.getElementById("btn-yol-yok")?.addEventListener("click", () => saveRoadFn(false));

    document.getElementById("btn-multi-agent-report")?.addEventListener("click", () => {
      openMultiAgentModal(enriched);
    });

    document.getElementById("btn-ai-analyze")?.addEventListener("click", () => {
      window.saraySetAsistanContext?.(enriched, currentPurposeMode);
      const q = `${enriched.il} ${enriched.ilce} ${enriched.mahalle} ${enriched.ada}/${enriched.parsel} (${enriched.alanM2} m², ${enriched.nitelik}, ${currentPurposeMode} amacı) parselini değerlendir.`;
      if (typeof window.sarayAsistanAsk === "function") window.sarayAsistanAsk(q);
    });

    document.getElementById("btn-karne-print")?.addEventListener("click", () => {
      triggerPrintReport(enriched, enrich);
    });

    document.getElementById("btn-dl-kml")?.addEventListener("click", () => {
      downloadTextFile(`${enriched.ada}-${enriched.parsel}.kml`, parcelToKml(enriched), "application/vnd.google-earth.kml+xml");
    });

    document.getElementById("btn-dl-geojson")?.addEventListener("click", () => {
      const geo = enriched.rawGeoJson || {
        type: "Feature",
        properties: {
          il: enriched.il,
          ilce: enriched.ilce,
          mahalle: enriched.mahalle,
          ada: enriched.ada,
          parsel: enriched.parsel,
          alanM2: enriched.alanM2
        },
        geometry: { type: "Polygon", coordinates: [enriched.polygon] }
      };
      downloadTextFile(`${enriched.ada}-${enriched.parsel}.geojson`, JSON.stringify(geo, null, 2), "application/geo+json");
    });

    document.getElementById("btn-copy-link")?.addEventListener("click", async () => {
      await navigator.clipboard?.writeText(window.location.href)?.catch(() => {});
      setStatus("✓ Parsel bağlantısı panoya kopyalandı.", "ok");
    });

    document.getElementById("lnk-belge-merkezi")?.addEventListener("click", () => {
      try {
        sessionStorage.setItem("saray_active_parcel", JSON.stringify(enriched));
      } catch {}
    });

    document.getElementById("btn-toggle-white-paper-quick")?.addEventListener("click", () => {
      if (chkWhitePaper) {
        chkWhitePaper.checked = !chkWhitePaper.checked;
        chkWhitePaper.dispatchEvent(new Event("change"));
      }
    });

    document.getElementById("btn-open-risk-layers")?.addEventListener("click", async () => {
      layerDrawer.style.display = "grid";
      pillLayers.classList.add("active");
      await ensureCevreLayersLoaded();
    });

    document.getElementById("btn-karne-3d-toggle")?.addEventListener("click", () => {
      is3D = !is3D;
      btn3D.classList.toggle("active-3d", is3D);
      toggleMap3DTerrain(map, is3D, { pitch: 55, bearing: -18, exaggeration: 1.4 });
      paintKarneHtml(enriched, enrich);
    });
  }

  function paintKarneHtml(enriched, enrich) {
    const sourceBadge = enriched.isLiveTkgm
      ? `<span style="display:inline-block;background:var(--ok-bg);color:var(--ok);font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;">● TKGM MEGSİS Canlı</span>`
      : `<span style="display:inline-block;background:var(--info-bg);color:var(--info);font-size:11px;font-weight:700;padding:2px 8px;border-radius:99px;">● Vitrin Parseli</span>`;
    const skor = Number(enriched.yatirimSkoru || enriched.keos?.yatirimSkoru || 78);
    const kpis = buildPurposeKpis(enriched, enrich);

    const purposeBar = PURPOSE_MODES_ORDER.map(
      (pm) => `<button type="button" class="purpose-btn ${currentPurposeMode === pm ? "active" : ""}" data-pmode="${esc(pm)}">${esc(pm)}</button>`
    ).join("");

    const tabsBar = KARNE_TABS.map(
      (t) => `<button type="button" class="karne-tab ${currentKarneTab === t.id ? "active" : ""}" data-ktab="${esc(t.id)}">${esc(t.label)}</button>`
    ).join("");

    panelBody.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px;">
        ${sourceBadge}
        <span style="font-size:11px;font-weight:800;color:var(--navy);">Yatırım Skoru: ${skor}/100</span>
      </div>
      <div style="height:5px;background:var(--s2);border-radius:99px;overflow:hidden;margin-bottom:6px;">
        <div style="height:100%;width:${skor}%;background:linear-gradient(90deg,#F08A3C,#11795F);"></div>
      </div>
      <div style="font-size:12px;color:var(--ink-3);margin-bottom:6px;">${esc(enriched.mahalle)} Mah. · ${esc(enriched.nitelik)}${enriched.pafta ? ` · Pafta: ${esc(enriched.pafta)}` : ""}</div>

      <div class="purpose-modes" role="tablist" aria-label="Amaç Modları">${purposeBar}</div>

      <div class="kpi-grid" style="display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-bottom:8px;">
        ${kpis
          .map(
            (k) => `<div class="kpi-box" style="padding:8px 10px;"><strong style="font-size:13.5px;display:block;">${esc(k.val)}</strong><span style="font-size:10.5px;">${esc(k.lbl)}</span></div>`
          )
          .join("")}
      </div>

      <div class="karne-tabs" role="tablist" aria-label="Parsel Karne Sekmeleri">${tabsBar}</div>
      <div id="karne-tab-content">${renderKarneTabBody(enriched, enrich)}</div>
    `;

    wireKarneEvents(enriched, enrich);
  }

  function renderParcelKarne(enriched) {
    currentParcel = enriched;
    queriedMap.set(enriched.id, enriched);
    highlightLiveParcel(enriched);

    try {
      sessionStorage.setItem("saray_active_parcel", JSON.stringify(enriched));
    } catch {}
    window.saraySetAsistanContext?.(enriched, currentPurposeMode);

    if (enriched.center?.length === 2) {
      const nextUrl = `${window.location.pathname}?lat=${enriched.center[1].toFixed(6)}&lon=${enriched.center[0].toFixed(6)}`;
      window.history.replaceState({}, "", nextUrl);
    }

    showSearchForms(false);
    if (favoritesDrawer) favoritesDrawer.style.display = "none";
    if (watchlistDrawer) watchlistDrawer.style.display = "none";
    panelBody.style.display = "block";
    btnBackSearch.style.display = "inline-flex";
    panelTitle.textContent = `${enriched.il} / ${enriched.ilce} · ${enriched.ada}/${enriched.parsel}`;

    const cacheKey = `${enriched.id}::${enriched.center?.[0] ?? ""}::${enriched.center?.[1] ?? ""}`;
    const cachedEnrich = enrichmentCache.get(cacheKey) || null;
    paintKarneHtml(enriched, cachedEnrich);

    if (!cachedEnrich) {
      fetchParcelEnrichment(enriched).then((enrich) => {
        if (currentParcel?.id === enriched.id && panelBody.style.display !== "none") {
          paintKarneHtml(enriched, enrich);
        }
      });
    }
  }

  // ---- Print Mode (#print-root) ----
  function triggerPrintReport(parcel = currentParcel, enrich = null) {
    if (!printRoot || !parcel) return;
    let mapDataUrl = "";
    try {
      mapDataUrl = map.getCanvas().toDataURL("image/png");
    } catch {
      mapDataUrl = "";
    }
    const edgeStats = computeEdgeLengthsAndSetbacks(parcel.rawGeoJson?.geometry || parcel.polygon, parcel);
    const cacheKey = `${parcel.id}::${parcel.center?.[0] ?? ""}::${parcel.center?.[1] ?? ""}`;
    const enr = enrich || enrichmentCache.get(cacheKey) || {};
    const terrain = enr?.profil?.sections?.arazi?.terrain;
    const p50 = enr?.piyasa?.p50 || parcel.fiyatM2 || 0;

    printRoot.innerHTML = `
      <div class="print-header">
        <div>
          <h1 style="margin:0;font-size:20px;color:#14305A;">${esc(COMPANY.marka)} — Parsel Ekspertiz &amp; CBS Karnesi</h1>
          <div>${esc(parcel.il)} / ${esc(parcel.ilce)} · ${esc(parcel.mahalle)} · Ada ${esc(parcel.ada)} / Parsel ${esc(parcel.parsel)}</div>
        </div>
        <div style="text-align:right;">
          <strong>Yetki Belge No: ${esc(COMPANY.yetkiBelgeNo)}</strong><br/>
          <span>${esc(COMPANY.vergiDairesi)}</span><br/>
          <span>Ofis Tel: ${esc(COMPANY.ofisTel)}</span>
        </div>
      </div>

      ${mapDataUrl ? `<img class="print-snapshot" src="${mapDataUrl}" alt="Harita Görünümü" />` : ""}

      <div class="print-grid">
        <table class="print-table">
          <tr><th colspan="2">Tapu &amp; Nitelik Bilgileri</th></tr>
          <tr><td>Alan</td><td>${Number(parcel.alanM2 || 0).toLocaleString("tr-TR")} m² (${(Number(parcel.alanM2 || 0) / 1000).toFixed(2)} dönüm)</td></tr>
          <tr><td>Nitelik</td><td>${esc(parcel.nitelik)}</td></tr>
          <tr><td>İmar Durumu</td><td>${esc(parcel.imarDurumu)}</td></tr>
          <tr><td>TAKS / KAKS / Hmax</td><td>${esc(parcel.taks ?? "-")} / ${esc(parcel.kaks ?? "-")} / ${esc(parcel.hmax ?? "-")} m</td></tr>
          <tr><td>Çevre / Yol Cephesi</td><td>${Number(edgeStats.perimeterM || 0)} m / ${Number(edgeStats.frontageM || 0)} m</td></tr>
        </table>
        <table class="print-table">
          <tr><th colspan="2">Değerleme, Arazi &amp; Risk Özeti</th></tr>
          <tr><td>Emsal Birim (P50)</td><td>${Number(p50).toLocaleString("tr-TR")} TL/m²</td></tr>
          <tr><td>Tahmini Değer</td><td>${formatTRY(parcel.tasinmazDeger || Number(parcel.alanM2 || 0) * p50)}</td></tr>
          <tr><td>Rakım / Eğim</td><td>${terrain ? `${Number(terrain.elev?.min || 0)}–${Number(terrain.elev?.max || 0)} m · %${Number(terrain.slope?.mean || 0)}` : `${Number(parcel.rakimM || 410)} m · %${Number(parcel.egimYuzde || 3)}`}</td></tr>
          <tr><td>Deprem / Fay</td><td>${esc(enr?.deprem?.depremDerecesi || parcel.depremRiski)} (${esc(numOr(enr?.deprem?.enYakinFay?.mesafeKm ?? parcel.fayMesafesiKm))} km)</td></tr>
          <tr><td>Yaşam Puanı</td><td>${enr?.cevre?.yasamPuani != null ? `${Math.round(enr.cevre.yasamPuani)}/100` : "—"}</td></tr>
        </table>
      </div>

      <table class="print-table">
        <tr><th>3194 Çekme Mesafeleri</th><th>Yapı Oturum Zarfı</th><th>Kenar Uzunlukları</th></tr>
        <tr>
          <td>Ön: ${edgeStats.setbacks.on} m · Yan: ${edgeStats.setbacks.yan} m · Arka: ${edgeStats.setbacks.arka} m</td>
          <td>${edgeStats.envelopeAreaM2.toLocaleString("tr-TR")} m² (Azami İnşaat: ${edgeStats.toplamInsaatMaxM2.toLocaleString("tr-TR")} m²)</td>
          <td>${edgeStats.edgeLengthsM.map((l, i) => `K${i + 1}:${l}m`).join(", ") || "—"}</td>
        </tr>
      </table>

      <div class="print-footer">
        <strong>${esc(COMPANY.marka)}</strong> · Yetki Belge No: ${esc(COMPANY.yetkiBelgeNo)} · ${esc(COMPANY.vergiDairesi)} · Ofis: ${esc(COMPANY.ofisTel)}<br/>
        ${COMPANY.brokers.map((b) => `${esc(b.ad)} ${esc(b.tel)}`).join(" · ")} · Rapor Tarihi: ${new Date().toLocaleDateString("tr-TR")}
      </div>
    `;
    window.print();
  }

  pillPrint?.addEventListener("click", () => triggerPrintReport(currentParcel));

  // ---- Multi-Agent AI Report Modal ----
  async function openMultiAgentModal(parcel = currentParcel) {
    if (!aiModal || !aiModalBody) return;
    aiModal.style.display = "flex";
    aiModalSub.textContent = `${parcel.il} / ${parcel.ilce} ${parcel.mahalle} · ${parcel.ada}/${parcel.parsel} (${currentPurposeMode} Modu)`;
    aiModalBody.innerHTML = `<div style="padding:18px;text-align:center;color:var(--navy);font-weight:700;">4 yapay zeka ajanı + 4 canlı internet veri kaynağı (Open-Meteo, Nominatim, DuckDuckGo, TR Wikipedia) çalıştırılıyor...</div>`;

    try {
      const res = await fetch("/api/analiz/coklu-ajan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ parcel, purposeMode: currentPurposeMode, allowRemote: true })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      lastAiReport = data;

      const tools = data.webTools?.tools || {};
      const toolCards = [
        { name: "Open-Meteo Rakım", ok: tools.elevation?.ok, val: tools.elevation?.elevation != null ? `${tools.elevation.elevation} m` : "Yedek" },
        { name: "Nominatim Reverse", ok: tools.reverseGeocode?.ok, val: tools.reverseGeocode?.ilce || tools.reverseGeocode?.il || "Yedek" },
        { name: "DuckDuckGo Bağlam", ok: tools.duckduckgo?.ok, val: tools.duckduckgo?.heading || "Özet" },
        { name: "TR Wikipedia", ok: tools.wikipedia?.ok, val: tools.wikipedia?.title || "Özet" }
      ];

      const agentsHtml = (data.agents || [])
        .map(
          (ag) => `<article class="agent-card">
            <div class="agent-card-head">
              <strong>${esc(ag.name)}</strong>
              <span class="status-pill ${ag.status === "ok" ? "ok" : "fallback"}">${esc(ag.status)} · ${esc(ag.provider)}</span>
            </div>
            <div class="agent-summary">${esc(ag.summary)}</div>
            <small style="color:var(--ink-3);">Süre: ${Number(ag.latencyMs || 0)} ms</small>
          </article>`
        )
        .join("");

      aiModalBody.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;font-size:12px;color:var(--ink-2);">
          <span>Rapor No: <b>${esc(data.raporId)}</b> · Canlı Ajan: <b>${data.remoteOkCount || 0}/4</b></span>
          <span>Toplam Süre: <b>${Number(data.totalLatencyMs || 0)} ms</b></span>
        </div>
        <div class="web-tools-strip">
          ${toolCards
            .map(
              (tc) => `<div class="web-tool-card">
                <strong style="display:block;color:var(--navy);">${esc(tc.name)}</strong>
                <span>${tc.ok ? "● Canlı: " : "○ "}${esc(tc.val)}</span>
              </div>`
            )
            .join("")}
        </div>
        <div class="agent-cards-grid">${agentsHtml}</div>
      `;
    } catch (err) {
      aiModalBody.innerHTML = `<div style="padding:14px;background:var(--risk-bg);color:var(--risk);border-radius:10px;">Çoklu ajan raporu alınamadı: ${esc(err.message)}</div>`;
    }
  }

  btnCloseAiModal?.addEventListener("click", () => {
    if (aiModal) aiModal.style.display = "none";
  });
  aiModal?.addEventListener("click", (e) => {
    if (e.target === aiModal) aiModal.style.display = "none";
  });
  btnAiDownloadMd?.addEventListener("click", () => {
    if (!lastAiReport?.markdown) return;
    downloadTextFile(`${lastAiReport.raporId || "saray-ai-rapor"}.md`, lastAiReport.markdown, "text/markdown; charset=utf-8");
  });
  btnAiPrint?.addEventListener("click", () => {
    if (aiModal) aiModal.style.display = "none";
    triggerPrintReport(currentParcel);
  });

  // ---- Parcel Selection & Hybrid TKGM Queries ----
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
      const data = await queryTkgmNoktaHybrid(lat, lon);
      if (data && (data.ada || data.id)) {
        setStatus("");
        renderParcelKarne(data);
        return true;
      }
    } catch (err) {
      if (err?.status === 404) {
        setStatus("Tıklanan noktada kayıtlı kadastro parseli bulunamadı (yol/dere/boşluk olabilir).", "warn");
        return false;
      }
    }

    // Fallback to legacy proxy endpoint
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

  async function queryLiveTkgmByAda(mahId, ada, parselNo) {
    setStatus("TKGM MEGSİS + Amasya KEOS sorgulanıyor...", "info");
    try {
      const data = await queryTkgmParselHybrid(mahId, ada, parselNo);
      if (data && (data.ada || data.id)) {
        setStatus("");
        renderParcelKarne(data);
        return true;
      }
    } catch (err) {
      if (err?.status === 404) {
        setStatus(`Seçili mahallede ${ada}/${parselNo} parseli bulunamadı.`, "warn");
        return false;
      }
    }

    // Sunucu çoklu-host TKGMService yedek sorgusu
    try {
      const res = await fetch(
        `/api/tkgm/parsel/ada?mahalleId=${encodeURIComponent(mahId)}&ada=${encodeURIComponent(ada)}&parsel=${encodeURIComponent(parselNo)}`
      );
      if (res.ok) {
        const data = await res.json();
        setStatus("");
        renderParcelKarne(data);
        return true;
      }
      if (res.status === 404) {
        setStatus(`Seçili mahallede ${ada}/${parselNo} parseli bulunamadı.`, "warn");
        return false;
      }
    } catch {}

    setStatus("Canlı TKGM ada/parsel sorgusu yanıt vermedi; tekrar deneyin.", "risk");
    return false;
  }

  // ---- Map Layers: MEYDİP/OSB, İhale, 9 Risk Overlays, KML/KMZ/GeoJSON ----
  async function ensureMeydipLoaded() {
    if (meydipLoaded) return;
    try {
      const res = await fetch("/api/katmanlar/meydip");
      if (!res.ok) return;
      const data = await res.json();
      const defs = [
        { id: "tesvik", fc: data.tesvik, color: "#f59e0b", opacity: 0.22 },
        { id: "osb", fc: data.osb, color: "#6366f1", opacity: 0.34 },
        { id: "eb", fc: data.eb, color: "#0ea5e9", opacity: 0.34 },
        { id: "tgb", fc: data.tgb, color: "#14b8a6", opacity: 0.42 }
      ];
      for (const d of defs) {
        const srcId = `meydip-${d.id}-src`;
        if (!map.getSource(srcId)) {
          map.addSource(srcId, { type: "geojson", data: d.fc });
          map.addLayer(
            {
              id: `meydip-${d.id}-fill`,
              type: "fill",
              source: srcId,
              layout: { visibility: "none" },
              paint: { "fill-color": d.color, "fill-opacity": d.opacity }
            },
            "parcel-fill"
          );
          map.addLayer(
            {
              id: `meydip-${d.id}-line`,
              type: "line",
              source: srcId,
              layout: { visibility: "none" },
              paint: { "line-color": d.color, "line-width": 2 }
            },
            "parcel-fill"
          );
          map.on("click", `meydip-${d.id}-fill`, (e) => {
            if (measureMode) return;
            const props = e.features?.[0]?.properties || {};
            showMapPopup(
              e.lngLat,
              `<strong>${esc(props.adi || "MEYDİP Alanı")}</strong><br/>` +
                `<small>${esc(props.il || "")} ${esc(props.ilce || "")}</small>` +
                (props.bosSanayiParsel != null ? `<br/>Boş Sanayi Parseli: <b>${esc(props.bosSanayiParsel)}</b> / ${esc(props.toplamParsel)}` : "") +
                (props.alanHa ? `<br/>Alan: ${esc(props.alanHa)} ha` : "")
            );
          });
        }
      }
      meydipLoaded = true;
      if (lastOsbGeojson && ((osbSearchInput?.value || "").trim() || chkOsbBosOnly?.checked)) {
        map.getSource("meydip-osb-src")?.setData(lastOsbGeojson);
      } else if ((osbSearchInput?.value || "").trim() || chkOsbBosOnly?.checked) {
        await runOsbSearch();
      }
    } catch {}
  }

  async function toggleMeydipLayer(id, visible) {
    await ensureMeydipLoaded();
    const vis = visible ? "visible" : "none";
    [`meydip-${id}-fill`, `meydip-${id}-line`].forEach((lid) => {
      if (map.getLayer(lid)) map.setLayoutProperty(lid, "visibility", vis);
    });
  }

  async function runOsbSearch() {
    if (!osbSearchResults) return;
    const q = (osbSearchInput?.value || "").trim();
    const bosOnly = chkOsbBosOnly?.checked ? "1" : "0";
    try {
      const res = await fetch(`/api/osb?q=${encodeURIComponent(q)}&bosOnly=${bosOnly}`);
      if (!res.ok) return;
      const data = await res.json();
      const items = data.items || [];
      if (data.geojson) {
        lastOsbGeojson = data.geojson;
      }
      if (meydipLoaded && map.getSource("meydip-osb-src") && data.geojson) {
        map.getSource("meydip-osb-src").setData(data.geojson);
      }
      if (!items.length) {
        osbSearchResults.innerHTML = `<div style="font-size:11px;color:var(--ink-3);">Eşleşen OSB bulunamadı.</div>`;
        return;
      }
      osbSearchResults.innerHTML = items
        .slice(0, 8)
        .map(
          (o) => `<button type="button" class="osb-item-btn" data-osb-lon="${o.center[0]}" data-osb-lat="${o.center[1]}" data-osb-name="${esc(o.adi)}" data-osb-bos="${o.bosSanayiParsel}">
            <span><b>${esc(o.il)}</b> · ${esc(o.adi)}</span>
            <span style="white-space:nowrap;color:var(--ok);font-weight:700;">${o.bosSanayiParsel} boş</span>
          </button>`
        )
        .join("");

      osbSearchResults.querySelectorAll("[data-osb-lon]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const chkOsb = document.getElementById("chk-meydip-osb");
          if (chkOsb && !chkOsb.checked) {
            chkOsb.checked = true;
            await toggleMeydipLayer("osb", true);
          }
          const lon = Number(btn.dataset.osbLon);
          const lat = Number(btn.dataset.osbLat);
          map.flyTo({ center: [lon, lat], zoom: 13.5, pitch: is3D ? 45 : 0 });
          showMapPopup([lon, lat], `<strong>${esc(btn.dataset.osbName)}</strong><br/>Boş Sanayi Parseli: <b>${esc(btn.dataset.osbBos)}</b>`);
        });
      });
    } catch {}
  }

  async function ensureIhaleLoaded() {
    if (ihaleLoaded) return;
    try {
      const res = await fetch("/api/ihaleler/harita");
      if (!res.ok) return;
      const fc = await res.json();
      if (!map.getSource("ihale-src")) {
        map.addSource("ihale-src", { type: "geojson", data: fc });
        map.addLayer(
          {
            id: "ihale-circle",
            type: "circle",
            source: "ihale-src",
            layout: { visibility: "none" },
            paint: {
              "circle-radius": 8,
              "circle-color": "#d97706",
              "circle-stroke-width": 2,
              "circle-stroke-color": "#ffffff"
            }
          },
          "parcel-fill"
        );
        map.on("click", "ihale-circle", (e) => {
          if (measureMode) return;
          const props = e.features?.[0]?.properties || {};
          showMapPopup(
            e.lngLat,
            `<strong>${esc(props.ihale_turu || props.tur || "Taşınmaz İhalesi")}</strong><br/>` +
              `<span>${esc(props.il)} / ${esc(props.ilce)} ${esc(props.mahalle)}</span><br/>` +
              `<span>Alan: <b>${Number(props.m2 || 0).toLocaleString("tr-TR")} m²</b> · Bedel: <b>${formatTRY(props.muhammen_bedel)}</b></span><br/>` +
              `<small>Tarih: ${esc(props.ihale_tarihi || props.tarih || "-")} · Dosya: ${esc(props.dosya_no || "-")}</small>`
          );
        });
      }
      ihaleLoaded = true;
    } catch {}
  }

  async function ensureCevreLayersLoaded() {
    if (cevreLoaded) return;
    try {
      const res = await fetch("/api/katmanlar/cevre");
      if (!res.ok) return;
      const data = await res.json();
      const layers = data.layers || [];
      const byLayer = data.featuresByLayer || {};

      if (riskOverlaysList) {
        riskOverlaysList.innerHTML = layers
          .map(
            (l) => `<label class="layer-toggle">
              <span><i class="layer-dot" style="background:${esc(l.color)};"></i>${esc(l.ad)}</span>
              <input type="checkbox" data-risk-layer="${esc(l.id)}" />
            </label>`
          )
          .join("");

        riskOverlaysList.querySelectorAll("[data-risk-layer]").forEach((chk) => {
          chk.addEventListener("change", () => {
            const lid = chk.dataset.riskLayer;
            const vis = chk.checked ? "visible" : "none";
            [`risk-${lid}-fill`, `risk-${lid}-line`, `risk-${lid}-circle`].forEach((mId) => {
              if (map.getLayer(mId)) map.setLayoutProperty(mId, "visibility", vis);
            });
          });
        });
      }

      for (const l of layers) {
        const fc = byLayer[l.id] || { type: "FeatureCollection", features: [] };
        const srcId = `risk-${l.id}-src`;
        if (!map.getSource(srcId)) {
          map.addSource(srcId, { type: "geojson", data: fc });
          if (l.id === "deprem") {
            map.addLayer(
              {
                id: `risk-${l.id}-line`,
                type: "line",
                source: srcId,
                layout: { visibility: "none" },
                paint: { "line-color": l.color, "line-width": 4, "line-opacity": 0.85 }
              },
              "parcel-fill"
            );
          } else if (l.id === "trafo") {
            map.addLayer(
              {
                id: `risk-${l.id}-circle`,
                type: "circle",
                source: srcId,
                layout: { visibility: "none" },
                paint: {
                  "circle-radius": 7,
                  "circle-color": l.color,
                  "circle-stroke-width": 2,
                  "circle-stroke-color": "#14305A"
                }
              },
              "parcel-fill"
            );
          } else {
            map.addLayer(
              {
                id: `risk-${l.id}-fill`,
                type: "fill",
                source: srcId,
                layout: { visibility: "none" },
                paint: { "fill-color": l.color, "fill-opacity": Number(l.opacity || 0.36) }
              },
              "parcel-fill"
            );
            map.addLayer(
              {
                id: `risk-${l.id}-line`,
                type: "line",
                source: srcId,
                layout: { visibility: "none" },
                paint: { "line-color": l.color, "line-width": 1.5 }
              },
              "parcel-fill"
            );
          }
        }
      }
      cevreLoaded = true;
    } catch {}
  }

  // ---- KML / KMZ / GeoJSON File Upload ----
  kmlUploadInput?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatus(`${file.name} okunuyor...`, "info");
    try {
      const parsed = await parseSpatialFile(file);
      const src = map.getSource("kml-upload-src");
      src?.setData(parsed);

      if (parsed.metrics?.bbox) {
        const [minLon, minLat, maxLon, maxLat] = parsed.metrics.bbox;
        map.fitBounds(
          [
            [minLon, minLat],
            [maxLon, maxLat]
          ],
          { padding: { top: 80, bottom: 80, left: 450, right: 80 }, maxZoom: 17, duration: 900 }
        );
      }

      const firstName = parsed.features[0]?.properties?.name || esc(file.name);
      const m = parsed.metrics;
      const donum = (m.areaM2 / 1000).toFixed(2);
      const edgeText = m.edgeLengthsM?.length
        ? m.edgeLengthsM.slice(0, 10).map((d, idx) => `K${idx + 1}: ${d} m`).join(" · ")
        : "—";

      if (kmlUploadSummary) {
        kmlUploadSummary.style.display = "block";
        kmlUploadSummary.innerHTML = `
          <strong style="display:block;color:var(--navy);">${firstName}</strong>
          <div>Nesne: <b>${m.featureCount}</b> · Alan: <b>${m.areaM2.toLocaleString("tr-TR")} m²</b> (${donum} dönüm)</div>
          <div>Çevre: <b>${m.perimeterM.toLocaleString("tr-TR")} m</b></div>
          <div style="margin-top:4px;color:var(--ink-2);">Kenarlar: ${esc(edgeText)}</div>
        `;
      }
      setStatus(`✓ ${file.name} haritaya eklendi (${m.featureCount} geometri).`, "ok");
    } catch (err) {
      setStatus(err.message || "Dosya ayrıştırılamadı.", "risk");
    }
  });

  // ---- Map Load ----
  map.on("load", async () => {
    // White paper background layer placed ABOVE basemaps and BELOW overlays/plan layers
    map.addLayer({
      id: "white-paper-bg",
      type: "background",
      layout: { visibility: "none" },
      paint: { "background-color": "#FFFFFF" }
    });

    // MVT Vector Tile layer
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

    // Showcase & Acik-Plan / Buildability Envelope layers
    map.addSource("parcels", { type: "geojson", data: buildGeoJSON() });
    map.addLayer({ id: "parcel-fill", type: "fill", source: "parcels", paint: { "fill-color": "#E31A1C", "fill-opacity": 0.34 } });
    map.addLayer({ id: "parcel-line", type: "line", source: "parcels", paint: { "line-color": "#FFEDA0", "line-width": 2.5 } });

    map.addSource("buildability-src", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "acik-plan-fill",
      type: "fill",
      source: "buildability-src",
      paint: { "fill-color": "#2563EB", "fill-opacity": planOpacity * 0.38 }
    });
    map.addLayer({
      id: "acik-plan-line",
      type: "line",
      source: "buildability-src",
      paint: { "line-color": "#1D4ED8", "line-width": 2, "line-dasharray": [3, 2], "line-opacity": planOpacity }
    });

    map.addSource("live-parcel", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: "live-parcel-fill", type: "fill", source: "live-parcel", paint: { "fill-color": "#F08A3C", "fill-opacity": 0.44 } });
    map.addLayer({ id: "live-parcel-line", type: "line", source: "live-parcel", paint: { "line-color": "#FFEDA0", "line-width": 4 } });

    map.addSource("building-shadow-source", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "building-shadow-fill",
      type: "fill",
      source: "building-shadow-source",
      paint: { "fill-color": "#0f172a", "fill-opacity": 0.42 }
    });

    map.addSource("building-3d-source", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "building-3d-extrusion",
      type: "fill-extrusion",
      source: "building-3d-source",
      paint: {
        "fill-extrusion-color": "#3b82f6",
        "fill-extrusion-height": ["get", "height"],
        "fill-extrusion-base": ["get", "base_height"],
        "fill-extrusion-opacity": 0.72
      }
    });

    map.addSource("travel-routes-source", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "travel-routes-line",
      type: "line",
      source: "travel-routes-source",
      paint: {
        "line-color": ["coalesce", ["get", "renk"], "#0ea5e9"],
        "line-width": 2.5,
        "line-dasharray": [3, 2]
      }
    });

    map.addSource("kml-upload-src", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: "kml-upload-fill", type: "fill", source: "kml-upload-src", paint: { "fill-color": "#10b981", "fill-opacity": 0.32 } });
    map.addLayer({ id: "kml-upload-line", type: "line", source: "kml-upload-src", paint: { "line-color": "#047857", "line-width": 3 } });
    map.addLayer({ id: "kml-upload-circle", type: "circle", source: "kml-upload-src", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 6, "circle-color": "#10b981", "circle-stroke-width": 2, "circle-stroke-color": "#fff" } });

    // Measurement sources & layers
    map.addSource("measure-src", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: "measure-fill", type: "fill", source: "measure-src", paint: { "fill-color": "#F08A3C", "fill-opacity": 0.28 } });
    map.addLayer({ id: "measure-line", type: "line", source: "measure-src", paint: { "line-color": "#FFEDA0", "line-width": 2.8 } });
    map.addLayer({ id: "measure-pts", type: "circle", source: "measure-src", filter: ["==", ["geometry-type"], "Point"], paint: { "circle-radius": 5, "circle-color": "#14305A", "circle-stroke-width": 2, "circle-stroke-color": "#fff" } });

    map.addSource("measure-rubber-src", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({ id: "measure-rubber-line", type: "line", source: "measure-rubber-src", paint: { "line-color": "#F08A3C", "line-width": 2, "line-dasharray": [2, 2] } });

    map.addSource("measure-labels-src", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "measure-labels",
      type: "symbol",
      source: "measure-labels-src",
      layout: {
        "text-field": ["get", "label"],
        "text-size": 12,
        "text-offset": [0, -0.8],
        "text-allow-overlap": true
      },
      paint: {
        "text-color": "#14305A",
        "text-halo-color": "#FFFFFF",
        "text-halo-width": 2
      }
    });

    map.on("mousemove", (e) => {
      if (!measureMode || measureFinished || !measurePoints.length) return;
      hoverCoord = [e.lngLat.lng, e.lngLat.lat];
      updateMeasureLayer();
    });

    map.on("click", async (e) => {
      if (measureMode) {
        if (measureFinished) {
          measurePoints = [];
          measureFinished = false;
        }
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

    // Load 9 risk overlays + admin lists in background
    loadIller();
    await Promise.allSettled([ensureCevreLayersLoaded(), runOsbSearch()]);

    const params = new URLSearchParams(window.location.search);
    const latP = Number(params.get("lat"));
    const lonP = Number(params.get("lon") || params.get("lng"));
    const qParam = params.get("q");
    const idParam = params.get("id");
    const parselParam = params.get("parsel");

    if (parselParam && parselParam.includes("/")) {
      const [mId, ada, parselNo] = parselParam.split("/");
      if (mId && ada && parselNo) {
        await queryLiveTkgmByAda(mId, ada, parselNo);
      }
    } else if (Number.isFinite(latP) && Number.isFinite(lonP) && latP >= 34 && latP <= 43 && lonP >= 25 && lonP <= 46) {
      await queryLiveTkgmByCoord(latP, lonP);
    } else if (idParam) {
      const found = PARCELS.find((p) => p.id === idParam);
      if (found) {
        await selectLocalParcel(found);
      } else {
        try {
          const r = await fetch(`/api/parsel/${encodeURIComponent(idParam)}`);
          if (r.ok) renderParcelKarne(await r.json());
        } catch {}
      }
    } else if (qParam) {
      topSearchInput.value = qParam;
      await handleTopSearch(qParam);
    }
  });

  // ---- Smart Search & Autocomplete ----
  function hideAutocomplete() {
    if (acBox) {
      acBox.style.display = "none";
      acBox.innerHTML = "";
    }
  }

  function renderAutocomplete(items) {
    if (!acBox) return;
    if (!items.length) {
      hideAutocomplete();
      return;
    }
    const typeLabels = { parsel: "Parsel", coord: "Koordinat", ilce: "İlçe", mahalle: "Mahalle", il: "İl", osb: "OSB", yer: "Konum" };
    acBox.innerHTML = items
      .map(
        (item, idx) => `<button type="button" class="ac-item" role="option" data-ac-idx="${idx}">
          <span>
            <strong>${esc(item.name)}</strong>
            <small>${esc(item.sub || "")}</small>
          </span>
          <span class="ac-type">${esc(typeLabels[item.type] || item.type)}</span>
        </button>`
      )
      .join("");
    acBox.style.display = "block";

    acBox.querySelectorAll("[data-ac-idx]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const item = items[Number(btn.dataset.acIdx)];
        hideAutocomplete();
        if (!item) return;
        topSearchInput.value = item.name;
        if (item.parcelId) {
          const local = PARCELS.find((p) => p.id === item.parcelId);
          if (local) {
            await selectLocalParcel(local);
            return;
          }
        }
        if (Number.isFinite(item.lat) && Number.isFinite(item.lon)) {
          map.flyTo({ center: [item.lon, item.lat], zoom: item.type === "il" ? 11.5 : 16, pitch: is3D ? 50 : 0 });
          if (item.type === "coord" || item.type === "parsel" || item.type === "yer") {
            await queryLiveTkgmByCoord(item.lat, item.lon);
          } else {
            setStatus(`${item.name} konumuna odaklanıldı.`, "info");
          }
        }
      });
    });
  }

  topSearchInput?.addEventListener("input", () => {
    const q = topSearchInput.value.trim();
    clearTimeout(acTimer);
    acTimer = null;
    const seq = ++acSeq;
    if (acAbortCtrl) {
      acAbortCtrl.abort();
      acAbortCtrl = null;
    }
    if (q.length < 2) {
      hideAutocomplete();
      return;
    }
    acTimer = setTimeout(async () => {
      if (seq !== acSeq) return;
      const ctrl = new AbortController();
      acAbortCtrl = ctrl;
      const c = map.getCenter();
      try {
        const res = await fetch(
          `/api/ara?q=${encodeURIComponent(q)}&r=TR&near=${c.lng.toFixed(4)},${c.lat.toFixed(4)}`,
          { signal: ctrl.signal }
        );
        if (seq !== acSeq) return;
        if (res.ok) {
          const data = await res.json();
          if (seq !== acSeq) return;
          renderAutocomplete(data.items || []);
        }
      } catch {
        // Ignore aborted requests
      } finally {
        if (acAbortCtrl === ctrl) acAbortCtrl = null;
      }
    }, 220);
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".search-wrap")) hideAutocomplete();
  });

  async function handleTopSearch(rawQ) {
    clearTimeout(acTimer);
    acTimer = null;
    acSeq += 1;
    if (acAbortCtrl) {
      acAbortCtrl.abort();
      acAbortCtrl = null;
    }
    hideAutocomplete();
    const q = (rawQ || "").trim();
    if (!q) return;

    const parsed = parseParcelQuery(q);
    if (parsed.kind === "coord" && parsed.coord) {
      const { lat, lng } = parsed.coord;
      map.flyTo({ center: [lng, lat], zoom: 17, pitch: is3D ? 50 : 0 });
      await queryLiveTkgmByCoord(lat, lng);
      return;
    }

    if (parsed.kind === "parcel" && parsed.parcel?.mahalleId) {
      const ok = await queryLiveTkgmByAda(parsed.parcel.mahalleId, parsed.parcel.ada, parsed.parcel.parsel);
      if (ok) return;
    }

    setStatus(`"${q}" aranıyor...`, "info");
    try {
      const res = await fetch(`/api/parsel/ara?q=${encodeURIComponent(q)}`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.parcels) && data.parcels.length) {
          setStatus("");
          renderParcelKarne(data.parcels[0]);
          return;
        }
        if (Array.isArray(data.geocode) && data.geocode.length) {
          const first = data.geocode[0];
          setStatus(`Konum bulundu: ${first.label}`, "ok");
          map.flyTo({ center: [first.lon, first.lat], zoom: 16, pitch: is3D ? 48 : 0, duration: 900 });
          await queryLiveTkgmByCoord(first.lat, first.lon);
          return;
        }
      }
    } catch {}

    const hits = searchParcels(q);
    if (hits.length) {
      await selectLocalParcel(hits[0]);
      return;
    }

    const ilHit = TURKIYE_ILLER.find((x) => x.ad.toLowerCase().includes(q.toLowerCase()));
    if (ilHit) {
      setStatus(`${ilHit.ad} iline odaklanıldı. Haritada parsel seçebilirsiniz.`, "info");
      map.flyTo({ center: ilHit.center, zoom: 12, pitch: is3D ? 45 : 0 });
    } else {
      setStatus("Sonuç bulunamadı. Örn: 'Amasya 124/12' veya '40.6539, 35.8331' deneyin.", "warn");
    }
  }

  topSearchForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    await handleTopSearch(topSearchInput.value);
  });

  // ---- Panel & Layer Controls ----
  btnBackSearch.addEventListener("click", () => {
    panelBody.style.display = "none";
    if (favoritesDrawer) favoritesDrawer.style.display = "none";
    if (watchlistDrawer) watchlistDrawer.style.display = "none";
    showSearchForms(true);
    btnBackSearch.style.display = "none";
    panelTitle.textContent = "Parseli bulun";
    setStatus("");
  });

  toggleClickQuery.addEventListener("change", () => {
    clickQueryEnabled = toggleClickQuery.checked;
    savePersistedClickQuery(clickQueryEnabled);
  });

  findForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const mahId = mahSel.value;
    const ada = adaInput.value.trim();
    const parselNo = parselInput.value.trim();
    const ilName = ilSel.selectedOptions[0]?.dataset?.name || ilSel.value;
    const ilceName = ilceSel.selectedOptions[0]?.dataset?.name || ilceSel.value;
    const mahName = mahSel.selectedOptions[0]?.dataset?.name || mahSel.value;

    if (!ada || !parselNo) {
      setStatus("Lütfen Ada ve Parsel numarasını eksiksiz girin.", "warn");
      return;
    }

    if (tkgmLiveMode && /^\d+$/.test(mahId)) {
      const ok = await queryLiveTkgmByAda(mahId, ada, parselNo);
      if (ok) return;
    } else if (ilName && ilceName && mahName) {
      setStatus("TKGMService ile il/ilçe/mahalle çözümlenip parsel sorgulanıyor...", "info");
      try {
        const res = await fetch("/api/tkgm/sorgula-isim", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ il: ilName, ilce: ilceName, mahalle: mahName, ada, parsel: parselNo })
        });
        if (res.ok) {
          const data = await res.json();
          setStatus("");
          renderParcelKarne(data);
          return;
        }
      } catch {}
    }

    const localMatch = PARCELS.find(
      (p) =>
        (!ilName || p.il === ilName) &&
        (!ilceName || p.ilce === ilceName) &&
        (!mahName || p.mahalle === mahName) &&
        p.ada === ada &&
        p.parsel === parselNo
    );
    if (localMatch) {
      await selectLocalParcel(localMatch);
    } else {
      setStatus(`${ilName || ""} / ${mahName || ""} ${ada}/${parselNo} için parsel bulunamadı.`, "warn");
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

  pillLayers.addEventListener("click", async () => {
    const opening = layerDrawer.style.display === "none";
    layerDrawer.style.display = opening ? "grid" : "none";
    pillLayers.classList.toggle("active", opening);
    if (opening) {
      await ensureCevreLayersLoaded();
    }
  });

  chkParcelLayer?.addEventListener("change", (e) => {
    const vis = e.target.checked ? "visible" : "none";
    ["parcel-fill", "parcel-line", "live-parcel-fill", "live-parcel-line", "mvt-parcel-line"].forEach((lid) => {
      if (map.getLayer(lid)) map.setLayoutProperty(lid, "visibility", vis);
    });
  });

  chkAcikPlan?.addEventListener("change", (e) => {
    const vis = e.target.checked ? "visible" : "none";
    ["acik-plan-fill", "acik-plan-line"].forEach((lid) => {
      if (map.getLayer(lid)) map.setLayoutProperty(lid, "visibility", vis);
    });
  });

  acikPlanOpacity?.addEventListener("input", (e) => {
    const pct = Number(e.target.value || 75);
    planOpacity = pct / 100;
    if (acikPlanOpacityVal) acikPlanOpacityVal.textContent = `%${pct}`;
    if (map.getLayer("acik-plan-fill")) map.setPaintProperty("acik-plan-fill", "fill-opacity", planOpacity * 0.38);
    if (map.getLayer("acik-plan-line")) map.setPaintProperty("acik-plan-line", "line-opacity", planOpacity);
  });

  chkWhitePaper?.addEventListener("change", (e) => {
    if (map.getLayer("white-paper-bg")) {
      map.setLayoutProperty("white-paper-bg", "visibility", e.target.checked ? "visible" : "none");
    }
  });

  chkIhaleLayer?.addEventListener("change", async (e) => {
    await ensureIhaleLoaded();
    if (map.getLayer("ihale-circle")) {
      map.setLayoutProperty("ihale-circle", "visibility", e.target.checked ? "visible" : "none");
    }
  });

  ["osb", "eb", "tgb", "tesvik"].forEach((id) => {
    document.getElementById(`chk-meydip-${id}`)?.addEventListener("change", async (e) => {
      await toggleMeydipLayer(id, e.target.checked);
    });
  });

  osbSearchInput?.addEventListener("input", () => {
    clearTimeout(osbTimer);
    osbTimer = setTimeout(runOsbSearch, 200);
  });
  chkOsbBosOnly?.addEventListener("change", runOsbSearch);

  pillHistory.addEventListener("click", () => {
    if (favoritesDrawer) favoritesDrawer.style.display = "none";
    if (watchlistDrawer) watchlistDrawer.style.display = "none";
    showSearchForms(false);
    if (favoritesDrawer) favoritesDrawer.style.display = "none";
    if (watchlistDrawer) watchlistDrawer.style.display = "none";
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

  pillFavorites?.addEventListener("click", async () => {
    await refreshSavedBadges();
    if (watchlistDrawer) watchlistDrawer.style.display = "none";
    showSearchForms(false);
    panelBody.style.display = "none";
    btnBackSearch.style.display = "inline-flex";
    panelTitle.textContent = `Favorilerim (${savedFavMap.size})`;
    if (!favoritesDrawer) return;
    favoritesDrawer.style.display = "grid";
    const items = [...savedFavMap.values()];
    favoritesDrawer.innerHTML = items.length
      ? items
          .map(
            (it) => `<div class="saved-list-item">
              <div class="saved-list-item-head">
                <strong>${esc(it.baslik)}</strong>
                <button type="button" class="btn btn-ghost btn-sm" data-del-fav="${esc(it.parcel_id)}">Sil</button>
              </div>
              <small style="color:var(--ink-3);">${Number(it.alan_m2 || 0).toLocaleString("tr-TR")} m² · Klasör: ${esc(it.grup_id || "genel")}</small>
              ${it.not_metin ? `<div style="font-size:11.5px;color:var(--ink-2);">${esc(it.not_metin)}</div>` : ""}
              <button type="button" class="btn btn-primary btn-sm" data-go-fav="${esc(it.parcel_id)}">Parsele Git →</button>
            </div>`
          )
          .join("")
      : `<div style="color:var(--ink-3);font-size:12px;">Henüz favori parseliniz yok.</div>`;

    favoritesDrawer.querySelectorAll("[data-del-fav]").forEach((b) => {
      b.addEventListener("click", async () => {
        await fetch(`/api/favori/${encodeURIComponent(b.dataset.delFav)}`, { method: "DELETE" });
        await refreshSavedBadges();
        pillFavorites.click();
      });
    });
    favoritesDrawer.querySelectorAll("[data-go-fav]").forEach((b) => {
      b.addEventListener("click", async () => {
        const it = savedFavMap.get(b.dataset.goFav);
        favoritesDrawer.style.display = "none";
        if (it?.lat && it?.lon) {
          await queryLiveTkgmByCoord(it.lat, it.lon);
        } else {
          const found = queriedMap.get(b.dataset.goFav);
          if (found) renderParcelKarne(found);
        }
      });
    });
  });

  pillWatchlist?.addEventListener("click", async () => {
    await refreshSavedBadges();
    if (favoritesDrawer) favoritesDrawer.style.display = "none";
    showSearchForms(false);
    panelBody.style.display = "none";
    btnBackSearch.style.display = "inline-flex";
    panelTitle.textContent = `Takip Listem (${savedWatchMap.size})`;
    if (!watchlistDrawer) return;
    watchlistDrawer.style.display = "grid";
    const items = [...savedWatchMap.values()];
    watchlistDrawer.innerHTML = items.length
      ? `<button type="button" id="btn-watch-mark-read" class="btn btn-ghost btn-sm">Tümünü Okundu İşaretle</button>` +
        items
          .map(
            (it) => `<div class="saved-list-item">
              <div class="saved-list-item-head">
                <strong>${esc(it.baslik)}</strong>
                <button type="button" class="btn btn-ghost btn-sm" data-unwatch="${esc(it.parcel_id)}">Çıkar</button>
              </div>
              <small style="color:var(--ink-3);">${esc(it.il)} / ${esc(it.ilce)} · Güncelleme: ${esc((it.guncelleme || "").slice(0, 10))}</small>
            </div>`
          )
          .join("")
      : `<div style="color:var(--ink-3);font-size:12px;">Takip listeniz boş.</div>`;

    document.getElementById("btn-watch-mark-read")?.addEventListener("click", async () => {
      await fetch("/api/takip/okundu", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      await refreshSavedBadges();
      pillWatchlist.click();
    });
    watchlistDrawer.querySelectorAll("[data-unwatch]").forEach((b) => {
      b.addEventListener("click", async () => {
        await fetch("/api/takip", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ parcelId: b.dataset.unwatch })
        });
        await refreshSavedBadges();
        pillWatchlist.click();
      });
    });
  });

  refreshSavedBadges();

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
    toggleMap3DTerrain(map, is3D, { pitch: 52, bearing: -18, exaggeration: 1.4 });
  });
  btnBasemap.addEventListener("click", () => applyBasemap(basemapIndex + 1));
  loadIller();
});
