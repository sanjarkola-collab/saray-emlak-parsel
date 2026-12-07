// Çoklu Yapay Zeka Ajanlı Emlak Analiz Raporu (FreeLLM Pollinations Sequential Pipeline + Canlı Web Tools) & Bağlamsal Asistan
import { runFailoverCompletion } from "../failover-engine.mjs";
import { runLiveWebToolsBundle } from "./live-web-tools.mjs";
import { hesaplaImarVeMevzuat } from "./imar-mimari.mjs";
import { getCevrePoi, getDepremRisk, getGesPotential, getPiyasaBand } from "./parsel-enrichment.mjs";
import { findNearestOsb, matchIhalelerForParcel } from "./meydip-data.mjs";

const POLLINATIONS_ENDPOINT = "https://text.pollinations.ai/openai";
const POLLINATIONS_TIMEOUT_MS = 11000;
const PIPELINE_DEADLINE_MS = 58000;
const INTER_AGENT_DELAY_MS = 300;
const RETRY_DELAY_MS = 800;
const RATE_LIMIT_RE = /rate limit|too many requests|error 50\d|<!doctype/i;

export const SARAY_CORPORATE_STAMP = {
  marka: "Saray Emlak Gayrimenkul",
  yetkiBelgeNo: "0500073",
  vergiDairesi: "Amasya Vergi Dairesi",
  ofisTel: "(358) 212 25 05",
  brokers: [
    { ad: "Broker Zeki YILDIZELİ", tel: "+90 546 913 23 71" },
    { ad: "Broker Kağan Sencer KÖKSAL", tel: "+90 540 780 01 01" }
  ],
  magazaUrl: "https://sarayemlakamasya.sahibinden.com/"
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isValidRemoteText(text) {
  const clean = String(text || "").trim();
  if (clean.length < 20) return false;
  if (RATE_LIMIT_RE.test(clean)) return false;
  return true;
}

async function callPollinationsDirect({ systemPrompt, userPrompt, maxTokens = 750, deadlineAt = Infinity }) {
  const attempt = async () => {
    const remainingMs = deadlineAt - Date.now();
    if (remainingMs < 1500) throw new Error("Pipeline deadline reached");
    const timeoutMs = Math.min(POLLINATIONS_TIMEOUT_MS, remainingMs);
    const res = await fetch(POLLINATIONS_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        model: "openai",
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ],
        temperature: 0.35,
        max_tokens: maxTokens
      })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.text();
    if (RATE_LIMIT_RE.test(raw)) {
      throw new Error("Pollinations rate limit notice");
    }
    let text = "";
    try {
      const json = JSON.parse(raw);
      text = String(json?.choices?.[0]?.message?.content || "").trim();
    } catch {
      text = raw.trim();
    }
    if (!isValidRemoteText(text)) {
      throw new Error("Pollinations invalid/short response");
    }
    return text;
  };

  try {
    return await attempt();
  } catch (err) {
    if (deadlineAt - Date.now() < POLLINATIONS_TIMEOUT_MS + RETRY_DELAY_MS) {
      throw err;
    }
    await sleep(RETRY_DELAY_MS);
    return await attempt();
  }
}

function getConfiguredPaidProvider() {
  const map = [
    ["gemini", "GEMINI_API_KEY"],
    ["groq", "GROQ_API_KEY"],
    ["openrouter", "OPENROUTER_API_KEY"],
    ["cerebras", "CEREBRAS_API_KEY"],
    ["deepseek", "DEEPSEEK_API_KEY"]
  ];
  for (const [id, envKey] of map) {
    if (process.env[envKey]) return id;
  }
  return null;
}

