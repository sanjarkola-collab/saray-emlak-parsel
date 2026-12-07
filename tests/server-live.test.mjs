import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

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
  let stderr = "";
  child.stderr?.on("data", (d) => {
    stderr += d.toString();
  });
  child.once("exit", (code) => {
    exited = true;
    if (code !== null && code !== 0) {
      stderr += `\nExited with code ${code}`;
    }
  });

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (exited) {
      throw new Error(`Server exited early before listening: ${stderr}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/oturum`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return;
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for server at ${baseUrl}. stderr: ${stderr}`);
}

async function fetchJson(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    signal: options.signal || AbortSignal.timeout(25000)
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-json response
  }
  return { status: res.status, ok: res.ok, json, text };
}

let serverProc = null;
let BASE_URL = "";

before(async () => {
  const port = await getFreePort();
  BASE_URL = `http://127.0.0.1:${port}`;
  serverProc = spawn(process.execPath, [path.join(ROOT, "server", "gemini-server.mjs")], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"]
  });
  await waitForServer(BASE_URL, serverProc);
});

after(async () => {
  if (!serverProc || serverProc.killed) return;
  serverProc.kill("SIGTERM");
  await new Promise((resolve) => {
    const t = setTimeout(() => {
      try {
        serverProc.kill("SIGKILL");
      } catch {
        // ignore
      }
      resolve();
    }, 3000);
    serverProc.once("exit", () => {
      clearTimeout(t);
      resolve();
    });
  });
});

test("GET /api/oturum returns Saray Emlak corporate metadata without TCKN/VKN", async () => {
  const { status, json, text } = await fetchJson(`${BASE_URL}/api/oturum`);
  assert.equal(status, 200);
  assert.equal(json.marka, "Saray Emlak Gayrimenkul");
  assert.equal(json.yetkiBelgeNo, "0500073");
  assert.equal(json.vergiDairesi, "Amasya Vergi Dairesi");
  assert.equal(json.ofisTel, "(358) 212 25 05");
  assert.ok(!/(?<!\d)[1-9]\d{10}(?!\d)/.test(text));
  assert.ok(!/\bVKN\b|TC\s*Kimlik/i.test(text));
});

test("Search & TKGM hybrid routes: /api/parsel/ara, /api/ara, /api/tkgm/il, /api/tkgm/nokta/:lat/:lng?cihaz=1", async () => {
  const parselAra = await fetchJson(`${BASE_URL}/api/parsel/ara?q=${encodeURIComponent("Amasya Merkez 124/12")}`);
  assert.equal(parselAra.status, 200);
  const strAra = JSON.stringify(parselAra.json);
  assert.ok(strAra.includes("124") && strAra.includes("12"), "Expected /api/parsel/ara to resolve Amasya Merkez 124/12");

  const auto = await fetchJson(`${BASE_URL}/api/ara?q=${encodeURIComponent("Hacı İlyas")}&r=TR&near=35.8331,40.6539`);
  assert.equal(auto.status, 200);
  assert.ok(Array.isArray(auto.json.items) && auto.json.items.length > 0, "Expected /api/ara to return non-empty items");

  const tkgmIl = await fetchJson(`${BASE_URL}/api/tkgm/il`);
  assert.equal(tkgmIl.status, 200);
  const ilList = tkgmIl.json.items || tkgmIl.json.iller;
  assert.ok(Array.isArray(ilList) && ilList.length > 0, "Expected /api/tkgm/il list");

  const nokta = await fetchJson(`${BASE_URL}/api/tkgm/nokta/40.6539/35.8331?cihaz=1`);
  assert.equal(nokta.status, 200);
  assert.ok(nokta.json, "Expected /api/tkgm/nokta response");
  if (nokta.json.cihazaSor) {
    assert.ok(String(nokta.json.cihazaSor.url).startsWith("https://cbsapi.tkgm.gov.tr/"));
    assert.ok(nokta.json.cihazaSor.bilet);
    assert.ok(Number.isFinite(Number(nokta.json.cihazaSor.bekleme)));
  } else {
    assert.ok(nokta.json.parcel || nokta.json.ada || nokta.json.geometry);
  }
});

