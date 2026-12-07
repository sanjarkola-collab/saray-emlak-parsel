// Pure ESM Terrain Visualizations, 5 Purpose Modes, 12-Item Buyer Checklist,
// 3194 Setbacks & Edge Lengths, and Safe 3D Map Terrain Helper (Browser + Node)

const EARTH_RADIUS_M = 6371000;

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function haversineM([lon1, lat1], [lon2, lat2]) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const SLOPE_CLASSES = [
  { key: "duz", label: "Düz", range: "%0–2", color: "#2F9E44" },
  { key: "hafif", label: "Hafif eğimli", range: "%2–6", color: "#94D82D" },
  { key: "orta", label: "Orta eğimli", range: "%6–12", color: "#FAB005" },
  { key: "dik", label: "Dik", range: "%12–20", color: "#F76707" },
  { key: "cok_dik", label: "Çok dik", range: "%20+", color: "#E03131" }
];

export const ASPECT_DIRECTIONS = [
  "Kuzey",
  "Kuzeydoğu",
  "Doğu",
  "Güneydoğu",
  "Güney",
  "Güneybatı",
  "Batı",
  "Kuzeybatı"
];

export const ASPECT_SHORT = ["K", "KD", "D", "GD", "G", "GB", "B", "KB"];

export const CHECKLIST_PORTALS = {
  edevlet: { name: "e-Devlet", url: "https://www.turkiye.gov.tr/" },
  webtapu: { name: "Web Tapu", url: "https://webtapu.tkgm.gov.tr/" },
  tkgm: { name: "TKGM Parsel Sorgu", url: "https://parselsorgu.tkgm.gov.tr/" },
  afad: { name: "AFAD TDTH", url: "https://tdth.afad.gov.tr/" },
  ttbs: { name: "TTBS", url: "https://ttbs.gtb.gov.tr/" },
  eids: { name: "EİDS", url: "https://www.turkiye.gov.tr/ticaret-elektronik-ilan-dogrulama-sistemi" },
  eplan: { name: "e-Plan", url: "https://e-plan.gov.tr/" }
};

export const PURPOSE_MODES = {
  genel: {
    id: "genel",
    mode: "Genel",
    label: "Genel",
    summaryLabel: "Dengeli Tapu, İmar, Değer ve Risk Özeti",
    description: "Arsa veya tarla için alan, tahmini birim değer, yaşam puanı ve temel risklerin dengeli özeti.",
    primaryKpis: ["alanM2", "fiyatM2", "yasamPuani", "depremRiski"],
    highlightedChecklistKeys: ["tapu", "serh", "imar", "risk", "fiyat", "yetki"]
  },
  yasam: {
    id: "yasam",
    mode: "Yaşam Alanı",
    label: "Yaşam Alanı",
    summaryLabel: "Konut & Yaşam Kalitesi Odaklı Değerlendirme",
    description: "Yaşam Puanı (0–100), 7 grup çevre POI mesafeleri, yol cephesi, altyapı ve zemin/afet güvenliği.",
    primaryKpis: ["yasamPuani", "poiYakinlik", "yolCephesiM", "depremRiski"],
    highlightedChecklistKeys: ["imar", "yol", "altyapi", "cevre", "risk", "sinir"]
  },
  yatirim: {
    id: "yatirim",
    mode: "Yatırım",
    label: "Yatırım",
    summaryLabel: "Getiri, Emsal Bandı & İmar Kapasitesi Odaklı",
    description: "p25/p50/p75 piyasa bandı, KAKS toplam inşaat alanı, en yakın OSB mesafesi ve icra/ihale eşleşmeleri.",
    primaryKpis: ["piyasaBand", "kaksInsaatM2", "enYakinOsb", "ihaleEslesme"],
    highlightedChecklistKeys: ["fiyat", "imar", "serh", "tapu", "yol", "yetki"]
  },
  tarim: {
    id: "tarim",
    mode: "Tarım",
    label: "Tarım",
    summaryLabel: "5403 Toprak Koruma & Tarımsal Verimlilik Odaklı",
    description: "5403 sayılı Kanun bölünemezlik sınırı (20.000 m²), düz/hafif eğim payı (%0–6), bakı ve taşkın riski.",
    primaryKpis: ["kanun5403Durum", "tarimaElverisliEğim", "baki", "taskinRiski"],
    highlightedChecklistKeys: ["tarim", "orman", "sinir", "risk", "yol", "tapu"]
  },
  enerji: {
    id: "enerji",
    mode: "Enerji",
    label: "Enerji",
    summaryLabel: "GES Güneş Enerjisi & Trafo Kapasitesi Odaklı",
    description: "PVGIS yıllık GES verimi (kWh/kWp·yıl), güney bakı payı, eğim uygunluğu ve trafo/iletim hattı yakınlığı.",
    primaryKpis: ["gesKwhKwp", "guneyBakiPayi", "egimUygunlugu", "trafoMesafe"],
    highlightedChecklistKeys: ["tarim", "orman", "sinir", "altyapi", "risk", "imar"]
  }
};

