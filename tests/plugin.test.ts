import { expect, test } from 'bun:test';
import { Glob } from 'bun';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { HOOK_SECONDS } from '../src/mcp/hooks.js';

/** One command of `hooks.json`. */
interface Hook {
  args: string[];
  timeout: number;
}

const root = path.join(import.meta.dir, '..');
const plugin = path.join(root, 'plugin');
const json = (file: string) => Bun.file(path.join(plugin, file)).json();

/** The manifest that only Codex reads. Its paths start at the root of the repository. */
const codexManifest = () => Bun.file(path.join(root, '.codex-plugin/plugin.json')).json();

test('all plugin manifests describe the same plugin', async () => {
  const [portable, claude, codex] = await Promise.all([
    json('plugin.json'),
    json('.claude-plugin/plugin.json'),
    codexManifest(),
  ]);
  const look = portable.extensions['com.openai'].interface;
  expect(codex.interface).toEqual({
    ...look,
    composerIcon: look.composerIcon.replace('./', './plugin/'),
    logo: look.logo.replace('./', './plugin/'),
  });
  // > Each manifest also carries settings that only its own harness reads.
  delete portable.$schema;
  delete portable.extensions;
  delete claude.icon;
  for (const key of ['skills', 'mcpServers', 'interface']) delete codex[key];
  expect(portable).toEqual(claude);
  expect(codex).toEqual(claude);
});

test('every harness starts the same servers, each from its own program', async () => {
  const [portable, claude, codex] = await Promise.all([
    json('mcp.json'),
    json('.mcp.json'),
    codexManifest(),
  ]);
  const servers = ['pantry', 'pantry-git', 'pantry-images', 'pantry-web'];
  const entry = (folder: string, name: string) => ({
    command: 'node',
    args: [`\${${folder}}/server/${name}.mjs`],
  });
  expect(claude.mcpServers).toEqual(
    Object.fromEntries(servers.map((name) => [name, entry('CLAUDE_PLUGIN_ROOT', name)])),
  );
  expect(portable.mcpServers).toEqual(
    Object.fromEntries(
      servers.map((name) => [name, { type: 'stdio', ...entry('PLUGIN_ROOT', name) }]),
    ),
  );
  // > Codex fills in no folder in its own format, but it starts a server in `cwd`.
  const started = (name: string) => ({
    command: 'node',
    args: [`server/${name}.mjs`],
    cwd: './plugin',
  });
  expect(codex.mcpServers).toEqual(
    Object.fromEntries(servers.map((name) => [name, started(name)])),
  );
});

test('Codex finds its own manifest, and under the name of an earlier installation', async () => {
  const read = (file: string) => Bun.file(path.join(root, file)).json();
  const [codex, claude] = await Promise.all([
    read('.agents/plugins/marketplace.json'),
    read('.claude-plugin/marketplace.json'),
  ]);
  // > An installation is known as `pantry@ltcook-pantry`. Another name would leave the old one behind.
  expect([codex.name, codex.plugins[0].name]).toEqual([claude.name, claude.plugins[0].name]);
  expect(codex.plugins[0].source).toEqual({ source: 'local', path: './' });
  // > Codex would prefer an open manifest in the same folder, and then hide tools. The others it
  // > would load without being asked.
  for (const name of ['plugin.json', 'hooks', 'commands', '.app.json'])
    expect(existsSync(path.join(root, name)), name).toBe(false);
});

test('the manifests and the newest section of the changelog name the version of the package', async () => {
  const { version } = await Bun.file(path.join(root, 'package.json')).json();
  const changelog = readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  const newest = /^## \[(\d+\.\d+\.\d+)\] - \d{4}-\d{2}-\d{2}$/m.exec(changelog)?.[1];
  const manifests = await Promise.all([
    json('plugin.json'),
    json('.claude-plugin/plugin.json'),
    codexManifest(),
  ]);
  const versions = manifests.map((manifest) => manifest.version);
  // > Without a raised version in the manifests, Claude Code keeps the installed copy.
  expect([...versions, newest]).toEqual([version, version, version, version]);
});

test('every icon that a manifest names ships inside the plugin as a square PNG', async () => {
  const [portable, claude] = await Promise.all([
    json('plugin.json'),
    json('.claude-plugin/plugin.json'),
  ]);
  const { composerIcon, logo } = portable.extensions['com.openai'].interface;
  for (const icon of [claude.icon, composerIcon, logo]) {
    const png = readFileSync(path.join(plugin, icon));
    // > A PNG has the name PNG at bytes 1 to 3, and its width and height at bytes 16 and 20.
    expect([icon, png.toString('latin1', 1, 4)]).toEqual([icon, 'PNG']);
    expect([icon, png.readUInt32BE(16)]).toEqual([icon, png.readUInt32BE(20)]); // < Square
  }
});

