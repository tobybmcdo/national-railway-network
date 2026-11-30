import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readMapTile} from '../src/map-tile-store.js';
import {stationAreaName} from '../src/station-names.js';

test('station names use nearby labels from the bundled map', async () => {
  assert.equal(await stationAreaName({lat:38.9072,lon:-77.0369},readMapTile),'Dupont Circle');
  assert.equal(await stationAreaName({lat:47.6062,lon:-122.3321},readMapTile),'Downtown Seattle');
  assert.equal(await stationAreaName({lat:0,lon:-140},readMapTile),'0.000°N 140.000°W');
});
