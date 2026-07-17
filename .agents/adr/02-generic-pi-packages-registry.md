# Generic Pi Packages Registry (Monorepo Refactor)

**Status:** Accepted

**Date:** 2025-06-XX

## Context

This repository started as a single project hosting one extension,
`devils-advocate` (see ADR 01), laid out directly under `.pi/extensions/`,
`.pi/discussion-personas/`, and `.pi/discussions.config.json` at the repo
root. The author now wants this repository to become a **generic registry
of pi packages** — a growing collection of independently-developed pi
extensions/skills/prompts/themes, each shareable per
`@earendil-works/pi-coding-agent`'s [packages.md](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/packages.md)
conventions, rather than a single-purpose project.

Two structural problems surfaced while planning this refactor:

1. **No monorepo layout existed.** `devils-advocate` lived as if it were the
   only thing this repo would ever contain, with no `packages/` boundary,
   no root `package.json`, and no shared workspace tooling.
2. **`devils-advocate`'s runtime config wasn't actually packageable.**
   `config.ts` read `.pi/discussions.config.json` and
   `.pi/discussion-personas/` relative to the *installing project's* cwd
   unconditionally. That only worked because, so far, the only place the
   extension had ever run was the same repo it was developed in. A real
   consumer installing the package would get no default panel/personas at
   all — `/discuss` would fail immediately post-install until the user
   manually authored both files by hand.

Separately, before locking in a distribution model, the actual behavior of
`pi install git:...` was checked against `dist/core/package-manager.js` /
`dist/utils/git.js` in the installed `@earendil-works/pi-coding-agent`
package: **git installs have no subdirectory concept.** A git source always
clones the whole repository and treats it as exactly one package, reading
one root manifest (or root convention directories). This directly
constrains what a "registry of independently-installable packages" can mean
for git-based consumers, as opposed to npm-based ones.

This ADR is the output of a structured design interview (`grill-me` skill),
resolving each of these points in turn before implementation.

## Decision Drivers

- **Compliance with `packages.md`** over cleverness — the author explicitly
  prioritized "whatever is easiest and most compliant with the official
  recommendations" over any preference for a specific tool.
