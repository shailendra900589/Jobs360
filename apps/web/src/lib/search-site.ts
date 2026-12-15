export function searchSiteUrl() {
  const configured = process.env.NEXT_PUBLIC_SITE_URL;
  try {
    const url = new URL(configured ?? '');
    return url.protocol === 'https:' && url.hostname.includes('.') &&
      !/(?:^|\.)(?:localhost|test|example|internal|invalid|local)$/.test(url.hostname) &&
      !/^\d+(?:\.\d+){3}$/.test(url.hostname) ? url.origin : null;
  } catch {
    return null;
  }
}

