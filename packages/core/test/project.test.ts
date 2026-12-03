// Cross-provider conversation projection: lossless pass-through when unchanged, and clean
// wire-format translation, compaction adaptation, ID normalization, and media degradation when
// an actor switches providers or accounts.

import { describe, expect, it } from 'vitest';

import { anthropic, builtInProviders, chatgpt, fireworks, openai } from '@acentric/ai';
import type { AccountId, AssistantMessage, Message } from '@acentric/protocol';

import { projectConversation, selectCompaction } from '../src/project.ts';
import type { ProjectionHost, StoredEntry } from '../src/project.ts';
import type { StoredCompaction } from '../src/state.ts';

const providers = builtInProviders();

const host: ProjectionHost = {
  read: (message) =>
    providers.has(message.provider)
      ? providers.get(message.provider).read(message)
      : { text: '', reasoning: [], toolCalls: [] },
  encode: (provider, view, model) =>
    providers.has(provider) ? providers.get(provider).encode?.(view, model) : undefined,
  withoutReasoning: (provider, message) =>
    providers.has(provider) ? providers.get(provider).withoutReasoning(message) : message,
};

const capsOf = (providerId: string, modelId: string) => {
  const provider = providers.get(providerId);
  const model = provider.models.find((one) => one.id === modelId);
  return {
    files: provider.capabilities?.files ?? true,
    fileIds: provider.capabilities?.fileIds ?? true,
    images: model?.input === undefined ? true : model.input.includes('image'),
  };
};

const ACC_A = 'acc_00000000000000000000000001' as AccountId;
const ACC_B = 'acc_00000000000000000000000002' as AccountId;

