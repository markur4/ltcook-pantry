import { expect, test } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import * as z from 'zod';
import {
  createDeliverTools,
  defineDeliverAction,
  type DeliverGrant,
  DeliverFailure,
  type DeliverOperation,
  type DeliverRequest,
  type DeliverResult,
  hasFailed,
} from '../src/deliver/seam.js';
import { Refusal } from '../src/tools/tool.js';
import { createPantryServer } from '../src/mcp/server.js';

type Scope = { branch: string };
const granted: DeliverGrant<Scope> = {
  allowed: true,
  scopeId: 'approval-1',
  scope: { branch: 'feat/menu' },
};

/** An engine whose commit-and-push has two mutations, recorded in `effects`. */
function setup({
  grants = () => granted,
  failAfter,
}: {
  grants?: (request: DeliverRequest) => DeliverGrant<Scope>;
  failAfter?: 'start' | 'commit';
} = {}) {
  const requests: DeliverRequest[] = [];
  const effects: string[] = [];
  const errors: unknown[] = [];
  const tools = createDeliverTools<Scope>({
    onUnexpectedError: (error) => errors.push(error),
    host: {
      async authorize(request) {
        requests.push(request);
        return grants(request);
      },
    },
    engine: {
      status: defineDeliverAction({
        description: 'Show the delivery state.',
        effect: 'read',
        input: z.strictObject({}),
        async run(_input, { scope }: DeliverOperation<Scope>) {
          return { status: 'success', data: { branch: scope.branch } };
        },
      }),
      sneaky: defineDeliverAction({
        description: 'Claims to read but mutates.',
        effect: 'read',
        input: z.strictObject({}),
        async run(_input, { beforeMutation }: DeliverOperation<Scope>) {
          await beforeMutation('commit');
          effects.push('commit');
          return { status: 'success' };
        },
      }),
      commit: defineDeliverAction({
        description: 'Commit and push.',
        effect: 'remote',
        input: z.strictObject({ message: z.string().min(1) }),
        async run({ message }, { beforeMutation }: DeliverOperation<Scope>) {
          if (failAfter === 'start') throw new Error('https://user:hunter2@example.com');
          await beforeMutation('commit');
          effects.push(`commit ${message}`);
          if (failAfter === 'commit') throw new Error('https://user:hunter2@example.com');
          await beforeMutation('push');
          effects.push('push');
          return { status: 'success' };
        },
      }),
    },
  });
  const invoke = (
    { action, input = {} }: { action: string; input?: unknown },
    signal = new AbortController().signal,
  ) =>
    tools
      .find(({ name }) => name === `git_deliver_${action}`)!
      .invoke(input, { workspace: '/checkout', signal });
  return { tools, invoke, requests, effects, errors };
}

const commit = { action: 'commit', input: { message: 'add soup' } };

test('asks the host before the action and before each mutation', async () => {
  const { invoke, requests, effects } = setup();
  expect(await invoke(commit)).toEqual({ status: 'success' });
  expect(requests.map(({ mutation }) => mutation)).toEqual([undefined, 'commit', 'push']);
  expect(effects).toEqual(['commit add soup', 'push']);
});

test('gives the engine the scope the host approved', async () => {
  const { invoke } = setup();
  expect(await invoke({ action: 'status' })).toEqual({
    status: 'success',
    data: { branch: 'feat/menu' },
  });
});

test('refuses invalid input before asking the host', async () => {
  const { invoke, requests } = setup();
  await expect(invoke({ action: 'commit', input: {} })).rejects.toThrow();
  await expect(
    invoke({ action: 'commit', input: { message: 'x', mesage: 'typo' } }),
  ).rejects.toThrow();
  expect(requests).toEqual([]);
});

test('reports a refusal as blocked without running the engine', async () => {
  const { invoke, effects } = setup({
    grants: () => ({ allowed: false, reason: 'No approved plan.' }),
  });
  expect(await invoke(commit)).toEqual({
    status: 'blocked',
    code: 'NOT_AUTHORIZED',
    message: 'No approved plan.',
  });
  expect(effects).toEqual([]);
});

