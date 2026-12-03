# Changelog

All notable changes to Schematic are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
semantic versions.

## [1.0.0] — 2026-12-03

First shipped release.

### Added
- Two-way visual scripting for Python, JavaScript, TypeScript, C#, Java, C++,
  Go and Rust, with byte-identical graph → source → graph round-trips inside the
  supported subset.
- Lists, `break`/`continue`, functions and calls, loops, conditionals, header
  directives, find/search, copy/paste, snap-to-grid, minimap, deterministic SVG
  export and browser PNG export.
- Canonical `.schematic.json` project files, a crash-safe working database,
  recents, and desktop/web/local file stores.
- Addon SDK v1: `apiVersion: 1` manifests, an all-or-nothing loader, a Settings
  manager, the emit-only Lisp Lite target and the Ember theme.
- Cross-platform Electron packaging: NSIS installer on Windows, dmg/zip on
  macOS and AppImage on Linux, built by a 3-OS CI matrix.
- Committed sample projects under `samples/`, generated and drift-checked from
  the real importer.
- Verification gates: 71 unit tests, the end-to-end round-trip suite, a
  701-node performance budget, a 96-cell import corpus, generated capability
  docs, sample drift, packaging checks, layout checks and an 11-scenario Playwright UI suite.
- A cold release gate (`bun run release:gate`) that runs every gate, packages
  the desktop app, writes the `RELEASE.md` checklist with executed evidence and
  explicit unverified reasons, plus a tag-triggered release workflow that does
  not sign or publish.

### Known limitations
- C#, Java and C++ are proven by byte-identical round-trip and corpus checks
  only; their toolchains are not installed in the release environment.
- Go and Rust report as skipped in `bun run conformance` when their toolchains
  are absent.
- The packaged Electron open/save/reopen and launch passes need a display; the
  packaging artifacts and their `app.asar` contents are checked, but launching
  the packaged binary is not automated here.
- Addon targets are emit-only, addon code is trusted and bundled at build time,
  and Windows/macOS artifacts are unsigned because no signing identity is
  configured.

[1.0.0]: https://github.com/The-Sireatsalot/schematic/releases/tag/v1.0.0
