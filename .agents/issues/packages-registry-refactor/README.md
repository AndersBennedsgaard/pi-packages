# Issues Index

Refactor this repository into a generic bun-workspaces monorepo registry of independently-installable pi packages, per `.agents/adr/02-generic-pi-packages-registry.md`.
Migrates the existing `devils-advocate` extension into the new `packages/<name>/` layout, fixes its config/persona bundling so it works immediately after install, and documents the registry.

## Issues

| #   | Path                                           | Title                                                                | Type | Blocked by | Status |
| --- | ---------------------------------------------- | -------------------------------------------------------------------- | ---- | ---------- | ------ |
| 01  | [#01](./01-root-workspace-scaffold.md)         | Root workspace scaffold (bun workspaces + aggregate pi manifest)     | AFK  | None       | Done   |
| 02  | [#02](./02-migrate-devils-advocate-package.md) | Migrate devils-advocate into packages/ layout + dogfooding harness   | AFK  | #01        | Done   |
| 03  | [#03](./03-bundle-personas-config-override.md) | Bundle default personas/config + self-location + whole-file override | AFK  | #02        | Done   |
| 04  | [#04](./04-registry-documentation.md)          | Registry documentation                                               | AFK  | #02        | Done   |
