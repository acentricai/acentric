// Copies site/ to dist/ for deploying, adding ?v=<hash of the file> to every link to one of the
// site's own files: /styles.css becomes /styles.css?v=1a2b3c4d. Cloudflare tells browsers to keep
// CSS, JS, images and fonts for hours but to fetch the pages every time, so a fresh page names its
// files by their contents and a changed file is never read from a stale cache.
// No dependencies.
import { createHash } from 'node:crypto';
import { cp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const site = join(import.meta.dirname, 'site');
const dist = join(import.meta.dirname, 'dist');

await rm(dist, { recursive: true, force: true });
await cp(site, dist, { recursive: true });

const files = (await readdir(dist, { recursive: true })).map((name) => name.split('\\').join('/'));
const hashes = new Map();

async function hashOf(path) {
  if (!hashes.has(path)) {
    const file = join(dist, path);
    const isFile = await stat(file).then(
      (info) => info.isFile(),
      () => false,
    );
    const hash = isFile
      ? createHash('sha256')
          .update(await readFile(file))
          .digest('hex')
          .slice(0, 8)
      : null;
    hashes.set(path, hash);
  }
  return hashes.get(path);
}

// A link to a file in the site, as /path, gets ?v=; pages (/about) and links elsewhere stay as they are.
async function stamp(path, pattern) {
  const file = join(dist, path);
  const text = await readFile(file, 'utf8');
  let out = '';
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const { link } = match.groups;
    const hash = await hashOf(link.slice(1));
    const at = match.index + match[0].indexOf(link) + link.length;
    out += text.slice(last, at) + (hash ? `?v=${hash}` : '');
    last = at;
  }
  await writeFile(file, out + text.slice(last));
}

// The stylesheets first: they name the fonts, and the pages then name the stylesheets as stamped.
for (const path of files.filter((name) => extname(name) === '.css')) {
  await stamp(path, /url\((['"]?)(?<link>\/[^'")?#]+)\1\)/g);
}
for (const path of files.filter((name) => extname(name) === '.html')) {
  await stamp(path, /(?:src|href)="(?<link>\/[^"?#]+)"/g);
}

console.log(
  `dist/: ${files.length} entries, ${[...hashes.values()].filter(Boolean).length} files stamped`,
);
