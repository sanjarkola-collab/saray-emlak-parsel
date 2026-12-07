// Tarım (5403), Tarımsal Yapı & Ürün Uygunluk, GES Enerji, 1/100.000 ÇDP/e-Plan,
// Ulaşım/Kadastral Yol Beyanı ve İzahatlı Parsel Fiyat Kartı Modülü
import { AMASYA_ILCELER, TURKIYE_ILLER } from "../../js/data/turkiye-81.js";
import { fold } from "../../js/lib/search-parse.js";
import { haversineDistanceM } from "./kadastro-cbs.mjs";
import { findNearestOsb } from "./meydip-data.mjs";

export const TARIM_5403_NORMLAR = {
  varsayilan: {
    il: "Türkiye Geneli",
    ilce: "Varsayılan",
    suluDa: 20, // 20.000 m² (20 da)
    kuruDa: 20,
    dikiliDa: 5, // 5.000 m²
    ortualtiDa: 3, // 3.000 m²
    buyukOva: false,
    not: "5403 sayılı Kanun Madde 8/A kapsamında asgari tarımsal arazi büyüklüğü altında bölünme yapılamaz."
  },
  amasya: {
    merkez: { il: "Amasya", ilce: "Merkez", suluDa: 60, kuruDa: 120, dikiliDa: 10, ortualtiDa: 3, buyukOva: true, not: "Amasya Merkez Büyük Ova Koruma Alanı sınırları içinde tarım dışı kullanım Tarım ve Orman Bakanlığı iznine tabidir." },
    merzifon: { il: "Amasya", ilce: "Merzifon", suluDa: 65, kuruDa: 140, dikiliDa: 10, ortualtiDa: 3, buyukOva: true, not: "Merzifon Ovası Büyük Ova Koruma Alanı; sulu tarım parsellerinde 65 da yeter gelirli büyüklük uygulanır." },
    suluova: { il: "Amasya", ilce: "Suluova", suluDa: 60, kuruDa: 130, dikiliDa: 10, ortualtiDa: 3, buyukOva: true, not: "Suluova Ovası Büyük Ova Koruma Alanı; hayvancılık/besi yapıları için İl Tarım uygunluk görüşü gerekir." },
    tasova: { il: "Amasya", ilce: "Taşova", suluDa: 55, kuruDa: 115, dikiliDa: 10, ortualtiDa: 3, buyukOva: true, not: "Taşova Yeşilırmak Havzası; dikili tarım (bamya, elma, ceviz) için asgari 10 da normu uygulanır." },
    goynucek: { il: "Amasya", ilce: "Göynücek", suluDa: 65, kuruDa: 145, dikiliDa: 10, ortualtiDa: 3, buyukOva: false, not: "Göynücek Çekerek Havzası; kuru tarım ve mera komşuluğu kontrolü önerilir." },
    gumushacikoy: { il: "Amasya", ilce: "Gümüşhacıköy", suluDa: 60, kuruDa: 135, dikiliDa: 10, ortualtiDa: 3, buyukOva: false, not: "Gümüşhacıköy tarım havzası; sulama kooperatifi ve eğim durumu yapı ruhsatında etkilidir." },
    hamamozu: { il: "Amasya", ilce: "Hamamözü", suluDa: 55, kuruDa: 125, dikiliDa: 10, ortualtiDa: 3, buyukOva: false, not: "Hamamözü kırsal tarım bölgesi; orman bitişikliği ve kadastral yol kontrolü önceliklidir." }
  }
};

const TARIM_YAPI_KURALLARI = {
  bagEvi: { ad: "Bağ / Çiftlik Evi", emsal: 0.05, maxM2: 250, minParselM2: 5000, izin: "İl Tarım ve Orman Müd. + Belediye / İl Özel İdare" },
  depo: { ad: "Tarımsal Depo / Hangar", emsal: 0.20, maxM2: 2500, minParselM2: 3000, izin: "İl Tarım ve Orman Müd. + Ruhsat Merci" },
  ahir: { ad: "Ahır / Ağıl / Besi Tesisi", emsal: 0.20, maxM2: 3500, minParselM2: 5000, izin: "İl Tarım + Çevre Şehircilik (ÇED Görüşü)" },
  sera: { ad: "Örtüaltı Sera Tesisi", emsal: 0.80, maxM2: 25000, minParselM2: 1000, izin: "İl Tarım ve Orman Müd. Proje Onayı" },
  sogukHava: { ad: "Soğuk Hava Deposu", emsal: 0.15, maxM2: 2000, minParselM2: 5000, izin: "İl Tarım + İmar / İl Özel İdare" }
};

