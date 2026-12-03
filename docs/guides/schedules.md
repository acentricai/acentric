# Schedules

Every actor's model has a `schedule` tool: it sets a note for its later self, at a time or
after a while. When the time comes, the note arrives in the actor's mailbox as a notice and
wakes it. It is how an agent follows up tomorrow, checks a deploy in ten minutes, or does
something every morning.

- A schedule fires **once**. Something that repeats is scheduled again each time it fires.
- It is stored like everything else, so it survives a restart. One that was due while the
  engine was down fires when it comes back, and the notice says it is late.
- It is a task, with an ID: `stop` takes it back before it fires.

## What the notice says

Without anything in the agent, the notice is the model's own note. `schedule.handler` lets the
agent's code write it instead, from the note, the times, and the actor's context:

```ts
export default new Agent({
  providers: ['anthropic'],
  instructions: 'You look after the nightly build.',
  schedule: {
    handler: (fired, context) =>
      `It is ${fired.firedAt.toISOString()}. You wrote: ${fired.note}. ` +
      `Check the build of ${context.configuration.branch}.`,
  },
  configuration: z.object({ branch: z.string() }),
});
```

| Field     | What it is                                                         |
| --------- | ------------------------------------------------------------------ |
| `note`    | What the model wrote for its later self.                           |
| `dueAt`   | The time it was set for.                                           |
| `firedAt` | When it fired: later than `dueAt` when the engine was not running. |
