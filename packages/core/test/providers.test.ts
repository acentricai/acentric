// Multi-provider agents: declaring multiple providers, per-provider options and compaction
// overrides, provider validation on actor creation, and account map inheritance across subagents.

import { describe, expect, it } from 'vitest';

import { ModelFailure, Providers } from '@acentric/ai';
import type { ModelRunner, ModelStep } from '@acentric/ai';
import { ScriptedRunner, calls, fakeProvider, says } from '@acentric/ai/testing';
import type { AgentDefinition, AssistantMessage } from '@acentric/protocol';

import { Accounts } from '../src/accounts.ts';
import { Engine } from '../src/engine.ts';
import { MemoryStore } from '../src/memory-store.ts';
import { accountRunners } from '../src/runners.ts';
import { Secrets } from '../src/secrets.ts';
import { InlineExecutor } from '../src/testing.ts';
import { MANIFEST, deferred, eventually } from './world.ts';

const NOW = 1_795_305_600_000;
const BY = { type: 'system' } as const;

describe('multi-provider agents', () => {
  const makeWorld = () => {
    const store = new MemoryStore();
    const secrets = new Secrets({
      store,
      keys: { current: 'k1', keys: { k1: new Uint8Array(32).fill(1) } },
    });
    const seen: { readonly provider: string; readonly key: string; readonly step: ModelStep }[] =
      [];
    const scripts = new Map<string, ScriptedRunner>();
    const providerOf = (
      id: string,
      options: { readonly allowsSearch?: boolean; readonly defaultModel?: string } = {},
    ) => ({
      ...fakeProvider({ run: async () => says('unused') }, { keys: ['k-a', 'k-b'] }),
      id,
      label: id.toUpperCase(),
      defaultModel: options.defaultModel ?? `${id}-default`,
      parseOptions: (given: unknown) => {
        const obj = (given ?? {}) as { webSearch?: unknown };
        if (obj.webSearch !== undefined && options.allowsSearch === false) {
          throw new TypeError(`${id} has no webSearch`);
        }
        return obj.webSearch === undefined ? {} : { webSearch: obj.webSearch as never };
      },
      runner: ({ credential }: { credential: { type: string; apiKey?: string } }): ModelRunner => ({
        async run(step, signal) {
          seen.push({ provider: id, key: credential.apiKey ?? '', step });
          const scripted = scripts.get(id);
          if (scripted !== undefined) return scripted.run(step, signal);
          return says(`from ${id}`);
        },
      }),
    });
    const providers = new Providers([
      providerOf('alpha', { allowsSearch: true }),
      providerOf('beta', { allowsSearch: false }),
      providerOf('gamma', { allowsSearch: true }),
    ]);
    const accounts = new Accounts({ store, secrets, providers, clock: () => NOW });
    return { store, secrets, providers, accounts, seen, scripts };
  };

  it('runs actors of one agent on different providers with per-provider options and compaction overrides', async () => {
    const { store, providers, accounts, seen } = makeWorld();
    const accAlpha = await accounts.add(BY, { provider: 'alpha', name: 'a-main', apiKey: 'k-a' });
    const accBeta = await accounts.add(BY, { provider: 'beta', name: 'b-main', apiKey: 'k-b' });

    const definition: AgentDefinition = {
      providers: ['alpha', 'beta'],
      instructions: 'Be helpful.',
      configuration: null,
      tools: [],
      inputs: [],
      // Top-level webSearch enabled; beta opts out explicitly so deploy succeeds.
      providerOptions: { webSearch: true },
      compactionSettings: { 'shared-model': { threshold: 200_000 } },
      providerConfigs: {
        beta: {
          options: { webSearch: false },
          compactionSettings: { 'shared-model': { threshold: 50_000 } },
        },
      },
    };
    const executor = new InlineExecutor({ 'multi@1': { definition, functions: {} } });
    const engine = new Engine({
      store,
      executor,
      providers,
      runner: accountRunners(accounts),
      accountsOf: (provider, given) => accounts.resolve(provider, given),
    });

    const { agent } = await engine.deploy({
      agent: 'multi',
      manifest: MANIFEST,
      code: 'multi@1',
    });

    // Disallowed provider is refused at actor creation.
    await expect(
      engine.createActor({
        agent: agent.id,
        provider: 'gamma',
        modelId: 'shared-model',
        reasoning: 'medium',
      }),
    ).rejects.toMatchObject({ code: 'invalid_request' });

    const { actor: onAlpha } = await engine.createActor({
      agent: agent.id,
      provider: 'alpha',
      modelId: 'shared-model',
      reasoning: 'medium',
    });
    const { actor: onBeta } = await engine.createActor({
      agent: agent.id,
      provider: 'beta',
      modelId: 'shared-model',
      reasoning: 'medium',
    });
    expect(onAlpha.provider).toBe('alpha');
    expect(onAlpha.accounts).toEqual({ alpha: accAlpha.id });
    expect(onBeta.provider).toBe('beta');
    expect(onBeta.accounts).toEqual({ beta: accBeta.id });

    await engine.send(onAlpha.id, { type: 'message', payload: { text: 'Hi alpha.' } });
    await engine.send(onBeta.id, { type: 'message', payload: { text: 'Hi beta.' } });
    await engine.settled();

    const alphaCall = seen.find((one) => one.provider === 'alpha');
    const betaCall = seen.find((one) => one.provider === 'beta');
    expect(alphaCall?.key).toBe('k-a');
    expect(alphaCall?.step.options).toEqual({ webSearch: true });
    expect(betaCall?.key).toBe('k-b');
    expect(betaCall?.step.options).toBeUndefined();
  });

  it('propagates accounts across an A -> B -> C subagent tree and protects referenced accounts from removal', async () => {
    const { store, providers, accounts, seen, scripts } = makeWorld();
    const alphaMain = await accounts.add(BY, { provider: 'alpha', name: 'a-main', apiKey: 'k-a' });
    const betaMain = await accounts.add(BY, { provider: 'beta', name: 'b-main', apiKey: 'k-a' });
    const betaAlt = await accounts.add(BY, { provider: 'beta', name: 'b-alt', apiKey: 'k-b' });
    const gammaMain = await accounts.add(BY, { provider: 'gamma', name: 'g-main', apiKey: 'k-a' });
    const gammaAlt = await accounts.add(BY, { provider: 'gamma', name: 'g-alt', apiKey: 'k-b' });

    scripts.set(
      'alpha',
      new ScriptedRunner([
        calls({ id: 'c1', name: 'spawn_agent', arguments: { agent: 'agent-b', name: 'b' } }),
        calls({ id: 'c2', name: 'message_agent', arguments: { to: 'b', message: 'Go.' } }),
        says('A done.'),
      ]),
    );
    scripts.set(
      'beta',
      new ScriptedRunner([
        calls({
          id: 'c3',
          name: 'spawn_agent',
          arguments: { agent: 'agent-c', name: 'c', params: {} },
        }),
        calls({ id: 'c4', name: 'message_agent', arguments: { to: 'c', message: 'Finish.' } }),
        says('B done.'),
      ]),
    );
    scripts.set('gamma', new ScriptedRunner([says('C done.')]));

    const baseDef = (of: string[], subagents?: AgentDefinition['subagents']): AgentDefinition => ({
      providers: of,
      instructions: '',
      configuration: null,
      tools: [],
      inputs: [],
      ...(subagents === undefined ? {} : { subagents, features: ['subagents'] }),
    });
    const executor = new InlineExecutor({
      'a@1': {
        definition: baseDef(['alpha'], [{ agent: 'agent-b', description: 'B.', creates: false }]),
        functions: {},
      },
      'b@1': {
        definition: baseDef(['beta'], [{ agent: 'agent-c', description: 'C.', creates: true }]),
        functions: {
          // B chooses gamma explicitly for C (C allows gamma and alpha).
          'subagents.agent-c.create': () => ({ provider: 'gamma', reasoning: 'high' }),
        },
      },
      'c@1': {
        definition: baseDef(['alpha', 'gamma']),
        functions: {},
      },
    });
    const engine = new Engine({
      store,
      executor,
      providers,
      runner: accountRunners(accounts),
      accountsOf: (provider, given) => accounts.resolve(provider, given),
    });

    const a = (await engine.deploy({ agent: 'agent-a', manifest: MANIFEST, code: 'a@1' })).agent;
    await engine.deploy({ agent: 'agent-b', manifest: MANIFEST, code: 'b@1' });
    await engine.deploy({ agent: 'agent-c', manifest: MANIFEST, code: 'c@1' });

    // Create A on alpha (uses default alphaMain), while passing non-default accounts for B & C.
    const { actor: actorA } = await engine.createActor({
      agent: a.id,
      provider: 'alpha',
      modelId: 'alpha-default',
      reasoning: 'medium',
      accounts: { beta: betaAlt.id, gamma: gammaAlt.id },
    });
    expect(actorA.accounts).toEqual({
      alpha: alphaMain.id,
      beta: betaAlt.id,
      gamma: gammaAlt.id,
    });
    // Even before B and C are spawned, gammaAlt cannot be deleted because actorA holds it.
    await expect(accounts.remove(BY, gammaAlt.id)).rejects.toMatchObject({ code: 'conflict' });
    expect(betaMain.id).not.toBe(betaAlt.id);
    expect(gammaMain.id).not.toBe(gammaAlt.id);

    await engine.send(actorA.id, { type: 'message', payload: { text: 'Start.' } });
    await engine.settled();

    const [actorB] = await engine.children(actorA.id);
    expect(actorB?.provider).toBe('beta');
    expect(actorB?.accounts).toEqual(actorA.accounts);

    const [actorC] = await engine.children(actorB?.id as never);
    expect(actorC?.provider).toBe('gamma');
    expect(actorC?.reasoning).toBe('high');
    expect(actorC?.accounts).toEqual(actorA.accounts);

    // Verify each level actually called its own provider with the expected account key.
    expect(seen.find((one) => one.provider === 'alpha')?.key).toBe('k-a');
    expect(seen.find((one) => one.provider === 'beta')?.key).toBe('k-b');
    expect(seen.find((one) => one.provider === 'gamma')?.key).toBe('k-b');

    // A subagent's account can be changed directly without touching its parent.
    const updatedC = await engine.setAccounts(actorC?.id as never, { gamma: gammaMain.id });
    expect(updatedC.accounts['gamma']).toBe(gammaMain.id);
    expect((await engine.getActor(actorA.id)).accounts['gamma']).toBe(gammaAlt.id);
  });

  it('switches an actor’s account between turns, strips old bound reasoning, and resets on null', async () => {
    const { store, providers, accounts, seen, scripts } = makeWorld();
    const accA = await accounts.add(BY, { provider: 'alpha', name: 'a-1', apiKey: 'k-a' });
    const accB = await accounts.add(BY, { provider: 'alpha', name: 'a-2', apiKey: 'k-b' });
    const betaAcc = await accounts.add(BY, { provider: 'beta', name: 'b-1', apiKey: 'k-a' });

    const withThinking = (text: string): AssistantMessage => ({
      role: 'assistant',
      provider: 'alpha',
      api: 'fake-api',
      model: 'alpha-default',
      content: [
        { type: 'thinking', text: 'secret thought' },
        { type: 'text', text },
      ],
    });
    const boundAlpha = {
      ...providers.get('alpha'),
      bindsReasoning: true,
      withoutReasoning: (message: AssistantMessage): AssistantMessage => ({
        ...message,
        content: message.content.filter((block) => block['type'] !== 'thinking'),
      }),
    };
    const boundProviders = new Providers([
      boundAlpha,
      providers.get('beta'),
      providers.get('gamma'),
    ]);
    const boundAccounts = new Accounts({
      store,
      secrets: new Secrets({
        store,
        keys: { current: 'k1', keys: { k1: new Uint8Array(32).fill(1) } },
      }),
      providers: boundProviders,
      clock: () => NOW,
    });
    scripts.set(
      'alpha',
      new ScriptedRunner([
        () => ({ message: withThinking('One.'), stopReason: 'stop', toolCalls: [] }),
        () => ({ message: withThinking('Two.'), stopReason: 'stop', toolCalls: [] }),
      ]),
    );
    const definition: AgentDefinition = {
      providers: ['alpha'],
      instructions: '',
      configuration: null,
      tools: [],
      inputs: [],
    };
    const engine = new Engine({
      store,
      executor: new InlineExecutor({ 'a@1': { definition, functions: {} } }),
      providers: boundProviders,
      runner: accountRunners(boundAccounts),
      accountsOf: (provider, given) => boundAccounts.resolve(provider, given),
    });
    const { agent } = await engine.deploy({ agent: 'a', manifest: MANIFEST, code: 'a@1' });
    const { actor } = await engine.createActor({
      agent: agent.id,
      provider: 'alpha',
      modelId: 'alpha-default',
      reasoning: 'medium',
      accounts: { alpha: accA.id, beta: betaAcc.id },
    });

    await engine.send(actor.id, { type: 'message', payload: { text: 'First.' } });
    await engine.settled(actor.id);
    expect(seen.at(-1)?.key).toBe('k-a');

    // Switch alpha -> accB and clear beta override.
    const switched = await engine.setAccounts(actor.id, { alpha: accB.id, beta: null });
    expect(switched.accounts).toEqual({ alpha: accB.id });

    // Old account is no longer held by any live actor and can be removed.
    await boundAccounts.update(BY, accB.id, { default: true });
    await boundAccounts.remove(BY, accA.id);

    await engine.send(actor.id, { type: 'message', payload: { text: 'Second.' } });
    await engine.settled(actor.id);
    const secondCall = seen.at(-1);
    expect(secondCall?.key).toBe('k-b');
    // Old thinking block from accA was stripped before calling accB.
    const priorAssistant = secondCall?.step.messages.find((m) => m.role === 'assistant');
    expect(priorAssistant?.role === 'assistant' ? priorAssistant.content : []).toEqual([
      { type: 'text', text: 'One.' },
    ]);

    // Clearing actor.provider resets it to that provider's current default (accB).
    const reset = await engine.setAccounts(actor.id, { alpha: null });
    expect(reset.accounts).toEqual({ alpha: accB.id });

    // Archived actors refuse account changes.
    await engine.archive(actor.id);
    await expect(engine.setAccounts(actor.id, { alpha: accB.id })).rejects.toMatchObject({
      code: 'actor_archived',
    });
  });

  it('wakes a retry backoff timer immediately when the active account is switched mid-turn', async () => {
    const { store, providers, accounts, seen } = makeWorld();
    const accA = await accounts.add(BY, { provider: 'alpha', name: 'a-1', apiKey: 'k-a' });
    const accB = await accounts.add(BY, { provider: 'alpha', name: 'a-2', apiKey: 'k-b' });

    const waitingInTimer = deferred<void>();
    const customProviders = new Providers([
      {
        ...providers.get('alpha'),
        runner: ({ credential }): ModelRunner => ({
          async run(step) {
            const key = credential.type === 'api_key' ? credential.apiKey : '';
            seen.push({ provider: 'alpha', key, step });
            if (key === 'k-a') {
              throw new ModelFailure('rate limited', 'rate_limited', {
                provider: 'alpha',
                retryAfterMs: 60_000,
              });
            }
            return says('Recovered on k-b!');
          },
        }),
      },
    ]);
    const customAccounts = new Accounts({
      store,
      secrets: new Secrets({
        store,
        keys: { current: 'k1', keys: { k1: new Uint8Array(32).fill(1) } },
      }),
      providers: customProviders,
      clock: () => NOW,
    });
    const definition: AgentDefinition = {
      providers: ['alpha'],
      instructions: '',
      configuration: null,
      tools: [],
      inputs: [],
    };
    const engine = new Engine({
      store,
      executor: new InlineExecutor({ 'a@1': { definition, functions: {} } }),
      providers: customProviders,
      runner: accountRunners(customAccounts),
      accountsOf: (provider, given) => customAccounts.resolve(provider, given),
      timer: (_ms, signal) =>
        new Promise((resolve) => {
          waitingInTimer.resolve();
          if (signal.aborted) resolve();
          else signal.addEventListener('abort', () => resolve(), { once: true });
        }),
    });
    const { agent } = await engine.deploy({ agent: 'a', manifest: MANIFEST, code: 'a@1' });
    const { actor } = await engine.createActor({
      agent: agent.id,
      provider: 'alpha',
      modelId: 'alpha-default',
      reasoning: 'medium',
      accounts: { alpha: accA.id },
    });

    await engine.send(actor.id, { type: 'message', payload: { text: 'Go.' } });
    // Wait until the driver hits the rate limit on accA and enters the backoff timer.
    await waitingInTimer.promise;
    expect((await engine.getActor(actor.id)).status).toBe('working');

    // Switch account mid-turn: wakes the backoff timer immediately and succeeds on accB!
    await engine.setAccounts(actor.id, { alpha: accB.id });
    await engine.settled(actor.id);

    expect(seen.map((call) => call.key)).toEqual(['k-a', 'k-b']);
    expect((await engine.getActor(actor.id)).lastTurn?.end).toBe('ok');
  });

  it('strips reasoning from an in-flight call that finishes after a mid-turn account switch', async () => {
    const { store, providers, accounts, seen } = makeWorld();
    const accA = await accounts.add(BY, { provider: 'alpha', name: 'a-1', apiKey: 'k-a' });
    const accB = await accounts.add(BY, { provider: 'alpha', name: 'a-2', apiKey: 'k-b' });

    const callStarted = deferred<void>();
    const finishFirst = deferred<void>();
    const boundAlpha = {
      ...providers.get('alpha'),
      bindsReasoning: true,
      withoutReasoning: (message: AssistantMessage): AssistantMessage => ({
        ...message,
        content: message.content.filter((block) => block['type'] !== 'thinking'),
      }),
      runner: ({ credential }: { credential: { type: string; apiKey?: string } }): ModelRunner => ({
        async run(step) {
          const key = credential.apiKey ?? '';
          seen.push({ provider: 'alpha', key, step });
          if (key === 'k-a') {
            callStarted.resolve();
            await finishFirst.promise;
            return {
              message: {
                role: 'assistant',
                provider: 'alpha',
                api: 'fake-api',
                model: 'alpha-default',
                content: [
                  { type: 'thinking', text: 'from old account' },
                  { type: 'tool_use', id: 'tc1', name: 'ping', input: {} },
                ],
              },
              stopReason: 'tool_use',
              toolCalls: [{ id: 'tc1', name: 'ping', arguments: {} }],
            };
          }
          return says('Done on new account.');
        },
      }),
    };
    const customProviders = new Providers([boundAlpha]);
    const customAccounts = new Accounts({
      store,
      secrets: new Secrets({
        store,
        keys: { current: 'k1', keys: { k1: new Uint8Array(32).fill(1) } },
      }),
      providers: customProviders,
      clock: () => NOW,
    });
    const definition: AgentDefinition = {
      providers: ['alpha'],
      instructions: '',
      configuration: null,
      tools: [
        { name: 'ping', description: 'Ping.', parameters: { type: 'object' }, retrySafe: true },
      ],
      inputs: [],
    };
    const engine = new Engine({
      store,
      executor: new InlineExecutor({
        'a@1': { definition, functions: { 'tools.ping.execute': () => 'pong' } },
      }),
      providers: customProviders,
      runner: accountRunners(customAccounts),
      accountsOf: (provider, given) => customAccounts.resolve(provider, given),
    });
    const { agent } = await engine.deploy({ agent: 'a', manifest: MANIFEST, code: 'a@1' });
    const { actor } = await engine.createActor({
      agent: agent.id,
      provider: 'alpha',
      modelId: 'alpha-default',
      reasoning: 'medium',
      accounts: { alpha: accA.id },
    });

    await engine.send(actor.id, { type: 'message', payload: { text: 'Ping.' } });
    await callStarted.promise;
    // Switch account while first model call is in flight.
    await engine.setAccounts(actor.id, { alpha: accB.id });
    // Let the first call (on accA) finish; tool runs; second call goes to accB.
    finishFirst.resolve();
    await eventually(async () => (await engine.getActor(actor.id)).status === 'idle');

    expect(seen.map((call) => call.key)).toEqual(['k-a', 'k-b']);
    const secondAssistant = seen[1]?.step.messages.find((m) => m.role === 'assistant');
    // The thinking block from the in-flight accA response was NOT sent to accB!
    expect(secondAssistant?.role === 'assistant' ? secondAssistant.content : []).toEqual([
      { type: 'tool_use', id: 'tc1', name: 'ping', input: {} },
    ]);
  });

  it('switches an actor between providers, re-runs instructions, clears session logs, and projects history', async () => {
    const { store, providers, accounts, seen } = makeWorld();
    const accAlpha = await accounts.add(BY, { provider: 'alpha', name: 'a-1', apiKey: 'k-a' });
    const accGamma = await accounts.add(BY, { provider: 'gamma', name: 'g-1', apiKey: 'k-b' });

    const dropped: string[] = [];
    const customProviders = new Providers([
      {
        ...providers.get('alpha'),
        dropSession: (session) => {
          dropped.push(`alpha:${session}`);
        },
        runner: ({ credential }): ModelRunner => ({
          async run(step) {
            seen.push({
              provider: 'alpha',
              key: credential.type === 'api_key' ? credential.apiKey : '',
              step,
            });
            return {
              message: {
                role: 'assistant',
                provider: 'alpha',
                api: 'fake',
                model: step.model,
                content: [
                  { type: 'reasoning', text: 'alpha thought' },
                  { type: 'text', text: 'Hello from alpha.' },
                ],
              },
              stopReason: 'stop',
              toolCalls: [],
            };
          },
        }),
      },
      {
        ...providers.get('gamma'),
        encode({ text, toolCalls }, model) {
          const content = [
            ...(text === '' ? [] : [{ type: 'text', text }]),
            ...toolCalls.map((call) => ({ type: 'tool_call', ...call })),
          ];
          return content.length === 0
            ? undefined
            : { role: 'assistant', provider: 'gamma', api: 'gamma-api', model, content };
        },
        runner: ({ credential }): ModelRunner => ({
          async run(step) {
            seen.push({
              provider: 'gamma',
              key: credential.type === 'api_key' ? credential.apiKey : '',
              step,
            });
            return {
              message: {
                role: 'assistant',
                provider: 'gamma',
                api: 'gamma-api',
                model: step.model,
                content: [{ type: 'text', text: 'Hello from gamma.' }],
              },
              stopReason: 'stop',
              toolCalls: [],
            };
          },
        }),
      },
    ]);
    const customAccounts = new Accounts({
      store,
      secrets: new Secrets({
        store,
        keys: { current: 'k1', keys: { k1: new Uint8Array(32).fill(1) } },
      }),
      providers: customProviders,
      clock: () => NOW,
    });
    const definition: AgentDefinition = {
      providers: ['alpha', 'gamma'],
      instructions: '',
      configuration: null,
      tools: [],
      inputs: [],
      features: ['actor-instructions'],
    };
    const engine = new Engine({
      store,
      executor: new InlineExecutor({
        'switch@1': {
          definition,
          functions: {
            'instructions.make': (_arg, ctx) => `Running on ${ctx.provider}/${ctx.modelId}.`,
          },
        },
      }),
      providers: customProviders,
      runner: accountRunners(customAccounts),
      accountsOf: (provider, given) => customAccounts.resolve(provider, given),
    });

    const { agent } = await engine.deploy({
      agent: 'switch',
      manifest: MANIFEST,
      code: 'switch@1',
    });
    const { actor } = await engine.createActor({
      agent: agent.id,
      provider: 'alpha',
      modelId: 'alpha-default',
      reasoning: 'medium',
    });
    expect(actor.accounts).toEqual({ alpha: accAlpha.id });

    await store.appendSessionLog(actor.id, 'session', [{ sessionId: 'old-session' }]);
    await engine.send(actor.id, { type: 'message', payload: { text: 'First.' } });
    await engine.settled(actor.id);
    expect(seen[0]?.step.instructions).toContain('Running on alpha/alpha-default.');

    // Switching provider without modelId is refused.
    await expect(engine.updateActor(actor.id, { provider: 'gamma' })).rejects.toMatchObject({
      code: 'invalid_request',
    });
    // Switching to a provider not declared by the agent is refused.
    await expect(
      engine.updateActor(actor.id, { provider: 'beta', modelId: 'beta-default' }),
    ).rejects.toMatchObject({ code: 'invalid_request' });

    // Switch alpha -> gamma (accounts.gamma auto-resolved to accGamma).
    const switched = await engine.updateActor(actor.id, {
      provider: 'gamma',
      modelId: 'gamma-v2',
      reasoning: 'high',
    });
    expect(switched.provider).toBe('gamma');
    expect(switched.modelId).toBe('gamma-v2');
    expect(switched.reasoning).toBe('high');
    expect(switched.accounts).toEqual({ alpha: accAlpha.id, gamma: accGamma.id });
    expect(dropped).toEqual([`alpha:${actor.id}`]);
    expect(await store.sessionLogStreams(actor.id)).toEqual([]);

    await engine.send(actor.id, { type: 'message', payload: { text: 'Second.' } });
    await engine.settled(actor.id);

    const gammaStep = seen[1]?.step;
    expect(seen[1]?.provider).toBe('gamma');
    expect(seen[1]?.key).toBe('k-b');
    expect(gammaStep?.instructions).toContain('Running on gamma/gamma-v2.');
    // Prior alpha assistant message was projected to gamma's format without alpha's reasoning!
    expect(gammaStep?.messages[1]).toEqual({
      role: 'assistant',
      provider: 'gamma',
      api: 'gamma-api',
      model: 'gamma-v2',
      content: [{ type: 'text', text: 'Hello from alpha.' }],
    });

    // Stored conversation in the DB remains lossless with original providers.
    const stored = await store.conversation(actor.id);
    expect(
      stored
        .filter((entry) => entry.message.role === 'assistant')
        .map((e) => (e.message.role === 'assistant' ? e.message.provider : '')),
    ).toEqual(['alpha', 'gamma']);
  });

  it('auto-compacts in chunks on the next turn after switching away from an opaque compaction', async () => {
    const { store, providers, accounts } = makeWorld();
    await accounts.add(BY, { provider: 'alpha', name: 'a-1', apiKey: 'k-a' });
    await accounts.add(BY, { provider: 'gamma', name: 'g-1', apiKey: 'k-b' });

    const gammaSteps: ModelStep[] = [];
    const customProviders = new Providers([
      {
        ...providers.get('alpha'),
        compacts: 'all',
        compacted(message) {
          const items = message.content.filter((item) => item['type'] === 'compaction');
          return items.length === 1 ? { ...message, content: items } : undefined;
        },
        runner: (): ModelRunner => ({
          async run(step) {
            if (step.compact === true) {
              return {
                message: {
                  role: 'assistant',
                  provider: 'alpha',
                  api: 'fake',
                  model: step.model,
                  content: [{ type: 'compaction', encrypted_content: 'opaque-blob' }],
                },
                stopReason: 'stop',
                toolCalls: [],
              };
            }
            return {
              message: {
                role: 'assistant',
                provider: 'alpha',
                api: 'fake',
                model: step.model,
                content: [{ type: 'text', text: 'A'.repeat(2000) }],
              },
              stopReason: 'stop',
              toolCalls: [],
              usage: { totalInput: 500, input: 500, output: 500 },
            };
          },
        }),
      },
      {
        ...providers.get('gamma'),
        models: [{ id: 'gamma-small', name: 'Gamma Small', contextWindow: 1200 }],
        encode({ text }, model) {
          return text === ''
            ? undefined
            : {
                role: 'assistant',
                provider: 'gamma',
                api: 'gamma-api',
                model,
                content: [{ type: 'text', text }],
              };
        },
        runner: (): ModelRunner => ({
          async run(step) {
            gammaSteps.push(step);
            if (step.instructions.includes('context summarization assistant')) {
              return {
                message: {
                  role: 'assistant',
                  provider: 'gamma',
                  api: 'gamma-api',
                  model: step.model,
                  content: [{ type: 'text', text: 'Rolled chunk summary.' }],
                },
                stopReason: 'stop',
                toolCalls: [],
              };
            }
            return {
              message: {
                role: 'assistant',
                provider: 'gamma',
                api: 'gamma-api',
                model: step.model,
                content: [{ type: 'text', text: 'Continuing smoothly.' }],
              },
              stopReason: 'stop',
              toolCalls: [],
            };
          },
        }),
      },
    ]);
    const customAccounts = new Accounts({
      store,
      secrets: new Secrets({
        store,
        keys: { current: 'k1', keys: { k1: new Uint8Array(32).fill(1) } },
      }),
      providers: customProviders,
      clock: () => NOW,
    });
    const definition: AgentDefinition = {
      providers: ['alpha', 'gamma'],
      instructions: 'Help.',
      configuration: null,
      tools: [],
      inputs: [],
      compactionSettings: {
        'gamma-small': { threshold: 800, reserve: 200 },
      },
    };
    const engine = new Engine({
      store,
      executor: new InlineExecutor({ 'chunk@1': { definition, functions: {} } }),
      providers: customProviders,
      runner: accountRunners(customAccounts),
      accountsOf: (provider, given) => customAccounts.resolve(provider, given),
    });

    const { agent } = await engine.deploy({ agent: 'chunk', manifest: MANIFEST, code: 'chunk@1' });
    const { actor } = await engine.createActor({
      agent: agent.id,
      provider: 'alpha',
      modelId: 'alpha-default',
      reasoning: 'medium',
    });

    // Build up several turns on alpha, then compact into an opaque `all` blob.
    for (let i = 0; i < 4; i += 1) {
      await engine.send(actor.id, {
        type: 'message',
        payload: { text: `Message ${String(i)} ${'x'.repeat(1200)}` },
      });
      await engine.settled(actor.id);
    }
    await engine.compact(actor.id);

    // Switch to gamma-small (window 1200 < uncompacted history size!).
    await engine.updateActor(actor.id, { provider: 'gamma', modelId: 'gamma-small' });
    await engine.send(actor.id, { type: 'message', payload: { text: 'Carry on.' } });
    await engine.settled(actor.id);

    // Multiple chunked summary calls ran first, then the final answer call ran with the summary!
    const summaries = gammaSteps.filter((step) =>
      step.instructions.includes('context summarization assistant'),
    );
    expect(summaries.length).toBeGreaterThan(1);
    const finalStep = gammaSteps.at(-1);
    expect(finalStep?.messages[0]?.role).toBe('user');
    expect(JSON.stringify(finalStep?.messages[0])).toContain('Rolled chunk summary.');
  });

  it('deploys code built for bundle protocol 1, whose one provider is the agent’s only one', async () => {
    const { store, providers, accounts } = makeWorld();
    await accounts.add(BY, { provider: 'alpha', name: 'a-main', apiKey: 'k-a' });
    const { providers: _many, ...rest }: AgentDefinition = {
      providers: ['alpha'],
      instructions: 'Be helpful.',
      configuration: null,
      tools: [],
      inputs: [],
    };
    const said = { ...rest, provider: 'alpha' } as unknown as AgentDefinition;
    const engine = new Engine({
      store,
      executor: new InlineExecutor({ 'old@1': { definition: said, functions: {} } }),
      providers,
      runner: accountRunners(accounts),
      accountsOf: (provider, given) => accounts.resolve(provider, given),
    });

    const { agent, deployment } = await engine.deploy({
      agent: 'old',
      manifest: { ...MANIFEST, protocol: 1 },
      code: 'old@1',
    });
    expect(deployment.definition.providers).toEqual(['alpha']);
    const { actor } = await engine.createActor({
      agent: agent.id,
      provider: 'alpha',
      modelId: 'alpha-default',
      reasoning: 'medium',
    });
    expect(actor.provider).toBe('alpha');
  });

  it('leaves a conversation of the actor’s own provider to that provider’s compaction', async () => {
    const { store, providers, accounts } = makeWorld();
    await accounts.add(BY, { provider: 'alpha', name: 'a-1', apiKey: 'k-a' });

    const steps: ModelStep[] = [];
    const ownProviders = new Providers([
      {
        ...providers.get('alpha'),
        models: [{ id: 'alpha-small', name: 'Alpha Small', contextWindow: 1200 }],
        compacts: 'all',
        compacted(message) {
          const items = message.content.filter((item) => item['type'] === 'compaction');
          return items.length === 1 ? { ...message, content: items } : undefined;
        },
        runner: (): ModelRunner => ({
          async run(step) {
            steps.push(step);
            if (step.compact === true) {
              return {
                message: {
                  role: 'assistant',
                  provider: 'alpha',
                  api: 'fake',
                  model: step.model,
                  content: [{ type: 'compaction', encrypted_content: 'opaque-blob' }],
                },
                stopReason: 'stop',
                toolCalls: [],
              };
            }
            // Long answers, counted by the provider as little: the engine's estimate of the
            // conversation is past the model's window, and the provider still compacts it.
            return {
              message: {
                role: 'assistant',
                provider: 'alpha',
                api: 'fake',
                model: step.model,
                content: [{ type: 'text', text: 'A'.repeat(2000) }],
              },
              stopReason: 'stop',
              toolCalls: [],
              usage: { totalInput: 50, input: 50, output: 50 },
            };
          },
        }),
      },
    ]);
    const ownAccounts = new Accounts({
      store,
      secrets: new Secrets({
        store,
        keys: { current: 'k1', keys: { k1: new Uint8Array(32).fill(1) } },
      }),
      providers: ownProviders,
      clock: () => NOW,
    });
    const definition: AgentDefinition = {
      providers: ['alpha'],
      instructions: 'Help.',
      configuration: null,
      tools: [],
      inputs: [],
      compactionSettings: { 'alpha-small': { threshold: 100_000, reserve: 200 } },
    };
    const engine = new Engine({
      store,
      executor: new InlineExecutor({ 'own@1': { definition, functions: {} } }),
      providers: ownProviders,
      runner: accountRunners(ownAccounts),
      accountsOf: (provider, given) => ownAccounts.resolve(provider, given),
    });
    const { agent } = await engine.deploy({ agent: 'own', manifest: MANIFEST, code: 'own@1' });
    const { actor } = await engine.createActor({
      agent: agent.id,
      provider: 'alpha',
      modelId: 'alpha-small',
      reasoning: 'medium',
    });
    for (let i = 0; i < 4; i += 1) {
      await engine.send(actor.id, { type: 'message', payload: { text: `Message ${String(i)}` } });
      await engine.settled(actor.id);
    }
    await engine.compact(actor.id);

    expect(steps.some((step) => step.compact === true)).toBe(true);
    expect(
      steps.some((step) => step.instructions.includes('context summarization assistant')),
    ).toBe(false);
  });
});
