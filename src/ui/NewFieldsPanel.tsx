import { DownloadCloud, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DiscoverableFieldItem, DiscoveredFieldAddition } from '../profile/fieldDiscovery';

interface NewFieldsPanelProps {
  discoverable: DiscoverableFieldItem[];
  onCaptureTypedValues: (
    targets: Array<{ ephemeralId: string; fingerprint: string }>,
  ) => Promise<Array<{ ephemeralId: string; value: string }>>;
  onSaveDiscoveredFields: (additions: DiscoveredFieldAddition[]) => Promise<void>;
}

export function NewFieldsPanel({
  discoverable,
  onCaptureTypedValues,
  onSaveDiscoveredFields,
}: NewFieldsPanelProps) {
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  const [capturing, setCapturing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setFeedback(null);
    setDraftValues((prev) => {
      const next: Record<string, string> = {};
      for (const item of discoverable) {
        if (prev[item.ephemeralId] !== undefined) {
          next[item.ephemeralId] = prev[item.ephemeralId]!;
        }
      }
      return next;
    });
  }, [discoverable]);

  if (discoverable.length === 0) return null;

  const nonEmptyCount = discoverable.filter((d) => Boolean(draftValues[d.ephemeralId]?.trim())).length;

  const handleCaptureAndAutoSave = async () => {
    setCapturing(true);
    setFeedback(null);
    try {
      const captured = await onCaptureTypedValues(
        discoverable.map((d) => ({ ephemeralId: d.ephemeralId, fingerprint: d.fingerprint })),
      );
      if (captured.length === 0) {
        setFeedback('No non-empty typed values found in those fields on the page yet.');
      } else {
        const additions: DiscoveredFieldAddition[] = [];
        const byId = new Map(discoverable.map((d) => [d.ephemeralId, d]));
        for (const item of captured) {
          const meta = byId.get(item.ephemeralId);
          if (meta && item.value.trim()) {
            additions.push({
              ephemeralId: meta.ephemeralId,
              descriptor: meta.descriptor,
              label: meta.label,
              value: item.value.trim(),
              existingConceptPath: meta.conceptPath || undefined,
            });
          }
        }
        if (additions.length > 0) {
          await onSaveDiscoveredFields(additions);
          setFeedback(`Captured & auto-saved ${additions.length} value(s) into your Profile.`);
        }
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Could not capture typed values from page.');
    } finally {
      setCapturing(false);
    }
  };

  const handleSave = async () => {
    const additions: DiscoveredFieldAddition[] = [];
    for (const item of discoverable) {
      const val = (draftValues[item.ephemeralId] ?? '').trim();
      if (val) {
        additions.push({
          ephemeralId: item.ephemeralId,
          descriptor: item.descriptor,
          label: item.label,
          value: val,
          existingConceptPath: item.conceptPath || undefined,
        });
      }
    }
    if (additions.length === 0) return;

    setSaving(true);
    setFeedback(null);
    try {
      await onSaveDiscoveredFields(additions);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-label="New or Missing Fields Synced with Profile"
      className="space-y-2.5 rounded-lg border border-[#DD6E42]/65 bg-[#FFFDF8] p-3 text-xs shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 font-bold text-[#23333A]">
            <Sparkles className="h-3.5 w-3.5 text-[#DD6E42]" aria-hidden="true" />
            Profile Sync — Missing Values ({discoverable.length})
          </h3>
          <p className="mt-0.5 text-[11px] text-[#4F6D7A]">
            New form fields are automatically added & saved to your Profile. Enter missing values below or capture what you typed on the page to auto-save them.
          </p>
        </div>
        <button
          type="button"
          disabled={capturing || saving}
          onClick={() => void handleCaptureAndAutoSave()}
          className="inline-flex items-center gap-1 rounded border border-[#4F6D7A]/45 bg-[#C0D6DF]/40 px-2.5 py-1 text-[11px] font-semibold text-[#23333A] hover:bg-[#C0D6DF]/75 disabled:opacity-60"
        >
          <DownloadCloud className="h-3 w-3 text-[#4F6D7A]" />
          {capturing ? 'Reading & saving…' : 'Capture & auto-save from page'}
        </button>
      </div>

      {feedback && (
        <div className="rounded border border-[#E8DAB2] bg-[#E8DAB2]/45 px-2.5 py-1 text-[11px] font-medium text-[#23333A]">
          {feedback}
        </div>
      )}

      <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
        {discoverable.map((item) => (
          <div key={item.ephemeralId} className="rounded border border-[#C0D6DF]/75 bg-white p-2">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <label htmlFor={`discover-${item.ephemeralId}`} className="font-semibold text-[#23333A]">
                {item.label}
              </label>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  item.isBrandNew
                    ? 'bg-[#E8DAB2] text-[#23333A]'
                    : 'bg-[#ECFDF5] text-[#065F46]'
                }`}
              >
                {item.isBrandNew ? 'New field' : 'Saved in profile · empty'}
              </span>
            </div>
            <input
              id={`discover-${item.ephemeralId}`}
              type="text"
              value={draftValues[item.ephemeralId] ?? ''}
              onChange={(e) =>
                setDraftValues((prev) => ({
                  ...prev,
                  [item.ephemeralId]: e.target.value,
                }))
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter' && nonEmptyCount > 0) {
                  e.preventDefault();
                  void handleSave();
                }
              }}
              placeholder="Type value here & save to Profile automatically"
              className="mt-1 w-full rounded border border-[#C0D6DF] bg-[#EAEAEA]/30 px-2 py-1 text-xs text-[#23333A] focus:border-[#DD6E42] focus:bg-white"
            />
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
        <button
          type="button"
          disabled={saving || nonEmptyCount === 0}
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-1 rounded bg-[#DD6E42] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#C95C31] disabled:bg-[#C0D6DF] disabled:text-[#4F6D7A]"
        >
          {saving ? 'Saving…' : `Save ${nonEmptyCount > 0 ? `${nonEmptyCount} ` : ''}value(s) to Profile`}
        </button>
      </div>
    </section>
  );
}
