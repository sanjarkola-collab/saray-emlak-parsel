// Kadastro & 3B CBS Adaptörü (tkgm-mcp, parsel-acik-veri-mcp, gis-mcp, openstreetmap, elevation karşılığı)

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
