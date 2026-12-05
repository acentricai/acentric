# Changelog

What changed in each version, for the people who run a server. What a version promises is in
[versions.md](docs/self-hosting/versions.md).

## 0.32.0

**Upgrading from 0.31.** Take this version's image, or take it from the dashboard where an
updater runs. The database is not changed, nothing is deployed again, and the machine program
is the same as 0.31.1's. A server with the Claude provider runs Claude Code once in a while to
renew an account's sign-in: one short answer of the smallest model, on the account's plan.

- **Fixed:** an actor on the `claude` provider no longer fails its turn when the account's
  access token ends partway through it. Claude Code's live process kept the token it read, and
  the API refused it with 401 once it ended. A call refused for its token is now made once more,
  in the same call, on a new process resumed where the session was. If the account's folder
  still holds the token that was refused, Claude Code renews it first.
- **Changed:** before each call on the `claude` provider, an account's token within four minutes
  of its end is renewed, one renewal per account at a time. A session whose process started on
  an older token than the account has now is started again.
- **Changed:** a call that is refused again on a new process, with a token that has not ended,
  reads as signed out, and the account says so until it is signed in again. When the token
  could not be renewed and Claude Code says it is signed in, the call fails as one to try again,
  as before.

## 0.31.1

**Upgrading from 0.31.0.** Take this version's image, or take it from the dashboard where an
updater runs. The database is not changed, and nothing is deployed again. Then have each machine
take the new machine program: `acentric machines update --all`, or Update daemon in the
dashboard. A sandbox that is not connecting since it was started again needs `~/.acentric/lock`
removed and its service started (`sudo systemctl reset-failed acentric-machine` and
`sudo systemctl start acentric-machine`) before it can be updated. A sandbox keeps the service
it was made with: only one made from a base template built by this version has the new one.
Delete the base, and it is built again.

- **Fixed:** a sandbox at Boat that was stopped and started again on another host no longer
  stays offline. The machine program held its folder by the process ID it wrote in
  `~/.acentric/lock`, and on the new boot another program could have that ID. It now holds the
  folder with the system's lock on that file, which ends with the process. A second machine
  program on the same folder is still refused.
- **Changed:** a sandbox's service never stops starting the machine program again after it
  fails (`StartLimitIntervalSec=0`), in the Boat template and in `deploy/sandbox`.

## 0.31.0

**Upgrading from 0.30.** Take this version's image, or take it from the dashboard where an
updater runs. The database is not changed, and deployed agents carry over. The server no longer
reads `ACENTRIC_BOAT_TEMPLATE`: remove it. An account at Boat added before this version has its
base template built the first time a sandbox is made in it without a template. That call, and
any like it, is refused until the base is ready, a few minutes later. Sandboxes made before keep
the disk they were made from.

- **Added:** an account at Boat builds its own base template as it is added: Boat's image with
  the machine program in it, and no script. A sandbox made without `template` is made from it.
  While the base is building, such a sandbox is refused with 409, and a base that failed or was
  deleted is built again. A template says whether it is its account's base, as `base`.
- **Changed:** an account whose only template is its base can be removed, and the base is
  deleted at Boat with it.
- **Changed:** in the dashboard, a sandbox is made from its account's base when no template is
  chosen.
- **Removed:** `ACENTRIC_BOAT_TEMPLATE`, and `deploy/sandbox/boat-template.sh`, which built that
  snapshot by hand.

## 0.30.0

**Upgrading from 0.24.** Take this version's image, or take it from the dashboard where an
updater runs. **The database changes**: the new version backs it up first, then gives each actor
its agent's provider, and its one model account as the account of that provider. An agent no
longer has a provider of its own, and each deployment's definition lists its agent's one
provider as `providers`. Deployed agents carry over and keep running. **The bundle protocol is
now 2**: code built with an older SDK still deploys, as an agent of one provider. Deploy your
agents again with this version's command before the next minor version.

**The API changes, where an actor's provider, model and accounts are set and read.**

- `Agent.provider` is gone. An actor says its own as `provider`, and its model accounts as
  `accounts`, keyed by provider, in place of `account`.
- `POST /v1/agents/{agent}/actors` needs `provider`, `modelId` and `reasoning`, and takes
  `accounts` in place of `account`. A provider left out of `accounts` uses its default.
- `PATCH /v1/actors/{actor}` takes `provider` (with `modelId`) between turns, and `accounts`
  at any time, in a turn or between them. In `accounts`, `null` puts a provider back on its
  default.