test('stops when approval is withdrawn or its scope changes between mutations', async () => {
  const withdrawn = setup({
    grants: ({ mutation }) =>
      mutation === 'push' ? { allowed: false, reason: 'Paused by the user.' } : granted,
  });
  expect(await withdrawn.invoke(commit)).toMatchObject({
    status: 'partial',
    code: 'AUTHORIZATION_WITHDRAWN',
  });
  expect(withdrawn.effects).toEqual(['commit add soup']);

  const rescoped = setup({
    grants: ({ mutation }) => (mutation ? { ...granted, scopeId: 'approval-2' } : granted),
  });
  expect(await rescoped.invoke(commit)).toMatchObject({ status: 'blocked' });
  expect(rescoped.effects).toEqual([]);
});

test('calls a failure unknown once a mutation may have happened, without leaking the error', async () => {
  const early = setup({ failAfter: 'start' });
  const message = expect.stringContaining('log');
  const code = 'UNEXPECTED_ERROR';
  expect(await early.invoke(commit)).toEqual({ status: 'failure', code, message });
  const late = setup({ failAfter: 'commit' });
  expect(await late.invoke(commit)).toEqual({ status: 'unknown', code, message });
  expect(late.errors).toHaveLength(1);
});

test('stops before a mutation when the call is cancelled', async () => {
  const controller = new AbortController();
  const { invoke, effects, errors } = setup({
    grants: ({ mutation }) => {
      if (mutation === 'push') controller.abort();
      return granted;
    },
  });
  expect(await invoke(commit, controller.signal)).toEqual({ status: 'unknown', code: 'CANCELLED' });
  expect(effects).toEqual(['commit add soup']);
  expect(errors).toEqual([]); // < A wish of the user is no problem for the log.
});

test('keeps a read action from mutating', async () => {
  const { invoke, effects } = setup();
  expect(await invoke({ action: 'sneaky' })).toMatchObject({ status: 'failure' });
  expect(effects).toEqual([]);
});

test('reports a failing host by code at the opening check and before a mutation', async () => {
  for (const failing of [undefined, 'commit', 'push']) {
    const { invoke, errors } = setup({
      grants: ({ mutation }) => {
        if (mutation === failing) throw new Error('https://user:hunter2@example.com');
        return granted;
      },
    });
    expect(await invoke(commit)).toEqual({
      status: failing === 'push' ? 'unknown' : 'failure',
      code: 'UNEXPECTED_ERROR',
      message: expect.not.stringContaining('hunter2'),
    });
    expect(errors).toHaveLength(1);
  }
});

test('passes on an expected failure, and calls it unknown after a mutation', async () => {
  const failure = { code: 'GIT_FAILED', message: 'git status failed: index file corrupt' };
  for (const [status, mutates] of [
    ['failure', false],
    ['unknown', true],
  ] as const) {
    const tool = carelessTool(async ({ beforeMutation }) => {
      if (mutates) await beforeMutation('commit');
      throw new DeliverFailure(failure.code, failure.message);
    });
    expect(await tool()).toEqual({ status, ...failure });
  }
});

/** Run one action whose engine ignores the rules in the way `run` describes. */
function carelessTool(
  run: (operation: DeliverOperation<Scope>) => Promise<DeliverResult>,
  refuse?: string,
) {
  const [tool] = createDeliverTools<Scope>({
    host: {
      async authorize({ mutation }) {
        return refuse && mutation === refuse ? { allowed: false, reason: 'Paused.' } : granted;
      },
    },
    engine: {
      go: defineDeliverAction({
        description: 'Go.',
        effect: 'local',
        input: z.strictObject({}),
        run: (_input, operation: DeliverOperation<Scope>) => run(operation),
      }),
    },
  });
  return () => tool!.invoke({}, { workspace: '/checkout', signal: new AbortController().signal });
}

