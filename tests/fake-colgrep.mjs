// A stand-in for ColGREP. It "understands" that every file with the words "same idea" answers
// every question. Files beside its index steer it: `slow` delays indexing, `damaged` breaks it,
// `busy` stands for another program that updates it, and `card` is a graphics card that works.
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('colgrep 1.8.5');
  process.exit();
}
const folder = args.at(-1);
const home = path.join(process.env.XDG_DATA_HOME, 'colgrep');
const { parallel_sessions: sessions } = JSON.parse(
  readFileSync(path.join(home, 'config.json'), 'utf8'),
);
const index = path.join(home, createHash('md5').update(folder).digest('hex'));
mkdirSync(home, { recursive: true });
const fail = (message) => {
  console.error(`Error: ${message}`);
  process.exit(1);
};
const at = (name) => path.join(home, name);

if (args[0] === 'init') {
  const forced = args.includes('--force-gpu');
  if (forced && !existsSync(at('card'))) {
    appendFileSync(at('log'), 'no card\n');
    fail('FORCE_GPU is set, but cuDNN was not initialized');
  }
  if (existsSync(at('busy'))) fail('Timed out waiting for index lock after 5 seconds.');
  if (existsSync(at('slow'))) await new Promise((resolve) => setTimeout(resolve, 1_500));
  const before = existsSync(index) ? JSON.parse(readFileSync(index, 'utf8')) : [];
  const files = readdirSync(folder);
  const added = files.filter((file) => !before.includes(file)).length;
  writeFileSync(index, JSON.stringify(files));
  appendFileSync(
    at('log'),
    `init${forced ? ' on the card' : ''} sessions=${sessions} added=${added}\n`,
  );
} else if (args[0] === 'clear') {
  rmSync(at('damaged'), { force: true });
  rmSync(index, { force: true });
  appendFileSync(at('log'), 'clear\n');
} else {
  if (existsSync(at('damaged')))
    fail('Index appears corrupted and --no-update prevents rebuilding it.');
  if (!existsSync(index)) fail('No index found and --no-update was passed.');
  const files = JSON.parse(readFileSync(index, 'utf8')).map((file) => path.join(folder, file));
  const found = files.filter(
    (file) => existsSync(file) && readFileSync(file, 'utf8').includes('same idea'),
  );
  console.log(JSON.stringify(found.map((file) => ({ unit: { file, line: 1 }, score: 1 }))));
}
