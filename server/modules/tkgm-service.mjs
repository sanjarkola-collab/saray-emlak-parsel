// Multi-Host TKGM MEGSIS Service (Port & Upgrade of burakaktna/tkgmservice + dogukaanguleer/tgkm-sdk)
// Supports v3.1 & v3 failover, persistent admin disk cache, name-to-ID resolution, and batch parcel inquiry.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fold } from "../../js/lib/search-parse.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DISK_CACHE = path.resolve(__dirname, "../../data/tkgm-admin-cache.json");

export const TKGM_ENDPOINTS = [
  "https://cbsapi.tkgm.gov.tr/megsiswebapi.v3.1/api",
  "https://cbsservis.tkgm.gov.tr/megsiswebapi.v3/api",
  "https://cbsapi.tkgm.gov.tr/megsiswebapi.v3/api"
];

const DEFAULT_HEADERS = {
  Accept: "application/json",
  Origin: "https://parselsorgu.tkgm.gov.tr",
  Referer: "https://parselsorgu.tkgm.gov.tr/"
};

function computeFeatureCenter(geometry) {
  if (!geometry) return null;
  let ring = null;
  if (geometry.type === "Polygon" && Array.isArray(geometry.coordinates?.[0])) {
    ring = geometry.coordinates[0];
  } else if (geometry.type === "MultiPolygon" && Array.isArray(geometry.coordinates?.[0]?.[0])) {
    ring = geometry.coordinates[0][0];
  }
  if (!ring || !ring.length) return null;
  let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
  for (const pt of ring) {
    const lon = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    if (lon < minLon) minLon = lon;
    if (lat < minLat) minLat = lat;
    if (lon > maxLon) maxLon = lon;
    if (lat > maxLat) maxLat = lat;
  }
  if (!Number.isFinite(minLon)) return null;
  return [Number(((minLon + maxLon) / 2).toFixed(4)), Number(((minLat + maxLat) / 2).toFixed(4))];
}

