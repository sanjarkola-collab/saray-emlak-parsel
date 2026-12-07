// Pure ESM Smart Turkish Parcel, Coordinate & Link Parser (Browser + Node)
// Adapted from ParselX core/search-parse.js with zero DOM or Node-only imports.

const FOLD_MAP = {
  "ç": "c",
  "ğ": "g",
  "ı": "i",
  "i̇": "i",
  "ö": "o",
  "ş": "s",
  "ü": "u",
  "â": "a",
  "î": "i",
  "û": "u"
};

export function fold(str) {
  return String(str ?? "")
    .replace(/İ/g, "i")
    .replace(/I/g, "ı")
    .toLocaleLowerCase("tr-TR")
    .replace(/i\u0307/g, "i")
    .replace(/[çğıöşüâîû]/g, (ch) => FOLD_MAP[ch] || ch)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const ADMIN_SUFFIX_RE =
  /\b(mahallesi|mahalle|mah|mh|koyu|koy|beldesi|belde|kasabasi|kasaba|mevkii|mevkisi|mevki|ilcesi|ilce)\b/g;

export function placeKey(str) {
  return fold(str).replace(ADMIN_SUFFIX_RE, " ").replace(/\s+/g, " ").trim();
}

// Approximate Turkey mainland + coastal islands & KKTC polygons ([lat, lng])
// Used to distinguish valid Turkish/KKTC coordinates from swapped lat/lng pairs
// that happen to fall into Syria/Iraq (e.g. 35.8331, 40.6539 vs 40.6539, 35.8331).
const TR_POLY = [
  [41.72, 26.30], // Edirne West (Meric)
  [42.12, 27.15], // Kirklareli North
  [41.98, 28.05], // Igneada
  [41.25, 29.10], // Istanbul Bosphorus North
  [41.22, 31.40], // Zonguldak / Akcakoca
  [42.08, 35.15], // Sinop Inceburun
  [41.76, 35.96], // Bafra Burnu
  [41.35, 36.45], // Samsun Bay
  [41.05, 37.90], // Ordu
  [41.05, 39.75], // Trabzon
  [41.52, 41.55], // Hopa / Artvin Coast
  [41.58, 42.55], // Ardahan / Posof
  [41.15, 43.55], // Cildir / Kars
  [40.10, 43.65], // Igdir / Tuzluca
  [39.68, 44.82], // Dilucu Easternmost
  [38.45, 44.45], // Van East
  [37.15, 44.65], // Hakkari Semdinli SE
  [37.25, 43.55], // Cukurca
  [37.08, 42.36], // Cizre / Silopi
  [37.06, 41.22], // Nusaybin
  [36.82, 40.05], // Ceylanpinar
  [36.68, 38.95], // Akcakale
  [36.64, 37.98], // Karkamis
  [36.64, 37.09], // Kilis
  [36.78, 36.60], // Hassa / Islahiye
  [36.22, 36.68], // Reyhanli
  [35.80, 36.12], // Hatay Yayladagi South
  [35.85, 35.88], // Samandag Coast
  [36.70, 36.15], // Iskenderun Bay
  [36.52, 35.35], // Karatas
  [36.75, 34.65], // Mersin
  [36.00, 32.80], // Anamur
  [36.80, 30.70], // Antalya
  [36.16, 29.60], // Kas
  [36.55, 29.10], // Fethiye
  [36.65, 28.05], // Marmaris
  [36.66, 27.35], // Datca
  [37.00, 27.20], // Bodrum
  [38.12, 26.20], // Cesme
  [39.45, 26.03], // Babakale
  [40.15, 25.62], // Gokceada
  [40.62, 26.02]  // Enez
];

const KKTC_POLY = [
  [35.15, 32.65], // Yesilirmak
  [35.42, 32.90], // Korucam Burnu
  [35.72, 34.62], // Zafer Burnu (Dipkarpaz)
  [35.08, 34.00], // Gazimagusa
  [35.00, 33.45], // Akincilar / Lefkosa South
  [35.12, 32.95]  // Guzelyurt South
];

function pointInPolygon(lat, lng, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect =
      (yi > lng) !== (yj > lng) &&
      lat < ((xj - xi) * (lng - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function inTurkeyOrKktcPoly(lat, lng) {
  return pointInPolygon(lat, lng, TR_POLY) || pointInPolygon(lat, lng, KKTC_POLY);
}

function isValidLatLng(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

function round7(n) {
  return Math.round(n * 1e7) / 1e7;
}

function normalizeLatLng(lat, lng) {
  if (!isValidLatLng(lat, lng)) return null;
  const rLat = round7(lat);
  const rLng = round7(lng);
  if (!inTurkeyOrKktcPoly(rLat, rLng) && isValidLatLng(rLng, rLat) && inTurkeyOrKktcPoly(rLng, rLat)) {
    return { lat: rLng, lng: rLat, swapped: true };
  }
  return { lat: rLat, lng: rLng };
}

const COORD_NUM = "(-?\\d{1,3}(?:\\.\\d+)?)";
const COORD_SEP = "(?:,|%2C)(?:\\s|\\+|%20)*";

function parseCoordUrl(text) {
  let m;
  if ((m = /^geo:\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/i.exec(text))) {
    return normalizeLatLng(+m[1], +m[2]);
  }
  if (
    !/^(https?:\/\/|www\.|maps\.|goo\.gl|google\.)/i.test(text) &&
    !/[?&#@!](q|ll|query|map|mlat|3d)=?/.test(text)
  ) {
    return null;
  }
  if (
    (m = /#ara\/cografi\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/i.exec(text)) ||
    (m = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(text))
  ) {
    return normalizeLatLng(+m[1], +m[2]);
  }
  if ((m = /!2d(-?\d+(?:\.\d+)?)!3d(-?\d+(?:\.\d+)?)/.exec(text))) {
    return normalizeLatLng(+m[2], +m[1]);
  }
  if (
    (m = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(text)) ||
    (m = new RegExp(
      `[?&](?:q|ll|sll|cbll|query|daddr|destination|center|viewpoint)=(?:loc:|loc%3A)?${COORD_NUM}${COORD_SEP}${COORD_NUM}`,
      "i"
    ).exec(text)) ||
    (m = new RegExp(
      `/(?:place|search|dir(?:/[^/]*)?)/(?:loc:)?${COORD_NUM}${COORD_SEP}${COORD_NUM}`,
      "i"
    ).exec(text)) ||
    (m = /[#&?]map=\d+(?:\.\d+)?\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/.exec(text)) ||
    (m = /mlat=(-?\d+(?:\.\d+)?).*?mlon=(-?\d+(?:\.\d+)?)/.exec(text))
  ) {
    return normalizeLatLng(+m[1], +m[2]);
  }
  return null;
}

const LISTING_HOSTS_RE =
  /(?:^|\.)(sahibinden\.com|hepsiemlak\.com|emlakjet\.com|zingat\.com|remax\.com\.tr|coldwellbanker\.com\.tr|century21\.com\.tr|turyap\.com\.tr|realtyworld\.com\.tr|kw\.com|era\.com\.tr|arsavar\.com|arsabul\.com|emlak\.com\.tr|101evler\.com|evkur\.com|tapu\.com)$/i;

export function parseLink(str) {
  const s = String(str ?? "").trim();
  if (
    !s ||
    s.length > 2000 ||
    /\s/.test(s) ||
    !/^(https?:\/\/|www\.|[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}\/)/i.test(s)
  ) {
    return null;
  }
  const host = (/^(?:https?:\/\/)?(?:[^@/?#]*@)?([^/?#:]+)/i.exec(s)?.[1] || "")
    .replace(/^www\./i, "")
    .toLowerCase();
  if (!host) return { tur: "baglanti" };

  let m;
  if (/(^|\.)tkgm\.gov\.tr$/.test(host) && (m = /#ara\/(?:idari|id)\/((?:\d+\/){2,4}\d+)/i.exec(s))) {
    const parts = m[1].split("/");
    const [mahalleId, ada, parsel] = parts.length >= 5 ? parts.slice(-3) : parts.slice(0, 3);
    if (Number(parsel) >= 1) {
      return {
        tur: "parsel",
        kaynak: "tkgm",
        mahalleId,
        ada: String(Number(ada)),
        parsel: String(Number(parsel))
      };
    }
  }

  if (
    /(^|\.)parselx\.com(\.tr)?$/.test(host) &&
    (m = /[?&]parsel=(\d{1,10})(?:\/|%2F)(\d{1,7})(?:\/|%2F)(\d{1,7})/i.exec(s)) &&
    Number(m[3]) >= 1
  ) {
    return {
      tur: "parsel",
      kaynak: "parselx",
      mahalleId: m[1],
      ada: String(Number(m[2])),
      parsel: String(Number(m[3]))
    };
  }

  if (/^(maps\.app\.goo\.gl|goo\.gl|g\.co|share\.google)$/.test(host)) {
    return { tur: "kisa" };
  }
  if (LISTING_HOSTS_RE.test(host)) {
    return { tur: "ilan", site: host };
  }
  const c = parseCoordUrl(s);
  if (c) {
    return { tur: "baglanti", lat: c.lat, lng: c.lng, lon: c.lng, coord: c };
  }
  return { tur: "baglanti" };
}

const DIR_SIGN = { K: 1, N: 1, G: -1, S: -1, D: 1, E: 1, B: -1, W: -1, O: 1 };
const DIR_AXIS = {
  K: "lat",
  N: "lat",
  G: "lat",
  S: "lat",
  D: "lng",
  E: "lng",
  B: "lng",
  W: "lng",
  O: "lng"
};
const DIR_CHARS = "KNGSDEBWO";

function parseDmsPart(raw) {
  let s = raw.trim();
  let dir = null;
  if (new RegExp(`^[${DIR_CHARS}]`).test(s)) {
    dir = s[0];
    s = s.slice(1);
  } else if (new RegExp(`[${DIR_CHARS}]$`).test(s)) {
    dir = s[s.length - 1];
    s = s.slice(0, -1);
  }
  const neg = /^\s*-/.test(s);
  const nums = (s.match(/\d+(?:[.,]\d+)?/g) || []).map((v) => Number(v.replace(",", ".")));
  if (!nums.length || nums.length > 3) return null;
  const [deg, min = 0, sec = 0] = nums;
  if (min >= 60 || sec >= 60 || (nums.length > 1 && !Number.isInteger(deg))) return null;
  let val = deg + min / 60 + sec / 3600;
  if (neg) val = -val;
  if (dir) val = Math.abs(val) * DIR_SIGN[dir];
  return Number.isFinite(val) ? { v: val, axis: dir ? DIR_AXIS[dir] : null } : null;
}

export function parseCoord(str) {
  const s = String(str ?? "").trim();
  if (!s || s.length > 2000) return null;
  const fromUrl = parseCoordUrl(s);
  if (fromUrl) return fromUrl;
  if (s.length > 400) return null;

  const cleaned = s
    .replace(/\b(lat|lng|lon|long|enlem|boylam)\s*[:=]?\s*/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!/\d/.test(cleaned) || /\p{L}{2,}/u.test(cleaned)) return null;

  const decMatch =
    /^(-?\d{1,3}\.\d+)\s*[,;\s]\s*(-?\d{1,3}\.\d+)$/.exec(cleaned) ||
    /^(-?\d{1,3},\d+)\s*[;\s]\s*(-?\d{1,3},\d+)$/.exec(cleaned);
  if (decMatch) {
    return normalizeLatLng(
      Number(decMatch[1].replace(",", ".")),
      Number(decMatch[2].replace(",", "."))
    );
  }

  const upper = cleaned
    .toUpperCase()
    .replace(/[′’´]/g, "'")
    .replace(/[″”]|''/g, '"')
    .replace(/[º˚]/g, "°");
  const startsWithDir = new RegExp(`^[${DIR_CHARS}]`).test(upper);
  const endsWithDir = new RegExp(`[${DIR_CHARS}]$`).test(upper);

  let parts;
  if (startsWithDir) {
    parts = upper.split(new RegExp(`(?=[${DIR_CHARS}])`));
  } else if (endsWithDir) {
    parts = upper.split(new RegExp(`(?<=[${DIR_CHARS}])`));
  } else if (/°/.test(upper)) {
    parts =
      upper.includes(",") || upper.includes(";")
        ? upper.split(/[,;]/)
        : upper.match(/-?\d+(?:[.,]\d+)?\s*°[^°]*/g) || [];
  } else {
    return null;
  }

  parts = parts.map((p) => p.replace(/^[\s,;]+|[\s,;]+$/g, "")).filter((p) => /\d/.test(p));
  if (parts.length !== 2) return null;

  let first = parseDmsPart(parts[0]);
  let second = parseDmsPart(parts[1]);
  if (!first || !second) return null;

  if (first.axis === "lng" || second.axis === "lat") {
    [first, second] = [second, first];
  }
  if (first.axis && second.axis) {
    return first.axis !== second.axis && isValidLatLng(first.v, second.v)
      ? { lat: round7(first.v), lng: round7(second.v) }
      : null;
  }
  return normalizeLatLng(first.v, second.v);
}

const ADA_KW = "(?:ada|ada\\s*no|blok|block|квартал|кв\\.?|flur)";
const PARSEL_KW = "(?:parsel|parsel\\s*no|parcel|plot|участок|уч\\.?|flurst(?:u|ü)ck|flurstueck)";
const NUM_CAP = "(\\d{1,6})";

const ANCHORED_PATTERNS = [
  new RegExp(`^(?:(.+?)\\s+)?${NUM_CAP}\\s*${ADA_KW}\\s*[,.]?\\s*${NUM_CAP}\\s*(?:${PARSEL_KW})?$`, "iu"),
  new RegExp(`^(?:(.+?)\\s+)?${ADA_KW}\\s*[:.]?\\s*${NUM_CAP}\\s*[,.]?\\s*${PARSEL_KW}\\s*[:.]?\\s*${NUM_CAP}$`, "iu"),
  new RegExp(`^(?:(.+?)\\s+)?${NUM_CAP}\\s*/\\s*${NUM_CAP}$`, "u"),
  new RegExp(`^(.*[\\p{L}].*?)\\s+${NUM_CAP}\\s+${NUM_CAP}$`, "u")
];

const BOUND_LEFT = "(?<![\\d\\p{L}.,]|\\d[/\\\\-])";
const BOUND_RIGHT = "(?![\\d\\p{L}]|[/\\\\.-]\\d)";

const INLINE_PATTERNS = [
  new RegExp(`${BOUND_LEFT}${ADA_KW}\\s*[:.]?\\s*${NUM_CAP}\\s*[,.]?\\s*${PARSEL_KW}\\s*[:.]?\\s*${NUM_CAP}${BOUND_RIGHT}`, "iu"),
  new RegExp(`${BOUND_LEFT}${NUM_CAP}\\s*${ADA_KW}\\s*[,.]?\\s*${NUM_CAP}(?:\\s*${PARSEL_KW})?${BOUND_RIGHT}`, "iu"),
  new RegExp(`${BOUND_LEFT}${NUM_CAP}\\s*[/\\\\]\\s*${NUM_CAP}${BOUND_RIGHT}`, "u")
];

const STREET_HINT_RE = /\b(sok|sk|sokak|sokağı|cad|cd|cadde|caddesi|bulvar|blv|bulvarı|no|apt|daire|kat)\b/i;

function normalizeVerbalParcel(str) {
  let out = str
    .replace(/(^|\s)(?:b[öo]l[üu]|taksim|e[ğg]ik\s+[çc]izgi)(?=\s|$)/giu, " / ")
    .replace(/(\d)\s*\.\s*(ada|parsel)(?![\p{L}])/giu, "$1 $2")
    .replace(/(\d)\s*(?:no\s*['’]?\s*lu|nolu|numaral[ıi]|no\s*[:.])\s+(ada|parsel)(?![\p{L}])/giu, "$1 $2");
  if (!STREET_HINT_RE.test(out)) {
    out = out.replace(/(^|[^\d/.,-])(\d{1,6})\s*-\s*(\d{1,5})(?![\d/.,-])/g, "$1$2/$3");
  }
  return out.replace(/\s+/g, " ").trim();
}

const ONES = {
  sifir: 0,
  bir: 1,
  iki: 2,
  uc: 3,
  dort: 4,
  bes: 5,
  alti: 6,
  yedi: 7,
  sekiz: 8,
  dokuz: 9
};
const TENS = {
  on: 10,
  yirmi: 20,
  otuz: 30,
  kirk: 40,
  elli: 50,
  altmis: 60,
  yetmis: 70,
  seksen: 80,
  doksan: 90
};
const WORD_NUMS = { ...ONES, ...TENS, yuz: 100, bin: 1000 };
const WORD_KEYS = Object.keys(WORD_NUMS).sort((a, b) => b.length - a.length);

function tokenizeWordNumber(word) {
  const folded = fold(word);
  if (!folded || /[^a-z]/.test(folded)) return null;
  const tokens = [];
  for (let i = 0; i < folded.length; ) {
    const match = WORD_KEYS.find((k) => folded.startsWith(k, i));
    if (!match) return null;
    tokens.push(WORD_NUMS[match]);
    i += match.length;
  }
  return tokens;
}

function wordMagnitude(val) {
  if (val === 1000) return 3;
  if (val === 100) return 2;
  if (val >= 10) return 1;
  return 0;
}

function combineWordTokens(tokens) {
  const result = [];
  let thousands = 0;
  let current = 0;
  let prevMag = null;
  let empty = true;

  const flush = () => {
    if (!empty) result.push(thousands + current);
    thousands = 0;
    current = 0;
    prevMag = null;
    empty = true;
  };

  for (const val of tokens) {
    const mag = wordMagnitude(val);
    if (
      prevMag !== null &&
      ((mag === 0 && prevMag === 0) ||
        (mag === 1 && prevMag <= 1) ||
        (mag === 2 && prevMag === 2) ||
        (mag === 3 && prevMag === 3) ||
        (mag === 2 && current >= 100))
    ) {
      flush();
    }
    if (mag === 3) {
      thousands += (current || 1) * 1000;
      current = 0;
    } else if (mag === 2) {
      current = (current || 1) * 100;
    } else {
      current += val;
    }
    prevMag = mag;
    empty = false;
  }
  flush();
  return result;
}

const CONTEXT_KW_RE = /^(?:ada|parsel|nolu|numarali|no|\/)$/;

function replaceTurkishNumberWords(str) {
  const words = str.split(" ");
  const out = [];
  for (let i = 0; i < words.length; ) {
    const tokens = [];
    let j = i;
    for (let parsed; j < words.length && (parsed = tokenizeWordNumber(words[j])); j++) {
      tokens.push(...parsed);
    }
    if (j === i) {
      out.push(words[i]);
      i++;
      continue;
    }
    const prevFolded = fold(words[i - 1] || "");
    const nextFolded = j < words.length ? fold(words[j]) || words[j] : "";
    if (
      j === words.length ||
      CONTEXT_KW_RE.test(nextFolded) ||
      /^\d/.test(words[j]) ||
      CONTEXT_KW_RE.test(prevFolded) ||
      words[i - 1] === "/"
    ) {
      out.push(...combineWordTokens(tokens).map(String));
    } else {
      out.push(...words.slice(i, j));
    }
    i = j;
  }
  return out.join(" ");
}

function matchParcelCore(text) {
  if (
    !text ||
    text.length > 120 ||
    (/^\+?\d[\d\s()-]{8,}$/.test(text) && text.replace(/\D/g, "").length >= 10) ||
    /^\d{2}\s?[A-ZÇĞİÖŞÜa-zçğıöşü]{1,3}\s?\d{2,4}$/u.test(text) ||
    /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(text)
  ) {
    return null;
  }

  for (const rx of INLINE_PATTERNS) {
    const m = rx.exec(text);
    if (!m) continue;
    const ada = Number(m[1]);
    const parsel = Number(m[2]);
    if (!Number.isInteger(ada) || !Number.isInteger(parsel) || parsel < 1 || ada > 999999 || parsel > 99999) {
      continue;
    }
    const place = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`
      .replace(/[,;:/\\-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (place && (!/\p{L}{2,}/u.test(place) || /\d/.test(place))) continue;
    if (place && new RegExp(`^(?:${ADA_KW}|${PARSEL_KW})$`, "iu").test(place)) continue;
    return { ada, parsel, place: place || null };
  }

  for (const [idx, rx] of ANCHORED_PATTERNS.entries()) {
    const m = rx.exec(text);
    if (!m) continue;
    const place = (m[1] || "").replace(/[,;:]+$/g, "").trim();
    const ada = Number(m[2]);
    const parsel = Number(m[3]);
    if (!Number.isInteger(ada) || !Number.isInteger(parsel) || parsel < 1 || ada > 999999 || parsel > 99999) {
      continue;
    }
    if (idx === 3 && (!/\p{L}{2,}/u.test(place) || /\d/.test(place))) continue;
    if (place && /^(ada|parsel|block|parcel)$/i.test(place)) continue;
    return { ada, parsel, place: place || null };
  }

  const adasizMatch = new RegExp(
    `^(.*[\\p{L}].*?)\\s*[,;:]?\\s+([1-9]\\d{0,4})\\s*(${PARSEL_KW})?$`,
    "iu"
  ).exec(text);
  if (adasizMatch) {
    const hasParselKw =
      !!adasizMatch[3] || new RegExp(`(?:^|\\s)${PARSEL_KW}\\s*[:.]?$`, "iu").test(adasizMatch[1]);
    const place = adasizMatch[1]
      .replace(new RegExp(`(?:^|\\s)${PARSEL_KW}\\s*[:.]?$`, "iu"), "")
      .replace(/[,;:]+$/g, "")
      .trim();
    if (adasizMatch[2].length === 5 && !hasParselKw) return null;
    if (
      /\p{L}{2,}/u.test(place) &&
      !/\d/.test(place) &&
      !new RegExp(`^${ADA_KW}$`, "iu").test(place)
    ) {
      return { ada: 0, parsel: Number(adasizMatch[2]), place, adasiz: true };
    }
  }

  return null;
}

export function parseParcel(str) {
  const cleaned = String(str ?? "").trim().replace(/\s+/g, " ");
  if (!cleaned || cleaned.length > 160) return null;
  const direct = matchParcelCore(cleaned);
  if (direct) return direct;
  const normalized = normalizeVerbalParcel(cleaned);
  if (normalized !== cleaned) {
    const m = matchParcelCore(normalized);
    if (m) return m;
  }
  const withNums = replaceTurkishNumberWords(normalized);
  return withNums !== normalized ? matchParcelCore(normalizeVerbalParcel(withNums)) : null;
}

export function parseParcelQuery(str) {
  const raw = String(str ?? "").trim();
  const text = raw.replace(/\s+/g, " ").slice(0, 400);
  if (!text) {
    return { kind: "empty", text: "", key: "" };
  }
  const link = parseLink(raw);
  if (link?.tur === "parsel") {
    return {
      kind: "parcel",
      text,
      key: "",
      parcel: {
        ada: Number(link.ada),
        parsel: Number(link.parsel),
        place: null,
        mahalleId: link.mahalleId,
        kaynak: link.kaynak
      }
    };
  }
  const coord = parseCoord(raw);
  if (coord) {
    return { kind: "coord", text, key: "", coord };
  }
  if (link) {
    return { kind: "link", text, key: "", link };
  }
  const parcel = parseParcel(text);
  if (parcel) {
    return {
      kind: "parcel",
      text,
      key: parcel.place ? placeKey(parcel.place) : "",
      parcel
    };
  }
  return {
    kind: "text",
    text,
    key: placeKey(text)
  };
}

export const parseQuery = parseParcelQuery;
