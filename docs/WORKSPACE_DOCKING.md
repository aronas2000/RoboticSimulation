# PS-style Advanced Docking and Workspace Customization

## Docking

Operation Viewer, Object Viewer, independent Properties, and Path Editor are live movable panels. Graphic Viewer remains central and is never reparented. Robot Center and Placement Manipulator remain modeless floating tools.

Drag a title bar or stacked tab to a left, right, or bottom guide. Drop in the center of a viewer group to stack, or near its first/last 23 percent to split. Side groups split vertically; bottom groups split horizontally. Drop elsewhere to float. Escape or pointer cancellation cancels dragging. The Dock menu provides equivalent commands, including Float, Auto-hide and Hide. Restore hidden viewers from View > Viewers or Show All Viewers.

Auto-hidden viewers appear in side/bottom rails. Hover opens; moving away collapses after a short delay unless focus remains inside. Click to latch open, click its tab again or outside to close, or press Escape within the viewer. Pin to dock. Resize dock zones and groups using splitters or arrow keys (Shift increases step). Floating windows move by their title bars and resize via their lower-right grips, including arrow-key resizing. Bounds are clamped to the visible workspace.

Focus Viewport temporarily suppresses the four viewers without changing saved arrangement; Restore Panels restores it. Path and simulation commands reveal the Path Editor even when hidden, stacked, or auto-hidden. Narrow screens stack viewers below the viewport.

## Layout profiles

View > Screen Layout > Workspace Layouts provides Engineering, Robot Programming, Geometry Modeling, and Wide Monitor presets. Save, load and delete up to 12 named browser-local layouts. Names are case insensitive and replacement requires confirmation. Profiles include panel placement, visibility, modes, tab order and active tab, zone/group dimensions, floating bounds, ribbon density and Graphic Viewer toolbar settings. Current layout autosaves locally. Old sizes/visibility migrate; malformed preferences are normalized.

Toolbar settings control floating, top or bottom position and six independently visible groups: Navigation, Display, View direction, Pick level/intent, Selection and Filters. Ribbon and command search remain available. Quick Access and the floating toolbar's exact normalized position retain their independent preferences. Reset Layout restores default panels, toolbar and floating-tool position without deleting profiles.

## Scope and acceptance

In-browser docking only; no separate OS windows or multi-monitor detachment. Profiles do not synchronize across devices or browser profiles. No Study schema, database or engineering ownership changes. Original DOM nodes and their event handlers move together; the WebGL viewport remains mounted and resizes through its existing observer.

Automated tests cover layout migration, unique membership, stacking, splitting, floating recovery, visibility, presets, profile persistence and toolbar wiring. Hosted acceptance still needs pointer dragging, rail hover, resize, tab activation, keyboard menus, browser reload, narrow-screen layout and engineering regression checks in a live Study. Verify Sites deployment separately.
