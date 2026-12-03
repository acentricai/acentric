# The HTTP API

Everything the dashboard and the `acentric` command do, they do through this API, and so can
your own programs. It is under `/v1` on your server.

- **The full reference** is the server's own OpenAPI 3.1 document, at `/v1/openapi.json`. It is
  made from the same schemas the server checks requests with, so it is always that server's
  version. Load it into any OpenAPI viewer or client generator.
- **The schemas** behind it are in [`packages/protocol`](../../packages/protocol/), and the
  table of every route in
  [`packages/protocol/src/routes.ts`](../../packages/protocol/src/routes.ts).

## Calling it

Send an API key as a bearer token:

```sh
curl https://engine.example.com/v1/me -H "Authorization: Bearer $KEY"
```

`GET /v1/me` says who the key is, what it reaches and what it may do. Keys, their scopes and
their permissions are in [People and keys](../self-hosting/people-and-keys.md).

Bodies are JSON. IDs carry their kind as a prefix: `agt_` an agent, `dep_` a deployment,
`act_` an actor, `inp_` an input, and so on.

## Talking to an actor

```sh
# The agent's ID, by its name
curl "$URL/v1/agents?name=support" -H "$AUTH"

# An actor of it. With an externalId, asking again gives the same actor back
curl -X POST "$URL/v1/agents/agt_.../actors" -H "$AUTH" -H 'content-type: application/json' \
  -d '{"provider": "anthropic", "modelId": "claude-opus-5-5", "reasoning": "medium",
       "name": "customer-42", "externalId": "customer-42", "configuration": {"shop": "Acme"}}'

# Send it a message, or an input of a type the agent declares
curl -X POST "$URL/v1/actors/act_.../inputs" -H "$AUTH" -H 'content-type: application/json' \
  -d '{"type": "message", "payload": {"text": "Where is my order?"}}'

# Follow it
curl -N "$URL/v1/actors/act_.../events" -H "$AUTH"
```

Sending an input answers `202` once the input is stored, not once it is read. Give it an
`externalId` and sending it twice is answered `duplicate` instead of being sent twice.

## Following an actor

`GET /v1/actors/{actor}/events` is a stream of server-sent events:

| Event     | What it is                                                                            |
| --------- | ------------------------------------------------------------------------------------- |
| `message` | One more message of the conversation, whole: the same entry `GET .../messages` lists. |
| `status`  | Where the actor stands (`idle`, `working`, `archived`), sent when that changes.       |

A model's answer is sent once, when it is whole and stored: nothing is streamed while the model
writes it. A `status` of `idle` comes after every message of the turn that ended.

Each `message` event has an `id`, its place in the conversation. To come back after a break,
send the last one you saw as `Last-Event-ID` (or `?after=`), and the stream sends everything
after it.

`GET /v1/actors/{actor}/messages` reads the conversation as a list.

## Lists

A list answers `{ "items": [...], "nextCursor": "..." }`. Pass `?cursor=<nextCursor>` for the
next page; it is `null` on the last.

## Errors

Every failed request is answered with:

```json
{
  "error": {
    "code": "invalid_request",
    "message": "The path is not what this takes",
    "issues": [{ "message": "An ID of this kind is agt_ and 26 characters", "path": ["agent"] }],
    "requestId": "f864415aba573643"
  }
}
```

Decide by `code`, not by `message`, which is for people and may change. `issues` says what was
wrong with a request that failed a schema. `requestId` finds the request in the server's log.
The codes, and the status each is answered with, are in
[`packages/protocol/src/errors.ts`](../../packages/protocol/src/errors.ts).

## A typed client

[`@acentric/client`](../../packages/client/) is the client the command and the dashboard use:
each call is typed by its route. It is not published to npm yet.
