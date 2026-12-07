// Amasya KEOS e-İmar & Belediye İmar Matrisi + Yatırım Potansiyeli Skoru (1-100) Adaptörü
const AMASYA_KEOS_MATRIX = {
  merkez: {
    keosUrl: "https://keos.amasya.bel.tr/imardurumu/",
    mahalleler: {
      "hacı ilyas": { nizam: "Ayrık Nizam 4 Kat (A-4)", taks: 0.35, kaks: 1.40, hmax: 12.5, on: 5, yan: 3, arka: 3 },
      "helkis": { nizam: "Konut + Ticaret 4 Kat (A-4)", taks: 0.35, kaks: 1.40, hmax: 12.5, on: 5, yan: 3, arka: 3 },
      "akbilek": { nizam: "Bitişik Nizam 5 Kat (B-5)", taks: 0.40, kaks: 2.00, hmax: 15.5, on: 5, yan: 0, arka: 3 },
      "ellibeşevler": { nizam: "Ayrık Nizam 4 Kat (A-4)", taks: 0.30, kaks: 1.20, hmax: 12.5, on: 5, yan: 3, arka: 3 },
      "dere": { nizam: "Tarihi Aks Koruma Amaçlı (3 Kat)", taks: 0.40, kaks: 1.20, hmax: 9.5, on: 3, yan: 0, arka: 3 },
      "savadiye": { nizam: "Bitişik Nizam 4 Kat (B-4)", taks: 0.40, kaks: 1.60, hmax: 12.5, on: 5, yan: 0, arka: 3 },
      "bahçeleriçi": { nizam: "Ayrık Nizam 5 Kat (A-5)", taks: 0.35, kaks: 1.75, hmax: 15.5, on: 5, yan: 3, arka: 3 }
    }
  },
  merzifon: {
    keosUrl: "https://keos.merzifon.bel.tr/",
    mahalleler: {
      "bahçelievler": { nizam: "Bitişik Nizam 5 Kat (TİCK)", taks: 0.45, kaks: 2.10, hmax: 16.5, on: 5, yan: 0, arka: 3 },
      "sofular": { nizam: "Ayrık Nizam 4 Kat (A-4)", taks: 0.35, kaks: 1.40, hmax: 12.5, on: 5, yan: 3, arka: 3 }
    }
  },
  suluova: {
    keosUrl: "https://eimar.suluova.bel.tr/",
    mahalleler: {
      "orta mahalle": { nizam: "Ayrık Nizam 4 Kat (A-4)", taks: 0.35, kaks: 1.40, hmax: 12.5, on: 5, yan: 3, arka: 3 },
      "yeni mahalle": { nizam: "Küçük Sanayi / Ticaret E=0.80", taks: 0.40, kaks: 0.80, hmax: 9.5, on: 5, yan: 3, arka: 3 }
    }
  },
  taşova: { keosUrl: "https://www.tasova.bel.tr/", mahalleler: {} },
  gümüşhacıköy: { keosUrl: "https://www.gumushacikoy.bel.tr/", mahalleler: {} },
  göynücek: { keosUrl: "https://www.goynucek.bel.tr/", mahalleler: {} },
  hamamözü: { keosUrl: "https://www.hamamozu.bel.tr/", mahalleler: {} }
};

async function probeKeosReachable(url) {
  try {
    const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(2000) });
    return res.ok || res.status < 500;
  } catch {
    return false;
  }
}

export function computeInvestmentScore(parcel) {
  let score = 58;
  const kaks = Number(parcel.kaks || 0.5);
  const slope = Number(parcel.egimYuzde || 4);
  const alan = Number(parcel.alanM2 || 500);
  const il = (parcel.il || "").toLowerCase();

  if (!parcel.kanun5403) score += 14;
  if (kaks >= 1.4) score += 10;
  else if (kaks >= 0.8) score += 5;

  if (slope <= 5) score += 8;
  else if (slope > 12) score -= 9;

  if (alan >= 1000 && alan <= 5000) score += 6;
  if (il.includes("amasya") || il.includes("istanbul") || il.includes("ankara")) score += 4;

  return Math.max(25, Math.min(98, Math.round(score)));
}

export async function enrichWithKeosImar(parcel) {
  if (!parcel) return null;
  const ilLower = (parcel.il || "").toLowerCase();
  const ilceLower = (parcel.ilce || "").toLowerCase();
  const mahLower = (parcel.mahalle || "").toLowerCase().replace(/\s*mah\.?$/i, "").trim();

  let keosUrl = process.env.KEOS_BASE_URL ? `${process.env.KEOS_BASE_URL}/imardurumu/` : "https://keos.amasya.bel.tr/imardurumu/";
  let rule = null;

  if (ilLower.includes("amasya")) {
    const dist = AMASYA_KEOS_MATRIX[ilceLower] || AMASYA_KEOS_MATRIX.merkez;
    keosUrl = dist.keosUrl;
    rule = dist.mahalleler?.[mahLower] || null;
  }

  const isTarim = Boolean(parcel.kanun5403);
  const taks = isTarim ? 0.05 : Number(rule?.taks ?? parcel.taks ?? 0.35);
  const kaks = isTarim ? 0.10 : Number(rule?.kaks ?? parcel.kaks ?? 1.40);
  const hmax = isTarim ? 6.5 : Number(rule?.hmax ?? parcel.hmax ?? 12.5);
  const nizam = isTarim
    ? "Tarım / Plansız Alan (5403 Sayılı Kanun)"
    : rule?.nizam || parcel.imarDurumu || "Belediye e-İmar Planlı Alan";

  const keosOnline = ilLower.includes("amasya") ? await probeKeosReachable(keosUrl) : false;
  const yatirimSkoru = computeInvestmentScore({ ...parcel, taks, kaks });

  return {
    ...parcel,
    taks,
    kaks,
    hmax,
    imarDurumu: nizam,
    yatirimSkoru,
    keos: {
      kaynak: rule ? "Amasya KEOS Mahalle İmar Matrisi" : "Belediye e-İmar / 3194 Varsayılanı",
      keosUrl,
      keosCanliErisim: keosOnline,
      nizam,
      taks,
      kaks,
      hmax,
      cekmeOnM: rule?.on ?? 5,
      cekmeYanM: rule?.yan ?? 3,
      cekmeArkaM: rule?.arka ?? 3,
      yatirimSkoru
    }
  };
}
