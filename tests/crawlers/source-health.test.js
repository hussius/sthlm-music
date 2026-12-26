import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeEventData} from '../../dist/normalization/schemas.js';
const base={name:'Example band',artist:'Example band',venue:'Example venue',date:new Date(Date.now()+86400000).toISOString(),genre:'rock',ticketSources:[{platform:'tickster',url:'https://example.test/ticket',addedAt:new Date().toISOString()}],sourceId:'test',sourcePlatform:'tickster'};
test('only deliberate content/past-date validation failures count as expected exclusions',()=>{
 for(const row of [{...base,name:'Presentkort'},{...base,date:'2000-01-01T00:00:00Z'},{...base,name:'Presentkort',date:'2000-01-01T00:00:00Z'}]){
  const r=normalizeEventData(row);assert.equal(r.success,false);assert.equal(r.expectedExclusion,true);
 }
 for(const row of [{...base,date:'not a date'},{...base,sourceId:''},{...base,name:'Presentkort',ticketSources:[{...base.ticketSources[0],url:'not-url'}]},{...base,name:'',date:'2000-01-01T00:00:00Z'}]){
  const r=normalizeEventData(row);assert.equal(r.success,false);assert.equal(r.expectedExclusion,false);
 }
 assert.equal(normalizeEventData(base).success,true);
});
test('representative Tickster counters: 372 valid observations and 119 expected policy exclusions, no real failures',()=>{
 let success=0,failed=0,excluded=0;
 const rows=[...Array.from({length:372},(_,i)=>({...base,sourceId:`accepted-${i}`})),...Array.from({length:119},(_,i)=>({...base,name:i%2?'Presentkort':'Workshop: painting',sourceId:`excluded-${i}`}))];
 for(const row of rows){const r=normalizeEventData(row);if(r.success)success++;else if(r.expectedExclusion)excluded++;else failed++;}
 assert.deepEqual({success,failed,excluded},{success:372,failed:0,excluded:119});
});
