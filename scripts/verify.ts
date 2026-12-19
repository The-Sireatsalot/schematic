/* End-to-end verification for Schematic.
 * Run with: bun scripts/verify.ts
 *
 * 1. Every language round-trips its generated source byte-for-byte.
 * 2. Unsupported source is rejected without touching the active graph.
 * 3. A successful source apply is exactly one undo step.
 */
import { compileProject } from '../src/compiler/compileGraph';
import { runProgram } from '../src/compiler/interpreter';
import { importSource, layoutNodeSize } from '../src/compiler/importProgram';
import { EXAMPLES } from '../src/examples';
import { layoutGraph } from '../src/layout';
import { LANGUAGE_IDS } from '../src/types';
import type { LanguageId, Project } from '../src/types';
import { deepClone } from '../src/util';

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
    ratio = math.floor(ratio)
    ratio = math.ceil(ratio)
    ratio = math.round(ratio)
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
    total = total // 2
    print(total)
    print("total: " + total)
    for k in range(0, 6, 2):
        print(k)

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
/*  Lists                                                             */
/* ------------------------------------------------------------------ */

console.log('\nRound-trip: list fixture');
const listSource = `def main() -> None:
    numbers: list[int] = []
    numbers = []
    numbers.append(4)
    numbers.append(7)
    numbers.append(2)
    total: int = 0
    for n in numbers:
        total = total + n
    print(total)
    print(len(numbers))
    numbers[0] = 10
    print(numbers[0])
`;
const listParsed = importSource(listSource, 'python');
if (!listParsed.graphs) {
  failures++;
  console.log('  FAIL list fixture imports');
  for (const issue of listParsed.issues) console.log(`       ${issue.line}:${issue.column} ${issue.message}`);
} else {
  const listNodes = listParsed.graphs.flatMap((g) => g.nodes.map((n) => n.type));
  check(listNodes.includes('listPush'), 'list fixture: append becomes List Push nodes');
  check(listNodes.includes('listGet'), 'list fixture: index read becomes a List Get node');
  check(listNodes.includes('listSet'), 'list fixture: index write becomes a List Set node');
  check(listNodes.includes('listLength'), 'list fixture: length becomes a List Length node');
  check(listNodes.includes('forEach'), 'list fixture: for-each becomes a For Each node');
  const listProject: Project = {
    id: 'verify_list',
    name: 'List verification',
    targetLanguage: 'python',
    graphs: listParsed.graphs,
    activeGraphId: listParsed.graphs[0].id,
    createdAt: 0,
    updatedAt: 0,
  };
  for (const lang of LANGUAGE_IDS as LanguageId[]) {
    const before = compileProject(listProject, lang);
    const errors = before.diagnostics.filter((d) => d.severity === 'error');
    check(errors.length === 0, `${lang}: list fixture compiles`);
    if (errors.length) {
      for (const d of errors) console.log(`       ${d.message}`);
      continue;
    }
    const imported = importSource(before.code, lang);
    if (!imported.graphs) {
      check(false, `${lang}: generated list source re-imports`);
      for (const issue of imported.issues) console.log(`       ${issue.line}:${issue.column} ${issue.message}`);
      continue;
    }
    const after = compileProject(
      { ...listProject, graphs: imported.graphs, activeGraphId: imported.graphs[0].id },
      lang
    );
    check(after.code === before.code, `${lang}: list round-trip is byte-identical`);
    check(
      after.diagnostics.every((d) => d.severity !== 'error'),
      `${lang}: re-imported list graph compiles`
    );
  }
  const listRun = runProgram(listParsed.program!);
  check(!listRun.error, 'list fixture: interpreter reports no error');
  check(
    JSON.stringify(listRun.lines) === JSON.stringify(['13', '3', '10']),
    'list fixture: interpreter prints the sum, length and replaced item'
  );
}

