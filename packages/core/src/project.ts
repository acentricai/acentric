// Projecting an actor's stored conversation into what its current provider and account can
// be sent. Stored messages in the database are never mutated.
//
// When every message and compaction already belongs to the actor's current `(provider, account)`,
// this returns the exact native conversation with zero extra transformation. When an actor has
// switched providers (or accounts with an incompatible provider compaction), foreign messages
// are projected via `read()` -> `encode()`, incompatible compactions are adapted or skipped,
// and unsupported historical media degrades to text placeholders.

import type { AnswerView, ToolCall } from '@acentric/ai';
import type {
  AccountId,
  AssistantMessage,
  ContentPart,
  Message,
  ProviderId,
  ToolResultMessage,
  UserMessage,
} from '@acentric/protocol';

import type { Entry } from './compaction.ts';
import { SUMMARY_PREFIX, SUMMARY_SUFFIX, summaryIn } from './compaction.ts';
import { asSent } from './sent.ts';
import type { StoredCompaction } from './state.ts';

/** Provider-specific capabilities relevant when projecting history across providers. */
export type TargetCapabilities = {
  readonly files: boolean;
  readonly fileIds: boolean;
  readonly images: boolean;
};

/** What projection needs of the engine's providers. */
export type ProjectionHost = {
  read(message: AssistantMessage): AnswerView;
  encode(
    provider: ProviderId,
    view: { readonly text: string; readonly toolCalls: readonly ToolCall[] },
    model: string,
  ): AssistantMessage | undefined;
  withoutReasoning(provider: ProviderId, message: AssistantMessage): AssistantMessage;
};

export type StoredEntry = { readonly seq: number; readonly message: Message };

export type ProjectedView = {
  readonly entries: Entry[];
  /**
   * True when the view contains projected foreign messages or fell back past an unreadable
   * compaction, so token size should be estimated from the projected view rather than relying
   * solely on an earlier provider's reported usage.
   */
  readonly mixed: boolean;
};

/** Tool call IDs accepted by all providers (Anthropic's strictest constraint). */
const SAFE_CALL_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** A system message carrying provider-owned fields (e.g. Anthropic `output_config`). */
const isProviderSystem = (message: Message): boolean =>
  message.role === 'system' && message.providerOptions !== undefined;

/** The provider that wrote an `older` or `all` compaction, read off its metadata or replacement. */
function compactionProvider(compaction: StoredCompaction): ProviderId | undefined {
  if (compaction.provider !== undefined) return compaction.provider;
  for (const message of compaction.replacement) {
    if (message.role === 'assistant' || message.role === 'native') return message.provider;
  }
  return undefined;
}

/** Whether a provider-native compaction can be sent verbatim to `(provider, account)`. */
function sameCompactionOrigin(
  compaction: StoredCompaction,
  provider: ProviderId,
  account: AccountId | null,
): boolean {
  const originProvider = compactionProvider(compaction);
  if (originProvider !== undefined && originProvider !== provider) return false;
  if (compaction.account !== undefined && compaction.account !== account) return false;
  return true;
}

/** Wraps readable text from a foreign compaction block into a portable `<summary>` user message. */
function portableSummary(text: string): UserMessage {
  return {
    role: 'user',
    content: [{ type: 'text', text: SUMMARY_PREFIX + text + SUMMARY_SUFFIX }],
    metadata: { compaction: 'summary' },
  };
}

/**
 * Picks the newest usable compaction for `(provider, account)`:
 * - `summary`: always portable.
 * - `older` / `all` from the same `(provider, account)`: used verbatim.
 * - `older` from another `(provider, account)`: converted to a portable `<summary>` when readable.
 * - `all` from another `(provider, account)`: opaque encrypted blob, skipped in favor of earlier
 *   usable compactions (or full history from seq 1 if none).
 */
