/* End-to-end verification for Schematic.
 * Run with: bun scripts/verify.ts
 *
 * 1. Every language round-trips its generated source byte-for-byte.
 * 2. Unsupported source is rejected without touching the active graph.
 * 3. A successful source apply is exactly one undo step.
 */
import { compileProject } from '../src/compiler/compileGraph';
import { importSource } from '../src/compiler/importProgram';
import { LANGUAGE_IDS } from '../src/types';
import type { LanguageId, Project } from '../src/types';
import { deepClone } from '../src/util';
import { serializeProject } from '../src/projectFile';
import { DB_JOURNAL_KEY, DB_KEY } from '../src/persistence';
import { paletteGroups } from '../src/nodes';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { availableLanguageInfos, isImportableLanguage, isKnownLanguage, languageInfo } from '../src/languages';
import { installedAddons, addonTheme } from '../src/addons/state';
import '../src/addons/installed';

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) {
    console.log(`  ok  ${message}`);
  } else {
    failures++;
    console.log(`  FAIL ${message}`);
  }
}

/* ------------------------------------------------------------------ */
/*  Rich fixture                                                      */
/* ------------------------------------------------------------------ */

const richSource = `import math

def add(a: int, b: int) -> int:
    return a + b

def greet(name: str) -> str:
    return "Hi, " + name

def announce(message: str) -> None:
    print("Announce: " + message)
    print("Done")

def clamp01(value: float) -> float:
    if value < 0.0:
        return 0.0
    if value > 1.0:
        return 1.0
    return value

def main() -> None:
    total: int = 0
    label: str = ""
    enabled: bool = False
    ratio: float = 0.0
    total = add(2, 3)
    label = greet("Buffy")
    announce(label)
    ratio = math.sqrt(9.0)
    ratio = max(ratio, 1.5)
    ratio = clamp01(ratio)
    enabled = not (total > 4)
    if enabled:
        print("enabled")
    else:
        print("disabled")
    print(len(label))
    total = abs(-5)
    total = min(total, 7)
    print(total)
    print(ratio)
    for i in range(0, 3, 1):
        total = total + i
        print(i)
    while total > 10:
        total = total - 1
    print(total)

if __name__ == "__main__":
    main()
`;

