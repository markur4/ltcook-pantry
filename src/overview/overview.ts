/** What an agent should know about a repository and its environment before it starts. */
import { access } from 'node:fs/promises';
import { listDevRoutines, readDevRoutines, type Source } from '../dev-routines/list.js';
import { checkoutRoot, relative } from '../place/root.js';
import { hostPath, type Place, type Run } from '../place/run.js';
import { documentLevels, documentLines, type Documents, readDocuments } from './docs.js';
import { findPrograms, programLines, type Programs } from './programs.js';
import { systemLines } from './system.js';
import { readVariables, variableLevels, variableLines } from './variables.js';

/** The variable that names the parts to leave out. */
export const SKIP_VARIABLE = 'PANTRY_OVERVIEW_SKIP';

/** The parts that somebody can switch off or ask for. `state` is read by `repositoryState`. */
export const parts = ['programs', 'variables', 'routines', 'docs', 'state'] as const;
export type Part = (typeof parts)[number];

/** The parts named in a text such as `programs, docs`. */
export function skippedParts(text = ''): { skip: ReadonlySet<Part>; unknown: string[] } {
  const named = text
    .toLowerCase()
    .split(/[\s,;]+/)
    .filter(Boolean);
  const isPart = (name: string): name is Part => parts.some((part) => part === name);
  return { skip: new Set(named.filter(isPart)), unknown: named.filter((name) => !isPart(name)) };
}

/** What was found. Every text with its own filter and budget is written from the same facts. */
export interface Overview {
  system: string[];
  programs?: Programs;
  variables: Awaited<ReturnType<typeof readVariables>>;
  /** Undefined when nobody looked for them, which is not the same as none. */
  routines?: Source[];
  docs: Documents;
}

/** Undefined when the folder cannot be read. A part that fails is left out. */
export async function readOverview({
  run,
  place,
  signal,
  skip = new Set(),
}: {
  run: Run;
  place: Place;
  signal: AbortSignal;
  skip?: ReadonlySet<Part>;
}): Promise<Overview | undefined> {
  const exists = await access(hostPath(place)).then(
    () => true,
    () => false,
  );
  if (!exists) return undefined;
  const root = (await checkoutRoot(place)) ?? place;
  const within = relative(root, place.directory);
  const folders = within ? [within, ''] : [''];
  const unless = <T, E>(part: Part, read: () => Promise<T>, empty: E): Promise<T | E> | E =>
    skip.has(part) ? empty : read().catch(() => empty);
  const [system, programs, variables, routines, docs] = await Promise.all([
    systemLines(run, root, within),
    unless('programs', () => findPrograms(run, root, signal), undefined),
    unless('variables', () => readVariables(root, folders), []),
    unless('routines', () => readDevRoutines({ run, root, folders, signal }), undefined),
    unless('docs', () => readDocuments(root, folders), {
      documents: [],
      more: 0,
      unreadable: [],
    }),
  ]);
  return { system, programs, variables, routines, docs };
}

/** The most that the variables may take of the budget when other parts need room too. */
const variableShare = 0.4;

/**
 * The overview as text. When the budget is short, the headings of the documents go first, and
 * then the comments and the parameters of the dev routines. What that saves is free for headings.
 */
export function overviewText(
  { system, programs, variables, routines, docs }: Overview,
  { filter, budget }: { filter?: string; budget: number },
): { text: string; shortened: boolean } {
  const wanted = filter?.trim().toLowerCase() || undefined;
  const direnv = programs && programs.found.includes('direnv');
  const opening = [
    ['Overview of this repository and its environment.', ...system].join('\n'),
    programs ? programLines(programs, wanted).join('\n') : '',
  ].filter(Boolean);
  // > Each part ends with an empty line.
  const size = (texts: readonly string[]) => texts.reduce((sum, text) => sum + text.length + 2, 0);
  const shared = routines || docs.documents.length;
  const room = shared ? Math.floor(budget * variableShare) : budget - size(opening);
  const levels = shared ? variableLevels : [Infinity, 200, ...variableLevels];
  const variableTexts = levels.map((most) =>
    variableLines(variables, { wanted, direnv, most }).join('\n'),
  );
  const named =
    variableTexts.find((text) => text.length <= room) ??
    cut(variableTexts.at(-1)!, room, 'More variables are not listed.');
  const facts = [...opening, named].filter(Boolean);

  const documents = documentLevels.map((level) => documentLines(docs, level, wanted).join('\n'));
  const names = documents.at(-1)!;
  const list =
    routines &&
    listDevRoutines(routines, {
      filter: wanted && filter,
      // > The names of the documents keep a little room, and no more than that.
      budget: Math.max(budget - size(facts) - Math.min(names.length + 2, 800), 1000),
    });
  const before = [...facts, ...(list ? [list.text] : [])];
  const left = budget - size(before);
  const fitting = documents.find((text) => text.length <= left);
  const chosen = fitting ?? cut(names, left, 'More documents are not listed.');
  return {
    text: [...before, chosen].filter(Boolean).join('\n\n'),
    shortened: named !== variableTexts[0] || Boolean(list?.shortened) || chosen !== documents[0],
  };
}

function cut(text: string, budget: number, note: string): string {
  const kept = text.slice(0, Math.max(budget - note.length - 1, 0));
  const end = Math.max(kept.lastIndexOf(', '), kept.lastIndexOf('\n'));
  return end > 0 ? `${kept.slice(0, end)}\n${note}` : '';
}
