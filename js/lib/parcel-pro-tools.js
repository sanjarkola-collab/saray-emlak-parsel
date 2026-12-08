// Parsel Pro Tools: WGS84 <-> DMS / UTM Dönüştürücü, Çoklu Format Export (DXF, GPX, CSV) & 3B Yapılaşma Zarfı
import { COMPANY } from "../company.js";

const DEG2RAD = Math.PI / 180;

function haversineMeters([lon1, lat1], [lon2, lat2]) {
  const R = 6371000;
  const dLat = (lat2 - lat1) * DEG2RAD;
  const dLon = (lon2 - lon1) * DEG2RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function wgs84ToDms(deg, isLat = true) {
  const val = Number(deg);
  if (!Number.isFinite(val)) return "—";
  const dir = isLat ? (val >= 0 ? "K" : "G") : val >= 0 ? "D" : "B";
  const abs = Math.abs(val);
  const d = Math.floor(abs);
  const minFloat = (abs - d) * 60;
  const m = Math.floor(minFloat);
  const s = ((minFloat - m) * 60).toFixed(2);
  return `${d}°${String(m).padStart(2, "0")}'${String(s).padStart(5, "0")}"${dir}`;
}

export function wgs84ToUtm(lon, lat) {
  const lambda = Number(lon) * DEG2RAD;
  const phi = Number(lat) * DEG2RAD;
  if (!Number.isFinite(lambda) || !Number.isFinite(phi)) {
    return { zone: 36, easting: 0, northing: 0, label: "—" };
  }

  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);
  const k0 = 0.9996;

  const zone = Math.floor((Number(lon) + 180) / 6) + 1;
  const lon0 = ((zone - 1) * 6 - 180 + 3) * DEG2RAD;

  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const T = Math.tan(phi) ** 2;
  const C = ep2 * Math.cos(phi) ** 2;
  const A = Math.cos(phi) * (lambda - lon0);

  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 ** 3) / 256) * phi -
      ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * e2 ** 3) / 1024) * Math.sin(2 * phi) +
      ((15 * e2 * e2) / 256 + (45 * e2 ** 3) / 1024) * Math.sin(4 * phi) -
      ((35 * e2 ** 3) / 3072) * Math.sin(6 * phi));

  const easting =
    500000 +
    k0 *
      N *
      (A +
        ((1 - T + C) * A ** 3) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5) / 120);

  let northing =
    k0 *
    (M +
      N *
        Math.tan(phi) *
        (A ** 2 / 2 +
          ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24 +
          ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6) / 720));

  if (Number(lat) < 0) northing += 10000000;

  const eRound = Number(easting.toFixed(2));
  const nRound = Number(northing.toFixed(2));
  return {
    zone,
    easting: eRound,
    northing: nRound,
    label: `${zone}N · E ${eRound.toFixed(2)} · N ${nRound.toFixed(2)}`
  };
}

function getRingFromGeometry(geometry) {
  if (!geometry) return [];
  if (Array.isArray(geometry)) return geometry;
  if (geometry.type === "Feature") return getRingFromGeometry(geometry.geometry);
  if (geometry.type === "Polygon") return geometry.coordinates?.[0] || [];
  if (geometry.type === "MultiPolygon") return geometry.coordinates?.[0]?.[0] || [];
  return [];
}

export function extractCornerCoordinates(geometry) {
  const ring = getRingFromGeometry(geometry);
  if (!ring.length) return [];
  const open =
    ring.length > 1 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
      ? ring.slice(0, -1)
      : ring;

  return open.map((pt, idx) => {
    const lon = Number(pt[0]);
    const lat = Number(pt[1]);
    const next = open[(idx + 1) % open.length];
    const edgeLenM = next ? Number(haversineMeters([lon, lat], [Number(next[0]), Number(next[1])]).toFixed(2)) : 0;
    return {
      no: idx + 1,
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
      dmsLat: wgs84ToDms(lat, true),
      dmsLon: wgs84ToDms(lon, false),
      utm: wgs84ToUtm(lon, lat),
      edgeLenM
    };
  });
}

