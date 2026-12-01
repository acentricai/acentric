# @acentric/core

The engine as a library: actors, their turns and mailboxes, tasks, machines, sandboxes,
subagents, schedules, model accounts, people and keys. It is built on interfaces alone: it is
given a store, the model runners and an executor, and knows none of them by name.

## Where to start

| File                                  | What it is                                                                       |
| ------------------------------------- | -------------------------------------------------------------------------------- |
| `src/engine.ts`                       | The engine: what is asked of actors from outside, and the drivers that do it.    |
| `src/driver.ts`                       | The driver of one actor: reads where it stands, does what is owed.               |
| `src/machine.ts`                      | The turn machine: given where an actor stands and what happened, what is stored. |
| `src/state.ts`                        | What is kept of an actor, and what one step of a turn writes.                    |
| `src/store.ts`                        | The interface a store implements.                                                |
| `src/tasks.ts`                        | Tasks, and the kinds in `bash.ts`, `code.ts` and `schedule.ts`.                  |
| `src/subagents.ts`                    | `spawn_agent` and `message_agent`.                                               |
| `src/machines.ts`, `src/sandboxes.ts` | Machines and their daemons; sandboxes at providers.                              |
| `src/scaffold.ts`                     | What the engine tells every model about working in it.                           |

How a turn runs, and why every step is stored first, is in
[Architecture](../../docs/internals/architecture.md).

## Tests

`test/store-suite.ts` is what any store must do, and `test/engine-suite.ts` what the engine does
on any store: both run here on the store in memory, and in `@acentric/store` on SQLite.

Tests are in `test/`, and run from the root of the repository: `pnpm test`, or `pnpm build &&
pnpm vitest run packages/core` for this package alone.
