#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { crawlers, findCrawler, postprocessors } from './registry.js';
import { runPipeline } from './runner.js';

export function parseArgs(args) {
  const flags = new Set(args.filter((arg) => arg.startsWith('--')));
  const supported = new Set(['--list', '--dry-run', '--help']);
  for (const flag of flags) {
    if (!supported.has(flag)) throw new Error(`Unknown option: ${flag}`);
  }
  const names = args.filter((arg) => !arg.startsWith('--'));
  if (names.length > 1) throw new Error('Choose one crawler name, or all.');
  const name = names[0] || 'all';
  return {
    entries: name === 'all' ? crawlers : [findCrawler(name)],
    stages: name === 'all' ? postprocessors : [],
    list: flags.has('--list'),
    dryRun: flags.has('--dry-run'),
    help: flags.has('--help'),
  };
}

export async function main(args, { run = runPipeline, log = console.log } = {}) {
  try {
    const options = parseArgs(args);
    if (options.help) {
      log('Usage: npm run crawl -- [all|crawler-name] [--list|--dry-run]');
      log('Single crawlers do not clear data or run postprocessing. All runs the daily pipeline without clearing data.');
      return;
    }
    if (options.list || options.dryRun) {
      for (const entry of options.entries) log(`${entry.id}\t${entry.name}`);
      if (options.dryRun) {
        log(`Postprocessing: ${options.stages.map((stage) => stage.id).join(', ') || 'none'}`);
        log('Dry run only: no network requests, database writes or AI calls.');
      }
      return;
    }
    const results = await run(options.entries, options.stages);
    // Keep best-effort full-crawl behavior; individual failures are useful to shell callers.
    if (options.entries.length === 1 && results.some((result) => !result.success)) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