export function selectCompaction(
  compactions: readonly StoredCompaction[],
  provider: ProviderId,
  account: AccountId | null,
): {
  readonly replacement: readonly Message[];
  readonly keepFromSeq: number;
  readonly adapted: boolean;
} {
  let skipped = false;
  for (const compaction of compactions) {
    if (compaction.kind === 'summary') {
      return {
        replacement: compaction.replacement,
        keepFromSeq: compaction.keepFromSeq,
        adapted: skipped,
      };
    }
    if (sameCompactionOrigin(compaction, provider, account)) {
      return {
        replacement: compaction.replacement,
        keepFromSeq: compaction.keepFromSeq,
        adapted: skipped,
      };
    }
    if (compaction.kind === 'older') {
      const readable = compaction.replacement.map(summaryIn).find((text) => text !== undefined);
      if (readable !== undefined) {
        return {
          replacement: [portableSummary(readable)],
          keepFromSeq: compaction.keepFromSeq,
          adapted: true,
        };
      }
    }
    skipped = true;
  }
  return { replacement: [], keepFromSeq: 1, adapted: skipped };
}

/** Degrades media parts unsupported by `target` into text placeholders. */
function degradeParts(
  content: readonly ContentPart[],
  target: { readonly provider: ProviderId; readonly capabilities: TargetCapabilities },
  foreignMedia: boolean,
): ContentPart[] {
  let changed = false;
  const next = content.map((part): ContentPart => {
    if (part.type === 'file') {
      if (!target.capabilities.files) {
        changed = true;
        const name = part.filename === undefined ? 'file' : `file ${part.filename}`;
        return { type: 'text', text: `[${name} omitted: not supported by ${target.provider}]` };
      }
      if (part.source.type === 'file_id' && (foreignMedia || !target.capabilities.fileIds)) {
        changed = true;
        return {
          type: 'text',
          text: `[provider file omitted: not available on ${target.provider}]`,
        };
      }
    }
    if (part.type === 'image') {
      if (!target.capabilities.images) {
        changed = true;
        return { type: 'text', text: '[image omitted: not supported by this model]' };
      }
      if (part.source.type === 'file_id' && (foreignMedia || !target.capabilities.fileIds)) {
        changed = true;
        return {
          type: 'text',
          text: `[provider image omitted: not available on ${target.provider}]`,
        };
      }
    }
    return part;
  });
  return changed ? next : [...content];
}

/** Whether a provider-specific `system` message (like Anthropic `output_config`) belongs to `provider`. */
function isOwnProviderSystem(message: Message, provider: ProviderId): boolean {
  const tagged = message.metadata?.['provider'];
  if (typeof tagged === 'string') return tagged === provider;
  // Legacy untagged provider system messages: only Anthropic used `output_config`.
  if (message.role === 'system' && message.providerOptions?.['output_config'] !== undefined) {
    return provider === 'anthropic';
  }
  return true;
}

