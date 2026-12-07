// MEYDİP (OSB, Endüstri Bölgeleri, TGB, Teşvik Bölgeleri), 9 Çevre Risk Katmanı & İhale Harita/Eşleştirme Adaptörü
import { AMASYA_ILCELER, TURKIYE_ILLER } from "../../js/data/turkiye-81.js";
import { fold } from "../../js/lib/search-parse.js";
import { haversineDistanceM } from "./kadastro-cbs.mjs";
import { listIhaleler } from "./piyasa-ihale.mjs";

function makeBoxPolygon(lon, lat, dx = 0.012, dy = 0.009) {
  return {
    type: "Polygon",
    coordinates: [
      [
        [Number((lon - dx).toFixed(5)), Number((lat - dy).toFixed(5))],
        [Number((lon + dx).toFixed(5)), Number((lat - dy).toFixed(5))],
        [Number((lon + dx).toFixed(5)), Number((lat + dy).toFixed(5))],
        [Number((lon - dx).toFixed(5)), Number((lat + dy).toFixed(5))],
        [Number((lon - dx).toFixed(5)), Number((lat - dy).toFixed(5))]
      ]
    ]
  };
}

const OSB_ITEMS = [
  // Amasya OSBs
  { id: "OSB-05-01", adi: "Amasya Merkez Organize Sanayi Bölgesi", il: "Amasya", ilce: "Merkez", toplamParsel: 68, bosSanayiParsel: 9, dolulukOrani: 87, durum: "Aktif · Tahsis Açık", alanHa: 145, lon: 35.8942, lat: 40.6685 },
  { id: "OSB-05-02", adi: "Merzifon Organize Sanayi Bölgesi", il: "Amasya", ilce: "Merzifon", toplamParsel: 112, bosSanayiParsel: 14, dolulukOrani: 88, durum: "Aktif · Genişleme Alanı", alanHa: 280, lon: 35.4245, lat: 40.8588 },
  { id: "OSB-05-03", adi: "Suluova Organize Sanayi Bölgesi", il: "Amasya", ilce: "Suluova", toplamParsel: 54, bosSanayiParsel: 11, dolulukOrani: 80, durum: "Aktif · Tahsis Açık", alanHa: 120, lon: 35.6195, lat: 40.8421 },
  { id: "OSB-05-04", adi: "Suluova Tarıma Dayalı İhtisas Besi OSB", il: "Amasya", ilce: "Suluova", toplamParsel: 92, bosSanayiParsel: 7, dolulukOrani: 92, durum: "Aktif · İhtisas Besi", alanHa: 210, lon: 35.6780, lat: 40.8190 },
  { id: "OSB-05-05", adi: "Taşova Organize Sanayi Bölgesi", il: "Amasya", ilce: "Taşova", toplamParsel: 36, bosSanayiParsel: 18, dolulukOrani: 50, durum: "Yeni · Ön Tahsis", alanHa: 78, lon: 36.2980, lat: 40.7460 },
  { id: "OSB-05-06", adi: "Gümüşhacıköy Organize Sanayi Bölgesi", il: "Amasya", ilce: "Gümüşhacıköy", toplamParsel: 28, bosSanayiParsel: 12, dolulukOrani: 57, durum: "Planlı / Altyapı", alanHa: 64, lon: 35.2350, lat: 40.8610 },
  // Regional & Major Turkey OSBs
  { id: "OSB-55-01", adi: "Samsun Merkez Organize Sanayi Bölgesi", il: "Samsun", ilce: "Tekkeköy", toplamParsel: 184, bosSanayiParsel: 6, dolulukOrani: 97, durum: "Aktif · Yüksek Doluluk", alanHa: 410, lon: 36.4580, lat: 41.2240 },
  { id: "OSB-55-02", adi: "Havza Organize Sanayi Bölgesi", il: "Samsun", ilce: "Havza", toplamParsel: 96, bosSanayiParsel: 29, dolulukOrani: 70, durum: "Aktif · Genişleme", alanHa: 320, lon: 35.6720, lat: 40.9610 },
  { id: "OSB-19-01", adi: "Çorum Organize Sanayi Bölgesi", il: "Çorum", ilce: "Merkez", toplamParsel: 240, bosSanayiParsel: 19, dolulukOrani: 92, durum: "Aktif · Tahsis Açık", alanHa: 540, lon: 34.8920, lat: 40.5180 },
  { id: "OSB-60-01", adi: "Tokat Merkez Organize Sanayi Bölgesi", il: "Tokat", ilce: "Merkez", toplamParsel: 118, bosSanayiParsel: 8, dolulukOrani: 93, durum: "Aktif", alanHa: 230, lon: 36.4980, lat: 40.3340 },
  { id: "OSB-60-02", adi: "Erbaa Organize Sanayi Bölgesi", il: "Tokat", ilce: "Erbaa", toplamParsel: 86, bosSanayiParsel: 15, dolulukOrani: 83, durum: "Aktif · Tahsis Açık", alanHa: 165, lon: 36.5820, lat: 40.6680 },
  { id: "OSB-34-01", adi: "İkitelli Organize Sanayi Bölgesi", il: "İstanbul", ilce: "Başakşehir", toplamParsel: 680, bosSanayiParsel: 0, dolulukOrani: 100, durum: "Tam Dolu", alanHa: 700, lon: 28.8020, lat: 41.0760 },
  { id: "OSB-34-02", adi: "Silivri Kuzey Marmara OSB", il: "İstanbul", ilce: "Silivri", toplamParsel: 145, bosSanayiParsel: 12, dolulukOrani: 92, durum: "Aktif · Tahsis Açık", alanHa: 310, lon: 28.2710, lat: 41.0920 },
  { id: "OSB-06-01", adi: "OSTİM Organize Sanayi Bölgesi", il: "Ankara", ilce: "Yenimahalle", toplamParsel: 540, bosSanayiParsel: 0, dolulukOrani: 100, durum: "Tam Dolu", alanHa: 500, lon: 32.7480, lat: 39.9720 },
  { id: "OSB-06-02", adi: "ASO 2. ve 3. Organize Sanayi Bölgesi", il: "Ankara", ilce: "Sincan", toplamParsel: 310, bosSanayiParsel: 24, dolulukOrani: 92, durum: "Aktif · Tahsis Açık", alanHa: 960, lon: 32.4520, lat: 39.9980 },
  { id: "OSB-41-01", adi: "Gebze Organize Sanayi Bölgesi (GOSB)", il: "Kocaeli", ilce: "Gebze", toplamParsel: 215, bosSanayiParsel: 0, dolulukOrani: 100, durum: "Tam Dolu", alanHa: 540, lon: 29.4310, lat: 40.8240 },
  { id: "OSB-16-01", adi: "Bursa Organize Sanayi Bölgesi (BOSB)", il: "Bursa", ilce: "Nilüfer", toplamParsel: 270, bosSanayiParsel: 3, dolulukOrani: 99, durum: "Aktif · Sınırlı", alanHa: 680, lon: 28.9650, lat: 40.2360 },
  { id: "OSB-35-01", adi: "İzmir Atatürk Organize Sanayi Bölgesi (İAOSB)", il: "İzmir", ilce: "Çiğli", toplamParsel: 590, bosSanayiParsel: 2, dolulukOrani: 99, durum: "Aktif", alanHa: 640, lon: 27.0390, lat: 38.4910 },
  { id: "OSB-27-01", adi: "Gaziantep Organize Sanayi Bölgesi (GAOSB)", il: "Gaziantep", ilce: "Şehitkamil", toplamParsel: 1050, bosSanayiParsel: 42, dolulukOrani: 96, durum: "Aktif · 5. Bölge Genişleme", alanHa: 4300, lon: 37.3380, lat: 37.1680 },
  { id: "OSB-42-01", adi: "Konya Organize Sanayi Bölgesi", il: "Konya", ilce: "Selçuklu", toplamParsel: 780, bosSanayiParsel: 36, dolulukOrani: 95, durum: "Aktif · Tahsis Açık", alanHa: 2400, lon: 32.6040, lat: 37.9880 }
];

