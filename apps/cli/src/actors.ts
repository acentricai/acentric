// Actors: the running agents of an engine. One is made, sent what its agent takes, and its
// conversation is read, or followed as it grows.

import type { Client } from '@acentric/client';
import { parseId, REASONING_LEVELS } from '@acentric/protocol';
import type { Account, Actor, Json, Reasoning } from '@acentric/protocol';

import { accountOf } from './accounts.ts';
import { actorOf, agentOf, signedIn, withEngine } from './engine.ts';
import { machineOf } from './machines.ts';
import type { Io } from './engine.ts';
import { Fail } from './fail.ts';
import { entryLines, table, turnText } from './render.ts';

/** JSON that was given on the command line. */
function jsonOf(text: string, what: string): Json {
  try {
    return JSON.parse(text) as Json;
  } catch {
    throw new Fail(`${what} is not JSON`);
  }
}

export async function listActors(
  io: Io,
  given: { readonly agent?: string | undefined },
): Promise<void> {
  await withEngine(signedIn(io), async (client) => {
    const agent = given.agent === undefined ? undefined : await agentOf(client, given.agent);
    const actors: Actor[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.call('actors.list', {
        query: {
          limit: 200,
          ...(agent === undefined ? {} : { agent: agent.id }),
          ...(cursor === undefined ? {} : { cursor }),
        },
      });
      actors.push(...page.items);
      cursor = page.nextCursor ?? undefined;
    } while (cursor !== undefined);
    if (actors.length === 0) {
      io.out(
        agent === undefined
          ? 'The engine has no actors. Make one: `acentric actors create <agent>`.'
          : `The agent ${agent.name} has no actors. Make one: \`acentric actors create ${agent.name}\`.`,
      );
      return;
    }
    // An agent is shown by its name, which is asked for once for each.
    const names = new Map<string, string>();
    for (const actor of actors) {
      if (!names.has(actor.agent)) {
        const one = await client.call('agents.get', { params: { agent: actor.agent } });
        names.set(actor.agent, one.name);
      }
    }
    const rows = actors.map((actor) => [
      actor.id,
      names.get(actor.agent) ?? actor.agent,
      actor.name ?? '',
      actor.status,
      actor.lastTurn === null ? '' : turnText(actor.lastTurn),
    ]);
    for (const line of table(['ID', 'AGENT', 'NAME', 'STATUS', 'LAST TURN'], rows)) io.out(line);
  });
}

export async function createActor(
  io: Io,
  given: {
    readonly agent: string;
    readonly name?: string | undefined;
    readonly externalId?: string | undefined;
    readonly provider?: string | undefined;
    readonly model?: string | undefined;
    /** Model accounts by name or ID (repeatable, at most one per provider). */
    readonly accounts?: readonly string[];
    readonly reasoning?: string | undefined;
    readonly configuration?: string | undefined;
    /** The machine it works on, by name or ID, and its working directory there. */
    readonly machine?: string | undefined;
    readonly cwd?: string | undefined;
    /** Variables its commands are run with, each as `NAME=value`. */
    readonly env?: readonly string[];
  },
): Promise<void> {
  const { provider, model, reasoning } = given;
  if (provider === undefined || provider === '') {
    throw new Fail('actors create takes `--provider <provider>`');
  }
  if (model === undefined || model === '') {
    throw new Fail('actors create takes `--model <model>`');
  }
  if (reasoning === undefined || reasoning === '') {
    throw new Fail(
      'actors create takes `--reasoning <level>`',
      `one of ${REASONING_LEVELS.join(', ')}`,
    );
  }
  if (given.machine === undefined && (given.cwd !== undefined || (given.env ?? []).length > 0)) {
    throw new Fail('`--cwd` and `--env` go with `--machine`, the machine the actor works on');
  }
  const env: { [name: string]: string } = {};
  for (const one of given.env ?? []) {
    const at = one.indexOf('=');
    if (at < 1) throw new Fail(`${one} is not a variable`, 'give it as `--env NAME=value`');
    env[one.slice(0, at)] = one.slice(at + 1);
  }
  if (!(REASONING_LEVELS as readonly string[]).includes(reasoning)) {
    throw new Fail(`${reasoning} is no reasoning level`, `one of ${REASONING_LEVELS.join(', ')}`);
  }
  const configuration =
    given.configuration === undefined
      ? undefined
      : jsonOf(given.configuration, 'the configuration');
  await withEngine(signedIn(io), async (client) => {
    const agent = await agentOf(client, given.agent);
    const machine =
      given.machine === undefined ? undefined : await machineOf(client, given.machine);
    const accounts: { [provider: string]: Account['id'] } = {};
    for (const wanted of given.accounts ?? []) {
      const resolved =
        parseId(wanted)?.kind === 'account'
          ? await client.call('accounts.get', { params: { account: wanted as Account['id'] } })
          : await accountOf(client, wanted);
      if (accounts[resolved.provider] !== undefined) {
        throw new Fail(
          `two accounts were given for ${resolved.provider}: give at most one per provider`,
        );
      }
      accounts[resolved.provider] = resolved.id;
    }
    const { actor, created } = await client.call('actors.create', {
      params: { agent: agent.id },
      body: {
        provider,
        modelId: model,
        reasoning: reasoning as Reasoning,
        ...(Object.keys(accounts).length === 0 ? {} : { accounts }),
        ...(machine === undefined
          ? {}
          : {
              machine: {
                id: machine.id,
                // Its user's home folder there, unless another is said.
                cwd: given.cwd ?? '~',
                ...(Object.keys(env).length === 0 ? {} : { env }),
              },
            }),
        ...(given.name === undefined ? {} : { name: given.name }),
        ...(given.externalId === undefined ? {} : { externalId: given.externalId }),
        ...(configuration === undefined ? {} : { configuration }),
      },
    });
    const version = `v${String(actor.deployment.version)}`;
    io.out(
      created
        ? `Made the actor ${actor.id} of ${agent.name} ${version}, on ${actor.provider}/${actor.modelId}${
            machine === undefined || actor.machine === null
              ? ''
              : `, working on ${machine.name} in ${actor.machine.cwd}`
          }.`
        : `The actor ${actor.id} of ${agent.name} has that external ID already: nothing was made.`,
    );
    io.out(`Send it something: \`acentric actors send ${actor.id} "Hello"\`.`);
  });
}

