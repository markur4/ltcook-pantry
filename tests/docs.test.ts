/** Checks what docs/README.md asks of the documentation, as far as code can check it. */
import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { glossary } from '../build.js';

const root = path.join(import.meta.dir, '..');
const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
/** The pages with one outline. The Design and the root documents keep their own. */
const pages = [
  'README',
  'Explanations',
  'How-To-User-Guides',
  'References',
  'EXAMPLES',
  'Development',
];

/** The text without code blocks, whose lines are no headings and no links. */
const prose = (text: string) => text.replace(/^( *)(```|~~~)[^\n]*\n[\s\S]*?^\1\2 *$/gm, '');

/** The headings of a page with the anchors that GitHub gives them. */
function headings(text: string): { level: number; title: string; anchor: string }[] {
  const used = new Map<string, number>();
  return [...prose(text).matchAll(/^(#{1,6}) +(.+?) *$/gm)].map(([, marks, title]) => {
    const words = title!.replace(/<[^>]*>/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    const base = words
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_ -]/gu, '')
      .replaceAll(' ', '-');
    const times = used.get(base) ?? 0;
    used.set(base, times + 1);
    return { level: marks!.length, title: title!, anchor: times ? `${base}-${times}` : base };
  });
}

test('every relative link in the documents leads to a file and a heading that exist', () => {
  const listed = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '-z', '*.md'], {
    cwd: root,
    encoding: 'utf8',
  });
  const files = listed.stdout
    .split('\0')
    .filter((file) => file && existsSync(path.join(root, file)));
  expect(files).toContain('docs/Explanations.md');
  const broken: string[] = [];
  for (const file of files) {
    for (const [, target] of prose(read(file)).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z]+:/i.test(target!)) continue;
      const [name, anchor] = target!.split('#') as [string, string?];
      const linked = name ? path.join(path.dirname(file), name) : file;
      const at = path.join(root, linked);
      if (!existsSync(at)) broken.push(`${file} → ${target}`);
      else if (anchor && statSync(at).isFile()) {
        const text = read(linked);
        const named = [...text.matchAll(/<a id="([^"]+)"/g)].map(([, id]) => id);
        if (![...named, ...headings(text).map((heading) => heading.anchor)].includes(anchor))
          broken.push(`${file} → ${target}`);
      }
    }
  }
  expect(broken).toEqual([]);
});

test.each(pages)('the table of contents of docs/%s.md lists its sections in order', (page) => {
  const text = read(`docs/${page}.md`);
  const [title, ...sections] = headings(text).filter(({ level }) => level <= 2);
  expect(title!.level).toBe(1);
  expect(sections[0]!.level).toBe(1);
  const end = text.indexOf('\n<br>\n');
  expect(end).toBeGreaterThan(0); // < Without the spacer, the lists of the whole page would count.
  const contents = text.slice(0, end);
  const entries = [...contents.matchAll(/^( {2})?- \[(.+)\]\(#(.+)\)$/gm)];
  expect(entries.map(([, nested, name, anchor]) => [nested ? 2 : 1, name, anchor])).toEqual(
    sections.map(({ level, title, anchor }) => [level, title, anchor]),
  );
});

test('every JSON example in docs/ is valid', () => {
  let examples = 0;
  for (const page of pages)
    for (const [, , json] of read(`docs/${page}.md`).matchAll(
      /^( *)```json\n([\s\S]*?)^\1```$/gm,
    )) {
      expect(() => JSON.parse(json!), `${page}: ${json!.slice(0, 80)}`).not.toThrow();
      examples++;
    }
  expect(examples).toBeGreaterThan(0);
});

test('the glossary skill holds the whole section of the page, and nothing after it', () => {
  const page = [
    '# Explanations',
    '## Domain terminology\n',
    'A Pan holds soup.\n',
    '### Use the terms\n',
    'Say Pan.\n',
    '## Next\n',
    'Not a term.',
  ].join('\n');
  const skill = glossary(page);
  expect(skill).toStartWith('---\nname: glossary\n');
  expect(skill).toEndWith('A Pan holds soup.\n\n## Use the terms\n\nSay Pan.\n');
  expect(glossary('## Domain terminology\n\nA Pan holds soup.\n')).toEndWith('A Pan holds soup.\n');
  expect(() => glossary('# Explanations\n\nNo terms.\n')).toThrow('has no section');
  const linked = '## Domain terminology\n\nA Pan holds [soup](Soup.md).\n';
  expect(() => glossary(linked)).toThrow('Soup.md');
});
