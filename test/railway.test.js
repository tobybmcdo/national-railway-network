import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { cities, newWorld, buildProject, buyCustomTrain, buyTrain, catalog, customEngines, distance, endpoint, findRailPath, pathLength, routePlan, stationPlatformSlots } from '../src/railway.js';
import { compileServices, demandServicesFor, getActiveTrains, validateRoute } from '../src/simulation.js';
import { createSaveStore } from '../src/saves.js';

test('catalog and custom engine speeds use representative real-world averages', () => {
  const mph = speed => speed * 1.609344;
  const expectedCatalog = {
    diesel:mph(29.9),electric:mph(66.4),metro:mph(18),narrow:mph(13),
    maglev:225,'high-speed':235,'regional-third-rail':mph(59),
    'regional-pantograph':mph(59),'regional-diesel':mph(59),
    'heavy-metro':mph(18),'light-metro':mph(18),streetcar:mph(6.8),'light-rail':mph(15.6),
  };
  for (const [id,speed] of Object.entries(expectedCatalog)) {
    assert.equal(catalog.find(model => model.id === id)?.speed,speed,id);
  }
  assert.equal(customEngines['diesel-commuter'].speed,mph(29.9));
  assert.equal(customEngines['hybrid-commuter'].speed,mph(29.9));
  assert.equal(customEngines['hybrid-commuter'].dieselSpeed,mph(29.9));
  assert.equal(customEngines['electric-commuter'].speed,mph(29.9));
  assert.equal(customEngines['hybrid-intercity'].speed,mph(66.4));
  assert.equal(customEngines['hybrid-intercity'].dieselSpeed,mph(59));
  assert.equal(customEngines['electric-intercity'].speed,mph(66.4));
});

test('each train model carries its representative acceleration and hybrid mode rates', () => {
  const expected = {
    diesel:.38,electric:.77,metro:1,narrow:.1,maglev:.9,'high-speed':.7,
    'regional-third-rail':.77,'regional-pantograph':.77,'regional-diesel':.38,
    'heavy-metro':1,'light-metro':1,streetcar:1.34,'light-rail':1.34,
  };
  for (const [id,rate] of Object.entries(expected)) {
    const model = catalog.find(item => item.id === id);
    assert.equal(model?.acceleration,rate,id);
    assert.equal(model?.braking,rate,id);
  }
  assert.equal(customEngines['diesel-commuter'].acceleration,.38);
  assert.equal(customEngines['hybrid-commuter'].acceleration,1.2);
  assert.equal(customEngines['hybrid-commuter'].dieselAcceleration,.91);
  assert.equal(customEngines['hybrid-intercity'].acceleration,.77);
  assert.equal(customEngines['hybrid-intercity'].dieselAcceleration,.91);
});

test('custom station length stays fixed as it pivots and large stations build straight', async () => {
  const {offsetPoint,trackCurvePercent,trackSectionGeometry} = await import('../src/geometry.js');
  const world = newWorld(cities[0]);
  const start = {point:world.city};
  const settings = {kind:'station',name:'Central',track:'standard',trackType:'standard',
    power:'none',elevation:'surface',platforms:1,platformSlots:[1],platformWidth:'normal',customLength:400};
  const aim = (east,north) => ({point:offsetPoint(start.point,east,north)});
  function station(lanes,stationTurn,pointer) {
    const layout = {...settings,lanes,stationTurn};
    return {...layout,...trackSectionGeometry(start,pointer,lanes,'station',layout)};
  }
  const curved = station(4,45,aim(200,0));
  assert.ok(curved.curvePercent > 0);
  assert.ok(Math.abs(pathLength(curved.points)-400) < .1);
  const east = station(48,0,aim(100,0));
  const north = station(48,0,aim(0,800));
  assert.deepEqual(east.points[0],north.points[0]);
  assert.notDeepEqual(east.points.at(-1),north.points.at(-1));
  for (const item of [east,north]) {
    assert.equal(item.length,400);
    assert.ok(Math.abs(pathLength(item.points)-400) < .1);
    assert.equal(item.trackPaths.length,48);
    assert.equal(trackCurvePercent(item),0);
  }
  world.projects.push({id:'draft',items:[{...east,id:'large',stationTurn:45}]});
  assert.throws(() => buildProject(world,'draft',{charge:false}),/straight above four tracks/);
  world.projects[0].items[0] = {...east,id:'large'};
  buildProject(world,'draft',{charge:false});
  assert.equal(world.stations[0].lanes,48);
});

test('construction stores endpoint elevations and enforces the four percent grade limit', async () => {
  const {elevationProfile,offsetPoint} = await import('../src/geometry.js');
  const world = newWorld(cities[0]);
  const points = [world.city,offsetPoint(world.city,200,0)];
  const rise = pathLength(points)*.04;
  const baseline = {id:'grade',kind:'track',power:'none',track:'standard',lanes:1,points};
  const track = {...baseline,...elevationProfile(points,0,rise)};
  const steep = {...baseline,...elevationProfile(points,0,rise+.1)};
  const station = {...track,kind:'station',name:'Slope',length:pathLength(points),platforms:1};
  world.projects = [{id:'draft',items:[steep]}];
  assert.throws(() => buildProject(world,'draft',{charge:false}),/grade cannot exceed 4%/);
  world.projects[0].items = [station];
  assert.throws(() => buildProject(world,'draft',{charge:false}),/Stations must be level/);
  world.projects[0].items = [track];
  buildProject(world,'draft',{charge:false});
  assert.deepEqual(world.tracks,[track]);
  assert.equal(track.grade,4);
});