export function getPurposeModeConfig(mode = "Genel") {
  const raw = String(mode ?? "Genel")
    .trim()
    .toLocaleLowerCase("tr-TR")
    .replace(/ş/g, "s")
    .replace(/ı/g, "i")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c");

  if (raw.includes("yasam")) return PURPOSE_MODES.yasam;
  if (raw.includes("yatirim")) return PURPOSE_MODES.yatirim;
  if (raw.includes("tarim")) return PURPOSE_MODES.tarim;
  if (raw.includes("enerji") || raw.includes("ges")) return PURPOSE_MODES.enerji;
  return PURPOSE_MODES.genel;
}

function extractProfilePoint(p) {
  if (Array.isArray(p)) {
    const d = p[0] == null ? NaN : Number(p[0]);
    const z = p[1] == null ? NaN : Number(p[1]);
    return Number.isFinite(d) && Number.isFinite(z) ? [d, z] : null;
  }
  if (p && typeof p === "object") {
    const rawD = p.d ?? p.dist ?? p.mesafeM;
    const rawZ = p.z ?? p.elev ?? p.rakimM;
    const d = rawD == null ? NaN : Number(rawD);
    const z = rawZ == null ? NaN : Number(rawZ);
    return Number.isFinite(d) && Number.isFinite(z) ? [d, z] : null;
  }
  return null;
}

function normalizeProfilePoints(profile) {
  if (!profile) return { pts: [], len: 0, bearing: 0 };

  let pts = [];
  if (Array.isArray(profile)) {
    pts = profile.map(extractProfilePoint).filter(Boolean);
  } else if (Array.isArray(profile.pts)) {
    pts = profile.pts.map(extractProfilePoint).filter(Boolean);
  } else if (Array.isArray(profile.kesitNoktalari)) {
    pts = profile.kesitNoktalari.map(extractProfilePoint).filter(Boolean);
  }

  if (pts.length < 2) {
    return { pts: [], len: Number(profile.len || 0), bearing: Number(profile.bearing || 0) };
  }

  const totalLen = Number(profile.len) || pts[pts.length - 1][0] || 1;
  let bearing = Number(profile.bearing || 0);

  // Enforce uphill orientation (lowest start -> highest end)
  const copy = pts.map(([d, z]) => [d, z]);
  if (copy[0][1] > copy[copy.length - 1][1]) {
    const endDist = copy[copy.length - 1][0];
    copy.reverse().forEach((pt) => {
      pt[0] = Math.round((endDist - pt[0]) * 10) / 10;
    });
    bearing = (bearing + 180) % 360;
  }

  return { pts: copy, len: totalLen, bearing };
}

