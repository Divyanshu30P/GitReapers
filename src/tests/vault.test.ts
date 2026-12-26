import { beforeEach, describe, expect, it } from 'vitest';
import { createDemoBundle } from '../vault/demoFixtures';
import { vaultDb } from '../vault/db';
import { CURRENT_VAULT_VERSION, createEmptyProfile } from '../vault/schema';
import { vaultService } from '../vault/vaultService';

describe('Encrypted Local Vault (Web Crypto + Dexie)', () => {
  beforeEach(async () => {
    await vaultService.deletePrivateVault();
  });

  it('creates, locks, and unlocks an encrypted private vault across lock cycles', async () => {
    const initial = createEmptyProfile();
    initial.person.fullName = 'Priya Nair';
    initial.person.email = 'priya@example.org';

    // Use documented minimum 100k iterations in test for speed while testing real PBKDF2 + AES-GCM
    await vaultService.createPrivateVault('correct-horse-battery', initial, 100_000);
    expect(vaultService.isUnlocked()).toBe(true);
    expect(await vaultService.hasPrivateVault()).toBe(true);

    // Raw DB records must not contain plaintext personal values
    const rawRows = await vaultDb.encryptedRecords.toArray();
    expect(rawRows.length).toBeGreaterThanOrEqual(2);
    const serializedCipher = rawRows.map((r) => new TextDecoder().decode(r.ciphertext)).join('');
    expect(serializedCipher).not.toContain('Priya Nair');
    expect(serializedCipher).not.toContain('priya@example.org');

    vaultService.lock();
    expect(vaultService.isUnlocked()).toBe(false);

    // Wrong passphrase must fail safely
    await expect(vaultService.unlockPrivateVault('wrong-passphrase')).rejects.toThrow(/Incorrect passphrase/i);
    expect(vaultService.isUnlocked()).toBe(false);

    // Correct passphrase unlocks exact profile
    const unlocked = await vaultService.unlockPrivateVault('correct-horse-battery');
    expect(unlocked.profile.person.fullName).toBe('Priya Nair');
    expect(unlocked.profile.person.email).toBe('priya@example.org');
  });

  it('verifies AAD binding and exports/imports authenticated encrypted backups', async () => {
    const initial = createEmptyProfile();
    initial.person.fullName = 'Meera Deshmukh';
    await vaultService.createPrivateVault('vault-pass-1', initial, 100_000);

    const backup = await vaultService.exportEncryptedBackup();
    expect(backup.format).toBe('formsaathi-encrypted-backup');
    expect(backup.schemaVersion).toBe(CURRENT_VAULT_VERSION);

    // Tampered passphrase fails BEFORE touching existing DB
    await expect(vaultService.importEncryptedBackup(backup, 'bad-pass')).rejects.toThrow(/incorrect|tampered/i);

    // Tampered record AAD/ciphertext fails authentication
    const tampered = structuredClone(backup);
    tampered.records[0]!.id = 'swapped-id';
    await expect(vaultService.importEncryptedBackup(tampered, 'vault-pass-1')).rejects.toThrow();

    // Delete and restore from valid backup
    await vaultService.deletePrivateVault();
    expect(await vaultService.hasPrivateVault()).toBe(false);

    const restored = await vaultService.importEncryptedBackup(backup, 'vault-pass-1');
    expect(restored.profile.person.fullName).toBe('Meera Deshmukh');
    expect(await vaultService.hasPrivateVault()).toBe(true);
  });

  it('keeps demo bundle completely isolated from real vault records', async () => {
    const real = createEmptyProfile();
    real.person.fullName = 'Real Vault Owner';
    await vaultService.createPrivateVault('real-pass', real, 100_000);
    vaultService.lock();

    // Creating/discarding demo bundle in memory never overwrites IndexedDB real vault
    const demo = createDemoBundle();
    expect(demo.profile.person.fullName).toBe('Asha Rao');
    demo.profile.person.fullName = '';

    const unlocked = await vaultService.unlockPrivateVault('real-pass');
    expect(unlocked.profile.person.fullName).toBe('Real Vault Owner');
  });
});
