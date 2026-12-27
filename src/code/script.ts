/** Reads JavaScript and TypeScript with Babel's parser, as LTCook did. */
import { parse, type ParserPlugin } from '@babel/parser';
import {
  classIn,
  LONGEST_SIGNATURE,
  lineCounter,
  noCode,
  oneLine,
  type Block,
  type BlockKind,
  type Code,
  type Local,
  type Use,
} from './code.js';

/** The parts of a syntax tree that this file looks at. Babel's own types name every node. */
interface Node {
  type: string;
  start: number;
  end: number;
  loc: { start: { line: number }; end: { line: number } };
  [key: string]: unknown;
}

type Lines = readonly [start: number, end: number];

interface Scope {
  /** The names of the blocks around a node. */
  path: readonly string[];
  /** The lines in which a variable declared here is known. Nothing at the top of the file. */
  lines?: Lines | undefined;
  /** The lines of the class around it. */
  inClass?: Lines | undefined;
  /** Whether it stands in `declare class`, whose methods have no body. */
  isDescribed?: boolean;
  /** Whether it stands in a type or an interface, whose properties are fields. */
  inType?: boolean;
}

/** Where a name of a pattern such as `{ a }` comes from, as far as the code names it. */
type Taken = Pick<Local, 'from'>;

interface Declared {
  name: string;
  kind: BlockKind;
  node: Node;
  /** Where the name stands. */
  at?: Node | undefined;
  /** Where the body starts. The signature ends before it, or else at the end of the line. */
  until?: number | undefined;
  /** Whether a function names no type of what it returns. */
  inferred?: boolean;
}

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && typeof (value as Node).type === 'string';
const nodes = (value: unknown): Node[] => (Array.isArray(value) ? value : [value]).filter(isNode);
const lineOf = (node: Node) => node.loc.start.line;
const rangeOf = (node: Node): Lines => [node.loc.start.line, node.loc.end.line];
const isFunction = (value: unknown): value is Node & { body: Node } =>
  isNode(value) && /^(?:Arrow)?Function(?:Expression|Declaration)$/.test(value.type);
/** Whether a function names no type of what it returns, although it could. */
const isInferred = ({ returnType, kind }: Node) =>
  !isNode(returnType) && kind !== 'constructor' && kind !== 'set';
const skipped = /^(?:loc|extra|errors|tokens|.*Comments)$/;

/** The text of a name or of a quoted key. */
function nameOf(node: unknown): string | undefined {
  if (!isNode(node)) return undefined;
  if (node.type === 'PrivateName') return nameOf(node.id);
  if (node.type === 'StringLiteral') return node.value as string;
  return typeof node.name === 'string' ? node.name : undefined;
}

/** `this.store` for a chain of plain names, and `Store()` for what a class or a function returns. */
function chain(node: unknown): string {
  if (!isNode(node)) return '';
  switch (node.type) {
    case 'Identifier':
      return node.name as string;
    case 'ThisExpression':
      return 'this';
    case 'Super':
      return 'super';
    case 'StringLiteral':
    case 'TemplateLiteral':
    case 'ArrayExpression':
    case 'RegExpLiteral':
      return 'literal';
    case 'NewExpression':
    case 'CallExpression': {
      const called = chain(node.callee);
      return called && !called.includes('(') ? `${called}()` : '';
    }
    case 'MemberExpression':
    case 'OptionalMemberExpression': {
      const of = chain(node.object);
      const name = node.computed ? undefined : nameOf(node.property);
      return of && name ? `${of}.${name}` : '';
    }
    case 'TSNonNullExpression':
    case 'ParenthesizedExpression':
    case 'AwaitExpression':
      return chain(node.expression ?? node.argument);
    default:
      return '';
  }
}