function normalizeAdminName(s) {
  return fold(String(s || ""))
    .replace(/\b(mahallesi|mah\.?|koyu|koy|ilcesi|ilce|merkezi|merkez)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export class TKGMService {
  constructor({
    endpoints = TKGM_ENDPOINTS,
    fetchImpl = globalThis.fetch,
    timeoutMs = 12000,
    adminTtlMs = 24 * 60 * 60 * 1000,
    diskCachePath = DEFAULT_DISK_CACHE
  } = {}) {
    this.endpoints = Array.isArray(endpoints) && endpoints.length ? endpoints : TKGM_ENDPOINTS;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.adminTtlMs = adminTtlMs;
    this.diskCachePath = diskCachePath;
    this.memCache = new Map();
    this.diskLoaded = false;
    this.diskData = {};
  }

  _loadDiskCache() {
    if (this.diskLoaded || !this.diskCachePath) return;
    this.diskLoaded = true;
    try {
      if (fs.existsSync(this.diskCachePath)) {
        const raw = fs.readFileSync(this.diskCachePath, "utf8");
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") this.diskData = parsed;
      }
    } catch {
      this.diskData = {};
    }
  }

  _saveDiskCache() {
    if (!this.diskCachePath) return;
    try {
      const dir = path.dirname(this.diskCachePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.diskCachePath, JSON.stringify(this.diskData), "utf8");
    } catch {
      // ignore disk write errors in read-only or concurrent environments
    }
  }

  _getAdminCache(key) {
    const hit = this.memCache.get(key);
    if (hit && Date.now() - hit.ts < this.adminTtlMs) return hit.value;
    this._loadDiskCache();
    const diskHit = this.diskData[key];
    if (diskHit && Date.now() - diskHit.ts < this.adminTtlMs) {
      this.memCache.set(key, diskHit);
      return diskHit.value;
    }
    return null;
  }

  _setAdminCache(key, value) {
    const entry = { ts: Date.now(), value };
    this.memCache.set(key, entry);
    if (this.diskCachePath) {
      this._loadDiskCache();
      this.diskData[key] = entry;
      this._saveDiskCache();
    }
    return value;
  }

  async submitRequest(relativePath) {
    const cleanPath = String(relativePath || "").replace(/^\/+/, "");
    let lastErr = null;
    for (const base of this.endpoints) {
      const url = `${base.replace(/\/+$/, "")}/${cleanPath}`;
      try {
        const res = await this.fetchImpl(url, {
          headers: DEFAULT_HEADERS,
          signal: AbortSignal.timeout(this.timeoutMs)
        });
        if (res.status === 404) {
          return { notFound: true, data: null, host: base };
        }
        if (!res.ok) {
          lastErr = new Error(`TKGM HTTP ${res.status} (${base})`);
          continue;
        }
        const data = await res.json();
        return { notFound: false, data, host: base };
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error("TKGM servislerine ulaşılamadı.");
  }

  async getProvinces() {
    const cached = this._getAdminCache("iller");
    if (cached) return cached;
    const { data } = await this.submitRequest("idariYapi/ilListe");
    const features = Array.isArray(data?.features) ? data.features : [];
    const items = features
      .map((f) => ({
        id: String(f.properties?.id ?? ""),
        ad: String(f.properties?.text ?? "").trim(),
        center: computeFeatureCenter(f.geometry)
      }))
      .filter((x) => x.id && x.ad)
      .sort((a, b) => {
        if (a.ad === "Amasya") return -1;
        if (b.ad === "Amasya") return 1;
        return a.ad.localeCompare(b.ad, "tr-TR");
      });
    return items.length ? this._setAdminCache("iller", items) : [];
  }

  async getDistricts(provinceId) {
    const cleanId = String(provinceId || "").trim();
    if (!cleanId) return [];
    const key = `ilce:${cleanId}`;
    const cached = this._getAdminCache(key);
    if (cached) return cached;
    const { notFound, data } = await this.submitRequest(`idariYapi/ilceListe/${encodeURIComponent(cleanId)}`);
    if (notFound || !data) return [];
    const features = Array.isArray(data.features) ? data.features : [];
    const items = features
      .map((f) => ({
        id: String(f.properties?.id ?? ""),
        ad: String(f.properties?.text ?? "").trim(),
        center: computeFeatureCenter(f.geometry)
      }))
      .filter((x) => x.id && x.ad)
      .sort((a, b) => a.ad.localeCompare(b.ad, "tr-TR"));
    return items.length ? this._setAdminCache(key, items) : [];
  }

  async getNeighborhoods(districtId) {
    const cleanId = String(districtId || "").trim();
    if (!cleanId) return [];
    const key = `mahalle:${cleanId}`;
    const cached = this._getAdminCache(key);
    if (cached) return cached;
    const { notFound, data } = await this.submitRequest(`idariYapi/mahalleListe/${encodeURIComponent(cleanId)}`);
    if (notFound || !data) return [];
    const features = Array.isArray(data.features) ? data.features : [];
    const items = features
      .map((f) => ({
        id: String(f.properties?.id ?? ""),
        ad: String(f.properties?.text ?? "").trim()
      }))
      .filter((x) => x.id && x.ad)
      .sort((a, b) => a.ad.localeCompare(b.ad, "tr-TR"));
    return items.length ? this._setAdminCache(key, items) : [];
  }

  async parcelInquiry(neighborhoodId, ada, parsel) {
    const mId = String(neighborhoodId || "").trim();
    const a = String(ada || "").trim();
    const p = String(parsel || "").trim();
    if (!mId || !a || !p) return null;
    const { notFound, data } = await this.submitRequest(
      `parsel/${encodeURIComponent(mId)}/${encodeURIComponent(a)}/${encodeURIComponent(p)}`
    );
    if (notFound || !data || !data.geometry) return null;
    return data;
  }

  async parcelInquiryByCoordinate(lat, lng) {
    const la = Number(lat);
    const lo = Number(lng);
    if (!Number.isFinite(la) || !Number.isFinite(lo)) return null;
    const { notFound, data } = await this.submitRequest(`parsel/${la.toFixed(6)}/${lo.toFixed(6)}/`);
    if (notFound || !data || !data.geometry) return null;
    return data;
  }

  async findProvinceByName(name) {
    const target = fold(String(name || "").trim());
    if (!target) return null;
    const list = await this.getProvinces();
    return list.find((x) => fold(x.ad) === target) || list.find((x) => fold(x.ad).includes(target)) || null;
  }

  async findDistrictByName(provinceId, name) {
    const target = normalizeAdminName(name);
    if (!provinceId || !target) return null;
    const list = await this.getDistricts(provinceId);
    return (
      list.find((x) => normalizeAdminName(x.ad) === target) ||
      list.find((x) => normalizeAdminName(x.ad).includes(target) || target.includes(normalizeAdminName(x.ad))) ||
      null
    );
  }

  async findNeighborhoodByName(districtId, name) {
    const target = normalizeAdminName(name);
    if (!districtId || !target) return null;
    const list = await this.getNeighborhoods(districtId);
    return (
      list.find((x) => normalizeAdminName(x.ad) === target) ||
      list.find((x) => normalizeAdminName(x.ad).includes(target) || target.includes(normalizeAdminName(x.ad))) ||
      null
    );
  }

  async resolveAndQueryParcel({ il, ilce, mahalle, mahalleId, ada, parsel } = {}) {
    const a = String(ada || "").trim();
    const p = String(parsel || "").trim();
    if (!a || !p) return { error: "Ada ve parsel numarası zorunludur.", statusCode: 400 };

    if (mahalleId && /^\d+$/.test(String(mahalleId).trim())) {
      const feature = await this.parcelInquiry(mahalleId, a, p);
      return {
        resolved: { il: il || "", ilce: ilce || "", mahalle: mahalle || "", mahalleId: String(mahalleId).trim() },
        feature
      };
    }

    const prov = await this.findProvinceByName(il);
    if (!prov) return { error: `İl bulunamadı: ${il || ""}`, statusCode: 404 };

    const dist = await this.findDistrictByName(prov.id, ilce);
    if (!dist) return { error: `${prov.ad} içinde ilçe bulunamadı: ${ilce || ""}`, statusCode: 404 };

    const neigh = await this.findNeighborhoodByName(dist.id, mahalle);
    if (!neigh) return { error: `${prov.ad}/${dist.ad} içinde mahalle bulunamadı: ${mahalle || ""}`, statusCode: 404 };

    const feature = await this.parcelInquiry(neigh.id, a, p);
    return {
      resolved: { il: prov.ad, ilId: prov.id, ilce: dist.ad, ilceId: dist.id, mahalle: neigh.ad, mahalleId: neigh.id },
      feature
    };
  }

  async batchParcelInquiry(items = []) {
    const slice = Array.isArray(items) ? items.slice(0, 10) : [];
    const results = [];
    for (let i = 0; i < slice.length; i++) {
      const it = slice[i] || {};
      try {
        const res = await this.resolveAndQueryParcel(it);
        results.push({
          index: i,
          input: it,
          ok: Boolean(res.feature),
          resolved: res.resolved || null,
          feature: res.feature || null,
          error: res.feature ? null : res.error || "Parsel bulunamadı"
        });
      } catch (err) {
        results.push({
          index: i,
          input: it,
          ok: false,
          resolved: null,
          feature: null,
          error: err?.message || "Sorgu hatası"
        });
      }
      if (i < slice.length - 1) {
        await new Promise((r) => setTimeout(r, 120));
      }
    }
    return results;
  }
}

export const tkgmService = new TKGMService();
