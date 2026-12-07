import { initAsistan } from "./asistan.js";
import { AMASYA_ILCELER, TURKIYE_ILLER } from "./data/turkiye-81.js";
import { PARCELS } from "./data/parcels.js";
import { parseParcelQuery, placeKey } from "./lib/search-parse.js";

function escHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function buildLocalFallbackItems(q, parsed) {
  const items = [];
  if (parsed.kind === "coord" && parsed.coord) {
    items.push({
      type: "coord",
      name: `${parsed.coord.lat.toFixed(5)}, ${parsed.coord.lng.toFixed(5)}`,
      sub: "Koordinatta TKGM parsel sorgula",
      lat: parsed.coord.lat,
      lon: parsed.coord.lng
    });
    return items;
  }
  const key = parsed.key || placeKey(q);
  const words = key.split(" ").filter(Boolean);
  for (const p of PARCELS) {
    if (parsed.kind === "parcel" && parsed.parcel) {
      if (parsed.parcel.ada && Number(p.ada) !== Number(parsed.parcel.ada)) continue;
      if (parsed.parcel.parsel && Number(p.parsel) !== Number(parsed.parcel.parsel)) continue;
    } else if (words.length) {
      const hay = placeKey(`${p.il} ${p.ilce} ${p.mahalle} ${p.ada} ${p.parsel}`);
      if (!words.every((w) => hay.includes(w))) continue;
    } else {
      continue;
    }
    items.push({
      type: "parsel",
      name: `${p.il} / ${p.ilce} ${p.mahalle} · ${p.ada}/${p.parsel}`,
      sub: `${p.alanM2} m² · ${p.nitelik}`,
      lat: p.center[1],
      lon: p.center[0],
      ada: p.ada,
      parsel: p.parsel,
      parcelId: p.id
    });
  }
  if (words.length) {
    for (const d of AMASYA_ILCELER) {
      if (words.every((w) => placeKey(`Amasya ${d.ad}`).includes(w))) {
        items.push({
          type: "ilce",
          name: `Amasya / ${d.ad}`,
          sub: `${d.mahalleler.length} mahalle · ${d.medyanM2}`,
          lat: d.center[1],
          lon: d.center[0]
        });
      }
    }
    for (const il of TURKIYE_ILLER) {
      if (words.every((w) => placeKey(il.ad).includes(w))) {
        items.push({
          type: "il",
          name: il.ad,
          sub: `${il.bolge} · ${il.ilceSayisi} ilçe`,
          lat: il.center[1],
          lon: il.center[0]
        });
      }
    }
  }
  return items.slice(0, 8);
}

function getParsedHintLabel(parsed) {
  if (parsed.kind === "coord" && parsed.coord) {
    return `📍 Koordinat algılandı: ${parsed.coord.lat.toFixed(5)}, ${parsed.coord.lng.toFixed(5)}`;
  }
  if (parsed.kind === "parcel" && parsed.parcel) {
    const placePart = parsed.parcel.place ? `${parsed.parcel.place} · ` : "";
    return `🗺️ Ada/Parsel algılandı: ${placePart}Ada ${parsed.parcel.ada || "-"} / Parsel ${parsed.parcel.parsel}`;
  }
  if (parsed.kind === "link") {
    return `🔗 Bağlantı algılandı (${parsed.link?.tur || "url"})`;
  }
  return "";
}

