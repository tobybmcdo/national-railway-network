import { distance, elevationAt, elevationNames, elevationProfile, maximumGrade, parallelTrackPaths, sliceTrackPath, stationOnTrack, stationPlatformWidths, trackCurvePercent, tracksWithStationApproaches, tracksWithStationReplacements, validateElevationClearance } from './geometry.js';
import { formatLength } from './units.js';
export { distance };

export const maximumTrackLanes = 24;
export const maximumCustomStationTracks = 48;

export const trackTypes = {
  standard: {name: 'Standard', maxLanes: 4, platformMph:40},
  'high-speed': {name: 'High Speed', maxLanes: 4, platformMph:60},
  maglev: {name: 'Maglev', maxLanes: 2, platformMph:80},
  'street-running': {name: 'Street-running', maxLanes: 2, platformMph:15},
};

export const powerTypes = {
  none: 'None',
  'high-voltage': 'HV Pantograph',
  'low-voltage': 'LV Pantograph',
  'third rail': 'Third Rail',
};

export const stationLayouts = {
  xo: 'Left platform', ox: 'Right platform',
  oxo: 'Center platform', xoox: 'Side platforms',
  ooxo: 'One platform between tracks 2 and 3', oxoo: 'One platform between tracks 1 and 2',
  oxoxo: 'Two center platforms',
  ooxoo: 'One center platform', oxooxo: 'Two inner platforms', xoooox: 'Two side platforms',
  oxoxoxo: 'Three inner platforms', xooxoox: 'Center and side platforms',
};

const mph = value => value * 1.609344;
const conventional = ['standard'];
const intercity = ['standard','high-speed'];
// Representative service averages, stored in km/h. Urban and commuter values use
// FTA 2025 revenue speeds; intercity/regional use Acela/Regional schedule averages;
// narrow gauge uses the Durango & Silverton scheduled trip; high-speed and maglev
// use representative Tokyo–Shin-Osaka and Shanghai route averages.
const averageSpeed = Object.freeze({
  commuter:mph(29.9),intercity:mph(66.4),regional:mph(59),heavyRail:mph(18),lightRail:mph(15.6),
  streetcar:mph(6.8),narrowGauge:mph(13),highSpeed:235,maglev:225,
});
// Representative starting acceleration in m/s², based on published examples:
// DMU 0.38, regional FLIRT 0.77, electric FLIRT 1.2, hybrid FLIRT 0.91,
// ETR1000 0.7, Athens Metro 1.0, Siemens S70 1.34; narrow gauge 0.1.
const acceleration = Object.freeze({diesel:.38,regional:.77,commuter:1.2,hybridDiesel:.91,
  metro:1,highSpeed:.7,maglev:.9,street:1.34,narrow:.1});
const trainset = (id,name,speed,types,power,carLength,minCars,price,rate) =>
  ({id,name,speed,acceleration:rate,braking:rate,track:'standard',types,power,carLength,minCars,price});

export const cities = [
  ['Washington, D.C.', -77.0369, 38.9072],
  ['New York', -74.006, 40.7128],
  ['Chicago', -87.6298, 41.8781],
  ['Atlanta', -84.388, 33.749],
  ['Denver', -104.9903, 39.7392],
  ['Seattle', -122.3321, 47.6062],
  ['Los Angeles', -118.2437, 34.0522],
  ['Dallas', -96.797, 32.7767],
].map(([name, lon, lat]) => ({ name, lon, lat }));

export const maximumCatalogCars = 16;

