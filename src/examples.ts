import { importSource } from './compiler/importProgram';
import type { Project } from './types';
import { uid } from './util';

export interface ExampleProgram {
  id: string;
  name: string;
  blurb: string;
  source: string;
}

export const EXAMPLES: ExampleProgram[] = [
  {
    id: 'fizzbuzz',
    name: 'FizzBuzz',
    blurb: 'Loops, modulo and branches.',
    source: `def main() -> None:
    i: int = 1
    while i <= 20:
        if i % 15 == 0:
            print("FizzBuzz")
        else:
            if i % 3 == 0:
                print("Fizz")
            else:
                if i % 5 == 0:
                    print("Buzz")
                else:
                    print(i)
        i = i + 1
`,
  },
  {
    id: 'fibonacci',
    name: 'Fibonacci',
    blurb: 'Variables that update each step.',
    source: `def main() -> None:
    a: int = 0
    b: int = 1
    i: int = 0
    while i < 12:
        print(a)
        total: int = a + b
        a = b
        b = total
        i = i + 1
`,
  },
  {
    id: 'list-sum',
    name: 'List Sum',
    blurb: 'A list: append, length, index and for-each.',
    source: `def main() -> None:
    numbers: list[int] = []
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
`,
  },
  {
    id: 'times-table',
    name: 'Times Table',
    blurb: 'Two loops and text joining.',
    source: `def main() -> None:
    for row in range(1, 6, 1):
        line: str = ""
        for col in range(1, 6, 1):
            line = line + str(row * col) + " "
        print(line)
`,
  },
  {
    id: 'primes',
    name: 'Prime Check',
    blurb: 'A function with an early return.',
    source: `def is_prime(n: int) -> bool:
    if n < 2:
        return False
    d: int = 2
    while d * d <= n:
        if n % d == 0:
            return False
        d = d + 1
    return True

def main() -> None:
    for n in range(2, 30, 1):
        if is_prime(n):
            print(n)
`,
  },
  {
    id: 'temperature',
    name: 'Temperature Table',
    blurb: 'Decimal math in a while loop.',
    source: `def main() -> None:
    c: float = -10.0
    while c <= 40.0:
        f: float = c * 9.0 / 5.0 + 32.0
        print(f)
        c = c + 10.0
`,
  },
  {
    id: 'greeting',
    name: 'Greeting Builder',
    blurb: 'A text function and text length.',
    source: `def build(name: str) -> str:
    return "Hello, " + name + "!"

def main() -> None:
    name: str = "Schematic"
    print(build(name))
    print(len(build(name)))
`,
  },
];

/** Builds a fresh project from an example, or null if the source cannot import. */
export function buildExampleProject(example: ExampleProgram): Project | null {
  const parsed = importSource(example.source, 'python');
  if (!parsed.graphs) return null;
  const main = parsed.graphs.find((graph) => graph.kind === 'main') ?? parsed.graphs[0];
  const now = Date.now();
  return {
    id: uid('proj'),
    name: example.name,
    targetLanguage: 'python',
    graphs: parsed.graphs,
    activeGraphId: main.id,
    createdAt: now,
    updatedAt: now,
  };
}
