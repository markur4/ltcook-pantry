import { expect, test } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import * as z from 'zod';
import {
  createDeliverTool,
  defineDeliverAction,
  type DeliverGrant,
  type DeliverOperation,
  type DeliverRequest,
} from '../src/deliver/seam.js';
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
  const tool = createDeliverTool<Scope>({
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
  const invoke = (input: unknown, signal = new AbortController().signal) =>
    tool.invoke(input, { workspace: '/checkout', signal });
  return { tool, invoke, requests, effects, errors };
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
  await expect(invoke({ action: 'launch' })).rejects.toThrow();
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
  expect(await early.invoke(commit)).toEqual({ status: 'failure', code: 'ENGINE_ERROR' });
  const late = setup({ failAfter: 'commit' });
  expect(await late.invoke(commit)).toEqual({ status: 'unknown', code: 'ENGINE_ERROR' });
  expect(late.errors).toHaveLength(1);
});

test('stops before a mutation when the call is cancelled', async () => {
  const controller = new AbortController();
  const { invoke, effects } = setup({
    grants: ({ mutation }) => {
      if (mutation === 'push') controller.abort();
      return granted;
    },
  });
  expect(await invoke(commit, controller.signal)).toEqual({ status: 'unknown', code: 'CANCELLED' });
  expect(effects).toEqual(['commit add soup']);
});

test('keeps a read action from mutating', async () => {
  const { invoke, effects } = setup();
  expect(await invoke({ action: 'sneaky' })).toMatchObject({ status: 'failure' });
  expect(effects).toEqual([]);
});

test('works through a real MCP client', async () => {
  const { tool } = setup();
  const server = createPantryServer({ tools: [tool], workspace: '/checkout', version: '0.0.0' });
  const client = new Client({ name: 'test', version: '0.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  try {
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).toEqual(['deliver']);
    expect(tools[0]?.annotations?.readOnlyHint).toBe(false);
    expect(await client.callTool({ name: 'deliver', arguments: commit })).toMatchObject({
      content: [{ type: 'text', text: '{"status":"success"}' }],
    });
    expect(
      await client.callTool({ name: 'deliver', arguments: { action: 'launch' } }),
    ).toMatchObject({ isError: true });
  } finally {
    await client.close();
  }
});
