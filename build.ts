/**
 * Builds what the plugin ships apart from its own files: the server, and the licenses of
 * everything inside it. `bun run build` writes the files, and a test compares them.
 */
import { readdir } from 'node:fs/promises';
import path from 'node:path';

const root = import.meta.dir;

/** The built files by their path in the repository. */
export async function build(): Promise<Record<string, string>> {
  const built = await Bun.build({
    entrypoints: [path.join(root, 'src/mcp/main.ts')],
    target: 'node',
    metafile: true,
  });
  return {
    'plugin/server/pantry.mjs': await built.outputs[0]!.text(),
    'plugin/LICENSE': await Bun.file(path.join(root, 'LICENSE')).text(),
    'plugin/THIRD_PARTY_NOTICES.md': await notices(Object.keys(built.metafile!.inputs)),
  };
}

/** The license of each package that the server contains, going by the files it is built from. */
export async function notices(files: readonly string[]): Promise<string> {
  // > A package can hold packages of its own. The last `node_modules` in a path names it.
  const folders = files.flatMap(
    (file) => /^.*node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/.exec(file)?.[0] ?? [],
  );
  const sections = await Promise.all(
    [...new Set(folders)].map(async (folder) => {
      const at = path.resolve(root, folder);
      const { name, version, license } = await Bun.file(path.join(at, 'package.json')).json();
      const texts = (await readdir(at)).filter((file) => /^(?:licen[cs]e|notice)/i.test(file));
      if (texts.length === 0) throw new Error(`${name} ships no license text.`);
      const read = await Promise.all(
        texts.sort().map((file) => Bun.file(path.join(at, file)).text()),
      );
      const text = read.map((each) => each.replaceAll('\r\n', '\n').trim()).join('\n\n');
      return `## ${name} ${version}\n\nLicense: ${license}\n\n\`\`\`text\n${text}\n\`\`\`\n`;
    }),
  );
  return [
    '# Third-party notices\n',
    '`server/pantry.mjs` contains the packages below. `bun run build` writes this file.\n',
    ...sections.sort(),
  ].join('\n');
}

if (import.meta.main)
  for (const [file, text] of Object.entries(await build()))
    await Bun.write(path.join(root, file), text);
