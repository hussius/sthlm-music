import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const workerPath = fileURLToPath(new URL('./worker.js', import.meta.url));
export const CRAWLER_TIMEOUT_MS = 3 * 60 * 1000;

/** Each crawler gets its own process, so a timeout cannot leave work running in the API. */
export function runWorker(entry, { timeoutMs = CRAWLER_TIMEOUT_MS, spawnFn = spawn, env = process.env, sampleMemory = false } = {}) {
  return new Promise((resolve) => {
    const child = spawnFn(process.execPath, [workerPath, entry.id], {
      cwd: projectRoot,
      stdio: 'inherit',
      env: { ...env },
      // A process group lets Linux/macOS terminate Chromium descendants as well.
      detached: process.platform !== 'win32',
    });
    let settled = false;
    let timedOut = false;
    let timer;
    const started = Date.now();
    let peakRssKiB = 0;
    // Linux/macOS process-group RSS (sum includes shared pages; sampled, not cgroup peak).
    const sample = () => {
      if (!child.pid || process.platform === 'win32') return;
      try {
        const output = execFileSync('ps', ['-eo', 'pgid=,rss='], { encoding: 'utf8', timeout: 1000 });
        let rss = 0;
        for (const line of output.trim().split('\n')) {
          const [pgid, memory] = line.trim().split(/\s+/).map(Number);
          if (pgid === child.pid) rss += memory;
        }
        peakRssKiB = Math.max(peakRssKiB, rss);
      } catch { /* ps unavailable */ }
    };
    const sampler = sampleMemory ? setInterval(sample, 1000) : undefined;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(sampler);
      const runtimeSeconds = (Date.now() - started) / 1000;
      if (sampleMemory) console.log(JSON.stringify({event:'crawler_metrics', crawler:entry.id,runtimeSeconds,peakRssMiB:peakRssKiB?Math.round(peakRssKiB/1024):null,exitCode:result.code??null}));
      resolve({ ...result, runtimeSeconds, peakRssKiB });
    };
    timer = timeoutMs > 0 ? setTimeout(() => {
      timedOut = true;
      console.error(`Timed out: ${entry.name}`);
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') child.kill('SIGKILL');
      }
      // Wait for close before starting another job; do not overlap crawls.
    }, timeoutMs) : undefined;
    child.once('error', (error) => finish({ success: false, error: error.message }));
    child.once('close', (code, signal) => {
      // A parser may throw before browser.close(); do not leave its descendants behind.
      if (process.platform !== 'win32' && child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Group already gone. */ }
      }
      finish({ success: code === 0 && !timedOut, code, signal, timedOut });
    });
  });
}

/** Sequential order and best-effort continuation match the original daily pipeline. */
export async function runPipeline(entries, stages = [], { run = runWorker, log = console.log } = {}) {
  const results = [];
  for (const entry of entries) {
    log(`\nCrawling ${entry.name}...`);
    try {
      results.push({ id: entry.id, ...await run(entry) });
    } catch (error) {
      results.push({ id: entry.id, success: false, error: error.message });
    }
  }
  for (const stage of stages) {
    log(`\n${stage.name}...`);
    // Existing postprocessors had no timeout; preserve that policy in this refactor.
    try {
      const result = await run(stage, { timeoutMs: 0 });
      if (!result.success) log(`${stage.name} failed`);
    } catch (error) {
      log(`${stage.name} failed: ${error.message}`);
    }
  }
  const successful = results.filter((result) => result.success).length;
  log(`\nSuccessful crawlers: ${successful}/${entries.length}`);
  log(`Failed crawlers: ${entries.length - successful}/${entries.length}`);
  return results;
}
