import { BookOpen, KeyRound, Lock, ShieldCheck, Sparkles, User } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PracticeFixtureId } from './fixtures/forms';
import { buildConceptCatalog } from './matching/concepts';
import { embeddingClient } from './matching/embeddingClient';
import { normalizeLabelText } from './matching/normalize';
import { rankFields } from './matching/ranker';
import type { ModelStatus } from './matching/types';
import {
  applyApprovedPlan,
  buildPlanItemForMatch,
  computeMetricsSummary,
  planFills,
  prepareDocumentsForPlan,
  undoLastBatch,
  type ApplyReport,
  type FillPlan,
  type PlannedActionItem,
  type UndoSnapshotEntry,
} from './planner/planner';
import { observeFormMutations, type DomObserverController } from './scanner/changeObserver';
import { DomTargetRegistry, scanDom } from './scanner/domScanner';
import type { ScanResult } from './scanner/types';
import { FloatingSummary } from './ui/FloatingSummary';
import { FormLab } from './ui/FormLab';
import { MappingsAndPrivacy } from './ui/MappingsAndPrivacy';
import { ProfileEditor } from './ui/ProfileEditor';
import { ReviewPanel } from './ui/ReviewPanel';
import { createDemoBundle } from './vault/demoFixtures';
import { createEmptyProfile, type DocumentRecord, type LearnedRule, type Profile } from './vault/schema';
import { vaultService, type VaultMode } from './vault/vaultService';

type WorkspaceTab = 'form-lab' | 'profile' | 'mappings';