export function getTarimNormlar(il = "Amasya", ilce = "") {
  const ilF = fold(il);
  const ilceF = fold(ilce);
  let norm = { ...TARIM_5403_NORMLAR.varsayilan, il: il || "Türkiye Geneli", ilce: ilce || "Genel" };
  if (ilF === "amasya" && ilceF && TARIM_5403_NORMLAR.amasya[ilceF]) {
    norm = { ...TARIM_5403_NORMLAR.amasya[ilceF] };
  }
  return {
    ok: true,
    norm,
    asgariM2: {
      sulu: norm.suluDa * 1000,
      kuru: norm.kuruDa * 1000,
      dikili: norm.dikiliDa * 1000,
      ortualti: norm.ortualtiDa * 1000
    },
    yapiKurallari: TARIM_YAPI_KURALLARI
  };
}

function scoreCrop(crop, { rakimM, egimPct, baki, il, alanM2 }) {
  let skor = crop.base;
  const nedenler = [];

  if (rakimM >= crop.minAlt && rakimM <= crop.maxAlt) {
    skor += 14;
    nedenler.push(`Rakım (${Math.round(rakimM)} m) ideal aralıkta`);
  } else {
    const dist = rakimM < crop.minAlt ? crop.minAlt - rakimM : rakimM - crop.maxAlt;
    const pen = Math.min(35, Math.round(dist / 25));
    skor -= pen;
    nedenler.push(`Rakım ideal (${crop.minAlt}–${crop.maxAlt} m) dışında`);
  }

  if (egimPct <= crop.maxSlope) {
    skor += 8;
    nedenler.push(`Eğim (%${egimPct.toFixed(1)}) uygun`);
  } else {
    skor -= Math.min(25, Math.round((egimPct - crop.maxSlope) * 1.6));
    nedenler.push(`Eğim (%${egimPct.toFixed(1)}) yüksek, teraslama gerekebilir`);
  }

  const bakiF = fold(baki || "");
  if (["guney", "guneydogu", "guneybati", "dogu"].some((b) => bakiF.includes(b))) {
    skor += 6;
    nedenler.push("Güneşlenme / bakı avantajlı");
  }

  if (crop.amasyaBonus && fold(il).includes("amasya")) {
    skor += crop.amasyaBonus;
    nedenler.push("Amasya iklim ve toprak havzasına uyumlu");
  }

  if (alanM2 >= crop.minM2) {
    skor += 4;
  } else {
    skor -= 8;
    nedenler.push(`Ekonomik işletme ölçeği için ≥${crop.minM2.toLocaleString("tr-TR")} m² önerilir`);
  }

  skor = Math.max(15, Math.min(98, Math.round(skor)));
  const sinif = skor >= 80 ? "Çok Uygun" : skor >= 65 ? "Uygun" : skor >= 48 ? "Orta / Koşullu" : "Sınırlı";
  return { ad: crop.ad, skor, sinif, gerekce: nedenler.join(" · ") };
}

const CROP_PROFILES = [
  { ad: "Amasya Elması", base: 68, minAlt: 250, maxAlt: 1150, maxSlope: 15, minM2: 3000, amasyaBonus: 14 },
  { ad: "Ceviz", base: 66, minAlt: 300, maxAlt: 1350, maxSlope: 22, minM2: 5000, amasyaBonus: 8 },
  { ad: "Badem", base: 64, minAlt: 200, maxAlt: 1200, maxSlope: 24, minM2: 4000, amasyaBonus: 5 },
  { ad: "Kiraz", base: 65, minAlt: 350, maxAlt: 1300, maxSlope: 18, minM2: 3000, amasyaBonus: 9 },
  { ad: "Bağ / Üzüm", base: 63, minAlt: 150, maxAlt: 1050, maxSlope: 25, minM2: 2500, amasyaBonus: 6 },
  { ad: "Zeytin", base: 52, minAlt: 0, maxAlt: 450, maxSlope: 24, minM2: 3000, amasyaBonus: -14 },
  { ad: "Buğday / Arpa", base: 66, minAlt: 100, maxAlt: 1600, maxSlope: 12, minM2: 10000, amasyaBonus: 5 },
  { ad: "Mısır", base: 60, minAlt: 0, maxAlt: 950, maxSlope: 8, minM2: 8000, amasyaBonus: 6 },
  { ad: "Ayçiçeği", base: 62, minAlt: 100, maxAlt: 1100, maxSlope: 10, minM2: 8000, amasyaBonus: 6 },
  { ad: "Lavanta & Arıcılık", base: 64, minAlt: 350, maxAlt: 1650, maxSlope: 28, minM2: 2000, amasyaBonus: 5 }
];

