// Canlı İnternet Sorgu Araçları (Open-Meteo Elevation, OSM Nominatim Reverse, DuckDuckGo Instant Answer, TR Wikipedia)
const TTL_MS = 10 * 60 * 1000;
const NOMINATIM_UA = "SarayEmlakParsel/2.0 (https://github.com/sanjarkola-collab/saray-emlak-parsel)";
const WIKI_UA = "SarayEmlakParsel/2.0";

const cache = new Map();
let nominatimLastTs = 0;
let nominatimQueue = Promise.resolve();

function getCached(key) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < TTL_MS) {
    return { ...hit.value, cached: true };
  }
  return null;
}

function setCached(key, value) {
  if (cache.size > 400) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, { ts: Date.now(), value });
  return { ...value, cached: false };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function scheduleNominatim(taskFn) {
  const next = nominatimQueue.then(async () => {
    const elapsed = Date.now() - nominatimLastTs;
    if (elapsed < 1050) {
      await sleep(1050 - elapsed);
    }
    nominatimLastTs = Date.now();
    return taskFn();
  });
  nominatimQueue = next.catch(() => {});
  return next;
}

export async function fetchOpenMeteoElevation({ lat = 40.6539, lon = 35.8331, points = null } = {}) {
  let coords = [];
  if (Array.isArray(points) && points.length > 0) {
    coords = points
      .map((pt) => {
        if (Array.isArray(pt) && pt.length >= 2) {
          return { lon: Number(pt[0]), lat: Number(pt[1]) };
        }
        return { lon: Number(pt?.lon ?? pt?.lng), lat: Number(pt?.lat) };
      })
      .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lon));
  }
  if (!coords.length) {
    const nLat = Number(lat);
    const nLon = Number(lon);
    if (!Number.isFinite(nLat) || !Number.isFinite(nLon)) {
      return { ok: false, source: "api.open-meteo.com", elevations: [], elevation: null, error: "Geçersiz koordinat" };
    }
    coords = [{ lat: nLat, lon: nLon }];
  }

  const lats = coords.map((c) => c.lat.toFixed(5)).join(",");
  const lons = coords.map((c) => c.lon.toFixed(5)).join(",");
  const key = `elev:${lats}:${lons}`;
  const hit = getCached(key);
  if (hit) return hit;

  try {
    const url = `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`;
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const elevations = Array.isArray(data?.elevation) ? data.elevation.filter((v) => Number.isFinite(v)) : [];
    if (!elevations.length) throw new Error("Empty elevation array");
    return setCached(key, {
      ok: true,
      source: "api.open-meteo.com",
      lat: coords[0].lat,
      lon: coords[0].lon,
      elevation: Math.round(elevations[0] * 10) / 10,
      elevations
    });
  } catch (err) {
    return {
      ok: false,
      source: "api.open-meteo.com",
      lat: coords[0].lat,
      lon: coords[0].lon,
      elevation: null,
      elevations: [],
      error: err.message
    };
  }
}