export function renderElevationProfileSvg(profile, opts = {}) {
  const w = Number(opts.w) || 340;
  const h = Number(opts.h) || 110;
  const axes = opts.axes !== false;
  const { pts, len } = normalizeProfilePoints(profile);

  if (pts.length < 2) {
    return `<div class="terr-empty">Kesit profili için yeterli yükseklik verisi yok.</div>`;
  }

  const padL = axes ? 44 : 4;
  const padR = 8;
  const padT = 8;
  const padB = axes ? 20 : 6;

  const elevs = pts.map((p) => p[1]);
  let minZ = Math.min(...elevs);
  let maxZ = Math.max(...elevs);
  if (maxZ - minZ < 2) {
    minZ -= 1;
    maxZ += 1;
  }

  const maxDist = pts[pts.length - 1][0] || len || 1;
  const mapX = (d) => padL + (d / maxDist) * (w - padL - padR);
  const mapY = (z) => padT + (1 - (z - minZ) / (maxZ - minZ)) * (h - padT - padB);

  const linePath = pts
    .map(([d, z], idx) => `${idx === 0 ? "M" : "L"}${mapX(d).toFixed(1)},${mapY(z).toFixed(1)}`)
    .join("");
  const baseLineY = (h - padB).toFixed(1);
  const areaPath = `${linePath}L${mapX(maxDist).toFixed(1)},${baseLineY}L${mapX(0).toFixed(1)},${baseLineY}Z`;

  const ticks = axes ? [minZ, (minZ + maxZ) / 2, maxZ] : [];
  const gridSvg = ticks
    .map((z) => {
      const y = mapY(z).toFixed(1);
      return `<line x1="${padL}" x2="${w - padR}" y1="${y}" y2="${y}" class="terr-prof__grid" stroke="rgba(148,163,184,0.28)" stroke-dasharray="3 3"/><text x="${padL - 6}" y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="end" class="terr-prof__tx" font-size="10" fill="currentColor">${esc(Math.round(z))} m</text>`;
    })
    .join("");

  const xLabels = axes
    ? `<text x="${padL}" y="${h - 4}" class="terr-prof__tx" font-size="10" fill="currentColor">0 m</text><text x="${w - padR}" y="${h - 4}" text-anchor="end" class="terr-prof__tx" font-size="10" fill="currentColor">${esc(Math.round(maxDist))} m</text>`
    : "";

  return `<svg class="terr-prof ${axes ? "terr-prof--axes" : ""}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="${axes ? "xMidYMid meet" : "none"}" role="img" aria-label="Kesit yükseklik profili" data-kesit-uphill="true"><path d="${areaPath}" class="terr-prof__area" fill="rgba(240,138,60,0.22)"/><path d="${linePath}" class="terr-prof__line" fill="none" stroke="#F08A3C" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>${gridSvg}${xLabels}</svg>`;
}

export function renderSlopeClassesHtml(classes, opts = {}) {
  const rawArr = Array.isArray(classes)
    ? classes
    : Array.isArray(classes?.classes)
    ? classes.classes
    : [1, 0, 0, 0, 0];

  const nums = SLOPE_CLASSES.map((_, idx) => Math.max(0, Number(rawArr[idx]) || 0));
  const sum = nums.reduce((a, b) => a + b, 0);
  const shares =
    sum <= 0
      ? [1, 0, 0, 0, 0]
      : sum > 1.5
      ? nums.map((v) => v / sum)
      : nums.map((v) => v / sum);

  const legend = opts.legend !== false;
  const barHtml = shares
    .map((share, idx) => {
      if (share <= 0.004) return "";
      const cls = SLOPE_CLASSES[idx];
      const pct = Math.round(share * 100);
      return `<span style="width:${(share * 100).toFixed(2)}%;background:${cls.color}" title="${esc(cls.label)} (${esc(cls.range)}): %${pct}"></span>`;
    })
    .join("");

  const legendHtml = legend
    ? `<ul class="terr-legend">${SLOPE_CLASSES.map((cls, idx) => {
        const pct = Math.round(shares[idx] * 100);
        return `<li><i style="background:${cls.color}"></i><span>${esc(cls.label)} <small>(${esc(cls.range)})</small></span><b>%${pct}</b></li>`;
      }).join("")}</ul>`
    : "";

  return `<div class="terr-classes-wrap"><div class="terr-classes" role="img" aria-label="Eğim sınıfları">${barHtml}</div>${legendHtml}</div>`;
}

