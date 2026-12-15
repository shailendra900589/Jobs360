import crypto from 'node:crypto';

export function sha256(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function normalizeLookupHash(value: string): string {
  return sha256(value.trim().toLowerCase());
}

export function hashJsonPayload(payload: unknown): string {
  const canonical = JSON.stringify(payload ?? {});
  return sha256(canonical);
}

export function hmacSha256(secret: string, data: string): string {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

export function safeCompareHex(a: string, b: string): boolean {
  try {
    const bufA = Buffer.from(a, 'hex');
    const bufB = Buffer.from(b, 'hex');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

export function maskIdentity(type: 'PHONE' | 'EMAIL' | 'SSO', value: string): string {
  if (type === 'PHONE') {
    const clean = value.trim();
    if (clean.length <= 6) return '***';
    return clean.slice(0, 4) + '****' + clean.slice(-2);
  }
  const parts = value.trim().split('@');
  if (parts.length !== 2) return '***';
  return `${parts[0].slice(0, 2)}***@${parts[1]}`;
}

export function encryptValueDemo(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64');
}

export function slugify(text: string): string {
  const base = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base || 'item'}-${suffix}`;
}

export function createSignedWalkinToken(bookingId: string, expiresAtEpochSec: number): string {
  const secret = process.env.WALKIN_HMAC_SECRET || 'dev-walkin-hmac-secret-change-in-production';
  const payload = `${bookingId}.${expiresAtEpochSec}`;
  const sig = hmacSha256(secret, payload).slice(0, 16).toUpperCase();
  return `KS-${bookingId.slice(0, 8).toUpperCase()}-${expiresAtEpochSec}-${sig}`;
}

export function verifySignedWalkinToken(
  token: string,
  expectedBookingId: string,
): { valid: boolean; reason?: string } {
  const parts = token.trim().split('-');
  if (parts.length !== 4 || parts[0] !== 'KS') {
    return { valid: false, reason: 'INVALID_TOKEN_FORMAT' };
  }
  const [, idPrefix, expStr, sig] = parts;
  if (idPrefix !== expectedBookingId.slice(0, 8).toUpperCase()) {
    return { valid: false, reason: 'BOOKING_MISMATCH' };
  }
  const expSec = Number(expStr);
  if (!Number.isFinite(expSec) || Date.now() / 1000 > expSec) {
    return { valid: false, reason: 'TOKEN_EXPIRED' };
  }
  const secret = process.env.WALKIN_HMAC_SECRET || 'dev-walkin-hmac-secret-change-in-production';
  const expectedSig = hmacSha256(secret, `${expectedBookingId}.${expSec}`).slice(0, 16).toUpperCase();
  if (sig !== expectedSig) {
    return { valid: false, reason: 'INVALID_SIGNATURE' };
  }
  return { valid: true };
}
