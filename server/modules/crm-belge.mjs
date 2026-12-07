// CRM, Ekspertiz Raporu & Belge Merkezi Modülü (SQLite CRM Eşleştirme, HTML->PDF/CSV/JSON Karne, EİDS & Yer Gösterme)
import { getDb, listPortfoy, getParcelById } from "./db.mjs";
import { enrichParcelCBS } from "./kadastro-cbs.mjs";
import { hesaplaImarVeMevzuat } from "./imar-mimari.mjs";

export function eslestirMusteriPortfoy({ butce = 0, ilce = "", tip = "", minM2 = 0 } = {}) {
  const db = getDb();
  const portfoy = listPortfoy();
  const musteriler = db.prepare("SELECT * FROM musteriler ORDER BY id ASC").all();

  const targetButce = Number(butce) || 0;
  const targetMinM2 = Number(minM2) || 0;

  const eslesmeler = portfoy
    .map((p) => {
      let skor = 50;
      const gerekce = [];

      if (ilce && p.ilce.toLowerCase() === ilce.toLowerCase()) {
        skor += 20;
        gerekce.push(`İlçe uyumu (${p.ilce})`);
      } else if (!ilce) {
        skor += 10;
      }

      if (tip && p.tip.toLowerCase() === tip.toLowerCase()) {
        skor += 15;
        gerekce.push(`Tip uyumu (${p.tip})`);
      } else if (!tip) {
        skor += 5;
      }

      if (targetButce > 0) {
        const oran = p.fiyat / targetButce;
        if (oran <= 1.0 && oran >= 0.55) {
          skor += 15;
          gerekce.push("Bütçe bandı içinde");
        } else if (oran <= 1.15) {
          skor += 5;
          gerekce.push("Bütçeye yakın (+%15 pazarlık payı)");
        } else {
          skor -= 25;
          gerekce.push("Bütçe üstü");
        }
      }

      if (targetMinM2 > 0) {
        if (p.m2 >= targetMinM2) {
          skor += 10;
          gerekce.push(`Alan uygun (${p.m2} m²)`);
        } else {
          skor -= 15;
          gerekce.push("Minimum m² altında");
        }
      }

      return {
        ...p,
        uyumSkoru: Math.max(0, Math.min(100, skor)),
        gerekce
      };
    })
    .filter((x) => x.uyumSkoru >= 40)
    .sort((a, b) => b.uyumSkoru - a.uyumSkoru);

  return {
    kriterler: { butce: targetButce, ilce: ilce || "Tümü", tip: tip || "Tümü", minM2: targetMinM2 },
    toplamEslesme: eslesmeler.length,
    eslesmeler,
    kayitliMusteriler: musteriler
  };
}

export function olusturEkspertizKarnesi(parcelId) {
  const parcel = getParcelById(parcelId);
  if (!parcel) return null;
  const enriched = enrichParcelCBS(parcel);
  const imar = hesaplaImarVeMevzuat({
    alanM2: parcel.alanM2,
    taks: parcel.taks,
    kaks: parcel.kaks,
    hmax: parcel.hmax,
    dopOrani: parcel.dopOrani,
    kanun5403: parcel.kanun5403
  });

  return {
    raporNo: `SE-EXP-${parcel.ada}-${parcel.parsel}`,
    tarih: new Date().toISOString().slice(0, 10),
    kurum: "Saray Emlak Gayrimenkul · Amasya",
    yetkiBelgeNo: "0500073",
    vergiDairesi: "Amasya Vergi Dairesi",
    ofisTel: "(358) 212 25 05",
    brokers: [
      { ad: "Broker Zeki YILDIZELİ", tel: "+90 546 913 23 71" },
      { ad: "Broker Kağan Sencer KÖKSAL", tel: "+90 540 780 01 01" }
    ],
    magazaUrl: "https://sarayemlakamasya.sahibinden.com/",
    parsel: enriched,
    imarAnalizi: imar,
    yasalNot: "Bu ekspertiz karnesi bilgi amaçlı ön değerleme raporudur; resmi işlemler için TKGM Tapu Kaydı ve ilgili Belediye e-İmar belgesi esas alınmalıdır."
  };
}

export function ekspertizToCsv(karne) {
  const p = karne.parsel;
  const rows = [
    ["Alan", "Deger"],
    ["Rapor No", karne.raporNo],
    ["Tarih", karne.tarih],
    ["Kurum", karne.kurum || "Saray Emlak Gayrimenkul"],
    ["Yetki Belge No", karne.yetkiBelgeNo || "0500073"],
    ["Vergi Dairesi", karne.vergiDairesi || "Amasya Vergi Dairesi"],
    ["Ofis Tel", karne.ofisTel || "(358) 212 25 05"],
    ["Broker 1", "Broker Zeki YILDIZELİ (+90 546 913 23 71)"],
    ["Broker 2", "Broker Kağan Sencer KÖKSAL (+90 540 780 01 01)"],
    ["Il", p.il],
    ["Ilce", p.ilce],
    ["Mahalle", p.mahalle],
    ["Ada/Parsel", `${p.ada}/${p.parsel}`],
    ["Tapu Alani (m2)", p.alanM2],
    ["Nitelik", p.nitelik],
    ["Imar Durumu", p.imarDurumu],
    ["TAKS", p.taks],
    ["KAKS", p.kaks],
    ["Maks Taban Alani (m2)", karne.imarAnalizi.sonuc3194.tabanAlaniM2],
    ["Toplam Insaat Alani (m2)", karne.imarAnalizi.sonuc3194.toplamInsaatM2],
    ["Birim Fiyat (TL/m2)", p.fiyatM2],
    ["Tahmini Toplam Deger (TL)", p.tasinmazDeger],
    ["Deprem Riski", p.depremRiski],
    ["Fay Mesafesi (km)", p.fayMesafesiKm]
  ];
  return rows.map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
}