async function runAgentWithFallback({ id, name, systemPrompt, userPrompt, fallbackSummary, allowRemote = true, deadlineAt = Infinity }) {
  const t0 = Date.now();
  if (allowRemote && deadlineAt - Date.now() >= 2500) {
    try {
      const text = await callPollinationsDirect({ systemPrompt, userPrompt, maxTokens: 750, deadlineAt });
      return {
        id,
        name,
        provider: "pollinations",
        status: "ok",
        latencyMs: Date.now() - t0,
        summary: text
      };
    } catch {
      const altProvider = getConfiguredPaidProvider();
      if (altProvider && deadlineAt - Date.now() >= 2500) {
        try {
          const res = await runFailoverCompletion({
            prompt: userPrompt,
            provider: altProvider,
            systemPrompt,
            maxTokens: 750,
            bypassCache: true
          });
          if (res.provider !== "local-fallback" && isValidRemoteText(res.text)) {
            return {
              id,
              name,
              provider: res.provider,
              status: "ok",
              latencyMs: Date.now() - t0,
              summary: res.text
            };
          }
        } catch {
          // Fallback below
        }
      }
    }
  }

  return {
    id,
    name,
    provider: "local-fallback",
    status: "fallback",
    latencyMs: Date.now() - t0,
    summary: fallbackSummary
  };
}