export function hesaplaTarimAnalizi({
  il = "Amasya",
  ilce = "Merkez",
  alanM2 = 5000,
  nitelik = "Tarla",
  rakimM = 420,
  egimPct = 5.2,
  baki = "Güney",
  tarimSinifi = "kuru"
} = {}) {
  const m2 = Math.max(100, Number(alanM2) || 5000);
  const { norm, asgariM2 } = getTarimNormlar(il, ilce);
  const nitelikF = fold(nitelik);
  const isTarimVasfi = /(tarla|bag|bahce|zeytin|findik|sera|ekili|dikili|ziraat)/.test(nitelikF) || !/(arsa|konut|ticari|sanayi)/.test(nitelikF);

  const esikM2 = tarimSinifi === "sulu" ? asgariM2.sulu : tarimSinifi === "dikili" ? asgariM2.dikili : asgariM2.kuru;
  const bolunebilirMi = m2 >= esikM2 * 2;
  const hisseliSatisUyari = m2 < 20000 && isTarimVasfi;

  const yapilar = Object.entries(TARIM_YAPI_KURALLARI).map(([key, r]) => {
    const uygun = isTarimVasfi && m2 >= r.minParselM2;
    const hakM2 = uygun ? Math.min(r.maxM2, Math.round(m2 * r.emsal)) : 0;
    return {
      id: key,
      ad: r.ad,
      uygun,
      hakM2,
      emsalPct: Math.round(r.emsal * 100),
      minParselM2: r.minParselM2,
      izin: r.izin,
      neden: uygun ? `${hakM2.toLocaleString("tr-TR")} m²'ye kadar müsaade değerlendirilebilir` : `Asgari ${r.minParselM2.toLocaleString("tr-TR")} m² tarım parseli gerekir`
    };
  });

  const urunler = CROP_PROFILES.map((c) =>
    scoreCrop(c, { rakimM: Number(rakimM) || 420, egimPct: Number(egimPct) || 5, baki, il, alanM2: m2 })
  ).sort((a, b) => b.skor - a.skor);

  return {
    ok: true,
    il: norm.il,
    ilce: norm.ilce,
    alanM2: m2,
    isTarimVasfi,
    buyukOva: norm.buyukOva,
    buyukOvaNotu: norm.not,
    asgariSuluM2: asgariM2.sulu,
    asgariKuruM2: asgariM2.kuru,
    asgariDikiliM2: asgariM2.dikili,
    asgariOrtualtiM2: asgariM2.ortualti,
    bolunebilirMi,
    hisseliSatisUyari,
    bolunmeOzeti: bolunebilirMi
      ? "Parsel büyüklüğü ifraz / bölünme eşiğinin üzerinde; teknik proje ile değerlendirilebilir."
      : `5403 Sayılı Kanun gereği asgari bölünmez büyüklük (${(esikM2 / 1000).toFixed(0)} da) altında ifraz yapılamaz; bütün olarak devredilir.`,
    yapilar,
    urunler
  };
}

const SOLAR_MONTH_WEIGHTS = [
  { ay: "Oca", w: 0.048 },
  { ay: "Şub", w: 0.058 },
  { ay: "Mar", w: 0.082 },
  { ay: "Nis", w: 0.095 },
  { ay: "May", w: 0.112 },
  { ay: "Haz", w: 0.122 },
  { ay: "Tem", w: 0.128 },
  { ay: "Ağu", w: 0.118 },
  { ay: "Eyl", w: 0.093 },
  { ay: "Eki", w: 0.068 },
  { ay: "Kas", w: 0.044 },
  { ay: "Ara", w: 0.032 }
];