export function App() {
  const [mode, setMode] = useState<VaultMode>('locked');
  const [hasExistingVault, setHasExistingVault] = useState<boolean>(false);
  const [authDialogMode, setAuthDialogMode] = useState<'none' | 'create' | 'unlock'>('none');
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [profile, setProfile] = useState<Profile>(createEmptyProfile);
  const [rules, setRules] = useState<LearnedRule[]>([]);
  const [demoBlobs, setDemoBlobs] = useState<Record<string, { bytes: Uint8Array; mime: string; name: string }>>({});

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('form-lab');
  const [activeFixture, setActiveFixture] = useState<PracticeFixtureId>('scholarship');
  const [modelStatus, setModelStatus] = useState<ModelStatus>('loading');
  const [modelError, setModelError] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [plan, setPlan] = useState<FillPlan | null>(null);
  const [scanStartedAt, setScanStartedAt] = useState<number | null>(null);
  const [lastApplyReport, setLastApplyReport] = useState<ApplyReport | null>(null);
  const [undoSnapshot, setUndoSnapshot] = useState<UndoSnapshotEntry[]>([]);

  const formRootRef = useRef<HTMLDivElement | null>(null);
  const registryRef = useRef<DomTargetRegistry>(new DomTargetRegistry());
  const observerRef = useRef<DomObserverController | null>(null);

  const concepts = useMemo(() => buildConceptCatalog(profile), [profile]);

  // Check if a private vault exists + subscribe to lock & model status
  useEffect(() => {
    void vaultService.hasPrivateVault().then(setHasExistingVault);
    const unsubLock = vaultService.onLock(() => {
      setMode('locked');
      setProfile(createEmptyProfile());
      setRules([]);
      setScanResult(null);
      setPlan(null);
      setUndoSnapshot([]);
      setLastApplyReport(null);
      setLiveAnnouncement('Vault locked and temporary previews cleared.');
    });
    const unsubModel = embeddingClient.subscribeStatus((st, err) => {
      setModelStatus(st);
      setModelError(err);
    });
    void embeddingClient.warmup();

    return () => {
      unsubLock();
      unsubModel();
    };
  }, []);

  // Touch inactivity timer on user interaction while unlocked in private mode
  useEffect(() => {
    if (mode !== 'private') return;
    const bump = () => vaultService.touchActivity();
    window.addEventListener('pointerdown', bump);
    window.addEventListener('keydown', bump);
    return () => {
      window.removeEventListener('pointerdown', bump);
      window.removeEventListener('keydown', bump);
    };
  }, [mode]);

  const readBlobForMode = useCallback(
    async (blobId: string) => {
      if (mode === 'demo') {
        return demoBlobs[blobId] ?? null;
      }
      if (mode === 'private') {
        return vaultService.readPrivateBlob(blobId);
      }
      return null;
    },
    [mode, demoBlobs],
  );

  const runScan = useCallback(
    async (preserveOverrides: boolean = false) => {
      const root = formRootRef.current;
      if (!root || mode === 'locked') return;

      const start = scanStartedAt ?? Date.now();
      if (!scanStartedAt) setScanStartedAt(start);

      const scanned = scanDom(root, registryRef.current, { ignoreSelector: '[data-formsaathi-ui]' });
      setScanResult(scanned);

      const scopeOrigin = `practice:${activeFixture}`;
      const matches = await rankFields(scanned.eligible, concepts, rules, { scopeOrigin });

      // Preserve user overrides & approvals only when fingerprint still matches
      const prevOverrides: Record<string, { path?: string; approved?: boolean; skipped?: boolean }> = {};
      if (preserveOverrides && plan) {
        for (const item of plan.items) {
          prevOverrides[item.fingerprint] = {
            path: item.conceptPath,
            approved: item.approved,
            skipped: item.skipped,
          };
        }
      }

      const rawPlan = planFills(matches, profile, prevOverrides);
      const preparedPlan = await prepareDocumentsForPlan(rawPlan, readBlobForMode);
      setPlan(preparedPlan);
      setLiveAnnouncement(
        `Scanned ${scanned.eligible.length} eligible fields (${scanned.blocked.length} blocked, ${scanned.unsupported.length} unsupported).`,
      );
    },
    [mode, scanStartedAt, activeFixture, concepts, rules, plan, profile, readBlobForMode],
  );

  // Observe dynamic DOM changes (e.g. conditional fields) while Form Lab is visible
  useEffect(() => {
    const root = formRootRef.current;
    if (!root || mode === 'locked' || activeTab !== 'form-lab') return;

    const controller = observeFormMutations(root, () => {
      if (plan) {
        void runScan(true);
      }
    });
    observerRef.current = controller;
    return () => {
      controller.disconnect();
      observerRef.current = null;
    };
  }, [mode, activeTab, plan, runScan]);

  const handleTryFictionalProfile = () => {
    const bundle = createDemoBundle();
    setProfile(bundle.profile);
    setDemoBlobs(bundle.blobs);
    setRules(bundle.rules);
    setMode('demo');
    setAuthDialogMode('none');
    setActiveTab('form-lab');
    setScanResult(null);
    setPlan(null);
    setScanStartedAt(null);
    setLiveAnnouncement('Loaded fictional demo profile Asha Rao in memory.');
  };

  const handleCreateOrUnlockSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!passphrase) {
      setAuthError('Passphrase is required.');
      return;
    }
    if (authDialogMode === 'create' && passphrase !== confirmPassphrase) {
      setAuthError('Passphrases do not match.');
      return;
    }

    setAuthBusy(true);
    try {
      if (authDialogMode === 'create') {
        const created = await vaultService.createPrivateVault(passphrase);
        setProfile(created.profile);
        setRules(created.rules);
        setHasExistingVault(true);
        setActiveTab('profile');
      } else {
        const unlocked = await vaultService.unlockPrivateVault(passphrase);
        setProfile(unlocked.profile);
        setRules(unlocked.rules);
        setActiveTab('form-lab');
      }
      setMode('private');
      setPassphrase('');
      setConfirmPassphrase('');
      setAuthDialogMode('none');
      setScanResult(null);
      setPlan(null);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Vault authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSaveProfile = async (next: Profile) => {
    if (mode === 'private') {
      const saved = await vaultService.savePrivateProfile(next);
      setProfile(saved);
    } else {
      setProfile(next);
    }
    setLiveAnnouncement('Profile saved.');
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

    const nextProfile: Profile = {
      ...profile,
      documents: [...profile.documents.filter((d) => d.kind !== kind), nextDoc],
    };
    await handleSaveProfile(nextProfile);
  };

  const handleSaveRules = async (nextRules: LearnedRule[]) => {
    if (mode === 'private') {
      const saved = await vaultService.savePrivateRules(nextRules);
      setRules(saved);
    } else {
      setRules(nextRules);
    }
  };

  const handleRememberMapping = async (item: PlannedActionItem, relationNote?: string) => {
    if (!item.conceptPath) return;
    const rule: LearnedRule = {
      id: `rule-${Date.now()}`,
      scopeOrigin: `practice:${activeFixture}`,
      section: item.descriptor.sectionHeading || item.descriptor.fieldsetLegend,
      subject: item.descriptor.inferredSubjectHint,
      normalizedLabel: normalizeLabelText(item.descriptor.primaryLabel),
      controlType: item.descriptor.controlKind,
      repeatIndex: item.descriptor.repeatIndex,
      targetPath: item.conceptPath,
      relationNote,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const filtered = rules.filter(
      (r) =>
        !(
          r.scopeOrigin === rule.scopeOrigin &&
          r.normalizedLabel === rule.normalizedLabel &&
          r.section === rule.section &&
          r.controlType === rule.controlType &&
          r.repeatIndex === rule.repeatIndex
        ),
    );
    await handleSaveRules([...filtered, rule]);
    setLiveAnnouncement(`Remembered mapping for "${item.descriptor.primaryLabel}".`);
  };

  const handleChangeMapping = (ephemeralId: string, conceptPath: string) => {
    if (!plan) return;
    const chosenConcept = concepts.find((c) => c.path === conceptPath);
    const updatedItems = plan.items.map((item) => {
      if (item.ephemeralId !== ephemeralId) return item;
      const updatedMatch = {
        ...item.match,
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
        band: 'review' as const,
        reason: chosenConcept ? `Manually mapped to "${chosenConcept.label}"` : 'Cleared mapping',
      };
      const next = buildPlanItemForMatch(updatedMatch, profile, conceptPath, Boolean(conceptPath));
      if (!conceptPath) next.skipped = false;
      return next;
    });
    const nextPlan = { ...plan, items: updatedItems };
    void prepareDocumentsForPlan(nextPlan, readBlobForMode).then(setPlan);
  };

  const handleAddQuickFact = async (ephemeralId: string, label: string, value: string) => {
    const key = normalizeLabelText(label).replace(/\s+/g, '_') || `fact_${Date.now()}`;
    const nextProfile: Profile = {
      ...profile,
      customFacts: [
        ...profile.customFacts.filter((f) => f.key !== key),
        {
          id: `cf-${Date.now()}`,
          label,
          key,
          value,
          dataType: 'text',
          subject: 'applicant',
          aliases: [label.toLowerCase()],
        },
      ],
    };
    await handleSaveProfile(nextProfile);
    // Immediately map the field to the newly added custom fact
    if (plan) {
      const updatedItems = plan.items.map((item) => {
        if (item.ephemeralId !== ephemeralId) return item;
        const syntheticConcept = buildConceptCatalog(nextProfile).find((c) => c.path === `customFacts.${key}`);
        const updatedMatch = {
          ...item.match,
          best: syntheticConcept
            ? {
                concept: syntheticConcept,
                score: 1,
                cosineScore: 0,
                tokenOverlap: 1,
                contextScore: 1,
                method: 'exact-alias' as const,
                reason: `Mapped to newly added fact "${label}"`,
              }
            : null,
          band: 'high' as const,
          reason: `Mapped to newly added fact "${label}"`,
        };
        return buildPlanItemForMatch(updatedMatch, nextProfile, `customFacts.${key}`, true);
      });
      setPlan({ ...plan, items: updatedItems });
    }
  };

  const handleFillApproved = () => {
    if (!plan) return;
    const report = applyApprovedPlan(plan, registryRef.current, observerRef.current ?? undefined);
    setPlan({ ...plan });
    setLastApplyReport(report);
    if (report.undoSnapshot.length > 0) {
      setUndoSnapshot(report.undoSnapshot);
    }
    setLiveAnnouncement(
      `Applied ${report.appliedCount} fields (${report.verifiedNonFileCount} non-file, ${report.verifiedFileCount} files).`,
    );
  };

  const handleUndo = () => {
    if (undoSnapshot.length === 0) return;
    const res = undoLastBatch(undoSnapshot, registryRef.current, observerRef.current ?? undefined);
    setUndoSnapshot([]);
    setLastApplyReport(null);
    void runScan(false);
    setLiveAnnouncement(`Undid ${res.restoredCount} unchanged fields (${res.skippedModifiedCount} modified fields preserved).`);
  };

  const handleJumpToField = (ephemeralId: string) => {
    const entry = registryRef.current.get(ephemeralId);
    if (!entry) return;
    entry.element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    entry.element.focus();
  };

  const elapsedSeconds = scanStartedAt ? Math.max(0, (Date.now() - scanStartedAt) / 1000) : 0;
  const metrics = computeMetricsSummary(
    plan,
    scanResult?.skipped.length ?? 0,
    scanResult?.unsupported.length ?? 0,
    elapsedSeconds,
  );
  const issueIds = (plan?.items ?? [])
    .filter((i) => !i.skipped && (i.statusColor === 'red' || i.statusColor === 'amber'))
    .map((i) => i.ephemeralId);

  // Locked Landing Screen
  if (mode === 'locked') {
    return (
      <main className="min-h-screen bg-[#FAF8F5] px-4 py-12 text-[#14212B]">
        <div className="mx-auto max-w-3xl space-y-8">
          <header className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#DFD9CF] bg-white px-3 py-1 text-xs font-medium text-[#0F766E]">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              Independent Prototype · 100% Local & Encrypted · Zero Government Affiliation
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-[#14212B]">FormSaathi</h1>
            <p className="text-base text-[#51616E]">
              Save your details once in a local encrypted vault. On unfamiliar forms, FormSaathi runs a local multilingual embedding model to propose mappings, explains uncertainty, prepares compliant documents, and fills only what you approve.
            </p>
          </header>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col justify-between rounded-xl border border-[#DFD9CF] bg-white p-6 shadow-sm">
              <div>
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#F0FDFA] text-[#0F766E]">
                  <Sparkles className="h-5 w-5" aria-hidden="true" />
                </div>
                <h2 className="mt-4 text-lg font-semibold">Try fictional profile</h2>
                <p className="mt-1.5 text-sm text-[#51616E]">
                  Explore Scholarship, Internship, Exam Registration, and HTML Import Lab using the fictional Asha Rao profile & synthetic attachments. Keeps any real vault completely untouched.
                </p>
              </div>
              <button
                type="button"
                onClick={handleTryFictionalProfile}
                className="mt-6 w-full rounded-lg bg-[#0F766E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0D5E58]"
              >
                Try fictional profile
              </button>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-[#DFD9CF] bg-white p-6 shadow-sm">
              <div>
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-[#F5F3EE] text-[#14212B]">
                  <KeyRound className="h-5 w-5" aria-hidden="true" />
                </div>
                <h2 className="mt-4 text-lg font-semibold">
                  {hasExistingVault ? 'Unlock private profile' : 'Create private profile'}
                </h2>
                <p className="mt-1.5 text-sm text-[#51616E]">
                  Encrypted locally with Web Crypto AES-256-GCM and a PBKDF2-derived nonextractable key. Your passphrase never leaves your device.
                </p>
              </div>
              <div className="mt-6 flex flex-col gap-2">
                {hasExistingVault ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthError(null);
                        setAuthDialogMode('unlock');
                      }}
                      className="w-full rounded-lg border border-[#0F766E] bg-white px-4 py-2.5 text-sm font-semibold text-[#0F766E] hover:bg-[#F0FDFA]"
                    >
                      Unlock private profile
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthError(null);
                        setAuthDialogMode('create');
                      }}
                      className="text-xs text-[#51616E] hover:underline"
                    >
                      Or create a fresh private vault
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError(null);
                      setAuthDialogMode('create');
                    }}
                    className="w-full rounded-lg border border-[#14212B] bg-[#14212B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#233544]"
                  >
                    Create private profile
                  </button>
                )}
              </div>
            </div>
          </div>

          {authDialogMode !== 'none' && (
            <form
              onSubmit={(e) => void handleCreateOrUnlockSubmit(e)}
              className="rounded-xl border border-[#0F766E] bg-white p-6 shadow-sm space-y-4"
            >
              <h3 className="text-base font-semibold">
                {authDialogMode === 'create' ? 'Set Passphrase for New Private Vault' : 'Unlock Your Private Vault'}
              </h3>
              <p className="text-xs text-[#51616E]">
                Warning: If you forget your passphrase, your encrypted data cannot be recovered. Clearing browser site data also removes IndexedDB storage.
              </p>
              {authError && (
                <div role="alert" className="rounded-lg bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
                  {authError}
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="vault-pass" className="block text-xs font-medium text-[#51616E]">
                    Passphrase
                  </label>
                  <input
                    id="vault-pass"
                    type="password"
                    autoFocus
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#DFD9CF] px-3 py-2 text-sm"
                  />
                </div>
                {authDialogMode === 'create' && (
                  <div>
                    <label htmlFor="vault-pass-confirm" className="block text-xs font-medium text-[#51616E]">
                      Confirm Passphrase
                    </label>
                    <input
                      id="vault-pass-confirm"
                      type="password"
                      value={confirmPassphrase}
                      onChange={(e) => setConfirmPassphrase(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#DFD9CF] px-3 py-2 text-sm"
                    />
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAuthDialogMode('none')}
                  className="rounded-lg border border-[#DFD9CF] px-4 py-2 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={authBusy}
                  className="rounded-lg bg-[#0F766E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0D5E58] disabled:opacity-60"
                >
                  {authBusy ? 'Deriving key...' : authDialogMode === 'create' ? 'Create Encrypted Vault' : 'Unlock Vault'}
                </button>
              </div>
            </form>
          )}
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#14212B]">
      <div aria-live="polite" className="sr-only">
        {liveAnnouncement}
      </div>

      {/* Top Navigation */}
      <header className="border-b border-[#DFD9CF] bg-white" data-formsaathi-ui="true">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="text-lg font-bold tracking-tight text-[#14212B]">FormSaathi</span>
            <span className="rounded-full bg-[#F0FDFA] px-2.5 py-0.5 text-xs font-medium text-[#0F766E]">
              {mode === 'demo' ? 'Fictional Demo (Asha Rao)' : 'Private Encrypted Vault'}
            </span>
          </div>

          <nav className="flex flex-wrap items-center gap-1.5" aria-label="Workspace navigation">
            <button
              type="button"
              onClick={() => setActiveTab('form-lab')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                activeTab === 'form-lab' ? 'bg-[#0F766E] text-white' : 'text-[#14212B] hover:bg-[#FAF8F5]'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" /> Form Lab
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                activeTab === 'profile' ? 'bg-[#0F766E] text-white' : 'text-[#14212B] hover:bg-[#FAF8F5]'
              }`}
            >
              <User className="h-3.5 w-3.5" /> Profile
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('mappings')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                activeTab === 'mappings' ? 'bg-[#0F766E] text-white' : 'text-[#14212B] hover:bg-[#FAF8F5]'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" /> Mappings & Privacy ({rules.length})
            </button>
            <button
              type="button"
              onClick={() => {
                if (mode === 'private') vaultService.lock();
                else setMode('locked');
              }}
              className="ml-2 inline-flex items-center gap-1 rounded-lg border border-[#DFD9CF] px-2.5 py-1.5 text-xs font-medium text-[#51616E] hover:bg-[#FAF8F5]"
            >
              <Lock className="h-3.5 w-3.5" />
              {mode === 'private' ? 'Lock' : 'Exit demo'}
            </button>
          </nav>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="mx-auto max-w-7xl px-4 py-6">
        {activeTab === 'form-lab' ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <FloatingSummary metrics={metrics} issueIds={issueIds} onJumpToField={handleJumpToField} />
              <FormLab
                formRootRef={formRootRef}
                activeFixture={activeFixture}
                onSelectFixture={(id) => {
                  setActiveFixture(id);
                  setScanResult(null);
                  setPlan(null);
                  setLastApplyReport(null);
                  setUndoSnapshot([]);
                  setScanStartedAt(null);
                }}
                onFormStructureChanged={() => {
                  if (plan) void runScan(true);
                }}
                onClearPracticeForm={() => {
                  setScanResult(null);
                  setPlan(null);
                  setLastApplyReport(null);
                  setUndoSnapshot([]);
                  setScanStartedAt(null);
                }}
              />
            </div>

            <div className="lg:col-span-5">
              <ReviewPanel
                modelStatus={modelStatus}
                modelError={modelError}
                scanResult={scanResult}
                plan={plan}
                lastApplyReport={lastApplyReport}
                canUndo={undoSnapshot.length > 0}
                concepts={concepts}
                onScan={() => runScan(false)}
                onToggleApprove={(id, approved) => {
                  if (!plan) return;
                  setPlan({
                    ...plan,
                    items: plan.items.map((i) => (i.ephemeralId === id ? { ...i, approved } : i)),
                  });
                }}
                onChangeMapping={handleChangeMapping}
                onRememberMapping={handleRememberMapping}
                onSkipField={(id) => {
                  if (!plan) return;
                  setPlan({
                    ...plan,
                    items: plan.items.map((i) =>
                      i.ephemeralId === id ? { ...i, skipped: true, approved: false, statusColor: 'neutral' } : i,
                    ),
                  });
                }}
                onAddQuickFact={handleAddQuickFact}
                onFillApproved={handleFillApproved}
                onUndo={handleUndo}
                onJumpToField={handleJumpToField}
              />
            </div>
          </div>
        ) : activeTab === 'profile' ? (
          <ProfileEditor
            mode={mode}
            profile={profile}
            onSaveProfile={handleSaveProfile}
            onUploadDocument={handleUploadDocument}
            onLockVault={() => vaultService.lock()}
            onExportBackup={async () => {
              const backup = await vaultService.exportEncryptedBackup();
              const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
              const url = vaultService.registerObjectUrl(URL.createObjectURL(blob));
              const a = document.createElement('a');
              a.href = url;
              a.download = `formsaathi-encrypted-backup-${new Date().toISOString().slice(0, 10)}.json`;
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
              setHasExistingVault(false);
            }}
          />
        ) : (
          <MappingsAndPrivacy
            rules={rules}
            onDeleteRule={(id) => void handleSaveRules(rules.filter((r) => r.id !== id))}
            onClearAllRules={() => void handleSaveRules([])}
          />
        )}
      </main>
    </div>
  );
}

export default App;
