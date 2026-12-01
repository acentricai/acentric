# @acentric/ai

Calls model providers. It has the interface a provider implements, the codecs of the wire
formats providers share, and the providers themselves, in `src/providers`:

- `openai.ts`: OpenAI, and ChatGPT plans (with `chatgpt-sign-in.ts`).
- `anthropic.ts`: Anthropic.
- `fireworks.ts`: Fireworks.
- `claude/`: Claude plans, through the Claude Agent SDK.

A provider writes its own request and reads its own answer. Nothing in the engine names a
provider. `src/catalog.ts` lists the models each is known to serve.

The tests never call a provider: they replay what was recorded of the real one, in
`test/fixtures`. [CONTRIBUTING.md](../../CONTRIBUTING.md#model-providers) says how to record
them, and how to add a provider.

Tests are in `test/`, and run from the root of the repository: `pnpm test`, or `pnpm build &&
pnpm vitest run packages/ai` for this package alone.
