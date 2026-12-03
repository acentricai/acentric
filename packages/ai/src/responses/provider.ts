// A provider on the Responses format, made from its profile.

import type { AssistantMessage, ProviderFields } from '@acentric/protocol';

import { checkCredential, post } from '../http.ts';
import { withoutTypes } from '../provider.ts';
import type { CredentialType, Provider, RunnerSettings, SignInFlow } from '../provider.ts';
import type { ModelRunner } from '../runner.ts';
import { httpFailure } from './errors.ts';
import type { ResponsesProfile } from './profile.ts';
import { outputText, reasoningSummary, toolCalls } from './read.ts';
import { RESPONSES_API, buildBody } from './request.ts';
import { readAnswer } from './response.ts';
import { assemble } from './stream.ts';

export function responsesRunner(profile: ResponsesProfile, settings: RunnerSettings): ModelRunner {
  return {
    async run(step, signal) {
      const answer = await post({
        label: profile.label,
        provider: profile.id,
        url: profile.url,
        headers: {
          ...profile.headers(settings.credential),
          ...(profile.sessionHeader === undefined || step.session === undefined
            ? {}
            : { [profile.sessionHeader]: step.session }),
        },
        body: buildBody(step, profile),
        signal,
        streamed: profile.streams,
        ...(settings.fetch === undefined ? {} : { fetch: settings.fetch }),
      });
      if (answer.status < 200 || answer.status >= 300) throw httpFailure(profile, answer);
      const response = profile.streams
        ? assemble(answer.text, profile.id, profile.label)
        : answer.body;
      return readAnswer(step, response, profile);
    },
  };
}

export function responsesProvider(
  profile: ResponsesProfile,
  more: {
    readonly credentials: readonly CredentialType[];
    readonly defaultModel: string;
    readonly bindsReasoning: boolean;
    parseOptions(given: unknown): ProviderFields;
    /** How its accounts are signed in, for a provider whose accounts are not made with a key. */
    readonly signIn?: SignInFlow;
  },
): Provider {
  const change = profile.reasoningChange?.bind(profile);
  const { modelsUrl } = profile;
  return {
    id: profile.id,
    label: profile.label,
    credentials: more.credentials,
    models: profile.models,
    defaultModel: more.defaultModel,
    bindsReasoning: more.bindsReasoning,
    withoutReasoning: (message) => withoutTypes(message, ['reasoning']),
    ...(profile.plan === true ? { plan: true as const } : {}),
    ...(more.signIn === undefined ? {} : { signIn: more.signIn }),
    ...(profile.compacts === undefined
      ? {}
      : {
          // It compacts all it is sent: one opaque item, which carries what the model knew.
          compacts: 'all' as const,
          compacted(message: AssistantMessage): AssistantMessage | undefined {
            const items = message.content.filter((item) => item['type'] === 'compaction');
            // Compacted on the server before it answered: the first stands for all it was
            // sent, and any after it for that and the answer, which is no part of it.
            const [first] = items;
            if (profile.compacts === 'threshold') {
              return first === undefined ? undefined : { ...message, content: [first] };
            }
            return items.length === 1 ? { ...message, content: items } : undefined;
          },
        }),
    ...(modelsUrl === undefined
      ? {}
      : {
          check: (settings) =>
            checkCredential({
              label: profile.label,
              provider: profile.id,
              url: modelsUrl,
              headers: profile.headers(settings.credential),
              ...(settings.fetch === undefined ? {} : { fetch: settings.fetch }),
            }),
        }),
    ...(change === undefined
      ? {}
      : {
          reasoningChange: (model, reasoning) => ({
            role: 'native',
            provider: profile.id,
            api: RESPONSES_API,
            content: [change(model, reasoning)],
          }),
        }),
    parseOptions: (given) => more.parseOptions(given),
    runner: (settings) => responsesRunner(profile, settings),
    read: (message) => ({
      text: outputText(message.content),
      reasoning: reasoningSummary(message.content),
      toolCalls: toolCalls(message.content),
    }),
    capabilities: { files: profile.files, fileIds: profile.fileIds },
    encode({ text, toolCalls: calls }, model) {
      const content = [
        ...(text === ''
          ? []
          : [
              {
                type: 'message',
                role: 'assistant',
                status: 'completed',
                content: [{ type: 'output_text', text }],
              },
            ]),
        ...calls.map((call) => ({
          type: 'function_call',
          call_id: call.id,
          name: call.name,
          arguments:
            typeof call.arguments === 'string'
              ? call.arguments
              : JSON.stringify(call.arguments ?? {}),
          status: 'completed',
        })),
      ];
      return content.length === 0
        ? undefined
        : { role: 'assistant', provider: profile.id, api: RESPONSES_API, model, content };
    },
  };
}
