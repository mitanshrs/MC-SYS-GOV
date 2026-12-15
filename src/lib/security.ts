const encoder = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return bytesToHex(new Uint8Array(digest));
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Generates a salted SHA-256 hash ("s256:<salt>:<hash>") so passwords, PINs,
 * and admin lock passcodes are never stored or readable in plaintext.
 */
export async function hashSecret(plain: string): Promise<string> {
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);
  const salt = bytesToHex(saltBytes);
  const hash = await sha256Hex(`${salt}:${plain}`);
  return `s256:${salt}:${hash}`;
}

export async function verifySecret(plain: string, storedHash?: string): Promise<boolean> {
  if (!storedHash || !storedHash.startsWith('s256:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const computed = await sha256Hex(`${salt}:${plain}`);
  return constantTimeEquals(computed, expectedHex);
}

export const UPI_PROVIDERS = [
  { handle: '@mcbank', label: 'Civic Bank Official (@mcbank)' },
  { handle: '@civicpay', label: 'CivicPay Federal (@civicpay)' },
  { handle: '@emrpay', label: 'Emerald Pay (@emrpay)' },
  { handle: '@fedupi', label: 'Federal UPI (@fedupi)' },
  { handle: '@chunkpay', label: 'Marcus Chunk Pay (@chunkpay)' },
  { handle: '@briani', label: 'Briani Express (@briani)' },
] as const;

export function sanitizeUpiName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 28);
}

export function formatUpiId(name: string, providerHandle: string): string {
  const cleanName = sanitizeUpiName(name);
  const cleanProv = providerHandle.startsWith('@')
    ? providerHandle.toLowerCase()
    : `@${providerHandle.toLowerCase()}`;
  return cleanName ? `${cleanName}${cleanProv}` : '';
}
