/** Reads Python with Lezer's parser, as LTCook did. The parser reads broken code too. */
import { parser } from '@lezer/python';
import {
  classIn,
  LONGEST_SIGNATURE,
  lineCounter,
  noCode,
  oneLine,
  type BlockKind,
  type Code,
  type Use,
} from './code.js';

type Node = ReturnType<typeof parser.parse>['topNode'];
type Lines = readonly [start: number, end: number];

interface Scope {
  /** The names of the blocks around a node. */
  path: readonly string[];
  /** The lines in which a variable set here is known. Nothing at the top of the file. */
  lines?: Lines | undefined;
  /** The class around it. */
  inClass?: { path: readonly string[]; lines: Lines } | undefined;
}

export function readPython(text: string): Code {
  const reader = new PythonReader(text);
  reader.children(parser.parse(text).topNode, { path: [] });
  return reader.code;
}

function* childrenOf(node: Node): Generator<Node> {
  for (let child = node.firstChild; child; child = child.nextSibling) yield child;
}

class PythonReader {
  readonly code = noCode('parsed');
  private readonly lineAt: (position: number) => number;
  /** The paths of values and fields. Only the first assignment declares one. */
  private readonly assigned = new Set<string>();
  /** How many signatures with `@overload` were read for a function that follows. */
  private readonly overloads = new Map<string, number>();

  constructor(private readonly text: string) {
    this.lineAt = lineCounter(text);
  }

  private textOf = ({ from, to }: Node) => this.text.slice(from, to);
  private rangeOf = ({ from, to }: Node): Lines => [this.lineAt(from), this.lineAt(to - 1)];

  // -- Recording

  private use(node: Node, kind: Use['kind'], of?: string): void {
    const [name, line] = [this.textOf(node), this.lineAt(node.from)];
    this.code.uses.set(node.from, { name, line, kind, ...(of === undefined ? {} : { of }) });
  }

  private declare(path: readonly string[], kind: BlockKind, at: Node, node: Node, body?: Node) {
    this.use(at, 'definition');
    const [start, end] = this.rangeOf(node);
    const decorators = node.getChildren('Decorator');
    const from = decorators.length > 0 ? decorators.at(-1)!.to : node.from;
    const signature = [
      ...decorators.map((each) => oneLine(this.textOf(each), 60)),
      oneLine(
        body
          ? this.withoutComments(node, from, body.from)
          : this.text.slice(from, this.lineEnd(at.to)),
        LONGEST_SIGNATURE,
      ),
    ].join(' ');
    const name = path.at(-1)!;
    const own = path.join('.');
    const overloads = this.overloads.get(own);
    this.overloads.delete(own);
    this.code.blocks.push({
      ...{ name, path: own, kind, start, end, signature, bases: [] },
      ...(overloads === undefined ? {} : { overloads }),
    });
  }

  /** The text of a declaration up to its body. A comment would swallow the parameters after it. */
  private withoutComments(node: Node, from: number, to: number): string {
    let text = '';
    let at = from;
    const cursor = node.cursor();
    do {
      if (cursor.from >= to) break;
      if (cursor.name !== 'Comment' || cursor.from < at) continue;
      text += this.text.slice(at, cursor.from);
      at = cursor.to;
    } while (cursor.next());
    return text + this.text.slice(at, to);
  }

  private lineEnd(from: number): number {
    const end = this.text.indexOf('\n', from);
    return end < 0 ? this.text.length : end;
  }

  private typed(name: string, type: string | undefined, [start, end]: Lines): void {
    if (type) this.code.types.push({ name, type, start, end });
  }

  /** `self.store` for a chain of plain names, and `Store()` for what a class or a function returns. */
  private chain(node: Node | null): string {
    if (!node) return '';
    switch (node.name) {
      case 'VariableName':
        return this.textOf(node);
      case 'String':
      case 'FormatString':
      case 'ArrayExpression':
      case 'DictionaryExpression':
        return 'literal';
      case 'AwaitExpression':
      case 'ParenthesizedExpression':
        return this.chain(node.firstChild?.nextSibling ?? null);
      case 'CallExpression': {
        const called = this.chain(node.firstChild);
        return called && !called.includes('(') ? `${called}()` : '';
      }
      case 'MemberExpression': {
        const of = this.chain(node.firstChild);
        const name = node.getChild('PropertyName');
        return of && name ? `${of}.${this.textOf(name)}` : '';
      }
      default:
        return '';
    }
  }

  /** The class of a value: `Store()`, `open_store()`, or a variable whose class is known. */
  private classOf(value: Node | null | undefined): string | undefined {
    if (!value) return undefined;
    if (value.name !== 'VariableName') {
      const made = this.chain(value);
      return made === 'literal' ? made : /^(.+)\(\)$/.exec(made)?.[1];
    }
    const [name, line] = [this.textOf(value), this.lineAt(value.from)];
    return this.code.types.findLast(
      (known) => known.name === name && known.start <= line && line <= known.end,
    )?.type;
  }

