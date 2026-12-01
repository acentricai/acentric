# Tools and MCP servers

The model does its work through tools. The engine gives it its own (`bash`, `code`, `schedule`,
`stop`, and the subagent tools: see [Concepts](../concepts.md#tools-scripts-and-mcp-servers)),
and an agent adds its own with `tool()` and with MCP servers.

## A tool

```ts
import { tool } from '@acentric/agent';
import { z } from 'zod';

export const lookupOrder = tool({
  name: 'lookup_order',
  description: 'Finds an order by its ID.',
  parameters: z.object({ id: z.string() }),
  retrySafe: true,
  execute: async ({ id }, context) => {
    const key = await context.secrets.get('SHOP_API_KEY');
    const response = await fetch(`https://shop.example.com/orders/${id}`, {
      headers: { authorization: `Bearer ${key}` },
    });
    return response.ok ? await response.text() : `No order ${id}.`;
  },
});
```

| Field         | What it is                                                                                                                   |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `name`        | What the model calls it. Not one of the engine's own tool names.                                                             |
| `description` | What it does, for the model. This is most of what the model goes on: write it well.                                          |
| `parameters`  | A schema of its arguments. The model is sent its JSON Schema, and `execute` gets them typed.                                 |
| `execute`     | Runs the call, with the arguments and the [context](writing-an-agent.md#the-context). Returns text, or parts such as images. |
| `retrySafe`   | `true` when the call can be made again safely. See below.                                                                    |
| `codemode`    | `true` makes it a function in the model's scripts instead of a tool of its own.                                              |

A tool is added to an agent with `tools: [lookupOrder]`. One written inline, in the agent, has
its context typed by the agent's configuration. One written in a file of its own and reading
the configuration says what it expects: `execute: (args, context: Context<Config>) => ...`.

A thrown error is the call's result: the model is told it failed, and why, and carries on.

### When the engine stops in the middle of a call

The engine stores each call before it runs. If it stops while `execute` runs, the next engine
has to decide what to do with that call:

- **`retrySafe: true`**: the call is made again. Use it for reads, and for writes that are the
  same done twice (an upsert, a request with an idempotency key).
- **Without it**: the call is not made again. The model is told it was cut off and may or may
  not have happened, and decides what to do. This is the safe default for anything that sends,
  pays or creates.

## Code mode and scripts

A tool with `codemode: true` is not offered to the model directly. Instead, the model gets the
`code` tool, and writes JavaScript that calls the tool as a function:

```js
const orders = await Promise.all(ids.map((id) => tools.lookup_order({ id })));
return orders.filter((o) => o.includes('late'));
```

This is for tools the model calls many at a time, or whose results it wants to filter before
reading: one script makes all the calls and returns only what matters, instead of a turn of
the conversation per call.

A script runs in a QuickJS virtual machine. It has no files, no network and no imports, and
reaches the outside only through the tools it is given. It survives a restart of the engine:
the calls it made are stored, and when it runs again from the top it is handed their results
rather than making them again.

Inside a script the model also has `searchTools`, `describeTool` and `ALL_TOOLS` to find what
it can call, which matters once an agent has many tools.

## MCP servers

An agent can name [MCP](https://modelcontextprotocol.io) servers, over HTTP:

```ts
mcps: {
  docs: {
    url: 'https://docs-mcp.example.com/mcp',
    description: 'Searches the help centre.',
    headers: async (context) => ({
      authorization: `Bearer ${await context.secrets.get('DOCS_TOKEN')}`,
    }),
  },
},
```

Their tools are called from scripts, in the same way as tools in code mode. The model is not
sent every server's tools ahead: it gets each server's name and `description`, and looks tools
up from a script when it needs them. So write the description as what the server is for.

`headers` can be fixed, or a function of the context, which is how a secret or a per-actor
token reaches the server. A tool the server marks as read-only or idempotent is treated as
`retrySafe`.

## What agents' code can reach

Tools and handlers run in V8 isolates of `workerd` processes, apart from the engine's own
process, with only the web platform: `fetch`, timers, `crypto`. They have no file system and none
of the engine's memory or environment. That keeps a fault in an agent from being a fault in the
engine, but it is not a wall against code meant to do harm: deploy code you trust.

By default, agents' code and the MCP servers agents name reach public addresses only, not the server's own machine, its private network
or a cloud's metadata address. The server's operator can open that up with
`ACENTRIC_AGENT_NETWORK` and `ACENTRIC_AGENT_NETWORK_ALLOW`
([settings](../self-hosting/settings.md#turns-and-agents-code)).
