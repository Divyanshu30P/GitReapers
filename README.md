# FormSaathi

**FormSaathi** is a local-first, privacy-preserving semantic form assistant built for Indian public-service, scholarship, internship, and exam registration workflows. You create a reusable profile once; on any unfamiliar form, FormSaathi runs a local quantized multilingual embedding model in a Web Worker, proposes field mappings with transparent reasoning, prepares compliant copies of documents (without mutating originals), and fills only what you explicitly approve. Only you can submit.

> **Disclaimer:** Independent hackathon prototype. Uses fictional sample data (`Asha Rao`) and carries no government seals or government affiliation.

---

## Architecture (`src/`)

- **`src/vault/`** — Versioned Zod profile & rule schema (`schema.ts`), Web Crypto AES-256-GCM + PBKDF2-HMAC-SHA-256 (310,000 iterations, fresh 96-bit IV, AAD binding `recordId:vVersion`) (`crypto.ts`), Dexie IndexedDB storage (`db.ts`), fictional Asha Rao demo bundle & synthetic PNG/PDF generators (`demoFixtures.ts`), lock/inactivity/object-URL revocation & authenticated encrypted backup import/export (`vaultService.ts`).
- **`src/scanner/`** — Generic DOM scanner supporting open shadow roots, grouped radio buttons, Hindi/ARIA-only labels, repeat rows, and safety blocking for passwords/OTPs/CAPTCHA/payment/consent (`domScanner.ts`, `safety.ts`), `parse5` Web Worker HTML importer with size/depth/node limits & script/hidden-input/default-value stripping (`htmlParserCore.ts`, `htmlImportWorker.ts`), and 250ms debounced `MutationObserver` (`changeObserver.ts`).
- **`src/matching/`** — Non-sensitive concept catalog (`concepts.ts`), Unicode NFKC & token normalizer (`normalize.ts`), deterministic rules (`rules.ts`), offline `Xenova/paraphrase-multilingual-MiniLM-L12-v2` Web Worker with `env.allowRemoteModels = false` (`embeddingWorker.ts`, `embeddingClient.ts`), and hybrid ranker (`ranker.ts`).
- **`src/transforms/`** — Name splitting/merging without surname fabrication (`names.ts`), strict calendar date parsing via `date-fns` (`dates.ts`), Indian phone parsing via `libphonenumber-js` (`phones.ts`), decimal-exact institution CGPA→% rules via `decimal.js` (`scores.ts`), and option/constraint validation without silent truncation (`options.ts`).
- **`src/documents/`** — File constraint parser distinguishing strict `<` vs inclusive `<=` and decimal KB/MB vs binary KiB/MiB (`constraints.ts`), Canvas/createImageBitmap PNG→JPEG conversion & PDF verification (`processor.ts`), and explicit `DataTransfer` attachment (`attach.ts`).
- **`src/planner/`** — Approval planner, native control setter application, verification, in-memory undo snapshot, and `X/Y` automation metrics (`planner.ts`).
- **`src/ui/` & `src/fixtures/`** — Two-column workspace, 3 practice forms (Scholarship, Internship, Exam Registration), 4th unseen held-out HTML import fixture, floating metrics summary, profile editor, and remembered mappings manager.
- **`extension/`** — Optional Chrome Manifest V3 adapter (`activeTab`, `scripting`, zero persistent host permissions).

---

## Setup & Commands

```bash
npm install
npm run prepare-model   # Downloads pinned Xenova/paraphrase-multilingual-MiniLM-L12-v2 (q8) + copies local ORT WASM & PDF.js worker assets
npm run dev             # Start local Vite dev server
npm run build           # TypeScript strict check + Vite production bundle
npm run build:extension # Build unpacked Chrome MV3 extension in extension/dist/
npm test                # Run Vitest unit, privacy, document, and real ONNX model-backed tests
npm run test:e2e        # Run Playwright Chromium end-to-end tests against production preview
```

### Teammate Onboarding (GitHub Clone)

1. `git clone https://github.com/Divyanshu30P/GitReapers.git`
2. `cd GitReapers` (or project folder) and run `npm install && npm run prepare-model`
3. Create your feature branch (`git checkout -b feat/your-task`) before making changes.
4. Build/test locally (`npm run dev`, `npm run build:extension`, `npm test`). Built artifacts (`dist/`, `extension/dist/`, `*.zip`, `public/models/`, `public/ort/`, `public/pdfjs/`) are gitignored so merges stay conflict-free.

---

## Loading the Chrome Extension (Unpacked MV3)

1. Run `npm run prepare-model && npm run build:extension`.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select `extension/dist/`.
4. Open a target form tab (e.g. a second `localhost` server) and click the **FormSaathi** toolbar icon to launch the trusted review page for that active tab only.

---

## Security & Scope Limitations

- **Passphrase & browser storage:** Forgotten passphrases cannot be recovered. Clearing browser site data deletes IndexedDB vaults — use **Export encrypted backup** regularly.
- **Unlocked tab boundary:** Locking clears the in-memory nonextractable `CryptoKey` and revokes temporary `blob:` URLs, but cannot defend against malicious scripts running inside the same unlocked tab.
- **Live website disclosure:** Destination page scripts may read filled values immediately on `input`/`change` events before submission; `Undo` cannot revoke data already transmitted to a live site.
- **Unsupported controls:** Cross-origin iframes and custom `contenteditable`/ARIA widgets are flagged for manual entry. Oversized PDFs are flagged for a smaller user-provided copy rather than lossy PDF rewriting.

---

## 90-Second Demo Script

1. **0:00–0:15 (Landing & Privacy):** Open FormSaathi. Highlight **"Try fictional profile"** vs **"Create private profile"** (AES-256-GCM + PBKDF2, zero cloud calls). Click **Try fictional profile**.
2. **0:15–0:35 (Local AI Scan):** Confirm **"Local AI ready"** badge. On the **Scholarship** fixture, click **Scan Form**. Point out Hindi `जन्म तिथि`, ARIA-only email, blocked OTP/Declaration checkboxes, and **Guardian Name** requiring explicit confirmation rather than assuming Father.
3. **0:35–0:55 (Document Compression & Transforms):** Show the **Passport Photograph** card converting the >400 KB PNG into a compliant `200×230` JPEG `<= 50 KB` in-browser with byte counts and preview. Approve Photo & Resume separately, then click **Fill approved**.
4. **0:55–1:15 (Dynamic Fields & Undo):** Click **Show conditional fields** — `Preferred Exam City` appears and is scanned automatically without overwriting existing answers. Demonstrate **Undo batch** and **Next issue** focus jump.
5. **1:15–1:30 (Hostile HTML Import):** Switch to **4. HTML Import Lab**, click **Parse & Preview Safely** on the unseen held-out HTML with scrambled IDs and `<script>` traps — show the **Local Inert Preview** badge stripping scripts/hidden traps while mapping unfamiliar labels offline.
