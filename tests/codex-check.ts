/**
 * Runs this checkout's plugin in the installed Codex. It needs no login and calls no model:
 * Codex's app server, which the desktop app uses too, calls a tool on request.
 *
 * `just check-codex` starts it. `bun test` leaves it out, because an update of Codex can break
 * it. Node.js runs this file, so that Windows needs no Bun.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';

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
    ask: (method: string, params: object = {}) =>
      new Promise<any>((resolve, reject) => {
        const id = ++last;
        const late = () => reject(new Error(`${method} got no answer in 30 s.\n${errors}`));
        const timer = setTimeout(late, 30_000);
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
  for (const part of ['.claude-plugin', 'plugin'])
    cpSync(path.join(checkout, part), path.join(base, 'pantry', part), { recursive: true });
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
  });

  await t.test('it offers every tool of the packaged server', async () => {
    const server = connect('node', [path.join(checkout, 'plugin', 'server', 'pantry.mjs')]);
    running.push(server);
    const protocolVersion = '2025-06-18';
    await server.ask('initialize', { ...client, protocolVersion, capabilities: {} });
    server.tell('notifications/initialized');
    const { tools } = await server.ask('tools/list');
    assert(tools.length > 0, 'The server offers no tools, so the comparison proves nothing.');
    const { data } = await app.ask('mcpServerStatus/list');
    const pantry = data.find(({ name }: { name: string }) => name === 'pantry');
    assert.deepEqual(
      Object.keys(pantry.tools).sort(),
      tools.map(({ name }: { name: string }) => name).sort(),
    );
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
});
