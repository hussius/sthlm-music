import postgres from 'postgres';
import dotenv from 'dotenv';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { crawlers, postprocessors } from '../registry.js';
import { runWorker, projectRoot } from '../runner.js';
import { stagingUrl, verifyStagingConnection } from './isolation.js';
import { limits, windowFor, inWindow, updateObservations, canonicalize, publication, stablePayload, fromSql, auditPublication, approvedRemovalIds } from './policy.js';

import { previewTarget, readPreviewBaseline, readSnapshot } from './preview.js';

dotenv.config({path:resolve(projectRoot,'.env.local')});
const preview=process.argv.includes('--preview');
if(preview&&process.argv.includes('--prepare'))throw new Error('Preview cannot prepare a database');
if(!preview&&(process.env.REFRESH_PREVIEW_BASELINE_URL||process.env.REFRESH_PREVIEW_BASELINE_BRANCH_ID))throw new Error('Preview baseline variables require --preview; refusing publication');
const approved=approvedRemovalIds();
const guardAll=process.env.REFRESH_BLOCK_IN_WINDOW_REMOVALS==='1';
const lockKey=674203851;
const config=limits();
const url=new URL(process.env.REFRESH_DATABASE_URL||process.env.DATABASE_URL||'');
if(url.hostname.includes('-pooler'))throw new Error('Bounded refresh needs a direct database URL in REFRESH_DATABASE_URL (session advisory lock)');
if(process.env.DATABASE_URL){
  const live=new URL(process.env.DATABASE_URL);
  // Accept Neon's direct/pooled host pair, but never silently refresh another database.
  if(live.hostname.replace('-pooler','')!==url.hostname||live.pathname!==url.pathname||live.port!==url.port)throw new Error('REFRESH_DATABASE_URL does not match the application database');
}
// Never accept externally supplied search_path/options for this privileged operation.
url.searchParams.delete('search_path');url.searchParams.delete('options');
const target=preview?previewTarget(url,process.env):null;
const sql=postgres(url.toString(),{max:1,idle_timeout:null,max_lifetime:null,connect_timeout:30,connection:{search_path:'public'}});
const schema='sthlm_stage_'+randomBytes(8).toString('hex');
const concurrency=Number(process.env.REFRESH_BROWSER_CONCURRENCY??'2');
if(!Number.isInteger(concurrency)||concurrency<1||concurrency>5)throw new Error('Invalid REFRESH_BROWSER_CONCURRENCY (1–5)');
const stageUrl=stagingUrl(url,schema);
const env={...process.env,DATABASE_URL:stageUrl.toString(),REFRESH_DATABASE_URL:'',ANTHROPIC_API_KEY:'',REFRESH_STAGED:'1',REFRESH_SCHEMA:schema,CRAWL_CONCURRENCY:String(concurrency)};
env.REFRESH_PREVIEW_BASELINE_URL='';env.REFRESH_PREVIEW_BASELINE_BRANCH_ID='';
let session,locked=false,created=false;
const table=(name)=>sql(`${schema}.${name}`);
const now=new Date(),window=windowFor(now,config);
const columns=['id','name','artist','venue','date','time','genre','organizer','price','ticket_sources','source_id','source_platform'];
const toSql=(r,old)=>({id:r.id,name:r.name,artist:r.artist,venue:r.venue,date:r.date,time:r.time,genre:r.genre,organizer:r.organizer,price:r.price,ticket_sources:r.ticketSources.map(s=>({...s,addedAt:old?.ticketSources?.find(t=>t.url===s.url)?.addedAt||s.addedAt||now.toISOString()})),source_id:r.sourceId,source_platform:r.sourcePlatform});
const batch=(rows,size=100)=>Array.from({length:Math.ceil(rows.length/size)},(_,i)=>rows.slice(i*size,(i+1)*size));
let pid;
async function verifyLock(){const [r]=await session`SELECT pg_backend_pid() AS pid`;if(r.pid!==pid)throw new Error('Refresh connection lost; refusing to publish');}
async function resetStage(){await session`TRUNCATE ${table('review_queue')}, ${table('events')}`;await session`UPDATE ${table('budget')} SET used=0, hard_limit=${config.maxObservations}`;}
try {
  session=await sql.reserve();
  const [lock]=await session`SELECT pg_try_advisory_lock(${lockKey}) AS locked, pg_backend_pid() AS pid, current_setting('neon.branch_id',true) AS branch`;
  if(!lock.locked){console.log('Another refresh is running; skipped');process.exitCode=2;}else{
    locked=true;pid=lock.pid;
    if(process.env.REFRESH_EXPECTED_BRANCH_ID && lock.branch!==process.env.REFRESH_EXPECTED_BRANCH_ID)throw new Error('Refresh branch identity mismatch');
    if(lock.branch)env.REFRESH_EXPECTED_BRANCH_ID=lock.branch;
    if(process.argv.includes('--prepare')){
      await session.unsafe(await readFile(new URL('./schema.sql',import.meta.url),'utf8')).simple();
      console.log('Bounded refresh schema prepared');
    }else{
      const [ready]=await session`SELECT to_regclass('sthlm_refresh.observations') IS NOT NULL AS ready`;
      if(!ready.ready)throw new Error('Refresh schema missing. Run npm run db:prepare-refresh once against the correct database.');
      const orphaned=await session`SELECT nspname FROM pg_namespace WHERE nspname LIKE 'sthlm_stage_%'`;
      if(orphaned.length)throw new Error('Abandoned refresh scratch schema exists; inspect and remove it before another run');
      // Read the independently verified baseline before any scratch writes.
      const previewSnapshot=preview?await readPreviewBaseline(target,session,config):null;
      // Unique schema: lock loss cannot make workers write to a different refresh's scratch.
      await session`CREATE SCHEMA ${sql(schema)}`;created=true;
      await session`CREATE TABLE ${table('events')} (LIKE public.events INCLUDING ALL)`;
      await session`CREATE TABLE ${table('review_queue')} (LIKE public.review_queue INCLUDING ALL)`;
      await session`ALTER TABLE ${table('review_queue')} ADD FOREIGN KEY (event_id_1) REFERENCES ${table('events')}(id) ON DELETE CASCADE, ADD FOREIGN KEY (event_id_2) REFERENCES ${table('events')}(id) ON DELETE CASCADE`;
      await session`CREATE TABLE ${table('budget')} (singleton boolean PRIMARY KEY CHECK(singleton), used int NOT NULL, hard_limit int NOT NULL)`;
      await session`INSERT INTO ${table('budget')} VALUES (true,0,${config.maxObservations})`;
      await session`CREATE TRIGGER refresh_row_budget AFTER INSERT ON ${table('events')} FOR EACH ROW EXECUTE FUNCTION sthlm_refresh.check_budget()`;
      // Verify effective startup schema, object identities and branch using the
      // same driver/URL each worker will use; workers repeat this check.
      await verifyStagingConnection(stageUrl.toString(),schema,lock.branch??null);
      let observations=previewSnapshot?previewSnapshot.observations:await session`SELECT crawler,source_key,payload,missing_since FROM sthlm_refresh.observations ORDER BY crawler,source_key LIMIT ${config.maxObservations+1}`;
      if(observations.length>config.maxObservations)throw new Error('Existing observation cap exceeded');
      const before=observations;observations=observations.filter(o=>inWindow(o.payload,window));
      let complete=true, usable=0;
      for(const entry of crawlers){
        await verifyLock();await resetStage();
        const result=await runWorker(entry,{env,sampleMemory:true});
        await verifyLock();
        if(result.code===78)throw new Error(`${entry.id}: staging isolation verification failed; aborting publication`);
        // Accept valid positive observations from a graceful partial worker;
        // never infer missing/expired offerings from an incomplete snapshot.
        const reportedComplete=result.code===0&&!result.timedOut;
        const partial=result.code===2&&!result.timedOut;
        const [budget]=await session`SELECT used,hard_limit FROM ${table('budget')}`;
        if(budget.used>=budget.hard_limit)throw new Error(`Staging budget exhausted in ${entry.id}; no publication`);
        if(!reportedComplete&&!partial){complete=false;console.warn(`${entry.id}: empty, crashed or failed; retaining prior observations`);continue;}
        const rows=(await session`SELECT * FROM ${table('events')}`).map(fromSql).filter(r=>inWindow(r,window));
        const healthy=reportedComplete&&rows.length>0;
        complete&&=healthy;
        if(!rows.length){console.warn(`${entry.id}: no usable in-window rows; retaining prior observations`);continue;}
        if(!healthy)console.warn(`${entry.id}: partial; incorporating ${rows.length} observed records without inferring absence`);
        observations=updateObservations(observations,entry.id,rows,healthy,now,config,window);
        usable+=rows.length;
      }
      if(!usable)throw new Error('No usable events obtained; retaining previous publication');
      const snapshot=previewSnapshot??await readSnapshot(session,config);
      const {previous,markers,reviews,firstPublication}=snapshot;
      const order=new Map(crawlers.map((entry,i)=>[entry.id,i]));
      observations.sort((a,b)=>(order.get(a.crawler)??999)-(order.get(b.crawler)??999)||a.source_key.localeCompare(b.source_key));
      const candidates=canonicalize(observations,previous,config);
      await resetStage();
      for(const rows of batch(candidates.map(r=>toSql(r,previous.find(p=>p.id===r.id))))) {
        for(const row of rows)row.ticket_sources=sql.json(row.ticket_sources);
        await session`INSERT INTO ${table('events')} ${sql(rows,columns)}`;
      }
      const postprocessorDrops=new Map();let stagedIds=new Set(candidates.map(r=>r.id));
      for(const stage of postprocessors){
        const classifierStage=stage.id==='prune'||stage.id==='genres';
        const stageEnv=classifierStage?{...env,ANTHROPIC_API_KEY:process.env.ANTHROPIC_API_KEY||''}:env;
        const result=await runWorker(stage,{env:stageEnv,sampleMemory:true,timeoutMs:10*60*1000});
        if(!result.success)throw new Error(`${stage.id} failed; retaining previous publication`);
        const remaining=new Set((await session`SELECT id FROM ${table('events')}`).map(r=>r.id));
        for(const id of stagedIds)if(!remaining.has(id))postprocessorDrops.set(id,stage.id);
        stagedIds=remaining;
      }
      await verifyLock();
      const filtered=(await session`SELECT * FROM ${table('events')}`).map(fromSql).filter(r=>inWindow(r,window));
      const plan=publication(filtered,previous,markers,complete,now,config,window);
      if(!plan.rows.length)throw new Error('No events to publish; refusing empty publication');
      const audit=auditPublication(plan,previous,observations,reviews,window,{firstPublication,partial:!complete,guardAll,approved,postprocessorDrops});
      // Print every in-window removal before any write, even on a failed guard.
      console.log(JSON.stringify({...audit,preview,snapshotTime:previewSnapshot?.snapshotTime??null}));
      if(preview){
        console.log(JSON.stringify({event:'refresh_preview_complete',events:plan.rows.length,observations:observations.length,wouldBlock:audit.blocked,published:false}));
      }else{
      if(audit.blocked)throw new Error('Publication blocked: unapproved in-window removal(s); previous publication retained');
      const newIds=new Set(plan.rows.map(r=>r.id));
      const oldMap=new Map(previous.map(p=>[p.id,p]));
      const priorObs=new Map(before.map(o=>[JSON.stringify([o.crawler,o.source_key]),o]));
      const nextObs=new Map(observations.map(o=>[JSON.stringify([o.crawler,o.source_key]),o]));
      const oldMarkers=new Map(markers.map(m=>[m.event_id,m]));
      // Use explicit BEGIN/ROLLBACK on the reserved connection to keep the same session lock.
      await session`BEGIN`;
      try{
        await session`LOCK TABLE public.events IN SHARE ROW EXCLUSIVE MODE`;
        // Catch manual/live writers since we read the baseline. Do not overwrite unseen changes.
        const current=(await session`SELECT * FROM public.events LIMIT ${config.maxEvents+1}`).map(fromSql);
        if(current.length!==previous.length||current.some(r=>JSON.stringify(stablePayload(r))!==JSON.stringify(oldMap.has(r.id)?stablePayload(oldMap.get(r.id)):null)))throw new Error('Live events changed during refresh; retry after writers stop');
        for(const [key,o] of priorObs)if(!nextObs.has(key))await session`DELETE FROM sthlm_refresh.observations WHERE crawler=${o.crawler} AND source_key=${o.source_key}`;
        for(const [key,o] of nextObs){const old=priorObs.get(key);if(old&&JSON.stringify(stablePayload(old.payload))===JSON.stringify(stablePayload(o.payload))&&(old.missing_since?new Date(old.missing_since).toISOString():null)===(o.missing_since?new Date(o.missing_since).toISOString():null))continue;
          await session`INSERT INTO sthlm_refresh.observations(crawler,source_key,payload,missing_since) VALUES(${o.crawler},${o.source_key},${sql.json(o.payload)},${o.missing_since}) ON CONFLICT(crawler,source_key) DO UPDATE SET payload=EXCLUDED.payload,missing_since=EXCLUDED.missing_since`;
        }
        const removed=previous.filter(r=>!newIds.has(r.id)).map(r=>r.id);
        if(removed.length)await session`DELETE FROM public.events WHERE id IN ${sql(removed)}`;
        // PostgreSQL's venue/date unique index is NOT deferrable. A valid final
        // plan can still hit a transient conflict when two retained UUIDs move
        // between slots. Park only changed keys on unique temporary venues
        // inside this transaction, then perform final updates. IDs and review
        // foreign keys are preserved, and other sessions never see parked rows.
        // If any write fails the entire transaction rolls back.
        const moves=plan.rows.filter(r=>{const old=oldMap.get(r.id);return old&&(old.venue!==r.venue||new Date(old.date).getTime()!==new Date(r.date).getTime());});
        const prefix=`__sthlm_refresh_${schema}_`;
        if([...previous,...plan.rows].some(r=>r.venue.startsWith(prefix)))throw new Error('Temporary venue namespace collision; refusing publication');
        for(const r of moves)await session`UPDATE public.events SET venue=${prefix+r.id} WHERE id=${r.id}`;
        let changed=0;
        for(const r of plan.rows){const old=oldMap.get(r.id);if(old&&JSON.stringify(stablePayload(r))===JSON.stringify(stablePayload(old)))continue;
          const row=toSql(r,old); row.ticket_sources=sql.json(row.ticket_sources);
          if(old){const {id,...update}=row;await session`UPDATE public.events SET ${sql({...update,updated_at:now})} WHERE id=${id}`;}
          else await session`INSERT INTO public.events ${sql(row)}`;
          changed++;
        }
        for(const m of plan.markers){const old=oldMarkers.get(m.event_id);if(old&&old.managed===m.managed&&(old.missing_since?new Date(old.missing_since).toISOString():null)===(m.missing_since?new Date(m.missing_since).toISOString():null))continue;
          await session`INSERT INTO sthlm_refresh.managed(event_id,managed,missing_since) VALUES(${m.event_id},${m.managed},${m.missing_since}) ON CONFLICT(event_id) DO UPDATE SET managed=EXCLUDED.managed,missing_since=EXCLUDED.missing_since`;
        }
        await session`INSERT INTO sthlm_refresh.status VALUES(true,${now},${plan.rows.length},${!complete}) ON CONFLICT(singleton) DO UPDATE SET last_published=EXCLUDED.last_published,event_count=EXCLUDED.event_count,partial=EXCLUDED.partial`;
        await session`COMMIT`;
        console.log(JSON.stringify({event:'refresh_published',events:plan.rows.length,changed,removed:removed.length,observations:observations.length,partial:!complete}));
      }catch(error){await session`ROLLBACK`;throw error;}
      }
    }
  }
}catch(error){console.error('Refresh failed:',error.message);process.exitCode=1;}
finally{
  if(created)try{await verifyLock();await session`DROP SCHEMA ${sql(schema)} CASCADE`;}catch{console.error('Scratch cleanup failed; inspect abandoned schema before retrying');process.exitCode=1;}
  if(locked)try{await session`SELECT pg_advisory_unlock(${lockKey})`;}catch{}
  session?.release();await sql.end();
}