console.log('\nRound-trip: every list element type');
const listTypesSource = `def main() -> None:
    values: list[float] = []
    values.append(1.5)
    values.append(2.5)
    x: float = 2.5
    values.append(x)
    print(len(values))
    print(values[0])
    values[1] = 4.5
    print(values[1])
    names: list[str] = []
    names.append("Ada")
    names.append("Linus")
    for name in names:
        print(len(name))
    print(names[0])
    flags: list[bool] = []
    flags.append(True)
    print(flags[0])
`;
const listTypesParsed = importSource(listTypesSource, 'python');
if (!listTypesParsed.graphs) {
  failures++;
  console.log('  FAIL list type fixture imports');
  for (const issue of listTypesParsed.issues) console.log(`       ${issue.line}:${issue.column} ${issue.message}`);
} else {
  const typesProject: Project = {
    id: 'verify_list_types',
    name: 'List type verification',
    targetLanguage: 'python',
    graphs: listTypesParsed.graphs,
    activeGraphId: listTypesParsed.graphs[0].id,
    createdAt: 0,
    updatedAt: 0,
  };
  for (const lang of LANGUAGE_IDS as LanguageId[]) {
    const before = compileProject(typesProject, lang);
    const errors = before.diagnostics.filter((d) => d.severity === 'error');
    check(errors.length === 0, `${lang}: float, text and bool lists compile`);
    if (errors.length) {
      for (const d of errors) console.log(`       ${d.message}`);
      continue;
    }
    const imported = importSource(before.code, lang);
    if (!imported.graphs) {
      check(false, `${lang}: float, text and bool lists re-import`);
      for (const issue of imported.issues) console.log(`       ${issue.line}:${issue.column} ${issue.message}`);
      continue;
    }
    const after = compileProject(
      { ...typesProject, graphs: imported.graphs, activeGraphId: imported.graphs[0].id },
      lang
    );
    check(after.code === before.code, `${lang}: all list types round-trip byte-identical`);
    check(
      after.diagnostics.every((d) => d.severity !== 'error'),
      `${lang}: re-imported list types compile`
    );
  }
  const typesRun = runProgram(listTypesParsed.program!);
  check(
    JSON.stringify(typesRun.lines) === JSON.stringify(['3', '1.5', '4.5', '3', '5', 'Ada', 'true']),
    'all list types: interpreter prints the right values'
  );
}

console.log('\nUnsafe list programs are rejected');
const unsafeListSources: Array<[string, string]> = [
  [
    'mutate a list while iterating it',
    `def main() -> None:\n    xs: list[int] = []\n    xs.append(1)\n    for x in xs:\n        xs.append(x)\n`,
  ],
  [
    'copy a whole list',
    `def main() -> None:\n    a: list[int] = []\n    b: list[int] = []\n    b = a\n    print(len(b))\n`,
  ],
  [
    'return a list',
    `def make() -> list[int]:\n    xs: list[int] = []\n    return xs\n\ndef main() -> None:\n    print(len(make()))\n`,
  ],
  [
    'pass a list to a function',
    `def count(xs: list[int]) -> int:\n    return len(xs)\n\ndef main() -> None:\n    print(1)\n`,
  ],
];
for (const [label, source] of unsafeListSources) {
  const result = importSource(source, 'python');
  check(
    result.graphs === null && result.issues.some((i) => i.severity === 'error'),
    `${label}: rejected with a clear error`
  );
}

/* ------------------------------------------------------------------ */
/*  Unsupported source per language                                   */
/* ------------------------------------------------------------------ */