export const catalog = [
  { id: 'diesel', name: 'Regional diesel', track: 'standard', power: null, carLength: 25, minCars: 2, speed: averageSpeed.commuter, acceleration:acceleration.diesel, braking:acceleration.diesel, price: 1800000 },
  { id: 'electric', name: 'Intercity electric', track: 'standard', types: intercity, power: 'overhead', carLength: 26, minCars: 4, speed: averageSpeed.intercity, acceleration:acceleration.regional, braking:acceleration.regional, price: 2500000 },
  { id: 'metro', name: 'Metro electric', track: 'standard', power: 'third rail', carLength: 19, minCars: 4, speed: averageSpeed.heavyRail, acceleration:acceleration.metro, braking:acceleration.metro, price: 1200000 },
  { id: 'narrow', name: 'Narrow-gauge diesel', track: 'narrow', power: null, carLength: 17, minCars: 2, speed: averageSpeed.narrowGauge, acceleration:acceleration.narrow, braking:acceleration.narrow, price: 900000 },
  trainset('maglev','Maglev',averageSpeed.maglev,['maglev'],null,26,4,4800000,acceleration.maglev),
  trainset('high-speed','High-Speed',averageSpeed.highSpeed,['high-speed'],'high-voltage',26,4,3600000,acceleration.highSpeed),
  trainset('regional-third-rail','Intercity Regional · Third Rail',averageSpeed.regional,intercity,'third rail',25,2,2200000,acceleration.regional),
  trainset('regional-pantograph','Intercity Regional · Pantograph',averageSpeed.regional,intercity,'high-voltage',25,2,2200000,acceleration.regional),
  trainset('regional-diesel','Intercity Regional · Diesel',averageSpeed.regional,intercity,null,25,2,2000000,acceleration.diesel),
  trainset('heavy-metro','Heavy Metro',averageSpeed.heavyRail,conventional,'third rail',20,4,1300000,acceleration.metro),
  trainset('light-metro','Light Metro',averageSpeed.heavyRail,conventional,'low-voltage',17,2,1100000,acceleration.metro),
  trainset('streetcar','Streetcar',averageSpeed.streetcar,['street-running','standard'],'low-voltage',16,1,850000,acceleration.street),
  trainset('light-rail','Light Rail',averageSpeed.lightRail,['standard','street-running'],'low-voltage',20,1,1050000,acceleration.street),
];

export const customEngines = {
  'diesel-commuter': {name:'Diesel Commuter',speed:averageSpeed.commuter,acceleration:acceleration.diesel,braking:acceleration.diesel,types:conventional,length:21,price:3000000},
  'hybrid-commuter': {name:'Hybrid Commuter',speed:averageSpeed.commuter,dieselSpeed:averageSpeed.commuter,acceleration:acceleration.commuter,dieselAcceleration:acceleration.hybridDiesel,braking:acceleration.commuter,dieselBraking:acceleration.hybridDiesel,power:'high-voltage',types:conventional,length:21,price:4400000},
  'electric-commuter': {name:'Electric Commuter',speed:averageSpeed.commuter,acceleration:acceleration.commuter,braking:acceleration.commuter,power:'high-voltage',types:conventional,length:20,price:3800000},
  'hybrid-intercity': {name:'Hybrid Intercity',speed:averageSpeed.intercity,dieselSpeed:averageSpeed.regional,acceleration:acceleration.regional,dieselAcceleration:acceleration.hybridDiesel,braking:acceleration.regional,dieselBraking:acceleration.hybridDiesel,power:'high-voltage',types:intercity,length:23,price:6200000},
  'electric-intercity': {name:'Electric Intercity',speed:averageSpeed.intercity,acceleration:acceleration.regional,braking:acceleration.regional,power:'high-voltage',types:intercity,length:22,price:5500000},
};

export const customCars = {
  single: {name:'Single Decker',length:25,price:900000},
  double: {name:'Double Decker',length:26,price:1250000},
  sleeper: {name:'Sleeper',length:26,price:1450000},
  observation: {name:'Double-decker Observation',length:26,price:1550000},
  cafe: {name:'Cafe',length:25,price:1100000},
};
export const seatingClasses = {coach:'Coach',business:'Business',first:'First Class'};
export const minimumCustomCars = 2;
export const maximumCustomCars = 16;

export function customTrainDetails(engineId, consist) {
  if (!Object.hasOwn(customEngines,engineId) || !Array.isArray(consist)
    || !consist.length || consist.length > maximumCustomCars) {
    throw new Error('Choose an engine and 1 to 16 cars.');
  }
  const engine = customEngines[engineId];
  let {length,price} = engine;
  for (const car of consist) {
    if (!car || !Object.hasOwn(customCars,car.type)
      || (car.type === 'cafe' ? car.seating != null : !Object.hasOwn(seatingClasses,car.seating))) {
      throw new Error('Choose a valid car type and seating class.');
    }
    const spec = customCars[car.type];
    length += spec.length;
    price += spec.price + ({business:150000,first:300000}[car.seating] ?? 0);
  }
  return {...engine,name:`Custom ${engine.name}`,track:'standard',length,price};
}

