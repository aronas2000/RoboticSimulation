# Taelox repository instructions

Taelox is a browser-based industrial robotics simulation and offline programming research workspace. Read [the Codex handoff](docs/CODEX_HANDOFF.md) for the current release checkpoint, component map, and roadmap. Use the current GitHub main branch as the source of truth.

## Development

- Use Node.js 24. Run `npm ci`, `npm test`, and `npm run build`. Follow [the README](README.md) to initialize a fresh local database and start Vite.
- Use SQLite/D1 for persisted Study records and private R2 storage for display geometry. Preserve authenticated owner scoping, revisions, recovery drafts, and existing Study upgrades. Exercise Create, Save, reopen, and any changed catalog actions through the normal UI when feasible.
- Keep published library definitions and mesh paths stable. Store resource version, placement, joint state, and paths by Study instance. Verify that two instances can be changed and reopened independently.
- Make frame ownership and units explicit. Preserve the reference geometry pose when evaluating articulation. Use Process Simulate workflows as engineering references and retain Taelox's own visual identity.
- Keep private JT fixtures, vendor reference material, Study records and exports, credentials, local databases, and build output out of Git. An authorized local fixture can be used with `JT_TEST_FILE=/absolute/path/to/kr60_ha.jt npm test`. Preserve existing asset and dependency licenses.

## Releases

- The maintainer's standing preference is to merge verified Taelox product changes into GitHub main and publish them to the existing private Sites project. Use the project ID and bindings in `.openai/hosting.json`. Preserve the current audience and Study data.
- The Sites source and GitHub histories are separate. Publish the exact verified GitHub tree through Sites, retaining the `DB` and `BUCKET` bindings and applied migration history. Confirm the terminal deployment status and record the GitHub SHA, Sites version, live URL, and checks performed.
- When a Codex session lacks Sites publishing access, report the verified commit SHA for deployment in a Sites-enabled session. For hosted checks, distinguish separate tabs from independent signed-in browser profiles.
