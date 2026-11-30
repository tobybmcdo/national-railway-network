import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { cities, newWorld, buildProject, buyTrain, findRailPath, routePlan } from '../src/railway.js';
import { compileServices, getActiveTrains, validateRoute } from '../src/simulation.js';
import { createSaveStore } from '../src/saves.js';

test('overlap detection checks track lanes, elevations and shared endpoints', async () => {
  const { overlapsTrackAtSameElevation, offsetPoint } = await import('../src/geometry.js');
  const origin = {lat:39,lon:-77};
  const point = (x,y) => offsetPoint(origin,x,y);
  const track = (points,elevation = 'surface') => ({points,elevation,lanes:1});
  const first = track([point(0,0),point(100,0)]);
  assert.equal(overlapsTrackAtSameElevation(first,[track([point(100,0),point(0,0)])]),true);
  assert.equal(overlapsTrackAtSameElevation(first,[track([point(50,-50),point(50,50)])]),true);
  assert.equal(overlapsTrackAtSameElevation(first,[track([point(50,0),point(50,50)])]),true);
  assert.equal(overlapsTrackAtSameElevation(first,[track([point(100,0),point(150,0)])]),false);
  assert.equal(overlapsTrackAtSameElevation(first,[track([point(50,-50),point(50,50)],'elevated')]),false);
  assert.equal(overlapsTrackAtSameElevation(first,[track([point(0,4.5),point(100,4.5)])]),false);
  const curvedLane = {...first,trackPaths:[[point(0,0),point(50,20),point(100,0)]]};
  assert.equal(overlapsTrackAtSameElevation(curvedLane,[track([point(50,10),point(50,30)])]),true);
});

function fixture() {
  const world = newWorld(cities[0]);
  const common = { track: 'standard', power: 'none', elevation: 'surface', lanes: 1 };
  const station = (id, start) => ({
    ...common, id, name: id, kind: 'station', platforms: 1, length: 175,
    points: [{ lat: 39, lon: start }, { lat: 39, lon: start + 0.002 }],
  });
  const a = station('Union Station', -77);
  const b = station('West Station', -76.98);
  world.projects.push({ id: 'starter', items: [
    a, b, { ...common, id: 'connector', kind: 'track', points: [a.points[1], b.points[0]] },
  ] });
  return { world, a, b };
}

test('construction commits both stations and the connector as a single project', () => {
  const { world } = fixture();
  const initial = world.budget;
  assert.ok(buildProject(world, 'starter') > 0);
  assert.ok(world.budget < initial);
  assert.equal(world.stations.length, 2);
  assert.equal(world.tracks.length, 1);
  assert.equal(world.projects.length, 0);
});

test('an unaffordable project keeps the draft and places no infrastructure', () => {
  const { world } = fixture();
  world.budget = 0;
  assert.throws(() => buildProject(world, 'starter'), /Insufficient/);
  assert.equal(world.projects.length, 1);
  assert.equal(world.stations.length + world.tracks.length, 0);
});

test('routes enforce connectivity, electrification, length, and terminus platforms', () => {
  const { world, a, b } = fixture();
  buildProject(world, 'starter');
  const unit = buyTrain(world, 'diesel', 4);
  const route = { stops: [a.id, b.id], firstPlatform: 1 };
  assert.equal(routePlan(world, route, { unitId: unit.id, interval: 10 }).legs[0].segments.length, 3);
  assert.throws(() => routePlan(world, { ...route, firstPlatform: 2 }, { unitId: unit.id, interval: 10 }), /terminus/);
  const electric = buyTrain(world, 'electric', 4);
  assert.throws(() => routePlan(world, route, { unitId: electric.id, interval: 10 }), /compatible/);
  b.length = 40;
  assert.throws(() => routePlan(world, route, { unitId: unit.id, interval: 10 }), /long enough/);
  b.length = 175;
  world.tracks = [];
  assert.throws(() => routePlan(world, route, { unitId: unit.id, interval: 10 }), /connects/);
});

test('timetable offsets affect departures and trains move on the connected railway', () => {
  const { world, a, b } = fixture();
  buildProject(world, 'starter');
  const unit = buyTrain(world, 'diesel', 4);
  const route = validateRoute(world, {
    id: 'a', name: 'A Line', color: '#008888', stops: [a.id, b.id], offset: 3,
    services: { morning: { unitId: unit.id, interval: 15 } },
  });
  world.routes.push(route);
  const schedules = compileServices(world);
  assert.equal(getActiveTrains(schedules, 362).length, 0);
  const [departure] = getActiveTrains(schedules, 363);
  const [moving] = getActiveTrains(schedules, 363.5);
  assert.ok(moving.point.lon > departure.point.lon);
  assert.equal(getActiveTrains(schedules, 371).length, 0);
});