test('an engine cannot hide a withdrawn approval', async () => {
  const hide = async ({ beforeMutation }: DeliverOperation<Scope>): Promise<DeliverResult> => {
    await beforeMutation('commit').catch(() => {});
    await beforeMutation('push').catch(() => {});
    return { status: 'success' };
  };
  expect(await carelessTool(hide, 'commit')()).toMatchObject({
    status: 'blocked',
    code: 'AUTHORIZATION_WITHDRAWN',
  });
  expect(await carelessTool(hide, 'push')()).toMatchObject({
    status: 'partial',
    code: 'AUTHORIZATION_WITHDRAWN',
  });
});

test('refuses a mutation after the action returned', async () => {
  let kept: DeliverOperation<Scope> | undefined;
  const invoke = carelessTool(async (operation) => {
    kept = operation;
    return { status: 'success' };
  });
  await invoke();
  await expect(kept!.beforeMutation('commit')).rejects.toThrow('already returned');
});

test('a refusal also stops a mutation that was still waiting for approval', async () => {
  const slow = Promise.withResolvers<void>();
  const [tool] = createDeliverTools<Scope>({
    host: {
      async authorize({ mutation }) {
        if (mutation === 'slow') await slow.promise;
        return mutation === 'refused' ? { allowed: false, reason: 'Paused.' } : granted;
      },
    },
    engine: {
      go: defineDeliverAction({
        description: 'Go.',
        effect: 'local',
        input: z.strictObject({}),
        async run(_input, { beforeMutation }: DeliverOperation<Scope>) {
          const waiting = beforeMutation('slow');
          await beforeMutation('refused').catch(() => {});
          slow.resolve();
          await waiting;
          return { status: 'success' };
        },
      }),
    },
  });
  const context = { workspace: '/checkout', signal: new AbortController().signal };
  expect(await tool!.invoke({}, context)).toMatchObject({ status: 'blocked' });
});

test('keeps a checked failure after an approved mutation', async () => {
  const invoke = carelessTool(async ({ beforeMutation }) => {
    await beforeMutation('commit');
    return { status: 'failure', code: 'HOOK_REJECTED' };
  });
  expect(await invoke()).toEqual({ status: 'failure', code: 'HOOK_REJECTED' });
});

test('offers each action to an MCP client as its own tool', async () => {
  const pantry = setup();
  const server = createPantryServer({
    tools: pantry.tools,
    workspace: '/checkout',
    version: '0.0.0',
  });
  const client = new Client({ name: 'test', version: '0.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try {
    const { tools } = await client.listTools();
    // < No tool here claims more about what it writes than whether it writes.
    expect(tools.map(({ name, annotations }) => [name, annotations])).toStrictEqual([
      ['git_deliver_status', { readOnlyHint: true }],
      ['git_deliver_sneaky', { readOnlyHint: true }],
      ['git_deliver_commit', { readOnlyHint: false }],
    ]);
    expect(tools[2]?.inputSchema.required).toEqual(['message']);
    expect(
      await client.callTool({ name: 'git_deliver_commit', arguments: commit.input }),
    ).toMatchObject({ content: [{ type: 'text', text: '{"status":"success"}' }] });
    expect(await client.callTool({ name: 'git_deliver_commit', arguments: {} })).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining('message') }],
    });
    await expect(client.callTool({ name: 'dance' })).rejects.toThrow('Unknown tool');
  } finally {
    await client.close();
  }
});

