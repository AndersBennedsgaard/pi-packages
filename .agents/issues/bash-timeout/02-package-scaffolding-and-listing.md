# Bash Tool Timeout Enforcement - Package scaffolding & registry listing

Status: Not started

Link: `.agents/prd/01-bash-tool-timeout-enforcement.md`

Wrap the timeout-enforcement extension (#01) in this repository's existing package conventions so it's a properly packaged, installable, and discoverable pi package, consistent with how the existing `devils-advocate` package is set up in this repo.

This includes giving the extension its own package manifest (name, description, `pi` manifest key pointing at its extension entrypoint, dev-only type-checking setup mirroring the existing package's `tsconfig.json`/`typecheck` script), and updating this repository's package listing/README so the new extension is discoverable alongside the existing one. Follow whatever this repo's current convention is at the time this issue is picked up (the monorepo/workspace refactor tracked separately in `.agents/issues/packages-registry-refactor` may or may not have landed yet — use the layout that's actually in place, not a stale assumption).

No behavioral changes to the extension itself in this slice — purely packaging, manifest, and documentation.

## Acceptance criteria

- [ ] The extension has its own package manifest (`package.json`) with a descriptive `name`, `private: true` (or equivalent, matching sibling packages), and a `pi` key pointing at its extension entrypoint
- [ ] A dev-only type-checking setup (`tsconfig.json` + `typecheck` script) mirrors the existing `devils-advocate` package's setup
- [ ] The package is listed in this repository's package index/README so a consumer browsing the repo can discover it
- [ ] `pi install` (or the repo's documented equivalent local-dev flow) successfully picks up the extension from a clean checkout
- [ ] Existing `devils-advocate` package and its manifest/listing are left untouched

## Blocked by

- #01 (Timeout policy resolution & extension runtime wiring)
