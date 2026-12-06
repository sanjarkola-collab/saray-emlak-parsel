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
import { AMASYA_ILCELER, TURKIYE_ILLER, TURKIYE_OZET } from "../js/data/turkiye-81.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PORT = Number(process.env.PORT || 8080);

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

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error("İstek boyutu sınırı (2MB) aşıldı."));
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
    if (req.method === "POST" && urlPath === "/api/asistan/sor") {
      const raw = await readBody(req);
      const { soru, provider } = JSON.parse(raw || "{}");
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

    if (req.method === "GET" && urlPath === "/api/failover/status") {
      return sendJson(res, 200, getFailoverStatus());
    }

    if (req.method === "GET" && urlPath === "/api/oturum") {
      const status = getFailoverStatus();
      return sendJson(res, 200, {
        marka: "Saray Emlak Gayrimenkul",
        odakBolge: "Amasya (7 İlçe) & Türkiye Geneli (81 İl, 973 İlçe)",
        sahibindenMagaza: "https://sarayemlakamasya.sahibinden.com/",
        failover: true,
        sqliteAktif: true,
        moduller: ["kadastro-cbs", "imar-mimari", "piyasa-ihale", "drone-medya", "crm-belge"],
        configuredProviders: status.connected_providers.filter((p) => p.configured).map((p) => p.id)
      });
    }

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
        const parsed = JSON.parse(raw || "{}");
        records = Array.isArray(parsed) ? parsed : Array.isArray(parsed.records) ? parsed.records : parsed.csv ? parseCsvToObjects(parsed.csv) : [];
      }
      const result = importPortfoyRecords(records);
      return sendJson(res, 200, { ok: true, ...result, toplamPortfoy: listPortfoy().length });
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

    if (req.method === "POST" && urlPath === "/api/imar/hesapla") {
      const raw = await readBody(req);
      const body = JSON.parse(raw || "{}");
      return sendJson(res, 200, hesaplaImarVeMevzuat(body));
    }

    if (req.method === "POST" && urlPath === "/api/piyasa/analiz") {
      const raw = await readBody(req);
      const body = JSON.parse(raw || "{}");
      return sendJson(res, 200, analizIqrEmsal(body));
    }

    if (req.method === "GET" && urlPath === "/api/piyasa/evds") {
      return sendJson(res, 200, getEvdsMakroGostergeler());
    }

    if (req.method === "GET" && urlPath === "/api/ihaleler") {
      const items = listIhaleler({
        il: qp.get("il") || "",
        tur: qp.get("tur") || "",
        q: qp.get("q") || ""
      });
      return sendJson(res, 200, { toplam: items.length, ihaleler: items });
    }

    if (req.method === "GET" && urlPath === "/api/crm/eslestir") {
      const result = eslestirMusteriPortfoy({
        butce: Number(qp.get("butce") || 0),
        ilce: qp.get("ilce") || "",
        tip: qp.get("tip") || "",
        minM2: Number(qp.get("minM2") || 0)
      });
      return sendJson(res, 200, result);
    }

    if (req.method === "POST" && urlPath === "/api/drone/export-profil") {
      const raw = await readBody(req);
      const body = JSON.parse(raw || "{}");
      const parcel = body.parcelId ? getParcelById(body.parcelId) : null;
      return sendJson(res, 200, uretDroneExportProfil({ ...body, parcel }));
    }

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
  } catch (err) {
    return sendJson(res, 500, { error: err.message || "Sunucu hatası" });
  }

  if (req.method === "GET" && urlPath === "/favicon.ico") {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#14305A"/><path d="M7 22L16 8l9 14H7z" fill="#F08A3C"/><path d="M12 22v-6h8v6" fill="#FFFFFF"/></svg>`;
    res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" });
    res.end(svg);
    return;
  }

  const mapped = ROUTE_ALIASES[urlPath] || urlPath;
  const safePath = path.normalize(mapped).replace(/^(\.\.[/\\])+/, "");
  const fullPath = path.join(ROOT, safePath);
  if (!fullPath.startsWith(ROOT) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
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
