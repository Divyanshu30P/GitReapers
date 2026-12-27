import { Bell, BookOpen, KeyRound, Lock, ShieldCheck, Sparkles, User } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OutputDocumentMime } from './documents/constraints';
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
import { DomTargetRegistry, readEligibleTargetValues, scanDom } from './scanner/domScanner';
import {
  applyDiscoveredFieldsToProfile,
  applySavedDiscoveriesToPlan,
  autoDiscoverAndSaveToProfile,
  type DiscoveredFieldAddition,
} from './profile/fieldDiscovery';
import type { ScanResult } from './scanner/types';
import { AmbientMotionLayer } from './ui/AmbientMotionLayer';
import { FloatingSummary } from './ui/FloatingSummary';
import { FormLab } from './ui/FormLab';
import { MappingsAndPrivacy } from './ui/MappingsAndPrivacy';
import { OpportunitiesSection } from './ui/OpportunitiesSection';
import { ProfileEditor } from './ui/ProfileEditor';
import { ReviewPanel } from './ui/ReviewPanel';
import {
  OPPORTUNITY_GENRES,
  loadOpportunityPreferences,
  saveOpportunityPreferences,
  type OpportunityGenre,
  type OpportunityPortalItem,
} from './opportunities/opportunitiesCatalog';
import { createDemoBundle } from './vault/demoFixtures';
import { createEmptyProfile, type DocumentRecord, type LearnedRule, type Profile } from './vault/schema';
import { VaultAlreadyExistsError, vaultService, type VaultMode } from './vault/vaultService';

