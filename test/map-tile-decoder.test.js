import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { decodeMapTile } from '../src/map-tile-decoder.js';
import { readMapTile } from '../src/map-tile-store.js';

test('decodeMapTile decompresses tile paths and separates labels', async () => {
  const expected = {
    paths:{roads:[[0,1,2,3]],water:[]},
    labels:[['New York',-74,40,1000,'place']],
  };
  const compressed = gzipSync(Buffer.from(JSON.stringify({...expected.paths,labels:expected.labels})));
  const bytes = compressed.buffer.slice(compressed.byteOffset,compressed.byteOffset+compressed.byteLength);

  assert.deepEqual(await decodeMapTile(bytes),expected);
});

test('decodeMapTile rejects invalid compressed data', async () => {
  await assert.rejects(decodeMapTile(Buffer.from('not gzip data')));
});

test('decodeMapTile reads a real bundled city tile', async () => {
  const bytes = await readMapTile('new-york-regional','1200,1538');
  const tile = await decodeMapTile(bytes);

  assert.ok(tile.paths.roads.length > 0);
  assert.ok(tile.paths.buildings.length > 0);
  assert.ok(Array.isArray(tile.labels));
});
