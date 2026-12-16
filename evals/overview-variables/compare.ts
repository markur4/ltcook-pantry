/**
 * Compares the names that the overview finds in `.envrc` and `.env` files with real Bash.
 *
 *     bun evals/overview-variables/compare.ts [scripts] [seed]
 *
 * Each random script has settings between pieces of quotes, expansions, comments and heredocs. A
 * listed name that Bash did not set came from a value. Pipes and `&&` are left out, because a
 * name is not set there for another reason. Bash runs each script with builtins only.
 */
import { spawnSync } from 'node:child_process';
import { namesIn } from '../../src/overview/variables.js';

const scripts = Number(process.argv[2] ?? 2000);
let seed = Number(process.argv[3] ?? 1);

/** Random numbers that a seed repeats. */
function random(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
}
const pick = (list: readonly string[]) => list[Math.floor(random() * list.length)]!;
const times = <T>(most: number, make: (index: number) => T) =>
  Array.from({ length: 1 + Math.floor(random() * most) }, (_, index) => make(index));

const pieces = [
  ...[
    '"',
    '"',
    "'",
    "'",
    "$'",
    '$"',
    '`',
    '\\',
    '\\\\',
    "\\'",
    '\\"',
    '$$',
    '$',
    '=',
    ';',
    '{',
    '}',
  ],
  ...['$(echo ', ')', '${X:-', '}', '(', '$((1+2))', ' ', 'abc', 'it', '#', ' #', ' cat ', '\r'],
  ...['<<E', "<<'E F'", '<<-T', '<<E"F"', '<<\\E', '<<E\r', '<<<'],
];
const ends = ['E', 'E F', 'EF', '\tT', '  E', 'T', 'E\r'];

for (const kind of ['.envrc', '.env']) {
  const set = kind === '.envrc' ? 'export ' : '';
  const result = { kind, scripts, valid: 0, listed: 0, fromValues: 0, missing: 0 };
  for (let index = 0; index < scripts; index += 1) {
    let count = 0;
    const script = times(6, (line) => {
      const text = times(5, () => pick(pieces)).join('');
      return [
        pick([`${set}K${line}=${text}`, `${set}K${line}=${text}`, text, `log "${text}"`]),
        ...(random() < 0.7 ? [`${set}H${(count += 1)}=1`] : []),
        ...(random() < 0.2 ? [pick(ends)] : []),
      ];
    })
      .flat()
      .join('\n');
    const bash = spawnSync(
      'bash',
      [
        ...['--norc', '--restricted', '-c'],
        `log() { :; }; cat() { :; }; PATH=/nonexistent\n${script}\n\nprintf '\n@@%s @@' "\${!H*}"`,
      ],
      { encoding: 'utf8', timeout: 5000, input: '', env: { PATH: process.env['PATH'] } },
    );
    const names: string[] = /\n@@([^@]*) @@$/.exec(bash.stdout)?.[1]?.match(/\bH\d+\b/g) ?? [];
    const complete = bash.stdout.endsWith(' @@');
    if (!complete || /syntax error|unexpected|substitution|here-doc/.test(bash.stderr)) continue;
    const listed = namesIn(script, kind === '.envrc').names.filter((name) => /^H\d+$/.test(name));
    const wrong = listed.filter((name) => !names.includes(name));
    if (wrong.length)
      console.log(`${wrong.join(', ')} came from a value:\n${JSON.stringify(script)}`);
    result.valid += 1;
    result.listed += listed.length;
    result.fromValues += wrong.length;
    result.missing += names.filter((name) => !listed.includes(name)).length;
  }
  console.log(JSON.stringify(result));
}
