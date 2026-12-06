import { initAsistan } from "./asistan.js";
import { AMASYA_ILCELER, TURKIYE_ILLER } from "./data/turkiye-81.js";

document.addEventListener("DOMContentLoaded", () => {
  initAsistan();

  const toggle = document.querySelector("[data-drawer-open]");
  const drawer = document.getElementById("mobile-drawer");
  if (toggle && drawer) {
    toggle.addEventListener("click", () => drawer.classList.toggle("open"));
    drawer.addEventListener("click", (e) => {
      if (e.target === drawer) drawer.classList.remove("open");
    });
  }

  document.addEventListener("click", (e) => {
    document.querySelectorAll("details.nav-drop[open]").forEach((det) => {
      if (!det.contains(e.target)) det.removeAttribute("open");
    });
  });

  const heroForm = document.getElementById("hero-search-form");
  if (heroForm) {
    heroForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = (document.getElementById("hero-search-input")?.value || "").trim();
      window.location.href = q ? `harita.html?q=${encodeURIComponent(q)}` : "harita.html";
    });
  }

  const cookieBar = document.getElementById("cookie-bar");
  const cookieOk = document.getElementById("cookie-ok");
  if (cookieBar && cookieOk) {
    if (localStorage.getItem("saray_cookie_ok") === "1") cookieBar.classList.add("hidden");
    cookieOk.addEventListener("click", () => {
      localStorage.setItem("saray_cookie_ok", "1");
      cookieBar.classList.add("hidden");
    });
  }

  const amasyaGrid = document.getElementById("amasya-vitrin-grid");
  if (amasyaGrid) {
    amasyaGrid.innerHTML = AMASYA_ILCELER.map((d) => `
      <article class="province-card featured">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong style="font-size:17px;color:var(--navy);">Amasya / ${d.ad}</strong>
          <span class="tag-ok">${d.medyanM2}</span>
        </div>
        <div style="font-size:12px;color:var(--ink-3);">Mahalleler: ${d.mahalleler.slice(0, 5).join(", ")}</div>
        <div style="font-size:12px;color:var(--ink-1);"><strong>İmar:</strong> ${d.imarOzeti}</div>
        <div style="font-size:12px;color:var(--ink-2);"><strong>Deprem:</strong> ${d.depremRiski} · <strong>Tarla:</strong> ${d.tarlaM2}</div>
        <div style="font-size:11px;background:var(--warn-bg);padding:6px 8px;border-radius:8px;color:var(--ink-1);">${d.tarimNotu}</div>
        <div style="margin-top:auto;display:flex;gap:8px;flex-wrap:wrap;padding-top:6px;">
          <a href="harita.html?q=${encodeURIComponent("Amasya " + d.ad)}" class="btn btn-primary btn-sm">Haritada Gör</a>
          <a href="${d.keosUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">e-İmar / KEOS ↗</a>
        </div>
      </article>
    `).join("");
  }

  const ilGrid = document.getElementById("turkiye-81-grid");
  const ilSearch = document.getElementById("il-search");
  const ilBolge = document.getElementById("il-bolge");

  function renderProvinces() {
    if (!ilGrid) return;
    const q = (ilSearch?.value || "").trim().toLowerCase();
    const b = ilBolge?.value || "";
    const filtered = TURKIYE_ILLER.filter((il) => {
      if (b && il.bolge !== b) return false;
      if (q && !`${il.ad} ${il.bolge} ${il.ornekIlceler.join(" ")}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const list = q || b ? filtered : filtered.slice(0, 12);
    ilGrid.innerHTML = list.map((il) => `
      <article class="province-card ${il.ad === "Amasya" ? "featured" : ""}">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong style="color:var(--navy);">${String(il.plaka).padStart(2, "0")} · ${il.ad}</strong>
          <span class="tag-info">${il.ilceSayisi} ilçe</span>
        </div>
        <div style="font-size:12px;color:var(--ink-3);">${il.bolge} · ${il.osb} OSB · Teşvik ${il.tesvik}. Bölge</div>
        <div style="font-size:13px;font-weight:700;color:var(--hot-yazi);">Medyan: ${il.medyanM2} · ${il.ihaleSayisi} ihale</div>
        <div style="font-size:11px;color:var(--ink-2);">Deprem: ${il.deprem}</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
          <a href="harita.html?q=${encodeURIComponent(il.ad)}" class="btn btn-ghost btn-sm">Harita</a>
          <a href="${il.eImarUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-ghost btn-sm">e-İmar ↗</a>
        </div>
      </article>
    `).join("") + (!q && !b ? `<div class="province-card" style="justify-content:center;align-items:center;text-align:center;"><strong style="color:var(--navy);">+ ${TURKIYE_ILLER.length - 12} İl Daha (Toplam 81 İl / 973 İlçe)</strong><small style="color:var(--ink-3);">Yukarıdan bölge seçin veya il adı yazarak tümünü görüntüleyin.</small></div>` : "");
  }

  if (ilGrid) {
    renderProvinces();
    ilSearch?.addEventListener("input", renderProvinces);
    ilBolge?.addEventListener("change", renderProvinces);
  }

  const reveals = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("visible");
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08 }
    );
    reveals.forEach((el) => io.observe(el));
  } else {
    reveals.forEach((el) => el.classList.add("visible"));
  }
});