type WorkspaceTab = 'form-lab' | 'profile' | 'mappings' | 'notices';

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
  const initialOppPrefs = useMemo(() => loadOpportunityPreferences(), []);
  const [selectedGenres, setSelectedGenres] = useState<OpportunityGenre[]>(initialOppPrefs.genres);
  const [customPortalSources, setCustomPortalSources] = useState<OpportunityPortalItem[]>(initialOppPrefs.customSources);
  const [showLandingNotices, setShowLandingNotices] = useState(false);

  const toggleGenre = (genre: OpportunityGenre) => {
    setSelectedGenres((prev) => {
      const next = prev.includes(genre) ? prev.filter((g) => g !== genre) : [...prev, genre];
      saveOpportunityPreferences({ genres: next, customSources: customPortalSources });
      return next;
    });
  };

  const handleAddCustomSource = (source: OpportunityPortalItem) => {
    setCustomPortalSources((prev) => {
      const next = [source, ...prev];
      saveOpportunityPreferences({ genres: selectedGenres, customSources: next });
      return next;
    });
  };

  const handleRemoveCustomSource = (id: string) => {
    setCustomPortalSources((prev) => {
      const next = prev.filter((s) => s.id !== id);
      saveOpportunityPreferences({ genres: selectedGenres, customSources: next });
      return next;
    });
  };
  const [modelStatus, setModelStatus] = useState<ModelStatus>('loading');
  const [modelError, setModelError] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [plan, setPlan] = useState<FillPlan | null>(null);
  const latestPlanRef = useRef<FillPlan | null>(null);
  const prepareSeqRef = useRef(0);
  const [scanStartedAt, setScanStartedAt] = useState<number | null>(null);

  useEffect(() => {
    latestPlanRef.current = plan;
  }, [plan]);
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
      const liveCaptured = readEligibleTargetValues(
        rawPlan.items.filter((i) => !i.skipped && !i.isFile).map((i) => ({ ephemeralId: i.ephemeralId, fingerprint: i.fingerprint })),
        registryRef.current,
        root,
      );
      const liveMap = new Map(liveCaptured.map((c) => [c.ephemeralId, c.value]));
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

      const preparedPlan = await prepareDocumentsForPlan(effectivePlan, readBlobForMode);
      setPlan(preparedPlan);
      const autoNote =
        autoSaved.savedLabels.length > 0
          ? ` Auto-saved ${autoSaved.savedLabels.length} new/updated field(s) to Profile (${autoSaved.savedLabels.join(', ')}).`
          : '';
      setLiveAnnouncement(
        `Scanned ${scanned.eligible.length} eligible fields (${scanned.blocked.length} blocked, ${scanned.unsupported.length} unsupported).${autoNote}`,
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
        let created;
        try {
          created = await vaultService.createPrivateVault(passphrase);
        } catch (err) {
          if (err instanceof VaultAlreadyExistsError && err.code === 'SAME_PASSPHRASE_EXISTS') {
            setAuthDialogMode('unlock');
            setConfirmPassphrase('');
            setAuthError(
              'A private vault with this passphrase already exists. Nothing was deleted — click "Unlock Vault" below to open your saved profile.',
            );
            return;
          }
          if (err instanceof VaultAlreadyExistsError && err.code === 'DIFFERENT_VAULT_EXISTS') {
            const confirmed = window.confirm(
              'An encrypted private vault already exists in this browser. Export an encrypted backup first if you want to keep it.\n\nPermanently delete the previous vault and create a new one with this passphrase?',
            );
            if (!confirmed) {
              setAuthError('Cancelled — your existing private vault was kept safe.');
              return;
            }
            created = await vaultService.createPrivateVault(passphrase, undefined, undefined, {
              allowOverwriteExisting: true,
            });
          } else {
            throw err;
          }
        }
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

  const commitPreparedPlan = (nextPlan: FillPlan) => {
    latestPlanRef.current = nextPlan;
    setPlan(nextPlan);
    const seq = ++prepareSeqRef.current;
    void prepareDocumentsForPlan(nextPlan, readBlobForMode).then((prepared) => {
      if (seq === prepareSeqRef.current) {
        latestPlanRef.current = prepared;
        setPlan(prepared);
      }
    });
  };

  const handleChangeMapping = (ephemeralId: string, conceptPath: string) => {
    const basePlan = latestPlanRef.current ?? plan;
    if (!basePlan) return;
    const chosenConcept = concepts.find((c) => c.path === conceptPath);
    const updatedItems = basePlan.items.map((item) => {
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
      const next = buildPlanItemForMatch(
        updatedMatch,
        profile,
        conceptPath,
        item.isFile ? item.approved : Boolean(conceptPath),
        item.preferredOutputMime,
      );
      if (!conceptPath) next.skipped = false;
      return next;
    });
    commitPreparedPlan({ ...basePlan, items: updatedItems });
  };

  const handleChangeFileFormat = (ephemeralId: string, format: 'auto' | OutputDocumentMime) => {
    const basePlan = latestPlanRef.current ?? plan;
    if (!basePlan) return;
    const updatedItems = basePlan.items.map((item) => {
      if (item.ephemeralId !== ephemeralId) return item;
      return buildPlanItemForMatch(item.match, profile, item.conceptPath || undefined, item.approved, format);
    });
    commitPreparedPlan({ ...basePlan, items: updatedItems });
  };

  const handleAddQuickFact = async (ephemeralId: string, label: string, value: string) => {
    const basePlan = latestPlanRef.current ?? plan;
    const item = basePlan?.items.find((i) => i.ephemeralId === ephemeralId);
    await handleSaveDiscoveredFields([
      {
        ephemeralId,
        descriptor: item?.descriptor,
        label,
        value,
      },
    ]);
  };

  const handleCaptureTypedValues = async (targets: Array<{ ephemeralId: string; fingerprint: string }>) => {
    const root = formRootRef.current;
    if (!root) return [];
    return readEligibleTargetValues(targets, registryRef.current, root);
  };

  const handleSaveDiscoveredFields = async (additions: DiscoveredFieldAddition[]) => {
    const { nextProfile, savedMappings } = applyDiscoveredFieldsToProfile(profile, additions);
    await handleSaveProfile(nextProfile);
    const basePlan = latestPlanRef.current ?? plan;
    if (basePlan && savedMappings.length > 0) {
      const updatedPlan = applySavedDiscoveriesToPlan(basePlan, nextProfile, savedMappings);
      commitPreparedPlan(updatedPlan);
    }
    setLiveAnnouncement(`Saved ${additions.length} discovered field(s) to Profile.`);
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
      <main className="relative min-h-screen bg-[#EAEAEA] px-4 py-10 text-[#23333A]">
        <AmbientMotionLayer />
        <div className="relative z-10 mx-auto max-w-4xl space-y-8">
          <header className="border-b border-[#C0D6DF] pb-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-2 rounded-md border border-[#C0D6DF] bg-white/90 px-2.5 py-1 font-mono text-[11px] font-medium uppercase tracking-wider text-[#23333A] backdrop-blur-xs">
                <span className="h-2 w-2 rounded-full bg-[#DD6E42]" aria-hidden="true" />
                Local-First · Zero Cloud AI · AES-256-GCM
              </div>
              <span className="font-mono text-[11px] text-[#4F6D7A]">
                Independent Prototype · No Government Affiliation
              </span>
            </div>

            <div className="mt-5 flex items-baseline gap-3">
              <h1 className="text-4xl font-bold tracking-tight text-[#23333A]">FormSaathi</h1>
              <span className="rounded bg-[#E8DAB2] px-2 py-0.5 font-mono text-xs font-semibold text-[#23333A] ring-1 ring-inset ring-[#4F6D7A]/20">
                v1.0 LOCAL
              </span>
            </div>
            <p className="mt-2.5 max-w-2xl text-[15px] leading-relaxed text-[#4F6D7A]">
              Store your structured identity once inside an encrypted browser vault. When you open an unfamiliar portal, FormSaathi runs a local multilingual embedding worker to map fields, prepare compliant attachments, and fill only what you explicitly approve.
            </p>
          </header>

          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <div className="fs-reactive flex flex-col justify-between rounded-lg border border-[#C0D6DF] bg-white/92 p-6 shadow-xs backdrop-blur-xs hover:border-[#4F6D7A]/60">
              <div>
                <div className="flex items-center justify-between">
                  <div className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-[#E8DAB2]/65 text-[#DD6E42]">
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#4F6D7A]">
                    Sandbox · Memory Only
                  </span>
                </div>
                <h2 className="mt-4 text-lg font-semibold tracking-tight text-[#23333A]">Try fictional profile</h2>
                <p className="mt-1.5 text-sm leading-relaxed text-[#4F6D7A]">
                  Explore Scholarship, Internship, Exam Registration, and HTML Import Lab using the fictional Asha Rao profile & synthetic attachments. Keeps any real vault completely untouched.
                </p>
              </div>
              <button
                type="button"
                onClick={handleTryFictionalProfile}
                className="fs-btn-tactile mt-6 w-full rounded-md bg-[#DD6E42] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#C95C31]"
              >
                Try fictional profile
              </button>
            </div>

            <div className="fs-reactive-dark flex flex-col justify-between rounded-lg border border-[#4F6D7A] bg-[#4F6D7A]/95 p-6 text-white shadow-xs backdrop-blur-xs">
              <div>
                <div className="flex items-center justify-between">
                  <div className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-white/15 text-[#E8DAB2]">
                    <KeyRound className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#C0D6DF]">
                    IndexedDB · PBKDF2
                  </span>
                </div>
                <h2 className="mt-4 text-lg font-semibold tracking-tight text-white">
                  {hasExistingVault ? 'Unlock private profile' : 'Create private profile'}
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-[#EAEAEA]">
                  Encrypted locally with Web Crypto AES-256-GCM and a PBKDF2-derived nonextractable key. Your passphrase never leaves your device.
                </p>
              </div>
              <div className="mt-6 flex flex-col gap-2.5">
                {hasExistingVault ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthError(null);
                        setAuthDialogMode('unlock');
                      }}
                      className="fs-btn-tactile w-full rounded-md bg-[#E8DAB2] px-4 py-2.5 text-sm font-semibold text-[#23333A] hover:bg-white"
                    >
                      Unlock private profile
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthError(null);
                        setAuthDialogMode('create');
                      }}
                      className="text-xs font-medium text-[#C0D6DF] hover:text-white hover:underline"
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
                    className="fs-btn-tactile w-full rounded-md bg-[#E8DAB2] px-4 py-2.5 text-sm font-semibold text-[#23333A] hover:bg-white"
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
              className="fs-reactive space-y-4 rounded-lg border border-[#DD6E42] bg-white/95 p-6 shadow-xs backdrop-blur-xs"
            >
              <div className="flex items-center justify-between border-b border-[#C0D6DF]/60 pb-3">
                <h3 className="text-base font-semibold text-[#23333A]">
                  {authDialogMode === 'create' ? 'Set Passphrase for New Private Vault' : 'Unlock Your Private Vault'}
                </h3>
                <span className="font-mono text-[11px] uppercase text-[#4F6D7A]">AES-256-GCM</span>
              </div>
              <p className="text-xs text-[#4F6D7A]">
                Warning: If you forget your passphrase, your encrypted data cannot be recovered. Clearing browser site data also removes IndexedDB storage.
              </p>
              {authError && (
                <div role="alert" className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
                  {authError}
                </div>
              )}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="vault-pass" className="block text-xs font-semibold text-[#23333A]">
                    Passphrase
                  </label>
                  <input
                    id="vault-pass"
                    type="password"
                    autoFocus
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    className="mt-1 w-full rounded-md border border-[#C0D6DF] bg-[#EAEAEA]/35 px-3 py-2 text-sm text-[#23333A] focus:border-[#DD6E42] focus:bg-white"
                  />
                </div>
                {authDialogMode === 'create' && (
                  <div>
                    <label htmlFor="vault-pass-confirm" className="block text-xs font-semibold text-[#23333A]">
                      Confirm Passphrase
                    </label>
                    <input
                      id="vault-pass-confirm"
                      type="password"
                      value={confirmPassphrase}
                      onChange={(e) => setConfirmPassphrase(e.target.value)}
                      className="mt-1 w-full rounded-md border border-[#C0D6DF] bg-[#EAEAEA]/35 px-3 py-2 text-sm text-[#23333A] focus:border-[#DD6E42] focus:bg-white"
                    />
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setAuthDialogMode('none')}
                  className="fs-btn-tactile rounded-md border border-[#C0D6DF] px-4 py-2 text-xs font-medium text-[#23333A] hover:bg-[#EAEAEA]/50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={authBusy}
                  className="fs-btn-tactile rounded-md bg-[#4F6D7A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3F5965] disabled:opacity-60"
                >
                  {authBusy ? 'Deriving key...' : authDialogMode === 'create' ? 'Create Encrypted Vault' : 'Unlock Vault'}
                </button>
              </div>
            </form>
          )}

          {/* Genre of Interest Selector + Dedicated Notices & Forms Section on Main Page */}
          <section
            aria-label="Interests and Exam/Job Notice Portals"
            className="fs-reactive rounded-lg border border-[#C0D6DF] bg-white/95 p-5 shadow-xs backdrop-blur-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Bell className="h-4 w-4 text-[#DD6E42]" aria-hidden="true" />
                  <h2 className="text-base font-bold text-[#23333A]">
                    Your Interests: Upcoming Forms &amp; Notices
                  </h2>
                </div>
                <p className="mt-0.5 text-xs text-[#4F6D7A]">
                  Pick your genres (Student, Govt Job, Private Job) to open curated college notice boards, SarkariResult, SSC/UPSC, and internship/job portals with 1-click links.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowLandingNotices((v) => !v)}
                className="fs-btn-tactile rounded-md bg-[#DD6E42] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#C95C31]"
              >
                {showLandingNotices ? 'Hide Notices & Forms' : 'Open Notices & Forms Section'}
              </button>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {OPPORTUNITY_GENRES.map((g) => {
                const active = selectedGenres.includes(g.id);
                return (
                  <button
                    key={g.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      toggleGenre(g.id);
                      setShowLandingNotices(true);
                    }}
                    className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-[#4F6D7A] bg-[#4F6D7A] text-white'
                        : 'border-[#C0D6DF] bg-[#EAEAEA]/50 text-[#23333A] hover:border-[#DD6E42]'
                    }`}
                  >
                    {active ? '✓ ' : '+ '}
                    {g.label}
                  </button>
                );
              })}
            </div>

            {showLandingNotices && (
              <div className="mt-5 border-t border-[#C0D6DF]/70 pt-5">
                <OpportunitiesSection
                  selectedGenres={selectedGenres}
                  customSources={customPortalSources}
                  onToggleGenre={toggleGenre}
                  onAddCustomSource={handleAddCustomSource}
                  onRemoveCustomSource={handleRemoveCustomSource}
                />
              </div>
            )}
          </section>
        </div>
      </main>
    );
  }

  return (
    <div className="relative min-h-screen bg-[#EAEAEA] text-[#23333A]">
      <AmbientMotionLayer />
      <div aria-live="polite" className="sr-only">
        {liveAnnouncement}
      </div>

      {/* Top Navigation */}
      <header className="relative z-10 border-b border-[#C0D6DF] bg-white/92 backdrop-blur-xs" data-formsaathi-ui="true">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-2 text-lg font-bold tracking-tight text-[#23333A]">
              <span className="h-2.5 w-2.5 rounded-full bg-[#DD6E42]" aria-hidden="true" />
              FormSaathi
            </span>
            <span className="rounded-md bg-[#E8DAB2]/70 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#23333A] ring-1 ring-inset ring-[#4F6D7A]/20">
              {mode === 'demo' ? 'Fictional Demo (Asha Rao)' : 'Private Encrypted Vault'}
            </span>
          </div>

          <nav className="flex flex-wrap items-center gap-1.5" aria-label="Workspace navigation">
            <button
              type="button"
              onClick={() => setActiveTab('form-lab')}
              className={`fs-btn-tactile inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
                activeTab === 'form-lab'
                  ? 'bg-[#4F6D7A] text-white'
                  : 'text-[#4F6D7A] hover:bg-[#C0D6DF]/35 hover:text-[#23333A]'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" /> Form Lab
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              className={`fs-btn-tactile inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
                activeTab === 'profile'
                  ? 'bg-[#4F6D7A] text-white'
                  : 'text-[#4F6D7A] hover:bg-[#C0D6DF]/35 hover:text-[#23333A]'
              }`}
            >
              <User className="h-3.5 w-3.5" /> Profile
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('mappings')}
              className={`fs-btn-tactile inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
                activeTab === 'mappings'
                  ? 'bg-[#4F6D7A] text-white'
                  : 'text-[#4F6D7A] hover:bg-[#C0D6DF]/35 hover:text-[#23333A]'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" /> Mappings & Privacy ({rules.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('notices')}
              className={`fs-btn-tactile inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
                activeTab === 'notices'
                  ? 'bg-[#4F6D7A] text-white'
                  : 'text-[#4F6D7A] hover:bg-[#C0D6DF]/35 hover:text-[#23333A]'
              }`}
            >
              <Bell className="h-3.5 w-3.5" /> Notices & Forms ({selectedGenres.length})
            </button>
            <button
              type="button"
              onClick={() => {
                if (mode === 'private') vaultService.lock();
                else setMode('locked');
              }}
              className="fs-btn-tactile ml-2 inline-flex items-center gap-1 rounded-md border border-[#C0D6DF] px-2.5 py-1.5 text-xs font-medium text-[#4F6D7A] hover:border-[#4F6D7A] hover:text-[#23333A]"
            >
              <Lock className="h-3.5 w-3.5" />
              {mode === 'private' ? 'Lock' : 'Exit demo'}
            </button>
          </nav>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="relative z-10 mx-auto max-w-7xl px-4 py-6">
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
                onChangeFileFormat={handleChangeFileFormat}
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
                onCaptureTypedValues={handleCaptureTypedValues}
                onSaveDiscoveredFields={handleSaveDiscoveredFields}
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
        ) : activeTab === 'mappings' ? (
          <MappingsAndPrivacy
            rules={rules}
            onDeleteRule={(id) => void handleSaveRules(rules.filter((r) => r.id !== id))}
            onClearAllRules={() => void handleSaveRules([])}
          />
        ) : (
          <OpportunitiesSection
            selectedGenres={selectedGenres}
            customSources={customPortalSources}
            onToggleGenre={toggleGenre}
            onAddCustomSource={handleAddCustomSource}
            onRemoveCustomSource={handleRemoveCustomSource}
          />
        )}
      </main>
    </div>
  );
}

export default App;
