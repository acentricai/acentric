# @acentric/server

The server: one process with the HTTP API, sign-in, the engine, the dashboard's files, backups
and upgrades. It is released as the image `ghcr.io/acentricai/acentric-server`, built by the
`Dockerfile` at the root.

How to run it is in [Running a server](../../docs/self-hosting/running-a-server.md), and every
setting in [settings](../../docs/self-hosting/settings.md).

## Where to start

| File              | What it is                                                                            |
| ----------------- | ------------------------------------------------------------------------------------- |
| `src/bin.ts`      | The program, `acentric-server`, and its commands (`backup`, `restore`, `reset-link`). |
| `src/settings.ts` | Reads every setting from the environment. The docs are checked against it.            |
| `src/start.ts`    | Starts the engine on its store, executor, providers and sandboxes.                    |
| `src/app.ts`      | The HTTP API: every route from `@acentric/protocol`'s table.                          |
| `src/handlers.ts` | What each route does.                                                                 |
| `src/auth.ts`     | Who a request is from, and what it may do.                                            |
| `src/machines.ts` | Daemons' WebSocket connections.                                                       |
| `src/backups/`    | Backups, to a folder and to a bucket, and putting one back.                           |

`test/settings.test.ts` fails when a setting the server reads has no row in
[settings](../../docs/self-hosting/settings.md).

Tests are in `test/`, and run from the root of the repository: `pnpm test`, or `pnpm build &&
pnpm vitest run apps/server` for this package alone.
