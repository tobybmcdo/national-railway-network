import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readMapTile} from '../src/map-tile-store.js';
import {stationAreaName} from '../src/station-names.js';

test('station names use nearby streets in detailed and regional map areas', async () => {
  assert.equal(await stationAreaName({lat:47.6062,lon:-122.3321},readMapTile),'Madison Street');
  assert.equal(await stationAreaName({lat:47.61,lon:-122.2},readMapTile),'Main Street');
});

test('station names fall back to specific nearby places or Station', async () => {
  assert.equal(await stationAreaName({lat:38.9107,lon:-77.0434},readMapTile),'Dupont Circle');
  assert.equal(await stationAreaName({lat:38.93635,lon:-77.08187},readMapTile),'Embassy Park');
  assert.equal(await stationAreaName({lat:0,lon:-140},readMapTile),'Station');
});

test('missing street data does not fall back to Downtown Seattle or Seattle', async () => {
  const placesOnly = (bundle,id) => bundle === 'geo-places'
    ? readMapTile(bundle,id)
    : Promise.reject(new Error('Street tiles unavailable'));
  assert.equal(await stationAreaName({lat:47.6062,lon:-122.3321},placesOnly),'Station');
});
