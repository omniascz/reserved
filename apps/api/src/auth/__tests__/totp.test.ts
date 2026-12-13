import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, generateTotpSecret, totpAt, verifyTotp } from '../totp.js';

// Testovací vektory RFC 6238, příloha B (SHA1, klíč "12345678901234567890").
const KEY = Buffer.from('12345678901234567890', 'ascii');

describe('TOTP (RFC 6238)', () => {
  it('odpovídá oficiálním vektorům (8 číslic)', () => {
    expect(totpAt(KEY, 59, 8)).toBe('94287082');
    expect(totpAt(KEY, 1111111109, 8)).toBe('07081804');
    expect(totpAt(KEY, 1234567890, 8)).toBe('89005924');
    expect(totpAt(KEY, 20000000000, 8)).toBe('65353130');
  });

  it('base32 tam a zpět', () => {
    expect(base32Encode(KEY)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ').equals(KEY)).toBe(true);
    expect(base32Decode(generateTotpSecret())).toHaveLength(20);
  });

  it('ověří aktuální kód i ±30 s, jinak ne', () => {
    const secret = base32Encode(KEY);
    const now = 1_765_000_000_000;
    const code = totpAt(KEY, now / 1000);
    expect(verifyTotp(secret, code, now)).toBe(true);
    expect(verifyTotp(secret, code, now + 30_000)).toBe(true);
    expect(verifyTotp(secret, code, now + 90_000)).toBe(false);
    expect(verifyTotp(secret, '12345', now)).toBe(false);
    expect(verifyTotp(secret, 'abcdef', now)).toBe(false);
  });
});
