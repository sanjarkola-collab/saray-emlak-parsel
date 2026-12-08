import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runFailoverCompletion, getFailoverStatus } from "./failover-engine.mjs";
import {
  getDb,
  listPortfoy,
  importPortfoyRecords,
  parseCsvToObjects,
  getParcelById,
  listAllParcels,
  listFavoriGruplar,
  createFavoriGrup,
  listFavoriler,
  upsertFavori,
  deleteFavori,
  updateParselNot,
  listTakipler,
  toggleTakip,
  markTakipOkundu,
  saveYolBeyan,
  getYolBeyan
} from "./modules/db.mjs";
import {
  getTarimNormlar,
  hesaplaTarimAnalizi,
  hesaplaEnerjiFizibilite,
  analizEplanCdp,
  hesaplaUlasimVeYol,
  hesaplaParselFiyatKarti
} from "./modules/tarim-enerji-ulasim.mjs";
import { enrichParcelCBS, computeTerrainAnalytics } from "./modules/kadastro-cbs.mjs";
import { hesaplaImarVeMevzuat } from "./modules/imar-mimari.mjs";
import { analizIqrEmsal, getEvdsMakroGostergeler, listIhaleler } from "./modules/piyasa-ihale.mjs";
import { eslestirMusteriPortfoy, olusturEkspertizKarnesi, ekspertizToCsv } from "./modules/crm-belge.mjs";
import { uretDroneExportProfil } from "./modules/drone-medya.mjs";
import {
  fetchTkgmIller,
  fetchTkgmIlceler,
  fetchTkgmMahalleler,
  fetchTkgmParselByCoord,
  fetchTkgmParselByAdaParsel,
  geocodeTurkey,
  buildTkgmCoordUrl,
  buildTkgmAdaParselUrl,
  issueTkgmCihazBilet,
  consumeTkgmCihazBilet,
  normalizeTkgmFeature
} from "./modules/tkgm-live.mjs";
import { tkgmService } from "./modules/tkgm-service.mjs";
import {
  getVectorTile,
  getPostgisStatus,
  queryPostgisPoint,
  queryPostgisAdmin,
  upsertPostgisParcel
} from "./modules/postgis-mvt.mjs";
import { enrichWithKeosImar } from "./modules/keos-live.mjs";
import { runLiveWebToolsBundle } from "./modules/live-web-tools.mjs";
import { runMultiAgentRapor, runContextualPxAssistant } from "./modules/multi-agent-rapor.mjs";
import {
  getMeydipLayers,
  searchOsb,
  getCevreRiskOverlays,
  getIhalelerGeoJson,
  matchIhalelerForParcel
} from "./modules/meydip-data.mjs";
import {
  buildParselRapor,
  buildParselProfil,
  getDepremRisk,
  getCevrePoi,
  getIklimData,
  getGesPotential,
  getPiyasaBand
} from "./modules/parsel-enrichment.mjs";
import { AMASYA_ILCELER, TURKIYE_ILLER, TURKIYE_OZET } from "../js/data/turkiye-81.js";
import { parseParcelQuery, placeKey, fold } from "../js/lib/search-parse.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PORT = Number(process.env.PORT || 8080);

// Initialize SQLite database (data/saray_emlak.db) at startup
getDb();

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".csv": "text/csv; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8"
};

const ROUTE_ALIASES = {
  "/": "/index.html",
  "/harita": "/harita.html",
  "/imar-durumu": "/imar-durumu.html",
  "/fiyat-analizi": "/fiyat-analizi.html",
  "/drone": "/drone.html",
  "/portfoy": "/portfoy.html",
  "/araclar": "/araclar.html",
  "/ilan-aciklamasi": "/araclar.html",
  "/ilan-gorselleri": "/araclar.html",
  "/ilan-kontrolu": "/araclar.html",
  "/hesapla": "/hesapla.html",
  "/ihale": "/ihaleler.html",
  "/ihale-takip": "/ihaleler.html",
  "/ihaleler": "/ihaleler.html",
  "/belge-merkezi": "/belge-merkezi.html",
  "/il": "/index.html",
  "/rehber": "/index.html"
};

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function parseJsonBody(raw) {
  try {
    return JSON.parse(raw || "{}");
  } catch {
    const err = new Error("Geçersiz JSON gövdesi.");
    err.statusCode = 400;
    throw err;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        const err = new Error("İstek boyutu sınırı (2MB) aşıldı.");
        err.statusCode = 413;
        reject(err);
      }
    });
    req.on("end", () => resolve(raw));
    req.on("error", reject);
  });
}

function matchLocalParcelsByParsed(parsed) {
  const all = listAllParcels({});
  if (parsed.kind === "parcel" && parsed.parcel) {
    const { ada, parsel, place } = parsed.parcel;
    const placeWords = placeKey(place || "").split(" ").filter(Boolean);
    return all.filter((p) => {
      if (ada && Number(p.ada) !== Number(ada)) return false;
      if (parsel && Number(p.parsel) !== Number(parsel)) return false;
      if (placeWords.length > 0) {
        const hay = placeKey(`${p.il} ${p.ilce} ${p.mahalle}`);
        return placeWords.every((w) => hay.includes(w));
      }
      return true;
    });
  }
  if (parsed.kind === "text" && parsed.key) {
    const words = parsed.key.split(" ").filter(Boolean);
    return all.filter((p) => {
      const hay = placeKey(`${p.il} ${p.ilce} ${p.mahalle} ${p.ada} ${p.parsel} ${p.nitelik}`);
      return words.every((w) => hay.includes(w));
    });
  }
  return [];
}

async function resolveSmartParcelSearch(q) {
  const parsed = parseParcelQuery(q);
  if (parsed.kind === "empty") {
    return { ok: true, query: q, parsed, parcels: [], geocode: [], source: "empty" };
  }

  if (parsed.kind === "coord" && parsed.coord) {
    const { lat, lng } = parsed.coord;
    let parcels = [];
    let source = "local";
    try {
      const live = await fetchTkgmParselByCoord(lat, lng);
      if (live) {
        const enriched = await enrichWithKeosImar(live);
        upsertPostgisParcel(enriched).catch(() => {});
        parcels = [enriched];
        source = "tkgm-live";
      }
    } catch {
      // Fall back to PostGIS/local nearest below
    }
    if (!parcels.length) {
      const pgHits = await queryPostgisPoint(lat, lng);
      if (pgHits.length) {
        parcels = pgHits;
        source = "postgis";
      }
    }
    if (!parcels.length) {
      const all = listAllParcels({});
      const nearby = all
        .map((p) => ({
          p,
          d: Math.hypot((p.center[0] - lng) * 85, (p.center[1] - lat) * 111)
        }))
        .filter((x) => x.d <= 8)
        .sort((a, b) => a.d - b.d)
        .slice(0, 3)
        .map((x) => x.p);
      parcels = nearby;
    }
    return {
      ok: true,
      query: q,
      parsed,
      center: [lng, lat],
      parcels,
      geocode: [],
      source
    };
  }

  if (parsed.kind === "parcel" && parsed.parcel) {
    if (parsed.parcel.mahalleId) {
      try {
        const live = await fetchTkgmParselByAdaParsel(
          parsed.parcel.mahalleId,
          parsed.parcel.ada,
          parsed.parcel.parsel
        );
        if (live) {
          const enriched = await enrichWithKeosImar(live);
          upsertPostgisParcel(enriched).catch(() => {});
          return { ok: true, query: q, parsed, parcels: [enriched], geocode: [], source: "tkgm-live" };
        }
      } catch {
        // Continue to local fallback
      }
    }

    const localHits = matchLocalParcelsByParsed(parsed);
    if (localHits.length) {
      return { ok: true, query: q, parsed, parcels: localHits, geocode: [], source: "local-sqlite" };
    }

    const placeQuery = parsed.parcel.place || q;
    let geocode = [];
    try {
      geocode = await geocodeTurkey(placeQuery);
    } catch {
      geocode = [];
    }
    return { ok: true, query: q, parsed, parcels: [], geocode, source: "geocode-fallback" };
  }

  const localTextHits = matchLocalParcelsByParsed(parsed);
  let geocode = [];
  if (!localTextHits.length && parsed.text) {
    try {
      geocode = await geocodeTurkey(parsed.text);
    } catch {
      geocode = [];
    }
  }
  return {
    ok: true,
    query: q,
    parsed,
    parcels: localTextHits,
    geocode,
    source: localTextHits.length ? "local-sqlite" : "geocode"
  };
}