  private annotated = (type: Node | null | undefined) =>
    type ? classIn(this.textOf(type).replace(/^:|->/, '')) : undefined;

  // -- Names that are bound

  /** A target of `=`, `for`, `with`, `except` or `:=`. */
  private bind(target: Node, scope: Scope, type?: string): void {
    if (target.name === 'VariableName') {
      const name = this.textOf(target);
      this.use(target, 'use');
      if (!scope.lines) return;
      const [start, end] = scope.lines;
      this.code.locals.push({ name, start, end, line: this.lineAt(target.from) });
      this.typed(name, type, scope.lines);
    } else if (/^(?:Tuple|Array|Parenthesized)Expression$/.test(target.name)) {
      for (const child of childrenOf(target)) this.bind(child, scope);
    } else this.walk(target, scope);
  }

  private assign(node: Node, scope: Scope): void {
    const parts = [...childrenOf(node)];
    const last = parts.findLastIndex(({ name }) => name === 'AssignOp');
    const targets = last < 0 ? parts.slice(0, 1) : parts.slice(0, last);
    const annotation = node.getChild('TypeDef');
    const names = targets.filter(({ name }) => !/^(?:TypeDef|AssignOp|,)$/.test(name));
    const value = last < 0 ? undefined : parts[last + 1];
    const type =
      names.length === 1 ? (this.annotated(annotation) ?? this.classOf(value)) : undefined;
    for (const target of names) {
      const { inClass } = scope;
      const attribute = /^(?:self|cls)\.([^.()]+)$/.exec(this.chain(target));
      if (target.name === 'VariableName' && !scope.lines) {
        const path = [...scope.path, this.textOf(target)];
        this.value(path, inClass ? 'field' : 'value', target, node);
        // > What a class body sets is read as `self.name`, and what a module sets by its name.
        if (inClass) this.typed(`self.${path.at(-1)}`, type, inClass.lines);
        else this.typed(path.at(-1)!, type, [1, this.lineAt(this.text.length)]);
      } else if (attribute && inClass) {
        this.walk(target, scope);
        const name = target.getChild('PropertyName')!;
        this.value([...inClass.path, attribute[1]!], 'field', name, node);
        this.typed(`self.${attribute[1]}`, type, inClass.lines);
      } else this.bind(target, scope, type);
    }
    if (annotation) this.walk(annotation, scope);
    for (const part of last < 0 ? [] : parts.slice(last + 1)) this.walk(part, scope);
  }

  private value(path: readonly string[], kind: BlockKind, at: Node, node: Node): void {
    const key = path.join('.');
    if (this.assigned.has(key)) return;
    this.assigned.add(key);
    const { of } = this.code.uses.get(at.from) ?? {};
    this.declare(path, kind, at, node);
    if (of !== undefined) this.use(at, 'definition', of);
  }

  private parameters(list: Node | null, inside: Scope): void {
    let named: Node | undefined;
    let valued = false;
    for (const part of list ? childrenOf(list) : []) {
      if (part.name === ',') [named, valued] = [undefined, false];
      else if (part.name === 'AssignOp') valued = true;
      else if (part.name === 'TypeDef') {
        if (named) this.typed(this.textOf(named), this.annotated(part), inside.lines!);
        this.walk(part, inside);
      } else if (part.name === 'VariableName' && !valued) this.bind((named = part), inside);
      else this.walk(part, inside);
    }
  }

  // -- Declarations

  private define(node: Node, scope: Scope, outer: Node): void {
    const at = node.getChild('VariableName');
    if (!at) return this.children(node, scope);
    const name = this.textOf(at);
    const path = [...scope.path, name];
    const body = node.getChild('Body') ?? undefined;
    if (node.name === 'ClassDefinition') {
      this.declare(path, 'class', at, outer, body);
      const bases = node.getChild('ArgList');
      if (bases) {
        const own = this.code.blocks.at(-1)!;
        for (const child of childrenOf(bases))
          if (child.nextSibling?.name !== 'AssignOp' && child.prevSibling?.name !== 'AssignOp')
            own.bases.push(...[this.chain(child)].filter(Boolean));
        this.walk(bases, scope);
      }
      const inClass = { path, lines: this.rangeOf(node) };
      if (body) this.children(body, { path, inClass });
      return;
    }
    // > Other signatures of a function that follows are no declaration of their own.
    const overload = outer.getChildren('Decorator').some((d) => /overload\b/.test(this.textOf(d)));
    const kind = /^test(?:_|$)/.test(name) ? 'test' : 'function';
    const own = path.join('.');
    if (overload) {
      this.overloads.set(own, (this.overloads.get(own) ?? 0) + 1);
      this.use(at, 'definition');
    } else this.declare(path, kind, at, outer, body);
    if (scope.lines) {
      const [start, end] = scope.lines;
      this.code.locals.push({ name, start, end, line: this.lineAt(at.from) });
    }
    const inside = { ...scope, path, lines: this.rangeOf(node) };
    this.parameters(node.getChild('ParamList'), inside);
    for (const type of node.getChildren('TypeDef')) this.walk(type, scope);
    if (body) this.children(body, inside);
  }

