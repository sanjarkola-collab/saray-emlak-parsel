// Kadastro & 3B CBS Adaptörü (tkgm-mcp, parsel-acik-veri-mcp, gis-mcp, openstreetmap, elevation karşılığı)
import { fetchOpenMeteoElevation } from "./live-web-tools.mjs";

const EARTH_RADIUS_M = 6371000;

export function haversineDistanceM([lon1, lat1], [lon2, lat2]) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export function haversineDistanceExactM([lon1, lat1], [lon2, lat2]) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function computePolygonAreaM2(coords = []) {
  if (!Array.isArray(coords) || coords.length < 3) return 0;
  const meanLat = coords.reduce((s, c) => s + c[1], 0) / coords.length;
  const mPerDegLat = 111320;
  const mPerDegLon = 111320 * Math.cos((meanLat * Math.PI) / 180);
  let area = 0;
  for (let i = 0; i < coords.length; i++) {
    const next = coords[(i + 1) % coords.length];
    const x1 = coords[i][0] * mPerDegLon;
    const y1 = coords[i][1] * mPerDegLat;
    const x2 = next[0] * mPerDegLon;
    const y2 = next[1] * mPerDegLat;
    area += x1 * y2 - x2 * y1;
  }
  return Math.round(Math.abs(area) / 2);
}

export function buildElevationProfile(parcel) {
  const base = Number(parcel.rakimM || 410);
  const slope = Number(parcel.egimYuzde || 3.0);
  const spanM = Math.max(25, Math.round(Math.sqrt(parcel.alanM2 || 1000)));
  const deltaH = Number(((spanM * slope) / 100).toFixed(1));
  return {
    rakimMinM: Number((base - deltaH * 0.4).toFixed(1)),
    rakimMaxM: Number((base + deltaH * 0.6).toFixed(1)),
    ortalamaRakimM: base,
    egimYuzde: slope,
    egimSinifi: slope <= 5 ? "Düz / Az Eğimli (İnşaata Elverişli)" : slope <= 12 ? "Orta Eğimli (Kademeli Temel)" : "Yüksek Eğimli (İstinat Gerekebilir)",
    kesitNoktalari: [
      { mesafeM: 0, rakimM: Number((base - deltaH * 0.4).toFixed(1)) },
      { mesafeM: Math.round(spanM * 0.33), rakimM: Number((base - deltaH * 0.1).toFixed(1)) },
      { mesafeM: Math.round(spanM * 0.66), rakimM: Number((base + deltaH * 0.25).toFixed(1)) },
      { mesafeM: spanM, rakimM: Number((base + deltaH * 0.6).toFixed(1)) }
    ]
  };
}

export function enrichParcelCBS(parcel) {
  if (!parcel) return null;
  const polygonAreaM2 = computePolygonAreaM2(parcel.polygon || []);
  const elevation = buildElevationProfile(parcel);
  const poi = (parcel.poi || []).map((item) => ({
    ...item,
    yurumeDk: Math.max(1, Math.round(item.mesafeM / 78)),
    aracDk: Math.max(1, Math.round(item.mesafeM / 650))
  }));

  return {
    ...parcel,
    cbs: {
      kaynak: "TKGM MEGSİS Uyumlu Yerel Kadastro + OSM POI Adaptörü",
      geoJsonAreaM2: polygonAreaM2 || parcel.alanM2,
      elevation,
      poi,
      overpassQueryHint: `node(around:1500,${parcel.center[1]},${parcel.center[0]})[amenity~"school|hospital|bus_station"];`
    }
  };
}

function extractOuterRing(geometry) {
  if (!geometry) return [];
  if (Array.isArray(geometry)) return geometry;
  if (geometry.type === "Polygon" && Array.isArray(geometry.coordinates?.[0])) {
    return geometry.coordinates[0];
  }
  if (geometry.type === "MultiPolygon" && Array.isArray(geometry.coordinates?.[0]?.[0])) {
    return geometry.coordinates[0][0];
  }
  if (geometry.type === "Feature" && geometry.geometry) {
    return extractOuterRing(geometry.geometry);
  }
  return [];
}

