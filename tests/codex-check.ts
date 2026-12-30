/**
 * Runs this checkout's plugin in the installed Codex. It needs no login and calls no model:
 * Codex's app server, which the desktop app uses too, calls a tool on request.
 *
 * `just check-codex` starts it. `bun test` leaves it out, because an update of Codex can break
 * it. Node.js runs this file, so that Windows needs no Bun.
 */
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';

const windows = process.platform === 'win32';
const checkout = path.join(import.meta.dirname, '..');

// == Programs
/** An older Codex can lie beside the one that the Windows app runs, so ask for the app's own. */
function findCodex() {
  if (!windows) return 'codex';
  const question = "(Get-AppxPackage -Name 'OpenAI.Codex').InstallLocation";
  const app = execFileSync('powershell.exe', ['-NoProfile', '-Command', question], {
    encoding: 'utf8',
  }).trim();
  assert(app, 'The Codex app is not installed on Windows.');
  return path.join(app, 'app', 'resources', 'codex.exe');
}

/** Start a program that reads and writes one JSON message per line. */
function connect(program: string, args: string[], env = process.env) {
  // > Codex starts more programs, so stop all of them together.
  const child = spawn(program, args, { env, detached: !windows });
  let errors = '';
  child.stderr.on('data', (text) => (errors += text));
  const waiting = new Map<number, (message: { result?: any; error?: unknown }) => void>();
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    // > A message with a method is a notice or a question, and not an answer.
    if (!message.method) waiting.get(message.id)?.(message);
  });
  const send = (message: object) =>
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  let last = 0;
  return {
    tell: (method: string) => send({ method }),
    ask: (method: string, params: object = {}, seconds = 30) =>
      new Promise<any>((resolve, reject) => {
        const id = ++last;
        const late = () => reject(new Error(`${method} got no answer in ${seconds} s.\n${errors}`));
        const timer = setTimeout(late, seconds * 1000);
        waiting.set(id, ({ result, error }) => {
          clearTimeout(timer);
          if (error) reject(new Error(`${method}: ${JSON.stringify(error)}`));
          else resolve(result);
        });
        send({ id, method, params });
      }),
    stop: () => {
      // > On Windows, a process id that has exited may belong to another program by now.
      if (windows) {
        if (child.exitCode === null) spawnSync('taskkill', ['/pid', `${child.pid}`, '/t', '/f']);
        return;
      }
      // > The group keeps its id while any of its programs runs, so this also reaches programs
      // > that stayed in the group after the app exited.
      try {
        process.kill(-child.pid!, 'SIGKILL');
      } catch {
        // > No program of the group runs any more.
      }
    },
  };
}

/** A gray PNG of 8 × 4 pixels, written without an image library. */
function smallPng(): Buffer {
  const [width, height] = [8, 4];
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length);
    head.write(type, 4, 'latin1');
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
    return Buffer.concat([head, data, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 0, 0, 0, 0], 8); // < 8-bit gray.
  const rows = Buffer.alloc((width + 1) * height, 128); // < Every sample is 128.
  for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0; // < Each row starts with filter 0.
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

interface OfferedTool {
  name?: string;
  tools?: { name: string }[];
}

/**
 * Starts one turn against an endpoint on this computer that answers "ok", and returns the tools of
 * the plugin's servers as Codex offers them to a model. No model runs. Codex does not know the
 * name of the model, so it takes one without tool search.
 */
async function offeredToModel(codex: string, env: NodeJS.ProcessEnv, cwd: string) {
  let tools: OfferedTool[] | undefined;
  const endpoint = createServer((request, response) => {
    let body = '';
    request.on('data', (part) => (body += part));
    request.on('end', () => {
      if (request.method !== 'POST') return response.writeHead(404).end();
      tools ??= JSON.parse(body).tools;
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const content = [{ type: 'output_text', text: 'ok' }];
      const events = {
        'response.created': { response: { id: 'r' } },
        'response.output_item.done': {
          item: { type: 'message', role: 'assistant', id: 'm', content },
        },
        'response.completed': {
          response: { id: 'r', usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } },
        },
      };
      for (const [type, more] of Object.entries(events))
        response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...more })}\n\n`);
      response.end();
    });
  });
  await new Promise<void>((ready) => endpoint.listen(0, '127.0.0.1', ready));
  const { port } = endpoint.address() as AddressInfo;
  const settings = {
    model: 'pantry-check',
    model_provider: 'here',
    'model_providers.here.name': 'here',
    'model_providers.here.base_url': `http://127.0.0.1:${port}/v1`,
    'model_providers.here.wire_api': 'responses',
  };
  const options = Object.entries(settings).flatMap(([key, value]) => ['-c', `${key}="${value}"`]);
  try {
    // > The endpoint runs in this process, so nothing here may wait synchronously.
    const said = await new Promise<string>((resolve) => {
      const args = ['exec', '--skip-git-repo-check', '-C', cwd, ...options, 'Say ok'];
      const child = execFile(codex, args, { env, timeout: 90_000 }, (_error, out, errors) =>
        resolve(`${out}${errors}`),
      );
      child.stdin?.end();
    });
    assert(tools, `Codex sent no request.\n${said.slice(-2_000)}`);
  } finally {
    endpoint.close();
  }
  return tools.filter(({ name }) => name?.startsWith('mcp__pantry'));
}