const EB_ITEMS = [
  { id: "EB-55-01", adi: "Samsun Havza-Bekdiğin Endüstri Bölgesi", il: "Samsun", ilce: "Havza", alanHa: 450, sektor: "Otomotiv Yan Sanayi & Makine", lon: 35.692, lat: 40.948 },
  { id: "EB-41-01", adi: "Kocaeli Dilovası İhtisas Endüstri Bölgesi", il: "Kocaeli", ilce: "Dilovası", alanHa: 260, sektor: "Kimya & Lojistik", lon: 29.538, lat: 40.788 },
  { id: "EB-35-01", adi: "İzmir Aliağa STAR Endüstri Bölgesi", il: "İzmir", ilce: "Aliağa", alanHa: 820, sektor: "Petrokimya & Enerji", lon: 26.942, lat: 38.802 }
];

const TGB_ITEMS = [
  { id: "TGB-05-01", adi: "Amasya Üniversitesi Teknopark (TGB)", il: "Amasya", ilce: "Merkez", alanHa: 12, odak: "Tarım Teknolojileri & Yazılım", lon: 35.804, lat: 40.652 },
  { id: "TGB-55-01", adi: "Samsun Teknopark (OMÜ)", il: "Samsun", ilce: "Atakum", alanHa: 24, odak: "Sağlık, Savunma & Bilişim", lon: 36.192, lat: 41.366 },
  { id: "TGB-06-01", adi: "ODTÜ Teknokent", il: "Ankara", ilce: "Çankaya", alanHa: 115, odak: "Ar-Ge, Savunma & Yapay Zeka", lon: 32.776, lat: 39.898 }
];

