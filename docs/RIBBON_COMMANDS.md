# PS-style ribbon and centralized command architecture

## Workspace changes

The ribbon uses eight task-oriented tabs: File, Home, View, Modeling, Robot, Operation, Simulation, and OLP. The default compact ribbon preserves group captions; expanded mode provides large icons and labels. Existing Taelox dark theme, viewer layout, and engineering workflows are retained.

Quick Access contains fixed Open and Save plus up to five pinned commands (defaults: path Undo, path Redo, Fit All). Use the dropdown to customize or reset. Pins and the last ribbon tab are stored in browser-local preferences, independently of Study data. Path Undo/Redo and clipboard apply only to path/location edits, not all Study changes.

Command search is available in the title bar; Ctrl/Cmd+Shift+F focuses it when the browser delivers the accelerator. Search command labels, descriptions, categories, and shortcuts. Arrow keys navigate, Enter runs, Escape closes. Unavailable commands appear dimmed and cannot run. Browser-reserved keys may be intercepted by the browser; every command has a visible UI route.

## Command architecture

`src/command-catalog.js` defines stable command IDs, labels, categories, icons, descriptions, scopes, aliases, shortcuts and ribbon groups. `src/command-workspace.js` binds them to the existing canonical engineering controls; generated ribbon buttons, Quick Access, search, migrated keyboard shortcuts, and existing context actions use a common registry dispatcher. Legacy original controls remain available to existing engineering code and state updates. The registry reads disabled/pressed state from those controls and enforces Study/workspace/modal/busy context; it does not duplicate engineering state or create new undo history. State changes (including worker completion and save state) are reflected in mirrored buttons.

The first migration covers existing high-level workspace commands. Context actions that require arguments (e.g. picked geometry for frame creation, specific asset visibility or attachment) and dialog-local form controls remain local. No changes to the Study schema, storage, collision algorithms, motion model or OLP output are intended.

## Acceptance

- Eight tabs, correct command grouping and unique canonical IDs; compact/expanded mode and last active tab.
- Select an active robot/location and check equivalent ribbon, Quick Access, search, keyboard and context-menu actions.
- Start a verification/collision scan: mirrored run commands become unavailable until completion; inspect stale and disabled states.
- Open/save/close/create Study; guard async busy and modal commands; confirm existing shortcuts including native text editing remain usable.
- Pin/unpin/reset and reload; verify invalid stored IDs are filtered. Search by command name and category; arrow/Enter/Escape; unavailable results cannot execute.
- Run full test suite and production build. Hosted browser visual checks and private Study lifecycle remain separate acceptance steps.
