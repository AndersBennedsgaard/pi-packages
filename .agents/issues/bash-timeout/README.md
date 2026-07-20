# Issues Index

Enforce configurable timeouts on the built-in `bash` tool via a pi extension, so hanging commands (`tail -f`, runaway `find /`, accidentally-foregrounded servers) don't block a session indefinitely.
See `.agents/prd/01-bash-tool-timeout-enforcement.md` for the full PRD.

## Issues

| #   | Path                                           | Title                                                | Type | Blocked by | Status |
| --- | ---------------------------------------------- | ---------------------------------------------------- | ---- | ---------- | ------ |
| 01  | [#01](./01-timeout-policy-and-wiring.md)       | Timeout policy resolution & extension runtime wiring | AFK  | None       | Done   |
| 02  | [#02](./02-package-scaffolding-and-listing.md) | Package scaffolding & registry listing               | AFK  | #01        | Done   |
