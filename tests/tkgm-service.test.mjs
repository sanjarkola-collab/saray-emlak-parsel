import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { TKGMService } from "../server/modules/tkgm-service.mjs";
import { computeSunPosition, computeShadowPolygon } from "../js/lib/parcel-pro-tools.js";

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

test("TKGMService: multi-host failover to cbsservis v3, name resolution & batch inquiry", async () => {
  const seenUrls = [];
  const mockFetch = async (url) => {
    seenUrls.push(url);
    // Simulate primary host failing on ilListe so failover to cbsservis.tkgm.gov.tr kicks in
    if (url.startsWith("https://cbsapi.tkgm.gov.tr/megsiswebapi.v3.1/api/idariYapi/ilListe")) {
      return new Response("Service Unavailable", { status: 503 });
    }
    if (url.includes("/idariYapi/ilListe")) {
      return Response.json({
        features: [
          {
            type: "Feature",
            properties: { id: 27, text: "Amasya" },
            geometry: { type: "Polygon", coordinates: [[[35.5, 40.4], [36.2, 40.8], [35.5, 40.4]]] }
          },
          {
            type: "Feature",
            properties: { id: 6, text: "Ankara" },
            geometry: { type: "Polygon", coordinates: [[[32.5, 39.7], [33.1, 40.1], [32.5, 39.7]]] }
          }
        ]
      });
    }
    if (url.includes("/idariYapi/ilceListe/27")) {
      return Response.json({
        features: [{ type: "Feature", properties: { id: 153, text: "Göynücek" }, geometry: null }]
      });
    }
    if (url.includes("/idariYapi/mahalleListe/153")) {
      return Response.json({
        features: [{ type: "Feature", properties: { id: 48601, text: "Abacı Köyü" }, geometry: null }]
      });
    }
    if (url.includes("/parsel/48601/124/12")) {
      return Response.json({
        type: "Feature",
        properties: { ilAd: "Amasya", ilceAd: "Göynücek", mahalleAd: "Abacı Köyü", mahalleId: 48601, adaNo: "124", parselNo: "12", alan: "1500.00", nitelik: "Tarla" },
        geometry: { type: "Polygon", coordinates: [[[35.59, 40.40], [35.591, 40.40], [35.591, 40.401], [35.59, 40.40]]] }
      });
    }
    return new Response("Not Found", { status: 404 });
  };

  const svc = new TKGMService({ fetchImpl: mockFetch, diskCachePath: null });
  const provs = await svc.getProvinces();
  assert.equal(provs.length, 2);
  assert.equal(provs[0].ad, "Amasya");
  assert.ok(Array.isArray(provs[0].center) && provs[0].center.length === 2);
  assert.ok(seenUrls.some((u) => u.startsWith("https://cbsservis.tkgm.gov.tr/megsiswebapi.v3/api/")));

  const resolved = await svc.resolveAndQueryParcel({
    il: "Amasya",
    ilce: "Göynücek",
    mahalle: "Abacı",
    ada: "124",
    parsel: "12"
  });
  assert.equal(resolved.resolved.mahalleId, "48601");
  assert.equal(resolved.feature.properties.parselNo, "12");

  const batch = await svc.batchParcelInquiry([
    { il: "Amasya", ilce: "Göynücek", mahalle: "Abacı", ada: "124", parsel: "12" },
    { il: "Amasya", ilce: "Göynücek", mahalle: "Abacı", ada: "999", parsel: "999" }
  ]);
  assert.equal(batch.length, 2);
  assert.equal(batch[0].ok, true);
  assert.equal(batch[1].ok, false);
});

