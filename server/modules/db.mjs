import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { PARCELS } from "../../js/data/parcels.js";
import { fold } from "../../js/lib/search-parse.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, "../../data");
export const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(DATA_DIR, "saray_emlak.db");

let dbInstance = null;

function syncSleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function isSqliteBusyError(err) {
  if (!err) return false;
  return (
    err.errcode === 5 ||
    err.code === "ERR_SQLITE_ERROR" && /database is locked|sqlite_busy/i.test(String(err.message || "")) ||
    /database is locked|sqlite_busy/i.test(String(err.message || ""))
  );
}

const SEED_PORTFOY = [
  {
    id: "SE-AMS-001",
    baslik: "Amasya Merkez Hacı İlyas 1.420 m² A-4 Konut İmarlı Köşe Arsa",
    il: "Amasya",
    ilce: "Merkez",
    mahalle: "Hacı İlyas",
    tip: "Arsa",
    durum: "Satılık",
    fiyat: 26270000,
    m2: 1420,
    ada_parsel: "124/12",
    imar: "A-4 (TAKS 0.35 / KAKS 1.40)",
    kaynak: "kurumsal-ornek",
    sahibinden_url: "https://sarayemlakamasya.sahibinden.com/",
    ozet: "Ana caddeye 28 m cepheli, kat karşılığı veya nakit yatırıma uygun köşe parsel."
  },
  {
    id: "SE-AMS-002",
    baslik: "Amasya Merkez Dere Mahallesi 960 m² TİCK Ticari + Konut Arsası",
    il: "Amasya",
    ilce: "Merkez",
    mahalle: "Dere",
    tip: "Ticari",
    durum: "Satılık",
    fiyat: 19584000,
    m2: 960,
    ada_parsel: "208/5",
    imar: "TİCK B-4 (TAKS 0.40 / KAKS 1.60)",
    kaynak: "kurumsal-ornek",
    sahibinden_url: "https://sarayemlakamasya.sahibinden.com/",
    ozet: "Yeşilırmak sahil bandına yürüyüş mesafesinde yüksek kira getirili ticari parsel."
  },
  {
    id: "SE-AMS-003",
    baslik: "Merzifon Bahçelievler 2.650 m² Yüksek Emsalli Ticari + Konut Arsası",
    il: "Amasya",
    ilce: "Merzifon",
    mahalle: "Bahçelievler",
    tip: "Ticari",
    durum: "Satılık",
    fiyat: 37630000,
    m2: 2650,
    ada_parsel: "310/7",
    imar: "TİCK 5 Kat (KAKS 2.10)",
    kaynak: "kurumsal-ornek",
    sahibinden_url: "https://sarayemlakamasya.sahibinden.com/",
    ozet: "Merzifon Havalimanı ve E-80 aksına yakın, 5.565 m² inşaat potansiyelli arsa."
  },
  {
    id: "SE-AMS-004",
    baslik: "Suluova Orta Mahalle 5.400 m² Kadastral Yola Cepheli Besi & Tarım Arazisi",
    il: "Amasya",
    ilce: "Suluova",
    mahalle: "Orta Mahalle",
    tip: "Tarla",
    durum: "Satılık",
    fiyat: 13230000,
    m2: 5400,
    ada_parsel: "185/4",
    imar: "Plansız Alan (5403 Tarım)",
    kaynak: "kurumsal-ornek",
    sahibinden_url: "https://sarayemlakamasya.sahibinden.com/",
    ozet: "Suluova Besi OSB yakınında 65 m yol cepheli, sulama kanalı kenarı yatırım arazisi."
  },
  {
    id: "SE-AMS-005",
    baslik: "Amasya Merkez Savadiye 3+1 145 m² Yeşilırmak Manzaralı Sıfır Daire",
    il: "Amasya",
    ilce: "Merkez",
    mahalle: "Savadiye",
    tip: "Konut",
    durum: "Satılık",
    fiyat: 4850000,
    m2: 145,
    ada_parsel: "152/9",
    imar: "İskanlı Kat Mülkiyetli",
    kaynak: "kurumsal-ornek",
    sahibinden_url: "https://sarayemlakamasya.sahibinden.com/",
    ozet: "Yerden ısıtmalı, kapalı otoparklı, EİDS yetki belgeli sıfır lüks daire."
  },
  {
    id: "SE-AMS-006",
    baslik: "Amasya Merkez Helvacılar 2+1 110 m² Merkezi Kiralık Daire",
    il: "Amasya",
    ilce: "Merkez",
    mahalle: "Helvacılar",
    tip: "Konut",
    durum: "Kiralık",
    fiyat: 19500,
    m2: 110,
    ada_parsel: "94/3",
    imar: "Kat Mülkiyetli",
    kaynak: "kurumsal-ornek",
    sahibinden_url: "https://sarayemlakamasya.sahibinden.com/",
    ozet: "Çarşı merkezine 4 dk yürüyüş mesafesinde, kombili ve asansörlü bakımlı daire."
  },
  {
    id: "SE-AMS-007",
    baslik: "Taşova Yemişen 3.250 m² A-3 Konut İmarlı Gelişim Parseli",
    il: "Amasya",
    ilce: "Taşova",
    mahalle: "Yemişen",
    tip: "Arsa",
    durum: "Satılık",
    fiyat: 22100000,
    m2: 3250,
    ada_parsel: "112/8",
    imar: "A-3 (TAKS 0.30 / KAKS 0.90)",
    kaynak: "kurumsal-ornek",
    sahibinden_url: "https://sarayemlakamasya.sahibinden.com/",
    ozet: "D-100 aksına 640 m mesafede düz topoğrafyalı, site projesine uygun arsa."
  },
  {
    id: "SE-AMS-008",
    baslik: "Hamamözü Arkutbey 1.650 m² Termal Turizm & Villa İmarlı Arsa",
    il: "Amasya",
    ilce: "Hamamözü",
    mahalle: "Arkutbey",
    tip: "Arsa",
    durum: "Satılık",
    fiyat: 8415000,
    m2: 1650,
    ada_parsel: "109/6",
    imar: "Termal Turizm A-2 (KAKS 0.60)",
    kaynak: "kurumsal-ornek",
    sahibinden_url: "https://sarayemlakamasya.sahibinden.com/",
    ozet: "Arkut Bey Kaplıcası'na 520 m mesafede termal butik proje ve villa parseli."
  }
];