async function buildAutocompleteItems(q, nearStr = "") {
  const parsed = parseParcelQuery(q);
  const items = [];

  if (parsed.kind === "coord" && parsed.coord) {
    items.push({
      type: "coord",
      name: `Koordinat: ${parsed.coord.lat.toFixed(5)}, ${parsed.coord.lng.toFixed(5)}`,
      sub: "Konumda TKGM parsel sorgula",
      lat: parsed.coord.lat,
      lon: parsed.coord.lng
    });
    return items;
  }

  if (parsed.kind === "parcel" && parsed.parcel) {
    const localHits = matchLocalParcelsByParsed(parsed);
    for (const p of localHits.slice(0, 6)) {
      items.push({
        type: "parsel",
        name: `${p.il} / ${p.ilce} ${p.mahalle} · ${p.ada}/${p.parsel}`,
        sub: `${p.alanM2} m² · ${p.nitelik}`,
        lat: p.center[1],
        lon: p.center[0],
        ada: p.ada,
        parsel: p.parsel,
        parcelId: p.id
      });
    }
  }

  const key = parsed.key || placeKey(q);
  const keyWords = key.split(" ").filter(Boolean);

  if (keyWords.length) {
    // Match Amasya districts & neighborhoods
    for (const d of AMASYA_ILCELER) {
      const distHay = placeKey(`Amasya ${d.ad}`);
      if (keyWords.every((w) => distHay.includes(w))) {
        items.push({
          type: "ilce",
          name: `Amasya / ${d.ad}`,
          sub: `${d.mahalleler.length} örnek mahalle · ${d.medyanM2}`,
          lat: d.center[1],
          lon: d.center[0]
        });
      }
      for (const m of d.mahalleler) {
        const mHay = placeKey(`Amasya ${d.ad} ${m}`);
        if (keyWords.every((w) => mHay.includes(w))) {
          items.push({
            type: "mahalle",
            name: `${m} Mah., ${d.ad} / Amasya`,
            sub: d.imarOzeti,
            lat: d.center[1],
            lon: d.center[0]
          });
        }
      }
    }

    // Match 81 provinces
    for (const il of TURKIYE_ILLER) {
      const ilHay = placeKey(`${il.ad} ${il.bolge}`);
      if (keyWords.every((w) => ilHay.includes(w))) {
        items.push({
          type: "il",
          name: il.ad,
          sub: `${il.bolge} · ${il.ilceSayisi} ilçe · ${il.medyanM2}`,
          lat: il.center[1],
          lon: il.center[0]
        });
      }
    }

    // Match local parcels
    for (const p of listAllParcels({})) {
      if (items.some((x) => x.parcelId === p.id)) continue;
      const pHay = placeKey(`${p.il} ${p.ilce} ${p.mahalle} ${p.ada} ${p.parsel}`);
      if (keyWords.every((w) => pHay.includes(w))) {
        items.push({
          type: "parsel",
          name: `${p.il} / ${p.ilce} ${p.mahalle} · ${p.ada}/${p.parsel}`,
          sub: `${p.alanM2} m² · ${p.nitelik}`,
          lat: p.center[1],
          lon: p.center[0],
          ada: p.ada,
          parsel: p.parsel,
          parcelId: p.id
        });
      }
    }

    // Match OSB
    const osbHits = searchOsb({ q: fold(q) });
    for (const o of osbHits.items.slice(0, 4)) {
      items.push({
        type: "osb",
        name: o.adi,
        sub: `${o.il} / ${o.ilce} · ${o.bosSanayiParsel} boş parsel`,
        lat: o.center[1],
        lon: o.center[0]
      });
    }
  }

  if (items.length < 3 && q.trim().length >= 3) {
    try {
      const geo = await geocodeTurkey(q.trim());
      for (const g of geo.slice(0, 4)) {
        items.push({
          type: "yer",
          name: g.label.split(",").slice(0, 2).join(","),
          sub: g.label,
          lat: g.lat,
          lon: g.lon
        });
      }
    } catch {
      // Ignore Nominatim offline errors in autocomplete
    }
  }

  // Optional near sort
  const nearParts = String(nearStr || "").split(",").map(Number);
  if (nearParts.length === 2 && Number.isFinite(nearParts[0]) && Number.isFinite(nearParts[1])) {
    const [nLng, nLat] = nearParts;
    items.sort((a, b) => {
      if (a.type === "parsel" && b.type !== "parsel") return -1;
      if (b.type === "parsel" && a.type !== "parsel") return 1;
      const da = Math.hypot((a.lon - nLng) * 85, (a.lat - nLat) * 111);
      const db = Math.hypot((b.lon - nLng) * 85, (b.lat - nLat) * 111);
      return da - db;
    });
  }

  return items.slice(0, 12);
}

