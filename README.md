# pi-packages

A growing registry of independently-installable [pi](https://github.com/earendil-works/pi) packages — extensions, skills, prompts, and themes — organized as a bun-workspaces monorepo, one package per directory under `packages/`.

## Packages

| Package                                         | Description                                                                                                                                      | Install                                                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| [`devils-advocate`](./packages/devils-advocate) | Multi-agent round-robin discussion extension (`/discuss`, `/discussions`) with pluggable personas and durable, resumable state.                  | `pi install ./packages/devils-advocate` (local path; see below for other sources) |
| [`bash-timeout`](./packages/bash-timeout)       | Enforces a configurable default and maximum timeout on every built-in `bash` tool call, so a hung command can't block your session indefinitely. | `pi install ./packages/bash-timeout` (local path; see below for other sources)    |

## Installing

Each package is a standalone, `npm install`-able artifact with its own `package.json` and `"pi"` manifest, so it can be installed independently:

- **Local path** (e.g. cloned this repo): `pi install ./packages/<name>`
- **`git:` source**: `pi install git:<this-repo-url>` installs the **entire registry as a single bundle**, not one package.
  This is a hard limitation of pi's git installer, which always clones the whole repository and treats it as one package — there is currently no way to select a single subdirectory from a git install.
  The root `package.json` accounts for this by aggregating every package's resources into one manifest, so a git install still works, it just gives you everything in the registry at once rather than a single package.
- **`npm:` source**: not available yet.
  Publishing each package independently to npm (so `pi install npm:<package-name>` resolves to a single package) is a deliberate, deferred follow-on — every package's `package.json` is already shaped for it, but no package has been published yet.

## Repository layout

This is a bun workspace: `packages/*` are the individual installable packages, and the root `package.json` doubles as both the workspace root (shared `devDependencies`, a `typecheck` script that fans out to every package) and an aggregate `pi` manifest for the git-install case above.

Design rationale for the registry structure lives in [`.agents/adr/02-generic-pi-packages-registry.md`](./.agents/adr/02-generic-pi-packages-registry.md).
