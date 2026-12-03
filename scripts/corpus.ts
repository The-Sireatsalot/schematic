/* Import corpus metric.
 *
 * Every program is imported from source, emitted for all eight targets, then the
 * emitted source is imported again and re-emitted. The metric is the share of
 * (program, target) pairs whose second emission is byte-identical to the first;
 * anything below 100% fails, so a regression cannot hide in an average.
 *
 * Run with: bun scripts/corpus.ts
 */
import { compileProject } from '../src/compiler/compileGraph';
import { importSource } from '../src/compiler/importProgram';
import { blankProject } from '../src/seed';
import { LANGUAGE_IDS, type LanguageId, type Project } from '../src/types';

interface Sample {
  name: string;
  source: string;
}

const SAMPLES: Sample[] = [
  {
    name: 'arithmetic',
    source: 'def main() -> None:\n    a: int = 7\n    b: int = 2\n    print(a + b)\n    print(a - b)\n    print(a * b)\n    print(a / b)\n    print(a % b)\n',
  },
  {
    name: 'floats',
    source: 'def main() -> None:\n    x: float = 0.1\n    y: float = 0.2\n    print(x + y)\n    print(3 * 1.5)\n',
  },
  {
    name: 'strings',
    source: 'def main() -> None:\n    name: str = "Buffy"\n    print("Hello, " + name)\n    print(name + 7)\n    print(len(name))\n',
  },
  {
    name: 'booleans',
    source: 'def main() -> None:\n    flag: bool = True\n    print(flag)\n    print(not flag)\n    print(flag && (1 < 2))\n    print("flag=" + flag)\n',
  },
  {
    name: 'branching',
    source: 'def main() -> None:\n    n: int = 3\n    if n > 2:\n        print("big")\n    else:\n        print("small")\n    if n == 3:\n        print("three")\n',
  },
  {
    name: 'for-loop',
    source: 'def main() -> None:\n    for i in range(0, 4, 1):\n        print(i)\n',
  },
  {
    name: 'while-loop',
    source: 'def main() -> None:\n    i: int = 0\n    while i < 4:\n        i = i + 1\n        print(i)\n',
  },
  {
    name: 'break-continue',
    source: 'def main() -> None:\n    i: int = 0\n    while i < 10:\n        i = i + 1\n        if i == 3:\n            continue\n        if i == 6:\n            break\n        print(i)\n',
  },
  {
    name: 'lists',
    source: 'def main() -> None:\n    items: list[int] = [3, 5, 7]\n    items.append(9)\n    items[0] = 3\n    print(items[0])\n    print(len(items))\n',
  },
  {
    name: 'for-each',
    source: 'def main() -> None:\n    items: list[int] = [1, 2, 3]\n    total: int = 0\n    for value in items:\n        total = total + value\n    print(total)\n',
  },
  {
    name: 'functions',
    source: 'def add(a: int, b: int) -> int:\n    return a + b\n\ndef main() -> None:\n    print(add(2, 3))\n',
  },
  {
    name: 'math',
    source: 'import math\n\ndef main() -> None:\n    x: float = math.sqrt(9.0)\n    print(x)\n    print(max(x, 1.5))\n',
  },
];

interface Result {
  sample: string;
  language: LanguageId;
  roundTrips: boolean;
  detail?: string;
}

function projectFor(sample: Sample): Project | null {
  const imported = importSource(sample.source, 'python');
  if (!imported.graphs) return null;
  return {
    ...blankProject(sample.name),
    graphs: imported.graphs,
    activeGraphId: imported.graphs[0].id,
  };
}

const results: Result[] = [];
const failedImports: string[] = [];

for (const sample of SAMPLES) {
  const project = projectFor(sample);
  if (!project) {
    failedImports.push(sample.name);
    for (const language of LANGUAGE_IDS) {
      results.push({ sample: sample.name, language, roundTrips: false, detail: 'source did not import' });
    }
    continue;
  }
  const first = new Map<LanguageId, string>();
  for (const language of LANGUAGE_IDS) {
    const compiled = compileProject(project, language);
    const errors = compiled.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
    if (errors.length) {
      results.push({ sample: sample.name, language, roundTrips: false, detail: `compile: ${errors[0].message}` });
      continue;
    }
    first.set(language, compiled.code);
    const reimported = importSource(compiled.code, language);
    if (!reimported.graphs) {
      results.push({
        sample: sample.name,
        language,
        roundTrips: false,
        detail: `re-import: ${reimported.issues[0]?.message ?? 'no graphs'}`,
      });
      continue;
    }
    const again: Project = { ...project, graphs: reimported.graphs, activeGraphId: reimported.graphs[0].id };
    const second = compileProject(again, language);
    const secondErrors = second.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
    if (secondErrors.length) {
      results.push({
        sample: sample.name,
        language,
        roundTrips: false,
        detail: `second compile: ${secondErrors[0].message}`,
      });
      continue;
    }
    const identical = second.code === first.get(language);
    const directivesMatch =
      JSON.stringify(reimported.directives) === JSON.stringify(importSource(compiled.code, language).directives);
    results.push({
      sample: sample.name,
      language,
      roundTrips: identical && directivesMatch,
      detail: identical ? (directivesMatch ? undefined : 'directives changed') : 'emitted source changed',
    });
  }
}

const total = results.length;
const passed = results.filter((result) => result.roundTrips).length;
const perLanguage = LANGUAGE_IDS.map((language) => {
  const rows = results.filter((result) => result.language === language);
  return {
    language,
    passed: rows.filter((row) => row.roundTrips).length,
    total: rows.length,
  };
});

console.log(`Import corpus — ${SAMPLES.length} programs × ${LANGUAGE_IDS.length} targets`);
for (const row of perLanguage) {
  console.log(`  ${row.language.padEnd(11)} ${String(row.passed).padStart(2)}/${row.total}`);
}
const failures = results.filter((result) => !result.roundTrips);
if (failures.length) {
  console.log('\nFailures:');
  for (const failure of failures) {
    console.log(`  ${failure.sample} → ${failure.language}: ${failure.detail ?? 'not byte-identical'}`);
  }
}
if (failedImports.length) console.log(`  sources that did not import: ${failedImports.join(', ')}`);
const metric = total === 0 ? 0 : (passed / total) * 100;
console.log(`\nmetric: ${passed}/${total} byte-identical round-trips (${metric.toFixed(1)}%)`);
console.log(failures.length === 0 ? 'CORPUS OK' : `${failures.length} CORPUS FAILURE(S)`);
process.exit(failures.length === 0 ? 0 : 1);
