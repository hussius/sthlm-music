/**
 * Venue crawlers index.
 *
 * Exports all 13 priority venue crawlers and convenience functions.
 *
 * Usage:
 * ```typescript
 * import { crawlAllVenues } from './crawlers/venues/index.js';
 * const result = await crawlAllVenues();
 * ```
 */

export { crawlKollektivetLivet } from './kollektivet-livet.js';
export { crawlSlaktkyrkan } from './slaktkyrkan.js';
export { crawlHus7 } from './hus7.js';
export { crawlFasching } from './fasching.js';
export { crawlNalen } from './nalen.js';
export { crawlFylkingen } from './fylkingen.js';
export { crawlSlakthuset } from './slakthuset.js';
export { crawlFallan } from './fallan.js';
export { crawlLandet } from './landet.js';
export { crawlMosebacke } from './mosebacke.js';
export { crawlKagelbanan } from './kagelbanan.js';
export { crawlPetSounds } from './pet-sounds.js';
export { crawlDebaser } from './debaser.js';
export { crawlKlubbDod } from './klubbdod.js';
export { crawlStockholmLive } from './stockholm-live.js';
export { crawlTickster } from './tickster.js';
export { crawlRA } from './ra.js';
export { crawlTechnoiStockholm } from './technoistockholm.js';

/**
 * Crawl all venues sequentially.
 *
 * Process:
 * - Runs each venue crawler in sequence (avoid overwhelming small sites)
 * - Catches errors so one failed venue doesn't stop others
 * - Aggregates success/failed counts across all venues
 * - Logs summary at completion
 *
 * @returns Aggregated { success, failed } counts across all venues
 */
// Keep this older library API for callers using its broader TS venue set.
// Production CLI coverage is defined only in crawlers/registry.js.
type CrawlResult = { success: number; failed: number };
const runJsCrawler = async (id: string): Promise<CrawlResult> => {
  const registryPath = '../../../crawlers/registry.js';
  const registry = await import(registryPath) as {
    findCrawler: (id: string) => unknown;
    invoke: (entry: unknown) => Promise<CrawlResult>;
  };
  return registry.invoke(registry.findCrawler(id));
};

export async function crawlAllVenues() {
  const crawlers = [
    // TypeScript crawlers (13)
    { name: 'Kollektivet Livet', fn: async () => (await import('./kollektivet-livet.js')).crawlKollektivetLivet() },
    { name: 'Slaktkyrkan', fn: async () => (await import('./slaktkyrkan.js')).crawlSlaktkyrkan() },
    { name: 'Hus 7', fn: async () => (await import('./hus7.js')).crawlHus7() },
    { name: 'Fasching', fn: async () => (await import('./fasching.js')).crawlFasching() },
    { name: 'Nalen', fn: async () => (await import('./nalen.js')).crawlNalen() },
    { name: 'Fylkingen', fn: async () => (await import('./fylkingen.js')).crawlFylkingen() },
    { name: 'Slakthuset', fn: async () => (await import('./slakthuset.js')).crawlSlakthuset() },
    { name: 'Fållan', fn: async () => (await import('./fallan.js')).crawlFallan() },
    { name: 'Landet', fn: async () => (await import('./landet.js')).crawlLandet() },
    { name: 'Mosebacke', fn: async () => (await import('./mosebacke.js')).crawlMosebacke() },
    { name: 'Kägelbanan', fn: async () => (await import('./kagelbanan.js')).crawlKagelbanan() },
    { name: 'Pet Sounds', fn: async () => (await import('./pet-sounds.js')).crawlPetSounds() },
    { name: 'Debaser', fn: async () => (await import('./debaser.js')).crawlDebaser() },
    { name: 'Klubb Död', fn: async () => (await import('./klubbdod.js')).crawlKlubbDod() },
    { name: 'Stockholm Live (Avicii Arena + Annexet)', fn: async () => (await import('./stockholm-live.js')).crawlStockholmLive() },
    { name: 'Tickster', fn: async () => (await import('./tickster.js')).crawlTickster() },
    { name: 'Resident Advisor', fn: async () => (await import('./ra.js')).crawlRA() },
    { name: 'Techno i Stockholm', fn: async () => (await import('./technoistockholm.js')).crawlTechnoiStockholm() },
    // JavaScript crawlers (26) — loaded via runJsCrawler to bypass TS7016
    { name: 'Stadsgårdsterminalen', fn: () => runJsCrawler('stadsgarden') },
    { name: 'Debaser (JS)', fn: () => runJsCrawler('debaser') },
    { name: 'Fylkingen (JS)', fn: () => runJsCrawler('fylkingen') },
    { name: 'Slakthusen (all venues)', fn: () => runJsCrawler('slakthusen') },
    { name: 'Fasching (JS)', fn: () => runJsCrawler('fasching') },
    { name: 'Pet Sounds (JS)', fn: () => runJsCrawler('petsounds') },
    { name: 'Nalen (JS)', fn: () => runJsCrawler('nalen') },
    { name: 'Fållan (JS)', fn: () => runJsCrawler('fallan') },
    { name: 'Södra Teatern', fn: () => runJsCrawler('sodrateatern') },
    { name: 'Rönnells', fn: () => runJsCrawler('ronnells') },
    { name: 'Banan-Kompaniet', fn: () => runJsCrawler('banan-kompaniet') },
    { name: 'Berns', fn: () => runJsCrawler('berns') },
    { name: 'Cirkus', fn: () => runJsCrawler('cirkus') },
    { name: 'Stampen', fn: () => runJsCrawler('stampen') },
    { name: 'Gamla Enskede Bryggeri', fn: () => runJsCrawler('gamla-enskede-bryggeri') },
    { name: 'Reimersholme', fn: () => runJsCrawler('reimersholme') },
    { name: 'Rosettas', fn: () => runJsCrawler('rosettas') },
    { name: 'Slakthusetclub', fn: () => runJsCrawler('slakthusetclub') },
    { name: 'Gröna Lund', fn: () => runJsCrawler('gronalund') },
    { name: 'Geronimos FGT', fn: () => runJsCrawler('geronimosfgt') },
    { name: 'Konserthuset', fn: () => runJsCrawler('konserthuset') },
    { name: 'Fredagsmangel', fn: () => runJsCrawler('fredagsmangel') },
    { name: 'Göta Lejon', fn: () => runJsCrawler('gotalejon') },
    { name: 'B-K', fn: () => runJsCrawler('bk') },
    { name: 'Rival', fn: () => runJsCrawler('rival') },
    { name: 'Under Bron', fn: () => runJsCrawler('underbron') },
  ];

  const results = [];
  for (const crawler of crawlers) {
    try {
      console.log(`\nCrawling ${crawler.name}...`);
      const result = await crawler.fn();
      results.push(result);
      console.log(`${crawler.name}: ${result.success} success, ${result.failed} failed`);
    } catch (error) {
      console.error(`${crawler.name} failed:`, error instanceof Error ? error.message : String(error));
      results.push({ success: 0, failed: 1 });
    }
  }

  const totals = results.reduce(
    (acc, r) => ({ success: acc.success + r.success, failed: acc.failed + r.failed }),
    { success: 0, failed: 0 }
  );

  console.log(`\nAll venues crawled: ${totals.success} success, ${totals.failed} failed`);
  return totals;
}