test('elevation bands include their specified boundaries and underground tracks use the tunnel rate', async () => {
  const {elevationProfile,offsetPoint} = await import('../src/geometry.js');
  const world = newWorld(cities[0]);
  const points = [world.city,offsetPoint(world.city,200,0)];
  const track = feet => ({id:'track',kind:'track',power:'none',track:'standard',lanes:1,points,
    ...elevationProfile(points,feet*.3048,feet*.3048)});
  for (const [feet,type] of [[2.01,'elevated'],[2,'surface'],[0,'surface'],[-2,'surface'],
    [-2.01,'cut-and-cover'],[-15,'cut-and-cover'],[-15.01,'tunnel'],[-45.99,'tunnel'],[-46,'deep-tunnel']]) {
    assert.equal(track(feet).elevation,type,`${feet} ft`);
  }
  assert.equal(elevationProfile(points,-14.0208,-14.0208).elevation,'deep-tunnel');
  for (const feet of [-15,-30,-46]) {
    const item = track(feet);
    const projectWorld = newWorld(world.city);
    projectWorld.projects = [{id:'draft',items:[item]}];
    assert.equal(buildProject(projectWorld,'draft'),1520000);
    assert.equal(projectWorld.tracks[0].elevation,item.elevation);
  }
});

test('vertical clearance uses the height at a crossing and checks station footprints', async () => {
  const {elevationClearance,elevationProfile,offsetPoint,validateElevationClearance} = await import('../src/geometry.js');
  const point = (x,y) => offsetPoint({lat:0,lon:0},x,y);
  const item = (kind,points,start,end = start) => ({kind,lanes:1,platformSlots:[0],...elevationProfile(points,start,end),points});
  const ramp = item('track',[point(-200,0),point(200,0)],0,8);
  const cross = height => item('track',[point(0,-100),point(0,100)],height);
  const check = (a,b) => validateElevationClearance([a,b],[a]);
  assert.doesNotThrow(() => check(ramp,cross(4)));
  assert.throws(() => check(ramp,cross(6)),/vertical clearance/);
  assert.doesNotThrow(() => check(ramp,cross(4+elevationClearance)));
  assert.throws(() => check(cross(4),cross(4)),/vertical clearance/);
  const station = item('station',[point(0,0),point(0,200)],4);
  assert.throws(() => check(station,item('track',[point(-3,50),point(-3,150)],4)),/vertical clearance/);
  assert.throws(() => check(station,item('station',[point(0,195),point(0,395)],4)),/vertical clearance/);
  assert.doesNotThrow(() => check(station,item('station',[point(0,200),point(0,400)],4)));
  assert.doesNotThrow(() => check(station,item('station',[point(0,0),point(0,200)],4+elevationClearance)));
  assert.doesNotThrow(() => check(station,item('track',[point(0,-100),point(0,0)],4)));
});

test('a ramp routes between station elevations without joining tracks at a different height', async () => {
  const {elevationProfile,offsetPoint} = await import('../src/geometry.js');
  const world = newWorld(cities[0]);
  const point = x => offsetPoint(world.city,x,0);
  const item = (id,kind,x1,x2,start,end = start) => {
    const points = [point(x1),point(x2)];
    return {id,kind,track:'standard',lanes:1,platforms:1,points,...elevationProfile(points,start,end)};
  };
  world.stations = [item('low','station',-200,0,0),item('high','station',200,400,6)];
  world.tracks = [item('level','track',0,200,0)];
  assert.equal(findRailPath(world,'low','high',{modelId:'diesel'}),null);
  world.tracks = [item('ramp','track',0,200,0,6)];
  assert.ok(findRailPath(world,'low','high',{modelId:'diesel'}));
});

test('stations replace sections of built track without breaking the connected lanes', async () => {
  const {closestTrackPosition,offsetPoint,parallelTrackPaths,stationOnTrack} = await import('../src/geometry.js');
  const world = newWorld(cities[0]);
  const point = (x,y = 0) => offsetPoint(world.city,x,y);
  const track = {id:'main',kind:'track',track:'standard',trackType:'standard',
    power:'none',elevation:'surface',lanes:2,points:[point(0),point(1000)]};
  world.tracks.push(track);
  const {kind,points,...settings} = track;
  function station(id,from,to) {
    const layout = {lanes:2,platformSlots:[1],platformWidth:'normal'};
    const start = closestTrackPosition(point(from,4),[track],10,true);
    const end = closestTrackPosition(point(to,-4),[track],10);
    return {...settings,...layout,id,kind:'station',name:id,platforms:1,...stationOnTrack(start,end,layout)};
  }
  const first = station('First',350,200);
  const second = station('Second',600,800);
  assert.ok(Math.abs(first.length-150) < .01);
  const overlap = station('Overlap',300,500);
  world.projects.push({id:'overlap',items:[first,overlap]},{id:'stations',items:[first,second]});
  assert.throws(() => buildProject(world,'overlap',{charge:false}),/same section/);
  assert.deepEqual(world.tracks,[track]);
  assert.equal(world.stations.length,0);
  buildProject(world,'stations',{charge:false});
  assert.equal(world.tracks.length,3);
  assert.equal(world.stations.length,2);
  assert.ok(world.stations.every(item => !item.trackReplacement));
  assert.ok(Math.abs(world.tracks.reduce((sum,item) => sum+pathLength(item.points),0)-650) < .01);
  for (const path of parallelTrackPaths(track)) {
    const route = findRailPath(world,endpoint(path[0]),endpoint(path.at(-1)),{modelId:'diesel'});
    assert.deepEqual([...new Set(route.segments.map(segment => segment.itemId))],
      ['main','First','First:track-after','Second','Second:track-after']);
  }
});