const TESVIK_REGIONS = [
  { id: "TESVIK-05", adi: "Amasya · 4. Bölge Yatırım Teşvik Alanı", il: "Amasya", bolgeNo: 4, kdvIstisnasi: true, sigortaPrimiYil: 6, vergiIndirimiYuzde: 30, lon: 35.833, lat: 40.654, dx: 0.35, dy: 0.22 },
  { id: "TESVIK-55", adi: "Samsun · 3. Bölge Yatırım Teşvik Alanı", il: "Samsun", bolgeNo: 3, kdvIstisnasi: true, sigortaPrimiYil: 5, vergiIndirimiYuzde: 25, lon: 36.330, lat: 41.287, dx: 0.32, dy: 0.18 },
  { id: "TESVIK-60", adi: "Tokat · 5. Bölge Yatırım Teşvik Alanı", il: "Tokat", bolgeNo: 5, kdvIstisnasi: true, sigortaPrimiYil: 7, vergiIndirimiYuzde: 40, lon: 36.550, lat: 40.317, dx: 0.30, dy: 0.20 },
  { id: "TESVIK-19", adi: "Çorum · 4. Bölge Yatırım Teşvik Alanı", il: "Çorum", bolgeNo: 4, kdvIstisnasi: true, sigortaPrimiYil: 6, vergiIndirimiYuzde: 30, lon: 34.956, lat: 40.551, dx: 0.30, dy: 0.20 }
];

function osbToFeature(o) {
  return {
    type: "Feature",
    id: o.id,
    properties: {
      id: o.id,
      adi: o.adi,
      il: o.il,
      ilce: o.ilce,
      toplamParsel: o.toplamParsel,
      bosSanayiParsel: o.bosSanayiParsel,
      dolulukOrani: o.dolulukOrani,
      durum: o.durum,
      alanHa: o.alanHa,
      center: [o.lon, o.lat]
    },
    geometry: makeBoxPolygon(o.lon, o.lat, 0.015, 0.011)
  };
}

