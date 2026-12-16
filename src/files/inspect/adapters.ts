import { visit as visitJson } from 'jsonc-parser';
import { parseTOML, ParseError as TomlError, type AST } from 'toml-eslint-parser';
import {
  isAlias,
  isMap,
  isNode,
  isScalar,
  isSeq,
  parseAllDocuments,
  visit,
  type Node as YamlNode,
} from 'yaml';

export type InspectFormat = 'json' | 'jsonl' | 'toml' | 'yaml' | 'xml' | 'csv' | 'markdown';
export type InspectSpan = { startLine: number; endLine: number };
export type InspectNode = (
  | { kind: 'object'; entries: { key: string; node: InspectNode }[] }
  | { kind: 'array'; items: InspectNode[] }
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: number | string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'null' }
  | { kind: 'date' | 'time' | 'datetime'; value: string }
) & { span?: InspectSpan };

/** What a parser had to leave out or read differently. It reaches the agent as a diagnostic. */
export type InspectNote = { code: string; message: string };

type ObjectNode = Extract<InspectNode, { kind: 'object' }>;
type Collection = Extract<InspectNode, { kind: 'array' | 'object' }>;

const MAX_DEPTH = 64;
/** A backstop. The memory and time of the parser process usually end first. */
const MAX_NODES = 50_000_000;
/** A few nested aliases can stand for billions of values, so what they expand to is counted. */
const MAX_ALIASED_NODES = 2_000_000;
const TOML_DUPLICATE_MESSAGE = new TomlError('dupe-keys', 0, 1, 0).message;

export class InspectParseError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function at(line?: number) {
  return line === undefined ? '' : ` The parser stopped in line ${line}.`;
}

function invalid(line?: number) {
  return new InspectParseError(
    'invalid-document',
    'The file is not valid in the detected format.' + at(line),
  );
}

function duplicate(line?: number) {
  return new InspectParseError(
    'duplicate-key',
    'An object or table contains a duplicate key.' + at(line),
  );
}

function unsupported() {
  return new InspectParseError(
    'unsupported-construct',
    'The file contains a construct that Inspect cannot represent faithfully.',
  );
}

class NodeBudget {
  constructor(private remaining = MAX_NODES) {}

  take(depth: number) {
    if (depth > MAX_DEPTH || --this.remaining < 0)
      throw new InspectParseError('structure-limit', 'The document exceeds the structure limits.');
  }
}

/** Map half-open parser offsets to inclusive lines without copying source fragments. */
function sourceLines(text: string) {
  const starts = [0];
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '\n' || (text[index] === '\r' && text[index + 1] !== '\n'))
      starts.push(index + 1);
  }
  function line(offset: number) {
    let low = 0;
    let high = starts.length;
    while (low + 1 < high) {
      const middle = (low + high) >>> 1;
      if (starts[middle]! <= offset) low = middle;
      else high = middle;
    }
    return low + 1;
  }
  return (start: number, end: number): InspectSpan => ({
    startLine: line(start),
    endLine: line(Math.max(start, end - 1)),
  });
}

/** Preserve the source number when its JS serialization cannot reproduce it. */
function exactNumber(value: number | bigint, source: string): number | string {
  if (typeof value === 'bigint')
    return value.toString() === source && Number.isSafeInteger(Number(value))
      ? Number(value)
      : source;
  return Number.isFinite(value) &&
    (!Number.isInteger(value) || Number.isSafeInteger(value)) &&
    !Object.is(value, -0) &&
    String(value) === source
    ? value
    : source;
}

function validateKey(key: string) {
  if (/[\uD800-\uDFFF]/u.test(key)) throw unsupported();
}

