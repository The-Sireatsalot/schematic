import { describe, expect, test } from 'bun:test';
import { compileProject } from '../src/compiler/compileGraph';
import { importSource } from '../src/compiler/importProgram';
import { parseSource } from '../src/compiler/parseSource';
import { serializeProject } from '../src/projectFile';
import { LANGUAGE_IDS, type LanguageId, type Project } from '../src/types';

const PY_SOURCE =
  'def add(a: int, b: int) -> int:\n    return a + b\n\ndef main() -> None:\n    total: int = add(2, 3)\n    print(total)\n';

function importedProject(source: string, lang: LanguageId = 'python'): Project {
  const imported = importSource(source, lang);
  if (!imported.graphs) {
    throw new Error(`fixture did not import: ${imported.issues.map((i) => `${i.line}:${i.column} ${i.message}`).join('; ')}`);
  }
  return {
    id: 'test_project',
    name: 'Test',
    schemaVersion: 1,
    targetLanguage: lang,
    directives: { [lang]: imported.directives },
    graphs: imported.graphs,
    activeGraphId: imported.graphs[0].id,
    createdAt: 0,
    updatedAt: 0,
  };
}

describe('emitters', () => {
  for (const lang of LANGUAGE_IDS) {
    test(`${lang}: compiles the fixture without errors`, () => {
      const output = compileProject(importedProject(PY_SOURCE), lang);
      expect(output.diagnostics.filter((d) => d.severity === 'error')).toHaveLength(0);
      expect(output.code.length).toBeGreaterThan(0);
    });
  }
});

describe('header directives', () => {
  test('captures imports verbatim on import', () => {
    const parsed = parseSource('import math\nfrom typing import List\n\ndef main() -> None:\n    print(1)\n', 'python');
    expect(parsed.directives).toEqual(['import math', 'from typing import List']);
  });

  test('re-emits captured directives above the code', () => {
    const project = importedProject('import math\n\ndef main() -> None:\n    print(math.sqrt(4.0))\n');
    const output = compileProject(project, 'python');
    expect(output.code.startsWith('import math\n')).toBe(true);
    // The synthesised import must not be duplicated.
    expect(output.code.match(/import math/g)).toHaveLength(1);
  });

  test('keeps user directives for each language separately', () => {
    const project = importedProject('use std::collections::HashMap;\nfn main() {\n  println!("hi");\n}\n', 'rust');
    expect(project.directives?.rust).toEqual(['use std::collections::HashMap;']);
    expect(compileProject(project, 'rust').code.startsWith('use std::collections::HashMap;')).toBe(true);
  });
});

describe('parser boundary', () => {
  test('accepts break and continue inside a loop', () => {
    const parsed = parseSource('def main() -> None:\n    while True:\n        break\n', 'python');
    expect(parsed.issues.filter((issue) => issue.severity === 'error')).toHaveLength(0);
  });

  test('rejects break outside a loop with a line and column', () => {
    const imported = importSource('def main() -> None:\n    break\n', 'python');
    const error = imported.issues.find((issue) => issue.severity === 'error');
    expect(imported.graphs).toBeNull();
    expect(error).toBeDefined();
    expect(error!.message).toContain('break');
    expect(error!.line).toBeGreaterThan(0);
    expect(error!.column).toBeGreaterThan(0);
  });

  test('rejects top-level statements', () => {
    const parsed = parseSource('print("hi")\ndef main() -> None:\n    print("x")\n', 'python');
    expect(parsed.issues.some((issue) => issue.message.includes('Top-level'))).toBe(true);
  });
});

describe('integer semantics', () => {
  test('python integer division truncates toward zero', () => {
    const project = importedProject('def main() -> None:\n    print(-7 / 2)\n');
    expect(compileProject(project, 'python').code).toContain('int(-7 / 2)');
    expect(compileProject(project, 'javascript').code).toContain('Math.trunc(-7 / 2)');
  });

  test('python integer modulo uses truncation, not flooring', () => {
    const project = importedProject('def main() -> None:\n    print(-7 % 3)\n');
    expect(compileProject(project, 'python').code).toContain('-7 - 3 * int(-7 / 3)');
    expect(compileProject(project, 'python').code).not.toContain('%%');
  });

  test('division and modulo survive a python round-trip', () => {
    const project = importedProject('def main() -> None:\n    print(-7 / 2)\n    print(-7 % 3)\n');
    const once = compileProject(project, 'python').code;
    const reimported = importSource(once, 'python');
    expect(reimported.graphs).not.toBeNull();
    const twice = compileProject(
      { ...project, graphs: reimported.graphs!, activeGraphId: reimported.graphs![0].id },
      'python'
    ).code;
    expect(twice).toBe(once);
  });
});

