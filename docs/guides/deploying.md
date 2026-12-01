# Deploying, and versions of an agent

## Deploy

```sh
acentric deploy             # every agent in acentric.json
acentric deploy support     # only these
```

Each agent is bundled with the project's esbuild into one ES module and sent to the engine
under its name. The first deploy of a name makes the agent.

- Code that differs from the agent's newest makes a new **deployment**, its next version: v1,
  v2, and so on. A deployment never changes.
- Code that is the same as the newest makes nothing, and says `unchanged`.
- The answer says which secrets the code reads that are not set yet.

An agent's `provider` is fixed when it is first deployed: a deploy of the same name with
another provider is refused. Deploy it under another name instead.

## The active version, and following it

One deployment of each agent is **active**. A deploy makes its deployment the active one.

- A new actor is created on the active version, and **follows** it: when the active version
  changes, the actor moves to it at the start of its next turn. A turn under way finishes on
  the version it started on.
- An actor created with a `version` is **pinned** to it, and stays there until it is moved.

When an actor moves, its configuration is checked by the new version's schema, and its
instructions are made again by the new version's `instructions`. An actor whose configuration
does not fit the new schema stays on the version it has, and the actor says why it is behind.
Update its configuration, or give the new schema a default, and it moves at its next turn.

## Rolling back

Make an earlier version the active one again:

```sh
PATCH /v1/agents/{agent}      { "activeVersion": 3 }
```

Every actor that follows the agent moves back to it at its next turn. The dashboard does the
same from the agent's page.

## Pinning an actor

```sh
POST  /v1/agents/{agent}/actors   { "version": 3 }          # created on v3, and pinned
PATCH /v1/actors/{actor}          { "version": 4 }          # moved to v4, and pinned
PATCH /v1/actors/{actor}          { "version": "active" }   # following the active one again
```

To try a version on a few actors first, deploy it without making it active
(`POST /v1/deployments` with `"activate": false`), move those actors to it, and make it active
when it is right.

## From CI

`ENGINE_URL` and `ENGINE_API_KEY`, when both are set, are used in place of what `acentric
login` kept:

```yaml
- run: |
    curl -fsSL https://engine.example.com/install-cli.sh | sh
    npm ci
    ~/.acentric/bin/acentric deploy
  env:
    ENGINE_URL: https://engine.example.com
    ENGINE_API_KEY: ${{ secrets.ENGINE_API_KEY }}
```

Give CI a key of its own, with `agents:deploy` and no more, scoped to the agent once it exists
([People and keys](../self-hosting/people-and-keys.md)). The command comes from your engine, not
from npm, so it is always the engine's version.

## When the server is upgraded

An engine runs agents bundled by its own version and the version before. A release whose
bundle protocol changes says so in its notes; deploy again with the new command before the
next minor version. See [versions](../self-hosting/versions.md#what-an-upgrade-carries-over).