export function hesaplaEnerjiFizibilite({
  alanM2 = 5000,
  gesKwhKwp = 1480,
  egimPct = 6,
  baki = "Güney",
  nitelik = "Tarla",
  mod = "lisanssiz_satis"
} = {}) {
  const m2 = Math.max(200, Number(alanM2) || 5000);
  const verim = Math.max(900, Math.min(2000, Number(gesKwhKwp) || 1480));
  const kullanimOrani = Number(egimPct) > 15 ? 0.58 : 0.72;
  const kullanilabilirM2 = Math.round(m2 * kullanimOrani);
  const kuruluKwp = Math.max(5, Math.round(kullanilabilirM2 / 16));
  const kuruluMwp = Number((kuruluKwp / 1000).toFixed(3));
  const panelSayisi = Math.round((kuruluKwp * 1000) / 550);

  const bakiF = fold(baki || "");
  const bakiCarpan = bakiF.includes("guney") ? 1.03 : bakiF.includes("kuzey") ? 0.91 : 0.98;
  const yillikMwh = Number(((kuruluKwp * verim * bakiCarpan) / 1000).toFixed(1));

  const aylikProfil = SOLAR_MONTH_WEIGHTS.map((m) => ({
    ay: m.ay,
    mwh: Number((yillikMwh * m.w).toFixed(2))
  }));

  const usdKuru = 34.5;
  const birimCapexUsdKwp = kuruluKwp >= 500 ? 640 : 760;
  const yatirimUsd = Math.round(kuruluKwp * birimCapexUsdKwp);
  const yatirimTl = Math.round(yatirimUsd * usdKuru);

  // 3 işletme modu
  const birimSatisTlKwh = mod === "oz_tuketim" ? 4.2 : mod === "arazi_kiralama" ? 0 : 3.15;
  const yillikGelirTl =
    mod === "arazi_kiralama"
      ? Math.round((m2 / 1000) * 14500)
      : Math.round(yillikMwh * 1000 * birimSatisTlKwh * 0.92);
  const geriDonusYil =
    mod === "arazi_kiralama"
      ? 0
      : yillikGelirTl > 0
      ? Number((yatirimTl / yillikGelirTl).toFixed(1))
      : 0;

  const nitelikF = fold(nitelik);
  const tarimGesDurum = /(tarla|bag|bahce|mera)/.test(nitelikF)
    ? "Tarım arazisinde GES için İl Tarım Müd. 'Marjinal Tarım Arazisi' kararı ve trafo kapasite uygunluğu gerekir."
    : "İmarlı/sanayi/ham toprak parsellerde çatı veya arazi GES ön izni daha hızlı ilerler.";

  return {
    ok: true,
    mod,
    alanM2: m2,
    kullanilabilirM2,
    kuruluKwp,
    kuruluMwp,
    panelSayisi,
    verimKwhKwp: verim,
    yillikMwh,
    aylikProfil,
    yatirimUsd,
    yatirimTl,
    yillikGelirTl,
    geriDonusYil,
    tarimGesDurum,
    modlar: [
      { id: "oz_tuketim", ad: "Öz Tüketim (5.1.h)", birimTlKwh: 4.2 },
      { id: "lisanssiz_satis", ad: "Lisanssız Satış (YEKDEM)", birimTlKwh: 3.15 },
      { id: "arazi_kiralama", ad: "GES Arazi Kiralama", birimTlKwh: 0 }
    ]
  };
}

