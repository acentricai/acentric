# Writing an agent

An agent is a TypeScript module whose default export is an `Agent`. Everything about how it
behaves is in that one object: what the model is told, which tools it has, what it can be sent,
and what each actor of it is created with.

```ts
import { Agent, tool } from '@acentric/agent';
import { z } from 'zod';

export default new Agent({
  providers: ['anthropic', 'openai'],
  configuration: z.object({ shop: z.string() }),
  instructions: ({ configuration }) => `You answer customers of ${configuration.shop}.`,
  tools: [
    tool({
      name: 'lookup_order',
      description: 'Finds an order by its ID.',
      parameters: z.object({ id: z.string() }),
      execute: ({ id }) => `Order ${id} was shipped on Monday.`,
    }),
  ],
});
```

## The project

`acentric init` makes a project:

| File            | What it is                                                                          |
| --------------- | ----------------------------------------------------------------------------------- |
| `acentric.json` | Each agent's name and its file: `{ "agents": { "support": "agents/support.ts" } }`. |
| `agents/*.ts`   | The agents.                                                                         |
| `vendor/agent`  | `@acentric/agent`, copied from your server, so it matches the server's version.     |
| `package.json`  | Depends on the agent package, zod, esbuild and TypeScript.                          |

`acentric add <name>` adds another agent. A project can hold any number, and `acentric.json`
can point anywhere in a monorepo.

An agent is bundled into one ES module that runs in an isolate, not in Node. It can use what
every JavaScript runtime has, such as `fetch`, and any package that does not need Node. An
import of a Node module fails at deploy, saying where it is.

## What an agent is made of

| Option               | What it is                                                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `providers`          | Which providers it may run on (`anthropic`, `openai`, `fireworks`, `chatgpt`, `claude`), as a list or per-provider map. |
| `instructions`       | What the model is told: text, or a function of what the actor was created with.                                         |
| `configuration`      | The schema of what each actor is created with.                                                                          |
| `tools`              | Its own tools. See [Tools and MCP](tools-and-mcp.md).                                                                   |
| `mcps`               | MCP servers whose tools its scripts can call. See [Tools and MCP](tools-and-mcp.md).                                    |
| `inputs`             | What can be sent to it besides a message.                                                                               |
| `machine`            | `true` when every actor works on a machine. See [Machines](machines.md).                                                |
| `subagents`          | Other agents its actors may spawn. See [Subagents](subagents.md).                                                       |
| `schedule`           | What the notice of a fired schedule says. See [Schedules](schedules.md).                                                |
| `webSearch`          | The provider's own web search, for the providers that have one.                                                         |
| `secrets`            | The names of the secrets its code reads, so a deploy can say which are not set.                                         |
| `compactionSettings` | Per model, when to compact the conversation, in place of the engine's numbers.                                          |

Only `providers` and `instructions` are required.

## Instructions

Text is the same for every actor. A function makes them for each actor, from its name, its
configuration, its model and its machine:

```ts
instructions: ({ configuration, machine }) =>
  `You review changes to ${configuration.repo}, checked out at ${machine.cwd}.`,
```

The function runs once, when the actor is created, and again only when the actor moves to
another version of the agent. Keep it pure: no time, no randomness, nothing from outside, and
not async.

The engine adds its own instructions before yours: how its tools, tasks and notices work. Yours
are about the job.

## Configuration

`configuration` is a schema of any library that implements
[Standard Schema](https://standardschema.dev), such as Zod, Valibot or ArkType. What an actor is
created with is checked against it, and what it returns is given to the instructions function
and to every tool:

```ts
configuration: z.object({
  shop: z.string(),
  tone: z.enum(['formal', 'friendly']).default('friendly'),
}),
```

```sh
acentric actors create support --provider anthropic --model claude-opus-5-5 --reasoning medium \
  --name acme --configuration '{"shop":"Acme"}'
```

Without `configuration`, an actor takes none.

## Inputs

Every agent takes `message`, which is text. `inputs` adds types of your own, each with a schema
and a handler that turns it into what the model reads:

```ts
inputs: {
  ticket: {
    schema: z.object({ from: z.string(), subject: z.string(), body: z.string() }),
    handler: (ticket) => `A ticket from ${ticket.from}: ${ticket.subject}\n\n${ticket.body}`,
  },
},
```

```sh
acentric actors send support/acme --type ticket \
  --payload '{"from":"sam@example.com","subject":"Late order","body":"Where is it?"}'
```

This is how another system feeds an agent: send structured data, and let the agent decide how
the model sees it. A handler may return text or parts (images, files).

## Secrets

Code reads secrets from its context, never from the code itself:

```ts
execute: async ({ id }, context) => {
  const key = await context.secrets.get('SHOP_API_KEY');
  // ...
},
```

```sh
acentric secrets set support SHOP_API_KEY
```

Name them in `secrets: ['SHOP_API_KEY']` and `acentric deploy` tells you which are not set yet.
`get` rejects with a `SecretNotSet` error for one that is not, so code can fall back.

## The context

Every tool's `execute`, every input's `handler`, and an MCP server's `headers` function is
given a context:

| Field                              | What it is                                                   |
| ---------------------------------- | ------------------------------------------------------------ |
| `agent`, `agentName`               | The agent's ID and name.                                     |
| `actor`, `actorName`               | The actor's ID and name (null when it has none).             |
| `externalId`                       | Your own ID for the actor, if it was created with one.       |
| `configuration`                    | The actor's configuration, as the schema returned it.        |
| `provider`, `modelId`, `reasoning` | The provider, model, and reasoning level the actor runs on.  |
| `machine`                          | Its machine, with `read`, `readText` and `write`; or `null`. |
| `secrets`                          | `get(name)`.                                                 |

## Providers, models and reasoning

The provider, model, and reasoning level are chosen when creating each actor:
`acentric actors create <agent> --provider <id> --model <id> --reasoning <level>`. Reasoning is
`low`, `medium`, `high`, `xhigh` or `max`, and each provider maps it to what its models take.

Model accounts can be passed per provider (`--account`, repeatable), or left to each provider's
default. See [Model accounts](../self-hosting/model-accounts.md).

## Web search

```ts
webSearch: true,
// or only some sites:
webSearch: { allowedDomains: ['docs.example.com'] },
```

This is the provider's own search: OpenAI, ChatGPT and Anthropic have one, Fireworks does not.

## Checking it

`npx tsc --noEmit` in the project checks the types. `acentric deploy --dry-run` bundles every
agent, which catches an import that cannot run there, without sending anything to the server.

## Next

- [Tools and MCP](tools-and-mcp.md)
- [Machines](machines.md)
- [Subagents](subagents.md)
- [Schedules](schedules.md)
- [Deploying](deploying.md)
