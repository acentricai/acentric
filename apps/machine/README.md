# acentric-machine

The daemon on a machine, in Rust. It connects out to an engine over a WebSocket, runs the
commands the engine's actors ask for, and reads and writes files for them. A command it runs
keeps running when the connection drops, and its ending is sent again until the engine has it.

```text
acentric-machine enrol --server <url> --id <id> --token <token>   joins this machine to an engine, once
acentric-machine connect                                          stays connected, as a service
acentric-machine disconnect                                       stops the service
```

The engine hands out an install script for it at `/install.sh`, and `acentric machines add`
prints the commands for a new machine ([Machines](../../docs/guides/machines.md)). It runs on
Linux and macOS.

## Working on it

```sh
pnpm check:rust   # cargo fmt, clippy and test, as CI runs them
```

`src/main.rs` has every command and setting. `src/daemon.rs` is the connection,
`src/commands.rs` the commands, `src/files.rs` the files, and `src/service.rs` how it runs as a
service on each system.