export function analizEplanCdp({
  il = "Amasya",
  ilce = "Merkez",
  mahalle = "",
  imarDurumu = "",
  nitelik = "Arsa",
  alanM2 = 1000,
  lng = 35.8331,
  lat = 40.6539
} = {}) {
  const txt = fold(`${imarDurumu} ${nitelik} ${mahalle}`);
  let cdpSinifi = "Kentsel Gelişme / Konut Alanı";
  let cdpKodu = "KGA";
  let planOlcegi = "1/100.000 Çevre Düzeni Planı + 1/5.000 NİP";
  let kisitlar = ["Yol cephesi ve altyapı katılım payı belediye meclis kararına tabidir."];

  if (/(sanayi|osb|endustri|fabrika|depo)/.test(txt)) {
    cdpSinifi = "Sanayi ve Depolama Bölgesi";
    cdpKodu = "SAN";
    kisitlar = ["ÇED ve OSB yönetim kurulu/sanayi sicil kuralları geçerlidir."];
  } else if (/(tarla|bag|bahce|ziraat|tarim)/.test(txt)) {
    cdpSinifi = "Tarım Arazisi (5403 Koruma)";
    cdpKodu = "TAR";
    planOlcegi = "1/100.000 Çevre Düzeni Planı";
    kisitlar = ["Tarım dışı amaçlı imar değişikliği 5403 sayılı Kanun Madde 13 iznine tabidir.", "Büyük Ova sınırı kontrol edilmelidir."];
  } else if (/(orman|mera|yayla)/.test(txt)) {
    cdpSinifi = "Orman / Mera Koruma Alanı";
    cdpKodu = "ORM";
    kisitlar = ["6831 Orman Kanunu veya 4342 Mera Kanunu kapsamında yapılaşma yasağı bulunur."];
  } else if (/(ticari|karma|merkez)/.test(txt)) {
    cdpSinifi = "Ticaret + Konut Karma Merkezi";
    cdpKodu = "TİCK";
  }

  return {
    ok: true,
    il,
    ilce,
    mahalle,
    alanM2: Number(alanM2) || 1000,
    cdpSinifi,
    cdpKodu,
    planOlcegi,
    kisitlar,
    eplanUrl: "https://eplan.csb.gov.tr/",
    keosUrl: fold(il) === "amasya" ? "https://keos.amasya.bel.tr/imardurumu/" : null,
    koordinat: { lng: Number(lng) || 35.8331, lat: Number(lat) || 40.6539 }
  };
}

const ULASIM_NOKTALARI = {
  havalimani: [
    { ad: "Amasya Merzifon Havalimanı (MZH)", lon: 35.522, lat: 40.829 },
    { ad: "Samsun Çarşamba Havalimanı (SZF)", lon: 36.567, lat: 41.254 },
    { ad: "Tokat Havalimanı (TJK)", lon: 36.371, lat: 40.306 },
    { ad: "Ankara Esenboğa (ESB)", lon: 32.995, lat: 40.128 },
    { ad: "İstanbul Havalimanı (IST)", lon: 28.751, lat: 41.275 }
  ],
  otoyol: [
    { ad: "D-100 / E-80 Devlet Karayolu (Amasya Aksı)", lon: 35.818, lat: 40.661 },
    { ad: "D-100 Merzifon Kavşağı", lon: 35.465, lat: 40.868 },
    { ad: "D-100 Taşova Aksı", lon: 36.318, lat: 40.755 },
    { ad: "TEM / O-4 Otoyol Bağlantısı", lon: 29.020, lat: 41.060 },
    { ad: "Ankara Çevre Yolu (O-20)", lon: 32.810, lat: 39.960 }
  ],
  tren: [
    { ad: "TCDD Amasya Garı", lon: 35.821, lat: 40.648 },
    { ad: "TCDD Suluova İstasyonu", lon: 35.642, lat: 40.834 },
    { ad: "TCDD Samsun Garı", lon: 36.342, lat: 41.283 },
    { ad: "Ankara YHT Garı", lon: 32.843, lat: 39.936 }
  ],
  liman: [
    { ad: "Samsunport Limanı", lon: 36.351, lat: 41.292 },
    { ad: "Ünye Limanı", lon: 37.285, lat: 41.132 },
    { ad: "Ambarlı / Haydarpaşa Limanı", lon: 28.678, lat: 40.971 },
    { ad: "Mersin Limanı", lon: 34.648, lat: 36.798 }
  ]
};

function nearestTarget(list, lng, lat, kategori, renk) {
  let best = list[0];
  let bestM = Infinity;
  for (const n of list) {
    const d = haversineDistanceM([lng, lat], [n.lon, n.lat]);
    if (d < bestM) {
      bestM = d;
      best = n;
    }
  }
  const yolKm = Number(((bestM * 1.28) / 1000).toFixed(1));
  const aracDk = Math.max(2, Math.round((yolKm / 65) * 60));
  const yurumeDk = yolKm <= 4 ? Math.max(3, Math.round((yolKm / 4.5) * 60)) : null;
  return {
    kategori,
    ad: best.ad,
    mesafeKm: yolKm,
    aracDk,
    yurumeDk,
    renk,
    targetCoord: [best.lon, best.lat]
  };
}

