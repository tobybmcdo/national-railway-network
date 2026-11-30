import assert from 'node:assert/strict';
import {test} from 'node:test';
import {offsetPoint, stationGeometry} from '../src/geometry.js';
import {nearbyStationGroup, stationGroups} from '../src/station-groups.js';

test('nearby stations share a group name across projects and built infrastructure', () => {
  const origin = {lat:39,lon:-77};
  const station = (id,name,east) => ({
    id,name,kind:'station',points:stationGeometry(offsetPoint(origin,east,0),120,0),
  });
  const west = station('west','Downtown',0);
  const middle = station('middle','Library',100);
  const east = station('east','Market',200);
  const remote = station('remote','Airport',400);
  const world = {stations:[west,remote],projects:[{items:[middle,east]}]};
  const groups = stationGroups(world);
  assert.equal(groups.get(east.id),groups.get(west.id));
  assert.equal(groups.get(middle.id).name,'Downtown');
  assert.deepEqual(groups.get(west.id).members,[west,middle,east]);
  assert.notEqual(groups.get(remote.id),groups.get(east.id));
  assert.equal(nearbyStationGroup(world,station('new','',30)).id,west.id);
  world.projects = [{items:[east]}];
  assert.notEqual(stationGroups(world).get(east.id),stationGroups(world).get(west.id));
});
