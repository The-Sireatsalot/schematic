#!/usr/bin/env node
/**
 * Validate the shipping configuration: version consistency, license and
 * changelog, electron-builder targets for all three desktop platforms, sample
 * projects, and (with --artifacts) the package produced by `bun run package`.
 *
 *   bun run package:check
 *   bun run package:check -- --artifacts
 *
 * The launch step of a packaged app needs a display and is not performed here;
 * the artifact itself and its app.asar contents are checked.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '..');
const DESKTOP = join(ROOT, 'desktop');
const RELEASE = join(ROOT, 'release');
const checkArtifacts = process.argv.includes('--artifacts');
let failures = 0;

function check(condition, message) {
  if (condition) console.log(`  ok  ${message}`);
  else {
    failures += 1;
    console.log(`  FAIL ${message}`);
  }
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function fileText(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

function pngSize(path) {
  const bytes = readFileSync(path);
  if (bytes.length < 24 || bytes.toString('ascii', 1, 4) !== 'PNG') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

console.log('Shipping configuration');
const rootPackage = readJson(join(ROOT, 'package.json'));
const desktopPackage = readJson(join(DESKTOP, 'package.json'));
check(rootPackage.version === '1.0.0', `root package version is 1.0.0 (${rootPackage.version})`);
check(desktopPackage.version === rootPackage.version, 'desktop and root versions match');
check(rootPackage.private === true && rootPackage.license === 'UNLICENSED', 'package metadata stays private/UNLICENSED');

const license = fileText(join(ROOT, 'LICENSE'));
check(license.includes('All rights reserved'), 'LICENSE contains the rights notice');
check(license.includes('2026'), 'LICENSE contains the copyright year');
const changelog = fileText(join(ROOT, 'CHANGELOG.md'));
check(changelog.includes('## [1.0.0]'), 'CHANGELOG has a 1.0.0 section');
check(changelog.includes('2026-12-03'), 'CHANGELOG dates the 1.0.0 release');

const build = desktopPackage.build ?? {};
check(build.appId === 'com.schematic.ide', 'electron-builder appId is set');
check(build.productName === 'Schematic', 'electron-builder productName is Schematic');
check(build.asar === true, 'the renderer is packaged into app.asar');
check(build.npmRebuild === false, 'packaging does not rebuild native modules');
const files = build.files ?? [];
for (const entry of ['main.cjs', 'preload.cjs', 'package.json', 'app-dist/**/*']) {
  check(files.includes(entry), `packaged files include ${entry}`);
}
check(Array.isArray(build.linux?.target) && build.linux.target.some((t) => String(t?.target ?? t) === 'AppImage'), 'Linux AppImage target');
check(Array.isArray(build.win?.target) && build.win.target.some((t) => String(t?.target ?? t) === 'nsis'), 'Windows NSIS target');
check(Array.isArray(build.mac?.target) && build.mac.target.some((t) => String(t?.target ?? t) === 'dmg'), 'macOS dmg target');
check(String(build.linux?.artifactName ?? '').includes('${version}'), 'Linux artifact names carry the version');
check(String(build.win?.artifactName ?? '').includes('${version}'), 'Windows artifact names carry the version');
check(String(build.mac?.artifactName ?? '').includes('${version}'), 'macOS artifact names carry the version');

const iconPng = join(DESKTOP, 'build', 'icon.png');
const iconSize = existsSync(iconPng) ? pngSize(iconPng) : null;
check(Boolean(iconSize && iconSize.width >= 512 && iconSize.height >= 512), `desktop icon is at least 512×512 (${iconSize ? `${iconSize.width}×${iconSize.height}` : 'missing'})`);
check(existsSync(join(DESKTOP, 'build', 'icon.ico')), 'Windows icon.ico is present');
check(existsSync(join(DESKTOP, 'main.cjs')) && existsSync(join(DESKTOP, 'preload.cjs')), 'desktop entry points exist');
check(fileText(join(DESKTOP, 'main.cjs')).includes("app-dist"), 'the packaged app serves app-dist');
check(fileText(join(DESKTOP, 'main.cjs')).includes("APP_SCHEME = 'app'"), 'the packaged app serves the app:// protocol');

const sampleFiles = existsSync(join(ROOT, 'samples'))
  ? readdirSync(join(ROOT, 'samples')).filter((name) => name.endsWith('.schematic.json')).sort()
  : [];
check(sampleFiles.length >= 3, `samples/ holds sample projects (${sampleFiles.length})`);
for (const name of sampleFiles) {
  const text = fileText(join(ROOT, 'samples', name));
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Reported below.
  }
  check(Boolean(parsed?.schemaVersion && Array.isArray(parsed?.graphs)), `sample ${name} is a canonical project file`);
}
check(fileText(join(ROOT, 'samples', 'README.md')).includes('bun run samples'), 'samples/README explains regeneration');

if (checkArtifacts) {
  console.log('\nPackaged artifact');
  const platform = process.platform;
  const extensions = { linux: ['.AppImage', '.deb'], win32: ['.exe'], darwin: ['.dmg', '.zip'] }[platform];
  const artifacts = existsSync(RELEASE)
    ? readdirSync(RELEASE, { recursive: true })
        .map(String)
        .filter((name) => extensions.some((extension) => name.endsWith(extension)))
    : [];
  check(artifacts.length > 0, `an installer exists in release/ (${artifacts.join(', ') || 'none'})`);

  for (const artifact of artifacts) {
    const info = statSync(join(RELEASE, artifact));
    check(info.size > 1024 * 1024, `${artifact} is a real archive (${Math.round(info.size / 1024 / 1024)} MiB)`);
  }

  const unpacked =
    platform === 'linux'
      ? join(RELEASE, 'linux-unpacked')
      : platform === 'win32'
        ? join(RELEASE, 'win-unpacked')
        : join(RELEASE, process.arch === 'arm64' ? 'mac-arm64' : 'mac');
  const asarPath = join(unpacked, 'resources', 'app.asar');
  check(existsSync(asarPath), `unpacked app contains resources/app.asar (${unpacked})`);
  if (existsSync(asarPath)) {
    const requireFromDesktop = createRequire(join(DESKTOP, 'package.json'));
    try {
      const { listPackage } = requireFromDesktop('@electron/asar');
      const entries = listPackage(asarPath).map(String);
      check(entries.some((entry) => entry.endsWith('app-dist/index.html')), 'app.asar contains the renderer index');
      check(entries.some((entry) => entry.includes('app-dist/assets')), 'app.asar contains the bundled assets');
      check(entries.some((entry) => entry === '/main.cjs' || entry.endsWith('main.cjs')), 'app.asar contains the Electron main process');
      check(entries.some((entry) => entry.endsWith('preload.cjs')), 'app.asar contains the preload bridge');
    } catch (error) {
      check(false, `app.asar can be inspected (${error instanceof Error ? error.message : String(error)})`);
    }
  }
  console.log('\nNot checked here: launching the packaged binary needs a display.');
}

console.log(failures === 0 ? '\nPACKAGE OK' : `\n${failures} PACKAGE CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
