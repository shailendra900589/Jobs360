import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function resolvePgBin(binaryName) {
  const ext = process.platform === 'win32' ? '.exe' : '';
  const candidates = [
    path.join(rootDir, 'node_modules', '@embedded-postgres', 'windows-x64', 'native', 'bin', binaryName + ext),
    path.join(rootDir, 'node_modules', '@embedded-postgres', 'linux-x64', 'native', 'bin', binaryName + ext),
    path.join(rootDir, 'node_modules', '@embedded-postgres', 'darwin-arm64', 'native', 'bin', binaryName + ext),
    path.join(rootDir, 'node_modules', '@embedded-postgres', 'darwin-x64', 'native', 'bin', binaryName + ext),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  try {
    execFileSync(binaryName, ['--version'], { stdio: 'pipe' });
    return binaryName;
  } catch {
    return null;
  }
}

const CRITICAL_TABLES = [
  'schema_migrations',
  'organizations',
  'branches',
  'jobs',
  'applications',
  'offers',
  'joining_cases',
  'retention_checkins',
  'campaigns',
  'campaign_targets',
  'campaign_hire_attributions',
  'org_ats_connectors',
  'ats_sync_batches',
  'audit_events',
];

async function getTableStats(connectionString, tables) {
  const pool = new Pool({ connectionString });
  try {
    const stats = {};
    for (const tbl of tables) {
      const res = await pool.query(`SELECT COUNT(*)::int AS cnt FROM "${tbl}"`);
      stats[tbl] = res.rows[0].cnt;
    }
    return stats;
  } finally {
    await pool.end();
  }
}

async function logicalDumpAllPublicTables(connectionString, outputPath) {
  const pool = new Pool({ connectionString });
  try {
    const tblRows = (
      await pool.query(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename ASC`,
      )
    ).rows;
    const dump = {
      format: 'kaamsetu-logical-backup-v1',
      created_at: new Date().toISOString(),
      tables: {},
    };
    for (const { tablename } of tblRows) {
      const cols = (
        await pool.query(
          `SELECT column_name, data_type, udt_name
           FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = $1
           ORDER BY ordinal_position ASC`,
          [tablename],
        )
      ).rows;
      // Exclude generated tsvector columns if any, keep concrete columns + their UDT types
      const concreteCols = cols.filter((c) => c.udt_name !== 'tsvector');
      const colNames = concreteCols.map((c) => c.column_name);
      const colTypes = Object.fromEntries(concreteCols.map((c) => [c.column_name, c.udt_name]));
      const colList = colNames.map((c) => `"${c}"`).join(', ');
      const rows = (await pool.query(`SELECT ${colList} FROM "${tablename}"`)).rows;
      dump.tables[tablename] = { columns: colNames, colTypes, rows };
    }
    const json = JSON.stringify(dump);
    fs.writeFileSync(outputPath, json, 'utf8');
    return {
      sizeBytes: Buffer.byteLength(json, 'utf8'),
      sha256: crypto.createHash('sha256').update(json).digest('hex'),
      tableCount: tblRows.length,
    };
  } finally {
    await pool.end();
  }
}

async function logicalRestoreIntoDatabase(connectionString, dumpPath) {
  const migrationsDir = path.join(rootDir, 'apps', 'api', 'src', 'database', 'migrations');
  const dump = JSON.parse(fs.readFileSync(dumpPath, 'utf8'));
  const pool = new Pool({ connectionString });
  const client = await pool.connect();
  try {
    // 1. Apply schema migrations cleanly on the fresh restore DB
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      await client.query(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
    }

    // 2. Restore all dumped rows inside a single transaction with FK trigger deferral (session_replication_role = replica)
    await client.query('BEGIN');
    await client.query(`SET session_replication_role = 'replica'`);

    // Clear any rows created by migration backfills before loading exact backup snapshot
    const allTables = Object.keys(dump.tables);
    if (allTables.length > 0) {
      const truncList = allTables.map((t) => `"${t}"`).join(', ');
      await client.query(`TRUNCATE TABLE ${truncList} CASCADE`);
    }

    for (const [tablename, spec] of Object.entries(dump.tables)) {
      const { columns, colTypes, rows } = spec;
      if (!rows.length) continue;
      const colSql = columns.map((c) => `"${c}"`).join(', ');
      const placeholders = columns.map((_, idx) => `$${idx + 1}`).join(', ');
      const insertSql = `INSERT INTO "${tablename}" (${colSql}) VALUES (${placeholders})`;
      for (const r of rows) {
        const vals = columns.map((c) => {
          const v = r[c];
          const udt = colTypes?.[c];
          if (v !== null && (udt === 'jsonb' || udt === 'json')) {
            return JSON.stringify(v);
          }
          return v;
        });
        await client.query(insertSql, vals);
      }
    }

    await client.query(`SET session_replication_role = 'origin'`);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

async function main() {
  const dbUrl = new URL(process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/job_portal');
  const sourceDb = dbUrl.pathname.replace(/^\//, '');
  const verifyDb = `${sourceDb}_restore_verify_${Date.now()}`;
  const adminUrl = new URL(dbUrl.toString());
  adminUrl.pathname = '/postgres';
  const verifyUrl = new URL(dbUrl.toString());
  verifyUrl.pathname = `/${verifyDb}`;

  const pgDump = resolvePgBin('pg_dump');
  const psql = resolvePgBin('psql');
  const useNativePgDump = Boolean(pgDump && psql);
  const dumpFile = path.join(os.tmpdir(), `kaamsetu_backup_${Date.now()}.${useNativePgDump ? 'sql' : 'json'}`);

  console.log(`[backup-verify] Mode: ${useNativePgDump ? 'native pg_dump + psql' : 'logical SQL/JSON snapshot + fresh migration restore'}`);
  console.log(`[backup-verify] 1. Capturing source row counts from "${sourceDb}"...`);
  const sourceCounts = await getTableStats(dbUrl.toString(), CRITICAL_TABLES);

  let dumpMeta;
  if (useNativePgDump) {
    const env = { ...process.env, PGPASSWORD: decodeURIComponent(dbUrl.password || 'postgres') };
    const commonArgs = ['-h', dbUrl.hostname, '-p', dbUrl.port || '5432', '-U', decodeURIComponent(dbUrl.username || 'postgres')];
    execFileSync(pgDump, [...commonArgs, '--no-owner', '--no-privileges', '-f', dumpFile, sourceDb], { env, stdio: 'pipe' });
    const raw = fs.readFileSync(dumpFile);
    dumpMeta = { sizeBytes: raw.length, sha256: crypto.createHash('sha256').update(raw).digest('hex') };
  } else {
    dumpMeta = await logicalDumpAllPublicTables(dbUrl.toString(), dumpFile);
  }
  console.log(`[backup-verify] 2. Backup written (${(dumpMeta.sizeBytes / 1024).toFixed(1)} KB, sha256=${dumpMeta.sha256.slice(0, 16)}...).`);

  const adminPool = new Pool({ connectionString: adminUrl.toString() });
  try {
    console.log(`[backup-verify] 3. Creating isolated restore database "${verifyDb}"...`);
    await adminPool.query(`CREATE DATABASE "${verifyDb}"`);

    console.log(`[backup-verify] 4. Restoring backup into "${verifyDb}"...`);
    if (useNativePgDump) {
      const env = { ...process.env, PGPASSWORD: decodeURIComponent(dbUrl.password || 'postgres') };
      const commonArgs = ['-h', dbUrl.hostname, '-p', dbUrl.port || '5432', '-U', decodeURIComponent(dbUrl.username || 'postgres')];
      execFileSync(psql, [...commonArgs, '-v', 'ON_ERROR_STOP=1', '-d', verifyDb, '-f', dumpFile], { env, stdio: 'pipe' });
    } else {
      await logicalRestoreIntoDatabase(verifyUrl.toString(), dumpFile);
    }

    console.log(`[backup-verify] 5. Reconciling row counts across ${CRITICAL_TABLES.length} critical tables...`);
    const restoredCounts = await getTableStats(verifyUrl.toString(), CRITICAL_TABLES);

    const mismatches = [];
    for (const tbl of CRITICAL_TABLES) {
      if (sourceCounts[tbl] !== restoredCounts[tbl]) {
        mismatches.push({ table: tbl, source: sourceCounts[tbl], restored: restoredCounts[tbl] });
      }
    }
    if (mismatches.length > 0) {
      throw new Error(`Row count mismatch after restore: ${JSON.stringify(mismatches)}`);
    }

    console.log('[backup-verify] SUCCESS: 100% row-count match across all verified tables:');
    console.log(JSON.stringify({ mode: useNativePgDump ? 'pg_dump' : 'logical_snapshot', dump_size_bytes: dumpMeta.sizeBytes, tables_verified: CRITICAL_TABLES.length, counts: restoredCounts }, null, 2));
  } finally {
    console.log(`[backup-verify] 6. Dropping temporary verification database "${verifyDb}" & cleaning dump...`);
    await adminPool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [verifyDb],
    ).catch(() => {});
    await adminPool.query(`DROP DATABASE IF EXISTS "${verifyDb}"`).catch(() => {});
    await adminPool.end();
    if (fs.existsSync(dumpFile)) fs.unlinkSync(dumpFile);
  }
}

main().catch((err) => {
  console.error('[backup-verify] FAILED:', err?.stderr ? String(err.stderr) : err);
  process.exit(1);
});
