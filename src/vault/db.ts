import Dexie, { type Table } from 'dexie';

export interface VaultMetaRow {
  id: 'primary';
  version: number;
  salt: Uint8Array;
  iterations: number;
  keyCheckIv: Uint8Array;
  keyCheckCiphertext: Uint8Array;
  updatedAt: string;
}

export interface EncryptedRecordRow {
  id: string;
  kind: 'profile' | 'rules' | 'blob';
  version: number;
  iv: Uint8Array;
  ciphertext: Uint8Array;
  mime?: string;
  updatedAt: string;
}

class FormSaathiVaultDB extends Dexie {
  vaultMeta!: Table<VaultMetaRow, 'primary'>;
  encryptedRecords!: Table<EncryptedRecordRow, string>;

  constructor() {
    super('formsaathi_private_vault_v1');
    this.version(1).stores({
      vaultMeta: 'id',
      encryptedRecords: 'id, kind, updatedAt',
    });
  }
}

export const vaultDb = new FormSaathiVaultDB();
