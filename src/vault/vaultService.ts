import {
  DEFAULT_PBKDF2_ITERATIONS,
  SALT_BYTES,
  base64ToBytes,
  bytesToBase64,
  decryptBytes,
  decryptJson,
  deriveVaultKey,
  encryptBytes,
  encryptJson,
  randomBytes,
} from './crypto';
import { vaultDb, type EncryptedRecordRow, type VaultMetaRow } from './db';
import {
  CURRENT_VAULT_VERSION,
  EncryptedBackupSchema,
  LearnedRuleSchema,
  ProfileSchema,
  createEmptyProfile,
  type EncryptedBackup,
  type LearnedRule,
  type Profile,
} from './schema';
import { z } from 'zod';

const KEY_CHECK_RECORD_ID = 'vault-key-check';
const PROFILE_RECORD_ID = 'primary-profile';
const RULES_RECORD_ID = 'learned-rules';

export type VaultMode = 'locked' | 'demo' | 'private';

export class VaultAlreadyExistsError extends Error {
  readonly code: 'SAME_PASSPHRASE_EXISTS' | 'DIFFERENT_VAULT_EXISTS';

  constructor(code: 'SAME_PASSPHRASE_EXISTS' | 'DIFFERENT_VAULT_EXISTS', message: string) {
    super(message);
    this.name = 'VaultAlreadyExistsError';
    this.code = code;
  }
}

export interface UnlockedVaultState {
  mode: VaultMode;
  profile: Profile;
  rules: LearnedRule[];
  demoBlobs: Record<string, { bytes: Uint8Array; mime: string; name: string }>;
}

const RulesArraySchema = z.array(LearnedRuleSchema);

class VaultService {
  private activeKey: CryptoKey | null = null;
  private activeIterations = DEFAULT_PBKDF2_ITERATIONS;
  private activeSalt: Uint8Array | null = null;
  private activeKeyCheck: { iv: Uint8Array; ciphertext: Uint8Array } | null = null;
  private trackedObjectUrls = new Set<string>();
  private inactivityTimer: ReturnType<typeof setTimeout> | null = null;
  private inactivityMs = 15 * 60 * 1000;
  private onLockListeners = new Set<() => void>();

  registerObjectUrl(url: string): string {
    this.trackedObjectUrls.add(url);
    return url;
  }

  revokeObjectUrl(url: string): void {
    if (this.trackedObjectUrls.has(url)) {
      URL.revokeObjectURL(url);
      this.trackedObjectUrls.delete(url);
    }
  }