console.log('\nRound-trip: rich fixture');
const rich = importSource(richSource, 'python');
if (!rich.graphs) {
  failures++;
  console.log('  FAIL initial import');
  for (const issue of rich.issues) console.log(`       ${issue.line}:${issue.column} ${issue.message}`);
} else {
  const base: Project = {
    id: 'verify_rich',
    name: 'Verification',
    targetLanguage: 'python',
    graphs: rich.graphs,
    activeGraphId: rich.graphs[0].id,
    createdAt: 0,
    updatedAt: 0,
  };
  for (const lang of LANGUAGE_IDS as LanguageId[]) {
    const before = compileProject(base, lang);
    const errors = before.diagnostics.filter((d) => d.severity === 'error');
    check(errors.length === 0, `${lang}: fixture compiles without errors`);
    if (errors.length) {
      for (const d of errors) console.log(`       ${d.message}`);
      continue;
    }
    const imported = importSource(before.code, lang);
    if (!imported.graphs) {
      check(false, `${lang}: generated source re-imports`);
      for (const issue of imported.issues) console.log(`       ${issue.line}:${issue.column} ${issue.message}`);
      continue;
    }
    const after = compileProject(
      { ...base, graphs: imported.graphs, activeGraphId: imported.graphs[0].id },
      lang
    );
    check(after.code === before.code, `${lang}: re-emitted source is byte-identical`);
    check(
      after.diagnostics.every((d) => d.severity !== 'error'),
      `${lang}: re-imported graph compiles`
    );
    if (after.code !== before.code) {
      const a = before.code.split('\n');
      const b = after.code.split('\n');
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if (a[i] !== b[i]) {
          console.log(`       line ${i + 1}: - ${a[i] ?? '<missing>'}`);
          console.log(`       line ${i + 1}: + ${b[i] ?? '<missing>'}`);
          if (i > 40) break;
        }
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/*  Feature fixtures                                                   */
/* ------------------------------------------------------------------ */

function roundTripFixture(label: string, source: string) {
  console.log(`\nRound-trip: ${label}`);
  const imported = importSource(source, 'python');
  if (!imported.graphs) {
    failures++;
    console.log('  FAIL initial import');
    for (const issue of imported.issues) console.log(`       ${issue.line}:${issue.column} ${issue.message}`);
    return;
  }
  const base: Project = {
    id: `verify_${label}`,
    name: label,
    targetLanguage: 'python',
    graphs: imported.graphs,
    activeGraphId: imported.graphs[0].id,
    createdAt: 0,
    updatedAt: 0,
  };
  for (const lang of LANGUAGE_IDS as LanguageId[]) {
    const before = compileProject(base, lang);
    const errors = before.diagnostics.filter((d) => d.severity === 'error');
    check(errors.length === 0, `${label} / ${lang}: compiles without errors`);
    if (errors.length) {
      for (const d of errors) console.log(`       ${d.message}`);
      continue;
    }
    const reimported = importSource(before.code, lang);
    if (!reimported.graphs) {
      check(false, `${label} / ${lang}: generated source re-imports`);
      for (const issue of reimported.issues) console.log(`       ${issue.line}:${issue.column} ${issue.message}`);
      continue;
    }
    const after = compileProject(
      { ...base, graphs: reimported.graphs, activeGraphId: reimported.graphs[0].id },
      lang
    );
    check(after.code === before.code, `${label} / ${lang}: re-emitted source is byte-identical`);
    if (after.code !== before.code) {
      const a = before.code.split('\n');
      const b = after.code.split('\n');
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        if (a[i] !== b[i]) {
          console.log(`       line ${i + 1}: - ${a[i] ?? '<missing>'}`);
          console.log(`       line ${i + 1}: + ${b[i] ?? '<missing>'}`);
          if (i > 40) break;
        }
      }
    }
  }
}

roundTripFixture(
  'lists',
  `def main() -> None:
    items: list[int] = [3, 5, 7]
    items.append(9)
    items[0] = 3
    total: int = 0
    for value in items:
        total = total + value
    print(total)
    print(len(items))
`
);

roundTripFixture(
  'loop control',
  `def main() -> None:
    i: int = 0
    while i < 10:
        i = i + 1
        if i == 3:
            continue
        if i == 6:
            break
        print(i)
`
);

roundTripFixture(
  'boolean text',
  `def main() -> None:
    flag: bool = True
    print(flag)
    print(not flag)
    print("flag=" + flag)
`
);

/* ------------------------------------------------------------------ */
/*  Unsupported source per language                                   */
/* ------------------------------------------------------------------ */

console.log('\nUnsupported source is rejected');
const unsupported: Array<[LanguageId, string]> = [
  ['python', 'def main() -> None:\n    yield 1\n'],
  ['javascript', 'function main() {\n  switch (1) { case 1: break; }\n}\n'],
  ['typescript', 'function main(): void {\n  switch (1) { case 1: break; }\n}\n'],
  ['csharp', 'using System;\nclass Program {\n  static void Main() {\n    switch (1) { case 1: break; }\n  }\n}\n'],
  ['java', 'public class Main {\n  public static void main(String[] args) {\n    switch (1) { case 1: break; }\n  }\n}\n'],
  ['cpp', '#include <iostream>\nint main() {\n  switch (1) { case 1: break; }\n  return 0;\n}\n'],
  ['go', 'package main\n\nfunc main() {\n  switch 1 { case 1: }\n}\n'],
  ['rust', 'fn main() {\n    match 1 { 1 => {}, _ => {} }\n}\n'],
];
for (const [lang, source] of unsupported) {
  const result = importSource(source, lang);
  const rejected = result.graphs === null && result.issues.some((i) => i.severity === 'error');
  check(rejected, `${lang}: unsupported construct reports an error and returns no graphs`);
}

/* ------------------------------------------------------------------ */
/*  Ordinary hand-written source                                       */
/* ------------------------------------------------------------------ */

console.log('\nOrdinary hand-written source');

function checkOrdinary(lang: LanguageId, label: string, source: string, expected: string[]) {
  const parsed = importSource(source, lang);
  const parsedOk = Boolean(parsed.graphs) && parsed.issues.every((i) => i.severity !== 'error');
  check(parsedOk, `${label}: imports without errors`);
  if (!parsed.graphs) return;
  const project: Project = {
    id: `ordinary_${lang}`,
    name: label,
    targetLanguage: lang,
    graphs: parsed.graphs,
    activeGraphId: parsed.graphs[0].id,
    createdAt: 0,
    updatedAt: 0,
  };
  const compiled = compileProject(project, lang);
  check(
    compiled.diagnostics.every((d) => d.severity !== 'error'),
    `${label}: imported graphs compile`
  );
  for (const fragment of expected) {
    check(compiled.code.includes(fragment), `${label}: generated code contains ${fragment}`);
  }
}

checkOrdinary(
  'javascript',
  'JavaScript inline function with import',
  `import { thing } from "./thing";\nfunction add(a, b) { return a + b; }\nfunction main() { console.log(add(2, 3)); }\n`,
  ['function add(a, b)', 'console.log(add(2, 3))']
);
checkOrdinary(
  'typescript',
  'TypeScript inline function with import',
  `import type { Thing } from "./thing";\nfunction add(a: number, b: number): number { return a + b; }\nfunction main(): void { console.log(add(2, 3)); }\n`,
  ['function add(a: number, b: number): number', 'console.log(add(2, 3))']
);
checkOrdinary(
  'csharp',
  'C# inline methods in a class',
  `using System;\ninternal sealed class Program {\n  static int Add(int a, int b) { return a + b; }\n  static void Main(string[] args) { Console.WriteLine(Add(2, 3)); }\n}\n`,
  ['static int Add(int a, int b)', 'Console.WriteLine(Add(2, 3))']
);
checkOrdinary(
  'java',
  'Java inline methods in a class',
  `import java.util.*;\npublic final class Main {\n  public static int add(int a, int b) { return a + b; }\n  public static void main(String[] args) { System.out.println(add(2, 3)); }\n}\n`,
  ['static int add(int a, int b)', 'System.out.println(add(2, 3))']
);
checkOrdinary(
  'cpp',
  'C++ inline functions with using namespace',
  `#include <iostream>\nusing namespace std;\nint add(int a, int b) { return a + b; }\nint main() { cout << add(2, 3) << endl; }\n`,
  ['int add(int a, int b)', 'std::cout << add(2, 3)']
);
checkOrdinary(
  'go',
  'Go short declarations and inferred var',
  `package main\nimport "fmt"\nfunc add(a int, b int) int { return a + b }\nfunc main() {\n  message := "Hello"\n  var other = add(2, 3)\n  fmt.Println(message)\n  fmt.Println(other)\n}\n`,
  ['func add(a int, b int) int', 'message = "Hello"', 'fmt.Println(other)']
);
checkOrdinary(
  'javascript',
  'JavaScript arrow functions',
  `const add = (a, b) => a + b;\nconst main = () => { console.log(add(2, 3)); };\n`,
  ['function add(a, b)', 'console.log(add(2, 3))']
);
checkOrdinary(
  'python',
  'Python one-line function',
  `def add(a: int, b: int) -> int: return a + b\ndef main() -> None:\n    print(add(2, 3))\n`,
  ['def add(a: int, b: int) -> int', 'print(add(2, 3))']
);
checkOrdinary(
  'rust',
  'Rust imports and tail-expression return',
  `use std::fmt;\nfn add(a: i32, b: i32) -> i32 { a + b }\nfn main() {\n  let message = "Hello";\n  println!("{}", message);\n  println!("{}", add(2, 3));\n}\n`,
  ['fn add(a: i32, b: i32) -> i32', 'println!("{}", add(2, 3))']
);

/* ------------------------------------------------------------------ */
/*  Header directives survive the round-trip                           */
/* ------------------------------------------------------------------ */

console.log('\nHeader directives survive round-trip');

const directiveCases: Array<{ lang: LanguageId; source: string; expect: string[] }> = [
  {
    lang: 'python',
    source: 'import math\nfrom typing import List\n\ndef main() -> None:\n    print(math.sqrt(9.0))\n',
    expect: ['import math', 'from typing import List'],
  },
  {
    lang: 'javascript',
    source: 'import { thing } from "./thing";\nfunction main() { console.log("hi"); }\n',
    expect: ['import { thing } from "./thing";'],
  },
  {
    lang: 'typescript',
    source: 'import type { Thing } from "./thing";\nfunction main(): void { console.log("hi"); }\n',
    expect: ['import type { Thing } from "./thing";'],
  },
  {
    lang: 'csharp',
    source: 'using System.Text;\nclass Program {\n  static void Main() { Console.WriteLine("hi"); }\n}\n',
    expect: ['using System.Text;'],
  },
  {
    lang: 'java',
    source:
      'import java.util.List;\npublic class Main {\n  public static void main(String[] args) { System.out.println("hi"); }\n}\n',
    expect: ['import java.util.List;'],
  },
  {
    lang: 'cpp',
    source: '#include <vector>\nusing namespace std;\nint main() { cout << "hi" << endl; }\n',
    expect: ['#include <vector>', 'using namespace std;'],
  },
  {
    lang: 'go',
    source: 'package main\nimport "strings"\nfunc main() {\n  fmt.Println("hi")\n}\n',
    expect: ['import "strings"'],
  },
  {
    lang: 'rust',
    source: 'use std::collections::HashMap;\nfn main() {\n  println!("hi");\n}\n',
    expect: ['use std::collections::HashMap;'],
  },
];

for (const testCase of directiveCases) {
  const imported = importSource(testCase.source, testCase.lang);
  if (!imported.graphs) {
    check(false, `${testCase.lang}: directive fixture imports`);
    for (const issue of imported.issues) console.log(`       ${issue.line}:${issue.column} ${issue.message}`);
    continue;
  }
  check(
    testCase.expect.every((line) => imported.directives.includes(line)),
    `${testCase.lang}: directives are captured on import`
  );
  const project: Project = {
    id: `directives_${testCase.lang}`,
    name: 'Directives',
    targetLanguage: testCase.lang,
    directives: { [testCase.lang]: imported.directives },
    graphs: imported.graphs,
    activeGraphId: imported.graphs[0].id,
    createdAt: 0,
    updatedAt: 0,
  };
  const compiled = compileProject(project, testCase.lang);
  check(
    compiled.diagnostics.every((d) => d.severity !== 'error'),
    `${testCase.lang}: directive fixture compiles`
  );
  check(
    testCase.expect.every((line) => compiled.code.includes(line)),
    `${testCase.lang}: generated code keeps the user's directives`
  );
  const reimported = importSource(compiled.code, testCase.lang);
  if (!reimported.graphs) {
    check(false, `${testCase.lang}: generated code with directives re-imports`);
    for (const issue of reimported.issues) console.log(`       ${issue.line}:${issue.column} ${issue.message}`);
    continue;
  }
  const second = compileProject(
    { ...project, graphs: reimported.graphs, activeGraphId: reimported.graphs[0].id },
    testCase.lang
  );
  check(second.code === compiled.code, `${testCase.lang}: directives re-emit byte-identically`);
  // The first import may normalise a header (e.g. adding `using System;`), so
  // stability is asserted on the pass after that: the list must converge, and
  // the generated code must already have stopped changing.
  const reimportedAgain = importSource(second.code, testCase.lang);
  check(
    JSON.stringify(reimportedAgain.directives) === JSON.stringify(reimported.directives),
    `${testCase.lang}: directive list is stable after one normalising pass`
  );
}

/* ------------------------------------------------------------------ */
/*  Canonical project files                                           */
/* ------------------------------------------------------------------ */

console.log('\nCanonical project files');
const canonImport = importSource('def main() -> None:\n    print("hi")\n', 'python');
if (!canonImport.graphs) {
  check(false, 'canonical fixture imports');
} else {
  const canonProject: Project = {
    id: 'canon',
    name: 'Canon',
    schemaVersion: 1,
    targetLanguage: 'python',
    directives: { python: ['import math', 'from typing import List'] },
    graphs: canonImport.graphs,
    activeGraphId: canonImport.graphs[0].id,
    createdAt: 1,
    updatedAt: 2,
  };
  const once = serializeProject(canonProject);
  const twice = serializeProject(JSON.parse(once) as Project);
  check(once === twice, 'canonical serialisation is stable across parse/serialise');
  check(once.includes('"schemaVersion": 1'), 'exported projects record a schema version');
  check(once.endsWith('\n'), 'exported projects end with a newline');
  const parsedCanon = JSON.parse(once) as Project;
  const graphIds = parsedCanon.graphs[0].nodes.map((n) => n.id);
  check(
    JSON.stringify(graphIds) === JSON.stringify([...graphIds].sort((a, b) => a.localeCompare(b))),
    'exported nodes are sorted by id for reviewable diffs'
  );
}

/* ------------------------------------------------------------------ */
/*  Store: failed apply leaves the graph untouched; success is undoable */
/* ------------------------------------------------------------------ */

console.log('\nSource apply and undo');

// The store reads localStorage at module load, so provide a minimal in-memory
// implementation before importing it.
const memory = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  get length() {
    return memory.size;
  },
  clear: () => memory.clear(),
  getItem: (key: string) => memory.get(key) ?? null,
  key: (index: number) => [...memory.keys()][index] ?? null,
  removeItem: (key: string) => void memory.delete(key),
  setItem: (key: string, value: string) => void memory.set(key, value),
} as Storage;

const { useAppStore } = await import('../src/store');
const store = () => useAppStore.getState();
store().enterSourceMode();
const beforeProject = structuredClone(store().projects.find((p) => p.id === store().activeProjectId)!);
const beforePast = store().past.length;

store().setSourceDraft('def main() -> None:\n    yield 1\n');
const failed = store().applySource();
const afterFailure = store().projects.find((p) => p.id === store().activeProjectId)!;
check(!failed, 'invalid source does not apply');
check(JSON.stringify(afterFailure.graphs) === JSON.stringify(beforeProject.graphs), 'invalid source leaves every graph untouched');
check(store().sourceIssues.some((i) => i.severity === 'error'), 'invalid source surfaces a line/column error');
check(store().past.length === beforePast, 'invalid source adds no undo step');

store().setSourceDraft('def main() -> None:\n    print("hello")\n');
const applied = store().applySource();
const afterApply = store().projects.find((p) => p.id === store().activeProjectId)!;
check(applied, 'valid source applies');
check(afterApply.graphs !== undefined && afterApply.graphs.length === 1, 'valid source rebuilds the graph documents');
check(store().past.length === beforePast + 1, 'valid source apply is one undo step');

store().undo();
const afterUndo = store().projects.find((p) => p.id === store().activeProjectId)!;
check(JSON.stringify(afterUndo.graphs) === JSON.stringify(beforeProject.graphs), 'undo restores the pre-apply graph');

/* ------------------------------------------------------------------ */
/*  Layout survives a source apply                                    */
/* ------------------------------------------------------------------ */

console.log('\nLayout survives a source apply');
const layoutSource =
  'def announce(message: str) -> None:\n    print(message)\n\ndef main() -> None:\n    announce("hi")\n    print("after")\n';
const layoutImport = importSource(layoutSource, 'python');
if (!layoutImport.graphs) {
  check(false, 'layout fixture imports');
} else {
  store().importProject({
    id: 'layout_preserve',
    name: 'Layout',
    schemaVersion: 1,
    targetLanguage: 'python',
    graphs: layoutImport.graphs,
    activeGraphId: layoutImport.graphs[0].id,
    createdAt: 0,
    updatedAt: 0,
  });
  const currentProject = () => store().projects.find((p) => p.id === store().activeProjectId)!;
  const moved = currentProject().graphs.find((g) => g.kind === 'main')!.nodes[0];
  store().applyNodeChanges([{ type: 'position', id: moved.id, position: { x: 999, y: 777 } }] as never);
  store().enterSourceMode();
  store().applySource();
  const preserved = currentProject()
    .graphs.find((g) => g.kind === 'main')!
    .nodes.find((n) => n.id === moved.id);
  check(
    preserved?.position.x === 999 && preserved?.position.y === 777,
    'a source apply keeps the arrangement the user made'
  );
  store().relayoutProject();
  const laidOut = currentProject()
    .graphs.find((g) => g.kind === 'main')!
    .nodes.find((n) => n.id === moved.id);
  check(Boolean(laidOut) && laidOut!.position.x !== 999, 'Re-layout restores the importer arrangement');
  const layoutPast = store().past.length;
  check(layoutPast > 0, 'Re-layout is undoable');
  store().undo();
}

/* ------------------------------------------------------------------ */
/*  Function signature and call rewiring                              */
/* ------------------------------------------------------------------ */

console.log('\nFunction signature and call rewiring');

function activeProject(): Project {
  return store().projects.find((p) => p.id === store().activeProjectId)!;
}

function loadProject(source: string, name: string): Project {
  const parsed = importSource(source, 'python');
  if (!parsed.graphs) {
    throw new Error(`fixture did not import: ${parsed.issues.map((i) => i.message).join('; ')}`);
  }
  const project: Project = {
    id: `verify_${name}`,
    name,
    targetLanguage: 'python',
    graphs: parsed.graphs,
    activeGraphId: parsed.graphs[0].id,
    createdAt: 0,
    updatedAt: 0,
  };
  store().importProject(project);
  return activeProject();
}

const paramsProject = loadProject(
  `def add(a: int, b: int) -> int:\n    return a + b\n\ndef main() -> None:\n    total: int = add(2, 3)\n    print(total)\n`,
  'params'
);
let addGraph = paramsProject.graphs.find((g) => g.name === 'add')!;
let addEntry = addGraph.nodes.find((n) => n.type === 'functionEntry')!;
let addCall = paramsProject.graphs.find((g) => g.kind === 'main')!.nodes.find((n) => n.type === 'call')!;
const firstParam = addGraph.params[0];
const secondParam = addGraph.params[1];
check(
  addGraph.edges.some((e) => e.source === addEntry.id && e.sourceHandle === `p:${secondParam.id}`),
  'fixture has a wire from the second parameter entry pin'
);
store().updateFunction(addGraph.id, {
  name: 'add',
  returnType: 'int',
  params: [{ id: firstParam.id, name: firstParam.name, type: firstParam.type }],
});
addGraph = activeProject().graphs.find((g) => g.name === 'add')!;
addEntry = addGraph.nodes.find((n) => n.type === 'functionEntry')!;
addCall = activeProject().graphs.find((g) => g.kind === 'main')!.nodes.find((n) => n.type === 'call')!;
check(
  !addGraph.edges.some((e) => e.source === addEntry.id && e.sourceHandle === `p:${secondParam.id}`),
  'removing a parameter removes its entry-pin wire'
);
check(
  !activeProject().graphs.some((g) => g.edges.some((e) => e.target === addCall.id && e.targetHandle === `p:${secondParam.id}`)),
  'removing a parameter removes caller wires to the missing pin'
);

// Change the call target to a void function: the old value-output wire must go.
const voidFunctionOk = store().addFunction({ name: 'announce', returnType: 'void', params: [] });
check(voidFunctionOk, 'created a void function for call-target testing');
const announceGraph = activeProject().graphs.find((g) => g.name === 'announce')!;
const paramsMain = activeProject().graphs.find((g) => g.kind === 'main')!;
store().setActiveGraph(paramsMain.id);
store().updateNodeParams(addCall.id, { functionId: announceGraph.id });
const retargeted = activeProject().graphs.find((g) => g.kind === 'main')!.nodes.find((n) => n.id === addCall.id)!;
check(retargeted.type === 'call', 'call target changed');
check(
  !activeProject().graphs.some((g) =>
    g.edges.some((e) => e.source === addCall.id && e.data?.kind === 'data')
  ),
  'value-to-void target change removes the stale data output wire'
);
check(
  compileProject(activeProject(), 'python').diagnostics.some(
    (d) => d.nodeId === addCall.id && d.severity === 'warning'
  ),
  'a call left off the exec chain is reported instead of silently omitted'
);

// Change the function's return type: callers must lose their value wires.
const returnProject = loadProject(
  `def add(a: int, b: int) -> int:\n    return a + b\n\ndef main() -> None:\n    total: int = add(2, 3)\n    print(total)\n`,
  'return-type'
);
const returnAdd = returnProject.graphs.find((g) => g.name === 'add')!;
const returnMain = returnProject.graphs.find((g) => g.kind === 'main')!;
const returnCall = returnMain.nodes.find((n) => n.type === 'call')!;
check(
  returnMain.edges.some((e) => e.source === returnCall.id && e.data?.kind === 'data'),
  'fixture has a value output wire'
);
store().updateFunction(returnAdd.id, {
  name: 'add',
  returnType: 'void',
  params: returnAdd.params.map((p) => ({ id: p.id, name: p.name, type: p.type })),
});
const afterReturnChange = activeProject().graphs.find((g) => g.kind === 'main')!;
check(
  !afterReturnChange.edges.some((e) => e.source === returnCall.id && e.data?.kind === 'data'),
  'value-to-void return change removes caller value wires'
);
const changedAdd = activeProject().graphs.find((g) => g.id === returnAdd.id)!;
const changedReturnNode = changedAdd.nodes.find((n) => n.type === 'return')!;
check(
  !changedAdd.edges.some((e) => e.target === changedReturnNode.id && e.targetHandle === 'value'),
  'value-to-void return change removes the Return value wire'
);
check(
  activeProject().graphs.some((g) => g.kind === 'function' && g.name === 'add' && g.returnType === 'void'),
  'return type updated'
);

// A void-to-value return change must remove exec wires and bridge the chain.
const bridgeProject = loadProject(
  `def announce(message: str) -> None:\n    print(message)\n\ndef main() -> None:\n    announce("hi")\n    print("after")\n`,
  'bridge'
);
const bridgeAnnounce = bridgeProject.graphs.find((g) => g.name === 'announce')!;
const bridgeMain = bridgeProject.graphs.find((g) => g.kind === 'main')!;
const bridgeCall = bridgeMain.nodes.find((n) => n.type === 'call')!;
const bridgeEntry = bridgeMain.nodes.find((n) => n.type === 'onStart')!;
const followingExec = bridgeMain.edges.find(
  (e) => e.source === bridgeCall.id && e.sourceHandle === 'out' && e.data?.kind === 'exec'
);
check(Boolean(followingExec), 'fixture has an exec successor for the void call');
store().updateFunction(bridgeAnnounce.id, {
  name: 'announce',
  returnType: 'int',
  params: bridgeAnnounce.params.map((p) => ({ id: p.id, name: p.name, type: p.type })),
});
const bridgeAfter = activeProject().graphs.find((g) => g.kind === 'main')!;
check(
  !bridgeAfter.edges.some((e) => e.source === bridgeCall.id && e.data?.kind === 'exec'),
  'void-to-value return change removes the old exec output wire'
);
check(
  bridgeAfter.edges.some(
    (e) =>
      e.source === bridgeEntry.id &&
      e.target === followingExec!.target &&
      e.data?.kind === 'exec'
  ),
  'void-to-value return change bridges the execution chain'
);

/* ------------------------------------------------------------------ */
/*  Deletion keeps the execution chain                                 */
/* ------------------------------------------------------------------ */

console.log('\nDeletion keeps the execution chain');
const deleteFunctionProject = loadProject(
  `def announce(message: str) -> None:\n    print(message)\n\ndef main() -> None:\n    announce("hi")\n    print("after")\n`,
  'delete-function'
);
const deleteFunctionGraph = deleteFunctionProject.graphs.find((g) => g.name === 'announce')!;
const deleteFunctionMain = deleteFunctionProject.graphs.find((g) => g.kind === 'main')!;
const deleteFunctionEntry = deleteFunctionMain.nodes.find((n) => n.type === 'onStart')!;
const deleteFunctionCall = deleteFunctionMain.nodes.find((n) => n.type === 'call')!;
const afterCall = deleteFunctionMain.edges.find(
  (e) => e.source === deleteFunctionCall.id && e.sourceHandle === 'out' && e.data?.kind === 'exec'
)!.target;
store().deleteFunction(deleteFunctionGraph.id);
const afterDeleteMain = activeProject().graphs.find((g) => g.kind === 'main')!;
check(
  afterDeleteMain.edges.some(
    (e) => e.source === deleteFunctionEntry.id && e.target === afterCall && e.data?.kind === 'exec'
  ),
  'deleting a void function bridges its caller execution chain'
);
const afterDeleteCode = compileProject(activeProject(), 'python').code;
check(afterDeleteCode.includes('print("after")'), 'code after deleting a function still runs the following statement');
check(!/def main\(\) -> None:\s*\n\s*pass/.test(afterDeleteCode), 'main does not collapse to pass after function deletion');

const deleteVariableProject = loadProject(
  `def main() -> None:\n    message: str = "hi"\n    print("after")\n`,
  'delete-variable'
);
const deleteVariableMain = deleteVariableProject.graphs.find((g) => g.kind === 'main')!;
const deleteVariableEntry = deleteVariableMain.nodes.find((n) => n.type === 'onStart')!;
const deleteVariableSet = deleteVariableMain.nodes.find((n) => n.type === 'setVar')!;
const deleteVariablePrint = deleteVariableMain.edges.find(
  (e) => e.source === deleteVariableSet.id && e.sourceHandle === 'out' && e.data?.kind === 'exec'
)!.target;
const deleteVariableRef = deleteVariableMain.variables[0];
store().deleteVariable(deleteVariableRef.id);
const afterDeleteVariable = activeProject().graphs.find((g) => g.kind === 'main')!;
check(
  afterDeleteVariable.edges.some(
    (e) => e.source === deleteVariableEntry.id && e.target === deleteVariablePrint && e.data?.kind === 'exec'
  ),
  'deleting a variable bridges the Set node out of the execution chain'
);
const afterDeleteVariableCode = compileProject(activeProject(), 'python').code;
check(
  afterDeleteVariableCode.includes('print("after")'),
  'code after deleting a variable still runs the following statement'
);
check(
  !/def main\(\) -> None:\s*\n\s*pass/.test(afterDeleteVariableCode),
  'main does not collapse to pass after variable deletion'
);

/* ------------------------------------------------------------------ */
/*  Variable type changes prune incompatible wires                    */
/* ------------------------------------------------------------------ */

console.log('\nVariable type changes');
const variableProject = loadProject(
  `def main() -> None:\n    message: str = "hi"\n    print(len(message))\n`,
  'variable-type'
);
const variableGraph = variableProject.graphs.find((g) => g.kind === 'main')!;
const variableRef = variableGraph.variables.find((v) => v.name === 'message')!;
const getVarNode = variableGraph.nodes.find((n) => n.type === 'getVar')!;
check(
  variableGraph.edges.some((e) => e.source === getVarNode.id && e.data?.kind === 'data'),
  'fixture has a data wire from Get Variable'
);
store().updateVariable(variableRef.id, { type: 'int' });
const afterVariable = activeProject().graphs.find((g) => g.kind === 'main')!;
check(
  !afterVariable.edges.some((e) => e.source === getVarNode.id),
  'changing a variable type removes incompatible data wires'
);

/* ------------------------------------------------------------------ */
/*  Invalid project files                                             */
/* ------------------------------------------------------------------ */

console.log('\nInvalid project files');
const projectsBeforeInvalid = store().projects.length;
const malformed = deepClone(activeProject()) as unknown as Record<string, unknown>;
const malformedGraphs = malformed.graphs as Array<Record<string, unknown>>;
malformedGraphs[0].nodes = [null];
store().importProject(malformed as unknown as Project);
check(store().projects.length === projectsBeforeInvalid, 'a project with a null node is rejected');
check(
  store().toasts.some((t) => t.message === 'That file is not a Schematic project.'),
  'an invalid project import reports an error'
);
const prototypeLanguage = deepClone(activeProject()) as unknown as Record<string, unknown>;
prototypeLanguage.targetLanguage = 'toString';
store().importProject(prototypeLanguage as unknown as Project);
check(
  store().projects.length === projectsBeforeInvalid,
  'a target language from Object.prototype is rejected'
);

/* ------------------------------------------------------------------ */
/*  Dirty Source guard                                                */
/* ------------------------------------------------------------------ */

console.log('\nDirty Source guard');
const dirtyProject = activeProject();
const otherProject = store().projects.find((p) => p.id !== dirtyProject.id)!;
store().enterSourceMode();
store().setSourceDraft('def main() -> None:\n    print("dirty")\n');
const dirtyPast = store().past.length;
store().openProject(otherProject.id);
check(Boolean(store().prompt), 'switching projects while Source is dirty opens a prompt');
check(store().activeProjectId === dirtyProject.id, 'dirty Source switch is blocked until confirmed');
check(store().past.length === dirtyPast, 'guarded project switch adds no history');
const discard = store().prompt!.buttons.find((b) => b.label === 'Discard & Continue')!;
discard.action();
check(store().activeProjectId === otherProject.id, 'confirmed discard completes the project switch');
check(store().mode === 'graph', 'confirmed discard returns to Graph mode');

/* ------------------------------------------------------------------ */
/*  Source draft persistence                                          */
/* ------------------------------------------------------------------ */

console.log('\nSource draft persistence');
store().enterSourceMode();
store().setSourceDraft('def main() -> None:\n    print("draft survives")\n');
store().flushPersist();
const persistedDraft = JSON.parse(localStorage.getItem('schematic.db.v1')!) as {
  sourceDraft?: string;
  sourceProjectId?: string;
};
check(
  persistedDraft.sourceDraft === 'def main() -> None:\n    print("draft survives")\n',
  'an unapplied Source draft is written to local storage'
);
check(
  persistedDraft.sourceProjectId === store().activeProjectId,
  'the saved draft is tied to its project'
);
store().revertSource();
store().flushPersist();
const afterRevertDraft = JSON.parse(localStorage.getItem('schematic.db.v1')!) as { sourceDraft?: string };
check(afterRevertDraft.sourceDraft === undefined, 'reverting clears the persisted draft');
store().setSourceDraft('');
store().flushPersist();
const emptyDraft = JSON.parse(localStorage.getItem('schematic.db.v1')!) as { sourceDraft?: string };
check(emptyDraft.sourceDraft === '', 'an empty unchecked draft is persisted rather than discarded');

/* ------------------------------------------------------------------ */
/*  Persistence: files, recents and the recovery journal              */
/* ------------------------------------------------------------------ */

console.log('\nPersistence: files, recents and recovery');
check(store().fileStoreKind === 'local', 'the harness runs on the local project store');
check(
  !store().canOpenFiles && !store().canSaveFiles,
  'a local-only build reports no file access instead of faking a picker'
);
// Leave Source mode so the file-open guard below is not answering a prompt.
useAppStore.setState({ mode: 'graph', sourceDraft: '', sourceBase: '', sourceIssues: [], prompt: null });
const fileProject = store().projects[0];
const beforeRecents = store().recentFiles.length;
const projectCount = store().projects.length;
check(
  store().openProjectText(serializeProject(fileProject), 'welcome.schematic.json'),
  'a saved project file opens again'
);
check(store().recentFiles.length === beforeRecents + 1, 'opening a file records it in recents');
check(store().recentFiles[0]?.path === 'welcome.schematic.json', 'the recent entry keeps the file name');
check(store().filePath === 'welcome.schematic.json', 'the active project remembers where it came from');
check(store().projects.length === projectCount, 'reopening a saved file updates that project in place');
check(
  store().projects.filter((p) => p.id === fileProject.id).length === 1,
  'the reopened project keeps its identity'
);
check(!store().openProjectText('{ this is not json', null), 'a corrupt project file is rejected');
check(store().projects.length === projectCount, 'a rejected file leaves the projects alone');
store().flushPersist();
const rawDb = localStorage.getItem(DB_KEY);
const parsedDb = rawDb ? (JSON.parse(rawDb) as { recents?: unknown[]; filePath?: unknown }) : {};
check(
  Array.isArray(parsedDb.recents) && parsedDb.recents.length === store().recentFiles.length,
  'recents are written to the local database'
);
check(parsedDb.filePath === 'welcome.schematic.json', 'the current file is written to the local database');
check(localStorage.getItem(DB_JOURNAL_KEY) === null, 'a completed write leaves no journal behind');

/* ------------------------------------------------------------------ */
/*  Keyboard editing and preferences                                  */
/* ------------------------------------------------------------------ */

console.log('\nKeyboard editing and preferences');
useAppStore.setState({ mode: 'graph', sourceDraft: '', sourceBase: '', sourceIssues: [], prompt: null });
const editProject = store().projects.find((p) => p.id === store().activeProjectId)!;
const editGraph =
  editProject.graphs.find((g) => g.id === editProject.activeGraphId) ?? editProject.graphs[0];
const copyTarget = editGraph.nodes.find((n) => n.type === 'print' || n.type === 'literal');
if (!copyTarget) {
  check(false, 'the active graph has a node to copy');
} else {
  store().applyNodeChanges([{ type: 'select', id: copyTarget.id, selected: true }]);
  check(store().copySelection() === 1, 'copying a selected node fills the clipboard');
  check(store().clipboardCount === 1, 'the clipboard count is visible to the UI');
  const beforePaste = editGraph.nodes.length;
  check(store().pasteClipboard() === 1, 'pasting adds the copied node');
  const afterPaste = store().projects.find((p) => p.id === store().activeProjectId)!;
  const pastedGraph = afterPaste.graphs.find((g) => g.id === afterPaste.activeGraphId)!;
  check(pastedGraph.nodes.length === beforePaste + 1, 'the pasted node lands in the active graph');
  check(
    pastedGraph.edges.length === editGraph.edges.length,
    'a node copied without wires pastes without wires'
  );
  store().undo();
  const afterUndo = store().projects.find((p) => p.id === store().activeProjectId)!;
  const undoneGraph = afterUndo.graphs.find((g) => g.id === afterUndo.activeGraphId)!;
  check(undoneGraph.nodes.length === beforePaste, 'pasting is exactly one undo step');
}
const beforeSnap = store().snapToGrid;
store().toggleSnapToGrid();
check(store().snapToGrid === !beforeSnap, 'snap to grid toggles');
const beforeMinimap = store().showMinimap;
store().toggleMinimap();
check(store().showMinimap === !beforeMinimap, 'the minimap toggles');
const beforeFind = store().findNonce;
store().requestFind();
store().requestNodeSearch();
check(store().findNonce === beforeFind + 1, 'the find shortcut opens a find request');
check(store().searchNonce > 0, 'the search shortcut opens a search request');
store().flushPersist();
const prefDb = JSON.parse(localStorage.getItem(DB_KEY) ?? '{}') as {
  preferences?: { snapToGrid?: boolean; showMinimap?: boolean };
};
check(prefDb.preferences?.snapToGrid === store().snapToGrid, 'snap to grid is persisted');
check(prefDb.preferences?.showMinimap === store().showMinimap, 'the minimap preference is persisted');

/* ------------------------------------------------------------------ */
/*  Settings and feature packs                                        */
/* ------------------------------------------------------------------ */

console.log('\nSettings and feature packs');
store().toggleNodePack('lists');
check(store().disabledPacks.includes('lists'), 'a node pack can be disabled');
check(
  !paletteGroups(store().disabledPacks).some((group) => group.category === 'Lists'),
  'a disabled pack leaves the palette'
);
check(store().addNode('listPush', { x: 0, y: 0 }) === null, 'a disabled pack cannot add a node');
store().toggleNodePack('lists');
check(!store().disabledPacks.includes('lists'), 'a node pack can be re-enabled');
const settingsProject = store().projects.find((p) => p.id === store().activeProjectId)!;
const hiddenLanguage = (LANGUAGE_IDS as LanguageId[]).find((id) => id !== settingsProject.targetLanguage)!;
store().toggleLanguage(hiddenLanguage);
check(store().disabledLanguages.includes(hiddenLanguage), 'a target can be hidden from the picker');
store().toggleLanguage(hiddenLanguage);
check(!store().disabledLanguages.includes(hiddenLanguage), 'a hidden target can be restored');
store().toggleLanguage(settingsProject.targetLanguage);
check(
  !store().disabledLanguages.includes(settingsProject.targetLanguage),
  'the project target cannot be hidden'
);
store().flushPersist();
const settingsDb = JSON.parse(localStorage.getItem(DB_KEY) ?? '{}') as {
  preferences?: { disabledPacks?: string[]; disabledLanguages?: string[] };
};
check(Array.isArray(settingsDb.preferences?.disabledPacks), 'pack settings are persisted');
check(Array.isArray(settingsDb.preferences?.disabledLanguages), 'language settings are persisted');

/* ------------------------------------------------------------------ */
/*  Addon SDK                                                         */
/* ------------------------------------------------------------------ */

console.log('\nAddon SDK v1');
const addons = installedAddons();
check(
  addons.map((addon) => addon.manifest.id).sort().join(',') === 'ember-theme,lisp-lite',
  'reference addons load through the v1 loader'
);
check(addons.every((addon) => addon.manifest.apiVersion === 1), 'every installed addon declares apiVersion 1');
check(isKnownLanguage('lisp-lite'), 'an addon language joins the registry');
check(languageInfo('lisp-lite').label === 'Lisp Lite', 'an addon language provides picker info');
check(!isImportableLanguage('lisp-lite'), 'a v1 addon target is emit-only');
check(addonTheme('ember')?.colors['--accent'] === '#f2704a', 'a theme addon provides CSS variables');

const addonProject = { ...settingsProject, targetLanguage: 'lisp-lite' };
const addonOutput = compileProject(addonProject, 'lisp-lite');
check(
  addonOutput.diagnostics.every((diagnostic) => diagnostic.severity !== 'error'),
  'a project targeting an addon compiles'
);
check(addonOutput.code.includes('(defn main ()'), 'the addon emitter prints the program');
const directiveProject = {
  ...addonProject,
  directives: { ...(addonProject.directives ?? {}), 'lisp-lite': ['(load "prelude")'] },
};
check(
  compileProject(directiveProject, 'lisp-lite').code.startsWith(';; (load "prelude")'),
  'addon targets emit their own header directives'
);

const originalTarget = settingsProject.targetLanguage;
store().setLanguage('lisp-lite');
store().enterSourceMode();
store().setSourceDraft('(defn main () (print "edited"))');
const graphsBeforeApply = JSON.stringify(store().projects.find((p) => p.id === store().activeProjectId)?.graphs);
check(store().applySource() === false, 'source apply is refused for an emit-only addon target');
check(
  JSON.stringify(store().projects.find((p) => p.id === store().activeProjectId)?.graphs) === graphsBeforeApply,
  'a refused addon apply does not touch the graphs'
);
store().toggleAddon('lisp-lite');
check(
  !store().disabledAddons.includes('lisp-lite'),
  'the addon providing the active target cannot be disabled'
);
store().setLanguage(originalTarget);
store().requestMode('graph');
store().toggleAddon('lisp-lite');
check(store().disabledAddons.includes('lisp-lite'), 'an addon can be disabled');
check(
  !availableLanguageInfos(store().disabledLanguages, store().disabledAddons).some((info) => info.id === 'lisp-lite'),
  'a disabled addon leaves the language picker'
);
store().toggleAddon('lisp-lite');
check(
  availableLanguageInfos(store().disabledLanguages, store().disabledAddons).some((info) => info.id === 'lisp-lite'),
  'a re-enabled addon returns to the picker'
);
store().setTheme('ember');
check(store().themeId === 'ember', 'a theme addon can be selected');
store().toggleAddon('ember-theme');
check(store().themeId === null, 'disabling the theme addon restores the default palette');
store().toggleAddon('ember-theme');
store().setTheme(null);
store().flushPersist();
const addonDb = JSON.parse(localStorage.getItem(DB_KEY) ?? '{}') as {
  preferences?: { disabledAddons?: string[]; themeId?: string | null };
};
check(Array.isArray(addonDb.preferences?.disabledAddons), 'addon state is persisted');
check(addonDb.preferences?.themeId === null, 'theme selection is persisted');

/* ------------------------------------------------------------------ */
/*  Committed sample projects                                         */
/* ------------------------------------------------------------------ */

console.log('\nSample projects');
const sampleDir = join(import.meta.dir, '..', 'samples');
const sampleFiles = readdirSync(sampleDir).filter((name) => name.endsWith('.schematic.json')).sort();
check(sampleFiles.length === 3, `three samples are committed (${sampleFiles.length})`);
for (const file of sampleFiles) {
  const text = readFileSync(join(sampleDir, file), 'utf8');
  const parsed = JSON.parse(text) as Project;
  check(serializeProject(parsed) === text, `${file}: stored in canonical form`);
  check(store().openProjectText(text, join(sampleDir, file)), `${file}: opens through project validation`);
  const sample = activeProject();
  const compiles = (LANGUAGE_IDS as LanguageId[]).every(
    (id) => compileProject({ ...sample, targetLanguage: id }, id).diagnostics.every((d) => d.severity !== 'error')
  );
  check(compiles, `${file}: compiles for all eight built-in targets`);
}

/* ------------------------------------------------------------------ */
/*  Seed project                                                      */
/* ------------------------------------------------------------------ */

console.log('\nSeed project');
const seed = store().projects[0];
for (const lang of LANGUAGE_IDS as LanguageId[]) {
  const out = compileProject({ ...seed, targetLanguage: lang }, lang);
  check(
    out.diagnostics.every((d) => d.severity !== 'error'),
    `${lang}: seed project compiles`
  );
}

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
