import {test} from 'node:test';
import assert from 'node:assert/strict';
import {previewTarget} from '../../crawlers/refresh/preview.js';
const scratch=new URL('postgresql://test:test@stage.example.test/neondb');
const env={REFRESH_EXPECTED_BRANCH_ID:'br-stage',REFRESH_PREVIEW_BASELINE_BRANCH_ID:'br-production',REFRESH_PREVIEW_BASELINE_URL:'postgresql://test:test@prod.example.test/neondb?options=bad&search_path=bad'};
test('preview demands explicit distinct direct endpoints and branch IDs',()=>{
 const x=previewTarget(scratch,env);assert.equal(x.baseline.hostname,'prod.example.test');assert.equal(x.baseline.searchParams.has('options'),false);assert.equal(x.baseline.searchParams.has('search_path'),false);
 assert.throws(()=>previewTarget(scratch,{}));assert.throws(()=>previewTarget(scratch,{...env,REFRESH_PREVIEW_BASELINE_BRANCH_ID:'br-stage'}));assert.throws(()=>previewTarget(scratch,{...env,REFRESH_PREVIEW_BASELINE_URL:scratch.toString()}));assert.throws(()=>previewTarget(scratch,{...env,REFRESH_PREVIEW_BASELINE_URL:'postgresql://test:test@prod-pooler.example.test/neondb'}));assert.throws(()=>previewTarget(scratch,{...env,REFRESH_PREVIEW_BASELINE_URL:'invalid'}));
});