export function trainModel(unit) {
  if (unit?.modelId === 'custom') {
    const model = customTrainDetails(unit.engine,unit.consist);
    return unit.name ? {...model,name:unit.name} : model;
  }
  const model = catalog.find(item => item.id === unit?.modelId);
  return model && {...model,length:unit.cars * model.carLength};
}

export function trainTypeKey(unit) {
  if (unit.modelId !== 'custom') return unit.modelId;
  return `custom:${JSON.stringify([unit.engine,unit.consist.map(car => [car.type,car.seating ?? null])])}`;
}

export function fleetTrainTypes(fleet) {
  const types = new Map();
  for (const unit of fleet) {
    const key = trainTypeKey(unit);
    if ((types.get(key)?.cars ?? 0) < unit.cars) types.set(key,unit);
  }
  return types;
}
export const routeCatalogCarSteps = new Map([
  ['heavy-metro',1],['light-metro',1],['light-rail',1],['maglev',2],['high-speed',2],
]);

export function newWorld(city, name = city.name) {
  return {
    version: 1, id: crypto.randomUUID(), name, city, budget: 250000000,
    clock: 360, stations: [], tracks: [], projects: [], fleet: [], routes: [],
    colors: [], layers: {}, createdAt: new Date().toISOString(),
  };
}

export function pathLength(points) {
  return points.slice(1).reduce((total, point, index) => total + distance(points[index], point), 0);
}

export function projectCost(project) {
  return project.items.map(item => {
    const elevation = { surface: 1, elevated: 2.2, 'cut-and-cover': 4, tunnel: 4, 'deep-tunnel': 4 }[item.elevation];
    const power = item.power === 'none' ? 0 : 500;
    const cost = item.kind === 'station'
      ? 900000 + item.length * (item.platforms * 3200 + item.lanes * (2200 + power)) * elevation
      : pathLength(item.points) * item.lanes * (1900 + power) * elevation;
    return { id: item.id, cost: Math.round(cost) };
  });
}

export const minimumStationLength = 30;
export const maximumStationLength = 1200;
export function stationLengthRange(units) {
  return `${formatLength(minimumStationLength,units)} to ${formatLength(maximumStationLength,units)}`;
}

export function validStationLength(length) {
  return Number.isFinite(length) && length >= minimumStationLength && length <= maximumStationLength;
}

export function stationPlatformSlots(lanes,count,selected = []) {
  const slots = [...new Set(selected)].filter(slot => Number.isInteger(slot) && slot >= 0 && slot <= lanes).slice(0,count);
  const available = Array.from({length:lanes+1},(_,slot) => slot)
    .sort((a,b) => Math.abs(a-lanes/2)-Math.abs(b-lanes/2));
  for (const slot of available) {
    if (slots.length >= count) break;
    if (!slots.includes(slot)) slots.push(slot);
  }
  return slots.sort((a,b) => a-b);
}

export function stationPassSpeed(station) {
  return mph((trackTypes[station.trackType] ?? trackTypes.standard).platformMph);
}

function platformAdjacent(station,lane,platform) {
  if (!station.platforms) return false;
  if (lane == null) return true;
  const slots = station.platformSlots ?? stationPlatformSlots(station.lanes,station.platforms);
  return slots.some((slot,index) => (platform == null || platform === index+1) &&
    (lane === station.lanes-slot || lane === station.lanes-slot-1));
}

export function sameTrackCharacteristics(a,b) {
  return a.track === b.track && (a.trackType ?? 'standard') === (b.trackType ?? 'standard');
}

