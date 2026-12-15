import { createSign } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const options = new Set(process.argv.slice(2));
const watch = options.has('--watch');
const dryRun = options.has('--dry-run');
const site = new URL(process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000');
if (site.protocol !== 'https:' || !site.hostname.includes('.') ||
    /(?:^|\.)(?:localhost|test|example|internal|invalid|local)$/.test(site.hostname) ||
    /^\d+(?:\.\d+){3}$/.test(site.hostname)) {
  throw new Error('Set NEXT_PUBLIC_SITE_URL to the deployed public HTTPS origin.');
}

const api = (process.env.INTERNAL_API_URL || 'http://127.0.0.1:4000/api/v1').replace(/\/$/, '');
const indexNowKey = process.env.INDEXNOW_KEY?.trim();
const googleFile = process.env.GOOGLE_INDEXING_SERVICE_ACCOUNT_FILE;
const stateFile = process.env.SEARCH_SYNC_STATE_FILE || '.search-index-state.json';
if (!dryRun && !indexNowKey && !googleFile) throw new Error('Configure IndexNow or Google Indexing credentials.');
if (indexNowKey && !/^[a-z0-9-]{8,128}$/i.test(indexNowKey)) throw new Error('Invalid IndexNow key format.');

async function request(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
  if (!response.ok) {
    const error = new Error(`${new URL(url).hostname} returned HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response;
}

function json(body) {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

async function googleAccessToken() {
  const credentials = JSON.parse(await readFile(googleFile, 'utf8'));
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const endpoint = 'https://oauth2.googleapis.com/token';
  const assertion = [
    encode({ alg: 'RS256', typ: 'JWT' }),
    encode({
      iss: credentials.client_email, aud: endpoint,
      scope: 'https://www.googleapis.com/auth/indexing', iat: now, exp: now + 3600,
    }),
  ].join('.');
  const signature = createSign('RSA-SHA256').update(assertion).sign(credentials.private_key, 'base64url');
  const response = await request(endpoint, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${assertion}.${signature}`,
    }),
  });
  return (await response.json()).access_token;
}

async function sync() {
  const { items } = await (await request(`${api}/search-index/jobs`)).json();
  if (!Array.isArray(items)) throw new Error('Invalid search feed.');
  const current = Object.fromEntries(items.map((job) => [
    new URL(`/jobs/${encodeURIComponent(job.slug)}`, site).href, job.last_modified,
  ]));
  if (dryRun) {
    console.log(`Eligible jobs: ${Object.keys(current).length}`);
    return;
  }

  let state;
  try {
    state = JSON.parse(await readFile(stateFile, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    state = {};
  }
  const stateKey = site.origin;
  const siteState = state[stateKey] ??= {};
  const save = async () => {
    await writeFile(`${stateFile}.tmp`, JSON.stringify(state), 'utf8');
    await rename(`${stateFile}.tmp`, stateFile);
  };
  const changes = (previous) => [
    ...Object.keys(previous).filter((url) => !(url in current)).map((url) => ({ url, type: 'URL_DELETED' })),
    ...Object.keys(current).filter((url) => current[url] !== previous[url]).map((url) => ({ url, type: 'URL_UPDATED' })),
  ];
  const acknowledge = (previous, { url, type }) => {
    if (type === 'URL_DELETED') delete previous[url];
    else previous[url] = current[url];
  };
  const failures = [];

  if (indexNowKey) {
    const previous = siteState.indexNow ??= {};
    const pending = changes(previous);
    try {
      for (let i = 0; i < pending.length; i += 10000) {
        const batch = pending.slice(i, i + 10000);
        await request('https://api.indexnow.org/indexnow', json({
          host: site.hostname, key: indexNowKey, keyLocation: new URL(`/${indexNowKey}.txt`, site).href,
          urlList: batch.map((item) => item.url),
        }));
        batch.forEach((item) => acknowledge(previous, item));
        await save();
      }
      console.log(`IndexNow: ${pending.length} notifications accepted.`);
    } catch (error) {
      failures.push(error);
    }
  }

  if (googleFile) {
    const previous = siteState.google ??= {};
    const pending = changes(previous);
    let accepted = 0;
    try {
      if (pending.length) {
        const token = await googleAccessToken();
        for (const item of pending.slice(0, 100)) {
          const options = json(item);
          options.headers.Authorization = `Bearer ${token}`;
          try {
            await request('https://indexing.googleapis.com/v3/urlNotifications:publish', options);
            acknowledge(previous, item);
            await save();
            accepted++;
          } catch (error) {
            failures.push(error);
            if ([401, 403, 429].includes(error.status)) break;
          }
        }
      }
      console.log(`Google: ${accepted} accepted, ${pending.length - accepted} pending.`);
    } catch (error) {
      failures.push(error);
    }
  }

  if (failures.length) throw new AggregateError(failures, 'Search notifications failed; pending notifications will retry.');
}

do {
  try {
    await sync();
  } catch (error) {
    console.error(error);
    if (!watch) process.exitCode = 1;
  }
  if (watch) await sleep(15 * 60 * 1000);
} while (watch);
