# @acentric/executor

Runs agents' code. There are two executors, held to the same tests:

- **`IsolateExecutor`** keeps the code apart from the engine, in V8 isolates of `workerd`
  processes it starts and watches. It is what a server runs agents with. The code has only the
  web platform (`fetch`, timers, `crypto`), and reaches the network only as far as it is let
  (`src/reach.ts`). It is no wall against code meant to do harm: there is no limit on one
  isolate's CPU or memory.
- **`InProcessExecutor`** runs the code in the engine's own process. It is for tests.

`src/isolate/pool.ts` is the pool of processes, which replaces one that is past its memory or
stops answering. `pnpm bench:isolates`, at the root, measures it.

Tests are in `test/`, and run from the root of the repository: `pnpm test`, or `pnpm build &&
pnpm vitest run packages/executor` for this package alone.