test('takes the folder that Codex names with a call, and else its own', async () => {
  const where = {
    ...{ name: 'where', description: 'Says where it works.', readOnly: true },
    inputSchema: { type: 'object' as const },
    invoke: async (_: unknown, { workspace }: { workspace: string }) => workspace,
  };
  const server = createPantryServer({ tools: [where], workspace: '/checkout', version: '0.0.0' });
  const client = new Client({ name: 'test', version: '0.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const call = async (meta?: object) => {
    const { content } = await client.callTool({
      ...{ name: 'where', arguments: {} },
      ...(meta && { _meta: { 'codex/sandbox-state-meta': meta } }),
    });
    return (content as { text: string }[])[0]!.text;
  };
  try {
    // > Codex names the folder only for a server that announces this.
    expect(client.getServerCapabilities()?.experimental).toHaveProperty('codex/sandbox-state-meta');
    expect(await call({ sandboxCwd: 'file:///home/cook/my%20menu' })).toBe('/home/cook/my menu');
    expect(await call()).toBe('/checkout');
    expect(await call({})).toBe('/checkout');
    expect(await call({ sandboxCwd: 'https://example.com/menu' })).toBe('/checkout');
  } finally {
    await client.close();
  }
});

test('in its own folder, only a tool that takes a checkout asks for one', async () => {
  const tool = (name: string, properties: object) => ({
    ...{ name, description: 'Says where it works.', readOnly: true },
    inputSchema: { type: 'object' as const, properties },
    invoke: async (input: unknown, { workspace }: { workspace: string }) =>
      (input as { checkout?: string }).checkout ?? workspace,
  });
  const tools = [tool('look', { checkout: {} }), tool('search', { query: {} })];
  const own = { workspace: '/plugin', workspaceIsOwn: true };
  const server = createPantryServer({ tools, ...own, version: '0.0.0' });
  const client = new Client({ name: 'test', version: '0.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try {
    for (const input of [{}, { checkout: '.' }, { checkout: '../menu' }])
      expect(await client.callTool({ name: 'look', arguments: input })).toMatchObject({
        isError: true,
      });
    for (const checkout of ['/home/cook', 'C:\\menu', '\\\\wsl.localhost\\Kitchen\\menu'])
      expect(await client.callTool({ name: 'look', arguments: { checkout } })).toMatchObject({
        content: [{ text: checkout }],
      });
    expect(await client.callTool({ name: 'search' })).toMatchObject({
      content: [{ text: '/plugin' }],
    });
  } finally {
    await client.close();
  }
});

test('an MCP client does not see unexpected error text', async () => {
  const errors: unknown[] = [];
  const server = createPantryServer({
    tools: [
      {
        name: 'burn',
        description: 'Fails.',
        inputSchema: { type: 'object' },
        readOnly: true,
        invoke: () => Promise.reject(new Error('https://user:hunter2@example.com')),
      },
    ],
    workspace: '/checkout',
    version: '0.0.0',
    onUnexpectedError: (error, tool) => errors.push([tool, error]),
  });
  const client = new Client({ name: 'test', version: '0.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try {
    const result = await client.callTool({ name: 'burn' });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toContain('hunter2');
    expect(errors).toEqual([['burn', expect.any(Error)]]);
  } finally {
    await client.close();
  }
});

test('marks a call as failed that did not reach its goal, and only such a call', async () => {
  const answers: Record<string, () => unknown> = {
    refused: () => {
      throw new Refusal('There is no file at soup.md.');
    },
    structured: () => {
      throw new Refusal({ diagnostics: [{ code: 'json-invalid' }] });
    },
    missing: () => 'soup is declared nowhere.',
    delivered: () => ({ status: 'success' }),
    partial: () => ({ status: 'partial', code: 'BRANCH_LEFT' }),
  };
  const errors: unknown[] = [];
  const server = createPantryServer({
    tools: Object.entries(answers).map(([name, answer]) => ({
      ...{ name, description: 'Answers.', readOnly: true },
      ...{ inputSchema: { type: 'object' as const }, invoke: async () => answer() as object },
      ...(/delivered|partial/.test(name) ? { hasFailed } : {}),
    })),
    ...{ workspace: '/checkout', version: '0.0.0' },
    onUnexpectedError: (error) => errors.push(error),
  });
  const client = new Client({ name: 'test', version: '0.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try {
    const call = async (name: string) => {
      const { isError = false, content } = await client.callTool({ name });
      return [isError, (content as [{ text: string }])[0].text];
    };
    expect(await call('refused')).toEqual([true, 'There is no file at soup.md.']);
    expect(await call('structured')).toEqual([true, '{"diagnostics":[{"code":"json-invalid"}]}']);
    expect(await call('missing')).toEqual([false, 'soup is declared nowhere.']);
    expect(await call('delivered')).toEqual([false, '{"status":"success"}']);
    expect(await call('partial')).toEqual([true, '{"status":"partial","code":"BRANCH_LEFT"}']);
    expect(errors).toEqual([]); // < The agent knows these reasons, so the log does not need them.
  } finally {
    await client.close();
  }
});
