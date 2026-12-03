#!/usr/bin/env node
/**
 * Drift check for the release gate: the committed checklist must contain every
 * required item, every unchecked item must explain itself, and the release
 * workflow must be configured. Exact counts are owned by `bun run release:gate`
 * because only that command executes the gates.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..');
let failures = 0;

function check(condition: boolean, message: string) {
  if (condition) console.log(`  ok  ${message}`);
  else {
    failures += 1;
    console.log(`  FAIL ${message}`);
  }
}

function text(path: string): string {
  try {
    return readFileSync(join(ROOT, path), 'utf8');
  } catch {
    return '';
  }
}

const checklist = text('RELEASE.md');
const lines = checklist.split('\n');
const unchecked = lines.filter((line) => line.startsWith('- [ ]'));
const checked = lines.filter((line) => line.startsWith('- [x]'));

console.log('Release checklist');
check(checklist.startsWith('# Release checklist'), 'RELEASE.md is a release checklist');
check(checklist.includes('1.0.0'), 'the checklist names the release version');
for (const section of ['## Executed', '## Not executable here', '## Owner decisions', '## Evidence']) {
  check(checklist.includes(section), `the checklist has the ${section.replace('## ', '')} section`);
}
for (const item of [
  { label: 'Frozen dependency install', evidence: /--frozen-lockfile/ },
  { label: 'Unit tests', evidence: /\d+ pass, \d+ fail/ },
  { label: 'End-to-end `verify:all`', evidence: /\d+ checks, ALL CHECKS PASSED/ },
  { label: 'Conformance', evidence: /\d+ fixtures, \d+ disagreements/ },
  { label: 'UI suite', evidence: /\d+ Playwright tests passed/ },
  { label: 'Desktop package', evidence: /\.(AppImage|exe|dmg|zip)\b.*\(\d+ MiB\)/ },
  { label: 'Packaged contents', evidence: /\d+ `package:check --artifacts` checks/ },
]) {
  check(
    checked.some((line) => line.includes(item.label) && item.evidence.test(line)),
    `executed item present with evidence: ${item.label}`
  );
}
for (const item of [
  'Observe the CI `e2e`, `package` and `release` jobs',
  'Launch the packaged Electron app',
  'Windows NSIS and macOS',
  'C#, Java and C++',
  'Go and Rust conformance',
  'Sign and publish',
]) {
  check(unchecked.some((line) => line.includes(item)), `unverified item present: ${item}`);
}
const unreasoned = unchecked.filter((line) => !/reason:/.test(line));
check(
  unreasoned.length === 0,
  `every unchecked item carries a reason${unreasoned.length ? ` (missing: ${unreasoned.map((line) => line.replace('- [ ] ', '').split(' — ')[0]).join('; ')})` : ''}`
);
check(checked.every((line) => /[0-9]|--frozen-lockfile/.test(line)), 'every checked item carries a concrete result');
check(text('scripts/release-gate.ts').includes('RELEASE GATE PASSED'), 'the gate has a real pass/fail result');
check(JSON.parse(text('package.json')).scripts['release:gate'] === 'bun scripts/release-gate.ts', 'package scripts expose release:gate');
check(JSON.parse(text('package.json')).scripts['release:check'] === 'bun scripts/check-release.ts', 'package scripts expose release:check');

const workflow = text('.github/workflows/release.yml');
check(workflow.includes('release:gate'), 'the release workflow runs the gate');
check(/tags:\s*\n\s*- ['"]v\*['"]/.test(workflow), 'the release workflow triggers on v* tags');
check(workflow.includes('package:') || workflow.includes('package ('), 'the release workflow builds packages');
check(workflow.includes('upload-artifact'), 'the release workflow uploads artifacts');
check(!/publish|GH_TOKEN|NPM_TOKEN/.test(workflow), 'the release workflow does not publish without an owner decision');

console.log(failures === 0 ? '\nRELEASE CHECK OK' : `\n${failures} RELEASE CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