/** `firstLine` counts the lines before `text`, for a text that is one line of a file. */
function parseJson(text: string, budget: NodeBudget, firstLine = 0): InspectNode {
  type Frame =
    | { node: ObjectNode; seen: Set<string>; key?: string }
    | { node: Extract<InspectNode, { kind: 'array' }> };
  const frames: Frame[] = [];
  let root: InspectNode | undefined;

  function append(node: InspectNode, line: number) {
    budget.take(frames.length);
    node.span = { startLine: firstLine + line + 1, endLine: firstLine + line + 1 };
    const parent = frames.at(-1);
    if (!parent) root = node;
    else if ('seen' in parent && parent.key !== undefined) {
      parent.node.entries.push({ key: parent.key, node });
      parent.key = undefined;
    } else if (parent.node.kind === 'array') parent.node.items.push(node);
    else throw invalid();
  }

  function end(_offset: number, _length: number, line: number) {
    const frame = frames.pop();
    if (!frame?.node.span) throw invalid();
    frame.node.span.endLine = firstLine + line + 1;
  }

  // > Build the query tree directly from parser events. A separate syntax tree
  // would retain duplicate objects for every property and value.
  visitJson(
    text,
    {
      onObjectBegin(_offset, _length, line) {
        const node: ObjectNode = { kind: 'object', entries: [] };
        append(node, line);
        frames.push({ node, seen: new Set<string>() });
      },
      onObjectProperty(key, _offset, _length, line) {
        const frame = frames.at(-1);
        if (!frame || !('seen' in frame)) throw invalid();
        validateKey(key);
        if (frame.seen.has(key)) throw duplicate(firstLine + line + 1);
        frame.seen.add(key);
        frame.key = key;
      },
      onObjectEnd: end,
      onArrayBegin(_offset, _length, line) {
        const node: Extract<InspectNode, { kind: 'array' }> = { kind: 'array', items: [] };
        append(node, line);
        frames.push({ node });
      },
      onArrayEnd: end,
      onLiteralValue(value: unknown, offset, length, line) {
        if (value === null) append({ kind: 'null' }, line);
        else if (typeof value === 'string') append({ kind: 'string', value }, line);
        else if (typeof value === 'boolean') append({ kind: 'boolean', value }, line);
        else if (typeof value === 'number')
          append(
            { kind: 'number', value: exactNumber(value, text.slice(offset, offset + length)) },
            line,
          );
        else throw invalid();
      },
      onError(_error, _offset, _length, line) {
        throw invalid(firstLine + line + 1);
      },
    },
    { disallowComments: true },
  );
  if (!root || frames.length) throw invalid();
  return root;
}

/** One JSON value per line, read as a list. A log that is still being written may end in half a line. */
function parseJsonLines(text: string, budget: NodeBudget, notes: InspectNote[]): InspectNode {
  const items: InspectNode[] = [];
  budget.take(0);
  let start = 0;
  let line = 0;
  while (start < text.length) {
    const found = text.indexOf('\n', start);
    const end = found < 0 ? text.length : found;
    const source = text.slice(start, end);
    if (source.trim()) {
      try {
        items.push(parseJson(source, budget, line));
      } catch (error) {
        const unfinished = found < 0 && items.length > 0;
        if (
          !unfinished ||
          !(error instanceof InspectParseError) ||
          error.code === 'structure-limit'
        )
          throw error;
        notes.push({
          code: 'incomplete-line',
          message: `Line ${line + 1}, the last one, is not complete and is left out.`,
        });
      }
    }
    start = end + 1;
    line++;
  }
  return { kind: 'array', items, span: { startLine: 1, endLine: Math.max(1, line) } };
}

