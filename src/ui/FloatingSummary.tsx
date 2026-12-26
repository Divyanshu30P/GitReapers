import { AlertTriangle, CheckCircle2, Clock, Crosshair, FileCheck2, Play, RotateCcw, Square, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { MetricsSummary } from '../planner/planner';

interface FloatingSummaryProps {
  metrics: MetricsSummary;
  issueIds: string[];
  onJumpToField: (ephemeralId: string) => void;
}

export function FloatingSummary({ metrics, issueIds, onJumpToField }: FloatingSummaryProps) {
  const [issueCursor, setIssueCursor] = useState(0);
  const [manualRunning, setManualRunning] = useState(false);
  const [manualElapsedSec, setManualElapsedSec] = useState<number | null>(null);
  const [manualStart, setManualStart] = useState<number | null>(null);

  useEffect(() => {
    if (!manualRunning || manualStart === null) return;
    const id = setInterval(() => {
      setManualElapsedSec(Math.round((Date.now() - manualStart) / 1000));
    }, 500);
    return () => clearInterval(id);
  }, [manualRunning, manualStart]);

  const handleNextIssue = () => {
    if (issueIds.length === 0) return;
    const idx = issueCursor % issueIds.length;
    onJumpToField(issueIds[idx]!);
    setIssueCursor((idx + 1) % issueIds.length);
  };

  const toggleManualTimer = () => {
    if (!manualRunning) {
      setManualStart(Date.now());
      setManualElapsedSec(0);
      setManualRunning(true);
    } else {
      setManualRunning(false);
    }
  };

  return (
    <section
      aria-label="Automation metrics summary"
      data-formsaathi-ui="true"
      className="rounded-xl border border-[#DFD9CF] bg-white p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFEAE2] pb-3">
        <div>
          <h2 className="text-sm font-semibold text-[#14212B]">Automation Summary</h2>
          <p className="text-xs text-[#51616E]">
            Non-file fills: <strong className="text-[#14212B]">{metrics.verifiedNonFileFills}/{metrics.initiallyEmptyNonFileTargets}</strong>
            {' · '}
            Files attached: <strong className="text-[#14212B]">{metrics.verifiedFileAttachments}/{metrics.initiallyEmptyFileTargets}</strong>
          </p>
        </div>

        {issueIds.length > 0 && (
          <button
            type="button"
            onClick={handleNextIssue}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F766E] px-2.5 py-1.5 text-xs font-medium text-[#0F766E] hover:bg-[#F0FDFA]"
          >
            <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
            Next issue ({issueIds.length})
          </button>
        )}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
        <div className="flex items-center gap-1.5 rounded-lg bg-[#ECFDF5] px-2.5 py-2 text-[#065F46]">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <div className="font-semibold">{metrics.greenCount}</div>
            <div className="text-[11px]">Verified/Ready</div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 rounded-lg bg-[#FFFBEB] px-2.5 py-2 text-[#92400E]">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <div className="font-semibold">{metrics.amberCount}</div>
            <div className="text-[11px]">Review</div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 rounded-lg bg-[#FEF2F2] px-2.5 py-2 text-[#991B1B]">
          <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <div className="font-semibold">{metrics.redCount}</div>
            <div className="text-[11px]">Missing/Invalid</div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 rounded-lg bg-[#F5F3EE] px-2.5 py-2 text-[#3B4A54]">
          <FileCheck2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <div className="font-semibold">{metrics.skippedCount}</div>
            <div className="text-[11px]">Skipped</div>
          </div>
        </div>
        <div className="flex items-center gap-1.5 rounded-lg bg-[#F5F3EE] px-2.5 py-2 text-[#3B4A54]">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <div>
            <div className="font-semibold">{metrics.unsupportedCount}</div>
            <div className="text-[11px]">Unsupported</div>
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#EFEAE2] pt-2.5 text-xs text-[#51616E]">
        <div className="flex items-center gap-1.5" title="Formula: max(0, 8 × verified fills + 30 × verified attachments − elapsed seconds)">
          <Clock className="h-3.5 w-3.5 text-[#0F766E]" aria-hidden="true" />
          <span>
            Est. saved: <strong className="text-[#14212B]">{metrics.estimatedSecondsSaved}s</strong>
            {' '}
            <span className="text-[11px]">(8s/field + 30s/doc − {metrics.elapsedSeconds}s elapsed)</span>
          </span>
        </div>

        <div className="flex items-center gap-2">
          {manualElapsedSec !== null && (
            <span className="rounded bg-[#F5F3EE] px-2 py-0.5 font-mono text-[11px] text-[#14212B]">
              Manual trial: {manualElapsedSec}s
            </span>
          )}
          <button
            type="button"
            onClick={toggleManualTimer}
            className="inline-flex items-center gap-1 rounded border border-[#DFD9CF] px-2 py-1 text-[11px] font-medium text-[#14212B] hover:bg-[#FAF8F5]"
          >
            {manualRunning ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            {manualRunning ? 'Stop manual trial' : 'Time manual trial'}
          </button>
          {manualElapsedSec !== null && !manualRunning && (
            <button
              type="button"
              onClick={() => setManualElapsedSec(null)}
              aria-label="Reset manual timer"
              className="rounded border border-[#DFD9CF] p-1 text-[#51616E] hover:bg-[#FAF8F5]"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