export function getMeydipLayers() {
  const osb = {
    type: "FeatureCollection",
    features: OSB_ITEMS.map(osbToFeature)
  };
  const eb = {
    type: "FeatureCollection",
    features: EB_ITEMS.map((item) => ({
      type: "Feature",
      id: item.id,
      properties: { ...item, center: [item.lon, item.lat] },
      geometry: makeBoxPolygon(item.lon, item.lat, 0.018, 0.012)
    }))
  };
  const tgb = {
    type: "FeatureCollection",
    features: TGB_ITEMS.map((item) => ({
      type: "Feature",
      id: item.id,
      properties: { ...item, center: [item.lon, item.lat] },
      geometry: makeBoxPolygon(item.lon, item.lat, 0.008, 0.006)
    }))
  };
  const tesvik = {
    type: "FeatureCollection",
    features: TESVIK_REGIONS.map((item) => ({
      type: "Feature",
      id: item.id,
      properties: { ...item, center: [item.lon, item.lat] },
      geometry: makeBoxPolygon(item.lon, item.lat, item.dx, item.dy)
    }))
  };

  return {
    kaynak: "MEYDİP Sanayi Alanları & Yatırım Teşvik Veri Katmanı",
    toplamOsbTurkiye: 374,
    layers: [
      { id: "osb", ad: "Organize Sanayi Bölgeleri (OSB)", count: osb.features.length, color: "#6366f1" },
      { id: "eb", ad: "Endüstri Bölgeleri (EB)", count: eb.features.length, color: "#0ea5e9" },
      { id: "tgb", ad: "Teknoloji Geliştirme Bölgeleri (TGB)", count: tgb.features.length, color: "#14b8a6" },
      { id: "tesvik", ad: "Yatırım Teşvik Bölgeleri (1–6)", count: tesvik.features.length, color: "#f59e0b" }
    ],
    osb,
    eb,
    tgb,
    tesvik
  };
}

export function searchOsb({ q = "", bosOnly = false } = {}) {
  const cleanQ = fold(q);
  const onlyEmpty = bosOnly === true || bosOnly === "1" || bosOnly === "true";

  const filtered = OSB_ITEMS.filter((o) => {
    if (onlyEmpty && !(o.bosSanayiParsel > 0)) return false;
    if (cleanQ) {
      const hay = fold(`${o.adi} ${o.il} ${o.ilce} ${o.durum}`);
      if (!hay.includes(cleanQ)) return false;
    }
    return true;
  });

  return {
    toplam: filtered.length,
    toplamTurkiyeOsb: 374,
    bosOnly: onlyEmpty,
    items: filtered.map((o) => ({
      id: o.id,
      adi: o.adi,
      il: o.il,
      ilce: o.ilce,
      toplamParsel: o.toplamParsel,
      bosSanayiParsel: o.bosSanayiParsel,
      dolulukOrani: o.dolulukOrani,
      durum: o.durum,
      alanHa: o.alanHa,
      center: [o.lon, o.lat]
    })),
    geojson: {
      type: "FeatureCollection",
      features: filtered.map(osbToFeature)
    }
  };
}

export function findNearestOsb(lng = 35.8331, lat = 40.6539) {
  const nLng = Number(lng);
  const nLat = Number(lat);
  if (!Number.isFinite(nLng) || !Number.isFinite(nLat)) return null;

  let best = null;
  let bestDistM = Infinity;
  for (const o of OSB_ITEMS) {
    const d = haversineDistanceM([nLng, nLat], [o.lon, o.lat]);
    if (d < bestDistM) {
      bestDistM = d;
      best = o;
    }
  }
  if (!best) return null;
  return {
    id: best.id,
    adi: best.adi,
    il: best.il,
    ilce: best.ilce,
    mesafeKm: Number((bestDistM / 1000).toFixed(1)),
    bosSanayiParsel: best.bosSanayiParsel,
    dolulukOrani: best.dolulukOrani,
    durum: best.durum,
    center: [best.lon, best.lat]
  };
}

