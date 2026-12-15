import { readFileSync, writeFileSync } from 'node:fs';
import { InspectParseError, parseInspectDocuments, type InspectNote } from './adapters.js';
import { parseInspectCsv, type InspectCsvOptions } from './csv.js';
import { InspectQueryError, inspectDocuments, type InspectOptions } from './engine.js';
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
  writeFileSync(1, JSON.stringify({ result }));
} catch (error) {
  const diagnostic =
    error instanceof InspectParseError ||
    error instanceof InspectQueryError ||
    error instanceof InspectSelectorError
      ? { code: error.code, message: error.message }
      : { code: 'inspect-failed', message: 'Inspect could not process this file.' };
  writeFileSync(1, JSON.stringify({ diagnostic }));
}
