import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runFailoverCompletion, getFailoverStatus } from "./failover-engine.mjs";
import {
  getDb,
  listPortfoy,
  importPortfoyRecords,
  parseCsvToObjects,
  getParcelById,
  listAllParcels
} from "./modules/db.mjs";
import { enrichParcelCBS } from "./modules/kadastro-cbs.mjs";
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
  geocodeTurkey
} from "./modules/tkgm-live.mjs";
import {
  getVectorTile,
  getPostgisStatus,
  queryPostgisPoint,
  queryPostgisAdmin,
  upsertPostgisParcel
} from "./modules/postgis-mvt.mjs";
import { enrichWithKeosImar } from "./modules/keos-live.mjs";
import { AMASYA_ILCELER, TURKIYE_ILLER, TURKIYE_OZET } from "../js/data/turkiye-81.js";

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
  ".txt": "text/plain; charset=utf-8"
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

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
  const urlPath = reqUrl.pathname;
  const qp = reqUrl.searchParams;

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

    // 5. Parcels List & Enriched Parcel Detail (CBS + 3194/5403 + IQR)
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
  const blockedFiles = new Set(["package.json", "package-lock.json", "README.md", "ANTIGRAVITY_GEMINI_PROMPT.txt"]);
  if (
    segments.some((s) => s.startsWith(".")) ||
    (segments.length > 0 && blockedTopDirs.has(segments[0].toLowerCase())) ||
    (segments.length === 1 && blockedFiles.has(segments[0]))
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

server.listen(PORT, () => {
  console.log(`Saray Emlak Parsel Platformu v2 (SQLite + EMLAK Modülleri + Failover): http://127.0.0.1:${PORT}`);
});