export function readScript(file: string, text: string): Code {
  const component = /\.(?:vue|svelte)(?:\.tmpl)?$/i.test(file);
  const source = component ? scriptsOnly(text) : text;
  const plugins: ParserPlugin[] = ['decorators-legacy'];
  if (component || /\.[cm]?tsx?(?:\.tmpl)?$/i.test(file)) plugins.push('typescript');
  if (!/\.[cm]?ts(?:\.tmpl)?$/i.test(file)) plugins.push('jsx');
  const tree = parse(source, { sourceType: 'unambiguous', errorRecovery: true, plugins });
  const reader = new ScriptReader(source, /\.d\.[cm]?ts$/i.test(file));
  // > A component can hold plain JavaScript, although it is parsed as TypeScript. Only `lang="ts"` makes it TypeScript.
  const typed =
    /\.[cm]?tsx?(?:\.tmpl)?$/i.test(file) ||
    (component && /<script\b[^>]*\blang\s*=\s*["']tsx?["']/i.test(text));
  if (typed) reader.code.typed = true;
  for (const { start, end } of tree.comments ?? [])
    if (typeof start === 'number' && typeof end === 'number')
      reader.code.comments.push([start, end]);
  const program = tree.program as unknown as Node;
  for (const statement of nodes(program.body)) reader.walk(statement, { path: [] }, program);
  reader.markInner();
  return reader.code;
}

/** Keeps only the scripts of a component of Vue or Svelte, at the same positions. */
function scriptsOnly(text: string): string {
  let kept = '';
  let from = 0;
  for (const match of text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const start = match.index + match[0].indexOf('>') + 1;
    const body = match[1]!;
    kept += text.slice(from, start).replace(/[^\n]/g, ' ') + body;
    from = start + body.length;
  }
  return kept + text.slice(from).replace(/[^\n]/g, ' ');
}

/** A member such as `private async save()` or `static #save()`. */
const hidden =
  /^(?:(?:static|async|override|readonly|abstract|declare|accessor|get|set)\s+|\*\s*)*(?:private\b|protected\b|#)/;

class ScriptReader {
  readonly code = noCode('parsed');
  private readonly lineAt: (position: number) => number;
  private readonly everyLine: Lines;
  /** What `export { name }` and `export default name` share. */
  private readonly shared = new Set<string>();
  /** What `export { name }` and `export const name = await import('x')` share. It can be an import. */
  private readonly passed = new Set<string>();
  /** How many signatures without a body were read for a function that follows. */
  private readonly overloads = new Map<string, number>();

  constructor(
    private readonly source: string,
    /** Whether the file only describes what others implement. */
    private readonly describes: boolean,
  ) {
    this.lineAt = lineCounter(source);
    this.everyLine = [1, this.lineAt(source.length)];
  }

  /** Marks what no other file can use. One that exports nothing may be a program or a CommonJS module. */
  markInner(): void {
    const { blocks, imports, renames } = this.code;
    for (const each of imports) if (this.passed.has(each.local)) each.exported = true;
    const isTop = ({ name, path }: Block) => name === path;
    const isShared = ({ name, signature }: Block) =>
      /^export\b/.test(signature) || this.shared.has(name);
    const shares =
      renames.length > 0 ||
      imports.some(({ exported }) => exported) ||
      blocks.some((block) => isTop(block) && isShared(block));
    this.code.exports = shares;
    for (const block of blocks)
      block.inner = isTop(block) ? shares && !isShared(block) : hidden.test(block.signature);
  }

  // -- Recording

  private use(node: Node, name: string, kind: Use['kind']) {
    this.code.uses.set(node.start, { name, line: lineOf(node), kind });
  }

  /** Records a declaration. `outer` starts where it starts, also with `export` before it. */
  private declare(
    scope: Scope,
    { name, kind, node, at, until, inferred }: Declared,
    outer = node,
  ): Scope {
    if (at) this.use(at, name, 'definition');
    const from = Math.max(outer.start, ...nodes(node.decorators).map(({ end }) => end));
    const path = [...scope.path, name];
    const overloads = this.overloads.get(path.join('.'));
    this.overloads.delete(path.join('.'));
    this.code.blocks.push({
      ...{ name, path: path.join('.'), kind, bases: [] },
      ...{ start: this.lineAt(Math.min(outer.start, node.start)), end: node.loc.end.line },
      signature: oneLine(
        this.withoutComments(from, until ?? this.lineEnd(at?.end ?? from), until !== undefined),
        LONGEST_SIGNATURE,
      ),
      ...(overloads === undefined ? {} : { overloads }),
      ...(inferred && this.code.typed ? { inferred } : {}),
    });
    return { ...scope, path };
  }

  /** Counts a signature without a body, for the function that follows it. */
  private countOverload(scope: Scope, name: string): void {
    const path = [...scope.path, name].join('.');
    this.overloads.set(path, (this.overloads.get(path) ?? 0) + 1);
  }

  /** @param isWhole Whether the text may go on after a comment to the end of a line. */
  private withoutComments(from: number, to: number, isWhole: boolean): string {
    const { comments } = this.code;
    let [low, high] = [0, comments.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (comments[middle]![0] < from) low = middle + 1;
      else high = middle;
    }
    let text = '';
    let at = from;
    for (; low < comments.length && comments[low]![0] < to; low++) {
      const [start, end] = comments[low]!;
      if (start < at || (!isWhole && this.source.startsWith('//', start))) continue;
      text += this.source.slice(at, start);
      at = end;
    }
    return text + this.source.slice(at, Math.max(at, to));
  }

  private lineEnd(from: number): number {
    const end = this.source.indexOf('\n', from);
    return end < 0 ? this.source.length : end;
  }

  private typed(name: string, type: string | undefined, [start, end]: Lines): void {
    if (type) this.code.types.push({ name, type, start, end });
  }

  /** The class of a value: `new Store()`, `openStore()`, or a variable whose class is known. */
  private classOf(value: unknown): string | undefined {
    if (!isNode(value)) return undefined;
    if (value.type !== 'Identifier') {
      const made = chain(value);
      return made === 'literal' ? made : /^(.+)\(\)$/.exec(made)?.[1];
    }
    const line = lineOf(value);
    return this.code.types.findLast(
      ({ name, start, end }) => name === value.name && start <= line && line <= end,
    )?.type;
  }

  private annotated(node: Node): string | undefined {
    const { typeAnnotation } = node;
    const type = isNode(typeAnnotation) ? typeAnnotation.typeAnnotation : undefined;
    return isNode(type) ? classIn(this.source.slice(type.start, type.end)) : undefined;
  }

  // -- Names that are bound

  /** Binds the names of a variable, a parameter or a pattern such as `{ a, b: [c] }`. */
  private bind(pattern: unknown, scope: Scope, value?: unknown, taken?: Taken): void {
    if (!isNode(pattern)) return;
    for (const decorator of nodes(pattern.decorators)) this.walk(decorator, scope, pattern);
    switch (pattern.type) {
      case 'Identifier': {
        const name = pattern.name as string;
        const [start, end] = scope.lines ?? this.everyLine;
        this.use(pattern, name, scope.lines ? 'use' : 'definition');
        if (scope.lines) this.local(pattern, scope.lines, { taken: !!taken, from: taken?.from });
        this.typed(name, this.annotated(pattern) ?? this.classOf(value), [start, end]);
        break;
      }
      case 'ObjectPattern': {
        const type = this.annotated(pattern);
        const of = type ? `${type}()` : chain(value);
        for (const property of nodes(pattern.properties))
          if (property.type === 'RestElement') this.bind(property.argument, scope, undefined, {});
          else {
            this.key(property, scope, of);
            const name = property.computed ? undefined : nameOf(property.key);
            this.bind(property.value, scope, undefined, of && name ? { from: { of, name } } : {});
          }
        break;
      }
      case 'ArrayPattern':
        for (const element of nodes(pattern.elements)) this.bind(element, scope);
        break;
      case 'AssignmentPattern':
        this.bind(pattern.left, scope, pattern.right, taken);
        this.walk(pattern.right, scope, pattern);
        break;
      case 'RestElement':
        this.bind(pattern.argument, scope, undefined, taken);
        break;
      case 'TSParameterProperty':
        this.bindProperty(pattern, scope);
        break;
      default:
        this.walk(pattern, scope, pattern);
        return;
    }
    this.walk(pattern.typeAnnotation, scope, pattern);
  }

  /** `constructor(private store: Store)` declares a field too. */
  private bindProperty(pattern: Node, scope: Scope): void {
    const parameter = pattern.parameter as Node;
    this.bind(parameter, scope);
    const target = parameter.type === 'AssignmentPattern' ? (parameter.left as Node) : parameter;
    const name = nameOf(target);
    if (!name || !scope.inClass) return;
    const owner = { ...scope, path: scope.path.slice(0, -1) };
    this.declare(owner, { name, kind: 'field', node: pattern, at: target, until: pattern.end });
    this.typed(
      `this.${name}`,
      this.annotated(target) ?? this.classOf(parameter.right),
      scope.inClass,
    );
  }

  /** A key of a new object belongs to nothing that has a name. One of a pattern is read from `of`. */
  private key(property: Node, scope: Scope, of = ''): void {
    const key = property.key as Node;
    const name = property.computed ? undefined : nameOf(key);
    if (name) {
      const use = { name, line: lineOf(key) };
      this.code.uses.set(key.start, of ? { ...use, kind: 'use', of } : { ...use, kind: 'key' });
    } else this.walk(key, scope, property);
  }

  // -- Declarations

  /** Walks into a function, whose parameters and variables are its own. */
  private enter(node: Node, scope: Scope): void {
    const inside: Scope = { ...scope, lines: rangeOf(node), inType: false };
    for (const parameter of nodes(node.params)) this.bind(parameter, inside);
    for (const part of [node.typeParameters, node.returnType, node.body])
      this.walk(part, inside, node);
  }

  private enterClass(node: Node, scope: Scope, declared: Omit<Declared, 'kind'>, outer = node) {
    const body = node.body as Node;
    const made: Declared = { ...declared, kind: 'class', until: body.start };
    const inside = this.declare(scope, made, outer);
    const contracts = nodes(node.implements);
    this.code.blocks.at(-1)!.bases = [
      chain(node.superClass),
      ...contracts.map(({ expression }) => chain(expression)),
    ].filter(Boolean);
    const parts = [node.decorators, node.superClass, node.superTypeParameters, node.typeParameters];
    for (const part of [...parts.flatMap(nodes), ...contracts]) this.walk(part, scope, node);
    this.walk(body, { ...inside, inClass: rangeOf(node), inType: false }, node);
  }

  /** A function, a method, or a member that holds a function. `named` is the text of a computed key. */
  private enterFunction(
    node: Node,
    scope: Scope,
    at: Node | undefined,
    held: Node = node,
    outer = node,
    named?: string,
  ) {
    for (const each of nodes(node.decorators)) this.walk(each, scope, node);
    const until = isNode(held.body) ? held.body.start : node.end;
    const name = named ?? nameOf(at)!;
    const inferred =
      isInferred(held) && !isNode(((node.id as Node | undefined) ?? node).typeAnnotation);
    const made: Declared = { name, kind: 'function', node, at, until, inferred };
    this.enter(held, this.declare(scope, made, outer));
  }

  private variable(node: Node, scope: Scope, outer: Node): void {
    const id = node.id as Node;
    const { init } = node;
    const module = moduleOf(init);
    if (module !== undefined) return this.require(id, module, scope);
    const name = nameOf(id);
    const isClass = isNode(init) && init.type === 'ClassExpression';
    // > Inside a function, only functions and classes are worth a block of their own.
    const own = name !== undefined && (!scope.lines || isFunction(init) || isClass);
    this.bind(id, scope, init);
    if (!own) {
      if (!scope.lines)
        for (const at of boundIn(id))
          this.declare(scope, { name: at.name as string, kind: 'value', node, at }, outer);
      return this.walk(init, scope, node);
    }
    if (isClass) return this.enterClass(init, scope, { name, node, at: id }, outer);
    if (isFunction(init)) return this.enterFunction(node, scope, id, init, outer);
    this.walk(init, this.declare(scope, { name, kind: 'value', node, at: id }, outer), node);
  }

  /** The name of a member of a class whose key is computed, such as `[Symbol.iterator]`, as its text. */
  private computedName(node: Node, parent: Node): string | undefined {
    if (!node.computed || parent.type !== 'ClassBody') return undefined;
    const key = node.key as Node;
    return `[${oneLine(this.source.slice(key.start, key.end), 80)}]`;
  }

  private member(node: Node, scope: Scope, parent: Node): void {
    const at = (node.key ?? node.id) as Node;
    // > A computed key names the member by its text. The key itself is read as a use, not as a definition.
    const computed = this.computedName(node, parent);
    const name = computed ?? (node.computed ? undefined : nameOf(at));
    if (!name) return this.parts(node, scope);
    const named = computed === undefined ? at : undefined;
    if (computed) this.walk(at, scope, node);
    const { value } = node;
    if (named && scope.inClass && !scope.inType)
      this.typed(`this.${name}`, this.annotated(node) ?? this.classOf(value), scope.inClass);
    if (isFunction(value)) return this.enterFunction(node, scope, named, value, node, computed);
    const inside = this.declare(scope, { name, kind: 'field', node, at: named, until: node.end });
    const parts = [node.decorators, node.typeAnnotation, node.parameters, node.params, value];
    for (const part of [...parts, node.returnType, node.initializer].flatMap(nodes))
      this.walk(part, inside, node);
  }

  private type(node: Node, scope: Scope, outer: Node): void {
    const at = node.id as Node;
    const name = nameOf(at);
    if (!name) return this.parts(node, scope);
    if (scope.lines) this.local(at, scope.lines);
    const alias = node.type === 'TSTypeAliasDeclaration';
    const until = alias ? undefined : Math.max(at.end, this.source.indexOf('{', at.end));
    const inside = this.declare(scope, { name, kind: 'type', node, at, until }, outer);
    this.code.blocks.at(-1)!.bases = nodes(node.extends).map(({ expression }) => chain(expression));
    const parts = [node.typeParameters, node.extends, node.body, node.members, node.typeAnnotation];
    const inType = node.type !== 'TSModuleDeclaration';
    for (const part of parts.flatMap(nodes)) this.walk(part, { ...inside, inType }, node);
  }

  // -- Imports and exports

  /** `const { a } = require('b')` and `const { a } = await import('b')`. */
  private require(id: Node, module: string, scope: Scope): void {
    const add = (local: Node, name: string) => {
      const entry = { local: local.name as string, name, module, line: lineOf(local) };
      this.code.imports.push({ ...entry, exported: false });
      this.use(local, entry.local, 'import');
    };
    if (id.type === 'Identifier') return add(id, '*');
    for (const { type, key, value } of nodes(id.properties)) {
      const local = isNode(value) && value.type === 'AssignmentPattern' ? value.left : value;
      const name = nameOf(key);
      if (type === 'ObjectProperty' && name && isNode(local) && local.type === 'Identifier') {
        this.use(key as Node, name, 'import');
        add(local, name);
      } else this.bind(value, scope);
    }
  }

  private imports(node: Node): void {
    const module = (node.source as Node).value as string;
    const exported = node.type !== 'ImportDeclaration';
    if (node.type === 'ExportAllDeclaration') {
      this.code.imports.push({ local: '*', name: '*', module, line: lineOf(node), exported });
      return;
    }
    for (const specifier of nodes(node.specifiers)) {
      const own = (exported ? specifier.exported : specifier.local) as Node;
      const origin = exported ? specifier.local : specifier.imported;
      const local = nameOf(own) ?? '';
      const name = /Namespace/.test(specifier.type) ? '*' : (nameOf(origin) ?? 'default');
      this.code.imports.push({ local, name, module, line: lineOf(specifier), exported });
      for (const each of [origin, own])
        if (isNode(each)) this.use(each, nameOf(each) ?? '', 'import');
    }
  }

  private exports(node: Node, scope: Scope): void {
    if (isNode(node.source)) return this.imports(node);
    for (const { local, exported } of nodes(node.specifiers)) {
      const name = nameOf(local);
      const as = nameOf(exported);
      if (!name || !as) continue;
      // > What a namespace exports does not leave the file.
      if (scope.path.length === 0) {
        this.shared.add(name);
        if (name === as) this.passed.add(name);
      }
      const [start, end] = rangeOf(node);
      if (name !== as) this.code.renames.push({ name, as, start, end });
      if (name !== as) this.use(exported as Node, as, 'use');
      this.use(local as Node, name, 'use');
    }
    this.walk(node.declaration, scope, node, node);
  }

  private exportDefault(node: Node, scope: Scope): void {
    const declaration = node.declaration as Node;
    const name = nameOf(declaration.id) ?? nameOf(declaration);
    if (name) this.shared.add(name);
    const [start, end] = rangeOf(node);
    if (name) this.code.renames.push({ name, as: 'default', start, end });
    else if (declaration.type === 'ClassDeclaration')
      return this.enterClass(declaration, scope, { name: 'default', node: declaration }, node);
    else if (isFunction(declaration)) {
      const inferred = isInferred(declaration);
      const made = { name: 'default', kind: 'function', node: declaration, inferred } as const;
      const until = declaration.body.start;
      return this.enter(declaration, this.declare(scope, { ...made, until }, node));
    } else if (declaration.type === 'TSDeclareFunction') {
      if (!this.describes) {
        this.countOverload(scope, 'default');
        return this.enter(declaration, scope);
      }
      const made = { name: 'default', kind: 'function', node: declaration } as const;
      const until = declaration.end;
      return this.enter(declaration, this.declare(scope, { ...made, until }, node));
    }
    const made = { name: 'default', kind: 'value', node: declaration } as const;
    this.walk(declaration, name ? scope : this.declare(scope, made, node), node, node);
  }

  // -- The walk

  /** `outer` is the `export` around a declaration. */
  walk(value: unknown, scope: Scope, parent: Node, outer?: Node): void {
    if (!isNode(value)) return;
    const node = value;
    const around = outer ?? node;
    switch (node.type) {
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
        return this.imports(node);
      case 'TSImportEqualsDeclaration': {
        const module = nameOf((node.moduleReference as Node).expression);
        if (module) return this.require(node.id as Node, module, scope);
        break;
      }
      case 'ExportNamedDeclaration':
        return this.exports(node, scope);
      case 'ExportDefaultDeclaration':
        return this.exportDefault(node, scope);
      case 'FunctionDeclaration':
        if (!isNode(node.id)) break;
        if (scope.lines) this.local(node.id, scope.lines);
        return this.enterFunction(node, scope, node.id, node, around);
      case 'TSDeclareFunction':
      case 'TSDeclareMethod': {
        // > Other signatures of a function that follows are no declaration of their own.
        const at = (node.id ?? node.key) as Node;
        const computed = this.computedName(node, parent);
        if (node.abstract || node.declare || scope.isDescribed || this.describes)
          return this.enterFunction(node, scope, computed ? undefined : at, node, around, computed);
        const name = computed ?? nameOf(at) ?? '';
        this.countOverload(scope, name);
        if (!computed) this.use(at, name, 'definition');
        return this.enter(node, scope);
      }
      case 'ClassDeclaration': {
        const at = node.id;
        if (!isNode(at)) break;
        if (scope.lines) this.local(at, scope.lines);
        const inside = node.declare ? { ...scope, isDescribed: true } : scope;
        return this.enterClass(node, inside, { name: at.name as string, node, at }, around);
      }
      case 'ClassMethod':
      case 'ClassPrivateMethod':
      case 'ObjectMethod': {
        if (!node.computed && nameOf(node.key))
          return this.enterFunction(node, scope, node.key as Node);
        this.walk(node.key, scope, node);
        // > `[Symbol.iterator]()` is a member of its class too, under the text of its key.
        const computed = this.computedName(node, parent);
        if (computed) return this.enterFunction(node, scope, undefined, node, node, computed);
        return this.enter(node, scope);
      }
      case 'ClassProperty':
      case 'ClassPrivateProperty':
      case 'ClassAccessorProperty':
      case 'TSEnumMember':
        return this.member(node, scope, parent);
      case 'TSIndexSignature': {
        // > `[key: string]: unknown` in a class declares what any name can hold, so it counts as a field.
        const [param] = nodes(node.parameters);
        if (parent.type === 'ClassBody' && param) {
          const name = `[${oneLine(this.source.slice(param.start, param.end), 80)}]`;
          this.declare(scope, { name, kind: 'field', node, until: node.end });
        }
        break;
      }
      case 'TSPropertySignature':
      case 'TSMethodSignature':
        if (scope.inType) return this.member(node, scope, parent);
        this.key(node, scope);
        for (const part of [node.typeAnnotation, node.parameters, node.params].flatMap(nodes))
          this.walk(part, scope, node);
        return;
      case 'TSInterfaceDeclaration':
      case 'TSTypeAliasDeclaration':
      case 'TSEnumDeclaration':
      case 'TSModuleDeclaration':
        return this.type(node, scope, around);
      case 'VariableDeclaration':
        for (const [index, each] of nodes(node.declarations).entries()) {
          this.variable(each, scope, index === 0 ? around : each);
          // > In `export let a, b`, only `a` stands behind the word, but both are exported.
          if (outer && scope.path.length === 0)
            for (const at of boundIn(each.id)) {
              if (index > 0) this.shared.add(at.name as string);
              this.passed.add(at.name as string);
            }
        }
        return;
      case 'ArrowFunctionExpression':
      case 'FunctionExpression':
        return this.enter(node, scope);
      case 'CatchClause':
        this.bind(node.param, { ...scope, lines: scope.lines ?? rangeOf(node) });
        return this.walk(node.body, scope, node);
      case 'BlockStatement':
      case 'ForStatement':
      case 'ForInStatement':
      case 'ForOfStatement':
        return this.parts(node, { ...scope, lines: scope.lines ?? rangeOf(node) });
      case 'AssignmentExpression': {
        const target = chain(node.left);
        if (/^this\.[^.]+$/.test(target) && scope.inClass)
          this.typed(target, this.classOf(node.right), scope.inClass);
        break;
      }
      case 'ObjectProperty':
        if (!node.computed && nameOf(node.key) && isFunction(node.value))
          return this.enterFunction(node, scope, node.key as Node, node.value);
        this.key(node, scope);
        // > In `{ save }` the value stands at the same place and replaces the key.
        this.walk(node.value, scope, node);
        if (!node.computed && nameOf(node.key) === nameOf(node.value)) {
          const use = this.code.uses.get((node.value as Node).start);
          if (use) use.held = true;
        }
        return;
      case 'MemberExpression':
      case 'OptionalMemberExpression': {
        this.walk(node.object, scope, node);
        const at = node.property as Node;
        const name = node.computed ? undefined : nameOf(at);
        if (!name) return this.walk(at, scope, node);
        const kind = isCalled(node, parent) ? 'call' : 'use';
        this.code.uses.set(at.start, { name, line: lineOf(at), kind, of: chain(node.object) });
        return;
      }
      case 'TSQualifiedName': {
        const { left, right } = node as Node & { left: Node; right: Node };
        this.walk(left, scope, node);
        const of = this.source.slice(left.start, left.end);
        const name = nameOf(right) ?? '';
        this.code.uses.set(right.start, { name, line: lineOf(right), kind: 'use', of });
        return;
      }
      case 'CallExpression': {
        const name = testName(node);
        if (name === undefined) break;
        const until = this.lineEnd(node.start);
        const inside = this.declare(scope, { name, kind: 'test', node, until });
        this.walk(node.callee, scope, node);
        for (const part of nodes(node.arguments)) this.walk(part, inside, node);
        return;
      }
      case 'JSXClosingElement':
        return;
      case 'JSXIdentifier':
      case 'Identifier': {
        const name = node.name as string;
        // > A lower-case element is HTML.
        if (node.type === 'JSXIdentifier' && !/^\p{Lu}/u.test(name)) return;
        this.use(node, name, isCalled(node, parent) ? 'call' : 'use');
        return this.walk(node.typeAnnotation, scope, node);
      }
    }
    this.parts(node, scope);
  }

  private parts(node: Node, scope: Scope): void {
    for (const key in node) {
      if (skipped.test(key)) continue;
      const part = node[key];
      if (typeof part !== 'object' || part === null) continue;
      if (Array.isArray(part)) for (const each of part) this.walk(each, scope, node);
      else this.walk(part, scope, node);
    }
  }

  private local(at: Node, [start, end]: Lines, rest: Partial<Local> = {}): void {
    this.code.locals.push({ name: at.name as string, start, end, line: lineOf(at), ...rest });
  }
}

const isCalled = (node: Node, parent: Node) =>
  parent.type === 'JSXOpeningElement' ||
  parent.tag === node ||
  (/^(?:Optional)?CallExpression$|^NewExpression$/.test(parent.type) && parent.callee === node);

/** The module of `require('x')`, `import('x')` and `await import('x')`. */
function moduleOf(value: unknown): string | undefined {
  if (!isNode(value)) return undefined;
  if (value.type === 'AwaitExpression') return moduleOf(value.argument);
  const [first] = nodes(value.type === 'ImportExpression' ? value.source : value.arguments);
  const callee = value.callee as Node | undefined;
  const loads =
    value.type === 'ImportExpression' ||
    (value.type === 'CallExpression' &&
      (callee!.type === 'Import' || nameOf(callee) === 'require'));
  return loads && first?.type === 'StringLiteral' ? (first.value as string) : undefined;
}

/** `saves an order` for `test('saves an order', …)`, also for `describe`, `it.only` or `test.each(…)`. */
function testName(node: Node): string | undefined {
  let callee = node.callee as Node;
  while (callee.type === 'CallExpression' || callee.type === 'MemberExpression')
    callee = (callee.type === 'CallExpression' ? callee.callee : callee.object) as Node;
  if (!/^(?:test|it|describe|suite|bench)$/.test(nameOf(callee) ?? '')) return undefined;
  const [title, ...rest] = nodes(node.arguments);
  if (!title || rest.length === 0) return undefined;
  if (title.type === 'StringLiteral') return oneLine(title.value as string, 100);
  if (title.type !== 'TemplateLiteral') return undefined;
  const parts = nodes(title.quasis).map(({ value }) => (value as { raw: string }).raw);
  return oneLine(parts.join('…'), 100);
}

/** The identifiers that a pattern binds. */
function boundIn(pattern: unknown): Node[] {
  if (!isNode(pattern)) return [];
  switch (pattern.type) {
    case 'Identifier':
      return [pattern];
    case 'ObjectPattern':
      return nodes(pattern.properties).flatMap(({ value, argument }) => boundIn(value ?? argument));
    case 'ArrayPattern':
      return nodes(pattern.elements).flatMap(boundIn);
    default:
      return boundIn(pattern.left ?? pattern.argument);
  }
}
