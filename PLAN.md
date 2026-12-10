# Schematic — build plan

**Goal:** make Schematic a stronger IDE and a better place to learn.

**Scope:** the 6 ideas plus 3 new languages.

- 6 ideas: Run panel, examples, graph tools, fast add-node key, lists, save to disk.
- 3 languages: Kotlin, Dart, Swift. Total: 11 languages.

Each phase ships on its own. You can stop after any phase.

**Status:** all five phases are built and verified, including full two-way list support in all 11 languages.

---

## Rules for every phase

1. **Two-way gate.** Every language must compile code and import that same code back. The round-trip test must pass.
2. **No regression.** The full verify suite must pass for all languages.
3. **Packaged check.** Build the app and run the smoke test on the packaged app.
4. **Ship.** Build the installer and portable zip. Commit and push. CI publishes `0.1.<run>`. The installed app then prompts to update.
5. **Version.** The local installer stays `0.1.0`. CI versions are higher, so the update prompt always works during testing.
6. **Audit.** One audit after the code is done. Fix what it names.

`bun run verify` is the main gate. It round-trips a rich program in every language: text, numbers, bools, math, if/else, for, while, functions and return.

---

## Phase 1 — Three new languages (size: M)

Add Kotlin, Dart and Swift. All use braces, so the block parser is reused.

### What changes
- `src/types.ts`: add `kotlin`, `dart`, `swift` to `LanguageId`, `LANGUAGE_IDS` and `LANGUAGES`.
  - Kotlin: `Main.kt`, purple.
  - Dart: `main.dart`, blue.
  - Swift: `main.swift`, orange.
- `src/compiler/emitters.ts`: three emitters.

| Item | Kotlin | Dart | Swift |
|---|---|---|---|
| Types | `Int`, `Double`, `Boolean`, `String` | `int`, `double`, `bool`, `String` | `Int`, `Double`, `Bool`, `String` |
| Entry | `fun main()` | `void main()` | `func main()` + `main()` call |
| Print | `println(x)` | `print(x)` | `print(x)` |
| For | `for (i in a until b step s)` | `for (int i = a; i < b; i += s)` | `for i in stride(from: a, to: b, by: s)` |
| Length | `.length` | `.length` | `.count` |
| Text + value | `+` | `+` | `+ String(x)` |
| Math | `kotlin.math.*` | `dart:math` | `Foundation` |
| Int math | `.toInt()` | `.toInt()` | `Int(...)` |

- `src/compiler/parseSource.ts`:
  - read `println(` and `print(` for non-Python code;
  - read the Kotlin `until`/`step` loop;
  - read the Swift `stride` loop;
  - skip one top-level `main()` line in Swift;
  - drop the `_` label in Swift parameters.
- Cast handling: the importer already unwraps `str_to_string`, `ToString` and `static_cast`. Add:
  - `String(x)`, `Int(x)`, `Double(x)` (Swift);
  - `.toInt()` and `.toDouble()` (Kotlin, Dart).
- `scripts/verify.ts`: add small fixtures that hit the weak spots:
  - text + number (`"n = " + n`);
  - `pow`, `sqrt`, `floor`, `ceil`, `round` with whole numbers;
  - a `for` loop with step 2;
  - text length;
  - `not` and `&&`.

### Done when
- The rich fixture round-trips in all 11 languages, byte for byte.
- The new fixtures round-trip in all 11.
- `tsc --noEmit`, `vite build` and the packaged smoke test pass.
- Installer and portable zip are built and pushed.

### Risk
Swift is the hardest: parameter labels, `stride`, the top-level `main()` call and `String()` casts. If Swift cannot pass the gate after a full try, ship Kotlin and Dart in this phase and move Swift to its own phase. Do not ship a broken language.

---

## Phase 2 — Run panel (size: M)

A Run button that executes the graph and prints the result.

### What changes
- New `src/compiler/interpreter.ts`:
  - reads the compiled program (the same tree that makes the code);
  - supports values, variables, math, text length, compare, if/else, for, while, calls and return;
  - returns `lines`, `steps`, `finished` and `error`.
- Limits:
  - stop after 200,000 steps: "Stopped: possible infinite loop.";
  - call depth limit: 64;
  - divide by zero: "Division by zero.";
  - output cap: 5,000 lines.
- Output format: whole numbers `2`, decimal numbers `2.0`, bools `true`/`false`, text as written.
- New `src/components/RunPanel.tsx` under the canvas:
  - header: "Output", a "runs in the app" tag, step count, Clear and Close;
  - empty state: "Press Run to test this graph.";
  - error line in red;
  - auto-scroll.
- Store: `runOutput`, `runError`, `runSteps`, `runPanelOpen`, `run()`, `clearRun()`.
- Top bar: Run button (Play icon). Keys: `F5` and `Ctrl+Enter`.
- Run only when there are no compile errors. If there are errors: "Fix the problems before you run."
- Run only in Graph mode. Source mode has unapplied edits.
- Help dialog: add the new keys.
- `desktop/main.cjs`: smoke test clicks Run and reads the console text.

### Done when
- The seed project prints `Hello, Buffy`.
- A loop example prints the right lines.
- An infinite loop stops with the message, and the app stays responsive.
- The packaged smoke test sees `Hello, Buffy` in the console.

---

## Phase 3 — Examples and graph tools (size: M)

