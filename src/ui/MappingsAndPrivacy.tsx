import { Shield, Trash2 } from 'lucide-react';
import type { LearnedRule } from '../vault/schema';

interface MappingsAndPrivacyProps {
  rules: LearnedRule[];
  onDeleteRule: (id: string) => void;
  onClearAllRules: () => void;
}

export function MappingsAndPrivacy({ rules, onDeleteRule, onClearAllRules }: MappingsAndPrivacyProps) {
  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-[#DFD9CF] bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EFEAE2] pb-3">
          <div>
            <h2 className="text-base font-semibold text-[#14212B]">Remembered Mappings ({rules.length})</h2>
            <p className="text-xs text-[#51616E]">
              Stores profile concept paths scoped to origin, section, subject, normalized label, and control type — never personal answers.
            </p>
          </div>
          {rules.length > 0 && (
            <button
              type="button"
              onClick={onClearAllRules}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC2626] px-3 py-1.5 text-xs font-medium text-[#991B1B] hover:bg-[#FEF2F2]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear all mappings
            </button>
          )}
        </div>

        {rules.length === 0 ? (
          <p className="mt-4 text-sm text-[#51616E]">
            No remembered mappings yet. Use <strong>Remember here</strong> on any field in the Review Panel to save a scoped rule.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-[#EFEAE2]">
            {rules.map((rule) => (
              <li key={rule.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <div>
                  <div className="font-medium text-[#14212B]">
                    “{rule.normalizedLabel}” → <code className="rounded bg-[#F5F3EE] px-1.5 py-0.5 text-xs text-[#0F766E]">{rule.targetPath}</code>
                  </div>
                  <div className="mt-0.5 text-xs text-[#51616E]">
                    Scope: {rule.scopeOrigin} · Section: {rule.section || 'Any'} · Subject: {rule.subject} · Type: {rule.controlType}
                    {rule.relationNote ? ` · Note: ${rule.relationNote}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteRule(rule.id)}
                  className="inline-flex items-center gap-1 rounded border border-[#DFD9CF] px-2.5 py-1 text-xs text-[#991B1B] hover:bg-[#FEF2F2]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Forget
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-[#DFD9CF] bg-white p-5 shadow-sm">
        <div className="flex items-center gap-2 border-b border-[#EFEAE2] pb-3">
          <Shield className="h-5 w-5 text-[#0F766E]" aria-hidden="true" />
          <h2 className="text-base font-semibold text-[#14212B]">Local Vault, Privacy & Browser Limits</h2>
        </div>
        <div className="mt-3 space-y-2.5 text-sm text-[#3B4A54]">
          <p>
            <strong>Zero external AI or cloud storage:</strong> FormSaathi runs the quantized multilingual MiniLM model locally in a Web Worker with remote model downloads disabled. Personal facts never enter the embedding worker, URL, <code>localStorage</code>, or error logs.
          </p>
          <p>
            <strong>Authenticated local encryption:</strong> Private vaults use PBKDF2-HMAC-SHA-256 (310,000 iterations, random 128-bit salt, non-extractable AES-256-GCM key held only in memory) and bind record ID + schema version as authenticated data.
          </p>
          <p>
            <strong>Important storage limits:</strong> If you forget your passphrase, encrypted data cannot be recovered. Clearing browser site data deletes IndexedDB vaults—export an encrypted backup regularly. Locking cannot protect against malicious scripts running inside the same unlocked browser tab, and once values are filled onto a live website, destination scripts may read them immediately before submission.
          </p>
          <p>
            <strong>Chrome Extension (Optional Live Tab Adapter):</strong> Because ordinary web pages cannot inspect unrelated browser tabs, load the unpacked extension from <code>extension/</code> in <code>chrome://extensions</code> (Developer Mode) after building to inspect and fill live portals with explicit hostname approval.
          </p>
        </div>
      </section>
    </div>
  );
}
