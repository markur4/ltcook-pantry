import { afterEach, expect, test } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, notices, SHIPPED_MODULES } from '../build.js';
import { findUv } from '../src/images/environment.js';
import {
  gitInstructions,
  imageInstructions,
  pantryInstructions,
  webInstructions,
} from '../src/mcp/instructions.js';
import { createPantryServer } from '../src/mcp/server.js';
import { insideWsl } from '../src/overview/system.js';
import { ImageAnswer, Refusal, type Tool } from '../src/tools/tool.js';

const root = path.join(import.meta.dir, '..');
let place: string | undefined;
afterEach(() => {
  if (place) rmSync(place, { recursive: true, force: true });
});

test('the packaged servers and their license notices are built from the current source', async () => {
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

test('no server sends more instructions than Claude Code keeps', () => {
  // > The longest case: inside WSL, with uv and the web tools.
  const longest = {
    pantry: pantryInstructions(true),
    'pantry-git': gitInstructions,
    'pantry-images': imageInstructions,
    'pantry-web': webInstructions,
  };
  for (const [server, text] of Object.entries(longest))
    expect(text.length, server).toBeLessThan(4_096);
});

test('a server in a clone of the pantry never takes that clone for the project', async () => {
  // > Codex copies the whole repository, with its Git data, and starts each server in plugin/.
  place = mkdtempSync(path.join(tmpdir(), 'pantry-'));
  const [clone, menu] = [path.join(place, 'clone'), path.join(place, 'menu')];
  cpSync(path.join(root, 'plugin'), path.join(clone, 'plugin'), { recursive: true });
  mkdirSync(menu);
  for (const folder of [clone, menu]) execFileSync('git', ['init', '--quiet', folder]);
  writeFileSync(path.join(clone, 'package.json'), '{ "scripts": { "burn": "x" } }');
  writeFileSync(path.join(menu, 'package.json'), '{ "scripts": { "simmer": "x" } }');
  const start = async (name: string) => {
    const client = new Client({ name: 'test', version: '0.0.0' });
    const cwd = path.join(clone, 'plugin');
    const env = { PATH: process.env.PATH!, AGENT_WORKTREES: path.join(place!, 'worktrees') };
    await client.connect(
      new StdioClientTransport({ command: 'node', args: [`server/${name}.mjs`], cwd, env }),
    );
    return client;
  };
  const clients = await Promise.all([start('pantry'), start('pantry-git')]);
  const [pantry, git] = clients;
  const sent = (folder: string) => ({ 'codex/sandbox-state-meta': { sandboxCwd: folder } });
  try {
    const overview = { name: 'repo_env_overview', arguments: { parts: ['routines'] } };
    const refused = { isError: true, content: [{ text: expect.stringContaining('`checkout`') }] };
    for (const call of [{}, { _meta: sent('file://otherhost/C:/menu') }]) {
      if (process.platform === 'win32' && call._meta) continue; // < Windows can place that folder.
      expect(await pantry!.callTool({ ...overview, ...call })).toMatchObject(refused);
      const soup = { name: 'git_worktree_create', arguments: { branch: 'feat/soup' } };
      expect(await git!.callTool({ ...soup, ...call })).toMatchObject(refused);
      const here = { ...soup.arguments, checkout: '.' };
      expect(await git!.callTool({ ...soup, arguments: here, ...call })).toMatchObject(refused);
    }
    const _meta = sent(pathToFileURL(menu).href);
    const status = { name: 'git_deliver_status', arguments: { checkout: '.' }, _meta };
    expect(JSON.stringify(await git!.callTool(status))).not.toContain('clone');
    // > The clone is a project like any other once somebody names it.
    const told = [
      ['simmer', { ...overview, _meta }],
      ['simmer', { ...overview, arguments: { ...overview.arguments, checkout: '.' }, _meta }],
      ['simmer', { ...overview, arguments: { ...overview.arguments, checkout: menu } }],
      ['burn', { ...overview, _meta: sent(pathToFileURL(clone).href) }],
    ] as const;
    for (const [script, call] of told)
      expect(await pantry!.callTool(call)).toMatchObject({
        content: [{ text: expect.stringContaining(script) }],
      });
  } finally {
    await Promise.all(clients.map((client) => client.close()));
  }
}, 30_000);

test('the packaged servers merge a branch and describe the project directory', async () => {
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

  // > The image server lists its tools where it finds uv. It sees this PATH, and the home folder of
  // > this process, because the transport passes the default variables on.
  const hasUv = findUv({ PATH: env.PATH }) !== undefined;
  // > What each server offers, what it tells the model, and the tools that this text names.
  const servers = {
    pantry: {
      offers: ['repo_env_overview', 'file_inspect', 'code_trace'],
      tells: pantryInstructions(insideWsl()),
      names:
        'code_trace file_inspect repo_env_overview code_trace file_inspect file_inspect file_inspect file_inspect',
    },
    'pantry-git': {
      offers: [
        ...['status', 'commit', 'push', 'pr', 'comment', 'merge'].map(
          (action) => `git_deliver_${action}`,
        ),
        ...['git_worktree_create', 'git_worktree_remove'],
      ],
      tells: gitInstructions,
      names: 'git_worktree_create git_worktree_remove git_deliver_status',
    },
    'pantry-images': {
      offers: hasUv
        ? [
            ...['image_diff', 'image_diff_set', 'image_montage', 'image_composite', 'image_warp'],
            ...[
              'image_transfer_detail',
              'image_inventory',
              'image_crop_set',
              'image_replace_set',
              'image_compare_set',
              'image_similarity',
              'image_locate_crop',
              'image_mask',
            ],
          ]
        : [],
      tells: hasUv ? imageInstructions : undefined,
      names: hasUv
        ? 'image_diff_set image_replace_set image_inventory image_diff image_montage image_compare_set image_similarity image_locate_crop image_crop_set image_composite image_warp image_transfer_detail image_montage image_diff image_mask'
        : '',
    },
    'pantry-web': {
      offers: [
        ...['web_search', 'web_fetch', 'web_content', 'web_verify'],
        ...['web_code_search', 'web_code_fetch'],
      ],
      tells: webInstructions,
      names: 'web_search web_fetch web_content web_verify web_code_search web_code_fetch',
    },
  };
  const clients: Client[] = [];
  const start = async (server: string) => {
    const client = new Client({ name: 'test', version: '0.0.0' });
    clients.push(client);
    await client.connect(
      new StdioClientTransport({
        command: 'node',
        args: [path.join(root, `plugin/server/${server}.mjs`)],
        // > An address lists the web tools without a container engine. Nothing answers on port 9.
        env: { ...env, CLAUDE_PROJECT_DIR: place!, PANTRY_SEARXNG_URL: 'http://127.0.0.1:9' },
      }),
    );
    return client;
  };
  try {
    const started: Record<string, { client: Client; tools: string[] }> = {};
    for (const [server, { offers, tells, names }] of Object.entries(servers)) {
      const client = await start(server);
      expect(client.getServerVersion()?.name).toBe(server);
      const { tools } = await client.listTools();
      const listed = tools.map(({ name }) => name);
      expect(listed, server).toEqual(offers);
      started[server] = { client, tools: listed };
      // > Claude Code hides the tools of a plugin until it searches for them. These are always
      // > there.
      expect(tools.filter(({ _meta }) => _meta).map(({ name, _meta }) => [name, _meta])).toEqual(
        server === 'pantry'
          ? [
              ['file_inspect', { 'anthropic/alwaysLoad': true }],
              ['code_trace', { 'anthropic/alwaysLoad': true }],
            ]
          : [],
      );
      // > Claude Code cuts a longer description.
      for (const { description } of tools) expect(description!.length).toBeLessThan(4_096);
      // > The instructions reach every session. A tool they name must be one of this server.
      expect(client.getInstructions(), server).toBe(tells);
      // > The bare `deliver` and `worktree` also match a retired name such as `deliver_status`.
      const named =
        client
          .getInstructions()
          ?.match(
            /\b(?:git_deliver|git_worktree|deliver|worktree|dev_routines|repo_env|code|file|image|web)_[a-z_]+\b/g,
          ) ?? [];
      expect(named.join(' '), server).toBe(names);
      expect(listed).toEqual(expect.arrayContaining(named));

      // > The packaged server reads its icon from the plugin's assets/ folder.
      const [icon] = client.getServerVersion()?.icons ?? [];
      expect(icon).toMatchObject({ mimeType: 'image/png', sizes: ['128x128'] });
      expect(icon?.src).toStartWith('data:image/png;base64,iVBORw0KGgo'); // < The PNG signature
      // > The PNG header must give the 128x128 size that the icon declares.
      const png = Buffer.from(icon?.src.split(',')[1] ?? '', 'base64');
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([128, 128]);
    }

    // > The research subagent may name only tools that the web server offers.
    const agent = await Bun.file(path.join(root, 'plugin/agents/web-researcher.md')).text();
    const granted = /^tools: (.+)$/m.exec(agent)?.[1]?.split(/,\s*/) ?? [];
    expect(granted).toHaveLength(4);
    const offered = started['pantry-web']!.tools.map(
      (name) => `mcp__plugin_pantry_pantry-web__${name}`,
    );
    expect(offered).toEqual(expect.arrayContaining(granted));

    const head = git('rev-parse', 'HEAD');
    const merge = { name: 'git_deliver_merge', arguments: { head } };
    const reply = await started['pantry-git']!.client.callTool(merge);
    expect(JSON.stringify(reply)).toContain('success');
    expect(git('rev-parse', 'main^2')).toBe(head);

    writeFileSync(path.join(place, 'package.json'), '{ "scripts": { "simmer": "x" } }');
    const overview = { name: 'repo_env_overview', arguments: {} };
    const list = await started.pantry!.client.callTool(overview);
    expect(list.content).toEqual([{ type: 'text', text: expect.stringContaining('\n    simmer') }]);
  } finally {
    await Promise.all(clients.map((client) => client.close()));
  }
});

/** Serves fake tools over the SDK's in-memory transport and calls them by name. */
async function withFakeTools<T>(
  answers: Record<string, () => Promise<object | string>>,
  use: (call: (name: string) => ReturnType<Client['callTool']>) => Promise<T>,
): Promise<T> {
  const tools: Tool[] = Object.entries(answers).map(([name, answer]) => ({
    name,
    description: 'Answers as the test says.',
    inputSchema: { type: 'object' },
    readOnly: true,
    invoke: answer,
  }));
  const server = createPantryServer({ tools, workspace: '/home/cook', version: '0.0.0' });
  const client = new Client({ name: 'test', version: '0.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try {
    return await use((name) => client.callTool({ name }));
  } finally {
    await client.close();
  }
}

test('an image answer reaches the agent as its text, then one image part per image', async () => {
  const first = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255, 128]);
  const second = new Uint8Array([1, 2, 3, 250]);
  const reply = await withFakeTools(
    {
      plate: async () =>
        new ImageAnswer('Two plates, 2x scale.', [
          { data: first, mimeType: 'image/png' },
          { data: second, mimeType: 'image/png' },
        ]),
    },
    (call) => call('plate'),
  );
  expect(reply.isError).toBeFalsy();
  type Part = { type: string; text?: string; data?: string; mimeType?: string };
  const content = reply.content as Part[];
  expect(content.map(({ type }) => type)).toEqual(['text', 'image', 'image']);
  expect(content[0]?.text).toBe('Two plates, 2x scale.');
  const images = content.slice(1);
  expect(images.map(({ mimeType }) => mimeType)).toEqual(['image/png', 'image/png']);
  expect(images.map(({ data }) => new Uint8Array(Buffer.from(data!, 'base64')))).toEqual([
    first,
    second,
  ]);
});

test('text, object and refused answers keep their form beside image answers', async () => {
  const replies = await withFakeTools(
    {
      soup: async () => 'Soup is hot.',
      menu: async () => ({ courses: 3 }),
      burnt: async () => {
        throw new Refusal('The soup is burnt.');
      },
    },
    async (call) => [await call('soup'), await call('menu'), await call('burnt')],
  );
  expect(replies[0]).toEqual({ content: [{ type: 'text', text: 'Soup is hot.' }] });
  expect(replies[1]).toEqual({ content: [{ type: 'text', text: '{"courses":3}' }] });
  expect(replies[2]).toEqual({
    isError: true,
    content: [{ type: 'text', text: 'The soup is burnt.' }],
  });
});