/** Projects stored conversation entries and compactions for `target`. */
export function projectConversation(given: {
  readonly target: {
    readonly provider: ProviderId;
    readonly account: AccountId | null;
    readonly modelId: string;
    readonly capabilities: TargetCapabilities;
  };
  readonly compactions: readonly StoredCompaction[];
  readonly conversation: readonly StoredEntry[];
  readonly reasoningFrom: number;
  readonly host: ProjectionHost;
}): ProjectedView {
  const { target, compactions, conversation, reasoningFrom, host } = given;
  const { replacement, keepFromSeq, adapted } = selectCompaction(
    compactions,
    target.provider,
    target.account,
  );
  const kept = conversation.filter(({ seq }) => seq >= keepFromSeq);

  // Fast path: when no compaction was adapted and every message already belongs to target.provider,
  // pass messages through identically to the single-provider path.
  const hasForeign =
    adapted ||
    replacement.some(
      (message) =>
        ((message.role === 'assistant' || message.role === 'native') &&
          message.provider !== target.provider) ||
        (isProviderSystem(message) && !isOwnProviderSystem(message, target.provider)),
    ) ||
    kept.some(
      ({ message }) =>
        ((message.role === 'assistant' || message.role === 'native') &&
          message.provider !== target.provider) ||
        (isProviderSystem(message) && !isOwnProviderSystem(message, target.provider)),
    );

  if (!hasForeign) {
    return {
      mixed: false,
      entries: [
        ...replacement.map((message): Entry => ({ message })),
        ...kept.map(({ seq, message }): Entry => ({
          seq,
          message:
            seq < reasoningFrom && message.role === 'assistant'
              ? host.withoutReasoning(target.provider, message)
              : asSent(message),
        })),
      ],
    };
  }

  const raw: Entry[] = [
    ...replacement.map((message): Entry => ({ message })),
    ...kept.map(({ seq, message }): Entry => ({ seq, message })),
  ];

  const entries: Entry[] = [];
  const idMap = new Map<string, string>();
  const foreignCallIds = new Set<string>();
  const keptCallIds = new Set<string>();
  let remapped = 0;

  const mapCallId = (id: string): string => {
    if (SAFE_CALL_ID.test(id)) return id;
    let mapped = idMap.get(id);
    if (mapped === undefined) {
      remapped += 1;
      mapped = `tc_${String(remapped)}`;
      idMap.set(id, mapped);
    }
    return mapped;
  };

  for (const entry of raw) {
    const { seq, message } = entry;
    const withSeq = (projected: Message): Entry =>
      seq === undefined ? { message: projected } : { seq, message: projected };

    switch (message.role) {
      case 'custom':
        continue;

      case 'native':
        if (message.provider === target.provider) entries.push(withSeq(message));
        continue;

      case 'system': {
        if (isProviderSystem(message)) {
          if (isOwnProviderSystem(message, target.provider)) entries.push(withSeq(message));
          continue;
        }
        const sent = asSent(message);
        if (sent.role === 'user') {
          const content = degradeParts(sent.content, target, true);
          entries.push(withSeq({ ...sent, content }));
        } else {
          entries.push(withSeq(sent));
        }
        continue;
      }

      case 'user': {
        const sent = asSent(message) as UserMessage;
        const content = degradeParts(sent.content, target, true);
        entries.push(withSeq({ ...sent, content }));
        continue;
      }

      case 'assistant': {
        if (message.provider === target.provider) {
          const out =
            seq !== undefined && seq < reasoningFrom
              ? host.withoutReasoning(target.provider, message)
              : message;
          for (const call of host.read(out).toolCalls) keptCallIds.add(call.id);
          entries.push(withSeq(out));
          continue;
        }
        // Foreign assistant compaction block with readable text (e.g. Anthropic): turn into portable summary.
        const readable = summaryIn(message);
        if (readable !== undefined) {
          entries.push(withSeq(portableSummary(readable)));
          continue;
        }
        const view = host.read(message);
        const normalizedCalls = view.toolCalls.map((call) => {
          foreignCallIds.add(call.id);
          return { id: mapCallId(call.id), name: call.name, arguments: call.arguments };
        });
        const encoded = host.encode(
          target.provider,
          { text: view.text, toolCalls: normalizedCalls },
          target.modelId,
        );
        // A call that could not be encoded is not sent, and so neither are its results.
        if (encoded === undefined) continue;
        for (const call of normalizedCalls) keptCallIds.add(call.id);
        entries.push(withSeq(encoded));
        continue;
      }

      case 'tool_result': {
        const isForeign = foreignCallIds.has(message.toolCallId);
        const mappedId = idMap.get(message.toolCallId) ?? message.toolCallId;
        if (isForeign && !keptCallIds.has(mappedId)) continue;
        const sent = asSent(message) as ToolResultMessage;
        const content = degradeParts(sent.content, target, true);
        if (isForeign) {
          const { providerOptions: _dropped, toolType: _droppedType, ...clean } = sent;
          entries.push(withSeq({ ...clean, toolCallId: mappedId, content }));
        } else {
          entries.push(withSeq({ ...sent, content }));
        }
        continue;
      }
    }
  }

  return { entries, mixed: true };
}
