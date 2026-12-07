import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  wgs84ToDms,
  wgs84ToUtm,
  extractCornerCoordinates,
  parcelToDxf,
  parcelToGpx,
  parcelToCoordsCsv,
  build3dExtrusionFeature
} from "../js/lib/parcel-pro-tools.js";
import {
  getTarimNormlar,
  hesaplaTarimAnalizi,
  hesaplaEnerjiFizibilite,
  analizEplanCdp,
  hesaplaUlasimVeYol,
  hesaplaParselFiyatKarti
} from "../server/modules/tarim-enerji-ulasim.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForServer(baseUrl, child) {
  let exited = false;
  child.once("exit", () => { exited = true; });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (exited) throw new Error("Server exited early");
    try {
      const res = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Server startup timed out");
}

let serverProc;
let baseUrl = "";

before(async () => {
  const port = await getFreePort();
  baseUrl = `http://127.0.0.1:${port}`;
  serverProc = spawn(process.execPath, ["server/gemini-server.mjs"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"]
  });
  await waitForServer(baseUrl, serverProc);
});

after(() => {
  if (serverProc && !serverProc.killed) serverProc.kill();
});

const SAMPLE_POLY = [
  [35.8325, 40.6535],
  [35.8335, 40.6535],
  [35.8335, 40.6542],
  [35.8325, 40.6542],
  [35.8325, 40.6535]
];
const SAMPLE_PARCEL = {
  id: "test-amasya-124-12",
  il: "Amasya",
  ilce: "Merkez",
  mahalle: "Hacı İlyas",
  ada: "124",
  parsel: "12",
  alanM2: 6500,
  polygon: SAMPLE_POLY
};

test("parcel-pro-tools: WGS84->DMS/UTM, DXF, GPX, CSV & 3D extrusion", () => {
  const dms = wgs84ToDms(40.6539, true);
  assert.ok(dms.startsWith("40°39'"), `Unexpected DMS: ${dms}`);

  const utm = wgs84ToUtm(35.8331, 40.6539);
  assert.equal(utm.zone, 36);
  assert.ok(utm.easting > 700000 && utm.easting < 800000);
  assert.ok(utm.northing > 4400000 && utm.northing < 4600000);

  const corners = extractCornerCoordinates(SAMPLE_POLY);
  assert.equal(corners.length, 4);
  assert.ok(corners[0].edgeLenM > 50);

  const dxf = parcelToDxf(SAMPLE_PARCEL);
  assert.ok(dxf.includes("SECTION") && dxf.includes("ENTITIES") && dxf.includes("EOF"));

  const gpx = parcelToGpx(SAMPLE_PARCEL);
  assert.ok(gpx.includes("<gpx") && gpx.includes("Saray Emlak Gayrimenkul") && gpx.includes("<trkpt"));

  const csv = parcelToCoordsCsv(SAMPLE_PARCEL);
  assert.ok(csv.includes("Saray Emlak Gayrimenkul") && csv.includes("0500073"));
  assert.ok(!/(?<!\d)[1-9]\d{10}(?!\d)/.test(csv));

  const ext = build3dExtrusionFeature(SAMPLE_POLY, { katAdedi: 5, tabanM2: 300, toplamInsaatM2: 1500 });
  assert.equal(ext.yukseklikM, 15.5);
  assert.equal(ext.geojson.features[0].properties.height, 15.5);
});

test("tarim-enerji-ulasim: 5403 tarim/crop, GES energy, e-Plan, ulasim & fiyat karti", () => {
  const norm = getTarimNormlar("Amasya", "Merzifon");
  assert.equal(norm.norm.buyukOva, true);
  assert.equal(norm.asgariM2.sulu, 65000);

  const tarim = hesaplaTarimAnalizi({ il: "Amasya", ilce: "Merkez", alanM2: 8000, rakimM: 420, egimPct: 4 });
  assert.equal(tarim.ok, true);
  assert.ok(tarim.urunler.length >= 8);
  const elma = tarim.urunler.find((u) => u.ad === "Amasya Elması");
  assert.ok(elma && elma.skor >= 80, "Amasya Elması should score >= 80 in Amasya Merkez");

  const ges = hesaplaEnerjiFizibilite({ alanM2: 10000, mod: "oz_tuketim" });
  assert.equal(ges.aylikProfil.length, 12);
  assert.equal(ges.modlar.length, 3);
  assert.ok(ges.kuruluKwp > 100 && ges.yillikGelirTl > 0);

  const eplan = analizEplanCdp({ il: "Amasya", ilce: "Merkez", nitelik: "Tarla" });
  assert.equal(eplan.cdpKodu, "TAR");

  const ulasim = hesaplaUlasimVeYol({ lng: 35.8331, lat: 40.6539, il: "Amasya", ilce: "Merkez" });
  assert.ok(ulasim.items.length >= 5);
  assert.equal(ulasim.routesGeoJson.type, "FeatureCollection");

  const fk = hesaplaParselFiyatKarti({ il: "Amasya", ilce: "Merkez", alanM2: 1000, kaks: 1.6, yolVar: true });
  assert.ok(fk.toplamMinTl < fk.toplamOrtaTl && fk.toplamOrtaTl < fk.toplamMaxTl);
});

