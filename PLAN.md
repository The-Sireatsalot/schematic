# PLAN — Schematic to 1.0

The full roadmap with rationale, scope boundaries, risks and the release checklist lives in the
Freebuff doc "Schematic — Roadmap to 1.0". This file is the working copy: one line per milestone and
the gate that proves it.

## Definition of done (1.0)

Lossless two-way round-trip including header directives · layout preserved by Apply · targets proven
to behave the same on a conformance corpus · documented subset · projects on disk and git-friendly ·
languages/node packs removable without a fork · `apiVersion: 1` addons with a manager · three-OS
installers · one honest gate command · README a stranger can follow.

## Milestones

- [x] **M0 — Plan into the repo** (½ d). `README.md`, `PLAN.md`, `AGENTS.md`, `docs/subset.md`,
      `bun run verify:all`; CI now calls that one script.
      Gate: `bun run verify:all` green.
- [x] **M1 — Lossless directives** (2–3 d). `import`/`from`/`using`/`#include`/`use` captured on
      import, stored per language, re-emitted verbatim with de-duplicated synthesised imports, and
      shown in the Header strip above the canvas.
      Gate: 8 directive round-trip groups (16 checks) green.
- [x] **M2 — Collections + loop control** (5–8 d). `list` (of `int`) end-to-end: literal, index
      get/set, length, append, for-each, `break`/`continue`; parser, IR, all eight emitters, importer
      (`list[int]` / `number[]` / `List<int>` / `List<Integer>` / `std::vector<int>` / `[]int` /
      `Vec<i32>`), canvas nodes (`Lists` palette, push/set/for-each/break/continue), layout sizes.
      Gate: the lists and loop-control fixtures round-trip byte-identically in all eight languages
      and both programs execute identically under `bun run conformance`.
- [x] **M3 — Real persistence** (3–4 d). Canonical, git-friendly `.schematic.json`
      (`schemaVersion`, sorted ids, fixed key order, validated on load) behind a `ProjectFileStore`
      abstraction: desktop goes through Electron IPC open/save with paths validated in the main
      process, web uses the File System Access API, and a build with neither reports that it cannot
      open or save files instead of faking a picker (Import/Export still work). Recent files (newest
      first, deduplicated, capped) and the current path live in the working database; a reopened file
      updates its project in place, and Ctrl/Cmd+S/O drive save and open. Working-database writes are
      journalled (`schematic.db.v1.pending` → `schematic.db.v1`), so an interrupted save is recovered
      on the next launch instead of becoming an empty or stale document.
      Gate: store tests + desktop open/save/reopen.
- [x] **M4 — Coverage & trust** (4–6 d). Unit tests via `bun test tests`; a Playwright suite
      (`e2e/app.spec.ts`) drives the real app — search-add, copy/paste with undo, find, snap to grid,
      minimap, SVG and PNG diagram downloads, and a source apply — with a separate CI job. `bun run perf` holds a generated 701-node project to import, compile ×8, serialise and
      re-import budgets. `bun run corpus` imports 12 programs, emits all eight targets, re-imports
      their output and requires 96/96 byte-identical second emissions. The canvas exports a
      deterministic standalone SVG and, in the browser, a canvas-rasterised PNG. Keyboard
      completeness: copy/paste, node search, find-node, snap-to-grid and minimap, all listed in the
      help panel; snap/minimap are persisted preferences.
      Gate: CI green including UI tests.
- [x] **M4b — Conformance & layout stability** (3–5 d). `bun run conformance` executes the same
      fixtures under every installed toolchain and diffs stdout, and the corpus is green with zero
      disagreements: integer division and modulo use truncation semantics in Python too
      (`-7 / 2` → `-3`, `-7 % 3` → `-1`), booleans print `true`/`false` in every target through a
      generated `__schematic_bool_text` helper (stripped on import so the round-trip stays
      byte-identical), and list/loop fixtures execute identically. Apply preserves node positions
      and Re-layout is an explicit undoable action. Go/Rust/C#/Java/C++ toolchains are not installed
      here and report as skipped, never as passed.
