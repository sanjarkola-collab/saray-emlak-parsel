# Saray Emlak Gayrimenkul — 3B Parsel, İmar, Fiyat Analizi & Sanal Drone Platformu (v2)

Amasya özelinde (**Merkez, Merzifon, Suluova, Taşova, Göynücek, Gümüşhacıköy, Hamamözü**) ve Türkiye genelinde (**81 İl, 973 İlçe**) çalışan, `YAZILIM` MCP profili içinde modüler `EMLAK` adaptörleri + yerel SQLite (`data/saray_emlak.db`) + Multi-Provider AI Failover ile çalışan kurumsal PropTech platformu.

- **Kurumsal Mağaza:** https://sarayemlakamasya.sahibinden.com/
- **Açık Kaynak Depo:** https://github.com/sanjarkola-collab/saray-emlak-parsel

## Kaynak (ParselX) → Yerel Rota Haritası

| ParselX Kaynak Rotası | Yerel Sayfa / Rota | Kapsam |
|---|---|---|
| `/` | `index.html` | Hero arama, Amasya 7 ilçe vitrini, 81 il / 973 ilçe dizini, 7 kategorili rehber |
| `/harita` | `harita.html` | MapLibre GL JS v4 3B Uydu + OSM, Amasya↔Türkiye geçişi, mesafe/alan ölçüm, rakım/eğim & POI |
| `/imar-durumu` | `imar-durumu.html` | 3194 TAKS/KAKS/Hmax/18. Madde DOP, 5403 tarım bölünmezlik, şeffaflık, 3B kütle & KEOS e-İmar |
| `/fiyat-analizi` | `fiyat-analizi.html` | İmarlı/Tarla/Bağ-bahçe seçici, IQR aykırı temizleme, TPS-01..10 denetimi, TCMB/EVDS makro |
| `/drone`, `/sanal-tur` | `drone.html` | 9:16 / 1:1 / 16:9 sanal drone simülasyonu (Mühür, Buz, Şimşek, 360° Tur), 4 dil TTS, FFmpeg export |
| `/ihale-takip` | `ihaleler.html` | İcra, İzale-i Şuyu ve Hazine / Milli Emlak ihale takip panosu |
| Kurumsal Portföy & CRM | `portfoy.html` | SQLite portföy (`data/saray_emlak.db`), Sahibinden JSON/CSV içe aktarma, CRM bütçe eşleştirme |
| Ekspertiz & EİDS | `belge-merkezi.html` | Yazdırılabilir (HTML→PDF) / CSV / JSON Parsel Ekspertiz Karnesi, EİDS & Yer Gösterme Tutanağı |

## Modüler EMLAK Adaptörleri (`server/modules/`)

- `server/modules/db.mjs`: Node.js yerleşik `node:sqlite` (`DatabaseSync`) ile `data/saray_emlak.db` yönetimi ve JSON/CSV içe aktarma.
- `server/modules/kadastro-cbs.mjs`: Haversine mesafe, poligon alan hesabı, rakım/eğim profili ve OSM POI mesafe adaptörü.
- `server/modules/imar-mimari.mjs`: 3194 TAKS/KAKS/DOP (%45 üst sınır) + 5403 Toprak Koruma + 3B kütle hesabı.
- `server/modules/piyasa-ihale.mjs`: IQR emsal motoru, TPS-01..10 tuzak denetimi, ihale sorgu ve TCMB/EVDS makro göstergeleri.
- `server/modules/crm-belge.mjs`: SQLite alıcı-portföy eşleştirme CRM (`/api/crm/eslestir`) ve Ekspertiz Karnesi (JSON/CSV).
- `server/modules/drone-medya.mjs`: 9:16 / 1:1 / 16:9 60fps FFmpeg export komut ve 4 dilli seslendirme metni üreticisi.

## Kurulum ve Çalıştırma

Node.js 22+ (önerilen 24+/26+) yeterlidir; harici npm bağımlılığı gerekmez.

```bash
cp .env.example .env
npm start
# http://127.0.0.1:8080
```

> **Sahibinden Güvenlik Notu:** `sarayemlakamasya.sahibinden.com` Cloudflare/insan doğrulaması (HTTP 403) koruması altındadır ve bu koruma asla atlatılmaz. Canlı ilanlarınızı `portfoy.html` üzerindeki **Sahibinden JSON / CSV İçe Aktar** aracından doğrudan `data/saray_emlak.db` içine aktarabilirsiniz.
