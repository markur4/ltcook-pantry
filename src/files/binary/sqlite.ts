/** Answers SQL about a SQLite database, and about the sheets of a workbook. It never writes to a file. */
import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { fitted } from '../../code/outline.js';
import { plural } from '../../tools/words.js';
import { InspectParseError } from '../inspect/parse-error.js';
import { sizeText } from './converted.js';
import { isStatement } from './kinds.js';
import { rowsText, type Bytes } from './rows.js';
import type { Table } from './sheet.js';

/** A statement says itself which rows it wants, and a table may have any number of them. */
const DEFAULT_ROWS = { statement: 100, table: 20 };
const MOST_ROWS = 100;
/** Counting the rows of a larger file can take minutes. */
const LARGEST_COUNTED = 1024 ** 3;

export const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`;
export const named = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** SQLite takes a path with options only as an address. */
function addressOf(where: string, options: string): string {
  const slashed = process.platform === 'win32' ? where.replaceAll('\\', '/') : where;
  const path = slashed.replace(/[%?#]/g, encodeURIComponent);
  return `file:${path.startsWith('/') ? `//${path}` : `/${path}`}?${options}`;
}

/** While another program writes, a reader waits so many milliseconds for its turn. */
const PATIENCE = 2_000;
/** This byte of the file says that changes go to a `-wal` file first. */
const LOGGED = { at: 18, value: 2 };

/**
 * A normal reader takes a lock, so it never sees half of a change. Two kinds of files need another way:
 * a closed database with a log, because a reader would create files beside it, and one that cannot
 * be locked. There SQLite takes the file as it stands, and the note says what that can hide.
 */
function openDatabase(where: string): { database: DatabaseSync; note?: string } {
  const open = (options: string) => {
    const database = new DatabaseSync(addressOf(where, options), {
      readOnly: true,
      timeout: PATIENCE,
    });
    database.prepare('select count(*) from sqlite_schema').get(); // < Only this reads the file.
    return database;
  };
  const isFilled = (end: string) =>
    (statSync(where + end, { throwIfNoEntry: false })?.size ?? 0) > 0;
  const hasLog = isFilled('-wal');
  const isClosed = !hasLog && startOf(where)[LOGGED.at] === LOGGED.value;
  // > Windows reaches a file inside WSL as a share, on which a lock only costs three seconds.
  const isShare = where.startsWith('\\\\');
  if (!isClosed && !isShare && (!hasLog || existsSync(`${where}-shm`)))
    try {
      return { database: open('mode=ro') };
    } catch {
      // > It may still be readable as it stands.
    }
  const database = open('immutable=1');
  if (hasLog)
    return {
      database,
      note: 'The newest changes stand only in the -wal file beside it, and are not included.',
    };
  if (isClosed && existsSync(`${where}-wal`))
    return {
      database,
      note: 'Another program seems to have it open. Half of a change that it makes at this moment may be included.',
    };
  if (isFilled('-journal'))
    return {
      database,
      note: 'Another program is writing to it, or was stopped while it wrote, so half of a change may be included.',
    };
  return { database };
}

function startOf(where: string): Buffer {
  const file = openSync(where, 'r');
  try {
    const start = Buffer.alloc(LOGGED.at + 1);
    readSync(file, start);
    return start;
  } finally {
    closeSync(file);
  }
}

interface Asked {
  /** Names of tables, or statements that begin with `select` or `with`. */
  paths?: string[] | undefined;
  limit?: number | undefined;
  /** Characters of the answer. */
  most: number;
}

/** The tables, or the rows that each of `paths` asks for. */
export function readSqlite(where: string, asked: Asked): string {
  let note: string | undefined;
  try {
    const opened = openDatabase(where);
    const { database } = opened;
    note = opened.note;
    const answers = asked.paths
      ? answersTo(database, asked)
      : [tablesOf(database, statSync(where).size, asked.most)];
    return [...answers, ...(note ? [note] : [])].join('\n\n');
  } catch (error) {
    // > A table that is missing may stand in what is not included.
    throw problemOf(error, note);
  }
}

/** Rows of a workbook. Each sheet becomes a table in memory, so an agent can ask with SQL. */
export function readSheets(sheets: readonly Table[], asked: Asked): string {
  const database = new DatabaseSync(':memory:');
  const wanted = asked.paths!.join('\n').toLowerCase();
  try {
    for (const { name, columns, body } of sheets) {
      if (!wanted.includes(name.toLowerCase())) continue;
      const names = ['_row', ...columns.map((column) => column.name)].map(named);
      database.exec(`create table ${named(name)} (${names.join(', ')}); begin`);
      const places = names.map(() => '?').join(', ');
      const insert = database.prepare(`insert into ${named(name)} values (${places})`);
      for (const { number, cells } of body)
        insert.run(number, ...columns.map(({ letters }) => stored(cells.get(letters))));
      database.exec('commit');
    }
    return answersTo(database, asked).join('\n\n');
  } catch (error) {
    throw problemOf(error, `Its sheets are ${sheets.map(({ name }) => named(name)).join(', ')}.`);
  }
}

/** SQLite knows no `true`, and takes a number of JavaScript for one with a fraction. */
function stored(value: string | number | boolean | undefined) {
  if (value === undefined) return null;
  if (typeof value === 'string') return value;
  return Number.isSafeInteger(Number(value)) ? BigInt(value) : Number(value);
}

function problemOf(error: unknown, note?: string): unknown {
  if (error instanceof InspectParseError || !(error instanceof Error)) return error;
  const said = [`SQLite says: ${error.message}.`];
  // > Columns are often called `Order` or `Group`.
  if (error.message.includes('syntax error'))
    said.push('A name that is also a word of SQL needs double quotes, such as "Order".');
  return new InspectParseError('query', [...said, ...(note ? [note] : [])].join(' '));
}

const answersTo = (database: DatabaseSync, { paths = [], limit, most }: Asked) =>
  paths.map((path) => rowsOf(database, path, limit, Math.floor(most / paths.length)));

function tablesOf(database: DatabaseSync, size: number, most: number): string {
  const listed = database
    .prepare(
      "select name, type from sqlite_schema where type in ('table', 'view') and name not like 'sqlite_%' order by type, name",
    )
    .all() as { name: string; type: string }[];
  const isCounted = size <= LARGEST_COUNTED;
  const lines = listed.map(({ name, type }) => {
    try {
      const columns = database.prepare(`pragma table_info(${named(name)})`).all() as {
        name: string;
        type: string;
        pk: number;
      }[];
      const list = columns.map((each) =>
        [each.name, each.type, ...(each.pk ? ['key'] : [])].filter(Boolean).join(' '),
      );
      const count =
        isCounted && type === 'table'
          ? `: ${plural(Number(database.prepare(`select count(*) as rows from ${named(name)}`).get()!.rows), 'row')}`
          : '';
      return `  ${type} ${name}${count} (${list.join(', ')})`;
    } catch (error) {
      return `  ${type} ${name} cannot be read: ${(error as Error).message}`;
    }
  });
  const count = (type: string) => listed.filter((each) => each.type === type).length;
  const title = [
    `SQLite database, ${plural(count('table'), 'table')}, ${plural(count('view'), 'view')}`,
    sizeText(size),
    ...(isCounted ? [] : ['too large to count its rows']),
  ].join(', ');
  const [first] = listed;
  if (!first) return title;
  const example = `select * from ${named(first.name)} limit 5`;
  const hint = `Read rows with SQL in \`paths\`, such as ${JSON.stringify([example])}. Only \`select\` works, and nothing is written.`;
  const room = most - title.length - hint.length;
  const list = fitted(lines, room, 'tables', 'List them with `select name from sqlite_schema`.');
  return [title, list, hint].join('\n');
}

