# Taelox Codex handoff

## Start here

Continue in [aronas2000/RoboticSimulation](https://github.com/aronas2000/RoboticSimulation) on the latest `main`. Read the root [AGENTS.md](../AGENTS.md), [README](../README.md), and historical [engineering notes](ENGINEERING.md). Use the current code and tests for Study storage behavior, which has evolved since those engineering notes were written.

## Verified baseline

- GitHub product commit `c29e9b7928963832ef787fde436d1ef3a87f4e79` merged the new Welcome and Study catalog. It is deployed as Sites release **5** at the [private Taelox site](https://robotic-simulation-aron.emanuel-chur-5161.chatgpt.site). Sites source commit `a796d2d2fa070ece846fc1fb515476e8fc1aaa2a` was verified against the GitHub tree.
- Release validation passed all 32 tests, including the private KR 60 HA JT fixture, and the production build. In the live app, a disposable Study was created, renamed, and reopened in a fresh tab as Revision 2 with **Saved to database**. It disappeared after deletion and refresh in the original tab. Both tabs shared one signed-in profile. Independent-profile persistence and legacy browser-local recovery in the owner's environment have yet to be verified.
- Welcome supports an empty New Study, saved Study browsing, search, recents, favorites, rename, and delete. The workspace supports Save, Save As, Close, revision conflict detection, recovery drafts, and a legacy browser Study recovery path.
- Global Libraries ships one built-in, versioned KR 60 HA definition. Multiple instances can share geometry and preserve independent placements, poses, tools, and paths in a Study. This first slice uses a bundled catalog. Authoring and managing reusable JT resources remains future work.
- The workspace includes Objects, Operations, Properties, a 3D viewport, Kinematics Editor, Robot Center, and Path Editor. It supports JT/GLB/STL import, joint and Cartesian jogging, motion teaching, PTP and sampled LIN playback, and draft six-axis KUKA KRL output.

## Architecture

| Area | Entry points |
| --- | --- |
| Welcome, Study catalog and save lifecycle | `index.html`, `src/welcome.css`, `src/studies.js`, `src/study-session.js`, `src/storage.js` |
| Study models, upgrades and duplication | `src/project.js` |
| Worker endpoints, D1 and R2 | `server/index.js`, `drizzle/`, `.openai/hosting.json` |
| Versioned resources and robot instances | `src/library.js`, `src/models.js`, `src/main.js`, `src/viewport.js` |
| Geometry import and articulation | `src/geometry.js`, `src/jt-worker.js`, `src/jt-kinematics.js`, `src/kinematics-editor.js`, `tools/jt-decoder/` |
| FK, IK, motion and draft KRL | `src/robot.js`, `src/motion.js`, `src/krl.js` |
| Tests and CI | `test/`, `.github/workflows/ci.yml` |

JT decoding runs in a browser worker. Saved imported display geometry can be uploaded separately to the authenticated Study's private object storage. JT support is experimental, especially for external references and B-Rep-only inputs. Review mechanism link bindings, reference poses, and flange transforms. Treat KRL output as a draft until a target controller profile and reference cases are verified.

## Next work and acceptance

1. **Close the hosted verification gap.** In profile A, create and rename a disposable Study. In an independent profile B authenticated as the same authorized owner, open it and verify its name, revision, and saved state. Delete the test Study and confirm it disappears on refresh in A. Check the owner's legacy recovery separately if a legacy Study exists.
2. **Add reusable JT resource authoring.** Review and save a JT mechanism as a versioned resource, then insert it without re-importing. Validate a static fixture and a simple mechanism. Keep resource definitions separate from mutable instance state and preserve component identities, available topology, and legacy Study compatibility.
3. **Develop synchronized selection and picking.** Connect viewport and editor selection by stable instance, component, and operation IDs. Model Pick Level and Pick Intent independently. Add preview and committed references, and enable exact surface or edge picking where source topology supports it.
4. **Extend programming and simulation.** Verify per-robot operations and tool/base frames across save and reopen, then add reachability feedback, collision checks, coordinated workflows, and controller-validated OLP in verified increments.

The maintainer's full development plan, research assessment, private JT fixture, brand board, and Siemens Process Simulate manual and XML references are available separately to authorized sessions. Use the Siemens material as workflow/reference context.

## Release handoff

Build and test the exact GitHub commit intended for release. The existing Sites project is identified in `.openai/hosting.json`. Open its authorized source checkout, sync the verified GitHub tree, and package the Worker, client output, manifest, and migrations through the Sites publishing workflow. Publish to the current private audience and verify the terminal deployment result. GitHub CI validates the repo. Sites publication is a separate operation.

For a new Codex session, use this prompt.

> Continue Taelox from AGENTS.md and docs/CODEX_HANDOFF.md. Start from current main. Verify the remaining hosted cross-profile Study workflow when two signed-in profiles are available, then continue with reusable JT resource authoring. Preserve the existing private Site and Study data. Merge and deploy verified product changes.
