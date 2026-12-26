// Internal process entry point. Do not import this from an API or another crawler.
import dotenv from 'dotenv';
import { crawlers, postprocessors, invoke } from './registry.js';
import { projectRoot } from './runner.js';
import { resolve } from 'node:path';

dotenv.config({ path: resolve(projectRoot, '.env.local') });
const entry = [...crawlers, ...postprocessors].find((item) => item.id === process.argv[2]);
if (!entry) {
  console.error('Unknown worker operation');
  process.exit(1);
}
try {
  const result = await invoke(entry);
  if (result !== undefined) console.log(result);
  // Imported TS crawlers keep a shared DB pool; this isolated worker is finished.
  if (process.env.REFRESH_STAGED === '1' && crawlers.includes(entry)) {
    // Empty or partial reports cannot prove a source disappeared.
    process.exit(result?.success > 0 && result?.failed === 0 ? 0 : 2);
  }
  process.exit(0);
} catch (error) {
  console.error(`${entry.name} failed:`, error);
  process.exit(1);
}
