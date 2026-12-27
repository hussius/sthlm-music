import { randomUUID } from 'node:crypto';
import { classifySimilarity, hasSameSource, mergeTicketSources, scoreEventSimilarity, stockholmDayKey } from '../../dist/deduplication/canonical.js';

const DAY = 86400000;
export function limits(env = process.env) {
  const integer = (name, fallback, min, max) => {
    const value = Number(env[name] ?? fallback);
    if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`);
    return value;
  };
  return {
    months: integer('REFRESH_FUTURE_MONTHS', 12, 1, 24),
    graceDays: integer('REFRESH_STALE_GRACE_DAYS', 7, 1, 30),
    maxEvents: integer('REFRESH_MAX_EVENTS', 10000, 1, 100000),
    maxObservations: integer('REFRESH_MAX_OBSERVATIONS', 30000, 1, 100000),
  };
}
export function windowFor(now, config) {
  // Sweden calendar day, including tonight; horizon in calendar months, clamped to end of month.
  const start = stockholmDayKey(now);
  const [year, month, day] = start.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 1 + config.months + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(year, month - 1 + config.months, Math.min(day,last))).toISOString().slice(0,10);
  return { start, end };
}
export function inWindow(row, window) {
  const date = new Date(row.date);
  return Number.isFinite(date.getTime()) && stockholmDayKey(date) >= window.start && stockholmDayKey(date) <= window.end;
}
const same = (a,b) => hasSameSource(a,b) ||
  (a.venue === b.venue && new Date(a.date).getTime() === new Date(b.date).getTime()) ||
  (stockholmDayKey(a.date) === stockholmDayKey(b.date) && classifySimilarity(scoreEventSimilarity(a,b)) === 'duplicate');
export const sourceKey = (row) => JSON.stringify([row.source_platform ?? row.sourcePlatform, row.source_id ?? row.sourceId]);
/** The deployed Neon schema stores JSON arrays as TEXT, while new schemas
 * may use JSONB. Decode both representations; malformed values must abort
 * publication rather than silently erase ticket links. Never log the JSON. */
export function decodeTicketSources(value) {
  let decoded=value;
  if(typeof decoded==='string') {
    try { decoded=JSON.parse(decoded); }
    catch { throw new Error('Invalid ticket_sources JSON; refusing publication'); }
  }
  if(!Array.isArray(decoded))throw new Error('Invalid ticket_sources: expected JSON array; refusing publication');
  for(const entry of decoded) {
    if(!entry || typeof entry!=='object' || Array.isArray(entry) ||
       typeof entry.platform!=='string' || !entry.platform.trim() ||
       typeof entry.url!=='string' || !entry.url.trim() ||
       (entry.addedAt!==undefined && typeof entry.addedAt!=='string')) {
      throw new Error('Invalid ticket source entry; refusing publication');
    }
  }
  return decoded;
}
export function fromSql(row) {
  const { id, name, artist, venue, date, time, genre, organizer, price } = row;
  return { id,name,artist,venue,date:new Date(date).toISOString(),time:time??null,genre,organizer:organizer??null,price:price??null,
    ticketSources:decodeTicketSources(row.ticket_sources??row.ticketSources),sourceId:row.source_id??row.sourceId,sourcePlatform:row.source_platform??row.sourcePlatform };
}
// Payload does not include nightly generated timestamps or temporary UUIDs.
export function stablePayload(row) {
  return {name:row.name, artist:row.artist, venue:row.venue, date:new Date(row.date).toISOString(), time:row.time??null,
    genre:row.genre, organizer:row.organizer??null, price:row.price??null, sourceId:row.sourceId, sourcePlatform:row.sourcePlatform,
    ticketSources:decodeTicketSources(row.ticketSources).map(({platform,url})=>({platform,url})).sort((a,b)=>a.url.localeCompare(b.url)||a.platform.localeCompare(b.platform)) };
}
export function updateObservations(previous, crawler, rows, complete, now, config, window) {
  const entries = new Map(previous.filter(o=>inWindow(o.payload,window)).map(o=>[JSON.stringify([o.crawler,o.source_key]),o]));
  const seen = new Set();
  for(const row of rows.filter(r=>inWindow(r,window))) {
    const key=sourceKey(row), id=JSON.stringify([crawler,key]);
    // Source IDs are contractually expected; collision is a safe failure, not silent truncation.
    if(seen.has(id)) throw new Error(`Duplicate source key in ${crawler}`);
    seen.add(id);
    const old=entries.get(id)?.payload;
    // Partial results may add/update positive records, but a missing optional
    // detail or ticket URL is not evidence that the old value stopped existing.
    const incoming=!complete&&old?{...row,
      time:row.time||(new Date(row.date).getTime()===new Date(old.date).getTime()?old.time:null),
      price:row.price||old.price,organizer:row.organizer||old.organizer,
      genre:row.genre==='other'&&contentKey(row)===contentKey(old)?old.genre:row.genre,
      ticketSources:mergeTicketSources(old.ticketSources,row.ticketSources),
    }:row;
    entries.set(id,{crawler,source_key:key,payload:stablePayload(incoming),missing_since:null});
  }
  if(complete) for(const [id,o] of entries) {
    if(o.crawler!==crawler || seen.has(id)) continue;
    if(o.missing_since && now.getTime()-new Date(o.missing_since).getTime()>=config.graceDays*DAY) entries.delete(id);
    else if(!o.missing_since) entries.set(id,{...o,missing_since:now.toISOString()});
  }
  if(entries.size>config.maxObservations) throw new Error(`Observation cap ${config.maxObservations} exceeded; retaining previous publication`);
  return [...entries.values()];
}
const contentKey = row=>JSON.stringify([row.name,row.artist,row.venue,row.organizer]);
const canonicalKey = row=>JSON.stringify([row.venue,new Date(row.date).toISOString()]);
function mergeRows(a,b) {
  // Keep the first known event, enrich missing fields and combine ticket URLs.
  // A later matching observation does not overwrite an authoritative existing schedule.
  return {...a, time:a.time||b.time, genre:a.genre!=='other'?a.genre:b.genre,
    organizer:a.organizer||b.organizer,price:a.price||b.price,ticketSources:mergeTicketSources(a.ticketSources,b.ticketSources)};
}
export function canonicalize(observations, existing, config) {
  const rows=[];
  // Group by day for fuzzy comparison. Only an exact source key can identify
  // a reschedule across days; calendar/home URLs are not global identifiers.
  const exact=new Map(), byDay=new Map(), sources=new Map();
  const groupSources=[];
  for(const o of [...observations].sort((a,b)=>Number(!!a.missing_since)-Number(!!b.missing_since))) {
    const r=o.payload;
    const day=stockholmDayKey(r.date); const key=canonicalKey(r);
    const index=sources.get(sourceKey(r))??exact.get(key)??(byDay.get(day)||[]).find(i=>same(rows[i],r));
    let i=index;
    if(i===undefined){i=rows.length; rows.push({...r}); groupSources.push(new Set()); byDay.set(day,[...(byDay.get(day)||[]),i]);}
    else rows[i]=mergeRows(rows[i],r);
    exact.set(key,i);sources.set(sourceKey(r),i);groupSources[i].add(sourceKey(r));
    if(rows.length>config.maxEvents) throw new Error(`Event cap ${config.maxEvents} exceeded; retaining previous publication`);
  }
  // Reserve exact source identities (including merged aliases) before fuzzy
  // fallback. Otherwise an early fuzzy match can steal another event's UUID.
  const used = new Set(), matched = new Map();
  const oldRows=[...existing].sort((a,b)=>a.id.localeCompare(b.id));
  for(const [i,r] of rows.entries()){
    const options=oldRows.filter(e=>!used.has(e.id)&&groupSources[i].has(sourceKey(e)));
    const old=options.find(e=>canonicalKey(e)===canonicalKey(r))??options.find(e=>hasSameSource(e,r))??options[0];
    if(old){used.add(old.id);matched.set(i,old);}
  }
  const result=rows.map((r,i)=>{
    const old=matched.get(i)??oldRows.find(e=>!used.has(e.id)&&canonicalKey(e)===canonicalKey(r))??oldRows.find(e=>!used.has(e.id)&&same(e,r));
    if(old)used.add(old.id);
    return {...r,id:old?.id??randomUUID(),genre:r.genre==='other'&&old&&contentKey(old)===contentKey(r)?old.genre:r.genre};
  });
  return result;
}
export function publication(candidates, previous, markers, complete, now, config, window) {
  const result=[...candidates]; const ids=new Set(candidates.map(r=>r.id)); const newMarkers=[], removals=[];
  const identity=r=>({id:r.id,name:r.name,venue:r.venue,date:new Date(r.date).toISOString(),sourcePlatform:r.sourcePlatform,sourceId:r.sourceId});
  for(const row of candidates)newMarkers.push({event_id:row.id,managed:true,missing_since:null});
  for(const row of previous) {
    if(ids.has(row.id))continue;
    if(!inWindow(row,window)){removals.push({row:identity(row),reason:stockholmDayKey(row.date)<window.start?'past':'beyond_horizon'});continue;}
    const replacement=candidates.find(r=>same(r,row));
    if(replacement){removals.push({row:identity(row),reason:hasSameSource(replacement,row)?'same_source':canonicalKey(replacement)===canonicalKey(row)?'same_venue_date_slot':'similarity_match',replacement:identity(replacement)});continue;}
    const marker=markers.find(m=>m.event_id===row.id);
    if(marker?.managed){removals.push({row:identity(row),reason:'managed_absent_or_filtered'});continue;}
    // Bootstrap old live data without deleting it on partial first refresh.
    const since=marker?.missing_since??(complete?now.toISOString():null);
    if(complete&&since&&now.getTime()-new Date(since).getTime()>=config.graceDays*DAY){removals.push({row:identity(row),reason:'legacy_grace_expired'});continue;}
    result.push(row);newMarkers.push({event_id:row.id,managed:false,missing_since:since});
  }
  if(result.length>config.maxEvents)throw new Error(`Publication cap ${config.maxEvents} exceeded; retaining previous publication`);
  const unique=new Set(result.map(canonicalKey));if(unique.size!==result.length)throw new Error('Duplicate venue/date in publication');
  return {rows:result,markers:newMarkers,removals};
}

export function auditPublication(plan,previous,observations,reviews,window,{firstPublication,partial,guardAll=false,approved=[],postprocessorDrops=new Map()}) {
  const old=new Map(previous.map(r=>[r.id,r])), next=new Map(plan.rows.map(r=>[r.id,r]));
  const observedSources=new Set(observations.map(o=>sourceKey(o.payload)));
  const inWindowRemovals=plan.removals.filter(r=>!['past','beyond_horizon'].includes(r.reason)).map(r=>({...r,observedSourceStillPresent:observedSources.has(sourceKey(r.row)),postprocessor:postprocessorDrops.get(r.row.id)??null}));
  // Detect accidental UUID reuse for a different date without exact source evidence.
  const unverifiedDateMoves=plan.rows.filter(r=>old.has(r.id)&&stockholmDayKey(old.get(r.id).date)!==stockholmDayKey(r.date)&&!hasSameSource(old.get(r.id),r)).map(r=>({id:r.id,before:{name:old.get(r.id).name,venue:old.get(r.id).venue,date:old.get(r.id).date},after:{name:r.name,venue:r.venue,date:r.date}}));
  const blocked=(firstPublication||guardAll)&&(inWindowRemovals.some(r=>!approved.includes(r.row.id))||unverifiedDateMoves.length>0);
  return {event:'refresh_removal_audit',window,baselineEvents:previous.length,plannedEvents:plan.rows.length,observations:observations.length,partial,firstPublication,retained:plan.rows.filter(r=>old.has(r.id)).length,newEvents:plan.rows.filter(r=>!old.has(r.id)).length,pastRemoved:plan.removals.filter(r=>r.reason==='past').length,beyondHorizonRemoved:plan.removals.filter(r=>r.reason==='beyond_horizon').length,inWindowRemovals,unverifiedDateMoves,reviewRowsLost:reviews.filter(r=>!next.has(r.event_id_1)||!next.has(r.event_id_2)).map(r=>r.id),blocked};
}

export function approvedRemovalIds(env=process.env){
  const raw=env.REFRESH_APPROVED_IN_WINDOW_REMOVALS??'';
  if(!raw)return [];
  const ids=raw.split(',');
  if(ids.some(id=>!(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)))||new Set(ids).size!==ids.length)throw new Error('Invalid REFRESH_APPROVED_IN_WINDOW_REMOVALS (expected distinct comma-separated event UUIDs)');
  return ids;
}
