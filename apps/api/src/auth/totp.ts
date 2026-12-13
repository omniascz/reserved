// TOTP (RFC 6238, HMAC-SHA1, 30 s, 6 číslic) pro dvoufázové přihlášení do administrace.
// Kompatibilní s Google Authenticator, Microsoft Authenticator, 1Password…

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ABC[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ABC[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  const clean = s.replace(/[\s=]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = ABC.indexOf(ch);
    if (i < 0) throw new Error('Neplatný base32 znak.');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** 160bitový tajný klíč v base32 (doporučená délka pro SHA1). */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function totpAt(secret: Buffer, unixSeconds: number, digits = 6, step = 30): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(unixSeconds / step)));
  const h = createHmac('sha1', secret).update(counter).digest();
  const off = h[h.length - 1]! & 15;
  const bin = (h.readUInt32BE(off) & 0x7fffffff) % 10 ** digits;
  return String(bin).padStart(digits, '0');
}

/** Ověří kód; toleruje ±1 krok (30 s) kvůli posunu hodin telefonu. */
export function verifyTotp(secretB32: string, code: string, nowMs = Date.now()): boolean {
  const c = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return false;
  const key = base32Decode(secretB32);
  const t = Math.floor(nowMs / 1000);
  return [-30, 0, 30].some((d) => timingSafeEqual(Buffer.from(totpAt(key, t + d)), Buffer.from(c)));
}

export function otpauthUrl(secretB32: string, account: string, issuer: string): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
