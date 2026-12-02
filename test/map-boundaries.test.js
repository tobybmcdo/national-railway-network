import assert from 'node:assert/strict';
import test from 'node:test';
import { mercator } from '../src/geometry.js';
import { borderIntersectsLabel, boundaryLabelAnchors, strokeBoundaryGroups } from '../src/map-boundaries.js';
import countries from '../src/basemap/international-boundaries.js';
import detail from '../src/basemap/us-boundaries-detail.js';

const levels = ['overview','regional','local','detail'];
const groupedPaths = groups => groups.flatMap(group => group[4]);

test('close-zoom strokes retain border segments that cross the viewport', () => {
  const original = globalThis.Path2D;
  const commands = [];
  globalThis.Path2D = class {
    moveTo(x,y) { commands.push(['move',x,y]); }
    lineTo(x,y) { commands.push(['line',x,y]); }
  };
  try {
    const groups = [[-10000,0,10000,0,[[-10000,0,10000,0,10000,0]]]];
    const segments = [];
    strokeBoundaryGroups({stroke() {}},groups,0,0,100,80,2,segments);
    assert.deepEqual(commands,[['move',-16,40],['line',50,40],['line',116,40]]);
    assert.equal(borderIntersectsLabel(segments,50,47,15,6),false);
    assert.equal(borderIntersectsLabel(segments,50,47,15,6,Math.PI/4),true);
    assert.equal(borderIntersectsLabel([...segments,[50,44,50,56]],50,47,15,6),true);
  } finally {
    if (original === undefined) delete globalThis.Path2D;
    else globalThis.Path2D = original;
  }
});

test('border labels identify the correct sides of country, state and county borders', () => {
  const nearest = (groups,lat,lon) => {
    const {x,y} = mercator({lat,lon});
    return boundaryLabelAnchors(groups,x,-y,900,700,.05)[0];
  };
  const canada = nearest(countries,49,-100);
  assert.deepEqual(canada.pair,['United States','Canada']);
  assert.ok(canada.ny > 0,'The United States is south of this Canadian border');
  const mexico = nearest(countries,32.55,-117.05);
  assert.deepEqual(mexico.pair,['United States','Mexico']);
  assert.ok(mexico.ny < 0,'The United States is north of this Mexican border');
  const state = nearest(detail.states,38.9,-77.070);
  assert.deepEqual(state.pair,['District of Columbia','Virginia']);
  assert.ok(state.nx > 0 && state.ny < 0);
  const county = nearest(detail.counties,38.845,-77.085);
  assert.deepEqual(county.pair,['Arlington County','Alexandria city']);
  assert.ok(county.ny < 0);
});

function points(path) {
  let x = 0, y = 0;
  const result = [];
  for (let i = 0; i < path.length; i += 2) {
    x += path[i];
    y += path[i+1];
    result.push(x+','+y);
  }
  return result;
}

test('county lines meet the same state and coast geometry as borders gain detail', async () => {
  const details = await Promise.all(levels.map(async level =>
    (await import('../src/basemap/us-boundaries-'+level+'.js')).default,
  ));
  let previous;
  for (const detail of details) {
    const coastPoints = new Set(detail.land.flatMap(points));
    const statePoints = new Set(groupedPaths(detail.states).flatMap(points));
    const countyPaths = groupedPaths(detail.counties);
    const countyEnds = new Set(countyPaths.flatMap(path => {
      const vertices = points(path);
      return [vertices[0],vertices.at(-1)];
    }));
    const coastJunctions = new Set([...countyEnds].filter(point => coastPoints.has(point)));
    const stateJunctions = new Set([...countyEnds].filter(point => statePoints.has(point)));
    const vertexCounts = [coastPoints.size,statePoints.size,countyPaths.reduce((sum,path) => sum+path.length/2,0)];

    assert.ok(coastJunctions.size > 300,'County lines reach the land outline');
    assert.ok(stateJunctions.size > 900,'County lines reach state borders');
    if (previous) {
      vertexCounts.forEach((count,i) => assert.ok(count > previous.vertexCounts[i]));
      assert.deepEqual(stateJunctions,previous.stateJunctions);
      assert.ok([...previous.coastJunctions].every(point => coastJunctions.has(point)),
        'Coast junctions survive finer rendering');
    }
    previous = {vertexCounts,stateJunctions,coastJunctions};
  }
});
