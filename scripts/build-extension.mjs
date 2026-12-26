import fs from 'node:fs';
import path from 'node:path';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'extension', 'dist');

async function buildExtension() {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // 1. Build trusted extension page
  await build({
    configFile: false,
    root: path.join(ROOT, 'extension'),
    plugins: [react(), tailwindcss()],
    build: {
      outDir: OUT_DIR,
      emptyOutDir: false,
      rollupOptions: {
        input: {
          extension: path.join(ROOT, 'extension', 'extension.html'),
        },
      },
    },
  });

  // 2. Build background service worker & isolated content script as self-contained bundles
  await build({
    configFile: false,
    build: {
      outDir: OUT_DIR,
      emptyOutDir: false,
      lib: {
        entry: path.join(ROOT, 'extension', 'src', 'background.ts'),
        formats: ['es'],
        fileName: () => 'background.js',
      },
    },
  });

  await build({
    configFile: false,
    build: {
      outDir: OUT_DIR,
      emptyOutDir: false,
      lib: {
        entry: path.join(ROOT, 'extension', 'src', 'content.ts'),
        formats: ['iife'],
        name: 'FormSaathiContent',
        fileName: () => 'content.js',
      },
    },
  });

  // 3. Copy manifest + local offline AI assets
  fs.copyFileSync(path.join(ROOT, 'extension', 'manifest.json'), path.join(OUT_DIR, 'manifest.json'));
  const publicDir = path.join(ROOT, 'public');
  if (fs.existsSync(publicDir)) {
    fs.cpSync(publicDir, OUT_DIR, { recursive: true });
  }
  console.log(`Built unpacked Chrome MV3 extension at ${OUT_DIR}`);
}

buildExtension().catch((err) => {
  console.error(err);
  process.exit(1);
});
