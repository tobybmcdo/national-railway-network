const samples = new Map();
let enabled = false;
let longTaskObserver;

function recordRendererMetric(name,duration) {
  if (!enabled || !Number.isFinite(duration)) return;
  let values = samples.get(name);
  if (!values) samples.set(name,values = []);
  if (values.length === 3000) values.shift();
  values.push(Math.max(0,duration));
}

export function startRendererProfile() {
  samples.clear();
  enabled = true;
  if (typeof PerformanceObserver !== 'undefined') {
    try {
      longTaskObserver?.disconnect();
      longTaskObserver = new PerformanceObserver(entries => {
        for (const entry of entries.getEntries()) recordRendererMetric('long_task',entry.duration);
      });
      longTaskObserver.observe({type:'longtask',buffered:false});
    } catch { /* Long Task entries are not available in every Electron build. */ }
  }
}

export function stopRendererProfile() {
  enabled = false;
  longTaskObserver?.disconnect();
}

export function timeRenderer(name,callback) {
  if (!enabled) return callback();
  const started = performance.now();
  try { return callback(); }
  finally { recordRendererMetric(name,performance.now()-started); }
}

export function startRendererTimer() {
  return enabled ? performance.now() : null;
}

export function endRendererTimer(name,started) {
  if (started !== null) recordRendererMetric(name,performance.now()-started);
}

export function rendererProfileReport() {
  return Object.fromEntries([...samples].map(([name,values]) => {
    const sorted = [...values].sort((a,b) => a-b);
    const percentile = p => sorted[Math.min(sorted.length-1,Math.floor(sorted.length*p))] ?? 0;
    const totalMs = values.reduce((sum,value) => sum+value,0);
    return [name,{
      count:values.length,totalMs,
      meanMs:values.length ? totalMs/values.length : 0,
      p50Ms:percentile(.50),p95Ms:percentile(.95),maxMs:sorted.at(-1) ?? 0,
    }];
  }));
}

if (typeof window !== 'undefined') {
  window.railwayPerformance = {
    start:startRendererProfile,
    stop:stopRendererProfile,
    report:rendererProfileReport,
  };
}
