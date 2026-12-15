/** The `file_inspect` tool. */
import { readFile, stat } from 'node:fs/promises';
import * as z from 'zod';
import { hostPath, locate } from '../place/run.js';
import type { Tool } from '../tools/tool.js';
import { inspect, WHOLE } from './inspect.js';

/** Larger files are not parsed, so that one call cannot hold up the server for long. */
const LARGEST = 20 * 1024 * 1024;

const input = z.strictObject({
  file: z
    .string()
    .min(1)
    .describe('Path of the file, relative to the project directory or absolute.'),
  path: z
    .string()
    .min(1)
    .optional()
    .describe(
      'JSON, YAML or TOML: the value to return, written like the keys of the overview, such as ' +
        'scripts.build, jobs.test.steps[0], packages["node_modules/yaml"].version or ' +
        'package[name=pydantic].version. `*` stands for every key or item, as in jobs.*.runs-on.',
    ),
  section: z
    .string()
    .min(1)
    .optional()
    .describe('Markdown: the heading of the section to return, without the # marks.'),
});

export function createFileInspectTool(): Tool {
  return {
    name: 'file_inspect',
    description:
      'Reads a JSON, YAML, TOML or Markdown file with fewer characters than Read. A file under ' +
      `${WHOLE.toLocaleString('en-US')} characters comes back whole, without line numbers. A ` +
      'larger JSON, YAML or TOML file comes back as an overview of its keys with sizes and short ' +
      'values. Then fetch exactly one value with `path`, also from a list by a field or from ' +
      'every key with `*`. From a larger Markdown file, fetch one section with `section`. Use it ' +
      'for a large structured file or document instead of reading it whole, and instead of jq ' +
      'or yq. To edit a file, Read it first, as editing requires.',
    inputSchema: { ...z.toJSONSchema(input, { io: 'input' }), type: 'object' },
    readOnly: true,

    async invoke(raw, { workspace }) {
      const { file, path, section } = input.parse(raw);
      const home = locate(workspace);
      const absolute = /^(?:[a-z]:)?[\\/]/i.test(file);
      const where = absolute ? hostPath(locate(file, home)) : hostPath(home, file);
      let size: number;
      try {
        const found = await stat(where);
        if (!found.isFile()) return `${file} is not a file.`;
        size = found.size;
      } catch {
        return `There is no file at ${file}.`;
      }
      if (size > LARGEST)
        return `${file} has ${size.toLocaleString('en-US')} bytes, more than file_inspect parses. Search it with Grep, or read it with Read and offset and limit.`;
      let text: string;
      try {
        text = await readFile(where, 'utf8');
      } catch {
        return `${file} cannot be read.`;
      }
      return inspect(file, text, { path, section });
    },
  };
}
