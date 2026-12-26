/** Production crawl order. Keep imports lazy so --list/--dry-run need no secrets or DB. */
export const crawlers = Object.freeze(
[
  {
    "id": "ticketmaster",
    "name": "Ticketmaster API",
    "module": "../dist/crawlers/ticketmaster.js",
    "exportName": "crawlTicketmaster"
  },
  {
    "id": "dice",
    "name": "DICE",
    "module": "../dist/crawlers/dice.js",
    "exportName": "crawlDICE"
  },
  {
    "id": "klubbdod",
    "name": "Klubb Död",
    "module": "../dist/crawlers/venues/klubbdod.js",
    "exportName": "crawlKlubbDod"
  },
  {
    "id": "stockholm-live",
    "name": "Stockholm Live (Avicii Arena + Annexet)",
    "module": "../dist/crawlers/venues/stockholm-live.js",
    "exportName": "crawlStockholmLive"
  },
  {
    "id": "tickster",
    "name": "Tickster",
    "module": "../dist/crawlers/venues/tickster.js",
    "exportName": "crawlTickster"
  },
  {
    "id": "ra",
    "name": "Resident Advisor",
    "module": "../dist/crawlers/venues/ra.js",
    "exportName": "crawlRA"
  },
  {
    "id": "technoistockholm",
    "name": "Techno i Stockholm",
    "module": "../dist/crawlers/venues/technoistockholm.js",
    "exportName": "crawlTechnoiStockholm"
  },
  {
    "id": "stadsgarden",
    "name": "Stadsgårdsterminalen (Kollektivet Livet)",
    "module": "./venues/stadsgarden.js",
    "exportName": "crawl"
  },
  {
    "id": "debaser",
    "name": "Debaser",
    "module": "./venues/debaser.js",
    "exportName": "crawl"
  },
  {
    "id": "fylkingen",
    "name": "Fylkingen",
    "module": "./venues/fylkingen.js",
    "exportName": "crawl"
  },
  {
    "id": "slakthusen",
    "name": "Slakthusen (all venues)",
    "module": "./venues/slakthusen.js",
    "exportName": "crawl"
  },
  {
    "id": "fasching",
    "name": "Fasching",
    "module": "./venues/fasching.js",
    "exportName": "crawl"
  },
  {
    "id": "petsounds",
    "name": "Pet Sounds",
    "module": "./venues/petsounds.js",
    "exportName": "crawl"
  },
  {
    "id": "nalen",
    "name": "Nalen",
    "module": "./venues/nalen.js",
    "exportName": "crawl"
  },
  {
    "id": "fallan",
    "name": "Fållan",
    "module": "./venues/fallan.js",
    "exportName": "crawl"
  },
  {
    "id": "sodrateatern",
    "name": "Södra Teatern",
    "module": "./venues/sodrateatern.js",
    "exportName": "crawl"
  },
  {
    "id": "ronnells",
    "name": "Rönnells Antikvariat",
    "module": "./venues/ronnells.js",
    "exportName": "crawl"
  },
  {
    "id": "banan-kompaniet",
    "name": "Banan-Kompaniet",
    "module": "./venues/banan-kompaniet.js",
    "exportName": "crawl"
  },
  {
    "id": "berns",
    "name": "Berns",
    "module": "./venues/berns.js",
    "exportName": "crawl"
  },
  {
    "id": "cirkus",
    "name": "Cirkus",
    "module": "./venues/cirkus.js",
    "exportName": "crawl"
  },
  {
    "id": "stampen",
    "name": "Stampen",
    "module": "./venues/stampen.js",
    "exportName": "crawl"
  },
  {
    "id": "gamla-enskede-bryggeri",
    "name": "Gamla Enskede Bryggeri",
    "module": "./venues/gamla-enskede-bryggeri.js",
    "exportName": "crawl"
  },
  {
    "id": "reimersholme",
    "name": "Reimersholme",
    "module": "./venues/reimersholme.js",
    "exportName": "crawl"
  },
  {
    "id": "rosettas",
    "name": "Rosettas",
    "module": "./venues/rosettas.js",
    "exportName": "crawl"
  },
  {
    "id": "slakthusetclub",
    "name": "Slakthusetclub",
    "module": "./venues/slakthusetclub.js",
    "exportName": "crawl"
  },
  {
    "id": "gronalund",
    "name": "Gröna Lund",
    "module": "./venues/gronalund.js",
    "exportName": "crawl"
  },
  {
    "id": "geronimosfgt",
    "name": "Geronimos FGT",
    "module": "./venues/geronimosfgt.js",
    "exportName": "crawl"
  },
  {
    "id": "konserthuset",
    "name": "Konserthuset",
    "module": "./venues/konserthuset.js",
    "exportName": "crawl"
  },
  {
    "id": "fredagsmangel",
    "name": "Fredagsmangel",
    "module": "./venues/fredagsmangel.js",
    "exportName": "crawl"
  },
  {
    "id": "gotalejon",
    "name": "Göta Lejon",
    "module": "./venues/gotalejon.js",
    "exportName": "crawl"
  },
  {
    "id": "bk",
    "name": "B-K",
    "module": "./venues/bk.js",
    "exportName": "crawl"
  },
  {
    "id": "rival",
    "name": "Rival",
    "module": "./venues/rival.js",
    "exportName": "crawl"
  },
  {
    "id": "underbron",
    "name": "Under Bron",
    "module": "./venues/underbron.js",
    "exportName": "crawl"
  },
  {
    "id": "broder-tuck",
    "name": "Broder Tuck",
    "module": "./venues/broder-tuck.js",
    "exportName": "crawl"
  }
].map(Object.freeze));

export const postprocessors = Object.freeze([
  { id: 'prune', name: 'Non-concert pruning', module: '../dist/non-concert-pruning.js', exportName: 'pruneNonConcertEvents' },
  { id: 'deduplicate', name: 'Duplicate consolidation', module: '../dist/deduplication/consolidate-duplicates.js', exportName: 'consolidateDuplicateEvents' },
  { id: 'genres', name: 'Genre inference', module: '../dist/genre-inference.js', exportName: 'inferGenres' },
].map(Object.freeze));

export function findCrawler(id) {
  const crawler = crawlers.find((item) => item.id === id);
  if (!crawler) throw new Error(`Unknown crawler "${id}". Use --list to see valid names.`);
  return crawler;
}

export async function invoke(entry) {
  const module = await import(new URL(entry.module, import.meta.url).href);
  if (typeof module[entry.exportName] !== 'function') {
    throw new Error(`${entry.id}: missing export ${entry.exportName}`);
  }
  return module[entry.exportName]();
}
