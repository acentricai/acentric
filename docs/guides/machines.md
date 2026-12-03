# Machines

A machine is a computer an actor works on: it runs commands there with `bash`, and its tools
read and write files there. It is how an agent gets a real environment: a checkout of a
repository, a build toolchain, a browser, a database.

A machine runs `acentric-machine`, a small daemon. The daemon connects **out** to the engine
and keeps the connection, so a machine needs no open port and can be anywhere: a server in
your network, a laptop, or a sandbox the engine made.

## An agent that works on a machine

```ts
export default new Agent({
  providers: ['openai'],
  machine: true,
  configuration: z.object({ repo: z.string() }),
  instructions: ({ configuration, machine }) =>
    `You work on ${configuration.repo}, checked out at ${machine.cwd}.`,
});
```

With `machine: true`, every actor is created with a machine and a working directory there, and
its model has the `bash` tool. Without it, no actor has one.

The model is told what the machine is (its system and architecture) and where it works. A
command that outlasts its wait goes on in the background, and its result reaches the actor
when it ends. A command can show the model images by running `show <file>`, which the daemon
puts on the `PATH`.

The agent's own code reaches the machine through the context:

```ts
execute: async (_args, context) => context.machine.readText('TODO.md'),
```

`read`, `readText` and `write` take paths from the actor's working directory, absolute paths,
or paths from `~`.

## Creating an actor on a machine

```sh
acentric actors create coder --provider openai --model gpt-6.2-sol --reasoning medium \
  --machine build-box --cwd ~/work/web \
  --configuration '{"repo":"acme/web"}' --env GITHUB_TOKEN=...
```

- `--cwd` is the actor's working directory there: the user's home without it.
- `--env` sets variables every command of the actor runs with. The engine keeps their values
  sealed, and shows only their names.

Many actors can share one machine, each in its own directory.

## Your own machine

```sh
acentric machines add build-box --agent coder
```

It prints three commands to run on that computer: install the daemon from your engine, enrol
it with a token (which works once, for an hour), and connect. `connect` keeps it connected in
the background, as a service that starts again at login, until `acentric-machine disconnect`.

A machine is for the agents it is added for (`--agent`, more than once, or `--all-agents`), and
only their actors can work on it. The daemon runs on Linux and macOS.

`acentric machines` lists them, whether each is connected, and whether the engine has a newer
build of the daemon for it. `acentric machines update` has them take it.

## Sandboxes

A sandbox is a machine the engine makes itself, at a provider, for when you would rather not
keep computers. It is a machine like any other once it is made: actors are created on it by its
ID. It sleeps when it has been idle for its idle time, keeping its disk, and wakes for the next
command.

The operator sets up which providers the server can make sandboxes at: see
[Sandboxes](../self-hosting/sandboxes.md).

## A subagent's machine

A subagent is created on the machine of the actor that spawns it, in the same directory, unless
its `create` says otherwise. See [Subagents](subagents.md).
