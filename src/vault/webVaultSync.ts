import { bytesToBase64 } from './crypto';
import { type EncryptedRecordRow, type VaultMetaRow } from './db';
import { CURRENT_VAULT_VERSION, EncryptedBackupSchema, type EncryptedBackup } from './schema';

const VAULT_DB_NAME = 'formsaathi_private_vault_v1';

async function openExistingVaultDbReadOnly(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return null;

  if (typeof indexedDB.databases === 'function') {
    const dbs = await indexedDB.databases();
    if (!dbs.some((db) => db.name === VAULT_DB_NAME)) {
      return null;
    }
  }

  return new Promise((resolve) => {
    const req = indexedDB.open(VAULT_DB_NAME);
    let abortedUpgrade = false;
    req.onupgradeneeded = () => {
      // Never initialize an empty vault DB on unrelated third-party sites
      abortedUpgrade = true;
      req.transaction?.abort();
    };
    req.onsuccess = () => {
      const db = req.result;
      if (abortedUpgrade || !db.objectStoreNames.contains('vaultMeta') || !db.objectStoreNames.contains('encryptedRecords')) {
        db.close();
        resolve(null);
        return;
      }
      resolve(db);
    };
    req.onerror = () => resolve(null);
  });
}

function idbGet<T>(store: IDBObjectStore, key: IDBValidKey): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'));
  });
}

function idbGetAll<T>(store: IDBObjectStore): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB getAll failed'));
  });
}

export async function checkOriginEncryptedVault(): Promise<{ exists: boolean; updatedAt?: string }> {
  const db = await openExistingVaultDbReadOnly();
  if (!db) return { exists: false };

  try {
    const tx = db.transaction(['vaultMeta', 'encryptedRecords'], 'readonly');
    const meta = await idbGet<VaultMetaRow>(tx.objectStore('vaultMeta'), 'primary');
    const records = await idbGetAll<EncryptedRecordRow>(tx.objectStore('encryptedRecords'));
    if (!meta || records.length === 0) return { exists: false };
    return { exists: true, updatedAt: meta.updatedAt };
  } catch {
    return { exists: false };
  } finally {
    db.close();
  }
}

export async function readOriginEncryptedVaultEnvelope(): Promise<EncryptedBackup> {
  const db = await openExistingVaultDbReadOnly();
  if (!db) {
    throw new Error('No FormSaathi website vault was found on this tab.');
  }

  try {
    const tx = db.transaction(['vaultMeta', 'encryptedRecords'], 'readonly');
    const meta = await idbGet<VaultMetaRow>(tx.objectStore('vaultMeta'), 'primary');
    const rows = await idbGetAll<EncryptedRecordRow>(tx.objectStore('encryptedRecords'));

    if (!meta || rows.length === 0) {
      throw new Error('No saved encrypted records found in this website tab.');
    }

    return EncryptedBackupSchema.parse({
      format: 'formsaathi-encrypted-backup',
      schemaVersion: meta.version ?? CURRENT_VAULT_VERSION,
      exportedAt: new Date().toISOString(),
      kdf: {
        algorithm: 'PBKDF2-HMAC-SHA-256',
        iterations: meta.iterations,
        saltB64: bytesToBase64(new Uint8Array(meta.salt)),
      },
      keyCheck: {
        ivB64: bytesToBase64(new Uint8Array(meta.keyCheckIv)),
        ciphertextB64: bytesToBase64(new Uint8Array(meta.keyCheckCiphertext)),
      },
      records: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        version: r.version,
        ivB64: bytesToBase64(new Uint8Array(r.iv)),
        ciphertextB64: bytesToBase64(new Uint8Array(r.ciphertext)),
        mime: r.mime,
      })),
    });
  } finally {
    db.close();
  }
}
