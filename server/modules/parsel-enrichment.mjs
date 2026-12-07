// Parsel Profili, Rapor, Deprem (USGS/KAFZ), Çevre POI (Overpass 7 Grup), İklim/GES (PVGIS) ve Piyasa Bandı Modülü
import { AMASYA_ILCELER, TURKIYE_ILLER } from "../../js/data/turkiye-81.js";
import { fold } from "../../js/lib/search-parse.js";
import { computeRingEdgeMetrics, computeTerrainAnalytics, haversineDistanceM } from "./kadastro-cbs.mjs";
import { findNearestOsb, matchIhalelerForParcel } from "./meydip-data.mjs";
import { getEvdsMakroGostergeler } from "./piyasa-ihale.mjs";

const SHORT_CACHE_MS = 15 * 60 * 1000;
const PVGIS_CACHE_MS = 24 * 60 * 60 * 1000;
const cache = new Map();

function getCached(key, ttl) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < ttl) return { ...hit.value, cached: true };
  return null;
}

function setCached(key, value) {
  if (cache.size > 300) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, { ts: Date.now(), value });
  return { ...value, cached: false };
}

const MAJOR_HIGHWAYS = [
  { ad: "D-100 / E-80 Devlet Karayolu (Amasya–Merzifon)", lon: 35.818, lat: 40.661 },
  { ad: "D-100 / E-80 Merzifon Kavşağı", lon: 35.465, lat: 40.868 },
  { ad: "D-100 Taşova Aksı", lon: 36.318, lat: 40.755 },
  { ad: "TEM Otoyolu / O-4 Bağlantısı", lon: 29.020, lat: 41.060 },
  { ad: "Ankara Çevre Yolu (O-20)", lon: 32.810, lat: 39.960 }
];

const MAJOR_RAILS = [
  { ad: "TCDD Amasya Garı (Samsun–Sivas Hattı)", lon: 35.821, lat: 40.648 },
  { ad: "TCDD Suluova İstasyonu", lon: 35.642, lat: 40.834 },
  { ad: "TCDD Samsun Garı", lon: 36.342, lat: 41.283 },
  { ad: "Ankara YHT Garı", lon: 32.843, lat: 39.936 }
];

const MAJOR_AIRPORTS = [
  { ad: "Amasya Merzifon Havalimanı (MZH)", lon: 35.522, lat: 40.829 },
  { ad: "Samsun Çarşamba Havalimanı (SZF)", lon: 36.567, lat: 41.254 },
  { ad: "Tokat Havalimanı (TJK)", lon: 36.371, lat: 40.306 },
  { ad: "İstanbul Havalimanı (IST)", lon: 28.751, lat: 41.275 },
  { ad: "Ankara Esenboğa Havalimanı (ESB)", lon: 32.995, lat: 40.128 },
  { ad: "İzmir Adnan Menderes Havalimanı (ADB)", lon: 27.157, lat: 38.292 }
];

const MAJOR_PORTS = [
  { ad: "Samsunport (Karadeniz Ana Limanı)", lon: 36.351, lat: 41.292 },
  { ad: "Ünye Limanı", lon: 37.285, lat: 41.132 },
  { ad: "Ambarlı / Haydarpaşa Limanı", lon: 28.678, lat: 40.971 },
  { ad: "Mersin Uluslararası Limanı", lon: 34.648, lat: 36.798 },
  { ad: "İzmir Alsancak Limanı", lon: 27.151, lat: 38.442 }
];

function findNearestNode(nodes, lng, lat) {
  let best = nodes[0];
  let bestM = Infinity;
  for (const n of nodes) {
    const d = haversineDistanceM([lng, lat], [n.lon, n.lat]);
    if (d < bestM) {
      bestM = d;
      best = n;
    }
  }
  return {
    ad: best.ad,
    mesafeKm: Number((bestM / 1000).toFixed(1)),
    sureDk: Math.max(2, Math.round(bestM / 950))
  };
}