- `GET /v1/actors` filters by `provider`.
- The agent SDK: `new Agent({ provider })` is now `new Agent({ providers: [...] })`, or an
  object keyed by provider. A subagent's `create` returns `provider` in place of `account`.
- `acentric actors create` needs `--provider`, `--model` and `--reasoning`, and `--account` can
  be given once for each provider.

- **Added:** an agent can run on several providers. It lists them in order as `providers`, and
  the first is its default. Given as an object, each provider can have a `webSearch` and
  `compactionSettings` of its own, and `webSearch: false` turns web search off for it.
- **Added:** an actor can be moved to another of its agent's providers between turns, with a
  model of that provider. Its conversation goes with it, sent in the new provider's form.
  Compactions another provider wrote are used where they can be read, and passed over where
  they cannot. Images and files the new provider or model cannot take are sent as a line of
  text.
- **Added:** an actor's model accounts can be changed at any time. A call that is waiting to
  try again tries again at once on the new account. `acentric actors update` changes an actor's
  accounts, provider, model, reasoning or name.
- **Changed:** a subagent is given its spawner's model accounts, for every provider, and runs
  on the provider its `create` names, or its agent's first.
- **Changed:** in the dashboard, an actor is created with its provider, model and reasoning,
  and its page changes its provider, model and accounts.

## 0.24.0

**Upgrading from 0.23.** Take this version's image, or take it from the dashboard where an
updater runs. The database is not changed, and deployed agents carry over. The API does not
change.

- **Added:** what a subagent's `create` returns can name the model account the subagent is
  given, by its name or its ID: one of the subagent's provider's. Without one, it is given as
  before: its spawner's account, when the two agents are of one provider, or else the
  provider's default. A name that is no account's, or an account of another provider, creates
  nothing, and the model is told why. It needs the SDK of this version.

## 0.23.0

**Upgrading from 0.22.** Take this version's image, or take it from the dashboard where an
updater runs. The database is not changed, and deployed agents carry over. The API only adds.

- **Added:** a subagent an agent lists can have a `name` of its own: what the model calls it
  in `spawn_agent`. Its `id` stays the agent an actor of it is of, so one deployed agent can
  be listed more than once, each created by its own `create`, on another model or with other
  reasoning or configuration. Names are needed only with the SDK of this version; without one,
  a subagent is called by its agent's name, as before.
- **Added:** each of an agent's `subagents` in the API has its `name` beside its `agent`. One
  deployed before this version has none, and is called by its `agent`. The dashboard shows a
  subagent's name, with its agent beside it when they differ.

## 0.22.0

**Upgrading from 0.21.** Take this version's image, or take it from the dashboard where an
updater runs. **The database changes**: the new version backs it up first, then adds
where a model provider keeps what it has of a conversation besides the engine. Nothing in it
changes, and deployed agents carry over. The API only adds.

- **Added:** Claude, on Claude plans, for a server started with `ACENTRIC_CLAUDE=on`: nothing of
  it is installed or run otherwise. The first start installs the Claude Agent SDK, with Claude
  Code, from npm into `<ACENTRIC_DATA>/claude`, exactly as this version's lockfile has it, each
  package checked against its hash; a later version that has another installs that. An agent
  of `provider: 'claude'` runs on Anthropic's models through Claude Code, with the engine's
  tools and instructions only, and Claude Code's own web search for one with `webSearch: true`.
- **Added:** an account of Claude is made from the dashboard's Add account, Sign in with
  Claude: the server runs Claude Code's `claude auth login` in a folder of the account's own,
  and the code Claude's page shows is pasted back. Claude Code keeps the sign-in there and
  renews it; the server keeps none of it. One that Claude Code says is signed out says so, and
  is signed in again from its menu. `POST /v1/claude-sign-ins`, `GET` and `DELETE
/v1/claude-sign-ins/{signIn}`, and `POST /v1/claude-sign-ins/{signIn}/code`. An account's
  `credential` is `local_sign_in`.
- **Added:** each conversation on Claude has a Claude Code process, stopped after
  `ACENTRIC_CLAUDE_IDLE` (2 minutes) with nothing to do, also while the engine runs its tools,
  and resumed at its next call from what the server keeps of it, as after a restart. At most
  `ACENTRIC_CLAUDE_SESSIONS` are kept at once ([limits.md](docs/self-hosting/limits.md)).