const SEED_IHALELER = [
  {
    id: "IH-AMS-2026-01",
    il: "Amasya",
    ilce: "Merkez",
    mahalle: "Bahçeleriçi",
    tur: "İcra",
    kurum: "Amasya İcra Dairesi (e-Satış)",
    dosya_no: "2026/114 TLMT",
    nitelik: "Konut İmarlı Arsa (880 m²)",
    m2: 880,
    muhammen_bedel: 12400000,
    teminat: 1240000,
    tarih: "2026-12-22",
    durum: "Aktif",
    risk_notu: "Hisseli değil (tam mülkiyet); 18. Madde uygulaması tamamlanmış."
  },
  {
    id: "IH-AMS-2026-02",
    il: "Amasya",
    ilce: "Merzifon",
    mahalle: "Sofular",
    tur: "İzale-i Şuyu",
    kurum: "Merzifon Sulh Hukuk Mahkemesi Satış Memurluğu",
    dosya_no: "2026/48 SATIŞ",
    nitelik: "Ticari + Konut Parseli (1.540 m²)",
    m2: 1540,
    muhammen_bedel: 18900000,
    teminat: 1890000,
    tarih: "2026-12-28",
    durum: "Aktif",
    risk_notu: "Ortaklığın giderilmesi satışı; tahliye şerhi bulunmamaktadır."
  },
  {
    id: "IH-AMS-2026-03",
    il: "Amasya",
    ilce: "Suluova",
    mahalle: "Yeni Mahalle",
    tur: "Hazine",
    kurum: "Amasya Çevre, Şehircilik ve İklim Değişikliği İl Md. (Milli Emlak)",
    dosya_no: "ME-05-2026-19",
    nitelik: "Hazine Taşınmazı — Tarla / Gelişim Alanı (4.200 m²)",
    m2: 4200,
    muhammen_bedel: 7950000,
    teminat: 795000,
    tarih: "2027-01-08",
    durum: "Yaklaşan",
    risk_notu: "5 yıl emlak vergisi muafiyeti ve 24 ay taksit imkânı."
  },
  {
    id: "IH-AMS-2026-04",
    il: "Amasya",
    ilce: "Taşova",
    mahalle: "Yeşilırmak",
    tur: "İcra",
    kurum: "Taşova İcra Dairesi",
    dosya_no: "2026/63 ESAS",
    nitelik: "Bağ-Bahçe & Konut Parseli (2.150 m²)",
    m2: 2150,
    muhammen_bedel: 9600000,
    teminat: 960000,
    tarih: "2027-01-14",
    durum: "Aktif",
    risk_notu: "1. Derece deprem bölgesi; zemin etüt raporu önerilir."
  },
  {
    id: "IH-IST-2026-05",
    il: "İstanbul",
    ilce: "Silivri",
    mahalle: "Selimpaşa",
    tur: "Hazine",
    kurum: "İstanbul Milli Emlak Dairesi",
    dosya_no: "ME-34-2026-412",
    nitelik: "Konut Gelişim Arsası (1.950 m²)",
    m2: 1950,
    muhammen_bedel: 48500000,
    teminat: 4850000,
    tarih: "2027-01-18",
    durum: "Aktif",
    risk_notu: "Marmara fay hattı etki kuşağı; güncel imar planı notları kontrol edilmeli."
  },
  {
    id: "IH-ANK-2026-06",
    il: "Ankara",
    ilce: "Gölbaşı",
    mahalle: "İncek",
    tur: "İzale-i Şuyu",
    kurum: "Gölbaşı Sulh Hukuk Satış Memurluğu",
    dosya_no: "2026/219 SATIŞ",
    nitelik: "Villa İmarlı Arsa (1.280 m²)",
    m2: 1280,
    muhammen_bedel: 29400000,
    teminat: 2940000,
    tarih: "2027-01-21",
    durum: "Yaklaşan",
    risk_notu: "Düşük deprem riski, E=0.60 villa imarlı köşe parsel."
  },
  {
    id: "IH-SAM-2026-07",
    il: "Samsun",
    ilce: "Atakum",
    mahalle: "Körfez",
    tur: "İcra",
    kurum: "Samsun İcra Dairesi",
    dosya_no: "2026/884 TLMT",
    nitelik: "Konut + Ticari Arsa (1.120 m²)",
    m2: 1120,
    muhammen_bedel: 21800000,
    teminat: 2180000,
    tarih: "2027-01-25",
    durum: "Aktif",
    risk_notu: "Tramvay hattına 500 m; KDV %10 uygulanabilir."
  }
];

