# Schematic

A two-way visual scripting IDE. Build a program as a node graph, get real source code for eight
languages — or paste source and get the graph back. Edits travel both directions through one
intermediate representation, so graph → code → graph → code is byte-identical for everything inside
the supported subset.

```
bun install
bun run dev        # http://127.0.0.1:5173
```

## Targets

| Language | File | Notes |
|---|---|---|
| Python | `main.py` | |
| JavaScript | `main.js` | |
| TypeScript | `main.ts` | |
| C# | `Program.cs` | |
| Java | `Main.java` | |
| C++ | `main.cpp` | |
| Go | `main.go` | |
| Rust | `main.rs` | |

## What it can express

`int`, `float`, `bool`, `string`; variables; functions and calls; `if`/`else`, `for`, `while`;
arithmetic, comparison and logic; a small math library (`abs`, `min`, `max`, `floor`, `ceil`,
`round`, `sqrt`, `pow`); string length and concatenation; `print`; lists of whole numbers (literal,
index get/set, length, append, `for`-each) and `break`/`continue` in any loop.

**Deliberately not supported** — each one is rejected with a line and column, never silently
miscompiled: maps, sets and tuples, `switch`/`match`, nested functions, classes, top-level
statements, `null`, `++`/`--`, multiple files. See [docs/subset.md](docs/subset.md).

## Two-way editing

- **Graph → Source** compiles the active project into the selected language, read-only in the right
  panel and editable in Source mode.
- **Source → Graph** parses supported source (all eight languages) back into graphs. Unsupported
  constructs are reported, and a failed apply leaves the project untouched.
- **Header directives** (`import`, `from`, `using`, `#include`, `use`, `package`) are preserved per
  language and shown in an editable strip above the canvas — they are never hidden inside a project
  file.

## Checks

```bash
bun run verify:all   # typecheck + unit tests + round-trip + perf + corpus + docs + samples + packaging + layout + build
bun run conformance  # execute the same fixtures under each installed toolchain
bun run e2e          # Playwright UI suite (starts the dev server itself)
bun run package      # build + package the desktop app for the current OS
bun run package:check -- --artifacts   # validate config and the produced package
bun run release:gate # cold release checklist: all gates + package, writes RELEASE.md
bun run release:check # fail if RELEASE.md or the release workflow drifts
```

`bun run verify` is the end-to-end suite: every language round-trips its generated source
byte-for-byte (header directives included), unsupported constructs are rejected without mutating the
project, a source apply is exactly one undo step and preserves node positions, and function/variable
signature changes prune stale wires. `tests/` holds the unit suite (`bun test tests`).

`bun run conformance` emits the same program graph for each language and runs it, comparing stdout.
Toolchains that are not installed are reported as skipped, never as passed. The corpus covers
arithmetic, integer semantics, string building, booleans, list mutation and iteration, and
`break`/`continue`; Python and JavaScript agree on all of them. Boolean printing is normalised to
`true`/`false` in every target (see [docs/subset.md](docs/subset.md)).

`bun run perf` imports a generated 701-node project and holds import, all eight compiles, canonical
serialisation and re-import to absolute millisecond budgets. `bun run corpus` imports 12 programs,
emits each for all eight targets, re-imports the emitted source and requires the second emission to
be byte-identical (96/96 today); anything less than 100% fails the gate. `bun run docs` regenerates
[docs/capabilities.md](docs/capabilities.md) from the language and node registries, and
`bun run docs:check` (part of `verify:all`) fails when the committed file has drifted.
`bun run samples` regenerates the committed projects in `samples/` from small Python sources
through the real importer, and `bun run samples:check` fails on drift; `verify` reopens every sample
through project validation and compiles it for all eight targets. `bun run package:check` validates
the 1.0.0 shipping configuration, license, changelog and samples; with `--artifacts` it also checks the
installer and the `app.asar` contents produced by `bun run package`.

`bun run release:gate` is the cold checklist behind `RELEASE.md`. It verifies `bun install
--frozen-lockfile`, runs `verify:all`, conformance, the 11-scenario UI suite, packages the desktop
app and inspects `app.asar`, then writes a checklist where only executed items are ticked. The
current release run has **7 executed** items (71 unit tests, 346 `verify:all` checks, 10/0
conformance fixtures, 11 UI tests, a 121 MiB AppImage, 38 artifact checks) and **6 unchecked** items,
each with its reason: CI job observation, packaged launch/open-save/reopen, local Windows/macOS
builds, C#/Java/C++ execution, Go/Rust conformance, and signing/publishing. `release:check` is part
of `verify:all` and fails if an unchecked item loses its reason or the release workflow is removed.

A `release` GitHub workflow runs the gate on `v*` tags and manual dispatch and builds the 3-OS
installers, but it neither signs nor publishes. Like the `e2e` and `package` jobs, it has not been
observed because nothing has been pushed.

### Running the UI tests

The Playwright suite lives in `e2e/` (11 scenarios: search, copy/paste with undo, find,
snap-to-grid/minimap, Settings, SVG and PNG downloads, applying source edits, the addon target and
theme, and opening a committed sample) and starts its own dev server. On a machine where you can install system packages:

```bash
bunx playwright install --with-deps chromium
bun run e2e
```

In a rootless sandbox the browser download works but its shared libraries are missing. The committed
setup script stages them under `.tools/e2e/` (gitignored) without touching system files:

```bash
bash scripts/setup-e2e.sh   # downloads Chromium + libraries, writes .tools/e2e/env.sh
bun run e2e:local           # sources that env, then runs Playwright
```

CI installs the browser with `--with-deps chromium` and runs `bunx playwright test` directly. The
GitHub `e2e` job is configured but has not been observed running, because nothing was pushed.

