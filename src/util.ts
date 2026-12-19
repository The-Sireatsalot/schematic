export function uid(prefix = 'n'): string {
  const raw =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${raw}`;
}

export function deepClone<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

export function isEditingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
}

export function classNames(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export function validIdentifier(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
}

export const RESERVED_WORDS = new Set<string>(
  `abstract alias and as assert async await auto become bool boolean break byte case catch char class
  const constexpr continue crate debugger decltype default defer del delete do double dyn else elif end
  enum except explicit export extends extern false final finally float fn for foreach friend func function
  go goto if impl implements import in inline instanceof int interface internal is lambda let long loop
  macro match mod module move mut namespace native new nil none not null object operator or override
  package pass private protected pub public raise readonly ref return self short signed sizeof static
  struct super switch synchronized template this throw throws trait true try type typedef typeof u8 u16
  u32 u64 u128 uint union unsafe unsigned use using var virtual void volatile when where while with yield
  main Main Program Console System Math String Integer Double Boolean Object String[] Select int32 int64
  float64 f32 f64 i8 i16 i32 i64 isize usize str Vec Option Result Some Ok Err
  Arduino setup loop Serial`.split(/\s+/)
);

export function escapeString(value: string): string {
  return JSON.stringify(value);
}

export function formatFloat(n: number): string {
  if (!Number.isFinite(n)) return '0.0';
  if (Number.isInteger(n)) return `${n.toFixed(1)}`;
  return String(n);
}