- **bun-only tooling** for local development — no npm/pnpm workflow is
  acceptable for the author day-to-day, though the produced `package.json`
  files must remain valid, npm-installable artifacts for end users (pi
  itself always runs `npm install` when installing a package, regardless of
  what the package's own maintainers use).
- **Batteries-included consumer experience** — a package should work
  immediately after install, not require the consumer to hand-author config
  files before its own slash command functions.
- **Deferred complexity** — CI, npm publishing, changesets/release tooling,
  and per-resource config merging are all explicitly deferred rather than
  speculatively built now.
- **Existing tooling expectations** — `.agents/` (ADRs, issue tracking)
  already has external tooling built around it expecting a single,
  centralized, repo-root location; this must not be disturbed by the
  package-boundary refactor.
- **Explicitness over implicit inference** (carried over from ADR 01) —
  applies again here to manifest style (explicit `pi` key vs. relying on
  convention-directory auto-discovery) and to config override semantics
  (whole-file override vs. partial/merged).

## Considered Options

For overall repo shape:

1. **Monorepo of multiple independently-installable packages** under
   `packages/<name>/`, each with its own `package.json`.
2. **Single package** bundling multiple resource types under one root
   `package.json`.

For workspace tooling (bun-only constraint given):

1. **Bun workspaces** — single root `bun.lock`, hoisted/shared
   devDependencies, `"workspaces": ["packages/*"]`.
2. **Fully standalone per-package** — each package has its own `bun.lock`
   and `node_modules`, no root workspace linking at all.

For git-based distribution, given git installs clone the whole repo as one
package:

1. **npm-publish each package independently** (scoped, e.g.
   `@you/pi-devils-advocate`) as the only route to true per-package
   installability by strangers.
2. **Accept "whole repo as one package" for git**, with the root manifest
   aggregating every package's resources via globs; per-package manifests
   exist for local-path/future-npm installs but git users always get
   everything at once.
3. **Local-path only**, deferring any real distribution story.

For personas/config bundling inside `devils-advocate` specifically:

1. **Bundle-first with whole-file project override** — package ships
   working defaults; an installing project's own
   `.pi/discussions.config.json` (if present) completely replaces the
   bundled one, with `personasDir` resolved relative to whichever config
   file "won."
2. **Bring-your-own-config, unchanged** — package ships example files only,
   consumer must manually copy them before the extension works.
3. **Hybrid** — bundle default personas only, still require a
   project-authored config file.

## Decision

> We will restructure this repository as a **bun-workspaces monorepo**
> (`packages/<name>/`), where the **root `package.json` doubles as both the
> workspace root and an aggregate `pi` manifest** globbing every package's
> resources (accepting that `git:` installs always install the whole
> registry as one bundle), while **each package also carries its own
> independent `package.json`/`pi` manifest** for local-path installs today
> and npm publishing later. The existing `devils-advocate` extension moves
> into `packages/devils-advocate/` and is fixed to **bundle its own default
> config/personas**, resolved via the package's own on-disk location, with
> **whole-file (not merged) override** by an installing project's own
> `.pi/discussions.config.json` when present.

Specifically:

### Workspace structure
- `packages/<name>/` holds each installable pi package.
- Root `package.json`: `private: true`, `"workspaces": ["packages/*"]`,
  shared `devDependencies` (`typescript`), a root `typecheck` script that
  fans out to every package's own `typecheck` script.
- Root also carries `"keywords": ["pi-package"]` and a `"pi"` key that globs
  across packages:
  ```json
  {
    "pi": {
      "extensions": ["packages/*/extensions"],
      "skills": ["packages/*/skills"],
      "prompts": ["packages/*/prompts"],
      "themes": ["packages/*/themes"]
    }
  }
  ```
  `private: true` does not affect pi's manifest loading (verified against
  `dist/core/package-manager.js`; pi never reads `.private`), so this is
  safe to combine with the workspace-root role.
- Root `.pi/` (settings, discussions data, etc.) becomes the **dev/
  dogfooding harness**: a project-local `.pi/settings.json` installs
  in-progress packages via local path (`./packages/devils-advocate`) so the
  author can actually run `/discuss` while developing it, same as any real
  consumer project would.
- `bun install` at the root is the single lockfile/dependency-management
  entry point; no per-package lockfiles.

### Per-package manifest style
- Every package declares an **explicit `"pi"` key** in its own
  `package.json` (no reliance on convention-directory auto-discovery), even
  where it would coincide with convention paths — consistent with ADR 01's
  "explicitness over implicit inference" driver, and unavoidable anyway for
  resources like `discussion-personas/`/`discussions.config.json` that
  convention-directory discovery has no concept of.
- Naming: **unscoped `pi-<name>`** (e.g. `pi-devils-advocate`) for now, no
  npm scope reserved yet — trivially renamed to a scoped name
  (`@you/pi-devils-advocate`) as a pure rename once npm publishing actually
  starts.
- Every package also gets `"keywords": ["pi-package"]` for future gallery
  discoverability.

### Distribution model
- `git:` installs of this repo always install the **entire registry** as
  one bundle (accepted tradeoff — not a partial regression, since no
  finer-grained git behavior was ever possible).
- Local-path installs (`./packages/<name>`) target exactly one package —
  used for the dogfooding harness today, and available to anyone who clones
  the repo and wants just one package.
- npm publishing per-package (enabling `npm:@you/pi-<name>` installs that
  *do* resolve to a single package) is a deliberate **follow-on**, not part
  of this refactor; a publish pipeline (manual or CI) is future work.

