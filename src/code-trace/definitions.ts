/** Writes the declarations of a name, and the code of the declarations. */
import { oneLine, type Block } from '../code/code.js';
import { blockText, spanOf } from '../code/outline.js';
import type { Definition, Places } from './places.js';
import { groupBy, type View } from './place-lists.js';

/** So many declarations are listed with their first line. The others only with their place. */
const WITH_SIGNATURE = 8;

export function declared(definitions: readonly Definition[], { limit }: View): string[] {
  if (definitions.length === 0) return [];
  const many = definitions.length > 1;
  // > Overloads, a getter with its setter, or a Python function that a later one replaces.
  const again = groupBy(definitions, ({ file, block }) => `${block.path} in ${file}`);
  const repeated = [...again].filter(([, own]) => own.length > 1).map(([where]) => where);
  return [
    many
      ? `defined ${definitions.length} times${definitions.length > limit ? `, ${limit} shown` : ''}. A place without a number means (1).`
      : 'defined in',
    ...definitions.slice(0, limit).map(({ file, block }, at) => {
      const number = many ? `(${at + 1}) ` : '';
      const signature = at < WITH_SIGNATURE ? ` ${oneLine(block.signature, 160)}` : '';
      const path = block.path === block.name ? '' : ` ${block.path}`;
      return `  ${number}${file}:${spanOf(block)}${path}${signature ? ` |${signature}` : ''}`;
    }),
    ...(repeated.length > 0
      ? [`  The numbers do not tell apart what one file defines again: ${repeated.join(', ')}`]
      : []),
  ];
}

// -- Code

/**
 * The code of declarations, or of the functions that call them. `total` counts all that the
 * answer names, so that those beyond `targets` are said to be left out too.
 */
export function codeOf(
  places: Places,
  targets: readonly { file: string; block: Block }[],
  most: number,
  total = targets.length,
): string[] {
  const shown: string[] = [];
  let left = most;
  for (const { file, block } of targets) {
    const code = places.code(file);
    if (!code || left < 300) break;
    const text = blockText({ file, text: places.textOf(file), code }, block, left);
    shown.push(text);
    left -= text.length;
  }
  const missing = total - shown.length;
  return [
    ...shown,
    ...(missing > 0
      ? [`The code of ${missing} more is not shown. file_inspect reads each by its name.`]
      : []),
  ];
}
