// Opt-in offline regression: actual RA crawler, repository and public API via
// synthetic GraphQL response and disposable localhost PostgreSQL, no internet.
const {default:EmbeddedPostgres}=await import(process.env.REFRESH_TEST_PG_MODULE||'embedded-postgres');
import {mkdtemp,writeFile} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const dir=await mkdtemp(join(tmpdir(),'sthlm-ra-time-fixture-'));const pg=new EmbeddedPostgres({databaseDir:join(dir,'data'),user:'test',password:'test-only',port:55441,persistent:false,autoRehydrateSymlinks:true,onLog:()=>{},onError:console.error});
const keep=setInterval(()=>{},1000);
const childScript=`
import assert from 'node:assert/strict';import {mock} from 'node:test';
mock.timers.enable({apis:['Date'],now:new Date('2026-12-27T09:00:00Z')});
const records=[
 {listingDate:'2026-12-27T00:00:00.000',event:{id:'2615163',title:'Söndagsklubb på Spice 99',startTime:'2026-12-27T20:00:00.000',contentUrl:'/events/2615163',venue:{name:'Spice 99'},artists:[{name:'Paranoid Stockholm'}],genres:[{name:'Techno'}]}},
 {listingDate:'2026-12-31T00:00:00.000',event:{id:'2611251',title:'NYÅR @ SPICE99',startTime:'2026-12-31T20:00:00.000',contentUrl:'/events/2611251',venue:{name:'Spice 99'},genres:[{name:'Techno'}]}},
 {listingDate:'2026-12-31T00:00:00.000',event:{id:'2595382',title:'SPEKTRUM x IBNE - New Years Eve',startTime:'2026-12-31T01:00:00.000',contentUrl:'/events/2595382',venue:{name:'TBA'},genres:[{name:'Techno'}]}},
 {listingDate:'2027-01-03T00:00:00.000',event:{id:'date-only-fixture',title:'Fixture Music Night',contentUrl:'/events/date-only-fixture',venue:{name:'Fixture Venue'},genres:[{name:'Techno'}]}},
];
let calls=0;globalThis.fetch=async (url,options)=>{assert.equal(url,'https://ra.co/graphql');assert.equal(options.method,'POST');calls++;assert.equal(calls,1);return new Response(JSON.stringify({data:{eventListings:{totalResults:records.length,data:records}}}),{status:200,headers:{'Content-Type':'application/json'}});};
const {crawlRA}=await import('./dist/crawlers/venues/ra.js');const summary=await crawlRA();assert.deepEqual(summary,{success:4,failed:0,excluded:0});assert.equal(calls,1);
const {buildServer}=await import('./dist/server.js');const app=await buildServer();try{const result=await app.inject({method:'GET',url:'/api/events?limit=10'});assert.equal(result.statusCode,200);const rows=result.json().events;assert.equal(rows.length,4);const original=rows.find(x=>x.name==='Söndagsklubb på Spice 99');assert.equal(original.id,'ec74c423-7744-417f-b9ea-4efa0d8b3e27');assert.equal(original.date,'2026-12-27T19:00:00.000Z');assert.equal(original.time,'20:00');assert.equal(rows.find(x=>x.name==='NYÅR @ SPICE99').time,'20:00');assert.equal(rows.find(x=>x.name==='NYÅR @ SPICE99').date,'2026-12-31T19:00:00.000Z');assert.equal(rows.find(x=>x.name==='SPEKTRUM x IBNE - New Years Eve').time,'01:00');assert.equal(rows.find(x=>x.name==='SPEKTRUM x IBNE - New Years Eve').date,'2026-12-31T00:00:00.000Z');assert.equal(rows.find(x=>x.name==='Fixture Music Night').time,null);console.log('RA actual crawler -> dedup/upsert -> API regression passed; UUID retained; real source clock and date-only fallback correct.');}finally{await app.close();}process.exit(0);
`;
try{await pg.initialise();await writeFile(join(dir,'data','postgresql.conf'),"\nunix_socket_directories = ''\nlisten_addresses = '127.0.0.1'\n",{flag:'a'});await pg.start();const c=pg.getPgClient();await c.connect();try{
 await c.query(`CREATE TABLE events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL,artist text NOT NULL,venue text NOT NULL,date timestamptz NOT NULL,time text,genre text NOT NULL,organizer text,price text,ticket_sources jsonb NOT NULL,source_id text NOT NULL,source_platform text NOT NULL,created_at timestamptz DEFAULT now() NOT NULL,updated_at timestamptz DEFAULT now() NOT NULL,UNIQUE(venue,date));CREATE TABLE review_queue(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),event_id_1 uuid REFERENCES events(id) ON DELETE CASCADE,event_id_2 uuid REFERENCES events(id) ON DELETE CASCADE,artist_similarity integer,name_similarity integer,status text DEFAULT 'pending',created_at timestamptz DEFAULT now(),reviewed_at timestamptz,reviewed_by text);`);
 await c.query(`INSERT INTO events(id,name,artist,venue,date,time,genre,ticket_sources,source_id,source_platform) VALUES($1,$2,$3,$4,$5,NULL,'electronic',$6,'ra-2615163','venue-direct')`,['ec74c423-7744-417f-b9ea-4efa0d8b3e27','Söndagsklubb på Spice 99','Paranoid Stockholm','Spice 99','2026-12-27T20:00:00Z',JSON.stringify([{platform:'venue-direct',url:'https://ra.co/events/2615163',addedAt:'2026-12-27T02:07:39.230Z'}])]);
 const result=await new Promise((resolve,reject)=>{const p=spawn(process.execPath,['--input-type=module','-e',childScript],{cwd:root,env:{PATH:process.env.PATH,DATABASE_URL:'postgresql://test:test-only@127.0.0.1:55441/postgres',TICKETMASTER_API_KEY:'fixture-no-network',ANTHROPIC_API_KEY:'',TZ:'UTC',NODE_ENV:'test'},stdio:['ignore','pipe','pipe']});p.stdout.pipe(process.stdout);p.stderr.pipe(process.stderr);p.on('close',resolve);p.on('error',reject);});assert.equal(result,0);
 }finally{await c.end();}}finally{clearInterval(keep);await pg.stop().catch(()=>{});}
