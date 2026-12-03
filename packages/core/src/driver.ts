// The driver of one actor: it reads where the actor stands, does what is owed, and feeds what
// happened to the machine, until nothing is owed.
//
// While an actor has a driver, the driver holds everything of it the engine needs: its record,
// its mail and its conversation. The store is read once, when the driver is made, and from
// then on only written to. An actor with nothing owed gives its driver up, and is rows in the
// store and nothing else.
//
// In one process an actor has one driver, and a driver does one thing at a time, so no two
// steps of an actor race. The epoch in the store is for what the process cannot see: another
// process that thinks the actor its own.

import { ModelFailure } from '@acentric/ai';
import type { ModelAnswer, ModelStep } from '@acentric/ai';
import { contentPartSchema } from '@acentric/protocol';
import type {
  AccountId,
  Actor,
  ActorId,
  AgentDefinition,
  AgentId,
  AssistantMessage,
  ContentPart,
  DeploymentId,
  DeploymentRef,
  Input,
  Json,
  Message,
  Name,
  ProviderId,
  Reasoning,
  ToolResultMessage,
} from '@acentric/protocol';

import type { Access } from './accounts.ts';
import { UnknownBlob } from './blobs.ts';
import {
  MAX_COMPACTION_TRIES,
  NoSummary,
  estimateTokens,
  planAll,
  planChunkedSummary,
  planOlder,
  planSummary,
  tokensOf,
} from './compaction.ts';
import type { Entry, Plan, Reader } from './compaction.ts';
import { projectConversation } from './project.ts';
import type { ProjectionHost, TargetCapabilities } from './project.ts';
import { asSent } from './sent.ts';
import { NOTICE } from './tasks.ts';
import type { EngineTool, Tasks } from './tasks.ts';
import type { Blobs } from './blobs.ts';
import type { EventBus } from './bus.ts';
import {
  ActorArchived,
  ActorBusy,
  AgentNotFound,
  CodeUnavailable,
  CompactionFailed,
  Conflict,
  InvalidConfiguration,
  InvalidProvider,
  Unavailable,
  UnsupportedFeature,
} from './errors.ts';
import { contextOf as callContextOf, issuesText } from './executor.ts';
import { makeInstructions, makesInstructions } from './instructions.ts';
import type { CallContext, CallResult } from './executor.ts';
import type { Semaphore } from './limits.ts';
import { OutOfTurn, decide } from './machine.ts';
import type { MachineEvent, Rules } from './machine.ts';
import { applyChange } from './state.ts';
import { tell } from './observer.ts';
import type { EngineObserver, ToolKind } from './observer.ts';
import type { ActorPatch, ActorRecord, Change, OwedCall, StoredCompaction, Turn } from './state.ts';
import type { Store } from './store.ts';
import { offered } from './own-tool.ts';
import type { OwnTool } from './own-tool.ts';
import { effectiveProviderOptions } from './providers.ts';

/** The time, in milliseconds. */
export type Clock = () => number;

/** Waits `ms` milliseconds, or until `signal` is aborted, whichever is first. */
export type Timer = (ms: number, signal: AbortSignal) => Promise<void>;

/** What a driver is given of the engine it is part of. */
export type Host = {
  readonly store: Store;
  /**
   * What an actor's model is called with: a runner, and the model account it is of, when one
   * says. It rejects, with why, when the model cannot be called at all.
   */
  access(actor: Actor, definition: AgentDefinition): Promise<Access>;
  /** Calls a function of a deployment's code. The code is loaded first, if it is not. */
  call(
    deployment: DeploymentId,
    path: string,
    argument: Json,
    context: CallContext,
    signal: AbortSignal,
  ): Promise<CallResult>;
  /** The images and files of conversations, whose bytes are kept apart. */
  readonly blobs: Blobs;
  /** The work a model starts that may go on after its call. */
  readonly tasks: Tasks;
  readonly bus: EventBus;
  readonly clock: Clock;
  readonly timer: Timer;
  readonly rules: Rules;
  /** How many turns go on at once: a driver holds one of these while its actor is in a turn. */
  readonly slots: Semaphore;
  definition(deployment: DeploymentId): Promise<AgentDefinition>;
  /** The active deployment of an agent. Undefined when there is no such agent. */
  active(agent: AgentId): Promise<DeploymentRef | undefined>;
  /** The deployment of an agent with a version. Undefined when it has none. */
  version(agent: AgentId, version: number): Promise<DeploymentRef | undefined>;
  /** The engine's own tools that answer at once, which an actor's model is offered. */
  ownTools(actor: Actor, definition: AgentDefinition): readonly OwnTool[];
  /** Whether an actor is being stopped: no turn of its starts until it has been. */
  stopping(actor: ActorId): boolean;
  /**
   * The instructions an actor's model is sent: the harness's own, for what the actor has, and
   * then its agent's. `own` is the engine's tools the actor is offered, and `made` the actor's
   * own instructions, which its agent's code made for it: null for an agent whose are text.
   */
  instructions(
    actor: Actor,
    definition: AgentDefinition,
    own: readonly EngineTool[],
    made: string | null,
  ): string;
  /**
   * What names the instructions and tools the model is sent for a definition, with the
   * engine's own tools the actor is offered and the instructions as they are sent.
   */
  fingerprint(
    actor: Actor,
    definition: AgentDefinition,
    own: readonly EngineTool[],
    instructions: string,
  ): string;
  /** What is wrong with running `actor` on `definition` (for its provider), or undefined when it fits. */
  providerRuleUnmet(
    actor: Actor,
    definition: AgentDefinition,
    version?: number,
  ):
    | { readonly kind: 'disallowed' | 'unsupported' | 'invalid_options'; readonly reason: string }
    | undefined;
  /** Resolves an accounts patch for `actor` (validating accounts and filling default if cleared). */
  resolveAccounts(
    actor: Actor,
    changes: { readonly [provider: string]: AccountId | null },
  ): Promise<{
    readonly accounts: { [provider: string]: AccountId };
    readonly activeChanged: boolean;
    readonly bumpReasoning: boolean;
  }>;
  /** Clears any provider-side session logs and drops any live process for `previousProvider`. */
  clearSession(actor: ActorId, previousProvider: ProviderId): Promise<void>;
  /** Media capabilities of `actor`'s current provider and model. */
  capabilities(actor: Actor): TargetCapabilities;
  /** Cross-provider read/encode/withoutReasoning helpers for projecting history. */
  readonly projection: ProjectionHost;
  /** Whether the reasoning of the actor's model is tied to what came before it. */
  bindsReasoning(actor: Actor, definition: AgentDefinition): boolean;
  /**
   * How an actor's conversation is compacted: by its provider, when the provider has a way,
   * and at what size, keeping how much of its end. `reader` reads its provider's answers.
   */
  compaction(
    actor: Actor,
    definition: AgentDefinition,
  ): {
    readonly compacts: 'older' | 'all' | 'inside' | undefined;
    readonly reader: Reader;
    readonly threshold: number;
    readonly reserve: number;
    readonly window: number;
  };
  /** The one line that follows a compaction: the actor's tasks that run, and its subagents. */
  stillGoingOn(actor: ActorId): Promise<string>;
  /** An answer of the actor's provider, without its reasoning. */
  withoutReasoning(actor: Actor, message: AssistantMessage): AssistantMessage;
  /**
   * The message that changes the reasoning level of the actor's provider from where it
   * is in a conversation, or undefined for a provider that takes a level only with a call.
   */
  reasoningChange(actor: Actor, model: string, reasoning: Reasoning): Message | undefined;
  /** Whether the engine is shutting down: nothing new is begun. */
  closing(): boolean;
  report(error: unknown): void;
  /** Told of turns, calls of models and tool calls, as they happen. */
  readonly observer?: EngineObserver;
  /** Called when a driver has stopped: it may have nothing left to do. */
  rested(driver: ActorDriver): void;
};