describe('projectConversation', () => {
  it('passes native messages and compactions through untouched when provider and account are unchanged', () => {
    const nativeReasoning: AssistantMessage = {
      role: 'assistant',
      provider: 'anthropic',
      api: 'anthropic-messages',
      model: 'claude-opus-5-5',
      content: [
        { type: 'thinking', thinking: 'step by step', signature: 'sig-1' },
        { type: 'text', text: 'Done.' },
      ],
    };
    const effortChange: Message = {
      role: 'system',
      content: [],
      providerOptions: { output_config: { effort: 'high' } },
      metadata: { provider: 'anthropic' },
    };
    const signedCompaction: StoredCompaction = {
      kind: 'older',
      atSeq: 1,
      keepFromSeq: 2,
      tokensBefore: 100_000,
      reason: 'threshold',
      provider: 'anthropic',
      account: ACC_A,
      createdAt: 1,
      replacement: [
        {
          role: 'assistant',
          provider: 'anthropic',
          api: 'anthropic-messages',
          model: 'claude-opus-5-5',
          content: [{ type: 'compaction', content: 'Earlier summary.', signature: 'sig-c' }],
        },
      ],
    };
    const conversation: StoredEntry[] = [
      { seq: 2, message: { role: 'user', content: [{ type: 'text', text: 'Hi' }] } },
      { seq: 3, message: nativeReasoning },
      { seq: 4, message: effortChange },
    ];

    const projected = projectConversation({
      target: {
        provider: 'anthropic',
        account: ACC_A,
        modelId: 'claude-opus-5-5',
        capabilities: capsOf('anthropic', 'claude-opus-5-5'),
      },
      compactions: [signedCompaction],
      conversation,
      reasoningFrom: 1,
      host,
    });

    expect(projected.mixed).toBe(false);
    expect(projected.entries.map((entry) => entry.message)).toEqual([
      signedCompaction.replacement[0],
      conversation[0]?.message,
      nativeReasoning,
      effortChange,
    ]);
  });

  it('projects Anthropic turns (text + tool calls + signed compaction) cleanly to OpenAI Responses', () => {
    const conversation: StoredEntry[] = [
      { seq: 1, message: { role: 'user', content: [{ type: 'text', text: 'Check order 42.' }] } },
      {
        seq: 2,
        message: {
          role: 'assistant',
          provider: 'anthropic',
          api: 'anthropic-messages',
          model: 'claude-opus-5-5',
          content: [
            { type: 'thinking', thinking: 'hidden thought', signature: 'sig-1' },
            { type: 'text', text: 'Looking it up.' },
            { type: 'tool_use', id: 'toolu_1', name: 'lookup', input: { id: 42 } },
          ],
        },
      },
      {
        seq: 3,
        message: {
          role: 'tool_result',
          toolCallId: 'toolu_1',
          toolName: 'lookup',
          content: [{ type: 'text', text: 'Refunded twice.' }],
          providerOptions: { toolset_name: 'orders' },
        },
      },
      {
        seq: 4,
        message: {
          role: 'system',
          content: [],
          providerOptions: { output_config: { effort: 'max' } },
          metadata: { provider: 'anthropic' },
        },
      },
    ];
    const anthropicCompaction: StoredCompaction = {
      kind: 'older',
      atSeq: 1,
      keepFromSeq: 2,
      tokensBefore: 100_000,
      reason: 'threshold',
      provider: 'anthropic',
      account: ACC_A,
      createdAt: 1,
      replacement: [
        {
          role: 'assistant',
          provider: 'anthropic',
          api: 'anthropic-messages',
          model: 'claude-opus-5-5',
          content: [{ type: 'compaction', content: 'Order 42 was requested.', signature: 'sig-c' }],
        },
      ],
    };

    const projected = projectConversation({
      target: {
        provider: 'openai',
        account: ACC_B,
        modelId: 'gpt-6.2-sol',
        capabilities: capsOf('openai', 'gpt-6.2-sol'),
      },
      compactions: [anthropicCompaction],
      conversation,
      reasoningFrom: 5,
      host,
    });

    expect(projected.mixed).toBe(true);
    // 1) Anthropic signed compaction became a portable <summary> user message.
    expect(projected.entries[0]?.message).toMatchObject({
      role: 'user',
      metadata: { compaction: 'summary' },
    });
    expect(
      projected.entries[0]?.message.role === 'user' &&
        projected.entries[0].message.content[0]?.type === 'text'
        ? projected.entries[0].message.content[0].text
        : '',
    ).toContain('Order 42 was requested.');

    // 2) Anthropic assistant message projected to OpenAI Responses format without thinking.
    expect(projected.entries[1]?.message).toEqual({
      role: 'assistant',
      provider: 'openai',
      api: 'openai-responses',
      model: 'gpt-6.2-sol',
      content: [
        {
          type: 'message',
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'output_text', text: 'Looking it up.' }],
        },
        {
          type: 'function_call',
          call_id: 'toolu_1',
          name: 'lookup',
          arguments: '{"id":42}',
          status: 'completed',
        },
      ],
    });

    // 3) Tool result has Anthropic's providerOptions stripped.
    expect(projected.entries[2]?.message).toEqual({
      role: 'tool_result',
      toolCallId: 'toolu_1',
      toolName: 'lookup',
      content: [{ type: 'text', text: 'Refunded twice.' }],
    });

    // 4) Anthropic effort-change system message was dropped.
    expect(projected.entries).toHaveLength(3);
  });

  it('normalizes unsafe tool call IDs and skips OpenAI native items & opaque compactions when switching to Anthropic', () => {
    const opaque: StoredCompaction = {
      kind: 'all',
      atSeq: 2,
      keepFromSeq: 3,
      tokensBefore: 120_000,
      reason: 'threshold',
      provider: 'openai',
      account: ACC_A,
      createdAt: 2,
      replacement: [
        {
          role: 'assistant',
          provider: 'openai',
          api: 'openai-responses',
          model: 'gpt-6.2-sol',
          content: [{ type: 'compaction', encrypted_content: 'gAAAA-opaque' }],
        },
      ],
    };
    const conversation: StoredEntry[] = [
      { seq: 1, message: { role: 'user', content: [{ type: 'text', text: 'First turn.' }] } },
      {
        seq: 2,
        message: {
          role: 'native',
          provider: 'openai',
          api: 'openai-responses',
          content: [{ type: 'configuration_update', reasoning: { effort: 'high' } }],
        },
      },
      {
        seq: 3,
        message: {
          role: 'assistant',
          provider: 'openai',
          api: 'openai-responses',
          model: 'gpt-6.2-sol',
          content: [
            { type: 'reasoning', encrypted_content: 'enc-r' },
            {
              type: 'function_call',
              call_id: 'call:with|bad.chars',
              name: 'lookup',
              arguments: '{"id":7}',
              status: 'completed',
            },
          ],
        },
      },
      {
        seq: 4,
        message: {
          role: 'tool_result',
          toolCallId: 'call:with|bad.chars',
          toolName: 'lookup',
          content: [{ type: 'text', text: 'Found 7.' }],
          providerOptions: { caller: { type: 'direct' } },
        },
      },
    ];

    // Switching to Anthropic skips OpenAI's opaque compaction and falls back to seq 1!
    expect(selectCompaction([opaque], 'anthropic', ACC_B)).toEqual({
      replacement: [],
      keepFromSeq: 1,
      adapted: true,
    });
    // Even on the same provider (openai), switching accounts skips the old account's opaque blob!
    expect(selectCompaction([opaque], 'openai', ACC_B)).toEqual({
      replacement: [],
      keepFromSeq: 1,
      adapted: true,
    });
    // Same provider + same account keeps the opaque compaction verbatim!
    expect(selectCompaction([opaque], 'openai', ACC_A)).toEqual({
      replacement: opaque.replacement,
      keepFromSeq: 3,
      adapted: false,
    });

    const projected = projectConversation({
      target: {
        provider: 'anthropic',
        account: ACC_B,
        modelId: 'claude-opus-5-5',
        capabilities: capsOf('anthropic', 'claude-opus-5-5'),
      },
      compactions: [opaque],
      conversation,
      reasoningFrom: 5,
      host,
    });

    expect(projected.entries.map((entry) => entry.message)).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'First turn.' }] },
      {
        role: 'assistant',
        provider: 'anthropic',
        api: 'anthropic-messages',
        model: 'claude-opus-5-5',
        content: [{ type: 'tool_use', id: 'tc_1', name: 'lookup', input: { id: 7 } }],
      },
      {
        role: 'tool_result',
        toolCallId: 'tc_1',
        toolName: 'lookup',
        content: [{ type: 'text', text: 'Found 7.' }],
      },
    ]);
  });

  it('degrades unsupported files, provider file_ids, and images on the target provider/model', () => {
    const conversation: StoredEntry[] = [
      {
        seq: 1,
        message: {
          role: 'user',
          content: [
            { type: 'text', text: 'Read this:' },
            {
              type: 'file',
              filename: 'spec.pdf',
              source: { type: 'base64', mediaType: 'application/pdf', data: 'AAAA' },
            },
            { type: 'image', source: { type: 'base64', mediaType: 'image/png', data: 'BBBB' } },
            { type: 'image', source: { type: 'file_id', id: 'file_123' } },
          ],
        },
      },
      {
        seq: 2,
        message: {
          role: 'assistant',
          provider: 'openai',
          api: 'openai-responses',
          model: 'gpt-6.2-sol',
          content: [
            {
              type: 'message',
              role: 'assistant',
              status: 'completed',
              content: [{ type: 'output_text', text: 'Read it.' }],
            },
          ],
        },
      },
    ];

    // Fireworks GLM 5.3 has files: false, fileIds: false, and text-only input (no images).
    const projected = projectConversation({
      target: {
        provider: 'fireworks',
        account: ACC_B,
        modelId: 'accounts/fireworks/models/glm-5p3',
        capabilities: capsOf('fireworks', 'accounts/fireworks/models/glm-5p3'),
      },
      compactions: [],
      conversation,
      reasoningFrom: 3,
      host,
    });

    expect(projected.entries[0]?.message).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: 'Read this:' },
        { type: 'text', text: '[file spec.pdf omitted: not supported by fireworks]' },
        { type: 'text', text: '[image omitted: not supported by this model]' },
        { type: 'text', text: '[image omitted: not supported by this model]' },
      ],
    });
    // Ensure providers expose capabilities cleanly.
    expect(anthropic.capabilities).toEqual({ files: true, fileIds: true });
    expect(openai.capabilities).toEqual({ files: true, fileIds: true });
    expect(chatgpt.capabilities).toEqual({ files: true, fileIds: false });
    expect(fireworks.capabilities).toEqual({ files: false, fileIds: false });
  });

  it('leaves out the results of a foreign call that its target provider could not encode', () => {
    const conversation: StoredEntry[] = [
      { seq: 1, message: { role: 'user', content: [{ type: 'text', text: 'Check order 42.' }] } },
      {
        seq: 2,
        message: {
          role: 'assistant',
          provider: 'anthropic',
          api: 'anthropic-messages',
          model: 'claude-opus-5-5',
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'lookup', input: { id: 42 } }],
        },
      },
      {
        seq: 3,
        message: {
          role: 'tool_result',
          toolCallId: 'toolu_1',
          toolName: 'lookup',
          content: [{ type: 'text', text: 'Refunded twice.' }],
        },
      },
    ];

    const projected = projectConversation({
      target: {
        provider: 'openai',
        account: ACC_A,
        modelId: 'gpt-5.5',
        capabilities: { files: true, fileIds: true, images: true },
      },
      compactions: [],
      conversation,
      reasoningFrom: 1,
      // A provider that encodes nothing of another's.
      host: { ...host, encode: () => undefined },
    });

    expect(projected.entries.map((entry) => entry.message.role)).toEqual(['user']);
  });
});