  revokeAllObjectUrls(): void {
    for (const url of this.trackedObjectUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore in non-browser environments
      }
    }
    this.trackedObjectUrls.clear();
  }

  onLock(listener: () => void): () => void {
    this.onLockListeners.add(listener);
    return () => this.onLockListeners.delete(listener);
  }

  setInactivityTimeoutMs(ms: number): void {
    this.inactivityMs = Math.max(1000, ms);
    if (this.activeKey) {
      this.touchActivity();
    }
  }

  touchActivity(): void {
    if (!this.activeKey) return;
    if (this.inactivityTimer) {
      clearTimeout(this.inactivityTimer);
    }
    this.inactivityTimer = setTimeout(() => {
      this.lock();
    }, this.inactivityMs);
  }

  isUnlocked(): boolean {
    return this.activeKey !== null;
  }

  lock(): void {
    this.activeKey = null;
    this.activeSalt = null;
    this.activeKeyCheck = null;
    if (this.inactivityTimer) {
      clearTimeout(this.inactivityTimer);
      this.inactivityTimer = null;
    }
    this.revokeAllObjectUrls();
    for (const listener of this.onLockListeners) {
      listener();
    }
  }

  async hasPrivateVault(): Promise<boolean> {
    const meta = await vaultDb.vaultMeta.get('primary');
    return Boolean(meta);
  }

  private async verifyMetaKey(meta: VaultMetaRow, key: CryptoKey): Promise<boolean> {
    try {
      const check = await decryptJson<{ magic: string }>(
        key,
        meta.keyCheckIv,
        meta.keyCheckCiphertext,
        KEY_CHECK_RECORD_ID,
        meta.version,
      );
      return check.magic === 'formsaathi-vault-ok';
    } catch {
      return false;
    }
  }

  async createPrivateVault(
    passphrase: string,
    initialProfile?: Profile,
    iterations: number = DEFAULT_PBKDF2_ITERATIONS,
    options?: { allowOverwriteExisting?: boolean },
  ): Promise<{ profile: Profile; rules: LearnedRule[] }> {
    const existingMeta = await vaultDb.vaultMeta.get('primary');
    if (existingMeta) {
      const candidateKey = await deriveVaultKey(passphrase, existingMeta.salt, existingMeta.iterations);
      const matchesSame = await this.verifyMetaKey(existingMeta, candidateKey);
      if (matchesSame) {
        throw new VaultAlreadyExistsError(
          'SAME_PASSPHRASE_EXISTS',
          'A private vault with this passphrase already exists. Your saved profile was NOT deleted — unlock it instead.',
        );
      }
      if (!options?.allowOverwriteExisting) {
        throw new VaultAlreadyExistsError(
          'DIFFERENT_VAULT_EXISTS',
          'An encrypted private vault already exists in this browser. Replacing it will delete the previous vault.',
        );
      }
    }

    const profile = ProfileSchema.parse(initialProfile ?? createEmptyProfile());
    const rules: LearnedRule[] = [];

    const salt = randomBytes(SALT_BYTES);
    const key = await deriveVaultKey(passphrase, salt, iterations);
    const keyCheck = await encryptJson(
      key,
      { magic: 'formsaathi-vault-ok', version: CURRENT_VAULT_VERSION },
      KEY_CHECK_RECORD_ID,
      CURRENT_VAULT_VERSION,
    );

    const encProfile = await encryptJson(key, profile, PROFILE_RECORD_ID, CURRENT_VAULT_VERSION);
    const encRules = await encryptJson(key, rules, RULES_RECORD_ID, CURRENT_VAULT_VERSION);
    const now = new Date().toISOString();

    await vaultDb.transaction('rw', vaultDb.vaultMeta, vaultDb.encryptedRecords, async () => {
      await vaultDb.vaultMeta.clear();
      await vaultDb.encryptedRecords.clear();
      await vaultDb.vaultMeta.put({
        id: 'primary',
        version: CURRENT_VAULT_VERSION,
        salt,
        iterations,
        keyCheckIv: keyCheck.iv,
        keyCheckCiphertext: keyCheck.ciphertext,
        updatedAt: now,
      });
      await vaultDb.encryptedRecords.bulkPut([
        {
          id: PROFILE_RECORD_ID,
          kind: 'profile',
          version: CURRENT_VAULT_VERSION,
          iv: encProfile.iv,
          ciphertext: encProfile.ciphertext,
          updatedAt: now,
        },
        {
          id: RULES_RECORD_ID,
          kind: 'rules',
          version: CURRENT_VAULT_VERSION,
          iv: encRules.iv,
          ciphertext: encRules.ciphertext,
          updatedAt: now,
        },
      ]);
    });

    this.activeKey = key;
    this.activeSalt = salt;
    this.activeIterations = iterations;
    this.activeKeyCheck = keyCheck;
    this.touchActivity();
    return { profile, rules };
  }

  async unlockPrivateVault(passphrase: string): Promise<{ profile: Profile; rules: LearnedRule[] }> {
    const meta = await vaultDb.vaultMeta.get('primary');
    if (!meta) {
      throw new Error(
        'No private vault exists in this origin yet. Create one here or import/sync your encrypted backup.',
      );
    }

    const key = await deriveVaultKey(passphrase, meta.salt, meta.iterations);
    const verified = await this.verifyMetaKey(meta, key);
    if (!verified) {
      throw new Error('Incorrect passphrase or corrupted vault.');
    }

    const profileRow = await vaultDb.encryptedRecords.get(PROFILE_RECORD_ID);
    const rulesRow = await vaultDb.encryptedRecords.get(RULES_RECORD_ID);

    const rawProfile = profileRow
      ? await decryptJson<unknown>(key, profileRow.iv, profileRow.ciphertext, PROFILE_RECORD_ID, profileRow.version)
      : createEmptyProfile();
    const profile = ProfileSchema.parse(rawProfile);

    const rawRules = rulesRow
      ? await decryptJson<unknown>(key, rulesRow.iv, rulesRow.ciphertext, RULES_RECORD_ID, rulesRow.version)
      : [];
    const rules = RulesArraySchema.parse(rawRules);

    this.activeKey = key;
    this.activeSalt = meta.salt;
    this.activeIterations = meta.iterations;
    this.activeKeyCheck = { iv: meta.keyCheckIv, ciphertext: meta.keyCheckCiphertext };
    this.touchActivity();

    return { profile, rules };
  }

  async savePrivateProfile(profile: Profile): Promise<Profile> {
    if (!this.activeKey) {
      throw new Error('Vault is locked.');
    }
    const validated = ProfileSchema.parse(profile);
    const enc = await encryptJson(this.activeKey, validated, PROFILE_RECORD_ID, CURRENT_VAULT_VERSION);
    await vaultDb.encryptedRecords.put({
      id: PROFILE_RECORD_ID,
      kind: 'profile',
      version: CURRENT_VAULT_VERSION,
      iv: enc.iv,
      ciphertext: enc.ciphertext,
      updatedAt: new Date().toISOString(),
    });
    this.touchActivity();
    return validated;
  }

  async savePrivateRules(rules: LearnedRule[]): Promise<LearnedRule[]> {
    if (!this.activeKey) {
      throw new Error('Vault is locked.');
    }
    const validated = RulesArraySchema.parse(rules);
    const enc = await encryptJson(this.activeKey, validated, RULES_RECORD_ID, CURRENT_VAULT_VERSION);
    await vaultDb.encryptedRecords.put({
      id: RULES_RECORD_ID,
      kind: 'rules',
      version: CURRENT_VAULT_VERSION,
      iv: enc.iv,
      ciphertext: enc.ciphertext,
      updatedAt: new Date().toISOString(),
    });
    this.touchActivity();
    return validated;
  }

  async storePrivateBlob(blobId: string, bytes: Uint8Array, mime: string): Promise<void> {
    if (!this.activeKey) {
      throw new Error('Vault is locked.');
    }
    const recordId = `blob:${blobId}`;
    const enc = await encryptBytes(this.activeKey, bytes, recordId, CURRENT_VAULT_VERSION);
    await vaultDb.encryptedRecords.put({
      id: recordId,
      kind: 'blob',
      version: CURRENT_VAULT_VERSION,
      iv: enc.iv,
      ciphertext: enc.ciphertext,
      mime,
      updatedAt: new Date().toISOString(),
    });
    this.touchActivity();
  }

  async readPrivateBlob(blobId: string): Promise<{ bytes: Uint8Array; mime: string } | null> {
    if (!this.activeKey) {
      throw new Error('Vault is locked.');
    }
    const recordId = `blob:${blobId}`;
    const row = await vaultDb.encryptedRecords.get(recordId);
    if (!row) return null;
    const bytes = await decryptBytes(this.activeKey, row.iv, row.ciphertext, recordId, row.version);
    this.touchActivity();
    return { bytes, mime: row.mime ?? 'application/octet-stream' };
  }

  async exportEncryptedBackup(): Promise<EncryptedBackup> {
    if (!this.activeKey || !this.activeSalt || !this.activeKeyCheck) {
      throw new Error('Unlock the private vault before exporting an encrypted backup.');
    }
    const rows = await vaultDb.encryptedRecords.toArray();
    if (rows.length === 0) {
      throw new Error('No encrypted records found to export.');
    }
    this.touchActivity();
    return {
      format: 'formsaathi-encrypted-backup',
      schemaVersion: CURRENT_VAULT_VERSION,
      exportedAt: new Date().toISOString(),
      kdf: {
        algorithm: 'PBKDF2-HMAC-SHA-256',
        iterations: this.activeIterations,
        saltB64: bytesToBase64(this.activeSalt),
      },
      keyCheck: {
        ivB64: bytesToBase64(this.activeKeyCheck.iv),
        ciphertextB64: bytesToBase64(this.activeKeyCheck.ciphertext),
      },
      records: rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        version: r.version,
        ivB64: bytesToBase64(r.iv),
        ciphertextB64: bytesToBase64(r.ciphertext),
        mime: r.mime,
      })),
    };
  }

  /**
   * Validates backup schema and authenticates every encrypted record against the passphrase
   * BEFORE mutating or replacing anything in IndexedDB.
   */
  async importEncryptedBackup(
    rawBackup: unknown,
    passphrase: string,
  ): Promise<{ profile: Profile; rules: LearnedRule[] }> {
    const backup = EncryptedBackupSchema.parse(rawBackup);
    const salt = base64ToBytes(backup.kdf.saltB64);
    const key = await deriveVaultKey(passphrase, salt, backup.kdf.iterations);

    const keyCheckIv = base64ToBytes(backup.keyCheck.ivB64);
    const keyCheckCipher = base64ToBytes(backup.keyCheck.ciphertextB64);

    try {
      const check = await decryptJson<{ magic: string }>(
        key,
        keyCheckIv,
        keyCheckCipher,
        KEY_CHECK_RECORD_ID,
        backup.schemaVersion,
      );
      if (check.magic !== 'formsaathi-vault-ok') {
        throw new Error('Invalid backup key check.');
      }
    } catch {
      throw new Error('Backup passphrase is incorrect or backup file was tampered with.');
    }

    let decryptedProfile: Profile = createEmptyProfile();
    let decryptedRules: LearnedRule[] = [];
    const verifiedRows: EncryptedRecordRow[] = [];
    const now = new Date().toISOString();

    for (const rec of backup.records) {
      const iv = base64ToBytes(rec.ivB64);
      const ciphertext = base64ToBytes(rec.ciphertextB64);
      const plaintext = await decryptBytes(key, iv, ciphertext, rec.id, rec.version);
      if (rec.id === PROFILE_RECORD_ID) {
        const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as unknown;
        decryptedProfile = ProfileSchema.parse(parsed);
      } else if (rec.id === RULES_RECORD_ID) {
        const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as unknown;
        decryptedRules = RulesArraySchema.parse(parsed);
      }
      verifiedRows.push({
        id: rec.id,
        kind: rec.kind,
        version: rec.version,
        iv,
        ciphertext,
        mime: rec.mime,
        updatedAt: now,
      });
    }

    const metaRow: VaultMetaRow = {
      id: 'primary',
      version: backup.schemaVersion,
      salt,
      iterations: backup.kdf.iterations,
      keyCheckIv,
      keyCheckCiphertext: keyCheckCipher,
      updatedAt: now,
    };

    await vaultDb.transaction('rw', vaultDb.vaultMeta, vaultDb.encryptedRecords, async () => {
      await vaultDb.vaultMeta.clear();
      await vaultDb.encryptedRecords.clear();
      await vaultDb.vaultMeta.put(metaRow);
      await vaultDb.encryptedRecords.bulkPut(verifiedRows);
    });

    this.activeKey = key;
    this.activeSalt = salt;
    this.activeIterations = backup.kdf.iterations;
    this.activeKeyCheck = { iv: keyCheckIv, ciphertext: keyCheckCipher };
    this.touchActivity();

    return { profile: decryptedProfile, rules: decryptedRules };
  }

  async deletePrivateVault(): Promise<void> {
    this.lock();
    await vaultDb.transaction('rw', vaultDb.vaultMeta, vaultDb.encryptedRecords, async () => {
      await vaultDb.vaultMeta.clear();
      await vaultDb.encryptedRecords.clear();
    });
  }
}

export const vaultService = new VaultService();
