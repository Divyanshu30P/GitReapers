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
      className="fs-reactive overflow-hidden rounded-lg border border-[#C0D6DF] bg-white/95 shadow-xs backdrop-blur-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#C0D6DF]/70 bg-[#4F6D7A] px-4 py-2.5 text-white">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-mono text-xs font-semibold uppercase tracking-wider text-[#E8DAB2]">
            Automation Summary
          </h2>
          <p className="fs-tabular text-xs text-[#EAEAEA]">
            Non-file fills:{' '}
            <strong className="font-mono text-white">
              {metrics.verifiedNonFileFills}/{metrics.initiallyEmptyNonFileTargets}
            </strong>
            {' · '}
            Files attached:{' '}
            <strong className="font-mono text-white">
              {metrics.verifiedFileAttachments}/{metrics.initiallyEmptyFileTargets}
            </strong>
          </p>
        </div>

        {issueIds.length > 0 && (
          <button
            type="button"
            onClick={handleNextIssue}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#E8DAB2] px-2.5 py-1 text-xs font-semibold text-[#23333A] transition-colors hover:bg-white"
          >
            <Crosshair className="h-3.5 w-3.5 text-[#DD6E42]" aria-hidden="true" />
            Next issue ({issueIds.length})
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 divide-y divide-[#C0D6DF]/50 text-xs sm:grid-cols-5 sm:divide-x sm:divide-y-0">
        <div className="flex items-center gap-2 bg-[#ECFDF5]/60 px-3 py-2.5 text-[#065F46]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#059669]" aria-hidden="true" />
          <div>
            <div className="fs-tabular font-mono text-sm font-bold">{metrics.greenCount}</div>
            <div className="text-[11px] text-[#4F6D7A]">Verified/Ready</div>
          </div>
        </div>
        <div className="flex items-center gap-2 px-3 py-2.5 text-[#92400E]">
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#DD6E42]" aria-hidden="true" />
          <div>
            <div className="fs-tabular font-mono text-sm font-bold">{metrics.amberCount}</div>
            <div className="text-[11px] text-[#4F6D7A]">Review</div>
          </div>
        </div>
        <div className="flex items-center gap-2 px-3 py-2.5 text-[#991B1B]">
          <XCircle className="h-4 w-4 shrink-0 text-[#DC2626]" aria-hidden="true" />
          <div>
            <div className="fs-tabular font-mono text-sm font-bold">{metrics.redCount}</div>
            <div className="text-[11px] text-[#4F6D7A]">Missing/Invalid</div>
          </div>
        </div>
        <div className="flex items-center gap-2 px-3 py-2.5 text-[#23333A]">
          <FileCheck2 className="h-4 w-4 shrink-0 text-[#4F6D7A]" aria-hidden="true" />
          <div>
            <div className="fs-tabular font-mono text-sm font-bold">{metrics.skippedCount}</div>
            <div className="text-[11px] text-[#4F6D7A]">Skipped</div>
          </div>
        </div>
        <div className="flex items-center gap-2 px-3 py-2.5 text-[#23333A]">
          <AlertTriangle className="h-4 w-4 shrink-0 text-[#4F6D7A]" aria-hidden="true" />
          <div>
            <div className="fs-tabular font-mono text-sm font-bold">{metrics.unsupportedCount}</div>
            <div className="text-[11px] text-[#4F6D7A]">Unsupported</div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#C0D6DF]/60 bg-[#C0D6DF]/20 px-4 py-2 text-xs text-[#4F6D7A]">
        <div className="flex items-center gap-1.5" title="Formula: max(0, 8 × verified fills + 30 × verified attachments − elapsed seconds)">
          <Clock className="h-3.5 w-3.5 text-[#DD6E42]" aria-hidden="true" />
          <span>
            Est. saved:{' '}
            <strong className="fs-tabular font-mono text-[#23333A]">{metrics.estimatedSecondsSaved}s</strong>{' '}
            <span className="text-[11px]">(8s/field + 30s/doc − {metrics.elapsedSeconds}s elapsed)</span>
          </span>
        </div>

        <div className="flex items-center gap-2">
          {manualElapsedSec !== null && (
            <span className="fs-tabular rounded border border-[#C0D6DF] bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-[#23333A]">
              Manual trial: {manualElapsedSec}s
            </span>
          )}
          <button
            type="button"
            onClick={toggleManualTimer}
            className="inline-flex items-center gap-1 rounded border border-[#C0D6DF] bg-white px-2.5 py-1 text-[11px] font-medium text-[#23333A] hover:border-[#DD6E42] hover:bg-[#E8DAB2]/40"
          >
            {manualRunning ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            {manualRunning ? 'Stop manual trial' : 'Time manual trial'}
          </button>
          {manualElapsedSec !== null && !manualRunning && (
            <button
              type="button"
              onClick={() => setManualElapsedSec(null)}
              aria-label="Reset manual timer"
              className="rounded border border-[#C0D6DF] bg-white p-1 text-[#4F6D7A] hover:border-[#4F6D7A] hover:text-[#23333A]"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