- **Added:** `GET /v1/model-providers` lists the model providers the server has, and how the
  accounts of each are made. The dashboard offers only those.
- **Known:** Claude Code adds to what the model is sent the email of the Claude account and a
  section on the server it runs on; the model is told they are not its work. Claude Code
  compacts a conversation by a summary of its own, and the reasoning before it is not kept.

## 0.21.0

**Upgrading from 0.20.** Take this version's image, or take it from the dashboard where an
updater runs. **The database changes**: the new version backs it up first, then adds where an
account's templates are kept. Nothing in it changes, and deployed agents carry over. The API
only adds.

- **Added:** templates of a Boat account, which its sandboxes can be made from in place of the
  server's own (`ACENTRIC_BOAT_TEMPLATE`). One is built from a script, in a sandbox of the
  account: the script runs first, as `user`, who may use sudo, for up to an hour; then the
  machine program this server hands out is put in with its start-up, and the disk is saved at
  Boat under a name of the server's own, `acentric-tpl-…`, so no snapshot of the account's is
  replaced. The sandbox it was built in is deleted however the build ends. A server builds
  them when it hands out the machine program (`ACENTRIC_DOWNLOADS`), as the image does.
- **Added:** `POST /v1/providers/{provider}/templates` starts a build (`{ name, script }`) and
  answers at once, `building`. `GET` lists an account's templates or reads one, with what its
  build printed, the last 64 KB of it; `DELETE` stops a build under way, and deletes the
  template at Boat. `POST /v1/sandboxes` takes `template`: a ready one of the same account.
- **Added:** in the dashboard, a Boat account's page has Sandboxes and Templates tabs. Build
  template takes a name and a script, and a template shows its script and its output as it
  builds. Create sandbox has a Template choice once one is ready.
- **Changed:** an account at a provider is not removed while it has templates: delete them
  first. A build under way when the server stops has failed when it starts again, and what it
  left at Boat is deleted.
- **Changed:** an API key that builds templates also runs commands and writes files in its
  sandboxes, and saves, reads and deletes snapshots. Give a key you make for an account these
  as well.

## 0.20.0

**Upgrading from 0.19.** Take this version's image, or take it from the dashboard where an
updater runs. **The database changes**: the new version backs it up first, then gives the engine
an ID of its own as a host, which ChatGPT's sign-in names it by. Nothing else in it changes, and
deployed agents carry over. The API only adds.

- **Added:** ChatGPT accounts, whose calls are made on a ChatGPT plan. In the dashboard, Add
  account → ChatGPT → **Sign in with ChatGPT** opens OpenAI's page. The page it sends you to
  once you have signed in does not load: paste its address in the dialog, and the account is
  made. It is OpenAI's Sign in with ChatGPT for open-source apps: the calls go to OpenAI's API,
  and count against the plan's limits, and the plan's usage is at chatgpt.com/settings/usage.
- **Added:** the server renews a ChatGPT account's token before it lapses. When OpenAI says a
  sign-in has ended, the account says it is signed out and its calls fail until it is signed in
  again, from its menu. Removing an account ends its sign-in at OpenAI.
- **Added:** `POST /v1/chatgpt-sign-ins` starts a sign-in, for a new account (`{ name }`) or to
  sign one in again (`{ account }`). `POST /v1/chatgpt-sign-ins/{signIn}/callback` finishes it
  with the address the browser was sent to, `GET` reads it, and `DELETE` gives it up. An account
  made by signing in says whose it is as `signIn.email`, and why it has to be signed in again as
  `signIn.signedOut`.

## 0.19.0

**Upgrading from 0.18.** Take this version's image, or take it from the dashboard where an
updater runs. **The database changes**, for model accounts: the new version backs it up first,
then changes it, and its port answers that it is updating meanwhile. Each actor is given the
model account its calls were made with: its agent's, or else its provider's default, so it goes
on calling as it did. Deployed agents carry over, and nothing is deployed again.

**The API changes, where model accounts are set and read.** A client that gave an agent its
account must give it to each actor instead:

- `Agent.account` is gone, and `PATCH /v1/agents/{agent}` takes only `activeVersion`.
- `POST /v1/agents/{agent}/actors` takes `account`, and an actor says its own as `account`.
- `Account.agents` is replaced by `actors`: how many actors that are not archived are given it.

