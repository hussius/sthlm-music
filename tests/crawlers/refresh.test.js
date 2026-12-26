import {test} from 'node:test';
import assert from 'node:assert/strict';
import {limits,windowFor,inWindow,updateObservations,canonicalize,publication,stablePayload,fromSql,decodeTicketSources} from '../../crawlers/refresh/policy.js';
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
 const rescheduled={...b,date:'2027-03-01T19:00:00Z'};obs=observe(obs,'two',[rescheduled],true,later);rows=canonicalize(obs,[original],config);assert.equal(rows[0].id,original.id);assert.equal(rows[0].date,new Date(rescheduled.date).toISOString());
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