describe('lists and loop control', () => {
  const listSource =
    'def main() -> None:\n    items: list[int] = [3, 5, 7]\n    items.append(9)\n    items[0] = 3\n    total: int = 0\n    for value in items:\n        total = total + value\n    print(total)\n    print(len(items))\n';

  test('lists compile for every target', () => {
    const project = importedProject(listSource);
    for (const lang of LANGUAGE_IDS) {
      const output = compileProject(project, lang);
      expect(output.diagnostics.filter((d) => d.severity === 'error')).toHaveLength(0);
      expect(output.code).toContain('items');
    }
  });

  test('lists round-trip byte-identically in python', () => {
    const project = importedProject(listSource);
    const once = compileProject(project, 'python').code;
    const reimported = importSource(once, 'python');
    expect(reimported.graphs).not.toBeNull();
    const twice = compileProject(
      { ...project, graphs: reimported.graphs!, activeGraphId: reimported.graphs![0].id },
      'python'
    ).code;
    expect(twice).toBe(once);
  });

  test('each target spells the list operations its own way', () => {
    const project = importedProject(listSource);
    expect(compileProject(project, 'javascript').code).toContain('items.push(9);');
    expect(compileProject(project, 'javascript').code).toContain('for (const value of items) {');
    expect(compileProject(project, 'csharp').code).toContain('items.Add(9);');
    expect(compileProject(project, 'java').code).toContain('items.set(0, 3);');
    expect(compileProject(project, 'cpp').code).toContain('items.push_back(9);');
    expect(compileProject(project, 'go').code).toContain('items = append(items, 9)');
    expect(compileProject(project, 'rust').code).toContain('items.push(9);');
  });

  test('break and continue survive a round-trip in every target', () => {
    const project = importedProject(
      'def main() -> None:\n    i: int = 0\n    while i < 10:\n        i = i + 1\n        if i == 3:\n            continue\n        if i == 6:\n            break\n        print(i)\n'
    );
    for (const lang of LANGUAGE_IDS) {
      const once = compileProject(project, lang);
      expect(once.diagnostics.filter((d) => d.severity === 'error')).toHaveLength(0);
      const reimported = importSource(once.code, lang);
      expect(reimported.graphs).not.toBeNull();
      const twice = compileProject(
        { ...project, graphs: reimported.graphs!, activeGraphId: reimported.graphs![0].id },
        lang
      ).code;
      expect(twice).toBe(once.code);
    }
  });
});

describe('boolean text convention', () => {
  test('python prints lowercase booleans through the generated helper', () => {
    const project = importedProject('def main() -> None:\n    flag: bool = True\n    print(flag)\n');
    const code = compileProject(project, 'python').code;
    expect(code).toContain('def __schematic_bool_text(value: bool) -> str:');
    expect(code).toContain('print(__schematic_bool_text(flag))');
  });

  test('the helper is stripped on import and regenerated identically', () => {
    const project = importedProject('def main() -> None:\n    flag: bool = True\n    print(flag)\n');
    const once = compileProject(project, 'python').code;
    const reimported = importSource(once, 'python');
    expect(reimported.graphs).not.toBeNull();
    expect(reimported.graphs!.some((g) => g.name.includes('__schematic'))).toBe(false);
    const twice = compileProject(
      { ...project, graphs: reimported.graphs!, activeGraphId: reimported.graphs![0].id },
      'python'
    ).code;
    expect(twice).toBe(once);
  });

  test('javascript already prints lowercase, so it needs no helper', () => {
    const project = importedProject('def main() -> None:\n    flag: bool = True\n    print(flag)\n');
    const code = compileProject(project, 'javascript').code;
    expect(code).toContain('console.log(flag);');
    expect(code).not.toContain('__schematic_bool_text');
  });
});

describe('project files', () => {
  test('canonical serialisation is idempotent', () => {
    const project = importedProject(PY_SOURCE);
    const once = serializeProject(project);
    const twice = serializeProject(JSON.parse(once) as Project);
    expect(twice).toBe(once);
  });

  test('records the schema version', () => {
    const project = importedProject(PY_SOURCE);
    expect(JSON.parse(serializeProject(project)).schemaVersion).toBe(1);
  });
});
