# Packages Registry Refactor - Bundle default personas/config + self-location + whole-file override

Status: Done

Link: `.agents/adr/02-generic-pi-packages-registry.md`

Fix `devils-advocate`'s config/persona loading so the package works immediately after being installed anywhere, not just when developed in-place at this repo's root.
Currently `config.ts` assumes `.pi/discussions.config.json` and `.pi/discussion-personas/` live under the *installing project's* cwd unconditionally — a real consumer project has neither, so `/discuss` would fail immediately post-install.

Ship working defaults bundled inside the package itself: `packages/devils-advocate/discussion-personas/` (the existing `engineer.md`/`devils-advocate.md`) and `packages/devils-advocate/discussions.config.json`.
The extension's own code must resolve its package's on-disk location at runtime (e.g. via `import.meta.url`) rather than assuming any relationship to cwd.

Implement whole-file (not merged) override precedence:

1. If `<installingProjectCwd>/.pi/discussions.config.json` exists, use it in its entirety.
   Any `personasDir` field inside it resolves relative to `<cwd>/.pi/`, defaulting to `<cwd>/.pi/discussion-personas/` if the field is omitted.
2. Otherwise, fall back to the package's own bundled `discussions.config.json`, whose `personasDir` resolves relative to the package's own directory, defaulting to the bundled `discussion-personas/`.

No field-by-field merging between project and package config in either direction — a project either fully owns its customization (its own config *and* its own personas) or gets the complete bundled default.

Once this lands, remove the now-superseded root-level `.pi/discussion-personas/` and `.pi/discussions.config.json` (from before this refactor), and verify both paths of the override behavior using the dogfooding harness set up in issue #02:

- With no project-level `.pi/discussions.config.json` present at the repo root → `/discuss` uses the bundled package defaults.
- With a project-level `.pi/discussions.config.json` (+ optionally its own `discussion-personas/`) temporarily added at the repo root → `/discuss` uses that instead, entirely.

## Acceptance criteria

- [x] `packages/devils-advocate/discussion-personas/` and `packages/devils-advocate/discussions.config.json` exist as bundled defaults
- [x] Config/persona loading code resolves the package's own directory at runtime (not cwd-relative assumptions)
- [x] Whole-file override implemented exactly as specified: project config (if present) fully replaces package defaults, no merging
- [x] Root-level `.pi/discussion-personas/` and `.pi/discussions.config.json` (pre-refactor originals) are deleted
- [x] Verified via the dogfooding harness: `/discuss` works with no project override present (bundled defaults), and works with a project override present (project config wins entirely)
- [x] `bun run typecheck` passes

## Blocked by

- #02 (package must exist at `packages/devils-advocate/` with dogfooding harness wired up)