export function validateTrackConnections(items,changedItems) {
  const effectiveItems = new Map([...items,...changedItems].map(item => [item.id,item]));
  const changedIds = new Set(changedItems.map(item => item.id));
  for (const item of effectiveItems.values()) {
    if (!item.crossover) continue;
    const {itemId,from,to,firstLane} = item.crossover;
    const source = effectiveItems.get(itemId);
    if (source && !changedIds.has(item.id) && !changedIds.has(itemId)) continue;
    if (source?.kind !== 'track' || source.crossover || !sameTrackCharacteristics(item,source) ||
        !(from >= 0 && from < to && to <= 1) || !Number.isInteger(firstLane) ||
        firstLane < 0 || firstLane+1 >= source.lanes ||
        Math.abs(elevationAt(item)-elevationAt(source,from)) > 1e-6 ||
        Math.abs(elevationAt(item,1)-elevationAt(source,to)) > 1e-6 ||
        item.trackPaths?.length !== 2 || item.trackPaths.some((path,index) => {
          const rails = parallelTrackPaths(source);
          return !path.length ||
            endpoint(path[0]) !== endpoint(sliceTrackPath(rails[firstLane+index],from,from)[0]) ||
            endpoint(path.at(-1)) !== endpoint(sliceTrackPath(rails[firstLane+1-index],to,to)[0]);
        })) throw new Error('The source track changed. Place the crossover again.');
  }
  const endpoints = item => new Set([item.points,...parallelTrackPaths(item)]
    .flatMap(path => {
      const first = path[0], last = path.at(-1);
      const keys = [railEndpoint(item,first,0),railEndpoint(item,last,1)];
      if (item.elevationMeters == null) keys.push(`legacy:${endpoint(first)}`,`legacy:${endpoint(last)}`);
      return keys;
    }));
  const changed = new Map();
  for (const item of changedItems) {
    for (const key of endpoints(item)) {
      if (!changed.has(key)) changed.set(key,[]);
      changed.get(key).push(item);
    }
  }
  for (const item of items) {
    for (const key of endpoints(item)) {
      if (changed.get(key)?.some(other => other.id !== item.id && (!sameTrackCharacteristics(item,other) ||
          (item.elevationMeters == null && other.elevationMeters == null && elevationAt(item) !== elevationAt(other))))) {
        throw new Error('Connected track and stations must match in track type, gauge, and elevation.');
      }
    }
  }
}

export function validateConstructionItem(item,units) {
  const trackType = item.trackType;
  const custom = item.kind === 'station' && item.customLength != null;
  const maxLanes = custom && Object.hasOwn(trackTypes,trackType) ? maximumCustomStationTracks
    : trackType == null ? maximumTrackLanes
    : Object.hasOwn(trackTypes,trackType) ? trackTypes[trackType].maxLanes : 0;
  if (!['station', 'track'].includes(item.kind)
    || !Number.isInteger(item.lanes) || item.lanes < 1 || item.lanes > maxLanes
    || !['standard', 'narrow'].includes(item.track)
    || (item.power !== 'overhead' && !Object.hasOwn(powerTypes,item.power))
    || !Object.hasOwn(elevationNames,item.elevation)
    || !Array.isArray(item.points) || item.points.length < 2
    || item.points.some(point => !Number.isFinite(point.lat) || !Number.isFinite(point.lon)
      || Math.abs(point.lat) > 90 || Math.abs(point.lon) > 180)
    || pathLength(item.points) < 1) {
    throw new Error('Enter valid construction settings and geometry.');
  }
  if (item.kind === 'station' && (!item.name?.trim() || !validStationLength(item.length)
    || !Number.isInteger(item.platforms)
    || item.platforms < 1 || item.platforms > item.lanes + 1
    || (item.platformWidth != null && !Object.hasOwn(stationPlatformWidths,item.platformWidth))
    || (item.platformSlots != null && (!Array.isArray(item.platformSlots)
      || item.platformSlots.length !== item.platforms
      || new Set(item.platformSlots).size !== item.platforms
      || item.platformSlots.some(slot => !Number.isInteger(slot) || slot < 0 || slot > item.lanes))))) {
    throw new Error(`Enter a station name, a length from ${stationLengthRange(units)}, and a valid platform count.`);
  }
  if (item.elevationMeters != null || item.endElevationMeters != null || item.grade != null) {
    const {elevationMeters,endElevationMeters,grade} = item;
    if (![elevationMeters,endElevationMeters,grade].every(Number.isFinite)) throw new Error('Enter a valid elevation.');
    const profile = elevationProfile(item.points,elevationMeters,endElevationMeters);
    if (item.kind === 'station' && elevationMeters !== endElevationMeters) throw new Error('Stations must be level.');
    if (Math.abs(profile.grade) > maximumGrade+1e-8) throw new Error('Track grade cannot exceed 4%.');
    if (Math.abs(profile.grade-grade) > 1e-8 || item.elevation !== profile.elevation) throw new Error('The stored elevation and grade must match the track geometry.');
  }
  if (custom && (!validStationLength(item.customLength) || item.length !== item.customLength ||
      Math.abs(pathLength(item.points)-item.length) > 1 ||
      (item.lanes > 4 && (item.stationTurn || trackCurvePercent(item) > .01)))) {
    throw new Error('Custom stations must match their selected length and be straight above four tracks.');
  }
}

