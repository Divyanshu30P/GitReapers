/**
 * Local-only Web Crypto utilities for FormSaathi Vault.
 *
 * - Key derivation: PBKDF2-HMAC-SHA-256 with a per-vault 128-bit random salt and
 *   documented work factor (DEFAULT_PBKDF2_ITERATIONS = 310,000), producing a
 *   non-extractable AES-256-GCM CryptoKey held strictly in memory.
 * - Authenticated Encryption: AES-256-GCM with a fresh random 96-bit (12-byte) IV
 *   per encryption and Additional Authenticated Data (AAD) binding `${recordId}:v${version}`
 *   to prevent ciphertext swapping across record IDs or schema versions.
 */

export const DEFAULT_PBKDF2_ITERATIONS = 310_000;
export const SALT_BYTES = 16;
export const IV_BYTES = 12;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function randomBytes(length: number): Uint8Array {
  const buf = new Uint8Array(length);
  crypto.getRandomValues(buf);
  return buf;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function deriveVaultKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number = DEFAULT_PBKDF2_ITERATIONS,
): Promise<CryptoKey> {
  if (!passphrase || passphrase.length < 1) {
    throw new Error('Passphrase is required.');
  }
  if (iterations < 100_000) {
    throw new Error('PBKDF2 work factor must be at least 100,000 iterations.');
  }

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false, // nonextractable key
    ['encrypt', 'decrypt'],
  );
}

export function buildRecordAad(recordId: string, version: number): Uint8Array {
  return encoder.encode(`formsaathi:${recordId}:v${version}`);
}

export async function encryptBytes(
  key: CryptoKey,
  plaintext: Uint8Array,
  recordId: string,
  version: number,
): Promise<{ iv: Uint8Array; ciphertext: Uint8Array }> {
  const iv = randomBytes(IV_BYTES);
  const aad = buildRecordAad(recordId, version);
  const encrypted = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(aad),
      tagLength: 128,
    },
    key,
    toArrayBuffer(plaintext),
  );
  return {
    iv,
    ciphertext: new Uint8Array(encrypted),
  };
}

export async function decryptBytes(
  key: CryptoKey,
  iv: Uint8Array,
  ciphertext: Uint8Array,
  recordId: string,
  version: number,
): Promise<Uint8Array> {
  const aad = buildRecordAad(recordId, version);
  const decrypted = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(aad),
      tagLength: 128,
    },
    key,
    toArrayBuffer(ciphertext),
  );
  return new Uint8Array(decrypted);
}

export async function encryptJson(
  key: CryptoKey,
  value: unknown,
  recordId: string,
  version: number,
): Promise<{ iv: Uint8Array; ciphertext: Uint8Array }> {
  const jsonBytes = encoder.encode(JSON.stringify(value));
  return encryptBytes(key, jsonBytes, recordId, version);
}

export async function decryptJson<T>(
  key: CryptoKey,
  iv: Uint8Array,
  ciphertext: Uint8Array,
  recordId: string,
  version: number,
): Promise<T> {
  const bytes = await decryptBytes(key, iv, ciphertext, recordId, version);
  return JSON.parse(decoder.decode(bytes)) as T;
}