export function computeRingEdgeMetrics(geometryOrRing) {
  const ring = extractOuterRing(geometryOrRing);
  if (ring.length < 2) {
    return { areaM2: 0, perimeterM: 0, edgeLengthsM: [], bbox: null, center: null, longestAxis: null };
  }

  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  let sumLon = 0;
  let sumLat = 0;
  const uniqueCount =
    ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
      ? ring.length - 1
      : ring.length;

  const edgeLengthsM = [];
  let perimeterM = 0;

  for (let i = 0; i < ring.length; i++) {
    const [lon, lat] = ring[i];
    if (lon < minLon) minLon = lon;
    if (lat < minLat) minLat = lat;
    if (lon > maxLon) maxLon = lon;
    if (lat > maxLat) maxLat = lat;
    if (i < uniqueCount) {
      sumLon += lon;
      sumLat += lat;
    }
    if (i > 0) {
      const len = haversineDistanceExactM(ring[i - 1], ring[i]);
      if (len > 0.05) {
        edgeLengthsM.push(Number(len.toFixed(1)));
        perimeterM += len;
      }
    }
  }
  if (uniqueCount === ring.length && ring.length >= 3) {
    const closeLen = haversineDistanceExactM(ring[ring.length - 1], ring[0]);
    if (closeLen > 0.05) {
      edgeLengthsM.push(Number(closeLen.toFixed(1)));
      perimeterM += closeLen;
    }
  }

  // Longest axis between vertices (fallback to bbox diagonal)
  let axisA = [minLon, minLat];
  let axisB = [maxLon, maxLat];
  let maxAxisM = haversineDistanceExactM(axisA, axisB);
  const sampleVerts = ring.slice(0, Math.min(ring.length, 40));
  for (let i = 0; i < sampleVerts.length; i++) {
    for (let j = i + 1; j < sampleVerts.length; j++) {
      const d = haversineDistanceExactM(sampleVerts[i], sampleVerts[j]);
      if (d > maxAxisM) {
        maxAxisM = d;
        axisA = sampleVerts[i];
        axisB = sampleVerts[j];
      }
    }
  }

  return {
    areaM2: computePolygonAreaM2(ring.slice(0, uniqueCount)),
    perimeterM: Math.round(perimeterM),
    edgeLengthsM,
    bbox: [minLon, minLat, maxLon, maxLat],
    center: [
      Number((sumLon / Math.max(1, uniqueCount)).toFixed(6)),
      Number((sumLat / Math.max(1, uniqueCount)).toFixed(6))
    ],
    longestAxis: { a: axisA, b: axisB, lenM: maxAxisM }
  };
}

function compassBearing(a, b) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const dLon = toRad(b[0] - a[0]);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return Math.round((toDeg(Math.atan2(y, x)) + 360) % 360);
}

const ASPECT_LABELS = [
  { dir: "K", label: "Kuzey" },
  { dir: "KD", label: "Kuzeydoğu" },
  { dir: "D", label: "Doğu" },
  { dir: "GD", label: "Güneydoğu" },
  { dir: "G", label: "Güney" },
  { dir: "GB", label: "Güneybatı" },
  { dir: "B", label: "Batı" },
  { dir: "KB", label: "Kuzeybatı" }
];

const SLOPE_CLASS_DEFS = [
  { key: "duz", label: "Düz %0–2", min: 0, max: 2, color: "#16a34a" },
  { key: "hafif", label: "Hafif eğimli %2–6", min: 2, max: 6, color: "#65a30d" },
  { key: "orta", label: "Orta eğimli %6–12", min: 6, max: 12, color: "#eab308" },
  { key: "dik", label: "Dik %12–20", min: 12, max: 20, color: "#f97316" },
  { key: "cok_dik", label: "Çok dik %20+", min: 20, max: Infinity, color: "#dc2626" }
];

function classifySlopeLabel(pct) {
  for (const c of SLOPE_CLASS_DEFS) {
    if (pct >= c.min && pct < c.max) return c.label;
  }
  return SLOPE_CLASS_DEFS[0].label;
}

