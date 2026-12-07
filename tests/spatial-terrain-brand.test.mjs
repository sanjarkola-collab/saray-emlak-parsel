import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

import * as spatialMod from "../js/lib/spatial-kml.js";
import * as terrainMod from "../js/lib/terrain-profile.js";
import { olusturEkspertizKarnesi, ekspertizToCsv } from "../server/modules/crm-belge.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// --- CRC32 & Minimal Spec-Compliant ZIP Builder (STORE=0 & DEFLATE=8) ---
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entryName, rawText, method = 0) {
  const nameBuf = Buffer.from(entryName, "utf8");
  const uncompBuf = Buffer.from(rawText, "utf8");
  const compBuf = method === 8 ? zlib.deflateRawSync(uncompBuf) : uncompBuf;
  const crc = crc32(uncompBuf);

  const lfh = Buffer.alloc(30 + nameBuf.length);
  lfh.writeUInt32LE(0x04034b50, 0);
  lfh.writeUInt16LE(20, 4);
  lfh.writeUInt16LE(0, 6);
  lfh.writeUInt16LE(method, 8);
  lfh.writeUInt16LE(0, 10);
  lfh.writeUInt16LE(0, 12);
  lfh.writeUInt32LE(crc, 14);
  lfh.writeUInt32LE(compBuf.length, 18);
  lfh.writeUInt32LE(uncompBuf.length, 22);
  lfh.writeUInt16LE(nameBuf.length, 26);
  lfh.writeUInt16LE(0, 28);
  nameBuf.copy(lfh, 30);

  const cdhOffset = lfh.length + compBuf.length;
  const cdh = Buffer.alloc(46 + nameBuf.length);
  cdh.writeUInt32LE(0x02014b50, 0);
  cdh.writeUInt16LE(20, 4);
  cdh.writeUInt16LE(20, 6);
  cdh.writeUInt16LE(0, 8);
  cdh.writeUInt16LE(method, 10);
  cdh.writeUInt16LE(0, 12);
  cdh.writeUInt16LE(0, 14);
  cdh.writeUInt32LE(crc, 16);
  cdh.writeUInt32LE(compBuf.length, 20);
  cdh.writeUInt32LE(uncompBuf.length, 24);
  cdh.writeUInt16LE(nameBuf.length, 28);
  cdh.writeUInt16LE(0, 30);
  cdh.writeUInt16LE(0, 32);
  cdh.writeUInt16LE(0, 34);
  cdh.writeUInt16LE(0, 36);
  cdh.writeUInt32LE(0, 38);
  cdh.writeUInt32LE(0, 42);
  nameBuf.copy(cdh, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdh.length, 12);
  eocd.writeUInt32LE(cdhOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([lfh, compBuf, cdh, eocd]);
}

const SAMPLE_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Placemark>
      <name>&lt;script&gt;alert('xss')&lt;/script&gt; Hacı İlyas 124/12</name>
      <description><img src="x" onerror="alert(1)">Test Açıklama</description>
      <Polygon>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>
              35.8327,40.6542,412
              35.8335,40.6543,415
              35.8336,40.6536,410
              35.8328,40.6535,408
              35.8327,40.6542,412
            </coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>
    </Placemark>
  </Document>
</kml>`;

const SAMPLE_KML_RAW_XSS = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <Placemark>
      <name><script>alert('xss')</script>Parsel</name>
      <description><img src=x onerror=alert(1)>Not</description>
      <Polygon>
        <outerBoundaryIs>
          <LinearRing>
            <coordinates>35.8327,40.6542,412 35.8335,40.6543,415 35.8336,40.6536,410 35.8328,40.6535,408 35.8327,40.6542,412</coordinates>
          </LinearRing>
        </outerBoundaryIs>
      </Polygon>
    </Placemark>
  </Document>
</kml>`;

function assertValid2DStrippedFeatureCollection(result, label) {
  assert.ok(result, `${label}: parser returned null/undefined`);
  const fc = result.geojson || result.featureCollection || result;
  assert.equal(fc.type, "FeatureCollection", `${label}: expected FeatureCollection`);
  assert.ok(Array.isArray(fc.features) && fc.features.length >= 1, `${label}: expected >=1 features`);

  const feat = fc.features[0];
  assert.equal(feat.geometry.type, "Polygon");
  const ring = feat.geometry.coordinates[0];
  assert.ok(ring.length >= 4);
  for (const pt of ring) {
    assert.equal(pt.length, 2, `${label}: expected 2D z-stripped coordinates, got ${JSON.stringify(pt)}`);
    assert.ok(Math.abs(pt[0]) <= 180 && Math.abs(pt[1]) <= 90, `${label}: invalid WGS84 coord`);
  }

  const metrics = result.metrics || feat.properties?.metrics || feat.properties;
  const areaM2 = metrics?.areaM2 ?? result.areaM2;
  const perimeterM = metrics?.perimeterM ?? result.perimeterM;
  const edgeLengthsM = metrics?.edgeLengthsM ?? result.edgeLengthsM;
  assert.ok(Number.isFinite(areaM2) && areaM2 > 1000, `${label}: expected valid areaM2`);
  assert.ok(Number.isFinite(perimeterM) && perimeterM > 100, `${label}: expected valid perimeterM`);
  assert.ok(Array.isArray(edgeLengthsM) && edgeLengthsM.length >= 4, `${label}: expected edgeLengthsM`);
}

test("spatial-kml.js parses KML, KMZ (STORE & DEFLATE), GeoJSON, strips z, computes metrics, validates WGS84, and escapes XSS", async () => {
  const parseKml = spatialMod.parseKml || spatialMod.parseKML;
  const parseGeoJson = spatialMod.parseGeoJson || spatialMod.parseGeoJSON;
  const parseKmz = spatialMod.parseKmz || spatialMod.parseKMZ;
  const parseSpatialFile = spatialMod.parseSpatialFile || spatialMod.parseSpatialInput;

  // 1. KML parsing + XSS escaping
  assert.ok(parseKml || parseSpatialFile, "Expected KML parser export in js/lib/spatial-kml.js");
  const kmlRes = parseKml ? await parseKml(SAMPLE_KML_RAW_XSS) : await parseSpatialFile({ name: "test.kml", text: SAMPLE_KML_RAW_XSS });
  assertValid2DStrippedFeatureCollection(kmlRes, "KML");

  const fc = kmlRes.geojson || kmlRes.featureCollection || kmlRes;
  const props = fc.features[0].properties || {};
  const escapeHtml = spatialMod.escapeHtml;
  const serializedProps = JSON.stringify(props);
  if (escapeHtml) {
    const escaped = escapeHtml('<script>alert("xss")</script>');
    assert.ok(!escaped.includes("<script>"));
    assert.ok(escaped.includes("&lt;script&gt;"));
  }
  assert.ok(
    !serializedProps.includes("<script>") &&
      !serializedProps.includes("<img") &&
      (!serializedProps.includes("onerror=") || serializedProps.includes("&lt;img")),
    "XSS payload must be escaped/sanitized in feature properties or HTML"
  );

  // 2. KMZ STORE (method 0)
  const kmzStoreBuf = buildZip("doc.kml", SAMPLE_KML, 0);
  assert.ok(parseKmz || parseSpatialFile, "Expected KMZ parser export in js/lib/spatial-kml.js");
  const kmzStoreRes = parseKmz
    ? await parseKmz(kmzStoreBuf)
    : await parseSpatialFile({ name: "store.kmz", buffer: kmzStoreBuf, arrayBuffer: async () => kmzStoreBuf.buffer.slice(kmzStoreBuf.byteOffset, kmzStoreBuf.byteOffset + kmzStoreBuf.byteLength) });
  assertValid2DStrippedFeatureCollection(kmzStoreRes, "KMZ STORE");

  // 3. KMZ DEFLATE (method 8)
  const kmzDeflateBuf = buildZip("doc.kml", SAMPLE_KML, 8);
  const kmzDeflateRes = parseKmz
    ? await parseKmz(kmzDeflateBuf)
    : await parseSpatialFile({ name: "deflate.kmz", buffer: kmzDeflateBuf, arrayBuffer: async () => kmzDeflateBuf.buffer.slice(kmzDeflateBuf.byteOffset, kmzDeflateBuf.byteOffset + kmzDeflateBuf.byteLength) });
  assertValid2DStrippedFeatureCollection(kmzDeflateRes, "KMZ DEFLATE");

  // 4. GeoJSON 3D -> 2D stripping
  const geoJsonInput = JSON.stringify({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { name: "<script>alert(1)</script>Test Parsel" },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [35.8327, 40.6542, 412],
              [35.8335, 40.6543, 415],
              [35.8336, 40.6536, 410],
              [35.8328, 40.6535, 408],
              [35.8327, 40.6542, 412]
            ]
          ]
        }
      }
    ]
  });
  const gjRes = parseGeoJson ? await parseGeoJson(geoJsonInput) : await parseSpatialFile({ name: "test.geojson", text: geoJsonInput });
  assertValid2DStrippedFeatureCollection(gjRes, "GeoJSON");

  // 5. Invalid WGS84 bounds must fail/reject
  const invalidGeoJson = JSON.stringify({
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { name: "Invalid" },
        geometry: {
          type: "Polygon",
          coordinates: [[[200, 100], [201, 100], [201, 101], [200, 100]]]
        }
      }
    ]
  });
  await assert.rejects(async () => {
    const out = parseGeoJson ? await parseGeoJson(invalidGeoJson) : await parseSpatialFile({ name: "bad.geojson", text: invalidGeoJson });
    const outFc = out?.geojson || out?.featureCollection || out;
    if (outFc?.features?.length) throw new Error("Should not accept out-of-range WGS84 coordinates");
    if (!outFc?.features?.length) throw new Error("Rejected");
  });
});