### Examples
- New `src/examples.ts` with six programs:
  1. FizzBuzz
  2. Fibonacci
  3. Times table
  4. Prime check (function with early return)
  5. Temperature table (decimal math and rounding)
  6. Greeting builder (text function and length)
- Project menu: new "Examples" section. One click makes a new project.
- Each example must compile in all 11 languages and round-trip.

### Graph tools
- Copy and paste nodes (`Ctrl+C`, `Ctrl+V`), same graph:
  - copied wires between copied nodes are kept;
  - new ids, offset by 40 px;
  - variable nodes remap by name. If the name is missing, drop the node and say so.
- Select all (`Ctrl+A`).
- Tidy button next to Fit:
  - new `src/layout.ts`;
  - columns from the execution chain, data nodes above their reader;
  - no overlap, one undo step.
- `N` opens node search at the canvas center. Right-click still works.
- Help dialog and side panel footer list the new keys.

### Done when
- All six examples compile and round-trip in all 11 languages.
- Layout test: no overlapping nodes, finite positions, entry in column 0.
- Copy/paste, select all and Tidy work in the packaged app.

---

## Phase 4 — Lists (size: L)

The largest phase. Lists touch the type system, the nodes, all 11 emitters, the importer, the interpreter and the tests.

### Type design
- Four list types: `list<int>`, `list<float>`, `list<bool>`, `list<string>`.
- The picker shows "int list", "float list", "bool list", "text list".
- A list connects only to the same list type. No implicit conversion.
- Lists work as graph variables. Function parameters and returns stay on the four simple types in this phase. This keeps call wiring small.

### Nodes
- **New List** (pure): makes an empty list; param: element type.
- **List Push** (exec): append a value to a list variable.
- **List Get** (pure): index → value. Out of range is a run error.
- **List Length** (pure): count.
- **For Each** (exec): body, item value, completed.

### Compiler and run
- Extend `Expr` with `listEmpty`, `listGet`, `listLen`.
- Extend `Stmt` with `listPush` and `forEach`.
- Emitters: type names, empty list, push, get, length, for-each.
  - Python, JS/TS, C#, Java, C++, Go, Rust, Kotlin, Dart, Swift.
- Importer: read the emitted list forms in all 11 languages:
  - type names: `list[int]`, `number[]`, `List<int>`, `ArrayList<Integer>`, `std::vector<int>`, `[]int`, `Vec<i32>`, `MutableList<Int>`, `List<int>`, `[Int]`;
  - empty list, push, index, length, for-each.
- Interpreter: list values, push, get, length, for-each; clear errors for a bad index.
- New examples: list sum, names report.

### Done when
- A list fixture round-trips in all 11 languages.
- The old rich fixture still passes in all 11 (no regression).
- The interpreter prints the right list results.
- The packaged app builds and runs.

### Risk
Indexing (`x[i]`) and method calls (`.Add(x)`) are new to the source parser. This is where regressions can start. Keep the old rich fixture in the suite on every run. If the full two-way job is too large for one release, split it:
- 4a: graph, emitters, run.
- 4b: source import.
Do not call Phase 4 done until both halves pass.

---

## Phase 5 — Save to disk (size: M)

Desktop files, so projects are not locked inside browser storage.

### What changes
- `desktop/main.cjs`:
  - IPC: open, save, save-as, read recent list;
  - native dialogs;
  - file size cap: 5 MB;
  - recent list in the app data folder.
- `desktop/preload.cjs`: a `files` bridge.
- New `src/desktopFiles.ts`: typed wrapper and browser fallback.
- Store: `filePath`, `fileName`, `fileDirty`; save, save-as and open actions.
- Top bar Project menu:
  - "Open File…", "Save", "Save As…", "Open Recent";
  - `Ctrl+S`.
- Autosave to the open file after the normal 450 ms debounce.
- Status bar: "Saved to file" or "Not saved to file".
- Validation: reuse the project check before a file reaches the canvas.

### Done when
- Save, close and open returns the same project.
- A bad or huge file shows a clear error and changes nothing.
- Recent files work after a restart.
- The smoke test saves to a temp path and reads it back.

---

## Order and size

| Phase | Work | Size | Release |
|---|---|---|---|
| 1 | Kotlin, Dart, Swift | M | 1st push after the phase |
| 2 | Run panel | M | 2nd |
| 3 | Examples, graph tools | M | 3rd |
| 4 | Lists | L | 4th |
| 5 | Save to disk | M | 5th |

Each push gets the next CI version (`0.1.<run>`). The plan does not fix exact numbers, because any push moves them.

Phase 1 comes first because it touches the compiler. Phase 2 comes next because examples are more useful when you can run them. Lists come after Run so the interpreter learns lists in the same phase. Save to disk is independent; it can move earlier if you want it sooner.

---

## Out of scope

- Maps, sets, classes and objects.
- Lists as function parameters or return values.
- Real execution of Python, Node, Java or other tools on the PC.
- File input, network nodes, database nodes.
- Light theme, minimap, cloud sync.

These can be later phases.

---

## Open choices

- Swift: keep it in Phase 1, or move it to its own phase if it fails the gate.
- Lists: full two-way in one release, or split into 4a (graph and run) then 4b (source import).
- Save to disk: move to Phase 2 if desktop files matter more than Run.
