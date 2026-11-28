import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, 'dist');
const spaHtml = path.resolve(distDir, 'spa.html');
const indexHtml = path.resolve(distDir, 'index.html');

if (fs.existsSync(spaHtml)) {
  fs.copyFileSync(spaHtml, indexHtml);
  console.log('[copy-dist] Successfully copied dist/spa.html -> dist/index.html');
} else {
  console.warn('[copy-dist] dist/spa.html not found, checking dist/index.html:', fs.existsSync(indexHtml));
}
