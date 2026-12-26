import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { stagingUrl, verifyIdentity } from '../../crawlers/refresh/isolation.js';
const schema='sthlm_stage_0123456789abcdef';
test('direct Neon-compatible startup option replaces ignored search_path',()=>{
 const url=stagingUrl('postgresql://test:test@localhost/test?search_path=public&options=untrusted&sslmode=require',schema);
 assert.equal(url.searchParams.get('search_path'),null);
 assert.equal(url.searchParams.get('options'),`-c search_path=${schema}`);
 assert.equal(url.searchParams.get('sslmode'),'require');
 assert.throws(()=>stagingUrl(url,'public'),/Invalid staging schema/);
});
test('schema, search_path, actual table identity and branch must all match',()=>{
 const row={schema,path:schema,events_safe:true,review_safe:true,branch:'br-stage'};
 verifyIdentity(row,schema,'br-stage');
 for(const bad of [{schema:'public'},{path:'"$user", public'},{events_safe:false},{review_safe:false},{branch:'br-prod'}])assert.throws(()=>verifyIdentity({...row,...bad},schema,'br-stage'),/verification failed/);
});
test('all Drizzle crawler tables are explicitly qualified while staged',()=>{
 const code=`import { getTableConfig } from 'drizzle-orm/pg-core';import {events,reviewQueue} from './dist/db/schema.js';console.log(JSON.stringify([getTableConfig(events).schema,getTableConfig(reviewQueue).schema]));`;
 const stage=execFileSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8',env:{...process.env,REFRESH_STAGED:'1',REFRESH_SCHEMA:schema}});
 assert.deepEqual(JSON.parse(stage),[schema,schema]);
 const normal=execFileSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8',env:{...process.env,REFRESH_STAGED:'0',REFRESH_SCHEMA:''}});
 assert.deepEqual(JSON.parse(normal),[null,null]);
});
