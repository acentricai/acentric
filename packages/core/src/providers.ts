// Resolving an agent's per-provider configuration: which providers it allows, what provider
// options and compaction numbers apply for a given provider, and whether a provider fits an
// agent's definition on this engine.

import type { Providers } from '@acentric/ai';
import type { AgentDefinition, ProviderFields, ProviderId } from '@acentric/protocol';

/**
 * The effective provider options for `provider` on `definition`: top-level defaults merged with
 * that provider's overrides, with any field explicitly set to `false` omitted.
 */
export function effectiveProviderOptions(
  definition: AgentDefinition,
  provider: ProviderId,
): ProviderFields | undefined {
  const base = definition.providerOptions;
  const override = definition.providerConfigs?.[provider]?.options;
  if (base === undefined && override === undefined) return undefined;
  const merged: { [key: string]: ProviderFields[string] } = { ...base };
  for (const [key, value] of Object.entries(override ?? {})) {
    if (value === false) delete merged[key];
    else merged[key] = value;
  }
  return Object.keys(merged).length === 0 ? undefined : merged;
}

/**
 * The compaction numbers for `modelId` on `provider`: the provider's own override when present,
 * otherwise the agent's top-level setting for that model.
 */
export function effectiveCompaction(
  definition: AgentDefinition,
  provider: ProviderId,
  modelId: string,
): { readonly threshold?: number | undefined; readonly reserve?: number | undefined } | undefined {
  return (
    definition.providerConfigs?.[provider]?.compactionSettings?.[modelId] ??
    definition.compactionSettings?.[modelId]
  );
}

/**
 * What is wrong with running an actor on `provider` against `definition` on an engine with
 * `providers`, or undefined when it fits.
 */
export function providerRuleUnmet(
  definition: AgentDefinition,
  provider: ProviderId,
  providers: Providers,
  version?: number,
):
  | { readonly kind: 'disallowed' | 'unsupported' | 'invalid_options'; readonly reason: string }
  | undefined {
  const of = version === undefined ? 'the agent' : `version ${String(version)} of the agent`;
  if (!definition.providers.includes(provider)) {
    return {
      kind: 'disallowed',
      reason: `The provider ${provider} is not allowed by ${of}: it allows ${definition.providers.join(', ')}`,
    };
  }
  if (!providers.has(provider)) {
    const has = providers.list().map((one) => one.id);
    return {
      kind: 'unsupported',
      reason: `The provider ${provider} is not enabled on this engine: it has ${has.join(', ')}`,
    };
  }
  try {
    providers.get(provider).parseOptions(effectiveProviderOptions(definition, provider));
  } catch (error) {
    return {
      kind: 'invalid_options',
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  return undefined;
}
