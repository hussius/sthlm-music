import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classifySimilarity,isCompatibleTicketMatch,scoreEventSimilarity} from '../../dist/deduplication/canonical.js';
import {limits,windowFor,inWindow,updateObservations,canonicalize,publication,stablePayload,fromSql,decodeTicketSources,auditPublication,approvedRemovalIds} from '../../crawlers/refresh/policy.js';
const config=limits({}); const now=new Date('2027-01-15T10:00:00Z'); const window=windowFor(now,config);
const r=(id,date='2027-02-01T19:00:00Z',more={})=>({id:'existing-'+id,name:'Band '+id,artist:'Band '+id,venue:'Venue '+id,date,time:'20:00',genre:'other',organizer:null,price:null,sourceId:id,sourcePlatform:'test',ticketSources:[{platform:'test',url:'https://example.com/'+id,addedAt:'old'}],...more});
const observe=(old,source,rows,complete=true,at=now,c=config)=>updateObservations(old,source,rows,complete,at,c,windowFor(at,c));
test('current Stockholm day + 12 calendar months; past/out-of-window discarded',()=>{
 assert.deepEqual(window,{start:'2027-01-15',end:'2028-01-15'});assert.equal(inWindow(r('past','2027-01-14T20:00:00Z'),window),false);
 assert.equal(inWindow(r('far','2028-01-16T00:00:00Z'),window),false);
 assert.equal(inWindow(r('today','2027-01-15T01:00:00Z'),window),true);
 assert.deepEqual(windowFor(new Date('2027-01-31T12:00Z'),{months:1}),{start:'2027-01-31',end:'2027-02-28'});
});
test('repeat refresh produces unchanged payload and stable canonical ID/classification',()=>{
 let obs=observe([],'source',[r('a')]);const first=canonicalize(obs,[],config);first[0].genre='rock';
 obs=observe(obs,'source',[r('a',undefined,{id:'different',ticketSources:[{platform:'test',url:'https://example.com/a',addedAt:'new'}]})]);
 const second=canonicalize(obs,first,config);assert.equal(second[0].id,first[0].id);assert.deepEqual(stablePayload(second[0]),stablePayload(first[0]));
});
test('failed/partial source retains prior observation; healthy missing waits grace',()=>{
 const obs=observe([],'source',[r('a'),r('b')]);
 assert.deepEqual(observe(obs,'source',[],false),obs);
 let missing=observe(obs,'source',[r('a')]);assert.equal(missing.length,2);assert.ok(missing.find(o=>o.payload.sourceId==='b').missing_since);
 const later=new Date('2027-01-23T12Z'.replace('12Z','12:00:00Z'));
 assert.equal(observe(missing,'source',[],false,later).length,2);
 assert.equal(observe(missing,'source',[r('a')],true,later).length,1);
});
test('source overlap retains event if another source still carries it, reschedule matches same source',()=>{
 const a=r('a');const b={...a,sourceId:'b',sourcePlatform:'test2',ticketSources:[{platform:'test2',url:a.ticketSources[0].url}]};
 let obs=observe(observe([],'one',[a]),'two',[b]);let rows=canonicalize(obs,[],config);assert.equal(rows.length,1);
 const original=rows[0]; const later=new Date('2027-01-23T12:00:00Z');
 obs=observe(obs,'one',[],true);obs=observe(obs,'one',[],true,later);assert.equal(obs.length,1);rows=canonicalize(obs,[original],config);assert.equal(rows[0].id,original.id);
 const rescheduled={...b,date:'2027-03-01T19:00:00Z'};obs=observe(obs,'two',[rescheduled],true,later);rows=canonicalize(obs,rows,config);assert.equal(rows[0].id,original.id);assert.equal(rows[0].date,new Date(rescheduled.date).toISOString());
});
test('hard caps fail rather than truncating future events',()=>{
 assert.throws(()=>observe([],'source',[r('a'),r('b')],true,now,{...config,maxObservations:1}),/Observation cap/);
 const obs=observe([],'source',[r('a'),r('b')]);assert.throws(()=>canonicalize(obs,[],{...config,maxEvents:1}),/Event cap/);
 assert.throws(()=>publication([r('a')],[r('b')],[],false,now,{...config,maxEvents:1},window),/Publication cap/);
});
test('expired managed row removed, legacy unknown retained until healthy grace, past always expired',()=>{
 const old=[r('old'),r('legacy'),r('past','2027-01-01T20:00:00Z')];const markers=[{event_id:old[0].id,managed:true,missing_since:null}];
 let plan=publication([r('new')],old,markers,false,now,config,window);assert.deepEqual(plan.rows.map(r=>r.id),['existing-new','existing-legacy']);
 plan=publication([r('new')],old,markers,true,now,config,window);const later=new Date('2027-01-23T12:00:00Z');
 assert.equal(publication([r('new')],plan.rows,plan.markers,false,later,config,windowFor(later,config)).rows.length,2);
 assert.equal(publication([r('new')],plan.rows,plan.markers,true,later,config,windowFor(later,config)).rows.length,1);
});
test('invalid limits rejected, duplicate source key rejected',()=>{
 assert.throws(()=>limits({REFRESH_MAX_EVENTS:'0'}));assert.throws(()=>observe([],'source',[r('a'),r('a')]),/Duplicate source key/);
});