- **Changed:** a model account is an actor's, not an agent's. An agent is of a provider, and
  each actor is given an account of that provider when it is created: the one asked for, or the
  provider's default. One of another provider is refused, and so is creating an actor when its
  provider has no account. A subagent of the same provider takes its spawner's. An actor keeps
  its account: nothing changes it. `acentric actors create --account` gives one, and
  `acentric accounts` counts each account's actors.
- **Changed:** an account is removed only while no actor that is not archived is given it. An
  archived actor whose account is removed uses its provider's default.
- **Added:** `GET /v1/agents/{agent}/deployments/{deployment}/code` reads a deployment's code,
  as it was deployed, with `agents:read`.
- **Added:** `ACENTRIC_ANTHROPIC_API_URL` puts Anthropic's API somewhere else, for tests: the
  calls of its models and the checks of its keys go there.
- **Changed:** the dashboard's Agents section is new. An agent opens its own dashboard: its
  spend by day split by actor, its actors, archived or deleted from their menu, its
  deployments, each opened to what it declared and its code, made active from its menu, its
  secrets, and its settings. **Deleting an agent, from its settings or from the Agents table,
  deletes its deployments and its actors with all they hold, and cannot be undone:** an agent
  has no archive.
- **Changed:** an actor's page in the dashboard is new: its conversation, live, beside what it
  is, what it and its subagents cost, each of its calls to the model, and its tasks. A model's
  answer clicked with Ctrl, or ⌘, opens the call it came of.

## 0.18.0

**Upgrading from 0.17.** Take this version's image, or take it from the dashboard where an
updater runs. **The database changes**, for a command's images and an actor's instructions:
the new version backs it up first, then changes it, and its port answers that it is updating
meanwhile. Deployed agents carry over, and nothing is deployed again. A machine connected
before stays connected as it was.

- **The tool `view_image` is gone:** a command shows the model images with `show`, below. A
  machine has `show` once it takes this version's machine program: `acentric machines update
