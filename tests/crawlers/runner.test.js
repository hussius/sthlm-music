import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { crawlers, postprocessors, findCrawler } from '../../crawlers/registry.js';
import { parseArgs, main } from '../../crawlers/cli.js';
import { runPipeline, runWorker, projectRoot } from '../../crawlers/runner.js';

const productionOrder = [
  'ticketmaster', 'dice', 'klubbdod', 'stockholm-live', 'tickster', 'ra', 'technoistockholm',
  'stadsgarden', 'debaser', 'fylkingen', 'slakthusen', 'fasching', 'petsounds', 'nalen',
  'fallan', 'sodrateatern', 'ronnells', 'banan-kompaniet', 'berns', 'cirkus', 'stampen',
  'gamla-enskede-bryggeri', 'reimersholme', 'rosettas', 'slakthusetclub', 'gronalund',
  'geronimosfgt', 'konserthuset', 'fredagsmangel', 'gotalejon', 'bk', 'rival', 'underbron', 'broder-tuck',
];

test('registry preserves all 34 production crawlers and postprocessing order', () => {
  assert.deepEqual(crawlers.map((entry) => entry.id), productionOrder);
  assert.deepEqual(postprocessors.map((entry) => entry.id), ['prune', 'deduplicate', 'genres']);
  assert.equal(new Set([...crawlers, ...postprocessors].map((entry) => entry.id)).size, 37);
});

test('every registry module exists after build and exports the expected function', async () => {
  // Read source only: importing TS adapters may validate credentials.
  for (const entry of [...crawlers, ...postprocessors]) {
    const path = new URL(`../../crawlers/${entry.module}`, import.meta.url);
    await access(path);
    const source = await readFile(path, 'utf8');
    assert.match(source, new RegExp(`export (async )?function ${entry.exportName}\\(`));
  }
});

test('selection supports one source without postprocessing, plus all, list and dry-run', () => {
  assert.deepEqual(parseArgs(['nalen']).entries, [findCrawler('nalen')]);
  assert.deepEqual(parseArgs(['nalen']).stages, []);
  assert.equal(parseArgs([]).entries.length, 34);
  assert.equal(parseArgs(['--list']).list, true);
  assert.equal(parseArgs(['--dry-run']).dryRun, true);
  assert.throws(() => parseArgs(['missing']), /Unknown crawler/);
  assert.throws(() => parseArgs(['nalen', 'dice']), /Choose one/);
  assert.throws(() => parseArgs(['--misspelled']), /Unknown option/);
});

test('list/dry-run never invokes workers or requires credentials', async () => {
  for (const args of [['--list'], ['--dry-run'], ['nalen', '--dry-run'], ['--help']]) {
    await main(args, { run: () => assert.fail('Must not run crawlers'), log: () => {} });
  }
});

test('pipeline is sequential, continues after failure, then postprocesses in order', async () => {
  const calls = [];
  let running = 0;
  const results = await runPipeline(crawlers.slice(0, 3), postprocessors, {
    log: () => {},
    run: async (entry, options) => {
      assert.equal(running++, 0);
      calls.push(entry.id);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running--;
      if (entry.id === 'dice') throw new Error('test failure');
      if (postprocessors.includes(entry)) assert.equal(options.timeoutMs, 0);
      return { success: true };
    },
  });
  assert.deepEqual(calls, ['ticketmaster', 'dice', 'klubbdod', 'prune', 'deduplicate', 'genres']);
  assert.deepEqual(results.map((result) => result.success), [true, false, true]);
});

test('worker uses absolute entry point and project cwd; resolves once on close', async () => {
  let child;
  const resultPromise = runWorker(findCrawler('nalen'), { timeoutMs: 1000, spawnFn: (command, args, options) => {
    assert.equal(command, process.execPath);
    assert.ok(args[0].endsWith('/crawlers/worker.js'));
    assert.equal(args[1], 'nalen');
    assert.equal(options.cwd, projectRoot);
    child = new EventEmitter();
    return child;
  }});
  child.emit('close', 0, null);
  child.emit('error', new Error('late error'));
  assert.equal((await resultPromise).success, true);
});

test('timeout terminates worker and waits for close before proceeding', async () => {
  let killed = false;
  let closed = false;
  const result = await runWorker(findCrawler('nalen'), { timeoutMs: 5, spawnFn: () => {
    const child = new EventEmitter();
    child.kill = (signal) => {
      assert.equal(signal, 'SIGKILL');
      killed = true;
      setTimeout(() => { closed = true; child.emit('close', null, signal); }, 5);
    };
    return child;
  }});
  assert.equal(killed, true);
  assert.equal(closed, true);
  assert.equal(result.success, false);
});

test('compatibility entry point works from another working directory', () => {
  const output = execFileSync(process.execPath, [`${projectRoot}/crawl-all.js`, '--dry-run'], {
    cwd: '/tmp', encoding: 'utf8', env: { PATH: process.env.PATH },
  });
  assert.match(output, /ticketmaster/);
  assert.match(output, /broder-tuck/);
  assert.match(output, /Postprocessing: prune, deduplicate, genres/);
});

test('refresh and admin entry points remain compatible', async () => {
  const pkg = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.scripts['refresh-data'], 'node crawlers/refresh/refresh.js');
  assert.equal(pkg.scripts['crawl-all'], 'node crawl-all.js');
  const admin = await readFile(new URL('../../src/api/routes/admin.ts', import.meta.url), 'utf8');
  assert.match(admin, /crawlers\/refresh\/refresh\.js/);
});
