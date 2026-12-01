# Acentric docs

New here? Read [the README](../README.md) for what Acentric is, then [Concepts](concepts.md) for
the words everything else uses, then the [Quickstart](guides/quickstart.md).

## Building agents

For developers who write agents and deploy them to a server.

| Doc                                            | What it covers                                                   |
| ---------------------------------------------- | ---------------------------------------------------------------- |
| [Quickstart](guides/quickstart.md)             | From nothing to an agent you can talk to, in five minutes.       |
| [Concepts](concepts.md)                        | Agents, actors, turns, tools, machines and the rest.             |
| [Writing an agent](guides/writing-an-agent.md) | The `Agent` class: instructions, configuration, inputs, secrets. |
| [Tools and MCP](guides/tools-and-mcp.md)       | `tool()`, code mode and scripts, MCP servers, retries.           |
| [Machines](guides/machines.md)                 | Agents that run commands on a computer, yours or a sandbox.      |
| [Subagents](guides/subagents.md)               | Actors that hand work to other actors.                           |
| [Schedules](guides/schedules.md)               | Actors that wake themselves later.                               |
| [Deploying](guides/deploying.md)               | Versions, rolling back, pinning, and deploying from CI.          |

## Running a server

For whoever hosts Acentric.

| Doc                                                  | What it covers                                               |
| ---------------------------------------------------- | ------------------------------------------------------------ |
| [Running a server](self-hosting/running-a-server.md) | What it needs, its first start, and where to go from there.  |
| [Deploy recipes](../deploy/README.md)                | Compose, Kubernetes, systemd and Terraform on AWS.           |
| [Model accounts](self-hosting/model-accounts.md)     | Provider keys, ChatGPT and Claude plans, and usage.          |
| [People and keys](self-hosting/people-and-keys.md)   | Sign-in, invites, roles, API keys and the audit log.         |
| [Sandboxes](self-hosting/sandboxes.md)               | Machines the server makes at Docker or Boat.                 |
| [Settings](self-hosting/settings.md)                 | Every setting.                                               |
| [Backups](self-hosting/backups.md)                   | What a backup is, where it goes, and putting one back.       |
| [Versions and upgrades](self-hosting/versions.md)    | What a version promises, upgrading, and going back.          |
| [Data](self-hosting/data.md)                         | What the server keeps, and for how long.                     |
| [Limits](self-hosting/limits.md)                     | What one server handles, and how large a machine to give it. |
| [Secrets](self-hosting/secrets.md)                   | The secrets key and the admin key, and changing them.        |

## Reference

| Doc                                        | What it covers                          |
| ------------------------------------------ | --------------------------------------- |
| [The `acentric` command](reference/cli.md) | Every command.                          |
| [The HTTP API](reference/api.md)           | Calling it, following an actor, errors. |

## Working on Acentric

For contributors to this repository.

| Doc                                       | What it covers                                       |
| ----------------------------------------- | ---------------------------------------------------- |
| [Contributing](../CONTRIBUTING.md)        | Setting up, the commands, tests, style.              |
| [Architecture](internals/architecture.md) | The parts, how a turn runs, where agents' code runs. |
| [Releasing](internals/releasing.md)       | How a release is made.                               |
| [Changelog](../CHANGELOG.md)              | What changed in each version.                        |
