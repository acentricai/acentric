// What a bundle says to the engine: what it is, and what a call of one of its functions
// comes to.

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { BUNDLE_ENTRY, BUNDLE_PROTOCOL } from '@acentric/protocol/bundle';
import type { BundleContext, BundleEntry, BundleHost } from '@acentric/protocol/bundle';
import { agentDefinitionSchema, makeId } from '@acentric/protocol';

import { Agent, InvalidAgent, tool } from '../src/index.ts';
import type { AnyAgent, Context, StandardSchemaV1 } from '../src/index.ts';

const entryOf = (agent: AnyAgent): BundleEntry =>
  (agent as unknown as { [key: symbol]: BundleEntry })[Symbol.for(BUNDLE_ENTRY)] as BundleEntry;

const source = (fill: number) => ({
  now: 1_795_305_600_000,
  random: new Uint8Array(10).fill(fill),
});
const context: BundleContext = {
  agent: makeId('agent', source(1)),
  agentName: 'support',
  actor: makeId('actor', source(2)),
  actorName: null,
  externalId: 'telegram:4411',
  configuration: { region: 'eu', unit: 'hours' },
  provider: 'anthropic',
  modelId: 'claude-opus-5-5',
  reasoning: 'medium',
  machine: null,
};
const host = (secrets: { [name: string]: string } = {}): BundleHost => ({
  secret: async (name) => secrets[name],
  file: () => Promise.reject(new Error('The actor has no machine')),
});

const Configuration = z.object({
  region: z.string(),
  unit: z.enum(['hours', 'days']).default('hours'),
});

const seen: Context<z.infer<typeof Configuration>>[] = [];
const support = new Agent({
  providers: ['anthropic'],
  instructions: 'You answer questions about orders.',
  configuration: Configuration,
  tools: [
    tool({
      name: 'lookup_order',
      description: 'Finds an order by its number.',
      parameters: z.object({ id: z.number().int(), lines: z.number().default(10) }),
      retrySafe: true,
      execute: async ({ id, lines }, { secrets }) =>
        `Order ${String(id)}, ${String(lines)} lines, with ${await secrets.get('ORDERS_API_KEY')}`,
    }),
    {
      name: 'whoami',
      description: 'Says who the actor is.',
      parameters: z.object({}),
      execute: (_args, given) => {
        seen.push(given);
        return [{ type: 'text', text: `${given.agentName} in ${given.configuration.region}` }];
      },
    },
    {
      name: 'broken',
      description: 'Fails.',
      parameters: z.object({}),
      execute: () => {
        throw new RangeError('The order is out of range');
      },
    },
    {
      name: 'show_again',
      description: 'Gives back an image the conversation has, by its name.',
      parameters: z.object({ digest: z.string() }),
      execute: ({ digest }) => [
        { type: 'image', source: { type: 'blob', digest, mediaType: 'image/png', size: 300 } },
      ],
    },
    {
      name: 'not_content',
      description: 'Returns what is not content.',
      parameters: z.object({}),
      execute: () => ({ rows: 3 }) as unknown as string,
    },
  ],
  inputs: {
    message: { schema: z.object({ text: z.string() }), handler: ({ text }) => text },
    'github.push': {
      schema: z.object({ ref: z.string(), commits: z.number() }),
      handler: (push, { configuration }) => [
        { type: 'text', text: `${String(push.commits)} commits to ${push.ref}` },
        { type: 'text', text: `for ${configuration.region}` },
      ],
    },
  },
  webSearch: { allowedDomains: ['example.com'] },
  secrets: ['ORDERS_API_KEY'],
});
const entry = entryOf(support);