export async function updateActor(
  io: Io,
  given: {
    readonly actor: string;
    readonly name?: string | undefined;
    readonly provider?: string | undefined;
    readonly model?: string | undefined;
    readonly reasoning?: string | undefined;
    readonly accounts?: readonly string[];
    readonly defaultAccounts?: readonly string[];
  },
): Promise<void> {
  const { provider, model, reasoning } = given;
  if (reasoning !== undefined && !(REASONING_LEVELS as readonly string[]).includes(reasoning)) {
    throw new Fail(`${reasoning} is no reasoning level`, `one of ${REASONING_LEVELS.join(', ')}`);
  }
  if (provider !== undefined && (model === undefined || model === '')) {
    throw new Fail('`--provider` requires `--model <model>`');
  }
  const hasAccounts = (given.accounts ?? []).length > 0 || (given.defaultAccounts ?? []).length > 0;
  if (
    given.name === undefined &&
    provider === undefined &&
    model === undefined &&
    reasoning === undefined &&
    !hasAccounts
  ) {
    throw new Fail(
      'say what to change: `--account`, `--default-account`, `--provider`, `--model`, `--reasoning` or `--name`',
    );
  }
  await withEngine(signedIn(io), async (client) => {
    const target = await actorOf(client, given.actor);
    const accounts: { [provider: string]: Account['id'] | null } = {};
    for (const wanted of given.accounts ?? []) {
      const resolved =
        parseId(wanted)?.kind === 'account'
          ? await client.call('accounts.get', { params: { account: wanted as Account['id'] } })
          : await accountOf(client, wanted);
      if (accounts[resolved.provider] !== undefined) {
        throw new Fail(
          `two accounts were given for ${resolved.provider}: give at most one per provider`,
        );
      }
      accounts[resolved.provider] = resolved.id;
    }
    for (const forProvider of given.defaultAccounts ?? []) {
      if (accounts[forProvider] !== undefined) {
        throw new Fail(
          `cannot pass both \`--account\` and \`--default-account\` for ${forProvider}`,
        );
      }
      accounts[forProvider] = null;
    }
    const updated = await client.call('actors.update', {
      params: { actor: target.id },
      body: {
        ...(given.name === undefined ? {} : { name: given.name === '' ? null : given.name }),
        ...(provider === undefined ? {} : { provider }),
        ...(model === undefined ? {} : { modelId: model }),
        ...(reasoning === undefined ? {} : { reasoning: reasoning as Reasoning }),
        ...(hasAccounts ? { accounts } : {}),
      },
    });
    io.out(
      `Updated ${updated.id}${updated.name === null ? '' : ` (${updated.name})`} on ${updated.provider}/${updated.modelId}.`,
    );
  });
}

/** The place of the last message of a conversation. 0 for one with none. */
async function lastSeq(client: Client, actor: Actor): Promise<number> {
  const { items } = await client.call('messages.list', {
    params: { actor: actor.id },
    query: { order: 'desc', limit: 1 },
  });
  return items[0]?.seq ?? 0;
}

