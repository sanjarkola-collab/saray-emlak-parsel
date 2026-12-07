import { PARCELS, formatTRY } from "./data/parcels.js";

let activeParcel = null;
let activePurposeMode = "Genel";

function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeUrl(href) {
  const raw = String(href ?? "").trim();
  if (!raw || /[\u0000-\u001F\u007F]/.test(raw) || raw.startsWith("//") || raw.startsWith("\\")) {
    return null;
  }
  try {
    const base = typeof window !== "undefined" ? window.location.origin : "https://sarayemlak.local";
    const parsed = new URL(raw, base);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return raw.startsWith("/") ? raw.slice(1) : raw;
    }
  } catch {}
  return null;
}

function formatInlineMd(escapedLine) {
  return escapedLine
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/(^|[^*])\*([^*]+?)\*(?!\*)/g, "$1<em>$2</em>");
}

function isTableRow(line) {
  const t = line.trim();
  return t.startsWith("|") && t.includes("|", 1);
}

function isTableSeparator(line) {
  const t = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells = t.split("|").map((c) => c.trim());
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function splitTableCells(line) {
  const t = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return t.split("|").map((c) => c.trim());
}

export function renderSafeMarkdown(rawText) {
  const safe = escHtml(rawText || "");
  const lines = safe.split(/\r?\n/);
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Markdown table block
    if (isTableRow(trimmed) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableCells(trimmed);
      i += 2;
      const rows = [];
      while (i < lines.length && isTableRow(lines[i])) {
        rows.push(splitTableCells(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${formatInlineMd(h)}</th>`).join("")}</tr></thead>`;
      const tbody = rows.length
        ? `<tbody>${rows
            .map(
              (r) =>
                `<tr>${headers
                  .map((_, idx) => `<td>${formatInlineMd(r[idx] ?? "")}</td>`)
                  .join("")}</tr>`
            )
            .join("")}</tbody>`
        : "";
      out.push(`<div class="asistan-md-table-wrap"><table class="asistan-md-table">${thead}${tbody}</table></div>`);
      continue;
    }

    // Horizontal rule
    if (/^-{3,}$/.test(trimmed)) {
      out.push("<hr />");
      i++;
      continue;
    }

    // Headings
    const hMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const level = Math.min(4, hMatch[1].length + 2);
      out.push(`<h${level}>${formatInlineMd(hMatch[2])}</h${level}>`);
      i++;
      continue;
    }

    // Unordered list
    if (/^[-*]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(`<li>${formatInlineMd(lines[i].trim().replace(/^[-*]\s+/, ""))}</li>`);
        i++;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(`<li>${formatInlineMd(lines[i].trim().replace(/^\d+\.\s+/, ""))}</li>`);
        i++;
      }
      out.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Paragraph (coalesce consecutive plain lines)
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^#{1,3}\s+/.test(lines[i].trim()) &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim()) &&
      !/^-{3,}$/.test(lines[i].trim()) &&
      !(isTableRow(lines[i].trim()) && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(formatInlineMd(lines[i].trim()));
      i++;
    }
    out.push(`<p>${paraLines.join("<br />")}</p>`);
  }

  return out.join("");
}

function formatParcelBadge(parcel, purposeMode) {
  if (!parcel) {
    return `Genel Mod · ${purposeMode || "Genel"}`;
  }
  const loc = [parcel.il, parcel.ilce, parcel.mahalle].filter(Boolean).join(" / ");
  const ap = parcel.ada || parcel.parsel ? ` · ${parcel.ada || "-"}/${parcel.parsel || "-"}` : "";
  const area = parcel.alanM2 ? ` · ${Number(parcel.alanM2).toLocaleString("tr-TR")} m²` : "";
  return `📍 ${loc}${ap}${area} · Mod: ${purposeMode || "Genel"}`;
}

function localGeminiFallback(question, parcel = null, purposeMode = "Genel") {
  const q = String(question || "").toLowerCase();
  const p = parcel || PARCELS[0];

  if (q.includes("tarım") || q.includes("tarla") || q.includes("5403")) {
    return (
      `### 5403 Tarım Arazisi Değerlendirmesi (${p.il} / ${p.ilce})\n` +
      `- **Asgari Bölünmezlik:** Tarla vasfındaki arazilerde 20.000 m² altı ifraz/hisselendirme kısıtlıdır.\n` +
      `- **Aktif Parsel:** ${Number(p.alanM2 || 0).toLocaleString("tr-TR")} m² · ${p.nitelik || "Taşınmaz"} (${p.kanun5403 ? "5403 Kısıtlı" : "İmar Planı Kapsamında"}).\n` +
      `- **Amaç Modu:** ${purposeMode}`
    );
  }
  if (q.includes("orman") || q.includes("sit")) {
    return (
      `### Orman / Sit Koruma Kontrolü\n` +
      `- **6831 Orman / 2863 Sit:** Tapu beyanlar hanesinde 2B, orman tahdidi veya 1./2./3. derece arkeolojik/doğal sit şerhi bulunup bulunmadığı Web Tapu ve e-Plan üzerinden teyit edilmelidir.\n` +
      `- **Aktif Parsel:** ${p.il} / ${p.ilce} ${p.ada || "-"}/${p.parsel || "-"}`
    );
  }
  if (q.includes("sanayi") || q.includes("osb")) {
    return (
      `### Sanayi / OSB Yakınlık & MEYDİP Özeti\n` +
      `- **Bölge Sanayi Altyapısı:** Amasya Merkez OSB, Merzifon OSB, Suluova Besi OSB ve Taşova/Gümüşhacıköy aksındaki boş sanayi parselleri haritada MEYDİP katmanından filtrelenebilir.\n` +
      `- **Değerleme:** Sanayi/OSB koridoruna yakınlık lojistik ve kira çarpanını doğrudan etkiler.`
    );
  }
  if (q.includes("turizm") || q.includes("gelişme")) {
    return (
      `### Gelişme & Turizm İmarı Değerlendirmesi\n` +
      `- **Plan Durumu:** ${p.imarDurumu || "İmar / Gelişme Alanı"} (TAKS ${p.taks ?? "-"} / KAKS ${p.kaks ?? "-"}).\n` +
      `- **3194 Notu:** Gelişme konut veya termal/turizm alanlarında 18. Madde DOP kesintisi (%45 yasal üst sınır) ve altyapı katılım payı kontrol edilmelidir.`
    );
  }
  if (q.includes("amasya") || q.includes("124") || q.includes("parsel") || parcel) {
    return (
      `### Saray Emlak AI Özeti (${p.il} / ${p.ilce} ${p.ada || "-"}/${p.parsel || "-"})\n` +
      `| Parametre | Değer |\n| --- | --- |\n` +
      `| Alan & Nitelik | ${Number(p.alanM2 || 0).toLocaleString("tr-TR")} m² · ${p.nitelik || "-"} |\n` +
      `| İmar Durumu | ${p.imarDurumu || "-"} (TAKS ${p.taks ?? "-"} / KAKS ${p.kaks ?? "-"}) |\n` +
      `| Değer / Emsal | ${p.tasinmazDeger ? formatTRY(p.tasinmazDeger) : "-"} (${p.emsalBand || "-"}) |`
    );
  }
  if (q.includes("video") || q.includes("drone")) {
    return "Sanal Drone Videosu için **Drone Stüdyo** sayfasında il/ada/parsel seçip Mühür, Buz veya Şimşek temasını seçebilirsiniz. 9:16 dikey video ve Saray Emlak iletişim kartı otomatik hazırlanır.";
  }
  if (q.includes("imar") || q.includes("taks") || q.includes("kaks")) {
    return "TAKS taban alanı katsayısını, KAKS (Emsal) toplam inşaat alanını belirler. Örneğin 1.420 m² arsada KAKS 1.40 ile 1.988 m² toplam inşaat alanı hesaplanır.";
  }
  return "Saray Emlak Gayrimenkul AI Asistanı hazır. Ada/parsel sorgusu, TAKS/KAKS hesabı, arazi kullanım türleri (Tarım, Orman, Gelişme, Sanayi/OSB, Turizm, Sit) veya ekspertiz raporu hakkında soru sorabilirsiniz.";
}

function defaultDugmeler(parcel) {
  const idParam = parcel?.id ? `?id=${encodeURIComponent(parcel.id)}` : "";
  return [
    { id: "harita", ad: "3B Harita & Karne", href: `harita.html${idParam}` },
    { id: "belge", ad: "Belge & Ekspertiz Merkezi", href: `belge-merkezi.html${idParam}` },
    { id: "imar", ad: "3194 İmar Hesapla", href: "imar-durumu.html" }
  ];
}

function updateContextBadgeUI() {
  const ctxBar = document.getElementById("asistan-ctx-bar");
  if (!ctxBar) return;
  ctxBar.textContent = formatParcelBadge(activeParcel, activePurposeMode);
  ctxBar.classList.toggle("has-parcel", Boolean(activeParcel));
}

export function setAsistanContext(parcel, purposeMode = "Genel") {
  activeParcel = parcel && typeof parcel === "object" ? parcel : null;
  activePurposeMode = String(purposeMode || "Genel");
  updateContextBadgeUI();
}

// Always expose global context setter even before/after initAsistan
if (typeof window !== "undefined") {
  window.saraySetAsistanContext = (parcel, purposeMode = "Genel") => {
    setAsistanContext(parcel, purposeMode);
  };
}

export function initAsistan() {
  if (document.getElementById("asistan-fab")) {
    updateContextBadgeUI();
    return;
  }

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
        <small>Bağlamsal Parsel &amp; Mevzuat Danışmanı</small>
      </div>
      <button type="button" class="asistan-close" aria-label="Kapat">✕</button>
    </div>
    <div id="asistan-ctx-bar" class="asistan-ctx-bar"></div>
    <div class="asistan-provider-bar">
      <label for="asistan-provider">Sağlayıcı:</label>
      <select id="asistan-provider">
        <option value="auto">Auto Failover</option>
        <option value="gemini">Google Gemini</option>
        <option value="groq">Groq</option>
        <option value="openrouter">OpenRouter</option>
        <option value="pollinations">Pollinations</option>
      </select>
    </div>
    <div class="asistan-chips" aria-label="Arazi Kullanımı ve Hızlı Sorular">
      <button type="button" class="asistan-chip land-chip" data-land="Tarım">Tarım</button>
      <button type="button" class="asistan-chip land-chip" data-land="Orman">Orman</button>
      <button type="button" class="asistan-chip land-chip" data-land="Gelişme">Gelişme</button>
      <button type="button" class="asistan-chip land-chip" data-land="Sanayi/OSB">Sanayi/OSB</button>
      <button type="button" class="asistan-chip land-chip" data-land="Turizm">Turizm</button>
      <button type="button" class="asistan-chip land-chip" data-land="Sit">Sit</button>
      <button type="button" class="asistan-chip" data-q="Seçili parsel için TAKS/KAKS ve imar potansiyelini özetle.">TAKS / KAKS</button>
      <button type="button" class="asistan-chip" data-q="Bu parsel için yatırım riskleri ve piyasa değerlendirmesi nedir?">Risk &amp; Piyasa</button>
    </div>
    <div class="asistan-body" id="asistan-messages">
      <div class="asistan-msg bot asistan-md">
        <p>Merhaba! Ben <strong>Saray Emlak Gayrimenkul</strong> AI Asistanı. Aktif parseliniz veya arazi kullanım türleri (Tarım, Orman, Gelişme, Sanayi/OSB, Turizm, Sit) hakkında soru sorabilirsiniz.</p>
      </div>
    </div>
    <form class="asistan-form" id="asistan-form">
      <input type="text" id="asistan-input" placeholder="Ada/parsel veya soru yazın..." autocomplete="off" />
      <button type="submit" class="btn btn-accent btn-sm">Sor</button>
    </form>
  `;

  document.body.appendChild(fab);
  document.body.appendChild(panel);
  updateContextBadgeUI();

  const msgBox = panel.querySelector("#asistan-messages");
  const form = panel.querySelector("#asistan-form");
  const input = panel.querySelector("#asistan-input");
  const providerSel = panel.querySelector("#asistan-provider");

  function renderBotReply(targetDiv, markdownText, metaText, dugmeler = []) {
    targetDiv.className = "asistan-msg bot asistan-md";
    targetDiv.innerHTML = renderSafeMarkdown(markdownText);

    if (Array.isArray(dugmeler) && dugmeler.length > 0) {
      const actionsWrap = document.createElement("div");
      actionsWrap.className = "asistan-actions";
      dugmeler.forEach((btn) => {
        if (!btn || !btn.ad) return;
        const href = String(btn.href || "").trim();
        const isTrigger = !href || href.startsWith("#") || href.startsWith("action:");
        if (isTrigger) {
          const actionBtn = document.createElement("button");
          actionBtn.type = "button";
          actionBtn.className = "asistan-action-chip";
          actionBtn.dataset.actionId = String(btn.id || "");
          actionBtn.textContent = btn.ad;
          actionBtn.addEventListener("click", () => {
            window.dispatchEvent(
              new CustomEvent("saray:asistan-action", {
                detail: { id: btn.id, href, parcel: activeParcel, purposeMode: activePurposeMode }
              })
            );
            if (href.startsWith("#") && href.length > 1) {
              const targetEl = document.querySelector(href);
              if (targetEl) targetEl.scrollIntoView({ behavior: "smooth" });
            }
          });
          actionsWrap.appendChild(actionBtn);
        } else {
          const safeHref = safeUrl(href);
          if (!safeHref) return;
          const linkEl = document.createElement("a");
          linkEl.className = "asistan-action-chip";
          linkEl.href = safeHref;
          linkEl.textContent = `${btn.ad} →`;
          linkEl.addEventListener("click", () => {
            if (activeParcel) {
              try {
                sessionStorage.setItem("saray_active_parcel", JSON.stringify(activeParcel));
              } catch {}
            }
          });
          actionsWrap.appendChild(linkEl);
        }
      });
      if (actionsWrap.children.length > 0) {
        targetDiv.appendChild(actionsWrap);
      }
    }

    if (metaText) {
      const small = document.createElement("small");
      small.className = "asistan-meta";
      small.textContent = metaText;
      targetDiv.appendChild(small);
    }
    msgBox.scrollTop = msgBox.scrollHeight;
  }

  const appendMsg = (text, role, meta = "") => {
    const div = document.createElement("div");
    div.className = `asistan-msg ${role}`;
    if (role === "bot") {
      renderBotReply(div, text, meta, []);
    } else {
      div.textContent = text;
    }
    msgBox.appendChild(div);
    msgBox.scrollTop = msgBox.scrollHeight;
    return div;
  };

  async function askQuestion(text) {
    const clean = String(text || "").trim();
    if (!clean) return;
    appendMsg(clean, "user");
    input.value = "";
    const loading = appendMsg("Yanıt hazırlanıyor...", "bot");

    const payload = {
      soru: clean,
      parcel: activeParcel,
      purposeMode: activePurposeMode,
      provider: providerSel.value
    };

    try {
      let res = await fetch("/api/px-asistan/sor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        res = await fetch("/api/asistan/sor", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ soru: clean, provider: providerSel.value })
        });
      }
      if (res.ok) {
        const data = await res.json();
        const badge =
          data.provider === "local-fallback"
            ? `🛡️ Yerel Yedek · ${data.latencyMs ?? 0}ms`
            : `⚡ ${data.provider}${data.cached ? " (önbellek)" : ""} · ${data.latencyMs ?? 0}ms`;
        renderBotReply(
          loading,
          data.yanit || localGeminiFallback(clean, activeParcel, activePurposeMode),
          badge,
          Array.isArray(data.dugmeler) && data.dugmeler.length ? data.dugmeler : defaultDugmeler(activeParcel)
        );
        return;
      }
    } catch {
      // Static/offline mode fallback
    }

    renderBotReply(
      loading,
      localGeminiFallback(clean, activeParcel, activePurposeMode),
      "🛡️ Statik Yerel Yedek",
      defaultDugmeler(activeParcel)
    );
  }

  fab.addEventListener("click", () => {
    panel.classList.toggle("open");
    if (panel.classList.contains("open")) input.focus();
  });

  panel.querySelector(".asistan-close").addEventListener("click", () => {
    panel.classList.remove("open");
  });

  panel.querySelectorAll(".asistan-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const land = chip.dataset.land;
      if (land) {
        const parcelDesc = activeParcel
          ? `${activeParcel.il || ""} / ${activeParcel.ilce || ""} ${activeParcel.mahalle || ""} (${activeParcel.ada || "-"}/${activeParcel.parsel || "-"}) parseli`
          : "bu bölge";
        askQuestion(`${parcelDesc} için "${land}" arazi kullanımı / mevzuat / yatırım uygunluğu analizi nedir?`);
      } else {
        askQuestion(chip.dataset.q || chip.textContent);
      }
    });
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
