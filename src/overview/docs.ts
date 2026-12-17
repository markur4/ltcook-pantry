/** The documents of a repository with their headings, so that an agent knows what they answer. */
import type { Dirent } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { markdownHeadings } from '../files/inspect/markdown.js';
import { hostPath, type Place } from '../place/run.js';

interface Document {
  /** As seen from the root. */
  file: string;
  /** The headings of the first two levels, without the title when it repeats the file's name. */
  headings: { text: string; level: number }[];
}

export interface Documents {
  documents: Document[];
  /** Documents that were not looked at, because there are too many. */
  more: number;
  /** Folders that exist but cannot be read. */
  unreadable: string[];
}

const most = { documents: 150, bytes: 1024 * 1024, characters: 80 };
const isMarkdown = (file: string) => /\.(?:md|mdx|markdown)$/i.test(file);
const isDocument = (file: string) =>
  isMarkdown(file) || /\.(?:rst|adoc|txt|pdf|docx?|ipynb|typ|tex)$/i.test(file);

/** The documents below `docs/` in some folders of the checkout. The empty name is the root. */
export async function readDocuments(root: Place, folders: readonly string[]): Promise<Documents> {
  const unreadable = new Set<string>();
  const entriesOf = (folder: string) =>
    readdir(hostPath(root, folder), { withFileTypes: true }).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') unreadable.add(`${folder || '.'}/`);
        return [];
      },
    );
  const found = await Promise.all(
    folders.map(async (folder) => {
      const entries = await entriesOf(folder);
      const named = entries.filter(
        (entry) => entry.isDirectory() && /^(?:docs?|documentation)$/i.test(entry.name),
      );
      const below = named.map(({ name }) =>
        filesBelow(entriesOf, folder ? `${folder}/${name}` : name),
      );
      return (await Promise.all(below)).flat();
    }),
  );
  const files = found.flat();
  const documents = await Promise.all(
    files.slice(0, most.documents).map(async (file) => ({
      file,
      headings: isMarkdown(file) ? await headingsOf(root, file).catch(() => []) : [],
    })),
  );
  return { documents, more: files.length - documents.length, unreadable: [...unreadable] };
}

/** The documents of a folder, its README first, and then those of its subfolders. */
async function filesBelow(
  entriesOf: (folder: string) => Promise<Dirent[]>,
  folder: string,
  depth = 0,
): Promise<string[]> {
  const entries = await entriesOf(folder);
  const isReadme = (name: string) => /^(?:readme|index)\./i.test(name);
  const sorted = entries
    .filter(({ name }) => !/^(?:[._]|node_modules$)/.test(name))
    .sort(
      (a, b) => Number(isReadme(b.name)) - Number(isReadme(a.name)) || (a.name < b.name ? -1 : 1),
    );
  const files = sorted.filter((entry) => entry.isFile() && isDocument(entry.name));
  const folders = depth < 4 ? sorted.filter((entry) => entry.isDirectory()) : [];
  const below = folders.map(({ name }) => filesBelow(entriesOf, `${folder}/${name}`, depth + 1));
  return [...files.map(({ name }) => `${folder}/${name}`), ...(await Promise.all(below)).flat()];
}

async function headingsOf(root: Place, file: string): Promise<Document['headings']> {
  const where = hostPath(root, file);
  if ((await stat(where)).size > most.bytes) return [];
  const name = file.slice(file.lastIndexOf('/') + 1).replace(/\.\w+$/, '');
  return markdownHeadings(await readFile(where, 'utf8'))
    .filter(({ level }) => level <= 2)
    .map(({ heading, level }) => ({ text: plain(heading), level }))
    .filter(({ text }) => text && !/^(?:table of )?contents$/i.test(text))
    .filter(({ text }, index) => index > 0 || letters(text) !== letters(name));
}

/** A heading without its markup, as part of one line. */
function plain(heading: string): string {
  const text = heading
    .replace(/!\[[^\]]*\]\([^)]*\)|<[^>]*>/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`]/g, '')
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim();
  return text.length > most.characters ? `${text.slice(0, most.characters - 1)}…` : text;
}

/** The letters of a title, without the number of its section. */
const letters = (text: string) =>
  text
    .toLowerCase()
    .replace(/^\d+[.)]\s/, '')
    .replace(/[^\p{L}\p{N}]/gu, '');

// ===============================================================
// == Text

/** Every heading, only those of each document's top level, or only the names of the files. */
export const documentLevels = ['full', 'top', 'names'] as const;

export function documentLines(
  { documents, more }: Documents,
  level: (typeof documentLevels)[number],
  wanted?: string,
): string[] {
  const shown = documents.flatMap(({ file, headings }) => {
    if (!wanted || file.toLowerCase().includes(wanted)) return [{ file, headings }];
    const matching = headings.filter(({ text }) => text.toLowerCase().includes(wanted));
    return matching.length ? [{ file, headings: matching }] : [];
  });
  if (!shown.length) return [];
  const rest = more > 0 ? [`${more} more documents are not listed.`] : [];
  if (level === 'names') {
    const folders = new Map<string, string[]>();
    for (const { file } of shown) {
      const end = file.lastIndexOf('/') + 1;
      const folder = file.slice(0, end);
      folders.set(folder, [...(folders.get(folder) ?? []), file.slice(end)]);
    }
    return [
      'Documents:',
      ...[...folders].map(([folder, files]) => `${folder}: ${files.join(', ')}`),
      ...rest,
    ];
  }
  return [
    'Documents with their sections. To read one section, call file_inspect with `file` and `section`.',
    ...shown.map(({ file, headings }) => {
      // > A spread of tens of thousands of headings would exceed the call stack.
      const top = headings.reduce((least, heading) => Math.min(least, heading.level), Infinity);
      // > A single title above the sections says less than they do.
      const alone = headings.filter((heading) => heading.level === top).length === 1;
      const kept =
        level === 'full'
          ? headings
          : headings.filter((heading) => heading.level === top || (alone && heading.level === 2));
      return kept.length ? `${file}: ${kept.map(({ text }) => text).join('; ')}` : file;
    }),
    ...rest,
  ];
}
