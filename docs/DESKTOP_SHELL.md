# Release 10 — Professional Desktop Shell and UI Refinement

The desktop shell extends the Release 9 session context and existing command registry. It does not change Study schemas, library geometry, robot kinematics, path ownership, collision or simulation algorithms.

## User workflows

- Ribbon groups measure available width and degrade from full to compact to collapsed group menus. Commands in collapsed groups remain accessible; when even collapsed groups do not fit, the ribbon scrolls horizontally.
- Object Tools, Location Tools, Robot Tools and Sequence Tools appear for relevant engineering selections or simulation scope. Context changes do not force a tab switch; if the selected contextual tab disappears the previous permanent tab is restored.
- Customize Desktop (title bar, Home or View) supports up to four custom tabs, four groups per tab, twelve commands per group, ordering, renaming, removal and keyboard assignments. Apply persists the draft locally; Cancel discards changes; Reset restores defaults on Apply.
- Custom shortcuts are single letters or Shift+letter. Existing default keys and protected file, editing and transport accelerators cannot be reassigned to another command. Text inputs, focused buttons, modal dialogs and popovers retain their own input handling.
- Rich command tips show the name, category, description and effective shortcut. Original engineering icon symbols replace selected generic icons.
- All ribbon buttons, collapsed menus and customized commands execute the same canonical command targets. They share availability and checked state with existing engineering controls.

## Acceptance

1. At desktop and narrow widths, traverse all eight standard tabs, verify no commands disappear, open collapsed menus, and execute a valid command. Toggle compact ribbon and restore it.
2. Select a robot, other object, and taught locations, and enter sequence scope. Check contextual tabs, active-tab fallback and keyboard tab navigation.
3. Create a custom tab and group, add/reorder commands, assign a free key, Apply, reload, and verify preferences. Check Cancel, Reset, duplicate prevention, text editing, modal handling, and default Ctrl/Cmd accelerators.
4. Check command tooltips, search results, Quick Access, docked viewers, viewport focus and simulation transport. Save and reopen a disposable Study to verify engineering data remains unchanged.
5. Run Node 24 npm ci, npm test, npm run build. Publish the verified tree to the existing private Sites project, retaining DB, BUCKET, migrations and audience. Record GitHub SHA, Sites version and hosted interaction results separately.

Automated tests cover the pure model and source integration; actual browser layout, pointer/keyboard behavior and hosted Study persistence require interactive checks. GitHub changes alone do not deploy the private Site.
