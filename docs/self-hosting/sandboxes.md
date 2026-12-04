# Sandboxes

A sandbox is a machine the server makes itself, at a provider, where a person would otherwise
add one of their own. Once it is made it is like any other machine: its daemon connects to the
server, actors are created on it, and commands go to it. What a machine is for an agent is in
[Machines](../guides/machines.md).

## Providers

The server makes sandboxes at the providers it is started with:

| Provider                 | Setting                                         | For                                                                    |
| ------------------------ | ----------------------------------------------- | ---------------------------------------------------------------------- |
| Docker                   | `ACENTRIC_DOCKER_HOST`, `ACENTRIC_DOCKER_IMAGE` | Testing, and a server you alone use. Each sandbox is a container.      |
| [Boat](https://boat.dev) | none                                            | Hosted sandboxes, which the server makes and stops through Boat's API. |

**Docker** is given Docker's API, such as `unix:///var/run/docker.sock`, and the sandbox image of
the server's own version, `ghcr.io/acentricai/acentric-sandbox:<version>`. Whoever may make a
sandbox then has the computer Docker runs on, so keep it to servers where that is fine.

**Boat** needs no setting. When an account at Boat is added, the server builds its base
template, `base`: Boat's own image with the machine program in it, which takes a few minutes. A
sandbox made without a template is made from it.

Every setting of both is in [settings](settings.md#sandboxes).

## An account, then a sandbox

An admin adds an account at a provider, with its API key where the provider has keys. The key
is checked with the provider and kept sealed.

```sh
POST /v1/providers      { "kind": "boat", "name": "main", "apiKey": "..." }
POST /v1/sandboxes      { "provider": "<its ID>", "vcpu": 2, "memoryGB": 4, "agents": ["<agent ID>"] }
```

The dashboard does both. A sandbox is for the agents it is made for, as a machine is.

- **Idle time.** A sandbox is stopped when nothing has run on it for its idle time (an hour
  without `idleTimeoutSeconds`), and its disk is kept. The next command starts it again and
  waits for its daemon.
- **Templates.** An account at Boat can have templates of its own: a shell script, run as the
  sandbox's user with sudo, whose result is saved as a snapshot
  (`POST /v1/providers/{provider}/templates`). A sandbox made with `template` starts from it,
  with your tools already installed. A sandbox made without one while the base is still being
  built is refused, and the base is built again if it failed or was deleted. Templates need a
  server that hands out the machine program (`ACENTRIC_DOWNLOADS`, which the image sets). An
  account whose only template is its base is removed with it.

## Sizes and limits

The sizes a sandbox can be are the ones its provider offers. What one server can hold is in
[limits](limits.md).
