// PostGIS & MVT Vector Tile Engine (ST_AsMVT + ST_TileEnvelope) with Seamless Hybrid Fallback
let pool = null;
let pgAttempted = false;
let pgAvailable = false;

async function getPool() {
  if (pool) return pool;
  if (pgAttempted) return null;
  pgAttempted = true;

  const connStr = process.env.DATABASE_URL;
  if (!connStr) return null;

  try {
    const pgMod = await import("pg");
    const Pool = pgMod.Pool || pgMod.default?.Pool;
    if (!Pool) return null;
    const candidate = new Pool({
      connectionString: connStr,
      connectionTimeoutMillis: 1500,
      idleTimeoutMillis: 10000,
      max: 5
    });
    await candidate.query("SELECT 1");
    pool = candidate;
    pgAvailable = true;
    return pool;
  } catch {
    pgAvailable = false;
    return null;
  }
}

export async function getPostgisStatus() {
  const p = await getPool();
  return {
    connected: Boolean(p && pgAvailable),
    mode: p && pgAvailable ? "postgis" : "hybrid-fallback",
    databaseConfigured: Boolean(process.env.DATABASE_URL)
  };
}

export async function getVectorTile(z, x, y) {
  if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) || z < 13 || z > 22) {
    return null;
  }
  const maxTile = 1 << z;
  if (x < 0 || y < 0 || x >= maxTile || y >= maxTile) return null;

  const p = await getPool();
  if (!p) return null;

  try {
    const sql = `
      WITH bounds AS (
        SELECT ST_TileEnvelope($1, $2, $3) AS geom
      ),
      mvtgeom AS (
        SELECT
          p.id,
          p.zemin_ref,
          p.ada,
          p.parsel,
          p.alan_m2,
          p.nitelik,
          ST_AsMVTGeom(p.geom_3857, bounds.geom, 4096, 64, true) AS geom
        FROM parcels p, bounds
        WHERE p.geom_3857 && bounds.geom
          AND ST_Intersects(p.geom_3857, bounds.geom)
      )
      SELECT ST_AsMVT(mvtgeom.*, 'parcels', 4096, 'geom', 'id') AS mvt
      FROM mvtgeom;
    `;
    const res = await p.query(sql, [z, x, y]);
    const buf = res.rows?.[0]?.mvt;
    if (!buf || buf.length === 0) return null;
    return buf;
  } catch {
    return null;
  }
}

export async function queryPostgisPoint(lat, lng) {
  const p = await getPool();
  if (!p) return [];
  try {
    const sql = `
      SELECT
        id, zemin_ref, il, ilce, mahalle, ada, parsel, nitelik, alan_m2, pafta, imar_durumu,
        ST_AsGeoJSON(geom)::json AS geometry
      FROM parcels
      WHERE ST_Contains(geom, ST_SetSRID(ST_Point($1, $2), 4326))
      LIMIT 5;
    `;
    const res = await p.query(sql, [lng, lat]);
    return res.rows || [];
  } catch {
    return [];
  }
}

export async function queryPostgisAdmin({ il = "", ilce = "", mahalle = "", ada = "", parsel = "", zeminRef = "" }) {
  const p = await getPool();
  if (!p) return [];
  try {
    const conds = [];
    const params = [];
    const add = (col, val, exact = false) => {
      if (!val) return;
      params.push(exact ? val : `%${val}%`);
      conds.push(exact ? `${col} = $${params.length}` : `${col} ILIKE $${params.length}`);
    };
    add("zemin_ref", zeminRef, true);
    add("il", il);
    add("ilce", ilce);
    add("mahalle", mahalle);
    add("ada", ada, true);
    add("parsel", parsel, true);
    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const sql = `
      SELECT
        id, zemin_ref, il, ilce, mahalle, ada, parsel, nitelik, alan_m2, pafta, imar_durumu,
        ST_AsGeoJSON(geom)::json AS geometry
      FROM parcels
      ${where}
      LIMIT 50;
    `;
    const res = await p.query(sql, params);
    return res.rows || [];
  } catch {
    return [];
  }
}

export async function upsertPostgisParcel(parcel) {
  const p = await getPool();
  if (!p || !parcel?.polygon?.length) return false;
  try {
    const zeminRef = parcel.zeminRef || parcel.id || `ZM-${parcel.mahalleId || "0"}-${parcel.ada}-${parcel.parsel}`;
    const geoJson = JSON.stringify({
      type: "MultiPolygon",
      coordinates: [[parcel.polygon]]
    });
    const imarJson = JSON.stringify({
      durum: parcel.imarDurumu || "e-İmar",
      taks: parcel.taks || 0.35,
      kaks: parcel.kaks || 1.4,
      hmax: parcel.hmax || 12.5,
      kat_adedi: Math.max(1, Math.round((parcel.kaks || 1.4) / Math.max(0.05, parcel.taks || 0.35)))
    });
    const sql = `
      INSERT INTO parcels (zemin_ref, il, ilce, mahalle, ada, parsel, nitelik, alan_m2, pafta, imar_durumu, geom)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, ST_SetSRID(ST_GeomFromGeoJSON($11), 4326))
      ON CONFLICT (zemin_ref) DO UPDATE SET
        alan_m2 = EXCLUDED.alan_m2,
        nitelik = EXCLUDED.nitelik,
        imar_durumu = EXCLUDED.imar_durumu,
        geom = EXCLUDED.geom,
        updated_at = NOW();
    `;
    await p.query(sql, [
      zeminRef,
      parcel.il || "",
      parcel.ilce || "",
      parcel.mahalle || "",
      String(parcel.ada || ""),
      String(parcel.parsel || ""),
      parcel.nitelik || "Taşınmaz",
      Number(parcel.alanM2 || 0),
      parcel.pafta || "",
      imarJson,
      geoJson
    ]);
    return true;
  } catch {
    return false;
  }
}