export async function computeTerrainAnalytics({
  center = [35.8331, 40.6539],
  geometry = null,
  elevationFetcher = null
} = {}) {
  const ringMetrics = computeRingEdgeMetrics(geometry);
  const cLon = Number(center?.[0] ?? ringMetrics.center?.[0] ?? 35.8331);
  const cLat = Number(center?.[1] ?? ringMetrics.center?.[1] ?? 40.6539);
  const validLon = Number.isFinite(cLon) ? cLon : 35.8331;
  const validLat = Number.isFinite(cLat) ? cLat : 40.6539;

  // Enforce >= 45m half-span (~0.00045 deg) so small parcels have stable DEM spacing
  const minHalfLat = 0.00045;
  const minHalfLon = 0.00055;
  let [minLon, minLat, maxLon, maxLat] = ringMetrics.bbox || [
    validLon - minHalfLon,
    validLat - minHalfLat,
    validLon + minHalfLon,
    validLat + minHalfLat
  ];

  const smallParcel = ringMetrics.areaM2 > 0 && ringMetrics.areaM2 < 2500;
  if (maxLon - minLon < minHalfLon * 2) {
    const mid = (minLon + maxLon) / 2;
    minLon = mid - minHalfLon;
    maxLon = mid + minHalfLon;
  }
  if (maxLat - minLat < minHalfLat * 2) {
    const mid = (minLat + maxLat) / 2;
    minLat = mid - minHalfLat;
    maxLat = mid + minHalfLat;
  }

  // 5x5 grid points (rows = north->south, cols = west->east)
  const gridPoints = [];
  for (let r = 0; r < 5; r++) {
    const lat = maxLat - (r / 4) * (maxLat - minLat);
    for (let c = 0; c < 5; c++) {
      const lon = minLon + (c / 4) * (maxLon - minLon);
      gridPoints.push([lon, lat]);
    }
  }

  // 13-point longest axis cross-section
  const axis = ringMetrics.longestAxis && ringMetrics.longestAxis.lenM >= 25
    ? ringMetrics.longestAxis
    : {
        a: [minLon, (minLat + maxLat) / 2],
        b: [maxLon, (minLat + maxLat) / 2],
        lenM: haversineDistanceExactM([minLon, (minLat + maxLat) / 2], [maxLon, (minLat + maxLat) / 2])
      };
  const profPoints = [];
  for (let i = 0; i < 13; i++) {
    const t = i / 12;
    profPoints.push([
      axis.a[0] + t * (axis.b[0] - axis.a[0]),
      axis.a[1] + t * (axis.b[1] - axis.a[1])
    ]);
  }

  const allPoints = [...gridPoints, ...profPoints];
  const fetcher = elevationFetcher || fetchOpenMeteoElevation;
  let elevSource = "open-meteo";
  let values = [];
  try {
    const res = await fetcher({ points: allPoints, lat: validLat, lon: validLon });
    if (Array.isArray(res?.elevations) && res.elevations.length === allPoints.length) {
      values = res.elevations.map(Number);
    }
  } catch {
    values = [];
  }

  if (values.length !== allPoints.length || values.some((v) => !Number.isFinite(v))) {
    elevSource = "fallback-model";
    const baseElev = 410 + Math.round((validLat - 40.5) * 80);
    values = allPoints.map(([lon, lat], idx) => {
      const dx = (lon - validLon) * 1800;
      const dy = (lat - validLat) * 2200;
      return Number((baseElev + dx * 0.9 + dy * 1.4 + Math.sin(idx * 0.5) * 0.35).toFixed(1));
    });
  }

  const grid = [];
  for (let r = 0; r < 5; r++) {
    grid.push(values.slice(r * 5, r * 5 + 5));
  }
  const profRaw = values.slice(25, 38);

  const cellWidthM = Math.max(10, haversineDistanceExactM([minLon, validLat], [maxLon, validLat]) / 4);
  const cellHeightM = Math.max(10, haversineDistanceExactM([validLon, minLat], [validLon, maxLat]) / 4);

  const slopesPct = [];
  const aspectCounts = new Array(8).fill(0);
  let flatCount = 0;

  // 3x3 Sobel operator on the 9 interior cells of the 5x5 grid
  for (let r = 1; r <= 3; r++) {
    for (let c = 1; c <= 3; c++) {
      const a = grid[r - 1][c - 1];
      const b = grid[r - 1][c];
      const cc = grid[r - 1][c + 1];
      const d = grid[r][c - 1];
      const f = grid[r][c + 1];
      const g = grid[r + 1][c - 1];
      const h = grid[r + 1][c];
      const ii = grid[r + 1][c + 1];

      const dzdx = ((cc + 2 * f + ii) - (a + 2 * d + g)) / (8 * cellWidthM);
      const dzdy = ((g + 2 * h + ii) - (a + 2 * b + cc)) / (8 * cellHeightM);
      const rise = Math.hypot(dzdx, dzdy);
      const pct = rise * 100;
      slopesPct.push(pct);

      if (pct < 1.5) {
        flatCount += 1;
      } else {
        // Aspect downhill direction (degrees clockwise from North)
        // North is -r (negative dy in image coords), East is +c (+dx)
        const aspectRad = Math.atan2(-dzdx, dzdy);
        const deg = ((aspectRad * 180) / Math.PI + 360) % 360;
        const sector = Math.floor(((deg + 22.5) % 360) / 45);
        aspectCounts[sector] += 1;
      }
    }
  }

  const gridVals = grid.flat();
  const minE = Math.min(...gridVals);
  const maxE = Math.max(...gridVals);
  const meanE = gridVals.reduce((s, v) => s + v, 0) / gridVals.length;

  const sortedSlopes = [...slopesPct].sort((x, y) => x - y);
  const meanSlope = sortedSlopes.reduce((s, v) => s + v, 0) / Math.max(1, sortedSlopes.length);
  const p90Slope = sortedSlopes[Math.min(sortedSlopes.length - 1, Math.floor(sortedSlopes.length * 0.9))] || 0;
  const maxSlope = sortedSlopes[sortedSlopes.length - 1] || 0;
  const meanDeg = (Math.atan(meanSlope / 100) * 180) / Math.PI;

  const classes = SLOPE_CLASS_DEFS.map((def) => {
    const count = slopesPct.filter((v) => v >= def.min && v < def.max).length;
    return {
      key: def.key,
      label: def.label,
      pct: Math.round((count / Math.max(1, slopesPct.length)) * 100),
      color: def.color
    };
  });

  const nonFlatTotal = aspectCounts.reduce((s, v) => s + v, 0);
  const shares = ASPECT_LABELS.map((item, idx) => ({
    dir: item.dir,
    label: item.label,
    pct: nonFlatTotal > 0 ? Math.round((aspectCounts[idx] / nonFlatTotal) * 100) : 0
  }));

  let mainIdx = 0;
  for (let i = 1; i < aspectCounts.length; i++) {
    if (aspectCounts[i] > aspectCounts[mainIdx]) mainIdx = i;
  }
  const flatPct = Math.round((flatCount / Math.max(1, slopesPct.length)) * 100);
  const isMostlyFlat = flatPct >= 75 || nonFlatTotal === 0;

  // Uphill-oriented cross-section profile
  const orientReverse = profRaw[0] > profRaw[profRaw.length - 1];
  const orderedElevs = orientReverse ? [...profRaw].reverse() : profRaw;
  const orderedPts = orientReverse ? [...profPoints].reverse() : profPoints;
  const startCoord = orientReverse ? axis.b : axis.a;
  const endCoord = orientReverse ? axis.a : axis.b;
  const totalLenM = Math.max(25, Math.round(axis.lenM));

  const pts = orderedElevs.map((z, idx) => ({
    d: Math.round((idx / 12) * totalLenM),
    z: Number(z.toFixed(1)),
    lon: Number(orderedPts[idx][0].toFixed(6)),
    lat: Number(orderedPts[idx][1].toFixed(6))
  }));

  return {
    source: elevSource,
    smallParcelNote: smallParcel
      ? "2.500 m² altı küçük parsel olduğu için eğim/bakı 45 m yakın çevre penceresinden hesaplanmıştır."
      : null,
    elev: {
      min: Number(minE.toFixed(1)),
      max: Number(maxE.toFixed(1)),
      mean: Number(meanE.toFixed(1)),
      diff: Number((maxE - minE).toFixed(1))
    },
    slope: {
      mean: Number(meanSlope.toFixed(1)),
      p90: Number(p90Slope.toFixed(1)),
      max: Number(maxSlope.toFixed(1)),
      deg: Number(meanDeg.toFixed(1)),
      classLabel: classifySlopeLabel(meanSlope)
    },
    classes,
    aspect: {
      shares,
      main: isMostlyFlat ? "DUZ" : ASPECT_LABELS[mainIdx].dir,
      mainLabel: isMostlyFlat ? "Düz / Belirgin Bakı Yok" : ASPECT_LABELS[mainIdx].label,
      flat: flatPct
    },
    profile: {
      len: totalLenM,
      bearing: compassBearing(startCoord, endCoord),
      pts
    }
  };
}
