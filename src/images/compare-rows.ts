/**
 * The rows behind `image_compare_set`: it decides which image of the left side belongs to which of
 * the right side. It knows only names, opens no file, and never pairs by what a picture shows.
 */
import path from 'node:path';
import { Refusal } from '../tools/tool.js';
import { byName } from './folder.js';

/** An image by what the answer calls it, and by the path under which this process reads it. */
export interface Picture {
  shown: string;
  key: string;
}

/** One key with the images that carry it. More than one on a side means that the name is unclear. */
export interface Row {
  label: string;
  left: Picture[];
  right: Picture[];
}

/** A pair that the agent named, because the two files have different names. */
export interface NamedPair {
  left?: string | undefined;
  right?: string | undefined;
  key?: string | undefined;
}

export const SIDES = ['left', 'right'] as const;
export type Side = (typeof SIDES)[number];

/** The same accented name can be stored in two ways, and macOS prefers the other one. */
const normal = (name: string) => name.normalize('NFC');
const withoutSuffix = (name: string) =>
  normal(name.slice(0, name.length - path.posix.extname(name).length)).toLowerCase();

function grouped(pictures: Picture[], keyOf: (name: string) => string): Map<string, Picture[]> {
  const groups = new Map<string, Picture[]>();
  for (const picture of pictures) {
    const key = keyOf(picture.shown);
    groups.set(key, [...(groups.get(key) ?? []), picture]);
  }
  return groups;
}

/** Two names that differ are both shown, because either may be the one that a reader looks for. */
function labelOf(left: Picture[], right: Picture[]): string {
  const [a, b] = [left[0]?.shown, right[0]?.shown];
  if (a === undefined || b === undefined || normal(a) === normal(b)) return (a ?? b)!;
  return `${a} | ${b}`;
}

/**
 * Pairs by the whole path below the two folders. What is left over then pairs by the path without
 * its suffix and in any case, such as `fern.png` with `Fern.webp`. When several files share such a
 * name, they stay together in one row, and nobody guesses which one was meant.
 */
function paired(left: Picture[], right: Picture[]): Row[] {
  const rows: Row[] = [];
  let rest = { left, right };
  for (const keyOf of [normal, withoutSuffix]) {
    const groups = { left: grouped(rest.left, keyOf), right: grouped(rest.right, keyOf) };
    rest = { left: [], right: [] };
    for (const [key, some] of groups.left) {
      const others = groups.right.get(key);
      groups.right.delete(key);
      if (others) rows.push({ label: labelOf(some, others), left: some, right: others });
      else rest.left.push(...some);
    }
    for (const others of groups.right.values()) rest.right.push(...others);
  }
  for (const picture of rest.left) rows.push({ label: picture.shown, left: [picture], right: [] });
  for (const picture of rest.right) rows.push({ label: picture.shown, left: [], right: [picture] });
  return rows;
}

/** @throws A `Refusal` when two rows would have one name, because a reader could not tell them apart. */
function checkLabels(rows: Row[]): void {
  const seen = new Set<string>();
  for (const { label } of rows) {
    const key = normal(label);
    if (seen.has(key))
      throw new Refusal(`Two rows would be named ${label}. Give each pair a \`key\` of its own.`);
    seen.add(key);
  }
}

/**
 * The rows of two folders, in the order of their names.
 * @param sides The images of each folder, named by their path below it.
 * @param named Pairs of paths below the two folders. Their files take part in no other row.
 * @throws A `Refusal` for a named file that the folder does not have, or that is named twice.
 */
export function rowsOfFolders(sides: Record<Side, Picture[]>, named: NamedPair[]): Row[] {
  const taken = { left: new Set<Picture>(), right: new Set<Picture>() };
  const own = named.map((pair): Row => {
    const row: Row = { label: pair.key ?? '', left: [], right: [] };
    for (const side of SIDES) {
      const name = pair[side];
      if (name === undefined) continue;
      const wanted = normal(name.replace(/^\.\//, ''));
      const found =
        sides[side].find(({ shown }) => shown === name) ??
        sides[side].find(({ shown }) => normal(shown) === wanted);
      if (!found)
        throw new Refusal(
          `The ${side} folder has no image ${name}. With two folders, a pair names paths below them.`,
        );
      if (taken[side].has(found))
        throw new Refusal(`${name} is in two pairs. Name each image of a side once.`);
      taken[side].add(found);
      row[side] = [found];
    }
    return { ...row, label: pair.key ?? labelOf(row.left, row.right) };
  });
  const rest = (side: Side) => sides[side].filter((picture) => !taken[side].has(picture));
  const rows = [...own, ...paired(rest('left'), rest('right'))];
  checkLabels(rows);
  return rows.sort((a, b) => byName(a.label, b.label));
}

/**
 * The rows of a list without folders, in the order given.
 * @param keyOf Leads to the path under which this process reads a named file.
 */
export function rowsOfList(named: NamedPair[], keyOf: (name: string) => string): Row[] {
  const pictures = (name: string | undefined): Picture[] =>
    name === undefined ? [] : [{ shown: name, key: keyOf(name) }];
  const rows = named.map((pair): Row => {
    const [left, right] = [pictures(pair.left), pictures(pair.right)];
    return { label: pair.key ?? labelOf(left, right), left, right };
  });
  checkLabels(rows);
  return rows;
}
