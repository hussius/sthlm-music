import postgres from 'postgres';

const STAGE_NAME = /^sthlm_stage_[a-f0-9]{16}$/;
export function stagingUrl(base, schema) {
  if (!STAGE_NAME.test(schema)) throw new Error('Invalid staging schema name');
  const url = new URL(base);
  url.searchParams.delete('search_path');
  // Neon proxies discard a standalone startup search_path parameter. PostgreSQL
  // runtime options are forwarded to the server on direct connections.
  url.searchParams.set('options', `-c search_path=${schema}`);
  return url;
}

export function verifyIdentity(row, schema, expectedBranch = null) {
  if (!STAGE_NAME.test(schema) || row.schema !== schema || row.path !== schema ||
      row.events_safe !== true || row.review_safe !== true ||
      (expectedBranch !== null && row.branch !== expectedBranch)) {
    throw new Error('Staging connection schema/table/branch verification failed');
  }
}

export async function verifyStagingConnection(url, schema, expectedBranch = null) {
  const probe = postgres(url, { max: 1, connect_timeout: 15 });
  try {
    const [row] = await probe`SELECT current_schema() AS schema,
      current_setting('search_path') AS path,
      current_setting('neon.branch_id',true) AS branch,
      COALESCE(to_regclass('events') = to_regclass(${schema+'.events'}) AND to_regclass('events') <> to_regclass('public.events'), false) AS events_safe,
      COALESCE(to_regclass('review_queue') = to_regclass(${schema+'.review_queue'}) AND to_regclass('review_queue') <> to_regclass('public.review_queue'), false) AS review_safe`;
    verifyIdentity(row, schema, expectedBranch);
  } finally { await probe.end(); }
}