test("MEYDİP, OSB, 9 risk overlays, and İhale routes return valid GeoJSON/data", async () => {
  const meydip = await fetchJson(`${BASE_URL}/api/katmanlar/meydip`);
  assert.equal(meydip.status, 200);
  assert.ok(meydip.json.osb && meydip.json.eb && meydip.json.tgb && meydip.json.tesvik, "Expected MEYDİP collections");
  assert.equal(meydip.json.osb.type, "FeatureCollection");

  const osb = await fetchJson(`${BASE_URL}/api/osb?q=Amasya&bosOnly=0`);
  assert.equal(osb.status, 200);
  const osbText = JSON.stringify(osb.json);
  assert.ok(osbText.includes("Amasya"), "Expected Amasya OSB result");

  const cevreLayers = await fetchJson(`${BASE_URL}/api/katmanlar/cevre`);
  assert.equal(cevreLayers.status, 200);
  const cevreStr = JSON.stringify(cevreLayers.json);
  for (const key of ["taskin", "heyelan", "deprem", "zemin", "ortu", "yapi", "ruzgar", "ilgi", "trafo"]) {
    assert.ok(cevreStr.includes(key), `Missing risk overlay "${key}" in /api/katmanlar/cevre`);
  }

  const ihaleMap = await fetchJson(`${BASE_URL}/api/ihaleler/harita`);
  assert.equal(ihaleMap.status, 200);
  assert.equal(ihaleMap.json.type, "FeatureCollection");
  assert.ok(Array.isArray(ihaleMap.json.features) && ihaleMap.json.features.length > 0);
  for (const f of ihaleMap.json.features) {
    assert.equal(f.geometry?.type, "Point");
    assert.ok(Number.isFinite(f.geometry.coordinates[0]) && Number.isFinite(f.geometry.coordinates[1]));
  }

  const ihaleMatch = await fetchJson(`${BASE_URL}/api/ihaleler/eslesme?il=Amasya&ilce=Merkez&ada=124&parsel=12&lng=35.8331&lat=40.6539`);
  assert.equal(ihaleMatch.status, 200);
  assert.ok(ihaleMatch.json);
});