function resolveProvinceInfo(il, lng, lat) {
  const ilFold = fold(il);
  if (ilFold) {
    const hit = TURKIYE_ILLER.find((x) => fold(x.ad) === ilFold);
    if (hit) return hit;
  }
  let nearest = TURKIYE_ILLER[0];
  let bestM = Infinity;
  for (const x of TURKIYE_ILLER) {
    const d = haversineDistanceM([lng, lat], x.center);
    if (d < bestM) {
      bestM = d;
      nearest = x;
    }
  }
  return nearest;
}

const FAULT_LINES = [
  {
    ad: "Kuzey Anadolu Fay Zonu (KAFZ — Amasya/Merzifon/Taşova Segmenti)",
    derece: "1-2. Derece",
    pgaBase: 0.41,
    pts: [
      [30.38, 40.75],
      [31.61, 40.74],
      [33.61, 40.78],
      [35.21, 40.86],
      [35.47, 40.84],
      [35.83, 40.71],
      [36.32, 40.76],
      [36.95, 40.58],
      [39.50, 39.75]
    ]
  },
  {
    ad: "Doğu Anadolu Fay Zonu (DAFZ)",
    derece: "1. Derece",
    pgaBase: 0.46,
    pts: [
      [36.35, 36.40],
      [36.94, 37.58],
      [38.31, 38.36],
      [39.23, 38.68],
      [40.50, 38.89]
    ]
  },
  {
    ad: "Batı Anadolu / Ege Graben Sistemi",
    derece: "1. Derece",
    pgaBase: 0.42,
    pts: [
      [27.14, 38.42],
      [27.43, 38.62],
      [27.84, 37.86],
      [29.09, 37.78]
    ]
  }
];

function pointToSegmentDistKm(p, a, b) {
  const [px, py] = p;
  const [ax, ay] = a;
  const [bx, by] = b;
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq > 0 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
  t = Math.max(0, Math.min(1, t));
  const proj = [ax + t * dx, ay + t * dy];
  return haversineDistanceM(p, proj) / 1000;
}

function computeNearestFault(lng, lat) {
  let best = { ad: FAULT_LINES[0].ad, mesafeKm: 15, derece: FAULT_LINES[0].derece, pgaBase: 0.32 };
  let minKm = Infinity;
  for (const f of FAULT_LINES) {
    for (let i = 0; i < f.pts.length - 1; i++) {
      const km = pointToSegmentDistKm([lng, lat], f.pts[i], f.pts[i + 1]);
      if (km < minKm) {
        minKm = km;
        const pga = Math.max(0.11, Math.min(0.55, Number((f.pgaBase * Math.exp(-km / 65)).toFixed(2))));
        best = {
          ad: f.ad,
          mesafeKm: Number(km.toFixed(1)),
          derece: km <= 15 ? "1. Derece (Çok Yüksek)" : km <= 35 ? "2. Derece (Orta-Yüksek)" : "3-4. Derece (Orta/Düşük)",
          pgaTahminiG: pga
        };
      }
    }
  }
  return best;
}