test('three-slot save store keeps manual saves and two autosave snapshots', async () => {
  const directory = await mkdtemp(join(process.cwd(), '.railway-test-'));
  try {
    const store = createSaveStore(directory);
    const { world } = fixture();
    assert.equal(await store.load(2), null);
    await store.save(2, world);
    const first = store.save(2, { ...world, clock: 420 }, 'auto');
    const second = store.save(2, { ...world, clock: 480 }, 'auto');
    await Promise.all([first, second]);
    assert.equal((await store.load(2)).clock, 360);
    assert.equal((await store.load(2, 'auto')).clock, 480);
    assert.equal((await store.load(2, 'previous')).clock, 420);
    assert.equal(await store.load(1), null);
    assert.equal(await store.load(3), null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test('each parallel track connects to its matching lane in either placement direction', async () => {
  const { closestEndpoint, distance, offsetPoint, parallelTrackPaths, trackLaneMapping, trackSectionGeometry,
    trackSpacing } = await import('../src/geometry.js');
  const junction = { lat: 38.9, lon: -77 };
  const west = offsetPoint(junction, -200, 0);
  const northeast = offsetPoint(junction, 100, 200);
  const east = offsetPoint(northeast, 200, 0);
  for (const gauge of ['standard', 'narrow']) {
    for (let lanes = 2; lanes <= 6; lanes++) {
      const previous = { track: gauge, lanes, points: [west, junction] };
      const next = { track: gauge, lanes, points: [east, northeast] };
      const start = closestEndpoint(junction, [previous], 1);
      const end = closestEndpoint(northeast, [next], 1);
      const forward = trackSectionGeometry(start, end, lanes).trackPaths;
      const backward = trackSectionGeometry(end, start, lanes).trackPaths;
      assert.equal(forward.length, lanes);
      for (let lane = 1; lane < forward.length; lane++) {
        for (const [index,point] of forward[lane].entries()) {
          assert.ok(Math.abs(distance(point,forward[lane-1][index])-trackSpacing) < .01);
        }
      }
      for (const [index, path] of forward.entries()) {
        const from = parallelTrackPaths(previous)[index];
        const to = parallelTrackPaths(next)[lanes - 1 - index];
        assert.deepEqual(path[0], from.at(-1));
        assert.deepEqual(path.at(-1), to.at(-1));
        assert.ok(path[1].lon > path[0].lon);
        assert.ok(path.at(-2).lon < path.at(-1).lon);
        assert.deepEqual(backward[lanes - 1 - index][0], path.at(-1));
        assert.deepEqual(backward[lanes - 1 - index].at(-1), path[0]);
      }
      const saved = JSON.parse(JSON.stringify({ lanes, ...trackSectionGeometry(start, { point: northeast }, lanes) }));
      const continued = trackSectionGeometry(closestEndpoint(northeast, [saved], 1), { point: east }, lanes);
      assert.deepEqual(continued.trackPaths.map(path => path[0]), saved.trackPaths.map(path => path.at(-1)));
    }
  }
  const previous = { lanes: 2, points: [west, junction] };
  const wider = trackSectionGeometry(closestEndpoint(junction, [previous], 1), { point: northeast }, 5);
  const previousEnds = parallelTrackPaths(previous).map(path => path.at(-1));
  assert.deepEqual(wider.trackPaths.map(path => path[0]),[0,0,1,1,1].map(index => previousEnds[index]));
  const middle = Math.floor(wider.points.length/2);
  assert.ok(Math.abs(distance(wider.trackPaths[0][middle],wider.trackPaths[1][middle])-trackSpacing) < .01);
  const corridor = {id:'corridor',kind:'track',lanes:6,track:'standard',points:[west,junction]};
  const snap = closestEndpoint(junction,[corridor],1);
  const existing = parallelTrackPaths(corridor);
  const pairCenter = {lat:(existing[1].at(-1).lat+existing[2].at(-1).lat)/2,lon:junction.lon};
  const pair = closestEndpoint(pairCenter,[corridor],1,2);
  assert.equal(pair.firstLane,1);
  const paired = trackSectionGeometry({point:northeast},pair,2);
  assert.deepEqual(paired.trackPaths.map(path => path.at(-1)),[2,1].map(index => existing[index].at(-1)));
  assert.ok(paired.trackPaths[0].every((point,index) =>
    Math.abs(distance(point,paired.trackPaths[1][index])-trackSpacing) < .01));
  const triple = closestEndpoint(existing[4].at(-1),[corridor],1,3);
  assert.equal(triple.firstLane,3);
  assert.deepEqual(trackLaneMapping(triple,3,true),[3,4,5]);
  for (let existingCount = 1; existingCount <= 6; existingCount++) {
    for (let newCount = 1; newCount <= 6; newCount++) {
      const end = {item:{lanes:existingCount},atStart:false};
      const first = Math.max(0,existingCount-newCount);
      const mapping = trackLaneMapping(end,newCount,true,first);
      assert.equal(mapping.length,newCount);
      assert.deepEqual([...new Set(mapping)],Array.from({length:Math.min(newCount,existingCount)},(_,i) => first+i));
      assert.deepEqual(trackLaneMapping(end,newCount,false,first),mapping.toReversed());
    }
  }
  const outerLane = closestEndpoint(existing[5].at(-1),[corridor],1);
  const directlySnapped = trackSectionGeometry(outerLane,{point:northeast},1);
  assert.deepEqual(directlySnapped.trackPaths[0][0],existing[5].at(-1));
  const selected = trackSectionGeometry({...snap,laneMap:[5]}, {point:northeast},1);
  assert.deepEqual(selected.trackPaths[0][0],existing[5].at(-1));
  const reverse = trackSectionGeometry({point:northeast},{...snap,laneMap:[2,0]},2);
  assert.deepEqual(reverse.trackPaths.map(path => path.at(-1)),[2,0].map(index => existing[index].at(-1)));

  const station = (id,points) => ({id,kind:'station',lanes:1,track:'standard',points});
  const from = station('from',[offsetPoint(existing[5][0],-100,0),existing[5][0]]);
  const disconnected = station('wrong lane',[offsetPoint(existing[0][0],-100,0),existing[0][0]]);
  const to = station('to',[northeast,east]);
  const world = {tracks:[corridor,{...selected,id:'branch',kind:'track',track:'standard',lanes:1,laneConnection:true}],
    stations:[from,disconnected,to]};
  const unit = {modelId:'diesel'};
  const route = findRailPath(world,'from','to',unit);
  assert.deepEqual(route.segments.find(segment => segment.itemId === 'corridor').points,existing[5]);
  assert.equal(findRailPath(world,'wrong lane','to',unit),null);
});

test('curve percentage uses the tightest parallel lane and 100% at a 100 m radius', async () => {
  const { offsetPoint, trackCurvePercent } = await import('../src/geometry.js');
  const center = { lat: 0, lon: 0 };
  const arc = radius => [0, Math.PI / 4, Math.PI / 2].map(angle =>
    offsetPoint(center, radius * Math.cos(angle), radius * Math.sin(angle)));
  assert.equal(trackCurvePercent({ points: [center, offsetPoint(center, 100, 0)] }), 0);
  assert.ok(Math.abs(trackCurvePercent({ points: arc(100) }) - 100) < 0.001);
  assert.ok(trackCurvePercent({ points: arc(150), trackPaths: [arc(150), arc(90)] }) > 100);
  const turn = offsetPoint(center, 10, 0);
  assert.equal(trackCurvePercent({ points: [center, turn, center] }), Infinity);
});

test('station dimensions are at map scale and connected tracks follow the endpoint tangent', async () => {
  const { distance } = await import('../src/railway.js');
  const { stationGeometry, closestEndpoint, trackGeometry } = await import('../src/geometry.js');
  const center = { lat: 39, lon: -77 };
  const points = stationGeometry(center, 240, 90);
  assert.ok(Math.abs(distance(...points) - 240) < 0.1);
  const snap = closestEndpoint(points[1], [{ id: 'station', points }], 50);
  assert.equal(snap.itemId, 'station');
  assert.equal(closestEndpoint(center, [{ id: 'station', points }], 50), null);
  const end = { lat: 39.006, lon: -76.998 };
  const curved = trackGeometry(snap.point, end, snap.inside);
  assert.deepEqual(curved[0], points[1]);
  assert.deepEqual(curved.at(-1), end);
  assert.ok(curved[1].lon > curved[0].lon);
  assert.ok(Math.abs(curved[1].lat - curved[0].lat) < Math.abs(curved[1].lon - curved[0].lon));
});

test('map projection and pointer coordinates round-trip at regional and station zoom', async () => {
  const { createProjection, offsetPoint } = await import('../src/geometry.js');
  const { distance } = await import('../src/railway.js');
  const center = cities[0];
  for (const zoom of [0.0001, 0.03, 5]) {
    const camera = createProjection(center, zoom, 1280, 720);
    assert.deepEqual(camera.project(center), { x: 640, y: 360 });
    const location = offsetPoint(center, 30, 140);
    assert.ok(distance(location, camera.unproject(camera.project(location))) < 0.001);
  }
});

test('loop services honor period-specific stop order and keep running across midnight', () => {
  const { world, a, b } = fixture();
  buildProject(world, 'starter');
  const unit = buyTrain(world, 'diesel', 4);
  world.routes.push(validateRoute(world, {
    id: 'loop', name: 'Loop', color: '#008888', loop: true, stops: [a.id, b.id],
    services: { late: { unitId: unit.id, interval: 1, stops: [b.id, a.id] } },
  }));
  const [schedule] = compileServices(world);
  assert.equal(schedule.plan.legs.length, 2);
  assert.equal(schedule.plan.legs[0].segments[0].from, b.id);
  const trains = getActiveTrains([schedule], 1440);
  assert.ok(trains.length > 0);
  assert.ok(trains.every(train => train.id !== 'loop-1440'));
});
