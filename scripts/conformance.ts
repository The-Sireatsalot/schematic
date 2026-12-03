/* Conformance: do the targets actually behave the same?
 *
 * Each fixture is a graph built by importing Python source, emitted for every
 * language, then executed with whatever toolchain is installed. Outputs are
 * compared byte-for-byte. A missing toolchain is reported as SKIPPED, never as
 * passed.
 *
 * Run with: bun scripts/conformance.ts
 * Exit code is non-zero when two available toolchains disagree — that is the
 * point of the script: it finds real semantic divergence.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileProject } from '../src/compiler/compileGraph';
import { importSource } from '../src/compiler/importProgram';
import { LANGUAGES, type LanguageId, type Project } from '../src/types';

const FIXTURES: Array<{ name: string; source: string }> = [
  { name: 'print-string', source: 'def main() -> None:\n    print("hello")\n' },
  { name: 'int-division', source: 'def main() -> None:\n    print(-7 / 2)\n' },
  { name: 'int-modulo', source: 'def main() -> None:\n    print(-7 % 3)\n' },
  { name: 'float-sum', source: 'def main() -> None:\n    print(0.1 + 0.2)\n' },
  { name: 'int-times-float', source: 'def main() -> None:\n    print(3 * 1.5)\n' },
  { name: 'string-concat-number', source: 'def main() -> None:\n    print("n=" + 7)\n' },
  { name: 'bool-logic', source: 'def main() -> None:\n    print(not (2 > 3) and (1 < 2))\n' },
  {
    name: 'list-sum',
    source:
      'def main() -> None:\n    items: list[int] = [3, 5, 7]\n    items.append(9)\n    items[0] = 3\n    total: int = 0\n    for value in items:\n        total = total + value\n    print(total)\n    print(len(items))\n',
  },
  {
    name: 'break-continue',
    source:
      'def main() -> None:\n    i: int = 0\n    while i < 10:\n        i = i + 1\n        if i == 3:\n            continue\n        if i == 6:\n            break\n        print(i)\n',
  },
  {
    name: 'bool-text',
    source:
      'def main() -> None:\n    flag: bool = True\n    print(flag)\n    print(not flag)\n    print("flag=" + flag)\n',
  },
];

interface Toolchain {
  lang: LanguageId;
  command: string;
  file: string;
  run: (file: string) => string[];
}

const RUNNERS: Toolchain[] = [
  { lang: 'python', command: 'python3', file: 'main.py', run: (file) => [file] },
  { lang: 'javascript', command: 'node', file: 'main.js', run: (file) => [file] },
  { lang: 'go', command: 'go', file: 'main.go', run: (file) => ['run', file] },
  { lang: 'rust', command: 'rustc', file: 'main.rs', run: (file) => [file] },
];

function available(command: string): boolean {
  try {
    const result = Bun.spawnSync({ cmd: [command, '--version'], stdout: 'ignore', stderr: 'ignore' });
    return result.exitCode === 0;
  } catch {
    // Bun throws ENOENT rather than returning a non-zero status for a missing binary.
    return false;
  }
}

function projectFor(source: string): Project {
  const imported = importSource(source, 'python');
  if (!imported.graphs) {
    throw new Error(`fixture failed to import: ${imported.issues.map((i) => i.message).join('; ')}`);
  }
  return {
    id: 'conformance',
    name: 'Conformance',
    schemaVersion: 1,
    targetLanguage: 'python',
    graphs: imported.graphs,
    activeGraphId: imported.graphs[0].id,
    createdAt: 0,
    updatedAt: 0,
  };
}

const dir = join(process.cwd(), 'tmp', 'conformance');
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

const usable = RUNNERS.filter((runner) => available(runner.command));
const skipped = RUNNERS.filter((runner) => !available(runner.command));

console.log(`toolchains available: ${usable.map((r) => r.lang).join(', ') || 'none'}`);
if (skipped.length) console.log(`skipped (not installed): ${skipped.map((r) => r.lang).join(', ')}`);

let mismatches = 0;
let compared = 0;
const rows: Array<{ fixture: string; outputs: Map<LanguageId, string>; agree: boolean }> = [];

for (const fixture of FIXTURES) {
  const project = projectFor(fixture.source);
  const outputs = new Map<LanguageId, string>();
  for (const runner of usable) {
    const compiled = compileProject(project, runner.lang);
    const errors = compiled.diagnostics.filter((d) => d.severity === 'error');
    if (errors.length) {
      outputs.set(runner.lang, `<compile error: ${errors[0].message}>`);
      continue;
    }
    const file = join(dir, `${fixture.name}.${runner.file}`);
    writeFileSync(file, compiled.code);
    const run = Bun.spawnSync({
      cmd: [runner.command, ...runner.run(file)],
      cwd: dir,
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 30_000,
    });
    const stdout = run.stdout ? new TextDecoder().decode(run.stdout) : '';
    const stderr = run.stderr ? new TextDecoder().decode(run.stderr) : '';
    outputs.set(runner.lang, run.exitCode === 0 ? stdout : `<exit ${run.exitCode}: ${stderr.slice(0, 120)}>`);
  }
  const values = [...outputs.values()].map((value) => value.trim());
  const agree = new Set(values).size <= 1;
  if (!agree) mismatches++;
  if (outputs.size > 1) compared++;
  rows.push({ fixture: fixture.name, outputs, agree });
}

const langs = usable.map((runner) => runner.lang);
const width = Math.max(...rows.map((row) => row.fixture.length), 'fixture'.length) + 2;
console.log(`\n${'fixture'.padEnd(width)}${langs.map((lang) => lang.padEnd(16)).join('')}`);
for (const row of rows) {
  const cells = langs.map((lang) => (row.outputs.get(lang) ?? '—').replace(/\n/g, '\\n').slice(0, 14).padEnd(16));
  console.log(`${row.fixture.padEnd(width)}${cells.join('')}${row.agree ? '' : 'MISMATCH'}`);
}

console.log(`\n${compared} fixture(s) compared, ${mismatches} disagreement(s)`);
if (skipped.length) {
  console.log(`not verified here: ${skipped.map((lang) => LANGUAGES[lang.lang].label).join(', ')}`);
}
process.exit(mismatches === 0 ? 0 : 1);