test('station replacement connects the chosen lanes before the platform and preserves bypass tracks', async () => {
  const {elevationProfile,offsetPoint,parallelTrackPaths,stationOnTrack} = await import('../src/geometry.js');
  for (const [sourceLanes,stationLanes,sourceFirst,stationFirst] of [[4,2,1,0],[2,4,0,1]]) {
    const world = newWorld(cities[0]);
    const end = offsetPoint(world.city,1000,0);
    const track = {id:'main',kind:'track',track:'standard',trackType:'standard',lanes:sourceLanes,
      power:'none',points:[world.city,end],...elevationProfile([world.city,end],0,0)};
    const layout = {lanes:stationLanes,platformSlots:[stationLanes/2],platformWidth:'wide',sourceFirst,stationFirst};
    const station = {...track,...layout,id:'station',kind:'station',name:'Station',platforms:1,
      ...stationOnTrack({track,fraction:.25},{track,fraction:.65},layout)};
    world.tracks.push(track);
    world.projects.push({id:'draft',items:[station]});
    buildProject(world,'draft',{charge:false});
    const before = world.tracks.find(item => item.id === track.id);
    const oldPaths = parallelTrackPaths(track);
    const paths = parallelTrackPaths(before);
    const platforms = parallelTrackPaths(station);
    assert.ok(paths[sourceFirst].length > 2);
    assert.deepEqual(paths[sourceFirst][0],oldPaths[sourceFirst][0]);
    assert.deepEqual(paths[sourceFirst].at(-1),platforms[stationFirst][0]);
    const spacing = index => pathLength([platforms[stationFirst][index],platforms[stationFirst+1][index]]);
    assert.ok(Math.abs(spacing(0)-spacing(10)) < .01,'Track spacing is constant through the station');
    for (const [index,path] of oldPaths.entries()) {
      const route = findRailPath(world,endpoint(path[0]),endpoint(path.at(-1)),{modelId:'diesel'});
      assert.ok(route);
      const middle = index >= sourceFirst && index < sourceFirst+2 ? 'station' : `station:bypass:${index}`;
      assert.ok(route.segments.some(segment => segment.itemId === middle));
    }
  }
});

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

test('routing follows a curved station lane through its selected track connection', async () => {
  const { closestEndpoint, offsetPoint, parallelTrackPaths, trackSectionGeometry } = await import('../src/geometry.js');
  const world = newWorld(cities[0]);
  const junction = world.city;
  const west = offsetPoint(junction,-150,0);
  const north = offsetPoint(junction,100,150);
  const track = {id:'track',kind:'track',track:'standard',lanes:3,points:[west,junction]};
  const start = {...closestEndpoint(junction,[track],1),laneMap:[2]};
  const station = {id:'station',kind:'station',track:'standard',lanes:1,laneConnection:{},
    ...trackSectionGeometry(start,{point:north},1,'station')};
  const lanePoints = station.trackPaths[0];
  const steps = lanePoints.slice(1).map((point,index) => pathLength([lanePoints[index],point]));
  assert.ok(Math.max(...steps)-Math.min(...steps) < .001,'The station arc has evenly spaced samples');
  world.tracks.push(track);
  world.stations.push(station);
  const lane = parallelTrackPaths(track)[2];
  const route = findRailPath(world,station.id,endpoint(lane[0]),{modelId:'diesel'});
  assert.deepEqual(route.segments.map(segment => segment.itemId),[station.id,track.id]);
  assert.deepEqual(route.segments[0].points.at(-1),lane.at(-1));
  assert.ok(route.segments[0].points.length > 2);
  assert.ok(Math.abs(route.segments[0].length - pathLength(station.trackPaths[0])/2) < .01);
});

test('station arc limits apply to both radius and total turn', async () => {
  const { offsetPoint, trackSectionGeometry } = await import('../src/geometry.js');
  const point = (x,y) => offsetPoint({lat:0,lon:0},x,y);
  const start = {point:point(0,0),inside:point(-10,0)};
  const station = (x,y) => trackSectionGeometry(start,{point:point(x,y)},2,'station');
  assert.ok(station(300,100).curvePercent < 100);
  assert.ok(station(30,15).curvePercent > 100,'Reject a small radius even with a modest total turn');
  assert.ok(station(300,500).curvePercent > 100,'Reject a wide curve with a turn over 90 degrees');
  assert.equal(station(300,0).curvePercent,0);
});

