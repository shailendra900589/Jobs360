import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const dataDir = path.join(rootDir, '.pgdata');

const port = Number(process.env.PGPORT || 5432);
const user = process.env.PGUSER || 'postgres';
const password = process.env.PGPASSWORD || 'postgres';
const dbName = process.env.PGDATABASE || 'job_portal';

async function main() {
  const isInitialised = fs.existsSync(path.join(dataDir, 'PG_VERSION'));
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user,
    password,
    port,
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: (msg) => {
      if (process.env.PG_VERBOSE === 'true') {
        console.log('[postgres]', msg);
      }
    },
    onError: (err) => {
      console.error('[postgres error]', err);
    },
  });

  if (!isInitialised) {
    console.log(`[db:start] Initializing persistent PostgreSQL 16 data directory at ${dataDir}...`);
    await pg.initialise();
  }

  console.log(`[db:start] Starting PostgreSQL 16 on 127.0.0.1:${port}...`);
  await pg.start();

  try {
    await pg.createDatabase(dbName);
    console.log(`[db:start] Created database "${dbName}".`);
  } catch (err) {
    const msg = String(err?.message || err);
    if (msg.includes('already exists') || msg.includes('42P04')) {
      console.log(`[db:start] Database "${dbName}" already exists (persistent data preserved).`);
    } else {
      throw err;
    }
  }

  console.log(`[db:start] PostgreSQL is READY at postgresql://${user}:****@127.0.0.1:${port}/${dbName}`);

  let stopping = false;
  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`\n[db:start] Received ${signal}, stopping PostgreSQL cleanly...`);
    try {
      await pg.stop();
    } catch (e) {
      console.error('[db:start] Stop error:', e);
    }
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[db:start] Fatal error:', err);
  process.exit(1);
});
