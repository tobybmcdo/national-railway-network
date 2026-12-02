let worker;
let requestId = 0;
const requests = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./map-tile-worker.js',import.meta.url));
  worker.addEventListener('message',({data}) => {
    const request = requests.get(data.id);
    if (!request) return;
    requests.delete(data.id);
    if (data.error) request.reject(new Error(data.error));
    else request.resolve(data.tile);
  });
  worker.addEventListener('error',event => {
    const error = new Error(event.message || 'Map tile worker failed');
    worker.terminate();
    worker = undefined;
    for (const request of requests.values()) request.reject(error);
    requests.clear();
  });
  return worker;
}

export async function decodeMapTile(bytes) {
  const decoder = getWorker();
  const buffer = bytes instanceof ArrayBuffer
    ? bytes
    : bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
  const id = ++requestId;
  return new Promise((resolve,reject) => {
    requests.set(id,{resolve,reject});
    try {
      decoder.postMessage({id,buffer},[buffer]);
    } catch (error) {
      requests.delete(id);
      reject(error);
    }
  });
}
