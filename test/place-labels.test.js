import assert from 'node:assert/strict';
import test from 'node:test';
import { placeLabelStyle } from '../src/geography-layers.js';

test('place labels scale with population and disappear as the map zooms out', () => {
  const city = placeLabelStyle('place',250000,.06);
  const town = placeLabelStyle('place',12000,.06);
  const neighborhood = placeLabelStyle('neighborhood',0,.06);
  assert.notEqual(city.font,town.font);
  assert.notEqual(town.font,neighborhood.font);
  assert.ok(city.priority < town.priority && town.priority < neighborhood.priority);
  assert.ok(placeLabelStyle('place',250000,.0005));
  assert.equal(placeLabelStyle('place',12000,.004),null);
  assert.equal(placeLabelStyle('place',1000,.04),null);
  assert.equal(placeLabelStyle('neighborhood',0,.03),null);
  assert.ok(placeLabelStyle('place',1000,.06));
});