console.log('\nUnsupported source is rejected');
const unsupported: Array<[LanguageId, string]> = [
  ['python', 'def main() -> None:\n    while True:\n        break\n'],
  ['javascript', 'function main() {\n  switch (1) { case 1: break; }\n}\n'],
  ['typescript', 'function main(): void {\n  switch (1) { case 1: break; }\n}\n'],
  ['csharp', 'using System;\nclass Program {\n  static void Main() {\n    switch (1) { case 1: break; }\n  }\n}\n'],
  ['java', 'public class Main {\n  public static void main(String[] args) {\n    switch (1) { case 1: break; }\n  }\n}\n'],
  ['cpp', '#include <iostream>\nint main() {\n  switch (1) { case 1: break; }\n  return 0;\n}\n'],
  ['go', 'package main\n\nfunc main() {\n  switch 1 { case 1: }\n}\n'],
  ['rust', 'fn main() {\n    match 1 { 1 => {}, _ => {} }\n}\n'],
  ['arduino', '#include <Arduino.h>\nvoid setup() {\n  while (true) { break; }\n}\nvoid loop() {}\n'],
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
  'arduino',
  'Arduino sketch with serial output and loop',
  `#include <Arduino.h>\nString greet(String name) { return String("Hi, ") + String(name); }\nvoid setup() {\n  Serial.begin(9600);\n  Serial.println(greet("Buffy"));\n}\nvoid loop() {}\n`,
  ['#include <Arduino.h>', 'Serial.begin(115200)', 'Serial.println(greet("Buffy"))', 'void setup()', 'void loop()']
);
checkOrdinary(
  'rust',
  'Rust imports and tail-expression return',
  `use std::fmt;\nfn add(a: i32, b: i32) -> i32 { a + b }\nfn main() {\n  let message = "Hello";\n  println!("{}", message);\n  println!("{}", add(2, 3));\n}\n`,
  ['fn add(a: i32, b: i32) -> i32', 'println!("{}", add(2, 3))']
);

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

store().setSourceDraft('def main() -> None:\n    while True:\n        break\n');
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

/* ------------------------------------------------------------------ */
/*  Examples                                                          */
/* ------------------------------------------------------------------ */

console.log('\nExamples');
for (const example of EXAMPLES) {
  const parsed = importSource(example.source, 'python');
  check(Boolean(parsed.graphs), `${example.name}: source imports`);
  if (!parsed.graphs) {
    for (const issue of parsed.issues) console.log(`       ${issue.line}:${issue.column} ${issue.message}`);
    continue;
  }
  const base: Project = {
    id: `example_${example.id}`,
    name: example.name,
    targetLanguage: 'python',
    graphs: parsed.graphs,
    activeGraphId: parsed.graphs[0].id,
    createdAt: 0,
    updatedAt: 0,
  };
  for (const lang of LANGUAGE_IDS as LanguageId[]) {
    const before = compileProject(base, lang);
    const errors = before.diagnostics.filter((d) => d.severity === 'error');
    check(errors.length === 0, `${example.name} ${lang}: compiles`);
    if (errors.length) {
      for (const diagnostic of errors) console.log(`       ${diagnostic.message}`);
      continue;
    }
    const again = importSource(before.code, lang);
    if (!again.graphs) {
      check(false, `${example.name} ${lang}: generated source re-imports`);
      for (const issue of again.issues) console.log(`       ${issue.line}:${issue.column} ${issue.message}`);
      continue;
    }
    const after = compileProject(
      { ...base, graphs: again.graphs, activeGraphId: again.graphs[0].id },
      lang
    );
    check(after.code === before.code, `${example.name} ${lang}: round-trip is byte-identical`);
  }
}

/* ------------------------------------------------------------------ */
/*  Tidy layout                                                       */
/* ------------------------------------------------------------------ */

console.log('\nTidy layout');
for (const example of EXAMPLES) {
  const parsed = importSource(example.source, 'python');
  if (!parsed.graphs) continue;
  for (const graph of parsed.graphs) {
    const positions = layoutGraph(graph, parsed.graphs);
    check(positions.size === graph.nodes.length, `${example.name} / ${graph.name}: every node has a position`);
    const boxes = graph.nodes.map((node) => {
      const position = positions.get(node.id)!;
      const size = layoutNodeSize(node, graph, parsed.graphs);
      return { id: node.id, x: position.x, y: position.y, ...size };
    });
    let overlaps = 0;
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) overlaps += 1;
      }
    }
    check(overlaps === 0, `${example.name} / ${graph.name}: no overlapping nodes`);
  }
}

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`);
process.exit(failures === 0 ? 0 : 1);