export function buildProject(world, projectId, {charge = true} = {}) {
  const project = world.projects.find(item => item.id === projectId);
  if (!project?.items.length) throw new Error('Add construction to this project first.');
  project.items.forEach(item => validateConstructionItem(item,world.units));
  const existing = [...world.tracks, ...world.stations];
  const ids = [...existing, ...project.items].map(item => item.id);
  if (ids.some(id => !id) || new Set(ids).size !== ids.length) {
    throw new Error('Construction item IDs must be unique.');
  }
  const cost = charge ? projectCost(project).reduce((total, row) => total + row.cost, 0) : 0;
  if (charge && cost > world.budget) throw new Error('Insufficient funds to build this project.');
  const stations = project.items.filter(item => item.kind === 'station');
  const tracks = project.items.filter(item => item.kind === 'track');
  const allTracks = [...world.tracks,...tracks];
  validateTrackApproaches(allTracks,[...world.stations,...stations],stations);
  const adjusted = tracksWithStationApproaches(allTracks,stations);
  validateTrackReplacements(world.tracks,adjusted,stations);
  const finalTracks = tracksWithStationReplacements(adjusted,stations);
  const previouslyBuilt = new Set(world.tracks);
  const changedTracks = finalTracks.filter(track => !previouslyBuilt.has(track));
  for (const track of changedTracks) {
    if (track.grade != null && Math.abs(track.grade) > maximumGrade+1e-8) {
      throw new Error('Track grade cannot exceed 4% after connecting the station approaches.');
    }
  }
  validateElevationClearance([...finalTracks,...world.stations,...stations],[...changedTracks,...stations]);
  validateTrackConnections([...finalTracks,...world.stations,...stations],
    [...changedTracks,...stations]);
  world.tracks = finalTracks;
  world.stations.push(...stations.map(station => {
    if (!station.trackApproaches && !station.trackReplacement) return station;
    const {trackApproaches,trackReplacement,...builtStation} = station;
    return builtStation;
  }));
  if (charge) world.budget -= cost;
  world.projects = world.projects.filter(item => item.id !== projectId);
  return cost;
}

function validateTrackReplacements(builtTracks,adjusted,stations) {
  const replacements = stations.filter(station => station.trackReplacement);
  if (!replacements.length) return;
  const built = new Set(builtTracks.map(track => track.id));
  const tracks = new Map(adjusted.map(track => [track.id,track]));
  const ranges = new Map();
  for (const station of replacements) {
    const {itemId,from,to,sourceFirst,stationFirst} = station.trackReplacement;
    const track = tracks.get(itemId);
    if (!track || !built.has(itemId)) throw new Error('The existing track for this station is no longer available.');
    const connected = Math.min(track.lanes,station.lanes);
    const legacy = sourceFirst == null && stationFirst == null && track.lanes === station.lanes;
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to > 1 || from >= to ||
        (!legacy && (from === 0 || to === 1 || !Number.isInteger(sourceFirst) || sourceFirst < 0 ||
          sourceFirst+connected > track.lanes || !Number.isInteger(stationFirst) || stationFirst < 0 ||
          stationFirst+connected > station.lanes)) ||
        track.track !== station.track || track.trackType !== station.trackType ||
        Math.abs(elevationAt(track,from)-elevationAt(station)) > 1e-6 ||
        Math.abs(elevationAt(track,to)-elevationAt(station)) > 1e-6) {
      throw new Error('This station no longer matches the existing track.');
    }
    const previous = ranges.get(itemId) ?? [];
    if (previous.some(range => range.from <= to && from <= range.to)) throw new Error('Leave room for approaches between stations on the same section of track.');
    previous.push({from,to});
    ranges.set(itemId,previous);
    const expected = stationOnTrack({track,fraction:from},{track,fraction:to},{...station,sourceFirst,stationFirst});
    if (legacy) continue;
    if (parallelTrackPaths(station).some((path,lane) =>
      !expected.trackPaths[lane] || endpoint(path[0]) !== endpoint(expected.trackPaths[lane][0]) ||
      endpoint(path.at(-1)) !== endpoint(expected.trackPaths[lane].at(-1)))) {
      throw new Error('The existing track changed. Place the station again.');
    }
  }
}