export async function runMultiAgentRapor({ parcel = null, purposeMode = "Genel", allowRemote = true } = {}) {
  const startedAt = Date.now();
  const p = parcel || {
    id: "amasya-merkez-124-12",
    il: "Amasya",
    ilce: "Merkez",
    mahalle: "Hacı İlyas",
    ada: "124",
    parsel: "12",
    alanM2: 1420,
    nitelik: "Konut İmarlı Arsa",
    imarDurumu: "Ayrık Nizam 4 Kat (A-4)",
    taks: 0.35,
    kaks: 1.40,
    hmax: 12.5,
    dopOrani: 0.32,
    kanun5403: false,
    fiyatM2: 18500,
    tasinmazDeger: 26270000,
    center: [35.8331, 40.6539]
  };

  const lng = Number(p.center?.[0] ?? 35.8331);
  const lat = Number(p.center?.[1] ?? 40.6539);

  // Gather live web tools + spatial enrichment context in parallel before sequential LLM agents
  const [webBundle, deprem, cevre, ges] = await Promise.all([
    runLiveWebToolsBundle({
      lat,
      lon: lng,
      il: p.il || "Amasya",
      ilce: p.ilce || "Merkez",
      mahalle: p.mahalle || "",
      q: `${p.il || "Amasya"} ${p.ilce || ""} ${p.mahalle || ""}`.trim()
    }),
    getDepremRisk({ lng, lat }),
    getCevrePoi({ lng, lat }),
    getGesPotential({ lng, lat })
  ]);

  const imar = hesaplaImarVeMevzuat({
    alanM2: p.alanM2,
    taks: p.taks ?? 0.35,
    kaks: p.kaks ?? 1.40,
    hmax: p.hmax ?? 12.5,
    dopOrani: p.dopOrani ?? 0.30,
    kanun5403: Boolean(p.kanun5403)
  });
  const piyasa = getPiyasaBand({
    il: p.il,
    ilce: p.ilce,
    mahalle: p.mahalle,
    tur: p.kanun5403 ? "tarla" : "arsa",
    lng,
    lat
  });
  const nearestOsb = findNearestOsb(lng, lat);
  const ihaleMatch = matchIhalelerForParcel({
    il: p.il,
    ilce: p.ilce,
    mahalle: p.mahalle,
    ada: p.ada,
    parsel: p.parsel,
    lng,
    lat
  });

  const elevVal = webBundle.tools.elevation?.elevation ?? p.rakimM ?? 412;
  const nomDisplay = webBundle.tools.reverseGeocode?.displayName || `${p.mahalle || ""} ${p.ilce || ""}, ${p.il || ""}`.trim();
  const wikiExtract = (webBundle.tools.wikipedia?.extract || "").slice(0, 320);
  const ddgExtract = (webBundle.tools.duckduckgo?.abstractText || webBundle.tools.duckduckgo?.relatedTopics?.[0]?.text || "").slice(0, 260);

  const parcelTitle = `${p.il || "Amasya"} / ${p.ilce || "Merkez"} ${p.mahalle || ""} · ${p.ada || "-"}/${p.parsel || "-"} (${Number(p.alanM2 || 0).toLocaleString("tr-TR")} m²)`;

  const agentSpecs = [
    {
      id: "kadastro-topo",
      name: "Ajan 1 · Kadastro & Topoğrafya Uzmanı",
      systemPrompt:
        "Sen Saray Emlak Gayrimenkul için çalışan Türkiye TKGM kadastro, 3194 İmar Kanunu, 5403 Toprak Koruma Kanunu ve topoğrafya uzmanısın. Verilen gerçek verilere dayanarak 3-4 maddelik net Türkçe teknik değerlendirme yaz.",
      userPrompt:
        `Parsel: ${parcelTitle}, Nitelik: ${p.nitelik}, İmar: ${p.imarDurumu}, TAKS: ${p.taks}, KAKS: ${p.kaks}, Hmax: ${p.hmax} m, DOP: %${Math.round((p.dopOrani || 0) * 100)}.\n` +
        `3194 İnşaat Potansiyeli: Taban ${imar.sonuc3194.tabanAlaniM2} m², Toplam Emsal İnşaat ${imar.sonuc3194.toplamInsaatM2} m², Kat Adedi: ${imar.sonuc3194.katAdedi}.\n` +
        `5403 Durumu: ${imar.denetim5403.mesaj}\n` +
        `Canlı Open-Meteo Rakım: ${elevVal} m | Canlı Nominatim Konum: ${nomDisplay}.\n` +
        `Amaç Modu: ${purposeMode}. Kadastro, imar ve topoğrafya analizini özetle.`,
      fallbackSummary:
        `**Kadastro & İmar Özeti (${parcelTitle})**\n` +
        `- **Yapılaşma Potansiyeli (3194):** TAKS ${imar.girdi.taks} / KAKS ${imar.girdi.kaks} ile azami **${imar.sonuc3194.tabanAlaniM2.toLocaleString("tr-TR")} m²** taban alanı ve **${imar.sonuc3194.toplamInsaatM2.toLocaleString("tr-TR")} m²** toplam emsal inşaat alanı (${imar.sonuc3194.katAdedi} kat, ~${imar.sonuc3194.tahminiBagimsizBolum} bağımsız bölüm).\n` +
        `- **5403 / DOP Denetimi:** ${imar.denetim5403.mesaj} ${imar.sonuc3194.dopUyari}\n` +
        `- **Canlı Konum & Rakım:** Open-Meteo rakımı **${elevVal} m**, Nominatim ters jeokodlama: *${nomDisplay}*.`
    },
    {
      id: "bolge-risk",
      name: "Ajan 2 · Bölge, Çevre & Afet Risk Uzmanı",
      systemPrompt:
        "Sen Türkiye deprem/KAFZ, çevre POI yaşam kalitesi, MEYDİP/OSB sanayi yakınlığı ve bölgesel ekonomi analisti bir yapay zeka ajanısın. Kısa ve somut Türkçe risk-fırsat değerlendirmesi üret.",
      userPrompt:
        `Konum: ${parcelTitle} (${lat.toFixed(4)}, ${lng.toFixed(4)}).\n` +
        `Deprem/Fay: En yakın fay ${deprem.enYakinFay.ad} (${deprem.enYakinFay.mesafeKm} km), PGA: ${deprem.pgaTahminiG}g, Son 1 yılda 50 km'de M4.0+ deprem: ${deprem.sonDepremler50KmCount}.\n` +
        `Çevre Yaşam Puanı: ${cevre.yasamPuani}/100.\n` +
        `En Yakın OSB: ${nearestOsb ? `${nearestOsb.adi} (${nearestOsb.mesafeKm} km, ${nearestOsb.bosSanayiParsel} boş parsel)` : "Yok"}.\n` +
        `PVGIS Güneş (GES): ${ges.gesKwhKwp} kWh/kWp·yıl.\n` +
        `TR Wikipedia Özeti: ${wikiExtract || "Bilgi yok"}\nDuckDuckGo Bağlam: ${ddgExtract || "Bilgi yok"}\nBölge, altyapı ve afet risklerini değerlendir.`,
      fallbackSummary:
        `**Bölge, Çevre & Afet Riski**\n` +
        `- **Sismik & Zemin:** En yakın aktif hat *${deprem.enYakinFay.ad}* (**${deprem.enYakinFay.mesafeKm} km**), tahmini PGA **${deprem.pgaTahminiG}g** (${deprem.depremDerecesi}). 50 km yarıçapta son 1 yılda M4.0+ **${deprem.sonDepremler50KmCount}** kayıt.\n` +
        `- **Yaşam & Altyapı:** Çevre Yaşam Puanı **${cevre.yasamPuani}/100**; güneş enerjisi potansiyeli **${ges.gesKwhKwp} kWh/kWp·yıl**.\n` +
        `- **Sanayi & Bölge Bağlamı:** En yakın MEYDİP OSB: **${nearestOsb?.adi || "Bölge OSB"}** (${nearestOsb?.mesafeKm ?? "-"} km). ${wikiExtract ? `Wikipedia: ${wikiExtract}` : ""}`
    },
    {
      id: "piyasa-degerleme",
      name: "Ajan 3 · Piyasa Değerleme & İhale Analisti",
      systemPrompt:
        "Sen Türkiye gayrimenkul değerleme, IQR emsal bandı, ihale eşleştirme ve TPS-01..10 alıcı koruma uzmanısın. Verilen piyasa bantlarıyla somut değerleme yorumu yaz.",
      userPrompt:
        `Parsel: ${parcelTitle}, Tahmini Birim Fiyat: ${Number(p.fiyatM2 || piyasa.p50).toLocaleString("tr-TR")} TL/m².\n` +
        `Bölge Piyasa Bandı: P25=${piyasa.p25.toLocaleString("tr-TR")} TL/m², P50=${piyasa.p50.toLocaleString("tr-TR")} TL/m², P75=${piyasa.p75.toLocaleString("tr-TR")} TL/m² (Güven: ${piyasa.guven}).\n` +
        `Bölgesel İhale Eşleşmeleri: ${ihaleMatch.toplam} adet (Tarihsel P50=${ihaleMatch.tarihselBant.p50.toLocaleString("tr-TR")} TL/m²).\n` +
        `EVDS Yıllık Arsa Endeksi Değişimi: %${piyasa.makroEvds.arsaEndeksiYillikYuzde}.\n` +
        `Fiyat bandı, alım-satım stratejisi ve TPS-01..10 kontrol noktalarını özetle.`,
      fallbackSummary:
        `**Piyasa Değerleme & İhale Analizi**\n` +
        `- **IQR Emsal Bandı:** Alt bant **${piyasa.p25.toLocaleString("tr-TR")} TL/m²**, medyan **${piyasa.p50.toLocaleString("tr-TR")} TL/m²**, üst bant **${piyasa.p75.toLocaleString("tr-TR")} TL/m²** (${piyasa.guven}).\n` +
        `- **Toplam Tahmini Değer:** Yaklaşık **${Math.round((p.alanM2 || 0) * (p.fiyatM2 || piyasa.p50)).toLocaleString("tr-TR")} TL** (+%4 alıcı/satıcı toplam tapu harcı referansı).\n` +
        `- **İhale & TPS Denetimi:** Bölgede **${ihaleMatch.toplam}** aktif/yaklaşan ihale eşleşmesi mevcut. Tapu takyidat, kadastro yolu ve EİDS yetki belgesi doğrulaması önerilir.`
    }
  ];

  const deadlineAt = startedAt + PIPELINE_DEADLINE_MS;
  const agents = [];
  for (let i = 0; i < agentSpecs.length; i++) {
    if (i > 0 && deadlineAt - Date.now() > INTER_AGENT_DELAY_MS) {
      await sleep(INTER_AGENT_DELAY_MS);
    }
    const result = await runAgentWithFallback({ ...agentSpecs[i], allowRemote, deadlineAt });
    agents.push(result);
  }

  // 4th Agent: Executive synthesis (receives outputs of Agents 1-3)
  if (deadlineAt - Date.now() > INTER_AGENT_DELAY_MS) {
    await sleep(INTER_AGENT_DELAY_MS);
  }
  const synthesisPrompt =
    `Aşağıdaki 3 uzman ajanın analizlerini ${purposeMode} amaç moduna göre birleştir ve yatırımcıya/alıcıya net bir Yönetici Özeti + 3 Adımlı Aksiyon Planı sun.\n` +
    `Rapor sonunda mutlaka Saray Emlak Gayrimenkul kurumsal imzasını belirt (Yetki Belge No: 0500073, Amasya Vergi Dairesi, Ofis Tel: (358) 212 25 05, Broker Zeki YILDIZELİ +90 546 913 23 71, Broker Kağan Sencer KÖKSAL +90 540 780 01 01). Kişisel kimlik numarası veya vergi numarası yazma.\n\n` +
    agents.map((a) => `### ${a.name}\n${a.summary}`).join("\n\n");

  const fallbackSynthesis =
    `### Saray Emlak Gayrimenkul — Yönetici Özeti (${purposeMode} Modu)\n` +
    `**Taşınmaz:** ${parcelTitle}\n` +
    `1. **İmar & Kullanım:** ${p.imarDurumu} kapsamında **${imar.sonuc3194.toplamInsaatM2.toLocaleString("tr-TR")} m²** inşaat potansiyeli; **${elevVal} m** rakım.\n` +
    `2. **Değer & Risk Dengesi:** Bölge medyanı **${piyasa.p50.toLocaleString("tr-TR")} TL/m²**, Çevre Yaşam Puanı **${cevre.yasamPuani}/100**, en yakın fay **${deprem.enYakinFay.mesafeKm} km**.\n` +
    `3. **Sonraki Adım:** Belediye KEOS e-İmar paftası ve Web Tapu takyidat teyidi sonrası Saray Emlak Broker ekibiyle yer gösterme ve teklif aşamasına geçilmesi önerilir.\n\n` +
    `---\n` +
    `**${SARAY_CORPORATE_STAMP.marka}** · Yetki Belge No: **${SARAY_CORPORATE_STAMP.yetkiBelgeNo}** · ${SARAY_CORPORATE_STAMP.vergiDairesi} · Ofis: **${SARAY_CORPORATE_STAMP.ofisTel}**\n` +
    `${SARAY_CORPORATE_STAMP.brokers.map((b) => `${b.ad}: ${b.tel}`).join(" | ")}`;

  const agent4 = await runAgentWithFallback({
    id: "sentez-rapor",
    name: "Ajan 4 · Yönetici Sentez & Yatırım Komitesi",
    systemPrompt:
      "Sen Saray Emlak Gayrimenkul Baş Yatırım Danışmanısın. Önceki 3 ajanın çıktılarından çelişkisiz, net, Türkçe bir yönetici sentezi ve aksiyon planı hazırla. Kişisel kimlik numarası veya vergi numarası asla üretme.",
    userPrompt: synthesisPrompt,
    fallbackSummary: fallbackSynthesis,
    allowRemote,
    deadlineAt
  });
  agents.push(agent4);

  const remoteOkCount = agents.filter((a) => a.status === "ok").length;
  const fullMarkdown = [
    `# Saray Emlak Gayrimenkul — Çoklu Ajan Parsel Analiz Raporu`,
    `**Taşınmaz:** ${parcelTitle} | **Amaç Modu:** ${purposeMode}`,
    ``,
    ...agents.map((a) => `## ${a.name} (${a.provider} · ${a.status})\n${a.summary}\n`),
    `---`,
    `### Kurumsal Onay & İletişim`,
    `- **Kurum:** ${SARAY_CORPORATE_STAMP.marka}`,
    `- **Yetki Belge No:** ${SARAY_CORPORATE_STAMP.yetkiBelgeNo}`,
    `- **Vergi Dairesi:** ${SARAY_CORPORATE_STAMP.vergiDairesi}`,
    `- **Ofis Tel:** ${SARAY_CORPORATE_STAMP.ofisTel}`,
    `- **Brokerlar:** ${SARAY_CORPORATE_STAMP.brokers.map((b) => `${b.ad} (${b.tel})`).join(" · ")}`
  ].join("\n");

  return {
    ok: true,
    raporId: `SE-AI-${Date.now().toString(36).toUpperCase()}`,
    generatedAt: new Date().toISOString(),
    totalLatencyMs: Date.now() - startedAt,
    purposeMode,
    remoteOkCount,
    parcel: {
      id: p.id,
      il: p.il,
      ilce: p.ilce,
      mahalle: p.mahalle,
      ada: p.ada,
      parsel: p.parsel,
      alanM2: p.alanM2,
      center: [lng, lat]
    },
    kurumsalDamga: SARAY_CORPORATE_STAMP,
    webTools: webBundle,
    agents,
    markdown: fullMarkdown
  };
}