### `devils-advocate` package restructuring
```
packages/devils-advocate/
  package.json            # own "pi" manifest, keywords: ["pi-package"]
  extensions/
    index.ts
    ask-user.ts
    config.ts
    persistence.ts
    personas.ts
    propose-conclusion.ts
  discussion-personas/     # bundled default personas (engineer.md, devils-advocate.md)
  discussions.config.json  # bundled default panel config
  tsconfig.json
  README.md
```
- `config.ts` resolves its **own package directory** at runtime (via
  `import.meta.url`), instead of assuming `.pi/...` under the installing
  project's cwd.
- Resolution/override rule, **whole-file, not merged**:
  1. If `<installingProjectCwd>/.pi/discussions.config.json` exists, use it
     in its entirety; any `personasDir` inside it resolves relative to
     `<cwd>/.pi/`, defaulting to `<cwd>/.pi/discussion-personas/` if
     omitted.
  2. Otherwise, fall back to the package's own bundled
     `discussions.config.json`, with its `personasDir` resolved relative to
     the package's own directory, defaulting to the bundled
     `discussion-personas/`.
  - No field-by-field merging between project and package config — a
     project either fully customizes (its own config *and* its own
     personas) or gets the complete bundled default, avoiding partial-
     override footguns (e.g. a custom panel silently pulling in the
     package's default persona files because `personasDir` was left unset).

### `.agents/` (ADRs, issue tracking)
- Stays **centralized at the repo root** (`.agents/adr/`,
  `.agents/issues/<package-name>/`), not duplicated per package. This is
  planning/authoring metadata, not a shipped resource — it never appears in
  a package's `dependencies`/`bundledDependencies` and has no effect on
  `pi install`. The author's existing tooling also expects this single,
  centralized location.

### Documentation
- Root `README.md` becomes the registry index: short repo blurb + a table
  of packages (name, one-line description, install command).
- Each package gets its own `README.md` with usage details; `devils-
  advocate`'s can stay short and defer to ADR 01/02 for design rationale.

### Deferred (explicit follow-ons)
- CI (typecheck workflow across all packages).
- npm publishing (manual or CI-driven) per package.
- Versioning/release tooling — each package starts at `0.1.0`, independent
  semver, manual bumps, no changesets automation yet.

## Rationale

Monorepo-of-independent-packages (over a single bundled package) directly
matches the stated goal: "a generic packages registry of what I come up
with" implies distinct, independently-versioned things accumulating over
time, not one ever-growing bundle.

Bun workspaces (over fully standalone per-package lockfiles) was chosen
because a pi package's lockfile is purely a dev-time convenience artifact
for the maintainer — consumers never see it; pi installs a package by
running `npm install` against its declared `dependencies`, never reading a
committed lockfile. A single root lockfile is strictly less maintenance
(one `bun install`, one place dependency bumps happen) with no loss of
"compliance," since compliance is about each package's `package.json`/`pi`
manifest shape, not the maintainer's private tooling choice. Standalone
per-package lockfiles would only pay off if individual packages were
expected to be frequently extracted/forked out of this repo in isolation,
which isn't the current goal.

Accepting "git installs the whole repo as one bundle" (over npm-publishing
immediately, or local-path-only) was chosen because the author explicitly
doesn't want npm-publishing pipeline work yet, and because it was verified
(not assumed) that `pi install git:...` has no subdirectory concept at all
— so there was never a version of "fine-grained git installs of a monorepo"
on the table to lose. Aggregating the root manifest via globs means the
git-whole-repo path degrades gracefully (you get everything, which is
still useful) rather than installing nothing or erroring, while individual
per-package manifests are kept ready for local-path use today and a
zero-rework transition to npm publishing later.

Bundling `devils-advocate`'s defaults inside the package itself (over
bring-your-own-config) was chosen because a package requiring manual file
authoring before its own registered command works isn't meaningfully
"packaged" — it defeats the purpose of this refactor. Runtime
self-location via `import.meta.url` is a small, one-time code change.
Whole-file (not merged) override semantics were chosen over partial/merged
config, again favoring explicitness: a project either fully owns its
customization (config + personas together) or gets the complete bundled
default, with no ambiguous partial state where, e.g., a custom panel
config silently references the package's bundled persona files because the
author forgot `personasDir` matters.