## Project layout

```
src/compiler/    ir.ts, compileGraph.ts, emitterBase.ts, parseSource.ts, exprParser.ts, importProgram.ts
src/             store.ts (state, undo, persistence), App.tsx
src/persistence/ local database + journal, recents, and the desktop/web/local file stores
src/languages/   one emitter module per target + the registry and capability flags
addons/          reference addons (manifest + activate module)
src/addons/      manifest loader, contribution registry, theme application
src/nodes/       node-pack registry (packs/events, flow, data, lists, variables, functions)
src/export/      deterministic SVG diagram renderer, browser PNG rasteriser
src/components/  GraphCanvas, BlueprintNode, SidePanel, CodePanel, SourceMode, DirectivesBar, …
src/editor/      CodeMirror setup
e2e/             Playwright UI scenarios
RELEASE.md       generated cold release checklist
desktop/         Electron shell (app:// protocol, project file IPC, electron-builder config)
samples/         committed sample projects
LICENSE, CHANGELOG.md
scripts/         verify.ts, conformance.ts, perf.ts, corpus.ts, gen-docs.ts, gen-samples.ts, package-desktop.mjs, check-package.ts, …
```

State is held in a Zustand store with snapshot undo (80 steps) and persisted to `localStorage` as a
working database; writes go through a journal (`schematic.db.v1.pending` then the committed key), so
a crash mid-save recovers the newer state on the next launch.

Projects open and save as canonical `.schematic.json` through a file-store abstraction: the desktop
app uses Electron IPC open/save dialogs (paths validated in the main process), browsers with the File
System Access API use native pickers, and anything else reports that it cannot open or save files and
keeps Import/Export. Recent files and the current path are part of the working database; reopening a
file updates its project in place. Ctrl/Cmd+S saves to the current file, Ctrl/Cmd+O opens one.

## Addons

Addons are shipped with the app and loaded at startup. Each has an `apiVersion: 1` manifest and an
`activate(api)` module:

```
addons/lisp-lite/
  addon.json    # apiVersion, id, name, version, contributes
  index.ts      # activate(api) registers a language or theme
```

`addons/lisp-lite` adds a Lisp-style target (`main.lisp`), and `addons/ember-theme` adds a warm CSS
palette. The loader validates the manifest and every contribution — reserved ids, wrong
`apiVersion`, undeclared or duplicate contributions, and importable addon targets are rejected — and
registers nothing unless all checks pass. Languages and themes come from the same registries as the
built-ins, so an addon target compiles, appears in the picker and carries its own header directives;
v1 addon targets are emit-only, so Source mode explains and disables **Apply to Graph**. Disabling an
addon hides its contributions and is refused while its target is the active one. Choices persist with
the working database.

## Shipping

Schematic ships as a desktop app. `bun run package` builds the renderer, copies it into
`desktop/app-dist` and runs electron-builder for the current platform; artifacts land in `release/`
(gitignored):

| Platform | Target | Artifact |
|---|---|---|
| Windows | NSIS (x64) | `Schematic-Setup-1.0.0.exe` |
| macOS | dmg + zip (x64, arm64) | `Schematic-1.0.0-<arch>.dmg` / `.zip` |
| Linux | AppImage (x64) | `Schematic-1.0.0-x86_64.AppImage` |

The GitHub `package` job runs that command on Ubuntu, Windows and macOS and uploads the installers as
CI artifacts. It has not been observed running from this checkout because nothing has been pushed.
Builds are unsigned: no signing identity or publisher certificate is configured, so Windows
SmartScreen and macOS Gatekeeper will warn. Signing certificates, an Apple Developer identity and a
release channel are owner decisions, not defaults chosen here.

`bun run package:check` validates version `1.0.0` consistency, `LICENSE`, `CHANGELOG.md`, the
electron-builder targets and icons, and the samples. `bun run package:check -- --artifacts` additionally
asserts that the installer exists and that `resources/app.asar` contains the renderer, assets, main
process and preload bridge. Launching the packaged binary needs a display, so the launch and the
packaged open/save/reopen pass are not part of the automated gates here.

The project is proprietary (`private: true`, `UNLICENSED`, matching `LICENSE`); choosing an
open-source license remains the owner's decision.

## Samples

`samples/` holds three canonical projects generated from Python sources: `hello`, `functions` and
`list-stats`. Regenerate or drift-check them with `bun run samples` / `bun run samples:check`. Open one
with Import in the browser or File → Open on the desktop.

## Settings and generated docs

Settings (the gear in the top bar) enables or disables node packs, target languages and addons, and
selects an addon theme. Disabled packs leave the palette and search and cannot add new nodes, while
nodes already on a canvas keep compiling; the project's current target always stays available. Both
choices are persisted with the working database. Target emitters live in `src/languages/<id>/` behind a registry that declares each
capability flag, and node definitions live in `src/nodes/packs/`; `docs/capabilities.md` is generated
from those registries (`bun run docs`) and checked for drift by `verify:all`.

## Keyboard and export

Ctrl/Cmd+K searches nodes at the viewport centre, Ctrl/Cmd+F finds and centres an existing node,
Ctrl/Cmd+C and Ctrl/Cmd+V copy and paste selected nodes (one undo step), Ctrl/Cmd+Shift+G toggles
snap-to-grid and Ctrl/Cmd+M toggles the minimap. Snap and minimap preferences are persisted with the
project database. Export offers the project, the generated source, and the active graph as a
standalone SVG or a 2× PNG. The help modal lists the same shortcuts.

## Status

Version 0.1.0. The roadmap to 1.0, what has landed and the known open findings live in
[PLAN.md](PLAN.md).
