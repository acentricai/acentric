# @acentric/store

Where the engine keeps what it has: `SqliteStore`, the store on SQLite, and `FileBlobStore`,
which keeps the images and files of conversations in a folder.

- `src/sqlite-store.ts`: the store, which keeps the rules `@acentric/core`'s `Store` says. A
  commit is stored whole or not at all, and is refused when the actor was written since it
  was read.
- `src/migrations.ts`: the database's schema, and how each version moves it forward. A
  database a newer server has opened is refused by an older one.
- `src/worker.ts`: SQLite on a thread of its own, so the engine never waits on it. Writes asked
  for together go in one transaction.

`test/crash.test.ts` runs the engine as a process of its own and kills it at every point where
an actor's state changes. A change to how a turn is stored is not done until it passes.

`pnpm bench`, at the root, measures how fast the engine turns on a database on disk. What it
found is in [limits](../../docs/self-hosting/limits.md).

Tests are in `test/`, and run from the root of the repository: `pnpm test`, or `pnpm build &&
pnpm vitest run packages/store` for this package alone.
