import test from "node:test";
import assert from "node:assert/strict";

import {
  fold,
  placeKey,
  parseCoord,
  parseLink,
  parseParcel,
  parseParcelQuery
} from "../js/lib/search-parse.js";

test("fold normalizes Turkish characters, diacritics, and whitespace", () => {
  assert.equal(fold("İSTANBUL"), "istanbul");
  assert.equal(fold("IĞDIR"), "igdir");
  assert.equal(fold("Hacı İlyas  Şehitlik  Çağı"), "haci ilyas sehitlik cagi");
  assert.equal(fold("  MERZİFON / BAHÇELİEVLER  "), "merzifon bahcelievler");
});

test("placeKey strips Turkish administrative unit suffixes consistently", () => {
  assert.equal(placeKey("Hacı İlyas Mahallesi"), placeKey("Hacı İlyas Mah."));
  assert.equal(placeKey("Hacı İlyas Mh"), placeKey("Hacı İlyas"));
  assert.equal(placeKey("Bahçelievler Köyü"), placeKey("Bahçelievler"));
  assert.equal(placeKey("Merzifon İlçesi"), placeKey("Merzifon"));
  assert.equal(placeKey("Gümüş Beldesi"), placeKey("Gümüş"));
});

test("parseParcel & parseParcelQuery handle all Turkish ada/parsel formats", () => {
  const c1 = parseParcelQuery("Amasya Merkez Hacı İlyas 124/12");
  assert.equal(c1.kind, "parcel");
  assert.equal(c1.parcel.ada, 124);
  assert.equal(c1.parcel.parsel, 12);
  assert.ok(!c1.parcel.adasiz);

  const c2 = parseParcelQuery("Amasya 124 ada 12 parsel");
  assert.equal(c2.kind, "parcel");
  assert.equal(c2.parcel.ada, 124);
  assert.equal(c2.parcel.parsel, 12);

  const c3 = parseParcelQuery("Ada 625, Parsel 9 Helkis");
  assert.equal(c3.kind, "parcel");
  assert.equal(c3.parcel.ada, 625);
  assert.equal(c3.parcel.parsel, 9);

  const c4 = parseParcelQuery("Merzifon Bahçelievler 310-7");
  assert.equal(c4.kind, "parcel");
  assert.equal(c4.parcel.ada, 310);
  assert.equal(c4.parcel.parsel, 7);

  const c5 = parseParcelQuery("Suluova yüz seksen beş bölü dört");
  assert.equal(c5.kind, "parcel");
  assert.equal(c5.parcel.ada, 185);
  assert.equal(c5.parcel.parsel, 4);

  const c6 = parseParcelQuery("Helkis 15 parsel");
  assert.equal(c6.kind, "parcel");
  assert.equal(c6.parcel.parsel, 15);
  assert.equal(c6.parcel.adasiz, true);

  // Direct parseParcel sanity
  const pDirect = parseParcel("Hacı İlyas 124 taksim 12");
  assert.ok(pDirect);
  assert.equal(pDirect.ada, 124);
  assert.equal(pDirect.parsel, 12);
});

test("parseParcelQuery handles empty and plain text queries", () => {
  assert.equal(parseParcelQuery("").kind, "empty");
  assert.equal(parseParcelQuery("   ").kind, "empty");

  const txt = parseParcelQuery("Amasya Merkez");
  assert.equal(txt.kind, "text");
  assert.ok(txt.key.includes("amasya"));
});

test("parseCoord & parseParcelQuery handle decimal, swapped TR, and DMS coordinates", () => {
  const dec = parseParcelQuery("40.6539, 35.8331");
  assert.equal(dec.kind, "coord");
  const decLon = dec.coord.lon ?? dec.coord.lng;
  assert.ok(Math.abs(dec.coord.lat - 40.6539) < 1e-4);
  assert.ok(Math.abs(decLon - 35.8331) < 1e-4);
  assert.ok(!dec.coord.swapped);

  const sw = parseParcelQuery("35.8331, 40.6539");
  assert.equal(sw.kind, "coord");
  const swLon = sw.coord.lon ?? sw.coord.lng;
  assert.ok(Math.abs(sw.coord.lat - 40.6539) < 1e-4);
  assert.ok(Math.abs(swLon - 35.8331) < 1e-4);
  assert.equal(sw.coord.swapped, true);

  const dms = parseCoord('40°39\'14"K 35°49\'59"D');
  assert.ok(dms);
  const dmsLon = dms.lon ?? dms.lng;
  assert.ok(Math.abs(dms.lat - 40.653889) < 0.001);
  assert.ok(Math.abs(dmsLon - 35.833056) < 0.001);

  const dmsQuery = parseParcelQuery('40°39\'14"K 35°49\'59"D');
  assert.equal(dmsQuery.kind, "coord");
});

test("parseLink & parseParcelQuery parse Google Maps and TKGM deep links", () => {
  const gm1 = parseLink("https://www.google.com/maps/@40.6539,35.8331,17z");
  assert.ok(gm1);
  const gm1Lat = gm1.lat ?? gm1.coord?.lat;
  const gm1Lon = gm1.lon ?? gm1.lng ?? gm1.coord?.lon ?? gm1.coord?.lng;
  assert.ok(Math.abs(gm1Lat - 40.6539) < 1e-4);
  assert.ok(Math.abs(gm1Lon - 35.8331) < 1e-4);

  const gm2 = parseParcelQuery("https://maps.google.com/?q=40.6539,35.8331");
  assert.ok(gm2.kind === "link" || gm2.kind === "coord");

  const tkgm = parseLink("https://parselsorgu.tkgm.gov.tr/#ara/id/12345/124/12");
  assert.ok(tkgm);
  const ada = tkgm.ada ?? tkgm.parcel?.ada;
  const parsel = tkgm.parsel ?? tkgm.parcel?.parsel;
  assert.equal(String(ada), "124");
  assert.equal(String(parsel), "12");

  const tkgmQuery = parseParcelQuery("https://parselsorgu.tkgm.gov.tr/#ara/id/12345/124/12");
  assert.equal(tkgmQuery.kind, "parcel");
  assert.equal(String(tkgmQuery.parcel?.mahalleId), "12345");
  assert.equal(tkgmQuery.parcel?.ada, 124);
  assert.equal(tkgmQuery.parcel?.parsel, 12);
});

test("parseParcel & parseParcelQuery reject phone numbers, license plates, and dates", () => {
  const rejections = [
    "+90 546 913 23 71",
    "0546 913 23 71",
    "(358) 212 25 05",
    "05 AB 123",
    "34 ABC 1234",
    "12.05.2026",
    "07/12/2026",
    "2026-12-07"
  ];

  for (const input of rejections) {
    assert.equal(parseParcel(input), null, `Expected parseParcel to reject "${input}"`);
    const q = parseParcelQuery(input);
    assert.notEqual(q.kind, "parcel", `Expected parseParcelQuery not to treat "${input}" as parcel`);
  }
});
