import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifierSettings, parseDecisions, listingJson, classifyBatch } from '../../dist/classifier.js';
test('Haiku 5.5 default, bounded configurable settings and rollback',()=>{
 assert.deepEqual(classifierSettings({}),{model:'claude-haiku-5-5',maxBatches:20});
 assert.equal(classifierSettings({EVENT_CLASSIFIER_MODEL:'claude-haiku-4-5'}).model,'claude-haiku-4-5');
 assert.throws(()=>classifierSettings({EVENT_CLASSIFIER_MODEL:'opus'}));
 assert.throws(()=>classifierSettings({EVENT_CLASSIFIER_MAX_BATCHES:'999'}));
});
test('response parser accepts complete text or fenced JSON, rejects unknown duplicate missing or invalid values',()=>{
 const good='[{"id":"a","decision":"remove"},{"id":"b","decision":"keep"}]';
 const parse=raw=>parseDecisions([{type:'thinking'},{type:'text',text:raw}],['a','b'],'decision',['keep','remove']);
 assert.deepEqual([...parse(good)],[['a','remove'],['b','keep']]);
 assert.deepEqual([...parse('```json\n'+good+'\n```')],[['a','remove'],['b','keep']]);
 for(const bad of ['','{}','[]','[{"id":"a","decision":"remove"}]',good.replace('"b"','"a"'),good.replace('"b"','"c"'),good.replace('"keep"','"maybe"'), 'prefix '+good])assert.equal(parse(bad),null);
});
test('listing fields are JSON encoded and bounded',()=>{
 const str=listingJson([{id:'x',name:'"\n'+'a'.repeat(500)}]); const x=JSON.parse(str)[0];assert.equal(x.id,'x');assert.equal(x.name.length,256);
});
test('mock request disables thinking, bounds output, accepts only complete decisions; oversized batches never call API',async()=>{
 let calls=[];const fake={messages:{create:async request=>{calls.push(request);return {usage:{input_tokens:10,output_tokens:4},stop_reason:'end_turn',content:[{type:'text',text:'[{"id":"a","genre":"rock"}]'}]}}}};
 const result=await classifyBatch(fake,'genre','prompt',['a'],'genre',['rock','other']);assert.equal(result.get('a'),'rock');
 assert.equal(calls[0].model,'claude-haiku-5-5');assert.deepEqual(calls[0].thinking,{type:'disabled'});assert.deepEqual(calls[0].output_config,{effort:'low'});assert.equal(calls[0].max_tokens,2048);
 assert.equal((await classifyBatch(fake,'genre','x'.repeat(25_000),['a'],'genre',['rock'])).size,0);assert.equal(calls.length,1);
});
