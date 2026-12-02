import { decodeMapTile } from './map-tile-decoder.js';

self.addEventListener('message',async event => {
  const {key,bytes} = event.data;
  try {
    self.postMessage({key,...await decodeMapTile(bytes)});
  } catch (error) {
    self.postMessage({key,error:error instanceof Error ? error.message : String(error)});
  }
});
