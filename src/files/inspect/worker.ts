import { readFileSync, writeFileSync } from 'node:fs';
import { parseInspectDocuments, type InspectNote } from './adapters.js';
import { InspectParseError } from './parse-error.js';
import { parseInspectCsv, type InspectCsvOptions } from './csv.js';
import {
  InspectQueryError,
  inspectDocuments,
  type InspectOptions,
  type InspectResult,
} from './engine.js';
import { InspectSelectorError } from './selectors.js';
import { inspectXml } from './xml.js';
import { inspectMarkdown } from './markdown.js';

// > The tool starts this program for one file and sends its text. The parser opens no file.
const input = readFileSync(0, 'utf8');
const delimiter = input.indexOf('\n');
const { options, csv } = JSON.parse(input.slice(0, delimiter)) as {
  options: InspectOptions;
  csv?: InspectCsvOptions;
};
const text = input.slice(delimiter + 1).replace(/^\uFEFF/, ''); // < Windows programs often write it.

/** Room in the answer for the two numbers below. */
const SIZE_SPACE = 60;

/** How large the file is, which an agent needs to know before it reads on. */
function sizeOfText(): Pick<InspectResult, 'lines' | 'characters'> {
  let lines = text === '' || text.endsWith('\n') ? 0 : 1;
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) lines++;
  return { lines, characters: text.length };
}

const { mode = 'auto', paths, lines, section, offset } = options;
const overview =
  (mode === 'auto' || mode === 'structure') && !paths && !lines && section === undefined && !offset;
if (overview) {
  options.budgetBytes -= SIZE_SPACE;
  if (options.budgetCharacters !== undefined) options.budgetCharacters -= SIZE_SPACE;
}

try {
  if (options.format === 'xml' && options.mode === 'aggregate')
    throw new InspectQueryError('aggregate-format', 'Aggregation is unavailable for XML.');
  const notes: InspectNote[] = [];
  const result =
    options.format === 'xml'
      ? inspectXml(text, options)
      : options.format === 'markdown'
        ? inspectMarkdown(text, options)
        : inspectDocuments(
            options.format === 'csv'
              ? parseInspectCsv(text, csv)
              : parseInspectDocuments(text, options.format, notes),
            options,
            notes,
          );
  writeFileSync(1, JSON.stringify({ result: overview ? { ...result, ...sizeOfText() } : result }));
} catch (error) {
  const diagnostic =
    error instanceof InspectParseError ||
    error instanceof InspectQueryError ||
    error instanceof InspectSelectorError
      ? { code: error.code, message: error.message }
      : { code: 'inspect-failed', message: 'Inspect could not process this file.' };
  writeFileSync(1, JSON.stringify({ diagnostic }));
}
