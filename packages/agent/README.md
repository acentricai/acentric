# @acentric/agent

What a developer writes an agent with: the `Agent` class, `tool()`, and the types of everything
an agent is made of. It is the one package a developer's project depends on.

```ts
import { Agent, tool } from '@acentric/agent';
```

How to use it is in [Writing an agent](../../docs/guides/writing-an-agent.md).

It is not published to npm. `acentric init` copies it, from the server, into a new project's
`vendor/agent`, so a project always has its server's version.

## Where to start

- `src/agent.ts`: `Agent`, and every option it takes.
- `src/tool.ts`, `src/input.ts`, `src/subagent.ts`, `src/mcp.ts`, `src/schedule.ts`: one part each.
- `src/context.ts`: what a tool or handler is given.
- `src/dispatch.ts`: the bundle's side of the protocol with the engine. It checks the agent,
  describes it for a deploy, and runs its functions when the engine calls them.

It depends on `@acentric/protocol` alone, and works in any JavaScript runtime: no Node.
`test/types.ts` checks the types an agent is given, by compiling.

Tests are in `test/`, and run from the root of the repository: `pnpm test`, or `pnpm build &&
pnpm vitest run packages/agent` for this package alone.