export function getCevreRiskOverlays() {
  const layers = [
    { id: "taskin", ad: "Dere Taşkın Koridoru (Yeşilırmak)", kategori: "Hidroloji", color: "#2563eb", opacity: 0.42 },
    { id: "heyelan", ad: "Heyelan Duyarlılık Alanları", kategori: "Jeoteknik", color: "#ea580c", opacity: 0.40 },
    { id: "deprem", ad: "Deprem Tehlikesi (KAFZ & PGA)", kategori: "Sismik", color: "#dc2626", opacity: 0.45 },
    { id: "zemin", ad: "Tahmini Zemin Sınıfı (Vs30 / ZA-ZE)", kategori: "Zemin", color: "#9333ea", opacity: 0.36 },
    { id: "ortu", ad: "Arazi Örtüsü (Tarım / Orman / Yerleşim)", kategori: "Arazi", color: "#16a34a", opacity: 0.34 },
    { id: "yapi", ad: "Yapılaşma Yoğunluğu Isı Katmanı", kategori: "Şehircilik", color: "#64748b", opacity: 0.38 },
    { id: "ruzgar", ad: "Rüzgar / RES Potansiyel Kuşağı", kategori: "Enerji", color: "#06b6d4", opacity: 0.36 },
    { id: "ilgi", ad: "Çevresel İlgi / Sit & Büyük Ova Koruma", kategori: "Koruma", color: "#ca8a04", opacity: 0.38 },
    { id: "trafo", ad: "Enerji İletim & Trafo Merkezleri (TEİAŞ)", kategori: "Altyapı", color: "#facc15", opacity: 0.70 }
  ];

  const featuresByLayer = {
    taskin: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { layer: "taskin", ad: "Yeşilırmak Merkez Taşkın Koridoru", risk: "Yüksek (Q100)", aciklama: "Dere yatağı 100 yıllık taşkın tampon bandı" },
          geometry: makeBoxPolygon(35.829, 40.652, 0.045, 0.004)
        },
        {
          type: "Feature",
          properties: { layer: "taskin", ad: "Tersakan Çayı Suluova Taşkın Zonu", risk: "Orta (Q50)", aciklama: "Suluova tarımsal drenaj koridoru" },
          geometry: makeBoxPolygon(35.648, 40.828, 0.035, 0.004)
        }
      ]
    },
    heyelan: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { layer: "heyelan", ad: "Ferhat Dağı / Harşena Kuzey Yamacı", risk: "Orta-Yüksek", aciklama: "Eğim %18+ yamaç duraylılığı izleme alanı" },
          geometry: makeBoxPolygon(35.828, 40.665, 0.018, 0.008)
        },
        {
          type: "Feature",
          properties: { layer: "heyelan", ad: "Taşova Kuzey Orman Eşiği", risk: "Orta", aciklama: "Killi marn formasyonu eğimli kesim" },
          geometry: makeBoxPolygon(36.322, 40.775, 0.024, 0.010)
        }
      ]
    },
    deprem: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { layer: "deprem", ad: "Kuzey Anadolu Fay Zonu (KAFZ) - Amasya Segmenti", pga: "0.42g", derece: "1-2. Derece" },
          geometry: {
            type: "LineString",
            coordinates: [
              [35.21, 40.86],
              [35.47, 40.84],
              [35.68, 40.78],
              [35.92, 40.70],
              [36.32, 40.76],
              [36.58, 40.68]
            ]
          }
        }
      ]
    },
    zemin: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { layer: "zemin", ad: "Yeşilırmak Alüvyon Zemin (ZD · Vs30 ~240 m/s)", sinif: "ZD", vs30: 240 },
          geometry: makeBoxPolygon(35.833, 40.652, 0.032, 0.010)
        },
        {
          type: "Feature",
          properties: { layer: "zemin", ad: "Merzifon Ovası Killi-Tınlı Zemin (ZC · Vs30 ~390 m/s)", sinif: "ZC", vs30: 390 },
          geometry: makeBoxPolygon(35.461, 40.873, 0.040, 0.022)
        }
      ]
    },
    ortu: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { layer: "ortu", ad: "Suluova Mutlak Sulu Tarım Örtüsü", sinif: "CORINE 212" },
          geometry: makeBoxPolygon(35.648, 40.831, 0.055, 0.030)
        },
        {
          type: "Feature",
          properties: { layer: "ortu", ad: "Amasya Kentsel Yerleşim Alanı", sinif: "CORINE 111/112" },
          geometry: makeBoxPolygon(35.833, 40.654, 0.022, 0.014)
        }
      ]
    },
    yapi: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { layer: "yapi", ad: "Amasya Merkez Yoğun Yapılaşma Çekirdeği", yogunluk: "Yüksek (%68 yapı)" },
          geometry: makeBoxPolygon(35.831, 40.653, 0.015, 0.010)
        },
        {
          type: "Feature",
          properties: { layer: "yapi", ad: "Merzifon Bahçelievler Gelişim Zonu", yogunluk: "Orta-Yüksek (%54 yapı)" },
          geometry: makeBoxPolygon(35.461, 40.873, 0.018, 0.012)
        }
      ]
    },
    ruzgar: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { layer: "ruzgar", ad: "Merzifon-Gümüşhacıköy RES Koridoru", ortHizMs: 6.8, sinif: "Uygun (Sınıf 3)" },
          geometry: makeBoxPolygon(35.33, 40.88, 0.045, 0.025)
        }
      ]
    },
    ilgi: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { layer: "ilgi", ad: "Amasya Tarihi Kent & Harşena Koruma Alanı", tur: "Arkeolojik & Kentsel Sit" },
          geometry: makeBoxPolygon(35.830, 40.657, 0.010, 0.006)
        },
        {
          type: "Feature",
          properties: { layer: "ilgi", ad: "Merzifon-Suluova Büyük Ova Koruma Sınırı", tur: "5403 Büyük Ova" },
          geometry: makeBoxPolygon(35.56, 40.84, 0.09, 0.04)
        }
      ]
    },
    trafo: {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { layer: "trafo", ad: "Amasya TM (154 kV)", kapasiteMva: 100, isletmeci: "TEİAŞ" },
          geometry: { type: "Point", coordinates: [35.868, 40.662] }
        },
        {
          type: "Feature",
          properties: { layer: "trafo", ad: "Merzifon OSB TM (154 kV)", kapasiteMva: 125, isletmeci: "TEİAŞ" },
          geometry: { type: "Point", coordinates: [35.432, 40.861] }
        },
        {
          type: "Feature",
          properties: { layer: "trafo", ad: "Suluova Besi TM (154/34.5 kV)", kapasiteMva: 80, isletmeci: "TEİAŞ" },
          geometry: { type: "Point", coordinates: [35.631, 40.838] }
        }
      ]
    }
  };

  return {
    layers,
    featuresByLayer
  };
}