  private imports(node: Node): void {
    const groups: Node[][] = [[]];
    let module = '';
    let after = node.firstChild?.name === 'import';
    const line = this.lineAt(node.from);
    for (const part of childrenOf(node)) {
      if (part.name === 'VariableName') this.use(part, 'import');
      if (part.name === 'import') after = true;
      else if (!after && part.name !== 'from') module += this.textOf(part).trim();
      else if (part.name === ',') groups.push([]);
      else if (after && !/^[()]$/.test(part.name)) groups.at(-1)!.push(part);
    }
    const from = node.firstChild?.name === 'from';
    for (const group of groups) {
      const as = group.findIndex(({ name }) => name === 'as');
      const name = (as < 0 ? group : group.slice(0, as)).map(this.textOf).join('');
      if (!name) continue;
      const local = as < 0 ? name : this.textOf(group[as + 1] ?? group[0]!);
      const entry = from ? { local, name, module } : { local, name: '*', module: name };
      this.code.imports.push({ ...entry, line, exported: true });
      // > `import a.b` makes `a` known too.
      const top = name.split('.')[0]!;
      if (!from && as < 0 && top !== name)
        this.code.imports.push({ local: top, name: '*', module: top, line, exported: true });
    }
  }

  // -- The walk

  children(node: Node, scope: Scope): void {
    for (const child of childrenOf(node)) this.walk(child, scope);
  }

  private walk(node: Node, scope: Scope): void {
    switch (node.name) {
      case 'Comment':
        this.code.comments.push([node.from, node.to]);
        return;
      case 'ImportStatement':
        return this.imports(node);
      case 'DecoratedStatement': {
        for (const each of node.getChildren('Decorator')) this.walk(each, scope);
        const inner = node.getChild('FunctionDefinition') ?? node.getChild('ClassDefinition');
        if (inner) this.define(inner, scope, node);
        return;
      }
      case 'FunctionDefinition':
      case 'ClassDefinition':
        return this.define(node, scope, node);
      case 'TypeDefinition': {
        const [at, ...rest] = node.getChildren('VariableName');
        if (at) this.declare([...scope.path, this.textOf(at)], 'type', at, node);
        for (const each of rest) this.walk(each, scope);
        return;
      }
      case 'AssignStatement':
        return this.assign(node, scope);
      case 'WithStatement':
      case 'TryStatement':
        for (const child of childrenOf(node)) {
          const type = node.name === 'WithStatement' ? child.prevSibling?.prevSibling : undefined;
          if (child.prevSibling?.name === 'as') this.bind(child, scope, this.classOf(type));
          else this.walk(child, scope);
        }
        return;
      case 'ForStatement':
      case 'ArrayComprehensionExpression':
      case 'ComprehensionExpression':
      case 'SetComprehensionExpression':
      case 'DictionaryComprehensionExpression': {
        const own = node.name !== 'ForStatement';
        const inside = own ? { ...scope, lines: this.rangeOf(node) } : scope;
        let target = false;
        for (const child of childrenOf(node)) {
          if (child.name === 'for') target = true;
          else if (child.name === 'in') target = false;
          else if (target && child.name !== ',') this.bind(child, inside);
          else this.walk(child, inside);
        }
        return;
      }
      case 'LambdaExpression': {
        const inside = { ...scope, lines: this.rangeOf(node) };
        this.parameters(node.getChild('ParamList'), inside);
        for (const child of childrenOf(node))
          if (child.name !== 'ParamList') this.walk(child, inside);
        return;
      }
      case 'NamedExpression': {
        const [name, , value] = [...childrenOf(node)];
        if (name) this.bind(name, scope, this.classOf(value));
        if (value) this.walk(value, scope);
        return;
      }
      case 'ArgList':
        for (const child of childrenOf(node)) {
          const key = child.prevSibling?.name === 'AssignOp' && child.prevSibling.prevSibling;
          if (child.name === 'VariableName' && child.nextSibling?.name === 'AssignOp')
            this.use(child, 'key');
          else this.walk(child, scope);
          // > `Job(run=run)` mostly keeps it as `job.run`.
          const use =
            key && this.textOf(key) === this.textOf(child) && this.code.uses.get(child.from);
          if (use) use.held = true;
        }
        return;
      case 'MemberExpression': {
        this.children(node, scope);
        const name = node.getChild('PropertyName');
        if (name) this.use(name, isCalled(node) ? 'call' : 'use', this.chain(node.firstChild));
        return;
      }
      case 'VariableName':
        return this.use(node, isCalled(node) ? 'call' : 'use');
      default:
        this.children(node, scope);
    }
  }
}

const isCalled = (node: Node) =>
  node.parent?.name === 'CallExpression' && node.parent.firstChild?.from === node.from
    ? node.parent.firstChild.to === node.to
    : node.parent?.name === 'Decorator';
