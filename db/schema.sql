-- Saray Emlak Gayrimenkul · PostGIS Cadastral & MVT Vector Tile Schema
CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS parcels (
  id BIGSERIAL PRIMARY KEY,
  zemin_ref TEXT UNIQUE NOT NULL,
  il TEXT NOT NULL,
  ilce TEXT NOT NULL,
  mahalle TEXT NOT NULL,
  ada TEXT NOT NULL,
  parsel TEXT NOT NULL,
  nitelik TEXT NOT NULL DEFAULT 'Arsa',
  alan_m2 DOUBLE PRECISION NOT NULL,
  pafta TEXT DEFAULT '',
  imar_durumu JSONB NOT NULL DEFAULT '{}'::jsonb,
  geom GEOMETRY(MultiPolygon, 4326) NOT NULL,
  geom_3857 GEOMETRY(MultiPolygon, 3857),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_parcels_geom_gist ON parcels USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_parcels_geom_3857_gist ON parcels USING GIST (geom_3857);
CREATE INDEX IF NOT EXISTS idx_parcels_admin ON parcels (il, ilce, mahalle, ada, parsel);

CREATE OR REPLACE FUNCTION fn_sync_geom_3857()
RETURNS TRIGGER AS $$
BEGIN
  NEW.geom_3857 := ST_Transform(NEW.geom, 3857);
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sync_geom_3857 ON parcels;
CREATE TRIGGER trg_sync_geom_3857
  BEFORE INSERT OR UPDATE ON parcels
  FOR EACH ROW
  EXECUTE FUNCTION fn_sync_geom_3857();

-- Seed 25 realistic Turkish cadastral parcels (Amasya 7 districts + major cities)
INSERT INTO parcels (zemin_ref, il, ilce, mahalle, ada, parsel, nitelik, alan_m2, pafta, imar_durumu, geom)
VALUES
  ('ZM-05-124-12', 'Amasya', 'Merkez', 'Hacı İlyas', '124', '12', 'Konut İmarlı Arsa', 1420, 'G35-C-07-C', '{"durum":"Ayrık Nizam 4 Kat (A-4)","taks":0.35,"kaks":1.40,"hmax":12.5,"kat_adedi":4}', ST_Multi(ST_GeomFromText('POLYGON((35.8327 40.6542,35.8335 40.6543,35.8336 40.6536,35.8328 40.6535,35.8327 40.6542))', 4326))),
  ('ZM-05-625-9',  'Amasya', 'Merkez', 'Helkis', '625', '9', 'Arsa', 2337, 'G35-C-07-C-4-C-1', '{"durum":"Konut + Ticaret (A-4)","taks":0.35,"kaks":1.40,"hmax":12.5,"kat_adedi":4}', ST_Multi(ST_GeomFromText('POLYGON((35.8329 40.6541,35.8334 40.6541,35.8335 40.6535,35.8330 40.6535,35.8329 40.6541))', 4326))),
  ('ZM-05-410-3',  'Amasya', 'Merkez', 'Akbilek', '410', '3', 'Konut İmarlı Arsa', 1180, 'G35-C-07-D', '{"durum":"Bitişik Nizam 5 Kat (B-5)","taks":0.40,"kaks":2.00,"hmax":15.5,"kat_adedi":5}', ST_Multi(ST_GeomFromText('POLYGON((35.8180 40.6488,35.8186 40.6488,35.8186 40.6482,35.8180 40.6482,35.8180 40.6488))', 4326))),
  ('ZM-05-218-14', 'Amasya', 'Merkez', 'Ellibeşevler', '218', '14', 'Konut İmarlı Arsa', 1650, 'G35-C-07-D', '{"durum":"Ayrık Nizam 4 Kat (A-4)","taks":0.30,"kaks":1.20,"hmax":12.5,"kat_adedi":4}', ST_Multi(ST_GeomFromText('POLYGON((35.8110 40.6435,35.8117 40.6435,35.8117 40.6428,35.8110 40.6428,35.8110 40.6435))', 4326))),
  ('ZM-05-102-8',  'Amasya', 'Merkez', 'Dere', '102', '8', 'Ticari + Konut', 920, 'G35-C-07-C', '{"durum":"Tarihi Aks Koruma Amaçlı (3 Kat)","taks":0.40,"kaks":1.20,"hmax":9.5,"kat_adedi":3}', ST_Multi(ST_GeomFromText('POLYGON((35.8295 40.6512,35.8300 40.6512,35.8300 40.6507,35.8295 40.6507,35.8295 40.6512))', 4326))),
  ('ZM-05-305-2',  'Amasya', 'Merkez', 'Savadiye', '305', '2', 'Konut İmarlı Arsa', 1310, 'G35-C-07-C', '{"durum":"Bitişik Nizam 4 Kat","taks":0.40,"kaks":1.60,"hmax":12.5,"kat_adedi":4}', ST_Multi(ST_GeomFromText('POLYGON((35.8380 40.6570,35.8386 40.6570,35.8386 40.6564,35.8380 40.6564,35.8380 40.6570))', 4326))),
  ('ZM-05-512-11', 'Amasya', 'Merkez', 'Bahçeleriçi', '512', '11', 'Konut + Ticaret', 1940, 'G35-C-07-B', '{"durum":"Ayrık Nizam 5 Kat","taks":0.35,"kaks":1.75,"hmax":15.5,"kat_adedi":5}', ST_Multi(ST_GeomFromText('POLYGON((35.8442 40.6602,35.8449 40.6602,35.8449 40.6595,35.8442 40.6595,35.8442 40.6602))', 4326))),
  ('ZM-05-310-7',  'Amasya', 'Merzifon', 'Bahçelievler', '310', '7', 'Ticari + Konut Arsası', 2650, 'G34-B-12-A', '{"durum":"Bitişik Nizam 5 Kat (TİCK)","taks":0.45,"kaks":2.10,"hmax":16.5,"kat_adedi":5}', ST_Multi(ST_GeomFromText('POLYGON((35.4607 40.8736,35.4617 40.8735,35.4618 40.8728,35.4608 40.8729,35.4607 40.8736))', 4326))),
  ('ZM-05-412-5',  'Amasya', 'Merzifon', 'Sofular', '412', '5', 'Konut İmarlı Arsa', 1120, 'G34-B-12-A', '{"durum":"Ayrık Nizam 4 Kat","taks":0.35,"kaks":1.40,"hmax":12.5,"kat_adedi":4}', ST_Multi(ST_GeomFromText('POLYGON((35.4580 40.8710,35.4586 40.8710,35.4586 40.8704,35.4580 40.8704,35.4580 40.8710))', 4326))),
  ('ZM-05-185-4',  'Amasya', 'Suluova', 'Orta Mahalle', '185', '4', 'Tarla (5403 Tabi)', 5400, 'G35-A-04-B', '{"durum":"Plansız Alan (Tarla)","taks":0.05,"kaks":0.10,"hmax":6.5,"kat_adedi":2}', ST_Multi(ST_GeomFromText('POLYGON((35.6471 40.8321,35.6485 40.8320,35.6486 40.8310,35.6472 40.8311,35.6471 40.8321))', 4326))),
  ('ZM-05-204-16', 'Amasya', 'Suluova', 'Yeni Mahalle', '204', '16', 'Sanayi / Depo Arsası', 4200, 'G35-A-04-B', '{"durum":"Küçük Sanayi Sitesi E=0.80","taks":0.40,"kaks":0.80,"hmax":9.5,"kat_adedi":2}', ST_Multi(ST_GeomFromText('POLYGON((35.6520 40.8350,35.6531 40.8350,35.6531 40.8341,35.6520 40.8341,35.6520 40.8350))', 4326))),
  ('ZM-05-142-6',  'Amasya', 'Taşova', 'Yeşilırmak', '142', '6', 'Konut İmarlı Arsa', 980, 'G36-A-09-C', '{"durum":"Ayrık Nizam 3 Kat (A-3)","taks":0.30,"kaks":0.90,"hmax":9.5,"kat_adedi":3}', ST_Multi(ST_GeomFromText('POLYGON((36.3228 40.7618,36.3235 40.7618,36.3235 40.7611,36.3228 40.7611,36.3228 40.7618))', 4326))),
  ('ZM-05-221-19', 'Amasya', 'Gümüşhacıköy', 'Artıkabat', '221', '19', 'Konut + Ticaret', 1240, 'G34-A-08-D', '{"durum":"Ayrık Nizam 4 Kat","taks":0.35,"kaks":1.40,"hmax":12.5,"kat_adedi":4}', ST_Multi(ST_GeomFromText('POLYGON((35.2140 40.8732,35.2146 40.8732,35.2146 40.8726,35.2140 40.8726,35.2140 40.8732))', 4326))),
  ('ZM-05-115-8',  'Amasya', 'Göynücek', 'Merkez', '115', '8', 'Tarla / Bağ', 8200, 'H35-A-02-A', '{"durum":"Plansız Tarım Alanı","taks":0.05,"kaks":0.10,"hmax":6.5,"kat_adedi":2}', ST_Multi(ST_GeomFromText('POLYGON((35.5240 40.3990,35.5254 40.3990,35.5254 40.3978,35.5240 40.3978,35.5240 40.3990))', 4326))),
  ('ZM-05-108-4',  'Amasya', 'Hamamözü', 'Arkutbey', '108', '4', 'Termal / Konut Arsası', 1580, 'G34-C-14-B', '{"durum":"Ayrık Nizam 3 Kat (Termal)","taks":0.30,"kaks":0.90,"hmax":9.5,"kat_adedi":3}', ST_Multi(ST_GeomFromText('POLYGON((35.0265 40.7932,35.0273 40.7932,35.0273 40.7925,35.0265 40.7925,35.0265 40.7932))', 4326))),
  ('ZM-34-412-9',  'İstanbul', 'Esenyurt', 'Gökevler', '412', '9', 'Ticari İmarlı Arsa', 3200, 'F21-D-22-A', '{"durum":"Emsal 2.00 - Hmax 30.50m","taks":0.40,"kaks":2.00,"hmax":30.5,"kat_adedi":8}', ST_Multi(ST_GeomFromText('POLYGON((28.6409 41.0200,28.6421 41.0199,28.6422 41.0190,28.6410 41.0191,28.6409 41.0200))', 4326))),
  ('ZM-34-708-12', 'İstanbul', 'Başakşehir', 'Kayabaşı', '708', '12', 'Konut İmarlı Arsa', 2400, 'F21-C-18-B', '{"durum":"KAKS 1.50","taks":0.30,"kaks":1.50,"hmax":18.5,"kat_adedi":5}', ST_Multi(ST_GeomFromText('POLYGON((28.7650 41.1060,28.7659 41.1060,28.7659 41.1052,28.7650 41.1052,28.7650 41.1060))', 4326))),
  ('ZM-06-2901-15','Ankara', 'Çankaya', 'Alacaatlı', '2901', '15', 'Villa İmarlı Konut Arsası', 1850, 'I29-A-15-C', '{"durum":"Ayrık Nizam E=0.80","taks":0.25,"kaks":0.80,"hmax":9.5,"kat_adedi":3}', ST_Multi(ST_GeomFromText('POLYGON((32.6807 39.8588,32.6817 39.8588,32.6818 39.8580,32.6808 39.8580,32.6807 39.8588))', 4326))),
  ('ZM-06-4410-3', 'Ankara', 'Yenimahalle', 'Yaşamkent', '4410', '3', 'Ticari + Konut', 2900, 'I29-A-11-D', '{"durum":"Emsal 1.80","taks":0.35,"kaks":1.80,"hmax":24.5,"kat_adedi":7}', ST_Multi(ST_GeomFromText('POLYGON((32.6512 39.8825,32.6522 39.8825,32.6522 39.8817,32.6512 39.8817,32.6512 39.8825))', 4326))),
  ('ZM-35-812-4',  'İzmir', 'Bornova', 'Erzene', '812', '4', 'Konut İmarlı Arsa', 1480, 'K18-B-03-A', '{"durum":"A-4 Emsal 1.40","taks":0.35,"kaks":1.40,"hmax":12.5,"kat_adedi":4}', ST_Multi(ST_GeomFromText('POLYGON((27.2180 38.4625,27.2187 38.4625,27.2187 38.4618,27.2180 38.4618,27.2180 38.4625))', 4326))),
  ('ZM-07-510-22', 'Antalya', 'Kepez', 'Varsak', '510', '22', 'Konut İmarlı Arsa', 2100, 'O25-A-14-C', '{"durum":"A-4 Emsal 1.20","taks":0.30,"kaks":1.20,"hmax":12.5,"kat_adedi":4}', ST_Multi(ST_GeomFromText('POLYGON((30.7279 36.9686,30.7289 36.9686,30.7290 36.9678,30.7280 36.9678,30.7279 36.9686))', 4326))),
  ('ZM-16-615-10', 'Bursa', 'Nilüfer', 'Özlüce', '615', '10', 'Konut İmarlı Arsa', 1750, 'H22-A-09-B', '{"durum":"Emsal 1.25","taks":0.30,"kaks":1.25,"hmax":12.5,"kat_adedi":4}', ST_Multi(ST_GeomFromText('POLYGON((28.9430 40.2145,28.9438 40.2145,28.9438 40.2138,28.9430 40.2138,28.9430 40.2145))', 4326))),
  ('ZM-42-901-7',  'Konya', 'Selçuklu', 'Yazır', '901', '7', 'Ticari + Konut', 3100, 'M29-B-05-D', '{"durum":"Emsal 1.60","taks":0.35,"kaks":1.60,"hmax":18.5,"kat_adedi":5}', ST_Multi(ST_GeomFromText('POLYGON((32.5120 37.9460,32.5130 37.9460,32.5130 37.9452,32.5120 37.9452,32.5120 37.9460))', 4326))),
  ('ZM-20-318-11', 'Denizli', 'Pamukkale', 'Kınıklı', '318', '11', 'Konut İmarlı Arsa', 1350, 'M22-A-18-C', '{"durum":"A-4 Emsal 1.40","taks":0.35,"kaks":1.40,"hmax":12.5,"kat_adedi":4}', ST_Multi(ST_GeomFromText('POLYGON((29.0980 37.7520,29.0987 37.7520,29.0987 37.7513,29.0980 37.7513,29.0980 37.7520))', 4326))),
  ('ZM-55-419-5',  'Samsun', 'Atakum', 'Körfez', '419', '5', 'Konut İmarlı Arsa', 1620, 'F36-C-12-A', '{"durum":"A-5 Emsal 1.75","taks":0.35,"kaks":1.75,"hmax":15.5,"kat_adedi":5}', ST_Multi(ST_GeomFromText('POLYGON((36.2240 41.3450,36.2248 41.3450,36.2248 41.3442,36.2240 41.3442,36.2240 41.3450))', 4326)))
ON CONFLICT (zemin_ref) DO NOTHING;
