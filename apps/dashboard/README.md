# @acentric/dashboard

The web app people use the server with: agents and their versions, actors and their
conversations, machines and sandboxes, model accounts and usage, people, keys, backups and
upgrades. It is React, built with Vite, and calls the server's API with `@acentric/client`.

The server serves its build (`dist`) beside its API. To work on it:

```sh
pnpm --filter @acentric/dashboard dev
```

Vite serves it at <http://localhost:5175> and passes `/v1` on to a server at
`http://127.0.0.1:4000`, or at `ACENTRIC_URL`.

Its tests run in a browser's document, as a project of their own in the root `vitest.config.ts`.