type ModelTurn = Extract<Turn, { phase: 'model' }>;
type ToolsTurn = Extract<Turn, { phase: 'tools' }>;

const ABORTED = Symbol('aborted');

/** What `promise` comes to, or `ABORTED` when `signal` is aborted first. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T | typeof ABORTED> {
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.resolve(ABORTED);
  }
  return new Promise((resolve, reject) => {
    const aborted = () => {
      resolve(ABORTED);
    };
    signal.addEventListener('abort', aborted, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', aborted);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', aborted);
        // After an abort nobody waits for this: it is not a failure of anything.
        if (!signal.aborted) reject(error as Error);
      },
    );
  });
}

/** What a function of an agent returned, as content: text as it is, anything else as JSON. */
export function contentOf(value: Json): ContentPart[] {
  if (typeof value === 'string') return [{ type: 'text', text: value }];
  const parts = contentPartSchema.array().safeParse(value);
  return parts.success ? parts.data : [{ type: 'text', text: JSON.stringify(value) }];
}

/** The agent's own tools a model is offered: all but those of its scripts. */
export function offeredTools(definition: AgentDefinition): AgentDefinition['tools'] {
  return definition.tools.filter((tool) => tool.codemode !== true);
}

/** Whether an input is one a call lets go of its task for: a person's, and no notice of the engine's. */
const isUserMail = (input: Input): boolean => input.type !== NOTICE && input.quiet !== true;

/** Arguments of one of the engine's own tools, without the optional ones a model left empty: those were not given. */
function withoutEmpty(args: Json, tool: EngineTool): Json {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return args;
  const { required } = tool.parameters;
  const needed = new Set(Array.isArray(required) ? required : []);
  return Object.fromEntries(
    Object.entries(args).filter(
      ([name, value]) => needed.has(name) || (value !== '' && value !== null),
    ),
  );
}

type Command = {
  readonly run: () => Promise<void>;
  readonly abandon: (error: Error) => void;
  /** Done between turns or not at all: it is refused when a turn starts before it is done. */
  readonly betweenTurns: boolean;
};

/** What of an actor a person changes. */
export type ActorUpdate = {
  readonly name?: Name | null;
  readonly provider?: ProviderId;
  readonly modelId?: string;
  readonly reasoning?: Reasoning;
  readonly accounts?: { readonly [provider: string]: AccountId | null };
  readonly configuration?: Json;
  /** A number pins it to that version of its agent. `active` has it follow the active one. */
  readonly version?: number | 'active';
};

/** How an actor fits a deployment: with what configuration, or why it does not. */
/**
 * What is wrong with an actor having a machine or not, against what its agent's definition
 * says: undefined when nothing is. `version` is given when it is a version it is to move to.
 */
export function machineRuleUnmet(
  definition: AgentDefinition,
  hasMachine: boolean,
  version?: number,
): string | undefined {
  const of = version === undefined ? 'of the agent' : `of version ${String(version)} of the agent`;
  const works = definition.features?.includes('machine') === true;
  if (works && !hasMachine) return `An actor ${of} works on a machine: give machine { id, cwd }`;
  if (!works && hasMachine) {
    return `An actor ${of} has no machine: its agent does not say machine: true`;
  }
  return undefined;
}

type Fit =
  | { readonly ok: true; readonly configuration: Json | null; readonly given: Json | null }
  /** `passing`: it could not be checked just now, which says nothing of whether it fits. */
  | {
      readonly ok: false;
      readonly reason: string;
      readonly error: Error;
      readonly passing: boolean;
    };

/**
 * What a person is refused, which is no failure of the actor's driver: anything that says the
 * code the API answers it with. It is told by that and not by its class, since a store may
 * have been built apart from this engine.
 */
const isRefusal = (error: unknown): boolean =>
  error instanceof Error && typeof (error as { code?: unknown }).code === 'string';

export class ActorDriver {
  /** Where the actor stands, as of the last step that was stored. */
  record: ActorRecord;
  /** What waits in its mailbox, oldest first. */
  mail: Input[];
  /** The driver met something it cannot go on from. Another is made in its place. */
  dead = false;

