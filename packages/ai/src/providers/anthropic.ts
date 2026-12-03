// Anthropic, on an API key.

import type { ModelCost, ModelInfo } from '../catalog.ts';
import { httpFailure } from '../anthropic/errors.ts';
import { outputText, reasoningSummary, toolCalls } from '../anthropic/read.ts';
import { LABEL, MESSAGES_API, PROVIDER, betasOf, buildBody } from '../anthropic/request.ts';
import { readAnswer } from '../anthropic/response.ts';
import { assemble } from '../anthropic/stream.ts';
import { checkCredential, post } from '../http.ts';
import { effortOf, onlyOptions, readWebSearch, withoutTypes } from '../provider.ts';
import type { Provider } from '../provider.ts';

/** Where Anthropic's API is. */
export const ANTHROPIC_API_URL = 'https://api.anthropic.com';
const VERSION = '2023-06-01';

// Standard prices in US dollars for a million tokens, from Anthropic's pricing and model
// pages, as of November 2026. Writing to the cache costs 1.25 times the input price for five
// minutes and twice for an hour. Only Haiku has a long-context price: for the whole request
// once the prompt is over 100,000 tokens.
function cost(
  input: number,
  output: number,
  cacheWrite: number,
  cacheWrite1h: number,
  cacheRead: number,
): ModelCost {
  return { input, output, cacheWrite, cacheWrite1h, cacheRead };
}

// Each of these keeps its thinking from one turn to the next, and ties it to what came before
// it: Fable refuses thinking from before a change, and the others may (Anthropic's "Prefix
// checks on thinking blocks", November 2026).
const LIMITS = {
  contextWindow: 1_000_000,
  maxOutputTokens: 128_000,
  input: ['text', 'image', 'file'],
  bindsReasoning: true,
} as const;

export const ANTHROPIC_MODELS: readonly ModelInfo[] = [
  {
    id: 'claude-fable-5-2',
    name: 'Claude Fable 5.2',
    ...LIMITS,
    pricing: { base: cost(8, 40, 10, 16, 0.2) },
  },
  {
    id: 'claude-opus-5-5',
    name: 'Claude Opus 5.5',
    ...LIMITS,
    pricing: { base: cost(4, 20, 5, 8, 0.2) },
  },
  {
    id: 'claude-sonnet-5-5',
    name: 'Claude Sonnet 5.5',
    ...LIMITS,
    pricing: { base: cost(2, 10, 2.5, 4, 0.1) },
  },
  {
    id: 'claude-haiku-5-5',
    name: 'Claude Haiku 5.5',
    ...LIMITS,
    pricing: {
      base: cost(0.1, 0.5, 0.125, 0.2, 0.01),
      tiers: [{ aboveInputTokens: 100_000, cost: cost(0.5, 2.5, 0.625, 1, 0.05) }],
    },
  },
];

/** Every level is sent as itself. */
const EFFORTS = { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' };

/**
 * Anthropic, its API at `base`: https://api.anthropic.com, or for tests, a stand-in that answers
 * as it does.
 */
export function anthropicAt(base: string): Provider {
  const api = base.replace(/\/+$/, '');
  return {
    id: PROVIDER,
    label: LABEL,
    credentials: ['api_key'],
    models: ANTHROPIC_MODELS,
    defaultModel: 'claude-opus-5-5',
    // A model that is not known here is a newer one, and the newer ones all do.
    bindsReasoning: true,

    parseOptions(given) {
      const asked = onlyOptions(given, ['webSearch'], LABEL);
      const search = readWebSearch(asked['webSearch'], LABEL);
      return search === undefined ? {} : { webSearch: search as never };
    },

    runner(settings) {
      const { credential } = settings;
      if (credential.type !== 'api_key') throw new TypeError('Anthropic is called with an API key');
      return {
        async run(step, signal) {
          const body = buildBody(step, ANTHROPIC_MODELS);
          const betas = betasOf(body);
          const answer = await post({
            label: LABEL,
            provider: PROVIDER,
            url: `${api}/v1/messages`,
            headers: {
              'x-api-key': credential.apiKey,
              'anthropic-version': VERSION,
              ...(betas.length > 0 ? { 'anthropic-beta': betas.join(',') } : {}),
            },
            body,
            signal,
            streamed: true,
            ...(settings.fetch === undefined ? {} : { fetch: settings.fetch }),
          });
          if (answer.status < 200 || answer.status >= 300) throw httpFailure(answer);
          return readAnswer(step, assemble(answer.text), ANTHROPIC_MODELS);
        },
      };
    },

    check(settings) {
      const { credential } = settings;
      if (credential.type !== 'api_key') throw new TypeError('Anthropic is called with an API key');
      return checkCredential({
        label: LABEL,
        provider: PROVIDER,
        url: `${api}/v1/models?limit=1`,
        headers: { 'x-api-key': credential.apiKey, 'anthropic-version': VERSION },
        ...(settings.fetch === undefined ? {} : { fetch: settings.fetch }),
      });
    },

    withoutReasoning: (message) => withoutTypes(message, ['thinking', 'redacted_thinking']),

    // It summarizes the older part, on request: one signed block, which the recent turns follow.
    compacts: 'older',
    compacted(message) {
      const blocks = message.content.filter(
        (block) => block['type'] === 'compaction' && typeof block['content'] === 'string',
      );
      return blocks.length === 1 ? { ...message, content: blocks } : undefined;
    },

    // A system message that says nothing, and sets the effort from where it is.
    reasoningChange: (_model, reasoning) => ({
      role: 'system',
      content: [],
      providerOptions: { output_config: { effort: effortOf(EFFORTS, reasoning) } },
    }),

    read: (message) => ({
      text: outputText(message.content),
      reasoning: reasoningSummary(message.content),
      toolCalls: toolCalls(message.content),
    }),

    capabilities: { files: true, fileIds: true },

    encode({ text, toolCalls: calls }, model) {
      const content = [
        ...(text === '' ? [] : [{ type: 'text', text }]),
        ...calls.map((call) => ({
          type: 'tool_use',
          id: call.id,
          name: call.name,
          input:
            typeof call.arguments === 'object' &&
            call.arguments !== null &&
            !Array.isArray(call.arguments)
              ? call.arguments
              : {},
        })),
      ];
      return content.length === 0
        ? undefined
        : { role: 'assistant', provider: PROVIDER, api: MESSAGES_API, model, content };
    },
  };
}

/** Anthropic, at its own API. */
export const anthropic: Provider = anthropicAt(ANTHROPIC_API_URL);