test("Parcel enrichment endpoints: /api/parsel/rapor, /api/parsel/profil, /api/deprem, /api/cevre, /api/iklim, /api/ges, /api/piyasa, /api/arazi/profil, /api/px-asistan/sor", async () => {
  const sampleGeom = {
    type: "Polygon",
    coordinates: [[
      [35.8327, 40.6542],
      [35.8335, 40.6543],
      [35.8336, 40.6536],
      [35.8328, 40.6535],
      [35.8327, 40.6542]
    ]]
  };

  const rapor = await fetchJson(`${BASE_URL}/api/parsel/rapor`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      parcel: { id: "amasya-merkez-124-12", il: "Amasya", ilce: "Merkez", mahalle: "Hacı İlyas", ada: "124", parsel: "12", alanM2: 1420 },
      geometry: sampleGeom,
      center: [35.8331, 40.6539]
    })
  });
  assert.equal(rapor.status, 200);
  assert.ok(Number.isFinite(rapor.json.alanM2 ?? rapor.json.geomAreaM2));
  assert.ok(Array.isArray(rapor.json.edgeLengthsM) && rapor.json.edgeLengthsM.length >= 4);
  assert.ok(Number.isFinite(rapor.json.perimeterM));
  assert.ok(rapor.json.yakin);

  const profil = await fetchJson(`${BASE_URL}/api/parsel/profil`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      parcel: { id: "amasya-merkez-124-12", il: "Amasya", ilce: "Merkez", mahalle: "Hacı İlyas", alanM2: 1420 },
      geometry: sampleGeom,
      center: [35.8331, 40.6539],
      bolumler: ["afet", "altyapi", "arazi", "buyume"]
    })
  });
  assert.equal(profil.status, 200);
  assert.ok(profil.json.sections?.arazi?.terrain, "Expected terrain in /api/parsel/profil");
  assert.ok(profil.json.sections.afet && profil.json.sections.altyapi && profil.json.sections.buyume);

  const arazi = await fetchJson(`${BASE_URL}/api/arazi/profil?lng=35.8331&lat=40.6539`);
  assert.equal(arazi.status, 200);
  const terrain = arazi.json.terrain || arazi.json;
  assert.ok(terrain.elev && terrain.slope && terrain.aspect && terrain.profile);

  const deprem = await fetchJson(`${BASE_URL}/api/deprem?lng=35.8331&lat=40.6539`);
  assert.equal(deprem.status, 200);
  assert.ok(deprem.json);

  const cevre = await fetchJson(`${BASE_URL}/api/cevre?lng=35.8331&lat=40.6539`);
  assert.equal(cevre.status, 200);
  assert.ok(Number.isFinite(cevre.json.yasamPuani));
  assert.ok(cevre.json.yasamPuani >= 0 && cevre.json.yasamPuani <= 100);

  const iklim = await fetchJson(`${BASE_URL}/api/iklim?lng=35.8331&lat=40.6539`);
  assert.equal(iklim.status, 200);

  const ges = await fetchJson(`${BASE_URL}/api/ges?lng=35.8331&lat=40.6539`);
  assert.equal(ges.status, 200);
  assert.ok(Number.isFinite(ges.json.gesKwhKwp) && ges.json.gesKwhKwp > 500);

  const piyasa = await fetchJson(`${BASE_URL}/api/piyasa?il=Amasya&ilce=Merkez&mahalle=${encodeURIComponent("Hacı İlyas")}&tur=arsa&lng=35.8331&lat=40.6539`);
  assert.equal(piyasa.status, 200);
  assert.ok(Number.isFinite(piyasa.json.p25) && Number.isFinite(piyasa.json.p50) && Number.isFinite(piyasa.json.p75));

  const asistan = await fetchJson(`${BASE_URL}/api/px-asistan/sor`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      soru: "Bu parselde TAKS 0.35 ve KAKS 1.40 ile kaç m2 inşaat yapılabilir?",
      parcel: { il: "Amasya", ilce: "Merkez", mahalle: "Hacı İlyas", ada: "124", parsel: "12", alanM2: 1420, taks: 0.35, kaks: 1.4 },
      purposeMode: "Yatırım"
    })
  });
  assert.equal(asistan.status, 200);
  assert.ok(typeof asistan.json.yanit === "string" && asistan.json.yanit.length > 20);
  assert.ok(Array.isArray(asistan.json.dugmeler));
});