function parseToml(text: string, budget: NodeBudget): InspectNode {
  const lines = sourceLines(text);
  let top: AST.TOMLTopLevelTable;
  try {
    [top] = parseTOML(text, { tomlVersion: '1.0' }).body;
  } catch (error) {
    if (!(error instanceof TomlError)) throw error;
    throw error.message === TOML_DUPLICATE_MESSAGE
      ? duplicate(error.lineNumber)
      : invalid(error.lineNumber);
  }

  const members = new WeakMap<ObjectNode, Map<string, InspectNode>>();
  function get(node: Collection, key: string | number): InspectNode | undefined {
    if (node.kind === 'array' && typeof key === 'number') return node.items[key];
    if (node.kind === 'object' && typeof key === 'string') return members.get(node)?.get(key);
    throw invalid();
  }
  function add(node: Collection, key: string | number, item: InspectNode) {
    if (node.kind === 'array' && key === node.items.length) {
      node.items.push(item);
      return;
    }
    if (node.kind === 'object' && typeof key === 'string') {
      let entries = members.get(node);
      if (!entries) members.set(node, (entries = new Map()));
      entries.set(key, item);
      node.entries.push({ key, node: item });
      return;
    }
    throw invalid();
  }

  // > resolvedKey includes the array indices that the TOML parser resolved from table declarations.
  function tableAt(root: ObjectNode, path: readonly (string | number)[], depth: number) {
    let current: Collection = root;
    for (const [index, key] of path.entries()) {
      let child = get(current, key);
      if (!child) {
        budget.take(depth + index + 1);
        child =
          typeof path[index + 1] === 'number'
            ? { kind: 'array', items: [] }
            : { kind: 'object', entries: [] };
        add(current, key, child);
      }
      if (child.kind !== 'object' && child.kind !== 'array') throw duplicate();
      current = child;
    }
    if (current.kind !== 'object') throw invalid();
    return current;
  }

  function addPair(parent: ObjectNode, pair: AST.TOMLKeyValue, depth: number) {
    const keys = pair.key.keys.map((key) => (key.type === 'TOMLBare' ? key.name : key.value));
    const key = keys.pop();
    if (key === undefined) throw invalid();
    validateKey(key);
    for (const segment of keys) validateKey(segment);
    const table = tableAt(parent, keys, depth);
    if (get(table, key)) throw duplicate();
    add(table, key, convert(pair.value, depth + keys.length + 1));
  }

  function convert(node: AST.TOMLContentNode, depth: number): InspectNode {
    budget.take(depth);
    const span = lines(...node.range);
    if (node.type === 'TOMLArray')
      return { kind: 'array', items: node.elements.map((item) => convert(item, depth + 1)), span };
    if (node.type === 'TOMLInlineTable') {
      const object: ObjectNode = { kind: 'object', entries: [], span };
      for (const pair of node.body) addPair(object, pair, depth);
      return object;
    }
    switch (node.kind) {
      case 'string':
        return { kind: 'string', value: node.value, span };
      case 'boolean':
        return { kind: 'boolean', value: node.value, span };
      case 'integer':
        return { kind: 'number', value: exactNumber(node.bigint, text.slice(...node.range)), span };
      case 'float':
        return { kind: 'number', value: exactNumber(node.value, text.slice(...node.range)), span };
      case 'local-date':
        return { kind: 'date', value: node.datetime, span };
      case 'local-time':
        return { kind: 'time', value: node.datetime, span };
      default:
        return { kind: 'datetime', value: node.datetime, span };
    }
  }

  budget.take(0);
  const root: ObjectNode = { kind: 'object', entries: [], span: lines(...top.range) };
  for (const node of top.body) {
    if (node.type === 'TOMLKeyValue') {
      addPair(root, node, 0);
    } else {
      for (const key of node.resolvedKey) if (typeof key === 'string') validateKey(key);
      const table = tableAt(root, node.resolvedKey, 0);
      // > A declared table may be populated by an earlier child declaration, so cite its header.
      table.span = lines(...node.key.range);
      for (const pair of node.body) addPair(table, pair, node.resolvedKey.length);
    }
  }
  return root;
}

const yamlTags = new Set(
  ['str', 'null', 'bool', 'int', 'float', 'map', 'seq'].map((tag) => 'tag:yaml.org,2002:' + tag),
);

/** A key as the file writes it, because numbers such as the `200:` of an API are common keys. */
function yamlKey(key: unknown): string {
  if (!isScalar(key)) throw unsupported();
  if (typeof key.value === 'string') return key.value;
  return key.source ?? String(key.value);
}