export function hesaplaUlasimVeYol({
  lng = 35.8331,
  lat = 40.6539,
  il = "Amasya",
  ilce = "Merkez",
  parcelId = "",
  yolBeyani = null
} = {}) {
  const x = Number(lng) || 35.8331;
  const y = Number(lat) || 40.6539;

  const items = [
    nearestTarget(ULASIM_NOKTALARI.otoyol, x, y, "Ana Karayolu", "#f59e0b"),
    nearestTarget(ULASIM_NOKTALARI.havalimani, x, y, "Havalimanı", "#0ea5e9"),
    nearestTarget(ULASIM_NOKTALARI.tren, x, y, "Tren İstasyonu", "#8b5cf6"),
    nearestTarget(ULASIM_NOKTALARI.liman, x, y, "Liman", "#14b8a6")
  ];

  const osb = findNearestOsb(x, y);
  if (osb && osb.center) {
    const osbKm = Number(((osb.mesafeKm || 10) * 1.25).toFixed(1));
    items.push({
      kategori: "En Yakın OSB",
      ad: osb.ad,
      mesafeKm: osbKm,
      aracDk: Math.max(3, Math.round((osbKm / 55) * 60)),
      yurumeDk: null,
      renk: "#6366f1",
      targetCoord: osb.center
    });
  }

  const ilRec = TURKIYE_ILLER.find((p) => fold(p.ad) === fold(il));
  if (ilRec?.center) {
    const dM = haversineDistanceM([x, y], ilRec.center);
    const km = Number(((dM * 1.25) / 1000).toFixed(1));
    items.push({
      kategori: "İl Merkezi",
      ad: `${ilRec.ad} Merkez`,
      mesafeKm: km,
      aracDk: Math.max(2, Math.round((km / 48) * 60)),
      yurumeDk: km <= 4 ? Math.max(4, Math.round((km / 4.5) * 60)) : null,
      renk: "#ef4444",
      targetCoord: ilRec.center
    });
  }

  const ilceRec = AMASYA_ILCELER.find((d) => fold(d.ad) === fold(ilce));
  if (ilceRec?.center) {
    const dM = haversineDistanceM([x, y], ilceRec.center);
    const km = Number(((dM * 1.2) / 1000).toFixed(1));
    items.push({
      kategori: "İlçe Merkezi",
      ad: `${ilceRec.ad} Merkez`,
      mesafeKm: km,
      aracDk: Math.max(2, Math.round((km / 42) * 60)),
      yurumeDk: km <= 4 ? Math.max(4, Math.round((km / 4.5) * 60)) : null,
      renk: "#10b981",
      targetCoord: ilceRec.center
    });
  }

  const routesGeoJson = {
    type: "FeatureCollection",
    features: items.map((it) => ({
      type: "Feature",
      properties: { kategori: it.kategori, ad: it.ad, mesafeKm: it.mesafeKm, aracDk: it.aracDk, renk: it.renk },
      geometry: {
        type: "LineString",
        coordinates: [[x, y], it.targetCoord]
      }
    }))
  };

  const hasBeyan = yolBeyani && typeof yolBeyani.yol_var === "number";
  const yolDurumu = hasBeyan
    ? yolBeyani.yol_var === 1
      ? "Kullanıcı Beyanı: Kadastral Yola Cepheli"
      : "Kullanıcı Beyanı: Kadastral Yolu Yok (Kör Parsel)"
    : "Kadastro paftası / yol havuzu üzerinden doğrulanabilir (beyan eklenebilir)";

  return {
    ok: true,
    parcelId,
    koordinat: { lng: x, lat: y },
    items,
    routesGeoJson,
    yolKontrol: {
      durum: yolDurumu,
      beyanVar: Boolean(hasBeyan),
      yolVar: hasBeyan ? yolBeyani.yol_var === 1 : null,
      aciklama: yolBeyani?.aciklama || "",
      tarih: yolBeyani?.tarih || null
    }
  };
}

