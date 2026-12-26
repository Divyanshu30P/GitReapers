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
import type { ConceptEntry, ModelStatus } from '../matching/types';
import type { ApplyReport, FillPlan, PlannedActionItem } from '../planner/planner';
import type { ScanResult } from '../scanner/types';
import { vaultService } from '../vault/vaultService';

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
  onRememberMapping: (item: PlannedActionItem, relationNote?: string) => Promise<void>;
  onSkipField: (ephemeralId: string) => void;
  onAddQuickFact: (ephemeralId: string, label: string, value: string) => Promise<void>;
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
  onRememberMapping,
  onSkipField,
  onAddQuickFact,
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
      className="rounded-xl border border-[#DFD9CF] bg-white p-4 shadow-sm lg:sticky lg:top-4 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto"
    >
      {/* Header & Model Status */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFEAE2] pb-3">
        <div>
          <h2 className="text-base font-semibold text-[#14212B]">Review & Fill</h2>
          <div className="mt-1 flex items-center gap-1.5 text-xs">
            <Cpu className="h-3.5 w-3.5 text-[#0F766E]" aria-hidden="true" />
            {modelStatus === 'ready' && (
              <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 font-medium text-[#065F46]">
                Local AI ready
              </span>
            )}
            {modelStatus === 'loading' && (
              <span className="rounded-full bg-[#FFFBEB] px-2 py-0.5 font-medium text-[#92400E]">
                Loading model
              </span>
            )}
            {modelStatus === 'rules-only' && (
              <span className="rounded-full bg-[#F5F3EE] px-2 py-0.5 font-medium text-[#51616E]" title={modelError ?? undefined}>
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
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0D5E58] disabled:opacity-60"
          >
            {plan ? <RefreshCw className="h-3.5 w-3.5" /> : <ScanSearch className="h-3.5 w-3.5" />}
            {scanning ? 'Scanning...' : plan ? 'Rescan' : 'Scan Form'}
          </button>

          {canUndo && (
            <button
              type="button"
              onClick={onUndo}
              className="inline-flex items-center gap-1 rounded-lg border border-[#DFD9CF] px-2.5 py-1.5 text-xs font-medium text-[#14212B] hover:bg-[#FAF8F5]"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo batch
            </button>
          )}
        </div>
      </div>

      {/* Live fill disclosure */}
      <div className="mt-3 rounded-lg bg-[#FAF8F5] px-3 py-2 text-[11px] text-[#51616E]">
        <strong className="text-[#14212B]">Review before filling:</strong> Destination scripts on live websites can read filled values immediately, even before submission. Undo cannot revoke data already transmitted by a live page.
      </div>

      {allEligibleHandled && (
        <div role="status" className="mt-3 flex items-center gap-2 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2.5 text-xs font-medium text-[#065F46]">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          Review complete — verified fills applied. Inspect the form and submit manually when ready.
        </div>
      )}

      {!plan ? (
        <div className="py-8 text-center text-sm text-[#51616E]">
          Click <strong>Scan Form</strong> to discover fields on the active form using local semantic matching.
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {/* Action Bar */}
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[#EFEAE2] bg-[#FAF8F5] px-3 py-2">
            <span className="text-xs text-[#14212B]">
              <strong>{approvedCount}</strong> approved to fill
            </span>
            <button
              type="button"
              disabled={approvedCount === 0}
              onClick={onFillApproved}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0D5E58] disabled:bg-[#C7BFB3]"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Fill approved ({approvedCount})
            </button>
          </div>

          {/* Field Cards */}
          {plan.items.map((item) => {
            const badgeStyle =
              item.statusColor === 'green'
                ? 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]'
                : item.statusColor === 'amber'
                  ? 'bg-[#FFFBEB] text-[#92400E] border-[#FCD34D]'
                  : item.statusColor === 'red'
                    ? 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]'
                    : 'bg-[#F5F3EE] text-[#51616E] border-[#DFD9CF]';

            return (
              <div
                key={item.ephemeralId}
                className={`rounded-lg border p-3 text-xs transition-colors ${
                  item.skipped ? 'border-[#EFEAE2] bg-[#FAF8F5] opacity-70' : 'border-[#DFD9CF] bg-white'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onJumpToField(item.ephemeralId)}
                      className="text-left font-semibold text-[#14212B] hover:text-[#0F766E] hover:underline"
                    >
                      {item.descriptor.primaryLabel}
                    </button>
                    <div className="text-[11px] text-[#51616E]">
                      {item.descriptor.sectionHeading || item.descriptor.fieldsetLegend || 'General'} · {item.descriptor.controlKind}
                      {item.descriptor.constraints.required ? ' · Required' : ''}
                    </div>
                  </div>

                  <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badgeStyle}`}>
                    {item.statusColor === 'green' && <CheckCircle2 className="h-3 w-3" />}
                    {item.statusColor === 'amber' && <AlertTriangle className="h-3 w-3" />}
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
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded bg-[#FAF8F5] px-2.5 py-1.5">
                      <div>
                        <span className="text-[#51616E]">Fact: </span>
                        <code className="font-mono text-[11px] font-medium text-[#0F766E]">
                          {item.conceptPath || 'Unmapped'}
                        </code>
                      </div>
                      <div className="font-mono text-[11px] text-[#14212B]" title="Masked preview">
                        {item.maskedPreview}
                      </div>
                    </div>

                    <div className="mt-1.5 text-[11px] text-[#51616E]">
                      <strong>Why:</strong> {item.match.reason}
                    </div>

                    {item.conversionNote && (
                      <div className="mt-1 rounded bg-[#F0FDFA] px-2 py-1 text-[11px] text-[#0F766E]">
                        <strong>Transform:</strong> {item.conversionNote}
                      </div>
                    )}

                    {item.warning && (
                      <div className="mt-1 rounded bg-[#FFFBEB] px-2 py-1 text-[11px] text-[#92400E]">
                        {item.warning}
                      </div>
                    )}

                    {item.validationError && (
                      <div className="mt-1 rounded bg-[#FEF2F2] px-2 py-1 text-[11px] text-[#991B1B]">
                        {item.validationError}
                      </div>
                    )}

                    {/* Document preview if image or prepared file */}
                    {item.isFile && item.preparedDocument && (
                      <div className="mt-2 rounded border border-[#EFEAE2] bg-[#FAF8F5] p-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-medium text-[#14212B]">
                            <FileText className="h-3.5 w-3.5 text-[#0F766E]" />
                            {item.preparedDocument.originalBytes.toLocaleString()} B →{' '}
                            {item.preparedDocument.outputBytes.toLocaleString()} B ({item.preparedDocument.outputMime})
                          </div>
                          {item.preparedDocument.ok && (
                            <button
                              type="button"
                              onClick={() => downloadPreparedCopy(item)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0F766E] hover:underline"
                            >
                              <Download className="h-3 w-3" /> Save copy
                            </button>
                          )}
                        </div>
                        {previewUrls[item.ephemeralId] && (
                          <img
                            src={previewUrls[item.ephemeralId]}
                            alt={`Prepared preview for ${item.descriptor.primaryLabel}`}
                            className="mt-2 max-h-24 rounded border border-[#DFD9CF] object-contain"
                          />
                        )}
                      </div>
                    )}

                    {/* Guardian quick disambiguation when guardian is blank */}
                    {item.conceptPath === 'family.guardianName' && item.validationError && (
                      <div className="mt-2 flex flex-wrap gap-1.5 rounded bg-[#FFFBEB] p-2">
                        <span className="text-[11px] text-[#92400E]">Use Father as Guardian here?</span>
                        <button
                          type="button"
                          onClick={() => {
                            onChangeMapping(item.ephemeralId, 'family.fatherName');
                            void onRememberMapping(
                              { ...item, conceptPath: 'family.fatherName' },
                              'Father confirmed as Guardian',
                            );
                          }}
                          className="rounded bg-[#0F766E] px-2 py-0.5 text-[11px] font-medium text-white"
                        >
                          Use Father & remember
                        </button>
                      </div>
                    )}

                    {/* Controls row */}
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#EFEAE2] pt-2">
                      <label className="flex items-center gap-1.5 font-medium text-[#14212B]">
                        <input
                          type="checkbox"
                          checked={item.approved}
                          disabled={Boolean(item.validationError) || !item.conceptPath}
                          onChange={(e) => onToggleApprove(item.ephemeralId, e.target.checked)}
                          className="h-3.5 w-3.5 accent-[#0F766E]"
                        />
                        Approve fill
                      </label>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          aria-label={`Choose another fact for ${item.descriptor.primaryLabel}`}
                          value={item.conceptPath}
                          onChange={(e) => onChangeMapping(item.ephemeralId, e.target.value)}
                          className="max-w-[155px] rounded border border-[#DFD9CF] bg-white px-1.5 py-1 text-[11px]"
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
                          className="inline-flex items-center gap-0.5 rounded border border-[#DFD9CF] px-1.5 py-1 text-[11px] text-[#14212B] hover:bg-[#FAF8F5]"
                        >
                          <Plus className="h-3 w-3" /> Add fact
                        </button>

                        {item.conceptPath && (
                          <button
                            type="button"
                            onClick={() => void onRememberMapping(item)}
                            title="Remember this mapping for this context"
                            className="inline-flex items-center gap-0.5 rounded border border-[#DFD9CF] px-1.5 py-1 text-[11px] text-[#0F766E] hover:bg-[#F0FDFA]"
                          >
                            <BookmarkPlus className="h-3 w-3" /> Remember
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => onSkipField(item.ephemeralId)}
                          className="inline-flex items-center gap-0.5 rounded border border-[#DFD9CF] px-1.5 py-1 text-[11px] text-[#51616E] hover:bg-[#FAF8F5]"
                        >
                          <SkipForward className="h-3 w-3" /> Skip
                        </button>
                      </div>
                    </div>

                    {quickFactTargetId === item.ephemeralId && (
                      <div className="mt-2 space-y-1.5 rounded border border-[#0F766E] bg-[#F0FDFA] p-2">
                        <div className="text-[11px] font-semibold text-[#0F766E]">Add custom fact & map here</div>
                        <div className="flex flex-wrap gap-1.5">
                          <input
                            type="text"
                            value={quickFactLabel}
                            onChange={(e) => setQuickFactLabel(e.target.value)}
                            placeholder="Fact label"
                            className="flex-1 rounded border border-[#DFD9CF] bg-white px-2 py-1 text-xs"
                          />
                          <input
                            type="text"
                            value={quickFactValue}
                            onChange={(e) => setQuickFactValue(e.target.value)}
                            placeholder="Value"
                            className="flex-1 rounded border border-[#DFD9CF] bg-white px-2 py-1 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (quickFactLabel.trim() && quickFactValue.trim()) {
                                void onAddQuickFact(item.ephemeralId, quickFactLabel.trim(), quickFactValue.trim());
                                setQuickFactTargetId(null);
                              }
                            }}
                            className="rounded bg-[#0F766E] px-2.5 py-1 text-xs font-medium text-white"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setQuickFactTargetId(null)}
                            className="rounded border border-[#DFD9CF] bg-white px-2 py-1 text-xs"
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
                      className="text-[11px] text-[#0F766E] hover:underline"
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
            <div className="rounded-lg border border-[#EFEAE2] bg-[#FAF8F5] p-3 text-[11px] text-[#51616E]">
              <div className="font-semibold text-[#14212B]">Protected / Manual Controls</div>
              <ul className="mt-1 space-y-1">
                {scanResult.blocked.map((b) => (
                  <li key={b.ephemeralId}>
                    <strong>Blocked:</strong> {b.primaryLabel} — {b.blockedReason}
                  </li>
                ))}
                {scanResult.unsupported.map((u) => (
                  <li key={u.ephemeralId}>
                    <strong>Unsupported:</strong> {u.primaryLabel} — {u.unsupportedReason}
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
