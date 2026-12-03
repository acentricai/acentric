import { describe, expect, it } from 'vitest';

import { builtInProviders } from '@acentric/ai';
import type { Credential } from '@acentric/ai';
import type { Actor, AgentDefinition } from '@acentric/protocol';

import { providerRunners } from '../src/runners.ts';

const actorOf = (provider: string) => ({ provider }) as Actor;
const definition: AgentDefinition = {
  providers: ['anthropic', 'openai'],
  instructions: '',
  configuration: null,
  tools: [],
  inputs: [],
};

describe('providerRunners', () => {
  it('gives an actor the runner of its provider, made once', () => {
    const asked: string[] = [];
    const source = providerRunners(builtInProviders(), (provider): Credential => {
      asked.push(provider);
      return { type: 'api_key', apiKey: 'a-key' };
    });
    const first = source(actorOf('anthropic'), definition);
    expect(source(actorOf('anthropic'), definition)).toBe(first);
    expect(source(actorOf('openai'), definition)).not.toBe(first);
    expect(asked).toEqual(['anthropic', 'openai']);
  });

  it('has none for a provider the engine has not, or one with no credential', () => {
    const source = providerRunners(builtInProviders(), () => undefined);
    expect(() => source(actorOf('claude'), definition)).toThrow(/There is no provider claude/);
    expect(() => source(actorOf('fireworks'), definition)).toThrow(
      /There is no account for Fireworks/,
    );
  });
});