export function hesaplaParselFiyatKarti({
  il = "Amasya",
  ilce = "Merkez",
  mahalle = "",
  alanM2 = 1000,
  imarDurumu = "Konut İmarlı",
  nitelik = "Arsa",
  egimPct = 5,
  taks = 0.3,
  kaks = 1.2,
  yolVar = true,
  depremRiski = "Orta",
  piyasaM2 = 0
} = {}) {
  const m2 = Math.max(50, Number(alanM2) || 1000);
  const txt = fold(`${imarDurumu} ${nitelik}`);
  const isTarla = /(tarla|bag|bahce|ziraat)/.test(txt);

  let bazM2 = Number(piyasaM2) || 0;
  if (!bazM2) {
    const isAmasya = fold(il) === "amasya";
    if (isTarla) {
      bazM2 = isAmasya ? 340 : 280;
    } else if (/(ticari|sanayi)/.test(txt)) {
      bazM2 = isAmasya ? 8200 : 7500;
    } else {
      bazM2 = isAmasya ? 5400 : 4800;
    }
    if (fold(ilce) === "merkez") bazM2 = Math.round(bazM2 * 1.15);
  }

  const etkenler = [];
  let carpan = 1.0;

  if (!isTarla && Number(kaks) >= 1.5) {
    carpan += 0.14;
    etkenler.push({ ad: `Yüksek Emsal (KAKS ${kaks})`, etkiPct: 14, aciklama: "İnşaat hakkı birim değeri artırıyor" });
  } else if (!isTarla && Number(kaks) > 0) {
    etkenler.push({ ad: `İmar Emsali (KAKS ${kaks})`, etkiPct: 4, aciklama: "Standart yapılaşma katsayısı" });
  }

  if (Number(egimPct) > 15) {
    carpan -= 0.12;
    etkenler.push({ ad: `Yüksek Eğim (%${Number(egimPct).toFixed(1)})`, etkiPct: -12, aciklama: "Hafriyat ve istinat maliyetini artırır" });
  } else {
    carpan += 0.05;
    etkenler.push({ ad: `Düşük Eğim (%${Number(egimPct).toFixed(1)})`, etkiPct: 5, aciklama: "Ekonomik zemin ve tarım/inşaat kullanımı" });
  }

  if (yolVar === false) {
    carpan -= 0.22;
    etkenler.push({ ad: "Kadastral Yol Yok", etkiPct: -22, aciklama: "Geçit hakkı veya terk maliyeti riski" });
  } else {
    carpan += 0.06;
    etkenler.push({ ad: "Yol Cephesi Mevcut", etkiPct: 6, aciklama: "Doğrudan ulaşım ve ruhsat avantajı" });
  }

  if (fold(depremRiski).includes("yuksek")) {
    carpan -= 0.06;
    etkenler.push({ ad: "Yüksek Deprem İvmesi", etkiPct: -6, aciklama: "Zemin etüdü ve temel güçlendirme payı" });
  }

  const birimOrtaTl = Math.round(bazM2 * carpan);
  const birimMinTl = Math.round(birimOrtaTl * 0.86);
  const birimMaxTl = Math.round(birimOrtaTl * 1.16);

  return {
    ok: true,
    il,
    ilce,
    mahalle,
    alanM2: m2,
    birimMinTl,
    birimOrtaTl,
    birimMaxTl,
    toplamMinTl: Math.round(birimMinTl * m2),
    toplamOrtaTl: Math.round(birimOrtaTl * m2),
    toplamMaxTl: Math.round(birimMaxTl * m2),
    guvenSkoru: piyasaM2 ? 84 : 72,
    etkenler,
    izahat: [
      `${il} / ${ilce}${mahalle ? " · " + mahalle : ""} bölgesel baz m² değeri ve parsel katsayıları esas alınmıştır.`,
      `Net yapılaşma/verim, eğim (%${Number(egimPct).toFixed(1)}) ve yol cephesi parametreleri ile düzeltme uygulanmıştır.`,
      "Bu çıktı ön değerleme bilgisidir; resmi ekspertiz ve tapu takyidat incelemesi için Saray Emlak danışmanlarımızla teyit edilir."
    ]
  };
}