const SEED_MUSTERILER = [
  { id: "M-001", ad_kod: "Yatırımcı A.K.", ilce: "Merkez", tip: "Arsa", butce_min: 15000000, butce_max: 30000000, min_m2: 900, notlar: "Kat karşılığı veya yüksek emsal arsa arıyor." },
  { id: "M-002", ad_kod: "Müteahhit B.T.", ilce: "Merzifon", tip: "Ticari", butce_min: 20000000, butce_max: 45000000, min_m2: 1500, notlar: "TİCK imarlı, ana aksa yakın arsa." },
  { id: "M-003", ad_kod: "Tarım Yatırımcısı C.D.", ilce: "Suluova", tip: "Tarla", butce_min: 8000000, butce_max: 16000000, min_m2: 4000, notlar: "Besi OSB çevresinde kadastral yollu tarla." },
  { id: "M-004", ad_kod: "Aile Alıcısı E.Y.", ilce: "Merkez", tip: "Konut", butce_min: 3500000, butce_max: 6000000, min_m2: 120, notlar: "Savadiye / Hacı İlyas 3+1 sıfır daire." }
];

function seedIfEmpty(db) {
  db.exec("BEGIN IMMEDIATE;");
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS parcels (
        id TEXT PRIMARY KEY,
        il TEXT NOT NULL,
        ilce TEXT NOT NULL,
        mahalle TEXT NOT NULL,
        ada TEXT NOT NULL,
        parsel TEXT NOT NULL,
        alan_m2 REAL NOT NULL,
        nitelik TEXT,
        imar_durumu TEXT,
        taks REAL,
        kaks REAL,
        fiyat_m2 REAL,
        tasinmaz_deger REAL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS portfoy (
        id TEXT PRIMARY KEY,
        baslik TEXT NOT NULL,
        il TEXT NOT NULL,
        ilce TEXT NOT NULL,
        mahalle TEXT,
        tip TEXT NOT NULL,
        durum TEXT NOT NULL,
        fiyat REAL NOT NULL,
        m2 REAL NOT NULL,
        ada_parsel TEXT,
        imar TEXT,
        kaynak TEXT DEFAULT 'kurumsal-ornek',
        sahibinden_url TEXT,
        ozet TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS ihaleler (
        id TEXT PRIMARY KEY,
        il TEXT NOT NULL,
        ilce TEXT NOT NULL,
        mahalle TEXT,
        tur TEXT NOT NULL,
        kurum TEXT NOT NULL,
        dosya_no TEXT,
        nitelik TEXT NOT NULL,
        m2 REAL,
        muhammen_bedel REAL NOT NULL,
        teminat REAL,
        tarih TEXT,
        durum TEXT DEFAULT 'Aktif',
        risk_notu TEXT
      );

      CREATE TABLE IF NOT EXISTS musteriler (
        id TEXT PRIMARY KEY,
        ad_kod TEXT NOT NULL,
        ilce TEXT,
        tip TEXT,
        butce_min REAL,
        butce_max REAL,
        min_m2 REAL,
        notlar TEXT
      );

      CREATE TABLE IF NOT EXISTS favori_gruplar (
        id TEXT PRIMARY KEY,
        ad TEXT NOT NULL,
        olusturma TEXT
      );

      CREATE TABLE IF NOT EXISTS favoriler (
        id TEXT PRIMARY KEY,
        parcel_id TEXT NOT NULL UNIQUE,
        baslik TEXT,
        il TEXT,
        ilce TEXT,
        mahalle TEXT,
        ada TEXT,
        parsel TEXT,
        alan_m2 REAL,
        lon REAL,
        lat REAL,
        grup_id TEXT DEFAULT 'genel',
        not_metin TEXT DEFAULT '',
        guncelleme TEXT
      );

      CREATE TABLE IF NOT EXISTS takipler (
        id TEXT PRIMARY KEY,
        parcel_id TEXT NOT NULL UNIQUE,
        baslik TEXT,
        tur TEXT DEFAULT 'parsel',
        il TEXT,
        ilce TEXT,
        mahalle TEXT,
        son_fiyat REAL DEFAULT 0,
        bildirim_sayisi INTEGER DEFAULT 0,
        okundu INTEGER DEFAULT 1,
        aktif INTEGER DEFAULT 1,
        guncelleme TEXT
      );

      CREATE TABLE IF NOT EXISTS yol_beyanlari (
        id TEXT PRIMARY KEY,
        parcel_id TEXT NOT NULL UNIQUE,
        yol_var INTEGER DEFAULT 1,
        aciklama TEXT DEFAULT '',
        tarih TEXT
      );
    `);

    db.prepare("INSERT OR IGNORE INTO favori_gruplar (id, ad, olusturma) VALUES (?, ?, ?)").run(
      "genel",
      "Genel Favoriler",
      new Date().toISOString()
    );

    // Seed parcels
    const insertParcel = db.prepare(`
      INSERT OR REPLACE INTO parcels
      (id, il, ilce, mahalle, ada, parsel, alan_m2, nitelik, imar_durumu, taks, kaks, fiyat_m2, tasinmaz_deger, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const p of PARCELS) {
      insertParcel.run(
        p.id, p.il, p.ilce, p.mahalle, p.ada, p.parsel, p.alanM2,
        p.nitelik, p.imarDurumu, p.taks, p.kaks, p.fiyatM2, p.tasinmazDeger,
        JSON.stringify(p)
      );
    }

    // Seed portfoy if empty
    const portfoyCount = db.prepare("SELECT COUNT(*) AS c FROM portfoy").get().c;
    if (portfoyCount === 0) {
      const ins = db.prepare(`
        INSERT INTO portfoy (id, baslik, il, ilce, mahalle, tip, durum, fiyat, m2, ada_parsel, imar, kaynak, sahibinden_url, ozet)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const item of SEED_PORTFOY) {
        ins.run(
          item.id, item.baslik, item.il, item.ilce, item.mahalle, item.tip,
          item.durum, item.fiyat, item.m2, item.ada_parsel, item.imar,
          item.kaynak, item.sahibinden_url, item.ozet
        );
      }
    }

    // Seed ihaleler if empty
    const ihaleCount = db.prepare("SELECT COUNT(*) AS c FROM ihaleler").get().c;
    if (ihaleCount === 0) {
      const ins = db.prepare(`
        INSERT INTO ihaleler (id, il, ilce, mahalle, tur, kurum, dosya_no, nitelik, m2, muhammen_bedel, teminat, tarih, durum, risk_notu)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const ih of SEED_IHALELER) {
        ins.run(
          ih.id, ih.il, ih.ilce, ih.mahalle, ih.tur, ih.kurum, ih.dosya_no,
          ih.nitelik, ih.m2, ih.muhammen_bedel, ih.teminat, ih.tarih, ih.durum, ih.risk_notu
        );
      }
    }

    // Seed musteriler if empty
    const musCount = db.prepare("SELECT COUNT(*) AS c FROM musteriler").get().c;
    if (musCount === 0) {
      const ins = db.prepare(`
        INSERT INTO musteriler (id, ad_kod, ilce, tip, butce_min, butce_max, min_m2, notlar)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const m of SEED_MUSTERILER) {
        ins.run(m.id, m.ad_kod, m.ilce, m.tip, m.butce_min, m.butce_max, m.min_m2, m.notlar);
      }
    }

    db.exec("COMMIT;");
  } catch (err) {
    try { db.exec("ROLLBACK;"); } catch {}
    throw err;
  }
}

export function getDb() {
  if (dbInstance) return dbInstance;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

  let lastErr;
  for (let attempt = 1; attempt <= 5; attempt++) {
    let db = null;
    try {
      db = new DatabaseSync(DB_PATH);
      db.exec("PRAGMA busy_timeout = 8000;");
      db.exec("PRAGMA journal_mode = WAL;");
      seedIfEmpty(db);
      dbInstance = db;
      return db;
    } catch (err) {
      lastErr = err;
      try { db?.close(); } catch {}
      if (!isSqliteBusyError(err) || attempt === 5) throw err;
      syncSleep(50 + Math.floor(Math.random() * 101));
    }
  }
  throw lastErr;
}

export function listPortfoy({ ilce = "", tip = "", durum = "", q = "" } = {}) {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM portfoy ORDER BY created_at DESC, id ASC").all();
  const cleanQ = fold(q);
  const ilceF = fold(ilce);
  const tipF = fold(tip);
  const durumF = fold(durum);
  return rows.filter((r) => {
    if (ilceF && fold(r.ilce) !== ilceF) return false;
    if (tipF && fold(r.tip) !== tipF) return false;
    if (durumF && fold(r.durum) !== durumF) return false;
    if (cleanQ) {
      const hay = fold(`${r.baslik} ${r.il} ${r.ilce} ${r.mahalle} ${r.tip} ${r.ada_parsel} ${r.ozet}`);
      if (!hay.includes(cleanQ)) return false;
    }
    return true;
  });
}

export function parseTurkishNumber(val) {
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  let s = String(val ?? "").trim();
  if (!s) return 0;
  // Strip currency/unit text, keep digits, dot, comma, minus
  s = s.replace(/[^\d.,-]/g, "");
  if (!s) return 0;
  const hasComma = s.includes(",");
  const hasDot = s.includes(".");
  if (hasComma && hasDot) {
    // Whichever appears last is the decimal separator (e.g. "4.850.000,50" vs "4,850,000.50")
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
      s = s.replace(/\./g, "").replace(",", ".");
    } else {
      s = s.replace(/,/g, "");
    }
  } else if (hasComma) {
    // Single comma with 1-2 decimals => decimal comma; multiple commas or 3 trailing digits => thousands
    const parts = s.split(",");
    if (parts.length === 2 && parts[1].length <= 2) {
      s = `${parts[0]}.${parts[1]}`;
    } else {
      s = s.replace(/,/g, "");
    }
  } else if (hasDot) {
    const parts = s.split(".");
    // Multiple dots (e.g. 12.500.000) or Turkish thousands pattern (e.g. 1.420 or 5.400)
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && parts[0].length >= 1)) {
      s = s.replace(/\./g, "");
    }
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

export function importPortfoyRecords(records = []) {
  if (!Array.isArray(records) || records.length === 0) {
    return { imported: 0, errors: ["Geçerli kayıt dizisi bulunamadı."] };
  }
  const db = getDb();
  const ins = db.prepare(`
    INSERT OR REPLACE INTO portfoy
    (id, baslik, il, ilce, mahalle, tip, durum, fiyat, m2, ada_parsel, imar, kaynak, sahibinden_url, ozet)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  let imported = 0;
  const errors = [];
  records.forEach((raw, idx) => {
    const baslik = String(raw.baslik || raw.title || "").trim();
    const fiyat = parseTurkishNumber(raw.fiyat ?? raw.price ?? 0);
    const m2 = parseTurkishNumber(raw.m2 ?? raw.alan ?? 0);
    if (!baslik) {
      errors.push(`Satır ${idx + 1}: başlık eksik.`);
      return;
    }
    const id = String(raw.id || `IMP-${Date.now()}-${idx + 1}`).slice(0, 48);
    const rawUrl = String(raw.sahibinden_url || raw.url || "https://sarayemlakamasya.sahibinden.com/").trim();
    const safeUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : "https://sarayemlakamasya.sahibinden.com/";
    ins.run(
      id,
      baslik.slice(0, 180),
      String(raw.il || "Amasya").trim(),
      String(raw.ilce || "Merkez").trim(),
      String(raw.mahalle || "").trim(),
      String(raw.tip || "Arsa").trim(),
      String(raw.durum || "Satılık").trim(),
      fiyat,
      m2,
      String(raw.ada_parsel || raw.adaParsel || "—").trim(),
      String(raw.imar || "Belirtilmedi").trim(),
      "sahibinden-import",
      safeUrl,
      String(raw.ozet || "Kullanıcı tarafından Sahibinden JSON/CSV aktarımı ile eklendi.").trim()
    );
    imported += 1;
  });
  return { imported, errors };
}

function parseCsvLine(line, delim) {
  const cols = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      cols.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

export function parseCsvToObjects(csvText) {
  const cleaned = String(csvText || "").replace(/^\uFEFF/, "");
  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  // Detect delimiter outside quotes on header line
  const headerLine = lines[0];
  let semiCount = 0;
  let commaCount = 0;
  let inQ = false;
  for (let i = 0; i < headerLine.length; i++) {
    if (headerLine[i] === '"') inQ = !inQ;
    else if (!inQ && headerLine[i] === ";") semiCount++;
    else if (!inQ && headerLine[i] === ",") commaCount++;
  }
  const delim = semiCount > commaCount ? ";" : ",";
  const headers = parseCsvLine(headerLine, delim).map((h) => h.replace(/^\uFEFF/, "").trim());
  return lines.slice(1).map((line) => {
    const cols = parseCsvLine(line, delim);
    const obj = {};
    headers.forEach((h, i) => {
      if (h) obj[h] = cols[i] ?? "";
    });
    return obj;
  });
}

export function getParcelById(id) {
  const db = getDb();
  const row = db.prepare("SELECT payload_json FROM parcels WHERE id = ?").get(String(id || ""));
  return row ? JSON.parse(row.payload_json) : null;
}

export function listAllParcels({ il = "", ilce = "", q = "" } = {}) {
  const db = getDb();
  const rows = db.prepare("SELECT payload_json FROM parcels").all().map((r) => JSON.parse(r.payload_json));
  const cleanQ = fold(q);
  const ilF = fold(il);
  const ilceF = fold(ilce);
  return rows.filter((p) => {
    if (ilF && fold(p.il) !== ilF) return false;
    if (ilceF && fold(p.ilce) !== ilceF) return false;
    if (cleanQ) {
      const hay = fold(`${p.il} ${p.ilce} ${p.mahalle} ${p.ada}/${p.parsel} ${p.nitelik} ${p.imarDurumu}`);
      if (!hay.includes(cleanQ)) return false;
    }
    return true;
  });
}

// === ParselX Parity: Favoriler, Klasörler, Notlar, Takip Listesi & Yol Beyanları ===

export function listFavoriGruplar() {
  const db = getDb();
  return db.prepare("SELECT * FROM favori_gruplar ORDER BY CASE WHEN id='genel' THEN 0 ELSE 1 END, olusturma ASC").all();
}

export function createFavoriGrup(ad) {
  const db = getDb();
  const clean = String(ad || "").trim().slice(0, 60);
  if (!clean) return null;
  const id = `grp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const olusturma = new Date().toISOString();
  db.prepare("INSERT INTO favori_gruplar (id, ad, olusturma) VALUES (?, ?, ?)").run(id, clean, olusturma);
  return { id, ad: clean, olusturma };
}

export function listFavoriler(grupId = "") {
  const db = getDb();
  if (grupId) {
    return db.prepare("SELECT * FROM favoriler WHERE grup_id = ? ORDER BY guncelleme DESC").all(String(grupId));
  }
  return db.prepare("SELECT * FROM favoriler ORDER BY guncelleme DESC").all();
}

export function upsertFavori(item = {}) {
  const db = getDb();
  const parcelId = String(item.parcelId || item.parcel_id || item.id || "").trim();
  if (!parcelId) return null;
  const existing = db.prepare("SELECT * FROM favoriler WHERE parcel_id = ?").get(parcelId);
  const id = existing?.id || `fav-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date().toISOString();
  const baslik = String(item.baslik || existing?.baslik || `${item.il || ""} ${item.ilce || ""} ${item.ada || "-"}/${item.parsel || "-"}`).trim();
  const grupId = String(item.grupId || item.grup_id || existing?.grup_id || "genel");
  const notMetin = item.notMetin !== undefined ? String(item.notMetin) : item.not_metin !== undefined ? String(item.not_metin) : existing?.not_metin || "";

  db.prepare(`
    INSERT INTO favoriler (id, parcel_id, baslik, il, ilce, mahalle, ada, parsel, alan_m2, lon, lat, grup_id, not_metin, guncelleme)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(parcel_id) DO UPDATE SET
      baslik = excluded.baslik,
      il = excluded.il,
      ilce = excluded.ilce,
      mahalle = excluded.mahalle,
      ada = excluded.ada,
      parsel = excluded.parsel,
      alan_m2 = excluded.alan_m2,
      lon = excluded.lon,
      lat = excluded.lat,
      grup_id = excluded.grup_id,
      not_metin = excluded.not_metin,
      guncelleme = excluded.guncelleme
  `).run(
    id,
    parcelId,
    baslik,
    String(item.il || existing?.il || ""),
    String(item.ilce || existing?.ilce || ""),
    String(item.mahalle || existing?.mahalle || ""),
    String(item.ada || existing?.ada || ""),
    String(item.parsel || existing?.parsel || ""),
    Number(item.alanM2 ?? item.alan_m2 ?? existing?.alan_m2 ?? 0),
    Number(item.lon ?? existing?.lon ?? 0),
    Number(item.lat ?? existing?.lat ?? 0),
    grupId,
    notMetin.slice(0, 1000),
    now
  );
  return db.prepare("SELECT * FROM favoriler WHERE parcel_id = ?").get(parcelId);
}

export function deleteFavori(idOrParcelId) {
  const db = getDb();
  const key = String(idOrParcelId || "").trim();
  if (!key) return { deleted: 0 };
  const info = db.prepare("DELETE FROM favoriler WHERE id = ? OR parcel_id = ?").run(key, key);
  return { deleted: info.changes || 0 };
}

export function updateParselNot(parcelId, notMetin = "", meta = {}) {
  const existing = listFavoriler().find((f) => f.parcel_id === String(parcelId));
  if (existing) {
    return upsertFavori({ ...existing, parcelId, notMetin });
  }
  return upsertFavori({ ...meta, parcelId, notMetin });
}

export function listTakipler() {
  const db = getDb();
  return db.prepare("SELECT * FROM takipler WHERE aktif = 1 ORDER BY guncelleme DESC").all();
}

export function toggleTakip(item = {}) {
  const db = getDb();
  const parcelId = String(item.parcelId || item.parcel_id || item.id || "").trim();
  if (!parcelId) return null;
  const existing = db.prepare("SELECT * FROM takipler WHERE parcel_id = ?").get(parcelId);
  const now = new Date().toISOString();
  if (existing && existing.aktif === 1 && item.forceAdd !== true) {
    db.prepare("DELETE FROM takipler WHERE parcel_id = ?").run(parcelId);
    return { active: false, parcelId };
  }
  const id = existing?.id || `trk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const baslik = String(item.baslik || `${item.il || ""} ${item.ilce || ""} ${item.ada || "-"}/${item.parsel || "-"}`).trim();
  db.prepare(`
    INSERT INTO takipler (id, parcel_id, baslik, tur, il, ilce, mahalle, son_fiyat, bildirim_sayisi, okundu, aktif, guncelleme)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    ON CONFLICT(parcel_id) DO UPDATE SET
      baslik = excluded.baslik,
      tur = excluded.tur,
      son_fiyat = excluded.son_fiyat,
      aktif = 1,
      guncelleme = excluded.guncelleme
  `).run(
    id,
    parcelId,
    baslik,
    String(item.tur || "parsel"),
    String(item.il || ""),
    String(item.ilce || ""),
    String(item.mahalle || ""),
    Number(item.sonFiyat || item.son_fiyat || 0),
    Number(existing?.bildirim_sayisi ?? 1),
    0,
    now
  );
  const row = db.prepare("SELECT * FROM takipler WHERE parcel_id = ?").get(parcelId);
  return { active: true, item: row };
}

export function markTakipOkundu(parcelId = "") {
  const db = getDb();
  if (parcelId) {
    db.prepare("UPDATE takipler SET okundu = 1, bildirim_sayisi = 0 WHERE parcel_id = ? OR id = ?").run(String(parcelId), String(parcelId));
  } else {
    db.prepare("UPDATE takipler SET okundu = 1, bildirim_sayisi = 0").run();
  }
  return listTakipler();
}

export function saveYolBeyan({ parcelId, yolVar = true, aciklama = "" } = {}) {
  const db = getDb();
  const key = String(parcelId || "").trim();
  if (!key) return null;
  const id = `yol-${Date.now().toString(36)}`;
  const tarih = new Date().toISOString();
  db.prepare(`
    INSERT INTO yol_beyanlari (id, parcel_id, yol_var, aciklama, tarih)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(parcel_id) DO UPDATE SET
      yol_var = excluded.yol_var,
      aciklama = excluded.aciklama,
      tarih = excluded.tarih
  `).run(id, key, yolVar ? 1 : 0, String(aciklama || "").slice(0, 400), tarih);
  return db.prepare("SELECT * FROM yol_beyanlari WHERE parcel_id = ?").get(key);
}

export function getYolBeyan(parcelId) {
  const db = getDb();
  const key = String(parcelId || "").trim();
  if (!key) return null;
  return db.prepare("SELECT * FROM yol_beyanlari WHERE parcel_id = ?").get(key) || null;
}
