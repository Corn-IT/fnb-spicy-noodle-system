// Run in the API runner's working directory, under its default user.
import { readFileSync } from 'node:fs';
import { loadHandbookCatalog, handbookContentRoot } from './dist/modules/handbook/handbook-catalog.js';

if (process.getuid() === 0) throw new Error('Handbook check must run as the non-root API user');
loadHandbookCatalog();

const images = new Set();
for (const file of ['pos.json', 'office.json']) {
  const articles = JSON.parse(readFileSync(new URL(file, handbookContentRoot), 'utf8'));
  for (const { sections } of articles) {
    for (const section of sections) {
      for (const view of [section, ...Object.values(section.variants ?? {})]) {
        for (const { file, darkFile } of view.images ?? []) {
          images.add(file);
          if (darkFile) images.add(darkFile);
        }
      }
    }
  }
}
if (!images.size) throw new Error('Empty Handbook image catalog');
for (const file of images) {
  const bytes = readFileSync(new URL(`images/${file}`, handbookContentRoot));
  if (!bytes.length) throw new Error(`Empty Handbook image: ${file}`);
}
console.log(`Handbook OK: uid=${process.getuid()}, 2 catalogs, ${images.size} images`);
