# Packages Registry Refactor - Root workspace scaffold (bun workspaces + aggregate pi manifest)

Status: Done

Link: `.agents/adr/02-generic-pi-packages-registry.md`

Set up the repository root as a bun-workspaces monorepo that will host `packages/<name>/` pi packages, while simultaneously serving as an aggregate pi package itself (so `git:` installs of the whole repo still resolve to something useful, per ADR 02).

Create a root `package.json` that is `private: true`, declares `"workspaces": ["packages/*"]`, holds shared `devDependencies` (`typescript`), and carries an aggregate `"pi"` manifest globbing every package's conventional resource directories (`packages/*/extensions`, `packages/*/skills`, `packages/*/prompts`, `packages/*/themes`). Add `"keywords": ["pi-package"]` to the root manifest too. Add a root script (e.g. `typecheck`) that fans out to every workspace package's own `typecheck` script.

Update `.gitignore` as needed for the workspace-level `node_modules` and `bun.lock` (single root lockfile, no per-package lockfiles per ADR 02).

This slice does not need `packages/` to contain anything yet — an empty or not-yet-existing `packages/` directory with correct glob patterns is fine; the next issue populates it. `bun install` should succeed cleanly at the root once this is in place.

## Acceptance criteria

- [ ] Root `package.json` exists with `private: true`, `"workspaces": ["packages/*"]`, `"keywords": ["pi-package"]`, and a `"pi"` key globbing `packages/*/{extensions,skills,prompts,themes}`
- [ ] Root `devDependencies` includes `typescript`; root has a `typecheck` script that fans out across workspace packages (e.g. via `bun run --filter './packages/*' typecheck`)
- [ ] `bun install` succeeds at the repo root and produces a single root `bun.lock`
- [ ] `.gitignore` correctly ignores workspace `node_modules` (root and per-package) without ignoring source files
- [ ] No `packages/*` lockfiles or per-package `node_modules` are committed

## Blocked by

None - can start immediately
