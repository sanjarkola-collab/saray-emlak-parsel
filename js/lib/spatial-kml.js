// Pure ESM KML / KMZ / GeoJSON Parser & Spatial Metrics (Browser + Node)
// Supports .kml, .kmz (ZIP STORE=0 & DEFLATE=8 via DecompressionStream), .geojson, .json
// Enforces <= 25 MB cap (compressed & uncompressed), WGS84 validation, 2D z-stripping, and XSS escaping.

export const MAX_SPATIAL_BYTES = 25 * 1024 * 1024; // 25 MB

const EARTH_RADIUS_M = 6371000;

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function decodeXmlEntities(str) {
  return String(str ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : "";
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export function isValidWgs84Coord(coord) {
  if (!Array.isArray(coord) || coord.length < 2) return false;
  const lon = Number(coord[0]);
  const lat = Number(coord[1]);
  return (
    Number.isFinite(lon) &&
    Number.isFinite(lat) &&
    Math.abs(lon) <= 180 &&
    Math.abs(lat) <= 90
  );
}

function stripZ(coord) {
  return [Number(coord[0]), Number(coord[1])];
}

function haversineMeters([lon1, lat1], [lon2, lat2]) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function computeRingMetrics(coords = []) {
  const cleaned = (Array.isArray(coords) ? coords : [])
    .filter(isValidWgs84Coord)
    .map(stripZ);

  if (!cleaned.length) {
    return {
      areaM2: 0,
      perimeterM: 0,
      edgeLengthsM: [],
      bbox: null,
      centroid: null
    };
  }

  // Deduplicate closing vertex for calculations
  const first = cleaned[0];
  const last = cleaned[cleaned.length - 1];
  const openRing =
    cleaned.length > 1 && first[0] === last[0] && first[1] === last[1]
      ? cleaned.slice(0, -1)
      : cleaned.slice();

  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  let sumLon = 0;
  let sumLat = 0;

  for (const [lon, lat] of openRing) {
    if (lon < minLon) minLon = lon;
    if (lat < minLat) minLat = lat;
    if (lon > maxLon) maxLon = lon;
    if (lat > maxLat) maxLat = lat;
    sumLon += lon;
    sumLat += lat;
  }

  const edgeLengthsM = [];
  let perimeterRaw = 0;
  if (openRing.length >= 2) {
    const segCount = openRing.length >= 3 ? openRing.length : openRing.length - 1;
    for (let i = 0; i < segCount; i++) {
      const p1 = openRing[i];
      const p2 = openRing[(i + 1) % openRing.length];
      const d = haversineMeters(p1, p2);
      edgeLengthsM.push(Math.round(d * 10) / 10);
      perimeterRaw += d;
    }
  }

  let areaM2 = 0;
  let centroidLon = sumLon / openRing.length;
  let centroidLat = sumLat / openRing.length;

  if (openRing.length >= 3) {
    const meanLat = sumLat / openRing.length;
    const mPerDegLat = 111320;
    const mPerDegLon = 111320 * Math.cos((meanLat * Math.PI) / 180);
    let signedArea = 0;
    let cxAcc = 0;
    let cyAcc = 0;
    for (let i = 0; i < openRing.length; i++) {
      const [lon1, lat1] = openRing[i];
      const [lon2, lat2] = openRing[(i + 1) % openRing.length];
      const x1 = lon1 * mPerDegLon;
      const y1 = lat1 * mPerDegLat;
      const x2 = lon2 * mPerDegLon;
      const y2 = lat2 * mPerDegLat;
      const cross = x1 * y2 - x2 * y1;
      signedArea += cross;
      cxAcc += (lon1 + lon2) * cross;
      cyAcc += (lat1 + lat2) * cross;
    }
    areaM2 = Math.round(Math.abs(signedArea) / 2);
    if (Math.abs(signedArea) > 1e-9) {
      centroidLon = cxAcc / (3 * signedArea);
      centroidLat = cyAcc / (3 * signedArea);
    }
  }

  return {
    areaM2,
    perimeterM: Math.round(perimeterRaw),
    edgeLengthsM,
    bbox: [
      Number(minLon.toFixed(7)),
      Number(minLat.toFixed(7)),
      Number(maxLon.toFixed(7)),
      Number(maxLat.toFixed(7))
    ],
    centroid: [Number(centroidLon.toFixed(6)), Number(centroidLat.toFixed(6))]
  };
}

function normalizeGeometry(geom) {
  if (!geom || typeof geom !== "object") return null;
  const { type, coordinates } = geom;

  if (type === "Point") {
    if (!isValidWgs84Coord(coordinates)) return null;
    return { type: "Point", coordinates: stripZ(coordinates) };
  }

  if (type === "MultiPoint") {
    const pts = (Array.isArray(coordinates) ? coordinates : [])
      .filter(isValidWgs84Coord)
      .map(stripZ);
    return pts.length ? { type: "MultiPoint", coordinates: pts } : null;
  }

  if (type === "LineString") {
    const pts = (Array.isArray(coordinates) ? coordinates : [])
      .filter(isValidWgs84Coord)
      .map(stripZ);
    return pts.length >= 2 ? { type: "LineString", coordinates: pts } : null;
  }

  if (type === "MultiLineString") {
    const lines = (Array.isArray(coordinates) ? coordinates : [])
      .map((line) => (Array.isArray(line) ? line.filter(isValidWgs84Coord).map(stripZ) : []))
      .filter((line) => line.length >= 2);
    return lines.length ? { type: "MultiLineString", coordinates: lines } : null;
  }

  if (type === "Polygon") {
    const rings = (Array.isArray(coordinates) ? coordinates : [])
      .map((ring) => {
        const pts = Array.isArray(ring) ? ring.filter(isValidWgs84Coord).map(stripZ) : [];
        if (pts.length < 3) return [];
        const first = pts[0];
        const last = pts[pts.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) {
          pts.push([first[0], first[1]]);
        }
        return pts.length >= 4 ? pts : [];
      })
      .filter((r) => r.length >= 4);
    return rings.length ? { type: "Polygon", coordinates: rings } : null;
  }

  if (type === "MultiPolygon") {
    const polys = (Array.isArray(coordinates) ? coordinates : [])
      .map((poly) => {
        const norm = normalizeGeometry({ type: "Polygon", coordinates: poly });
        return norm ? norm.coordinates : null;
      })
      .filter(Boolean);
    return polys.length ? { type: "MultiPolygon", coordinates: polys } : null;
  }

  if (type === "GeometryCollection" && Array.isArray(geom.geometries)) {
    const geometries = geom.geometries.map(normalizeGeometry).filter(Boolean);
    return geometries.length ? { type: "GeometryCollection", geometries } : null;
  }

  return null;
}

function escapeProperties(props = {}) {
  const out = {};
  if (props && typeof props === "object") {
    for (const [k, v] of Object.entries(props)) {
      const safeKey = escapeHtml(k);
      if (v == null) {
        out[safeKey] = "";
      } else if (typeof v === "string") {
        out[safeKey] = escapeHtml(v);
      } else if (typeof v === "number" || typeof v === "boolean") {
        out[safeKey] = v;
      } else if (Array.isArray(v)) {
        out[safeKey] = v.map((item) => (typeof item === "string" ? escapeHtml(item) : item));
      } else if (typeof v === "object") {
        out[safeKey] = escapeProperties(v);
      }
    }
  }
  return out;
}

function parseKmlCoordinateTupleList(rawText) {
  const text = decodeXmlEntities(rawText).trim();
  if (!text) return [];
  const coords = [];
  for (const token of text.split(/\s+/)) {
    if (!token) continue;
    const parts = token.split(",");
    if (parts.length < 2) continue;
    const lon = Number(parts[0]);
    const lat = Number(parts[1]);
    if (isValidWgs84Coord([lon, lat])) {
      coords.push([lon, lat]);
    }
  }
  return coords;
}

function extractFirstTagText(xml, tagName) {
  const rx = new RegExp(`<(?:[\\w-]+:)?${tagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${tagName}>`, "i");
  const m = rx.exec(xml);
  return m ? decodeXmlEntities(m[1]).trim() : "";
}

function extractAllTagBlocks(xml, tagName) {
  const rx = new RegExp(`<(?:[\\w-]+:)?${tagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${tagName}>`, "gi");
  const results = [];
  let m;
  while ((m = rx.exec(xml)) !== null) {
    results.push(m[1]);
  }
  return results;
}

function extractExtendedData(placemarkXml) {
  const extBlock = extractFirstTagTextRaw(placemarkXml, "ExtendedData");
  if (!extBlock) return {};
  const data = {};

  const dataRx = /<(?:[\w-]+:)?Data\b[^>]*\bname\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/(?:[\w-]+:)?Data>/gi;
  let m;
  while ((m = dataRx.exec(extBlock)) !== null) {
    const key = escapeHtml(decodeXmlEntities(m[1]).trim());
    const val = escapeHtml(extractFirstTagText(m[2], "value"));
    if (key) data[key] = val;
  }

  const simpleRx = /<(?:[\w-]+:)?SimpleData\b[^>]*\bname\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/(?:[\w-]+:)?SimpleData>/gi;
  while ((m = simpleRx.exec(extBlock)) !== null) {
    const key = escapeHtml(decodeXmlEntities(m[1]).trim());
    const val = escapeHtml(decodeXmlEntities(m[2]).trim());
    if (key) data[key] = val;
  }

  return data;
}

function extractFirstTagTextRaw(xml, tagName) {
  const rx = new RegExp(`<(?:[\\w-]+:)?${tagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${tagName}>`, "i");
  const m = rx.exec(xml);
  return m ? m[1] : "";
}

function parseKmlGeometries(blockXml) {
  const geometries = [];

  for (const polyXml of extractAllTagBlocks(blockXml, "Polygon")) {
    const outerXml = extractFirstTagTextRaw(polyXml, "outerBoundaryIs");
    const outerCoordStr = extractFirstTagTextRaw(outerXml || polyXml, "coordinates");
    const outerRing = parseKmlCoordinateTupleList(outerCoordStr);
    const rings = [outerRing];
    for (const innerXml of extractAllTagBlocks(polyXml, "innerBoundaryIs")) {
      const innerCoordStr = extractFirstTagTextRaw(innerXml, "coordinates");
      const innerRing = parseKmlCoordinateTupleList(innerCoordStr);
      if (innerRing.length >= 3) rings.push(innerRing);
    }
    const norm = normalizeGeometry({ type: "Polygon", coordinates: rings });
    if (norm) geometries.push(norm);
  }

  // Strip Polygon blocks before scanning standalone LineString / Point
  const withoutPolys = blockXml.replace(/<(?:[\w-]+:)?Polygon\b[^>]*>[\s\S]*?<\/(?:[\w-]+:)?Polygon>/gi, "");

  for (const lineXml of extractAllTagBlocks(withoutPolys, "LineString")) {
    const coordStr = extractFirstTagTextRaw(lineXml, "coordinates");
    const norm = normalizeGeometry({
      type: "LineString",
      coordinates: parseKmlCoordinateTupleList(coordStr)
    });
    if (norm) geometries.push(norm);
  }

  for (const ptXml of extractAllTagBlocks(withoutPolys, "Point")) {
    const coordStr = extractFirstTagTextRaw(ptXml, "coordinates");
    const pts = parseKmlCoordinateTupleList(coordStr);
    if (pts.length) {
      const norm = normalizeGeometry({ type: "Point", coordinates: pts[0] });
      if (norm) geometries.push(norm);
    }
  }

  return geometries;
}

function parseKmlText(kmlText) {
  const xml = String(kmlText ?? "");
  if (!/<kml\b|<Placemark\b|<Polygon\b|<Point\b|<LineString\b/i.test(xml)) {
    throw new Error("Geçerli bir KML içeriği bulunamadı.");
  }

  const docName = escapeHtml(extractFirstTagText(xml, "name"));
  const placemarks = extractAllTagBlocks(xml, "Placemark");
  const blocks = placemarks.length ? placemarks : [xml];

  const features = [];
  for (const pm of blocks) {
    const name = escapeHtml(extractFirstTagText(pm, "name")) || docName || "KML Nesnesi";
    const description = escapeHtml(extractFirstTagText(pm, "description"));
    const extendedData = extractExtendedData(pm);
    const geoms = parseKmlGeometries(pm);
    for (const geometry of geoms) {
      features.push({
        type: "Feature",
        properties: {
          name,
          description,
          extendedData,
          ...extendedData
        },
        geometry
      });
    }
  }

  return features;
}

function parseGeoJsonText(jsonText) {
  const parsed = JSON.parse(jsonText);
  const rawFeatures = [];

  if (parsed?.type === "FeatureCollection" && Array.isArray(parsed.features)) {
    rawFeatures.push(...parsed.features);
  } else if (parsed?.type === "Feature" && parsed.geometry) {
    rawFeatures.push(parsed);
  } else if (parsed?.type && parsed?.coordinates) {
    rawFeatures.push({ type: "Feature", properties: {}, geometry: parsed });
  } else {
    throw new Error("Geçerli bir GeoJSON nesnesi bulunamadı.");
  }

  const features = [];
  for (const feat of rawFeatures) {
    const geometry = normalizeGeometry(feat?.geometry);
    if (!geometry) continue;
    features.push({
      type: "Feature",
      properties: escapeProperties(feat?.properties || {}),
      geometry
    });
  }
  return features;
}

function collectFeatureCollectionMetrics(features) {
  let totalAreaM2 = 0;
  let totalPerimeterM = 0;
  let primaryEdgeLengthsM = [];
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  let primaryCentroid = null;
  let polygonCount = 0;
  let allPoints = [];

  for (const feat of features) {
    const g = feat.geometry;
    let ring = null;
    if (g.type === "Polygon") {
      ring = g.coordinates[0];
      polygonCount++;
    } else if (g.type === "MultiPolygon") {
      ring = g.coordinates[0]?.[0];
      polygonCount += g.coordinates.length;
    } else if (g.type === "LineString") {
      ring = g.coordinates;
    } else if (g.type === "Point") {
      ring = [g.coordinates];
    }

    if (ring && ring.length) {
      const m = computeRingMetrics(ring);
      feat.properties = {
        ...feat.properties,
        _metrics: m
      };
      if (g.type === "Polygon" || g.type === "MultiPolygon") {
        totalAreaM2 += m.areaM2;
        totalPerimeterM += m.perimeterM;
        if (!primaryEdgeLengthsM.length) primaryEdgeLengthsM = m.edgeLengthsM;
      } else if (g.type === "LineString") {
        totalPerimeterM += m.perimeterM;
        if (!primaryEdgeLengthsM.length) primaryEdgeLengthsM = m.edgeLengthsM;
      }
      if (!primaryCentroid && m.centroid) primaryCentroid = m.centroid;
      if (m.bbox) {
        if (m.bbox[0] < minLon) minLon = m.bbox[0];
        if (m.bbox[1] < minLat) minLat = m.bbox[1];
        if (m.bbox[2] > maxLon) maxLon = m.bbox[2];
        if (m.bbox[3] > maxLat) maxLat = m.bbox[3];
      }
      allPoints.push(...ring);
    }
  }

  if (!primaryCentroid && allPoints.length) {
    const sum = allPoints.reduce((acc, [x, y]) => [acc[0] + x, acc[1] + y], [0, 0]);
    primaryCentroid = [
      Number((sum[0] / allPoints.length).toFixed(6)),
      Number((sum[1] / allPoints.length).toFixed(6))
    ];
  }

  return {
    featureCount: features.length,
    polygonCount,
    areaM2: Math.round(totalAreaM2),
    perimeterM: Math.round(totalPerimeterM),
    edgeLengthsM: primaryEdgeLengthsM,
    bbox: Number.isFinite(minLon)
      ? [
          Number(minLon.toFixed(7)),
          Number(minLat.toFixed(7)),
          Number(maxLon.toFixed(7)),
          Number(maxLat.toFixed(7))
        ]
      : null,
    centroid: primaryCentroid
  };
}

export function parseSpatialText(text, ext = "kml") {
  const raw = String(text ?? "");
  const byteLen = new TextEncoder().encode(raw).byteLength;
  if (byteLen > MAX_SPATIAL_BYTES) {
    throw new Error("Dosya boyutu 25 MB sınırını aşıyor.");
  }

  const cleanExt = String(ext || "")
    .toLowerCase()
    .replace(/^\./, "")
    .trim();

  let features;
  if (cleanExt === "geojson" || cleanExt === "json" || (!cleanExt && raw.trim().startsWith("{"))) {
    features = parseGeoJsonText(raw);
  } else {
    features = parseKmlText(raw);
  }

  if (!features.length) {
    throw new Error("Dosyada geçerli WGS84 geometri bulunamadı.");
  }

  const metrics = collectFeatureCollectionMetrics(features);
  return {
    type: "FeatureCollection",
    features,
    metrics
  };
}

async function inflateRawWithCap(compressedBytes, maxBytes) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Bu ortamda KMZ DEFLATE açma (DecompressionStream) desteklenmiyor.");
  }
  const stream = new Blob([compressedBytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error("KMZ açılmış boyutu 25 MB güvenlik sınırını aşıyor.");
    }
    chunks.push(value);
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function findEocdOffset(bytes) {
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      return i;
    }
  }
  return -1;
}

