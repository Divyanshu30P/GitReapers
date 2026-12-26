import { Eye, EyeOff, FileCode2, RefreshCw, Shuffle, Sparkles, Tag, Trash2, Upload } from 'lucide-react';
import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { PRACTICE_FORMS, UNSEEN_HELD_OUT_HTML, type PracticeFieldSpec, type PracticeFixtureId } from '../fixtures/forms';
import { importHtmlSafely } from '../scanner/htmlImporter';
import type { ImportedFormModel } from '../scanner/types';

interface FormLabProps {
  formRootRef: React.RefObject<HTMLDivElement | null>;
  activeFixture: PracticeFixtureId;
  onSelectFixture: (id: PracticeFixtureId) => void;
  onFormStructureChanged: () => void;
  onClearPracticeForm: () => void;
}

export function FormLab({
  formRootRef,
  activeFixture,
  onSelectFixture,
  onFormStructureChanged,
  onClearPracticeForm,
}: FormLabProps) {
  const [shuffledOrder, setShuffledOrder] = useState<number[]>([]);
  const [useAltLabels, setUseAltLabels] = useState(false);
  const [showConditional, setShowConditional] = useState(false);
  const [formResetNonce, setFormResetNonce] = useState(0);

  const [htmlInput, setHtmlInput] = useState(UNSEEN_HELD_OUT_HTML);
  const [importedModel, setImportedModel] = useState<ImportedFormModel | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const currentSpec = activeFixture !== 'unseen-import' ? PRACTICE_FORMS[activeFixture] : null;

  const displayedSections = useMemo(() => {
    if (!currentSpec) return [];
    return currentSpec.sections.map((sec, sIdx) => {
      const visibleFields = sec.fields.filter((f) => showConditional || !f.conditional);
      if (shuffledOrder.length === 0) return { ...sec, fields: visibleFields };
      // Deterministic shuffle per section based on shuffledOrder seed
      const seed = shuffledOrder[sIdx % shuffledOrder.length] ?? 1;
      const copy = [...visibleFields];
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = (i * 7 + seed) % (i + 1);
        [copy[i], copy[j]] = [copy[j]!, copy[i]!];
      }
      return { ...sec, fields: copy };
    });
  }, [currentSpec, shuffledOrder, showConditional]);

  const handleShuffle = () => {
    setShuffledOrder([
      Math.floor(Math.random() * 100) + 1,
      Math.floor(Math.random() * 100) + 2,
      Math.floor(Math.random() * 100) + 3,
    ]);
    setTimeout(onFormStructureChanged, 40);
  };

  const handleToggleLabels = () => {
    setUseAltLabels((v) => !v);
    setTimeout(onFormStructureChanged, 40);
  };

  const handleToggleConditional = () => {
    setShowConditional((v) => !v);
    setTimeout(onFormStructureChanged, 40);
  };

  const handleClear = () => {
    setFormResetNonce((n) => n + 1);
    onClearPracticeForm();
  };

  const runHtmlImport = async (html: string) => {
    setImporting(true);
    setImportError(null);
    try {
      const model = await importHtmlSafely(html);
      setImportedModel(model);
      onSelectFixture('unseen-import');
      setTimeout(onFormStructureChanged, 60);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to parse HTML');
    } finally {
      setImporting(false);
    }
  };

  const handleUploadHtml = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setHtmlInput(text);
    await runHtmlImport(text);
  };

  const renderField = (field: PracticeFieldSpec) => {
    const labelText = useAltLabels && field.altLabel ? field.altLabel : field.label;
    const domId = `practice-${field.id}-${formResetNonce}`;

    if (field.tag === 'custom-widget') {
      return (
        <div key={field.id} className="space-y-1">
          <div className="text-sm font-medium text-[#14212B]">{labelText}</div>
          <div
            contentEditable
            suppressContentEditableWarning
            role="textbox"
            aria-label={labelText}
            className="min-h-[64px] rounded-md border border-dashed border-[#C0D6DF] bg-[#EAEAEA]/35 px-3 py-2 text-sm text-[#23333A]"
          />
          {field.helperText && <small className="block text-xs text-[#4F6D7A]">{field.helperText}</small>}
        </div>
      );
    }

    if (field.tag === 'select') {
      return (
        <div key={field.id} className="space-y-1">
          <label htmlFor={domId} className="block text-sm font-medium text-[#23333A]">
            {labelText}
            {field.required && <span className="ml-1 text-[#DC2626]">*</span>}
          </label>
          <select
            id={domId}
            name={field.name}
            required={field.required}
            defaultValue=""
            className="w-full rounded-md border border-[#C0D6DF] bg-white px-3 py-2 text-sm text-[#23333A] focus:border-[#DD6E42]"
          >
            {(field.options ?? []).map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          {field.helperText && <small className="block text-xs text-[#4F6D7A]">{field.helperText}</small>}
        </div>
      );
    }

    if (field.type === 'checkbox') {
      return (
        <div key={field.id} className="space-y-1 pt-1">
          <label className="flex items-start gap-2 text-sm text-[#23333A]">
            <input type="checkbox" name={field.name} className="mt-1 h-4 w-4 accent-[#DD6E42]" />
            <span>{labelText}</span>
          </label>
        </div>
      );
    }

    return (
      <div key={field.id} className="space-y-1">
        {!field.ariaOnly && (
          <label htmlFor={domId} className="block text-sm font-medium text-[#23333A]">
            {labelText}
            {field.required && <span className="ml-1 text-[#DC2626]">*</span>}
          </label>
        )}
        <input
          id={domId}
          type={field.type ?? 'text'}
          name={field.name}
          autoComplete={field.autocomplete}
          placeholder={field.ariaOnly ? `${labelText} (ARIA-only)` : field.placeholder}
          aria-label={field.ariaOnly ? labelText : undefined}
          required={field.required}
          maxLength={field.maxLength}
          accept={field.accept}
          className="w-full rounded-md border border-[#C0D6DF] bg-white px-3 py-2 text-sm text-[#23333A] focus:border-[#DD6E42] file:mr-3 file:rounded file:border-0 file:bg-[#E8DAB2]/70 file:px-3 file:py-1 file:text-xs file:font-semibold file:text-[#23333A]"
        />
        {field.helperText && <small className="block text-xs text-[#4F6D7A]">{field.helperText}</small>}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="fs-reactive rounded-lg border border-[#C0D6DF] bg-white/95 p-4 shadow-xs backdrop-blur-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Practice form fixtures">
            {(
              [
                ['scholarship', '1. Scholarship'],
                ['internship', '2. Internship'],
                ['exam', '3. Exam Registration'],
                ['unseen-import', '4. HTML Import Lab'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={activeFixture === id}
                onClick={() => {
                  onSelectFixture(id);
                  if (id === 'unseen-import' && !importedModel) {
                    void runHtmlImport(htmlInput);
                  } else {
                    setTimeout(onFormStructureChanged, 40);
                  }
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeFixture === id
                    ? 'bg-[#4F6D7A] text-white'
                    : 'border border-[#C0D6DF] bg-[#EAEAEA]/45 text-[#23333A] hover:border-[#DD6E42] hover:bg-[#E8DAB2]/45'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {activeFixture !== 'unseen-import' && (
              <>
                <button
                  type="button"
                  onClick={handleShuffle}
                  className="inline-flex items-center gap-1 rounded-md border border-[#C0D6DF] px-2.5 py-1.5 text-xs font-medium text-[#23333A] hover:border-[#DD6E42] hover:bg-[#EAEAEA]/45"
                >
                  <Shuffle className="h-3.5 w-3.5" />
                  Shuffle fields
                </button>
                <button
                  type="button"
                  onClick={handleToggleLabels}
                  className="inline-flex items-center gap-1 rounded-md border border-[#C0D6DF] px-2.5 py-1.5 text-xs font-medium text-[#23333A] hover:border-[#DD6E42] hover:bg-[#EAEAEA]/45"
                >
                  <Tag className="h-3.5 w-3.5" />
                  {useAltLabels ? 'Standard labels' : 'Change labels'}
                </button>
                <button
                  type="button"
                  onClick={handleToggleConditional}
                  className="inline-flex items-center gap-1 rounded-md border border-[#C0D6DF] px-2.5 py-1.5 text-xs font-medium text-[#23333A] hover:border-[#DD6E42] hover:bg-[#EAEAEA]/45"
                >
                  {showConditional ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  {showConditional ? 'Hide conditional fields' : 'Show conditional fields'}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex items-center gap-1 rounded-md border border-[#C0D6DF] px-2.5 py-1.5 text-xs font-medium text-[#4F6D7A] hover:border-[#4F6D7A] hover:text-[#23333A]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear practice form
            </button>
          </div>
        </div>

        {activeFixture === 'unseen-import' && (
          <div className="mt-4 space-y-3 border-t border-[#C0D6DF]/70 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#23333A]">
                <FileCode2 className="h-4 w-4 text-[#DD6E42]" />
                Safe Local HTML Reconstruction (Parsed via parse5 in Web Worker)
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setHtmlInput(UNSEEN_HELD_OUT_HTML);
                    void runHtmlImport(UNSEEN_HELD_OUT_HTML);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[#C0D6DF] px-2.5 py-1 text-xs font-medium text-[#23333A] hover:border-[#DD6E42] hover:bg-[#E8DAB2]/45"
                >
                  <Sparkles className="h-3.5 w-3.5 text-[#DD6E42]" />
                  Load unseen held-out fixture
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".html,.htm,text/html"
                  onChange={handleUploadHtml}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-md border border-[#C0D6DF] px-2.5 py-1 text-xs font-medium text-[#23333A] hover:border-[#DD6E42] hover:bg-[#E8DAB2]/45"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Upload .html
                </button>
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void runHtmlImport(htmlInput)}
                  className="inline-flex items-center gap-1 rounded-md bg-[#DD6E42] px-3 py-1 text-xs font-semibold text-white hover:bg-[#C95C31] disabled:opacity-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {importing ? 'Parsing...' : 'Parse & Preview Safely'}
                </button>
              </div>
            </div>
            <textarea
              aria-label="Paste arbitrary HTML form snippet"
              rows={4}
              value={htmlInput}
              onChange={(e) => setHtmlInput(e.target.value)}
              className="w-full rounded-md border border-[#C0D6DF] bg-[#EAEAEA]/35 p-2.5 font-mono text-xs text-[#23333A] focus:border-[#DD6E42] focus:bg-white"
            />
            {importError && (
              <div role="alert" className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
                {importError}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Rendered Target Form Surface */}
      <div
        ref={formRootRef}
        key={`${activeFixture}-${formResetNonce}`}
        className="fs-reactive rounded-lg border border-[#C0D6DF] bg-white/95 p-5 shadow-xs backdrop-blur-xs"
      >
        {activeFixture !== 'unseen-import' && currentSpec ? (
          <form onSubmit={(e) => e.preventDefault()} className="space-y-6">
            <div className="border-b border-[#C0D6DF]/70 pb-3">
              <div className="inline-flex items-center gap-1.5 rounded bg-[#E8DAB2]/75 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#23333A]">
                Practice Form · Never submits externally
              </div>
              <h2 className="mt-1.5 text-lg font-bold tracking-tight text-[#23333A]">{currentSpec.title}</h2>
              <p className="text-xs text-[#4F6D7A]">{currentSpec.subtitle}</p>
            </div>

            {displayedSections.map((sec) => (
              <fieldset key={sec.id} data-repeat-row={sec.repeatRow ? 'true' : undefined} className="space-y-3 rounded-md border border-[#C0D6DF]/80 bg-[#C0D6DF]/15 p-4">
                <legend className="px-1.5 text-sm font-semibold text-[#23333A]">
                  {sec.legend || sec.heading}
                </legend>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {sec.fields.map(renderField)}
                </div>
              </fieldset>
            ))}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#C0D6DF]/70 pt-3">
              <span className="text-xs text-[#4F6D7A]">
                Practice target form only (never submits). To save your personal details, use the <strong className="text-[#23333A]">Profile</strong> tab.
              </span>
              <button
                type="submit"
                disabled
                className="cursor-not-allowed rounded-md border border-[#C0D6DF] bg-[#EAEAEA] px-4 py-2 text-xs font-semibold text-[#4F6D7A]"
              >
                Practice Form — Submit Disabled
              </button>
            </div>
          </form>
        ) : importedModel ? (
          <form onSubmit={(e) => e.preventDefault()} className="space-y-5">
            <div className="border-b border-[#C0D6DF]/70 pb-3">
              <div className="inline-flex items-center gap-1.5 rounded border border-[#DD6E42]/40 bg-[#E8DAB2]/75 px-2.5 py-0.5 text-[11px] font-semibold text-[#23333A]">
                Local Inert Preview — Scripts, Hidden Inputs & External Targets Stripped
              </div>
              <h2 className="mt-1.5 text-lg font-bold tracking-tight text-[#23333A]">{importedModel.title}</h2>
              <ul className="mt-1.5 list-disc pl-4 text-xs text-[#4F6D7A]">
                {importedModel.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>

            {importedModel.sections.map((sec) => (
              <fieldset key={sec.id} className="space-y-3 rounded-md border border-[#C0D6DF]/80 bg-[#C0D6DF]/15 p-4">
                <legend className="px-1.5 text-sm font-semibold text-[#23333A]">
                  {sec.legend || sec.heading}
                </legend>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {sec.elements.map((el) => {
                    const domId = `imp-${el.ephemeralId}-${formResetNonce}`;
                    if (el.tag === 'select') {
                      return (
                        <div key={el.ephemeralId} className="space-y-1">
                          <label htmlFor={domId} className="block text-sm font-medium text-[#23333A]">
                            {el.label}
                          </label>
                          <select
                            id={domId}
                            name={el.name}
                            required={el.required}
                            defaultValue=""
                            className="w-full rounded-md border border-[#C0D6DF] bg-white px-3 py-2 text-sm text-[#23333A] focus:border-[#DD6E42]"
                          >
                            {el.options.map((o, idx) => (
                              <option key={`${o.value}-${idx}`} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                          {el.helperText && <small className="block text-xs text-[#4F6D7A]">{el.helperText}</small>}
                        </div>
                      );
                    }
                    if (el.tag === 'textarea') {
                      return (
                        <div key={el.ephemeralId} className="space-y-1 sm:col-span-2">
                          <label htmlFor={domId} className="block text-sm font-medium text-[#23333A]">
                            {el.label}
                          </label>
                          <textarea
                            id={domId}
                            name={el.name}
                            required={el.required}
                            maxLength={el.maxLength}
                            placeholder={el.placeholder}
                            rows={2}
                            className="w-full rounded-md border border-[#C0D6DF] bg-white px-3 py-2 text-sm text-[#23333A] focus:border-[#DD6E42]"
                          />
                          {el.helperText && <small className="block text-xs text-[#4F6D7A]">{el.helperText}</small>}
                        </div>
                      );
                    }
                    return (
                      <div key={el.ephemeralId} className="space-y-1">
                        <label htmlFor={domId} className="block text-sm font-medium text-[#23333A]">
                          {el.label}
                        </label>
                        <input
                          id={domId}
                          type={el.type}
                          name={el.name}
                          autoComplete={el.autocomplete}
                          placeholder={el.placeholder}
                          required={el.required}
                          disabled={el.disabled}
                          readOnly={el.readOnly}
                          pattern={el.pattern}
                          min={el.min}
                          max={el.max}
                          step={el.step}
                          minLength={el.minLength}
                          maxLength={el.maxLength}
                          accept={el.accept}
                          className="w-full rounded-md border border-[#C0D6DF] bg-white px-3 py-2 text-sm text-[#23333A] focus:border-[#DD6E42]"
                        />
                        {el.helperText && <small className="block text-xs text-[#4F6D7A]">{el.helperText}</small>}
                      </div>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </form>
        ) : (
          <p className="text-sm text-[#4F6D7A]">Paste or upload HTML above to construct a safe local preview.</p>
        )}
      </div>
    </div>
  );
}