/**
 * Prints what happens to an actor from after a place in its conversation: each message as it
 * is stored, and where the actor stands. With `untilIdle`, it is done once the actor is idle
 * with nothing waiting, and says how its turn ended. Otherwise it says where the actor stands
 * whenever that changes, until the person stops the command or the engine ends the stream.
 */
async function follow(
  io: Io,
  client: Client,
  actor: Actor,
  after: number,
  untilIdle: boolean,
): Promise<'done' | 'ended' | 'stopped'> {
  let status: string | undefined;
  for await (const event of client.events(actor.id, {
    after,
    ...(io.signal === undefined ? {} : { signal: io.signal }),
  })) {
    if (event.type === 'message') {
      for (const line of entryLines(event.entry)) io.out(line);
      continue;
    }
    const idle = event.status === 'idle' && event.pendingInputs === 0;
    const now =
      idle && event.lastTurn !== null ? `idle (${turnText(event.lastTurn)})` : event.status;
    if (untilIdle) {
      // What was sent waits, or is in a turn, until the turn that took it has ended. Only how
      // it ended is said: whether it was seen to start depends on when this began to look.
      if (!idle) continue;
      io.out(`· ${now}`);
      return 'done';
    }
    // Where it stands is said first, and then whenever it changes.
    if (now !== status) io.out(`· ${now}`);
    status = now;
  }
  return io.signal?.aborted === true ? 'stopped' : 'ended';
}

export async function sendToActor(
  io: Io,
  given: {
    readonly actor: string;
    readonly text?: string | undefined;
    readonly type: string;
    readonly payload?: string | undefined;
    readonly follow: boolean;
  },
): Promise<void> {
  if ((given.text === undefined) === (given.payload === undefined)) {
    throw new Fail('say what to send: the text of a message, or `--payload <json>`');
  }
  const payload: Json =
    given.payload === undefined ? { text: given.text ?? '' } : jsonOf(given.payload, 'the payload');
  await withEngine(signedIn(io), async (client) => {
    const actor = await actorOf(client, given.actor);
    const before = given.follow ? await lastSeq(client, actor) : 0;
    await client.call('inputs.send', {
      params: { actor: actor.id },
      body: { type: given.type, payload },
    });
    if (!given.follow) {
      io.out(`Sent to ${actor.id}. Read what it does with \`acentric actors logs ${actor.id}\`.`);
      return;
    }
    const how = await follow(io, client, actor, before, true);
    if (how === 'ended') {
      throw new Fail(
        'the engine stopped answering before the turn ended',
        `go on from where it is with \`acentric actors logs ${actor.id} --follow\``,
      );
    }
    const { lastTurn } = await client.call('actors.get', { params: { actor: actor.id } });
    if (how === 'done' && lastTurn !== null && lastTurn.end !== 'ok') {
      throw new Fail(`the turn ended ${turnText(lastTurn)}`);
    }
  });
}

/**
 * Deletes an actor, and its subagents, with their conversations: archived first, when it is
 * not. There is no undoing it, so it is not done without `--yes`.
 */
export async function deleteActor(
  io: Io,
  given: { readonly actor: string; readonly yes: boolean },
): Promise<void> {
  await withEngine(signedIn(io), async (client) => {
    const actor = await actorOf(client, given.actor);
    if (!given.yes) {
      throw new Fail(
        `deleting ${actor.id} deletes it, its subagents and their conversations, and is not undone`,
        `run it again with --yes`,
      );
    }
    if (actor.status !== 'archived') {
      await client.call('actors.archive', { params: { actor: actor.id } });
    }
    await client.call('actors.delete', { params: { actor: actor.id } });
    io.out(`deleted ${actor.id}${actor.name === null ? '' : ` (${actor.name})`}`);
  });
}

export async function actorLogs(
  io: Io,
  given: { readonly actor: string; readonly follow: boolean },
): Promise<void> {
  await withEngine(signedIn(io), async (client) => {
    const actor = await actorOf(client, given.actor);
    let seen = 0;
    for (;;) {
      const page = await client.call('messages.list', {
        params: { actor: actor.id },
        query: { after: seen, limit: 200 },
      });
      for (const entry of page.items) {
        for (const line of entryLines(entry)) io.out(line);
        seen = entry.seq;
      }
      if (page.nextCursor === null) break;
    }
    if (!given.follow) {
      const now = await client.call('actors.get', { params: { actor: actor.id } });
      io.out(
        `· ${now.status}${now.lastTurn === null ? '' : `, its last turn ${turnText(now.lastTurn)}`}${
          now.pendingInputs === 0 ? '' : `, ${String(now.pendingInputs)} waiting`
        }`,
      );
      return;
    }
    const how = await follow(io, client, actor, seen, false);
    if (how === 'ended') throw new Fail('the engine ended the stream', 'run it again to go on');
  });
}