  readonly #host: Host;
  /**
   * The conversation, but for what was left out of it. Read from the store the first time it
   * is needed.
   */
  #conversation:
    | {
        readonly seq: number;
        readonly message: Message;
        /** For an answer of the model: what its call took in and gave out, in tokens. */
        readonly tokens?: number;
      }[]
    | null = null;
  /**
   * The actor's compactions, newest first. Read from the store with the conversation so a
   * provider or account switch can fall back past an unreadable provider compaction.
   */
  #compactions: StoredCompaction[] | null = null;
  /**
   * The conversation as the model is sent it: projected for the actor's current provider,
   * account and model, without reasoning from before `from`.
   */
  #view: {
    readonly from: number;
    readonly provider: ProviderId;
    readonly account: AccountId | null;
    readonly modelId: string;
    readonly mixed: boolean;
    readonly entries: Entry[];
  } | null = null;
  /** The call that is owed was refused as too large, and the conversation was compacted for it. */
  #justCompacted = false;
  /** When the turn going on began, in this process. */
  #turnBegan: number | undefined;
  #running: Promise<void> | null = null;
  /** Something came while the driver was running: it looks once more before it stops. */
  #woken = false;
  /** A restart found the actor as it stands: what is owed may have been begun before it. */
  #recovering = false;
  #interrupt = false;
  /** What a task the turn still waited for is told of why it was let go of. */
  #interruptWhy = 'the turn was interrupted by a person';
  #interrupted: (() => void)[] = [];
  /** What stops the call or the wait the driver is in. */
  #abort: AbortController | null = null;
  #inTimer = false;
  /** An active-account switch woke the retry backoff timer: try again immediately. */
  #wakeRetry = false;
  #held = false;
  #commands: Command[] = [];
  #applying: Promise<unknown> = Promise.resolve();
  /** The names of its variables, when they were changed while this driver had it. */
  #envNames: string[] | undefined;
  /** Its accounts map, when changed live while this driver had it. */
  #liveAccounts: { readonly [provider: string]: AccountId } | undefined;
  /** Minimum `reasoningFrom` enforced by a live account switch. */
  #minReasoningFrom = 1;

  constructor(host: Host, record: ActorRecord, mail: Input[]) {
    this.#host = host;
    this.record = record;
    this.mail = mail;
  }

  get id(): ActorId {
    return this.record.actor.id;
  }

  /** Whether it is doing something now. */
  get running(): boolean {
    return this.#running !== null;
  }

  /** Whether it has nothing to do, and nothing waits for it. */
  get resting(): boolean {
    const { actor, turn } = this.record;
    return (
      this.#running === null &&
      this.#commands.length === 0 &&
      turn.phase === 'idle' &&
      (!this.#hasMail() || actor.status !== 'idle')
    );
  }

  /** An input the store has taken: it starts a turn, or joins the one going on. */
  receive(input: Input): void {
    // A driver made after the input was stored read it from the mailbox already.
    if (this.mail.some((waiting) => waiting.id === input.id)) {
      this.wake();
      return;
    }
    this.mail.push(input);
    this.record = {
      ...this.record,
      actor: { ...this.record.actor, pendingInputs: this.mail.length },
    };
    this.#publishStatus();
    // A call that waits for a task lets go of it for a person's message.
    if (isUserMail(input)) this.#host.tasks.mailArrived(input.actor);
    this.wake();
  }

  /** Whether something waits that starts a turn. What is quiet waits for a turn something else starts. */
  #hasMail(): boolean {
    return this.mail.some((input) => input.quiet !== true);
  }

  /**
   * Has everything that waits in the mailbox start no turn: it joins the next one that
   * something new starts.
   */
  async hush(only?: readonly string[]): Promise<void> {
    if (this.mail.length === 0) return;
    await this.#host.store.quietInputs(this.id, only);
    this.mail = this.mail.map((input) =>
      only === undefined || only.includes(input.type) ? { ...input, quiet: true as const } : input,
    );
  }

  /** Has the driver look at what is owed. `recovering` when a restart found the actor. */
  wake(recovering = false): void {
    if (recovering) this.#recovering = true;
    this.#woken = true;
    if (this.#running !== null || this.dead) return;
    this.#running = this.#loop()
      .catch((error: unknown) => {
        this.dead = true;
        this.abandon(error instanceof Error ? error : new Error(String(error)));
        this.#host.report(error);
      })
      .finally(() => {
        this.#running = null;
        // Something that came after the loop last looked, and before it was known to have
        // stopped, found the driver still held and started nothing. It is looked at now.
        if (this.#woken && !this.dead && !this.#host.closing()) this.wake();
        else this.#host.rested(this);
      });
  }

  /** Resolves when the driver is doing nothing. */
  async settled(): Promise<void> {
    while (this.#running !== null) await this.#running;
  }

  /** Ends the turn the actor is in. Resolves once it has ended, with the actor as it then stands. */
  async interrupt(why = 'the turn was interrupted by a person'): Promise<Actor> {
    if (this.record.turn.phase === 'idle' && this.#running === null) return this.record.actor;
    const ended = new Promise<void>((resolve) => this.#interrupted.push(resolve));
    this.#interrupt = true;
    this.#interruptWhy = why;
    this.#abort?.abort();
    this.wake();
    await ended;
    return this.record.actor;
  }

  retry(): Promise<Actor> {
    return this.#command('retry', async () => {
      // A turn that is tried again starts where any turn does: on the deployment it is to be on.
      const set = await this.#follow();
      await this.#apply({ type: 'retry', ...(set === undefined ? {} : { set }) });
    });
  }

  /**
   * The variables its commands are run with were changed, in the store: these are their names
   * from now on. They are no part of a turn, and are changed while one goes on.
   */
  envNamed(names: readonly string[]): Actor {
    this.#envNames = [...names];
    this.record = this.#withLive(this.record);
    return this.record.actor;
  }

  /**
   * The actor's accounts were changed live, in the store: these are its accounts from now on.
   * When its own provider's account changed while waiting in a retry backoff timer, the timer
   * wakes immediately so the next try runs on the new account.
   */
  accountsSet(
    accounts: { readonly [provider: string]: AccountId },
    bumpReasoning: boolean,
    activeChanged: boolean,
  ): Actor {
    this.#liveAccounts = { ...accounts };
    if (bumpReasoning) {
      this.#minReasoningFrom = Math.max(
        this.#minReasoningFrom,
        this.record.reasoningFrom,
        this.record.nextSeq,
      );
    }
    if (activeChanged || bumpReasoning) this.#view = null;
    this.record = this.#withLive(this.record);
    if (activeChanged && this.#inTimer) {
      this.#wakeRetry = true;
      this.#abort?.abort();
    }
    return this.record.actor;
  }

  /** A record with any live out-of-band updates (env names, accounts, reasoningFrom) applied. */
  #withLive(record: ActorRecord): ActorRecord {
    let actor = record.actor;
    if (this.#envNames !== undefined && actor.machine !== null) {
      actor = { ...actor, machine: { ...actor.machine, env: this.#envNames } };
    }
    if (this.#liveAccounts !== undefined) {
      actor = { ...actor, accounts: { ...this.#liveAccounts } };
    }
    const reasoningFrom = Math.max(record.reasoningFrom, this.#minReasoningFrom);
    if (actor === record.actor && reasoningFrom === record.reasoningFrom) return record;
    return { ...record, actor, reasoningFrom };
  }

  /**
   * Changes what the actor was created with. Only between turns: it is refused at once for an
   * actor in a turn. Nothing is changed when its configuration does not fit.
   */
  update(changes: ActorUpdate): Promise<Actor> {
    const { actor, turn } = this.record;
    if (actor.status === 'archived') return Promise.reject(new ActorArchived(actor.id));
    if (turn.phase !== 'idle') return Promise.reject(new ActorBusy(actor.id));
    const update = async () => {
      const previousProvider = this.record.actor.provider;
      const { set, withoutReasoning, resetSent, switchedProvider } = await this.#changed(changes);
      const said = switchedProvider ? undefined : await this.#levelChange(set);
      await this.#apply({
        type: 'update',
        set: { ...set, ...said?.set },
        ...said?.event,
        ...(resetSent ? { resetSent: true } : withoutReasoning ? { withoutReasoning: true } : {}),
      });
      if (switchedProvider) {
        this.#view = null;
        await this.#host.clearSession(actor.id, previousProvider);
      }
    };
    return this.#command('update', update, true);
  }

  /** Puts the actor away. A turn it is in is ended first. */
  async archive(why = 'the turn was aborted by a person, and it is being stopped'): Promise<Actor> {
    // Asked for before the interrupt, so that it is done before any mail starts another turn.
    const archived = this.#command('archive', () => this.#apply({ type: 'archive' }));
    archived.catch(() => {});
    if (this.record.turn.phase !== 'idle') {
      await this.interrupt(why);
    }
    return archived;
  }

  unarchive(): Promise<Actor> {
    return this.#command('unarchive', () => this.#apply({ type: 'unarchive' }));
  }

  /** The engine is shutting down: a wait for a later try is given up, a call goes on. */
  drain(): void {
    if (this.#inTimer) this.#abort?.abort();
  }

  /** The engine has waited long enough: whatever the driver is in is given up, and stays owed. */
  halt(): void {
    this.#abort?.abort();
  }

  /** Refuses whatever waits for the driver to do something it now will not. */
  abandon(error: Error): void {
    for (const command of this.#commands.splice(0)) command.abandon(error);
    for (const resolve of this.#interrupted.splice(0)) resolve();
  }

  /** Has `act` done when the actor is next between turns, and gives the actor as it then is. */
  #command(what: string, act: () => Promise<void>, betweenTurns = false): Promise<Actor> {
    if (this.#host.closing()) return Promise.reject(new Unavailable());
    return new Promise<Actor>((resolve, reject) => {
      this.#commands.push({
        abandon: reject,
        betweenTurns,
        run: async () => {
          try {
            await act();
            resolve(this.record.actor);
          } catch (error) {
            if (error instanceof OutOfTurn) {
              const { status, lastTurn } = this.record.actor;
              const stands = `${status}, its last turn ${lastTurn?.end ?? 'none'}`;
              reject(new Conflict(`The actor cannot ${what} as it stands: ${stands}`));
              return;
            }
            // Whoever asked is told, whatever it was. Only what was no refusal ends the driver.
            reject(error as Error);
            if (!isRefusal(error)) throw error;
          }
        },
      });
      this.wake();
    });
  }

  /**
   * How the actor fits a deployment of its agent. Its configuration as it was given is checked
   * by that deployment's schema, or `given` is when a person gives another. A deployment that
   * takes no configuration drops the one the actor has, and refuses one a person gives.
   */
  async #fit(
    deployment: DeploymentRef,
    given?: Json,
    provider: ProviderId = this.record.actor.provider,
  ): Promise<Fit> {
    const { actor, configurationGiven } = this.record;
    const refused = (reason: string, issues?: Parameters<typeof issuesText>[0]): Fit => ({
      ok: false,
      passing: false,
      reason,
      error: new InvalidConfiguration(
        `The configuration is not one of version ${String(deployment.version)} of the agent. ${reason}`,
        issues,
      ),
    });
    let definition: AgentDefinition;
    try {
      definition = await this.#host.definition(deployment.id);
    } catch (error) {
      return refused(error instanceof Error ? error.message : String(error));
    }
    // Whether its actors work on a machine is the agent's to say, and an actor is as it was made.
    const unmet = machineRuleUnmet(definition, actor.machine !== null, deployment.version);
    if (unmet !== undefined) {
      return { ok: false, passing: false, reason: unmet, error: new Conflict(unmet) };
    }
    const providerUnmet = this.#host.providerRuleUnmet(
      { ...actor, provider },
      definition,
      deployment.version,
    );
    if (providerUnmet !== undefined) {
      const error =
        provider !== actor.provider
          ? providerUnmet.kind === 'unsupported'
            ? new UnsupportedFeature(providerUnmet.reason)
            : new InvalidProvider(providerUnmet.reason)
          : new Conflict(providerUnmet.reason);
      return { ok: false, passing: false, reason: providerUnmet.reason, error };
    }
    if (definition.configuration === null && given === undefined) {
      return { ok: true, configuration: null, given: null };
    }
    const from = given === undefined ? configurationGiven : given;
    const checked = await this.#host.call(
      deployment.id,
      'configuration.validate',
      from,
      { ...callContextOf({ ...actor, provider }), configuration: null },
      new AbortController().signal,
    );
    if (checked.ok) return { ok: true, configuration: checked.value, given: from };
    if (checked.kind === 'lost') {
      const error = new CodeUnavailable(checked.reason);
      return { ok: false, passing: true, reason: checked.reason, error };
    }
    return checked.kind === 'invalid'
      ? refused(issuesText(checked.issues), checked.issues)
      : refused(checked.error.message);
  }

  /**
   * What moves the actor to its agent's active deployment as a turn starts, or says why it
   * stays behind. Undefined for an actor that is where it is to be, or is pinned, or was
   * found not to fit that deployment already.
   */
  async #follow(): Promise<ActorPatch | undefined> {
    const { actor } = this.record;
    if (actor.pinned) return undefined;
    const active = await this.#host.active(actor.agent);
    if (active === undefined) return undefined;
    if (active.id === actor.deployment.id) {
      return actor.behind === null ? undefined : { behind: null };
    }
    // The same deployment and the same configuration fit no better the second time.
    if (actor.behind?.deployment.id === active.id) return undefined;
    const fit = await this.#fit(active);
    // Not checked this time: it stays where it is for this turn, and is checked at the next.
    if (!fit.ok && fit.passing) return undefined;
    if (!fit.ok) return { behind: { deployment: active, reason: fit.reason } };
    return {
      deployment: active,
      configuration: fit.configuration,
      configurationGiven: fit.given,
      behind: null,
      ...(await this.#instructionsOn(active, fit.configuration)),
    };
  }

  /**
   * The actor's instructions on a deployment it moves to: made by that deployment's code from
   * what the actor is, or none of its own when that deployment's are text. When they cannot be
   * made, it keeps the ones it has, and that is reported: the actor goes on.
   */
  async #instructionsOn(
    deployment: DeploymentRef,
    configuration: Json | null,
    override?: Pick<Actor, 'provider' | 'modelId' | 'reasoning'>,
  ): Promise<Pick<ActorPatch, 'instructions'>> {
    const { actor, instructions } = this.record;
    let definition: AgentDefinition;
    try {
      definition = await this.#host.definition(deployment.id);
    } catch (error) {
      this.#host.report(error);
      return {};
    }
    if (!makesInstructions(definition)) return { instructions: null };
    const made = await makeInstructions((...args) => this.#host.call(...args), deployment.id, {
      ...callContextOf(override === undefined ? actor : { ...actor, ...override }),
      configuration,
    });
    if (made.ok) return { instructions: made.instructions };
    this.#host.report(
      new Error(
        `The instructions of version ${String(deployment.version)} of the agent could not be made for the actor ${actor.id}, which keeps the ones it has: ${made.why}`,
      ),
    );
    if (instructions !== null) return {};
    // Its agent's text, as it was on the deployment it leaves, is its own from now on.
    try {
      return { instructions: (await this.#host.definition(actor.deployment.id)).instructions };
    } catch (error) {
      this.#host.report(error);
      return {};
    }
  }

  /**
   * For a change of the actor's reasoning level, where its provider can change the level from
   * a place in the conversation on: the message that does, for the conversation's end, and the
   * level its calls go on being sent with, which is the one they were sent with so far. So
   * the calls stay as its provider has read them, and what the provider keeps stays good.
   *
   * Undefined when there is nothing to say: the level does not change, the provider takes it
   * only with a call, or its model has not answered yet and there is nothing kept to lose.
   */
  async #levelChange(set: ActorPatch): Promise<
    | {
        readonly set: ActorPatch;
        readonly event: { readonly append: readonly Message[] };
      }
    | undefined
  > {
    const { actor, reasoningSent, sent } = this.record;
    const level = set.reasoning;
    if (level === undefined || level === actor.reasoning || sent === null) return undefined;
    const model = set.modelId ?? actor.modelId;
    const message = this.#host.reasoningChange(actor, model, level);
    if (message === undefined) return undefined;
    // Tag provider-owned system messages so a later provider switch knows which provider wrote them.
    const tagged: Message =
      message.role === 'system'
        ? { ...message, metadata: { ...message.metadata, provider: actor.provider } }
        : message;
    return {
      set: { reasoningSent: reasoningSent ?? actor.reasoning },
      event: { append: [tagged] },
    };
  }

  /** What a person's changes come to, or a throw that says why they are refused. */
  async #changed(changes: ActorUpdate): Promise<{
    readonly set: ActorPatch;
    readonly withoutReasoning: boolean;
    readonly resetSent: boolean;
    readonly switchedProvider: boolean;
  }> {
    const { actor } = this.record;
    const { version } = changes;
    const nextProvider = changes.provider ?? actor.provider;
    const switchedProvider = nextProvider !== actor.provider;
    if (switchedProvider && changes.modelId === undefined) {
      throw new InvalidProvider('Changing an actor’s provider requires modelId');
    }
    let target = actor.deployment;
    if (version !== undefined) {
      const found =
        version === 'active'
          ? await this.#host.active(actor.agent)
          : await this.#host.version(actor.agent, version);
      if (found === undefined) {
        throw new AgentNotFound(actor.agent, version === 'active' ? undefined : version);
      }
      target = found;
    }
    const moves = target.id !== actor.deployment.id;
    const nextModel = changes.modelId ?? actor.modelId;
    const nextReasoning = changes.reasoning ?? actor.reasoning;
    let fitted: ActorPatch = {};
    if (moves || changes.configuration !== undefined) {
      const fit = await this.#fit(target, changes.configuration, nextProvider);
      if (!fit.ok) throw fit.error;
      fitted = {
        configuration: fit.configuration,
        configurationGiven: fit.given,
        ...(moves
          ? {
              deployment: target,
              ...(await this.#instructionsOn(target, fit.configuration, {
                provider: nextProvider,
                modelId: nextModel,
                reasoning: nextReasoning,
              })),
            }
          : {}),
      };
    } else if (switchedProvider) {
      const targetDef = await this.#host.definition(target.id);
      const unmet = this.#host.providerRuleUnmet({ ...actor, provider: nextProvider }, targetDef);
      if (unmet !== undefined) {
        throw unmet.kind === 'unsupported'
          ? new UnsupportedFeature(unmet.reason)
          : new InvalidProvider(unmet.reason);
      }
      fitted = await this.#instructionsOn(target, actor.configuration, {
        provider: nextProvider,
        modelId: nextModel,
        reasoning: nextReasoning,
      });
    }
    const resolvedAccounts =
      switchedProvider || changes.accounts !== undefined
        ? await this.#host.resolveAccounts(
            { ...actor, provider: nextProvider, modelId: nextModel },
            changes.accounts ?? {},
          )
        : undefined;
    return {
      set: {
        ...(changes.name === undefined ? {} : { name: changes.name }),
        ...(switchedProvider ? { provider: nextProvider, reasoningSent: null } : {}),
        ...(changes.modelId === undefined ? {} : { modelId: changes.modelId }),
        ...(changes.reasoning === undefined ? {} : { reasoning: changes.reasoning }),
        ...(resolvedAccounts === undefined ? {} : { accounts: resolvedAccounts.accounts }),
        ...fitted,
        ...(version === undefined ? {} : { pinned: version !== 'active', behind: null }),
      },
      withoutReasoning: resolvedAccounts?.bumpReasoning === true,
      resetSent: switchedProvider,
      switchedProvider,
    };
  }

  async #loop(): Promise<void> {
    try {
      do {
        this.#woken = false;
        await this.#work();
      } while (this.#woken && !this.#host.closing());
    } finally {
      this.#release();
    }
  }

  /** Does what the actor is owed, until nothing is. */
  async #work(): Promise<void> {
    for (;;) {
      if (this.#host.closing()) return;
      const cutOff = this.#recovering;
      this.#recovering = false;
      const { turn, actor } = this.record;

      if (turn.phase === 'idle') {
        this.#interruptDone();
        const command = this.#commands.shift();
        if (command !== undefined) {
          await command.run();
          continue;
        }
        // No turn starts while the actor is being stopped: what came meanwhile starts one after.
        if (actor.status !== 'idle' || this.#host.stopping(actor.id) || !this.#hasMail()) return;
        if (!(await this.#hold())) return;
        // A turn starts on the deployment the actor is to be on, and ends on it.
        const set = await this.#follow();
        await this.#apply(() => ({
          type: 'wake',
          inputs: [...this.mail],
          ...(set === undefined ? {} : { set }),
        }));
        // What was asked for between turns while this one was starting waits for no turn.
        const waiting = this.#commands.filter((queued) => queued.betweenTurns);
        this.#commands = this.#commands.filter((queued) => !queued.betweenTurns);
        for (const queued of waiting) queued.abandon(new ActorBusy(actor.id));
        continue;
      }

      if (!(await this.#hold())) return;
      if (this.#interrupt) {
        // A task the turn still waited for goes on, and its call is answered with that.
        const moved =
          turn.phase === 'tools'
            ? await this.#host.tasks.detachForTurnEnd(actor.id, this.#interruptWhy)
            : [];
        await this.#apply({ type: 'interrupted', ...(moved.length === 0 ? {} : { moved }) });
        this.#interruptDone();
        continue;
      }
      if (turn.phase === 'model') await this.#model(turn, cutOff);
      else await this.#tools(turn, cutOff);
    }
  }

  #interruptDone(): void {
    this.#interrupt = false;
    for (const resolve of this.#interrupted.splice(0)) resolve();
  }

  /** Takes one of the engine's turns, if it has none. False when the engine is shutting down. */
  async #hold(): Promise<boolean> {
    if (this.#held) return true;
    this.#held = await this.#host.slots.acquire();
    return this.#held;
  }

  #release(): void {
    if (!this.#held) return;
    this.#held = false;
    this.#host.slots.release();
  }

  async #model(turn: ModelTurn, cutOff: boolean): Promise<void> {
    const { clock, timer } = this.#host;
    // A call that was waiting for its next try was not under way: there is nothing to count.
    const waiting = turn.retryAt !== null && turn.retryAt > clock();
    if (cutOff && !waiting) {
      await this.#apply({ type: 'cut_off' });
      return;
    }

    const controller = new AbortController();
    this.#abort = controller;
    try {
      if (turn.retryAt !== null) {
        const wait = turn.retryAt - clock();
        if (wait > 0) {
          this.#inTimer = true;
          await timer(wait, controller.signal);
          this.#inTimer = false;
        }
        if (this.#wakeRetry) {
          this.#wakeRetry = false;
          if (!this.#interrupt && !this.#host.closing()) {
            await this.#apply({ type: 'retry_now' });
          }
          return;
        }
        if (controller.signal.aborted) return;
      }

      let event: MachineEvent;
      // The call, once one is made: what is written down of it, answered or failed.
      let called:
        | { readonly account: Access['account']; readonly provider: string; readonly at: number }
        | undefined;
      const call = () => {
        if (called === undefined) return {};
        const { account, provider, at } = called;
        return { call: { account, provider, durationMs: clock() - at } };
      };
      try {
        if (!(await this.#compactWhenDue(controller.signal))) return;
        const { step, access, sent, provider, definition } = await this.#step();
        // The model is sent the bytes of what the conversation only names.
        const messages = await this.#host.blobs.withBytes(step.messages);
        called = { account: access.account, provider, at: clock() };
        const answer = await untilAborted(
          access.runner.run({ ...step, messages }, controller.signal),
          controller.signal,
        );
        if (answer === ABORTED) return;
        this.#justCompacted = false;
        // If the actor's active account changed while this call was in flight, exclude this
        // answer's reasoning from future calls to the new account.
        const nowActor = this.record.actor;
        const switchedDuringCall =
          access.account !== null &&
          nowActor.accounts[nowActor.provider] !== access.account &&
          this.#host.bindsReasoning(nowActor, definition);
        const effectiveSent = switchedDuringCall
          ? { ...sent, reasoningFrom: Math.max(sent.reasoningFrom, this.record.nextSeq + 1) }
          : sent;
        event = { type: 'answered', answer, sent: effectiveSent, ...call() };
      } catch (error) {
        if (controller.signal.aborted) return;
        // Too large for the model: the conversation is compacted, and the call made again.
        let tooLarge: string | undefined;
        if (error instanceof ModelFailure && error.kind === 'context_overflow') {
          if (this.#justCompacted) tooLarge = 'It had just been compacted.';
          else {
            try {
              const made = await this.#compactNow('overflow', controller.signal);
              if (controller.signal.aborted) return;
              if (made !== undefined) {
                // The call that was refused is written down, as any call that failed is.
                if (called !== undefined) {
                  const { actor } = this.record;
                  const record = {
                    at: called.at,
                    actor: actor.id,
                    agent: actor.agent,
                    version: actor.deployment.version,
                    account: called.account,
                    provider: called.provider,
                    model: actor.modelId,
                    usage: null,
                    failure: error.kind,
                    durationMs: clock() - called.at,
                  };
                  await this.#host.store.recordUsage(record);
                  tell(this.#host.observer, 'modelCalled', record);
                }
                this.#justCompacted = true;
                return;
              }
              tooLarge = 'There was nothing in it to compact.';
            } catch (failed) {
              if (controller.signal.aborted || this.#host.closing()) return;
              tooLarge = `Compacting it failed: ${failed instanceof Error ? failed.message : String(failed)}`;
            }
          }
        }
        event =
          error instanceof ModelFailure
            ? {
                type: 'model_failed',
                reason: tooLarge === undefined ? error.message : `${error.message} ${tooLarge}`,
                retryable: tooLarge === undefined && error.retryable,
                kind: error.kind,
                ...call(),
                ...(error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs }),
                // Reasoning the engine did not know to leave out: it is left out, once. When
                // none is being sent and the provider still says so, it is a failure like any.
                ...(error.kind === 'stale_reasoning' &&
                this.record.reasoningFrom < this.record.nextSeq
                  ? { staleReasoning: true }
                  : {}),
              }
            : {
                type: 'model_failed',
                reason: error instanceof Error ? error.message : String(error),
                retryable: false,
                ...call(),
              };
      }
      // An interrupt that came with the answer wins: the call is dropped.
      if (this.#interrupt) return;
      await this.#apply(event);
    } finally {
      this.#inTimer = false;
      this.#abort = null;
    }
  }

  /**
   * Runs the tool calls that are owed side by side, and stores each result as it comes, so
   * that a restart loses none that had finished.
   */
  async #tools(turn: ToolsTurn, cutOff: boolean): Promise<void> {
    const controller = new AbortController();
    this.#abort = controller;
    try {
      const run = async (call: OwedCall): Promise<void> => {
        const { signal } = controller;
        // The turn was ended before this call began: it is not begun, and stays owed.
        if (signal.aborted || this.#interrupt) return;
        const began = this.#host.clock();
        const kind: { value: ToolKind } = { value: 'agent' };
        const result = await untilAborted(this.#runTool(call, cutOff, signal, kind), signal);
        // Given up: the turn was ended, or the engine is going away. The call stays owed.
        if (result === ABORTED || result === undefined || this.#interrupt) return;
        const { actor } = this.record;
        tell(this.#host.observer, 'toolFinished', {
          actor: actor.id,
          agent: actor.agent,
          name: call.name,
          kind: kind.value,
          isError: result.isError === true,
          durationMs: this.#host.clock() - began,
        });
        await this.#apply(() => ({
          type: 'tool_finished',
          call: call.id,
          result,
          inputs: [...this.mail],
        }));
      };
      const owed = turn.calls.filter((call) => call.result === null);
      // What makes something the other calls of the answer may be of is run before them.
      const { actor } = this.record;
      const definition = await this.#host.definition(actor.deployment.id);
      const first = new Set(
        this.#host
          .ownTools(actor, definition)
          .filter((one) => one.first === true)
          .map((one) => one.tool.name),
      );
      await Promise.all(owed.filter((call) => first.has(call.name)).map(run));
      // Ended while those were made, as while an agent was spawned: nothing more of it begins.
      if (controller.signal.aborted || this.#interrupt) return;
      await Promise.all(owed.filter((call) => !first.has(call.name)).map(run));
    } finally {
      this.#abort = null;
    }
  }

  /** Undefined for a call that was given up before it was answered: it stays owed. */
  async #runTool(
    call: OwedCall,
    cutOff: boolean,
    signal: AbortSignal,
    /** Set to the kind of tool the call was of, for what is told of it. */
    kind: { value: ToolKind } = { value: 'agent' },
  ): Promise<ToolResultMessage | undefined> {
    const { actor } = this.record;
    const answer = (content: ContentPart[], isError: boolean): ToolResultMessage => ({
      role: 'tool_result',
      toolCallId: call.id,
      toolName: call.name,
      content,
      isError,
      // What the provider needs said again on the result of this call.
      ...(call.resultOptions === undefined ? {} : { providerOptions: call.resultOptions }),
    });

    // A tool of the engine's own that starts a task, or `stop`. A call of one finds its task
    // again, so it is made again after a restart, whatever was begun before it.
    const { tasks } = this.#host;
    const definition = await this.#host.definition(actor.deployment.id);
    // Ended while it was read: a tool of the engine's own takes no signal, so it is not begun.
    if (signal.aborted) return undefined;
    if (tasks.handles(call.name)) {
      kind.value = 'task';
      const own = tasks.tools(actor, definition).find((tool) => tool.name === call.name);
      const given = own === undefined ? call.arguments : withoutEmpty(call.arguments, own);
      if (typeof given !== 'object' || given === null || Array.isArray(given)) {
        return answer(
          [{ type: 'text', text: `The arguments of ${call.name} are an object` }],
          true,
        );
      }
      const told = await tasks.call(
        actor,
        { id: call.id, name: call.name, args: given },
        { signal, hasUserMail: () => this.mail.some(isUserMail) },
        definition,
      );
      if (told === undefined) return undefined;
      const content = await this.#host.blobs.keep(actor.id, [
        ...(told.content ?? [{ type: 'text', text: told.text }]),
      ]);
      return answer(content, told.isError === true);
    }

    // A tool of the engine's own that answers at once. It is safe to make again.
    const ownTool = this.#host
      .ownTools(actor, definition)
      .find((one) => one.tool.name === call.name);
    if (ownTool !== undefined) {
      kind.value = 'engine';
      const given = withoutEmpty(call.arguments, ownTool.tool);
      if (typeof given !== 'object' || given === null || Array.isArray(given)) {
        return answer(
          [{ type: 'text', text: `The arguments of ${call.name} are an object` }],
          true,
        );
      }
      const told = await ownTool.run(actor, definition, given, { id: call.id });
      const parts: ContentPart[] =
        typeof told.content === 'string'
          ? [{ type: 'text', text: told.content }]
          : [...told.content];
      return answer(await this.#host.blobs.keep(actor.id, parts), told.isError === true);
    }
    // A tool of its scripts is not one the model calls.
    const tool = offeredTools(definition).find((declared) => declared.name === call.name);
    if (tool === undefined) {
      return answer([{ type: 'text', text: `There is no tool ${call.name}` }], true);
    }
    // Every call the state owes was begun as soon as the state was stored, so one a restart
    // finds owed may have run. One that is safe to make again is made again. One that is not
    // is answered with what is known.
    if (cutOff && !tool.retrySafe) {
      const text = `The call of ${call.name} was cut off by a restart. It may or may not have run.`;
      return answer([{ type: 'text', text }], true);
    }

    const run = () =>
      this.#host.call(
        actor.deployment.id,
        `tools.${call.name}.execute`,
        call.arguments,
        callContextOf(actor),
        signal,
      );
    let result = await run();
    // What ran the tool died with the call in it, as a restart of the engine would have cut it
    // off: it may or may not have run. One that is safe to make again is made again, once.
    if (!result.ok && result.kind === 'lost' && tool.retrySafe) result = await run();
    if (result.ok) {
      try {
        // An image or file it gave is kept apart from the conversation.
        return answer(await this.#host.blobs.keep(actor.id, contentOf(result.value)), false);
      } catch (error) {
        if (!(error instanceof UnknownBlob)) throw error;
        return answer([{ type: 'text', text: error.message }], true);
      }
    }
    if (result.kind === 'lost') {
      const text = `The call of ${call.name} was lost: ${result.reason}. It may or may not have run.`;
      return answer([{ type: 'text', text }], true);
    }
    // The model reads what was wrong with what it gave, and may give it again, right.
    const text =
      result.kind === 'invalid'
        ? `The arguments are not what ${call.name} takes. ${issuesText(result.issues)}`
        : result.error.message;
    return answer([{ type: 'text', text }], true);
  }

  /**
   * What the model is called with: the agent's definition, and the conversation so far.
   *
   * `sent` is what the answer is stored with: what names the instructions and tools of this
   * call, and the place the model's reasoning is sent from. When the instructions or the
   * tools are not those of the last call the model answered, and the model's reasoning is
   * tied to them, none of the reasoning there is so far is sent: its provider would refuse
   * it, or throw it away.
   */
  async #step(): Promise<{
    readonly step: ModelStep;
    readonly access: Access;
    readonly sent: NonNullable<Change['sent']>;
    readonly provider: string;
    readonly definition: AgentDefinition;
    /** The conversation as the step sends it, each message with its place in it. */
    readonly entries: Entry[];
  }> {
    const { actor, nextSeq } = this.record;
    const definition = await this.#host.definition(actor.deployment.id);
    // The engine's own tools, after the agent's.
    const own = [
      ...this.#host.tasks.tools(actor, definition),
      ...this.#host.ownTools(actor, definition).map((one) => offered(one, actor, definition)),
    ];
    const instructions = this.#host.instructions(actor, definition, own, this.record.instructions);
    const fingerprint = this.#host.fingerprint(actor, definition, own, instructions);
    const changed = this.record.sent !== null && this.record.sent !== fingerprint;
    const from =
      changed && this.#host.bindsReasoning(actor, definition) ? nextSeq : this.record.reasoningFrom;

    await this.#read();
    const view = this.#ensureView(from);
    const providerOptions = effectiveProviderOptions(definition, actor.provider);
    const step: ModelStep = {
      model: actor.modelId,
      // Where its level was changed in its conversation, the call's own stays what it was.
      reasoning: this.record.reasoningSent ?? actor.reasoning,
      instructions,
      tools: [
        ...offeredTools(definition).map((tool): EngineTool => ({
          type: 'function',
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        })),
        ...own,
      ],
      messages: view.entries.map((entry) => entry.message),
      // The same at every call of this actor's: a provider finds what it has read of the
      // conversation by it.
      session: actor.id,
      ...(providerOptions === undefined ? {} : { options: providerOptions }),
      ...this.#compactAt(actor, definition),
    };
    return {
      step,
      access: await this.#host.access(actor, definition),
      sent: { fingerprint, reasoningFrom: from },
      provider: actor.provider,
      definition,
      entries: [...view.entries],
    };
  }

  /** Builds or reuses the projected conversation view for the actor's current provider/account/model. */
  #ensureView(from: number) {
    const { actor } = this.record;
    const account = actor.accounts[actor.provider] ?? null;
    if (
      this.#view !== null &&
      this.#view.from === from &&
      this.#view.provider === actor.provider &&
      this.#view.account === account &&
      this.#view.modelId === actor.modelId
    ) {
      return this.#view;
    }
    const projected = projectConversation({
      target: {
        provider: actor.provider,
        account,
        modelId: actor.modelId,
        capabilities: this.#host.capabilities(actor),
      },
      compactions: this.#compactions ?? [],
      conversation: this.#conversation ?? [],
      reasoningFrom: from,
      host: this.#host.projection,
    });
    this.#view = {
      from,
      provider: actor.provider,
      account,
      modelId: actor.modelId,
      mixed: projected.mixed,
      entries: projected.entries,
    };
    return this.#view;
  }

  /** Where a provider that compacts inside compacts: at the actor's threshold. */
  #compactAt(actor: Actor, definition: AgentDefinition): { compactAt?: number } {
    const how = this.#host.compaction(actor, definition);
    return how.compacts === 'inside' ? { compactAt: how.threshold } : {};
  }

  /** Reads the conversation, and its compactions, from the store, the first time they are needed. */
  async #read(): Promise<void> {
    if (this.#conversation !== null) return;
    const { store } = this.#host;
    const entries = await store.conversation(this.id);
    this.#compactions = await store.listCompactions(this.id);
    this.#conversation = entries
      .filter((entry) => entry.leftOut !== true)
      .map(({ seq, message, completion }) => ({
        seq,
        message,
        ...(completion?.usage === undefined ? {} : { tokens: tokensOf(completion.usage) }),
      }));
    this.#view = null;
  }

  /**
   * How large the conversation is, in tokens: what the last call of the model took in and
   * gave out, as its provider counted it. When the view was projected across providers or fell
   * back past an unreadable compaction, also accounts for the estimated size of the projected
   * view so threshold compaction triggers reliably after a switch.
   */
  #size(): number {
    const latest = this.#compactions?.[0];
    const since = latest?.atSeq ?? 0;
    const last = (this.#conversation ?? []).findLast(
      (entry) => entry.message.role === 'assistant' && entry.seq >= since,
    );
    const reported = last?.tokens ?? 0;
    const view = this.#ensureView(this.record.reasoningFrom);
    if (!view.mixed) return reported;
    const estimated = view.entries.reduce((sum, entry) => sum + estimateTokens(entry.message), 0);
    return Math.max(reported, estimated);
  }

  /**
   * Compacts the conversation when it has grown past its size. False when the turn is not to
   * go on: it was ended meanwhile, or the compaction failed, which fails the turn.
   */
  async #compactWhenDue(signal: AbortSignal): Promise<boolean> {
    const { actor } = this.record;
    const definition = await this.#host.definition(actor.deployment.id);
    await this.#read();
    const how = this.#host.compaction(actor, definition);
    // A provider that compacts inside keeps the conversation it sends small itself.
    if (how.compacts === 'inside') return true;
    if (this.#size() < how.threshold) return true;
    try {
      await this.#compactNow('threshold', signal);
    } catch (error) {
      if (signal.aborted || this.#host.closing()) return false;
      const why = error instanceof Error ? error.message : String(error);
      await this.#apply({
        type: 'compaction_failed',
        reason: `The conversation could not be compacted: ${why}`,
      });
      return false;
    }
    return !signal.aborted;
  }

  /** One call of the model for a compaction, tried again as any call of the model is. Rejects when it fails for good. */
  async #ask(
    step: ModelStep,
    access: Access,
    provider: string,
    signal: AbortSignal,
  ): Promise<ModelAnswer> {
    const { clock, timer, rules, store } = this.#host;
    const { actor } = this.record;
    const messages = await this.#host.blobs.withBytes(step.messages);
    for (let attempt = 1; ; attempt += 1) {
      const at = clock();
      const used = async (usage: ModelAnswer['usage'], failure: string | null) => {
        const record = {
          at,
          actor: actor.id,
          kind: 'compaction' as const,
          agent: actor.agent,
          version: actor.deployment.version,
          account: access.account,
          provider,
          model: step.model,
          usage: usage ?? null,
          failure,
          durationMs: clock() - at,
        };
        await store.recordUsage(record);
        tell(this.#host.observer, 'modelCalled', record);
      };
      try {
        const answer = await untilAborted(access.runner.run({ ...step, messages }, signal), signal);
        if (answer === ABORTED) throw new Error('The compaction was given up');
        await used(answer.usage, null);
        return answer;
      } catch (error) {
        if (signal.aborted) throw error;
        const failure = error instanceof ModelFailure ? error : undefined;
        await used(undefined, failure?.kind ?? 'other');
        const { retry } = rules;
        if (failure?.retryable !== true || attempt >= retry.maxAttempts) throw error;
        const backoff = Math.min(
          retry.initialDelayMs * retry.factor ** (attempt - 1),
          retry.maxDelayMs,
        );
        await timer(failure.retryAfterMs ?? backoff, signal);
        if (signal.aborted) throw error;
      }
    }
  }

  /**
   * Compacts the conversation: by the actor's provider where the provider has a compaction of
   * its own, by a summary its model writes where it has none or the provider's came back with
   * nothing. Resolves with what was done, or undefined when there was nothing to compact.
   * Nothing is stored unless all of it is: a compaction that fails leaves the conversation as
   * it was.
   */
  async #compactNow(
    reason: StoredCompaction['reason'],
    signal: AbortSignal,
  ): Promise<StoredCompaction | undefined> {
    const { actor } = this.record;
    const { step, access, provider, definition, entries } = await this.#step();
    const how = this.#host.compaction(actor, definition);
    // Its provider compacts what it keeps of the conversation itself: the engine's stays whole.
    if (how.compacts === 'inside') return undefined;
    const { nextSeq } = this.record;
    // Nothing was said since the last one, but the line it left: there is nothing new to compact.
    if (this.#compactions?.[0]?.atSeq === nextSeq - 1) return undefined;
    const tokensBefore = this.#size();
    let maxChars = Math.max(1000, (how.window - how.reserve) * 3);

    // If the projected history exceeds the model's entire window (e.g. after falling back past
    // an unreadable opaque compaction), fold it iteratively in window-sized chunks so early
    // context is summarized rather than truncated. Only for a view projected across providers:
    // a conversation of the actor's own provider is compacted as before, by the provider where
    // it compacts, so that its reasoning is kept. The estimate counts encrypted reasoning as
    // text, and would otherwise pass it over.
    const estimated = entries.reduce((sum, entry) => sum + estimateTokens(entry.message), 0);
    const chunked =
      this.#view?.mixed === true && estimated > how.window
        ? planChunkedSummary(entries, how.reserve, nextSeq, how.reader, maxChars)
        : undefined;
    if (chunked !== undefined) {
      let rolling = chunked.previous;
      for (const chunk of chunked.chunks) {
        const prompt = chunked.prompt(chunk, rolling);
        const answer = await this.#ask(
          {
            model: step.model,
            reasoning: step.reasoning,
            instructions: chunked.instructions,
            tools: [],
            messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
          },
          access,
          provider,
          signal,
        );
        if (answer.stopReason !== 'stop') {
          throw new NoSummary(`The summarizer did not finish a chunk (${answer.stopReason})`);
        }
        const text = how.reader.read(answer.message).text.trim();
        if (text === '') throw new NoSummary('The summarizer answered a chunk with no text');
        rolling = text;
      }
      if (signal.aborted) throw new Error('The compaction was given up');
      const finished = chunked.finish(rolling ?? '');
      const line = await this.#host.stillGoingOn(actor.id);
      await this.#apply({
        type: 'compacted',
        compaction: {
          kind: 'summary',
          keepFromSeq: finished.keepFromSeq,
          replacement: finished.replacement,
          tokensBefore,
          reason,
          provider,
          account: access.account,
        },
        line: { role: 'system', content: [{ type: 'text', text: line }] },
        ...(this.#host.bindsReasoning(actor, definition) ? { withoutReasoning: true } : {}),
      });
      return this.#compactions?.[0];
    }

    const written = (chars?: number): Plan | undefined =>
      planSummary(entries, how.reserve, nextSeq, how.reader, chars);
    let plan: Plan | undefined =
      how.compacts === 'older'
        ? planOlder(entries, how.reserve, nextSeq, how.reader)
        : how.compacts === 'all'
          ? planAll(entries, how.reserve, nextSeq, how.reader)
          : written();
    // A provider's own compaction that can cut nowhere is still one a summary may make.
    plan ??= written();
    if (plan === undefined) return undefined;

    let made: ReturnType<Plan['finish']> | undefined;
    // What the summarizer is shown is halved each time it is refused as too long.
    for (let tries = 1; made === undefined; tries += 1) {
      const asked: ModelStep =
        plan.ask.by === 'provider'
          ? // The actor's own call, with its instructions and its tools, that asks to compact.
            { ...step, messages: plan.messages, compact: true }
          : {
              model: step.model,
              reasoning: step.reasoning,
              instructions: plan.ask.instructions,
              tools: [],
              messages: plan.messages,
            };
      try {
        made = plan.finish(await this.#ask(asked, access, provider, signal));
      } catch (error) {
        if (signal.aborted || this.#host.closing()) throw error;
        const tooLong = error instanceof ModelFailure && error.kind === 'context_overflow';
        if (!(error instanceof NoSummary) && !tooLong) throw error;
        if (tries > MAX_COMPACTION_TRIES) throw error;
        // The provider's own came back with nothing, or the conversation is too long to be
        // read whole: a summary is written, of as much of its end as fits.
        const less = plan.kind === 'summary' || tooLong;
        if (less) maxChars = Math.floor(maxChars / 2);
        const next = written(less ? maxChars : undefined);
        if (next === undefined) throw error;
        plan = next;
      }
    }
    if (signal.aborted) throw new Error('The compaction was given up');
    // What is still going on is said again: the model no longer has where each was started.
    const line = await this.#host.stillGoingOn(actor.id);
    await this.#apply({
      type: 'compacted',
      compaction: {
        kind: plan.kind,
        keepFromSeq: made.keepFromSeq,
        replacement: made.replacement,
        tokensBefore,
        reason,
        provider,
        account: access.account,
      },
      line: { role: 'system', content: [{ type: 'text', text: line }] },
      // After a summary its provider did not write, a provider refuses the reasoning of the
      // turns that were there before it: those are sent without.
      ...(plan.kind === 'summary' && this.#host.bindsReasoning(actor, definition)
        ? { withoutReasoning: true }
        : {}),
    });
    return this.#compactions?.[0];
  }

  /**
   * Compacts the conversation now, whatever its size, for a person who asks. Between turns
   * only. Resolves with what was done, or null when there was nothing to compact.
   */
  async compact(): Promise<StoredCompaction | null> {
    let made: StoredCompaction | undefined;
    await this.#command(
      'compact',
      async () => {
        const controller = new AbortController();
        this.#abort = controller;
        try {
          made = await this.#compactNow('asked', controller.signal);
        } catch (error) {
          const why = error instanceof Error ? error.message : String(error);
          throw new CompactionFailed(`The conversation could not be compacted: ${why}`);
        } finally {
          this.#abort = null;
        }
      },
      true,
    );
    return made ?? null;
  }

  /**
   * Has the machine decide, stores what it decided, and only then takes it as so. Steps go one
   * after another, each from where the last left the actor, whatever order they were asked in.
   */
  #apply(event: MachineEvent | (() => MachineEvent)): Promise<void> {
    const applied = this.#applying.then(() => this.#applyNow(event));
    this.#applying = applied.catch(() => {});
    return applied;
  }

  async #applyNow(given: MachineEvent | (() => MachineEvent)): Promise<void> {
    const { store, bus, clock, rules } = this.#host;
    const event = typeof given === 'function' ? given() : given;
    const before = this.record;
    const change = decide(before, event, clock(), rules);
    await store.commit(before.actor.id, before.epoch, change);

    if (change.deliver.length > 0) {
      const taken = new Set(change.deliver);
      this.mail = this.mail.filter((input) => !taken.has(input.id));
    }
    if (change.set?.accounts !== undefined) this.#liveAccounts = { ...change.set.accounts };
    // A step that was being stored while env or accounts were changed read the old values.
    this.record = this.#withLive(applyChange(before, change, this.mail.length));
    if (this.#conversation !== null) {
      if (change.leaveOutFrom === null) {
        for (const { seq, message, leftOut, completion } of change.append) {
          if (leftOut === true) continue;
          this.#conversation.push({
            seq,
            message,
            ...(completion?.usage === undefined ? {} : { tokens: tokensOf(completion.usage) }),
          });
          if (this.#view !== null) {
            if (this.#view.mixed) this.#view = null;
            else this.#view.entries.push({ seq, message: asSent(message) });
          }
        }
        if (change.compaction !== undefined) {
          // The model is sent another conversation from here on: it is put together again.
          this.#compactions = [change.compaction, ...(this.#compactions ?? [])];
          this.#view = null;
        }
      } else {
        // Messages already held are left out now: it is read again when it is next needed.
        this.#conversation = null;
        this.#view = null;
      }
    }

    for (const entry of change.append) bus.publish(before.actor.id, { type: 'message', entry });
    const was = before.actor;
    const is = this.record.actor;
    const { observer } = this.#host;
    if (change.usage !== null) tell(observer, 'modelCalled', change.usage);
    if (was.status !== 'working' && is.status === 'working') {
      this.#turnBegan = clock();
      tell(observer, 'turnStarted', { actor: is.id, agent: is.agent });
    }
    if (is.lastTurn !== null && was.lastTurn !== is.lastTurn) {
      tell(observer, 'turnEnded', {
        actor: is.id,
        agent: is.agent,
        end: is.lastTurn.end,
        ...(is.lastTurn.reason === undefined ? {} : { reason: is.lastTurn.reason }),
        durationMs: this.#turnBegan === undefined ? undefined : clock() - this.#turnBegan,
      });
      this.#turnBegan = undefined;
    }
    if (
      was.status !== is.status ||
      was.pendingInputs !== is.pendingInputs ||
      was.lastTurn !== is.lastTurn
    ) {
      this.#publishStatus();
    }
    if (this.record.turn.phase === 'idle') this.#release();
  }

  #publishStatus(): void {
    const { id, status, lastTurn, pendingInputs } = this.record.actor;
    this.#host.bus.publish(id, { type: 'status', status, lastTurn, pendingInputs });
  }
}
