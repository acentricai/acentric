# Quickstart

From nothing to an agent you can talk to, on your own computer, in about five minutes. You need
Docker, and a key for a model provider (Anthropic is used here; OpenAI and Fireworks work the
same way).

## 1. Run a server

```sh
docker run -d --name acentric -p 4000:4000 -v acentric-data:/data \
  -e ACENTRIC_SECRET_KEY=$(openssl rand -hex 32) \
  ghcr.io/acentricai/acentric-server:0.24.0
```

`ACENTRIC_SECRET_KEY` is what the server seals secrets and model keys with. This one is thrown
away with the shell, which is fine for a try. For a server whose data you keep, see
[Running a server](../self-hosting/running-a-server.md).

On its first start the server makes an API key that may do everything, and writes it to
`/data/first-admin-key`:

```sh
docker exec acentric cat /data/first-admin-key
```

It also prints a setup link in its log (`docker logs acentric`). Open it, with `localhost` in
place of `0.0.0.0`, to make yourself the owner and sign in to the dashboard at
<http://localhost:4000>.

## 2. Install the command

The `acentric` command is installed from your server, so it is always the server's version. It
needs Node 24 or newer, and fetches its own when there is none.

```sh
curl -fsSL http://localhost:4000/install-cli.sh | sh
acentric login --key <the key from step 1>
```

## 3. Make and deploy an agent

```sh
acentric init my-agents && cd my-agents
acentric deploy
```

`init` makes a project with one agent, in `agents/my-agents.ts`:

```ts
import { Agent } from '@acentric/agent';

export default new Agent({
  providers: ['anthropic'],
  instructions: 'You are my-agents.',
});
```

`deploy` bundles it and sends it to the server, which answers
`my-agents: deployed as v1`.

## 4. Give it a model

```sh
acentric accounts add anthropic main
```

It asks for the key, checks it with Anthropic, and keeps it sealed. The first account of a
provider is its default.

## 5. Talk to it

```sh
acentric actors create my-agents --provider anthropic --model claude-opus-5-5 --reasoning medium --name first
acentric actors send my-agents/first "Hello" --follow
```

An actor is one running conversation of the agent. `--follow` prints what it does until its
turn ends. You can watch the same actor in the dashboard, and send it more there.

## Next

- Give the agent tools, inputs and configuration: [Writing an agent](writing-an-agent.md).
- Learn the words used everywhere else: [Concepts](../concepts.md).
- Every command: [the CLI reference](../reference/cli.md).