- [x] **M5 — Modular core** (3–5 d). Every target owns `src/languages/<id>/emitter.ts`; the shared
      abstract emitter and helpers live in `src/compiler/emitterBase.ts`, and `src/languages/index.ts`
      is the registry. Each module declares capability flags (lists, for-each, break/continue, boolean
      helper, directives, notes). Node definitions are split into `src/nodes/packs/` (events, flow,
      data, lists, variables, functions) and merged by `src/nodes/index.ts`. Settings enables and
      disables packs and targets as persisted preferences: a disabled pack leaves the palette and
      search and cannot add nodes, the project's own target cannot be hidden, and existing graphs keep
      compiling. `bun run docs` generates `docs/capabilities.md` from the registries and the
      `bun run docs:check` step in `verify:all` fails on drift.
      Gate: `bun run verify:all` green including the generated-docs check, plus settings coverage.
- [x] **M6 — Addon SDK v1** (4–6 d). `apiVersion: 1` manifests (`addons/*/addon.json`) load through
      one loader that validates the manifest and every contribution before registering anything; a
      Settings manager enables/disables addons and picks a theme, persisted with the working database.
      Reference addons ship in CI: `addons/lisp-lite` registers an emit-only target, and
      `addons/ember-theme` registers a CSS-variable theme. Language lookups are registry-driven, so an
      addon target appears in the picker, compiles through the same `Program` contract, emits its own
      header directives, and is refused by the importer with an explanation. Disabling an addon hides
      its language and theme and is refused while its target is active.
      Gate: `bun run verify:all` green including the generated-docs, settings and addon checks, and the
      Playwright suite green (10 scenarios at that milestone; 11 now).
- [x] **M7 — Ship** (3–4 d). electron-builder packages Windows (NSIS x64), macOS (dmg/zip, x64 and
      arm64) and Linux (AppImage x64) from one cross-platform `bun run package` script; a 3-OS CI
      matrix uploads the installers. The Linux AppImage was built here and `package:check --artifacts`
      asserts the unpacked app and its `app.asar` contents. `samples/` holds three canonical projects
      generated from Python sources and drift-checked; `LICENSE` (proprietary, matching the existing
      `private`/`UNLICENSED` metadata) and `CHANGELOG.md` are committed, and every version is `1.0.0`.
      Gate: `verify:all` green including the sample and shipping checks (71 unit tests, 277 verify
      checks, 31 shipping checks), the 11-scenario Playwright suite green, and a real 121 MiB
      AppImage produced by `bun run package`.
- [x] **M8 — Release gate** (½ d). `bun run release:gate` is the cold checklist: it verifies the
      frozen lockfile, runs `verify:all`, conformance, the UI suite, packages the desktop app and
      inspects its `app.asar`, then writes `RELEASE.md` with only the items it actually executed
      ticked. `bun run release:check` (part of `verify:all`) fails if a checklist item loses its
      reason or the release workflow disappears. A tag-triggered `release` workflow runs the gate on
      a fresh checkout and builds the 3-OS artifacts; it does not publish anything without the
      owner. Current run: 7 executed, 6 unverified with reasons. Gate: `bun run release:gate` exit 0;
      `verify:all` 346 checks; 71 tests; conformance 10/0; UI 11 passed; 121 MiB AppImage and 38
      artifact checks. Unverified here: CI e2e/package observation, packaged launch, Windows/macOS
      artifacts, C#/Java/C++ execution, Go/Rust conformance, signing/publishing (owner decision).

## Landed so far

- Docs + invariants: `README.md`, `AGENTS.md`, `PLAN.md`, `docs/subset.md`.
- One gate command: `bun run verify:all` (typecheck → 71 unit tests → 277 verify checks →
  701-node perf budget → 96-cell import corpus → generated-docs check → sample drift → shipping
  config → release-checklist check → layout → build; 346 checks in total), and CI runs it plus the
  Playwright UI job and a 3-OS packaging matrix. `bun run release:gate` runs the whole checklist and
  writes `RELEASE.md`.
- Header directives end-to-end, visible and editable in the Header strip; surviving import, storage,
  emission and language switches.
- Canonical project files: schema version, sorted arrays, stable key order, validated on load.
- Apply preserves layout; Re-layout button restores the importer arrangement as one undo step.
- Conformance harness executing 10 fixtures under two toolchains; found and fixed two real semantic
  divergences, then closed the third (boolean text) by convention.
