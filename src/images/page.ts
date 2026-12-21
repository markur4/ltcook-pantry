/**
 * The page of `image_montage`: one HTML file that shows one panel at a time and steps to the next
 * with a click or a tap. It holds the sheet once and cuts each panel out of it with CSS, so it
 * needs no script. The page is for a person, and the model never reads it.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Box } from './montage.js';

/** How long a page stays before the next one removes it. */
const KEPT_MILLISECONDS = 24 * 60 * 60 * 1_000;

const escaped = (text: string) => text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);

/** Where a background of `whole` pixels starts so that `offset` is the first one in view. */
const share = (offset: number, inside: number, whole: number) =>
  whole === inside ? 0 : (offset / (whole - inside)) * 100;

/**
 * @param sheet The PNG of the sheet.
 * @param size The width and the height of the sheet.
 * @param panels The name of each panel, and its output box on the sheet.
 * @returns The HTML of the page. Hidden radio buttons hold the shown panel, and the label of a
 * panel leads to the radio button of the next one, and from the last to the first. It fills the
 * window, so that a thumb need not hit a flat panel.
 */
export function pageOf(
  sheet: Buffer,
  size: [width: number, height: number],
  panels: { name: string; box: Box }[],
): string {
  const [sheetWidth, sheetHeight] = size;
  const count = panels.length;
  const radios = panels
    .map((_, n) => `<input type="radio" name="panel" id="p${n}"${n === 0 ? ' checked' : ''}>`)
    .join('');
  const rules = panels.map((_, n) => `#p${n}:checked~main #v${n}{display:block}`).join('\n');
  const views = panels.map(({ name, box: [left, top, right, bottom] }, n) => {
    const width = right - left;
    const height = bottom - top;
    // < A tall panel leaves room for its tag, which stands below it and hides no pixel.
    const style =
      `width:min(100%,calc((100svh - 3em)*${width}/${height}));aspect-ratio:${width}/${height};` +
      `background-size:${(sheetWidth / width) * 100}% auto;` +
      `background-position:${share(left, width, sheetWidth)}% ${share(top, height, sheetHeight)}%`;
    return (
      `<label for="p${(n + 1) % count}" id="v${n}"><div style="${style}"></div>` +
      `<span>${n + 1}/${count} · ${escaped(name)} · tap for next</span></label>`
    );
  });
  return `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>image_montage · ${count} panels</title>
<style>
body{margin:0;background:#1e1e1e;font:16px system-ui,sans-serif}
input{display:none}
main>label{display:none;min-height:100svh;cursor:pointer;user-select:none;-webkit-tap-highlight-color:transparent}
main div{background-image:url(data:image/png;base64,${sheet.toString('base64')});background-repeat:no-repeat;image-rendering:pixelated}
main span{display:block;padding:8px 10px;color:#fff;overflow-wrap:anywhere}
${rules}
</style>
${radios}
<main>
${views.join('\n')}
</main>
`;
}

/** Removes the pages of a folder that are older than a day. Removing is a courtesy. */
async function removeOld(folder: string): Promise<void> {
  try {
    const limit = Date.now() - KEPT_MILLISECONDS;
    const pages = (await readdir(folder)).filter((name) => /^montage-.*\.html$/.test(name));
    await Promise.all(
      pages.map(async (name) => {
        const file = path.join(folder, name);
        try {
          if ((await stat(file)).mtimeMs < limit) await rm(file, { force: true });
        } catch {
          // < A page that another server removed meanwhile, or that Windows holds open, stays.
        }
      }),
    );
  } catch {
    // < The folder cannot be read, and the page is written all the same.
  }
}

/**
 * Writes the page as `montage-<UTC yyyymmdd-hhmmss>-<8 hex digits>.html`, readable by its owner
 * only, because it holds the pixels of the user's images. Then removes the pages that are older
 * than 24 hours.
 * @returns The absolute path of the page.
 * @throws The error of the folder or of the file, which has a `code` such as `EACCES`.
 */
export async function writePage(folder: string, html: string): Promise<string> {
  await mkdir(folder, { recursive: true });
  const time = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  const file = path.resolve(folder, `montage-${time}-${randomBytes(4).toString('hex')}.html`);
  // > `wx` fails where the name exists, so that no page overwrites another.
  await writeFile(file, html, { flag: 'wx', mode: 0o600 });
  await removeOld(folder);
  return file;
}
