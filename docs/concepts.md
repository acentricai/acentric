# Concepts

These are the words the rest of the docs use. Each one is a real thing in the engine, with its
own ID and its own place in the API.

## The engine

The **engine** is the server you run: one process, one database. It keeps every agent and
actor it has, calls the models, runs the tools, and picks up where it was after a crash or a
restart. One engine belongs to one organisation, and everything below lives inside it.

You reach it in three ways, which all use the same HTTP API:

- the **dashboard**, which the server serves beside its API;
- the **`acentric` command**, which you install from your own server;
- the **API** itself, at `/v1/...`, described at `/v1/openapi.json`.

## Agents and deployments

An **agent** is code a developer writes with `@acentric/agent`: a default export of `new
Agent({...})`, with its instructions, its tools and what it may be sent. It is TypeScript in
your own project, not configuration in a UI.

`acentric deploy` bundles that code and sends it to the engine under a name. Each deploy of
code that differs from the last makes a **deployment**, a numbered version of the agent (v1,
v2, ...) that never changes after it is made.

One deployment of each agent is the **active** one. New actors start on it, and actors that
follow the agent move to it at the start of their next turn. Making an older deployment the
active one is how a deploy is rolled back. See [Deploying](guides/deploying.md).

## Actors

An **actor** is one running instance of an agent: one conversation, with its own state. A
support agent might have an actor for each customer; a code reviewer an actor for each
repository.

- An actor is made with `acentric actors create` or `POST /v1/agents/{agent}/actors`. It is
  given a provider, a model, a reasoning level, and optionally a name, your own **external ID**
  (so creating it again gives the same one back), model accounts by provider, a **configuration**
  the agent's schema checks, and a machine.
- It lives in the database. It has no process of its own while it waits, so an engine can
  hold far more actors than are working at any one time.
- It is `idle` between turns, `working` in one, or `archived`, when it takes nothing until it
  is unarchived.

## Inputs, turns and the mailbox

Something sent to an actor is an **input**. Every agent takes `message`, which is text; an
agent can declare other input types of its own, each with a schema and a handler that turns
it into a message for the model.

Inputs go into the actor's **mailbox**. When there is something in it, the actor takes a
**turn**: the model is called, it calls tools, their results go back to it, and so on until it
answers without calling anything. Then the actor is idle again.

Every step of a turn is stored before it happens. If the engine stops in the middle of one, the
next engine on the same database carries on from the last step it stored. A tool call that was
cut off is run again only when its tool says it is safe to (`retrySafe`).

When a conversation grows too long for the model, the engine **compacts** it: it has the model
summarise the older part, and keeps going from the summary.

## Tools, scripts and MCP servers

The model works through **tools**. Some are the engine's own, offered only when they make
sense for the actor:

| Tool            | Offered when                                                      |
| --------------- | ----------------------------------------------------------------- |
| `bash`          | The actor has a machine. Runs a command there.                    |
| `code`          | The agent has tools in code mode, or MCP servers. Runs a script.  |
| `schedule`      | Always. Sets a note that wakes the actor later.                   |
| `stop`          | Always. Stops a task, or a subagent.                              |
| `spawn_agent`   | The agent has subagents.                                          |
| `message_agent` | The agent has subagents, or the actor is one. Talks to the other. |

The others are the agent's own, written with `tool()`. A tool can be offered to the model
directly, or put in **code mode**, where it becomes a function in the JavaScript **scripts**
the model writes with `code`. Scripts let the model make many calls in one step and return only
what it needs. The tools of the agent's **MCP servers** are reached the same way, from scripts.

Long work runs as a **task**. A command or script that outlasts its wait goes on in the
background, and its result reaches the actor as a notice in its mailbox when it ends.

## Machines and sandboxes

A **machine** is a computer that actors run commands on and read and write files of. It runs
`acentric-machine`, a small daemon written in Rust. The daemon connects **out** to the engine,
so a machine can sit behind a firewall or on a laptop.

- **Your own machines** are added with `acentric machines add`, which prints the commands to
  install and enrol the daemon there.
- **Sandboxes** are machines the engine makes itself, at a provider (Docker, or Boat). Each
  sleeps when it is idle and wakes for the next command.

An agent that says `machine: true` has actors that all work on one, each in its own working
directory. See [Machines](guides/machines.md).

## Subagents and schedules

An actor can **spawn** another actor, of an agent the developer listed as one of its
**subagents**, and talk to it by messages. The subagent reports back to the actor that spawned
it. See [Subagents](guides/subagents.md).

An actor can also **schedule** a note to itself, which wakes it at a later time. See
[Schedules](guides/schedules.md).

## Model accounts

The engine calls a provider's models (OpenAI, Anthropic, Fireworks, ChatGPT plans, Claude plans)
with a **model account**: a key, or a signed-in plan, that the engine keeps sealed. An agent
declares which providers it may run on, and each actor chooses its provider and inherits a
provider-to-account map for itself and its subagents. See [Model accounts](self-hosting/model-accounts.md).

## Secrets

An agent's code reads **secrets** by name, such as an API key for a service its tools call.
They are set on the engine with `acentric secrets set`, sealed, and never in the code. A
deploy tells you which secrets the code reads that are not set yet.

## People and API keys

**People** sign in to the dashboard and have a **role**: viewer, member, admin or owner. **API
keys** are for programs and the `acentric` command, and each has a **scope** (the whole engine,
one agent, or one actor) and the permissions it holds there. See
[People and keys](self-hosting/people-and-keys.md).
