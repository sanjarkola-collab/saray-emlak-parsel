# Saray Emlak Gayrimenkul — 3B Parsel, İmar & Sanal Drone Platformu

`parselx.com` üzerinden **REA MCP** ve **Playwright MCP** ile yapılan tersine mühendislik (reverse-engineering) bulguları temel alınarak **Saray Emlak Gayrimenkul** için geliştirilmiş açık kaynaklı PropTech web platformu.

## Tersine Mühendislik Bulguları (REA MCP & Playwright MCP)
| Katman | Tespit Edilen Yapı | Bu Projede Uygulanışı |
|---|---|---|
| Mimari | Modüler HTML + CSS Custom Properties + ES Modules | Saf HTML5 + `css/tokens.css` + ES Module JS |
| Harita Motoru | Mapbox GL JS v3.9.0 | Açık kaynak **MapLibre GL JS v4** (Esri Uydu + OSM) |
| Renk Tokenları | `#14305A`, `#F08A3C`, `#F2F3F7`, `#0D1D38`, `#E31A1C`, `#FFEDA0` | Birebir `css/tokens.css` içinde tanımlı |
| AI & API | `/api/px-asistan/sor`, `/api/oturum` | `server/gemini-server.mjs` (Google Gemini 2.5 Flash) |

## Özellikler
- **3B Harita Stüdyosu (`harita.html`)**: İl/İlçe/Mahalle/Ada/Parsel arama, haritaya tıklayarak sorgulama, 3B eğim (`pitch`) geçişi, Uydu/Harita altlık değişimi ve **Parsel Karnesi**.
- **Sanal Drone Stüdyosu (`drone.html`)**: Canvas tabanlı 9:16 dikey parsel uçuş önizlemesi, Mühür/Buz/Şimşek temaları, Saray Emlak iletişim kartı ve otomatik seslendirme metni.
- **İmar & TAKS/KAKS (`imar-durumu.html`)** ve **Fiyat Analizi (`fiyat-analizi.html`)**.
- **Saray AI Asistan (`js/asistan.js`)**: Google Gemini API destekli yüzen danışman.
- **Antigravity Gemini Promptu (`ANTIGRAVITY_GEMINI_PROMPT.txt`)**: Projeyi Antigravity'de Google AI ile sıfırdan geliştirmek için hazır plaintext prompt.

## Çalıştırma
Statik olarak herhangi bir HTTP sunucusuyla veya Node.js + Gemini API ile çalıştırabilirsiniz:

```bash
# Statik mod (Python)
python -m http.server 8080

# Canlı Google Gemini API modu (Node.js 20+)
set GEMINI_API_KEY=YOUR_API_KEY
npm start
```