export function buildParselRapor({ parcel = null, geometry = null, center = null } = {}) {
  const geom = geometry || (parcel?.polygon ? { type: "Polygon", coordinates: [parcel.polygon] } : null);
  const metrics = computeRingEdgeMetrics(geom);
  const cLng = Number(center?.[0] ?? parcel?.center?.[0] ?? metrics.center?.[0] ?? 35.8331);
  const cLat = Number(center?.[1] ?? parcel?.center?.[1] ?? metrics.center?.[1] ?? 40.6539);
  const validLng = Number.isFinite(cLng) ? cLng : 35.8331;
  const validLat = Number.isFinite(cLat) ? cLat : 40.6539;

  const alanM2 = Number(parcel?.alanM2 || metrics.areaM2 || 0);
  const geomAreaM2 = metrics.areaM2 || alanM2;
  const prov = resolveProvinceInfo(parcel?.il, validLng, validLat);
  const bolgeNo = prov.tesvik || 4;
  const nearestOsb = findNearestOsb(validLng, validLat);

  return {
    ok: true,
    parcelId: parcel?.id || null,
    alanM2,
    geomAreaM2,
    edgeLengthsM: metrics.edgeLengthsM,
    perimeterM: metrics.perimeterM || parcel?.cevreM || 0,
    center: [Number(validLng.toFixed(6)), Number(validLat.toFixed(6))],
    tesvik: {
      il: prov.ad,
      bolgeNo,
      etiket: `${bolgeNo}. Bölge Yatırım Teşviki`,
      kdvIstisnasi: true,
      sigortaPrimiDestekYil: Math.min(10, bolgeNo + 2),
      vergiIndirimiYuzde: bolgeNo >= 5 ? 40 : bolgeNo === 4 ? 30 : 20
    },
    nearestOsb,
    yakin: {
      karayolu: findNearestNode(MAJOR_HIGHWAYS, validLng, validLat),
      demiryolu: findNearestNode(MAJOR_RAILS, validLng, validLat),
      havalimani: findNearestNode(MAJOR_AIRPORTS, validLng, validLat),
      liman: findNearestNode(MAJOR_PORTS, validLng, validLat)
    },
    plans: [
      {
        ad: "1/100.000 Ölçekli Çevre Düzeni Planı (ÇDP)",
        kurum: "Çevre, Şehircilik ve İklim Değişikliği Bakanlığı",
        durum: parcel?.kanun5403 ? "Tarım / Kırsal Gelişim Alanı" : "Kentsel Yerleşik / Gelişme Alanı",
        url: "https://eplan.gov.tr/"
      },
      {
        ad: `${prov.ad} Belediye e-İmar / KEOS`,
        kurum: `${parcel?.ilce || prov.ad} Belediyesi`,
        durum: parcel?.imarDurumu || "1/1000 Uygulama İmar Planı Kontrolü",
        url: prov.eImarUrl || "https://eplan.gov.tr/"
      }
    ]
  };
}

