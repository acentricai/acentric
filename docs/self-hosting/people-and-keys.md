# People and API keys

Two kinds of caller reach the server. **People** sign in to the dashboard with an email and a
password, and have a role. **API keys** are for programs, CI and the `acentric` command, and
have a scope and permissions.

## The first person

While the server has no person, it prints a setup link in its log. Whoever opens it gives an
email and a password and becomes the **owner**. The link works once, for a week.

Set `ACENTRIC_PUBLIC_URL` to where people reach the server, so the links it makes start there.

## Inviting people

An admin makes an invite link from the dashboard (or `POST /v1/invites`), with the role the
person will have. It opens at `/invite?token=...`. The server sends no email: share the link
yourself.

An admin can also make a password reset link for someone. An owner who is locked out runs this
on the server itself:

```sh
acentric-server reset-link <email>
```

## Roles

| Role       | May                                                                                                         |
| ---------- | ----------------------------------------------------------------------------------------------------------- |
| **viewer** | Read agents, actors and usage.                                                                              |
| **member** | And deploy agents, set their secrets, create, send to and stop actors, run commands on machines, make keys. |
| **admin**  | And manage machines, model accounts, people, backups and upgrades, and read the audit log.                  |
| **owner**  | What an admin may. Only an owner changes an admin's or owner's role, and there is always an owner.          |

## API keys

On its first start with no key, the server makes one that may do everything, and writes it to
`<data>/first-admin-key` (not to its log). Copy it, and remove the file. To choose it yourself,
set `ACENTRIC_ADMIN_KEY`. Other keys are made with it, or by a person, from the dashboard or
`POST /v1/keys`. A key's token is shown once, when it is made.

A key has a **scope**, which is what it reaches, and **permissions**, which are what it may do
there:

| Scope    | Reaches                   | May hold                                                                       |
| -------- | ------------------------- | ------------------------------------------------------------------------------ |
| `engine` | Everything.               | Any permission.                                                                |
| `agent`  | One agent and its actors. | Reading and deploying it, its secrets, its actors, its usage, and making keys. |
| `actor`  | One actor.                | `actors:read`, `actors:send`, `actors:stop`.                                   |

Give each program the narrowest key that works: CI an `agent` key with `agents:deploy`, a chat
front end an `actor` key per conversation. A key can expire (`expiresAt`), and revoking one
revokes every key it made. A `service` key belongs to no person, so it outlasts whoever made it.

A key is sent as `Authorization: Bearer <key>`.

The permissions are listed in
[`packages/protocol/src/auth.ts`](../../packages/protocol/src/auth.ts).

## The audit log

What people and keys do is recorded: `GET /v1/audit-events`, or the dashboard's audit page. It
is added to and never changed. How long it is kept is in [data](data.md).