// == Check
test('the plugin works in Codex', async (t) => {
  const places: string[] = [];
  const place = (below: string) => {
    places.push(mkdtempSync(path.join(below, 'pantry-codex-')));
    return places.at(-1)!;
  };
  const project = (below: string) => {
    const menu = path.join(place(below), 'my menu');
    mkdirSync(menu);
    writeFileSync(path.join(menu, 'justfile'), 'soup:\n    echo soup\n');
    writeFileSync(path.join(menu, 'package.json'), '{ "scripts": { "simmer": "x" } }');
    return menu;
  };
  const running: { stop: () => void }[] = [];
  t.after(() => {
    for (const program of running) program.stop();
    for (const folder of places) rmSync(folder, { recursive: true, force: true, maxRetries: 20 });
  });

  // -- Install this checkout in an empty Codex home, so that your own Codex stays as it is
  const codex = findCodex();
  const base = place(tmpdir());
  const env = {
    ...process.env,
    CODEX_HOME: path.join(base, 'codex'),
    // > Nothing listens there. Codex would download its plugin catalog in the background, and
    // > Windows deletes no folder in which that still runs.
    HTTPS_PROXY: 'http://127.0.0.1:9',
  };
  mkdirSync(env.CODEX_HOME);
  // > Codex installs a clone, so everything of the repository lies beside the plugin, also Git's
  // > data. What Git ignores is left out, because a clone has none of it.
  const ignored = /^(\.git|\.venv|\.env.*|node_modules|agents)$/;
  for (const part of readdirSync(checkout).filter((name) => !ignored.test(name)))
    cpSync(path.join(checkout, part), path.join(base, 'pantry', part), { recursive: true });
  execFileSync('git', ['init', '--quiet', path.join(base, 'pantry')]);
  // > A command that hangs would otherwise skip the cleanup above.
  const run = (...args: string[]) =>
    execFileSync(codex, args, { env, encoding: 'utf8', stdio: 'pipe', timeout: 120_000 }).trim();
  t.diagnostic(`${run('--version')} on ${process.platform}`);
  run('plugin', 'marketplace', 'add', path.join(base, 'pantry'));
  run('plugin', 'add', 'pantry@ltcook-pantry');

  const app = connect(codex, ['app-server'], env);
  running.push(app);
  const client = { clientInfo: { name: 'pantry-check', version: '0.0.0' } };
  await app.ask('initialize', { ...client, capabilities: { experimentalApi: true } });
  app.tell('initialized');
  const local = project(tmpdir());

  await t.test('it offers every skill of the plugin', async () => {
    const { data } = await app.ask('skills/list', { cwds: [local] });
    const offered = data[0].skills.map(({ name }: { name: string }) => name);
    const skills = readdirSync(path.join(checkout, 'plugin', 'skills'));
    assert(skills.length > 0, 'The plugin has no skills, so the comparison proves nothing.');
    for (const skill of skills)
      assert(offered.includes(`pantry:${skill}`), `${skill} is not among ${offered.join(', ')}`);
    // > The list also names a skill that its metadata hides from the model. The prompt shows what
    // > the model sees. It keeps this form when Codex leaves out the descriptions.
    const prompt = run('debug', 'prompt-input', 'soup');
    for (const skill of skills)
      assert(prompt.includes(`- pantry:${skill}: `), `The model does not see ${skill}.`);
  });

  await t.test('it offers every tool of the packaged servers', async () => {
    const { data } = await app.ask('mcpServerStatus/list');
    for (const name of ['pantry', 'pantry-git', 'pantry-images', 'pantry-web']) {
      const server = connect('node', [path.join(checkout, 'plugin', 'server', `${name}.mjs`)]);
      running.push(server);
      const protocolVersion = '2025-06-18';
      await server.ask('initialize', { ...client, protocolVersion, capabilities: {} });
      server.tell('notifications/initialized');
      const { tools } = await server.ask('tools/list');
      // > Without uv or a container engine, the image or web server rightly offers none.
      if (name === 'pantry' || name === 'pantry-git')
        assert(tools.length > 0, `${name} offers no tools, so the comparison proves nothing.`);
      const listed = data.find((each: { name: string }) => each.name === name);
      assert(listed, `Codex does not list the server ${name}.`);
      assert.deepEqual(
        Object.keys(listed.tools).sort(),
        tools.map((tool: { name: string }) => tool.name).sort(),
        name,
      );
    }
  });

  // -- The list above is what the servers register. A model can get fewer tools.
  await t.test('it gives the model every tool', async (t) => {
    const { data } = await app.ask('mcpServerStatus/list');
    const registered: string[] = data
      .filter(({ name }: { name: string }) => name.startsWith('pantry'))
      .flatMap(({ tools }: { tools: object }) => Object.keys(tools));
    const offered = await offeredToModel(codex, env, local);
    const names = offered.flatMap(({ tools = [] }) => tools.map(({ name }) => name));
    assert(
      names.length > 0,
      'Codex offers no tool of the pantry, so the comparison proves nothing.',
    );
    const bytes = Buffer.byteLength(JSON.stringify(offered));
    const hidden = registered.filter((name) => !names.includes(name));
    t.diagnostic(`The model gets ${names.length} of ${registered.length} tools, ${bytes} bytes.`);
    // > Codex stops at 64,000 bytes for a plugin with an open manifest. The pantry has more, so a
    // > hidden tool can mean that Codex took `plugin/plugin.json` for the manifest.
    assert.deepEqual(hidden, [], `Codex hides ${hidden.join(', ')}.`);
  });

  // -- Call a tool without `checkout`, so that it has to take the folder that Codex names
  const projects: Record<string, string> = { 'on this system': local };
  const share = /^\\\\wsl(?:\.localhost|\$)\\[^\\]+/i.exec(checkout)?.[0];
  if (share) {
    const drive = local[0]!.toLowerCase();
    projects['on a Windows drive, named through WSL'] = `${share}\\mnt\\${drive}${local.slice(2)}`;
    projects['inside WSL'] = project(`${share}\\tmp`);
  }
  for (const [where, cwd] of Object.entries(projects))
    await t.test(`a tool works in a project ${where}`, async () => {
      const { thread } = await app.ask('thread/start', { cwd, ephemeral: true });
      const call = { threadId: thread.id, server: 'pantry', tool: 'repo_env_overview' };
      const { content } = await app.ask('mcpServer/tool/call', { ...call, arguments: {} });
      const [{ text }] = content;
      assert.match(text, /^justfile, run with: just <recipe>\n {4}soup$/m);
      assert.match(text, /^package\.json, run with: npm run <script>\n {4}simmer$/m);
    });

  // -- An image answer reaches Codex as a text part and an image part
  await t.test('an image tool answers with its text and a PNG', async (t) => {
    const { data } = await app.ask('mcpServerStatus/list');
    const images = data.find(({ name }: { name: string }) => name === 'pantry-images');
    if (!images.tools.image_montage) {
      t.skip('The server lists no image tool, because it found no uv.');
      return;
    }
    writeFileSync(path.join(local, 'plate.png'), smallPng());
    const { thread } = await app.ask('thread/start', { cwd: local, ephemeral: true });
    const call = { threadId: thread.id, server: 'pantry-images', tool: 'image_montage' };
    // > Without a label, so that no caption widens the sheet.
    const panels = [{ file: 'plate.png' }];
    // > The first image call may install the Python packages.
    const { content } = await app.ask(
      'mcpServer/tool/call',
      { ...call, arguments: { panels, scale: 4 } },
      300,
    );
    assert.deepEqual(
      content.map(({ type }: { type: string }) => type),
      ['text', 'image'],
      JSON.stringify(content).slice(0, 500),
    );
    const [, image] = content;
    assert.equal(image.mimeType, 'image/png');
    const png = Buffer.from(image.data, 'base64');
    assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG');
    assert.equal(png.readUInt32BE(16), 32); // < The sheet is 8 pixels wide at scale 4.
  });
});