Keeping `.agents/` centralized (over per-package) was chosen because it is
authoring/planning metadata that never ships with a package and has no
bearing on `pi install`, and because the author's own tooling already
depends on the centralized location.

## Consequences

### Positive

- Adding a new package to the registry is purely additive: a new
  `packages/<name>/` directory with its own `package.json`, no changes
  required to existing packages, and the root aggregate manifest picks it
  up automatically via the existing globs.
- `devils-advocate` now has a real "works immediately after install"
  experience — bundled defaults mean `/discuss` functions out of the box,
  while still being fully overridable per project.
- One root lockfile and shared devDependencies avoid duplicated dependency
  maintenance across every package.
- The root aggregate manifest means the repo is still meaningfully useful
  to `git:`-based consumers today, without requiring any npm-publishing
  infrastructure to exist yet.
- Per-package manifests are already in the exact shape needed for npm
  publishing later — that transition requires no restructuring, only a
  publish step and (optionally) a scope rename.

### Negative

- `git:` installs of this repo cannot give a consumer just one package —
  they always get the entire registry. This is a real, accepted limitation
  of the distribution model until npm publishing exists.
- Two manifests (root aggregate + per-package) must both be kept in sync
  conceptually whenever a package's resource layout changes, though in
  practice this just means the root's glob patterns rarely need to change
  at all as long as every package follows the `extensions/`/`skills/`/etc.
  subdirectory convention.
- No CI exists yet to catch a package's typecheck breaking; this relies on
  the author remembering to run the root `typecheck` script manually until
  CI is added.
- No changesets/release automation exists; version bumps and changelog
  entries (if any) are manual per package.

### Neutral / Follow-on Actions

- Add a GitHub Actions workflow running the root `typecheck` script (and
  any future lint/test scripts) across all packages.
- Build an npm-publish pipeline (manual `npm publish` per package or CI-
  driven) once a package is deemed shareable; likely paired with adopting
  an npm scope for naming.
- Revisit versioning/changelog tooling (e.g. changesets) once there are
  multiple packages independently evolving and needing coordinated
  releases.
- Consider a generated (rather than hand-maintained) root `README.md`
  package table once the registry grows large enough that manual upkeep
  becomes error-prone.

## Alternatives Rejected

- **Single bundled package instead of a monorepo:** rejected — doesn't
  match the stated goal of a growing registry of distinct, independently-
  evolving packages.
- **Fully standalone per-package lockfiles:** rejected — pure duplication
  of dev-tooling maintenance with no compliance or distribution benefit,
  since lockfiles are never part of what pi installs for a consumer.
- **npm-publish immediately:** rejected for now — explicitly deferred by
  the author; the per-package manifest shape already anticipates it so
  nothing is lost by waiting.
- **Local-path-only distribution (no aggregate root manifest):** rejected
  in favor of also maintaining a working root aggregate manifest, since it
  costs little (a few glob entries) and keeps `git:`-based installs
  functional rather than useless in the interim before npm publishing.
- **Bring-your-own-config for `devils-advocate` (unchanged from ADR 01):**
  rejected — leaves the package non-functional immediately after install,
  which undermines the entire point of packaging it.
- **Partial/merged config override (project config merges field-by-field
  with package defaults):** rejected in favor of whole-file override, to
  avoid ambiguous partial-override states and stay consistent with ADR 01's
  explicitness driver.
- **Per-package `.agents/` directories:** rejected — `.agents/` is
  non-shipped planning metadata with existing tooling that expects a single
  centralized location; duplicating it per package would break that
  tooling for no packaging benefit.

## Further Notes

This ADR is the output of a structured design interview (`grill-me` skill)
covering 11 sequential decision points, including one point where an
assumption (git subdirectory installs) was checked directly against the
installed `@earendil-works/pi-coding-agent` package's source rather than
guessed. Implementation (the actual file moves, `package.json` authoring,
and `config.ts`/persona-loading code changes) is expected to follow as a
separate change once this ADR is reviewed.
