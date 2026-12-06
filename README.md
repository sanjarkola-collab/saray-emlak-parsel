# Saray Emlak Gayrimenkul — 3B Parsel, İmar & Sanal Drone Platformu

`parselx.com` üzerinden **REA MCP** ve **Playwright MCP** ile yapılan tersine mühendislik (reverse-engineering) bulguları temel alınarak **Saray Emlak Gayrimenkul** için geliştirilmiş açık kaynaklı PropTech web platformu.

## Tersine Mühendislik Bulguları (REA MCP & Playwright MCP)
| Katman | Tespit Edilen Yapı | Bu Projede Uygulanışı |
|---|---|---|
| Mimari | Modüler HTML + CSS Custom Properties + ES Modules | Saf HTML5 + `css/tokens.css` + ES Module JS |
| Harita Motoru | Mapbox GL JS v3.9.0 | Açık kaynak **MapLibre GL JS v4** (Esri Uydu + OSM) |
| Renk Tokenları | `#14305A`, `#F08A3C`, `#F2F3F7`, `#0D1D38`, `#E31A1C`, `#FFEDA0` | Birebir `css/tokens.css` içinde tanımlı |
| AI & Failover | `/api/px-asistan/sor`, `/api/oturum` | `server/failover-engine.mjs` + `server/gemini-server.mjs` |

## Multi-Provider Failover Mimarisi
`server/failover-engine.mjs`, yapay zeka asistanının kesintisiz çalışması için devre kesici (**Circuit Breaker**), zaman aşımı (**AbortSignal.timeout**) ve **60 saniyelik önbellek** içerir:
- **Failover Zinciri**: `gemini` -> `groq` -> `openrouter` -> `cerebras` -> `deepseek` -> `pollinations` (anahtarsız) -> `local-fallback`
- **Durum Uç Noktası**: `GET /api/failover/status`
- **Soru Uç Noktası**: `POST /api/asistan/sor` (`{ "soru": "...", "provider": "auto" }`)

## Çalıştırma
Ortam değişkenleri için `.env.example` dosyasını referans alabilirsiniz:

```bash
# Statik mod (Python)
python -m http.server 8080

# Multi-Provider Failover + Google Gemini API modu (Node.js 20+)
set GEMINI_API_KEY=YOUR_API_KEY
set GROQ_API_KEY=OPTIONAL_BACKUP_KEY
npm start
```
