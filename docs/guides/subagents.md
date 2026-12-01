# Subagents

An actor can hand work to other actors: it **spawns** them, gives them work by message, and
hears back from them by message. Each subagent is an actor like any other, with its own
conversation, its own model and, if it has one, its own machine. It keeps going after it
reports, so a follow-up needs no second briefing.

## Listing the agents an actor may spawn

A subagent is another agent you deployed. The agent that spawns lists it by the name it was
deployed under:

```ts
export default new Agent({
  provider: 'anthropic',
  instructions: 'You plan the work, and hand research to researchers.',
  subagents: [
    {
      id: 'researcher',
      description: 'Looks a question up on the web and reports back.',
    },
  ],
});
```

The model is told each subagent's `description`, and decides when to spawn one. It gets two
tools:

- `spawn_agent` creates one, idle, under a name the model chooses.
- `message_agent` sends it work, and anything after: a change, a question.

A subagent's answer reaches the spawning actor as a notice in its mailbox, which wakes it. A
subagent talks only to the actor that spawned it (as `parent`), and to its own subagents:
messages go up and down, never across. `stop` with a subagent's name stops it and everything
it started.

## What a subagent is created with

Without `params`, a subagent is created on the spawning actor's machine and directory, with its
own agent's defaults. `params` lets you decide, from what the model gives and from the spawning
actor's context:

```ts
subagents: [
  {
    id: 'researcher',
    name: 'deep_researcher',
    description: 'For questions that need a long look.',
    params: {
      schema: z.object({ topic: z.enum(['legal', 'technical']) }),
      create: ({ topic }, context) => ({
        reasoning: 'high',
        machine: null,
        configuration: { topic, for: context.actorName },
      }),
    },
  },
],
```

`schema` is what the model fills in when it spawns one. `create` returns:

| Field           | Left out                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------ |
| `machine`       | The spawning actor's machine and directory. `null` gives it none.                          |
| `account`       | The spawning actor's model account when both agents are of one provider, else the default. |
| `modelId`       | The subagent's own default model.                                                          |
| `reasoning`     | The default.                                                                               |
| `configuration` | None: the subagent's own schema fills in its defaults.                                     |

One deployed agent can be listed more than once, each with its own `name` and `params`, such as
a quick researcher and a thorough one.

## Seeing them

`GET /v1/actors/{actor}/subagents` lists the actors an actor spawned. The dashboard shows them
with their parent, and each one's conversation like any actor's.
