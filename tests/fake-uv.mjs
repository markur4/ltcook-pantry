// A stand-in for uv. It notes how it was called and makes the interpreter of the environment.
// FAKE_UV_MODE chooses what happens: `fail` stops with an error, `hang` never ends, and `slow`
// takes a while.
import { appendFileSync, chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const { FAKE_UV_LOG: log, FAKE_UV_MODE: mode, UV_PROJECT_ENVIRONMENT: target } = process.env;
const noted = {
  args: process.argv.slice(2),
  cwd: process.cwd(),
  target,
  virtualEnv: process.env.VIRTUAL_ENV ?? null,
  proxy: process.env.HTTPS_PROXY ?? null,
};
appendFileSync(log, JSON.stringify(noted) + '\n');

if (mode === 'fail') {
  for (let line = 1; line <= 8; line++) console.error(`error: step ${line} failed`);
  process.exit(2);
}
if (mode === 'hang') await sleep(60_000);
if (mode === 'slow') await sleep(300);

// > The interpreter is a script that starts the stand-in for the worker.
const worker = fileURLToPath(new URL('./fake-python.mjs', import.meta.url));
const python = path.join(target, 'bin', 'python');
mkdirSync(path.dirname(python), { recursive: true });
writeFileSync(python, `#!/bin/sh\nexec '${process.execPath}' '${worker}' "$@"\n`);
chmodSync(python, 0o755);
