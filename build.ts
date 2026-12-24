/**
 * Builds what the plugin ships apart from its own files: the MCP servers, the programs that they
 * start to read files and web pages, the licenses of everything inside them, the glossary skill,
 * and the Python image functions with the lock of their packages. `bun run build` writes the
 * files, and a test compares them.
 */
import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';

const root = import.meta.dir;

/** License texts from the repository of a package that does not ship its own. */
const keptLicenses: Record<string, string> = {
  saxes: 'src/files/inspect/saxes-license.txt',
  boolbase: 'src/web/boolbase-license.txt',
};

/** The built files by their path in the repository. */
export async function build(): Promise<Record<string, string>> {
  const server = await bundle('src/mcp/main.ts');
  const gitServer = await bundle('src/mcp/git.ts');
  const imageServer = await bundle('src/mcp/images.ts');
  const webServer = await bundle('src/mcp/web.ts');
  const hint = await bundle('src/mcp/search-hint.ts', {
    minify: { whitespace: true, syntax: true },
  });
  const parser = await bundle('src/files/inspect/worker.ts');
  const binary = await bundle('src/files/binary/worker.ts', {
    minify: { whitespace: true, syntax: true },
    // > Only pictures of pages would need it, and file_inspect reads just the text.
    external: ['@napi-rs/canvas'],
  });
  // > LTCook's web tools run as a program of their own, away from the keys of the harness.
  const web = await bundle('src/web/ltcook/web-mcp.mjs', {
    minify: { whitespace: true, syntax: true },
    // > Only the extension for Pi uses the first, and the settings turn PDF files off.
    external: ['@earendil-works/*', 'unpdf'],
  });
  return {
    'plugin/server/pantry.mjs': server.text,
    'plugin/server/pantry-git.mjs': gitServer.text,
    'plugin/server/pantry-images.mjs': imageServer.text,
    'plugin/server/pantry-web.mjs': webServer.text,
    'plugin/server/search-hint.mjs': hint.text,
    'plugin/server/inspect-worker.mjs': parser.text,
    'plugin/server/binary-worker.mjs': binary.text,
    'plugin/server/web.mjs': web.text,
    'plugin/LICENSE': await Bun.file(path.join(root, 'LICENSE')).text(),
    'plugin/skills/glossary/SKILL.md': glossary(
      await Bun.file(path.join(root, 'docs/Explanations.md')).text(),
    ),
    'plugin/THIRD_PARTY_NOTICES.md': await notices([
      ...server.files,
      ...gitServer.files,
      ...imageServer.files,
      ...webServer.files,
      ...hint.files,
      ...parser.files,
      ...binary.files,
      ...web.files,
    ]),
    ...(await pythonFiles()),
  };
}

/**
 * The Python side as the plugin ships it. The worker runs the modules from `plugin/python/`, and uv
 * installs only the packages that `uv.lock` names, never the project itself.
 */
async function pythonFiles(): Promise<Record<string, string>> {
  const folder = 'src/pantry_images';
  const modules = (await readdir(path.join(root, folder))).filter((file) => file.endsWith('.py'));
  const copied: [string, string][] = [
    ...modules
      .sort()
      .map((file): [string, string] => [
        `${folder}/${file}`,
        `plugin/python/pantry_images/${file}`,
      ]),
    ['pyproject.toml', 'plugin/python/pyproject.toml'],
    ['uv.lock', 'plugin/python/uv.lock'],
  ];
  return Object.fromEntries(
    await Promise.all(
      copied.map(async ([from, to]) => [to, await Bun.file(path.join(root, from)).text()]),
    ),
  );
}

/** For Node, jsonc-parser names a build that loads its parts at run time, which no bundle contains. */
const bundledJsonc: Bun.BunPlugin = {
  name: 'bundled-jsonc',
  setup(builder) {
    builder.onResolve({ filter: /^jsonc-parser$/ }, () => ({
      path: path.join(root, 'node_modules/jsonc-parser/lib/esm/main.js'),
    }));
  },
};

/** One program with everything that it imports, and the files that went into it. */
async function bundle(
  entry: string,
  options: Partial<Bun.BuildConfig> = {},
): Promise<{ text: string; files: string[] }> {
  const built = await Bun.build({
    entrypoints: [path.join(root, entry)],
    target: 'node',
    metafile: true,
    plugins: [bundledJsonc],
    ...options,
  });
  // !! Bun writes the folder of this checkout into packages that ask for their own file name. That
  // !! would differ on every computer and publish a private path.
  const text = (await built.outputs[0]!.text()).replaceAll(root, '');
  return { text, files: Object.keys(built.metafile!.inputs) };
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
    'description: Defines the work terms Design, Plan, Pass-Preparation, Job, Pass, Task, Step and Action, the size of a Pass, the effort labels of issues and the titles of pull requests. Read it before planning, assigning, reviewing or reporting work, before opening an issue or a pull request, and when instructions use one of these terms.',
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
      const paths = texts.sort().map((file) => path.join(at, file));
      const kept = keptLicenses[name];
      if (paths.length === 0 && kept) paths.push(path.join(root, kept));
      if (paths.length === 0) throw new Error(`${name} ships no license text.`);
      const read = await Promise.all(paths.map((file) => Bun.file(file).text()));
      const text = read.map((each) => each.replaceAll('\r\n', '\n').trim()).join('\n\n');
      return `## ${name} ${version}\n\nLicense: ${license}\n\n\`\`\`text\n${text}\n\`\`\`\n`;
    }),
  );
  return [
    '# Third-party notices\n',
    'The programs in `server/` contain the packages below. `bun run build` writes this file.\n',
    ...sections.sort(),
    await copiedNotice(),
  ].join('\n');
}

/** `src/web/public-code/` is a copy, so no package in the bundle brings its licenses. */
async function copiedNotice(): Promise<string> {
  const folder = path.join(root, 'src/web/public-code');
  const texts = await Promise.all(
    ['LICENSE', 'THIRD_PARTY_NOTICES.md'].map((file) => Bun.file(path.join(folder, file)).text()),
  );
  return `## @nicknisi/pi-codesearch 0.3.4\n\nLicense: MIT\n\n\`\`\`text\n${texts.map((text) => text.trim()).join('\n\n')}\n\`\`\`\n`;
}

/** The folder of the shipped Python modules, which the build owns completely. */
export const SHIPPED_MODULES = 'plugin/python/pantry_images';

if (import.meta.main) {
  const built = await build();
  // > A module that left src/pantry_images/ must not keep shipping.
  const shipped = await readdir(path.join(root, SHIPPED_MODULES)).catch(() => []);
  for (const file of shipped)
    if (!(`${SHIPPED_MODULES}/${file}` in built))
      await rm(path.join(root, SHIPPED_MODULES, file), { recursive: true, force: true });
  for (const [file, text] of Object.entries(built)) await Bun.write(path.join(root, file), text);
}
