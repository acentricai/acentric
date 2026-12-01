# @acentric/protocol

The contracts every part of Acentric is built against, as Zod schemas and the types they make:

| File                               | What it is                                                                  |
| ---------------------------------- | --------------------------------------------------------------------------- |
| `src/routes.ts`                    | Every route of the API: its method, path, schemas, permission and errors.   |
| `src/resources/`                   | The schemas of what the API reads and writes: agents, actors, machines, ... |
| `src/events.ts`                    | The events of an actor's stream.                                            |
| `src/auth.ts`                      | Permissions, scopes of keys, and roles of people.                           |
| `src/errors.ts`                    | Error codes, and the status each is answered with.                          |
| `src/bundle.ts`, `src/manifest.ts` | The bundle protocol: what a deployed agent is to the engine.                |
| `src/machine.ts`                   | What a machine's daemon and the engine say to each other.                   |
| `src/openapi.ts`                   | Makes the OpenAPI document the server serves at `/v1/openapi.json`.         |
| `src/versions.ts`                  | The versions of the protocols, and which an engine supports.                |

The server reads requests by these schemas and the client calls by the same table, so a change
here is a change to the API. It depends on no other package of this repository.

Tests are in `test/`, and run from the root of the repository: `pnpm test`, or `pnpm build &&
pnpm vitest run packages/protocol` for this package alone.
