/* 500-node performance budget.
 *
 * Generates a graph with more than 500 nodes by importing a long but ordinary
 * program, then measures the work the editor does on every edit: import,
 * compile for all eight targets, canonical serialisation and a re-import of the
 * emitted source. Budgets are absolute milliseconds; a regression fails the gate.
 *
 * Run with: bun scripts/perf.ts
 */
import { compileProject } from '../src/compiler/compileGraph';
import { importSource } from '../src/compiler/importProgram';
import { serializeProject } from '../src/projectFile';
import { blankProject } from '../src/seed';
import { LANGUAGE_IDS, type LanguageId, type Project } from '../src/types';

/**
 * Many small functions keep every execution chain well under the compiler's
 * 200-step cycle guard while still producing a 500+ node project.
 */
const FUNCTIONS = 50;
const PRINTS = 6;

function bigSource(): string {
  const lines: string[] = [];
  for (let i = 0; i < FUNCTIONS; i++) {
    lines.push(`def show_${i}() -> None:`);
    for (let j = 0; j < PRINTS; j++) {
      lines.push(`    print("row ${i}.${j}")`);
    }
    lines.push('');
  }
  lines.push('def main() -> None:');
  for (let i = 0; i < FUNCTIONS; i++) {
    lines.push(`    show_${i}()`);
  }
  return `${lines.join('\n')}\n`;
}

const BUDGET = {
  importMs: 750,
  compileAllMs: 2000,
  serializeMs: 300,
  reimportMs: 750,
};

function measure<T>(run: () => T): { value: T; ms: number } {
  const start = performance.now();
  const value = run();
  return { value, ms: performance.now() - start };
}

let failures = 0;
function check(condition: boolean, message: string) {
  if (condition) console.log(`  ok  ${message}`);
  else {
    failures++;
    console.log(`  FAIL ${message}`);
  }
}

const source = bigSource();
const imported = measure(() => importSource(source, 'python'));
if (!imported.value.graphs) {
  console.log(`FAIL import: ${imported.value.issues.map((issue) => issue.message).join('; ')}`);
  process.exit(1);
}
const project: Project = {
  ...blankProject('Perf'),
  graphs: imported.value.graphs,
  activeGraphId: imported.value.graphs[0].id,
};
const nodeCount = project.graphs.reduce((sum, graph) => sum + graph.nodes.length, 0);
const edgeCount = project.graphs.reduce((sum, graph) => sum + graph.edges.length, 0);

console.log(`Performance budget — ${nodeCount} nodes, ${edgeCount} wires`);
console.log(`  import          ${imported.ms.toFixed(1)} ms (budget ${BUDGET.importMs})`);
check(nodeCount >= 500, `the benchmark graph holds at least 500 nodes (got ${nodeCount})`);

const compileAll = measure(() =>
  LANGUAGE_IDS.map((language: LanguageId) => compileProject(project, language))
);
const compileErrors = compileAll.value.flatMap((output) =>
  output.diagnostics.filter((diagnostic) => diagnostic.severity === 'error')
);
console.log(`  compile ×8      ${compileAll.ms.toFixed(1)} ms (budget ${BUDGET.compileAllMs})`);
check(compileErrors.length === 0, `all eight targets compile a 500-node graph (${compileErrors.length} errors)`);

const serialized = measure(() => {
  const text = serializeProject(project);
  JSON.parse(text);
  return text.length;
});
console.log(`  serialise       ${serialized.ms.toFixed(1)} ms (budget ${BUDGET.serializeMs})`);
check(serialized.value > 0, 'the project serialises to a non-empty document');

const pythonCode = compileAll.value[LANGUAGE_IDS.indexOf('python')].code;
const reimported = measure(() => importSource(pythonCode, 'python'));
console.log(`  re-import       ${reimported.ms.toFixed(1)} ms (budget ${BUDGET.reimportMs})`);
check(Boolean(reimported.value.graphs), 'the emitted Python re-imports without issues');
const reimportedCount = reimported.value.graphs
  ? reimported.value.graphs.reduce((sum, graph) => sum + graph.nodes.length, 0)
  : 0;
check(reimportedCount === nodeCount, `the re-imported graph keeps its ${nodeCount} nodes (got ${reimportedCount})`);

check(imported.ms <= BUDGET.importMs, `import stayed within ${BUDGET.importMs} ms`);
check(compileAll.ms <= BUDGET.compileAllMs, `all eight compiles stayed within ${BUDGET.compileAllMs} ms`);
check(serialized.ms <= BUDGET.serializeMs, `serialisation stayed within ${BUDGET.serializeMs} ms`);
check(reimported.ms <= BUDGET.reimportMs, `re-import stayed within ${BUDGET.reimportMs} ms`);

console.log(failures === 0 ? '\nPERF OK' : `\n${failures} PERF FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
