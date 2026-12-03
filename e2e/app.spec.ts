import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

async function openApp(page: Page) {
  await page.goto('/');
  await expect(page.locator('.statusbar')).toContainText('Graph compiles');
  await expect(page.locator('.react-flow__node').first()).toBeVisible();
}

function nodeCount(page: Page): Promise<number> {
  return page
    .locator('.statusbar')
    .innerText()
    .then((text) => Number(/(\d+) nodes/.exec(text)?.[1] ?? '0'));
}

test('loads the seed project and reports a compiling graph', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('.palette-item').first()).toBeVisible();
  await expect(page.locator('.statusbar .version')).toHaveText('v1.0.0');
  expect(await nodeCount(page)).toBeGreaterThan(0);
});

test('Ctrl+K adds a node from the search palette', async ({ page }) => {
  await openApp(page);
  const before = await nodeCount(page);
  await page.keyboard.press('Control+k');
  const search = page.getByLabel('Search nodes');
  await expect(search).toBeVisible();
  await search.fill('Print');
  await page.keyboard.press('Enter');
  await expect.poll(() => nodeCount(page)).toBe(before + 1);
});

test('copy and paste add a node as one undoable step', async ({ page }) => {
  await openApp(page);
  await page.locator('.react-flow__node', { hasText: 'Print' }).first().click();
  const before = await nodeCount(page);
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect.poll(() => nodeCount(page)).toBe(before + 1);
  await page.keyboard.press('Control+z');
  await expect.poll(() => nodeCount(page)).toBe(before);
});

test('Ctrl+F finds a node and closes on Enter', async ({ page }) => {
  await openApp(page);
  await page.keyboard.press('Control+f');
  const find = page.getByRole('textbox', { name: 'Find node' });
  await expect(find).toBeVisible();
  await find.fill('Print');
  await expect(page.locator('.find-panel .context-item').first()).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(find).toBeHidden();
});

test('snap to grid and the minimap toggle from the canvas controls', async ({ page }) => {
  await openApp(page);
  const snap = page.getByRole('button', { name: 'Snap to grid' });
  await expect(snap).toHaveAttribute('aria-pressed', 'false');
  await snap.click();
  await expect(snap).toHaveAttribute('aria-pressed', 'true');

  const minimap = page.getByRole('button', { name: 'Minimap' });
  const minimapSvg = page.locator('.schematic-minimap');
  await expect(minimapSvg).toBeVisible();
  await page.keyboard.press('Control+m');
  await expect(minimapSvg).toBeHidden();
  await minimap.click();
  await expect(minimapSvg).toBeVisible();
});

test('settings disable a node pack and hide a target', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  const lists = page.getByRole('checkbox', { name: 'Enable Lists pack' });
  await expect(lists).toBeChecked();
  await lists.uncheck();
  await expect(page.getByRole('checkbox', { name: 'Enable Python target' })).toBeDisabled();
  await page.getByRole('checkbox', { name: 'Enable Go target' }).uncheck();
  await page.getByRole('button', { name: 'Close dialog' }).click();

  await expect(page.locator('.palette-group-label', { hasText: 'Lists' })).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await page.getByLabel('Search nodes').fill('List');
  await expect(page.locator('.context-item', { hasText: 'List Push' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('select[aria-label="Target language"] option', { hasText: 'Go' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('checkbox', { name: 'Enable Lists pack' }).check();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.locator('.palette-group-label', { hasText: 'Lists' })).toHaveCount(1);
});

test('exports the diagram as SVG', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Export', exact: false }).first().click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export diagram as SVG' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.svg$/);
  const path = await download.path();
  const svg = readFileSync(path!, 'utf8');
  expect(svg).toContain('<svg');
  expect(svg).toContain('class="node"');
  expect(svg).not.toContain('NaN');
});

test('exports the diagram as PNG', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Export', exact: false }).first().click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export diagram as PNG' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.png$/);
  const path = await download.path();
  const bytes = readFileSync(path!);
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(bytes.length).toBeGreaterThan(1000);
});

test('an edited source applies to the graph and is one undo step away', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Source', exact: true }).click();
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('def main() -> None:');
  await page.keyboard.press('Enter');
  await page.keyboard.type('    print("from e2e")');
  await expect(page.locator('.source-state')).toContainText('UNSAVED CHANGES');
  await page.getByRole('button', { name: 'Apply to Graph' }).click();
  await expect(page.locator('.toasts, .toast').first()).toBeVisible();
  await page.getByRole('button', { name: 'Graph', exact: true }).click();
  await expect(page.locator('.react-flow__node', { hasText: 'Print' })).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect.poll(() => nodeCount(page)).toBeGreaterThan(0);
});

test('an addon contributes a target and a theme, and disabled addons leave the picker', async ({ page }) => {
  await openApp(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  const lisp = page.getByRole('checkbox', { name: 'Enable Lisp Lite addon' });
  await expect(lisp).toBeChecked();
  await page.getByLabel('Theme', { exact: true }).selectOption('ember');
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()))
    .toBe('#f2704a');

  await page.locator('select[aria-label="Target language"]').selectOption('lisp-lite');
  await expect(page.locator('.code-panel-file')).toContainText('main.lisp');
  await expect(page.locator('.code-preview .cm-content')).toContainText('(defn main ()');

  await page.getByRole('button', { name: 'Source', exact: true }).click();
  await expect(page.locator('.source-hint')).toContainText('emit-only');
  await expect(page.getByRole('button', { name: 'Apply to Graph' })).toBeDisabled();
  await page.getByRole('button', { name: 'Graph', exact: true }).click();

  await page.getByRole('button', { name: 'Settings' }).click();
  await lisp.click();
  await expect(lisp).toBeChecked();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.locator('select[aria-label="Target language"]')).toHaveValue('lisp-lite');

  await page.locator('select[aria-label="Target language"]').selectOption('python');
  await page.getByRole('button', { name: 'Settings' }).click();
  await lisp.uncheck();
  await page.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.locator('select[aria-label="Target language"] option', { hasText: 'Lisp Lite' })).toHaveCount(0);
});


test('opens a committed sample project', async ({ page }) => {
  await openApp(page);
  await page.locator('input[type="file"]').setInputFiles('samples/list-stats.schematic.json');
  await expect(page.locator('.project-name')).toHaveText('List stats');
  await expect(page.locator('.statusbar')).toContainText('Graph compiles');
  expect(await nodeCount(page)).toBeGreaterThan(0);
});
