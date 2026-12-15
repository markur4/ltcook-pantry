/**
 * Builds what the plugin ships apart from its own files: the server, the licenses of
 * everything inside it, and the glossary skill. `bun run build` writes the files, and a test
 * compares them.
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
    'plugin/skills/glossary/SKILL.md': glossary(
      await Bun.file(path.join(root, 'docs/Explanations.md')).text(),
    ),
    'plugin/THIRD_PARTY_NOTICES.md': await notices(Object.keys(built.metafile!.inputs)),
  };
}

/**
 * The skill that gives agents the work terms. People read and change them in
 * `docs/Explanations.md`, which an installed plugin does not contain.
 */
export function glossary(explanations: string): string {
  // > The section ends at the next heading of its own level or above, at the spacer before it,
  // > or at the end of the page.
  const section = /^## Domain terminology\n([\s\S]*?)(?:^#{1,2} |^<br>|(?![\s\S]))/m.exec(
    explanations,
  )?.[1];
  if (!section) throw new Error('docs/Explanations.md has no section "Domain terminology".');
  const relative = /\]\((?![a-z]+:)[^)]*\)/i.exec(section)?.[0];
  if (relative)
    throw new Error(
      `"Domain terminology" links to ${relative}, which no installed plugin contains.`,
    );
  return [
    '---',
    'name: glossary',
    'description: Defines the work terms Design, Plan, Pass-Preparation, Pass, Task, Step and Action. Read it before planning, assigning, reviewing or reporting work, and when instructions use one of these terms.',
    '---\n',
    '<!-- Built from "Domain terminology" in docs/Explanations.md by `bun run build`. Change that page, never this file. -->\n',
    '# Glossary of the work terms\n',
    `${section.trim().replace(/^###(?= )/gm, '##')}\n`,
  ].join('\n');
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