const server = http.createServer(async (req, res) => {
  let reqUrl;
  let urlPath;
  let qp;
  try {
    reqUrl = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    urlPath = reqUrl.pathname;
    qp = reqUrl.searchParams;
  } catch {
    return sendJson(res, 400, { error: "Geçersiz istek URL'si" });
  }

  try {
    // 1. AI Assistant (Multi-Provider Failover)
    if (req.method === "POST" && urlPath === "/api/asistan/sor") {
      const raw = await readBody(req);
      const { soru, provider } = parseJsonBody(raw);
      const result = await runFailoverCompletion({
        prompt: String(soru || ""),
        provider: String(provider || "auto")
      });
      return sendJson(res, 200, {
        yanit: result.text,
        provider: result.provider,
        latencyMs: result.latencyMs,
        cached: result.cached,
        attempts: result.attempts
      });
    }

    // 2. Failover Status
    if (req.method === "GET" && urlPath === "/api/failover/status") {
      return sendJson(res, 200, getFailoverStatus());
    }

    // 3. Session & Platform Metadata
    if (req.method === "GET" && urlPath === "/api/oturum") {
      const status = getFailoverStatus();
      return sendJson(res, 200, {
        marka: "Saray Emlak Gayrimenkul",
        yetkiBelgeNo: "0500073",
        vergiDairesi: "Amasya Vergi Dairesi",
        ofisTel: "(358) 212 25 05",
        brokers: [
          { ad: "Broker Zeki YILDIZELİ", tel: "+90 546 913 23 71" },
          { ad: "Broker Kağan Sencer KÖKSAL", tel: "+90 540 780 01 01" }
        ],
        odakBolge: "Amasya (7 İlçe) & Türkiye Geneli (81 İl, 973 İlçe)",
        sahibindenMagaza: "https://sarayemlakamasya.sahibinden.com/",
        failover: true,
        sqliteAktif: true,
        moduller: ["kadastro-cbs", "imar-mimari", "piyasa-ihale", "drone-medya", "crm-belge"],
        configuredProviders: status.connected_providers.filter((p) => p.configured).map((p) => p.id)
      });
    }

    // 4. Portföy List & Sahibinden JSON/CSV Import (SQLite)
    if (req.method === "GET" && urlPath === "/api/portfoy") {
      const items = listPortfoy({
        ilce: qp.get("ilce") || "",
        tip: qp.get("tip") || "",
        durum: qp.get("durum") || "",
        q: qp.get("q") || ""
      });
      return sendJson(res, 200, {
        toplam: items.length,
        kaynakNotu: "sarayemlakamasya.sahibinden.com Cloudflare/insan doğrulaması nedeniyle atlatılmamıştır; yerel SQLite portföyü ve JSON/CSV içe aktarma aktif.",
        portfoy: items
      });
    }

    if (req.method === "POST" && urlPath === "/api/portfoy/import") {
      const raw = await readBody(req);
      let records = [];
      const contentType = String(req.headers["content-type"] || "");
      if (contentType.includes("text/csv") || (!raw.trim().startsWith("{") && !raw.trim().startsWith("["))) {
        records = parseCsvToObjects(raw);
      } else {
        const parsed = parseJsonBody(raw);
        records = Array.isArray(parsed) ? parsed : Array.isArray(parsed.records) ? parsed.records : parsed.csv ? parseCsvToObjects(parsed.csv) : [];
      }
      const result = importPortfoyRecords(records);
      return sendJson(res, 200, { ok: true, ...result, toplamPortfoy: listPortfoy().length });
    }

    // 5. Smart Search, Autocomplete, Enrichment & Parcel Detail (MUST precede /api/parsel/:id)
    if (req.method === "GET" && urlPath === "/api/parsel/ara") {
      const q = (qp.get("q") || "").trim();
      const result = await resolveSmartParcelSearch(q);
      return sendJson(res, 200, result);
    }

    if (req.method === "GET" && urlPath === "/api/ara") {
      const q = (qp.get("q") || "").trim();
      const near = qp.get("near") || "";
      const items = q ? await buildAutocompleteItems(q, near) : [];
      return sendJson(res, 200, { query: q, toplam: items.length, items });
    }

    if (req.method === "POST" && urlPath === "/api/parsel/rapor") {
      const raw = await readBody(req);
      const body = parseJsonBody(raw);
      const parcel = body.parcel || (body.parcelId ? getParcelById(body.parcelId) : null);
      return sendJson(res, 200, buildParselRapor({
        parcel,
        geometry: body.geometry || null,
        center: body.center || null
      }));
    }

    if (req.method === "POST" && urlPath === "/api/parsel/profil") {
      const raw = await readBody(req);
      const body = parseJsonBody(raw);
      const parcel = body.parcel || (body.parcelId ? getParcelById(body.parcelId) : null);
      const result = await buildParselProfil({
        parcel,
        geometry: body.geometry || null,
        center: body.center || null,
        bolumler: body.bolumler
      });
      return sendJson(res, 200, result);
    }

    if (req.method === "GET" && urlPath === "/api/parseller") {
      const items = listAllParcels({
        il: qp.get("il") || "",
        ilce: qp.get("ilce") || "",
        q: qp.get("q") || ""
      });
      return sendJson(res, 200, { toplam: items.length, parseller: items });
    }

    if (req.method === "GET" && urlPath.startsWith("/api/parsel/")) {
      const id = decodeURIComponent(urlPath.replace("/api/parsel/", ""));
      const parcel = getParcelById(id);
      if (!parcel) {
        return sendJson(res, 404, { error: "Parsel bulunamadı", id });
      }
      const enriched = enrichParcelCBS(parcel);
      const imar = hesaplaImarVeMevzuat({
        alanM2: parcel.alanM2,
        taks: parcel.taks,
        kaks: parcel.kaks,
        hmax: parcel.hmax,
        dopOrani: parcel.dopOrani,
        kanun5403: parcel.kanun5403
      });
      return sendJson(res, 200, { ...enriched, imarAnalizi: imar });
    }

    // 6. İmar & 3194/5403 Calculator
    if (req.method === "POST" && urlPath === "/api/imar/hesapla") {
      const raw = await readBody(req);
      const body = parseJsonBody(raw);
      return sendJson(res, 200, hesaplaImarVeMevzuat(body));
    }

    // 7. Piyasa IQR + TPS-01..10 + EVDS Macro
    if (req.method === "POST" && urlPath === "/api/piyasa/analiz") {
      const raw = await readBody(req);
      const body = parseJsonBody(raw);
      return sendJson(res, 200, analizIqrEmsal(body));
    }

    if (req.method === "GET" && urlPath === "/api/piyasa/evds") {
      return sendJson(res, 200, getEvdsMakroGostergeler());
    }

    // 8. İhaleler (İcra / İzale-i Şuyu / Hazine)
    if (req.method === "GET" && urlPath === "/api/ihaleler") {
      const items = listIhaleler({
        il: qp.get("il") || "",
        tur: qp.get("tur") || "",
        q: qp.get("q") || ""
      });
      return sendJson(res, 200, { toplam: items.length, ihaleler: items });
    }

    // 9. CRM Müşteri-Portföy Eşleştirme
    if (req.method === "GET" && urlPath === "/api/crm/eslestir") {
      const result = eslestirMusteriPortfoy({
        butce: Number(qp.get("butce") || 0),
        ilce: qp.get("ilce") || "",
        tip: qp.get("tip") || "",
        minM2: Number(qp.get("minM2") || 0)
      });
      return sendJson(res, 200, result);
    }

    // 10. Drone Studio Export Profile & FFmpeg Generator
    if (req.method === "POST" && urlPath === "/api/drone/export-profil") {
      const raw = await readBody(req);
      const body = parseJsonBody(raw);
      const parcel = body.parcelId ? getParcelById(body.parcelId) : null;
      return sendJson(res, 200, uretDroneExportProfil({ ...body, parcel }));
    }

    // 11. Parsel Ekspertiz Karnesi (JSON / CSV)
    if (req.method === "GET" && urlPath.startsWith("/api/belge/ekspertiz/")) {
      const id = decodeURIComponent(urlPath.replace("/api/belge/ekspertiz/", ""));
      const karne = olusturEkspertizKarnesi(id);
      if (!karne) return sendJson(res, 404, { error: "Parsel bulunamadı", id });
      if ((qp.get("format") || "").toLowerCase() === "csv") {
        res.writeHead(200, {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${karne.raporNo}.csv"`
        });
        res.end("\uFEFF" + ekspertizToCsv(karne));
        return;
      }
      return sendJson(res, 200, karne);
    }

    // 12. Türkiye 81 İl / 973 İlçe + Amasya 7 İlçe Rehberi
    if (req.method === "GET" && urlPath === "/api/turkiye/iller") {
      const bolge = (qp.get("bolge") || "").toLowerCase();
      const q = (qp.get("q") || "").toLowerCase();
      const filtered = TURKIYE_ILLER.filter((il) => {
        if (bolge && il.bolge.toLowerCase() !== bolge) return false;
        if (q && !`${il.ad} ${il.bolge} ${il.ornekIlceler.join(" ")}`.toLowerCase().includes(q)) return false;
        return true;
      });
      return sendJson(res, 200, {
        ozet: TURKIYE_OZET,
        amasyaIlceler: AMASYA_ILCELER,
        iller: filtered
      });
    }

    // 13. Canlı TKGM MEGSİS v3.1 İdari Yapı & Parsel Sorgulama + Geocode
    if (req.method === "GET" && urlPath === "/api/tkgm/iller") {
      const iller = await fetchTkgmIller();
      return sendJson(res, 200, { toplam: iller.length, iller });
    }

    if (req.method === "GET" && urlPath === "/api/tkgm/ilceler") {
      const ilId = qp.get("ilId") || "";
      if (!ilId.trim()) return sendJson(res, 400, { error: "ilId parametresi zorunludur." });
      const ilceler = await fetchTkgmIlceler(ilId);
      return sendJson(res, 200, { ilId, toplam: ilceler.length, ilceler });
    }

    if (req.method === "GET" && urlPath === "/api/tkgm/mahalleler") {
      const ilceId = qp.get("ilceId") || "";
      if (!ilceId.trim()) return sendJson(res, 400, { error: "ilceId parametresi zorunludur." });
      const mahalleler = await fetchTkgmMahalleler(ilceId);
      return sendJson(res, 200, { ilceId, toplam: mahalleler.length, mahalleler });
    }

    if (req.method === "GET" && urlPath === "/api/tkgm/parsel/koordinat") {
      const lat = Number(qp.get("lat"));
      const lon = Number(qp.get("lon"));
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < 34 || lat > 43 || lon < 25 || lon > 46) {
        return sendJson(res, 400, { error: "Geçersiz Türkiye koordinatı (lat: 34..43, lon: 25..46)." });
      }
      const parsel = await fetchTkgmParselByCoord(lat, lon);
      if (!parsel) return sendJson(res, 404, { error: "Bu koordinatta kayıtlı parsel bulunamadı." });
      const enriched = await enrichWithKeosImar(parsel);
      upsertPostgisParcel(enriched).catch(() => {});
      return sendJson(res, 200, enriched);
    }

    if (req.method === "GET" && urlPath === "/api/tkgm/parsel/ada") {
      const mahalleId = (qp.get("mahalleId") || "").trim();
      const ada = (qp.get("ada") || "").trim();
      const parselNo = (qp.get("parsel") || "").trim();
      if (!mahalleId || !ada || !parselNo) {
        return sendJson(res, 400, { error: "mahalleId, ada ve parsel parametreleri zorunludur." });
      }
      const parsel = await fetchTkgmParselByAdaParsel(mahalleId, ada, parselNo);
      if (!parsel) return sendJson(res, 404, { error: "Belirtilen ada/parsel TKGM kaydında bulunamadı." });
      const enriched = await enrichWithKeosImar(parsel);
      upsertPostgisParcel(enriched).catch(() => {});
      return sendJson(res, 200, enriched);
    }

    if (req.method === "GET" && urlPath === "/api/geocode") {
      const q = (qp.get("q") || "").trim();
      if (!q) return sendJson(res, 400, { error: "q parametresi zorunludur." });
      const results = await geocodeTurkey(q);
      return sendJson(res, 200, { toplam: results.length, results });
    }

    // 13b. ParselX Hybrid TKGM Aliases & Client-First ?cihaz=1 Flow
    if (req.method === "GET" && urlPath === "/api/tkgm/il") {
      const iller = await fetchTkgmIller();
      return sendJson(res, 200, { toplam: iller.length, iller, items: iller });
    }

    if (req.method === "GET" && urlPath.startsWith("/api/tkgm/ilce/")) {
      const ilId = decodeURIComponent(urlPath.replace("/api/tkgm/ilce/", "")).trim();
      if (!ilId) return sendJson(res, 400, { error: "ilId zorunludur." });
      const ilceler = await fetchTkgmIlceler(ilId);
      return sendJson(res, 200, { ilId, toplam: ilceler.length, ilceler, items: ilceler });
    }

    if (req.method === "GET" && urlPath.startsWith("/api/tkgm/mahalle/")) {
      const ilceId = decodeURIComponent(urlPath.replace("/api/tkgm/mahalle/", "")).trim();
      if (!ilceId) return sendJson(res, 400, { error: "ilceId zorunludur." });
      const mahalleler = await fetchTkgmMahalleler(ilceId);
      return sendJson(res, 200, { ilceId, toplam: mahalleler.length, mahalleler, items: mahalleler });
    }

    if (urlPath.startsWith("/api/tkgm/nokta/")) {
      const parts = urlPath.replace("/api/tkgm/nokta/", "").split("/").filter(Boolean);
      const lat = Number(parts[0]);
      const lng = Number(parts[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 34 || lat > 43 || lng < 25 || lng > 46) {
        return sendJson(res, 400, { error: "Geçersiz Türkiye koordinatı (lat: 34..43, lng: 25..46)." });
      }
      if (req.method === "GET" && qp.get("cihaz") === "1") {
        const ticket = issueTkgmCihazBilet({
          url: buildTkgmCoordUrl(lat, lng),
          kind: "coord",
          params: { lat, lng }
        });
        return sendJson(res, 200, ticket);
      }
      if (req.method === "POST") {
        const raw = await readBody(req);
        const body = parseJsonBody(raw);
        const consumed = await consumeTkgmCihazBilet(body);
        if (consumed.ok) {
          const enriched = await enrichWithKeosImar(consumed.parcel);
          upsertPostgisParcel(enriched).catch(() => {});
          return sendJson(res, 200, { ok: true, kaynak: "cihaz", ...enriched });
        }
        if (consumed.fallbackRequired) {
          const fallbackParsel = await fetchTkgmParselByCoord(lat, lng);
          if (!fallbackParsel) return sendJson(res, 404, { error: "Bu koordinatta kayıtlı parsel bulunamadı." });
          const enriched = await enrichWithKeosImar(fallbackParsel);
          upsertPostgisParcel(enriched).catch(() => {});
          return sendJson(res, 200, { ok: true, kaynak: "sunucu-yedek", ...enriched });
        }
        return sendJson(res, consumed.statusCode || 400, { error: consumed.error });
      }
      if (req.method === "GET") {
        const parsel = await fetchTkgmParselByCoord(lat, lng);
        if (!parsel) return sendJson(res, 404, { error: "Bu koordinatta kayıtlı parsel bulunamadı." });
        const enriched = await enrichWithKeosImar(parsel);
        upsertPostgisParcel(enriched).catch(() => {});
        return sendJson(res, 200, { ok: true, kaynak: "sunucu", ...enriched });
      }
    }

    if (urlPath.startsWith("/api/tkgm/parsel/")) {
      const parts = urlPath.replace("/api/tkgm/parsel/", "").split("/").filter(Boolean);
      if (parts.length === 3) {
        const mahalleId = decodeURIComponent(parts[0]).trim();
        const ada = decodeURIComponent(parts[1]).trim();
        const parselNo = decodeURIComponent(parts[2]).trim();
        if (req.method === "GET" && qp.get("cihaz") === "1") {
          const ticket = issueTkgmCihazBilet({
            url: buildTkgmAdaParselUrl(mahalleId, ada, parselNo),
            kind: "ada",
            params: { mahalleId, ada, parsel: parselNo }
          });
          return sendJson(res, 200, ticket);
        }
        if (req.method === "POST") {
          const raw = await readBody(req);
          const body = parseJsonBody(raw);
          const consumed = await consumeTkgmCihazBilet(body);
          if (consumed.ok) {
            const enriched = await enrichWithKeosImar(consumed.parcel);
            upsertPostgisParcel(enriched).catch(() => {});
            return sendJson(res, 200, { ok: true, kaynak: "cihaz", ...enriched });
          }
          if (consumed.fallbackRequired) {
            const fallbackParsel = await fetchTkgmParselByAdaParsel(mahalleId, ada, parselNo);
            if (!fallbackParsel) return sendJson(res, 404, { error: "Belirtilen ada/parsel TKGM kaydında bulunamadı." });
            const enriched = await enrichWithKeosImar(fallbackParsel);
            upsertPostgisParcel(enriched).catch(() => {});
            return sendJson(res, 200, { ok: true, kaynak: "sunucu-yedek", ...enriched });
          }
          return sendJson(res, consumed.statusCode || 400, { error: consumed.error });
        }
        if (req.method === "GET") {
          const parsel = await fetchTkgmParselByAdaParsel(mahalleId, ada, parselNo);
          if (!parsel) return sendJson(res, 404, { error: "Belirtilen ada/parsel TKGM kaydında bulunamadı." });
          const enriched = await enrichWithKeosImar(parsel);
          upsertPostgisParcel(enriched).catch(() => {});
          return sendJson(res, 200, { ok: true, kaynak: "sunucu", ...enriched });
        }
      }
    }

    // 14. PostGIS MVT Vector Tiles (/api/tiles/:z/:x/:y[.pbf])
    if (req.method === "GET" && urlPath.startsWith("/api/tiles/")) {
      const parts = urlPath.replace("/api/tiles/", "").replace(/\.pbf$/i, "").split("/");
      if (parts.length === 3) {
        const z = Number(parts[0]);
        const x = Number(parts[1]);
        const y = Number(parts[2]);
        const buf = await getVectorTile(z, x, y);
        if (!buf) {
          res.writeHead(204, { "Cache-Control": "public, max-age=300" });
          res.end();
          return;
        }
        res.writeHead(200, {
          "Content-Type": "application/vnd.mapbox-vector-tile",
          "Cache-Control": "public, max-age=3600"
        });
        res.end(buf);
        return;
      }
    }

    // 15. Unified Cache-First Spatial & Cascading API (/api/parcels)
    if (req.method === "GET" && urlPath === "/api/parcels") {
      const mode = qp.get("mode") || "";
      const pgStatus = await getPostgisStatus();

      if (mode === "cascade") {
        const all = listAllParcels({});
        const il = (qp.get("il") || "").trim();
        const ilce = (qp.get("ilce") || "").trim();
        const mahalle = (qp.get("mahalle") || "").trim();
        const ada = (qp.get("ada") || "").trim();
        const filtered = all.filter(
          (p) =>
            (!il || p.il === il) &&
            (!ilce || p.ilce === ilce) &&
            (!mahalle || p.mahalle === mahalle) &&
            (!ada || p.ada === ada)
        );
        return sendJson(res, 200, {
          storageMode: pgStatus.mode,
          iller: [...new Set(all.map((p) => p.il))],
          ilceler: [...new Set(filtered.map((p) => p.ilce))],
          mahalleler: [...new Set(filtered.map((p) => p.mahalle))],
          adalar: [...new Set(filtered.map((p) => p.ada))],
          parseller: [...new Set(filtered.map((p) => p.parsel))]
        });
      }

      const lat = qp.has("lat") ? Number(qp.get("lat")) : NaN;
      const lng = qp.has("lng") ? Number(qp.get("lng")) : qp.has("lon") ? Number(qp.get("lon")) : NaN;
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        const pgHits = await queryPostgisPoint(lat, lng);
        if (pgHits.length) {
          return sendJson(res, 200, {
            type: "FeatureCollection",
            storageMode: "postgis",
            features: pgHits.map((r) => ({ type: "Feature", id: r.id, properties: r, geometry: r.geometry }))
          });
        }
        const live = await fetchTkgmParselByCoord(lat, lng);
        if (live) {
          const enriched = await enrichWithKeosImar(live);
          upsertPostgisParcel(enriched).catch(() => {});
          return sendJson(res, 200, {
            type: "FeatureCollection",
            storageMode: pgStatus.mode,
            parcel: enriched,
            features: [
              {
                type: "Feature",
                id: enriched.id,
                properties: enriched,
                geometry: { type: "Polygon", coordinates: [enriched.polygon] }
              }
            ]
          });
        }
        return sendJson(res, 200, { type: "FeatureCollection", storageMode: pgStatus.mode, features: [] });
      }

      const il = qp.get("il") || "";
      const ilce = qp.get("ilce") || "";
      const mahalle = qp.get("mahalle") || "";
      const ada = qp.get("ada") || "";
      const parselNo = qp.get("parsel") || "";
      const zeminRef = qp.get("zeminRef") || "";

      const pgAdmin = await queryPostgisAdmin({ il, ilce, mahalle, ada, parsel: parselNo, zeminRef });
      if (pgAdmin.length) {
        return sendJson(res, 200, {
          type: "FeatureCollection",
          storageMode: "postgis",
          features: pgAdmin.map((r) => ({ type: "Feature", id: r.id, properties: r, geometry: r.geometry }))
        });
      }

      const localHits = listAllParcels({ il, ilce, q: zeminRef || mahalle || ada }).filter(
        (p) => (!mahalle || p.mahalle === mahalle) && (!ada || p.ada === ada) && (!parselNo || p.parsel === parselNo)
      );
      const features = await Promise.all(
        localHits.map(async (p) => {
          const enriched = await enrichWithKeosImar(p);
          return {
            type: "Feature",
            id: enriched.id,
            properties: enriched,
            geometry: { type: "Polygon", coordinates: [enriched.polygon] }
          };
        })
      );
      return sendJson(res, 200, { type: "FeatureCollection", storageMode: pgStatus.mode, features });
    }

    // 16. Amasya KEOS & Municipal e-İmar Endpoint
    if (req.method === "GET" && urlPath === "/api/keos/imar") {
      const sample = {
        il: qp.get("il") || "Amasya",
        ilce: qp.get("ilce") || "Merkez",
        mahalle: qp.get("mahalle") || "Hacı İlyas",
        ada: qp.get("ada") || "124",
        parsel: qp.get("parsel") || "12",
        alanM2: Number(qp.get("alanM2") || 1420),
        nitelik: qp.get("nitelik") || "Arsa",
        kanun5403: /tarla|bağ|bahçe|tarım/i.test(qp.get("nitelik") || "")
      };
      const enriched = await enrichWithKeosImar(sample);
      const imar = hesaplaImarVeMevzuat({
        alanM2: enriched.alanM2,
        taks: enriched.taks,
        kaks: enriched.kaks,
        hmax: enriched.hmax,
        kanun5403: enriched.kanun5403
      });
      return sendJson(res, 200, { ...enriched, imarAnalizi: imar });
    }

    // 17. ParselX Enrichment Endpoints (Deprem, Çevre POI, İklim, GES, Piyasa, Arazi Profil)
    if (req.method === "GET" && urlPath === "/api/deprem") {
      const lng = Number(qp.get("lng") ?? qp.get("lon") ?? 35.8331);
      const lat = Number(qp.get("lat") ?? 40.6539);
      return sendJson(res, 200, await getDepremRisk({ lng, lat }));
    }

    if (req.method === "GET" && urlPath === "/api/cevre") {
      const lng = Number(qp.get("lng") ?? qp.get("lon") ?? 35.8331);
      const lat = Number(qp.get("lat") ?? 40.6539);
      return sendJson(res, 200, await getCevrePoi({ lng, lat }));
    }

    if (req.method === "GET" && urlPath === "/api/iklim") {
      const lng = Number(qp.get("lng") ?? qp.get("lon") ?? 35.8331);
      const lat = Number(qp.get("lat") ?? 40.6539);
      return sendJson(res, 200, await getIklimData({ lng, lat }));
    }

    if (req.method === "GET" && urlPath === "/api/ges") {
      const lng = Number(qp.get("lng") ?? qp.get("lon") ?? 35.8331);
      const lat = Number(qp.get("lat") ?? 40.6539);
      return sendJson(res, 200, await getGesPotential({ lng, lat }));
    }

    if (req.method === "GET" && urlPath === "/api/piyasa") {
      const lng = Number(qp.get("lng") ?? qp.get("lon") ?? 35.8331);
      const lat = Number(qp.get("lat") ?? 40.6539);
      return sendJson(res, 200, getPiyasaBand({
        il: qp.get("il") || "Amasya",
        ilce: qp.get("ilce") || "Merkez",
        mahalle: qp.get("mahalle") || "",
        tur: qp.get("tur") || "arsa",
        lng,
        lat
      }));
    }

    if ((req.method === "GET" || req.method === "POST") && urlPath === "/api/arazi/profil") {
      let body = {};
      if (req.method === "POST") {
        const raw = await readBody(req);
        body = parseJsonBody(raw);
      }
      const parcel = body.parcel || (body.parcelId ? getParcelById(body.parcelId) : qp.get("parcelId") ? getParcelById(qp.get("parcelId")) : null);
      const lng = Number(body.center?.[0] ?? qp.get("lng") ?? qp.get("lon") ?? parcel?.center?.[0] ?? 35.8331);
      const lat = Number(body.center?.[1] ?? qp.get("lat") ?? parcel?.center?.[1] ?? 40.6539);
      const geometry = body.geometry || (parcel?.polygon ? { type: "Polygon", coordinates: [parcel.polygon] } : null);
      const terrain = await computeTerrainAnalytics({ center: [lng, lat], geometry });
      return sendJson(res, 200, { ok: true, terrain });
    }

    // 18. MEYDİP, OSB, Çevre Risk Katmanları & İhale Harita/Eşleştirme
    if (req.method === "GET" && urlPath === "/api/katmanlar/meydip") {
      return sendJson(res, 200, getMeydipLayers());
    }

    if (req.method === "GET" && urlPath === "/api/osb") {
      return sendJson(res, 200, searchOsb({
        q: qp.get("q") || "",
        bosOnly: qp.get("bosOnly") || "0"
      }));
    }

    if (req.method === "GET" && urlPath === "/api/katmanlar/cevre") {
      return sendJson(res, 200, getCevreRiskOverlays());
    }

    if (req.method === "GET" && urlPath === "/api/ihaleler/harita") {
      return sendJson(res, 200, getIhalelerGeoJson({
        il: qp.get("il") || "",
        tur: qp.get("tur") || "",
        q: qp.get("q") || ""
      }));
    }

    if (req.method === "GET" && urlPath === "/api/ihaleler/eslesme") {
      return sendJson(res, 200, matchIhalelerForParcel({
        il: qp.get("il") || "",
        ilce: qp.get("ilce") || "",
        mahalle: qp.get("mahalle") || "",
        ada: qp.get("ada") || "",
        parsel: qp.get("parsel") || "",
        lng: qp.has("lng") ? Number(qp.get("lng")) : qp.has("lon") ? Number(qp.get("lon")) : null,
        lat: qp.has("lat") ? Number(qp.get("lat")) : null
      }));
    }

    // 19. Canlı İnternet Sorgu Araçları (Open-Meteo, Nominatim, DuckDuckGo, TR Wikipedia)
    if (req.method === "GET" && urlPath === "/api/web-tools/sorgula") {
      const lat = Number(qp.get("lat") ?? 40.6539);
      const lon = Number(qp.get("lon") ?? qp.get("lng") ?? 35.8331);
      const bundle = await runLiveWebToolsBundle({
        lat,
        lon,
        il: qp.get("il") || "Amasya",
        ilce: qp.get("ilce") || "Merkez",
        mahalle: qp.get("mahalle") || "",
        q: qp.get("q") || ""
      });
      return sendJson(res, 200, bundle);
    }

    // 20. FreeLLM Çoklu Ajan Analiz Raporu & Bağlamsal Parsel Asistanı
    if (req.method === "POST" && urlPath === "/api/analiz/coklu-ajan") {
      const raw = await readBody(req);
      const body = parseJsonBody(raw);
      const parcel = body.parcel || (body.parcelId ? getParcelById(body.parcelId) : null);
      const result = await runMultiAgentRapor({
        parcel,
        purposeMode: String(body.purposeMode || "Genel"),
        allowRemote: body.allowRemote !== false
      });
      return sendJson(res, 200, result);
    }

    if (req.method === "POST" && urlPath === "/api/px-asistan/sor") {
      const raw = await readBody(req);
      const body = parseJsonBody(raw);
      const parcel = body.parcel || (body.parcelId ? getParcelById(body.parcelId) : null);
      const result = await runContextualPxAssistant({
        soru: body.soru || body.question || "",
        parcel,
        purposeMode: String(body.purposeMode || "Genel"),
        provider: String(body.provider || "auto")
      });
      return sendJson(res, 200, result);
    }

    // 21. Health & Config
    if (req.method === "GET" && urlPath === "/api/health") {
      return sendJson(res, 200, { ok: true, service: "saray-emlak-parsel", ts: new Date().toISOString() });
    }

    if (req.method === "GET" && urlPath === "/api/config") {
      return sendJson(res, 200, {
        ok: true,
        marka: "Saray Emlak Gayrimenkul",
        yetkiBelgeNo: "0500073",
        vergiDairesi: "Amasya Vergi Dairesi",
        ofisTel: "(358) 212 25 05",
        features: {
          tarim: true,
          enerji: true,
          eplan: true,
          ulasim: true,
          favori: true,
          takip: true,
          build3d: true,
          webmDrone: true
        }
      });
    }

    // 22. Tarım (5403) & Ürün Uygunluk
    if (req.method === "GET" && urlPath === "/api/tarim/normlar") {
      const il = reqUrl.searchParams.get("il") || "Amasya";
      const ilce = reqUrl.searchParams.get("ilce") || "";
      return sendJson(res, 200, getTarimNormlar(il, ilce));
    }

    if (req.method === "POST" && urlPath === "/api/tarim/analiz") {
      const body = parseJsonBody(await readBody(req));
      return sendJson(res, 200, hesaplaTarimAnalizi(body));
    }

    // 23. GES & Enerji Fizibilite
    if (req.method === "GET" && urlPath === "/api/enerji") {
      const qp = reqUrl.searchParams;
      return sendJson(
        res,
        200,
        hesaplaEnerjiFizibilite({
          alanM2: Number(qp.get("alanM2") || 5000),
          gesKwhKwp: Number(qp.get("gesKwhKwp") || 1480),
          egimPct: Number(qp.get("egimPct") || 6),
          baki: qp.get("baki") || "Güney",
          nitelik: qp.get("nitelik") || "Tarla",
          mod: qp.get("mod") || "lisanssiz_satis"
        })
      );
    }

    if (req.method === "POST" && urlPath === "/api/enerji") {
      const body = parseJsonBody(await readBody(req));
      return sendJson(res, 200, hesaplaEnerjiFizibilite(body));
    }

    // 24. 1/100.000 ÇDP & e-Plan Analizi
    if (req.method === "GET" && urlPath === "/api/eplan/parsel") {
      const qp = reqUrl.searchParams;
      return sendJson(
        res,
        200,
        analizEplanCdp({
          il: qp.get("il") || "Amasya",
          ilce: qp.get("ilce") || "Merkez",
          mahalle: qp.get("mahalle") || "",
          imarDurumu: qp.get("imarDurumu") || "",
          nitelik: qp.get("nitelik") || "Arsa",
          alanM2: Number(qp.get("alanM2") || 1000),
          lng: Number(qp.get("lng") || 35.8331),
          lat: Number(qp.get("lat") || 40.6539)
        })
      );
    }

    // 25. Ulaşım Erişilebilirlik & Kadastral Yol Beyanı
    if (req.method === "GET" && urlPath === "/api/ulasim") {
      const qp = reqUrl.searchParams;
      const parcelId = qp.get("parcelId") || "";
      const yolBeyani = parcelId ? getYolBeyan(parcelId) : null;
      return sendJson(
        res,
        200,
        hesaplaUlasimVeYol({
          lng: Number(qp.get("lng") || 35.8331),
          lat: Number(qp.get("lat") || 40.6539),
          il: qp.get("il") || "Amasya",
          ilce: qp.get("ilce") || "Merkez",
          parcelId,
          yolBeyani
        })
      );
    }

    if (req.method === "GET" && urlPath === "/api/yol-havuz/parsel") {
      const parcelId = reqUrl.searchParams.get("parcelId") || "";
      const beyan = parcelId ? getYolBeyan(parcelId) : null;
      return sendJson(res, 200, { ok: true, parcelId, beyan });
    }

    if (req.method === "POST" && urlPath === "/api/yol-havuz/beyan") {
      const body = parseJsonBody(await readBody(req));
      if (!body.parcelId) return sendJson(res, 400, { error: "parcelId zorunludur" });
      const saved = saveYolBeyan(body);
      return sendJson(res, 200, { ok: true, beyan: saved });
    }

    // 26. İzahatlı Parsel Fiyat Kartı
    if (req.method === "GET" && urlPath === "/api/fiyat/parsel-kart") {
      const qp = reqUrl.searchParams;
      return sendJson(
        res,
        200,
        hesaplaParselFiyatKarti({
          il: qp.get("il") || "Amasya",
          ilce: qp.get("ilce") || "Merkez",
          mahalle: qp.get("mahalle") || "",
          alanM2: Number(qp.get("alanM2") || 1000),
          imarDurumu: qp.get("imarDurumu") || "Konut İmarlı",
          nitelik: qp.get("nitelik") || "Arsa",
          egimPct: Number(qp.get("egimPct") || 5),
          taks: Number(qp.get("taks") || 0.3),
          kaks: Number(qp.get("kaks") || 1.2),
          yolVar: qp.get("yolVar") !== "0",
          depremRiski: qp.get("depremRiski") || "Orta",
          piyasaM2: Number(qp.get("piyasaM2") || 0)
        })
      );
    }

    if (req.method === "POST" && urlPath === "/api/fiyat/parsel-kart") {
      const body = parseJsonBody(await readBody(req));
      return sendJson(res, 200, hesaplaParselFiyatKarti(body));
    }

    // 27. Favoriler, Klasörler, Parsel Notları & Takip Listesi (SQLite)
    if (req.method === "GET" && urlPath === "/api/favori/grup") {
      return sendJson(res, 200, { ok: true, gruplar: listFavoriGruplar() });
    }

    if (req.method === "POST" && urlPath === "/api/favori/grup") {
      const body = parseJsonBody(await readBody(req));
      const grup = createFavoriGrup(body.ad);
      if (!grup) return sendJson(res, 400, { error: "Grup adı zorunludur" });
      return sendJson(res, 200, { ok: true, grup, gruplar: listFavoriGruplar() });
    }

    if (req.method === "GET" && urlPath === "/api/favori") {
      const grupId = reqUrl.searchParams.get("grupId") || "";
      return sendJson(res, 200, { ok: true, items: listFavoriler(grupId), gruplar: listFavoriGruplar() });
    }

    if (req.method === "POST" && urlPath === "/api/favori") {
      const body = parseJsonBody(await readBody(req));
      const item = upsertFavori(body);
      if (!item) return sendJson(res, 400, { error: "parcelId zorunludur" });
      return sendJson(res, 200, { ok: true, item, items: listFavoriler() });
    }

    if (req.method === "DELETE" && urlPath.startsWith("/api/favori/")) {
      const key = decodeURIComponent(urlPath.replace("/api/favori/", ""));
      const resDel = deleteFavori(key);
      return sendJson(res, 200, { ok: true, ...resDel, items: listFavoriler() });
    }

    if (req.method === "POST" && urlPath === "/api/not") {
      const body = parseJsonBody(await readBody(req));
      if (!body.parcelId) return sendJson(res, 400, { error: "parcelId zorunludur" });
      const item = updateParselNot(body.parcelId, body.notMetin ?? body.not ?? "", body);
      return sendJson(res, 200, { ok: true, item });
    }

    if (req.method === "GET" && urlPath === "/api/takip") {
      const items = listTakipler();
      const okunmamis = items.reduce((s, x) => s + (x.okundu === 0 ? Math.max(1, x.bildirim_sayisi || 1) : 0), 0);
      return sendJson(res, 200, { ok: true, items, okunmamis });
    }

    if (req.method === "POST" && urlPath === "/api/takip/okundu") {
      const body = parseJsonBody(await readBody(req));
      const items = markTakipOkundu(body.parcelId || body.id || "");
      return sendJson(res, 200, { ok: true, items, okunmamis: 0 });
    }

    if (req.method === "POST" && urlPath === "/api/takip") {
      const body = parseJsonBody(await readBody(req));
      const resTakip = toggleTakip(body);
      if (!resTakip) return sendJson(res, 400, { error: "parcelId zorunludur" });
      const items = listTakipler();
      return sendJson(res, 200, { ok: true, ...resTakip, items });
    }

    // 28. TKGMService İsimden Ada/Parsel Çözümleme & Toplu Parsel Sorgulama
    if (req.method === "POST" && urlPath === "/api/tkgm/sorgula-isim") {
      const body = parseJsonBody(await readBody(req));
      const { il, ilce, mahalle, mahalleId, ada, parsel } = body || {};
      if (!ada || !parsel || (!mahalleId && (!il || !ilce || !mahalle))) {
        return sendJson(res, 400, { error: "İl, ilçe, mahalle (veya mahalleId), ada ve parsel zorunludur." });
      }
      const out = await tkgmService.resolveAndQueryParcel({ il, ilce, mahalle, mahalleId, ada, parsel });
      if (out.error && !out.feature) {
        return sendJson(res, out.statusCode || 404, { error: out.error });
      }
      if (!out.feature) {
        return sendJson(res, 404, { error: `${out.resolved?.mahalle || mahalle} içinde ${ada}/${parsel} parseli bulunamadı.` });
      }
      const normalized = await normalizeTkgmFeature(out.feature);
      const enriched = await enrichWithKeosImar(normalized);
      upsertPostgisParcel(enriched).catch(() => {});
      return sendJson(res, 200, { ok: true, resolved: out.resolved, ...enriched });
    }

    if (req.method === "POST" && urlPath === "/api/tkgm/toplu-sorgu") {
      const body = parseJsonBody(await readBody(req));
      const items = Array.isArray(body?.items) ? body.items : [];
      if (!items.length) {
        return sendJson(res, 400, { error: "Sorgulanacak parsel listesi (items) zorunludur." });
      }
      const batch = await tkgmService.batchParcelInquiry(items);
      const results = [];
      for (const row of batch) {
        if (row.ok && row.feature) {
          const norm = await normalizeTkgmFeature(row.feature);
          results.push({ index: row.index, ok: true, resolved: row.resolved, parcel: norm });
        } else {
          results.push({ index: row.index, ok: false, input: row.input, error: row.error || "Bulunamadı" });
        }
      }
      return sendJson(res, 200, {
        ok: true,
        toplam: results.length,
        bulunan: results.filter((r) => r.ok).length,
        results
      });
    }

    // 29. 2026 PropTech Hesaplayıcılar (LİHKAB, SGK İnşaat Maliyeti, Tiny House 5403)
    if (req.method === "POST" && urlPath === "/api/hesapla/pro") {
      const body = parseJsonBody(await readBody(req));
      const tip = String(body?.tip || "").trim();

      if (tip === "lihkab") {
        const alanM2 = Math.max(50, Number(body.alanM2 || 1000));
        const islem = String(body.islem || "aplikasyon");
        const katsayi = alanM2 <= 1000 ? 1 : alanM2 <= 5000 ? 1.35 : alanM2 <= 20000 ? 1.75 : 2.25;
        const bazlar = {
          aplikasyon: { ad: "Aplikasyon (Sınır Tespiti)", baz: 4850, doner: 1450 },
          cins_degisikligi: { ad: "Cins Değişikliği (Yapılı/Yapısız)", baz: 6900, doner: 2100 },
          birlestirme: { ad: "Tevhid / Birleştirme", baz: 7600, doner: 2400 },
          irtifak: { ad: "İrtifak Hakkı Tesisi", baz: 5400, doner: 1750 }
        };
        const cfg = bazlar[islem] || bazlar.aplikasyon;
        const lihkabUcretiTl = Math.round(cfg.baz * katsayi);
        const donerSermayeTl = Math.round(cfg.doner * (katsayi > 1.5 ? 1.2 : 1));
        const kdvTl = Math.round(lihkabUcretiTl * 0.2);
        return sendJson(res, 200, {
          ok: true,
          tip,
          islemAd: cfg.ad,
          alanM2,
          lihkabUcretiTl,
          kdvTl,
          donerSermayeTl,
          toplamTl: lihkabUcretiTl + kdvTl + donerSermayeTl
        });
      }

      if (tip === "sgk_insaat") {
        const insaatM2 = Math.max(40, Number(body.insaatM2 || 250));
        const sinif = String(body.yapiSinifi || "3B");
        const birimMap = { "3A": 14400, "3B": 17100, "4A": 21500, "4B": 25800 };
        const birimMaliyetTl = birimMap[sinif] || birimMap["3B"];
        const toplamMaliyetTl = Math.round(insaatM2 * birimMaliyetTl);
        const asgariIscilikMatrahTl = Math.round(toplamMaliyetTl * 0.0675);
        const sgkPrimiTl = Math.round(asgariIscilikMatrahTl * 0.375);
        const ruhsatHarciTl = Math.round(toplamMaliyetTl * 0.012);
        return sendJson(res, 200, {
          ok: true,
          tip,
          yapiSinifi: sinif,
          insaatM2,
          birimMaliyetTl,
          toplamMaliyetTl,
          asgariIscilikMatrahTl,
          sgkPrimiTl,
          ruhsatHarciTl
        });
      }

      if (tip === "tiny_house") {
        const alanM2 = Math.max(50, Number(body.alanM2 || 1000));
        const buyukOva = Boolean(body.buyukOva);
        const yolVar = body.yolVar !== false;
        const yapiTipi = String(body.yapiTipi || "tekerlekli"); // tekerlekli | prefabrik
        let skor = 65;
        const notlar = [];
        if (buyukOva) {
          skor -= 30;
          notlar.push("Büyük Ova Koruma Alanı içinde sabit yapılaşma Tarım Bakanlığı iznine tabidir.");
        } else {
          skor += 10;
          notlar.push("Büyük Ova kısıtı dışında.");
        }
        if (yolVar) {
          skor += 15;
          notlar.push("Kadastral yola cephe bulunması erişim ve izin süreçlerini kolaylaştırır.");
        } else {
          skor -= 20;
          notlar.push("Kadastral yol cephesi olmadan resmi yapı izni verilemez.");
        }
        if (yapiTipi === "tekerlekli") {
          skor += 10;
          notlar.push("O2 belgeli/plakalı tekerlekli Tiny House konaklama amaçlı geçici kullanım sayılabilir; belediye zabıta/il özel idare kuralları teyit edilmelidir.");
        } else if (alanM2 < 5000) {
          skor -= 25;
          notlar.push("Sabit prefabrik/bağ evi için 5403 ve Plansız Alanlar Yönetmeliği kapsamında asgari 5.000 m² tarım parseli aranır.");
        } else {
          skor += 12;
          notlar.push("5.000 m² üzeri parselde %5 emsal (max 250 m²) bağ evi ruhsatı değerlendirilebilir.");
        }
        skor = Math.max(10, Math.min(96, skor));
        const durum = skor >= 75 ? "Uygun / Değerlendirilebilir" : skor >= 50 ? "Koşullu / İzin Gerekli" : "Riskli / Kısıtlı";
        return sendJson(res, 200, { ok: true, tip, skor, durum, notlar });
      }

      if (tip === "hafriyat") {
        const alanM2 = Math.max(50, Number(body.alanM2 || 1000));
        const egimPct = Math.max(0, Math.min(60, Number(body.egimPct || 8)));
        const bodrumKat = Math.max(0, Math.min(3, Number(body.bodrumKat ?? 1)));
        const tabanM2 = Math.round(alanM2 * 0.35);
        const ortalamaKaziDerinlikM = bodrumKat * 3.0 + (egimPct / 100) * 12;
        const kaziM3 = Math.round(tabanM2 * Math.max(1.2, ortalamaKaziDerinlikM));
        const dolguM3 = Math.round(kaziM3 * 0.22);
        const istinatMetre = egimPct >= 7 ? Math.round(Math.sqrt(alanM2) * 1.4) : 0;
        const hafriyatMaliyetTl = Math.round(kaziM3 * 340 + dolguM3 * 220);
        const istinatMaliyetTl = Math.round(istinatMetre * 14500);
        return sendJson(res, 200, {
          ok: true,
          tip,
          alanM2,
          egimPct,
          bodrumKat,
          kaziM3,
          dolguM3,
          istinatMetre,
          hafriyatMaliyetTl,
          istinatMaliyetTl,
          toplamTl: hafriyatMaliyetTl + istinatMaliyetTl
        });
      }

      if (tip === "kat_karsiligi") {
        const alanM2 = Math.max(100, Number(body.alanM2 || 1200));
        const kaks = Math.max(0.2, Math.min(5, Number(body.kaks || 1.5)));
        const arsaSahibiPct = Math.max(15, Math.min(70, Number(body.arsaSahibiPct || 42)));
        const daireM2 = Math.max(55, Number(body.daireM2 || 115));
        const daireSatisTl = Math.max(1000000, Number(body.daireSatisTl || 4500000));
        const toplamInsaatM2 = Math.round(alanM2 * kaks);
        const toplamDaire = Math.max(1, Math.floor(toplamInsaatM2 / daireM2));
        const arsaSahibiDaire = Math.max(1, Math.round((toplamDaire * arsaSahibiPct) / 100));
        const muteahhitDaire = Math.max(0, toplamDaire - arsaSahibiDaire);
        const arsaSahibiDegerTl = arsaSahibiDaire * daireSatisTl;
        const muteahhitGelirTl = muteahhitDaire * daireSatisTl;
        const tahminiInsaatMaliyetTl = Math.round(toplamInsaatM2 * 19500);
        return sendJson(res, 200, {
          ok: true,
          tip,
          alanM2,
          kaks,
          arsaSahibiPct,
          toplamInsaatM2,
          toplamDaire,
          arsaSahibiDaire,
          muteahhitDaire,
          arsaSahibiDegerTl,
          muteahhitGelirTl,
          tahminiInsaatMaliyetTl
        });
      }

      return sendJson(res, 400, { error: "Geçersiz hesaplama tipi (lihkab | sgk_insaat | tiny_house | hafriyat | kat_karsiligi)." });
    }

    // 30. Resmi Dilekçe Stüdyosu (İmar Çapı / 5403 / LİHKAB)
    if (req.method === "POST" && urlPath === "/api/belge/dilekce") {
      const body = parseJsonBody(await readBody(req));
      const tur = String(body?.tur || "imar_capi");
      const il = String(body?.il || "Amasya").trim();
      const ilce = String(body?.ilce || "Merkez").trim();
      const mahalle = String(body?.mahalle || "Hacı İlyas").trim();
      const ada = String(body?.ada || "124").trim();
      const parsel = String(body?.parsel || "12").trim();
      const alanM2 = Number(body?.alanM2 || 1000);
      const basvuranAd = String(body?.basvuranAd || "Taşınmaz Maliki / Vekili").trim();
      const tarih = new Date().toLocaleDateString("tr-TR");

      let kurum = `T.C. ${ilce.toUpperCase()} BELEDİYE BAŞKANLIĞINA (İmar ve Şehircilik Müdürlüğü)`;
      let baslik = "İMAR DURUMU (ÇAP) TALEBİ DİLEKÇESİ";
      let talep = `Yukarıda tapu bilgileri yazılı ${il} İli, ${ilce} İlçesi, ${mahalle} Mahallesi, ${ada} Ada ${parsel} Parsel numaralı (${alanM2.toLocaleString("tr-TR")} m²) taşınmaz için yürürlükteki imar planına göre TAKS, KAKS (emsal), yapı yaklaşma mesafeleri ve kat adedini gösterir resmi İmar Durumu Belgesi'nin (İmar Çapı) tarafıma verilmesini arz ederim.`;
      let ekler = "1) Güncel Tapu Senedi / Web Tapu Kaydı\n2) Aplikasyon Krokisi (varsa)";

      if (tur === "tarim_5403") {
        kurum = `T.C. ${il.toUpperCase()} VALİLİĞİ İL TARIM VE ORMAN MÜDÜRLÜĞÜNE`;
        baslik = "5403 SAYILI KANUN TARIMSAL NİTELİK / YAPI İZNİ GÖRÜŞ TALEBİ";
        talep = `${il} İli, ${ilce} İlçesi, ${mahalle} Mahallesi, ${ada} Ada ${parsel} Parsel numaralı (${alanM2.toLocaleString("tr-TR")} m²) taşınmazın 5403 sayılı Toprak Koruma ve Arazi Kullanımı Kanunu kapsamındaki arazi sınıfının (Büyük Ova / Marjinal Tarım / Mutlak Tarım) ve tarımsal yapı (bağ evi / depo / sera) uygunluk görüşünün tarafıma bildirilmesini arz ederim.`;
        ekler = "1) Tapu Kaydı\n2) Kadastro Çapı / Koordinatlı Kroki";
      } else if (tur === "lihkab_aplikasyon") {
        kurum = `${il.toUpperCase()} LİSANSLI HARİTA KADASTRO MÜHENDİSLİK BÜROSUNA (LİHKAB)`;
        baslik = "PARSEL APLİKASYONU (YER GÖSTERME) BAŞVURUSU";
        talep = `${il} İli, ${ilce} İlçesi, ${mahalle} Mahallesi, ${ada} Ada ${parsel} Parsel numaralı (${alanM2.toLocaleString("tr-TR")} m²) taşınmazın köşe noktalarının zeminde işaretlenmesi ve aplikasyon krokisinin düzenlenmesi hususunda gereğini arz ederim.`;
        ekler = "1) Tapu Kaydı / Vekaletname (varsa)\n2) İletişim Bilgileri";
      }

      const metin = [
        `${kurum}`,
        ``,
        `Konu: ${baslik}`,
        `Tarih: ${tarih}`,
        ``,
        `TAPU BİLGİLERİ`,
        `İl / İlçe / Mahalle : ${il} / ${ilce} / ${mahalle}`,
        `Ada / Parsel / Alan  : ${ada} / ${parsel} (${alanM2.toLocaleString("tr-TR")} m²)`,
        ``,
        `TALEP`,
        `${talep}`,
        ``,
        `EKLER`,
        `${ekler}`,
        ``,
        `Saygılarımla,`,
        `${basvuranAd}`,
        ``,
        `------------------------------------------------------------`,
        `Hazırlayan Danışmanlık: Saray Emlak Gayrimenkul (Yetki Belge No: 0500073)`,
        `Amasya Vergi Dairesi · Ofis Tel: (358) 212 25 05`
      ].join("\n");

      return sendJson(res, 200, { ok: true, tur, baslik, kurum, tarih, metin });
    }
  } catch (err) {
    const code = Number(err?.statusCode) || 500;
    return sendJson(res, code, { error: err.message || "Sunucu hatası" });
  }

  // Built-in SVG favicon to eliminate browser /favicon.ico 404
  if (req.method === "GET" && urlPath === "/favicon.ico") {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#14305A"/><path d="M7 22L16 8l9 14H7z" fill="#F08A3C"/><path d="M12 22v-6h8v6" fill="#FFFFFF"/></svg>`;
    res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" });
    res.end(svg);
    return;
  }

  // Static files with clean route aliases & sensitive path protection
  const mapped = ROUTE_ALIASES[urlPath] || urlPath;
  const safePath = path.normalize(mapped).replace(/^(\.\.[/\\])+/, "");
  const segments = safePath.split(/[/\\]+/).filter(Boolean);
  const blockedTopDirs = new Set(["server", "data", "node_modules"]);
  const blockedFiles = new Set(["package.json", "package-lock.json", "readme.md", "antigravity_gemini_prompt.txt"]);
  if (
    segments.some((s) => s.startsWith(".")) ||
    (segments.length > 0 && blockedTopDirs.has(segments[0].toLowerCase())) ||
    (segments.length === 1 && blockedFiles.has(segments[0].toLowerCase()))
  ) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Erişim engellendi");
    return;
  }

  const fullPath = path.resolve(ROOT, "." + path.sep + safePath);
  if (!fullPath.startsWith(ROOT + path.sep) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Bulunamadı");
    return;
  }

  const ext = path.extname(fullPath);
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  fs.createReadStream(fullPath).pipe(res);
});

const HOST = process.env.HOST || "0.0.0.0";

function getLanIpv4() {
  try {
    const nets = os.networkInterfaces();
    for (const addrs of Object.values(nets)) {
      for (const a of addrs || []) {
        if (a.family === "IPv4" && !a.internal && !a.address.startsWith("169.254.")) {
          return a.address;
        }
      }
    }
  } catch {}
  return null;
}

server.listen(PORT, HOST, () => {
  const lanIp = getLanIpv4();
  console.log(`Saray Emlak Parsel Platformu v2 (SQLite + EMLAK Modülleri + Failover):`);
  console.log(`  Yerel : http://127.0.0.1:${PORT}`);
  if (lanIp) console.log(`  Yerel Ag (LAN): http://${lanIp}:${PORT}`);
});