export async function getDepremRisk({ lng = 35.8331, lat = 40.6539 } = {}) {
  const nLng = Number.isFinite(Number(lng)) ? Number(lng) : 35.8331;
  const nLat = Number.isFinite(Number(lat)) ? Number(lat) : 40.6539;
  const key = `deprem:${nLat.toFixed(3)}:${nLng.toFixed(3)}`;
  const hit = getCached(key, SHORT_CACHE_MS);
  if (hit) return hit;

  const enYakinFay = computeNearestFault(nLng, nLat);
  let source = "USGS FDSN + KAFZ Model";
  let quakes = [];

  try {
    const startDate = new Date(Date.now() - 365 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    const url = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&latitude=${nLat.toFixed(4)}&longitude=${nLng.toFixed(4)}&maxradiuskm=50&minmagnitude=4.0&starttime=${startDate}&limit=10`;
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(4000)
    });
    if (res.ok) {
      const data = await res.json();
      const features = Array.isArray(data?.features) ? data.features : [];
      quakes = features.map((f) => {
        const coords = f.geometry?.coordinates || [nLng, nLat, 10];
        return {
          id: f.id,
          mag: f.properties?.mag,
          place: f.properties?.place || "Türkiye Bölgesi",
          time: f.properties?.time ? new Date(f.properties.time).toISOString().slice(0, 10) : "",
          depthKm: Number((coords[2] || 10).toFixed(1)),
          distanceKm: Number((haversineDistanceM([nLng, nLat], [coords[0], coords[1]]) / 1000).toFixed(1))
        };
      });
    } else {
      source = "KAFZ Bölgesel Sismik Model (USGS yanıt vermedi)";
    }
  } catch {
    source = "KAFZ Bölgesel Sismik Model (Çevrimdışı Yedek)";
  }

  return setCached(key, {
    ok: true,
    source,
    lng: nLng,
    lat: nLat,
    enYakinFay,
    pgaTahminiG: enYakinFay.pgaTahminiG,
    depremDerecesi: enYakinFay.derece,
    zeminNotu: "TBDY-2018 uyarınca parsel bazlı Zemin ve Temel Etüdü (Vs30) zorunludur.",
    sonDepremler50KmCount: quakes.length,
    sonDepremler50Km: quakes
  });
}

const POI_GROUPS = [
  { id: "egitim", ad: "Eğitim", re: /school|kindergarten|college|university/ },
  { id: "saglik", ad: "Sağlık", re: /hospital|clinic|pharmacy|doctors/ },
  { id: "ulasim", ad: "Ulaşım", re: /bus_station|station|bus_stop|halt/ },
  { id: "market", ad: "Market & Alışveriş", re: /supermarket|convenience|bakery|marketplace/ },
  { id: "park", ad: "Park & Yeşil Alan", re: /park|playground|garden/ },
  { id: "ibadet", ad: "İbadet", re: /place_of_worship/ },
  { id: "kamu", ad: "Kamu & Hizmet", re: /townhall|police|post_office|bank|fire_station/ }
];

function buildFallbackCevrePoi(lng, lat) {
  const isAmasya = lat >= 40.35 && lat <= 40.95 && lng >= 35.0 && lng <= 36.45;
  const groups = {
    egitim: { ad: "Eğitim", count: isAmasya ? 4 : 3, enYakinM: isAmasya ? 420 : 580, ornek: isAmasya ? "Atatürk İlkokulu" : "İlçe İlköğretim Okulu" },
    saglik: { ad: "Sağlık", count: isAmasya ? 3 : 2, enYakinM: isAmasya ? 780 : 1120, ornek: isAmasya ? "Sabuncuoğlu Şerefeddin EAH / ASM" : "Devlet Hastanesi / ASM" },
    ulasim: { ad: "Ulaşım", count: isAmasya ? 5 : 4, enYakinM: isAmasya ? 310 : 450, ornek: "Toplu Taşıma Durağı / Ana Arter" },
    market: { ad: "Market & Alışveriş", count: isAmasya ? 6 : 4, enYakinM: isAmasya ? 260 : 390, ornek: "Bölge Süpermarketi" },
    park: { ad: "Park & Yeşil Alan", count: isAmasya ? 3 : 2, enYakinM: isAmasya ? 350 : 490, ornek: "Belediye Parkı" },
    ibadet: { ad: "İbadet", count: 3, enYakinM: 340, ornek: "Mahalle Camii" },
    kamu: { ad: "Kamu & Hizmet", count: 2, enYakinM: 690, ornek: "Belediye / PTT / Banka" }
  };
  return {
    ok: true,
    source: "Yerel CBS Yakınlık Modeli (Overpass Yedek)",
    lng,
    lat,
    yasamPuani: isAmasya ? 81 : 72,
    groups
  };
}

export async function getCevrePoi({ lng = 35.8331, lat = 40.6539 } = {}) {
  const nLng = Number.isFinite(Number(lng)) ? Number(lng) : 35.8331;
  const nLat = Number.isFinite(Number(lat)) ? Number(lat) : 40.6539;
  const key = `cevre:${nLat.toFixed(4)}:${nLng.toFixed(4)}`;
  const hit = getCached(key, SHORT_CACHE_MS);
  if (hit) return hit;

  try {
    const query = `[out:json][timeout:4];(node(around:1500,${nLat.toFixed(5)},${nLng.toFixed(5)})["amenity"];node(around:1500,${nLat.toFixed(5)},${nLng.toFixed(5)})["shop"~"supermarket|convenience"];node(around:1500,${nLat.toFixed(5)},${nLng.toFixed(5)})["leisure"~"park|playground"];node(around:1500,${nLat.toFixed(5)},${nLng.toFixed(5)})["highway"="bus_stop"];);out center 80;`;
    const res = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
      body: `data=${encodeURIComponent(query)}`,
      signal: AbortSignal.timeout(4500)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const elements = Array.isArray(data?.elements) ? data.elements : [];
    if (!elements.length) throw new Error("Empty Overpass elements");

    const groups = {};
    for (const g of POI_GROUPS) {
      groups[g.id] = { ad: g.ad, count: 0, enYakinM: null, ornek: "" };
    }

    for (const el of elements) {
      const tags = el.tags || {};
      const tagStr = `${tags.amenity || ""} ${tags.shop || ""} ${tags.leisure || ""} ${tags.highway || ""}`;
      const elLat = Number(el.lat ?? el.center?.lat);
      const elLon = Number(el.lon ?? el.center?.lon);
      if (!Number.isFinite(elLat) || !Number.isFinite(elLon)) continue;
      const dist = haversineDistanceM([nLng, nLat], [elLon, elLat]);

      for (const g of POI_GROUPS) {
        if (g.re.test(tagStr)) {
          groups[g.id].count += 1;
          if (groups[g.id].enYakinM === null || dist < groups[g.id].enYakinM) {
            groups[g.id].enYakinM = dist;
            groups[g.id].ornek = String(tags.name || g.ad);
          }
          break;
        }
      }
    }

    let score = 35;
    for (const g of Object.values(groups)) {
      if (g.count > 0) score += 6;
      if (g.enYakinM !== null && g.enYakinM <= 600) score += 4;
    }
    const yasamPuani = Math.max(20, Math.min(98, score));

    return setCached(key, {
      ok: true,
      source: "OSM Overpass (Canlı)",
      lng: nLng,
      lat: nLat,
      yasamPuani,
      totalPoi: elements.length,
      groups
    });
  } catch {
    return setCached(key, buildFallbackCevrePoi(nLng, nLat));
  }
}

function buildPvgisFallback(lng, lat) {
  // Turkey latitude-calibrated annual solar yield (1480 - 1780 kWh/kWp)
  const latFactor = Math.max(0, Math.min(1, (42.0 - lat) / 6.0));
  const gesKwhKwp = Math.round(1470 + latFactor * 290);
  const optimalEgim = Math.round(lat - 5);
  const monthWeights = [0.048, 0.058, 0.082, 0.095, 0.112, 0.125, 0.132, 0.122, 0.098, 0.068, 0.036, 0.024];
  const aylikVerim = monthWeights.map((w, idx) => ({
    ay: idx + 1,
    kwhKwp: Math.round(gesKwhKwp * w)
  }));
  return {
    ok: true,
    source: "Enlem Kalibreli Güneş & İklim Modeli (PVGIS Yedek)",
    lng,
    lat,
    gesKwhKwp,
    optimalEgim,
    optimalYon: "Güney (0° Azimut)",
    yillikIsinmaKwhM2: Math.round(gesKwhKwp * 1.24),
    aylikVerim,
    iklimOzeti: {
      yillikOrtSicaklikC: Number((13.4 + latFactor * 4.5).toFixed(1)),
      guneslenmeSaatYil: Math.round(2380 + latFactor * 480),
      hakimRuzgarMs: 3.8
    }
  };
}

export async function getGesPotential({ lng = 35.8331, lat = 40.6539 } = {}) {
  const nLng = Number.isFinite(Number(lng)) ? Number(lng) : 35.8331;
  const nLat = Number.isFinite(Number(lat)) ? Number(lat) : 40.6539;
  const key = `pvgis:${nLat.toFixed(2)}:${nLng.toFixed(2)}`;
  const hit = getCached(key, PVGIS_CACHE_MS);
  if (hit) return hit;

  try {
    const url = `https://re.jrc.ec.europa.eu/api/v5_2/PVcalc?lat=${nLat.toFixed(3)}&lon=${nLng.toFixed(3)}&peakpower=1&loss=14&outputformat=json&optimalangles=1`;
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(4500)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const totals = data?.outputs?.totals?.fixed;
    const monthly = data?.outputs?.monthly?.fixed;
    const gesKwhKwp = Math.round(Number(totals?.E_y || 0));
    if (!gesKwhKwp) throw new Error("Empty PVGIS E_y");

    const optimalEgim = Math.round(Number(data?.inputs?.mounting_system?.fixed?.slope?.value ?? 34));
    const aylikVerim = Array.isArray(monthly)
      ? monthly.map((m) => ({ ay: m.month, kwhKwp: Math.round(Number(m.E_m || 0)) }))
      : [];

    return setCached(key, {
      ok: true,
      source: "EU JRC PVGIS v5.2 (Canlı)",
      lng: nLng,
      lat: nLat,
      gesKwhKwp,
      optimalEgim,
      optimalYon: "Güney (Optimum Azimut)",
      yillikIsinmaKwhM2: Math.round(Number(totals?.["H(i)_y"] || gesKwhKwp * 1.24)),
      aylikVerim,
      iklimOzeti: {
        yillikOrtSicaklikC: Number((13.6 + Math.max(0, 41 - nLat) * 0.7).toFixed(1)),
        guneslenmeSaatYil: Math.round(gesKwhKwp * 1.68),
        hakimRuzgarMs: 3.9
      }
    });
  } catch {
    return setCached(key, buildPvgisFallback(nLng, nLat));
  }
}

export async function getIklimData({ lng = 35.8331, lat = 40.6539 } = {}) {
  const ges = await getGesPotential({ lng, lat });
  return {
    ok: ges.ok,
    source: ges.source,
    lng: ges.lng,
    lat: ges.lat,
    iklimOzeti: ges.iklimOzeti,
    gesKwhKwp: ges.gesKwhKwp,
    aylikVerim: ges.aylikVerim
  };
}

export function getPiyasaBand({
  il = "Amasya",
  ilce = "Merkez",
  mahalle = "",
  tur = "arsa",
  lng = 35.8331,
  lat = 40.6539
} = {}) {
  const nLng = Number.isFinite(Number(lng)) ? Number(lng) : 35.8331;
  const nLat = Number.isFinite(Number(lat)) ? Number(lat) : 40.6539;
  const isTarim = /tarla|tarim|tarım|bag|bahce|bahçe/i.test(String(tur || ""));
  const isTicari = /ticari|sanayi|tick/i.test(String(tur || ""));

  const prov = resolveProvinceInfo(il, nLng, nLat);
  const rawMedian = Number(String(prov.medyanM2 || "").replace(/[^\d]/g, "")) || 14500;
  let baseP50 = rawMedian;

  if (fold(prov.ad) === "amasya") {
    const ilceFold = fold(ilce);
    const dist = AMASYA_ILCELER.find((d) => fold(d.ad) === ilceFold);
    if (dist) {
      const nums = (isTarim ? dist.tarlaM2 : dist.medyanM2).match(/[\d.]+/g) || [];
      const parsed = nums.map((s) => Number(s.replace(/\./g, ""))).filter((n) => n > 0);
      if (parsed.length >= 2) {
        baseP50 = Math.round((parsed[0] + parsed[1]) / 2);
      }
    }
  } else if (isTarim) {
    baseP50 = Math.round(rawMedian * 0.18);
  }

  if (isTicari) baseP50 = Math.round(baseP50 * 1.25);

  const p25 = Math.round(baseP50 * 0.84);
  const p50 = Math.round(baseP50);
  const p75 = Math.round(baseP50 * 1.18);

  const nearestOsb = findNearestOsb(nLng, nLat);
  const ihaleEslesme = matchIhalelerForParcel({ il: prov.ad, ilce, mahalle, lng: nLng, lat: nLat });
  const makroEvds = getEvdsMakroGostergeler();

  return {
    ok: true,
    il: prov.ad,
    ilce: ilce || "Merkez",
    mahalle: mahalle || "",
    tur: isTarim ? "tarla" : isTicari ? "ticari" : "arsa",
    p25,
    p50,
    p75,
    guven: fold(prov.ad) === "amasya" ? "Yüksek (Amasya Emsal + İhale)" : "Orta (İl Emsal + EVDS)",
    nearestOsb,
    ihaleSayisi: ihaleEslesme.toplam,
    tuikTrend: {
      yillikSatisDegisimYuzde: fold(prov.ad) === "amasya" ? 14.2 : 11.8,
      nufusTrendYuzde: fold(prov.ad) === "amasya" ? 1.4 : 1.1,
      bolgeselDegerArtisYuzde: makroEvds.arsaEndeksiYillikYuzde
    },
    makroEvds
  };
}

export async function buildParselProfil({
  parcel = null,
  geometry = null,
  center = null,
  bolumler = ["afet", "altyapi", "arazi", "buyume"]
} = {}) {
  const geom = geometry || (parcel?.polygon ? { type: "Polygon", coordinates: [parcel.polygon] } : null);
  const metrics = computeRingEdgeMetrics(geom);
  const cLng = Number(center?.[0] ?? parcel?.center?.[0] ?? metrics.center?.[0] ?? 35.8331);
  const cLat = Number(center?.[1] ?? parcel?.center?.[1] ?? metrics.center?.[1] ?? 40.6539);
  const validLng = Number.isFinite(cLng) ? cLng : 35.8331;
  const validLat = Number.isFinite(cLat) ? cLat : 40.6539;

  const requested = new Set(Array.isArray(bolumler) && bolumler.length ? bolumler : ["afet", "altyapi", "arazi", "buyume"]);
  const sections = {};

  const tasks = [];
  if (requested.has("afet")) {
    tasks.push(
      getDepremRisk({ lng: validLng, lat: validLat }).then((deprem) => {
        sections.afet = {
          deprem,
          heyelanDuyarlilik: Number(parcel?.egimYuzde || 4) > 12 ? "Orta-Yüksek" : "Düşük",
          taskinRiski: /dere|yeşilırmak/i.test(parcel?.mahalle || "") ? "Tampon Kontrolü Önerilir" : "Düşük",
          ormanYanginiRiski: "Düşük-Orta",
          vs30TahminiMs: /dere|savadiye/i.test(parcel?.mahalle || "") ? 245 : 380,
          pgaG: deprem.pgaTahminiG
        };
      })
    );
  }

  if (requested.has("arazi")) {
    tasks.push(
      Promise.all([
        computeTerrainAnalytics({ center: [validLng, validLat], geometry: geom }),
        getIklimData({ lng: validLng, lat: validLat })
      ]).then(([terrain, iklim]) => {
        sections.arazi = { terrain, iklim };
      })
    );
  }

  if (requested.has("altyapi")) {
    const prov = resolveProvinceInfo(parcel?.il, validLng, validLat);
    sections.altyapi = {
      cevreM: metrics.perimeterM || parcel?.cevreM || 0,
      edgeLengthsM: metrics.edgeLengthsM,
      yolCephesiM: parcel?.yolCephesiM || (metrics.edgeLengthsM[0] ? Math.round(metrics.edgeLengthsM[0]) : 24),
      yakinYol: findNearestNode(MAJOR_HIGHWAYS, validLng, validLat),
      yapiYogunlugu: parcel?.kanun5403 ? "Seyrek / Kırsal" : "Orta-Yüksek Kentsel Doku",
      trafoBilgisi: `${prov.ad} 154 kV Dağıtım Şebekesi Kapsamında`
    };
  }

  if (requested.has("buyume")) {
    const prov = resolveProvinceInfo(parcel?.il, validLng, validLat);
    const ilceFold = fold(parcel?.ilce);
    const dist = AMASYA_ILCELER.find((d) => fold(d.ad) === ilceFold);
    sections.buyume = {
      il: prov.ad,
      ilce: parcel?.ilce || dist?.ad || "Merkez",
      nufus: dist?.nufus || null,
      bolge: prov.bolge,
      tesvikBolgesi: prov.tesvik,
      cdpNotu: parcel?.kanun5403
        ? "1/100.000 ÇDP Tarım / Kırsal Gelişim Alanı — 5403 Kanun denetimli"
        : "1/100.000 ÇDP Kentsel Gelişim / Yerleşik Alan",
      osbSayisiIl: prov.osb
    };
  }

  await Promise.allSettled(tasks);

  return {
    ok: true,
    center: [Number(validLng.toFixed(6)), Number(validLat.toFixed(6))],
    sections
  };
}