function deterministicHashOffset(idStr) {
  const s = String(idStr || "0");
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const normLon = (((h >>> 0) % 1000) / 1000 - 0.5) * 0.016; // +-0.008 deg
  const normLat = ((((h >>> 10) % 1000) / 1000) - 0.5) * 0.016; // +-0.008 deg
  return [Number(normLon.toFixed(5)), Number(normLat.toFixed(5))];
}

function resolveIhaleCentroid(ihale) {
  const ilFold = fold(ihale.il);
  const ilceFold = fold(ihale.ilce);

  let baseCenter = null;
  if (ilFold === "amasya") {
    const dist = AMASYA_ILCELER.find((d) => fold(d.ad) === ilceFold || fold(d.id) === ilceFold);
    if (dist?.center) baseCenter = dist.center;
  }
  if (!baseCenter) {
    const ilObj = TURKIYE_ILLER.find((x) => fold(x.ad) === ilFold);
    if (ilObj?.center) baseCenter = ilObj.center;
  }
  if (!baseCenter) baseCenter = [35.8331, 40.6539];

  const [dLon, dLat] = deterministicHashOffset(ihale.id || ihale.dosya_no || ihale.mahalle);
  return [
    Number((baseCenter[0] + dLon).toFixed(6)),
    Number((baseCenter[1] + dLat).toFixed(6))
  ];
}