test("HTTP parity endpoints: health, config, tarim, enerji, eplan, ulasim, fiyat, yol, favori & takip SQLite", async () => {
  const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
  assert.equal(health.ok, true);

  const cfg = await fetch(`${baseUrl}/api/config`).then((r) => r.json());
  assert.equal(cfg.yetkiBelgeNo, "0500073");
  assert.equal(cfg.features.build3d, true);

  const tarim = await fetch(`${baseUrl}/api/tarim/analiz`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ il: "Amasya", ilce: "Merkez", alanM2: 6500 })
  }).then((r) => r.json());
  assert.equal(tarim.ok, true);

  const enerji = await fetch(`${baseUrl}/api/enerji`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ alanM2: 6000, mod: "lisanssiz_satis" })
  }).then((r) => r.json());
  assert.equal(enerji.aylikProfil.length, 12);

  const eplan = await fetch(`${baseUrl}/api/eplan/parsel?il=Amasya&ilce=Merkez`).then((r) => r.json());
  assert.equal(eplan.ok, true);

  const ulasim = await fetch(`${baseUrl}/api/ulasim?lng=35.8331&lat=40.6539&il=Amasya&ilce=Merkez`).then((r) => r.json());
  assert.equal(ulasim.ok, true);

  const fiyat = await fetch(`${baseUrl}/api/fiyat/parsel-kart`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ il: "Amasya", ilce: "Merkez", alanM2: 1000 })
  }).then((r) => r.json());
  assert.ok(fiyat.toplamOrtaTl > 0);

  // Yol beyanı round-trip
  const pid = `test-parity-${Date.now()}`;
  const yolSave = await fetch(`${baseUrl}/api/yol-havuz/beyan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parcelId: pid, yolVar: true, aciklama: "Test cephe" })
  }).then((r) => r.json());
  assert.equal(yolSave.ok, true);
  const yolGet = await fetch(`${baseUrl}/api/yol-havuz/parsel?parcelId=${encodeURIComponent(pid)}`).then((r) => r.json());
  assert.equal(yolGet.beyan.yol_var, 1);

  // Favoriler + Klasör + Not SQLite round-trip
  const grp = await fetch(`${baseUrl}/api/favori/grup`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ad: "Test Klasörü" })
  }).then((r) => r.json());
  assert.equal(grp.ok, true);

  const fav = await fetch(`${baseUrl}/api/favori`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parcelId: pid, il: "Amasya", ilce: "Merkez", ada: "124", parsel: "12", alanM2: 1200, grupId: grp.grup.id })
  }).then((r) => r.json());
  assert.equal(fav.ok, true);

  const note = await fetch(`${baseUrl}/api/not`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parcelId: pid, notMetin: "Saha kontrolü tamam" })
  }).then((r) => r.json());
  assert.equal(note.item.not_metin, "Saha kontrolü tamam");

  const del = await fetch(`${baseUrl}/api/favori/${encodeURIComponent(pid)}`, { method: "DELETE" }).then((r) => r.json());
  assert.equal(del.deleted, 1);

  // Takip listesi round-trip
  const t1 = await fetch(`${baseUrl}/api/takip`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parcelId: pid, il: "Amasya", ilce: "Merkez", ada: "124", parsel: "12", forceAdd: true })
  }).then((r) => r.json());
  assert.equal(t1.active, true);

  const tRead = await fetch(`${baseUrl}/api/takip/okundu`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parcelId: pid })
  }).then((r) => r.json());
  assert.equal(tRead.okunmamis, 0);

  // Cleanup takip
  await fetch(`${baseUrl}/api/takip`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parcelId: pid })
  });
});