- Lists and loop control through the whole pipeline, proven by execution in Python and Node and by
  byte-identical round-trips in all eight targets.
- Project files behind a store abstraction: Electron IPC open/save, File System Access on web,
  local-only otherwise; recents plus current path in the working database, and a two-key journal so
  a crash mid-write recovers the new state on launch.
- Bundle split: initial `index.js` ~242 kB (was a single 1.53 MB chunk).
- M4 trust: Playwright UI suite in CI, 701-node perf budget, deterministic SVG + canvas PNG diagram
  export, import corpus metric at 100%, and copy/paste, search, find, snap-to-grid and minimap
  keyboard actions.
- M5 modular core: per-target emitter modules behind a registry with capability flags, node packs,
  persisted Settings to enable/disable packs and targets, and capability docs generated from those
  registries (drift-checked).
- M6 addon SDK: `apiVersion: 1` manifests, an all-or-nothing loader, addon languages/themes in the
  registries, a Settings manager with persisted toggles and theme choice, the emit-only
  `addons/lisp-lite` target and the `addons/ember-theme` palette, all covered by unit, verify and UI
  tests.
- M7 shipping: one cross-platform `bun run package` command, electron-builder targets for Windows,
  macOS and Linux, a 3-OS CI artifact matrix, canonical generated samples with a drift check,
  `package:check` (31 static checks, 38 with artifacts), `LICENSE`, `CHANGELOG.md` and `v1.0.0`
  across the app, root package and desktop package.
- M8 release gate: the cold checklist (`bun run release:gate`), its checked `RELEASE.md` evidence,
  `release:check` drift protection, and a tag-triggered `release` workflow that rebuilds and checks
  the installers without publishing. Six environment/owner items remain unchecked with concrete
  reasons instead of being claimed.

## Known open findings

- Lists hold whole numbers only, and a `list` literal node takes a comma-separated list of whole
  numbers rather than wired inputs. Deliberate: one element type is what keeps eight targets aligned.
- `codemirror` chunk (849 kB) still exceeds the warning threshold; it is split but not lazy, because
  the read-only source panel is always mounted.
- Addon code is trusted and bundled at build time in v1; there is no remote install path, and an
  addon target is emit-only (no addon importer). Both are deliberate v1 limits.
- The packaged Electron open/save/reopen flow and the packaged launch could not be exercised here.
  The launch attempt stopped at missing GUI libraries (`libcups.so.2`; no X display), while the
  Linux artifact and its `app.asar` contents are checked. `desktop/projectFiles.cjs` is covered by
  temp-directory round-trip tests and the bridge adapter by fake-bridge tests, but the packaged app
  still needs one manual open/save/reopen and launch pass on a machine with a display.
- Only the Linux AppImage was produced in this sandbox. Windows and macOS packaging is configured
  and covered by the CI matrix, which has not been observed because nothing was pushed. Builds are
  unsigned: no certificate, Apple identity, publisher name or release channel was chosen.
- The web store only offers open/save where `showOpenFilePicker`/`showSaveFilePicker` exist; browsers
  without File System Access keep Import/Export and the local database, which is deliberate.
- C#, Java and C++ are proven by byte-identical round-trip and corpus checks only; their
  toolchains are not installed here, so they are never reported as executed or as passing.
- The Playwright suite is reproducible on a normal machine with
  `bunx playwright install --with-deps chromium` then `bun run e2e`. In a rootless sandbox
  `bash scripts/setup-e2e.sh` stages the missing libraries under `.tools/e2e/` (gitignored) and
  `bun run e2e:local` sources them; both were exercised here from a clean dependency install. The
  GitHub `e2e` job is configured but has not been observed running, because nothing was pushed.
- PNG export needs a browser canvas, so it is covered by the UI test rather than the Node unit suite;
  the SVG renderer itself is unit-tested.

## Next up

The numbered roadmap is complete through M8. Remaining work is environmental or owned by the user:
observe the CI `e2e`, `package` and `release` jobs after the first push; run the packaged app's
launch/open/save/reopen pass on a machine with a display; install the Go, Rust, C#, Java and C++
toolchains to execute those targets; and choose signing, publisher and release-channel details
before publishing. `bun run conformance` reports Go and Rust as skipped here.
