# Running a server

The server is one image, for linux/amd64 and linux/arm64. It is the API, the dashboard, the
engine and everything it hands out (the `acentric` command, the machine program) in one
process, on one SQLite database.

## To try it

```sh
docker run -p 4000:4000 -v acentric-data:/data \
  -e ACENTRIC_SECRET_KEY=<32 bytes, as 64 hex characters> \
  ghcr.io/acentricai/acentric-server:0.24.0
```

[The quickstart](../guides/quickstart.md) goes from there to an agent you can talk to.

## To run one whose data you keep

[deploy/](../../deploy/README.md) is the guide: what to have before the first start, the first
start itself, and what to do while it runs. It has a recipe for each way of running it, each
tested as it is written:

| Recipe                                                | For                                                         |
| ----------------------------------------------------- | ----------------------------------------------------------- |
| [compose](../../deploy/compose/README.md)             | One machine with Docker, behind Caddy. The quickest.        |
| [kubernetes](../../deploy/kubernetes/README.md)       | A Kubernetes cluster, behind a Gateway or an Ingress.       |
| [systemd](../../deploy/systemd/README.md)             | A machine whose services systemd runs, by Docker or Podman. |
| [terraform/aws](../../deploy/terraform/aws/README.md) | One EC2 instance, with snapshots and backups in S3.         |

A server is one process, not a cluster. One that outgrows its machine is given a larger one.

## What it needs

- **A secrets key**, `ACENTRIC_SECRET_KEY`: 32 random bytes (`openssl rand -hex 32`). Agents'
  secrets, model accounts' keys and actors' variables are sealed with it. Without it, the
  server keeps none of those. Keep a copy somewhere other than the server: without it, the
  secrets in a backup do not open. [Secrets](secrets.md) says how to change it.
- **A public URL**, `ACENTRIC_PUBLIC_URL`, with HTTPS in front: where people reach it, which
  the links it makes and the install scripts it hands out start with.
- **A disk** for `/data`: the database, and the images and files of conversations in
  `/data/blobs`. A local disk or a block volume, never a network file system.

The secrets key and the admin key can be given as files instead (`ACENTRIC_SECRET_KEY_FILE`,
`ACENTRIC_ADMIN_KEY_FILE`), as the recipes do. Every setting is in [settings](settings.md).

## The first start

- With no admin key, it makes one that may do everything, and writes it to
  `/data/first-admin-key`, not to its log. Copy it, and remove the file.
- While it has no person, it prints a setup link. Whoever opens it becomes the owner.

Then add people, keys and model accounts: [People and keys](people-and-keys.md),
[Model accounts](model-accounts.md).

## While it runs

| Topic                                | What it covers                                                        |
| ------------------------------------ | --------------------------------------------------------------------- |
| [Backups](backups.md)                | The daily backup, the one before an upgrade, and putting one back.    |
| [Versions and upgrades](versions.md) | What a version promises, checking an image, upgrading and going back. |
| [Data](data.md)                      | What the server keeps, and for how long.                              |
| [Limits](limits.md)                  | What one server handles, and how large a machine to give it.          |
| [Secrets](secrets.md)                | The secrets key and the admin key, and changing them.                 |
| [Sandboxes](sandboxes.md)            | Machines the server makes itself, at Docker or Boat.                  |
| [Settings](settings.md)              | Every setting.                                                        |

Do not copy `/data` while the server runs: take a backup instead.