test('real Neon TEXT JSON arrays and native JSONB decode identically, preserving tickets',()=>{
 const tickets=[{platform:'ticketmaster',url:'https://example.test/ticket?show=42&zone=se',addedAt:'2026-12-26T01:02:03.000Z'}, {platform:'venue-direct',url:'https://example.test/venue',addedAt:'2026-12-26T02:03:04.000Z'}];
 const row={...r('a'),ticketSources:undefined,source_id:'a',source_platform:'ticketmaster'};
 const textRow=fromSql({...row,ticket_sources:JSON.stringify(tickets)});
 const jsonbRow=fromSql({...row,ticket_sources:tickets});
 assert.deepEqual(textRow,jsonbRow);assert.deepEqual(textRow.ticketSources,tickets);
 const obs=observe([],'source',[textRow]);const old={...textRow,id:'stable-id',genre:'rock'};
 const next=canonicalize(obs,[old],config)[0];assert.equal(next.id,'stable-id');assert.equal(next.genre,'rock');
 assert.deepEqual(stablePayload(next).ticketSources,tickets.map(({url,platform})=>({url,platform})));
});
test('malformed ticket values fail closed, never silently replace with an empty list',()=>{
 for(const value of [undefined,null,'broken', '{}', '"[]"', {},[null],[{platform:'x'}],[{platform:'',url:'https://example.test'}],[{platform:'x',url:''}],[{platform:'x',url:'https://example.test',addedAt:123}]]) {
  assert.throws(()=>decodeTicketSources(value),/Invalid ticket/);
 }
 assert.deepEqual(decodeTicketSources('[]'),[]);
 assert.throws(()=>fromSql({...r('a'),ticket_sources:'not-json'}),/Invalid ticket/);
});

test('partial positive upserts add and enrich observed rows, preserve missing old rows and their absence clock',()=>{
 const a=r('a',undefined,{genre:'rock',price:'100 SEK',ticketSources:[{platform:'test',url:'https://example.test/a',addedAt:'old'}]});
 let obs=observe([],'source',[a,r('b'),r('c')]);
 obs=observe(obs,'source',[a,r('c')]); // b missing on healthy source, starts grace
 const missing=obs.find(o=>o.payload.sourceId==='b').missing_since;
 const later=new Date('2027-01-24T10:00:00Z');
 const newer={...a,price:null,genre:'other',ticketSources:[{platform:'test',url:'https://example.test/a-new'}]};
 obs=observe(obs,'source',[newer,r('new')],false,later);
 assert.equal(obs.length,4); // no absence-induced deletion, even after grace
 assert.equal(obs.find(o=>o.payload.sourceId==='b').missing_since,missing);
 assert.equal(obs.find(o=>o.payload.sourceId==='c').missing_since,null);
 const updated=obs.find(o=>o.payload.sourceId==='a').payload;
 assert.equal(updated.price,'100 SEK');assert.equal(updated.genre,'rock');assert.equal(updated.ticketSources.length,2);
 const confirmed=observe(obs,'source',[newer,r('new'),r('c')],true,later);
 assert.equal(confirmed.length,3); // only healthy follow-up may expire b
});


