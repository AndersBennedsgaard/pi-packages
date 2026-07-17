# Packages Registry Refactor - Registry documentation

Status: Done

Link: `.agents/adr/02-generic-pi-packages-registry.md`

Document the repository as a pi packages registry.

At the root, write/replace `README.md` so it serves as the registry index: a short blurb describing the repo's purpose (a growing collection of independently-installable pi packages), followed by a table listing each package with its name, a one-line description, and an install command (local path today; note that `git:` installs pull the whole registry as one bundle per ADR 02, and that npm publishing is a deferred follow-on).

At `packages/devils-advocate/README.md`, write a short usage doc: what the package provides (`/discuss`, `/discussions` commands), how to install it, and a pointer to `.agents/adr/01-...md` and `.agents/adr/02-...md` for full design rationale rather than duplicating it.

## Acceptance criteria

- [x] Root `README.md` describes the repo as a pi packages registry and includes a package table (name, description, install command) covering at least `devils-advocate`
- [x] Root `README.md` notes the git-installs-whole-registry limitation and that npm publishing is deferred
- [x] `packages/devils-advocate/README.md` exists with usage instructions and links out to ADR 01/02 instead of restating their content

## Blocked by

- #02 (package must exist at `packages/devils-advocate/` to document its real location/usage)
