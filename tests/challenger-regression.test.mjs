import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { parseCoord, parseParcel, parseParcelQuery } from "../js/lib/search-parse.js";
import { parseSpatialText, extractKmlFromKmzBuffer, MAX_SPATIAL_BYTES } from "../js/lib/spatial-kml.js";
import { issueTkgmCihazBilet } from "../server/modules/tkgm-live.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function buildSpoofedZip(entryName, compBuf, method, claimedUncompSize) {
  const nameBuf = Buffer.from(entryName, "utf8");
  const lfh = Buffer.alloc(30 + nameBuf.length);
  lfh.writeUInt32LE(0x04034b50, 0);
  lfh.writeUInt16LE(20, 4);
  lfh.writeUInt16LE(method, 8);
  lfh.writeUInt32LE(compBuf.length, 18);
  lfh.writeUInt32LE(claimedUncompSize, 22);
  lfh.writeUInt16LE(nameBuf.length, 26);
  nameBuf.copy(lfh, 30);

  const cdhOffset = lfh.length + compBuf.length;
  const cdh = Buffer.alloc(46 + nameBuf.length);
  cdh.writeUInt32LE(0x02014b50, 0);
  cdh.writeUInt16LE(20, 4);
  cdh.writeUInt16LE(20, 6);
  cdh.writeUInt16LE(method, 10);
  cdh.writeUInt32LE(compBuf.length, 20);
  cdh.writeUInt32LE(claimedUncompSize, 24);
  cdh.writeUInt16LE(nameBuf.length, 28);
  cdh.writeUInt32LE(0, 42);
  nameBuf.copy(cdh, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdh.length, 12);
  eocd.writeUInt32LE(cdhOffset, 16);

  return Buffer.concat([lfh, compBuf, cdh, eocd]);
}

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

test("Regression: swapped Amasya & Samsun coordinates auto-swap into Turkey bounds", () => {
  const amasyaSwapped = parseCoord("35.8331, 40.6539");
  assert.ok(amasyaSwapped);
  assert.equal(amasyaSwapped.swapped, true);
  assert.ok(Math.abs(amasyaSwapped.lat - 40.6539) < 1e-4);
  assert.ok(Math.abs(amasyaSwapped.lng - 35.8331) < 1e-4);

  const samsunSwapped = parseCoord("36.33, 41.2867");
  assert.ok(samsunSwapped);
  assert.equal(samsunSwapped.swapped, true);
  assert.ok(Math.abs(samsunSwapped.lat - 41.2867) < 1e-4);
  assert.ok(Math.abs(samsunSwapped.lng - 36.33) < 1e-4);

  // Out-of-TR/KKTC coordinate (London) must NOT auto-swap
  const london = parseCoord("51.5074, -0.1278");
  assert.ok(london);
  assert.ok(!london.swapped);
  assert.ok(Math.abs(london.lat - 51.5074) < 1e-4);
});

test("Regression: search-parse distinguishes street addresses from 310-7 parcels and rejects verbal parsel=0", () => {
  assert.equal(parseParcelQuery("Atatürk Cad. No: 12-4").kind, "text");
  assert.equal(parseParcelQuery("Cumhuriyet Sokak 12-4").kind, "text");
  assert.equal(parseParcelQuery("Hacı İlyas Mah. 12-B").kind, "text");
  assert.equal(parseParcel("Taşova on beş bölü sıfır"), null);

  const p = parseParcelQuery("Merzifon Bahçelievler 310-7");
  assert.equal(p.kind, "parcel");
  assert.equal(p.parcel.ada, 310);
  assert.equal(p.parcel.parsel, 7);
});