type Value = Exclude<SQLOutputValue, Uint8Array> | Bytes;

function rowsOf(
  database: DatabaseSync,
  path: string,
  given: number | undefined,
  most: number,
): string {
  const isQuery = isStatement(path);
  const limit = given ?? (isQuery ? DEFAULT_ROWS.statement : DEFAULT_ROWS.table);
  if (!isQuery && /\s/.test(path.trim()) && !isTable(database, path))
    throw new InspectParseError(
      'query',
      'A path of a SQLite database is the name of a table, or a statement that begins with select or with.',
    );
  const statement = database.prepare(isQuery ? path : `select * from ${named(path)}`);
  statement.setReadBigInts(true);
  statement.setReturnArrays(true);
  const names = statement.columns().map(({ name }) => name);
  const rows: Value[][] = [];
  let hasMore = false;
  for (const row of statement.iterate() as unknown as Iterable<SQLOutputValue[]>) {
    if (rows.length === limit) {
      hasMore = true;
      break;
    }
    rows.push(row.map((value) => (value instanceof Uint8Array ? { bytes: value.length } : value)));
  }
  const more = hasMore ? ', and there are more' : '';
  const title = `${isQuery ? 'Result' : path}: ${plural(rows.length, 'row')}${more}`;
  if (!hasMore) return rowsText(title, names, rows, most);
  // > An agent that begins with a table has not seen yet that it takes SQL.
  const hint = isQuery
    ? `${limit < MOST_ROWS ? 'Raise `limit`, or use' : 'Use'} limit and offset in the SQL for the next ones.`
    : `Filter, count or sort them with SQL, such as ${exampleFor(path, names, rows[0]!)}.`;
  return `${rowsText(title, names, rows, most - hint.length - 1)}\n${hint}`;
}

/** Compares a text if there is one, because a text shows how SQL wants its quotes. */
function exampleFor(table: string, names: readonly string[], row: readonly Value[]): string {
  const at = row.findIndex((value) => typeof value === 'string' && value.length <= 40);
  const column = at < 0 ? names.length - 1 : at;
  const value = row[column];
  const wanted = typeof value === 'string' ? quoted(value) : typeof value === 'object' ? 5 : value;
  const statement = `select count(*) from ${named(table)} where ${named(names[column]!)} = ${wanted}`;
  return JSON.stringify({ paths: [statement] });
}

const isTable = (database: DatabaseSync, name: string) =>
  database.prepare('select 1 from sqlite_schema where name = ?').get(name) !== undefined;
