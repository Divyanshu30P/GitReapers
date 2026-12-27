import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, Download, FileText, Lock, Plus, Save, Sparkles, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { extractProfileFromPdfFile, type ExtractedProfileResult } from '../documents/profileExtractor';
import {
  CURRENT_VAULT_VERSION,
  ProfileSchema,
  listMissingProfileFacts,
  type DocumentRecord,
  type Profile,
} from '../vault/schema';
import type { VaultMode } from '../vault/vaultService';

interface ProfileEditorProps {
  mode: VaultMode;
  profile: Profile;
  onSaveProfile: (next: Profile) => Promise<void>;
  onUploadDocument: (kind: DocumentRecord['kind'], file: File) => Promise<void>;
  onLockVault: () => void;
  onExportBackup: () => Promise<void>;
  onImportBackup: (file: File, passphrase: string) => Promise<void>;
  onDeleteVault: () => Promise<void>;
}

export function ProfileEditor({
  mode,
  profile,
  onSaveProfile,
  onUploadDocument,
  onLockVault,
  onExportBackup,
  onImportBackup,
  onDeleteVault,
}: ProfileEditorProps) {
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [importPassphrase, setImportPassphrase] = useState('');
  const [showImportBox, setShowImportBox] = useState(false);
  const [extractingPdf, setExtractingPdf] = useState(false);
  const [extractedPdf, setExtractedPdf] = useState<{ fileName: string; result: ExtractedProfileResult } | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const pdfExtractInputRef = useRef<HTMLInputElement | null>(null);

  const {
    register,
    control,
    handleSubmit,
    reset,
    watch,
    setValue,
    getValues,
    formState: { errors, isDirty },
  } = useForm<Profile>({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    resolver: zodResolver(ProfileSchema as any) as any,
    defaultValues: profile,
  });

  useEffect(() => {
    reset(profile);
  }, [profile, reset]);

  const eduArray = useFieldArray({ control, name: 'education' });
  const customFactsArray = useFieldArray({ control, name: 'customFacts' });
  const contactsArray = useFieldArray({ control, name: 'family.additionalContacts' });

  const watchedProfile = watch();
  const missingFacts = listMissingProfileFacts(watchedProfile);

  const onSubmit = async (data: Profile) => {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const perm = data.addresses?.permanent;
      const hasPerm =
        perm &&
        Boolean(
          perm.line1?.trim() ||
            perm.line2?.trim() ||
            perm.city?.trim() ||
            perm.state?.trim() ||
            perm.postalCode?.trim(),
        );
      const normalized: Profile = {
        ...data,
        version: CURRENT_VAULT_VERSION,
        addresses: {
          ...data.addresses,
          current: data.addresses?.current ? { ...data.addresses.current, id: 'current' } : null,
          permanent: hasPerm && perm ? { ...perm, id: 'permanent' } : null,
        },
        documents: profile.documents,
      };
      await onSaveProfile(normalized);
      setStatusMsg(mode === 'private' ? 'Profile encrypted and saved to IndexedDB.' : 'Demo profile updated in memory.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save profile');
    }
  };

  const onInvalid = () => {
    setStatusMsg(null);
    setErrorMsg('Some profile fields need attention before saving — check highlighted fields below.');
  };

  const handleDocUpload = async (kind: DocumentRecord['kind'], e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await onUploadDocument(kind, file);
      setStatusMsg(`Stored "${file.name}" as immutable ${kind} original.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to store document');
    }
    e.target.value = '';
  };

  const handlePdfAutoExtract = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setExtractingPdf(true);
    try {
      const result = await extractProfileFromPdfFile(file);
      if (result.fields.length === 0) {
        setExtractedPdf(null);
        setErrorMsg(
          `Scanned ${result.pageCount} page(s) of "${file.name}" (${result.rawLineCount} text lines), but no standard profile fields could be matched automatically.`,
        );
      } else {
        setExtractedPdf({ fileName: file.name, result });
        setStatusMsg(`Extracted ${result.fields.length} field(s) locally from "${file.name}". Review and apply below.`);
      }
    } catch (err) {
      setExtractedPdf(null);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to extract fields from PDF');
    } finally {
      setExtractingPdf(false);
      e.target.value = '';
    }
  };

  const applyExtractedPdfFields = (onlyEmpty: boolean) => {
    if (!extractedPdf) return;
    const { result, fileName } = extractedPdf;
    const current = getValues();
    let appliedCount = 0;

    const assignStr = (path: Parameters<typeof setValue>[0], incoming: string | undefined, existing: string | undefined) => {
      if (!incoming) return;
      if (onlyEmpty && existing && existing.trim().length > 0) return;
      setValue(path, incoming as never, { shouldDirty: true, shouldValidate: true });
      appliedCount++;
    };

    assignStr('person.fullName', result.person.fullName, current.person?.fullName);
    assignStr('person.firstName', result.person.firstName, current.person?.firstName);
    assignStr('person.lastName', result.person.lastName, current.person?.lastName);
    assignStr('person.email', result.person.email, current.person?.email);
    assignStr('person.phone', result.person.phone, current.person?.phone);
    assignStr('person.dob', result.person.dob, current.person?.dob);
    assignStr('person.gender', result.person.gender, current.person?.gender);

    assignStr('family.fatherName', result.family.fatherName, current.family?.fatherName);
    assignStr('family.motherName', result.family.motherName, current.family?.motherName);
    assignStr('family.guardianName', result.family.guardianName, current.family?.guardianName);

    if (result.address.line1 || result.address.city || result.address.state || result.address.postalCode) {
      const addr = current.addresses?.current;
      const nextAddr = {
        id: addr?.id ?? 'current',
        label: addr?.label ?? 'Current Address',
        line1:
          result.address.line1 && (!onlyEmpty || !addr?.line1?.trim()) ? result.address.line1 : (addr?.line1 ?? ''),
        line2: addr?.line2 ?? '',
        city: result.address.city && (!onlyEmpty || !addr?.city?.trim()) ? result.address.city : (addr?.city ?? ''),
        state:
          result.address.state && (!onlyEmpty || !addr?.state?.trim()) ? result.address.state : (addr?.state ?? ''),
        postalCode:
          result.address.postalCode && (!onlyEmpty || !addr?.postalCode?.trim())
            ? result.address.postalCode
            : (addr?.postalCode ?? ''),
        country: addr?.country || 'India',
      };
      const changed =
        nextAddr.line1 !== (addr?.line1 ?? '') ||
        nextAddr.city !== (addr?.city ?? '') ||
        nextAddr.state !== (addr?.state ?? '') ||
        nextAddr.postalCode !== (addr?.postalCode ?? '');
      if (changed) {
        setValue('addresses.current', nextAddr, { shouldDirty: true, shouldValidate: true });
        if (result.address.line1 && nextAddr.line1 === result.address.line1 && nextAddr.line1 !== addr?.line1) appliedCount++;
        if (result.address.city && nextAddr.city === result.address.city && nextAddr.city !== addr?.city) appliedCount++;
        if (result.address.state && nextAddr.state === result.address.state && nextAddr.state !== addr?.state) appliedCount++;
        if (result.address.postalCode && nextAddr.postalCode === result.address.postalCode && nextAddr.postalCode !== addr?.postalCode) appliedCount++;
      }
    }

    assignStr('links.linkedin', result.links.linkedin, current.links?.linkedin);
    assignStr('links.github', result.links.github, current.links?.github);

    const eduList = [...(current.education ?? [])];
    if (result.education.degree || result.education.institution || result.education.cgpa) {
      const ugIdx = eduList.findIndex((item) => !/10|12|xii|ssc|hsc/i.test(`${item.level} ${item.degree}`));
      const ug = ugIdx >= 0 ? eduList[ugIdx] : undefined;
      if (ug) {
        if (result.education.degree && (!onlyEmpty || !ug.degree?.trim())) {
          setValue(`education.${ugIdx}.degree`, result.education.degree, { shouldDirty: true });
          appliedCount++;
        }
        if (result.education.institution && (!onlyEmpty || !ug.institution?.trim())) {
          setValue(`education.${ugIdx}.institution`, result.education.institution, { shouldDirty: true });
          appliedCount++;
        }
        if (result.education.cgpa && (!onlyEmpty || !ug.cgpa?.trim())) {
          setValue(`education.${ugIdx}.cgpa`, result.education.cgpa, { shouldDirty: true });
          appliedCount++;
        }
      } else {
        eduArray.append({
          id: `edu-${crypto.randomUUID().slice(0, 8)}`,
          level: 'Undergraduate',
          institution: result.education.institution ?? '',
          boardOrUniversity: '',
          degree: result.education.degree ?? '',
          branch: '',
          year: null,
          cgpa: result.education.cgpa ?? null,
          scale: 10,
          percentage: null,
          marksObtained: null,
          maxMarks: null,
          conversion: null,
        });
        if (result.education.degree) appliedCount++;
        if (result.education.institution) appliedCount++;
        if (result.education.cgpa) appliedCount++;
      }
    }

    if (result.education.class12Pct) {
      const idx12 = eduList.findIndex((item) => /12|xii|hsc|senior/i.test(`${item.level} ${item.degree}`));
      const edu12 = idx12 >= 0 ? eduList[idx12] : undefined;
      if (edu12) {
        if (!onlyEmpty || !edu12.percentage?.trim()) {
          setValue(`education.${idx12}.percentage`, result.education.class12Pct, { shouldDirty: true });
          appliedCount++;
        }
      } else {
        eduArray.append({
          id: `edu-${crypto.randomUUID().slice(0, 8)}`,
          level: 'Class XII',
          institution: '',
          boardOrUniversity: '',
          degree: 'Class XII',
          branch: '',
          year: null,
          cgpa: null,
          scale: 10,
          percentage: result.education.class12Pct,
          marksObtained: null,
          maxMarks: null,
          conversion: null,
        });
        appliedCount++;
      }
    }

    if (result.education.class10Pct) {
      const idx10 = eduList.findIndex((item) => /\b10\b|\bx\b|ssc|matric/i.test(`${item.level} ${item.degree}`));
      const edu10 = idx10 >= 0 ? eduList[idx10] : undefined;
      if (edu10) {
        if (!onlyEmpty || !edu10.percentage?.trim()) {
          setValue(`education.${idx10}.percentage`, result.education.class10Pct, { shouldDirty: true });
          appliedCount++;
        }
      } else {
        eduArray.append({
          id: `edu-${crypto.randomUUID().slice(0, 8)}`,
          level: 'Class X',
          institution: '',
          boardOrUniversity: '',
          degree: 'Class X',
          branch: '',
          year: null,
          cgpa: null,
          scale: 10,
          percentage: result.education.class10Pct,
          marksObtained: null,
          maxMarks: null,
          conversion: null,
        });
        appliedCount++;
      }
    }

    const existingFacts = current.customFacts ?? [];
    for (const fact of result.customFacts) {
      const idx = existingFacts.findIndex(
        (f) => f.key.toLowerCase() === fact.key.toLowerCase() || f.label.toLowerCase() === fact.key.toLowerCase(),
      );
      const existingFact = idx >= 0 ? existingFacts[idx] : undefined;
      if (existingFact) {
        if (!onlyEmpty || !existingFact.value?.trim()) {
          setValue(`customFacts.${idx}.value`, fact.value, { shouldDirty: true });
          appliedCount++;
        }
      } else {
        customFactsArray.append({
          id: `fact-${crypto.randomUUID().slice(0, 8)}`,
          label: fact.key,
          key: fact.key.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
          value: fact.value,
          dataType: 'text',
          subject: 'applicant',
          aliases: [],
        });
        appliedCount++;
      }
    }

    setExtractedPdf(null);
    setErrorMsg(null);
    setStatusMsg(
      appliedCount > 0
        ? `Applied ${appliedCount} extracted field(s) from "${fileName}". Click "Save Profile" to store changes.`
        : `No new fields were modified from "${fileName}" (${onlyEmpty ? 'existing fields preserved' : 'unchanged'}).`,
    );
  };

  const handleBackupImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await onImportBackup(file, importPassphrase);
      setShowImportBox(false);
      setImportPassphrase('');
      setStatusMsg('Encrypted backup verified and restored.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Backup import failed');
    }
    e.target.value = '';
  };

  return (
    <div className="space-y-6">
      {/* Missing Facts Notice (never blocks editing) */}
      {missingFacts.length > 0 && (
        <div className="rounded-xl border border-[#FCD34D] bg-[#FFFBEB] p-4 text-xs text-[#92400E]">
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            Optional missing facts ({missingFacts.length}) — add anytime, or leave blank until needed
          </div>
          <p className="mt-1">
            {missingFacts.map((m) => m.label).join(' · ')}
          </p>
        </div>
      )}

      {statusMsg && (
        <div role="status" className="rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-xs font-semibold text-[#065F46]">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div role="alert" className="rounded-md border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
          {errorMsg}
        </div>
      )}

      {/* Vault Controls */}
      <section className="rounded-lg border border-[#4F6D7A] bg-[#4F6D7A] p-4 text-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-white">
              {mode === 'private' ? 'Private Encrypted Vault' : 'Fictional Demo Workspace (Asha Rao)'}
            </h2>
            <p className="text-xs text-[#EAEAEA]">
              {mode === 'private'
                ? 'AES-256-GCM encrypted in IndexedDB. Demo resets never affect this vault.'
                : 'Demo edits stay in memory only and never touch your private encrypted vault.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              ref={pdfExtractInputRef}
              type="file"
              accept=".pdf,application/pdf"
              onChange={(e) => void handlePdfAutoExtract(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={extractingPdf}
              onClick={() => pdfExtractInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#E8DAB2] bg-[#E8DAB2] px-3 py-1.5 text-xs font-semibold text-[#23333A] hover:bg-[#DFCE9E] disabled:opacity-60"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#DD6E42]" />
              {extractingPdf ? 'Reading PDF locally…' : 'Auto-fill from PDF'}
            </button>
            <button
              type="submit"
              form="profile-editor-form"
              className="inline-flex items-center gap-1.5 rounded-md bg-[#DD6E42] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#C95C31]"
            >
              <Save className="h-3.5 w-3.5" />
              Save Profile
            </button>
            {mode === 'private' && (
              <>
                <button
                  type="button"
                  onClick={() => void onExportBackup()}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#C0D6DF]/55 px-3 py-1.5 text-xs font-medium text-white hover:border-white hover:bg-white/10"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export encrypted backup
                </button>
                <button
                  type="button"
                  onClick={() => setShowImportBox((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#C0D6DF]/55 px-3 py-1.5 text-xs font-medium text-white hover:border-white hover:bg-white/10"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import backup
                </button>
                <button
                  type="button"
                  onClick={onLockVault}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E8DAB2] bg-[#E8DAB2]/20 px-3 py-1.5 text-xs font-semibold text-[#E8DAB2] hover:bg-[#E8DAB2]/30"
                >
                  <Lock className="h-3.5 w-3.5" />
                  Lock vault
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('Delete your encrypted private vault from this browser? Export a backup first if needed.')) {
                      void onDeleteVault();
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#FECACA]/55 px-3 py-1.5 text-xs font-medium text-[#FECACA] hover:bg-[#991B1B]/40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete vault
                </button>
              </>
            )}
          </div>
        </div>

        {showImportBox && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/20 pt-3">
            <input
              type="password"
              value={importPassphrase}
              onChange={(e) => setImportPassphrase(e.target.value)}
              placeholder="Backup passphrase"
              aria-label="Backup passphrase"
              className="rounded-md border border-[#C0D6DF] bg-white px-3 py-1.5 text-xs text-[#23333A]"
            />
            <input
              ref={backupInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleBackupImportFile}
              className="hidden"
            />
            <button
              type="button"
              disabled={!importPassphrase}
              onClick={() => backupInputRef.current?.click()}
              className="rounded-md bg-[#E8DAB2] px-3 py-1.5 text-xs font-semibold text-[#23333A] disabled:opacity-50"
            >
              Choose backup .json
            </button>
          </div>
        )}
      </section>

      {extractedPdf && (
        <section
          aria-label="PDF Profile Extraction Preview"
          className="rounded-lg border-2 border-[#DD6E42]/60 bg-[#FFFDF8] p-4 shadow-xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E8DAB2] pb-2.5">
            <div className="flex items-start gap-2">
              <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#DD6E42]" />
              <div>
                <h3 className="text-sm font-bold text-[#23333A]">
                  Extracted Profile Fields ({extractedPdf.result.fields.length} detected)
                </h3>
                <p className="text-xs text-[#4F6D7A]">
                  Parsed 100% locally from <strong>{extractedPdf.fileName}</strong> ({extractedPdf.result.pageCount}{' '}
                  page{extractedPdf.result.pageCount === 1 ? '' : 's'}). Review values before applying.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => applyExtractedPdfFields(true)}
                className="rounded-md bg-[#DD6E42] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#C95C31]"
              >
                Apply to empty fields only
              </button>
              <button
                type="button"
                onClick={() => applyExtractedPdfFields(false)}
                className="rounded-md border border-[#4F6D7A] bg-white px-3 py-1.5 text-xs font-semibold text-[#23333A] hover:bg-[#EAEAEA]/60"
              >
                Overwrite matching fields
              </button>
              <button
                type="button"
                onClick={() => setExtractedPdf(null)}
                className="rounded-md px-2.5 py-1.5 text-xs font-medium text-[#4F6D7A] hover:bg-[#EAEAEA]/60"
              >
                Dismiss
              </button>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {extractedPdf.result.fields.map((f) => (
              <div key={`${f.path}-${f.label}`} className="rounded border border-[#C0D6DF]/70 bg-white px-2.5 py-1.5 text-xs">
                <span className="block text-[11px] font-medium text-[#4F6D7A]">{f.label}</span>
                <span className="break-all font-semibold text-[#23333A]">{f.value}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <form id="profile-editor-form" onSubmit={handleSubmit(onSubmit, onInvalid)} className="space-y-6">
        {/* Personal Details */}
        <section className="rounded-lg border border-[#C0D6DF] bg-white p-5 shadow-xs">
          <h3 className="border-b border-[#C0D6DF]/70 pb-2 text-sm font-bold text-[#23333A]">Personal Details</h3>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#4F6D7A]">Full Name</label>
              <input {...register('person.fullName')} className="mt-1 w-full rounded-md border border-[#C0D6DF] px-3 py-1.5 text-sm text-[#23333A]" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4F6D7A]">First / Given Name</label>
              <input {...register('person.firstName')} className="mt-1 w-full rounded-md border border-[#C0D6DF] px-3 py-1.5 text-sm text-[#23333A]" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4F6D7A]">Last Name / Surname</label>
              <input {...register('person.lastName')} className="mt-1 w-full rounded-md border border-[#C0D6DF] px-3 py-1.5 text-sm text-[#23333A]" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4F6D7A]">Email</label>
              <input type="email" {...register('person.email')} className="mt-1 w-full rounded-md border border-[#C0D6DF] px-3 py-1.5 text-sm text-[#23333A]" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4F6D7A]">Phone (E.164 or 10 digits)</label>
              <input {...register('person.phone')} className="mt-1 w-full rounded-md border border-[#C0D6DF] px-3 py-1.5 text-sm text-[#23333A]" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4F6D7A]">Date of Birth (YYYY-MM-DD)</label>
              <input type="date" {...register('person.dob')} className="mt-1 w-full rounded-md border border-[#C0D6DF] px-3 py-1.5 text-sm text-[#23333A]" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4F6D7A]">Gender (optional)</label>
              <select {...register('person.gender')} className="mt-1 w-full rounded-md border border-[#C0D6DF] bg-white px-3 py-1.5 text-sm text-[#23333A]">
                <option value="">Not specified</option>
                <option value="Female">Female</option>
                <option value="Male">Male</option>
                <option value="Non-binary">Non-binary</option>
                <option value="Prefer not to say">Prefer not to say</option>
              </select>
            </div>
          </div>
          {Object.keys(errors).length > 0 && (
            <p className="mt-2 text-xs text-[#991B1B]">
              Please check validation errors: {JSON.stringify(errors)}
            </p>
          )}
        </section>

        {/* Family & Contacts */}
        <section className="rounded-lg border border-[#C0D6DF] bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between border-b border-[#C0D6DF]/70 pb-2">
            <h3 className="text-sm font-bold text-[#23333A]">Family & Alternative Contacts</h3>
            <button
              type="button"
              onClick={() =>
                contactsArray.append({
                  id: `contact-${Date.now()}`,
                  role: 'Emergency Contact',
                  name: '',
                  phone: '',
                  email: '',
                })
              }
              className="inline-flex items-center gap-1 rounded border border-[#C0D6DF] px-2 py-1 text-xs font-medium text-[#23333A] hover:border-[#DD6E42] hover:bg-[#EAEAEA]/45"
            >
              <Plus className="h-3.5 w-3.5" /> Add contact
            </button>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#4F6D7A]">Father&apos;s Name</label>
              <input {...register('family.fatherName')} className="mt-1 w-full rounded-md border border-[#C0D6DF] px-3 py-1.5 text-sm text-[#23333A]" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4F6D7A]">Mother&apos;s Name</label>
              <input {...register('family.motherName')} className="mt-1 w-full rounded-md border border-[#C0D6DF] px-3 py-1.5 text-sm text-[#23333A]" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4F6D7A]">Guardian Name (explicit)</label>
              <input {...register('family.guardianName')} className="mt-1 w-full rounded-md border border-[#C0D6DF] px-3 py-1.5 text-sm text-[#23333A]" />
            </div>
          </div>

          {contactsArray.fields.length > 0 && (
            <div className="mt-4 space-y-2">
              {contactsArray.fields.map((field, idx) => (
                <div key={field.id} className="grid grid-cols-1 gap-2 rounded-md border border-[#C0D6DF]/70 bg-[#EAEAEA]/45 p-2.5 sm:grid-cols-4">
                  <input {...register(`family.additionalContacts.${idx}.role`)} placeholder="Role (e.g. Emergency Contact)" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1 text-xs" />
                  <input {...register(`family.additionalContacts.${idx}.name`)} placeholder="Name" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1 text-xs" />
                  <input {...register(`family.additionalContacts.${idx}.phone`)} placeholder="Phone" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1 text-xs" />
                  <button type="button" onClick={() => contactsArray.remove(idx)} className="rounded border border-[#FECACA] px-2 py-1 text-xs text-[#991B1B]">
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Addresses */}
        <section className="rounded-lg border border-[#C0D6DF] bg-white p-5 shadow-xs">
          <h3 className="border-b border-[#C0D6DF]/70 pb-2 text-sm font-bold text-[#23333A]">Addresses</h3>
          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2 rounded-md border border-[#C0D6DF]/80 bg-[#C0D6DF]/15 p-3">
              <div className="text-xs font-semibold text-[#23333A]">Current Address</div>
              <input {...register('addresses.current.line1')} placeholder="Address Line 1" className="w-full rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-sm" />
              <div className="grid grid-cols-2 gap-2">
                <input {...register('addresses.current.city')} placeholder="City" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-sm" />
                <input {...register('addresses.current.state')} placeholder="State" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-sm" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input {...register('addresses.current.postalCode')} placeholder="PIN Code" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-sm" />
                <input {...register('addresses.current.country')} placeholder="Country" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-sm" />
              </div>
            </div>

            <div className="space-y-2 rounded-md border border-[#C0D6DF]/80 bg-[#C0D6DF]/15 p-3">
              <div className="text-xs font-semibold text-[#23333A]">Permanent Address</div>
              <input {...register('addresses.permanent.line1')} placeholder="Permanent Street Address" className="w-full rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-sm" />
              <div className="grid grid-cols-2 gap-2">
                <input {...register('addresses.permanent.city')} placeholder="Permanent City" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-sm" />
                <input {...register('addresses.permanent.state')} placeholder="Permanent State" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-sm" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input {...register('addresses.permanent.postalCode')} placeholder="Permanent PIN Code" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-sm" />
                <input {...register('addresses.permanent.country')} placeholder="Country" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-sm" />
              </div>
            </div>
          </div>
        </section>

        {/* Education & Institution Conversion Formula */}
        <section className="rounded-lg border border-[#C0D6DF] bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between border-b border-[#C0D6DF]/70 pb-2">
            <h3 className="text-sm font-bold text-[#23333A]">Education & Official Score Rules</h3>
            <button
              type="button"
              onClick={() =>
                eduArray.append({
                  id: `edu-${Date.now()}`,
                  level: 'Undergraduate',
                  institution: '',
                  boardOrUniversity: '',
                  degree: '',
                  branch: '',
                  year: 2026,
                  cgpa: null,
                  scale: 10,
                  percentage: null,
                  marksObtained: null,
                  maxMarks: null,
                  conversion: null,
                })
              }
              className="inline-flex items-center gap-1 rounded border border-[#C0D6DF] px-2 py-1 text-xs font-medium text-[#23333A] hover:border-[#DD6E42] hover:bg-[#EAEAEA]/45"
            >
              <Plus className="h-3.5 w-3.5" /> Add qualification
            </button>
          </div>

          <div className="mt-3 space-y-4">
            {eduArray.fields.map((field, idx) => {
              const hasConv = Boolean(watchedProfile.education?.[idx]?.conversion);
              return (
                <div key={field.id} className="space-y-2 rounded-md border border-[#C0D6DF]/80 bg-[#EAEAEA]/45 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#23333A]">Qualification #{idx + 1}</span>
                    <button type="button" onClick={() => eduArray.remove(idx)} className="text-xs text-[#991B1B] hover:underline">
                      Remove
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input {...register(`education.${idx}.level`)} placeholder="Level (e.g. Undergraduate, Class XII)" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-xs" />
                    <input {...register(`education.${idx}.institution`)} placeholder="Institution / School" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-xs" />
                    <input {...register(`education.${idx}.degree`)} placeholder="Degree (e.g. BTech, HSC)" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-xs" />
                    <input {...register(`education.${idx}.branch`)} placeholder="Branch / Stream" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-xs" />
                    <input type="number" {...register(`education.${idx}.year`, { setValueAs: (v) => (v === '' ? null : Number(v)) })} placeholder="Passing Year" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-xs" />
                    <input {...register(`education.${idx}.cgpa`, { setValueAs: (v) => (v === '' ? null : String(v)) })} placeholder="CGPA (if applicable)" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-xs" />
                    <input {...register(`education.${idx}.percentage`, { setValueAs: (v) => (v === '' ? null : String(v)) })} placeholder="Official Percentage %" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1.5 text-xs" />
                  </div>

                  {/* Institution-specific CGPA conversion formula */}
                  <div className="rounded border border-[#C0D6DF] bg-white p-2.5 text-xs">
                    {!hasConv ? (
                      <button
                        type="button"
                        onClick={() =>
                          setValue(`education.${idx}.conversion`, {
                            a: '9.5',
                            b: '0',
                            confirmed: false,
                            scale: 10,
                            formulaLabel: 'Institution CGPA to % rule',
                          })
                        }
                        className="font-semibold text-[#DD6E42] hover:underline"
                      >
                        + Configure institution CGPA → % formula (a × CGPA + b)
                      </button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#23333A]">Formula (% = a × CGPA + b):</span>
                        <label className="flex items-center gap-1">
                          a=
                          <input {...register(`education.${idx}.conversion.a`)} className="w-16 rounded border border-[#C0D6DF] px-1.5 py-0.5 text-xs" />
                        </label>
                        <label className="flex items-center gap-1">
                          b=
                          <input {...register(`education.${idx}.conversion.b`)} className="w-16 rounded border border-[#C0D6DF] px-1.5 py-0.5 text-xs" />
                        </label>
                        <label className="flex items-center gap-1">
                          <input type="checkbox" {...register(`education.${idx}.conversion.confirmed`)} className="accent-[#DD6E42]" />
                          Confirm official university rule
                        </label>
                        <button
                          type="button"
                          onClick={() => setValue(`education.${idx}.conversion`, null)}
                          className="text-[#991B1B] hover:underline"
                        >
                          Clear rule
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Links & Custom Facts */}
        <section className="rounded-lg border border-[#C0D6DF] bg-white p-5 shadow-xs">
          <h3 className="border-b border-[#C0D6DF]/70 pb-2 text-sm font-bold text-[#23333A]">Links & Custom Facts</h3>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#4F6D7A]">LinkedIn URL</label>
              <input {...register('links.linkedin')} className="mt-1 w-full rounded-md border border-[#C0D6DF] px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4F6D7A]">GitHub URL</label>
              <input {...register('links.github')} className="mt-1 w-full rounded-md border border-[#C0D6DF] px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#4F6D7A]">Portfolio URL</label>
              <input {...register('links.portfolio')} className="mt-1 w-full rounded-md border border-[#C0D6DF] px-3 py-1.5 text-sm" />
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between">
            <span className="text-xs font-semibold text-[#23333A]">Custom Facts ({customFactsArray.fields.length})</span>
            <button
              type="button"
              onClick={() =>
                customFactsArray.append({
                  id: `cf-${Date.now()}`,
                  label: 'New Fact',
                  key: `fact_${Date.now()}`,
                  value: '',
                  dataType: 'text',
                  subject: 'applicant',
                  aliases: [],
                })
              }
              className="inline-flex items-center gap-1 rounded border border-[#C0D6DF] px-2 py-1 text-xs font-medium text-[#23333A] hover:border-[#DD6E42] hover:bg-[#EAEAEA]/45"
            >
              <Plus className="h-3.5 w-3.5" /> Add custom fact
            </button>
          </div>
          <div className="mt-2 space-y-2">
            {customFactsArray.fields.map((f, idx) => (
              <div key={f.id} className="grid grid-cols-1 gap-2 rounded-md border border-[#C0D6DF]/70 bg-[#EAEAEA]/45 p-2 sm:grid-cols-4">
                <input {...register(`customFacts.${idx}.label`)} placeholder="Fact Label" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1 text-xs" />
                <input {...register(`customFacts.${idx}.key`)} placeholder="Key" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1 text-xs" />
                <input {...register(`customFacts.${idx}.value`)} placeholder="Value" className="rounded border border-[#C0D6DF] bg-white px-2.5 py-1 text-xs" />
                <button type="button" onClick={() => customFactsArray.remove(idx)} className="rounded border border-[#FECACA] px-2 py-1 text-xs text-[#991B1B]">
                  Remove
                </button>
              </div>
            ))}
          </div>
        </section>

        <div className="flex flex-wrap items-center justify-end gap-3">
          {statusMsg && <span className="text-xs font-semibold text-[#065F46]">{statusMsg}</span>}
          {errorMsg && <span className="text-xs font-medium text-[#991B1B]">{errorMsg}</span>}
          {isDirty && <span className="text-xs text-[#92400E]">Unsaved changes</span>}
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-md bg-[#DD6E42] px-4 py-2 text-sm font-semibold text-white hover:bg-[#C95C31]"
          >
            <Save className="h-4 w-4" />
            Save Profile
          </button>
        </div>
      </form>

      {/* Immutable Document Originals */}
      <section className="rounded-lg border border-[#C0D6DF] bg-white p-5 shadow-xs">
        <h3 className="border-b border-[#C0D6DF]/70 pb-2 text-sm font-bold text-[#23333A]">
          Documents (Immutable Originals)
        </h3>
        <p className="mt-1 text-xs text-[#4F6D7A]">
          Original files are never modified. When a form needs JPEG conversion, resizing, or compression, FormSaathi prepares a derived copy during Review.
        </p>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {(
            [
              ['resume', 'Upload Resume (PDF/JPG/PNG)', '.pdf,application/pdf,image/png,image/jpeg'],
              ['photo', 'Upload Passport Photo (PNG/JPG/PDF)', 'image/png,image/jpeg,.pdf,application/pdf'],
              ['id', 'Upload ID Card (PNG/JPG/PDF)', 'image/png,image/jpeg,application/pdf'],
              ['certificate', 'Upload Certificate / Marksheet', 'application/pdf,image/png,image/jpeg'],
              ['other', 'Upload Signature / Other Doc', 'image/png,image/jpeg,application/pdf'],
            ] as const
          ).map(([kind, btnLabel, accept]) => (
            <label key={kind} className="flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-dashed border-[#4F6D7A] bg-[#C0D6DF]/35 px-3 py-2.5 text-center text-xs font-semibold text-[#23333A] transition-colors hover:bg-[#E8DAB2]/65">
              <Upload className="h-3.5 w-3.5 shrink-0 text-[#DD6E42]" />
              <span>{btnLabel}</span>
              <input type="file" accept={accept} onChange={(e) => void handleDocUpload(kind, e)} className="hidden" />
            </label>
          ))}
        </div>

        <ul className="mt-4 divide-y divide-[#C0D6DF]/50">
          {profile.documents.map((doc) => (
            <li key={doc.blobId} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
              <div>
                <span className="rounded bg-[#E8DAB2]/70 px-1.5 py-0.5 font-mono font-semibold uppercase text-[#23333A]">
                  {doc.kind}
                </span>{' '}
                <strong className="text-[#23333A]">{doc.originalName}</strong>
              </div>
              <div className="fs-tabular font-mono text-[#4F6D7A]">
                {doc.mime} · {doc.byteSize.toLocaleString()} bytes
                {doc.width && doc.height ? ` · ${doc.width}×${doc.height} px` : ''}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
