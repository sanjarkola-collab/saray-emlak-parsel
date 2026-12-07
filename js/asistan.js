import { PARCELS, formatTRY } from "./data/parcels.js";

function localGeminiFallback(question) {
  const q = question.toLowerCase();
  if (q.includes("amasya") || q.includes("124") || q.includes("parsel")) {
    const p = PARCELS[0];
    return `Saray Emlak AI Özeti (${p.il} / ${p.ilce} ${p.ada}/${p.parsel}): ${p.alanM2} m² ${p.nitelik}, İmar: ${p.imarDurumu} (TAKS ${p.taks} / KAKS ${p.kaks}). Bölge emsali ${p.emsalBand}, tahmini değer ${formatTRY(p.tasinmazDeger)}.`;
  }
  if (q.includes("video") || q.includes("drone")) {
    return "Sanal Drone Videosu için 'Drone Stüdyo' sayfasında il/ada/parsel seçip Mühür, Buz veya Şimşek temasını seçebilirsiniz. 9:16 dikey video ve Saray Emlak iletişim kartı otomatik hazırlanır.";
  }
  if (q.includes("imar") || q.includes("taks") || q.includes("kaks")) {
    return "TAKS taban alanı katsayısını, KAKS (Emsal) toplam inşaat alanını belirler. Örneğin 1.420 m² arsada KAKS 1.40 ile 1.988 m² toplam inşaat alanı hesaplanır. Ayrıntı için İmar Durumu aracını açabilirsiniz.";
  }
  return "Saray Emlak Gayrimenkul AI Asistanı hazır. Ada/parsel sorgusu, TAKS/KAKS hesabı, Amasya ve Türkiye geneli emsal fiyat analizi veya sanal drone videosu hakkında soru sorabilirsiniz.";
}

export function initAsistan() {
  if (document.getElementById("asistan-fab")) return;

  const fab = document.createElement("button");
  fab.id = "asistan-fab";
  fab.className = "asistan-fab";
  fab.type = "button";
  fab.innerHTML = `<span>✦</span><span>Saray AI Asistan</span>`;

  const panel = document.createElement("section");
  panel.id = "asistan-panel";
  panel.className = "asistan-panel";
  panel.setAttribute("aria-label", "Saray Emlak AI Asistanı");
  panel.innerHTML = `
    <div class="asistan-head">
      <div>
        <strong>Saray Emlak AI Asistan</strong>
        <small>Multi-Provider Failover (Gemini · Groq · OpenRouter)</small>
      </div>
      <button type="button" class="asistan-close" aria-label="Kapat">✕</button>
    </div>
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 14px;background:var(--s1);border-bottom:1px solid var(--line);font-size:12px;">
      <label for="asistan-provider" style="font-weight:700;color:var(--ink-3);">Sağlayıcı:</label>
      <select id="asistan-provider" style="border:1px solid var(--line-2);border-radius:8px;padding:4px 8px;font-size:12px;background:var(--paper);color:var(--ink-1);">
        <option value="auto">Auto Failover</option>
        <option value="gemini">Google Gemini</option>
        <option value="groq">Groq</option>
        <option value="openrouter">OpenRouter</option>
        <option value="pollinations">Pollinations</option>
      </select>
    </div>
    <div class="asistan-chips">
      <button type="button" class="asistan-chip" data-q="Amasya 124/12 parsel analizi nedir?">Amasya 124/12 analiz</button>
      <button type="button" class="asistan-chip" data-q="TAKS ve KAKS nasıl hesaplanır?">TAKS / KAKS hesabı</button>
      <button type="button" class="asistan-chip" data-q="Sanal drone videosu nasıl hazırlanır?">Drone videosu</button>
    </div>
    <div class="asistan-body" id="asistan-messages">
      <div class="asistan-msg bot">Merhaba! Ben Saray Emlak Gayrimenkul AI Asistanı. Parsel sorgu, imar durumu, emsal fiyat ve sanal drone videosu hakkında sorabilirsiniz.</div>
    </div>
    <form class="asistan-form" id="asistan-form">
      <input type="text" id="asistan-input" placeholder="Ada/parsel veya soru yazın..." autocomplete="off" />
      <button type="submit" class="btn btn-accent btn-sm">Sor</button>
    </form>
  `;

  document.body.appendChild(fab);
  document.body.appendChild(panel);

  const msgBox = panel.querySelector("#asistan-messages");
  const form = panel.querySelector("#asistan-form");
  const input = panel.querySelector("#asistan-input");
  const providerSel = panel.querySelector("#asistan-provider");

  const appendMsg = (text, role, meta = "") => {
    const div = document.createElement("div");
    div.className = `asistan-msg ${role}`;
    div.textContent = text;
    if (meta) {
      const small = document.createElement("small");
      small.style.cssText = "display:block;margin-top:6px;font-size:10px;opacity:0.65;";
      small.textContent = meta;
      div.appendChild(small);
    }
    msgBox.appendChild(div);
    msgBox.scrollTop = msgBox.scrollHeight;
    return div;
  };

  async function askQuestion(text) {
    const clean = text.trim();
    if (!clean) return;
    appendMsg(clean, "user");
    input.value = "";
    const loading = appendMsg("Yanıt hazırlanıyor...", "bot");

    try {
      const res = await fetch("/api/asistan/sor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ soru: clean, provider: providerSel.value })
      });
      if (res.ok) {
        const data = await res.json();
        const badge = data.provider === "local-fallback"
          ? `🛡️ Yerel Yedek · ${data.latencyMs ?? 0}ms`
          : `⚡ ${data.provider}${data.cached ? " (önbellek)" : ""} · ${data.latencyMs ?? 0}ms`;
        loading.textContent = data.yanit || localGeminiFallback(clean);
        const small = document.createElement("small");
        small.style.cssText = "display:block;margin-top:6px;font-size:10px;opacity:0.65;";
        small.textContent = badge;
        loading.appendChild(small);
        return;
      }
    } catch {
      // Static mode fallback
    }
    loading.textContent = localGeminiFallback(clean);
    const small = document.createElement("small");
    small.style.cssText = "display:block;margin-top:6px;font-size:10px;opacity:0.65;";
    small.textContent = "🛡️ Statik Yerel Yedek";
    loading.appendChild(small);
  }

  fab.addEventListener("click", () => {
    panel.classList.toggle("open");
    if (panel.classList.contains("open")) input.focus();
  });

  panel.querySelector(".asistan-close").addEventListener("click", () => {
    panel.classList.remove("open");
  });

  panel.querySelectorAll(".asistan-chip").forEach((chip) => {
    chip.addEventListener("click", () => askQuestion(chip.dataset.q || chip.textContent));
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    askQuestion(input.value);
  });

  window.sarayAsistanAsk = (question) => {
    panel.classList.add("open");
    askQuestion(String(question || ""));
  };
}