export function renderAspectRoseSvg(aspect, opts = {}) {
  const size = Number(opts.size) || 160;
  const cx = size / 2;
  const radius = cx - 22;
  const rawShares = Array.isArray(aspect?.shares) ? aspect.shares : new Array(8).fill(0);
  const rawNums = ASPECT_DIRECTIONS.map((_, idx) => Math.max(0, Number(rawShares[idx]) || 0));
  const isPercentScale = rawNums.some((v) => v > 1);
  const shares = (isPercentScale ? rawNums.map((v) => v / 100) : rawNums).map((v) => Math.min(1, v));
  const maxShare = Math.max(...shares, 0.01);

  const mainIdx =
    aspect?.main != null && Number.isInteger(Number(aspect.main)) && Number(aspect.main) >= 0 && Number(aspect.main) < 8
      ? Number(aspect.main)
      : shares.some((v) => v > 0)
      ? shares.indexOf(Math.max(...shares))
      : null;

  const mainLabel =
    aspect?.mainLabel || (mainIdx != null ? ASPECT_DIRECTIONS[mainIdx] : "Düz / Belirgin değil");

  const wedges = shares
    .map((share, idx) => {
      if (share <= 0) return "";
      const r = 8 + (radius - 8) * (share / maxShare);
      const a1 = ((idx * 45 - 22.5 - 90) * Math.PI) / 180;
      const a2 = ((idx * 45 + 22.5 - 90) * Math.PI) / 180;
      const x1 = (cx + r * Math.cos(a1)).toFixed(1);
      const y1 = (cx + r * Math.sin(a1)).toFixed(1);
      const x2 = (cx + r * Math.cos(a2)).toFixed(1);
      const y2 = (cx + r * Math.sin(a2)).toFixed(1);
      const isMain = idx === mainIdx;
      const fill = isMain ? "#F08A3C" : "rgba(59,130,246,0.45)";
      return `<path d="M${cx},${cx}L${x1},${y1}A${r.toFixed(1)},${r.toFixed(1)} 0 0 1 ${x2},${y2}Z" class="terr-rose__w ${isMain ? "is-main" : ""}" fill="${fill}"><title>${esc(ASPECT_DIRECTIONS[idx])}: %${Math.round(share * 100)}</title></path>`;
    })
    .join("");

  const labels = ASPECT_SHORT.map((lbl, idx) => {
    const ang = ((idx * 45 - 90) * Math.PI) / 180;
    const x = (cx + (radius + 11) * Math.cos(ang)).toFixed(1);
    const y = (cx + (radius + 11) * Math.sin(ang) + 3.5).toFixed(1);
    return `<text x="${x}" y="${y}" text-anchor="middle" class="terr-rose__tx" font-size="10" fill="currentColor">${esc(lbl)}</text>`;
  }).join("");

  return `<div class="terr-rose-wrap"><svg class="terr-rose" viewBox="0 0 ${size} ${size}" role="img" aria-label="Bakı Gülü: ${esc(mainLabel)}"><circle cx="${cx}" cy="${cx}" r="${radius}" class="terr-rose__ring" fill="none" stroke="rgba(148,163,184,0.35)"/><circle cx="${cx}" cy="${cx}" r="${(radius / 2).toFixed(1)}" class="terr-rose__ring" fill="none" stroke="rgba(148,163,184,0.25)"/>${wedges}${labels}</svg><div class="terr-rose__label">${esc(mainLabel)}</div></div>`;
}