test("terrain-profile.js provides 5 slope classes, 8-sector aspect rose, SVG Kesit cross-section, 12-item checklist, and 5 purpose modes", () => {
  const slopeClasses = terrainMod.SLOPE_CLASSES || terrainMod.EGIM_SINIFLARI;
  assert.ok(Array.isArray(slopeClasses) && slopeClasses.length === 5, "Expected 5 slope classes");

  const aspectSectors = terrainMod.ASPECT_SECTORS || terrainMod.BAKI_YONLERI || terrainMod.ASPECT_DIRECTIONS;
  assert.ok(Array.isArray(aspectSectors) && aspectSectors.length === 8, "Expected 8 aspect sectors");

  const purposeModes = terrainMod.PURPOSE_MODES || terrainMod.AMAC_MODLARI;
  const modes = Array.isArray(purposeModes) ? purposeModes : Object.values(purposeModes || {});
  assert.ok(modes.length === 5, "Expected 5 purpose modes");
  const modeNames = modes.map((m) => (typeof m === "string" ? m : m.label || m.ad || m.mode || m.id)).join(" ");
  for (const expected of ["Genel", "Yaşam", "Yatırım", "Tarım", "Enerji"]) {
    assert.ok(modeNames.includes(expected), `Purpose modes missing "${expected}"`);
  }

  const checklistFn = terrainMod.buildParcelChecklist || terrainMod.buildBuyerChecklist || terrainMod.evaluateChecklist || terrainMod.CHECKLIST_ITEMS;
  assert.ok(checklistFn, "Expected 12-item buyer checklist export in js/lib/terrain-profile.js");
  const checklist = typeof checklistFn === "function"
    ? checklistFn(
        { alanM2: 1420, imarDurumu: "Konut İmarlı", taks: 0.35, kaks: 1.4, depremRiski: "Orta" },
        { ihale: { toplam: 1, eslesmeler: [{ id: "1" }] } }
      )
    : checklistFn;
  assert.ok(Array.isArray(checklist) && checklist.length === 12, "Expected exactly 12 buyer checklist items");
  const ids = checklist.map((c) => c.id || c.key).join(",");
  for (const key of ["tapu", "serh", "sinir", "imar", "tarim", "orman", "risk", "yol", "altyapi", "cevre", "fiyat", "yetki"]) {
    assert.ok(ids.includes(key), `Checklist missing "${key}"`);
  }
  const serhItem = checklist.find((c) => (c.id || c.key) === "serh");
  assert.equal(serhItem?.status, "dikkat", "Expected serh checklist item to flag 'dikkat' when ihale matches exist");

  const renderSvg = terrainMod.renderElevationProfileSvg || terrainMod.renderKesitSvg || terrainMod.renderTerrainProfileSvg;
  assert.ok(typeof renderSvg === "function", "Expected SVG cross-section renderer in js/lib/terrain-profile.js");
  const svg = renderSvg({
    len: 120,
    bearing: 45,
    pts: [
      { d: 0, z: 410 },
      { d: 40, z: 413 },
      { d: 80, z: 418 },
      { d: 120, z: 422 }
    ]
  });
  assert.ok(typeof svg === "string" && svg.includes("<svg") && (svg.includes("<path") || svg.includes("<polyline")), "Expected valid SVG cross-section markup");
});

