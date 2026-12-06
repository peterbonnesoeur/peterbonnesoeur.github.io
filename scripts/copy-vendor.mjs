// Copy the browser builds of the tool libraries into public/vendor so the
// tools never depend on a third-party CDN. Runs before dev and build.
import { cpSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = [
  ['node_modules/pdfjs-dist/build/pdf.min.js', 'pdfjs/pdf.min.js'],
  ['node_modules/pdfjs-dist/build/pdf.worker.min.js', 'pdfjs/pdf.worker.min.js'],
  ['node_modules/exceljs/dist/exceljs.min.js', 'exceljs/exceljs.min.js'],
  ['node_modules/marked/lib/marked.umd.js', 'marked/marked.umd.js'],
];
for (const [from, to] of files) {
  const dest = join(root, 'public/vendor', to);
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(join(root, from), dest);
}
console.log(`vendor: copied ${files.length} files to public/vendor`);
