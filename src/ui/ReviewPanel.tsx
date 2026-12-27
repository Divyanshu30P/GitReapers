import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  Cpu,
  Download,
  FileText,
  Plus,
  RefreshCw,
  ScanSearch,
  SkipForward,
  Sparkles,
  Undo2,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { OutputDocumentMime } from '../documents/constraints';
import type { ConceptEntry, ModelStatus } from '../matching/types';
import type { ApplyReport, FillPlan, PlannedActionItem } from '../planner/planner';
import { findMissingOrNewPlanItems, type DiscoveredFieldAddition } from '../profile/fieldDiscovery';
import type { ScanResult } from '../scanner/types';
import { vaultService } from '../vault/vaultService';
import { NewFieldsPanel } from './NewFieldsPanel';

interface ReviewPanelProps {
  modelStatus: ModelStatus;
  modelError: string | null;
  scanResult: ScanResult | null;
  plan: FillPlan | null;
  lastApplyReport: ApplyReport | null;
  canUndo: boolean;
  concepts: ConceptEntry[];
  onScan: () => Promise<void>;
  onToggleApprove: (ephemeralId: string, approved: boolean) => void;
  onChangeMapping: (ephemeralId: string, conceptPath: string) => void;
  onChangeFileFormat?: (ephemeralId: string, format: 'auto' | OutputDocumentMime) => void;
  onRememberMapping: (item: PlannedActionItem, relationNote?: string) => Promise<void>;
  onSkipField: (ephemeralId: string) => void;
  onAddQuickFact: (ephemeralId: string, label: string, value: string) => Promise<void>;
  onCaptureTypedValues?: (
    targets: Array<{ ephemeralId: string; fingerprint: string }>,
  ) => Promise<Array<{ ephemeralId: string; value: string }>>;
  onSaveDiscoveredFields?: (additions: DiscoveredFieldAddition[]) => Promise<void>;
  onFillApproved: () => void;
  onUndo: () => void;
  onJumpToField: (ephemeralId: string) => void;
}