export function buildParcelChecklist(parcel = {}, context = {}) {
  const p = parcel || {};
  const ctx = context || {};
  const alanM2 = Number(p.alanM2 || ctx.rapor?.alanM2 || 0);
  const nitelik = String(p.nitelik || "");
  const imarDurumu = String(p.imarDurumu || "");
  const isTarim = Boolean(p.kanun5403 || /tarla|bağ|bahçe|zeytin|tarım|fındık|mera/i.test(nitelik));
  const isOrman = /orman|2b|koru|çalılık/i.test(nitelik);
  const hasIhale = Array.isArray(ctx.ihale)
    ? ctx.ihale.length > 0
    : Boolean(
        (ctx.ihale?.count > 0) ||
        (ctx.ihale?.toplam > 0) ||
        (Array.isArray(ctx.ihale?.eslesmeler) && ctx.ihale.eslesmeler.length > 0)
      );
  const fayKm = Number(p.fayMesafesiKm ?? ctx.deprem?.enYakinFayKm ?? NaN);
  const egim = Number(p.egimYuzde ?? ctx.profil?.sections?.arazi?.terrain?.slope?.mean ?? NaN);
  const yasamPuani = Number(ctx.cevre?.yasamPuani ?? NaN);
  const hasPrice = Boolean((Number(p.fiyatM2) > 0 && p.emsalBand) || Number(ctx.piyasa?.p50) > 0);

  const items = [
    {
      key: "tapu",
      title: "Tapu & Kimlik Doğrulama",
      status: p.ada && p.parsel && (p.mahalle || p.il) ? "tamam" : "bilinmiyor",
      detail:
        p.ada && p.parsel
          ? `${p.il || ""} ${p.ilce || ""} ${p.mahalle || ""} · ${p.ada}/${p.parsel} kaydı eşleşti${p.isLiveTkgm ? " (TKGM MEGSİS canlı)" : ""}.`.trim()
          : "Parsel ada/parsel bilgisi Web Tapu üzerinden teyit edilmelidir.",
      portalName: CHECKLIST_PORTALS.webtapu.name,
      portalUrl: CHECKLIST_PORTALS.webtapu.url
    },
    {
      key: "serh",
      title: "Şerh / İpotek / Haciz (Takyidat)",
      status: hasIhale ? "dikkat" : "bilinmiyor",
      detail: hasIhale
        ? "Parsel veya yakın bölgede aktif icra/ihale kaydı tespit edildi; Web Tapu takyidat belgesi mutlaka incelenmelidir."
        : "Takyidat (şerh, ipotek, haciz, irtifak) yalnızca malik/yetkili Web Tapu sorgusuyla doğrulanabilir.",
      portalName: CHECKLIST_PORTALS.webtapu.name,
      portalUrl: CHECKLIST_PORTALS.webtapu.url
    },
    {
      key: "sinir",
      title: "Kadastro Sınır & Aplikasyon",
      status: Array.isArray(p.polygon) && p.polygon.length >= 4 ? "tamam" : "bilinmiyor",
      detail:
        Array.isArray(p.polygon) && p.polygon.length >= 4
          ? "TKGM sayısal sınır geometrisi mevcut (≈1 m hassasiyet). Kesin yer teslimi için LİHKAB aplikasyonu önerilir."
          : "Sınır geometrisi bulunamadı; TKGM Parsel Sorgu üzerinden teyit edilmelidir.",
      portalName: CHECKLIST_PORTALS.tkgm.name,
      portalUrl: CHECKLIST_PORTALS.tkgm.url
    },
    {
      key: "imar",
      title: "İmar Durumu & TAKS/KAKS",
      status:
        p.taks != null && p.kaks != null && !isTarim
          ? "tamam"
          : isTarim || /plansız/i.test(imarDurumu)
          ? "dikkat"
          : "bilinmiyor",
      detail:
        p.taks != null && p.kaks != null && !isTarim
          ? `${imarDurumu || "İmarlı"} · TAKS ${p.taks}, KAKS ${p.kaks}${p.hmax ? `, Hmax ${p.hmax} m` : ""}.`
          : "Plansız/tarım niteliğinde veya imar planı notları belediye e-İmar / e-Plan'dan teyit edilmelidir.",
      portalName: CHECKLIST_PORTALS.eplan.name,
      portalUrl: CHECKLIST_PORTALS.eplan.url
    },
    {
      key: "tarim",
      title: "5403 Toprak Koruma & Bölünebilirlik",
      status: isTarim ? "dikkat" : p.parselTipi === "imarli" ? "tamam" : "bilinmiyor",
      detail: isTarim
        ? `5403 sayılı Kanun kapsamında tarım arazisi${alanM2 > 0 && alanM2 < 20000 ? ` (${alanM2.toLocaleString("tr-TR")} m² < 20.000 m² sınır; ifraz/bölünme kısıtlıdır)` : ""}.`
        : "İmarlı kentsel alan; 5403 tarımsal bölünme kısıtı bulunmamaktadır.",
      portalName: CHECKLIST_PORTALS.edevlet.name,
      portalUrl: CHECKLIST_PORTALS.edevlet.url
    },
    {
      key: "orman",
      title: "Orman / 2B / Mera Çakışması",
      status: isOrman ? "dikkat" : nitelik && p.isLiveTkgm ? "tamam" : "bilinmiyor",
      detail: isOrman
        ? "Nitelikte orman/2B/mera ibaresi mevcut; kadastro ve Orman Genel Müdürlüğü haritasından sınır teyidi gerekir."
        : "Tapu niteliği orman/mera görünmüyor; kesin sınır için TKGM ve OGM katmanları kontrol edilmelidir.",
      portalName: CHECKLIST_PORTALS.tkgm.name,
      portalUrl: CHECKLIST_PORTALS.tkgm.url
    },
    {
      key: "risk",
      title: "Deprem, Heyelan & Taşkın Riski",
      status:
        (Number.isFinite(fayKm) && fayKm < 5) ||
        (Number.isFinite(egim) && egim >= 15) ||
        /1\.\s*derece/i.test(String(p.depremRiski || ""))
          ? "dikkat"
          : p.depremRiski || ctx.deprem
          ? "tamam"
          : "bilinmiyor",
      detail: `${p.depremRiski || "AFAD TDTH verisi"}${Number.isFinite(fayKm) ? ` · En yakın fay ~${fayKm} km` : ""}${Number.isFinite(egim) ? ` · Eğim %${egim}` : ""}.`,
      portalName: CHECKLIST_PORTALS.afad.name,
      portalUrl: CHECKLIST_PORTALS.afad.url
    },
    {
      key: "yol",
      title: "Kadastral Yol & Cephe Erişimi",
      status:
        Number(p.yolCephesiM) > 0 || ctx.rapor?.yakin?.karayolu
          ? "tamam"
          : Number(p.yolCephesiM) === 0
          ? "dikkat"
          : "bilinmiyor",
      detail:
        Number(p.yolCephesiM) > 0
          ? `Yaklaşık ${p.yolCephesiM} m yol cephesi mevcut.`
          : "Kadastral yola doğrudan cephe durumu TKGM paftası ve belediyeden teyit edilmelidir.",
      portalName: CHECKLIST_PORTALS.tkgm.name,
      portalUrl: CHECKLIST_PORTALS.tkgm.url
    },
    {
      key: "altyapi",
      title: "Altyapı (Su, Elektrik, Kanalizasyon)",
      status: p.parselTipi === "imarli" ? "tamam" : isTarim ? "dikkat" : "bilinmiyor",
      detail:
        p.parselTipi === "imarli"
          ? "İmarlı bölge içinde belediye/EDAŞ altyapı şebekesi erişilebilir durumdadır."
          : "Tarım/kırsal alanda şebeke suyu, elektrik ve trafo bağlantı mesafesi kurumlarından sorgulanmalıdır.",
      portalName: CHECKLIST_PORTALS.edevlet.name,
      portalUrl: CHECKLIST_PORTALS.edevlet.url
    },
    {
      key: "cevre",
      title: "Çevre, Sosyal Donatı & Yaşam Puanı",
      status:
        Number.isFinite(yasamPuani)
          ? yasamPuani >= 50
            ? "tamam"
            : "dikkat"
          : Array.isArray(p.poi) && p.poi.length >= 2
          ? "tamam"
          : "bilinmiyor",
      detail: Number.isFinite(yasamPuani)
        ? `Yaşam Puanı ${Math.round(yasamPuani)}/100 (7 OSM POI grubu üzerinden).`
        : "Okul, sağlık, ulaşım ve çevre donatıları harita üzerinden incelenebilir.",
      portalName: CHECKLIST_PORTALS.eplan.name,
      portalUrl: CHECKLIST_PORTALS.eplan.url
    },
    {
      key: "fiyat",
      title: "Emsal Değer & Piyasa Bandı",
      status: hasPrice ? "tamam" : "bilinmiyor",
      detail: hasPrice
        ? `Birim emsal: ${p.emsalBand || `${Math.round(ctx.piyasa?.p50 || p.fiyatM2)} TL/m²`} · Değerleme raporu ile karşılaştırılabilir.`
        : "Bölgesel emsal ve tapu rayiç bedeli piyasa analizi ile doğrulanmalıdır.",
      portalName: CHECKLIST_PORTALS.webtapu.name,
      portalUrl: CHECKLIST_PORTALS.webtapu.url
    },
    {
      key: "yetki",
      title: "EİDS & TTBS Yetki Belgesi",
      status: "tamam",
      detail:
        "Saray Emlak Gayrimenkul · Yetki Belge No: 0500073 (TTBS & EİDS mevzuatına uygun aracılık).",
      portalName: CHECKLIST_PORTALS.eids.name,
      portalUrl: CHECKLIST_PORTALS.eids.url
    }
  ];

  const statusLabels = {
    tamam: "Uygun / Doğrulandı",
    dikkat: "Dikkat / İnceleme Gerekli",
    bilinmiyor: "Kurum Teyidi Gerekli"
  };

  return items.map((item) => ({
    ...item,
    statusLabel: statusLabels[item.status] || statusLabels.bilinmiyor
  }));
}

