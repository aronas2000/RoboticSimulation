// Stable command identifiers are the existing canonical control IDs.
// Ribbon layout and all new command surfaces consume this single catalog.
export const COMMANDS=Object.freeze([
 {"id":"file-new","label":"New Study","category":"Study","icon":"plus","description":"Create blank Study","scope":"global","shortcuts":[],"aliases":["welcome-new"],"kind":"button"},
 {"id":"file-open","label":"Open Study","category":"Study","icon":"open","description":"Browse existing Studies","scope":"global","shortcuts":["Ctrl+O"],"aliases":["open-project","welcome-button"],"kind":"button"},
 {"id":"file-save","label":"Save Study","category":"Study","icon":"save","description":"Commit current Study revision","scope":"study","shortcuts":["Ctrl+S"],"aliases":["save-project"],"kind":"button"},
 {"id":"file-save-as","label":"Save As","category":"Study","icon":"save","description":"Save a copy as a new Study","scope":"study","shortcuts":["Ctrl+Shift+S"],"aliases":[],"kind":"button"},
 {"id":"file-close","label":"Close Study","category":"Study","icon":"reset","description":"Close the current Study","scope":"study","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"import-geometry","label":"Import Geometry","category":"Resources","icon":"open","description":"JT GLB STL CAD import","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"open-global-libraries","label":"Global Libraries","category":"Resources","icon":"library","description":"Insert reusable robots equipment resources","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"path-undo","label":"Undo Path Edit","category":"Clipboard","icon":"undo","description":"Undo active path edit","scope":"workspace","shortcuts":["Ctrl+Z"],"aliases":[],"kind":"button"},
 {"id":"path-redo","label":"Redo Path Edit","category":"Clipboard","icon":"redo","description":"Redo active path edit","scope":"workspace","shortcuts":["Ctrl+Y","Ctrl+Shift+Z"],"aliases":[],"kind":"button"},
 {"id":"location-copy","label":"Copy Locations","category":"Clipboard","icon":"copy","description":"Copy selected path locations","scope":"workspace","shortcuts":["Ctrl+C"],"aliases":[],"kind":"button"},
 {"id":"location-cut","label":"Cut Locations","category":"Clipboard","icon":"cut","description":"Cut selected path locations","scope":"workspace","shortcuts":["Ctrl+X"],"aliases":[],"kind":"button"},
 {"id":"location-paste","label":"Paste Locations","category":"Clipboard","icon":"paste","description":"Paste locations for the active robot","scope":"workspace","shortcuts":["Ctrl+V"],"aliases":[],"kind":"button"},
 {"id":"objects-toggle","label":"Object Viewer","category":"Viewers","icon":"cube","description":"Show or hide Object Viewer","scope":"workspace","shortcuts":[],"aliases":[],"kind":"toggle"},
 {"id":"operations-toggle","label":"Operation Viewer","category":"Viewers","icon":"open","description":"Show or hide Operation Viewer","scope":"workspace","shortcuts":[],"aliases":[],"kind":"toggle"},
 {"id":"path-toggle","label":"Path Editor","category":"Viewers","icon":"target","description":"Show or hide Path Editor","scope":"workspace","shortcuts":[],"aliases":[],"kind":"toggle"},
 {"id":"fit-all","label":"Fit All","category":"Navigation","icon":"fit","description":"Fit scene geometry to the view","scope":"workspace","shortcuts":["F"],"aliases":["viewport-fit"],"kind":"button"},
 {"id":"viewport-fit-selection","label":"Fit Selection","category":"Navigation","icon":"fit","description":"Zoom to selected object","scope":"workspace","shortcuts":["Shift+F"],"aliases":[],"kind":"button"},
 {"id":"view-iso","label":"Isometric","category":"Navigation","icon":"cube","description":"Isometric view","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"view-top","label":"Top View","category":"Navigation","icon":"top","description":"Top view","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"view-front","label":"Front View","category":"Navigation","icon":"front","description":"Front view","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"show-robot","label":"Robot Graphics","category":"Display","icon":"robot","description":"Toggle robot graphics","scope":"workspace","shortcuts":[],"aliases":[],"kind":"toggle"},
 {"id":"show-table","label":"Demo Table","category":"Display","icon":"cube","description":"Toggle demo station table","scope":"workspace","shortcuts":[],"aliases":[],"kind":"toggle"},
 {"id":"show-path","label":"Paths & Locations","category":"Display","icon":"route","description":"Toggle paths and location graphics","scope":"workspace","shortcuts":[],"aliases":[],"kind":"toggle"},
 {"id":"show-grid","label":"Grid","category":"Display","icon":"grid","description":"Toggle world grid","scope":"workspace","shortcuts":[],"aliases":[],"kind":"toggle"},
 {"id":"show-frames","label":"Base Axes","category":"Display","icon":"axes","description":"Toggle base frame axes","scope":"workspace","shortcuts":[],"aliases":[],"kind":"toggle"},
 {"id":"ribbon-focus-viewport","label":"Focus Viewport","category":"Screen Layout","icon":"expand","description":"Focus Graphic Viewer or restore panels","scope":"workspace","shortcuts":["V"],"aliases":["focus-viewport"],"kind":"button","dynamic":"span"},
 {"id":"compact-ribbon-toggle","label":"Simplify Ribbon","category":"Screen Layout","icon":"dock","description":"Switch between icons only and icons with names","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button","dynamic":"span"},
 {"id":"reset-workspace-layout","label":"Reset Layout","category":"Screen Layout","icon":"reset","description":"Restore default viewer sizes and positions","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"open-kinematics","label":"Kinematics Editor","category":"Mechanisms","icon":"axes","description":"Define and bind device joints","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"open-equipment","label":"Equipment Manager","category":"Equipment","icon":"gripper","description":"Model attach or detach robot tooling","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"open-frame-builder","label":"Construct Frame","category":"Frames","icon":"frame","description":"Create TCP or base frame from geometry","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"open-frame-manager","label":"TCP & Base Frames","category":"Frames","icon":"tool","description":"Manage named robot tools and bases","scope":"workspace","shortcuts":[],"aliases":["center-frame-manager"],"kind":"button"},
 {"id":"open-robot-center","label":"Robot Center","category":"Robot Control","icon":"robot","description":"Open selected robot joint and Cartesian jogging","scope":"workspace","shortcuts":["R"],"aliases":[],"kind":"button"},
 {"id":"home","label":"Go to Home Pose","category":"Robot Control","icon":"home","description":"Move active simulated robot to its reference pose","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"set-start","label":"Set Program Start","category":"Locations","icon":"home","description":"Set start pose from current joints","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"teach-target","label":"Teach Location","category":"Locations","icon":"teach","description":"Create location at current pose","scope":"workspace","shortcuts":["T"],"aliases":["editor-teach-location"],"kind":"button"},
 {"id":"update-target","label":"Update Location","category":"Locations","icon":"edit","description":"Update selected location from current pose","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"go-to-location","label":"Go to Location","category":"Locations","icon":"target","description":"Move simulated robot to selected location","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"operation-new-path","label":"New Path","category":"Operations","icon":"route","description":"Create a new robotic path operation","scope":"workspace","shortcuts":[],"aliases":["editor-new-path"],"kind":"button"},
 {"id":"set-current-operation","label":"Set Current Operation","category":"Operations","icon":"target","description":"Activate selected operation","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"rename-path","label":"Rename Path","category":"Operations","icon":"edit","description":"Rename the active path","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"delete-path","label":"Delete Path","category":"Operations","icon":"trash","description":"Delete the active path","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"location-insert-before","label":"Insert Before","category":"Locations","icon":"plus","description":"Insert current pose before selection","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"location-insert-after","label":"Insert After","category":"Locations","icon":"plus","description":"Insert current pose after selection","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"location-duplicate","label":"Duplicate Locations","category":"Edit Locations","icon":"copy","description":"Duplicate selected locations","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"delete-target","label":"Delete Locations","category":"Edit Locations","icon":"trash","description":"Delete selected locations","scope":"workspace","shortcuts":["Delete"],"aliases":[],"kind":"button"},
 {"id":"target-up","label":"Move Up","category":"Edit Locations","icon":"up","description":"Move selected locations earlier","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"target-down","label":"Move Down","category":"Edit Locations","icon":"down","description":"Move selected locations later","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"location-reverse","label":"Reverse Order","category":"Edit Locations","icon":"reverse","description":"Reverse selected locations","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"location-offset","label":"Offset Locations","category":"Edit Locations","icon":"axes","description":"Apply Cartesian offset to selected locations","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"open-simulation","label":"Simulation Player","category":"Playback","icon":"play","description":"Open cycle time and playback viewer","scope":"workspace","shortcuts":[],"aliases":["simulation-tab"],"kind":"button"},
 {"id":"play","label":"Play / Pause","category":"Playback","icon":"play","description":"Play or pause the current robotic operation","scope":"workspace","shortcuts":[],"aliases":["simulation-play"],"kind":"button","dynamic":"aria"},
 {"id":"reset-playback","label":"Reset Playback","category":"Playback","icon":"reset","description":"Stop and return to start","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"simulation-full","label":"Play Operation","category":"Playback","icon":"play","description":"Play entire active operation from start","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"simulation-selected","label":"Play Selected Location","category":"Playback","icon":"play","description":"Play selected inbound move","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"simulation-prev","label":"Previous Location","category":"Playback","icon":"left","description":"Seek to previous location","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"simulation-next","label":"Next Location","category":"Playback","icon":"right","description":"Seek to next location","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"verify-path","label":"Verify Path","category":"Verification","icon":"check","description":"Check reachability joint limits and path verification","scope":"workspace","shortcuts":[],"aliases":["run-verification"],"kind":"button"},
 {"id":"open-collision-manager","label":"Collision Sets","category":"Collisions","icon":"cube","description":"Create and manage collision sets","scope":"workspace","shortcuts":[],"aliases":["edit-collision-sets"],"kind":"button"},
 {"id":"run-collision-path","label":"Check Continuous Path","category":"Collisions","icon":"collision","description":"Check motion intervals using BVH and swept bounds","scope":"workspace","shortcuts":[],"aliases":["check-collision-path"],"kind":"button"},
 {"id":"check-collision-pose","label":"Check Current Pose","category":"Collisions","icon":"target","description":"Check current mesh contact and clearance","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"open-collision-results","label":"Collision Viewer","category":"Collisions","icon":"collision","description":"Inspect contacts and swept envelopes","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"simulation-pause-collision","label":"Guard Playback","category":"Collisions","icon":"shield","description":"Toggle continuous collision playback guard","scope":"workspace","shortcuts":[],"aliases":[],"kind":"toggle"},
 {"id":"cycle-export","label":"Export Cycle Time","category":"Cycle Time","icon":"save","description":"Download estimated cycle time CSV","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"open-olp","label":"KUKA OLP","category":"Programs","icon":"program","description":"Open robot program editor","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"olp-settings","label":"Controller Settings","category":"Controller","icon":"settings","description":"Configure supported KUKA controller profile","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"location-olp","label":"Location Instructions","category":"Programs","icon":"code","description":"Edit selected location KRL instructions","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"olp-import","label":"Import SRC/DAT","category":"Transfer","icon":"open","description":"Import supported paired KUKA program","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"olp-verify","label":"Check Draft","category":"Programs","icon":"check","description":"Review draft KRL program","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"export-krl","label":"Export SRC/DAT ZIP","category":"Transfer","icon":"save","description":"Export draft KRL package","scope":"workspace","shortcuts":[],"aliases":["olp-download-zip"],"kind":"button"},
 {"id":"help","label":"About Taelox","category":"Help","icon":"help","description":"About application and keyboard shortcuts","scope":"global","shortcuts":[],"aliases":[],"kind":"button"}
,
 {"id":"viewer-select","label":"Select","category":"Navigation","icon":"select","description":"Select objects and draw selection boxes","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"viewer-rotate","label":"Rotate","category":"Navigation","icon":"rotate","description":"Rotate the scene using left drag","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"viewer-pan","label":"Pan","category":"Navigation","icon":"pan","description":"Pan the scene using left drag","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"viewer-zoom","label":"Zoom","category":"Navigation","icon":"zoom","description":"Zoom using left drag","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"viewer-perspective","label":"Perspective","category":"Navigation","icon":"perspective","description":"Use perspective projection","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"viewer-orthographic","label":"Orthographic","category":"Navigation","icon":"ortho","description":"Use orthographic projection","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"view-bottom","label":"Bottom View","category":"Navigation","icon":"top","description":"View from below","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"view-rear","label":"Rear View","category":"Navigation","icon":"front","description":"View from rear","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"view-left","label":"Left View","category":"Navigation","icon":"front","description":"View from left","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"view-right","label":"Right View","category":"Navigation","icon":"front","description":"View from right","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"viewer-display","label":"Display Selected","category":"Display","icon":"eye","description":"Remove temporary blanking from selected objects","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"viewer-blank","label":"Blank Selected","category":"Display","icon":"eye-off","description":"Temporarily hide selected objects","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"viewer-display-only","label":"Display Only","category":"Display","icon":"isolate","description":"Temporarily isolate selected objects","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"viewer-display-all","label":"Display All","category":"Display","icon":"eye","description":"Clear temporary viewport blanking and isolation; saved visibility is retained","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"viewer-toggle-display","label":"Toggle Display","category":"Display","icon":"eye-off","description":"Invert temporary display state of selected objects","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"viewer-select-all","label":"Select All Visible","category":"Selection","icon":"select","description":"Select visible objects matching active selection filters","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"viewer-clear-selection","label":"Clear Selection","category":"Selection","icon":"clear","description":"Clear selected objects or locations","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"viewer-settings-open","label":"Graphic Viewer Settings","category":"Selection","icon":"settings","description":"Configure mouse profile, selection filters, and highlight colors","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"viewer-toolbar-reset","label":"Reset Graphic Toolbar","category":"Screen Layout","icon":"reset","description":"Restore the default Graphic Viewer toolbar position","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"}
,
 {"id":"object-new-folder","label":"New Object Group","category":"Objects","icon":"open","description":"Create a nested organizational group in the Object Viewer","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"object-rename","label":"Rename Object","category":"Objects","icon":"edit","description":"Rename selected object group or supported instance","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"object-delete-folder","label":"Ungroup Objects","category":"Objects","icon":"trash","description":"Remove selected group without deleting its contents","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"object-move-folder","label":"Move Object to Group","category":"Objects","icon":"open","description":"Move selected root object or folder to a group","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"object-expand-all","label":"Expand Object Tree","category":"Objects","icon":"plus","description":"Expand all branches in the Object Viewer","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"object-collapse-all","label":"Collapse Object Tree","category":"Objects","icon":"reset","description":"Collapse all branches in the Object Viewer","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"operation-new-compound","label":"New Compound Operation","category":"Operations","icon":"operation","description":"Create a nested compound operation container","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"operation-rename-tree","label":"Rename Operation","category":"Operations","icon":"edit","description":"Rename selected compound operation, path or current location","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"operation-delete-compound","label":"Ungroup Compound Operation","category":"Operations","icon":"trash","description":"Remove compound container without deleting operations","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"operation-move-folder","label":"Move to Compound Operation","category":"Operations","icon":"open","description":"Move a path or compound container without changing robot ownership","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"operation-expand-all","label":"Expand Operation Tree","category":"Operations","icon":"plus","description":"Expand all compound operations and path locations","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"operation-collapse-all","label":"Collapse Operation Tree","category":"Operations","icon":"reset","description":"Collapse all compound operations and path locations","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"}
,
 {"id":"path-load-operations","label":"Load Operations","category":"Path Editor","icon":"open","description":"Choose operations to display in the Path Editor","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"path-load-selected","label":"Load Selected Operations","category":"Path Editor","icon":"route","description":"Load selected paths or compound descendants from the Operation Viewer","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"path-unload-others","label":"Unload Other Operations","category":"Path Editor","icon":"clear","description":"Keep only the current operation in the Path Editor","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"path-expand-all","label":"Expand Path Rows","category":"Path Editor","icon":"plus","description":"Expand every loaded operation","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"path-collapse-all","label":"Collapse Path Rows","category":"Path Editor","icon":"reset","description":"Collapse every loaded operation","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"path-columns","label":"Customize Columns","category":"Path Editor","icon":"columns","description":"Choose column presets, visibility, order and widths","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"path-copy-cells","label":"Copy Cells","category":"Path Editor","icon":"copy","description":"Copy the selected grid range as tab-separated text","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"path-paste-cells","label":"Paste Cells","category":"Path Editor","icon":"paste","description":"Paste a validated rectangular cell range into the current operation","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"path-add-by-pick","label":"Add Location by Pick","category":"Locations","icon":"target","description":"Insert a via location at a picked point on the current compiled path","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"path-cancel-pick","label":"Cancel Location Pick","category":"Locations","icon":"clear","description":"Cancel the active path location picking mode","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"simulation-selected-range","label":"Play Selected Range","category":"Playback","icon":"play","description":"Play contiguous selected locations including inbound moves and dwell","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"}
,
 {"id":"center-joint-jog","label":"Joint Jog","category":"Robot Control","icon":"axes","description":"Open joint jogging controls","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"center-cartesian-jog","label":"Cartesian Jog","category":"Robot Control","icon":"pan","description":"Open Cartesian TCP jogging controls","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"center-teach-pendant","label":"Teach Pendant","category":"Robot Control","icon":"pendant","description":"Open compact simulation-only teach pendant","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"center-stop-jog","label":"Stop Jog","category":"Robot Control","icon":"pause","description":"Stop an active simulated press-and-hold jog","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"}
,
 {"id":"open-placement","label":"Placement Manipulator","category":"Modeling","icon":"placement","description":"Transform selected object roots or taught locations","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"placement-undo","label":"Undo Object Placement","category":"Modeling","icon":"undo","description":"Undo an accepted object transform","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"placement-redo","label":"Redo Object Placement","category":"Modeling","icon":"redo","description":"Redo an accepted object transform","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"}
,
 {"id":"properties-toggle","label":"Properties","category":"Viewers","icon":"dock","description":"Show or hide the independently dockable Properties viewer","scope":"workspace","shortcuts":[],"aliases":[],"kind":"toggle"},
 {"id":"show-all-viewers","label":"Show All Viewers","category":"Screen Layout","icon":"expand","description":"Restore hidden viewers in their saved docking modes","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"open-workspace-layouts","label":"Workspace Layouts","category":"Screen Layout","icon":"dock","description":"Manage presets, saved layouts and Graphic Viewer toolbar groups","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"}
,
 {"id":"collision-toggle","label":"Collision Viewer","category":"Viewers","icon":"collision","description":"Show or hide Collision Viewer","scope":"workspace","shortcuts":[],"aliases":[],"kind":"toggle"},
 {"id":"sequence-toggle","label":"Sequence Editor","category":"Viewers","icon":"sequence","description":"Show or hide the Sequence Editor","scope":"workspace","shortcuts":[],"aliases":[],"kind":"toggle"},
 {"id":"open-sequence-editor","label":"Open Sequence Editor","category":"Sequence","icon":"sequence","description":"Open the multi-robot sequence timeline","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"sequence-add-selected","label":"Add Selected Operations","category":"Sequence","icon":"plus","description":"Append selected Operation Viewer operations to the sequence","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"sequence-compile","label":"Build Sequence Schedule","category":"Sequence","icon":"sequence","description":"Compile paths and calculate cross-robot dependencies and events","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"sequence-play","label":"Play Cell Sequence","category":"Sequence","icon":"play","description":"Play or pause coordinated visual sequence preview","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"sequence-stop","label":"Stop Cell Sequence","category":"Sequence","icon":"stop","description":"Stop preview and restore authored poses","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"}
,
 {"id":"context-play","label":"Play / Pause Simulation","category":"Unified Simulation","icon":"play","description":"Play or pause the selected simulation scope","scope":"workspace","shortcuts":["Space"],"aliases":[],"kind":"button","dynamic":"aria"},
 {"id":"context-stop","label":"Stop / Reset Simulation","category":"Unified Simulation","icon":"stop","description":"Reset the selected simulation scope","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"context-prev","label":"Previous Simulation Boundary","category":"Unified Simulation","icon":"left","description":"Seek to the preceding boundary in the selected scope","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"context-next","label":"Next Simulation Boundary","category":"Unified Simulation","icon":"right","description":"Seek to the next boundary in the selected scope","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"},
 {"id":"context-build","label":"Build Cell Schedule","category":"Unified Simulation","icon":"sequence","description":"Build the selected cell sequence","scope":"workspace","shortcuts":[],"aliases":[],"kind":"button"}
,
 {"id":"open-shell-settings","label":"Customize Desktop","category":"Application Options","icon":"customize","description":"Customize ribbon tabs, groups, commands and workspace keyboard shortcuts","scope":"global","shortcuts":[],"aliases":[],"kind":"button"}
].map(Object.freeze));
export const RIBBON_TABS=Object.freeze([
 {"key":"file","label":"File","groups":[["Study",["file-new","file-open","file-save","file-save-as","file-close"]]]},
 {"key":"home","label":"Home","groups":[["Study",["file-new","file-open","file-save"]],["Resources",["import-geometry","open-global-libraries"]],["Clipboard · path edits",["path-undo","path-redo","location-cut","location-copy","location-paste"]],["Viewers",["objects-toggle","operations-toggle","properties-toggle","path-toggle","sequence-toggle","collision-toggle"]],["Graphic Viewer",["fit-all","viewport-fit-selection"]],["Options",["open-shell-settings"]]]},
 {"key":"view","label":"View","groups":[["Viewers",["objects-toggle","operations-toggle","properties-toggle","path-toggle","sequence-toggle","collision-toggle"]],["Navigation",["viewer-select","viewer-rotate","viewer-pan","viewer-zoom","fit-all","viewport-fit-selection"]],["Views",["view-iso","view-top","view-bottom","view-front","view-rear","view-left","view-right","viewer-perspective","viewer-orthographic"]],["Visibility",["viewer-display","viewer-blank","viewer-display-only","viewer-display-all","viewer-toggle-display"]],["Display",["show-path","show-grid"]],["Selection",["viewer-select-all","viewer-clear-selection","viewer-settings-open"]],["Screen Layout",["ribbon-focus-viewport","open-workspace-layouts","show-all-viewers","viewer-toolbar-reset","compact-ribbon-toggle","reset-workspace-layout"]],["Options",["open-shell-settings"]]]},
 {"key":"modeling","label":"Modeling","groups":[["Resources",["import-geometry","open-global-libraries"]],["Object Tree",["object-new-folder","object-rename","object-move-folder","object-delete-folder","object-expand-all","object-collapse-all"]],["Equipment & Mechanisms",["open-equipment","open-kinematics"]],["Placement",["open-placement","placement-undo","placement-redo"]],["Frames",["open-frame-builder","open-frame-manager"]]]},
 {"key":"robot","label":"Robot","groups":[["Robot Control",["open-robot-center","center-joint-jog","center-cartesian-jog","center-teach-pendant","center-stop-jog","home"]],["Tools & Bases",["open-frame-manager","open-frame-builder"]],["Locations",["set-start","teach-target","update-target","go-to-location"]]]},
 {"key":"operation","label":"Operation","groups":[["Create & Manage",["operation-new-path","operation-new-compound","set-current-operation","rename-path","delete-path"]],["Operation Tree",["operation-rename-tree","operation-move-folder","operation-delete-compound","operation-expand-all","operation-collapse-all"]],["Add Location",["teach-target","path-add-by-pick","path-cancel-pick","location-insert-before","location-insert-after","update-target"]],["Path Editor",["path-load-operations","path-load-selected","path-unload-others","path-expand-all","path-collapse-all","path-columns","path-copy-cells","path-paste-cells"]],["Edit Locations",["go-to-location","location-duplicate","delete-target","target-up","target-down","location-reverse","location-offset","open-placement"]],["History",["path-undo","path-redo"]],["Sequence",["open-sequence-editor","sequence-add-selected"]]]},
 {"key":"simulation","label":"Simulation","groups":[["Simulation Control",["context-play","context-stop","context-prev","context-next","context-build"]],["Operation Playback",["open-simulation","simulation-full","simulation-selected","simulation-selected-range"]],["Verification",["verify-path"]],["Collision Analysis",["open-collision-manager","run-collision-path","check-collision-pose","open-collision-results","simulation-pause-collision"]],["Cycle Time",["cycle-export"]],["Cell Sequence",["open-sequence-editor","sequence-compile","sequence-play","sequence-stop"]]]},
 {"key":"olp","label":"OLP","groups":[["Programs",["open-olp","location-olp","olp-verify"]],["Controller",["olp-settings"]],["Transfer",["olp-import","export-krl"]]]}
].map(Object.freeze));
export const COMMAND_BY_ID=new Map(COMMANDS.map(command=>[command.id,command]));
export const DEFAULT_PINS=Object.freeze(['path-undo','path-redo','fit-all']);
export const FIXED_PINS=Object.freeze(['file-open','file-save']);
export const MAX_PINS=5;
export function normalizePins(value){
 const pins=Array.isArray(value)?value:DEFAULT_PINS;
 return [...new Set(pins.filter(id=>COMMAND_BY_ID.has(id)&&!FIXED_PINS.includes(id)))].slice(0,MAX_PINS);
}
export function searchCommands(query,definitions=COMMANDS){
 const words=String(query??'').toLowerCase().trim().split(/\s+/).filter(Boolean);
 return definitions.map(def=>{
  const label=def.label.toLowerCase(),text=[def.label,def.category,def.description,...def.shortcuts,def.id].join(' ').toLowerCase();
  return {def,match:words.every(word=>text.includes(word)),score:words.reduce((n,word)=>n+(label.startsWith(word)?5:label.includes(word)?3:0),0)};
 }).filter(item=>item.match).sort((a,b)=>b.score-a.score).map(item=>item.def);
}
// Ctrl and Cmd are intentionally equivalent on the desktop web app.
export function shortcutCommand(event,{editingText=false,buttonFocused=false,locationContext=false,locationSelected=false,workspace=true}={}){
 if(event.altKey||event.repeat||event.isComposing)return null;
 const key=String(event.key??'').toLowerCase(),mod=event.ctrlKey||event.metaKey;
 if(mod){
  if(key==='s')return event.shiftKey?'file-save-as':'file-save';
  if(key==='o'&&!event.shiftKey)return 'file-open';
  if(!workspace||editingText)return null;
  if(key==='z')return event.shiftKey?'path-redo':'path-undo';
  if(key==='y'&&!event.shiftKey)return 'path-redo';
  if(locationContext&&!event.shiftKey)return {c:'location-copy',x:'location-cut',v:'location-paste'}[key]??null;
  return null;
 }
 if(!workspace||editingText)return null;
 if(key==='delete'&&locationSelected)return 'delete-target';
 if(buttonFocused)return null;
 if(event.code==='Space')return 'context-play';
 if(key==='f')return event.shiftKey?'viewport-fit-selection':'fit-all';
 if(event.shiftKey)return null;
 return {t:'teach-target',r:'open-robot-center',v:'ribbon-focus-viewport'}[key]??null;
}
