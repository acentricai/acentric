# Architecture

How the engine is put together, for someone about to change it. [Concepts](../concepts.md)
has the words; this is where they live in the code.

## The parts

```
  dashboard ──┐
  acentric  ──┼── HTTP API (/v1) ──► apps/server
  your code ──┘                          │
                                         ▼
                              packages/core: the engine
                 ┌──────────────┬────────┴───────┬───────────────┬──────────────┐
                 ▼              ▼                ▼               ▼              ▼
          packages/store  packages/ai     packages/executor  machines      packages/sandbox
          SQLite, blobs   model providers agents' code in    (daemons      Docker, Boat
                                          workerd isolates   connect in)
                                                                 ▲
                                                                 │ WebSocket, outbound
                                                          apps/machine (Rust)
```

- **`apps/server`** is the process: settings, the HTTP API, sign-in, the dashboard's files, backups
  and upgrades. Every route comes from one table in `packages/protocol/src/routes.ts`: a request
  is read by its route's schemas, checked against the permission the route asks for, and handed
  to its handler. The server cannot take or answer anything the table does not say.
- **`packages/core`** is the engine as a library, built on interfaces alone: it is given a store,
  model runners and an executor, and knows none of them by name.
- **`packages/store`** is the store on SQLite, and the blob store, a folder.
- **`packages/ai`** calls model providers. A provider is one file in `src/providers`, which
  writes its own request and reads its own answer.
- **`packages/executor`** runs agents' code in `workerd` isolates, apart from the engine.
- **`packages/sandbox`** makes machines at providers.
- **`apps/machine`** is the daemon on a machine. It connects out to the engine, enrols once with
  a token and its public key, and proves itself with that key after.
- **`packages/agent`** is what a developer writes an agent with. It turns an `Agent` into a
  bundle the engine can load: `entryOf` in `src/dispatch.ts` is that side of the protocol.
- **`packages/protocol`** is every contract between the parts: the API's schemas, the events of
  an actor's stream, the bundle protocol and the machine protocol.

Which package may depend on which is in `boundaries.json`, and `pnpm boundaries` checks it.

## How a turn runs

1. An input arrives (`POST /v1/actors/{actor}/inputs`). It is stored in the actor's mailbox, and
   the request is answered.
2. The engine gives the actor a **driver** (`core/src/driver.ts`) if it has none. One actor has
   one driver, and a driver does one thing at a time, so no two steps of an actor race.
3. The driver reads where the actor stands and does what is owed: here, a call of the model. The
   **turn machine** (`core/src/machine.ts`) says what each thing that happens changes. It reads
   no clock and calls nothing, so it is tested without a store, a model or an agent.
4. The model's answer is stored. Each tool call it made is stored as owed, then run: the
   agent's own through the executor, the engine's own (`bash`, `code`, `schedule`, subagents)
   by the engine. Results are stored, and the model is called again.
5. When the model answers without calling a tool, the turn ends, and the actor gives up its
   driver. It is rows in the store again, and nothing in memory.

Every step is stored before it is acted on, and a commit names the epoch of the actor it read,
so a second writer is refused. After a crash, the next engine reads what is owed and does it:
there is one way of going on, and the same one for coming back.
`packages/store/test/crash.test.ts` kills the engine at every point where an actor's state
changes, and checks it.

Long work is a **task** (`core/src/tasks.ts`): a command, a script or a schedule. A task is
stored before its work starts. If its call stops waiting for it, it goes on, and its ending
reaches the actor as a notice in its mailbox.

## Where agents' code runs

The executor (`packages/executor`) runs each deployment's code in V8 isolates of `workerd`
processes it starts and watches. The code has only the web platform, and reaches the network as
far as `ACENTRIC_AGENT_NETWORK` lets it. This keeps a fault in an agent from being a fault in
the engine. It is no wall against code meant to do harm: one isolate has no limit on CPU or
memory, and the agents in one process share its fate.

Scripts the model writes run elsewhere: in QuickJS (`core/src/code.ts`), with no files, no
network and no imports, and the same results every time they are run with the same answers,
which is how a script continues after a restart.

## What the model is told

Before an agent's own instructions, the engine tells the model how to work in it: the
**scaffold**, in `core/src/scaffold.ts`. It is made of pieces, each there only when what it
describes is: a model with no machine is told nothing of one. Changes to it change how every
agent behaves, so they go with care.

## Tests

- `packages/core/test/store-suite.ts` is what any store must do, and
  `packages/core/test/engine-suite.ts` what the engine does on any store.
- `packages/ai/test/fixtures` holds what was recorded of each real provider. Tests replay it,
  and never call a provider.
- The Compose, Kubernetes and systemd recipes in `deploy/` are run in CI as they are written.

[CONTRIBUTING.md](../../CONTRIBUTING.md) has the commands, and how to add a package or a
provider.
