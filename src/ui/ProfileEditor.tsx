import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, Download, Lock, Plus, Save, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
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
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  const {
    register,
    control,
    handleSubmit,
    reset,
    watch,
    setValue,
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
      const normalized: Profile = {
        ...data,
        version: CURRENT_VAULT_VERSION,
        documents: profile.documents,
      };
      await onSaveProfile(normalized);
      setStatusMsg(mode === 'private' ? 'Profile encrypted and saved to IndexedDB.' : 'Demo profile updated in memory.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save profile');
    }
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
        <div role="status" className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-xs text-[#065F46]">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div role="alert" className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]">
          {errorMsg}
        </div>
      )}

      {/* Vault Controls */}
      <section className="rounded-xl border border-[#DFD9CF] bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#14212B]">
              {mode === 'private' ? 'Private Encrypted Vault' : 'Fictional Demo Workspace (Asha Rao)'}
            </h2>
            <p className="text-xs text-[#51616E]">
              {mode === 'private'
                ? 'AES-256-GCM encrypted in IndexedDB. Demo resets never affect this vault.'
                : 'Demo edits stay in memory only and never touch your private encrypted vault.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {mode === 'private' && (
              <>
                <button
                  type="button"
                  onClick={() => void onExportBackup()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DFD9CF] px-3 py-1.5 text-xs font-medium text-[#14212B] hover:bg-[#FAF8F5]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export encrypted backup
                </button>
                <button
                  type="button"
                  onClick={() => setShowImportBox((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DFD9CF] px-3 py-1.5 text-xs font-medium text-[#14212B] hover:bg-[#FAF8F5]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import backup
                </button>
                <button
                  type="button"
                  onClick={onLockVault}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F766E] px-3 py-1.5 text-xs font-medium text-[#0F766E] hover:bg-[#F0FDFA]"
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
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#FECACA] px-3 py-1.5 text-xs font-medium text-[#991B1B] hover:bg-[#FEF2F2]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete vault
                </button>
              </>
            )}
          </div>
        </div>

        {showImportBox && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#EFEAE2] pt-3">
            <input
              type="password"
              value={importPassphrase}
              onChange={(e) => setImportPassphrase(e.target.value)}
              placeholder="Backup passphrase"
              aria-label="Backup passphrase"
              className="rounded-lg border border-[#DFD9CF] px-3 py-1.5 text-xs text-[#14212B]"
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
              className="rounded-lg bg-[#0F766E] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
            >
              Choose backup .json
            </button>
          </div>
        )}
      </section>

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
        {/* Personal Details */}
        <section className="rounded-xl border border-[#DFD9CF] bg-white p-5 shadow-sm">
          <h3 className="border-b border-[#EFEAE2] pb-2 text-sm font-semibold text-[#14212B]">Personal Details</h3>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#51616E]">Full Name</label>
              <input {...register('person.fullName')} className="mt-1 w-full rounded-lg border border-[#DFD9CF] px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#51616E]">First / Given Name</label>
              <input {...register('person.firstName')} className="mt-1 w-full rounded-lg border border-[#DFD9CF] px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#51616E]">Last Name / Surname</label>
              <input {...register('person.lastName')} className="mt-1 w-full rounded-lg border border-[#DFD9CF] px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#51616E]">Email</label>
              <input type="email" {...register('person.email')} className="mt-1 w-full rounded-lg border border-[#DFD9CF] px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#51616E]">Phone (E.164 or 10 digits)</label>
              <input {...register('person.phone')} className="mt-1 w-full rounded-lg border border-[#DFD9CF] px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#51616E]">Date of Birth (YYYY-MM-DD)</label>
              <input type="date" {...register('person.dob')} className="mt-1 w-full rounded-lg border border-[#DFD9CF] px-3 py-1.5 text-sm" />
            </div>
          </div>
          {Object.keys(errors).length > 0 && (
            <p className="mt-2 text-xs text-[#991B1B]">Please check highlighted validation fields before saving.</p>
          )}
        </section>

        {/* Family & Contacts */}
        <section className="rounded-xl border border-[#DFD9CF] bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between border-b border-[#EFEAE2] pb-2">
            <h3 className="text-sm font-semibold text-[#14212B]">Family & Alternative Contacts</h3>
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
              className="inline-flex items-center gap-1 rounded border border-[#DFD9CF] px-2 py-1 text-xs font-medium text-[#14212B] hover:bg-[#FAF8F5]"
            >
              <Plus className="h-3.5 w-3.5" /> Add contact
            </button>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#51616E]">Father&apos;s Name</label>
              <input {...register('family.fatherName')} className="mt-1 w-full rounded-lg border border-[#DFD9CF] px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#51616E]">Mother&apos;s Name</label>
              <input {...register('family.motherName')} className="mt-1 w-full rounded-lg border border-[#DFD9CF] px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#51616E]">Guardian Name (explicit)</label>
              <input {...register('family.guardianName')} className="mt-1 w-full rounded-lg border border-[#DFD9CF] px-3 py-1.5 text-sm" />
            </div>
          </div>

          {contactsArray.fields.length > 0 && (
            <div className="mt-4 space-y-2">
              {contactsArray.fields.map((field, idx) => (
                <div key={field.id} className="grid grid-cols-1 gap-2 rounded-lg bg-[#FAF8F5] p-2.5 sm:grid-cols-4">
                  <input {...register(`family.additionalContacts.${idx}.role`)} placeholder="Role (e.g. Emergency Contact)" className="rounded border border-[#DFD9CF] bg-white px-2.5 py-1 text-xs" />
                  <input {...register(`family.additionalContacts.${idx}.name`)} placeholder="Name" className="rounded border border-[#DFD9CF] bg-white px-2.5 py-1 text-xs" />
                  <input {...register(`family.additionalContacts.${idx}.phone`)} placeholder="Phone" className="rounded border border-[#DFD9CF] bg-white px-2.5 py-1 text-xs" />
                  <button type="button" onClick={() => contactsArray.remove(idx)} className="rounded border border-[#FECACA] px-2 py-1 text-xs text-[#991B1B]">
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Addresses */}
        <section className="rounded-xl border border-[#DFD9CF] bg-white p-5 shadow-sm">
          <h3 className="border-b border-[#EFEAE2] pb-2 text-sm font-semibold text-[#14212B]">Addresses</h3>
          <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2 rounded-lg border border-[#EFEAE2] p-3">
              <div className="text-xs font-semibold text-[#14212B]">Current Address</div>
              <input {...register('addresses.current.line1')} placeholder="Address Line 1" className="w-full rounded border border-[#DFD9CF] px-2.5 py-1.5 text-sm" />
              <div className="grid grid-cols-2 gap-2">
                <input {...register('addresses.current.city')} placeholder="City" className="rounded border border-[#DFD9CF] px-2.5 py-1.5 text-sm" />
                <input {...register('addresses.current.state')} placeholder="State" className="rounded border border-[#DFD9CF] px-2.5 py-1.5 text-sm" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input {...register('addresses.current.postalCode')} placeholder="PIN Code" className="rounded border border-[#DFD9CF] px-2.5 py-1.5 text-sm" />
                <input {...register('addresses.current.country')} placeholder="Country" className="rounded border border-[#DFD9CF] px-2.5 py-1.5 text-sm" />
              </div>
            </div>

            <div className="space-y-2 rounded-lg border border-[#EFEAE2] p-3">
              <div className="text-xs font-semibold text-[#14212B]">Permanent Address</div>
              <input {...register('addresses.permanent.line1')} placeholder="Permanent Street Address" className="w-full rounded border border-[#DFD9CF] px-2.5 py-1.5 text-sm" />
              <div className="grid grid-cols-2 gap-2">
                <input {...register('addresses.permanent.city')} placeholder="Permanent City" className="rounded border border-[#DFD9CF] px-2.5 py-1.5 text-sm" />
                <input {...register('addresses.permanent.state')} placeholder="Permanent State" className="rounded border border-[#DFD9CF] px-2.5 py-1.5 text-sm" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input {...register('addresses.permanent.postalCode')} placeholder="Permanent PIN Code" className="rounded border border-[#DFD9CF] px-2.5 py-1.5 text-sm" />
                <input {...register('addresses.permanent.country')} placeholder="Country" className="rounded border border-[#DFD9CF] px-2.5 py-1.5 text-sm" />
              </div>
            </div>
          </div>
        </section>

        {/* Education & Institution Conversion Formula */}
        <section className="rounded-xl border border-[#DFD9CF] bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between border-b border-[#EFEAE2] pb-2">
            <h3 className="text-sm font-semibold text-[#14212B]">Education & Official Score Rules</h3>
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
              className="inline-flex items-center gap-1 rounded border border-[#DFD9CF] px-2 py-1 text-xs font-medium text-[#14212B] hover:bg-[#FAF8F5]"
            >
              <Plus className="h-3.5 w-3.5" /> Add qualification
            </button>
          </div>

          <div className="mt-3 space-y-4">
            {eduArray.fields.map((field, idx) => {
              const hasConv = Boolean(watchedProfile.education?.[idx]?.conversion);
              return (
                <div key={field.id} className="space-y-2 rounded-lg border border-[#EFEAE2] bg-[#FAF8F5] p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#14212B]">Qualification #{idx + 1}</span>
                    <button type="button" onClick={() => eduArray.remove(idx)} className="text-xs text-[#991B1B] hover:underline">
                      Remove
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input {...register(`education.${idx}.level`)} placeholder="Level (e.g. Undergraduate, Class XII)" className="rounded border border-[#DFD9CF] bg-white px-2.5 py-1.5 text-xs" />
                    <input {...register(`education.${idx}.institution`)} placeholder="Institution / School" className="rounded border border-[#DFD9CF] bg-white px-2.5 py-1.5 text-xs" />
                    <input {...register(`education.${idx}.degree`)} placeholder="Degree (e.g. BTech, HSC)" className="rounded border border-[#DFD9CF] bg-white px-2.5 py-1.5 text-xs" />
                    <input {...register(`education.${idx}.branch`)} placeholder="Branch / Stream" className="rounded border border-[#DFD9CF] bg-white px-2.5 py-1.5 text-xs" />
                    <input type="number" {...register(`education.${idx}.year`, { setValueAs: (v) => (v === '' ? null : Number(v)) })} placeholder="Passing Year" className="rounded border border-[#DFD9CF] bg-white px-2.5 py-1.5 text-xs" />
                    <input {...register(`education.${idx}.cgpa`, { setValueAs: (v) => (v === '' ? null : String(v)) })} placeholder="CGPA (if applicable)" className="rounded border border-[#DFD9CF] bg-white px-2.5 py-1.5 text-xs" />
                    <input {...register(`education.${idx}.percentage`, { setValueAs: (v) => (v === '' ? null : String(v)) })} placeholder="Official Percentage %" className="rounded border border-[#DFD9CF] bg-white px-2.5 py-1.5 text-xs" />
                  </div>

                  {/* Institution-specific CGPA conversion formula */}
                  <div className="rounded border border-[#DFD9CF] bg-white p-2.5 text-xs">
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
                        className="text-[#0F766E] font-medium hover:underline"
                      >
                        + Configure institution CGPA → % formula (a × CGPA + b)
                      </button>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-[#14212B]">Formula (% = a × CGPA + b):</span>
                        <label className="flex items-center gap-1">
                          a=
                          <input {...register(`education.${idx}.conversion.a`)} className="w-16 rounded border border-[#DFD9CF] px-1.5 py-0.5 text-xs" />
                        </label>
                        <label className="flex items-center gap-1">
                          b=
                          <input {...register(`education.${idx}.conversion.b`)} className="w-16 rounded border border-[#DFD9CF] px-1.5 py-0.5 text-xs" />
                        </label>
                        <label className="flex items-center gap-1">
                          <input type="checkbox" {...register(`education.${idx}.conversion.confirmed`)} className="accent-[#0F766E]" />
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
        <section className="rounded-xl border border-[#DFD9CF] bg-white p-5 shadow-sm">
          <h3 className="border-b border-[#EFEAE2] pb-2 text-sm font-semibold text-[#14212B]">Links & Custom Facts</h3>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-[#51616E]">LinkedIn URL</label>
              <input {...register('links.linkedin')} className="mt-1 w-full rounded-lg border border-[#DFD9CF] px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#51616E]">GitHub URL</label>
              <input {...register('links.github')} className="mt-1 w-full rounded-lg border border-[#DFD9CF] px-3 py-1.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#51616E]">Portfolio URL</label>
              <input {...register('links.portfolio')} className="mt-1 w-full rounded-lg border border-[#DFD9CF] px-3 py-1.5 text-sm" />
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between">
            <span className="text-xs font-semibold text-[#14212B]">Custom Facts ({customFactsArray.fields.length})</span>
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
              className="inline-flex items-center gap-1 rounded border border-[#DFD9CF] px-2 py-1 text-xs font-medium text-[#14212B] hover:bg-[#FAF8F5]"
            >
              <Plus className="h-3.5 w-3.5" /> Add custom fact
            </button>
          </div>
          <div className="mt-2 space-y-2">
            {customFactsArray.fields.map((f, idx) => (
              <div key={f.id} className="grid grid-cols-1 gap-2 rounded-lg bg-[#FAF8F5] p-2 sm:grid-cols-4">
                <input {...register(`customFacts.${idx}.label`)} placeholder="Fact Label" className="rounded border border-[#DFD9CF] bg-white px-2.5 py-1 text-xs" />
                <input {...register(`customFacts.${idx}.key`)} placeholder="Key" className="rounded border border-[#DFD9CF] bg-white px-2.5 py-1 text-xs" />
                <input {...register(`customFacts.${idx}.value`)} placeholder="Value" className="rounded border border-[#DFD9CF] bg-white px-2.5 py-1 text-xs" />
                <button type="button" onClick={() => customFactsArray.remove(idx)} className="rounded border border-[#FECACA] px-2 py-1 text-xs text-[#991B1B]">
                  Remove
                </button>
              </div>
            ))}
          </div>
        </section>

        <div className="flex items-center justify-end gap-3">
          {isDirty && <span className="text-xs text-[#92400E]">Unsaved changes</span>}
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-4 py-2 text-sm font-medium text-white hover:bg-[#0D5E58]"
          >
            <Save className="h-4 w-4" />
            Save Profile
          </button>
        </div>
      </form>

      {/* Immutable Document Originals */}
      <section className="rounded-xl border border-[#DFD9CF] bg-white p-5 shadow-sm">
        <h3 className="border-b border-[#EFEAE2] pb-2 text-sm font-semibold text-[#14212B]">
          Documents (Immutable Originals)
        </h3>
        <p className="mt-1 text-xs text-[#51616E]">
          Original files are never modified. When a form needs JPEG conversion, resizing, or compression, FormSaathi prepares a derived copy during Review.
        </p>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {(
            [
              ['resume', 'Upload Resume (PDF)', '.pdf,application/pdf'],
              ['photo', 'Upload Passport Photo (PNG/JPG)', 'image/png,image/jpeg'],
              ['id', 'Upload ID Card (PNG/JPG/PDF)', 'image/png,image/jpeg,application/pdf'],
            ] as const
          ).map(([kind, btnLabel, accept]) => (
            <label key={kind} className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-[#0F766E] bg-[#F0FDFA] px-3 py-2.5 text-xs font-medium text-[#0F766E] hover:bg-[#CCFBF1]">
              <Upload className="h-3.5 w-3.5" />
              {btnLabel}
              <input type="file" accept={accept} onChange={(e) => void handleDocUpload(kind, e)} className="hidden" />
            </label>
          ))}
        </div>

        <ul className="mt-4 divide-y divide-[#EFEAE2]">
          {profile.documents.map((doc) => (
            <li key={doc.blobId} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
              <div>
                <span className="rounded bg-[#F5F3EE] px-1.5 py-0.5 font-semibold uppercase text-[#14212B]">
                  {doc.kind}
                </span>{' '}
                <strong className="text-[#14212B]">{doc.originalName}</strong>
              </div>
              <div className="text-[#51616E]">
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