function validateTrackApproaches(tracks,stations,newStations) {
  const approaches = newStations.flatMap(station => (station.trackApproaches ?? [])
    .map(approach => ({approach,stationId:station.id})));
  if (!approaches.length) return;
  const tracksById = new Map(tracks.map(track => [track.id,track]));
  const owners = new Map();
  for (const item of [...tracks,...stations]) {
    for (const path of parallelTrackPaths(item)) {
      for (const point of [path[0],path.at(-1)]) {
        const key = endpoint(point);
        if (!owners.has(key)) owners.set(key,new Set());
        owners.get(key).add(item.id);
      }
    }
  }
  const changed = new Set();
  for (const {approach,stationId} of approaches) {
    const track = tracksById.get(approach.itemId);
    if (!track) throw new Error('A station approach connects to track that is no longer in this project or built.');
    const paths = parallelTrackPaths(track);
    for (const {lane,point} of approach.points) {
      const path = paths[lane];
      if (!path || !Number.isFinite(point?.lat) || !Number.isFinite(point?.lon)
        || Math.abs(point.lat) > 90 || Math.abs(point.lon) > 180) {
        throw new Error('Invalid station approach geometry.');
      }
      const key = `${track.id}/${approach.atStart}/${lane}`;
      if (changed.has(key)) throw new Error('More than one station layout changes the same track end.');
      changed.add(key);
      const original = endpoint(approach.atStart ? path[0] : path.at(-1));
      if (endpoint(point) !== original && [...owners.get(original)].some(id => id !== track.id && id !== stationId)) {
        throw new Error('A station approach cannot move a track end that already has another connection.');
      }
    }
  }
}

export function buyTrain(world, modelId, cars, {charge = true} = {}) {
  const model = catalog.find(item => item.id === modelId);
  if (!model || !Number.isInteger(cars) || cars < model.minCars || cars > maximumCatalogCars) {
    throw new Error('Choose an available trainset length.');
  }
  const cost = model.price * cars;
  return addTrain(world,{modelId,cars},cost,charge);
}

export function buyCustomTrain(world, engine, consist, {charge = true,name = ''} = {}) {
  const {price} = customTrainDetails(engine,consist);
  if (consist.length < minimumCustomCars) throw new Error('Choose at least two cars behind the engine.');
  const label = name.trim();
  return addTrain(world,{modelId:'custom',engine,cars:consist.length,consist:consist.map(car => ({...car})),
    ...(label ? {name:label} : {})},price,charge);
}

function addTrain(world, details, cost, charge) {
  if (charge && cost > world.budget) throw new Error('Insufficient funds for this trainset.');
  const unit = { id: crypto.randomUUID(), ...details };
  world.fleet.push(unit);
  if (charge) world.budget -= cost;
  return unit;
}

export function normalizedPower(power) {
  return power === 'overhead' ? 'high-voltage' : power;
}

function compatible(item, model) {
  return item.track === model.track && (model.types ?? conventional).includes(item.trackType ?? 'standard')
    && (!model.power || model.dieselSpeed || normalizedPower(item.power) === normalizedPower(model.power));
}

export function endpoint(point) {
  return `${point.lat.toFixed(6)},${point.lon.toFixed(6)}`;
}

function railEndpoint(item,point,fraction) {
  const elevation = Math.round(elevationAt(item,fraction)*1e6);
  return elevation ? `${endpoint(point)},${elevation}` : endpoint(point);
}

export function findRailPath(world, origin, destination, unit, trackChoices = [], stopPlatforms) {
  const model = trainModel(unit);
  if (!model) throw new Error('Unknown train model.');
  const items = [...world.tracks, ...world.stations].filter(item => compatible(item,model));
  // Older saves can contain centerline-only connections.
  const path = findPath(items,origin,destination,parallelTrackPaths,false,trackChoices,stopPlatforms);
  if (path || world.stations.some(station => (station.id === origin || station.id === destination) &&
      station.lanes > 1 && stopPlatforms?.[station.id] != null)) return path;
  return findPath(items.filter(item => !item.laneConnection && !item.crossover),origin,destination,item => [item.points],true,trackChoices);
}

