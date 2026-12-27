import postgres from 'postgres';
import { fromSql } from './policy.js';

// Full preview requires a distinct scratch branch and an independently named
// baseline branch. No fallback to the application's URL or a default branch.
export function previewTarget(scratch, env) {
  const scratchBranch=env.REFRESH_EXPECTED_BRANCH_ID;
  const baselineBranch=env.REFRESH_PREVIEW_BASELINE_BRANCH_ID;
  if(!scratchBranch||!baselineBranch||scratchBranch===baselineBranch||!env.REFRESH_PREVIEW_BASELINE_URL)
    throw new Error('Preview requires distinct explicit scratch and baseline branch IDs and REFRESH_PREVIEW_BASELINE_URL');
  let baseline;try{baseline=new URL(env.REFRESH_PREVIEW_BASELINE_URL);}catch{throw new Error('Invalid preview baseline URL');}
  if(!['postgres:','postgresql:'].includes(baseline.protocol)||baseline.hostname.includes('-pooler'))throw new Error('Preview baseline requires a direct Postgres URL');
  if(scratch.hostname===baseline.hostname&&scratch.port===baseline.port&&scratch.pathname===baseline.pathname)throw new Error('Preview scratch and baseline endpoints must differ');
  baseline.searchParams.delete('search_path');baseline.searchParams.delete('options');
  return {baseline,scratchBranch,baselineBranch};
}
export async function tableSignature(db){
  return {
    columns:await db`SELECT table_name,column_name,ordinal_position,data_type,udt_name,is_nullable,column_default FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('events','review_queue') ORDER BY table_name,ordinal_position`,
    constraints:await db`SELECT c.relname AS table_name,co.conname,pg_get_constraintdef(co.oid) AS definition FROM pg_constraint co JOIN pg_class c ON c.oid=co.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('events','review_queue') ORDER BY 1,2`,
    indexes:await db`SELECT tablename,indexname,indexdef FROM pg_indexes WHERE schemaname='public' AND tablename IN ('events','review_queue') ORDER BY 1,2`,
  };
}
export async function readSnapshot(db,config,{allowUnprepared=false}={}){
  const [meta]=await db`SELECT to_regclass('sthlm_refresh.observations') IS NOT NULL AS obs,to_regclass('sthlm_refresh.managed') IS NOT NULL AS managed,to_regclass('sthlm_refresh.status') IS NOT NULL AS status`;
  const present=[meta.obs,meta.managed,meta.status].filter(Boolean).length;
  if(present!==3&&!(allowUnprepared&&present===0))throw new Error('Refresh metadata schema missing or incomplete; refusing refresh');
  const previous=(await db`SELECT * FROM public.events ORDER BY id LIMIT ${config.maxEvents+1}`).map(fromSql);
  const observations=present?await db`SELECT crawler,source_key,payload,missing_since FROM sthlm_refresh.observations ORDER BY crawler,source_key LIMIT ${config.maxObservations+1}`:[];
  if(previous.length>config.maxEvents||observations.length>config.maxObservations)throw new Error('Existing event or observation cap exceeded');
  const markers=present?await db`SELECT * FROM sthlm_refresh.managed`:[];
  const [status]=present?await db`SELECT * FROM sthlm_refresh.status WHERE singleton`:[];
  const reviews=await db`SELECT id,event_id_1,event_id_2 FROM public.review_queue ORDER BY id`;
  return {previous,observations,markers,firstPublication:!status,reviews};
}
export async function readPreviewBaseline(target, scratch, config){
  const sql=postgres(target.baseline.toString(),{max:1,connect_timeout:30,connection:{default_transaction_read_only:'on'}});
  try {
    return await sql.begin('isolation level repeatable read read only',async tx=>{
      const [guard]=await tx`SELECT current_setting('neon.branch_id',true) AS branch,current_setting('transaction_read_only') AS ro, now() AS snapshot_time`;
      if(guard.branch!==target.baselineBranch||guard.ro!=='on')throw new Error('Preview baseline branch/read-only verification failed');
      const baselineSignature=await tableSignature(tx), scratchSignature=await tableSignature(scratch);
      if(!baselineSignature.columns.length||JSON.stringify(baselineSignature)!==JSON.stringify(scratchSignature))throw new Error('Scratch public schema differs from preview baseline; use a fresh schema-compatible clone');
      return {...await readSnapshot(tx,config,{allowUnprepared:true}),snapshotTime:guard.snapshot_time};
    });
  }finally{await sql.end();}
}
