# @acentric/client

A typed client of the engine's HTTP API and of an actor's event stream. The `acentric` command
and the dashboard call the engine with it.

```ts
import { createClient } from '@acentric/client';

const client = createClient({ baseUrl: 'https://engine.example.com', token });
const { actor } = await client.call('actors.create', { params: { agent }, body: {} });
await client.call('inputs.send', {
  params: { actor: actor.id },
  body: { type: 'message', payload: { text: 'Hello' } },
});
for await (const event of client.events(actor.id)) console.log(event);
```

Each call is named by its route in `@acentric/protocol`'s table, and typed by it: what it takes
in its path, query and body, and what it answers. So it cannot disagree with the server. The
API itself is described in [The HTTP API](../../docs/reference/api.md).

It is all in `src/index.ts`, and depends on `@acentric/protocol` alone. It is not published to
npm yet.

Tests are in `test/`, and run from the root of the repository: `pnpm test`, or `pnpm build &&
pnpm vitest run packages/client` for this package alone.