function findPath(items,origin,destination,pathsFor,centerlineOnly = false,trackChoices = [],stopPlatforms) {
  const graph = new Map();
  const crossoverCuts = new Map();
  for (const {crossover} of items) {
    if (!crossover) continue;
    const {itemId,firstLane,from,to} = crossover;
    for (const lane of [firstLane,firstLane+1]) {
      const key = `${itemId}:${lane}`;
      if (!crossoverCuts.has(key)) crossoverCuts.set(key,new Set([0,1]));
      crossoverCuts.get(key).add(from);
      crossoverCuts.get(key).add(to);
    }
  }
  function addEdge(from, to, points, item, lane, adjacent = false) {
    const edges = graph.get(from) ?? [];
    edges.push({ to, points, itemId: item.id, lane, length: pathLength(points), platformAdjacent:adjacent });
    graph.set(from, edges);
  }

  for (const item of items) {
    for (const [lane,points] of pathsFor(item).entries()) {
      const first = points[0];
      const last = points.at(-1);
      const start = railEndpoint(item,first,0);
      const end = railEndpoint(item,last,1);
      if (item.kind === 'station') {
        const {before,after} = stationPathHalves(points);
        const platform = stopPlatforms?.[item.id];
        const stopsHere = (item.id === origin || item.id === destination) &&
          (platform == null || platformAdjacent(item,lane,platform));
        const midpoint = stopsHere ? item.id : `${item.id}:lane:${lane}`;
        const adjacent = platformAdjacent(item,centerlineOnly ? null : lane);
        addEdge(start, midpoint, before, item,lane,adjacent);
        addEdge(midpoint, start, before.toReversed(), item,lane,adjacent);
        addEdge(midpoint, end, after, item,lane,adjacent);
        addEdge(end, midpoint, after.toReversed(), item,lane,adjacent);
      } else {
        const cuts = crossoverCuts.get(`${item.id}:${lane}`);
        const fractions = cuts ? [...cuts].sort((a,b) => a-b) : [0,1];
        for (let index = 1; index < fractions.length; index++) {
          const from = fractions[index-1], to = fractions[index];
          const section = cuts ? sliceTrackPath(points,from,to) : points;
          const a = railEndpoint(item,section[0],from);
          const b = railEndpoint(item,section.at(-1),to);
          addEdge(a,b,section,item,lane);
          addEdge(b,a,section.toReversed(),item,lane);
        }
      }
    }
  }

  const startKey = `${origin}\u0000${0}`;
  const frontier = new Map([[startKey,{node:origin,choiceIndex:0,length:0}]]);
  const settled = new Set();
  const previous = new Map();
  while (frontier.size) {
    let stateKey;
    let state;
    let best = Infinity;
    for (const [candidateKey, candidate] of frontier) {
      if (candidate.length < best) [stateKey, state, best] = [candidateKey,candidate,candidate.length];
    }
    const {node,choiceIndex} = state;
    if (node === destination && choiceIndex === trackChoices.length) {
      const segments = [];
      for (let cursor = stateKey; cursor !== startKey;) {
        const prior = previous.get(cursor);
        segments.push(prior.edge);
        cursor = prior.from;
      }
      return { length: best, segments: segments.reverse() };
    }
    frontier.delete(stateKey);
    settled.add(stateKey);
    for (const edge of graph.get(node) ?? []) {
      const choice = trackChoices[choiceIndex];
      const consumesChoice = choice?.itemId === edge.itemId &&
        (choice.lane == null || choice.lane === edge.lane) &&
        (choice.node == null || choice.node === node);
      const nextChoiceIndex = choiceIndex + Number(consumesChoice);
      const nextKey = `${edge.to}\u0000${nextChoiceIndex}`;
      const next = best + edge.length;
      if (!settled.has(nextKey) && next < (frontier.get(nextKey)?.length ?? Infinity)) {
        frontier.set(nextKey,{node:edge.to,choiceIndex:nextChoiceIndex,length:next});
        previous.set(nextKey,{from:stateKey,edge:{...edge,from:node}});
      }
    }
  }
  return null;
}

const stationPaths = new WeakMap();
export function stationPathHalves(points) {
  let halves = stationPaths.get(points);
  if (halves) return halves;
  let remaining = pathLength(points) / 2;
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1];
    const b = points[index];
    const length = distance(a,b);
    if (length && remaining <= length) {
      const fraction = remaining / length;
      const middle = {lat:a.lat+(b.lat-a.lat)*fraction,lon:a.lon+(b.lon-a.lon)*fraction};
      halves = {before:[...points.slice(0,index),middle],after:[middle,...points.slice(index)]};
      stationPaths.set(points,halves);
      return halves;
    }
    remaining -= length;
  }
  return {before:points,after:[points.at(-1)]};
}