describe('what a bundle says it is', () => {
  it('is everything of its definition that is data', () => {
    const definition = entry.describe();
    expect(definition).toMatchObject({
      providers: ['anthropic'],
      instructions: 'You answer questions about orders.',
      providerOptions: { webSearch: { allowedDomains: ['example.com'] } },
      secrets: ['ORDERS_API_KEY'],
    });
    expect(definition.features).toBeUndefined();
    expect(definition.tools.map((one) => [one.name, one.retrySafe])).toEqual([
      ['lookup_order', true],
      ['whoami', false],
      ['broken', false],
      ['show_again', false],
      ['not_content', false],
    ]);
    expect(definition.tools[0]?.parameters).toMatchObject({
      type: 'object',
      properties: { id: { type: 'integer' }, lines: { type: 'number', default: 10 } },
      required: ['id'],
    });
    expect(definition.inputs.map((one) => one.type)).toEqual(['message', 'github.push']);
    expect(definition.inputs[0]?.schema).toMatchObject({ type: 'object', required: ['text'] });
    expect(definition.configuration?.schema).toMatchObject({
      type: 'object',
      required: ['region'],
    });
    // It is what the engine's own schema of a definition takes.
    expect(agentDefinitionSchema.parse(definition)).toEqual(definition);
  });

  it('speaks the protocol of the framework it was built with', () => {
    expect(entry.protocol).toBe(BUNDLE_PROTOCOL);
  });

  it('is little for the smallest agent', () => {
    const smallest = new Agent({ providers: ['openai'], instructions: 'You review changes.' });
    expect(entryOf(smallest).describe()).toEqual({
      providers: ['openai'],
      instructions: 'You review changes.',
      configuration: null,
      tools: [],
      inputs: [],
    });
  });

  it('describes multiple providers and per-provider overrides', () => {
    const multi = new Agent({
      providers: {
        anthropic: {
          webSearch: { allowedDomains: ['docs.example.com'] },
          compactionSettings: { 'claude-opus-5-5': { threshold: 200_000 } },
        },
        claude: {
          webSearch: true,
          compactionSettings: { 'claude-opus-5-5': { threshold: 150_000 } },
        },
        fireworks: {
          webSearch: false,
        },
        openai: {},
      },
      instructions: 'You work across providers.',
      webSearch: true,
    });
    const definition = entryOf(multi).describe();
    expect(definition).toEqual({
      providers: ['anthropic', 'claude', 'fireworks', 'openai'],
      instructions: 'You work across providers.',
      configuration: null,
      tools: [],
      inputs: [],
      providerOptions: { webSearch: true },
      providerConfigs: {
        anthropic: {
          options: { webSearch: { allowedDomains: ['docs.example.com'] } },
          compactionSettings: { 'claude-opus-5-5': { threshold: 200_000 } },
        },
        claude: {
          options: { webSearch: true },
          compactionSettings: { 'claude-opus-5-5': { threshold: 150_000 } },
        },
        fireworks: {
          options: { webSearch: false },
        },
      },
      features: ['compaction-settings'],
    });
    expect(agentDefinitionSchema.parse(definition)).toEqual(definition);
  });

  it('names what it uses that an engine may not have', () => {
    const uses = new Agent({
      providers: ['anthropic'],
      machine: true,
      instructions: '',
      tools: [
        {
          name: 'in_scripts',
          description: 'For the model’s scripts.',
          parameters: z.object({}),
          codemode: true,
          execute: () => '',
        },
      ],
      mcps: { docs: { url: 'https://example.com/mcp' } },
      subagents: [{ id: 'explorer', description: 'Reads a codebase.' }],
      schedule: { handler: ({ note }) => note },
      compactionSettings: { 'claude-opus-5-5': { threshold: 800_000 } },
    });
    const definition = entryOf(uses).describe();
    expect(definition.features).toEqual([
      'machine',
      'mcps',
      'subagents',
      'schedule',
      'compaction-settings',
      'codemode',
    ]);
    // A tool of the model's scripts is said to be one: the model is not offered it.
    expect(definition.tools).toEqual([
      {
        name: 'in_scripts',
        description: 'For the model’s scripts.',
        parameters: expect.objectContaining({ type: 'object' }) as object,
        retrySafe: false,
        codemode: true,
      },
    ]);
  });

  it('refuses what is not an agent, and says what is wrong with it', () => {
    const noJsonSchema: StandardSchemaV1 = {
      '~standard': { version: 1, vendor: 'mine', validate: (value) => ({ value }) },
    };
    const withTools = (...tools: unknown[]) =>
      new Agent({ providers: ['openai'], instructions: '', tools: tools as never });
    const one = (more: object) => ({
      name: 'a_tool',
      description: 'Does it.',
      parameters: z.object({}),
      execute: () => '',
      ...more,
    });
    const refused: [AnyAgent, RegExp][] = [
      [withTools(one({}), one({})), /Two tools are named a_tool/],
      [withTools(one({ name: 'bash' })), /one of the engine's own tools/],
      [withTools(one({ name: 'two words' })), /a tool's name is 1 to 64 letters/],
      [withTools(one({ description: '' })), /has no description/],
      [withTools(one({ execute: 'later' })), /has no execute function/],
      [withTools(one({ parameters: {} })), /is not a schema/],
      [withTools(one({ parameters: noJsonSchema })), /cannot give its JSON Schema/],
      [withTools(one({ parameters: z.string() })), /are an object/],
      [withTools(one({ retrySafe: 'yes' })), /retrySafe of the tool a_tool is true or false/],
      [new Agent({ providers: [] as never, instructions: '' }), /has no providers/],
      [
        new Agent({ providers: [''] as never, instructions: '' }),
        /providers\[0\] is a provider ID/,
      ],
      [
        new Agent({ providers: ['openai', 'openai'], instructions: '' }),
        /The provider openai is listed twice/,
      ],
      [new Agent({ providers: {} as never, instructions: '' }), /has no providers/],
      [
        new Agent({ providers: { openai: { extra: 1 } } as never, instructions: '' }),
        /providers\.openai has extra/,
      ],
      [new Agent({ providers: ['openai'], instructions: 5 as never }), /instructions are not text/],
      [
        new Agent({ providers: ['openai'], instructions: '', secrets: ['two words'] }),
        /A secret is named/,
      ],
      [
        new Agent({
          providers: ['openai'],
          instructions: '',
          inputs: { 'two words': { schema: z.string(), handler: (text: string) => text } },
        }),
        /An input has the type/,
      ],
    ];
    for (const [agent, why] of refused) {
      expect(() => entryOf(agent).describe(), String(why)).toThrow(InvalidAgent);
      expect(() => entryOf(agent).describe(), String(why)).toThrow(why);
    }
  });
});

describe('a call of a tool', () => {
  it('checks the arguments, fills in what they default, and gives what the tool returns', async () => {
    const outcome = await entry.call(
      'tools.lookup_order.execute',
      { id: 4411 },
      context,
      host({ ORDERS_API_KEY: 'k' }),
    );
    expect(outcome).toEqual({ ok: true, value: 'Order 4411, 10 lines, with k' });
  });

  it('runs a tool of the model’s scripts as it runs any other, and says in what the agent is that it is one', async () => {
    const scripted = entryOf(
      new Agent({
        providers: ['openai'],
        instructions: '',
        tools: [
          {
            name: 'shout',
            description: 'Says a text loudly.',
            parameters: z.object({ text: z.string() }),
            codemode: true,
            retrySafe: true,
            execute: ({ text }) => `${text.toUpperCase()}!`,
          },
          {
            name: 'whisper',
            description: 'Says a text quietly.',
            parameters: z.object({ text: z.string() }),
            execute: ({ text }) => text.toLowerCase(),
          },
        ],
      }),
    );
    expect(scripted.describe().tools).toMatchObject([
      { name: 'shout', retrySafe: true, codemode: true },
      { name: 'whisper', retrySafe: false },
    ]);
    expect(scripted.describe().tools[1]).not.toHaveProperty('codemode');
    expect(await scripted.call('tools.shout.execute', { text: 'hello' }, context, host())).toEqual({
      ok: true,
      value: 'HELLO!',
    });
    expect(
      await scripted.call('tools.shout.execute', { text: 5 } as never, context, host()),
    ).toMatchObject({ ok: false, kind: 'invalid' });
  });

  it('does not run the tool on arguments its schema refuses, and says what is wrong with them', async () => {
    const outcome = await entry.call('tools.lookup_order.execute', { id: 'many' }, context, host());
    expect(outcome).toMatchObject({ ok: false, kind: 'invalid' });
    expect(outcome).toHaveProperty('issues.0.path', ['id']);
  });

  it('gives the tool the actor it runs for, with its configuration as it was stored', async () => {
    seen.length = 0;
    const outcome = await entry.call('tools.whoami.execute', {}, context, host());
    expect(outcome).toEqual({ ok: true, value: [{ type: 'text', text: 'support in eu' }] });
    expect(seen[0]).toMatchObject({
      agent: context.agent,
      agentName: 'support',
      actor: context.actor,
      actorName: null,
      externalId: 'telegram:4411',
      configuration: { region: 'eu', unit: 'hours' },
      provider: 'anthropic',
      modelId: 'claude-opus-5-5',
      reasoning: 'medium',
      machine: null,
    });
  });

  it('says what the tool threw', async () => {
    expect(await entry.call('tools.broken.execute', {}, context, host())).toEqual({
      ok: false,
      kind: 'error',
      error: { name: 'RangeError', message: 'The order is out of range' },
    });
  });

  it('fails for a secret that is not set, by a name the code can tell it by', async () => {
    const outcome = await entry.call('tools.lookup_order.execute', { id: 1 }, context, host());
    expect(outcome).toEqual({
      ok: false,
      kind: 'error',
      error: { name: 'SecretNotSet', message: 'The agent has no secret named ORDERS_API_KEY' },
    });
  });

  it('takes content that names a blob: whether the actor has it is the engine’s to say', async () => {
    const digest = 'ab'.repeat(32);
    expect(await entry.call('tools.show_again.execute', { digest }, context, host())).toEqual({
      ok: true,
      value: [
        { type: 'image', source: { type: 'blob', digest, mediaType: 'image/png', size: 300 } },
      ],
    });
  });

  it('fails when the tool returns what is not content, or there is no such tool', async () => {
    expect(await entry.call('tools.not_content.execute', {}, context, host())).toMatchObject({
      ok: false,
      kind: 'error',
      error: { message: expect.stringContaining('returned what is not content') as string },
    });
    expect(await entry.call('tools.gone.execute', {}, context, host())).toMatchObject({
      ok: false,
      kind: 'error',
      error: { message: 'The agent has no tool gone' },
    });
    expect(await entry.call('tools.lookup_order.describe', {}, context, host())).toMatchObject({
      ok: false,
      kind: 'error',
    });
  });
});

describe('a call of an input’s handler', () => {
  it('gives what the input becomes in the conversation', async () => {
    expect(await entry.call('inputs.message.handler', { text: 'Hello.' }, context, host())).toEqual(
      {
        ok: true,
        value: 'Hello.',
      },
    );
  });

  it('finds a type that has dots in it', async () => {
    const outcome = await entry.call(
      'inputs.github.push.handler',
      { ref: 'main', commits: 3 },
      context,
      host(),
    );
    expect(outcome).toEqual({
      ok: true,
      value: [
        { type: 'text', text: '3 commits to main' },
        { type: 'text', text: 'for eu' },
      ],
    });
  });

  it('refuses a payload its schema refuses, and a type the agent has not', async () => {
    expect(await entry.call('inputs.message.handler', { text: 5 }, context, host())).toMatchObject({
      ok: false,
      kind: 'invalid',
      issues: [{ path: ['text'] }],
    });
    expect(await entry.call('inputs.voice.handler', {}, context, host())).toMatchObject({
      ok: false,
      kind: 'error',
      error: { message: 'The agent has no input voice' },
    });
    // Nothing an object has by being one is an input.
    expect(await entry.call('inputs.constructor.handler', {}, context, host())).toMatchObject({
      ok: false,
      kind: 'error',
    });
  });
});

describe('checking a configuration', () => {
  it('gives it as the schema returns it, with what it defaults', async () => {
    expect(await entry.call('configuration.validate', { region: 'eu' }, context, host())).toEqual({
      ok: true,
      value: { region: 'eu', unit: 'hours' },
    });
  });

  it('says what is wrong with one the schema refuses', async () => {
    expect(
      await entry.call('configuration.validate', { unit: 'weeks' }, context, host()),
    ).toMatchObject({
      ok: false,
      kind: 'invalid',
    });
    expect(await entry.call('configuration.validate', null, context, host())).toMatchObject({
      ok: false,
      kind: 'invalid',
    });
  });

  it('takes none for an agent that has none', async () => {
    const smallest = entryOf(new Agent({ providers: ['openai'], instructions: '' }));
    expect(await smallest.call('configuration.validate', null, context, host())).toEqual({
      ok: true,
      value: null,
    });
    expect(
      await smallest.call('configuration.validate', { region: 'eu' }, context, host()),
    ).toMatchObject({
      ok: false,
      kind: 'error',
      error: { message: 'The agent takes no configuration' },
    });
  });

  it('is not mistaken for a refusal when it has a field called issues', async () => {
    const tracker = entryOf(
      new Agent({
        providers: ['openai'],
        instructions: '',
        configuration: z.object({ issues: z.array(z.string()) }),
      }),
    );
    expect(
      await tracker.call('configuration.validate', { issues: ['a', 'b'] }, context, host()),
    ).toEqual({
      ok: true,
      value: { issues: ['a', 'b'] },
    });
  });
});

describe("the machine an agent's code is given", () => {
  const PART = 8 << 20;
  const machine = { id: makeId('machine', source(3)), cwd: '~/work' };
  const on: BundleContext = { ...context, machine };

  /** A host with a machine's files, which keeps every request it was made. */
  const withFiles = (files = new Map<string, Buffer>()) => {
    const asked: { op: string; path: string; from: number; size?: number; bytes?: number }[] = [];
    const answering: BundleHost = {
      secret: async () => undefined,
      file: async (request) => {
        if (request.op === 'read') {
          asked.push({ op: 'read', path: request.path, from: request.from });
          const file = files.get(request.path);
          if (file === undefined) throw new Error(`There is no file ${request.path}`);
          const data = file.subarray(request.from, request.from + PART).toString('base64');
          return { size: file.length, data };
        }
        const part = Buffer.from(request.data, 'base64');
        asked.push({
          op: 'write',
          path: request.path,
          from: request.from,
          size: request.size,
          bytes: part.length,
        });
        const before = request.from === 0 ? Buffer.alloc(0) : (files.get(request.path) as Buffer);
        files.set(request.path, Buffer.concat([before, part]));
        return undefined;
      },
    };
    return { host: answering, files, asked };
  };

  const got: unknown[] = [];
  const keeper = entryOf(
    new Agent({
      providers: ['anthropic'],
      instructions: 'You keep files.',
      machine: true,
      tools: [
        {
          name: 'save',
          description: 'Saves text to a file.',
          parameters: z.object({ path: z.string(), text: z.string() }),
          execute: async ({ path, text }, { machine: its }) => {
            await its.write(path, text);
            return `saved ${path}`;
          },
        },
        {
          name: 'load',
          description: 'Reads a file as text.',
          parameters: z.object({ path: z.string() }),
          execute: async ({ path }, { machine: its }) => its.readText(path),
        },
        {
          name: 'big',
          description: 'Writes a file of this many bytes, and reads it back.',
          parameters: z.object({ bytes: z.number() }),
          execute: async ({ bytes }, { machine: its }) => {
            const data = new Uint8Array(bytes).map((_, i) => i % 251);
            await its.write('big.bin', data);
            const back = await its.read('big.bin');
            return `${String(back.length)} ${String(back.every((byte, i) => byte === i % 251))}`;
          },
        },
        {
          name: 'what',
          description: 'Says what its machine is, as data.',
          parameters: z.object({}),
          execute: (_args, { machine: its }) => {
            got.push(its);
            return JSON.stringify({
              keys: Object.keys(its),
              spread: { ...its },
              json: JSON.parse(JSON.stringify(its)) as unknown,
            });
          },
        },
        {
          name: 'wrong',
          description: 'Asks for what cannot be asked.',
          parameters: z.object({ how: z.string() }),
          execute: async ({ how }, { machine: its }) => {
            if (how === 'path') await its.read(5 as unknown as string);
            if (how === 'empty') await its.write('', 'x');
            if (how === 'data') await its.write('a.txt', 5 as unknown as string);
            return 'asked';
          },
        },
      ],
      inputs: {
        upload: {
          schema: z.object({ name: z.string(), base64: z.string() }),
          handler: async ({ name, base64 }, { machine: its }) => {
            const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
            await its.write(`inbox/${name}`, bytes);
            const size = (await its.read(`inbox/${name}`)).length;
            return `A file is in inbox/${name}: ${String(size)} bytes.`;
          },
        },
      },
    }),
  );
  const run = (name: string, args: object, files: BundleHost, sent = on) =>
    keeper.call(`tools.${name}.execute`, args as never, sent, files);

  it('writes text and reads it back, each small file in one request', async () => {
    const { host: files, asked } = withFiles();
    const text = 'buy bolts — für später ✓';
    expect(await run('save', { path: 'notes/today.txt', text }, files)).toEqual({
      ok: true,
      value: 'saved notes/today.txt',
    });
    expect(await run('load', { path: 'notes/today.txt' }, files)).toEqual({
      ok: true,
      value: text,
    });
    const bytes = Buffer.byteLength(text);
    expect(asked).toEqual([
      { op: 'write', path: 'notes/today.txt', from: 0, size: bytes, bytes },
      { op: 'read', path: 'notes/today.txt', from: 0 },
    ]);
  });

  it('writes and reads nothing as nothing, in one request each', async () => {
    const { host: files, asked, files: kept } = withFiles();
    await run('save', { path: 'empty', text: '' }, files);
    expect(kept.get('empty')?.length).toBe(0);
    expect(await run('load', { path: 'empty' }, files)).toEqual({ ok: true, value: '' });
    expect(asked).toHaveLength(2);
  });

  it('reads text as its bytes are: a mark at its start is kept, and what is no UTF-8 is replaced', async () => {
    const files = new Map([
      ['marked.txt', Buffer.from([0xef, 0xbb, 0xbf, 0x68, 0x69])],
      ['broken.txt', Buffer.from([0x68, 0xff, 0x69])],
    ]);
    const { host: answering } = withFiles(files);
    expect(await run('load', { path: 'marked.txt' }, answering)).toEqual({
      ok: true,
      value: '﻿hi',
    });
    expect(await run('load', { path: 'broken.txt' }, answering)).toEqual({
      ok: true,
      value: 'h�i',
    });
  });

  it('moves bytes in as many parts as it takes, each after the last', async () => {
    const { host: files, asked, files: kept } = withFiles();
    const size = PART + 1000;
    expect(await run('big', { bytes: size }, files)).toEqual({
      ok: true,
      value: `${String(size)} true`,
    });
    expect(asked).toEqual([
      { op: 'write', path: 'big.bin', from: 0, size, bytes: PART },
      { op: 'write', path: 'big.bin', from: PART, size, bytes: 1000 },
      { op: 'read', path: 'big.bin', from: 0 },
      { op: 'read', path: 'big.bin', from: PART },
    ]);
    expect(kept.get('big.bin')?.[PART + 5]).toBe((PART + 5) % 251);

    // A file that ends where a part does is not asked for once more.
    asked.length = 0;
    await run('big', { bytes: PART }, files);
    expect(asked.map((one) => [one.op, one.from])).toEqual([
      ['write', 0],
      ['read', 0],
    ]);
  });

  it('puts what is sent into a file, in an input handler', async () => {
    const { host: files, files: kept } = withFiles();
    const base64 = Buffer.from([137, 80, 78, 71, 0, 255]).toString('base64');
    expect(
      await keeper.call('inputs.upload.handler', { name: 'logo.png', base64 }, on, files),
    ).toEqual({ ok: true, value: 'A file is in inbox/logo.png: 6 bytes.' });
    expect([...(kept.get('inbox/logo.png') as Buffer)]).toEqual([137, 80, 78, 71, 0, 255]);
  });

  it('is told what the engine says is wrong, and what is wrong with what it asked', async () => {
    const { host: files, asked } = withFiles();
    expect(await run('load', { path: 'missing.txt' }, files)).toEqual({
      ok: false,
      kind: 'error',
      error: { name: 'Error', message: 'There is no file missing.txt' },
    });
    asked.length = 0;
    for (const [how, message] of [
      ['path', "A file's path is a string"],
      ['empty', "A file's path is a string"],
      ['data', 'What is written is text or bytes'],
    ] as const) {
      expect(await run('wrong', { how }, files)).toEqual({
        ok: false,
        kind: 'error',
        error: { name: 'TypeError', message },
      });
    }
    // Nothing of those was asked of the engine.
    expect(asked).toEqual([]);
  });

  it('has its machine as data: its ID, working directory and variables, and none of its functions', async () => {
    const { host: files } = withFiles();
    const said = async (sent: BundleContext) => {
      const outcome = await run('what', {}, files, sent);
      return JSON.parse((outcome as { value: string }).value) as unknown;
    };
    expect(await said(on)).toEqual({ keys: ['id', 'cwd'], spread: machine, json: machine });
    const env = { ORDERS_API_KEY: 'k-1' };
    const withEnv = { ...machine, env };
    expect(await said({ ...on, machine: withEnv })).toEqual({
      keys: ['id', 'cwd', 'env'],
      spread: withEnv,
      json: withEnv,
    });
    // It is as it was given: its code cannot make it another machine's.
    expect(Object.isFrozen(got[0])).toBe(true);
  });

  it('is null for an actor that has none, and for an engine that says nothing of one', async () => {
    const plain = entryOf(
      new Agent({
        providers: ['openai'],
        instructions: '',
        tools: [
          {
            name: 'what',
            description: 'Says what its machine is.',
            parameters: z.object({}),
            execute: (_args, given) => String((given as { machine: unknown }).machine),
          },
        ],
      }),
    );
    const { host: files } = withFiles();
    expect(await plain.call('tools.what.execute', {}, context, files)).toEqual({
      ok: true,
      value: 'null',
    });
    const { machine: _none, ...older } = context;
    expect(await plain.call('tools.what.execute', {}, older as BundleContext, files)).toEqual({
      ok: true,
      value: 'null',
    });
  });
});

describe("an agent's schedule handler", () => {
  const fired = { note: 'Check the deploy.', dueAt: 1_795_305_600_000, firedAt: 1_795_305_600_250 };
  const got: unknown[] = [];
  const timed = entryOf(
    new Agent({
      providers: ['anthropic'],
      instructions: 'You keep time.',
      configuration: Configuration,
      schedule: {
        handler: ({ note, dueAt, firedAt }, given) => {
          got.push(dueAt, firedAt, given.configuration);
          if (note === 'number') return 5 as unknown as string;
          return `${note} (${String(firedAt.getTime() - dueAt.getTime())} ms late, for ${given.actor})`;
        },
      },
    }),
  );

  it('writes what the notice of a schedule that fired says, given its note, its times and the actor', async () => {
    expect(await timed.call('schedule.handler', fired, context, host())).toEqual({
      ok: true,
      value: `Check the deploy. (250 ms late, for ${context.actor})`,
    });
    // Its times are dates, and its context the actor's, as any of the agent's code has it.
    expect(got).toEqual([
      new Date(fired.dueAt),
      new Date(fired.firedAt),
      { region: 'eu', unit: 'hours' },
    ]);
  });

  it('fails when it returns what is not text, and for an agent that has none', async () => {
    expect(
      await timed.call('schedule.handler', { ...fired, note: 'number' }, context, host()),
    ).toEqual({
      ok: false,
      kind: 'error',
      error: { name: 'Error', message: 'it returned what is not text' },
    });
    const none = entryOf(new Agent({ providers: ['openai'], instructions: '' }));
    expect(await none.call('schedule.handler', fired, context, host())).toMatchObject({
      ok: false,
      error: { message: 'The agent has no schedule handler' },
    });
  });

  it('is what an agent with a schedule has: one with none is not an agent', () => {
    expect(() =>
      entryOf(
        new Agent({ providers: ['openai'], instructions: '', schedule: {} as never }),
      ).describe(),
    ).toThrow("The agent's schedule has no handler");
    expect(timed.describe().features).toEqual(['schedule']);
  });
});

describe("an agent's instructions made for each actor", () => {
  const given: unknown[] = [];
  const made = entryOf(
    new Agent({
      providers: ['anthropic'],
      configuration: Configuration,
      machine: true,
      instructions: (actor) => {
        given.push(actor);
        if (actor.configuration.region === 'none') return 5 as unknown as string;
        if (actor.configuration.region === 'later') return Promise.resolve('x') as never;
        if (actor.configuration.region === 'broken') throw new RangeError('No such region');
        return `You answer for ${actor.configuration.region}, in ${actor.machine.cwd}.`;
      },
    }),
  );
  const onMachine: BundleContext = {
    ...context,
    machine: { id: makeId('machine', source(3)), cwd: '~/work', env: { TOKEN: 'secret' } },
  };

  it('are said to be made by the code, and are no text of their own', () => {
    const said = made.describe();
    expect(said.instructions).toBe('');
    expect(said.features).toEqual(['machine', 'actor-instructions']);
    expect(agentDefinitionSchema.parse(said)).toEqual(said);
    expect(entry.describe().features ?? []).not.toContain('actor-instructions');
  });

  it('are made from what the actor was created with and where it works: no variables, no secrets', async () => {
    given.length = 0;
    expect(await made.call('instructions.make', null, onMachine, host())).toEqual({
      ok: true,
      value: 'You answer for eu, in ~/work.',
    });
    expect(given).toEqual([
      {
        agent: context.agent,
        agentName: 'support',
        actor: context.actor,
        actorName: null,
        externalId: 'telegram:4411',
        configuration: { region: 'eu', unit: 'hours' },
        provider: 'anthropic',
        modelId: 'claude-opus-5-5',
        reasoning: 'medium',
        machine: { id: onMachine.machine?.id, cwd: '~/work' },
      },
    ]);
    expect(Object.isFrozen(given[0])).toBe(true);
  });

  it('fail when the function throws, returns what is not text, or does not return at once', async () => {
    const asked = (region: string) =>
      made.call(
        'instructions.make',
        null,
        { ...onMachine, configuration: { region, unit: 'hours' } },
        host(),
      );
    expect(await asked('broken')).toEqual({
      ok: false,
      kind: 'error',
      error: { name: 'RangeError', message: 'No such region' },
    });
    expect(await asked('none')).toMatchObject({
      ok: false,
      error: { message: 'it returned what is not text' },
    });
    expect(await asked('later')).toMatchObject({
      ok: false,
      error: {
        message:
          'it returned a promise: instructions are made at once, by a function that is not async',
      },
    });
    expect(await entry.call('instructions.make', null, context, host())).toMatchObject({
      ok: false,
      error: { message: 'The agent has no function that makes its instructions' },
    });
  });

  it('are text or a function: an agent with anything else is not one', () => {
    expect(() =>
      entryOf(new Agent({ providers: ['openai'], instructions: 5 as never })).describe(),
    ).toThrow('The instructions are not text, nor a function that makes them');
  });
});

describe("an agent's MCP servers", () => {
  const withServers = (mcps: unknown) =>
    entryOf(new Agent({ providers: ['anthropic'], instructions: '', mcps: mcps as never }));
  const served = entryOf(
    new Agent({
      providers: ['anthropic'],
      instructions: '',
      configuration: z.object({ region: z.string() }),
      mcps: {
        things: {
          url: 'https://example.com/things',
          description: 'A warehouse of things.',
          headers: async ({ configuration, secrets }) => ({
            Authorization: `Bearer ${await secrets.get('THINGS_KEY')}`,
            'X-Region': configuration.region,
          }),
        },
        fixed: { url: 'http://localhost:8080/mcp', headers: { 'X-Team': 'orders' } },
        open: { url: 'https://example.com/open', description: '' },
        wrong: { url: 'https://example.com/wrong', headers: (() => ({ n: 5 })) as never },
      },
    }),
  );
  const headers = (name: string) =>
    served.call(
      `mcps.${name}.headers`,
      null,
      { ...context, configuration: { region: 'eu' } },
      host({ THINGS_KEY: 'k-1' }),
    );

  it('are part of what the agent says it is: each by its name, with where it is and what it is for', () => {
    const { mcps, features } = served.describe();
    expect(mcps).toEqual([
      { name: 'things', url: 'https://example.com/things', description: 'A warehouse of things.' },
      { name: 'fixed', url: 'http://localhost:8080/mcp' },
      { name: 'open', url: 'https://example.com/open' },
      { name: 'wrong', url: 'https://example.com/wrong' },
    ]);
    // What a server is sent is never part of it.
    expect(JSON.stringify(mcps)).not.toMatch(/X-Team|Bearer/);
    expect(features).toEqual(['mcps']);
    expect(withServers({}).describe()).not.toHaveProperty('mcps');
  });

  it('are sent the headers the agent gives: fixed, made from the actor it is for, or none', async () => {
    expect(await headers('things')).toEqual({
      ok: true,
      value: { Authorization: 'Bearer k-1', 'X-Region': 'eu' },
    });
    expect(await headers('fixed')).toEqual({ ok: true, value: { 'X-Team': 'orders' } });
    expect(await headers('open')).toEqual({ ok: true, value: {} });
    expect(await headers('wrong')).toMatchObject({
      ok: false,
      kind: 'error',
      error: { message: 'headers of the MCP server wrong did not return an object of strings' },
    });
    expect(await headers('nothing')).toMatchObject({
      ok: false,
      error: { message: 'The agent has no MCP server nothing' },
    });
  });

  it('have a name a script can say and a URL the engine can reach: an agent with others is not one', () => {
    const refused: [unknown, string][] = [
      [[], "The agent's mcps are not an object"],
      [
        { 'two words': { url: 'https://example.com' } },
        'An MCP server is named "two words": a name is 1 to 64 letters, digits, _ or -',
      ],
      [{ docs: {} }, 'The MCP server docs has no url'],
      [{ docs: { url: 'not a url' } }, 'The url of the MCP server docs is not a URL'],
      [
        { docs: { url: 'ftp://example.com/mcp' } },
        'The url of the MCP server docs is not an http or https URL',
      ],
      [
        { docs: { url: 'https://example.com', headers: { n: 5 } } },
        'headers of the MCP server docs is an object of strings, or a function',
      ],
      [
        { docs: { url: 'https://example.com', description: 5 } },
        'description of the MCP server docs is a string',
      ],
    ];
    for (const [mcps, why] of refused) {
      expect(() => withServers(mcps).describe(), why).toThrow(new InvalidAgent(why));
    }
  });
});

describe("an agent's compaction numbers", () => {
  const withNumbers = (compactionSettings: unknown) =>
    entryOf(
      new Agent({
        providers: ['anthropic'],
        instructions: '',
        compactionSettings: compactionSettings as never,
      }),
    );

  it('are part of what the agent says it is, by model, and nothing of it when it has none', () => {
    const { compactionSettings, features } = withNumbers({
      'claude-opus-5-5': { threshold: 800_000, reserve: 0 },
      'claude-haiku-5-5': { reserve: 10_000 },
      'claude-sonnet-5-5': {},
    }).describe();
    expect(compactionSettings).toEqual({
      'claude-opus-5-5': { threshold: 800_000, reserve: 0 },
      'claude-haiku-5-5': { reserve: 10_000 },
      'claude-sonnet-5-5': {},
    });
    expect(features).toEqual(['compaction-settings']);
    const plain = entryOf(new Agent({ providers: ['anthropic'], instructions: '' })).describe();
    expect(plain).not.toHaveProperty('compactionSettings');
    expect(plain.features).toBeUndefined();
  });

  it('are whole numbers of tokens, 0 or more, and nothing else: an agent with others is not one', () => {
    const refused: [unknown, string][] = [
      [[], 'compactionSettings is an object of numbers by model ID'],
      [
        { 'claude-opus-5-5': 800_000 },
        'compactionSettings.claude-opus-5-5 is an object with threshold and reserve',
      ],
      [
        { 'claude-opus-5-5': { threshold: 1, keep: 2 } },
        'compactionSettings.claude-opus-5-5 has keep: it has threshold and reserve',
      ],
      [
        { 'claude-opus-5-5': { threshold: 0.8 } },
        'compactionSettings.claude-opus-5-5.threshold is a whole number of tokens, 0 or more',
      ],
      [
        { 'claude-opus-5-5': { reserve: -1 } },
        'compactionSettings.claude-opus-5-5.reserve is a whole number of tokens, 0 or more',
      ],
      [
        { 'claude-opus-5-5': { reserve: '20000' } },
        'compactionSettings.claude-opus-5-5.reserve is a whole number of tokens, 0 or more',
      ],
    ];
    for (const [numbers, why] of refused) {
      expect(() => withNumbers(numbers).describe(), why).toThrow(new InvalidAgent(why));
    }
  });
});

describe("an agent's subagents", () => {
  const lead = entryOf(
    new Agent({
      providers: ['anthropic'],
      instructions: 'You lead.',
      machine: true,
      subagents: [
        { id: 'helper', description: 'Does part of the work.' },
        {
          id: 'reviewer',
          description: 'Reviews a change.',
          params: {
            schema: z.object({ strict: z.boolean().describe('How hard it looks.') }),
            create: ({ strict }, given) => ({
              machine: given.machine,
              reasoning: strict ? 'high' : 'low',
              configuration: { strict, for: given.actor },
            }),
          },
        },
        {
          id: 'apart',
          description: 'Works with no machine.',
          params: {
            create: () => ({ machine: null, provider: 'anthropic', modelId: 'claude-haiku-5-5' }),
          },
        },
        {
          id: 'wrong',
          description: 'Is created with what no actor is.',
          params: {
            schema: z.object({ how: z.string() }),
            create: ({ how }) => {
              if (how === 'field') return { name: 'x' } as never;
              if (how === 'machine') return { machine: { id: 'mch_1', cwd: 'relative' } };
              if (how === 'reasoning') return { reasoning: 'extreme' as never };
              if (how === 'provider') return { provider: '' };
              if (how === 'nothing') return 5 as never;
              throw new Error('no reviewer on a Sunday');
            },
          },
        },
        // One agent, listed twice under names of its own, each created on another model.
        {
          id: 'coder',
          name: 'opus',
          description: 'Codes with care.',
          params: { create: () => ({ modelId: 'claude-opus-5-5' }) },
        },
        {
          id: 'coder',
          name: 'sonnet',
          description: 'Codes fast.',
          params: { create: () => ({ modelId: 'claude-sonnet-5-5' }) },
        },
      ],
    }),
  );
  const machine = { id: makeId('machine', source(3)), cwd: '~/work', env: { KEY: 'k-1' } };
  const on: BundleContext = { ...context, configuration: null, machine };
  const create = (id: string, params: unknown) =>
    lead.call(`subagents.${id}.create`, params as never, on, host());

  it('are part of what the agent says it is, each with what the model gives to spawn one', () => {
    const { subagents, features } = lead.describe();
    expect(features).toEqual(['machine', 'subagents']);
    expect(subagents).toEqual([
      { name: 'helper', agent: 'helper', description: 'Does part of the work.', creates: false },
      {
        name: 'reviewer',
        agent: 'reviewer',
        description: 'Reviews a change.',
        creates: true,
        schema: expect.objectContaining({
          type: 'object',
          properties: { strict: { type: 'boolean', description: 'How hard it looks.' } },
          required: ['strict'],
        }) as object,
      },
      { name: 'apart', agent: 'apart', description: 'Works with no machine.', creates: true },
      {
        name: 'wrong',
        agent: 'wrong',
        description: 'Is created with what no actor is.',
        creates: true,
        schema: expect.any(Object) as object,
      },
      { name: 'opus', agent: 'coder', description: 'Codes with care.', creates: true },
      { name: 'sonnet', agent: 'coder', description: 'Codes fast.', creates: true },
    ]);
    expect(agentDefinitionSchema.parse(lead.describe()).subagents).toHaveLength(6);
  });

  it('are created with what the agent’s code says, from what the model gave and the actor that spawns', async () => {
    expect(await create('reviewer', { strict: true })).toEqual({
      ok: true,
      value: {
        // Its machine as the code was given it: the data, and none of the functions.
        machine,
        reasoning: 'high',
        configuration: { strict: true, for: context.actor },
      },
    });
    expect(await create('apart', {})).toEqual({
      ok: true,
      value: { machine: null, provider: 'anthropic', modelId: 'claude-haiku-5-5' },
    });
    // One whose agent says nothing of how is created with nothing said.
    expect(await create('helper', {})).toEqual({ ok: true, value: {} });
    expect(await create('helper', null)).toEqual({ ok: true, value: {} });
  });

  it('are created by the name they are listed under, not by their agent', async () => {
    expect(await create('opus', {})).toEqual({ ok: true, value: { modelId: 'claude-opus-5-5' } });
    expect(await create('sonnet', {})).toEqual({
      ok: true,
      value: { modelId: 'claude-sonnet-5-5' },
    });
    expect(await create('coder', {})).toMatchObject({
      ok: false,
      error: { message: 'The agent has no subagent coder' },
    });
  });

  it('are not created with what their schema does not take, or by what takes nothing', async () => {
    expect(await create('reviewer', { strict: 'very' })).toMatchObject({
      ok: false,
      kind: 'invalid',
      issues: [{ path: ['strict'] }],
    });
    for (const id of ['helper', 'apart']) {
      expect(await create(id, { strict: true })).toEqual({
        ok: false,
        kind: 'invalid',
        issues: [{ message: `${id} takes no params` }],
      });
    }
    expect(await create('nobody', {})).toMatchObject({
      ok: false,
      error: { message: 'The agent has no subagent nobody' },
    });
  });

  it('fail when the code returns what an actor is not created with, or throws', async () => {
    const wrong: readonly (readonly [string, string])[] = [
      ['field', 'create of the subagent wrong returned name, which an actor is not created with'],
      [
        'machine',
        'create of the subagent wrong: machine.cwd is a path on the machine that starts with / or ~',
      ],
      [
        'reasoning',
        'create of the subagent wrong: reasoning is one of low, medium, high, xhigh, max',
      ],
      ['provider', 'create of the subagent wrong: provider is a provider ID'],
      ['nothing', 'create of the subagent wrong did not return an object'],
      ['throw', 'no reviewer on a Sunday'],
    ];
    for (const [how, message] of wrong) {
      expect(await create('wrong', { how })).toEqual({
        ok: false,
        kind: 'error',
        error: { name: 'Error', message },
      });
    }
  });

  it('are refused as part of an agent when one is no subagent', () => {
    const refused: readonly (readonly [unknown[], string])[] = [
      [[5], 'subagents[0] is not a subagent'],
      [[{ description: 'x' }], 'subagents[0] has no id'],
      [[{ id: 'a' }], 'The subagent a has no description'],
      [
        [
          { id: 'a', description: 'x' },
          { id: 'a', description: 'y' },
        ],
        'The subagent a is listed twice',
      ],
      [
        [
          { id: 'a', name: 'b', description: 'x' },
          { id: 'b', description: 'y' },
        ],
        'The subagent b is listed twice',
      ],
      [[{ id: 'a', name: '', description: 'x' }], 'The name of subagents[0] is not a name'],
      [[{ id: 'a', name: 5, description: 'x' }], 'The name of subagents[0] is not a name'],
      [[{ id: 'a', description: 'x', params: 5 }], 'params of the subagent a is not an object'],
      [
        [{ id: 'a', description: 'x', params: {} }],
        'params of the subagent a has no create function',
      ],
      [
        [{ id: 'a', description: 'x', params: { schema: 5, create: () => ({}) } }],
        'params.schema of the subagent a is not a schema',
      ],
      [
        [{ id: 'a', description: 'x', params: { schema: z.string(), create: () => ({}) } }],
        'What a subagent is spawned with is an object: params.schema of a is not of one',
      ],
    ];
    for (const [subagents, message] of refused) {
      expect(() =>
        entryOf(
          new Agent({ providers: ['openai'], instructions: '', subagents: subagents as never }),
        ).describe(),
      ).toThrow(message);
    }
  });
});
