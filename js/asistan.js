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
  return "Saray Emlak Gayrimenkul AI Asistanı hazır. Ada/parsel sorgusu, TAKS/KAKS hesabı, Amasya ve Türkiye geneli emsal fiyat analizi veya sanal drone videosu hakkında soru sorabilirsiniz. (Canlı Gemini API için Node sunucusunu GEMINI_API_KEY ile başlatın.)";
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
        <small>Gemini API destekli parsel &amp; imar danışmanı</small>
      </div>
      <button type="button" class="asistan-close" aria-label="Kapat">✕</button>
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

  const appendMsg = (text, role) => {
    const div = document.createElement("div");
    div.className = `asistan-msg ${role}`;
    div.textContent = text;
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
        body: JSON.stringify({ soru: clean })
      });
      if (res.ok) {
        const data = await res.json();
        loading.textContent = data.yanit || localGeminiFallback(clean);
        return;
      }
    } catch {
      // Static mode fallback
    }
    loading.textContent = localGeminiFallback(clean);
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
}