document.addEventListener("DOMContentLoaded", () => {
  initAsistan();

  // Mobile drawer
  const toggle = document.querySelector("[data-drawer-open]");
  const drawer = document.getElementById("mobile-drawer");
  if (toggle && drawer) {
    toggle.addEventListener("click", () => drawer.classList.toggle("open"));
    drawer.addEventListener("click", (e) => {
      if (e.target === drawer) drawer.classList.remove("open");
    });
  }

  // Close <details> dropdowns on outside click
  document.addEventListener("click", (e) => {
    document.querySelectorAll("details.nav-drop[open]").forEach((det) => {
      if (!det.contains(e.target)) det.removeAttribute("open");
    });
  });

  // Hero smart search + /api/ara autocomplete -> harita.html?q=...
  const heroForm = document.getElementById("hero-search-form");
  const heroInput = document.getElementById("hero-search-input");
  const heroDropdown = document.getElementById("hero-search-dropdown");

  let acTimer = null;
  let acAbort = null;
  let acItems = [];
  let acActiveIdx = -1;

  function hideDropdown() {
    if (!heroDropdown) return;
    heroDropdown.hidden = true;
    heroDropdown.innerHTML = "";
    acItems = [];
    acActiveIdx = -1;
  }

  function navigateToHarita(queryText, item = null) {
    const cleanQ = String(queryText || "").trim();
    if (!cleanQ && !item) {
      window.location.href = "harita.html";
      return;
    }
    const qs = new URLSearchParams();
    if (item?.type === "coord" && Number.isFinite(item.lat) && Number.isFinite(item.lon)) {
      qs.set("q", `${item.lat}, ${item.lon}`);
    } else if (item?.type === "parsel" && item.parcelId) {
      qs.set("q", cleanQ || item.name);
      qs.set("id", item.parcelId);
    } else {
      qs.set("q", item?.name || cleanQ);
      if (Number.isFinite(item?.lat) && Number.isFinite(item?.lon)) {
        qs.set("lat", String(item.lat));
        qs.set("lon", String(item.lon));
      }
    }
    window.location.href = `harita.html?${qs.toString()}`;
  }

  function renderDropdown(items, parsed) {
    if (!heroDropdown) return;
    acItems = items;
    acActiveIdx = -1;
    const hint = getParsedHintLabel(parsed);
    if (!hint && items.length === 0) {
      hideDropdown();
      return;
    }

    const typeLabels = {
      parsel: "Parsel",
      coord: "Koordinat",
      ilce: "İlçe",
      mahalle: "Mahalle",
      il: "İl",
      osb: "OSB",
      yer: "Konum"
    };

    const hintHtml = hint ? `<div class="hero-ac-hint">${escHtml(hint)}</div>` : "";
    const listHtml = items
      .map(
        (it, idx) => `
        <button type="button" class="hero-ac-item" role="option" data-ac-idx="${idx}">
          <div class="hero-ac-main">
            <b>${escHtml(it.name)}</b>
            <small>${escHtml(it.sub || "")}</small>
          </div>
          <span class="hero-ac-type">${escHtml(typeLabels[it.type] || it.type || "Sonuç")}</span>
        </button>
      `
      )
      .join("");

    heroDropdown.innerHTML = hintHtml + listHtml;
    heroDropdown.hidden = false;

    heroDropdown.querySelectorAll("[data-ac-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.acIdx);
        const picked = acItems[idx];
        if (picked) {
          heroInput.value = picked.type === "coord" ? `${picked.lat}, ${picked.lon}` : picked.name;
          hideDropdown();
          navigateToHarita(heroInput.value, picked);
        }
      });
    });
  }

  if (heroInput && heroDropdown) {
    heroInput.addEventListener("input", () => {
      const q = heroInput.value.trim();
      clearTimeout(acTimer);
      if (acAbort) {
        acAbort.abort();
        acAbort = null;
      }
      if (!q || q.length < 2) {
        hideDropdown();
        return;
      }
      const parsed = parseParcelQuery(q);
      renderDropdown(buildLocalFallbackItems(q, parsed), parsed);

      acTimer = setTimeout(async () => {
        acAbort = new AbortController();
        try {
          const res = await fetch(`/api/ara?q=${encodeURIComponent(q)}`, { signal: acAbort.signal });
          if (res.ok) {
            const data = await res.json();
            if (Array.isArray(data.items) && heroInput.value.trim() === q) {
              renderDropdown(data.items, parsed);
            }
          }
        } catch {
          // Keep local fallback results on abort/offline
        }
      }, 180);
    });

    heroInput.addEventListener("keydown", (e) => {
      if (heroDropdown.hidden || acItems.length === 0) return;
      const nodes = heroDropdown.querySelectorAll(".hero-ac-item");
      if (e.key === "ArrowDown") {
        e.preventDefault();
        acActiveIdx = (acActiveIdx + 1) % acItems.length;
        nodes.forEach((n, i) => n.classList.toggle("active", i === acActiveIdx));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        acActiveIdx = acActiveIdx <= 0 ? acItems.length - 1 : acActiveIdx - 1;
        nodes.forEach((n, i) => n.classList.toggle("active", i === acActiveIdx));
      } else if (e.key === "Escape") {
        hideDropdown();
      } else if (e.key === "Enter" && acActiveIdx >= 0 && acItems[acActiveIdx]) {
        e.preventDefault();
        const picked = acItems[acActiveIdx];
        hideDropdown();
        navigateToHarita(heroInput.value, picked);
      }
    });

    document.addEventListener("click", (e) => {
      if (!heroForm?.contains(e.target) && !heroDropdown.contains(e.target)) {
        hideDropdown();
      }
    });
  }

  if (heroForm) {
    heroForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = (heroInput?.value || "").trim();
      hideDropdown();
      navigateToHarita(q, null);
    });
  }

  // Cookie bar
  const cookieBar = document.getElementById("cookie-bar");
  const cookieOk = document.getElementById("cookie-ok");
  if (cookieBar && cookieOk) {
    if (localStorage.getItem("saray_cookie_ok") === "1") cookieBar.classList.add("hidden");
    cookieOk.addEventListener("click", () => {
      localStorage.setItem("saray_cookie_ok", "1");
      cookieBar.classList.add("hidden");
    });
  }

  // Amasya 7 İlçe Showcase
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

  // Türkiye 81 İl / 973 İlçe Directory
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

  // Scroll reveal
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
