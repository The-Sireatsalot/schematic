# Sample projects

Three canonical projects to open in Schematic:

- `hello.schematic.json` — a single print with an `import math` header directive.
- `functions.schematic.json` — typed functions, string concatenation and calls.
- `list-stats.schematic.json` — a list, a for-each loop with `continue` and
  `break`, and an accumulator.

Open one with **File → Open** in the desktop app or **Import** in the browser,
or drop the file onto the canvas. Every sample targets Python; switch the target
in the top bar to see the same graph emitted for the other built-in targets.

These files are generated from small Python sources by the real importer:

```bash
bun run samples        # regenerate after changing a source
bun run samples:check  # fail if a committed sample drifted
```

Do not edit the JSON by hand; the canonical serializer (sorted arrays and stable
key order) is what makes them useful as fixtures.
