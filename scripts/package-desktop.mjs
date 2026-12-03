#!/usr/bin/env node
/**
 * Build the renderer, copy it into the desktop shell and package the current
 * platform with electron-builder. The same command runs in the 3-OS CI matrix;
 * electron-builder picks the targets declared in desktop/package.json.
 *
 *   bun run package
 *
 * Signing is intentionally not configured: without a signing identity (a
 * user-owned decision) macOS and Windows builds are unsigned.
 */
import { cpSync, existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DESKTOP = join(ROOT, 'desktop');
const RELEASE = join(ROOT, 'release');
const isWindows = process.platform === 'win32';
const npm = isWindows ? 'npm.cmd' : 'npm';

function run(command, args, cwd, env = {}) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with ${result.status ?? result.signal}`);
  }
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

const rootPackage = readJson(join(ROOT, 'package.json'));
const desktopPackage = readJson(join(DESKTOP, 'package.json'));
if (rootPackage.version !== desktopPackage.version) {
  throw new Error(
    `version mismatch: package.json ${rootPackage.version} vs desktop/package.json ${desktopPackage.version}`
  );
}

console.log(`==> Building Schematic ${rootPackage.version} for ${process.platform}-${process.arch}`);
run(isWindows ? 'bun.exe' : 'bun', ['run', 'build'], ROOT);

console.log('==> Renderer payload');
rmSync(join(DESKTOP, 'app-dist'), { recursive: true, force: true });
cpSync(join(ROOT, 'dist'), join(DESKTOP, 'app-dist'), { recursive: true });
if (!existsSync(join(DESKTOP, 'app-dist', 'index.html'))) {
  throw new Error('dist/index.html was not copied into desktop/app-dist');
}

if (!existsSync(join(DESKTOP, 'node_modules', 'electron-builder'))) {
  console.log('==> Installing desktop dependencies');
  run(npm, ['ci', '--no-audit', '--no-fund'], DESKTOP);
}

const requireFromDesktop = createRequire(join(DESKTOP, 'package.json'));
const builderCli = requireFromDesktop.resolve('electron-builder/cli.js');
const platformFlag = { linux: '--linux', win32: '--win', darwin: '--mac' }[process.platform];
if (!platformFlag) throw new Error(`unsupported packaging platform: ${process.platform}`);

console.log(`==> electron-builder ${platformFlag}`);
rmSync(RELEASE, { recursive: true, force: true });
run(process.execPath, [builderCli, platformFlag, '--publish', 'never'], DESKTOP, {
  CSC_IDENTITY_AUTO_DISCOVERY: 'false',
  ELECTRON_CACHE: join(ROOT, '.cache', 'electron'),
  ELECTRON_BUILDER_CACHE: join(ROOT, '.cache', 'electron-builder'),
});

const extensions = {
  linux: ['.AppImage', '.deb'],
  win32: ['.exe'],
  darwin: ['.dmg', '.zip'],
}[process.platform];
const artifacts = existsSync(RELEASE)
  ? readdirSync(RELEASE, { recursive: true })
      .map(String)
      .filter((name) => extensions.some((extension) => name.endsWith(extension)))
  : [];
if (!artifacts.length) {
  throw new Error(`electron-builder produced no ${extensions.join('/')} artifact in release/`);
}
console.log(`==> Artifacts\n${artifacts.map((name) => `    release/${name}`).join('\n')}`);
console.log(`PACKAGE OK ${rootPackage.version} ${process.platform}-${process.arch}`);
