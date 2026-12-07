// İmar & Mimari Modülü (Amasya KEOS e-İmar, 3194 İmar Kanunu TAKS/KAKS/DOP, 5403 Toprak Koruma, 3B Kütle Önizleme)

export function hesaplaImarVeMevzuat({
  alanM2 = 1420,
  taks = 0.35,
  kaks = 1.40,
  hmax = 12.5,
  dopOrani = 0.32,
  kanun5403 = false,
  tarimSinifi = "mutlak",
  onCekmeM = 5,
  yanCekmeM = 3,
  arkaCekmeM = 3
} = {}) {
  const brutAlan = Math.max(0, Number(alanM2) || 0);
  const safeTaks = Math.min(1, Math.max(0, Number(taks) || 0));
  const safeKaks = Math.min(8, Math.max(0, Number(kaks) || 0));
  const safeDop = Math.min(0.45, Math.max(0, Number(dopOrani) || 0));
  const safeHmax = Math.max(3, Number(hmax) || 9.5);

  const dopKesintiM2 = Math.round(brutAlan * safeDop);
  const netParselM2 = Math.max(0, Math.round(brutAlan - dopKesintiM2));
  const tabanAlaniM2 = Math.round(brutAlan * safeTaks);
  const toplamInsaatM2 = Math.round(brutAlan * safeKaks);
  const emsalDisiPayM2 = Math.round(toplamInsaatM2 * 0.25); // 3194 Planlı Alanlar %30'a kadar emsal harici (muhafazakâr %25)
  const brutInsaatPotansiyeliM2 = toplamInsaatM2 + emsalDisiPayM2;
  const katAdedi = safeTaks > 0 ? Math.max(1, Math.min(Math.floor(safeHmax / 3.0), Math.round(safeKaks / safeTaks))) : 1;
  const tahminiBagimsizBolum = Math.max(1, Math.floor(toplamInsaatM2 / 115));

  // 5403 Toprak Koruma Kanunu Asgari Bölünmezlik Denetimi
  const sinir5403 = tarimSinifi === "ortu-alti" ? 3000 : tarimSinifi === "dikili" ? 5000 : 20000;
  const tarimUyari = kanun5403
    ? {
        aktif: true,
        asgariBolunmezM2: sinir5403,
        ifrazMumkunMu: brutAlan >= sinir5403 * 2,
        mesaj:
          brutAlan < sinir5403
            ? `5403 Sayılı Kanun Uyarısı: ${brutAlan.toLocaleString("tr-TR")} m² parsel, ${sinir5403.toLocaleString("tr-TR")} m² asgari tarımsal büyüklüğün altındadır; ifraz ve tarım dışı yapılaşma yasaktır.`
            : `5403 Sayılı Kanun: Tarım arazisinde bağ evi / tarımsal yapı için %5 taban (maks. 250 m²) ve İl Tarım izni gereklidir.`
      }
    : {
        aktif: false,
        asgariBolunmezM2: 0,
        ifrazMumkunMu: true,
        mesaj: "Parsel imar planı sınırları içerisindedir (3194 İmar Kanunu tabi)."
      };

  // 3B Kütle Önizleme Boyutları (temsili dikdörtgen taban)
  const tabanKenarM = Math.max(6, Math.round(Math.sqrt(tabanAlaniM2)));
  const kutleYukseklikM = Number((katAdedi * 3.1).toFixed(1));

  return {
    girdi: { brutAlan, taks: safeTaks, kaks: safeKaks, hmax: safeHmax, dopOrani: safeDop, onCekmeM, yanCekmeM, arkaCekmeM },
    sonuc3194: {
      tabanAlaniM2,
      toplamInsaatM2,
      emsalDisiPayM2,
      brutInsaatPotansiyeliM2,
      katAdedi,
      tahminiBagimsizBolum,
      dopKesintiM2,
      netParselM2,
      dopYasalUstSinirYuzde: 45,
      dopUyari: Number(dopOrani) > 0.45 ? "3194 Madde 18 uyarınca DOP kesintisi %45 üst sınırını aşamaz!" : "3194 Madde 18 DOP sınırı (%45) içinde."
    },
    denetim5403: tarimUyari,
    kutle3B: {
      genislikM: tabanKenarM,
      derinlikM: Math.max(6, Math.round(tabanAlaniM2 / tabanKenarM)),
      yukseklikM: kutleYukseklikM,
      katAdedi,
      cekmeOzeti: `Ön ${onCekmeM}m · Yan ${yanCekmeM}m · Arka ${arkaCekmeM}m`
    }
  };
}