--all`, or Update in the dashboard.
- **To disconnect a machine installed before**, take the program again with the new install
  command on it, then `acentric-machine disconnect`.

- **Changed:** a machine is connected in three commands, which `acentric machines add` and the
  dashboard give: `curl -fsSL <engine>/install.sh | sh` installs the machine program, as
  `acentric-machine`, and puts it on the PATH; `acentric-machine enrol` enrols it with its
  token; `acentric-machine connect` keeps it connected in the background, as a launchd agent on
  macOS or a systemd user service on Linux. **Added:** `acentric-machine disconnect` stops it.
  A program installed as `machine` before is linked to the new one, and its service runs as it
  did. The script's `--id` and `--token` still do all three in one go.
- **Changed:** a command shows the model images with `show <file>...`, in its bash command, in
  place of the tool `view_image`, which is gone. The images come after the command's output,
  each checked for the model first. Machines take the program that has `show` when they are
  updated.
- **Added:** an agent's instructions may be a function, which makes them for each actor from
  what it was created with, when it is created: kept with the actor, and made again when it
  moves to another version of its agent. Such an agent needs this version or a later one: an
  engine before refuses to deploy it. Agents whose instructions are text are as they were.
- **Fixed:** a machine's daemon tried only the first address of its engine's host, and never
  reached a server that answers on another: `localhost` is `::1` first, and one listening on
  127.0.0.1 alone was not reached. It tries each in turn.
- **Fixed:** updating a machine's daemon could fail on Linux, saying the program handed out
  does not run there, when the program just written was busy for a moment: it is tried again.
  And an update that worked could be said to have lost its connection before it answered: the
  daemon closes its connection whole before it becomes the new program.

## 0.17.1

**Upgrading from 0.17.0:** take this version's image, or take it from the dashboard where an
updater runs; the database is not changed, and nothing is deployed again. Nothing that worked
changes in the API: what it adds, it adds beside what was.

- **Added:** `GET /v1/usage` adds up by `hour`, `failure`, `kind` and `version` as well, and
  with `split`, each group by another as well, such as each day by provider, in one request.
  `tz` makes days and hours those of a time zone, UTC without it. `failed` narrows to the calls
  that failed, or those that were answered. Totals say how long an answered call took, as
  `medianMs` and `p95Ms`.
- **Added:** `GET /v1/usage/calls` lists the calls of models a filter leaves, newest first, a
  page at a time, with `usage:read`. A key is told of what it reaches, as with `/v1/usage`.
- **Changed:** the dashboard's LLM Usage page is new: the totals of a range, spend, tokens or
  calls by day and by provider, in the viewer's own days, what each provider, model and actor
  with its subagents spent, where the tokens went, and what each agent spent.
- **Changed:** the dashboard's errors are toasts, over a dialog too, and say what the server
  found wrong with a request it refused, such as a name that is not one.
- **Changed:** the dashboard adds machines and sandboxes for every agent, and asks no longer
  which: which agents one is for is still the API's to say. Its pages for model accounts,
  machines and sandboxes have no Agents column, and its top bar no Go to field.

## 0.17.0

**Upgrading from 0.16.** Take this version's image. **The database changes**, for the backups'
settings and people's pictures: the new version backs it up first, then changes it, and its
port answers that it is updating meanwhile. Deployed agents, machines' daemons and the command
carry over: nothing is deployed again.

- **The dashboard's Account page and Engine pages are in Settings now**, the tab at the foot of
  the sidebar: their old addresses (`/account`, `/keys`, `/people`, `/backups`, `/audit`) are
  no more.
- **To take later versions from the dashboard**, with Compose: take this version's recipe
  (`compose.yaml`, `Caddyfile` and `updater.sh`, from the tag `v0.17.0`), keeping `.env` and
  `secrets/`, and set `COMPOSE_PROFILES=updater` in `.env`. Without it, nothing changes: a
  version is taken as before.
- **A new permission, `updates:manage`**, which owners and admins hold. A key made before holds
  it only when it is made again.

- **Changed:** while a new version upgrades the database, the dashboard's own files are served
  as ever, so that it opens and says it is updating. The API answers 503 then, as before.
- **Added:** the next version is taken from the dashboard where an updater runs beside the
  server: Compose's recipe has one, with `COMPOSE_PROFILES=updater`. It downloads the version's
  image, checks its signature, takes it now or at a time, and puts back the one before when the
  new one does not become healthy. `POST` and `DELETE /v1/updates/request` ask it, with the new
  permission `updates:manage`, which owners and admins hold. Caddy, in the Compose and systemd
  recipes, holds requests while the server restarts.
- **Added:** `GET /v1/updates` says the server's version and the versions after it, with their
  notes, as GitHub's releases say, and which to take next: a patch, or the next minor. The
  server asks every few hours while someone looks. `ACENTRIC_UPDATE_CHECK=off` asks nothing.
- **Added:** backups may be set through the API, `PUT /v1/backups/settings`: on or off, how
  often, how many are kept, and a bucket reached with an access key of its own, checked first
  and its secret kept sealed. Once set, they take the place of `ACENTRIC_BACKUP_EVERY`,
  `ACENTRIC_BACKUP_KEEP` and `ACENTRIC_BACKUP_URL`, without a restart. The database gains a
  table for them: a backup is taken before it is changed, as ever.
- **A picture of each person.** `PUT /v1/me/photo` gives the person signed in a picture of
  them (a PNG, JPEG or WebP of 2 MiB at most, known by its bytes), `DELETE /v1/me/photo` takes
  it away, and `GET /v1/users/{user}/photo` shows it to anyone signed in. A person's `photo`
  says which one there is. **The database changes**, for a table of the pictures: the new
  version backs it up first, as it does for any change of it.
- **Settings, in the dashboard.** A tab at the foot of the sidebar opens them in a dialog of
  their own, with what were the Account page and the Engine section's pages, which go:
  - **Account:** your picture, name, email and role, and where you are signed in, each signed
    out from its row. Your password is changed with a reset link, as an admin gives one.
  - **People:** the members, their roles and whether they can sign in, and Invite, which makes
    a link. Invites are no longer listed.
  - **API keys:** each key gets every permission its reach allows that you hold: one agent, one
    actor (from every actor), or the whole engine. A new key is shown once, to copy.
  - **Backups:** when the next is taken, where they are stored, Back up now, and the backups;
    turning them on or off, how often, how many, and a bucket, from the dashboard.
  - **Audit log:** narrowed by action, a page at a time, each event opened whole.
  - **Updates:** the version, whether there is a newer one, and each one's notes; where an
    updater runs, Download, then Update now or Schedule. While the server takes a version,
    every page says it is updating, and the dashboard opens at its home once it answers.

## 0.16.1

Fixes. **Upgrading from 0.16.0:** take this version's image; the database is not changed, and
nothing is deployed again. Two of the fixes change what a server does:

- Deleting an agent now deletes the subagents under its actors, of other agents too, as
  deleting an actor deletes those under it.
- A service's key made with a person's key is held to that person: it does no more than they
  may, and stops while they are disabled.

- **Fixed:** the dashboard's API keys page failed after the Agents page, in a new tab, and said
  the server could not be reached. It says so now only when it could not.
- **Fixed:** one who followed an actor's events and went could stop the actor answering: a
  listener that fails is its own failure now. A stream that catches up a long conversation
  reads the next part once the last is taken, not all of it into memory.
- **Fixed:** an agent's MCP servers were reached from the server past `ACENTRIC_AGENT_NETWORK`:
  this machine, its private network, a cloud's metadata address. They are reached as far as
  agents' code may reach now.
- **Fixed:** what a server holds in memory had no end: actors only read, the code of every
  deployment ever called, every email a sign-in failed with, and every SQL statement made. Each
  has a number now ([limits.md](docs/self-hosting/limits.md)).
- **Fixed:** with `ACENTRIC_BACKUP_EVERY` past 24 days, the server took backups one after
  another. A backup now checks that the data's disk has room for the copy of the database it
  makes there, where only the backups' disk was checked.

- **Fixed:** a turn interrupted while an agent was spawned went on to make the rest of its
  answer's calls.
- **Fixed:** deleting an agent left the subagents of other agents under its actors, which then
  failed every turn that wrote to their parent. They go with it now.
- **Fixed:** a store closed with writes still to be stored failed them; every request's sign-in
  waited for the disk; `/health` said 200 when the database's reader had gone.
- **Fixed:** a file sent to a machine in chunks was read whole into memory before its size was
  checked.
- **Fixed:** a service's key made with a person's key kept all it held when the person was
  disabled or given a smaller role.
- **Fixed:** two accounts of a provider could both be its default.
- **Fixed:** tries at signing in all at once got past the five allowed, and failures were never
  forgotten: they are forgotten a day after the last.
- **Fixed:** a key of an agent that was deleted was answered 404 for the list of agents.
- **Fixed:** a machine's daemon taking an update answered nothing else until it was done, and
  could be given up meanwhile.

## 0.16.0

**Upgrading from 0.15.0.** The database, deployed agents, machines' daemons and the command
carry over; nothing is deployed again. Before you start the new version:

- **Take this version's recipe** (its tag, `v0.16.0`). Each gives the keys as files now: make
  the files from the values you have (`ACENTRIC_SECRET_KEY` and `ACENTRIC_ADMIN_KEY`), as its
  README says, and take them out of the environment. A server given both a key and its `_FILE`
  does not start.
- **Look at `ACENTRIC_MAX_TURNS`.** A server now takes 1,000 actors in a turn at once where it
  took 100. On a machine smaller than 2 vCPU and 4 GB, set it lower.
- **A new server's first key** is in `/data/first-admin-key`, not its log.

Then upgrade as the recipe's README says ([versions.md](docs/self-hosting/versions.md#what-an-upgrade-looks-like)).

- **Upgrades, tested.** CI upgrades the last release's server to each commit of `main`, on
  data it filled, and goes back again; a release does it before anything is pushed. Every
  release leaves a backup of a server filled as people fill one, which each later version
  opens in its tests.
- **A server that is upgrading says so.** While a new version backs up and changes the
  database, its port answers 503 with why, and 200 at the new `/health/live`. The Kubernetes
  recipe's startup and liveness probes ask `/health/live`, so a long upgrade is not stopped
  and started again.
- **Keys from files.** `ACENTRIC_SECRET_KEY`, `ACENTRIC_SECRET_KEYS_OLD` and
  `ACENTRIC_ADMIN_KEY` are read from the file `<name>_FILE` names, too. Every recipe now gives
  the keys as files: **take the recipe of the version you run** (0.15.0's are at its tag).
- **The first key is not logged.** A server with no admin key writes the key it makes to
  `/data/first-admin-key`, for its user alone, in place of printing it.
- **Changing the secrets key.** `acentric-server reseal` seals everything again with the
  current key, and the server says, as it starts, what is still sealed with an old one
  ([secrets.md](docs/self-hosting/secrets.md)).
- **Logs.** A line for each request (route, status, how long, whose), each turn that ended,
  and each call of a model that failed; what failed, with its context and stack. As text, or
  as JSON with `ACENTRIC_LOG_FORMAT=json`; `ACENTRIC_LOG_LEVEL` for more or less.
- **Metrics.** With `ACENTRIC_METRICS_PORT`, Prometheus' metrics at `/metrics` on a port of
  their own: requests, turns, calls of models with their tokens and cost, tool calls, actors
  working, daemons connected, the database's size, blobs, and the newest backup.
- **`/health` means it.** It answers 503 with why when the database does not answer, no
  process runs agents' code, or the server is stopping (for three seconds before it takes no
  more). Quiet connections are kept 65 seconds, past what is in front keeps them.
- **How many turns at once.** `ACENTRIC_MAX_TURNS` is how many actors are in a turn at once:
  1,000 without it, where it was 100 and not a setting. Measured, 100 held a server back at a
  tenth of what it could do, and a machine of 2 vCPU and 4 GB takes 1,000. [limits.md](docs/self-hosting/limits.md) has what was measured, and how large a machine to
  run. The metrics say turns running and waiting, actors in memory, and the server's CPU.
- **Deleting an actor.** An archived actor, with its subagents and their conversations, is
  deleted with `DELETE /v1/actors/{actor}`, `acentric actors delete <actor> --yes`, or the
  dashboard; what it cost stays in the usage.
- **Old data removed.** Expired sessions and links always; archived actors, the audit log
  and usage past `ACENTRIC_RETAIN_ARCHIVED`, `ACENTRIC_RETAIN_AUDIT` and
  `ACENTRIC_RETAIN_USAGE`, when they are set ([data.md](docs/self-hosting/data.md)). A new database gives back to
  the disk what is removed; `acentric-server compact` has one made before do so.
- **A guide to running a server.** [deploy/README.md](deploy/README.md) goes from which
  recipe, through what to have before it starts and its first start, to what to watch and do
  while it runs. [settings.md](docs/self-hosting/settings.md) has every setting. [versions.md](docs/self-hosting/versions.md) says
  which versions go to which at once and what an upgrade looks like as it goes, and each
  recipe has how to upgrade it and go back.
- **Fixed:** deleting an agent left its actors' machine commands in the database.
- **Fixed:** the Kubernetes recipe's settings, replaced in its README's example, dropped
  `ACENTRIC_BACKUP_DIR`, so backups were on the data's volume: they are merged now.
- **Fixed:** a backup now names the key of actors' variables among the keys it needs; the
  Compose recipe's `.env.example` was missing from the repository; the AWS recipe's data
  volume was not formatted (its label was too long for XFS).

## 0.15.0

The first release of the rewritten engine. It has nothing in common with the npm packages of
the same names up to 0.14, which belong to an earlier project: nothing of this one is
published to npm.

- **Agents and actors.** Agents are written with the SDK that `acentric init` puts in a
  project, deployed with `acentric deploy`, and run in workerd isolates outside the server.
  An actor's turns are kept as they go, and go on where they were after a restart.
- **Models.** OpenAI, Anthropic and Fireworks, with model accounts by API key, usage and cost
  of every call, and compaction that each provider does natively.
- **What actors do.** Tools, scripts (code mode), MCP servers, subagents, schedules, and
  commands on machines.
- **Machines.** The machine program, installed from the server with one command, connects
  out to it and is updated from it. Sandboxes are made at Docker (for testing) and Boat.
- **People.** Sign-in with email and password, roles, invites and password-reset links by
  link, API keys, sessions, and an audit log.
- **Backups.** The server backs itself up every day and before an upgrade, keeping the newest
  of each kind, and `acentric-server backup`, `check-backup` and `restore` take, check and put
  back one. Only one server runs on a folder of data at a time. With `ACENTRIC_BACKUP_URL`,
  each is copied to a bucket at S3, or at a store that speaks its API, and restored from it.
- **The dashboard**, served by the server: agents, actors and their conversations, machines
  and sandboxes, model accounts and usage, API keys, people, the audit log, and your account.
- **Deploy recipes**: Docker Compose with Caddy, Kubernetes, systemd (Docker or Podman), and
  Terraform for one EC2 instance on AWS, with its data on a volume of its own, snapshots of
  it, and its backups in S3.
- **The images**, `ghcr.io/acentricai/acentric-server` and `ghcr.io/acentricai/acentric-sandbox`,
  for linux/amd64 and linux/arm64, signed.