export function getIhalelerGeoJson({ il = "", tur = "", q = "" } = {}) {
  const rows = listIhaleler({ il, tur, q });
  const features = rows.map((row) => {
    const coords = resolveIhaleCentroid(row);
    const birimM2 = row.m2 > 0 ? Math.round(row.muhammen_bedel / row.m2) : 0;
    return {
      type: "Feature",
      id: row.id,
      properties: {
        ...row,
        birimM2,
        center: coords
      },
      geometry: {
        type: "Point",
        coordinates: coords
      }
    };
  });

  return {
    type: "FeatureCollection",
    toplam: features.length,
    features
  };
}

export function matchIhalelerForParcel({ il = "", ilce = "", mahalle = "", ada = "", parsel = "", lng = null, lat = null } = {}) {
  const all = listIhaleler({});
  const ilF = fold(il);
  const ilceF = fold(ilce);
  const mahF = fold(mahalle);

  const matches = all
    .map((ih) => {
      let score = 0;
      const reasons = [];
      if (ilF && fold(ih.il) === ilF) {
        score += 35;
        reasons.push("Aynı il");
      }
      if (ilceF && fold(ih.ilce) === ilceF) {
        score += 40;
        reasons.push("Aynı ilçe");
      }
      if (mahF && ih.mahalle && fold(ih.mahalle).includes(mahF)) {
        score += 25;
        reasons.push("Mahalle eşleşmesi");
      }
      const center = resolveIhaleCentroid(ih);
      let mesafeKm = null;
      if (Number.isFinite(Number(lng)) && Number.isFinite(Number(lat))) {
        mesafeKm = Number((haversineDistanceM([Number(lng), Number(lat)], center) / 1000).toFixed(1));
        if (mesafeKm <= 15) score += 10;
      }
      return {
        ...ih,
        birimM2: ih.m2 > 0 ? Math.round(ih.muhammen_bedel / ih.m2) : 0,
        center,
        mesafeKm,
        eslesmeSkoru: score,
        eslesmeNedeni: reasons.join(" · ") || "Bölgesel emsal ihalesi"
      };
    })
    .filter((x) => x.eslesmeSkoru >= 35 || (x.mesafeKm !== null && x.mesafeKm <= 35))
    .sort((a, b) => b.eslesmeSkoru - a.eslesmeSkoru);

  const birimPrices = all
    .filter((x) => x.m2 > 0 && x.muhammen_bedel > 0 && (!ilF || fold(x.il) === ilF))
    .map((x) => Math.round(x.muhammen_bedel / x.m2))
    .sort((a, b) => a - b);

  const pickP = (p) => {
    if (!birimPrices.length) return 0;
    return birimPrices[Math.min(birimPrices.length - 1, Math.floor((birimPrices.length - 1) * p))];
  };

  return {
    kriter: { il, ilce, mahalle, ada, parsel },
    toplam: matches.length,
    eslesmeler: matches,
    tarihselBant: {
      p25: pickP(0.25),
      p50: pickP(0.50),
      p75: pickP(0.75)
    }
  };
}