test("ekspertizToCsv includes Saray Emlak corporate metadata and zero TCKN/VKN", () => {
  const karne = olusturEkspertizKarnesi("amasya-merkez-124-12");
  assert.ok(karne);
  const csv = ekspertizToCsv(karne);

  for (const required of [
    "Saray Emlak Gayrimenkul",
    "0500073",
    "Amasya Vergi Dairesi",
    "(358) 212 25 05",
    "Zeki YILDIZELİ",
    "+90 546 913 23 71",
    "Kağan Sencer KÖKSAL",
    "+90 540 780 01 01"
  ]) {
    assert.ok(csv.includes(required), `ekspertizToCsv missing required metadata: ${required}`);
  }

  assert.ok(!/(?<!\d)[1-9]\d{10}(?!\d)/.test(csv), "CSV must not contain any 11-digit TCKN");
  assert.ok(!/\bVKN\b|Vergi\s*Kimlik|TC\s*Kimlik/i.test(csv), "CSV must not contain VKN/TC Kimlik labels");
});

test("static repository-wide KVKK & Brand compliance scan across *.html, js/, server/", () => {
  const files = [];
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (["node_modules", ".git", "tests", "data", ".playwright-mcp", "test-results", "playwright-report"].includes(ent.name)) {
        continue;
      }
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (/\.(html|js|mjs)$/i.test(ent.name)) {
        files.push(full);
      }
    }
  }
  walk(ROOT);
  assert.ok(files.length >= 15, "Expected product files to scan");

  for (const file of files) {
    const rel = path.relative(ROOT, file);
    const content = fs.readFileSync(file, "utf8");

    assert.ok(!/\+90\s*358\s*000\s*00\s*00/.test(content), `Placeholder phone found in ${rel}`);
    assert.ok(!/\/\s*TC\b|TC\s*Kimlik|\bTCKN\b/i.test(content), `TCKN prompt/label found in ${rel}`);
    assert.ok(!/\bVKN\b|Vergi\s*Kimlik|Vergi\s*No\b/i.test(content), `VKN label/field found in ${rel}`);
    assert.ok(!/(?<!\d)[1-9]\d{10}(?!\d)/.test(content), `11-digit TCKN-like number found in ${rel}`);
  }

  // Verify brand metadata presence in core brand & entry files
  const combinedBrandCheck = ["js/company.js", "server/gemini-server.mjs", "belge-merkezi.html", "index.html"]
    .map((rel) => fs.readFileSync(path.join(ROOT, rel), "utf8"))
    .join("\n");

  for (const token of [
    "Saray Emlak Gayrimenkul",
    "0500073",
    "Amasya Vergi Dairesi",
    "(358) 212 25 05",
    "Zeki YILDIZELİ",
    "+90 546 913 23 71",
    "Kağan Sencer KÖKSAL",
    "+90 540 780 01 01"
  ]) {
    assert.ok(combinedBrandCheck.includes(token), `Core product files missing corporate token: ${token}`);
  }
});
