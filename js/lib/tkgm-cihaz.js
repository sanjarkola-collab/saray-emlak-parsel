// Client-First TKGM MEGSIS Hybrid Helper (Browser + Node-testable)
// Implements ParselX ?cihaz=1 -> direct cbsapi.tkgm.gov.tr fetch -> POST { bilet, durum, metin }
// with px_tkgm_cihaz localStorage cooldown and automatic ?dus=<reason> server proxy fallback.

export const TKGM_CIHAZ_STORAGE_KEY = "px_tkgm_cihaz";
const TKGM_ALLOWED_PREFIX = "https://cbsapi.tkgm.gov.tr/";
const MAX_PAYLOAD_LEN = 1_500_000;

let memoryCooldown = {};

function getStorage() {
  try {
    if (typeof globalThis !== "undefined" && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // Ignore storage access errors
  }
  return null;
}

export function getTkgmCihazCooldown() {
  const ls = getStorage();
  if (ls) {
    try {
      const parsed = JSON.parse(ls.getItem(TKGM_CIHAZ_STORAGE_KEY) || "null");
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      // Ignore malformed JSON
    }
  }
  return memoryCooldown;
}

function saveCooldown(data) {
  memoryCooldown = data;
  const ls = getStorage();
  if (ls) {
    try {
      ls.setItem(TKGM_CIHAZ_STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Ignore quota/privacy errors
    }
  }
}

export function clearTkgmCihazCooldown() {
  memoryCooldown = {};
  const ls = getStorage();
  if (ls) {
    try {
      ls.removeItem(TKGM_CIHAZ_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
}

function nextTrMidnightMs() {
  const now = Date.now();
  const trOffsetMs = 3 * 3600 * 1000;
  const trNow = now + trOffsetMs;
  return now + (86_400_000 - (trNow % 86_400_000));
}

function isCooldownActive() {
  const state = getTkgmCihazCooldown();
  return Number(state?.until || 0) > Date.now();
}

function recordCooldown(reason) {
  const prev = getTkgmCihazCooldown();
  const next = { ...prev, neden: reason, updatedAt: Date.now() };
  if (reason === "limit" || reason === "http_429") {
    next.until = nextTrMidnightMs();
    next.ardisik = 0;
  } else {
    next.ardisik = (Number(prev?.ardisik) || 0) + 1;
    next.until = Date.now() + 10 * 60_000; // 10 minutes cooldown
  }
  saveCooldown(next);
  return next;
}

function buildApiUrl(path, queryObj = {}, baseUrl = "") {
  const cleanBase = String(baseUrl || "").replace(/\/+$/, "");
  const cleanPath = String(path || "").replace(/^\/+/, "");
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(queryObj)) {
    if (v !== undefined && v !== null && v !== "") {
      params.set(k, String(v));
    }
  }
  const qs = params.toString();
  return `${cleanBase}/${cleanPath}${qs ? `?${qs}` : ""}`;
}

async function fetchJsonWithTimeout(fetchFn, url, init = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const err = new Error(json?.error || json?.message || `HTTP ${res.status}`);
      err.status = res.status;
      err.code = json?.code || `HTTP_${res.status}`;
      err.payload = json;
      throw err;
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchDirectTkgm(fetchFn, url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(1500, Number(timeoutMs) || 4000));
  try {
    const res = await fetchFn(url, {
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: ctrl.signal
    });
    const text = await res.text();
    if (res.status === 429 || (res.status === 403 && /limit/i.test(text))) {
      return { reason: "limit" };
    }
    if (res.status === 403) {
      return { reason: "http_403" };
    }
    if (res.status === 200 || res.status === 404 || (res.status === 401 && /kadastro\s+m/i.test(text))) {
      if (text.length > MAX_PAYLOAD_LEN) {
        return { reason: "buyuk" };
      }
      return { durum: res.status, metin: text };
    }
    return { reason: `http_${res.status}` };
  } catch {
    return { reason: ctrl.signal.aborted ? "zaman" : "ag" };
  } finally {
    clearTimeout(timer);
  }
}

async function runTkgmHybrid(apiPath, options = {}) {
  const fetchFn = options.fetch || globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw new Error("Fetch API kullanılamıyor.");
  }

  const baseUrl = options.baseUrl || "";
  const timeoutMs = Number(options.timeout || 20000);
  const extraQuery = options.query && typeof options.query === "object" ? options.query : {};

  if (isCooldownActive() || options.forceServerProxy) {
    return fetchJsonWithTimeout(
      fetchFn,
      buildApiUrl(apiPath, extraQuery, baseUrl),
      { method: "GET", headers: { Accept: "application/json" } },
      timeoutMs
    );
  }

  const initial = await fetchJsonWithTimeout(
    fetchFn,
    buildApiUrl(apiPath, { ...extraQuery, cihaz: "1" }, baseUrl),
    { method: "GET", headers: { Accept: "application/json" } },
    timeoutMs
  );

  const ask = initial?.cihazaSor;
  if (!ask) {
    return initial;
  }

  let failReason =
    typeof ask.url === "string" && ask.url.startsWith(TKGM_ALLOWED_PREFIX) && ask.bilet
      ? null
      : "bicim";

  if (!failReason) {
    const direct = await fetchDirectTkgm(fetchFn, ask.url, ask.bekleme);
    if (!direct.reason) {
      try {
        const posted = await fetchJsonWithTimeout(
          fetchFn,
          buildApiUrl(apiPath, extraQuery, baseUrl),
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json"
            },
            body: JSON.stringify({
              bilet: ask.bilet,
              durum: direct.durum,
              metin: direct.metin
            })
          },
          timeoutMs
        );
        const state = getTkgmCihazCooldown();
        if (state?.ardisik) {
          saveCooldown({ ...state, ardisik: 0 });
        }
        return posted;
      } catch (err) {
        if (err?.code !== "CIHAZ_RED" && err?.status !== 400 && err?.status !== 409) {
          throw err;
        }
        failReason = "red";
      }
    } else {
      failReason = direct.reason;
    }
  }

  recordCooldown(failReason);
  return fetchJsonWithTimeout(
    fetchFn,
    buildApiUrl(apiPath, { ...extraQuery, dus: failReason }, baseUrl),
    { method: "GET", headers: { Accept: "application/json" } },
    timeoutMs
  );
}

export async function queryTkgmNoktaHybrid(lat, lng, options = {}) {
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (!Number.isFinite(numLat) || !Number.isFinite(numLng)) {
    throw new Error("Geçerli enlem ve boylam gerekli.");
  }
  const path = `api/tkgm/nokta/${encodeURIComponent(numLat.toFixed(6))}/${encodeURIComponent(numLng.toFixed(6))}`;
  return runTkgmHybrid(path, options);
}

export async function queryTkgmParselHybrid(mahalleId, ada, parsel, options = {}) {
  const mId = String(mahalleId ?? "").trim();
  const a = String(ada ?? "").trim();
  const p = String(parsel ?? "").trim();
  if (!mId || !a || !p) {
    throw new Error("Mahalle, ada ve parsel bilgileri gerekli.");
  }
  const path = `api/tkgm/parsel/${encodeURIComponent(mId)}/${encodeURIComponent(a)}/${encodeURIComponent(p)}`;
  return runTkgmHybrid(path, options);
}
