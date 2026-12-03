import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { importSource } from '../src/compiler/importProgram';
import { serializeProject } from '../src/projectFile';
import type { Project } from '../src/types';

/**
 * Generate the committed sample projects. Each sample is imported from a small
 * Python program through the real importer and written with the canonical
 * project serialiser, so opening one exercises the same path as a user file.
 *
 *   bun run samples        # write samples/*.schematic.json
 *   bun run samples:check  # fail if the committed files have drifted
 */

interface SampleSpec {
  file: string;
  id: string;
  name: string;
  source: string;
}

const SOURCES: SampleSpec[] = [
  {
    file: 'hello.schematic.json',
    id: 'sample_hello',
    name: 'Hello, Schematic',
    source: `import math\n\ndef main() -> None:\n    print("Hello, Schematic!")\n`,
  },
  {
    file: 'functions.schematic.json',
    id: 'sample_functions',
    name: 'Functions',
    source: `def add(a: int, b: int) -> int:\n    return a + b\n\ndef label(name: str) -> str:\n    return "Hello, " + name\n\ndef main() -> None:\n    print(label("Schematic"))\n    print(add(2, 3))\n`,
  },
  {
    file: 'list-stats.schematic.json',
    id: 'sample_list_stats',
    name: 'List stats',
    source: `def main() -> None:\n    values: list = [4, 8, 15, 16, 23, 42]\n    total: int = 0\n    for value in values:\n        if value == 15:\n            continue\n        if value > 40:\n            break\n        total = total + value\n    print(total)\n`,
  },
];

const ROOT = join(import.meta.dir, '..');
const SAMPLES = join(ROOT, 'samples');
const CREATED_AT = Date.parse('2026-12-03T00:00:00Z');

function buildProject(spec: SampleSpec): Project {
  const imported = importSource(spec.source, 'python');
  if (!imported.graphs) {
    throw new Error(
      `${spec.file}: sample source did not import: ${imported.issues.map((issue) => issue.message).join('; ')}`
    );
  }
  const main = imported.graphs.find((graph) => graph.kind === 'main') ?? imported.graphs[0];
  return {
    id: spec.id,
    name: spec.name,
    schemaVersion: 1,
    targetLanguage: 'python',
    directives: { python: imported.directives },
    graphs: imported.graphs,
    activeGraphId: main.id,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  };
}

function render(): Map<string, string> {
  const files = new Map<string, string>();
  for (const spec of SOURCES) files.set(spec.file, serializeProject(buildProject(spec)));
  return files;
}

const check = process.argv.includes('--check');
const files = render();
mkdirSync(SAMPLES, { recursive: true });
let failed = false;

if (check) {
  const expected = new Set(files.keys());
  for (const entry of readdirSync(SAMPLES).filter((name) => name.endsWith('.json'))) {
    if (!expected.has(entry)) {
      console.error(`samples/${entry}: not produced by scripts/gen-samples.ts`);
      failed = true;
    }
  }
}

for (const [name, content] of files) {
  const path = join(SAMPLES, name);
  if (check) {
    let existing = '';
    try {
      existing = readFileSync(path, 'utf8');
    } catch {
      // Reported below as a missing sample.
    }
    if (existing !== content) {
      console.error(`samples/${name}: drifted from scripts/gen-samples.ts`);
      failed = true;
    }
  } else {
    writeFileSync(path, content);
  }
}

if (failed) {
  console.error('Run `bun run samples` to regenerate the sample projects.');
  process.exit(1);
}
console.log(check ? `samples match (${files.size} files)` : `wrote ${files.size} sample projects to samples/`);
