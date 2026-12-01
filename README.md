# Acentric

**A self-hosted engine for running AI agents that work for a long time.**

You write an agent as TypeScript code and deploy it to your own Acentric server. The server
runs each instance of it, an **actor**, for as long as it is needed: it calls the model, runs
the tools, keeps every step in its database, and carries on where it was after a crash or a
restart. Actors can work on real computers, your own or sandboxes the server makes, and hand
work to other actors.

```ts
import { Agent, tool } from '@acentric/agent';
import { z } from 'zod';

export default new Agent({
  provider: 'anthropic',
  instructions: 'You answer customers of Acme. Look orders up before you answer.',
  tools: [
    tool({
      name: 'lookup_order',
      description: 'Finds an order by its ID.',
      parameters: z.object({ id: z.string() }),
      execute: async ({ id }) => (await fetch(`https://shop.example.com/orders/${id}`)).text(),
    }),
  ],
});
```

```sh
acentric deploy                                         # a new version of the agent
acentric actors create support --name customer-42       # one running instance of it
acentric actors send support/customer-42 "Where is my order?" --follow
```

> **Alpha.** 0.24.0 is the newest release. It runs, and is tested as it is run, but before 1.0 a
> minor version may change what the API takes and how the server is set up. See
> [versions](docs/self-hosting/versions.md).

## What it does

- **Agents as code.** An agent is a module: its instructions, typed tools, the inputs it takes,
  the configuration each actor is created with, MCP servers, and the other agents it may spawn.
- **Durable actors.** Every step of a turn is stored before it happens. An engine that stops
  in the middle of a turn picks it up again, and a tool call is made twice only when it says
  that is safe.
- **Versions.** Each deploy is a version. Actors move to the newest one at their next turn,
  or stay pinned to one, and rolling back is making an older one active.
- **Machines.** Actors run commands and read files on computers that connect out to the
  server: yours, anywhere, or sandboxes it makes at Docker or Boat.
- **Long work.** Commands and scripts that run on in the background, schedules that wake an
  actor later, and subagents that work side by side.
- **Many models.** OpenAI, Anthropic and Fireworks by API key, and ChatGPT and Claude plans by
  signing in. Every call is recorded with its tokens and cost.
- **Self-hosted.** One image, one SQLite database. It has a dashboard, an HTTP API, API keys,
  people with roles, an audit log and backups. You keep your data.

## Get started

| I want to...                   | Start with                                                                         |
| ------------------------------ | ---------------------------------------------------------------------------------- |
| Try it on my computer          | [Quickstart](docs/guides/quickstart.md): about five minutes.                       |
| Understand how it works        | [Concepts](docs/concepts.md)                                                       |
| Write an agent                 | [Writing an agent](docs/guides/writing-an-agent.md)                                |
| Run a server whose data I keep | [Running a server](docs/self-hosting/running-a-server.md)                          |
| Call it from my own code       | [The HTTP API](docs/reference/api.md)                                              |
| Work on Acentric itself        | [Contributing](CONTRIBUTING.md) and [Architecture](docs/internals/architecture.md) |

Every doc is listed in [docs/](docs/README.md).

The quickest way to see it run:

```sh
docker run -p 4000:4000 -v acentric-data:/data \
  -e ACENTRIC_SECRET_KEY=$(openssl rand -hex 32) \
  ghcr.io/acentricai/acentric-server:0.24.0
```

## What is in this repository

| Folder                                    | What it is                                                              |
| ----------------------------------------- | ----------------------------------------------------------------------- |
| [`packages/agent`](packages/agent/)       | `@acentric/agent`: what a developer writes an agent with.               |
| [`packages/client`](packages/client/)     | `@acentric/client`: a typed client of the API and of an actor's events. |
| [`packages/protocol`](packages/protocol/) | `@acentric/protocol`: the contracts every part is built against.        |
| [`packages/ai`](packages/ai/)             | `@acentric/ai`: calls model providers.                                  |
| [`packages/core`](packages/core/)         | `@acentric/core`: the engine as a library, built on interfaces alone.   |
| [`packages/store`](packages/store/)       | `@acentric/store`: where the engine keeps what it has, on SQLite.       |
| [`packages/executor`](packages/executor/) | `@acentric/executor`: runs agents' code apart from the engine.          |
| [`packages/sandbox`](packages/sandbox/)   | `@acentric/sandbox`: makes machines at sandbox providers.               |
| [`apps/server`](apps/server/)             | `@acentric/server`: the server, with the API, sign-in and the engine.   |
| [`apps/dashboard`](apps/dashboard/)       | `@acentric/dashboard`: the web app the server serves.                   |
| [`apps/cli`](apps/cli/)                   | `acentric`: the command.                                                |
| [`apps/machine`](apps/machine/)           | `acentric-machine`: the daemon on a machine, in Rust.                   |
| [`deploy`](deploy/)                       | Recipes for running the server, each tested.                            |
| [`docs`](docs/)                           | The documentation.                                                      |

None of these is published to npm: the server's image is what is released. A developer gets
the command and the machine program from their server, and `@acentric/agent` in each project
`acentric init` makes. [Architecture](docs/internals/architecture.md) says how they fit.

## Working on it

It needs Node 24 or newer, pnpm, and Rust for the daemon.

```sh
pnpm install
pnpm check        # formatting, lint, boundaries, build and tests
pnpm check:rust   # the same for the daemon
```

[CONTRIBUTING.md](CONTRIBUTING.md) has the rest.

## Security

Please report a vulnerability privately: see [SECURITY.md](SECURITY.md).

## Licence

[Apache-2.0](LICENSE).