test('shared venue calendar URL is provenance, not identity across dates or unrelated same-day listings',()=>{
 const calendar=[{platform:'venue-direct',url:'https://example.test/whats-on'}];
 const a=r('a','2027-02-01T19:00:00Z',{name:'Mastodon',artist:'Mastodon',venue:'Fallan',ticketSources:calendar});
 const b=r('b','2027-02-02T19:00:00Z',{name:'Ministry',artist:'Ministry',venue:'Fallan',ticketSources:calendar});
 const c=r('c','2027-02-01T21:00:00Z',{name:'Dina Ogon',artist:'Dina Ogon',venue:'Fallan',ticketSources:calendar});
 const d=r('d','2027-02-01T19:00:00Z',{name:'Mastodon',artist:'Mastodon',venue:'Another venue',ticketSources:calendar});
 const rows=[a,b,c,d];const obs=observe([],'fallan',rows);const fresh=canonicalize(obs,rows,config);
 assert.equal(fresh.length,4);assert.deepEqual(fresh.map(x=>x.id),rows.map(x=>x.id));
 assert.equal(publication(fresh,rows,[],false,now,config,window).rows.length,4);
 const missing=r('missing','2027-02-03T19:00:00Z',{name:'Whitechapel',venue:'Fallan',ticketSources:calendar});
 const grace=publication(fresh,[...rows,missing],[],true,now,config,window);
 assert.ok(grace.rows.some(x=>x.id===missing.id));assert.equal(grace.markers.find(m=>m.event_id===missing.id).missing_since,now.toISOString());
});
test('canonical source aliases reserve UUIDs ahead of fallback, preserving cross-source overlap',()=>{
 const a=r('a','2027-02-01T19:00:00Z',{name:'Mastodon',venue:'Fallan'});
 const alias={...a,id:'alias',sourceId:'alias',sourcePlatform:'test2'};
 const b=r('b','2027-02-02T19:00:00Z',{name:'Ministry',venue:'Fallan',ticketSources:a.ticketSources});
 let obs=observe(observe([], 'one',[a,b]),'two',[alias]);
 let rows=canonicalize(obs,[alias,b],config);
 assert.equal(rows.length,2);assert.equal(rows.find(x=>x.sourceId==='a').id,'alias');assert.equal(rows.find(x=>x.sourceId==='b').id,b.id);
});


test('all shared URL dedup stages require matching day, title and reliable venue',()=>{
 const calendar=[{platform:'venue-direct',url:'https://example.test/whats-on'}];
 const a=r('a','2027-02-01T19:00:00Z',{name:'Mastodon',artist:'Mastodon',venue:'Fallan',ticketSources:calendar});
 for(const b of [r('b','2027-02-02T19:00:00Z',{name:'Mastodon',venue:'Fallan',ticketSources:calendar}),r('b','2027-02-01T21:00:00Z',{name:'Ministry',venue:'Fallan',ticketSources:calendar}),r('b','2027-02-01T19:00:00Z',{name:'Mastodon',venue:'Another venue',ticketSources:calendar})]){
  const score=scoreEventSimilarity(a,b);assert.equal(score.sharedTicketUrl,true);assert.equal(isCompatibleTicketMatch(score),false);assert.notEqual(classifySimilarity(score),'duplicate');
 }
 const alias={...a,sourceId:'alias',sourcePlatform:'test2'};
 assert.equal(isCompatibleTicketMatch(scoreEventSimilarity(a,alias)),true);
 assert.equal(classifySimilarity(scoreEventSimilarity(a,{...a,date:'2027-03-01T19:00:00Z'})),'duplicate');
});


