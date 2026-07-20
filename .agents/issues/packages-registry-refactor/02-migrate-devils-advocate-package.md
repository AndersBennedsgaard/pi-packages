# Packages Registry Refactor - Migrate devils-advocate into packages/ layout + dogfooding harness

Status: Done

Link: `.agents/adr/02-generic-pi-packages-registry.md`

Move the existing `devils-advocate` extension from its current ad hoc location (`.pi/extensions/devils-advocate/`) into a proper package at `packages/devils-advocate/`, restructured per ADR 02's layout, and wire up the repo root itself to install and run that package via local path so it can be dogfooded during development — the same way any real consumer project would install it.

This is a structural move only: config/persona loading logic stays behaviorally unchanged in this slice (still resolving `.pi/discussions.config.json`/`.pi/discussion-personas/` relative to the installing project's cwd, same as before — the self-location/bundling fix is the next issue).
The goal here is purely correct package shape + a working dogfooding path, verified by continuing to be able to run `/discuss` from the repo root exactly as before the move.

Target layout:

```text
packages/devils-advocate/
  package.json            # own "pi" manifest, name "pi-devils-advocate", keywords: ["pi-package"]
  extensions/
    index.ts
    ask-user.ts
    config.ts
    persistence.ts
    personas.ts
    propose-conclusion.ts
  tsconfig.json
```

The package's own `package.json` should declare an explicit `"pi"` key (e.g. `"extensions": ["./extensions"]`) rather than relying on convention-directory auto-discovery, per ADR 02's explicitness driver.

At the repo root, add/update a project-local `.pi/settings.json` that installs `./packages/devils-advocate` via local path, so the root project itself picks up the package the same way a consumer would, rather than loading loose files directly.

Existing root-level `.pi/discussion-personas/` and `.pi/discussions.config.json` stay in place for now (still needed until the next issue's bundling fix lands) — just referenced by the moved package's unchanged config-loading code as before.

## Acceptance criteria

- [ ] `packages/devils-advocate/` exists with the layout above; old `.pi/extensions/devils-advocate/` is removed
- [ ] `packages/devils-advocate/package.json` has an explicit `"pi"` manifest, `name: "pi-devils-advocate"`, `keywords: ["pi-package"]`, and its own `typecheck` script
- [ ] Root `.pi/settings.json` installs `packages/devils-advocate` via local path
- [ ] From the repo root, `/discuss` works exactly as it did before the move (using the still-unchanged, still-root-relative config/persona loading)
- [ ] `bun run typecheck` (root fan-out script from issue #01) passes for this package

## Blocked by

- #01 (root workspace scaffold must exist first)