export async function runContextualPxAssistant({
  soru = "",
  parcel = null,
  purposeMode = "Genel",
  provider = "auto"
} = {}) {
  const cleanSoru = String(soru || "").trim() || "Bu parselin imar, risk ve yatırım özetini çıkar.";
  const parcelCtx = parcel
    ? `Aktif Parsel: ${parcel.il || "Amasya"} / ${parcel.ilce || "Merkez"} ${parcel.mahalle || ""}, ${parcel.ada || "-"}/${parcel.parsel || "-"}, Alan: ${parcel.alanM2 || "-"} m², Nitelik: ${parcel.nitelik || "-"}, İmar: ${parcel.imarDurumu || "-"}, TAKS: ${parcel.taks ?? "-"}, KAKS: ${parcel.kaks ?? "-"}, Değer: ${parcel.tasinmazDeger || "-"} TL.`
    : "Aktif parsel henüz seçilmedi; genel Türkiye/Amasya mevzuatı üzerinden yanıtla.";

  const systemPrompt =
    `Sen Saray Emlak Gayrimenkul (Yetki Belge No: 0500073, Amasya Vergi Dairesi, Ofis Tel: (358) 212 25 05) akıllı parsel asistanısın. ` +
    `Kullanıcının amaç modu: ${purposeMode}. ${parcelCtx} ` +
    `Kısa, net, Türkçe ve gerekirse Markdown tablo/madde biçiminde yanıt ver. Kişisel kimlik numarası veya vergi numarası kesinlikle üretme.`;

  const res = await runFailoverCompletion({
    prompt: cleanSoru,
    provider: String(provider || "auto"),
    systemPrompt,
    maxTokens: 560,
    bypassCache: Boolean(parcel)
  });

  const dugmeler = [
    { id: "harita", ad: "3B Harita & Karne", href: parcel?.id ? `/harita.html?id=${encodeURIComponent(parcel.id)}` : "/harita.html" },
    { id: "belge", ad: "Belge & Ekspertiz Merkezi", href: parcel?.id ? `/belge-merkezi.html?id=${encodeURIComponent(parcel.id)}` : "/belge-merkezi.html" },
    { id: "imar", ad: "3194 İmar Hesapla", href: "/imar-durumu.html" },
    { id: "fiyat", ad: "IQR Fiyat Analizi", href: "/fiyat-analizi.html" }
  ];

  return {
    ok: true,
    yanit: res.text,
    provider: res.provider,
    latencyMs: res.latencyMs,
    cached: res.cached,
    dugmeler
  };
}
