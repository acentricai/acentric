# acentric

The `acentric` command: sign in to an engine, start a project, deploy agents, and work with
what was deployed. Every command is in [the CLI reference](../../docs/reference/cli.md).

It is installed from a server, never from npm, so it is always that server's version:

```sh
curl -fsSL https://<engine>/install-cli.sh | sh
```

## Building

`pnpm build`, at the root of the repository, makes `dist/acentric.mjs`: the command as one
file. A server that is told its folder (`ACENTRIC_DOWNLOADS`) hands it out at `/acentric.mjs`,
with `install.sh` as `/install-cli.sh`. The server's image does.

Before that, `scripts/vendor.ts` makes `src/vendored.ts`, the agent package as `init` writes
it, from `packages/agent` and `packages/protocol`.

Tests are in `test/`, and run from the root of the repository: `pnpm test`, or `pnpm build &&
pnpm vitest run apps/cli` for this package alone.