test('a hook ends its own work before Claude Code kills it', async () => {
  const { hooks } = await json('hooks/hooks.json');
  const limits = Object.values(hooks as Record<string, { hooks: Hook[] }[]>).flatMap((groups) =>
    groups.flatMap((group) =>
      group.hooks.map(({ args, timeout }): [string, number] => [
        args.includes('session-start') ? 'session-start' : path.parse(args[0]!).name,
        timeout,
      ]),
    ),
  );
  for (const [name, timeout] of limits.filter(([name]) => name in HOOK_SECONDS)) {
    const own = Object.values(HOOK_SECONDS[name as keyof typeof HOOK_SECONDS]);
    // > The limits are listed from the innermost to the outermost.
    expect([name, own]).toEqual([name, own.toSorted((a, b) => a - b)]);
    expect([name, own.at(-1)! < timeout]).toEqual([name, true]);
  }
  const named = new Set(limits.map(([name]) => name));
  expect(Object.keys(HOOK_SECONDS).filter((name) => !named.has(name))).toEqual([]);
});

test('Claude Code, Codex and Pi read the skills from the same folder', async () => {
  const read = (file: string) => Bun.file(path.join(root, file)).json();
  const [{ pi }, { plugins }, codex] = await Promise.all([
    read('package.json'),
    read('.claude-plugin/marketplace.json'),
    codexManifest(),
  ]);
  // > Claude Code reaches the plugin's skills/ folder through the marketplace, Codex through its
  // > own manifest, and Pi through the `pi` key of package.json.
  const shared = path.join(plugins[0].source, 'skills');
  expect(path.join(codex.skills, '.')).toEqual(path.join(shared, '.'));
  expect(pi.skills.map((folder: string) => path.normalize(folder))).toEqual([shared]);
  for (const skill of [
    ...['design', 'plan', 'goal', 'glossary'],
    ...['web-lookup', 'web-explore', 'html-report'],
  ])
    expect(existsSync(path.join(root, shared, skill, 'SKILL.md'))).toBe(true);
});

test('the session-start hook prints the overview and the repository state', async () => {
  const [{ command, args }] = (await json('hooks/hooks.json')).hooks.SessionStart[0].hooks;
  const place = mkdtempSync(path.join(tmpdir(), 'pantry-'));
  try {
    writeFileSync(path.join(place, 'package.json'), '{ "scripts": { "simmer": "x" } }');
    // > Claude Code fills in the plugin's folder and sends the session's directory as JSON.
    const start = (cwd: string, skip = 'programs') =>
      spawnSync(
        command,
        args.map((arg: string) => arg.replace('${CLAUDE_PLUGIN_ROOT}', plugin)),
        {
          ...{ input: JSON.stringify({ hook_event_name: 'SessionStart', cwd }), encoding: 'utf8' },
          env: { ...process.env, PANTRY_OVERVIEW_SKIP: skip },
        },
      );
    const shown = start(place);
    expect(shown.stdout.split('\n')).toEqual([
      'Overview of this repository and its environment.',
      expect.stringMatching(/^System: \w/),
      '',
      'Dev routines in this repository. Check here before you write a script.',
      'package.json, run with: npm run <script>',
      '    simmer',
      '',
      'Refresh or filter this overview, or only some `parts` of it, with the repo_env_overview tool.',
      '',
    ]);
    expect(start(place, '').stdout).toMatch(/^Programs found: .*\bnode\b/m);
    expect(start(path.join(place, 'missing'))).toMatchObject({ status: 0, stdout: '', stderr: '' });

    spawnSync('git', ['init', '--quiet', '-b', 'main'], { cwd: place });
    const identity = ['-c', 'user.name=Cook', '-c', 'user.email=cook@example.com'];
    const commit = ['commit', '--quiet', '--no-gpg-sign', '--allow-empty', '-m', 'start'];
    spawnSync('git', [...identity, ...commit], { cwd: place });
    const both = start(place).stdout;
    expect(both).toStartWith(`${shown.stdout}\nState of this repository at `);
    expect(both).toContain('- main (this session): last commit less than a minute ago, 1 unc');
    expect(start(place, 'programs, state').stdout).toBe(shown.stdout);
  } finally {
    rmSync(place, { recursive: true, force: true });
  }
  // > It starts the hook six times, which can take longer than 5 s on a busy computer.
}, 20_000);

