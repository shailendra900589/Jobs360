import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Pool } from 'pg';

const repoRoot = path.resolve(import.meta.dirname, '..');
const defaultBaseUrl = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/job_portal';

function toTestDatabaseUrl(baseUrl) {
  if (process.env.TEST_DATABASE_URL?.trim()) {
    return process.env.TEST_DATABASE_URL.trim();
  }
  const u = new URL(baseUrl);
  const dbName = (u.pathname || '/job_portal').replace(/^\//, '');
  if (dbName.endsWith('_test')) return u.toString();
  u.pathname = `/${dbName}_test`;
  return u.toString();
}

function runCmd(command, args, env, cwd = repoRoot) {
  const res = spawnSync(command, args, {
    cwd,
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) {
    process.exit(res.status || 1);
  }
}

async function ensureIsolatedTestDatabase(testDbUrl) {
  const target = new URL(testDbUrl);
  const dbName = target.pathname.replace(/^\//, '');
  if (!/^[a-zA-Z0-9_]+$/.test(dbName)) {
    throw new Error(`Unsafe test database name: ${dbName}`);
  }
  const adminUrl = new URL(testDbUrl);
  adminUrl.pathname = '/postgres';

  const pool = new Pool({ connectionString: adminUrl.toString() });
  try {
    const exists = await pool.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (exists.rowCount === 0) {
      await pool.query(`CREATE DATABASE "${dbName}"`);
      console.log(`[test-runner] Created isolated test database "${dbName}"`);
    }
  } finally {
    await pool.end();
  }
}

async function main() {
  const testDbUrl = toTestDatabaseUrl(defaultBaseUrl);
  await ensureIsolatedTestDatabase(testDbUrl);

  const tmpMediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaamsetu-test-media-'));
  const testEnv = {
    ...process.env,
    DATABASE_URL: testDbUrl,
    BRAND_MEDIA_DIR: tmpMediaDir,
  };

  try {
    console.log(`[test-runner] Migrating & seeding isolated DB (${new URL(testDbUrl).pathname.slice(1)})...`);
    runCmd('npm', ['--workspace', 'apps/api', 'run', 'db:migrate'], testEnv);
    runCmd('npm', ['--workspace', 'apps/api', 'run', 'db:seed'], testEnv);

    console.log('[test-runner] Building apps/api and running Vitest E2E suite...');
    runCmd('npm', ['--workspace', 'apps/api', 'run', 'build'], testEnv);
    const extraArgs = process.argv.slice(2);
    runCmd('npx', ['vitest', 'run', ...extraArgs], testEnv, path.join(repoRoot, 'apps', 'api'));
  } finally {
    fs.rmSync(tmpMediaDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[test-runner] Failed:', err);
  process.exit(1);
});
