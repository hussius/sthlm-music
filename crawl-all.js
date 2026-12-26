#!/usr/bin/env node
// Compatibility entry point for npm run crawl-all and POST /admin/refresh.
import { main } from './crawlers/cli.js';
await main(process.argv.slice(2));