test('the search hook adds one line for names that the repository declares', async () => {
  const groups = (await json('hooks/hooks.json')).hooks.PostToolUse as {
    matcher: string;
    hooks: { command: string; args: string[]; if?: string }[];
  }[];
  // > One handler can hold only one rule, and other commands must not start the program.
  expect(groups.flatMap((each) => each.hooks.map((hook) => [each.matcher, hook.if]))).toEqual([
    ['Grep', undefined],
    ['Bash', 'Bash(grep *)'],
    ['Bash', 'Bash(rg *)'],
    ['Bash', 'Bash(git grep *)'],
    ['Bash', 'Bash(cat *)'],
    ['Bash', 'Bash(head *)'],
    ['Bash', 'Bash(sed *)'],
    ['Bash', 'Bash(wc *)'],
    ['Bash', 'Bash(wsl *)'],
    ['Bash', 'Bash(wsl.exe *)'],
  ]);
  // > The agent waits for it after each search, so it must not load the whole server.
  for (const { args } of groups.flatMap(({ hooks }) => hooks))
    expect(args).toEqual(['${CLAUDE_PLUGIN_ROOT}/server/search-hint.mjs']);
  const [{ command, args }] = groups[0]!.hooks as [{ command: string; args: string[] }];
  const place = mkdtempSync(path.join(tmpdir(), 'pantry-'));
  try {
    writeFileSync(
      path.join(place, 'order.ts'),
      'export function takeOrder() {}\nexport function cookOrder() {}\n',
    );
    spawnSync('git', ['init', '--quiet'], { cwd: place });
    const search = (input: string) =>
      spawnSync(
        command,
        args.map((arg) => arg.replace('${CLAUDE_PLUGIN_ROOT}', plugin)),
        // > The hook remembers the session in the folder for temporary files.
        { input, encoding: 'utf8', env: { ...process.env, TMPDIR: place, TEMP: place } },
      );
    const event = { cwd: place, session_id: 'one', tool_name: 'Grep' };
    const input = JSON.stringify({ ...event, tool_input: { pattern: 'takeOrder|cookOrder' } });
    const hint = search(input).stdout;
    expect(JSON.parse(hint)).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PostToolUse',
        additionalContext: expect.stringContaining('names: ["takeOrder","cookOrder"]'),
      },
    });
    expect(search(input)).toMatchObject({ status: 0, stdout: '', stderr: '' });
    // > The server keeps the command under its old name.
    const old = [path.join(plugin, 'server/pantry.mjs'), 'search-hint'];
    const other = { input: input.replace('"one"', '"two"'), encoding: 'utf8' as const };
    const env = { ...process.env, TMPDIR: place, TEMP: place };
    expect(spawnSync(command, old, { ...other, env }).stdout).toBe(hint);
    // > A problem must not stop the agent, but whoever looks for it finds it in the log.
    expect(search('no JSON')).toMatchObject({
      ...{ status: 0, stdout: '', stderr: expect.stringContaining('search-hint: SyntaxError') },
    });
  } finally {
    rmSync(place, { recursive: true, force: true });
  }
}, 20_000);

test('no tracked file names the home folder of a real person', async () => {
  const listed = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
  const files = listed.stdout.split('\0').filter(Boolean);
  expect(files).toContain('package.json');
  const found: string[] = [];
  for (const file of files) {
    const text = await Bun.file(path.join(root, file)).text();
    // > The invented cook is the only person in the examples. A web address such as
    // > substack.com/home/post, also escaped in a pattern, names no home folder.
    const homes = /(?<!\.(?:com|org|net|io|dev)\\?)(?:\/|\\)(?:home|Users)[/\\]+(\w[\w.-]*)/g;
    for (const [home, name] of text.matchAll(homes))
      if (name !== 'cook') found.push(`${file}: ${home}`);
  }
  expect(found).toEqual([]);
});

// > Files that are written into WSL from Windows become executable. Ruff refuses them on GitHub, but not in WSL.
test('only a tracked file that names its interpreter is executable', () => {
  const root = path.join(plugin, '..');
  const { stdout } = spawnSync('git', ['ls-files', '-s', '-z'], { cwd: root, encoding: 'utf8' });
  const executable = stdout
    .split('\0')
    .filter((entry) => entry.startsWith('100755'))
    .map((entry) => entry.slice(entry.indexOf('\t') + 1));
  expect(executable).not.toEqual([]);
  expect(
    executable.filter((file) => !readFileSync(path.join(root, file), 'utf8').startsWith('#!')),
  ).toEqual([]);
});

test('skills do not depend on LTCook', async () => {
  const dependent: string[] = [];
  for await (const file of new Glob('skills/**/*.md').scan(plugin)) {
    const text = await Bun.file(path.join(plugin, file)).text();
    if (/ltcook|paseo|managed (?:session|execution)|authenticated/i.test(text))
      dependent.push(file);
  }
  expect(dependent).toEqual([]);
});

test('skills link only to files that ship inside the plugin', async () => {
  const missing: string[] = [];
  for await (const file of new Glob('skills/**/*.md').scan(plugin)) {
    const text = await Bun.file(path.join(plugin, file)).text();
    for (const [, target] of text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)) {
      if (/^https?:/.test(target!)) continue;
      const linked = path.resolve(plugin, path.dirname(file), target!);
      if (!linked.startsWith(plugin + path.sep) || !existsSync(linked))
        missing.push(`${file} → ${target}`);
    }
  }
  expect(missing).toEqual([]);
});
