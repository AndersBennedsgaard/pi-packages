# pi-devils-advocate

A [pi](https://github.com/earendil-works/pi) extension that runs a
multi-agent, round-robin discussion between LLM personas (starting with a
constructive "engineer" and a critical "devil's advocate") over a task
description you give it — surfacing ambiguities, missing requirements, and
risks without requiring you to drive every turn.

## What it provides

- `/discuss [--panel <name>] [--slug <name>] <task text>` — start a new
  discussion. Omit the task text to open an editor with a template instead.
- `/discuss --resume <slug>` — continue a previously paused, interrupted,
  or errored discussion.
- `/discussions` — list known discussions (slug, panel, status, first line
  of the task).

Personas can ask you a clarifying question mid-discussion (`ask_user`), and
the discussion concludes only once every persona in the panel agrees
(`propose_conclusion`), or after a round limit is reached and you're
prompted to extend, force-conclude, or redirect it.

The package ships with working default personas and panel configuration, so
`/discuss` works immediately after install — no config authoring required.
An installing project can fully override the defaults with its own
`.pi/discussions.config.json`; see the ADRs below for the exact override
semantics.

## Install

```
pi install ./packages/devils-advocate
```

(from a clone of this registry). See the [root README](../../README.md) for
other install sources (`git:`, and the deferred `npm:` case) and their
tradeoffs.

## Design rationale

This package's design decisions — persona format, turn-taking and
conclusion protocol, discussion state/persistence model, and how it was
packaged for standalone install (config/persona bundling, override rules) —
are documented in full in:

- [`.agents/adr/01-multi-agent-task-discussion-extension.md`](../../.agents/adr/01-multi-agent-task-discussion-extension.md)
- [`.agents/adr/02-generic-pi-packages-registry.md`](../../.agents/adr/02-generic-pi-packages-registry.md)
