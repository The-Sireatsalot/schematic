/* Generate (or check) docs/capabilities.md from the language and node registries.
 *
 *   bun scripts/gen-docs.ts           # write the file
 *   bun scripts/gen-docs.ts --check   # fail when the committed file has drifted
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CAPABILITIES_DOC_PATH, renderCapabilitiesDoc } from '../src/languages/capabilities';

const path = join(process.cwd(), CAPABILITIES_DOC_PATH);
const content = renderCapabilitiesDoc();

if (process.argv.includes('--check')) {
  if (!existsSync(path)) {
    console.error(`${CAPABILITIES_DOC_PATH} is missing; run bun run docs.`);
    process.exit(1);
  }
  const current = readFileSync(path, 'utf8');
  if (current !== content) {
    console.error(`${CAPABILITIES_DOC_PATH} is out of date; run bun run docs (it is generated).`);
    process.exit(1);
  }
  console.log(`capabilities docs match the registries (${CAPABILITIES_DOC_PATH})`);
} else {
  writeFileSync(path, content);
  console.log(`wrote ${CAPABILITIES_DOC_PATH}`);
}