export function computeEdgeLengthsAndSetbacks(geometry, imar = {}) {
  let rawRing = [];
  if (Array.isArray(geometry)) {
    rawRing = geometry;
  } else if (geometry?.type === "Polygon" && Array.isArray(geometry.coordinates?.[0])) {
    rawRing = geometry.coordinates[0];
  } else if (geometry?.type === "MultiPolygon" && Array.isArray(geometry.coordinates?.[0]?.[0])) {
    rawRing = geometry.coordinates[0][0];
  }

  const pts = rawRing
    .filter((c) => Array.isArray(c) && c.length >= 2 && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1])))
    .map(([lon, lat]) => [Number(lon), Number(lat)]);

  if (pts.length < 3) {
    return {
      edgeLengthsM: [],
      perimeterM: 0,
      areaM2: 0,
      frontageM: Number(imar.yolCephesiM) || 0,
      setbacks: { on: 5, yan: 3, arka: 3 },
      envelopeCoords: [],
      envelopeAreaM2: 0,
      tabanAlaniMaxM2: 0,
      toplamInsaatMaxM2: 0
    };
  }

  const first = pts[0];
  const last = pts[pts.length - 1];
  const open =
    pts.length > 1 && first[0] === last[0] && first[1] === last[1]
      ? pts.slice(0, -1)
      : pts.slice();

  const edgeLengthsM = [];
  let perimeterRaw = 0;
  for (let i = 0; i < open.length; i++) {
    const p1 = open[i];
    const p2 = open[(i + 1) % open.length];
    const d = haversineM(p1, p2);
    edgeLengthsM.push(Math.round(d * 10) / 10);
    perimeterRaw += d;
  }

  const meanLat = open.reduce((s, c) => s + c[1], 0) / open.length;
  const meanLon = open.reduce((s, c) => s + c[0], 0) / open.length;
  const mLat = 111320;
  const mLon = 111320 * Math.cos((meanLat * Math.PI) / 180);

  let signedArea = 0;
  for (let i = 0; i < open.length; i++) {
    const [lon1, lat1] = open[i];
    const [lon2, lat2] = open[(i + 1) % open.length];
    signedArea += lon1 * mLon * (lat2 * mLat) - lon2 * mLon * (lat1 * mLat);
  }
  const areaM2 = Math.round(Math.abs(signedArea) / 2);

  // 3194 Planlı Alanlar İmar Yönetmeliği default setbacks
  const hmax = Number(imar.hmax || 12.5);
  const taks = Number(imar.taks ?? 0.35);
  const kaks = Number(imar.kaks ?? 1.4);
  const extraFloors = Math.max(0, Math.ceil((hmax - 12.5) / 3));
  const on = Number(imar.onBahceM ?? imar.on ?? 5);
  const yan = Number(imar.yanBahceM ?? imar.yan ?? 3 + extraFloors * 0.5);
  const arka = Number(imar.arkaBahceM ?? imar.arka ?? Math.max(3, Number((hmax / 2).toFixed(1))));

  // Construct approximate buildable setback envelope by shrinking vertices toward centroid
  const avgSetbackM = (on + yan * 2 + arka) / 4;
  const envelopeOpen = open.map(([lon, lat]) => {
    const dx = (lon - meanLon) * mLon;
    const dy = (lat - meanLat) * mLat;
    const dist = Math.hypot(dx, dy);
    if (dist <= avgSetbackM * 1.15 || dist === 0) {
      const shrink = 0.35;
      return [
        Number((meanLon + (dx * shrink) / mLon).toFixed(7)),
        Number((meanLat + (dy * shrink) / mLat).toFixed(7))
      ];
    }
    const scale = (dist - avgSetbackM) / dist;
    return [
      Number((meanLon + (dx * scale) / mLon).toFixed(7)),
      Number((meanLat + (dy * scale) / mLat).toFixed(7))
    ];
  });

  const envelopeCoords = [...envelopeOpen, envelopeOpen[0]];
  let envAreaRaw = 0;
  for (let i = 0; i < envelopeOpen.length; i++) {
    const [lon1, lat1] = envelopeOpen[i];
    const [lon2, lat2] = envelopeOpen[(i + 1) % envelopeOpen.length];
    envAreaRaw += lon1 * mLon * (lat2 * mLat) - lon2 * mLon * (lat1 * mLat);
  }
  const envelopeAreaM2 = Math.round(Math.abs(envAreaRaw) / 2);

  const tabanAlaniMaxM2 = Math.min(envelopeAreaM2 || areaM2, Math.round(areaM2 * taks));
  const toplamInsaatMaxM2 = Math.round(areaM2 * kaks);

  return {
    edgeLengthsM,
    perimeterM: Math.round(perimeterRaw),
    areaM2,
    frontageM: Number(imar.yolCephesiM) || (edgeLengthsM.length ? Math.max(...edgeLengthsM) : 0),
    setbacks: {
      on: Number(on.toFixed(1)),
      yan: Number(yan.toFixed(1)),
      arka: Number(arka.toFixed(1))
    },
    envelopeCoords,
    envelopeAreaM2,
    tabanAlaniMaxM2,
    toplamInsaatMaxM2,
    katAdediTahmini: hmax > 0 ? Math.max(1, Math.floor(hmax / 3)) : null
  };
}