test('a crossover joins the opposite lanes of compatible track sections', async () => {
  const {closestEndpoint,crossoverGeometry,offsetPoint,parallelTrackPaths} = await import('../src/geometry.js');
  const origin = {lat:39,lon:-77};
  const point = east => offsetPoint(origin,east,0);
  const makeTrack = (id,points) => ({id,kind:'track',track:'standard',lanes:2,points});
  const west = makeTrack('west',[point(-100),point(0)]);
  const east = makeTrack('east',[point(100),point(200)]);
  const start = closestEndpoint(west.points.at(-1),[west],1,2);
  const end = closestEndpoint(east.points[0],[east],1,2);
  const crossover = {...makeTrack('crossover',[]),...crossoverGeometry(start,end)};
  const [westLane] = parallelTrackPaths(west);
  const [eastLane,opposite] = parallelTrackPaths(east);
  assert.deepEqual(crossover.trackPaths[0][0],westLane.at(-1));
  assert.deepEqual(crossover.trackPaths[0].at(-1),opposite[0]);
  const world = {...newWorld(cities[0]),tracks:[west,crossover,east]};
  const train = {modelId:'diesel'};
  const route = findRailPath(world,endpoint(westLane[0]),endpoint(opposite.at(-1)),train);
  assert.deepEqual(route.segments.map(segment => segment.itemId),['west','crossover','east']);
  assert.equal(findRailPath(world,endpoint(westLane[0]),endpoint(eastLane.at(-1)),train),null);
});

test('a crossover placed inside existing track builds and connects the two lanes', async () => {
  const {closestTrackPosition,crossoverOnTrack,offsetPoint,parallelTrackPaths} = await import('../src/geometry.js');
  const world = newWorld(cities[0]);
  const point = east => offsetPoint(world.city,east,0);
  const track = {id:'main',kind:'track',track:'standard',trackType:'standard',lanes:2,
    elevation:'surface',power:'none',points:[point(0),point(200)]};
  const [first,second] = parallelTrackPaths(track);
  const target = closestTrackPosition(point(100),[track],12,false,true);
  assert.equal(target.track,track);
  const crossover = {...crossoverOnTrack(target),id:'crossover'};
  world.tracks.push(track);
  world.projects.push({id:'draft',items:[crossover]});
  buildProject(world,'draft',{charge:false});
  const train = {modelId:'diesel'};
  const route = findRailPath(world,endpoint(first[0]),endpoint(second.at(-1)),train);
  assert.deepEqual(route.segments.map(segment => segment.itemId),['main','crossover','main']);
  assert.ok(findRailPath(world,endpoint(first[0]),endpoint(first.at(-1)),train));
});

test('a station has at most one platform in each of its track gaps and outside edges', () => {
  assert.deepEqual(stationPlatformSlots(2,3,[2]),[0,1,2]);
  assert.deepEqual(stationPlatformSlots(2,2,[0,9,0]),[0,1]);
  const {world,a} = fixture();
  const project = {id:'platform-layout',items:[{...a,lanes:2,platforms:4,platformSlots:[0,1,2,3]}]};
  world.projects = [project];
  assert.throws(() => buildProject(world,project.id),/platform count/);
  Object.assign(project.items[0],{platforms:3,platformSlots:[0,1,1]});
  assert.throws(() => buildProject(world,project.id),/platform count/);
  project.items[0].platformSlots = [0,1,2];
  buildProject(world,project.id);
  assert.deepEqual(world.stations[0].platformSlots,[0,1,2]);
});

test('platform widths reshape an existing approach and keep station rails evenly spaced', async () => {
  const {closestEndpoint,distance,offsetPoint,parallelTrackPaths,stationPlatformBlocks,trackSectionGeometry,
    tracksWithStationApproaches} = await import('../src/geometry.js');
  const origin = {lat:0,lon:0};
  const point = east => offsetPoint(origin,east,0);
  const approach = {id:'approach',kind:'track',lanes:2,points:[point(-180),origin]};
  const start = closestEndpoint(origin,[approach],1,2);
  const end = {point:point(180)};
  for (const [platformWidth,expectedGap] of [['narrow',4.5],['normal',6.5],['wide',9]]) {
    const layout = {platformWidth,platformSlots:[1]};
    const station = {id:'station',kind:'station',lanes:2,...layout,...trackSectionGeometry(start,end,2,'station',layout)};
    const [first,second] = station.trackPaths;
    assert.ok(Math.abs(distance(first[0],second[0])-expectedGap) < .01);
    assert.ok(Math.abs(distance(first[15],second[15])-expectedGap) < .01);
    assert.ok(Math.abs(distance(first.at(-1),second.at(-1))-expectedGap) < .01);
    const [platform] = stationPlatformBlocks(station);
    assert.ok(platform.length > 4);
    assert.ok(Math.abs(distance(platform[0],platform.at(-1))-(expectedGap-2)) < .01);
    const [adjusted] = tracksWithStationApproaches([approach],[station]);
    const original = parallelTrackPaths(approach);
    const reshaped = parallelTrackPaths(adjusted);
    assert.deepEqual(reshaped.map(path => path.at(-1)),[first[0],second[0]]);
    assert.deepEqual(reshaped.map(path => path[0]),original.map(path => path[0]));
    assert.ok(Math.abs(distance(...reshaped.map(path => path[1]))-4.5) < .01);
    const connection = trackSectionGeometry(closestEndpoint(end.point,[station],1,2),{point:point(480)},2);
    assert.deepEqual(connection.trackPaths.map(path => path[0]),station.trackPaths.map(path => path.at(-1)));
    assert.ok(Math.abs(distance(...connection.trackPaths.map(path => path.at(-1)))-4.5) < .01);
    const settled = connection.points.findIndex(center => distance(end.point,center) > 80);
    assert.ok(Math.abs(distance(...connection.trackPaths.map(path => path[settled]))-4.5) < .01);
  }
});