test('removal audit identifies horizon reasons and replacement, blocks first publication until exact UUID approved',()=>{
 const keep=r('keep');const dup={...keep,id:'8dd0d5e0-89fa-4e31-bfb2-6bce0c51cf5a',date:'2027-03-01T19:00:00Z'};
 const past=r('past','2027-01-11T19:00:00Z'),far=r('far','2028-01-17T19:00:00Z');
 const prev=[keep,dup,past,far];const plan=publication([keep],prev,[],true,now,config,window);
 const audit=(firstPublication,approved=[],guardAll=false)=>auditPublication(plan,prev,[],[{id:'review',event_id_1:keep.id,event_id_2:dup.id}],window,{firstPublication,partial:false,approved,guardAll});
 const first=audit(true);assert.equal(first.blocked,true);assert.equal(first.pastRemoved,1);assert.equal(first.beyondHorizonRemoved,1);assert.equal(first.inWindowRemovals[0].reason,'same_source');assert.equal(first.inWindowRemovals[0].replacement.id,keep.id);assert.deepEqual(first.reviewRowsLost,['review']);
 assert.equal(audit(true,[dup.id]).blocked,false);assert.equal(audit(false).blocked,false);assert.equal(audit(false,[],true).blocked,true);
 assert.deepEqual(approvedRemovalIds({REFRESH_APPROVED_IN_WINDOW_REMOVALS:dup.id}),[dup.id]);assert.throws(()=>approvedRemovalIds({REFRESH_APPROVED_IN_WINDOW_REMOVALS:'all'}));
});
test('first publication refuses unverified UUID movement even without deletions',()=>{
 const prior=r('a');const moved={...prior,date:'2027-02-02T19:00:00Z',sourceId:'b'};
 const p=publication([moved],[prior],[],false,now,config,window);const a=auditPublication(p,[prior],[],[],window,{firstPublication:true,partial:true});assert.equal(a.unverifiedDateMoves.length,1);assert.equal(a.blocked,true);
});


test('RA corrected start timestamp and display time refresh the existing UUID without an in-window removal',async()=>{
 const {raSchedule,displayTime}=await import('../../dist/normalization/event-time.js');
 const prior=r('ra-2615163','2026-12-27T20:00:00Z',{name:'Söndagsklubb på Spice 99',artist:'Paranoid Stockholm',venue:'Spice 99',sourceId:'ra-2615163',sourcePlatform:'venue-direct',time:null,ticketSources:[{platform:'venue-direct',url:'https://ra.co/events/2615163'}]});
 const schedule=raSchedule('2026-12-27T20:00:00.000','2026-12-27T00:00:00.000');const incoming={...prior,...schedule};
 const at=new Date('2026-12-27T10:00:00Z'),w=windowFor(at,config);const obs=updateObservations([], 'ra',[incoming],true,at,config,w);
 const candidate=canonicalize(obs,[prior],config)[0];assert.equal(candidate.id,prior.id);assert.equal(candidate.date,'2026-12-27T19:00:00.000Z');assert.equal(displayTime({...candidate,date:new Date(candidate.date)}),'20:00');
 const plan=publication([candidate],[prior],[],true,at,config,w);const audit=auditPublication(plan,[prior],obs,[],w,{firstPublication:true,partial:false});assert.equal(audit.blocked,false);assert.equal(audit.inWindowRemovals.length,0);
});


test('RA 23:00 wall time correction can move the displayed Stockholm date only with exact source identity',async()=>{
 const {raSchedule}=await import('../../dist/normalization/event-time.js');
 const prior=r('ra-overnight','2026-12-31T23:00:00Z',{name:'Late NYE event',venue:'Stockholm club',sourceId:'ra-night',sourcePlatform:'venue-direct',time:null});
 const incoming={...prior,...raSchedule('2026-12-31T23:00:00.000','2026-12-31T00:00:00.000')};
 const at=new Date('2026-12-27T10:00:00Z'),w=windowFor(at,config);const obs=updateObservations([], 'ra',[incoming],true,at,config,w);
 const candidate=canonicalize(obs,[prior],config)[0];assert.equal(candidate.id,prior.id);assert.equal(candidate.date,'2026-12-31T22:00:00.000Z');assert.equal(candidate.time,'23:00');
 const plan=publication([candidate],[prior],[],true,at,config,w);const audit=auditPublication(plan,[prior],obs,[],w,{firstPublication:true,partial:false});assert.equal(audit.blocked,false);assert.equal(audit.unverifiedDateMoves.length,0);
});
