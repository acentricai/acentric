# Model accounts

The server calls a provider's models with a **model account**: a provider's API key, or a plan
someone signed in to. It keeps each one sealed with `ACENTRIC_SECRET_KEY`, and never gives a key
back. No provider key is read from the environment.

## Providers

| Provider  | ID          | An account is                                                    |
| --------- | ----------- | ---------------------------------------------------------------- |
| OpenAI    | `openai`    | An API key.                                                      |
| Anthropic | `anthropic` | An API key.                                                      |
| Fireworks | `fireworks` | An API key.                                                      |
| ChatGPT   | `chatgpt`   | A ChatGPT plan, signed in from the dashboard.                    |
| Claude    | `claude`    | A Claude plan, signed in with Claude Code. Off unless turned on. |

`GET /v1/model-providers` lists the providers a server has, the models each is known to serve,
and the model an actor runs on when it is created without one.

## Adding one

```sh
acentric accounts add anthropic main          # asks for the key, or reads it from stdin
acentric accounts add openai team --default   # makes it the provider's default
acentric accounts                             # lists them, never their keys
```

The key is checked with the provider before it is kept. The first account of a provider is its
default. Adding and removing accounts needs an admin (`accounts:manage`).

**ChatGPT** has no key: an admin signs in with ChatGPT from the dashboard's Add account, as
OpenAI's Sign in with ChatGPT does it. Calls are then made on that plan, and the server renews
its token.

**Claude** is there only on a server started with `ACENTRIC_CLAUDE=on`. Its calls are made by
the Claude Agent SDK, which the server installs from npm on the first start that has it, and
nothing of it otherwise. Each conversation in a turn has a Claude Code process of a few hundred
megabytes, so size the machine for it: see [settings](settings.md#claude) and
[limits](limits.md).

## Which account an actor uses

An agent declares the providers it may run on. Each actor chooses its provider when it is
created and receives a map of provider accounts (`--account`, repeatable, at most one per
provider), falling back to each provider's default account. Subagents inherit their parent's
accounts map so every level in a subagent tree shares the same per-provider accounts.

An actor's accounts can be switched at any time — between turns or mid-turn — with
`acentric actors update <actor> --account <name>` (or `PATCH /v1/actors/{actor}` with
`{ accounts: { <provider>: <accountId | null> } }`), or from the actor's Overview sidebar in the
dashboard. Switching while an actor is waiting in a retry backoff timer wakes it immediately on
the new account.

Between turns, an actor can also be moved to another provider its agent declares with
`acentric actors update <actor> --provider <provider> --model <model>` (or **Change model** in the
dashboard's Actor Overview sidebar). Prior turns are projected into the new provider's format
automatically without mutating stored conversation history.

An account referenced by any actor that is not archived cannot be removed.

## Usage

Every call of a model is recorded: what it used, what it cost and how long it took.

- `GET /v1/usage` adds it up by agent, actor, account, provider, model, day or hour (in a
  time zone you give), failure, kind or version, and each of those by another.
- `GET /v1/usage/calls` lists the calls.
- The dashboard shows both.

How long the records are kept is in [data](data.md).
