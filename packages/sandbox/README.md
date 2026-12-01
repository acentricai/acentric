# @acentric/sandbox

The providers sandboxes are made at, behind `@acentric/core`'s `SandboxProvider` interface:

- `src/docker.ts`: each sandbox a container, through Docker's API.
- `src/boat.ts`: sandboxes at [Boat](https://boat.dev), and templates built there
  (`src/boat-template.ts`).

A sandbox is made with a file in it that its daemon enrols with, and is then a machine like any
other. What a sandbox is to the people who run a server is in
[Sandboxes](../../docs/self-hosting/sandboxes.md).

Tests are in `test/`, and run from the root of the repository: `pnpm test`, or `pnpm build &&
pnpm vitest run packages/sandbox` for this package alone.