export async function fetchNominatimReverse({ lat = 40.6539, lon = 35.8331 } = {}) {
  const nLat = Number(lat);
  const nLon = Number(lon);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLon)) {
    return { ok: false, source: "nominatim.openstreetmap.org", error: "Geçersiz koordinat" };
  }

  const key = `nom:${nLat.toFixed(5)}:${nLon.toFixed(5)}`;
  const hit = getCached(key);
  if (hit) return hit;

  try {
    const data = await scheduleNominatim(async () => {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${nLat.toFixed(6)}&lon=${nLon.toFixed(6)}&accept-language=tr&addressdetails=1`;
      const res = await fetch(url, {
        headers: {
          Accept: "application/json",
          "User-Agent": NOMINATIM_UA
        },
        signal: AbortSignal.timeout(5500)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    });

    const addr = data?.address || {};
    const il = String(addr.province || addr.state || addr.city || "").trim();
    const ilce = String(addr.town || addr.county || addr.city_district || addr.district || "").trim();
    const mahalle = String(addr.suburb || addr.neighbourhood || addr.quarter || addr.village || "").trim();

    return setCached(key, {
      ok: Boolean(data?.display_name || il || ilce),
      source: "nominatim.openstreetmap.org",
      lat: nLat,
      lon: nLon,
      displayName: String(data?.display_name || ""),
      il,
      ilce,
      mahalle,
      road: String(addr.road || ""),
      postcode: String(addr.postcode || ""),
      address: addr
    });
  } catch (err) {
    return {
      ok: false,
      source: "nominatim.openstreetmap.org",
      lat: nLat,
      lon: nLon,
      displayName: "",
      address: {},
      error: err.message
    };
  }
}

async function queryDuckDuckGoSingle(q) {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&skip_disambig=1`;
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": NOMINATIM_UA },
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

export async function fetchDuckDuckGoContext({ query = "Amasya", fallbackQuery = "" } = {}) {
  const cleanQ = String(query || "").trim();
  const cleanFallback = String(fallbackQuery || "").trim();
  if (!cleanQ && !cleanFallback) {
    return { ok: false, source: "api.duckduckgo.com", error: "Sorgu boş" };
  }

  const key = `ddg:${cleanQ.toLowerCase()}::${cleanFallback.toLowerCase()}`;
  const hit = getCached(key);
  if (hit) return hit;

  try {
    let queryUsed = cleanQ || cleanFallback;
    let data = await queryDuckDuckGoSingle(queryUsed);

    const hasContent = (d) =>
      Boolean(
        String(d?.AbstractText || "").trim() ||
          (Array.isArray(d?.RelatedTopics) && d.RelatedTopics.length > 0) ||
          String(d?.Heading || "").trim()
      );

    if (!hasContent(data) && cleanFallback && cleanFallback.toLowerCase() !== queryUsed.toLowerCase()) {
      queryUsed = cleanFallback;
      data = await queryDuckDuckGoSingle(queryUsed);
    }

    const relatedTopics = Array.isArray(data?.RelatedTopics)
      ? data.RelatedTopics
          .flatMap((t) => (Array.isArray(t?.Topics) ? t.Topics : [t]))
          .filter((t) => t?.Text)
          .slice(0, 6)
          .map((t) => ({ text: String(t.Text), url: String(t.FirstURL || "") }))
      : [];

    const ok = Boolean(
      String(data?.AbstractText || "").trim() ||
        relatedTopics.length > 0 ||
        String(data?.Heading || "").trim()
    );

    return setCached(key, {
      ok,
      source: "api.duckduckgo.com",
      queryUsed,
      heading: String(data?.Heading || ""),
      abstractText: String(data?.AbstractText || ""),
      abstractSource: String(data?.AbstractSource || ""),
      abstractUrl: String(data?.AbstractURL || ""),
      relatedTopics
    });
  } catch (err) {
    return {
      ok: false,
      source: "api.duckduckgo.com",
      queryUsed: cleanQ,
      heading: "",
      abstractText: "",
      relatedTopics: [],
      error: err.message
    };
  }
}

async function queryWikiSummarySingle(title) {
  const normalized = String(title || "").normalize("NFC").trim().replace(/\s+/g, "_");
  if (!normalized) return { status: 400, data: null };
  const url = `https://tr.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(normalized)}`;
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": WIKI_UA },
    signal: AbortSignal.timeout(5000)
  });
  if (res.status === 404) return { status: 404, data: null };
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { status: res.status, data: await res.json() };
}

export async function fetchTrWikipediaSummary({ title = "Amasya", fallbackTitle = "Amasya" } = {}) {
  const cleanTitle = String(title || "").normalize("NFC").trim();
  const cleanFallback = String(fallbackTitle || "").normalize("NFC").trim();
  if (!cleanTitle && !cleanFallback) {
    return { ok: false, source: "tr.wikipedia.org", error: "Başlık boş" };
  }

  const key = `wiki:${cleanTitle.toLowerCase()}::${cleanFallback.toLowerCase()}`;
  const hit = getCached(key);
  if (hit) return hit;

  try {
    let usedTitle = cleanTitle || cleanFallback;
    let resp = await queryWikiSummarySingle(usedTitle);
    if (resp.status === 404 && cleanFallback && cleanFallback.toLowerCase() !== usedTitle.toLowerCase()) {
      usedTitle = cleanFallback;
      resp = await queryWikiSummarySingle(usedTitle);
    }
    if (!resp.data) {
      return {
        ok: false,
        source: "tr.wikipedia.org",
        title: usedTitle,
        extract: "",
        error: `HTTP ${resp.status}`
      };
    }

    const d = resp.data;
    return setCached(key, {
      ok: Boolean(d.extract || d.title),
      source: "tr.wikipedia.org",
      title: String(d.title || usedTitle),
      description: String(d.description || ""),
      extract: String(d.extract || ""),
      url: String(d?.content_urls?.desktop?.page || ""),
      thumbnail: String(d?.thumbnail?.source || "")
    });
  } catch (err) {
    return {
      ok: false,
      source: "tr.wikipedia.org",
      title: cleanTitle,
      extract: "",
      error: err.message
    };
  }
}

export async function runLiveWebToolsBundle({
  lat = 40.6539,
  lon = 35.8331,
  il = "Amasya",
  ilce = "Merkez",
  mahalle = "",
  q = ""
} = {}) {
  const nLat = Number.isFinite(Number(lat)) ? Number(lat) : 40.6539;
  const nLon = Number.isFinite(Number(lon)) ? Number(lon) : 35.8331;
  const cleanIl = String(il || "Amasya").trim();
  const cleanIlce = String(ilce || "").trim();
  const cleanMahalle = String(mahalle || "").trim();
  const cleanQ = String(q || `${cleanIl} ${cleanIlce}`.trim()).trim();

  const ddgQuery = cleanQ || `${cleanIl} ${cleanIlce}`.trim() || "Amasya";
  const wikiTitle =
    cleanIlce && cleanIlce.toLowerCase() !== "merkez"
      ? cleanIlce
      : cleanIl || "Amasya";

  const [elevRes, nomRes, ddgRes, wikiRes] = await Promise.allSettled([
    fetchOpenMeteoElevation({ lat: nLat, lon: nLon }),
    fetchNominatimReverse({ lat: nLat, lon: nLon }),
    fetchDuckDuckGoContext({ query: ddgQuery, fallbackQuery: cleanIl || "Amasya" }),
    fetchTrWikipediaSummary({ title: wikiTitle, fallbackTitle: cleanIl || "Amasya" })
  ]);

  const elevation = elevRes.status === "fulfilled" ? elevRes.value : { ok: false, error: elevRes.reason?.message };
  const reverseGeocode = nomRes.status === "fulfilled" ? nomRes.value : { ok: false, error: nomRes.reason?.message };
  const duckduckgo = ddgRes.status === "fulfilled" ? ddgRes.value : { ok: false, error: ddgRes.reason?.message };
  const wikipedia = wikiRes.status === "fulfilled" ? wikiRes.value : { ok: false, error: wikiRes.reason?.message };

  const okCount = [elevation, reverseGeocode, duckduckgo, wikipedia].filter((t) => t?.ok).length;

  return {
    ok: okCount > 0,
    okCount,
    fetchedAt: new Date().toISOString(),
    query: { lat: nLat, lon: nLon, il: cleanIl, ilce: cleanIlce, mahalle: cleanMahalle, q: cleanQ },
    tools: {
      elevation,
      reverseGeocode,
      duckduckgo,
      wikipedia
    }
  };
}