export function ReviewPanel({
  modelStatus,
  modelError,
  scanResult,
  plan,
  lastApplyReport,
  canUndo,
  concepts,
  onScan,
  onToggleApprove,
  onChangeMapping,
  onChangeFileFormat,
  onRememberMapping,
  onSkipField,
  onAddQuickFact,
  onCaptureTypedValues,
  onSaveDiscoveredFields,
  onFillApproved,
  onUndo,
  onJumpToField,
}: ReviewPanelProps) {
  const [scanning, setScanning] = useState(false);
  const [quickFactTargetId, setQuickFactTargetId] = useState<string | null>(null);
  const [quickFactLabel, setQuickFactLabel] = useState('');
  const [quickFactValue, setQuickFactValue] = useState('');
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});

  // Create and register blob URLs for derived document previews; revoked automatically on lock or unmount
  useEffect(() => {
    const nextUrls: Record<string, string> = {};
    if (plan) {
      for (const item of plan.items) {
        if (item.isFile && item.preparedDocument?.ok && item.preparedDocument.outputData && item.preparedDocument.outputMime.startsWith('image/')) {
          const blob = new Blob([new Uint8Array(item.preparedDocument.outputData)], {
            type: item.preparedDocument.outputMime,
          });
          const url = vaultService.registerObjectUrl(URL.createObjectURL(blob));
          nextUrls[item.ephemeralId] = url;
        }
      }
    }
    setPreviewUrls(nextUrls);
    return () => {
      for (const u of Object.values(nextUrls)) {
        vaultService.revokeObjectUrl(u);
      }
    };
  }, [plan]);

  const handleScanClick = async () => {
    setScanning(true);
    try {
      await onScan();
    } finally {
      setScanning(false);
    }
  };

  const discoverable = findMissingOrNewPlanItems(plan);
  const approvedCount = plan?.items.filter((i) => i.approved && !i.skipped && !i.validationError).length ?? 0;
  const allEligibleHandled =
    Boolean(plan && lastApplyReport && lastApplyReport.appliedCount > 0) &&
    (plan?.items.every((i) => i.skipped || i.verified || !i.approved) ?? false);

  const downloadPreparedCopy = (item: PlannedActionItem) => {
    const prep = item.preparedDocument;
    if (!prep?.outputData) return;
    const blob = new Blob([new Uint8Array(prep.outputData)], { type: prep.outputMime });
    const url = vaultService.registerObjectUrl(URL.createObjectURL(blob));
    const a = document.createElement('a');
    a.href = url;
    a.download = prep.outputName;
    a.click();
    setTimeout(() => vaultService.revokeObjectUrl(url), 5000);
  };

  return (
    <aside
      aria-label="FormSaathi Review Panel"
      data-formsaathi-ui="true"
      className="fs-reactive rounded-lg border border-[#C0D6DF] bg-white/95 p-4 shadow-xs backdrop-blur-xs lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto"
    >
      {/* Header & Model Status */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#C0D6DF]/70 pb-3">
        <div>
          <h2 className="text-base font-bold tracking-tight text-[#23333A]">Review & Fill</h2>
          <div className="mt-1 flex items-center gap-1.5 text-xs">
            <Cpu className="h-3.5 w-3.5 text-[#4F6D7A]" aria-hidden="true" />
            {modelStatus === 'ready' && (
              <span className="inline-flex items-center gap-1.5 rounded bg-[#ECFDF5] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#065F46] ring-1 ring-inset ring-[#A7F3D0]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" aria-hidden="true" />
                Local AI ready
              </span>
            )}
            {modelStatus === 'loading' && (
              <span className="rounded bg-[#E8DAB2] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#23333A]">
                Loading model
              </span>
            )}
            {modelStatus === 'rules-only' && (
              <span className="rounded bg-[#EAEAEA] px-2 py-0.5 font-mono text-[11px] font-medium text-[#4F6D7A] ring-1 ring-inset ring-[#C0D6DF]" title={modelError ?? undefined}>
                Rules only
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={scanning}
            onClick={() => void handleScanClick()}
            className="fs-btn-tactile inline-flex items-center gap-1.5 rounded-md bg-[#DD6E42] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#C95C31] disabled:opacity-60"
          >
            {plan ? <RefreshCw className="h-3.5 w-3.5" /> : <ScanSearch className="h-3.5 w-3.5" />}
            {scanning ? 'Scanning...' : plan ? 'Rescan' : 'Scan Form'}
          </button>

          {canUndo && (
            <button
              type="button"
              onClick={onUndo}
              className="inline-flex items-center gap-1 rounded-md border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-xs font-medium text-[#23333A] hover:border-[#4F6D7A] hover:bg-[#EAEAEA]/45"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo batch
            </button>
          )}
        </div>
      </div>

      {/* Live fill disclosure */}
      <div className="mt-3 rounded-md border border-[#E8DAB2] bg-[#E8DAB2]/45 px-3 py-2 text-[11px] leading-relaxed text-[#23333A]">
        <strong>Review before filling:</strong> Destination scripts on live websites can read filled values immediately, even before submission. Undo cannot revoke data already transmitted by a live page.
      </div>

      {allEligibleHandled && (
        <div role="status" className="mt-3 flex items-center gap-2 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2.5 text-xs font-semibold text-[#065F46]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#059669]" aria-hidden="true" />
          Review complete — verified fills applied. Inspect the form and submit manually when ready.
        </div>
      )}

      {!plan ? (
        <div className="py-10 text-center text-sm text-[#4F6D7A]">
          Click <strong className="text-[#23333A]">Scan Form</strong> to discover fields on the active form using local semantic matching.
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {/* Action Bar */}
          <div className="flex items-center justify-between gap-2 rounded-md border border-[#C0D6DF] bg-[#C0D6DF]/35 px-3 py-2">
            <span className="fs-tabular text-xs text-[#23333A]">
              <strong className="font-mono">{approvedCount}</strong> approved to fill
            </span>
            <button
              type="button"
              disabled={approvedCount === 0}
              onClick={onFillApproved}
              className="fs-btn-tactile inline-flex items-center gap-1.5 rounded-md bg-[#4F6D7A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#3F5965] disabled:bg-[#C0D6DF] disabled:text-[#4F6D7A]"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#E8DAB2]" />
              Fill approved ({approvedCount})
            </button>
          </div>

          {onCaptureTypedValues && onSaveDiscoveredFields && discoverable.length > 0 && (
            <NewFieldsPanel
              discoverable={discoverable}
              onCaptureTypedValues={onCaptureTypedValues}
              onSaveDiscoveredFields={onSaveDiscoveredFields}
            />
          )}

          {/* Field Cards */}
          {plan.items.map((item) => {
            const badgeStyle =
              item.statusColor === 'green'
                ? 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]'
                : item.statusColor === 'amber'
                  ? 'bg-[#E8DAB2]/75 text-[#23333A] border-[#DD6E42]/50'
                  : item.statusColor === 'red'
                    ? 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]'
                    : 'bg-[#EAEAEA] text-[#4F6D7A] border-[#C0D6DF]';

            const leftAccent =
              item.statusColor === 'green'
                ? 'border-l-[3px] border-l-[#059669]'
                : item.statusColor === 'amber'
                  ? 'border-l-[3px] border-l-[#DD6E42]'
                  : item.statusColor === 'red'
                    ? 'border-l-[3px] border-l-[#DC2626]'
                    : 'border-l-[3px] border-l-[#4F6D7A]';

            return (
              <div
                key={item.ephemeralId}
                className={`rounded-lg border p-3 text-xs transition-colors ${leftAccent} ${
                  item.skipped ? 'border-[#C0D6DF]/70 bg-[#EAEAEA]/60 opacity-75' : 'border-[#C0D6DF] bg-white'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onJumpToField(item.ephemeralId)}
                      className="text-left font-semibold text-[#23333A] hover:text-[#DD6E42] hover:underline"
                    >
                      {item.descriptor.primaryLabel}
                    </button>
                    <div className="text-[11px] text-[#4F6D7A]">
                      {item.descriptor.sectionHeading || item.descriptor.fieldsetLegend || 'General'} · {item.descriptor.controlKind}
                      {item.descriptor.constraints.required ? ' · Required' : ''}
                    </div>
                  </div>

                  <span className={`inline-flex shrink-0 items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold ${badgeStyle}`}>
                    {item.statusColor === 'green' && <CheckCircle2 className="h-3 w-3 text-[#059669]" />}
                    {item.statusColor === 'amber' && <AlertTriangle className="h-3 w-3 text-[#DD6E42]" />}
                    {item.statusColor === 'red' && <XCircle className="h-3 w-3" />}
                    {item.verified
                      ? 'Verified'
                      : item.skipped
                        ? 'Skipped'
                        : item.validationError
                          ? 'Needs attention'
                          : item.requiresSeparateConfirm
                            ? 'Confirm'
                            : 'High'}
                  </span>
                </div>

                {!item.skipped && (
                  <>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded border border-[#C0D6DF]/60 bg-[#EAEAEA]/45 px-2.5 py-1.5">
                      <div>
                        <span className="text-[#4F6D7A]">Fact: </span>
                        <code className="rounded bg-[#C0D6DF]/55 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#23333A]">
                          {item.conceptPath || 'Unmapped'}
                        </code>
                      </div>
                      <div className="font-mono text-[11px] font-medium text-[#23333A]" title="Masked preview">
                        {item.maskedPreview}
                      </div>
                    </div>

                    <div className="mt-1.5 text-[11px] text-[#4F6D7A]">
                      <strong className="text-[#23333A]">Why:</strong> {item.match.reason}
                    </div>

                    {item.conversionNote && (
                      <div className="mt-1 rounded border border-[#C0D6DF] bg-[#C0D6DF]/30 px-2 py-1 text-[11px] text-[#23333A]">
                        <strong>Transform:</strong> {item.conversionNote}
                      </div>
                    )}

                    {item.warning && (
                      <div className="mt-1 rounded border border-[#DD6E42]/45 bg-[#E8DAB2]/60 px-2 py-1 text-[11px] text-[#23333A]">
                        {item.warning}
                      </div>
                    )}

                    {item.validationError && (
                      <div className="mt-1 rounded border border-[#FECACA] bg-[#FEF2F2] px-2 py-1 text-[11px] text-[#991B1B]">
                        {item.validationError}
                      </div>
                    )}

                    {/* Document preview & format converter if file */}
                    {item.isFile && (
                      <div className="mt-2 space-y-2 rounded border border-[#C0D6DF] bg-[#EAEAEA]/35 p-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="flex items-center gap-1.5 text-[11px] font-medium text-[#23333A]">
                            <span>Target format:</span>
                            <select
                              aria-label={`Target format for ${item.descriptor.primaryLabel}`}
                              value={item.preferredOutputMime ?? 'auto'}
                              onChange={(e) =>
                                onChangeFileFormat?.(
                                  item.ephemeralId,
                                  e.target.value as 'auto' | OutputDocumentMime,
                                )
                              }
                              className="rounded border border-[#C0D6DF] bg-white px-1.5 py-0.5 text-[11px] font-semibold text-[#23333A]"
                            >
                              <option value="auto">Auto (match field)</option>
                              <option value="image/png">PNG (.png)</option>
                              <option value="image/jpeg">JPEG (.jpg)</option>
                              <option value="application/pdf">PDF (.pdf)</option>
                            </select>
                          </label>

                          {item.preparedDocument?.ok && (
                            <button
                              type="button"
                              onClick={() => downloadPreparedCopy(item)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#DD6E42] hover:underline"
                            >
                              <Download className="h-3 w-3" /> Save copy
                            </button>
                          )}
                        </div>

                        {item.preparedDocument && (
                          <div className="fs-tabular flex items-center gap-1.5 font-medium text-[#23333A]">
                            <FileText className="h-3.5 w-3.5 shrink-0 text-[#DD6E42]" />
                            {item.preparedDocument.originalBytes.toLocaleString()} B →{' '}
                            {item.preparedDocument.outputBytes.toLocaleString()} B ({item.preparedDocument.outputMime})
                          </div>
                        )}
                        {previewUrls[item.ephemeralId] && (
                          <img
                            src={previewUrls[item.ephemeralId]}
                            alt={`Prepared preview for ${item.descriptor.primaryLabel}`}
                            className="max-h-24 rounded border border-[#C0D6DF] object-contain"
                          />
                        )}
                      </div>
                    )}

                    {/* Guardian quick disambiguation when guardian is blank */}
                    {item.conceptPath === 'family.guardianName' && item.validationError && (
                      <div className="mt-2 flex flex-wrap gap-1.5 rounded border border-[#DD6E42]/45 bg-[#E8DAB2]/60 p-2">
                        <span className="text-[11px] text-[#23333A]">Use Father as Guardian here?</span>
                        <button
                          type="button"
                          onClick={() => {
                            onChangeMapping(item.ephemeralId, 'family.fatherName');
                            void onRememberMapping(
                              { ...item, conceptPath: 'family.fatherName' },
                              'Father confirmed as Guardian',
                            );
                          }}
                          className="rounded bg-[#DD6E42] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-[#C95C31]"
                        >
                          Use Father & remember
                        </button>
                      </div>
                    )}

                    {/* Controls row */}
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#C0D6DF]/55 pt-2">
                      <label className="flex items-center gap-1.5 font-semibold text-[#23333A]">
                        <input
                          type="checkbox"
                          checked={item.approved}
                          disabled={Boolean(item.validationError) || !item.conceptPath}
                          onChange={(e) => onToggleApprove(item.ephemeralId, e.target.checked)}
                          className="h-3.5 w-3.5 accent-[#DD6E42]"
                        />
                        Approve fill
                      </label>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          aria-label={`Choose another fact for ${item.descriptor.primaryLabel}`}
                          value={item.conceptPath}
                          onChange={(e) => onChangeMapping(item.ephemeralId, e.target.value)}
                          className="max-w-[155px] rounded border border-[#C0D6DF] bg-white px-1.5 py-1 text-[11px] text-[#23333A]"
                        >
                          <option value="">Choose another fact…</option>
                          {concepts
                            .filter((c) => (item.isFile ? c.dataType === 'file' : c.dataType !== 'file'))
                            .map((c) => (
                              <option key={c.path} value={c.path}>
                                {c.label}
                              </option>
                            ))}
                        </select>

                        <button
                          type="button"
                          onClick={() => {
                            setQuickFactTargetId(item.ephemeralId);
                            setQuickFactLabel(item.descriptor.primaryLabel);
                            setQuickFactValue('');
                          }}
                          title="Add a fact"
                          className="inline-flex items-center gap-0.5 rounded border border-[#C0D6DF] px-1.5 py-1 text-[11px] font-medium text-[#23333A] hover:bg-[#EAEAEA]/60"
                        >
                          <Plus className="h-3 w-3" /> Add fact
                        </button>

                        {item.conceptPath && (
                          <button
                            type="button"
                            onClick={() => void onRememberMapping(item)}
                            title="Remember this mapping for this context"
                            className="inline-flex items-center gap-0.5 rounded border border-[#4F6D7A]/40 bg-[#C0D6DF]/40 px-1.5 py-1 text-[11px] font-semibold text-[#23333A] hover:bg-[#C0D6DF]/75"
                          >
                            <BookmarkPlus className="h-3 w-3 text-[#4F6D7A]" /> Remember
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => onSkipField(item.ephemeralId)}
                          className="inline-flex items-center gap-0.5 rounded border border-[#C0D6DF] px-1.5 py-1 text-[11px] text-[#4F6D7A] hover:bg-[#EAEAEA]/60"
                        >
                          <SkipForward className="h-3 w-3" /> Skip
                        </button>
                      </div>
                    </div>

                    {quickFactTargetId === item.ephemeralId && (
                      <div className="mt-2 space-y-1.5 rounded border border-[#DD6E42] bg-[#E8DAB2]/45 p-2">
                        <div className="text-[11px] font-semibold text-[#23333A]">Add custom fact & map here</div>
                        <div className="flex flex-wrap gap-1.5">
                          <input
                            type="text"
                            value={quickFactLabel}
                            onChange={(e) => setQuickFactLabel(e.target.value)}
                            placeholder="Fact label"
                            className="flex-1 rounded border border-[#C0D6DF] bg-white px-2 py-1 text-xs text-[#23333A]"
                          />
                          <input
                            type="text"
                            value={quickFactValue}
                            onChange={(e) => setQuickFactValue(e.target.value)}
                            placeholder="Value"
                            className="flex-1 rounded border border-[#C0D6DF] bg-white px-2 py-1 text-xs text-[#23333A]"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (quickFactLabel.trim() && quickFactValue.trim()) {
                                void onAddQuickFact(item.ephemeralId, quickFactLabel.trim(), quickFactValue.trim());
                                setQuickFactTargetId(null);
                              }
                            }}
                            className="rounded bg-[#DD6E42] px-2.5 py-1 text-xs font-semibold text-white"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setQuickFactTargetId(null)}
                            className="rounded border border-[#C0D6DF] bg-white px-2 py-1 text-xs text-[#23333A]"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}

                {item.skipped && (
                  <div className="mt-1.5 flex justify-end">
                    <button
                      type="button"
                      onClick={() => onChangeMapping(item.ephemeralId, item.conceptPath || item.match.best?.concept.path || '')}
                      className="text-[11px] font-semibold text-[#DD6E42] hover:underline"
                    >
                      Restore field
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          {/* Blocked & Unsupported Readout */}
          {scanResult && (scanResult.blocked.length > 0 || scanResult.unsupported.length > 0) && (
            <div className="rounded-md border border-[#C0D6DF] bg-[#EAEAEA]/45 p-3 text-[11px] text-[#4F6D7A]">
              <div className="font-semibold text-[#23333A]">Protected / Manual Controls</div>
              <ul className="mt-1 space-y-1">
                {scanResult.blocked.map((b) => (
                  <li key={b.ephemeralId}>
                    <strong className="text-[#23333A]">Blocked:</strong> {b.primaryLabel} — {b.blockedReason}
                  </li>
                ))}
                {scanResult.unsupported.map((u) => (
                  <li key={u.ephemeralId}>
                    <strong className="text-[#23333A]">Unsupported:</strong> {u.primaryLabel} — {u.unsupportedReason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
