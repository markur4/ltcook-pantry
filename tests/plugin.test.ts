import { expect, test } from 'bun:test';
import { Glob } from 'bun';
import { existsSync } from 'node:fs';
import path from 'node:path';

const plugin = path.join(import.meta.dir, '../plugin');
const json = (file: string) => Bun.file(path.join(plugin, file)).json();

test('both plugin manifests describe the same plugin', async () => {
  const [portable, claude] = await Promise.all([
    json('plugin.json'),
    json('.claude-plugin/plugin.json'),
  ]);
  delete portable.$schema;
  expect(portable).toEqual(claude);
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
