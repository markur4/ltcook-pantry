/**
 * Measures how long `file_inspect` takes for large files, and how much memory its parser needs.
 * It makes one file per format in a temporary folder and calls no model. Usage, from the
 * repository root, with the size of the files in MiB and the formats:
 *
 *   bun evals/file-inspect/measure.ts 20
 *   bun evals/file-inspect/measure.ts 400 json jsonl csv
 *
 * Run `bun run build` first, because the tool starts the built parser.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, openSync, closeSync, rmSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createFileInspectTool } from '../../src/files/tool.js';
import { Refusal } from '../../src/tools/tool.js';

const [megabytes, ...named] = process.argv.slice(2);
const size = Number(megabytes) * 1024 * 1024 - 1_000; // < The last entry stays below the size.
if (!(size > 0)) throw new Error('Name a size in MiB: bun evals/file-inspect/measure.ts 20');

const price = (index: number) => (index % 997) / 10;
const spice = (index: number) => ({
  id: index,
  name: `Spice ${index}`,
  price: price(index),
  tags: ['dry', index % 3 ? 'hot' : 'mild'],
  owner: { id: index % 50, city: index % 7 ? 'Bremen' : null },
  note: 'The cook tastes the soup. '.repeat(index % 4),
});

interface Sample {
  before?: string;
  entry: (index: number) => string;
  after?: string;
  /** One exact value near the end, and the entries that a filter accepts. */
  requests: Record<string, object>;
}

const table = (items: string) => ({
  value: { paths: [`${items}[-1].name`] },
  filter: { mode: 'select', paths: [`${items}[?(@.price > 99)]`], fields: ['name'] },
});
const samples: Record<string, Sample> = {
  json: {
    before: '{"items": [\n{}',
    entry: (index) => `,\n${JSON.stringify(spice(index), null, 2)}`,
    after: '\n]}\n',
    requests: table('$.items'),
  },
  jsonl: { entry: (index) => `${JSON.stringify(spice(index))}\n`, requests: table('$') },
  csv: {
    before: 'id,name,price,kind,city\n',
    entry: (index) => `${index},Spice ${index},${price(index)},"Salt, ${index % 9}",Bremen\n`,
    requests: {
      value: { paths: ['$.rows[-1]'] },
      filter: { ...table('$.rows').filter, options: { numericColumns: ['price'] } },
    },
  },
  xml: {
    before: '<?xml version="1.0"?>\n<items>\n',
    entry: (index) =>
      `  <item id="${index}">\n    <name>Spice ${index}</name>\n    <price>${price(index)}</price>\n  </item>\n`,
    after: '</items>\n',
    requests: {
      value: { paths: ['/items/item[4711]/name'] },
      filter: { mode: 'select', paths: ['/items/item[@id="4711"]'], fields: ['name'] },
    },
  },
  yaml: {
    before: 'items:\n',
    entry: (index) =>
      `  - id: ${index}\n    name: Spice ${index}\n    price: ${price(index)}\n    tags: [dry, hot]\n    owner:\n      city: Bremen\n`,
    requests: table('$.items'),
  },
  toml: {
    entry: (index) =>
      `[[items]]\nid = ${index}\nname = "Spice ${index}"\nprice = ${price(index)}\ntags = ["dry", "hot"]\n\n`,
    requests: table('$.items'),
  },
  markdown: {
    before: '# Book\n\n',
    entry: (index) =>
      `## Recipe ${index}\n\nThe cook tastes the **soup**.\n\n- salt\n- pepper\n\n\`\`\`sh\n# not a heading\n\`\`\`\n\n`,
    requests: { value: { section: 'Recipe 4711' } },
  },
};

/** Writes in pieces, because a text of several hundred MiB would fill this program's memory. */
function write(file: string, { before = '', entry, after = '' }: Sample) {
  const handle = openSync(file, 'w');
  let [index, written, piece] = [0, 0, before];
  while (written + piece.length < size) {
    piece += entry(index++);
    if (piece.length > 4 * 1024 * 1024) {
      written += writeSync(handle, piece);
      piece = '';
    }
  }
  writeSync(handle, piece + after);
  closeSync(handle);
}

/** The memory of the running parser in MiB, asked for while it works. Not on Windows. */
function parserMemory(): number {
  const processes = execFileSync('ps', ['-axo', 'ppid=,rss=,args='], { encoding: 'utf8' });
  return Math.max(
    0,
    ...processes.split('\n').map((line) => {
      const [parent, kilobytes] = line.trim().split(/\s+/);
      return Number(parent) === process.pid && line.includes('inspect-worker')
        ? Number(kilobytes) / 1024
        : 0;
    }),
  );
}

const workspace = mkdtempSync(path.join(tmpdir(), 'pantry-measure-'));
const tool = createFileInspectTool({ node: Bun.which('node')! });
console.log('| Format | Request | Seconds | Memory of the parser in MiB | Answer |');
console.log('| --- | --- | --- | --- | --- |');
try {
  for (const format of named.length ? named : Object.keys(samples)) {
    const sample = samples[format];
    if (!sample) throw new Error(`No sample for ${format}: ${Object.keys(samples).join(', ')}`);
    const file = `large.${format}`;
    write(path.join(workspace, file), sample);
    for (const [name, request] of Object.entries({ overview: {}, ...sample.requests })) {
      let most = 0;
      const watch = setInterval(() => (most = Math.max(most, parserMemory())), 250);
      const start = performance.now();
      const { signal } = new AbortController();
      const answer = await tool
        .invoke({ file, ...request }, { workspace, signal })
        .catch((error) => {
          if (error instanceof Refusal) return error.answer;
          throw error;
        });
      const seconds = ((performance.now() - start) / 1_000).toFixed(1);
      clearInterval(watch);
      const { entries = [], diagnostics } = answer as { entries?: []; diagnostics?: object };
      const result = entries.length ? 'yes' : `no: ${JSON.stringify(diagnostics ?? answer)}`;
      console.log(`| ${format} | ${name} | ${seconds} | ${Math.round(most)} | ${result} |`);
    }
    rmSync(path.join(workspace, file));
  }
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