export function toggleMap3DTerrain(map, enabled, opts = {}) {
  const isOn = Boolean(enabled);
  const targetPitch = isOn ? Number(opts.pitch ?? 60) : 0;
  const targetBearing = isOn ? Number(opts.bearing ?? (typeof map?.getBearing === "function" ? map.getBearing() : 0)) : 0;
  const demSourceId = opts.sourceId || "saray-dem";
  const exaggeration = Number(opts.exaggeration ?? 1.4);
  let hasDem = false;

  if (!map) {
    return { enabled: isOn, hasDem: false, pitch: targetPitch, bearing: targetBearing };
  }

  try {
    if (isOn) {
      const existingSource = typeof map.getSource === "function" ? map.getSource(demSourceId) : null;
      if (!existingSource && opts.demTiles && typeof map.addSource === "function") {
        try {
          map.addSource(demSourceId, {
            type: "raster-dem",
            tiles: Array.isArray(opts.demTiles) ? opts.demTiles : [opts.demTiles],
            tileSize: Number(opts.tileSize || 256),
            encoding: opts.encoding || "terrarium",
            maxzoom: Number(opts.maxzoom || 14)
          });
        } catch {
          // Graceful degradation when DEM source cannot be added
        }
      }

      if (typeof map.getSource === "function" && map.getSource(demSourceId) && typeof map.setTerrain === "function") {
        try {
          map.setTerrain({ source: demSourceId, exaggeration });
          hasDem = true;
        } catch {
          hasDem = false;
        }
      }
    } else if (typeof map.setTerrain === "function") {
      try {
        map.setTerrain(null);
      } catch {
        // Ignore if terrain is not active
      }
    }

    if (typeof map.easeTo === "function") {
      map.easeTo({
        pitch: targetPitch,
        bearing: targetBearing,
        duration: Number(opts.duration ?? 700)
      });
    }
  } catch {
    // Never throw from map 3D helper
  }

  return { enabled: isOn, hasDem, pitch: targetPitch, bearing: targetBearing };
}
