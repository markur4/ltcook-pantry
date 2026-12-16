/**
 * Builds what the plugin ships apart from its own files: the server, the licenses of
 * everything inside it, and the glossary skill. `bun run build` writes the files, and a test
 * compares them.
 */
import { readdir } from 'node:fs/promises';
import path from 'node:path';

const root = import.meta.dir;

/** License texts for packages that ship none, as they stand in a later version of each. */
const licenseTexts: Record<string, string> = {
  'boolbase 1.0.0': `Copyright (c) 2014-2015, Felix Boehm <me@feedic.com>

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`,
};

/** The built files by their path in the repository. */
export async function build(): Promise<Record<string, string>> {
  const built = await Bun.build({
    entrypoints: [path.join(root, 'src/mcp/main.ts')],
    target: 'node',
    metafile: true,
  });
  // > LTCook's web tools run as a program of their own, away from the keys of the harness.
  const web = await Bun.build({
    entrypoints: [path.join(root, 'src/web/ltcook/web-mcp.mjs')],
    target: 'node',
    metafile: true,
    minify: { whitespace: true, syntax: true },
    // > Only the extension for Pi uses the first, and the settings turn PDF files off.
    external: ['@earendil-works/*', 'unpdf'],
  });
  return {
    'plugin/server/pantry.mjs': await built.outputs[0]!.text(),
    'plugin/server/web.mjs': await web.outputs[0]!.text(),
    'plugin/LICENSE': await Bun.file(path.join(root, 'LICENSE')).text(),
    'plugin/skills/glossary/SKILL.md': glossary(
      await Bun.file(path.join(root, 'docs/Explanations.md')).text(),
    ),
    'plugin/THIRD_PARTY_NOTICES.md': await notices([
      ...Object.keys(built.metafile!.inputs),
      ...Object.keys(web.metafile!.inputs),
    ]),
  };
}

/**
 * The skill that gives agents the work terms. People read and change them in
 * `docs/Explanations.md`, which an installed plugin does not contain.
 */
export function glossary(explanations: string): string {
  // > The section ends at the next heading of its own level or above, at the spacer before it,
  // > or at the end of the page.
  const section = /^## Domain terminology\n([\s\S]*?)(?:^#{1,2} |^<br>|(?![\s\S]))/m.exec(
    explanations,
  )?.[1];
  if (!section) throw new Error('docs/Explanations.md has no section "Domain terminology".');
  const relative = /\]\((?![a-z]+:)[^)]*\)/i.exec(section)?.[0];
  if (relative)
    throw new Error(
      `"Domain terminology" links to ${relative}, which no installed plugin contains.`,
    );
  return [
    '---',
    'name: glossary',
    'description: Defines the work terms Design, Plan, Pass-Preparation, Pass, Task, Step and Action. Read it before planning, assigning, reviewing or reporting work, and when instructions use one of these terms.',
    '---\n',
    '<!-- Built from "Domain terminology" in docs/Explanations.md by `bun run build`. Change that page, never this file. -->\n',
    '# Glossary of the work terms\n',
    `${section.trim().replace(/^###(?= )/gm, '##')}\n`,
  ].join('\n');
}

/** The license of each package that the server contains, going by the files it is built from. */
export async function notices(files: readonly string[]): Promise<string> {
  // > A package can hold packages of its own. The last `node_modules` in a path names it.
  const folders = files.flatMap(
    (file) => /^.*node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/.exec(file)?.[0] ?? [],
  );
  const sections = await Promise.all(
    [...new Set(folders)].map(async (folder) => {
      const at = path.resolve(root, folder);
      const { name, version, license } = await Bun.file(path.join(at, 'package.json')).json();
      const texts = (await readdir(at)).filter((file) => /^(?:licen[cs]e|notice)/i.test(file));
      const known = licenseTexts[`${name} ${version}`];
      if (texts.length === 0 && !known) throw new Error(`${name} ships no license text.`);
      const read = await Promise.all(
        texts.sort().map((file) => Bun.file(path.join(at, file)).text()),
      );
      const text = (texts.length ? read : [known!])
        .map((each) => each.replaceAll('\r\n', '\n').trim())
        .join('\n\n');
      return `## ${name} ${version}\n\nLicense: ${license}\n\n\`\`\`text\n${text}\n\`\`\`\n`;
    }),
  );
  return [
    '# Third-party notices\n',
    '`server/pantry.mjs` and `server/web.mjs` contain the packages below. `bun run build` writes this file.\n',
    ...sections.sort(),
    await copiedNotice(),
  ].join('\n');
}

/** `src/web/public-code/` is a copy, so no package in the bundle brings its licenses. */
async function copiedNotice(): Promise<string> {
  const folder = path.join(root, 'src/web/public-code');
  const texts = await Promise.all(
    ['LICENSE', 'THIRD_PARTY_NOTICES.md'].map((file) => Bun.file(path.join(folder, file)).text()),
  );
  return `## @nicknisi/pi-codesearch 0.3.4\n\nLicense: MIT\n\n\`\`\`text\n${texts.map((text) => text.trim()).join('\n\n')}\n\`\`\`\n`;
}

if (import.meta.main)
  for (const [file, text] of Object.entries(await build()))
    await Bun.write(path.join(root, file), text);
