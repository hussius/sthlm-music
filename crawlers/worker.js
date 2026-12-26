// Internal process entry point. Do not import this from an API or another crawler.
import dotenv from 'dotenv';
import { crawlers, postprocessors, invoke } from './registry.js';
import { projectRoot } from './runner.js';
import { resolve } from 'node:path';
import { verifyStagingConnection } from './refresh/isolation.js';

dotenv.config({ path: resolve(projectRoot, '.env.local') });
const entry = [...crawlers, ...postprocessors].find((item) => item.id === process.argv[2]);
if (!entry) {
  console.error('Unknown worker operation');
  process.exit(1);
}
if (process.env.REFRESH_STAGED === '1') {
  try {
    await verifyStagingConnection(process.env.DATABASE_URL, process.env.REFRESH_SCHEMA, process.env.REFRESH_EXPECTED_BRANCH_ID || null);
  } catch (error) {
    console.error('Staging isolation verification failed; refusing crawler execution.');
    process.exit(78);
  }
}
try {
  const result = await invoke(entry);
  if (result !== undefined) console.log(result);
  // Imported TS crawlers keep a shared DB pool; this isolated worker is finished.
  if (process.env.REFRESH_STAGED === '1' && crawlers.includes(entry)) {
    // Distinguish graceful partial nonempty results from empty/ambiguous
    // reports and crashes. Only the former can contribute positive rows.
    if (!Number.isSafeInteger(result?.success) || result.success < 0 ||
        !Number.isSafeInteger(result?.failed) || result.failed < 0 ||
        (result.excluded !== undefined && (!Number.isSafeInteger(result.excluded) || result.excluded < 0))) {
      console.error('Invalid crawler result counters; refusing observations');
      process.exit(1);
    }
    const exit = result.success === 0 ? 3 : result.failed === 0 ? 0 : 2;
    console.log(JSON.stringify({event:'source_report',crawler:entry.id,success:result.success,failed:result.failed,excluded:result.excluded??0,status:exit===0?'complete':exit===2?'partial':'empty'}));
    process.exit(exit);
  }
  process.exit(0);
} catch (error) {
  console.error(`${entry.name} failed:`, error);
  process.exit(1);
}
