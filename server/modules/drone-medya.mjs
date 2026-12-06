// Sanal Drone & Medya Stüdyosu Modülü (ffmpeg-skill karşılığı)

const ASPECT_PROFILES = {
  "9:16": { width: 1080, height: 1920, label: "9:16 Dikey (Reels / Shorts / TikTok)" },
  "1:1": { width: 1080, height: 1080, label: "1:1 Kare (Instagram Feed / Sahibinden)" },
  "16:9": { width: 1920, height: 1080, label: "16:9 Yatay (YouTube / Kurumsal Sunum)" }
};

export function uretDroneExportProfil({
  parcel,
  aspect = "9:16",
  theme = "muhur",
  lang = "tr",
  agentName = "Saray Emlak Gayrimenkul · Amasya",
  agentPhone = "+90 358 000 00 00"
} = {}) {
  const prof = ASPECT_PROFILES[aspect] || ASPECT_PROFILES["9:16"];
  const p = parcel || {
    il: "Amasya",
    ilce: "Merkez",
    mahalle: "Hacı İlyas",
    ada: "124",
    parsel: "12",
    alanM2: 1420,
    nitelik: "Konut İmarlı Arsa",
    imarDurumu: "Ayrık Nizam 4 Kat (A-4)"
  };

  const scripts = {
    tr: `${p.il} ${p.ilce} ${p.mahalle} bölgesinde, ${p.alanM2} m² büyüklüğündeki ${p.ada} ada ${p.parsel} parsel numaralı ${p.nitelik} portföyümüz satışta. ${p.imarDurumu} imarlı arsamız için ${agentName} (${agentPhone}) ile hemen iletişime geçin.`,
    en: `Investment land opportunity in ${p.il}, ${p.ilce} (${p.mahalle}): ${p.alanM2} sqm parcel (${p.ada}/${p.parsel}), zoned ${p.imarDurumu}. Contact ${agentName} at ${agentPhone} for full appraisal details.`,
    de: `Attraktives Grundstück in ${p.il} / ${p.ilce} (${p.mahalle}): ${p.alanM2} m², Flurstück ${p.ada}/${p.parsel}, Bebauung ${p.imarDurumu}. Kontaktieren Sie ${agentName} (${agentPhone}).`,
    ar: `فرصة استثمارية مميزة في ${p.il} - ${p.ilce} (${p.mahalle}): أرض بمساحة ${p.alanM2} متر مربع، رقم القطعة ${p.ada}/${p.parsel}. للتواصل مع ${agentName}: ${agentPhone}.`
  };

  const outFile = `saray_emlak_${p.ilce.toLowerCase()}_${p.ada}_${p.parsel}_${aspect.replace(":", "x")}_${theme}.mp4`;
  const ffmpegCmd = [
    `ffmpeg -y -framerate 60 -i frames/frame_%04d.png -i voice_${lang}.mp3`,
    `-vf "scale=${prof.width}:${prof.height}:force_original_aspect_ratio=decrease,pad=${prof.width}:${prof.height}:(ow-iw)/2:(oh-ih)/2:color=#0D1D38,format=yuv420p"`,
    `-c:v libx264 -preset medium -crf 18 -r 60 -c:a aac -b:a 192k -shortest "${outFile}"`
  ].join(" ");

  return {
    aspect,
    profil: prof,
    theme,
    lang,
    outFile,
    script: scripts[lang] || scripts.tr,
    scripts,
    ffmpegCommand: ffmpegCmd
  };
}
