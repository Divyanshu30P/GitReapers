import { StrictMode, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/index.css';
import type { OutputDocumentMime } from '../../src/documents/constraints';
import { buildConceptCatalog } from '../../src/matching/concepts';
import { embeddingClient } from '../../src/matching/embeddingClient';
import { rankFields } from '../../src/matching/ranker';
import { planFills, prepareDocumentsForPlan, buildPlanItemForMatch, type FillPlan } from '../../src/planner/planner';
import type { ScanResult } from '../../src/scanner/types';
import { ProfileEditor } from '../../src/ui/ProfileEditor';
import { NewFieldsPanel } from '../../src/ui/NewFieldsPanel';
import {
  applyDiscoveredFieldsToProfile,
  applySavedDiscoveriesToPlan,
  autoDiscoverAndSaveToProfile,
  findMissingOrNewPlanItems,
  type DiscoveredFieldAddition,
} from '../../src/profile/fieldDiscovery';
import { createDemoBundle } from '../../src/vault/demoFixtures';
import { createEmptyProfile, type DocumentRecord, type LearnedRule, type Profile } from '../../src/vault/schema';
import { VaultAlreadyExistsError, vaultService, type VaultMode } from '../../src/vault/vaultService';

function ExtensionReviewPage() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const targetTabId = Number(params.get('tabId') ?? 0);
  const expectedOrigin = params.get('origin') ?? '';
  const hostname = useMemo(() => {
    try {
      return expectedOrigin ? new URL(expectedOrigin).hostname : 'unknown';
    } catch {
      return 'unknown';
    }
  }, [expectedOrigin]);

  const [mode, setMode] = useState<VaultMode>('locked');
  const [hasVault, setHasVault] = useState(false);
  const [activeView, setActiveView] = useState<'review' | 'profile'>('review');
  const [profile, setProfile] = useState<Profile>(createEmptyProfile);
  const [rules, setRules] = useState<LearnedRule[]>([]);
  const [demoBlobs, setDemoBlobs] = useState<Record<string, { bytes: Uint8Array; mime: string; name: string }>>({});

  const [unlockPassphrase, setUnlockPassphrase] = useState('');
  const [syncSourceTab, setSyncSourceTab] = useState<{ tabId: number; origin: string; hostname: string } | null>(null);
  const [syncPassphrase, setSyncPassphrase] = useState('');
  const [createPassphrase, setCreatePassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [backupFile, setBackupFile] = useState<File | null>(null);
  const [backupPassphrase, setBackupPassphrase] = useState('');

  const concepts = useMemo(() => buildConceptCatalog(profile), [profile]);
  const [hostConfirmed, setHostConfirmed] = useState(false);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [plan, setPlan] = useState<FillPlan | null>(null);
  const latestPlanRef = useRef<FillPlan | null>(null);
  const prepareSeqRef = useRef(0);
  const [busy, setBusy] = useState<'idle' | 'scanning' | 'applying'>('idle');

  useEffect(() => {
    latestPlanRef.current = plan;
  }, [plan]);
  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'rules-only'>('loading');
  const [modelError, setModelError] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('Unlock your extension vault, import a backup from the web app, create a vault, or try the demo profile.');
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  const detectWebVaultTab = async (): Promise<{ tabId: number; origin: string; hostname: string } | null> => {
    const candidates: Array<{ tabId: number; origin: string; hostname: string }> = [];
    if (targetTabId && expectedOrigin) {
      candidates.push({ tabId: targetTabId, origin: expectedOrigin, hostname });
    }
    try {
      const localTabs = await chrome.tabs.query({ url: ['http://localhost/*', 'http://127.0.0.1/*'] });
      for (const t of localTabs) {
        if (!t.id || !t.url) continue;
        try {
          const u = new URL(t.url);
          if (!candidates.some((c) => c.tabId === t.id)) {
            candidates.push({ tabId: t.id, origin: u.origin, hostname: u.hostname });
          }
        } catch {
          // Ignore invalid URL
        }
      }
    } catch {
      // tabs.query optional fallback
    }

    for (const c of candidates) {
      try {
        let res = (await chrome.tabs
          .sendMessage(c.tabId, { type: 'FORMSAATHI_CHECK_WEB_VAULT', expectedOrigin: c.origin })
          .catch(() => null)) as { ok?: boolean; exists?: boolean } | null;

        if (!res) {
          await chrome.scripting.executeScript({
            target: { tabId: c.tabId, allFrames: false },
            files: ['content.js'],
          });
          res = (await chrome.tabs.sendMessage(c.tabId, {
            type: 'FORMSAATHI_CHECK_WEB_VAULT',
            expectedOrigin: c.origin,
          })) as { ok?: boolean; exists?: boolean };
        }
        if (res?.ok && res.exists) {
          return c;
        }
      } catch {
        // Tab not accessible or no vault on this tab
      }
    }
    return null;
  };

  useEffect(() => {
    const unsub = embeddingClient.subscribeStatus((st, err) => {
      setModelStatus(st);
      setModelError(err);
    });
    void embeddingClient.warmup();
    void vaultService.hasPrivateVault().then(setHasVault);
    void detectWebVaultTab().then((found) => {
      setSyncSourceTab(found);
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetTabId, expectedOrigin]);

  const handleLoadDemo = () => {
    const bundle = createDemoBundle();
    setProfile(bundle.profile);
    setRules(bundle.rules);
    setDemoBlobs(bundle.blobs);
    setMode('demo');
    setActiveView('review');
    setStatus('Demo profile loaded in trusted extension memory.');
  };

  const handleUnlockExisting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockPassphrase) {
      setStatus('Enter your passphrase to unlock the saved extension vault.');
      return;
    }
    try {
      const unlocked = await vaultService.unlockPrivateVault(unlockPassphrase);
      setProfile(unlocked.profile);
      setRules(unlocked.rules);
      setMode('private');
      setUnlockPassphrase('');
      setActiveView('review');
      setStatus('Private extension vault unlocked.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Unlock failed');
    }
  };

  const handleCreateVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createPassphrase) {
      setStatus('Passphrase is required.');
      return;
    }
    if (createPassphrase !== confirmPassphrase) {
      setStatus('Passphrases do not match.');
      return;
    }
    try {
      let created;
      try {
        created = await vaultService.createPrivateVault(createPassphrase);
      } catch (err) {
        if (err instanceof VaultAlreadyExistsError && err.code === 'SAME_PASSPHRASE_EXISTS') {
          setUnlockPassphrase(createPassphrase);
          setCreatePassphrase('');
          setConfirmPassphrase('');
          setHasVault(true);
          setStatus(
            'A vault with this passphrase already exists — your saved details were NOT deleted. Click Unlock in section 2 above to open it.',
          );
          return;
        }
        if (err instanceof VaultAlreadyExistsError && err.code === 'DIFFERENT_VAULT_EXISTS') {
          const confirmed = window.confirm(
            'An encrypted vault already exists in this extension. Export an encrypted backup first if you want to keep it.\n\nPermanently delete the previous vault and create a new one with this passphrase?',
          );
          if (!confirmed) {
            setStatus('Vault creation cancelled. Your existing extension vault was kept safe.');
            return;
          }
          created = await vaultService.createPrivateVault(createPassphrase, undefined, undefined, {
            allowOverwriteExisting: true,
          });
        } else {
          throw err;
        }
      }
      setProfile(created.profile);
      setRules(created.rules);
      setHasVault(true);
      setMode('private');
      setCreatePassphrase('');
      setConfirmPassphrase('');
      setActiveView('profile');
      setStatus('Created private encrypted vault in extension storage. Fill your profile and click Save Profile.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Vault creation failed');
    }
  };

  const handleBackupFileSelected = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setBackupFile(file);
    if (file) {
      setStatus(`Selected "${file.name}". Enter the backup passphrase and click Unlock & Import Backup.`);
    }
  };

  const handleImportAndUnlockBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!backupFile) {
      setStatus('Choose your encrypted backup .json file first.');
      return;
    }
    if (!backupPassphrase) {
      setStatus('Enter the passphrase for your encrypted backup file.');
      return;
    }
    try {
      const raw = JSON.parse(await backupFile.text()) as unknown;
      const imported = await vaultService.importEncryptedBackup(raw, backupPassphrase);
      setProfile(imported.profile);
      setRules(imported.rules);
      setHasVault(true);
      setMode('private');
      setBackupFile(null);
      setBackupPassphrase('');
      setActiveView('review');
      setStatus('Encrypted backup verified, unlocked, and saved to extension storage.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Backup import failed');
    }
  };

  const handleSyncFromWebTab = async (e: React.FormEvent) => {
    e.preventDefault();
    const source = syncSourceTab ?? (await detectWebVaultTab());
    if (!source) {
      setStatus(
        'Could not find an open FormSaathi website tab (localhost) with a saved vault. Keep the main FormSaathi tab open or use Import Encrypted Backup (.json) below.',
      );
      return;
    }
    setSyncSourceTab(source);
    if (!syncPassphrase) {
      setStatus('Enter your website vault passphrase to sync & unlock it here.');
      return;
    }
    try {
      let res = (await chrome.tabs
        .sendMessage(source.tabId, {
          type: 'FORMSAATHI_FETCH_ENCRYPTED_BACKUP',
          expectedOrigin: source.origin,
        })
        .catch(() => null)) as { ok?: boolean; backup?: unknown; error?: string } | null;

      if (!res) {
        await chrome.scripting.executeScript({
          target: { tabId: source.tabId, allFrames: false },
          files: ['content.js'],
        });
        res = (await chrome.tabs.sendMessage(source.tabId, {
          type: 'FORMSAATHI_FETCH_ENCRYPTED_BACKUP',
          expectedOrigin: source.origin,
        })) as { ok?: boolean; backup?: unknown; error?: string };
      }

      if (!res?.ok || !res.backup) {
        setStatus(res?.error ?? 'Could not read saved FormSaathi vault from the website tab.');
        return;
      }
      const imported = await vaultService.importEncryptedBackup(res.backup, syncPassphrase);
      setProfile(imported.profile);
      setRules(imported.rules);
      setHasVault(true);
      setMode('private');
      setSyncPassphrase('');
      setActiveView('review');
      setStatus(`Synced encrypted vault from ${source.origin} and unlocked it inside the extension.`);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Website vault sync failed');
    }
  };

  const handleSaveProfile = async (next: Profile) => {
    if (mode === 'private') {
      const saved = await vaultService.savePrivateProfile(next);
      setProfile(saved);
    } else {
      setProfile(next);
    }
    setStatus(mode === 'private' ? 'Profile encrypted and saved to extension IndexedDB.' : 'Demo profile updated.');
  };

  const handleUploadDocument = async (kind: DocumentRecord['kind'], file: File) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const blobId = `${kind}-${Date.now()}`;
    if (mode === 'private') {
      await vaultService.storePrivateBlob(blobId, bytes, file.type || 'application/octet-stream');
    } else {
      setDemoBlobs((prev) => ({
        ...prev,
        [blobId]: { bytes, mime: file.type || 'application/octet-stream', name: file.name },
      }));
    }
    const nextDoc: DocumentRecord = {
      id: `doc-${Date.now()}`,
      kind,
      label: file.name,
      blobId,
      mime: file.type || 'application/octet-stream',
      originalName: file.name,
      byteSize: bytes.length,
      createdAt: new Date().toISOString(),
    };
    await handleSaveProfile({
      ...profile,
      documents: [...profile.documents.filter((d) => d.kind !== kind), nextDoc],
    });
  };

  const handleScanTab = async () => {
    if (!targetTabId) {
      setStatus('No active tab ID found. Close this tab, switch to your form tab, and click the FormSaathi extension icon again.');
      return;
    }
    setBusy('scanning');
    setStatus(`Scanning ${hostname}...`);
    try {
      let response: { ok: boolean; scanResult?: ScanResult; error?: string } | undefined;
      try {
        response = (await chrome.tabs.sendMessage(targetTabId, {
          type: 'FORMSAATHI_SCAN',
          expectedOrigin,
        })) as { ok: boolean; scanResult?: ScanResult; error?: string };
      } catch (sendErr) {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: targetTabId, allFrames: false },
            files: ['content.js'],
          });
          response = (await chrome.tabs.sendMessage(targetTabId, {
            type: 'FORMSAATHI_SCAN',
            expectedOrigin,
          })) as { ok: boolean; scanResult?: ScanResult; error?: string };
        } catch (injectErr) {
          const msg = injectErr instanceof Error ? injectErr.message : String(sendErr);
          setStatus(
            `Cannot access tab ${hostname} (${msg}). Switch back to the ${hostname} tab and click the FormSaathi extension icon again to grant activeTab access.`,
          );
          return;
        }
      }

      if (!response?.ok || !response.scanResult) {
        setStatus(response?.error ?? `Failed to scan ${hostname}.`);
        return;
      }

      setScanResult(response.scanResult);
      const concepts = buildConceptCatalog(profile);
      const matches = await rankFields(response.scanResult.eligible, concepts, rules, {
        scopeOrigin: expectedOrigin,
      });
      const rawPlan = planFills(matches, profile);
      const discoverTargets = rawPlan.items
        .filter((i) => !i.skipped && !i.isFile && (!i.conceptPath || !i.rawValue.trim()))
        .map((i) => ({ ephemeralId: i.ephemeralId, fingerprint: i.fingerprint }));
      const liveMap = new Map<string, string>();
      if (discoverTargets.length > 0) {
        try {
          const capRes = (await chrome.tabs.sendMessage(targetTabId, {
            type: 'FORMSAATHI_CAPTURE_TYPED',
            expectedOrigin,
            targets: discoverTargets,
          })) as { ok: boolean; captured?: Array<{ ephemeralId: string; value: string }> };
          if (capRes?.ok && capRes.captured) {
            for (const c of capRes.captured) liveMap.set(c.ephemeralId, c.value);
          }
        } catch {
          // Ignore optional live capture failure
        }
      }

      const autoSaved = autoDiscoverAndSaveToProfile(profile, rawPlan, liveMap);
      let effectivePlan = rawPlan;
      if (autoSaved.addedKeysCount > 0 || autoSaved.updatedValuesCount > 0) {
        if (mode === 'private') {
          const saved = await vaultService.savePrivateProfile(autoSaved.nextProfile);
          setProfile(saved);
        } else {
          setProfile(autoSaved.nextProfile);
        }
        effectivePlan = autoSaved.nextPlan;
      }

      const prepared = await prepareDocumentsForPlan(effectivePlan, async (blobId) => {
        if (mode === 'demo') return demoBlobs[blobId] ?? null;
        return vaultService.readPrivateBlob(blobId);
      });
      setPlan(prepared);

      const unsupportedNote =
        response.scanResult.unsupported.length > 0
          ? ` · ${response.scanResult.unsupported.length} unsupported/cross-origin frame(s)`
          : '';
      const blockedNote =
        response.scanResult.blocked.length > 0 ? ` · ${response.scanResult.blocked.length} blocked` : '';
      const autoSavedNote =
        autoSaved.savedLabels.length > 0
          ? ` · Auto-saved to Profile: ${autoSaved.savedLabels.join(', ')}`
          : '';
      setStatus(
        `Scanned ${response.scanResult.eligible.length} eligible fields on ${hostname}${blockedNote}${unsupportedNote}${autoSavedNote}.`,
      );
    } catch (err) {
      setStatus(`Scan failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy('idle');
    }
  };

  const handleCaptureTypedFromTab = async (targets: Array<{ ephemeralId: string; fingerprint: string }>) => {
    if (!targetTabId) return [];
    const res = (await chrome.tabs.sendMessage(targetTabId, {
      type: 'FORMSAATHI_CAPTURE_TYPED',
      expectedOrigin,
      targets,
    })) as { ok: boolean; captured?: Array<{ ephemeralId: string; value: string }>; error?: string };
    if (!res?.ok) {
      throw new Error(res?.error ?? 'Could not capture typed fields from tab.');
    }
    return res.captured ?? [];
  };

  const handleSaveDiscoveredToExtensionProfile = async (additions: DiscoveredFieldAddition[]) => {
    const { nextProfile, savedMappings } = applyDiscoveredFieldsToProfile(profile, additions);
    await handleSaveProfile(nextProfile);
    const basePlan = latestPlanRef.current ?? plan;
    if (basePlan && savedMappings.length > 0) {
      const updated = applySavedDiscoveriesToPlan(basePlan, nextProfile, savedMappings);
      const prepared = await prepareDocumentsForPlan(updated, async (blobId) => {
        if (mode === 'demo') return demoBlobs[blobId] ?? null;
        return vaultService.readPrivateBlob(blobId);
      });
      latestPlanRef.current = prepared;
      setPlan(prepared);
    }
    setStatus(
      `Saved ${additions.length} discovered field(s) to Profile (${mode === 'private' ? 'encrypted in extension IndexedDB' : 'demo memory'}). Future sites will recognize them automatically.`,
    );
  };

  const handleApplyToTab = async () => {
    if (!plan || !hostConfirmed || !targetTabId) return;
    setBusy('applying');
    try {
      const items = plan.items
        .filter((i) => i.approved && !i.skipped && !i.validationError)
        .map((i) => ({
          ephemeralId: i.ephemeralId,
          fingerprint: i.fingerprint,
          value: i.formattedValue,
          isFile: i.isFile,
          filePayload:
            i.isFile && i.preparedDocument?.outputData
              ? {
                  name: i.preparedDocument.outputName,
                  mime: i.preparedDocument.outputMime,
                  bytes: Array.from(i.preparedDocument.outputData),
                }
              : undefined,
        }));

      if (items.length === 0) {
        setStatus('No approved fields selected to fill.');
        return;
      }

      const res = (await chrome.tabs.sendMessage(targetTabId, {
        type: 'FORMSAATHI_APPLY',
        expectedOrigin,
        items,
      })) as { ok: boolean; results?: Array<{ ok: boolean; error?: string }>; error?: string };

      if (!res?.ok) {
        setStatus(res?.error ?? 'Apply failed');
        return;
      }
      const okCount = (res.results ?? []).filter((r) => r.ok).length;
      const failMsgs = (res.results ?? []).filter((r) => !r.ok && r.error).map((r) => r.error);
      setStatus(
        `Verified ${okCount}/${items.length} field writes on ${hostname}.${failMsgs.length ? ` Notes: ${failMsgs.join('; ')}` : ' Review the tab and submit manually.'}`,
      );
    } catch (err) {
      setStatus(`Fill failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy('idle');
    }
  };

  return (
    <div className="min-h-screen bg-[#EAEAEA] text-[#23333A]">
      <header className="border-b border-[#C0D6DF] bg-white">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-6 py-3">
          <div className="flex items-center gap-2.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#DD6E42]" aria-hidden="true" />
            <h1 className="text-lg font-bold tracking-tight text-[#23333A]">FormSaathi Trusted Extension Review</h1>
            <span
              title={modelError ?? undefined}
              className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${
                modelStatus === 'ready'
                  ? 'bg-[#ECFDF5] text-[#065F46] ring-1 ring-inset ring-[#A7F3D0]'
                  : modelStatus === 'loading'
                    ? 'bg-[#E8DAB2] text-[#23333A]'
                    : 'bg-[#EAEAEA] text-[#4F6D7A] ring-1 ring-inset ring-[#C0D6DF]'
              }`}
            >
              {modelStatus === 'ready' ? 'Local AI ready' : modelStatus === 'loading' ? 'Loading model' : 'Rules only'}
            </span>
          </div>
          {mode !== 'locked' && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setActiveView('review')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeView === 'review' ? 'bg-[#4F6D7A] text-white' : 'border border-[#C0D6DF] text-[#4F6D7A] hover:border-[#4F6D7A] hover:text-[#23333A]'
                }`}
              >
                Scan & Fill ({hostname})
              </button>
              <button
                type="button"
                onClick={() => setActiveView('profile')}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeView === 'profile' ? 'bg-[#4F6D7A] text-white' : 'border border-[#C0D6DF] text-[#4F6D7A] hover:border-[#4F6D7A] hover:text-[#23333A]'
                }`}
              >
                Edit Profile
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-4 p-6">
        <p className="rounded-md border border-[#E8DAB2] bg-[#E8DAB2]/70 p-3 text-xs text-[#23333A]">
          Destination host: <strong>{hostname}</strong> (<span className="font-mono">{expectedOrigin || 'no tab'}</span>). Values are released only to this top-level origin after explicit approval.
        </p>
        <div className="rounded-md border border-[#C0D6DF] bg-white p-3 text-xs font-medium text-[#23333A] shadow-xs">{status}</div>

        {mode === 'locked' ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* 1. Demo Profile */}
            <div className="space-y-3 rounded-lg border border-[#C0D6DF] bg-white p-4 shadow-xs">
              <h2 className="text-sm font-bold text-[#23333A]">1. Try Fictional Demo Profile</h2>
              <p className="text-xs leading-relaxed text-[#4F6D7A]">
                Loads sample profile (Asha Rao: DOB, Gender, Roll No, Registration No, Education, Documents) in memory.
              </p>
              <button type="button" onClick={handleLoadDemo} className="rounded-md bg-[#DD6E42] px-4 py-2 text-xs font-semibold text-white hover:bg-[#C95C31]">
                Try fictional profile (Asha Rao)
              </button>
            </div>

            {/* 2. Unlock Existing Extension Vault */}
            <div className="space-y-3 rounded-lg border border-[#4F6D7A] bg-[#4F6D7A] p-4 text-white shadow-xs">
              <h2 className="text-sm font-bold text-white">2. Unlock Saved Extension Vault</h2>
              {hasVault ? (
                <form onSubmit={(e) => void handleUnlockExisting(e)} className="space-y-2.5">
                  <p className="text-xs text-[#E8DAB2]">An encrypted vault is saved in this extension.</p>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={unlockPassphrase}
                      onChange={(e) => setUnlockPassphrase(e.target.value)}
                      placeholder="Enter vault passphrase"
                      className="flex-1 rounded-md border border-[#C0D6DF] bg-white px-3 py-2 text-xs text-[#23333A]"
                    />
                    <button type="submit" className="rounded-md bg-[#E8DAB2] px-4 py-2 text-xs font-semibold text-[#23333A] hover:bg-white">
                      Unlock
                    </button>
                  </div>
                </form>
              ) : syncSourceTab ? (
                <form onSubmit={(e) => void handleSyncFromWebTab(e)} className="space-y-2.5">
                  <p className="text-xs text-[#E8DAB2]">
                    Found your encrypted FormSaathi website vault on <strong>{syncSourceTab.origin}</strong>! Enter its passphrase to sync &amp; unlock it in the extension in 1 click:
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={syncPassphrase}
                      onChange={(e) => setSyncPassphrase(e.target.value)}
                      placeholder="Website vault passphrase"
                      className="flex-1 rounded-md border border-[#C0D6DF] bg-white px-3 py-2 text-xs text-[#23333A]"
                    />
                    <button type="submit" className="rounded-md bg-[#E8DAB2] px-4 py-2 text-xs font-semibold text-[#23333A] hover:bg-white">
                      Sync &amp; Unlock
                    </button>
                  </div>
                </form>
              ) : (
                <div className="space-y-2 text-xs leading-relaxed text-[#EAEAEA]">
                  <p>
                    No vault is saved inside this extension yet, and no open FormSaathi website tab on <code className="text-[#E8DAB2]">localhost</code> with a vault was found.
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        void detectWebVaultTab().then((found) => {
                          setSyncSourceTab(found);
                          setStatus(
                            found
                              ? `Found FormSaathi website vault on ${found.origin}. Enter your passphrase in section 2 to sync.`
                              : 'Still no open FormSaathi localhost tab with a vault found. Keep localhost open or use Import Encrypted Backup (.json) below.',
                          );
                        });
                      }}
                      className="rounded-md bg-[#E8DAB2] px-3 py-1.5 text-xs font-semibold text-[#23333A] hover:bg-white"
                    >
                      Re-scan open localhost tabs
                    </button>
                  </div>
                  <p className="text-[#E8DAB2]">
                    Or on the website → Profile → <strong>Export encrypted backup</strong>, then import that <code className="text-white">.json</code> file in card <strong>3</strong> below.
                  </p>
                </div>
              )}
            </div>

            {/* 3. Import Web Vault Backup */}
            <form onSubmit={(e) => void handleImportAndUnlockBackup(e)} className="space-y-3 rounded-lg border border-[#C0D6DF] bg-white p-4 shadow-xs">
              <h2 className="text-sm font-bold text-[#23333A]">3. Import Encrypted Backup (.json)</h2>
              <p className="text-xs leading-relaxed text-[#4F6D7A]">
                In the FormSaathi web app → Profile → <strong className="text-[#23333A]">Export encrypted backup</strong>, then unlock it here with your passphrase.
              </p>
              <input ref={backupInputRef} type="file" accept=".json,application/json" onChange={handleBackupFileSelected} className="hidden" />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => backupInputRef.current?.click()}
                  className="rounded-md border border-[#C0D6DF] bg-[#C0D6DF]/40 px-3 py-1.5 text-xs font-semibold text-[#23333A] hover:bg-[#E8DAB2]/65"
                >
                  {backupFile ? `File: ${backupFile.name}` : 'Choose backup .json'}
                </button>
                <input
                  type="password"
                  value={backupPassphrase}
                  onChange={(e) => setBackupPassphrase(e.target.value)}
                  placeholder="Backup passphrase"
                  className="flex-1 rounded-md border border-[#C0D6DF] px-3 py-1.5 text-xs text-[#23333A]"
                />
                <button type="submit" className="rounded-md bg-[#DD6E42] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#C95C31]">
                  Unlock & Import
                </button>
              </div>
            </form>

            {/* 4. Create New Vault in Extension */}
            <form onSubmit={(e) => void handleCreateVault(e)} className="space-y-3 rounded-lg border border-[#C0D6DF] bg-white p-4 shadow-xs">
              <h2 className="text-sm font-bold text-[#23333A]">4. Create New Private Vault Here</h2>
              <p className="text-xs leading-relaxed text-[#4F6D7A]">Creates a new AES-256-GCM encrypted profile stored inside this extension.</p>
              <div className="flex flex-wrap gap-2">
                <input
                  type="password"
                  value={createPassphrase}
                  onChange={(e) => setCreatePassphrase(e.target.value)}
                  placeholder="New passphrase"
                  className="flex-1 rounded-md border border-[#C0D6DF] px-3 py-1.5 text-xs text-[#23333A]"
                />
                <input
                  type="password"
                  value={confirmPassphrase}
                  onChange={(e) => setConfirmPassphrase(e.target.value)}
                  placeholder="Confirm"
                  className="flex-1 rounded-md border border-[#C0D6DF] px-3 py-1.5 text-xs text-[#23333A]"
                />
                <button type="submit" className="rounded-md bg-[#4F6D7A] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#3F5965]">
                  Create Vault
                </button>
              </div>
            </form>
          </div>
        ) : activeView === 'profile' ? (
          <ProfileEditor
            mode={mode}
            profile={profile}
            onSaveProfile={handleSaveProfile}
            onUploadDocument={handleUploadDocument}
            onLockVault={() => {
              vaultService.lock();
              setMode('locked');
            }}
            onExportBackup={async () => {
              const backup = await vaultService.exportEncryptedBackup();
              const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
              const url = vaultService.registerObjectUrl(URL.createObjectURL(blob));
              const a = document.createElement('a');
              a.href = url;
              a.download = `formsaathi-extension-backup-${new Date().toISOString().slice(0, 10)}.json`;
              a.click();
              setTimeout(() => vaultService.revokeObjectUrl(url), 5000);
            }}
            onImportBackup={async (file, pass) => {
              const raw = JSON.parse(await file.text()) as unknown;
              const imported = await vaultService.importEncryptedBackup(raw, pass);
              setProfile(imported.profile);
              setRules(imported.rules);
            }}
            onDeleteVault={async () => {
              await vaultService.deletePrivateVault();
              setHasVault(false);
              setMode('locked');
            }}
          />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[#C0D6DF] bg-white p-3 shadow-xs">
              <button
                type="button"
                disabled={busy !== 'idle'}
                onClick={() => void handleScanTab()}
                className="rounded-md bg-[#DD6E42] px-4 py-2 text-xs font-semibold text-white hover:bg-[#C95C31] disabled:opacity-60"
              >
                {busy === 'scanning' ? `Scanning ${hostname}...` : `Scan active tab (${hostname})`}
              </button>
              <label className="flex items-center gap-1.5 text-xs font-medium text-[#23333A]">
                <input type="checkbox" checked={hostConfirmed} onChange={(e) => setHostConfirmed(e.target.checked)} className="accent-[#DD6E42]" />
                I approve releasing selected fields to {hostname}
              </label>
              <button
                type="button"
                disabled={busy !== 'idle' || !plan || !hostConfirmed}
                onClick={() => void handleApplyToTab()}
                className="rounded-md bg-[#4F6D7A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3F5965] disabled:bg-[#C0D6DF] disabled:text-[#4F6D7A]"
              >
                {busy === 'applying' ? 'Filling...' : 'Fill approved fields'}
              </button>
            </div>

            {plan && findMissingOrNewPlanItems(plan).length > 0 && (
              <NewFieldsPanel
                discoverable={findMissingOrNewPlanItems(plan)}
                onCaptureTypedValues={handleCaptureTypedFromTab}
                onSaveDiscoveredFields={handleSaveDiscoveredToExtensionProfile}
              />
            )}

            {plan && (
              <ul className="space-y-2">
                {plan.items.map((item) => (
                  <li key={item.ephemeralId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#C0D6DF] border-l-[3px] border-l-[#DD6E42] bg-white p-3 text-xs shadow-xs">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-[#23333A]">{item.descriptor.primaryLabel}</div>
                      <div className="text-[#4F6D7A]">
                        <span className="font-mono font-semibold text-[#23333A]">{item.conceptPath || 'Unmapped'}</span> · {item.maskedPreview}
                        {item.conversionNote ? ` · ${item.conversionNote}` : ''}
                        {item.validationError ? ` · ${item.validationError}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`Map fact for ${item.descriptor.primaryLabel}`}
                        value={item.conceptPath}
                        onChange={(e) => {
                          const basePlan = latestPlanRef.current ?? plan;
                          const chosenPath = e.target.value;
                          const chosenConcept = concepts.find((c) => c.path === chosenPath);
                          const nextItems = basePlan.items.map((x) => {
                            if (x.ephemeralId !== item.ephemeralId) return x;
                            const updatedMatch = {
                              ...x.match,
                              best: chosenConcept
                                ? {
                                    concept: chosenConcept,
                                    score: 1,
                                    cosineScore: 0,
                                    tokenOverlap: 1,
                                    contextScore: 1,
                                    method: 'exact-alias' as const,
                                    reason: `User selected "${chosenConcept.label}"`,
                                  }
                                : null,
                            };
                            return buildPlanItemForMatch(
                              updatedMatch,
                              profile,
                              chosenPath,
                              Boolean(chosenPath),
                              x.preferredOutputMime,
                            );
                          });
                          const nextPlan = { ...basePlan, items: nextItems };
                          latestPlanRef.current = nextPlan;
                          setPlan(nextPlan);
                          const seq = ++prepareSeqRef.current;
                          void prepareDocumentsForPlan(nextPlan, async (blobId) => {
                            if (mode === 'demo') return demoBlobs[blobId] ?? null;
                            return vaultService.readPrivateBlob(blobId);
                          }).then((prepared) => {
                            if (seq === prepareSeqRef.current) {
                              latestPlanRef.current = prepared;
                              setPlan(prepared);
                            }
                          });
                        }}
                        className="max-w-[160px] rounded border border-[#C0D6DF] bg-white px-1.5 py-1 text-[11px] text-[#23333A]"
                      >
                        <option value="">Choose fact…</option>
                        {concepts
                          .filter((c) => (item.isFile ? c.dataType === 'file' : c.dataType !== 'file'))
                          .map((c) => (
                            <option key={c.path} value={c.path}>
                              {c.label}
                            </option>
                          ))}
                      </select>
                      {item.isFile && (
                        <select
                          aria-label={`Target format for ${item.descriptor.primaryLabel}`}
                          value={item.preferredOutputMime ?? 'auto'}
                          onChange={(e) => {
                            const basePlan = latestPlanRef.current ?? plan;
                            const fmt = e.target.value as 'auto' | OutputDocumentMime;
                            const nextItems = basePlan.items.map((x) =>
                              x.ephemeralId === item.ephemeralId
                                ? buildPlanItemForMatch(
                                    x.match,
                                    profile,
                                    x.conceptPath || undefined,
                                    x.approved,
                                    fmt,
                                  )
                                : x,
                            );
                            const nextPlan = { ...basePlan, items: nextItems };
                            latestPlanRef.current = nextPlan;
                            setPlan(nextPlan);
                            const seq = ++prepareSeqRef.current;
                            void prepareDocumentsForPlan(nextPlan, async (blobId) => {
                              if (mode === 'demo') return demoBlobs[blobId] ?? null;
                              return vaultService.readPrivateBlob(blobId);
                            }).then((prepared) => {
                              if (seq === prepareSeqRef.current) {
                                latestPlanRef.current = prepared;
                                setPlan(prepared);
                              }
                            });
                          }}
                          className="rounded border border-[#C0D6DF] bg-white px-1.5 py-1 text-[11px] font-medium text-[#23333A]"
                        >
                          <option value="auto">Format: Auto</option>
                          <option value="image/png">PNG</option>
                          <option value="image/jpeg">JPEG</option>
                          <option value="application/pdf">PDF</option>
                        </select>
                      )}
                      <label className="flex items-center gap-1 font-medium text-[#23333A]">
                        <input
                          type="checkbox"
                          checked={item.approved}
                          disabled={Boolean(item.validationError) || !item.conceptPath}
                          onChange={(e) =>
                            setPlan({
                              ...plan,
                              items: plan.items.map((x) => (x.ephemeralId === item.ephemeralId ? { ...x, approved: e.target.checked } : x)),
                            })
                          }
                          className="accent-[#DD6E42]"
                        />
                        Approve
                      </label>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {scanResult && (scanResult.blocked.length > 0 || scanResult.skipped.length > 0 || scanResult.unsupported.length > 0) && (
              <div className="space-y-1 rounded-md border border-[#C0D6DF] bg-white p-3 text-xs text-[#4F6D7A]">
                {scanResult.blocked.length > 0 && (
                  <div>
                    <strong className="text-[#23333A]">Blocked (security/consent):</strong>{' '}
                    {scanResult.blocked.map((b) => `${b.primaryLabel} (${b.blockedReason})`).join('; ')}
                  </div>
                )}
                {scanResult.skipped.length > 0 && (
                  <div>
                    <strong className="text-[#23333A]">Skipped (disabled/read-only/hidden):</strong>{' '}
                    {scanResult.skipped.map((s) => `${s.primaryLabel} (${s.skippedReason})`).join('; ')}
                  </div>
                )}
                {scanResult.unsupported.length > 0 && (
                  <div>
                    <strong className="text-[#23333A]">Unsupported/Manual controls:</strong>{' '}
                    {scanResult.unsupported.map((u) => `${u.primaryLabel} (${u.unsupportedReason})`).join('; ')}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ExtensionReviewPage />
  </StrictMode>,
);