function readZipEntriesFromCd(bytes, view) {
  const eocdOffset = findEocdOffset(bytes);
  if (eocdOffset < 0) return null;

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset >= bytes.length) return null;

  const entries = [];
  let pos = cdOffset;
  const decoder = new TextDecoder("utf-8");

  for (let i = 0; i < entryCount && pos + 46 <= bytes.length; i++) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

function readZipEntriesFromLocalHeaders(bytes, view) {
  const entries = [];
  const decoder = new TextDecoder("utf-8");
  let pos = 0;

  while (pos + 30 <= bytes.length) {
    if (view.getUint32(pos, true) !== 0x04034b50) break;
    const flags = view.getUint16(pos + 6, true);
    const method = view.getUint16(pos + 8, true);
    const compressedSize = view.getUint32(pos + 18, true);
    const uncompressedSize = view.getUint32(pos + 22, true);
    const nameLen = view.getUint16(pos + 26, true);
    const extraLen = view.getUint16(pos + 28, true);
    const name = decoder.decode(bytes.subarray(pos + 30, pos + 30 + nameLen));
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset: pos });
    if ((flags & 0x08) !== 0 && compressedSize === 0) break;
    pos += 30 + nameLen + extraLen + compressedSize;
  }

  return entries;
}

export async function extractKmlFromKmzBuffer(arrayBuffer) {
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  if (bytes.byteLength > MAX_SPATIAL_BYTES) {
    throw new Error("KMZ dosya boyutu 25 MB sınırını aşıyor.");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = readZipEntriesFromCd(bytes, view) || readZipEntriesFromLocalHeaders(bytes, view);
  if (!entries || !entries.length) {
    throw new Error("Geçersiz KMZ (ZIP) arşivi.");
  }

  const kmlEntry =
    entries.find((e) => /(^|\/)doc\.kml$/i.test(e.name)) ||
    entries.find((e) => /\.kml$/i.test(e.name));
  if (!kmlEntry) {
    throw new Error("KMZ arşivi içinde .kml dosyası bulunamadı.");
  }

  if (kmlEntry.compressedSize > MAX_SPATIAL_BYTES || kmlEntry.uncompressedSize > MAX_SPATIAL_BYTES) {
    throw new Error("KMZ içindeki KML dosyası 25 MB sınırını aşıyor.");
  }

  const lh = kmlEntry.localHeaderOffset;
  if (lh + 30 > bytes.length || view.getUint32(lh, true) !== 0x04034b50) {
    throw new Error("KMZ yerel dosya başlığı bozuk.");
  }
  const lhNameLen = view.getUint16(lh + 26, true);
  const lhExtraLen = view.getUint16(lh + 28, true);
  const dataStart = lh + 30 + lhNameLen + lhExtraLen;
  const dataEnd = dataStart + kmlEntry.compressedSize;
  if (dataEnd > bytes.length) {
    throw new Error("KMZ veri bloğu eksik veya bozuk.");
  }

  const compressedSlice = bytes.subarray(dataStart, dataEnd);
  let rawBytes;
  if (kmlEntry.method === 0) {
    if (compressedSlice.byteLength > MAX_SPATIAL_BYTES) {
      throw new Error("KMZ açılmış boyutu 25 MB sınırını aşıyor.");
    }
    rawBytes = compressedSlice;
  } else if (kmlEntry.method === 8) {
    rawBytes = await inflateRawWithCap(compressedSlice, MAX_SPATIAL_BYTES);
  } else {
    throw new Error(`Desteklenmeyen KMZ sıkıştırma yöntemi: ${kmlEntry.method}`);
  }

  return new TextDecoder("utf-8").decode(rawBytes);
}

async function readFileArrayBuffer(file) {
  if (typeof file.arrayBuffer === "function") {
    return await file.arrayBuffer();
  }
  if (file instanceof ArrayBuffer) {
    return file;
  }
  if (ArrayBuffer.isView(file)) {
    return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
  }
  if (file.buffer instanceof ArrayBuffer) {
    return file.buffer;
  }
  if (ArrayBuffer.isView(file.buffer)) {
    return file.buffer.buffer.slice(file.buffer.byteOffset, file.buffer.byteOffset + file.buffer.byteLength);
  }
  throw new Error("Dosya içeriği okunamadı.");
}

export async function parseSpatialFile(file) {
  if (!file) throw new Error("Dosya seçilmedi.");
  const size = Number(
    file.size ??
      file.byteLength ??
      file.buffer?.byteLength ??
      (typeof file.text === "string" ? file.text.length : 0)
  );
  if (size > MAX_SPATIAL_BYTES) {
    throw new Error("Dosya boyutu 25 MB sınırını aşıyor.");
  }

  const name = String(file.name || "dosya.kml");
  const extMatch = /\.([a-z0-9]+)$/i.exec(name);
  const ext = extMatch ? extMatch[1].toLowerCase() : "";

  if (ext === "kmz") {
    const buf = await readFileArrayBuffer(file);
    const kmlText = await extractKmlFromKmzBuffer(buf);
    return parseSpatialText(kmlText, "kml");
  }

  if (ext === "kml" || ext === "geojson" || ext === "json") {
    let text;
    if (typeof file.text === "function") {
      text = await file.text();
    } else if (typeof file.text === "string") {
      text = file.text;
    } else {
      const buf = await readFileArrayBuffer(file);
      text = new TextDecoder("utf-8").decode(buf);
    }
    return parseSpatialText(text, ext);
  }

  throw new Error("Desteklenmeyen dosya türü. Yalnızca .kml, .kmz, .geojson veya .json yükleyin.");
}
