import { afterEach, expect, test } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build, notices, SHIPPED_MODULES } from '../build.js';
import { findUv } from '../src/images/environment.js';

const root = path.join(import.meta.dir, '..');
const packaged = path.join(root, 'plugin/server/pantry.mjs');
let place: string | undefined;
afterEach(() => {
  if (place) rmSync(place, { recursive: true, force: true });
});

test('the packaged server and its license notices are built from the current source', async () => {
  const built = await build();
  for (const [file, text] of Object.entries(built)) {
    const same = (await Bun.file(path.join(root, file)).text()) === text;
    expect(same, `${file} is out of date. Run \`bun run build\`.`).toBe(true);
  }
  // > A Python module that left the source would still ship, and the list above would miss it.
  const shipped = readdirSync(path.join(root, SHIPPED_MODULES)).map(
    (file) => `${SHIPPED_MODULES}/${file}`,
  );
  const stale = shipped.filter((file) => !(file in built));
  expect(stale, 'These files are no longer built. Run `bun run build`.').toEqual([]);
});

test('the build stops for a package without a license text', async () => {
  place = mkdtempSync(path.join(tmpdir(), 'pantry-'));
  const folder = path.join(place, 'node_modules/@cook/salt');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'package.json'), '{ "name": "@cook/salt", "version": "1.0.0" }');
  const used = [path.join(folder, 'index.js')];
  await expect(notices(used)).rejects.toThrow('@cook/salt ships no license text.');
  writeFileSync(path.join(folder, 'LICENSE'), 'Use it freely.');
  expect(await notices(used)).toContain('## @cook/salt 1.0.0');
});

test('the packaged server merges a branch and describes the project directory', async () => {
  place = mkdtempSync(path.join(tmpdir(), 'pantry-'));
  const identity = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
  for (const role of ['AUTHOR', 'COMMITTER'])
    Object.assign(identity, {
      [`GIT_${role}_NAME`]: 'Cook',
      [`GIT_${role}_EMAIL`]: 'c@example.com',
    });
  const env = { PATH: process.env.PATH!, ...identity };
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: place, env, encoding: 'utf8' }).trim();
  git('init', '--quiet', '-b', 'main');
  git('commit', '--quiet', '--allow-empty', '-m', 'start');
  git('switch', '--quiet', '-c', 'pie');
  git('commit', '--quiet', '--allow-empty', '-m', 'pie');

  // > The server lists the image tools where it finds uv. It sees this PATH, and the home folder of
  // > this process, because the transport passes the default variables on.
  const hasUv = findUv({ PATH: env.PATH }) !== undefined;
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(
    new StdioClientTransport({
      command: 'node',
      args: [packaged],
      // > An address lists the web tools without a container engine. Nothing answers on port 9.
      env: { ...env, CLAUDE_PROJECT_DIR: place, PANTRY_SEARXNG_URL: 'http://127.0.0.1:9' },
    }),
  );
  try {
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).toEqual([
      ...['status', 'commit', 'push', 'pr', 'comment', 'merge'].map(
        (action) => `git_deliver_${action}`,
      ),
      ...['git_worktree_create', 'git_worktree_remove', 'repo_env_overview', 'file_inspect'],
      'code_trace',
      ...(hasUv ? ['image_diff'] : []),
      ...['web_search', 'web_fetch', 'web_content', 'web_verify'],
      ...['web_code_search', 'web_code_fetch'],
    ]);
    // > Claude Code hides the tools of a plugin until it searches for them. These are always there.
    expect(tools.filter(({ _meta }) => _meta).map(({ name, _meta }) => [name, _meta])).toEqual([
      ['file_inspect', { 'anthropic/alwaysLoad': true }],
      ['code_trace', { 'anthropic/alwaysLoad': true }],
    ]);
    // > Claude Code cuts a longer description.
    for (const { description } of tools) expect(description!.length).toBeLessThan(4_096);
    // > The instructions reach every session. A tool they name must exist.
    expect(client.getInstructions()?.includes('image_diff')).toBe(hasUv);
    // > The bare `deliver` and `worktree` also match a retired name such as `deliver_status`.
    const named = client
      .getInstructions()
      ?.match(
        /\b(?:git_deliver|git_worktree|deliver|worktree|dev_routines|repo_env|code|file|web)_[a-z_]+\b/g,
      );
    expect(named?.join(' ')).toBe(
      'code_trace file_inspect repo_env_overview git_worktree_create git_worktree_remove code_trace ' +
        'git_deliver_status file_inspect file_inspect file_inspect file_inspect web_search web_fetch web_content web_verify web_code_search web_code_fetch',
    );
    expect(tools.map(({ name }) => name)).toEqual(expect.arrayContaining(named!));
    // > The research subagent may name only tools that the server offers.
    const agent = await Bun.file(path.join(root, 'plugin/agents/web-researcher.md')).text();
    const granted = /^tools: (.+)$/m.exec(agent)?.[1]?.split(/,\s*/) ?? [];
    expect(granted).toHaveLength(4);
    const offered = tools.map(({ name }) => `mcp__plugin_pantry_pantry__${name}`);
    expect(offered).toEqual(expect.arrayContaining(granted));

    // > The packaged server reads its icon from the plugin's assets/ folder.
    const [icon] = client.getServerVersion()?.icons ?? [];
    expect(icon).toMatchObject({ mimeType: 'image/png', sizes: ['128x128'] });
    expect(icon?.src).toStartWith('data:image/png;base64,iVBORw0KGgo'); // < The PNG signature
    // > The PNG header must give the 128x128 size that the icon declares.
    const png = Buffer.from(icon?.src.split(',')[1] ?? '', 'base64');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([128, 128]);

    const head = git('rev-parse', 'HEAD');
    const reply = await client.callTool({ name: 'git_deliver_merge', arguments: { head } });
    expect(JSON.stringify(reply)).toContain('success');
    expect(git('rev-parse', 'main^2')).toBe(head);

    writeFileSync(path.join(place, 'package.json'), '{ "scripts": { "simmer": "x" } }');
    const list = await client.callTool({ name: 'repo_env_overview', arguments: {} });
    expect(list.content).toEqual([{ type: 'text', text: expect.stringContaining('\n    simmer') }]);
  } finally {
    await client.close();
  }
});