test('station widening gives short and long straight approaches the same gentle curve', async () => {
  const {closestEndpoint,distance,offsetPoint,trackCurvePercent,trackCurveSpeed,trackSectionGeometry} =
    await import('../src/geometry.js');
  const origin = {lat:39,lon:-77};
  const point = east => offsetPoint(origin,east,0);
  const layout = {platformWidth:'wide',platformSlots:[1,2]};
  const station = {kind:'station',lanes:3,...layout,
    ...trackSectionGeometry({point:point(-180)},{point:origin},3,'station',layout)};
  const snap = closestEndpoint(origin,[station],1,3);
  const curves = [120,337,800].map(length => {
    const section = trackSectionGeometry(snap,{point:point(length)},3);
    const settled = section.points.findIndex(center => distance(origin,center) >= 80);
    assert.ok(Math.abs(distance(section.trackPaths[0][settled],section.trackPaths[1][settled])-4.5) < .01);
    const curve = trackCurvePercent(section);
    assert.ok(curve > 0 && curve < 50);
    assert.ok(trackCurveSpeed(curve) > 50);
    return curve;
  });
  assert.ok(Math.max(...curves)-Math.min(...curves) < 1);
});

test('a six-track station keeps two open ends when connected to four tracks', async () => {
  const {closestEndpoint,distance,offsetPoint,parallelTrackPaths,stationLaneMapping,trackSectionGeometry,
    tracksWithStationApproaches} = await import('../src/geometry.js');
  const junction = {lat:0,lon:0};
  const point = east => offsetPoint(junction,east,0);
  const approach = {id:'approach',kind:'track',lanes:4,points:[point(-200),junction]};
  const snap = closestEndpoint(junction,[approach],1,6);
  const layout = {platformWidth:'wide',platformSlots:[2,4]};
  for (const atStart of [true,false]) {
    for (const first of [0,1,2]) {
      const laneMap = stationLaneMapping(snap,6,atStart,first);
      const connected = {...snap,laneMap};
      const free = {point:point(200)};
      const section = trackSectionGeometry(atStart ? connected : free,atStart ? free : connected,6,'station',layout);
      const [adjusted] = tracksWithStationApproaches([approach],[section]);
      const incoming = parallelTrackPaths(adjusted).map(path => path.at(-1));
      assert.equal(section.trackPaths.length,6);
      assert.equal(laneMap.filter(lane => lane === null).length,2);
      const endpoints = section.trackPaths.map(path => atStart ? path[0] : path.at(-1));
      for (const [index,lane] of laneMap.entries()) {
        if (lane !== null) assert.deepEqual(endpoints[index],incoming[lane]);
        else assert.ok(incoming.every(point => distance(endpoints[index],point) > 1));
      }
      assert.equal(new Set(endpoints.map(endpoint)).size,6);
    }
  }
});

test('building commits station approach changes and preserves an existing junction', async () => {
  const {closestEndpoint,offsetPoint,parallelTrackPaths,trackSectionGeometry} = await import('../src/geometry.js');
  const world = newWorld(cities[0]);
  const junction = {lat:0,lon:0};
  const point = east => offsetPoint(junction,east,0);
  const common = {track:'standard',power:'none',elevation:'surface',lanes:2};
  const track = {...common,id:'existing',kind:'track',points:[point(-160),junction]};
  const layout = {platformWidth:'wide',platformSlots:[1]};
  const start = closestEndpoint(junction,[track],1,2);
  const station = {...common,...layout,id:'station',kind:'station',name:'Market',platforms:1,laneConnection:{},
    ...trackSectionGeometry(start,{point:point(150)},2,'station',layout)};
  world.tracks = [track,{...track,id:'other',points:[junction,point(200)]}];
  world.projects = [{id:'project',items:[station]}];
  const budget = world.budget;
  assert.throws(() => buildProject(world,'project'),/already has another connection/);
  assert.equal(world.tracks[0],track);
  assert.equal(world.budget,budget);
  world.tracks.pop();
  buildProject(world,'project');
  const paths = parallelTrackPaths(world.tracks[0]);
  assert.deepEqual(paths.map(path => path.at(-1)),station.trackPaths.map(path => path[0]));
  const plan = findRailPath(world,endpoint(paths[0][0]),station.id,{modelId:'diesel'});
  assert.deepEqual(plan.segments.map(segment => segment.itemId),['existing','station']);
});