test("GET /api/web-tools/sorgula returns live data from open-meteo, nominatim, duckduckgo, and tr.wikipedia", { timeout: 30000 }, async () => {
  const url = `${BASE_URL}/api/web-tools/sorgula?lat=40.6539&lon=35.8331&il=Amasya&ilce=Merkez&mahalle=${encodeURIComponent("Hacı İlyas")}`;
  const { status, json } = await fetchJson(url, { signal: AbortSignal.timeout(25000) });
  assert.equal(status, 200);
  assert.ok(json && typeof json === "object");

  const tools = json.tools || json.sources || json;
  const openMeteo = tools.openMeteo || tools["open-meteo"] || tools.elevation;
  const nominatim = tools.reverseGeocode || tools.nominatim;
  const duckduckgo = tools.duckduckgo || tools.duckDuckGo;
  const wikipedia = tools.trWikipedia || tools.wikipedia || tools["tr.wikipedia"];

  assert.ok(openMeteo && !openMeteo.error, `Expected valid Open-Meteo elevation response: ${JSON.stringify(openMeteo)}`);
  assert.ok(Number.isFinite(openMeteo.elevation ?? openMeteo.rakimM ?? openMeteo.elevationM ?? openMeteo.elevations?.[0]), "Expected numeric elevation from Open-Meteo");

  assert.ok(nominatim && !nominatim.error, `Expected valid Nominatim response: ${JSON.stringify(nominatim)}`);
  assert.ok(nominatim.displayName || nominatim.display_name || nominatim.address, "Expected address/display_name from Nominatim");

  assert.ok(duckduckgo && !duckduckgo.error, `Expected valid DuckDuckGo response: ${JSON.stringify(duckduckgo)}`);
  assert.ok(duckduckgo.heading || duckduckgo.Heading || duckduckgo.abstractText || duckduckgo.abstract || duckduckgo.AbstractText || (Array.isArray(duckduckgo.relatedTopics || duckduckgo.RelatedTopics) && (duckduckgo.relatedTopics || duckduckgo.RelatedTopics).length > 0), "Expected valid content from DuckDuckGo");

  assert.ok(wikipedia && !wikipedia.error, `Expected valid TR Wikipedia response: ${JSON.stringify(wikipedia)}`);
  assert.ok(wikipedia.title && (wikipedia.extract || wikipedia.description), "Expected title and summary extract from TR Wikipedia");
});

test("POST /api/analiz/coklu-ajan produces 4-agent report with Saray Emlak metadata and zero TCKN/VKN", { timeout: 75000 }, async () => {
  const { status, json, text } = await fetchJson(`${BASE_URL}/api/analiz/coklu-ajan`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      parcelId: "amasya-merkez-124-12",
      parcel: {
        id: "amasya-merkez-124-12",
        il: "Amasya",
        ilce: "Merkez",
        mahalle: "Hacı İlyas",
        ada: "124",
        parsel: "12",
        alanM2: 1420,
        nitelik: "Konut İmarlı Arsa",
        imarDurumu: "Ayrık Nizam 4 Kat (A-4)",
        taks: 0.35,
        kaks: 1.4,
        hmax: 12.5,
        center: [35.8331, 40.6539]
      },
      purposeMode: "Yatırım"
    }),
    signal: AbortSignal.timeout(70000)
  });

  assert.equal(status, 200);
  assert.ok(json && typeof json === "object");

  const agents = json.ajanlar || json.agents;
  assert.ok(Array.isArray(agents) && agents.length === 4, `Expected 4 agents in multi-agent report, got ${agents?.length}`);
  const agentIds = agents.map((a) => a.id).join(",");
  for (const id of ["kadastro-topo", "bolge-risk", "piyasa-degerleme", "sentez-rapor"]) {
    assert.ok(agentIds.includes(id), `Missing agent "${id}" in multi-agent report`);
  }
  for (const a of agents) {
    assert.ok(typeof a.summary === "string" && a.summary.length > 10, `Agent ${a.id} summary missing`);
    assert.ok(["ok", "fallback"].includes(a.status), `Agent ${a.id} invalid status: ${a.status}`);
  }

  const reportText = json.rapor || json.report || text;
  assert.ok(typeof reportText === "string" && reportText.length > 100, "Expected complete synthesized report text");

  for (const brand of [
    "Saray Emlak Gayrimenkul",
    "0500073",
    "Amasya Vergi Dairesi",
    "(358) 212 25 05",
    "Zeki YILDIZELİ",
    "Kağan Sencer KÖKSAL"
  ]) {
    assert.ok(text.includes(brand), `Multi-agent report missing Saray Emlak brand metadata: ${brand}`);
  }

  assert.ok(!/(?<!\d)[1-9]\d{10}(?!\d)/.test(text), "Multi-agent report must not contain 11-digit TCKN");
  assert.ok(!/\bVKN\b|TC\s*Kimlik|TCKN/i.test(text), "Multi-agent report must not contain VKN or TCKN");
});
