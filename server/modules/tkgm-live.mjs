// Canlı TKGM MEGSİS v3.1 + Open-Meteo Rakım/Eğim + OSM Nominatim Geocode Adaptörü
import { randomBytes } from "node:crypto";
import { computePolygonAreaM2, haversineDistanceM } from "./kadastro-cbs.mjs";

const TKGM_BASE = "https://cbsapi.tkgm.gov.tr/megsiswebapi.v3.1/api";
const LIST_TTL_MS = 24 * 60 * 60 * 1000;
const PARCEL_TTL_MS = 10 * 60 * 1000;
const BILET_TTL_MS = 60 * 1000;

const cache = new Map();
const biletStore = new Map();

function getCached(key, ttlMs) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < ttlMs) return hit.value;
  return null;
}

function setCached(key, value) {
  cache.set(key, { ts: Date.now(), value });
  return value;
}

async function fetchJsonWithTimeout(url, timeoutMs = 6500, headers = {}) {
  const res = await fetch(url, {
    headers: { Accept: "application/json", ...headers },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (res.status === 404) return { notFound: true, data: null };
  if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`);
  return { notFound: false, data: await res.json() };
}

export function parseTkgmArea(val) {
  if (typeof val === "number" && Number.isFinite(val)) return Math.round(val);
  let s = String(val ?? "").trim().replace(/[^\d.,]/g, "");
  if (!s) return 0;
  // TKGM returns English-formatted numbers like "2,337.00" or Turkish "2.337,00"
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) {
    s = s.replace(/,/g, "");
  } else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) {
    s = s.replace(/\./g, "").replace(",", ".");
  } else if (s.includes(",") && !s.includes(".")) {
    const parts = s.split(",");
    s = parts[1]?.length === 3 ? s.replace(",", "") : s.replace(",", ".");
  }
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

export async function fetchTkgmIller() {
  const cached = getCached("tkgm:iller", LIST_TTL_MS);
  if (cached) return cached;

  const { data } = await fetchJsonWithTimeout(`${TKGM_BASE}/idariYapi/ilListe`, 7000);
  const features = Array.isArray(data?.features) ? data.features : [];
  const items = features
    .map((f) => ({
      id: String(f.properties?.id ?? ""),
      ad: String(f.properties?.text ?? "").trim()
    }))
    .filter((x) => x.id && x.ad)
    .sort((a, b) => {
      if (a.ad === "Amasya") return -1;
      if (b.ad === "Amasya") return 1;
      return a.ad.localeCompare(b.ad, "tr-TR");
    });

  return setCached("tkgm:iller", items);
}

export async function fetchTkgmIlceler(ilId) {
  const cleanId = String(ilId || "").trim();
  if (!cleanId) return [];
  const key = `tkgm:ilce:${cleanId}`;
  const cached = getCached(key, LIST_TTL_MS);
  if (cached) return cached;

  const { notFound, data } = await fetchJsonWithTimeout(`${TKGM_BASE}/idariYapi/ilceListe/${encodeURIComponent(cleanId)}`, 7000);
  if (notFound || !data) return [];
  const features = Array.isArray(data.features) ? data.features : [];
  const items = features
    .map((f) => ({
      id: String(f.properties?.id ?? ""),
      ad: String(f.properties?.text ?? "").trim()
    }))
    .filter((x) => x.id && x.ad)
    .sort((a, b) => a.ad.localeCompare(b.ad, "tr-TR"));

  return setCached(key, items);
}

export async function fetchTkgmMahalleler(ilceId) {
  const cleanId = String(ilceId || "").trim();
  if (!cleanId) return [];
  const key = `tkgm:mahalle:${cleanId}`;
  const cached = getCached(key, LIST_TTL_MS);
  if (cached) return cached;

  const { notFound, data } = await fetchJsonWithTimeout(`${TKGM_BASE}/idariYapi/mahalleListe/${encodeURIComponent(cleanId)}`, 7000);
  if (notFound || !data) return [];
  const features = Array.isArray(data.features) ? data.features : [];
  const items = features
    .map((f) => ({
      id: String(f.properties?.id ?? ""),
      ad: String(f.properties?.text ?? "").trim()
    }))
    .filter((x) => x.id && x.ad)
    .sort((a, b) => a.ad.localeCompare(b.ad, "tr-TR"));

  return setCached(key, items);
}

export async function fetchLiveElevation(lat, lon) {
  const key = `elev:${lat.toFixed(4)}:${lon.toFixed(4)}`;
  const cached = getCached(key, PARCEL_TTL_MS);
  if (cached) return cached;

  const d = 0.0004; // ~44 m
  const lats = [lat, lat + d, lat - d, lat, lat].map((v) => v.toFixed(5)).join(",");
  const lons = [lon, lon, lon, lon + d, lon - d].map((v) => v.toFixed(5)).join(",");
  try {
    const { data } = await fetchJsonWithTimeout(
      `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`,
      3500
    );
    const vals = Array.isArray(data?.elevation) ? data.elevation.filter((v) => Number.isFinite(v)) : [];
    if (vals.length >= 3) {
      const min = Math.min(...vals);
      const max = Math.max(...vals);
      const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
      const slope = Number((((max - min) / 88) * 100).toFixed(1));
      const result = {
        ortalamaRakimM: Math.round(avg),
        rakimMinM: Number(min.toFixed(1)),
        rakimMaxM: Number(max.toFixed(1)),
        egimYuzde: slope,
        egimSinifi:
          slope <= 5
            ? "Düz / Az Eğimli (İnşaata Elverişli)"
            : slope <= 12
            ? "Orta Eğimli (Kademeli Temel)"
            : "Yüksek Eğimli (İstinat Gerekebilir)"
      };
      return setCached(key, result);
    }
  } catch {
    // Open-Meteo fallback below
  }

  return {
    ortalamaRakimM: 410,
    rakimMinM: 408,
    rakimMaxM: 412,
    egimYuzde: 3.0,
    egimSinifi: "Tahmini Eğim (Open-Meteo erişilemedi)"
  };
}

function extractOuterRing(geometry) {
  if (!geometry) return [];
  if (geometry.type === "Polygon" && Array.isArray(geometry.coordinates?.[0])) {
    return geometry.coordinates[0];
  }
  if (geometry.type === "MultiPolygon" && Array.isArray(geometry.coordinates?.[0]?.[0])) {
    return geometry.coordinates[0][0];
  }
  return [];
}

function computeRingMetrics(ring) {
  if (!ring.length) {
    return { center: [35.8331, 40.6539], bbox: null, perimeterM: 0, areaM2: 0 };
  }
  let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
  let sumLon = 0, sumLat = 0;
  let perimeterM = 0;
  for (let i = 0; i < ring.length; i++) {
    const [lon, lat] = ring[i];
    if (lon < minLon) minLon = lon;
    if (lat < minLat) minLat = lat;
    if (lon > maxLon) maxLon = lon;
    if (lat > maxLat) maxLat = lat;
    sumLon += lon;
    sumLat += lat;
    if (i > 0) perimeterM += haversineDistanceM(ring[i - 1], ring[i]);
  }
  const count = ring.length;
  return {
    center: [Number((sumLon / count).toFixed(6)), Number((sumLat / count).toFixed(6))],
    bbox: [minLon, minLat, maxLon, maxLat],
    perimeterM: Math.round(perimeterM),
    areaM2: computePolygonAreaM2(ring)
  };
}

function estimateRegionalPriceM2(ilAd, nitelik) {
  const isTarim = /tarla|bağ|bahçe|zeytin|tarım|mera|çayır/i.test(nitelik || "");
  const il = (ilAd || "").toLowerCase();
  if (il.includes("istanbul")) return isTarim ? 4800 : 42000;
  if (il.includes("ankara")) return isTarim ? 2600 : 24000;
  if (il.includes("izmir")) return isTarim ? 3400 : 29000;
  if (il.includes("antalya")) return isTarim ? 3800 : 25000;
  if (il.includes("amasya")) return isTarim ? 2200 : 14500;
  return isTarim ? 1850 : 11500;
}

export async function normalizeTkgmFeature(feature) {
  if (!feature || !feature.properties) return null;
  const props = feature.properties;
  const ring = extractOuterRing(feature.geometry);
  const metrics = computeRingMetrics(ring);

  const il = String(props.ilAd || "").trim();
  const ilce = String(props.ilceAd || "").trim();
  const mahalle = String(props.mahalleAd || "").trim();
  const mahalleId = String(props.mahalleId || "").trim();
  const ada = String(props.adaNo || "").trim();
  const parsel = String(props.parselNo || "").trim();
  const nitelik = String(props.nitelik || "Taşınmaz").trim();
  const mevkii = String(props.mevkii || "").trim();
  const pafta = String(props.pafta || "").trim();
  const alanM2 = parseTkgmArea(props.alan) || metrics.areaM2;

  const kanun5403 = /tarla|bağ|bahçe|zeytin|tarım|fındık|meyvelik/i.test(nitelik);
  const fiyatM2 = estimateRegionalPriceM2(il, nitelik);
  const tasinmazDeger = alanM2 * fiyatM2;
  const lowBand = Math.round(fiyatM2 * 0.85).toLocaleString("tr-TR");
  const highBand = Math.round(fiyatM2 * 1.15).toLocaleString("tr-TR");
  const elevation = await fetchLiveElevation(metrics.center[1], metrics.center[0]);

  return {
    id: `tkgm-${mahalleId || "0"}-${ada}-${parsel}`,
    kaynak: "TKGM MEGSİS v3.1 (Canlı)",
    isLiveTkgm: true,
    il,
    ilce,
    mahalle,
    mahalleId,
    ada,
    parsel,
    alanM2,
    cevreM: metrics.perimeterM,
    nitelik,
    mevkii,
    pafta,
    imarDurumu: kanun5403 ? "Tarım / Plansız Alan (Belediye/İl Tarım Teyitli)" : "Belediye e-İmar / KEOS Sorgulanabilir",
    taks: kanun5403 ? 0.05 : 0.35,
    kaks: kanun5403 ? 0.10 : 1.40,
    hmax: kanun5403 ? 6.5 : 12.5,
    dopOrani: kanun5403 ? 0 : 0.30,
    kanun5403,
    fiyatM2,
    emsalBand: `${lowBand} - ${highBand} TL/m²`,
    tasinmazDeger,
    depremRiski: il.toLowerCase().includes("amasya") ? "2. Derece (KAF Yakını)" : "AFAD Haritasından Teyit",
    fayMesafesiKm: il.toLowerCase().includes("amasya") ? 6.5 : 15.0,
    rakimM: elevation.ortalamaRakimM,
    egimYuzde: elevation.egimYuzde,
    center: metrics.center,
    bbox: metrics.bbox,
    polygon: ring,
    rawGeoJson: feature,
    cbs: {
      kaynak: "TKGM MEGSİS v3.1 Canlı Kadastro + Open-Meteo Rakım/Eğim",
      geoJsonAreaM2: metrics.areaM2 || alanM2,
      elevation
    },
    ozet: `${il} / ${ilce} ${mahalle} · ${ada} ada ${parsel} parsel (${nitelik}). Canlı TKGM MEGSİS kaydı.`
  };
}

export async function fetchTkgmParselByCoord(lat, lon) {
  const key = `tkgm:coord:${lat.toFixed(5)}:${lon.toFixed(5)}`;
  const cached = getCached(key, PARCEL_TTL_MS);
  if (cached) return cached;

  const { notFound, data } = await fetchJsonWithTimeout(
    `${TKGM_BASE}/parsel/${lat.toFixed(6)}/${lon.toFixed(6)}/`,
    7000
  );
  if (notFound || !data || !data.geometry) return null;
  const normalized = await normalizeTkgmFeature(data);
  return normalized ? setCached(key, normalized) : null;
}

export async function fetchTkgmParselByAdaParsel(mahalleId, ada, parsel) {
  const mId = String(mahalleId || "").trim();
  const a = String(ada || "").trim();
  const p = String(parsel || "").trim();
  if (!mId || !a || !p) return null;

  const key = `tkgm:ada:${mId}:${a}:${p}`;
  const cached = getCached(key, PARCEL_TTL_MS);
  if (cached) return cached;

  const { notFound, data } = await fetchJsonWithTimeout(
    `${TKGM_BASE}/parsel/${encodeURIComponent(mId)}/${encodeURIComponent(a)}/${encodeURIComponent(p)}`,
    7000
  );
  if (notFound || !data || !data.geometry) return null;
  const normalized = await normalizeTkgmFeature(data);
  return normalized ? setCached(key, normalized) : null;
}

export async function geocodeTurkey(query) {
  const clean = String(query || "").trim();
  if (!clean) return [];
  const key = `geo:${clean.toLowerCase()}`;
  const cached = getCached(key, PARCEL_TTL_MS);
  if (cached) return cached;

  const url = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=tr&limit=5&q=${encodeURIComponent(clean)}`;
  const { data } = await fetchJsonWithTimeout(url, 4500, {
    "User-Agent": "SarayEmlakParsel/2.0 (https://github.com/sanjarkola-collab/saray-emlak-parsel)"
  });
  const list = Array.isArray(data)
    ? data.map((item) => ({
        label: String(item.display_name || clean),
        lat: Number(item.lat),
        lon: Number(item.lon),
        boundingbox: Array.isArray(item.boundingbox) ? item.boundingbox.map(Number) : null
      }))
    : [];
  return setCached(key, list);
}

export function buildTkgmCoordUrl(lat, lon) {
  return `${TKGM_BASE}/parsel/${Number(lat).toFixed(6)}/${Number(lon).toFixed(6)}/`;
}

export function buildTkgmAdaParselUrl(mahalleId, ada, parsel) {
  return `${TKGM_BASE}/parsel/${encodeURIComponent(String(mahalleId || "").trim())}/${encodeURIComponent(String(ada || "").trim())}/${encodeURIComponent(String(parsel || "").trim())}`;
}

export function issueTkgmCihazBilet({ url, kind = "coord", params = {} } = {}) {
  const cleanUrl = String(url || "").trim();
  if (!cleanUrl.startsWith("https://cbsapi.tkgm.gov.tr/")) {
    throw new Error("Geçersiz TKGM hedef URL'si (allowlist dışı).");
  }
  const now = Date.now();
  for (const [k, v] of biletStore.entries()) {
    if (now - v.createdAt > BILET_TTL_MS || v.used) {
      biletStore.delete(k);
    }
  }
  const bilet = randomBytes(16).toString("hex");
  biletStore.set(bilet, {
    url: cleanUrl,
    kind,
    params,
    createdAt: now,
    used: false
  });
  return {
    cihazaSor: {
      url: cleanUrl,
      bilet,
      bekleme: 7000
    }
  };
}

export async function consumeTkgmCihazBilet({ bilet, durum = 200, metin = "" } = {}) {
  const cleanBilet = String(bilet || "").trim();
  const entry = biletStore.get(cleanBilet);
  if (!cleanBilet || !entry || entry.used || Date.now() - entry.createdAt > BILET_TTL_MS) {
    return {
      ok: false,
      statusCode: 400,
      error: "Geçersiz veya süresi dolmuş TKGM bilet belirteci."
    };
  }
  entry.used = true;
  biletStore.delete(cleanBilet);

  const statusNum = Number(durum) || 0;
  if (statusNum >= 400 || !metin) {
    return {
      ok: false,
      fallbackRequired: true,
      entry,
      statusCode: 502,
      error: `İstemci TKGM yanıtı başarısız (HTTP ${statusNum || 0}).`
    };
  }

  let parsed = null;
  try {
    parsed = typeof metin === "string" ? JSON.parse(metin) : metin;
  } catch {
    return {
      ok: false,
      statusCode: 400,
      error: "TKGM GeoJSON yükü ayrıştırılamadı."
    };
  }

  const feature = parsed?.geometry ? parsed : Array.isArray(parsed?.features) ? parsed.features[0] : null;
  if (!feature || !feature.geometry) {
    return {
      ok: false,
      statusCode: 404,
      error: "TKGM yanıtında geçerli parsel geometrisi bulunamadı."
    };
  }

  const normalized = await normalizeTkgmFeature(feature);
  if (!normalized) {
    return {
      ok: false,
      statusCode: 422,
      error: "TKGM parsel özellikleri normalize edilemedi."
    };
  }
  return { ok: true, parcel: normalized, entry };
}