test("HTTP endpoints: /api/tkgm/sorgula-isim, /api/tkgm/toplu-sorgu & /api/hesapla/pro", async () => {
  // Validation checks (deterministic, zero network flake)
  const badSorgu = await fetch(`${baseUrl}/api/tkgm/sorgula-isim`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ il: "Amasya" })
  });
  assert.equal(badSorgu.status, 400);

  const badBatch = await fetch(`${baseUrl}/api/tkgm/toplu-sorgu`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: [] })
  });
  assert.equal(badBatch.status, 400);

  // 2026 LIHKAB calculator
  const lihkab = await fetch(`${baseUrl}/api/hesapla/pro`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tip: "lihkab", islem: "aplikasyon", alanM2: 1500 })
  }).then((r) => r.json());
  assert.equal(lihkab.ok, true);
  assert.ok(lihkab.toplamTl > 5000);

  // 2026 SGK construction calculator
  const sgk = await fetch(`${baseUrl}/api/hesapla/pro`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tip: "sgk_insaat", yapiSinifi: "3B", insaatM2: 400 })
  }).then((r) => r.json());
  assert.equal(sgk.ok, true);
  assert.ok(sgk.sgkPrimiTl > 100000);

  // Tiny House 5403 evaluator
  const th = await fetch(`${baseUrl}/api/hesapla/pro`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tip: "tiny_house", yapiTipi: "tekerlekli", alanM2: 5500, buyukOva: false, yolVar: true })
  }).then((r) => r.json());
  assert.equal(th.ok, true);
  assert.ok(th.skor >= 75);

  // Live TKGM cascade smoke check (non-failing if upstream is offline, strict if 200)
  const ilRes = await fetch(`${baseUrl}/api/tkgm/il`);
  if (ilRes.ok) {
    const ilJson = await ilRes.json();
    assert.ok(Array.isArray(ilJson.items) && ilJson.items.length >= 81);
    const amasya = ilJson.items.find((x) => x.ad === "Amasya");
    assert.ok(amasya && amasya.id);
    const ilceJson = await fetch(`${baseUrl}/api/tkgm/ilce/${encodeURIComponent(amasya.id)}`).then((r) => r.json());
    assert.ok(Array.isArray(ilceJson.items) && ilceJson.items.length >= 7);
  }
});

test("3D Sun/Shadow, Hafriyat, Kat Karsiligi, Dilekce & PWA manifest/sw", async () => {
  const sun = computeSunPosition(40.6539, 35.8331, 14, "yaz");
  assert.equal(sun.isDaylight, true);
  assert.ok(sun.altDeg > 40);

  const shadow = computeShadowPolygon(
    [[35.832, 40.653], [35.833, 40.653], [35.833, 40.654], [35.832, 40.654], [35.832, 40.653]],
    12.4,
    sun.altDeg,
    sun.azDeg
  );
  assert.ok(shadow.shadowLengthM > 0);
  assert.equal(shadow.geojson.features.length, 1);

  const haf = await fetch(`${baseUrl}/api/hesapla/pro`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tip: "hafriyat", alanM2: 1000, egimPct: 10, bodrumKat: 1 })
  }).then((r) => r.json());
  assert.equal(haf.ok, true);
  assert.ok(haf.kaziM3 > 0 && haf.toplamTl > 0);

  const kk = await fetch(`${baseUrl}/api/hesapla/pro`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tip: "kat_karsiligi", alanM2: 1200, kaks: 1.5, arsaSahibiPct: 42 })
  }).then((r) => r.json());
  assert.equal(kk.ok, true);
  assert.ok(kk.toplamDaire > 0 && kk.arsaSahibiDaire > 0);

  const dlk = await fetch(`${baseUrl}/api/belge/dilekce`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tur: "imar_capi", il: "Amasya", ilce: "Merkez", mahalle: "Hacı İlyas", ada: "124", parsel: "12", alanM2: 1420 })
  }).then((r) => r.json());
  assert.equal(dlk.ok, true);
  assert.ok(dlk.metin.includes("Saray Emlak Gayrimenkul") && dlk.metin.includes("0500073"));
  assert.ok(!/(?<!\d)[1-9]\d{10}(?!\d)/.test(dlk.metin));

  const mfRes = await fetch(`${baseUrl}/manifest.webmanifest`);
  assert.equal(mfRes.status, 200);
  const swRes = await fetch(`${baseUrl}/sw.js`);
  assert.equal(swRes.status, 200);
});
