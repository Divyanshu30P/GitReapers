import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/index.css';
import { buildConceptCatalog } from '../../src/matching/concepts';
import { embeddingClient } from '../../src/matching/embeddingClient';
import { rankFields } from '../../src/matching/ranker';
import { planFills, prepareDocumentsForPlan, type FillPlan } from '../../src/planner/planner';
import type { ScanResult } from '../../src/scanner/types';
import { createDemoBundle } from '../../src/vault/demoFixtures';
import { createEmptyProfile, type LearnedRule, type Profile } from '../../src/vault/schema';
import { vaultService, type VaultMode } from '../../src/vault/vaultService';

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
  const [profile, setProfile] = useState<Profile>(createEmptyProfile);
  const [rules, setRules] = useState<LearnedRule[]>([]);
  const [demoBlobs, setDemoBlobs] = useState<Record<string, { bytes: Uint8Array; mime: string; name: string }>>({});
  const [passphrase, setPassphrase] = useState('');
  const [hostConfirmed, setHostConfirmed] = useState(false);
  const [plan, setPlan] = useState<FillPlan | null>(null);
  const [status, setStatus] = useState<string>('Unlock vault or load demo profile to scan the active tab.');

  useEffect(() => {
    void embeddingClient.warmup();
  }, []);

  const handleLoadDemo = () => {
    const bundle = createDemoBundle();
    setProfile(bundle.profile);
    setRules(bundle.rules);
    setDemoBlobs(bundle.blobs);
    setMode('demo');
    setStatus('Demo profile loaded in trusted extension memory.');
  };

  const handleUnlock = async () => {
    try {
      const unlocked = await vaultService.unlockPrivateVault(passphrase);
      setProfile(unlocked.profile);
      setRules(unlocked.rules);
      setMode('private');
      setPassphrase('');
      setStatus('Private extension vault unlocked.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Unlock failed');
    }
  };

  const handleScanTab = async () => {
    if (!targetTabId) return;
    const response = (await chrome.tabs.sendMessage(targetTabId, {
      type: 'FORMSAATHI_SCAN',
      expectedOrigin,
    })) as { ok: boolean; scanResult?: ScanResult; error?: string };

    if (!response?.ok || !response.scanResult) {
      setStatus(response?.error ?? 'Failed to scan tab');
      return;
    }

    const concepts = buildConceptCatalog(profile);
    const matches = await rankFields(response.scanResult.eligible, concepts, rules, {
      scopeOrigin: expectedOrigin,
    });
    const rawPlan = planFills(matches, profile);
    const prepared = await prepareDocumentsForPlan(rawPlan, async (blobId) => {
      if (mode === 'demo') return demoBlobs[blobId] ?? null;
      return vaultService.readPrivateBlob(blobId);
    });
    setPlan(prepared);
    setStatus(`Scanned ${response.scanResult.eligible.length} eligible fields on ${hostname}.`);
  };

  const handleApplyToTab = async () => {
    if (!plan || !hostConfirmed || !targetTabId) return;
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
    setStatus(`Verified ${okCount} field writes on ${hostname}. Review the tab and submit manually.`);
  };

  return (
    <main className="mx-auto max-w-3xl space-y-4 p-6">
      <h1 className="text-xl font-bold">FormSaathi Trusted Extension Review</h1>
      <p className="rounded-lg border border-[#FCD34D] bg-[#FFFBEB] p-3 text-xs text-[#92400E]">
        Destination host: <strong>{hostname}</strong> ({expectedOrigin || 'no tab'}). Values are released only to this top-level origin after explicit approval.
      </p>
      <div className="rounded-lg border border-[#DFD9CF] bg-white p-4 text-xs">{status}</div>

      {mode === 'locked' ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={handleLoadDemo} className="rounded-lg bg-[#0F766E] px-4 py-2 text-xs font-semibold text-white">
            Try fictional profile
          </button>
          <input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="Vault passphrase"
            className="rounded-lg border border-[#DFD9CF] bg-white px-3 py-2 text-xs"
          />
          <button type="button" onClick={() => void handleUnlock()} className="rounded-lg border border-[#14212B] px-4 py-2 text-xs font-semibold">
            Unlock vault
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => void handleScanTab()} className="rounded-lg bg-[#0F766E] px-4 py-2 text-xs font-semibold text-white">
              Scan active tab ({hostname})
            </button>
            <label className="flex items-center gap-1.5 text-xs font-medium">
              <input type="checkbox" checked={hostConfirmed} onChange={(e) => setHostConfirmed(e.target.checked)} />
              I approve releasing selected fields to {hostname}
            </label>
            <button
              type="button"
              disabled={!plan || !hostConfirmed}
              onClick={() => void handleApplyToTab()}
              className="rounded-lg bg-[#14212B] px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
            >
              Fill approved fields
            </button>
          </div>

          {plan && (
            <ul className="space-y-2">
              {plan.items.map((item) => (
                <li key={item.ephemeralId} className="flex items-center justify-between rounded-lg border border-[#DFD9CF] bg-white p-3 text-xs">
                  <div>
                    <div className="font-semibold">{item.descriptor.primaryLabel}</div>
                    <div className="text-[#51616E]">
                      {item.conceptPath || 'Unmapped'} · {item.maskedPreview}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={item.approved}
                    disabled={Boolean(item.validationError)}
                    onChange={(e) =>
                      setPlan({
                        ...plan,
                        items: plan.items.map((x) => (x.ephemeralId === item.ephemeralId ? { ...x, approved: e.target.checked } : x)),
                      })
                    }
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ExtensionReviewPage />
  </StrictMode>,
);
