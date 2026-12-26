import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const ROOT = path.resolve(import.meta.dirname, '..');
const MODEL_ID = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
const PINNED_REV = '2c4055b12046f11709e9df2c122e59ffbdc2f900';
const MODEL_DIR = path.join(ROOT, 'public', 'models', 'Xenova', 'paraphrase-multilingual-MiniLM-L12-v2');
const ORT_DIR = path.join(ROOT, 'public', 'ort');
const PDFJS_DIR = path.join(ROOT, 'public', 'pdfjs');

const MODEL_FILES = [
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'special_tokens_map.json',
  'onnx/model_quantized.onnx',
];

const force = process.argv.includes('--force');

async function downloadFile(relPath) {
  const dest = path.join(MODEL_DIR, relPath);
  fs.mkdirSync(path.dirname(dest), { recursive: true });

  const url = `https://huggingface.co/${MODEL_ID}/resolve/${PINNED_REV}/${relPath}`;
  if (!force && fs.existsSync(dest) && fs.statSync(dest).size > 0) {
    console.log(`[skip] ${relPath} already exists (${fs.statSync(dest).size} bytes)`);
    return;
  }

  console.log(`[fetch] ${url}`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    throw new Error(`Failed to fetch ${url}: ${res.status} ${res.statusText}`);
  }
  const tmpDest = `${dest}.tmp`;
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmpDest));
  fs.renameSync(tmpDest, dest);
  console.log(`[ok] ${relPath} (${fs.statSync(dest).size} bytes)`);
}

function copyOrtAssets() {
  fs.mkdirSync(ORT_DIR, { recursive: true });
  const ortDist = path.join(ROOT, 'node_modules', 'onnxruntime-web', 'dist');
  const tfDist = path.join(ROOT, 'node_modules', '@huggingface', 'transformers', 'dist');

  const ortFiles = fs.existsSync(ortDist)
    ? fs.readdirSync(ortDist).filter((f) => f.startsWith('ort-wasm') && (f.endsWith('.wasm') || f.endsWith('.mjs')))
    : [];

  for (const file of ortFiles) {
    fs.copyFileSync(path.join(ortDist, file), path.join(ORT_DIR, file));
  }

  if (fs.existsSync(tfDist)) {
    for (const file of fs.readdirSync(tfDist)) {
      if (file.startsWith('ort-wasm') && (file.endsWith('.wasm') || file.endsWith('.mjs'))) {
        fs.copyFileSync(path.join(tfDist, file), path.join(ORT_DIR, file));
      }
    }
  }

  const copied = fs.readdirSync(ORT_DIR);
  console.log(`[ort] Copied ${copied.length} runtime assets to public/ort/`);

  const pdfWorkerSrc = path.join(ROOT, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs');
  if (fs.existsSync(pdfWorkerSrc)) {
    fs.mkdirSync(PDFJS_DIR, { recursive: true });
    fs.copyFileSync(pdfWorkerSrc, path.join(PDFJS_DIR, 'pdf.worker.min.mjs'));
    console.log('[pdfjs] Copied pdf.worker.min.mjs to public/pdfjs/');
  }
}

async function main() {
  console.log(`Preparing local model ${MODEL_ID} @ ${PINNED_REV}`);
  copyOrtAssets();
  for (const file of MODEL_FILES) {
    await downloadFile(file);
  }
  const manifest = {
    modelId: MODEL_ID,
    revision: PINNED_REV,
    quantized: true,
    preparedAt: new Date().toISOString(),
    files: MODEL_FILES,
  };
  fs.writeFileSync(path.join(MODEL_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log('Local AI assets ready.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
