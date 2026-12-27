// Opt-in local integration test; install embedded-postgres separately, never using production credentials.
const {default:EmbeddedPostgres}=await import(process.env.REFRESH_TEST_PG_MODULE||'embedded-postgres');
import { mkdtemp, mkdir, cp, symlink, writeFile, readFile } from 'node:fs/promises';
import { resolve,join,dirname } from 'node:path';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const tmp=await mkdtemp(join(tmpdir(),'sthlm-refresh-fixture-'));
const port=55439;
const ticketColumn=process.env.REFRESH_TEST_TICKET_COLUMN||'text';
if(!['text','jsonb'].includes(ticketColumn))throw new Error('Only text or jsonb fixture allowed');
const keepalive=setInterval(()=>{},1000);
const pg=new EmbeddedPostgres({databaseDir:join(tmp,'data'),user:'test',password:'test-only',port,persistent:false,autoRehydrateSymlinks:true,onLog:console.log,onError:e=>console.error(e)});
const base=join(tmp,'app');await mkdir(base);
await cp(join(root,'crawlers'),join(base,'crawlers'),{recursive:true});await cp(join(root,'dist'),join(base,'dist'),{recursive:true});await symlink(join(root,'node_modules'),join(base,'node_modules'));await cp(join(root,'package.json'),join(base,'package.json'));
// Replace only registry in disposable copy. No real venue or LLM calls can occur.
await writeFile(join(base,'crawlers','registry.js'),`export const crawlers=['one','two'].map(id=>({id,name:id}));export const postprocessors=['prune','deduplicate','genres'].map(id=>({id,name:id}));export async function invoke(entry){ if(!crawlers.includes(entry)){if(process.env.FIXTURE_MODE==='postfail'&&entry.id==='prune')throw new Error('fixture prune failed');return;}const {default:postgres}=await import('postgres');const sql=postgres(process.env.DATABASE_URL,{max:1});try{const mode=process.env.FIXTURE_MODE;if(mode==='partial'&&entry.id==='two')return {success:0,failed:1};const ids=entry.id==='one'?['a','shared']:mode==='positivePartial'?['b-new']:['b','shared'];for(const id of ids){const day=new Date(Date.now()+(id==='b-new'?20:15)*86400000);day.setUTCHours(19,0,0,0);const date=day.toISOString();const venue=mode==='swap'&&id==='a'?'b':mode==='swap'&&id==='b'?'a':id;await sql\x60INSERT INTO events(name,artist,venue,date,genre,ticket_sources,source_id,source_platform) VALUES(\x24{id},\x24{id},\x24{venue},\x24{date},'other',\x24{sql.json([{platform:'fixture',url:'https://example.test/'+id,addedAt:new Date().toISOString()}])},\x24{id},'fixture')\x60;}return {success:ids.length,failed:mode==='positivePartial'&&entry.id==='two'?1:0,excluded:entry.id==='one'?2:0};}finally{await sql.end()}}`);
function run(args=[],mode='full',overrides={}){return new Promise((resolve,reject)=>{const child=spawn(process.execPath,['crawlers/refresh/refresh.js',...args],{cwd:base,env:{PATH:process.env.PATH,DATABASE_URL:'postgresql://test:test-only@127.0.0.1:55439/postgres',FIXTURE_MODE:mode,...overrides},stdio:['ignore','pipe','pipe']});let out='';child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>out+=d);child.on('close',code=>{console.log(out);resolve({code,out})});child.on('error',reject);});}
try{await pg.initialise();await writeFile(join(tmp,'data','postgresql.conf'),"\nunix_socket_directories = ''\nlisten_addresses = '127.0.0.1'\n",{flag:'a'});await pg.start();const client=pg.getPgClient();await client.connect();try{
 const fixtureDDL=`CREATE TABLE events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL,artist text NOT NULL,venue text NOT NULL,date timestamptz NOT NULL,time text,genre text NOT NULL,organizer text,price text,ticket_sources ${ticketColumn} NOT NULL,source_id text NOT NULL,source_platform text NOT NULL,created_at timestamptz DEFAULT now() NOT NULL,updated_at timestamptz DEFAULT now() NOT NULL,UNIQUE(venue,date));CREATE TABLE review_queue(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),event_id_1 uuid REFERENCES events(id) ON DELETE CASCADE,event_id_2 uuid REFERENCES events(id) ON DELETE CASCADE,artist_similarity integer,name_similarity integer,status text DEFAULT 'pending',created_at timestamptz DEFAULT now(),reviewed_at timestamptz,reviewed_by text);`; await client.query(fixtureDDL);
 assert.equal((await run(['--prepare'])).code,0); assert.equal((await run(['--prepare'])).code,0);
 // Simulate distinct verified Neon branches using local database-specific custom GUCs.
 await client.query("ALTER DATABASE postgres SET neon.branch_id TO 'br-fixture-stage'");
 await client.query('CREATE DATABASE preview_baseline');
 await client.query("ALTER DATABASE preview_baseline SET neon.branch_id TO 'br-fixture-baseline'");
 const {default:postgres}=await import('postgres');
 const baseline=postgres('postgresql://test:test-only@127.0.0.1:55439/preview_baseline',{max:1});
 try {
  await baseline.unsafe(fixtureDDL).simple();
  const day=new Date(Date.now()+15*86400000);day.setUTCHours(19,0,0,0);
  const dupDay=new Date(day.getTime()+86400000), past=new Date(Date.now()-10*86400000);
  const seed=async(db)=>{const entries=[];for(const [name,venue,date,key] of [['a','a',day,'a'],['a duplicate','duplicate',dupDay,'a'],['Past','past',past,'past']]){const [r]=await db`INSERT INTO events(name,artist,venue,date,genre,ticket_sources,source_id,source_platform) VALUES(${name},${name},${venue},${date},'other',${db.json([{platform:'fixture',url:'https://example.test/'+key}])},${key},'fixture') RETURNING id`;entries.push(r.id);}return entries;};
  const ids=await seed(baseline);await baseline`INSERT INTO review_queue(event_id_1,event_id_2) VALUES(${ids[0]},${ids[1]})`;
  const baselineBefore=await baseline`SELECT * FROM events ORDER BY id`;
  const previewEnv={REFRESH_EXPECTED_BRANCH_ID:'br-fixture-stage',REFRESH_PREVIEW_BASELINE_BRANCH_ID:'br-fixture-baseline',REFRESH_PREVIEW_BASELINE_URL:'postgresql://test:test-only@127.0.0.1:55439/preview_baseline'};
  const wrong=await run(['--preview'],'full',{...previewEnv,REFRESH_PREVIEW_BASELINE_BRANCH_ID:'br-wrong'});assert.notEqual(wrong.code,0);assert.match(wrong.out,/branch\/read-only verification failed/);
  const preview=await run(['--preview'],'full',previewEnv);assert.equal(preview.code,0);assert.match(preview.out,/refresh_preview_complete/);assert.match(preview.out,/\"wouldBlock\":true/);
  assert.match(preview.out,/same_source/);assert.match(preview.out,/\"pastRemoved\":1/);assert.match(preview.out,/\"reviewRowsLost\":\[\"/);
  assert.deepEqual(await baseline`SELECT * FROM events ORDER BY id`,baselineBefore);
  assert.equal((await baseline`SELECT to_regclass('sthlm_refresh.observations') AS rel`)[0].rel,null);
  assert.equal((await client.query('SELECT count(*) FROM events')).rows[0].count,'0');assert.equal((await client.query('SELECT count(*) FROM sthlm_refresh.observations')).rows[0].count,'0');assert.equal((await client.query('SELECT count(*) FROM sthlm_refresh.status')).rows[0].count,'0');
  assert.equal((await client.query("SELECT count(*) FROM pg_namespace WHERE nspname LIKE 'sthlm_stage_%'")).rows[0].count,'0');
  const accidental=await run([],'full',previewEnv);assert.notEqual(accidental.code,0);assert.match(accidental.out,/baseline variables require --preview/);
  // First actual publication must fail closed with the same in-window loss.
  const scratchDb=postgres('postgresql://test:test-only@127.0.0.1:55439/postgres',{max:1});try{await seed(scratchDb);const old=await scratchDb`SELECT * FROM events ORDER BY id`;const guarded=await run();assert.notEqual(guarded.code,0);assert.match(guarded.out,/unapproved in-window removal/);assert.deepEqual(await scratchDb`SELECT * FROM events ORDER BY id`,old);assert.equal((await scratchDb`SELECT count(*) FROM sthlm_refresh.status`)[0].count,'0');await scratchDb`DELETE FROM events`;}finally{await scratchDb.end();}
 }finally{await baseline.end();}
 const first=await run();assert.equal(first.code,0);const a=(await client.query('select id,name from events order by name')).rows;assert.equal(a.length,3);const ticketRows=(await client.query('select ticket_sources::jsonb AS tickets from events')).rows;assert.ok(ticketRows.every(r=>Array.isArray(r.tickets)&&r.tickets.length===1&&r.tickets[0].url.startsWith('https://example.test/')));const count=(await client.query('select count(*) from sthlm_refresh.observations')).rows[0].count;assert.equal(count,'4');
 const repeat=await run();assert.equal(repeat.code,0);assert.match(repeat.out,/"changed":0/);assert.deepEqual((await client.query('select id,name from events order by name')).rows,a);
 // Reproduce a final-valid key swap with existing UUIDs and FK review record.
 const originalA=a.find(x=>x.name==='a'), originalB=a.find(x=>x.name==='b');
 await client.query('insert into review_queue(event_id_1,event_id_2,artist_similarity,name_similarity) values($1,$2,80,80)',[originalA.id,originalB.id]);
 // The old one-row-at-a-time algorithm fails on the first update.
 await assert.rejects(client.query('update events set venue=$1 where id=$2',['b',originalA.id]),/unique constraint/);
 const swapped=await run([],'swap');assert.equal(swapped.code,0);
 const slots=(await client.query('select id,name,venue from events order by name')).rows;
 assert.equal(slots.find(x=>x.name==='a').id,originalA.id);assert.equal(slots.find(x=>x.name==='a').venue,'b');
 assert.equal(slots.find(x=>x.name==='b').id,originalB.id);assert.equal(slots.find(x=>x.name==='b').venue,'a');
 assert.equal((await client.query('select count(*) from review_queue where event_id_1=$1 and event_id_2=$2',[originalA.id,originalB.id])).rows[0].count,'1');
 assert.equal((await client.query("select count(*) from events where venue like '__sthlm_refresh_%'")).rows[0].count,'0');
 // Restore original slots by another synthetic, local refresh.
 assert.equal((await run()).code,0);

 await client.query('select pg_advisory_lock(674203851)');try{assert.equal((await run()).code,2);}finally{await client.query('select pg_advisory_unlock(674203851)');}
 const second=await run([],'partial');assert.equal(second.code,0);assert.deepEqual((await client.query('select id,name from events order by name')).rows,a); assert.equal((await client.query('select partial from sthlm_refresh.status')).rows[0].partial,true);
 const positivePartial=await run([],'positivePartial');assert.equal(positivePartial.code,0);
 const positiveRows=(await client.query('select id,name from events order by name')).rows;
 assert.equal(positiveRows.length,4);assert.ok(positiveRows.some(x=>x.name==='b-new'));
 assert.deepEqual(positiveRows.filter(x=>x.name!=='b-new'),a);assert.equal((await client.query('select partial from sthlm_refresh.status')).rows[0].partial,true);
 const failure=await run([],'postfail');assert.notEqual(failure.code,0);assert.deepEqual((await client.query('select id,name from events order by name')).rows,positiveRows);
 const cap=await run([],'full',{REFRESH_MAX_EVENTS:'1'});assert.notEqual(cap.code,0);assert.deepEqual((await client.query('select id,name from events order by name')).rows,positiveRows);assert.equal((await client.query("select count(*) from pg_namespace where nspname like 'sthlm_stage_%'")).rows[0].count,'0');
 console.log('REAL POSTGRES ('+ticketColumn+'): migration twice, unchanged refresh, lock contention, uniqueness swap/FK retention, positive partial refresh, stable IDs, overlap dedup, failure/cap rollback & scratch cleanup passed');
 }finally{await client.end()}}finally{clearInterval(keepalive);await pg.stop().catch(()=>{});}