export function stationCenter(station) {
  return stationPathHalves(station.points).after[0];
}

export function routePlan(world, route, service, periodId) {
  const owned = world.fleet.find(item => item.id === service.unitId);
  let unit = owned;
  const carStep = route.trainType && owned && routeCatalogCarSteps.get(owned.modelId);
  if (owned && owned.modelId !== 'custom' && (service.cars != null || carStep === 2)) {
    const type = catalog.find(item => item.id === owned.modelId);
    const maximum = carStep ? maximumCatalogCars : owned.cars;
    const selected = service.cars ?? owned.cars;
    if (!type || !Number.isInteger(selected) || selected < type.minCars || selected > maximum) {
      throw new Error('Choose a car count within the assigned train type’s available length.');
    }
    const cars = carStep === 2 ? type.minCars + Math.floor((selected-type.minCars)/2)*2 : selected;
    unit = {...owned,cars};
  }
  const model = trainModel(unit);
  if (!model) throw new Error('Choose an owned trainset.');
  if (!Number.isInteger(service.interval) || service.interval < 1 || service.interval > 360) {
    throw new Error('Enter a service interval from 1 to 360 minutes.');
  }
  const stops = service.stops ?? route.stops;
  if (stops.length < 2 || new Set(stops).size !== stops.length) {
    throw new Error('Select at least two distinct stops.');
  }
  const stations = stops.map(id => world.stations.find(item => item.id === id));
  if (stations.some(station => !station || !compatible(station, model)
    || station.length < model.length)) {
    throw new Error('Each stop needs compatible track and a platform long enough for the trainset.');
  }
  for (const station of stations) {
    const platform = route.stopPlatforms?.[station.id];
    if (platform != null && (!Number.isInteger(platform) || platform < 1 || platform > station.platforms)) {
      throw new Error(`Choose a valid platform at ${station.name}.`);
    }
  }
  if (!route.loop) {
    for (const [index, platform] of [[0, route.firstPlatform], [stations.length - 1, route.lastPlatform]]) {
      if (route.stopPlatforms?.[stations[index].id] == null && platform != null &&
          (!Number.isInteger(platform) || platform < 1 || platform > stations[index].platforms)) {
        throw new Error('Choose a valid platform at each terminus.');
      }
    }
  }
  const infrastructure = new Map([...world.tracks,...world.stations].map(item => [item.id,item]));
  const streetSpeedFactor = ({morning:.5,day:25/30,evening:.5})[periodId] ?? 1;
  const sequence = route.loop ? [...stops, stops[0]] : stops;
  const legs = sequence.slice(1).map((stop, index) => {
    const from = sequence[index];
    const trackChoices = route.trackChoices?.find(choice => choice.from === from && choice.to === stop)?.segments ?? [];
    const plan = findRailPath(world, from, stop, unit, trackChoices, route.stopPlatforms);
    if (!plan) {
      const label = station => {
        const platform = route.stopPlatforms?.[station.id];
        return platform == null ? station.name : `${station.name} (platform ${platform})`;
      };
      throw new Error(`No compatible track connects ${label(stations[index])} to ${label(stations[(index + 1) % stations.length])}.`);
    }
    const segments = plan.segments.map(segment => {
      const item = infrastructure.get(segment.itemId);
      const dieselMode = normalizedPower(item.power) !== normalizedPower(model.power);
      let speed = model.dieselSpeed && dieselMode ? model.dieselSpeed : model.speed;
      const trainAcceleration = model.dieselAcceleration && dieselMode
        ? model.dieselAcceleration : model.acceleration ?? .65;
      const trainBraking = model.dieselBraking && dieselMode
        ? model.dieselBraking : model.braking ?? trainAcceleration;
      if (item.trackType === 'street-running') speed = Math.min(speed,mph(30))*streetSpeedFactor;
      if (segment.platformAdjacent && item.id !== sequence[index] && item.id !== stop) {
        speed = Math.min(speed,stationPassSpeed(item));
      }
      return {...segment,speed,acceleration:trainAcceleration,braking:trainBraking,minutes:segment.length * 0.06 / speed};
    });
    return {...plan,segments,travelMinutes:segments.reduce((sum,segment) => sum + segment.minutes,0)};
  });
  return { legs, unit, model, minutes: legs.reduce((sum, leg) => sum + leg.travelMinutes + 1, 0) };
}
