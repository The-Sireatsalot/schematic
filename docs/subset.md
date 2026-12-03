# Supported subset

Schematic does not try to import arbitrary code. It compiles and imports a deliberately small,
portable subset that means the same thing in all eight targets. Everything outside it is **rejected
with a line and column** — never silently dropped or miscompiled.

## Types

| Type | Emitted as (Python / TS / C# / Java / C++ / Go / Rust) |
|---|---|
| `int` | `int` / `number` / `int` / `int` / `int` / `int` / `i32` |
| `float` | `float` / `number` / `double` / `double` / `double` / `float64` / `f64` |
| `bool` | `bool` / `boolean` / `bool` / `boolean` / `bool` / `bool` / `bool` |
| `string` | `str` / `string` / `string` / `String` / `std::string` / `string` / `String` |
| `list` (of `int`) | `list[int]` / `number[]` / `List<int>` / `List<Integer>` / `std::vector<int>` / `[]int` / `Vec<i32>` |

Lists hold whole numbers only: one element type keeps every target honest. No records, generics,
nulls or unions.

## Statements

- Local declaration and assignment (a variable is declared once, at its first assignment).
- `if` / `else` (nested freely).
- `for` over a numeric range with a positive integer step.
- `for`-each over a list (`for (const item of xs)`, `for item in xs:`, `foreach (int item in xs)`,
  `for (int item : xs)`, `for _, item := range xs`, `for item in xs.clone()`).
- `while` with a boolean condition.
- `break` and `continue` inside any loop.
- `print` of one value.
- `return` with a matching value (function graphs only; `main` returns nothing).

## Expressions

- Integer, float, boolean and string literals.
- Variables and function parameters.
- Binary `+ - * / %`, comparisons `== != < <= > >=`, logic `&& ||`.
- Unary `not`, negation.
- Math calls `abs min max floor ceil round sqrt pow` (arity 1, except `min`/`max`/`pow` = 2).
- List literals of whole numbers (`[1, 2, 3]`, `new List<int> { … }`, `std::vector<int>{…}`,
  `[]int{…}`, `vec![…]`), indexing (`xs[i]`, `xs.get(i)`), `len`/`.length`/`.Count`/`.size()`/
  `.len()`, and appending (`xs.append`, `xs.push`, `xs.Add`, `xs.add`, `xs.push_back`,
  `xs = append(xs, v)`).
- String length and string concatenation with `+` (`+` with a string operand concatenates; the other
  operand is converted).
- Calls to functions defined in the same project, with typed arguments.

## Program shape

One `main` plus any number of functions, in a single file. Imports / includes / `using` lines are
preserved as header directives per target language.

## Rejected on import (with line/column)

| Construct | Reason |
|---|---|
| Maps, sets, tuples, lists of anything but `int` | One list element type keeps the eight targets aligned |
| `break` / `continue` outside a loop | Nothing to break out of; reported with a line and column |
| `switch`, `match` | No IR form; lower to `if`/`else` manually |
| Nested function definitions | One flat function namespace |
| Classes, structs, interfaces, enums, namespaces | Object model out of scope |
| Top-level statements outside a function | The graph has an explicit entry point |
| `null`, `None`, `nil`, `undefined` | No null type |
| `++`, `--`, compound assignment except the simple forms above | Not in the expression grammar |
| Multiple files / imports resolving to code | One project, one file |
| `for` over any other iterable | Numeric ranges and lists only |

## Conventions that make the targets agree

- **Booleans print as `true` / `false` everywhere.** Python (`True`), C# (`True`) and C++ (`1`) do not
  do that natively, so their emitters route printed and concatenated booleans through a generated
  `__schematic_bool_text` helper. The helper is stripped when source is imported and regenerated on
  emission, so the round-trip stays byte-identical.
- **Integer division truncates toward zero and the remainder takes the dividend's sign**, as in C, Go,
  Rust, C#, Java and JavaScript. Python's `//` and `%` floor, so its emitter spells them as
  `int(a / b)` and `a - b * int(a / b)`.
- Lists are iterated by value; an element is always an `int`. Java output builds literals with
  `List.of(...)`, so it targets Java 9 or newer.

## Header directives

`import …`, `from … import …`, `using …`, `#include …`, `use …`, `package …` lines are captured on
import, stored per language on the project, shown in the Header strip, and re-emitted verbatim above
generated code. Emitters add the imports their generated code needs (`math`, `fmt`, `iostream`,
`System`) only when the user's header does not already provide them.