function parseYaml(text: string, budget: NodeBudget, notes: InspectNote[]): InspectNode[] {
  const lines = sourceLines(text);
  const documents = parseAllDocuments(text, {
    schema: 'core',
    version: '1.2',
    merge: false,
    intAsBigInt: true,
    prettyErrors: false,
  });
  const aliased = new NodeBudget(MAX_ALIASED_NODES);
  const tags = new Set<string>();
  const roots = documents.map((document) => {
    const repeated = document.errors.find(({ code }) => code === 'DUPLICATE_KEY');
    if (repeated) throw duplicate(lines(...repeated.pos).startLine);
    const [broken] = document.errors;
    if (broken) throw invalid(lines(...broken.pos).startLine);
    if (document.directives.yaml.version !== '1.2')
      notes.push({
        code: 'yaml-version',
        message: `The file declares YAML ${document.directives.yaml.version} and is read as YAML 1.2, where words such as yes and no are text.`,
      });

    // > Unknown tags and the version have notes of their own.
    const [warning, ...more] = document.warnings.filter(
      ({ code, message }) => code !== 'TAG_RESOLVE_FAILED' && !message.includes('YAML version'),
    );
    if (warning)
      notes.push({
        code: 'yaml-warning',
        message: `The YAML parser warns about line ${lines(...warning.pos).startLine}: ${warning.message.slice(0, 200)}${more.length ? ` It has ${more.length} more warnings.` : ''}`,
      });

    const anchors = new Map<string, YamlNode>();
    const aliases = new WeakMap<YamlNode, YamlNode>();
    visit(document, {
      Node(_key, node, parents) {
        if (parents.length > MAX_DEPTH * 2 + 1)
          throw new InspectParseError(
            'structure-limit',
            'The document exceeds the structure limits.',
          );
        if (isAlias(node)) {
          const target = anchors.get(node.source);
          if (!target) throw unsupported();
          aliases.set(node, target);
        } else if (node.anchor) {
          anchors.set(node.anchor, node);
        }
      },
    });

    const active = new Set<YamlNode>();
    function convert(value: unknown, depth: number): InspectNode {
      budget.take(depth);
      if (active.size) aliased.take(depth);
      if (value === null) return { kind: 'null' };
      if (!isNode(value)) throw unsupported();
      if (value.tag && !yamlTags.has(value.tag)) tags.add(value.tag);
      const span = value.range ? lines(value.range[0], value.range[1]) : undefined;
      if (isAlias(value)) {
        const target = aliases.get(value);
        if (!target || active.has(target))
          throw new InspectParseError('cyclic-alias', 'A YAML alias refers to an enclosing node.');
        active.add(target);
        const result = convert(target, depth);
        active.delete(target);
        return span ? { ...result, span } : result;
      }
      if (isMap(value)) {
        const seen = new Set<string>();
        const entries = value.items.map(({ key, value: member }) => {
          const name = yamlKey(key);
          validateKey(name);
          if (seen.has(name))
            throw duplicate(
              isNode(key) && key.range ? lines(key.range[0], key.range[1]).startLine : undefined,
            );
          seen.add(name);
          return { key: name, node: convert(member, depth + 1) };
        });
        return { kind: 'object', entries, ...(span && { span }) };
      }
      if (isSeq(value)) {
        const items = value.items.map((item) => convert(item, depth + 1));
        return { kind: 'array', items, ...(span && { span }) };
      }
      if (!isScalar(value)) throw unsupported();
      const result = value.value;
      const evidence = span ? { span } : {};
      if (result === null) return { kind: 'null', ...evidence };
      if (typeof result === 'string') return { kind: 'string', value: result, ...evidence };
      if (typeof result === 'boolean') return { kind: 'boolean', value: result, ...evidence };
      if ((typeof result === 'number' || typeof result === 'bigint') && value.source !== undefined)
        return { kind: 'number', value: exactNumber(result, value.source), ...evidence };
      throw unsupported();
    }
    return convert(document.contents, 0);
  });
  if (tags.size)
    notes.push({
      code: 'yaml-tags',
      message: `Values are shown without their tags: ${[...tags].slice(0, 5).join(', ')}${tags.size > 5 ? ' and more' : ''}.`,
    });
  return roots;
}

export function parseInspectDocuments(
  text: string,
  format: Exclude<InspectFormat, 'xml' | 'csv' | 'markdown'>,
  notes: InspectNote[] = [],
): InspectNode[] {
  const budget = new NodeBudget();
  try {
    switch (format) {
      case 'json':
        return [parseJson(text, budget)];
      case 'jsonl':
        return [parseJsonLines(text, budget, notes)];
      case 'toml':
        return [parseToml(text, budget)];
      case 'yaml':
        return parseYaml(text, budget, notes);
    }
  } catch (error) {
    if (error instanceof InspectParseError) throw error;
    if (error instanceof RangeError)
      throw new InspectParseError('structure-limit', 'The document exceeds the structure limits.');
    throw invalid();
  }
}
