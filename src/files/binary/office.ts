/** What the Office formats share: XML, the links between their parts, and the properties of a file. */
import path from 'node:path';
import { SaxesParser } from 'saxes';
import { invalid } from './converted.js';
import type { ZipEntry } from './zip.js';

export type Parts = ReadonlyMap<string, ZipEntry>;

/** An element. Names come without their prefix, because programs choose different ones. */
export interface Xml {
  name: string;
  attributes: Record<string, string>;
  children: (Xml | string)[];
}

const DEEPEST = 200;
const localName = (name: string) => name.slice(name.indexOf(':') + 1);

/** Calls back for each element and text in order, which a large sheet needs to save memory. */
export function eachXml(
  text: string,
  on: {
    open(name: string, attributes: Record<string, string>): void;
    close(name: string): void;
    text(text: string): void;
  },
): void {
  const parser = new SaxesParser();
  let depth = 0;
  parser.on('error', () => {
    throw invalid('Office file');
  });
  parser.on('opentag', ({ name, attributes }) => {
    if (++depth > DEEPEST) throw invalid('Office file');
    on.open(localName(name), attributes);
  });
  parser.on('closetag', ({ name }) => {
    depth--;
    on.close(localName(name));
  });
  parser.on('text', on.text);
  parser.on('cdata', on.text);
  parser.write(text).close();
}

export function readXml(text: string): Xml {
  const root: Xml = { name: '', attributes: {}, children: [] };
  const around = [root];
  eachXml(text, {
    open(name, attributes) {
      const element: Xml = { name, attributes, children: [] };
      around.at(-1)!.children.push(element);
      around.push(element);
    },
    close: () => void around.pop(),
    text: (each) => void around.at(-1)!.children.push(each),
  });
  return root;
}

export const partText = (parts: Parts, name: string) =>
  parts.get(name)?.read().toString('utf8').replace(/^﻿/, '');

export function partXml(parts: Parts, name: string): Xml | undefined {
  const text = partText(parts, name);
  return text === undefined ? undefined : readXml(text);
}

/** An attribute by its name without the prefix, such as `val` for `w:val`. */
export function attribute({ attributes }: Pick<Xml, 'attributes'>, name: string) {
  if (attributes[name] !== undefined) return attributes[name];
  const key = Object.keys(attributes).find((each) => each.endsWith(`:${name}`));
  return key === undefined ? undefined : attributes[key];
}

/** The link of an element to another part. It always has a prefix, and a plain `id` is something else. */
export const linkOf = ({ attributes }: Xml, name = 'id') =>
  attributes[Object.keys(attributes).find((each) => each.endsWith(`:${name}`)) ?? ''];

export const elements = ({ children }: Xml): Xml[] =>
  children.filter((child) => typeof child !== 'string');

export const child = (parent: Xml | undefined, name: string) =>
  parent && elements(parent).find((each) => each.name === name);

/** The first element with this name at any depth. */
export const within = (parent: Xml | undefined, name: string) =>
  parent && everyWithin(parent, name).next().value;

export function* everyWithin(parent: Xml, name: string): Generator<Xml, undefined> {
  for (const each of elements(parent)) {
    if (each.name === name) yield each;
    yield* everyWithin(each, name);
  }
  return undefined;
}

export const plainText = (parent: Xml | undefined): string =>
  parent?.children.map((each) => (typeof each === 'string' ? each : plainText(each))).join('') ??
  '';

export interface Link {
  target: string;
  /** The last word of its kind, such as `slide` or `hyperlink`. */
  kind: string;
}

/** The links of a part by their ID. */
export function linksOf(parts: Parts, part: string): Map<string, Link> {
  const folder = path.posix.dirname(part);
  const list = partXml(
    parts,
    path.posix.join(folder, '_rels', `${path.posix.basename(part)}.rels`),
  );
  const links = new Map<string, Link>();
  for (const { attributes } of list ? everyWithin(list, 'Relationship') : []) {
    const { Id = '', Target = '', Type = '', TargetMode } = attributes;
    const target =
      TargetMode === 'External'
        ? Target
        : Target.startsWith('/')
          ? Target.slice(1)
          : path.posix.join(folder, Target);
    links.set(Id, { target, kind: path.posix.basename(Type) });
  }
  return links;
}

/** The part that holds the document itself, such as `word/document.xml`. */
export const mainPart = (parts: Parts) =>
  [...linksOf(parts, '').values()].find(({ kind }) => kind === 'officeDocument')?.target;

/** Title, author and dates, as far as the file names them. */
export function propertiesOf(parts: Parts): string[] {
  const core = partXml(parts, 'docProps/core.xml');
  const named = { title: 'title', creator: 'author', modified: 'last changed' };
  const found = Object.entries(named).flatMap(([name, label]) => {
    const value = plainText(within(core, name)).trim();
    return value ? [`${label}: ${value}`] : [];
  });
  return found.length > 0 ? [found.join(', ')] : [];
}

export const imagesIn = (parts: Parts) =>
  [...parts.keys()].filter((name) => /^(?:word|ppt|xl)\/media\//.test(name)).length;
