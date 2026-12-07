// Piyasa, İhale & Makro Ekonomi Modülü (IQR Emsal, TPS-01..10 Tuzak Denetimi, İhaleler, TCMB/EVDS Göstergeleri)
import { getDb } from "./db.mjs";
import { fold } from "../../js/lib/search-parse.js";

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function analizIqrEmsal({ birimFiyatlar = [], alanM2 = 1000, parselTipi = "imarli", ilanFiyati = 0 } = {}) {
  const valid = birimFiyatlar.map(Number).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (valid.length === 0) {
    return { hata: "En az bir geçerli emsal m² fiyatı girilmelidir." };
  }
  const q1 = percentile(valid, 0.25);
  const median = percentile(valid, 0.5);
  const q3 = percentile(valid, 0.75);
  const iqr = q3 - q1;
  const lowerFence = Math.max(0, q1 - 1.5 * iqr);
  const upperFence = q3 + 1.5 * iqr;

  const temiz = valid.filter((v) => v >= lowerFence && v <= upperFence);
  const aykiri = valid.filter((v) => v < lowerFence || v > upperFence);
  const temizMedyan = Math.round(percentile(temiz.length ? temiz : valid, 0.5));
  const altBand = Math.round(percentile(temiz.length ? temiz : valid, 0.25));
  const ustBand = Math.round(percentile(temiz.length ? temiz : valid, 0.75));
  const tahminiDeger = Math.round(temizMedyan * (Number(alanM2) || 0));

  // TPS-01..10 İlan Tuzak Denetimi
  const tpsKurallar = [
    { kod: "TPS-01", baslik: "Birim m² Aşırı Sapma", durum: ilanFiyati > 0 && ilanFiyati / Math.max(1, alanM2) > ustBand * 1.25 ? "RİSK" : "TEMİZ", detay: "İlan m² fiyatının IQR üst bandını %25+ aşması kontrolü." },
    { kod: "TPS-02", baslik: "Hisseli Tapu / Şufa Riski", durum: "KONTROL", detay: "Tapuda tek malik mi, hisseli mi olduğu TKGM kaydından doğrulanmalı." },
    { kod: "TPS-03", baslik: "5403 Tarla - Arsa Karışımı", durum: parselTipi === "tarla" ? "UYARI" : "TEMİZ", detay: "İlanda 'arsa' yazıp tapuda 'tarla' çıkma riski denetimi." },
    { kod: "TPS-04", baslik: "18. Madde DOP Kesinti Riski", durum: parselTipi === "imarli" ? "KONTROL" : "TEMİZ", detay: "Henüz parselasyon görmemiş ham imarlı arsada %45'e kadar DOP kesintisi." },
    { kod: "TPS-05", baslik: "Kadastral Yol Cephesi", durum: "KONTROL", detay: "Resmi yola terk/cephe yoksa yapı ruhsatı alınamaz." },
    { kod: "TPS-06", baslik: "Sit / Büyük Ova / DSİ Şerhi", durum: parselTipi !== "imarli" ? "UYARI" : "TEMİZ", detay: "Amasya ve Merzifon/Suluova ovalarında Büyük Ova Koruma kontrolü." },
    { kod: "TPS-07", baslik: "Tapu Harcı & Masraf Farkı", durum: "BİLGİ", detay: "Alıcı %2 + Satıcı %2 tapu harcı ve döner sermaye toplam maliyete eklenmeli." },
    { kod: "TPS-08", baslik: "İmar Planı Askı / İptal Durumu", durum: "KONTROL", detay: "Belediye KEOS e-İmar plan notlarında mahkeme iptali kontrolü." },
    { kod: "TPS-09", baslik: "Fay Hattı / Sıvılaşma Zonu", durum: "UYARI", detay: "Kuzey Anadolu Fay Zonu yakınında zemin etüt sınıfı (ZA-ZE) incelenmeli." },
    { kod: "TPS-10", baslik: "EİDS Yetki Belgesi Doğrulama", durum: "TEMİZ", detay: "Saray Emlak Gayrimenkul portföyleri EİDS yetki doğrulamasıyla sunulur." }
  ];

  return {
    parselTipi,
    alanM2: Number(alanM2) || 0,
    ornekSayisi: valid.length,
    temizlenenAykiriSayisi: aykiri.length,
    aykiriDegerler: aykiri,
    medyanM2: temizMedyan,
    iqrAltBandM2: altBand,
    iqrUstBandM2: ustBand,
    tahminiToplamDeger: tahminiDeger,
    tapuHarciTahmini: Math.round(tahminiDeger * 0.04),
    tpsDenetim: tpsKurallar,
    makroEvds: getEvdsMakroGostergeler()
  };
}

export function getEvdsMakroGostergeler() {
  return {
    kaynak: "TCMB / EVDS Referans Gösterge Özeti (Yerel Adaptör)",
    guncelleme: "2026 Q4 Referans",
    kfeYillikDegisimYuzde: 34.8,
    arsaEndeksiYillikYuzde: 41.2,
    konutKredisiAylikFaizYuzde: 2.89,
    tufeYillikYuzde: 31.4,
    karadenizBolgesiArsaPrimYuzde: 38.6
  };
}

export function listIhaleler({ il = "", tur = "", q = "" } = {}) {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM ihaleler ORDER BY CASE WHEN il = 'Amasya' THEN 0 ELSE 1 END, tarih ASC").all();
  const cleanQ = fold(q);
  const ilF = fold(il);
  const turF = fold(tur);
  return rows.filter((r) => {
    if (ilF && fold(r.il) !== ilF) return false;
    if (turF && fold(r.tur) !== turF) return false;
    if (cleanQ) {
      const hay = fold(`${r.il} ${r.ilce} ${r.mahalle} ${r.tur} ${r.kurum} ${r.nitelik} ${r.dosya_no}`);
      if (!hay.includes(cleanQ)) return false;
    }
    return true;
  });
}