test('construction accepts twenty-four tracks and twenty-five platform positions', async () => {
  const {offsetPoint,stationPlatformBlocks,trackSectionGeometry} = await import('../src/geometry.js');
  const world = newWorld(cities[0]);
  const start = {point:world.city};
  const end = {point:offsetPoint(world.city,120,0)};
  const layout = {platformWidth:'wide',platformSlots:stationPlatformSlots(24,25)};
  const station = {id:'advanced-station',name:'Central',kind:'station',track:'standard',power:'none',elevation:'surface',
    lanes:24,platforms:25,...layout,...trackSectionGeometry(start,end,24,'station',layout)};
  world.projects = [{id:'advanced',items:[station]}];
  station.lanes = 25;
  assert.throws(() => buildProject(world,'advanced'),/construction settings/);
  station.lanes = 24;
  buildProject(world,'advanced');
  assert.equal(world.stations[0].trackPaths.length,24);
  assert.equal(stationPlatformBlocks(world.stations[0]).length,25);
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

test('construction connections require matching type, gauge and elevation but allow different power', () => {
  for (const [key,value] of [['trackType','high-speed'],['track','narrow'],['elevation','tunnel']]) {
    const {world} = fixture();
    world.projects[0].items[2][key] = value;
    assert.throws(() => buildProject(world,'starter',{charge:false}),/must match in track type, gauge, and elevation/);
    assert.equal(world.tracks.length,0);
  }
  const {world} = fixture();
  world.projects[0].items[2].power = 'third rail';
  buildProject(world,'starter',{charge:false});
  assert.equal(world.tracks[0].power,'third rail');
});

test('through trains slow on platform tracks according to type and keep full speed on bypass lanes', () => {
  for (const [trackType,limit] of [['standard',40],['high-speed',60]]) {
    for (const lane of [0,1]) {
      const {world,a,b} = fixture();
      const [, ,connector] = world.projects[0].items;
      const path = lat => [{lat,lon:-76.995},{lat,lon:-76.985}];
      const paths = [path(39),path(39.00004)];
      const middle = {...a,id:'through',name:'Through',trackType,lanes:2,platformSlots:[2],
        points:path(39.00002),trackPaths:paths};
      a.trackType = b.trackType = trackType;
      world.projects[0].items = [a,b,middle,{...connector,trackType,points:[a.points.at(-1),paths[lane][0]]},
        {...connector,id:'last',trackType,points:[paths[lane].at(-1),b.points[0]]}];
      buildProject(world,'starter',{charge:false});
      const unit = buyTrain(world,'regional-diesel',2,{charge:false});
      const {legs,model} = routePlan(world,{stops:[a.id,b.id]},{unitId:unit.id,interval:10});
      const passing = legs[0].segments.filter(segment => segment.itemId === middle.id);
      assert.equal(passing.length,2);
      assert.ok(passing.every(segment => segment.platformAdjacent === (lane === 0)));
      assert.ok(passing.every(segment => segment.speed === (lane === 0
        ? Math.min(limit*1.609344,model.speed) : model.speed)));
    }
  }
});

test('guideway lane limits and train compatibility are enforced', () => {
  const {world,a,b} = fixture();
  const items = world.projects[0].items;
  for (const item of items) item.trackType = 'maglev';
  items[2].lanes = 3;
  assert.throws(() => buildProject(world,'starter'),/construction settings/);
  items[2].lanes = 1;
  buildProject(world,'starter');
  const maglev = buyTrain(world,'maglev',4,{charge:false});
  const diesel = buyTrain(world,'regional-diesel',2,{charge:false});
  assert.ok(findRailPath(world,a.id,b.id,maglev));
  assert.equal(findRailPath(world,a.id,b.id,diesel),null);
});

test('a saved custom consist uses its commuter average on electrified and non-electrified segments', () => {
  const {world,a,b} = fixture();
  a.power = 'high-voltage';
  b.power = 'overhead';
  buildProject(world,'starter');
  const cars = [{type:'double',seating:'business'},{type:'cafe'}];
  const unit = buyCustomTrain(world,'hybrid-commuter',cars);
  cars[0].type = 'single';
  const route = {stops:[a.id,b.id]};
  const service = {unitId:unit.id,interval:15};
  const saved = JSON.parse(JSON.stringify(world));
  const {model,legs:[leg]} = routePlan(saved,route,service);
  assert.equal(model.length,72);
  assert.deepEqual(leg.segments.map(segment =>
    Math.round(segment.length * 0.06 / segment.minutes / 1.609344)),[30,30,30]);
  saved.stations[0].length = 71;
  assert.throws(() => routePlan(saved,route,service),/platform long enough/);
});

test('street-running traffic changes travel time and train position by operating period', () => {
  const {world,a,b} = fixture();
  for (const item of world.projects[0].items) {
    item.trackType = 'street-running';
    item.power = 'low-voltage';
  }
  buildProject(world,'starter');
  const unit = buyTrain(world,'streetcar',1,{charge:false});
  const service = {unitId:unit.id,interval:15};
  world.routes.push({id:'streetcar',name:'Streetcar',color:'#008888',stops:[a.id,b.id],
    services:{night:service,morning:service}});
  const [night,morning] = compileServices(world);
  const congestionRatio = morning.plan.legs[0].travelMinutes / night.plan.legs[0].travelMinutes;
  assert.ok(congestionRatio > 1 && congestionRatio < 2);
  const [earlyTrain] = getActiveTrains([night],1);
  const [peakTrain] = getActiveTrains([morning],361);
  assert.ok(earlyTrain.point.lon > peakTrain.point.lon);
});

test('trains accelerate after departure and brake before arrival', () => {
  const {world,a,b} = fixture();
  buildProject(world,'starter',{charge:false});
  const unit = buyTrain(world,'diesel',2,{charge:false});
  world.routes.push({id:'accelerating',name:'Accelerating',color:'#008888',stops:[a.id,b.id],
    services:{night:{unitId:unit.id,interval:15}}});
  const [service] = compileServices(world);
  const leg = service.plan.legs[0];
  assert.ok(leg.segments.every(segment => segment.acceleration === .38));
  assert.ok(leg.segments.some(segment => segment.motionProfile.phases
    .some(phase => phase.type === 'accelerate' && phase.acceleration === .38)));
  assert.ok(leg.segments.some(segment => segment.motionProfile.phases.some(phase => phase.type === 'cruise')));
  const origin = leg.segments[0].points[0];
  const destination = leg.segments.at(-1).points.at(-1);
  const positionAt = seconds => getActiveTrains([service],seconds/60)[0].point;
  const distanceAfterFiveSeconds = distance(origin,positionAt(5));
  const distanceAfterTenSeconds = distance(origin,positionAt(10));
  const distanceTenSecondsBeforeArrival = distance(positionAt(leg.travelMinutes*60-10),destination);
  const distanceFiveSecondsBeforeArrival = distance(positionAt(leg.travelMinutes*60-5),destination);
  assert.ok(distanceAfterTenSeconds > distanceAfterFiveSeconds*2);
  assert.ok(distanceTenSecondsBeforeArrival > distanceFiveSecondsBeforeArrival*2);
});

test('an unaffordable project keeps the draft and places no infrastructure', () => {
  const { world } = fixture();
  world.budget = 0;
  assert.throws(() => buildProject(world, 'starter'), /Insufficient/);
  assert.equal(world.projects.length, 1);
  assert.equal(world.stations.length + world.tracks.length, 0);
});

test('route plans use the selected platform on both legs of an intermediate stop', () => {
  const world = newWorld(cities[0]);
  const point = x => ({lat:world.city.lat,lon:world.city.lon+x});
  const rail = {track:'standard',trackType:'standard',power:'none',elevation:'surface',lanes:2};
  const station = (id,from,to) => ({...rail,id,name:id,kind:'station',points:[point(from),point(to)],
    length:400,platforms:2,platformSlots:[0,2]});
  world.stations = [station('west',0,.004),station('middle',.008,.012),station('east',.016,.020)];
  world.tracks = [
    {...rail,id:'west-track',kind:'track',points:[point(.004),point(.008)]},
    {...rail,id:'east-track',kind:'track',points:[point(.012),point(.016)]},
  ];
  const unit = buyTrain(world,'diesel',4);
  const service = {unitId:unit.id,interval:10};
  const route = {stops:['west','middle','east'],stopPlatforms:{middle:1}};
  const {legs} = routePlan(world,route,service);
  assert.equal(legs[0].segments.at(-1).lane,1);
  assert.equal(legs[1].segments[0].lane,1);
  const opposite = routePlan(world,{...route,stopPlatforms:{middle:2}},service);
  assert.equal(opposite.legs[0].segments.at(-1).lane,0);
  assert.throws(() => routePlan(world,{...route,stopPlatforms:{west:2,middle:1}},service),/middle \(platform 1\)/);
});

test('routes enforce connectivity, electrification, length, and terminus platforms', () => {
  const { world, a, b } = fixture();
  buildProject(world, 'starter');
  const unit = buyTrain(world, 'diesel', 4);
  const route = { stops: [a.id, b.id], firstPlatform: 1 };
  const originalPlan = routePlan(world, route, { unitId: unit.id, interval: 10 });
  assert.equal(originalPlan.legs[0].segments.length, 3);
  const selectedTrack = originalPlan.legs[0].segments[1];
  const guidedPlan = routePlan(world,{...route,trackChoices:[{from:a.id,to:b.id,
    segments:[{itemId:selectedTrack.itemId,lane:selectedTrack.lane}]}]},{unitId:unit.id,interval:10});
  assert.ok(guidedPlan.legs[0].segments.some(segment => segment.itemId === selectedTrack.itemId));
  assert.throws(() => routePlan(world,{...route,trackChoices:[{from:a.id,to:b.id,
    segments:[{itemId:'missing track',lane:0}]}]},{unitId:unit.id,interval:10}),/connects/);
  assert.throws(() => routePlan(world, { ...route, firstPlatform: 2 }, { unitId: unit.id, interval: 10 }), /terminus/);
  const electric = buyTrain(world, 'electric', 4);
  assert.throws(() => routePlan(world, route, { unitId: electric.id, interval: 10 }), /compatible/);
  b.length = 40;
  assert.throws(() => routePlan(world, route, { unitId: unit.id, interval: 10 }), /long enough/);
  b.length = 175;
  world.tracks = [];
  assert.throws(() => routePlan(world, route, { unitId: unit.id, interval: 10 }), /connects/);
});

test('routes can save stops and service separately before they start running', () => {
  const {world,a,b} = fixture();
  buildProject(world,'starter');
  const unit = buyTrain(world,'diesel',4);
  const route = {id:'future',name:'Future Line',color:'#008888',stops:[],services:{}};
  world.routes.push(route);
  assert.equal(validateRoute(world,route),route);
  assert.deepEqual(compileServices(world),[]);
  route.stops.push(a.id,b.id);
  assert.equal(validateRoute(world,route),route);
  assert.deepEqual(compileServices(world),[]);
  route.services.morning = {unitId:unit.id,interval:15};
  route.stops.pop();
  assert.equal(validateRoute(world,route),route);
  assert.deepEqual(compileServices(world),[]);
  route.stops.push(b.id);
  assert.equal(compileServices(world).length,1);
  route.services.morning.stops = [a.id];
  assert.deepEqual(compileServices(world),[]);
  route.services.morning.stops.push(b.id);
  world.tracks = [];
  assert.throws(() => validateRoute(world,route),/No compatible track/);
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

test('demand schedules support exact train counts and shorter catalog consists', () => {
  const {world,a,b} = fixture();
  buildProject(world,'starter');
  const unit = buyTrain(world,'diesel',4);
  const route = {id:'demand',name:'Demand Line',color:'#008888',stops:[a.id,b.id],services:{},demandServices:{
    peak:{unitId:unit.id,interval:12,trainCount:3,cars:2},
    moderate:{unitId:unit.id,interval:20,trainCount:1},
    low:{unitId:unit.id,interval:17,trainCount:2},
    minimal:{unitId:unit.id,interval:30,trainCount:0},
  }};
  world.routes.push(route);
  world.serviceAssignmentMode = 'trains';
  const counts = compileServices(world);
  assert.equal(counts.find(({period}) => period.id === 'peak').plan.model.length,50);
  for (const [time,count] of [[0,2],[29.99,2],[30,0],[299,0],[350,2],[360,1],[389.99,1],[390,3],[569.99,3],
    [570,1],[960,3],[1140,1],[1289.99,1],[1290,2],[1440,2],[1470,0],[1830,3]]) {
    assert.equal(getActiveTrains(counts,time).length,count,`Demand at minute ${time}`);
  }
  route.demandServices.peak.cars = 5;
  assert.throws(() => validateRoute(world,route),/available length/);
  route.demandServices.peak.cars = 2;
  world.serviceAssignmentMode = 'interval';
  const intervals = compileServices(world);
  assert.equal(intervals.find(({period}) => period.id === 'peak').service.interval,12);
  assert.equal(getActiveTrains(intervals,390).length,1);
  assert.equal(getActiveTrains(intervals,1440).length,0);
  assert.equal(getActiveTrains(intervals,1443).length,1);
  const migrated = {services:{},demandServices:{
    high:{unitId:'high',trainCount:4},medium:{unitId:'medium',trainCount:2},
  }};
  assert.equal(demandServicesFor(migrated).moderate.trainCount,2);
  delete migrated.demandServices.medium;
  assert.equal(demandServicesFor(migrated).moderate.trainCount,4);
});

test('a route-wide train type selects an available consist for each enabled demand', () => {
  const {world,a,b} = fixture();
  buildProject(world,'starter');
  buyTrain(world,'diesel',2);
  const larger = buyTrain(world,'diesel',4);
  const route = {id:'type',name:'Type Line',color:'#008888',stops:[a.id,b.id],trainType:'diesel',
    demandServices:{peak:{enabled:true,interval:12,cars:3},moderate:{enabled:false,interval:20}}};
  world.routes.push(route);
  const schedules = compileServices(world);
  assert.ok(schedules.every(({period,plan}) => period.id === 'peak' && plan.unit.id === larger.id && plan.unit.cars === 3));
  assert.equal(schedules.length,2);
  assert.equal(route.demandServices.peak.unitId,undefined);
  route.trainType = '';
  assert.deepEqual(compileServices(world),[]);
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
  const branchNode = endpoint(world.tracks[1].points[0]);
  const guided = findRailPath(world,'from','to',unit,[{itemId:'branch',lane:0,node:branchNode}]);
  assert.ok(guided.segments.some(segment => segment.itemId === 'branch'));
  assert.equal(findRailPath(world,'from','to',unit,[{itemId:'missing track',lane:0}]),null);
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

test('short snapped tracks curve along their full length', async () => {
  const {offsetPoint,trackCurvePercent,trackSectionGeometry} = await import('../src/geometry.js');
  const origin = {lat:0,lon:0};
  const point = (east,north) => offsetPoint(origin,east,north);
  const start = {point:origin,inside:point(-10,0)};
  const end = {point:point(90,90)};
  for (const target of [end,{...end,inside:point(90,100)},{point:point(170,170)}]) {
    for (const path of trackSectionGeometry(start,target,2).trackPaths) {
      const curvature = path.slice(2).map((_,index) => trackCurvePercent({points:path.slice(index,index+3)}));
      assert.ok(Math.min(...curvature) > 50);
      assert.ok(Math.max(...curvature)-Math.min(...curvature) < 1);
    }
  }
  assert.deepEqual(trackSectionGeometry({point:origin},end,1).points,[origin,end.point]);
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
