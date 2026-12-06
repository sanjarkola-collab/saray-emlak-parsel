import { initAsistan } from "./asistan.js";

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

  // Hero search -> harita.html?q=...
  const heroForm = document.getElementById("hero-search-form");
  if (heroForm) {
    heroForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = (document.getElementById("hero-search-input")?.value || "").trim();
      window.location.href = q ? `harita.html?q=${encodeURIComponent(q)}` : "harita.html";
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
