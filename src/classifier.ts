/** Shared bounded Messages API classification. No tools, no retries, no raw response logging. */
import Anthropic from '@anthropic-ai/sdk';

export const CLASSIFIER_BATCH_SIZE = 50;
const MAX_PROMPT_BYTES = 24_000;
const MAX_OUTPUT_TOKENS = 2_048;
const REQUEST_TIMEOUT_MS = 30_000;

export function classifierSettings(env: NodeJS.ProcessEnv = process.env) {
  const model = env.EVENT_CLASSIFIER_MODEL || 'claude-haiku-5-5';
  // Restrict the optional override to Haiku models with known cost/features.
  if (!['claude-haiku-5-5', 'claude-haiku-4-5'].includes(model)) throw new Error('Unsupported EVENT_CLASSIFIER_MODEL');
  const maxBatches = Number(env.EVENT_CLASSIFIER_MAX_BATCHES ?? '20');
  if (!Number.isSafeInteger(maxBatches) || maxBatches < 1 || maxBatches > 40) throw new Error('Invalid EVENT_CLASSIFIER_MAX_BATCHES');
  return { model, maxBatches };
}

export function createClassifier() {
  return new Anthropic({ maxRetries: 0, timeout: REQUEST_TIMEOUT_MS });
}

/** JSON encoding prevents scraped names from breaking the prompt structure. */
export function listingJson(rows: Array<{id: string}>) {
  return JSON.stringify(rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'string' && key !== 'id' ? value.slice(0, 256) : value]))));
}

type Block = { type: string; text?: string };
export function parseDecisions<T extends string>(blocks: readonly Block[], expectedIds: readonly string[], field: string, allowedValues: readonly T[]): Map<string,T> | null {
  const raw = blocks.filter(b=>b.type==='text').map(b=>b.text||'').join('').trim();
  const cleaned=raw.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'').trim();
  let parsed: unknown;
  try { parsed=JSON.parse(cleaned); } catch { return null; }
  if (!Array.isArray(parsed) || parsed.length!==expectedIds.length) return null;
  const ids=new Set(expectedIds), map=new Map<string,T>();
  for(const item of parsed){
    if (!item || typeof item!=='object' || Array.isArray(item))return null;
    if(typeof item.id!=='string'||!ids.has(item.id)||map.has(item.id)||!allowedValues.includes(item[field] as T))return null;
    map.set(item.id,item[field] as T);
  }
  return map.size===ids.size?map:null;
}

export async function classifyBatch<T extends string>(client: Anthropic, stage: string, prompt: string, ids: readonly string[], field: string, allowed: readonly T[]): Promise<Map<string,T>> {
  const {model}=classifierSettings();
  if(!ids.length||ids.length>CLASSIFIER_BATCH_SIZE||Buffer.byteLength(prompt,'utf8')>MAX_PROMPT_BYTES){
    console.warn(JSON.stringify({event:'classifier_skipped',stage,model,count:ids.length,reason:'batch_limit'}));
    return new Map();
  }
  let response;
  try {
    response=await client.messages.create({
      model,max_tokens:MAX_OUTPUT_TOKENS,thinking:{type:'disabled'},
      // Haiku 5.5 supports low effort + disabled thinking. 4.5 needs no effort.
      ...(model==='claude-haiku-5-5'?{output_config:{effort:'low' as const}}:{}),
      messages:[{role:'user',content:prompt}],
    });
  } catch(error) {
    const status=typeof error==='object'&&error!==null&&'status' in error&&typeof error.status==='number'?error.status:null;
    // Do not emit raw SDK errors or content; abort the stage rather than retry.
    console.error(JSON.stringify({event:'classifier_error',stage,model,count:ids.length,status}));
    throw new Error(`Classifier request failed${status===null?'':` (HTTP ${status})`}; no retry`);
  }
  console.log(JSON.stringify({event:'classifier_usage',stage,model,count:ids.length,input_tokens:response.usage.input_tokens,output_tokens:response.usage.output_tokens,cache_creation_input_tokens:response.usage.cache_creation_input_tokens??0,cache_read_input_tokens:response.usage.cache_read_input_tokens??0,stop_reason:response.stop_reason}));
  const result=response.stop_reason==='end_turn'?parseDecisions(response.content,ids,field,allowed):null;
  if(!result){console.warn(JSON.stringify({event:'classifier_skipped',stage,model,count:ids.length,reason:'invalid_or_incomplete_response'}));return new Map();}
  return result;
}