test("Regression: spatial-kml blocks spoofed-header ZIP bombs > 25MB and escapes CDATA/ExtendedData XSS", async () => {
  const bombPayload = Buffer.alloc(26 * 1024 * 1024, 0x20);
  const bombDeflated = zlib.deflateRawSync(bombPayload);
  const bombZip = buildSpoofedZip("doc.kml", bombDeflated, 8, 100);
  await assert.rejects(() => extractKmlFromKmzBuffer(bombZip), /25 MB/);

  const xssKml = `<?xml version="1.0" encoding="UTF-8"?>
  <kml xmlns="http://www.opengis.net/kml/2.2">
    <Document><Placemark>
      <name><![CDATA[<script>alert(1)</script><img src=x onerror=alert(2)>]]></name>
      <ExtendedData>
        <Data name="a&quot; onclick=&quot;alert(3)"><value><![CDATA[<svg onload=alert(4)>]]></value></Data>
      </ExtendedData>
      <Point><coordinates>35.8331,40.6539,412</coordinates></Point>
    </Placemark></Document>
  </kml>`;
  const parsed = parseSpatialText(xssKml, "kml");
  assert.equal(parsed.features[0].geometry.coordinates.length, 2);
  const propsJson = JSON.stringify(parsed.features[0].properties);
  assert.ok(!propsJson.includes("<script>") && !propsJson.includes("<img") && !propsJson.includes("<svg"));
  assert.ok(!/"\s*onclick=/i.test(propsJson));
  assert.throws(() => parseSpatialText("<kml>" + " ".repeat(MAX_SPATIAL_BYTES + 10) + "</kml>", "kml"));
});

test("Regression: TKGM bilet allowlist, single-use enforcement, route ordering, and traversal blocks", async () => {
  assert.throws(() => issueTkgmCihazBilet({ url: "https://evil.example.com/" }));
  assert.throws(() => issueTkgmCihazBilet({ url: "https://cbsapi.tkgm.gov.tr.evil.com/" }));

  const port = await getFreePort();
  const base = `http://127.0.0.1:${port}`;
  const srv = spawn(process.execPath, [path.join(ROOT, "server", "gemini-server.mjs")], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"]
  });

  try {
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`${base}/api/oturum`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }

    assert.equal((await fetch(`${base}/api/parsel/ara?q=Amasya`)).status, 200);
    assert.equal((await fetch(`${base}/api/parsel/nonexistent-id`)).status, 404);

    for (const p of ["/../../.env", "/.env", "/server/gemini-server.mjs", "/data/saray_emlak.db", "/package.json"]) {
      const r = await fetch(`${base}${p}`);
      assert.ok(r.status === 403 || r.status === 404, `Expected 403/404 for ${p}, got ${r.status}`);
    }

    const ticket = await (await fetch(`${base}/api/tkgm/nokta/40.6539/35.8331?cihaz=1`)).json();
    const bilet = ticket.cihazaSor.bilet;
    const payload = JSON.stringify({
      type: "Feature",
      properties: { ilAd: "Amasya", ilceAd: "Merkez", mahalleAd: "Hacı İlyas", mahalleId: "1", adaNo: "124", parselNo: "12", alan: "1420" },
      geometry: { type: "Polygon", coordinates: [[[35.8327, 40.6542], [35.8335, 40.6543], [35.8336, 40.6536], [35.8327, 40.6542]]] }
    });
    const first = await fetch(`${base}/api/tkgm/nokta/40.6539/35.8331`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bilet, durum: 200, metin: payload })
    });
    assert.equal(first.status, 200);

    const reuse = await fetch(`${base}/api/tkgm/nokta/40.6539/35.8331`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bilet, durum: 200, metin: payload })
    });
    assert.equal(reuse.status, 400);
  } finally {
    srv.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 300));
    if (!srv.killed) try { srv.kill("SIGKILL"); } catch {}
  }
});

test("Regression: case-insensitive static blocklist on Windows blocks /Package.json, /readme.md, /antigravity_gemini_prompt.txt", async () => {
  const port = await getFreePort();
  const base = `http://127.0.0.1:${port}`;
  const srv = spawn(process.execPath, [path.join(ROOT, "server", "gemini-server.mjs")], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"]
  });

  try {
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`${base}/api/oturum`, { signal: AbortSignal.timeout(1000) });
        if (r.ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }

    for (const p of ["/Package.json", "/readme.md", "/antigravity_gemini_prompt.txt", "/Server/gemini-server.mjs", "/Data/saray_emlak.db"]) {
      const r = await fetch(`${base}${p}`);
      assert.ok(r.status === 403 || r.status === 404, `Expected 403/404 for ${p}, got ${r.status}`);
    }
  } finally {
    srv.kill("SIGTERM");
    await new Promise((r) => setTimeout(r, 300));
    if (!srv.killed) try { srv.kill("SIGKILL"); } catch {}
  }
});

test("Regression: simultaneous dual server startup handles SQLite initialization without database is locked", async () => {
  const [p1, p2] = await Promise.all([getFreePort(), getFreePort()]);
  const spawnSrv = (port) => {
    const child = spawn(process.execPath, [path.join(ROOT, "server", "gemini-server.mjs")], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stderr = "";
    let exited = false;
    child.stderr.on("data", (d) => { stderr += d.toString(); });
    child.once("exit", (c) => { exited = true; stderr += `\nexit=${c}`; });
    const ready = (async () => {
      for (let i = 0; i < 40; i++) {
        if (exited) throw new Error(`Server on ${port} exited early: ${stderr}`);
        try {
          const r = await fetch(`http://127.0.0.1:${port}/api/oturum`, { signal: AbortSignal.timeout(1000) });
          if (r.ok) return true;
        } catch {}
        await new Promise((r) => setTimeout(r, 150));
      }
      throw new Error(`Timed out waiting for ${port}: ${stderr}`);
    })();
    return { child, ready };
  };

  const s1 = spawnSrv(p1);
  const s2 = spawnSrv(p2);
  try {
    await Promise.all([s1.ready, s2.ready]);
  } finally {
    for (const child of [s1.child, s2.child]) {
      child.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 250));
      if (!child.killed) try { child.kill("SIGKILL"); } catch {}
    }
  }
});