export function parcelToDxf(parcel = {}, geometry = null) {
  const corners = extractCornerCoordinates(geometry || parcel.rawGeoJson?.geometry || parcel.polygon);
  const lines = [
    "0",
    "SECTION",
    "2",
    "HEADER",
    "9",
    "$ACADVER",
    "1",
    "AC1015",
    "0",
    "ENDSEC",
    "0",
    "SECTION",
    "2",
    "ENTITIES",
    "0",
    "POLYLINE",
    "8",
    "PARSEL_SINIR",
    "66",
    "1",
    "70",
    "1"
  ];

  for (const c of corners) {
    lines.push("0", "VERTEX", "8", "PARSEL_SINIR", "10", String(c.utm.easting), "20", String(c.utm.northing), "30", "0.0");
  }

  lines.push("0", "SEQEND", "0", "ENDSEC", "0", "EOF");
  return lines.join("\r\n");
}

function escapeXml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function parcelToGpx(parcel = {}, geometry = null) {
  const corners = extractCornerCoordinates(geometry || parcel.rawGeoJson?.geometry || parcel.polygon);
  const title = `${parcel.il || "Amasya"} ${parcel.ilce || ""} ${parcel.ada || "-"}/${parcel.parsel || "-"}`.trim();
  const closed = corners.length ? [...corners, corners[0]] : [];
  const wpts = corners
    .map((c) => `  <wpt lat="${c.lat}" lon="${c.lon}"><name>K${c.no}</name><desc>${escapeXml(c.utm.label)}</desc></wpt>`)
    .join("\n");
  const trkpts = closed.map((c) => `      <trkpt lat="${c.lat}" lon="${c.lon}"></trkpt>`).join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="${escapeXml(COMPANY.marka)} (Yetki ${escapeXml(COMPANY.yetkiBelgeNo)})" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${escapeXml(title)}</name>
  </metadata>
${wpts}
  <trk>
    <name>${escapeXml(title)}</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>`;
}

export function parcelToCoordsCsv(parcel = {}, geometry = null) {
  const corners = extractCornerCoordinates(geometry || parcel.rawGeoJson?.geometry || parcel.polygon);
  const rows = [
    ["Kurum", COMPANY.marka, "Yetki Belge No", COMPANY.yetkiBelgeNo, "Telefon", COMPANY.ofisTel].join(";"),
    ["Parsel", `${parcel.il || ""} ${parcel.ilce || ""} ${parcel.mahalle || ""}`.trim(), "Ada/Parsel", `${parcel.ada || "-"}/${parcel.parsel || "-"}`, "Alan (m2)", parcel.alanM2 || ""].join(";"),
    ["Kose No", "Enlem (WGS84)", "Boylam (WGS84)", "DMS Enlem", "DMS Boylam", "UTM Zone", "UTM Easting (m)", "UTM Northing (m)", "Kenar Uzunlugu (m)"].join(";")
  ];
  for (const c of corners) {
    rows.push(
      [c.no, c.lat, c.lon, c.dmsLat, c.dmsLon, `${c.utm.zone}N`, c.utm.easting, c.utm.northing, c.edgeLenM].join(";")
    );
  }
  return `\uFEFF${rows.join("\r\n")}`;
}

export function build3dExtrusionFeature(
  envelopeCoords = [],
  { katAdedi = 4, katYuksekligiM = 3.1, tabanM2 = 250, toplamInsaatM2 = 1000 } = {}
) {
  const kat = Math.max(1, Math.min(24, Number(katAdedi) || 4));
  const yukseklikM = Number((kat * katYuksekligiM).toFixed(1));
  const ring = Array.isArray(envelopeCoords) ? envelopeCoords : [];
  const tahminiDaire = Math.max(1, Math.round(toplamInsaatM2 / 115));
  const tahminiMaliyetMinTl = Math.round(toplamInsaatM2 * 18500);
  const tahminiMaliyetMaxTl = Math.round(toplamInsaatM2 * 24500);

  return {
    katAdedi: kat,
    yukseklikM,
    tabanM2: Math.round(tabanM2),
    toplamInsaatM2: Math.round(toplamInsaatM2),
    tahminiDaire,
    tahminiMaliyetMinTl,
    tahminiMaliyetMaxTl,
    geojson: {
      type: "FeatureCollection",
      features:
        ring.length >= 4
          ? [
              {
                type: "Feature",
                properties: {
                  height: yukseklikM,
                  base_height: 0,
                  kat: kat,
                  tabanM2: Math.round(tabanM2),
                  insaatM2: Math.round(toplamInsaatM2)
                },
                geometry: {
                  type: "Polygon",
                  coordinates: [ring]
                }
              }
            ]
          : []
    }
  };
}

export function computeSunPosition(lat = 40.6539, _lon = 35.8331, hourFloat = 14.0, season = "yaz") {
  const declMap = { yaz: 23.44, bahar: 0.0, kis: -23.44 };
  const decl = (declMap[season] ?? 23.44) * DEG2RAD;
  const latRad = Number(lat || 40.6539) * DEG2RAD;
  const hourAngle = ((Number(hourFloat) || 12) - 12) * 15 * DEG2RAD;

  const sinAlt = Math.sin(latRad) * Math.sin(decl) + Math.cos(latRad) * Math.cos(decl) * Math.cos(hourAngle);
  const altRad = Math.asin(Math.max(-1, Math.min(1, sinAlt)));
  const altDeg = Number((altRad / DEG2RAD).toFixed(1));

  const cosAz = (Math.sin(decl) - Math.sin(latRad) * sinAlt) / Math.max(1e-6, Math.cos(latRad) * Math.cos(altRad));
  let azDeg = Math.acos(Math.max(-1, Math.min(1, cosAz))) / DEG2RAD;
  if (hourAngle > 0) azDeg = 360 - azDeg;

  return {
    altDeg,
    azDeg: Number(azDeg.toFixed(1)),
    isDaylight: altDeg > 2
  };
}

export function computeShadowPolygon(envelopeCoords = [], buildingHeightM = 12.4, sunAltDeg = 45, sunAzDeg = 180) {
  const ring = Array.isArray(envelopeCoords) ? envelopeCoords : [];
  if (ring.length < 4 || sunAltDeg <= 2) {
    return {
      shadowLengthM: 0,
      geojson: { type: "FeatureCollection", features: [] }
    };
  }
  const h = Math.max(3, Number(buildingHeightM) || 12.4);
  const shadowLenM = Math.min(85, h / Math.tan(sunAltDeg * DEG2RAD));
  const shadowBearingRad = ((Number(sunAzDeg) + 180) % 360) * DEG2RAD;

  const avgLat = ring.reduce((s, p) => s + Number(p[1]), 0) / ring.length;
  const mPerDegLat = 111132;
  const mPerDegLon = 111320 * Math.cos(avgLat * DEG2RAD);

  const dLon = (shadowLenM * Math.sin(shadowBearingRad)) / mPerDegLon;
  const dLat = (shadowLenM * Math.cos(shadowBearingRad)) / mPerDegLat;

  const shifted = ring.map(([lon, lat]) => [Number((lon + dLon).toFixed(6)), Number((lat + dLat).toFixed(6))]);

  // Convex hull of original + shifted footprint for clean shadow polygon
  const pts = [...ring, ...shifted].sort((a, b) => (a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]));
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  const hull = [...lower, ...upper];
  if (hull.length >= 3) hull.push(hull[0]);

  return {
    shadowLengthM: Number(shadowLenM.toFixed(1)),
    geojson: {
      type: "FeatureCollection",
      features:
        hull.length >= 4
          ? [{ type: "Feature", properties: { shadowLengthM: Number(shadowLenM.toFixed(1)) }, geometry: { type: "Polygon", coordinates: [hull] } }]
          : []
    }
  };
}
