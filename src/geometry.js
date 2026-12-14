const earthRadius = 6371000;
const radians = Math.PI / 180;
export const trackSpacing = 4.5;
export const elevationClearance = 15*.3048;
export const maximumGrade = 4;
const atGradeTolerance = 2*.3048;
const cutAndCoverDepth = 15*.3048;
const deepTunnelDepth = 14.0208; // 46 ft
const elevationTolerance = 1e-6;
export const elevationNames = {
  surface:'At grade',elevated:'Elevated','cut-and-cover':'Cut and cover',tunnel:'Tunnel','deep-tunnel':'Deep tunnel',
};

export function elevationAt(item,fraction = 0) {
  const start = item.elevationMeters ?? ({elevated:elevationClearance,tunnel:-elevationClearance}[item.elevation] ?? 0);
  return start+((item.endElevationMeters ?? start)-start)*fraction;
}

export function elevationType(meters) {
  if (meters <= -deepTunnelDepth) return 'deep-tunnel';
  if (meters < -cutAndCoverDepth) return 'tunnel';
  if (meters < -atGradeTolerance) return 'cut-and-cover';
  return meters > atGradeTolerance ? 'elevated' : 'surface';
}

export function elevationProfile(points,elevationMeters,endElevationMeters) {
  const length = stationDistances(points).at(-1);
  const rise = endElevationMeters-elevationMeters;
  return {elevationMeters,endElevationMeters,grade:rise === 0 ? 0 : 100*rise/length,
    elevation:elevationType(elevationMeters+rise/2)};
}

export function elevationStyleSections(start, end) {
  const sections = [];
  const fadeSteps = 8;
  const thresholds = [0,1];
  for (let step = 0; step <= fadeSteps; step++) {
    const height = atGradeTolerance+(elevationClearance-atGradeTolerance)*step/fadeSteps;
    for (const level of [-height,height]) {
      const fraction = (level-start)/(end-start);
      if (fraction > 0 && fraction < 1) thresholds.push(fraction);
    }
  }
  thresholds.sort((a,b) => a-b);
  for (let index = 1; index < thresholds.length; index++) {
    const from = thresholds[index-1];
    const to = thresholds[index];
    const height = start+(end-start)*(from+to)/2;
    const strength = Math.max(0,Math.min(1,(Math.abs(height)-atGradeTolerance)/(elevationClearance-atGradeTolerance)));
    sections.push({from,to,tunnel:height < 0 ? strength : 0,elevated:height > 0 ? strength : 0});
  }
  return sections;
}
export const minimumCurveRadius = 100;
export const stationPlatformWidths = Object.freeze({normal:4.5,narrow:2.5,wide:7});
const maximumStationTurn = Math.PI / 2;
const shortTrackLength = 250;
const stationTransitionMeters = 80;
const arcTangentTolerance = 2 * radians;
const curveLateralAcceleration = .8; // m/s² used for the game's curve speed estimate
const trackPaths = new WeakMap();
const platformPaths = new WeakMap();
const distancesByPath = new WeakMap();
const approachCache = new WeakMap();

export function distance(a, b) {
  const lat = (b.lat - a.lat) * radians;
  const lon = (b.lon - a.lon) * radians;
  const chord = Math.sin(lat / 2) ** 2
    + Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(lon / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.min(1, Math.sqrt(chord)));
}

export function offsetPoint(point, east, north) {
  return {
    lat: point.lat + north / earthRadius / radians,
    lon: point.lon + east / (earthRadius * Math.cos(point.lat * radians)) / radians,
  };
}

export function stationGeometry(center, length, heading) {
  const angle = heading * radians;
  const east = Math.sin(angle) * length / 2;
  const north = Math.cos(angle) * length / 2;
  return [offsetPoint(center, -east, -north), offsetPoint(center, east, north)];
}

export function closestEndpoint(point, infrastructure, radius, lanes = 1, preferredElevation) {
  let result = null;
  let nearest = radius;
  for (const item of infrastructure) {
    const points = item.points;
    const candidates = [[points[0], points[1]], [points.at(-1), points.at(-2)]];
    for (const [index, [end, inside]] of candidates.entries()) {
      let separation = distance(point,end);
      let firstLane;
      if (item.lanes > 1) {
        const ends = parallelTrackPaths(item).map(path => index === 0 ? path[0] : path.at(-1));
        for (const laneEnd of ends) separation = Math.min(separation,distance(point,laneEnd));
        const span = Math.min(lanes,ends.length);
        let nearestGroup = Infinity;
        for (let first = 0; first+span <= ends.length; first++) {
          const a = ends[first];
          const b = ends[first+span-1];
          const groupDistance = distance(point,{lat:(a.lat+b.lat)/2,lon:(a.lon+b.lon)/2});
          if (groupDistance < nearestGroup) {
            nearestGroup = groupDistance;
            firstLane = first;
          }
        }
        separation = Math.min(separation,nearestGroup);
      }
      const preferred = snap => Math.abs(elevationAt(snap.item,snap.atStart ? 0 : 1)-preferredElevation);
      if (separation <= nearest && !(result && separation === nearest &&
          preferred(result) < preferred({item,atStart:index === 0}))) {
        result = { point: end, inside, itemId: item.id, item, atStart: index === 0, firstLane };
        nearest = separation;
      }
    }
  }
  return result;
}

export function parallelTrackPaths(item) {
  if (item.trackPaths) return item.trackPaths;
  let paths = trackPaths.get(item);
  if (!paths) {
    paths = offsetTrackPaths(item.points,item.lanes);
    trackPaths.set(item, paths);
  }
  return paths;
}

function stationCrossSection({lanes,platformSlots,platformWidth}) {
  const width = stationPlatformWidths[platformWidth] ?? stationPlatformWidths.normal;
  // Track lane order runs right to left. The platform diagram uses left to right.
  const slots = platformSlots.map(slot => lanes-slot);
  const offsets = [0];
  for (let lane = 1; lane < lanes; lane++) {
    const gap = platformWidth && slots.includes(lane) ? Math.max(trackSpacing,width+2) : trackSpacing;
    offsets.push(offsets.at(-1)+gap);
  }
  const center = offsets.at(-1)/2;
  const tracks = offsets.map(offset => offset-center);
  const platforms = slots.map(slot => {
    if (slot === 0) return {offset:tracks[0]-width/2-1,width};
    if (slot === lanes) return {offset:tracks.at(-1)+width/2+1,width};
    const gap = tracks[slot]-tracks[slot-1];
    return {offset:(tracks[slot]+tracks[slot-1])/2,width:Math.min(width,gap-2)};
  });
  return {tracks,platforms};
}

function stationDistances(points) {
  const cached = distancesByPath.get(points);
  if (cached) return cached;
  const distances = [0];
  for (let i = 1; i < points.length; i++) distances.push(distances.at(-1)+distance(points[i-1],points[i]));
  distancesByPath.set(points,distances);
  return distances;
}

function stationApproachLength(length, bothEnds = false) {
  return Math.min(stationTransitionMeters,bothEnds ? length/2 : length);
}

export function stationPlatformBlocks(item) {
  if (!item.platformSlots?.length) return [];
  let blocks = platformPaths.get(item);
  if (!blocks) {
    blocks = stationCrossSection(item).platforms.map(({offset,width}) => {
      const [left,right] = pathsAtOffsets(item.points,[offset-width/2,offset+width/2]);
      return [...left,...right.toReversed()];
    });
    platformPaths.set(item,blocks);
  }
  return blocks;
}

function offsetTrackPaths(points,lanes,startInside,endInside) {
  const offsets = Array.from({length:lanes},(_,index) => (index-(lanes-1)/2)*trackSpacing);
  return pathsAtOffsets(points,offsets,startInside,endInside);
}

function pathsAtOffsets(points,offsets,startInside,endInside) {
  const normals = points.map((point,index) => {
    let before = points[Math.max(0,index-1)];
    let after = points[Math.min(points.length-1,index+1)];
    if (index === 0 && startInside) [before,after] = [startInside,point];
    if (index === points.length-1 && endInside) [before,after] = [point,endInside];
    const eastScale = Math.cos(point.lat*radians);
    const bearing = Math.atan2(after.lat-before.lat,(after.lon-before.lon)*eastScale);
    return {lat:Math.cos(bearing)/(earthRadius*radians),
      lon:-Math.sin(bearing)/(earthRadius*radians*eastScale)};
  });
  return offsets.map(offset => {
    if (offset === 0) return points;
    return points.map((point,i) => ({
      lat:point.lat+normals[i].lat*offset,lon:point.lon+normals[i].lon*offset,
    }));
  });
}

function trackSegments(path) {
  const points = path.map(mercator);
  return points.slice(1).map((end,index) => ({
    start:points[index],end,first:index === 0,last:index === points.length-2,
  }));
}

export function closestInfrastructure(point,items,radius) {
  const {x,y} = mercator(point);
  let nearest = radius;
  let result;
  for (const item of items) {
    for (const path of parallelTrackPaths(item)) {
      for (const {start,end} of trackSegments(path)) {
        const dx = end.x-start.x;
        const dy = end.y-start.y;
        const t = Math.max(0,Math.min(1,((x-start.x)*dx+(y-start.y)*dy)/(dx*dx+dy*dy || 1)));
        const separation = Math.hypot(x-start.x-t*dx,y-start.y-t*dy);
        if (separation > nearest) continue;
        nearest = separation;
        result = item;
      }
    }
  }
  return result;
}

export function closestTrackPosition(point,tracks,radius,interiorOnly = false,individualLanes = false) {
  const {x,y} = mercator(point);
  let nearest = radius;
  let result;
  for (const track of tracks) for (const [lane,path] of (individualLanes ? parallelTrackPaths(track) : [track.points]).entries()) {
    const distances = stationDistances(path);
    const total = distances.at(-1);
    if (!total) continue;
    for (const [index,{start,end}] of trackSegments(path).entries()) {
      const dx = end.x-start.x;
      const dy = end.y-start.y;
      const t = Math.max(0,Math.min(1,((x-start.x)*dx+(y-start.y)*dy)/(dx*dx+dy*dy || 1)));
      const separation = Math.hypot(x-start.x-t*dx,y-start.y-t*dy);
      if (separation > nearest) continue;
      const offset = distances[index]+t*(distances[index+1]-distances[index]);
      if (interiorOnly && Math.min(offset,total-offset) < 2) continue;
      nearest = separation;
      result = {track,fraction:offset/total,point:interpolatePoint(path[index],path[index+1],t),distance:separation,
        ...(individualLanes ? {lane} : {})};
    }
  }
  return result;
}

function interpolatePoint(a,b,fraction) {
  if (fraction <= 0) return a;
  if (fraction >= 1) return b;
  return {lat:a.lat+(b.lat-a.lat)*fraction,lon:a.lon+(b.lon-a.lon)*fraction};
}

export function sliceTrackPath(points,from,to) {
  const distances = stationDistances(points);
  const length = distances.at(-1);
  const start = from*length;
  const end = to*length;
  const at = offset => {
    const next = distances.findIndex((distance,index) => index > 0 && distance >= offset);
    if (next < 0) return points.at(-1);
    const previous = distances[next-1];
    return interpolatePoint(points[next-1],points[next],(offset-previous)/(distances[next]-previous || 1));
  };
  if (from === to) return [at(start)];
  return [at(start),...points.filter((point,index) => distances[index] > start && distances[index] < end),at(end)];
}

export function crossoverOnTrack({track,fraction,lane}) {
  const length = stationDistances(track.points).at(-1);
  const span = Math.min(40/length,1);
  const from = Math.max(0,Math.min(1-span,fraction-span/2));
  const to = Math.min(1,from+span);
  const firstLane = Math.min(lane ?? Math.floor((track.lanes-2)/2),track.lanes-2);
  const points = sliceTrackPath(track.points,from,to);
  const [left,right] = parallelTrackPaths(track).slice(firstLane,firstLane+2);
  const trackPaths = [left,right].map((path,index) => Array.from({length:17},(_,step) => {
    const t = step/16;
    const at = from+(to-from)*t;
    const a = sliceTrackPath(path,at,at)[0];
    const b = sliceTrackPath(index ? left : right,at,at)[0];
    return interpolatePoint(a,b,t*t*(3-2*t));
  }));
  const {track:gauge,trackType,power} = track;
  return {kind:'track',lanes:2,track:gauge,trackType,power,points,trackPaths,
    ...elevationProfile(points,elevationAt(track,from),elevationAt(track,to)),
    crossover:{itemId:track.id,from,to,firstLane}};
}

function trackSlice(track,from,to) {
  const points = sliceTrackPath(track.points,from,to);
  return {
    points,
    ...(track.elevationMeters == null ? {} : elevationProfile(points,elevationAt(track,from),elevationAt(track,to))),
    trackPaths:parallelTrackPaths(track).map(path => sliceTrackPath(path,from,to)),
  };
}

export function stationOnTrack(start,end,layout) {
  const {track} = start;
  const [from,to] = [start.fraction,end.fraction].sort((a,b) => a-b);
  const section = trackSlice(track,from,to);
  const length = stationDistances(section.points).at(-1);
  const count = Math.min(track.lanes,layout.lanes);
  const sourceFirst = layout.sourceFirst ?? Math.floor((track.lanes-count)/2);
  const stationFirst = layout.stationFirst ?? Math.floor((layout.lanes-count)/2);
  const trackReplacement = {itemId:track.id,from,to,sourceFirst,stationFirst};
  if (!length) return {...section,length,curvePercent:0,trackReplacement};
  const dense = [section.points[0]];
  for (let i = 1; i < section.points.length; i++) {
    const a = section.points[i-1];
    const b = section.points[i];
    const steps = Math.max(1,Math.ceil(distance(a,b)/Math.max(5,length/240)));
    for (let step = 1; step <= steps; step++) dense.push(interpolatePoint(a,b,step/steps));
  }
  const crossSection = stationCrossSection(layout);
  const sourceCenter = (sourceFirst+(count-1)/2-(track.lanes-1)/2)*trackSpacing;
  const stationCenter = (crossSection.tracks[stationFirst]+crossSection.tracks[stationFirst+count-1])/2;
  const [centerline] = pathsAtOffsets(dense,[sourceCenter-stationCenter]);
  const geometry = stationTracks({points:centerline,halfTurn:0,radius:Infinity,
    curvePercent:trackCurvePercent(section)},[],[],layout);
  return {...geometry,trackReplacement};
}

export function tracksWithStationReplacements(tracks,stations) {
  const cuts = new Map();
  for (const station of stations) {
    const cut = station.trackReplacement;
    if (!cut) continue;
    if (!cuts.has(cut.itemId)) cuts.set(cut.itemId,[]);
    cuts.get(cut.itemId).push({...cut,station});
  }
  if (!cuts.size) return tracks;
  return tracks.flatMap(track => {
    const ranges = cuts.get(track.id);
    if (!ranges) return [track];
    const fragments = [];
    let previous;
    for (const cut of ranges.sort((a,b) => a.from-b.from)) {
      cut.targets = parallelTrackPaths(cut.station);
      const count = Math.min(track.lanes,cut.station.lanes);
      cut.sourceFirst ??= Math.floor((track.lanes-count)/2);
      cut.stationFirst ??= Math.floor((cut.station.lanes-count)/2);
      cut.bypass = replacementBypasses(track,cut,count);
      const from = previous?.to ?? 0;
      if (cut.from > from) fragments.push(replacementApproach(track,from,cut.from,previous,cut));
      for (const [lane,path] of cut.bypass) {
        fragments.push({...track,id:`${cut.station.id}:bypass:${lane}`,lanes:1,points:path,trackPaths:[path],
          ...(track.elevationMeters == null ? {} : elevationProfile(path,elevationAt(track,cut.from),elevationAt(track,cut.to)))});
      }
      previous = cut;
    }
    if (previous.to < 1) fragments.push(replacementApproach(track,previous.to,1,previous));
    return fragments;
  });
}

function replacementBypasses(track,cut,count) {
  const {tracks,platforms} = stationCrossSection(cut.station);
  const stationCenter = (tracks[cut.stationFirst]+tracks[cut.stationFirst+count-1])/2;
  const sourceCenter = (cut.sourceFirst+(count-1)/2-(track.lanes-1)/2)*trackSpacing;
  const left = Math.min(tracks[0]-trackSpacing,...platforms.map(platform => platform.offset-platform.width/2-1.5));
  const right = Math.max(tracks.at(-1)+trackSpacing,...platforms.map(platform => platform.offset+platform.width/2+1.5));
  const bypass = new Map();
  const original = trackSlice(track,cut.from,cut.to).trackPaths;
  for (const [lane,path] of original.entries()) {
    if (lane >= cut.sourceFirst && lane < cut.sourceFirst+count) continue;
    const relative = (lane-(track.lanes-1)/2)*trackSpacing-sourceCenter+stationCenter;
    const offset = lane < cut.sourceFirst
      ? Math.min(relative,left-(cut.sourceFirst-lane-1)*trackSpacing)
      : Math.max(relative,right+(lane-cut.sourceFirst-count)*trackSpacing);
    bypass.set(lane,offset === relative ? path : pathsAtOffsets(cut.station.points,[offset])[0]);
  }
  return bypass;
}

function replacementApproach(track,from,to,left,right) {
  const section = trackSlice(track,from,to);
  const trackPaths = section.trackPaths.map((path,lane) => {
    for (const [cut,atStart] of [[left,true],[right,false]]) {
      if (!cut) continue;
      const index = lane-cut.sourceFirst;
      const selected = index >= 0 && index < Math.min(track.lanes,cut.station.lanes);
      const targetPath = selected ? cut.targets[index+cut.stationFirst] : cut.bypass.get(lane);
      const target = targetPath.at(atStart ? -1 : 0);
      const current = path.at(atStart ? 0 : -1);
      if (current.lat !== target.lat || current.lon !== target.lon) path = moveTrackEnd(path,target,atStart);
    }
    return path;
  });
  return {...track,...section,trackPaths,id:left ? `${left.station.id}:track-after` : track.id};
}

function segmentsOverlap(a,b) {
  const tolerance = 1e-5;
  const overlap = axis => Math.min(Math.max(a.start[axis],a.end[axis]),Math.max(b.start[axis],b.end[axis]))
    - Math.max(Math.min(a.start[axis],a.end[axis]),Math.min(b.start[axis],b.end[axis]));
  const x = overlap('x');
  const y = overlap('y');
  if (x < -tolerance || y < -tolerance) return false;
  const side = ({start,end},point) => {
    const dx = end.x-start.x;
    const dy = end.y-start.y;
    const cross = dx*(point.y-start.y)-dy*(point.x-start.x);
    return Math.abs(cross) <= tolerance*Math.hypot(dx,dy) ? 0 : Math.sign(cross);
  };
  const aStart = side(b,a.start);
  const aEnd = side(b,a.end);
  const bStart = side(a,b.start);
  const bEnd = side(a,b.end);
  if (aStart*aEnd > 0 || bStart*bEnd > 0) return false;
  if (aStart === 0 && aEnd === 0 && bStart === 0 && bEnd === 0 && Math.max(x,y) > tolerance) return true;
  const same = (p,q) => Math.hypot(p.x-q.x,p.y-q.y) <= tolerance;
  return !((a.first && b.first && same(a.start,b.start)) ||
    (a.first && b.last && same(a.start,b.end)) ||
    (a.last && b.first && same(a.end,b.start)) ||
    (a.last && b.last && same(a.end,b.end)));
}

export function overlapsTrackAtSameElevation(item,infrastructure) {
  const segments = parallelTrackPaths(item).flatMap(trackSegments);
  return infrastructure.some(other => other.elevation === item.elevation &&
    parallelTrackPaths(other).some(path => trackSegments(path).some(segment =>
      segments.some(candidate => segmentsOverlap(candidate,segment)))));
}

function crossingFractions(a,b) {
  const tolerance = 1e-7;
  for (const axis of ['x','y']) {
    if (Math.min(Math.max(a.start[axis],a.end[axis]),Math.max(b.start[axis],b.end[axis])) <
        Math.max(Math.min(a.start[axis],a.end[axis]),Math.min(b.start[axis],b.end[axis]))-tolerance) return null;
  }
  const dx = a.end.x-a.start.x, dy = a.end.y-a.start.y;
  const ex = b.end.x-b.start.x, ey = b.end.y-b.start.y;
  const x = b.start.x-a.start.x, y = b.start.y-a.start.y;
  const determinant = dx*ey-dy*ex;
  if (Math.abs(determinant) > tolerance*Math.hypot(dx,dy)*Math.hypot(ex,ey)) {
    const t = (x*ey-y*ex)/determinant, u = (x*dy-y*dx)/determinant;
    if (t >= -tolerance && t <= 1+tolerance && u >= -tolerance && u <= 1+tolerance) return {pairs:[[t,u]],cross:true};
    return null;
  }
  const length = dx*dx+dy*dy, otherLength = ex*ex+ey*ey;
  if (!length || !otherLength || Math.abs(x*dy-y*dx) > tolerance*Math.sqrt(length)) return null;
  const first = (x*dx+y*dy)/length, last = first+(ex*dx+ey*dy)/length;
  const lo = Math.max(0,Math.min(first,last)), hi = Math.min(1,Math.max(first,last));
  if (hi < lo-tolerance) return null;
  return {pairs:[lo,hi].map(t => [t,((t*dx-x)*ex+(t*dy-y)*ey)/otherLength])};
}

function elevationSegments(path) {
  const distances = stationDistances(path);
  const length = distances.at(-1) || 1;
  return trackSegments(path).map((segment,index) => ({...segment,from:distances[index]/length,to:distances[index+1]/length}));
}

function stationFootprint(item) {
  const layout = {...item,platformSlots:item.platformSlots ?? [],platformWidth:item.platformWidth ?? 'normal'};
  const {tracks,platforms} = stationCrossSection(layout);
  const left = Math.min(tracks[0]-1,...platforms.map(({offset,width}) => offset-width/2));
  const right = Math.max(tracks.at(-1)+1,...platforms.map(({offset,width}) => offset+width/2));
  const [a,b] = pathsAtOffsets(item.points,[left,right]);
  const ring = [...a,...b.toReversed(),a[0]];
  return trackSegments(ring);
}

function insideFootprint({x,y},edges) {
  let inside = false;
  for (const {start:a,end:b} of edges) {
    const dx = b.x-a.x, dy = b.y-a.y;
    if (Math.abs(dx*(y-a.y)-dy*(x-a.x)) < 1e-6*Math.hypot(dx,dy) &&
        x >= Math.min(a.x,b.x)-1e-6 && x <= Math.max(a.x,b.x)+1e-6 &&
        y >= Math.min(a.y,b.y)-1e-6 && y <= Math.max(a.y,b.y)+1e-6) return false;
    if ((a.y > y) !== (b.y > y) && x < a.x+(y-a.y)*(b.x-a.x)/(b.y-a.y)) inside = !inside;
  }
  return inside;
}

function footprintsOverlap(a,b) {
  const interior = t => t > 1e-7 && t < 1-1e-7;
  return a.some(edge => b.some(other => {
    const cross = crossingFractions(edge,other);
    if (!cross) return false;
    if (cross.cross) return cross.pairs.some(([t,u]) => interior(t) && interior(u));
    // Collinear edges running in the same direction have their interiors on the same side.
    return cross.pairs[1][0]-cross.pairs[0][0] > 1e-7 && cross.pairs[1][1] > cross.pairs[0][1];
  })) || a.some(({start}) => insideFootprint(start,b)) || b.some(({start}) => insideFootprint(start,a));
}

const fractionAt = (segment,t) => segment.from+(segment.to-segment.from)*t;
const atPathEnd = (segment,t) => (segment.first && Math.abs(t) < 1e-7) || (segment.last && Math.abs(t-1) < 1e-7);

export function validateElevationClearance(items,changedItems) {
  const shapes = new Map();
  const shape = item => {
    if (!shapes.has(item)) shapes.set(item,{
      rails:parallelTrackPaths(item).flatMap(elevationSegments),
      footprint:item.kind === 'station' ? stationFootprint(item) : null,
    });
    return shapes.get(item);
  };
  const tooClose = (low,high) => low < elevationClearance-elevationTolerance && high > -elevationClearance+elevationTolerance;
  const fail = () => { throw new Error('Overlapping infrastructure needs 15 ft (4.572 m) of vertical clearance. Only tracks at the same elevation may cross.'); };
  for (const item of changedItems) {
    for (const other of items) {
      if (item === other || (item.id != null && item.id === other.id) ||
          (item.elevationMeters == null && other.elevationMeters == null)) continue;
      const a = shape(item), b = shape(other);
      if (a.footprint && b.footprint) {
        if (!tooClose(elevationAt(item)-elevationAt(other),elevationAt(item)-elevationAt(other))) continue;
        if (footprintsOverlap(a.footprint,b.footprint)) fail();
        continue;
      }
      if (a.footprint || b.footprint) {
        const [station,track] = a.footprint ? [item,other] : [other,item];
        const [footprint,rails] = a.footprint ? [a.footprint,b.rails] : [b.footprint,a.rails];
        if (station.trackReplacement && station.trackReplacement.itemId === track.id && Math.abs(elevationAt(track)-elevationAt(track,1)) < elevationTolerance &&
            Math.abs(elevationAt(track)-elevationAt(station)) < elevationTolerance) continue;
        for (const rail of rails) {
          const cuts = [0,1];
          for (const edge of footprint) {
            const crossing = crossingFractions(rail,edge);
            if (crossing) cuts.push(...crossing.pairs.map(([t]) => Math.max(0,Math.min(1,t))));
          }
          cuts.sort((x,y) => x-y);
          const difference = t => elevationAt(track,fractionAt(rail,t))-elevationAt(station);
          for (let i = 1; i < cuts.length; i++) {
            const [from,to] = [cuts[i-1],cuts[i]];
            if (to-from < 1e-7) continue;
            const t = (from+to)/2;
            const midpoint = {x:rail.start.x+(rail.end.x-rail.start.x)*t,y:rail.start.y+(rail.end.y-rail.start.y)*t};
            if (insideFootprint(midpoint,footprint) && tooClose(Math.min(difference(from),difference(to)),Math.max(difference(from),difference(to)))) fail();
          }
        }
        continue;
      }
      for (const left of a.rails) for (const right of b.rails) {
        const crossing = crossingFractions(left,right);
        if (!crossing) continue;
        const differences = crossing.pairs.map(([t,u]) => elevationAt(item,fractionAt(left,t))-elevationAt(other,fractionAt(right,u)));
        const sameLevel = differences.every(value => Math.abs(value) <= elevationTolerance);
        if (!tooClose(Math.min(...differences),Math.max(...differences))) continue;
          if (sameLevel && crossing.pairs.every(([t,u]) =>
            (atPathEnd(left,t) || other.crossover?.itemId === item.id) &&
            (atPathEnd(right,u) || item.crossover?.itemId === other.id)) &&
            crossing.pairs.every(([t]) => Math.abs(t-crossing.pairs[0][0]) < 1e-7)) continue;
        if (sameLevel && crossing.cross && crossing.pairs.every(([t,u]) => !atPathEnd(left,t) && !atPathEnd(right,u))) continue;
        fail();
      }
    }
  }
}

export function trackLaneMapping(snap, lanes, atStart, firstLane = snap.firstLane) {
  if (!snap.item) return [];
  const count = snap.item.lanes;
  const reversed = snap.atStart === atStart;
  if (lanes <= count && firstLane != null) {
    const first = Math.min(firstLane,count-lanes);
    return Array.from({length:lanes},(_,index) => first+(reversed ? lanes-1-index : index));
  }
  return Array.from({length:lanes},(_,index) => {
    if (lanes > count) {
      const lane = reversed ? lanes-1-index : index;
      return Math.round(lane*(count-1)/(lanes-1));
    }
    const ordered = index+Math.floor((count-lanes)/2);
    return reversed ? count-1-ordered : ordered;
  });
}

export function stationLaneMapping(snap,lanes,atStart,firstStationLane) {
  if (!snap.item || lanes <= snap.item.lanes) return trackLaneMapping(snap,lanes,atStart);
  const count = snap.item.lanes;
  const first = firstStationLane ?? Math.floor((lanes-count)/2);
  const reversed = snap.atStart === atStart;
  return Array.from({length:lanes},(_,index) => {
    const lane = index-first;
    return lane < 0 || lane >= count ? null : reversed ? count-1-lane : lane;
  });
}

export function crossoverGeometry(start,end) {
  const from = trackLaneMapping(start,2,true);
  const to = trackLaneMapping(end,2,false);
  const {points} = trackSectionGeometry(start,end,2);
  const trackPaths = from.map((lane,index) => trackSectionGeometry(
    {...start,laneMap:[lane]},{...end,laneMap:[to[1-index]]},1,
  ).trackPaths[0]);
  return {points,trackPaths};
}

export function trackSectionGeometry(start, end, lanes, kind = 'track', platformLayout) {
  function connections(snap, atStart) {
    if (!snap.item) return [];
    const paths = parallelTrackPaths(snap.item);
    const mapping = kind === 'station' ? stationLaneMapping : trackLaneMapping;
    return (snap.laneMap ?? mapping(snap,lanes,atStart)).map(index => {
      if (index == null) return null;
      const path = paths[index];
      return snap.atStart ? [path[0], path[1]] : [path.at(-1), path.at(-2)];
    });
  }

  const starts = connections(start, true);
  const ends = connections(end, false);
  function center(connections,index,fallback) {
    const connected = connections.filter(Boolean);
    if (!connected.length) return fallback;
    const sum = connected.reduce(({lat,lon},pair) => ({
      lat:lat+pair[index].lat,lon:lon+pair[index].lon,
    }),{lat:0,lon:0});
    return {lat:sum.lat/connected.length,lon:sum.lon/connected.length};
  }
  const startInside = center(starts,1,start.inside);
  const endInside = center(ends,1,end.inside);
  const firstPoint = center(starts,0,start.point);
  const lastPoint = center(ends,0,end.point);
  if (kind === 'station') {
    const layout = {lanes,platformSlots:[],...platformLayout};
    const offsets = stationCrossSection(layout).tracks;
    function alignedEnd(connections,point,inside,atStart) {
      if (!connections.includes(null)) return [point,inside];
      const first = connections.findIndex(Boolean);
      const last = connections.findLastIndex(Boolean);
      if (first < 0) return [point,inside];
      const offset = -(offsets[first]+offsets[last])/2;
      const midpoint = index => {
        const a = connections[first][index];
        const b = connections[last][index];
        return {lat:(a.lat+b.lat)/2,lon:(a.lon+b.lon)/2};
      };
      const edge = midpoint(0);
      const neighbor = midpoint(1);
      const [path] = pathsAtOffsets(atStart ? [neighbor,edge] : [edge,neighbor],[offset]);
      return atStart ? path.toReversed() : path;
    }
    const [stationStart,insideStart] = alignedEnd(starts,firstPoint,startInside,true);
    const [stationEnd,insideEnd] = alignedEnd(ends,lastPoint,endInside,false);
    const centerline = layout.customLength
      ? fixedStationCenterline(stationStart,stationEnd,layout.customLength,lanes <= 4 ? layout.stationTurn ?? 0 : 0)
      : circularSection(stationStart,stationEnd,insideStart,insideEnd,{dense:!!platformLayout});
    if (platformLayout) {
      const reshapeStart = start.item?.kind === 'track';
      const reshapeEnd = end.item?.kind === 'track';
      const section = stationTracks(centerline,reshapeStart ? [] : starts,reshapeEnd ? [] : ends,layout);
      if (layout.customLength) section.length = layout.customLength;
      const trackApproaches = [];
      function addApproach(snap,atStart) {
        const mapping = snap.laneMap ?? stationLaneMapping(snap,lanes,atStart);
        const paths = parallelTrackPaths(snap.item);
        const points = [];
        for (const [index,lane] of mapping.entries()) {
          if (lane == null) continue;
          const oldEnd = snap.atStart ? paths[lane][0] : paths[lane].at(-1);
          const path = section.trackPaths[index];
          const newEnd = atStart ? path[0] : path.at(-1);
          if (oldEnd.lat !== newEnd.lat || oldEnd.lon !== newEnd.lon) points.push({lane,point:newEnd});
        }
        if (points.length) trackApproaches.push({itemId:snap.item.id,atStart:snap.atStart,points});
      }
      if (reshapeStart) addApproach(start,true);
      if (reshapeEnd) addApproach(end,false);
      return trackApproaches.length ? {...section,trackApproaches} : section;
    }
    const paths = offsetTrackPaths(centerline.points,lanes);
    const arcs = paths.map((path,index) => {
      const from = starts[index];
      const to = ends[index];
      return circularSection(from ? from[0] : path[0],to ? to[0] : path.at(-1),
        from?.[1],to?.[1],{fallbackTurn:centerline.halfTurn});
    });
    return {
      points:centerline.points,
      trackPaths:arcs.map(arc => arc.points),
      curvePercent:Math.max(centerline.curvePercent,...arcs.map(arc => arc.curvePercent)),
    };
  }
  const stationStart = start.item?.kind === 'station' && !!start.item.platformWidth;
  const stationEnd = end.item?.kind === 'station' && !!end.item.platformWidth;
  const points = trackGeometry(firstPoint,lastPoint,startInside,endInside,stationStart,stationEnd);
  if (lanes === 1 && !starts.length && !ends.length) return {points};

  // Give every lane the same curve. Taper only the corrections needed to reach snapped endpoints.
  const paths = offsetTrackPaths(points,lanes,startInside,endInside);
  const transition = Math.max(1,Math.ceil((points.length-1)/5));
  const distances = stationStart || stationEnd ? stationDistances(points) : null;
  const length = distances?.at(-1);
  const approach = length && stationApproachLength(length,stationStart && stationEnd);
  return {
    points,
    trackPaths: paths.map((path, index) => {
      const first = path[0];
      const last = path.at(-1);
      const from = starts[index]?.[0] ?? first;
      const to = ends[index]?.[0] ?? last;
      return path.map((point,i) => {
        const remaining = path.length-1-i;
        if (i === 0) return from;
        if (remaining === 0) return to;
        const a = blendWeight(stationStart && approach ? distances[i]/approach : i/transition);
        const b = blendWeight(stationEnd && approach ? (length-distances[i])/approach : remaining/transition);
        return {lat:point.lat+a*(from.lat-first.lat)+b*(to.lat-last.lat),
          lon:point.lon+a*(from.lon-first.lon)+b*(to.lon-last.lon)};
      });
    }),
  };
}

function blendWeight(progress) {
  const t = Math.min(1,progress);
  return (1-t)*(1-t)*(1+2*t);
}

function moveTrackEnd(path,point,atStart) {
  const ordered = atStart ? path : path.toReversed();
  const distances = stationDistances(ordered);
  const length = stationApproachLength(distances.at(-1));
  if (!length) return path;
  const start = ordered[0];
  const lat = point.lat-start.lat;
  const lon = point.lon-start.lon;
  let index = 1;
  const updated = [point];
  const steps = Math.ceil(length/2);
  for (let step = 1; step <= steps; step++) {
    const at = step/steps*length;
    while (distances[index] < at) index++;
    const a = ordered[index-1];
    const b = ordered[index];
    const t = (at-distances[index-1])/(distances[index]-distances[index-1]);
    const shift = blendWeight(at/length);
    updated.push({lat:a.lat+(b.lat-a.lat)*t+lat*shift,lon:a.lon+(b.lon-a.lon)*t+lon*shift});
  }
  // Keep all original vertices past the approach.
  updated.push(...ordered.slice(distances[index] === length ? index+1 : index));
  return atStart ? updated : updated.toReversed();
}

export function tracksWithStationApproaches(tracks,stations) {
  const approaches = stations.flatMap(station => station.trackApproaches ?? []);
  if (!approaches.length) return tracks;
  return tracks.map(track => {
    for (const approach of approaches) {
      if (approach.itemId !== track.id) continue;
      let cache = approachCache.get(approach);
      if (!cache) approachCache.set(approach,cache = new WeakMap());
      const cached = cache.get(track);
      if (cached) {
        track = cached;
        continue;
      }
      const targets = new Map(approach.points.map(({lane,point}) => [lane,point]));
      const trackPaths = parallelTrackPaths(track).map((path,lane) => targets.has(lane)
        ? moveTrackEnd(path,targets.get(lane),approach.atStart) : path);
      const endpoints = trackPaths.map(path => approach.atStart ? path[0] : path.at(-1));
      const average = key => endpoints.reduce((sum,point) => sum+point[key],0)/endpoints.length;
      const points = moveTrackEnd(track.points,{lat:average('lat'),lon:average('lon')},approach.atStart);
      const adjusted = {...track,points,trackPaths,
        ...(track.elevationMeters == null ? {} : elevationProfile(points,elevationAt(track),elevationAt(track,1)))};
      cache.set(track,adjusted);
      track = adjusted;
    }
    return track;
  });
}

function stationTracks(centerline,starts,ends,layout) {
  const {points,halfTurn,radius} = centerline;
  const {tracks} = stationCrossSection(layout);
  const distances = stationDistances(points);
  const length = distances.at(-1);
  const trackPaths = pathsAtOffsets(points,tracks).map((path,index) => {
    if ((!starts[index] && !ends[index]) || !length) return path;
    const first = path[0];
    const last = path.at(-1);
    const from = starts[index]?.[0] ?? first;
    const to = ends[index]?.[0] ?? last;
    const approach = stationApproachLength(length,!!starts[index] && !!ends[index]);
    return path.map((point,i) => {
      if (i === 0) return from;
      if (i === path.length-1) return to;
      const a = blendWeight(distances[i]/approach);
      const b = blendWeight((length-distances[i])/approach);
      return {lat:point.lat+a*(from.lat-first.lat)+b*(to.lat-last.lat),
        lon:point.lon+a*(from.lon-first.lon)+b*(to.lon-last.lon)};
    });
  });
  const innerRadius = Math.min(...tracks.map(offset => radius-Math.sign(halfTurn)*offset));
  return {points,trackPaths,length,curvePercent:Math.max(centerline.curvePercent,
    innerRadius > 0 ? 100*minimumCurveRadius/innerRadius : Infinity)};
}

function circularSection(start,end,startInside,endInside,{fallbackTurn = 0,dense = false,matchTangents = false} = {}) {
  // Use a local meter grid so the curve is circular on the ground.
  const northScale = earthRadius * radians;
  const eastScale = northScale * Math.cos((start.lat+end.lat)/2 * radians);
  const east = (end.lon-start.lon)*eastScale;
  const north = (end.lat-start.lat)*northScale;
  const chord = Math.hypot(east,north);
  const straight = {points:[start,end],halfTurn:0,radius:Infinity,curvePercent:0};
  if (!chord) return straight;
  const ux = east/chord;
  const uy = north/chord;
  const angleFromChord = (x,y) => Math.atan2(ux*y-uy*x,ux*x+uy*y);
  const turns = [];
  if (startInside) turns.push(-angleFromChord((start.lon-startInside.lon)*eastScale,(start.lat-startInside.lat)*northScale));
  if (endInside) turns.push(angleFromChord((endInside.lon-end.lon)*eastScale,(endInside.lat-end.lat)*northScale));
  // With two connections, balance the tangent at each end of the same circular arc.
  const halfTurn = turns.length ? turns.reduce((sum,turn) => sum+turn,0)/turns.length : fallbackTurn;
  if (matchTangents && (Math.abs(halfTurn) > Math.PI/2 ||
      (turns.length === 2 && Math.abs(turns[0]-turns[1]) > arcTangentTolerance))) return null;
  if (Math.abs(halfTurn) < 1e-7) {
    if (!dense) return straight;
    const segments = Math.max(12,Math.min(640,Math.ceil(chord/2)));
    return {...straight,points:Array.from({length:segments+1},(_,i) => {
      if (i === 0) return start;
      if (i === segments) return end;
      const t = i/segments;
      return {lat:start.lat+(end.lat-start.lat)*t,lon:start.lon+(end.lon-start.lon)*t};
    })};
  }
  const curvePercent = 100*Math.max(2*Math.abs(halfTurn)/maximumStationTurn,
    2*minimumCurveRadius*Math.abs(Math.sin(halfTurn))/chord);
  // Keep rejected previews bounded when the pointer is behind a connection.
  const previewTurn = Math.max(-Math.PI/2,Math.min(Math.PI/2,halfTurn));
  const radius = chord/(2*Math.sin(previewTurn));
  const segments = Math.max(12,Math.min(dense ? 640 : 128,Math.ceil(Math.abs(2*radius*previewTurn)/(dense ? 2 : 10))));
  const points = Array.from({length:segments+1},(_,index) => {
    if (index === 0) return start;
    if (index === segments) return end;
    const angle = previewTurn*(2*index/segments-1);
    const x = chord/2+radius*Math.sin(angle);
    const y = radius*(Math.cos(previewTurn)-Math.cos(angle));
    return {lat:start.lat+(uy*x+ux*y)/northScale,lon:start.lon+(ux*x-uy*y)/eastScale};
  });
  return {points,halfTurn,radius:Math.abs(radius),curvePercent};
}

function fixedStationCenterline(start,aim,length,turnDegrees) {
  const halfTurn = turnDegrees*radians/2;
  const chord = halfTurn ? length*Math.sin(halfTurn)/halfTurn : length;
  const north = aim.lat-start.lat;
  const east = (aim.lon-start.lon)*Math.cos(start.lat*radians);
  const distance = Math.hypot(east,north);
  if (!distance) return circularSection(start,start);
  const end = offsetPoint(start,0,north/distance*chord);
  end.lon = start.lon + east/distance*chord/(earthRadius*radians*Math.cos((start.lat+end.lat)/2*radians));
  return circularSection(start,end,undefined,undefined,{fallbackTurn:halfTurn,dense:!!halfTurn});
}

export function trackCurvePercent(section) {
  let tightness = 0;
  for (const path of section.trackPaths ?? [section.points]) {
    for (let i = 1; i < path.length - 1; i++) {
      const [a, b, c] = [path[i - 1], path[i], path[i + 1]];
      const northScale = earthRadius * radians;
      const eastScale = northScale * Math.cos(b.lat * radians);
      const ax = (b.lon - a.lon) * eastScale;
      const ay = (b.lat - a.lat) * northScale;
      const bx = (c.lon - b.lon) * eastScale;
      const by = (c.lat - b.lat) * northScale;
      const incoming = Math.hypot(ax, ay);
      const outgoing = Math.hypot(bx, by);
      if (!incoming || !outgoing) continue;
      const cross = Math.abs(ax * by - ay * bx);
      if (cross < incoming * outgoing * 1e-8) {
        if (ax * bx + ay * by < 0) return Infinity;
        continue;
      }
      const chord = Math.hypot(ax + bx, ay + by);
      tightness = Math.max(tightness,
        200 * minimumCurveRadius * cross / (incoming * outgoing * chord));
    }
  }
  return tightness;
}

export function trackCurveSpeed(curvePercent) {
  const radius = 100*minimumCurveRadius/curvePercent;
  return 3.6*Math.sqrt(radius*curveLateralAcceleration);
}

export function trackGeometry(start, end, startInside, endInside, fineStart = false, fineEnd = false) {
  if (!startInside && !endInside) return [start, end];
  const chord = distance(start,end);
  if (chord <= shortTrackLength) {
    const arc = circularSection(start,end,startInside,endInside,{dense:fineStart || fineEnd,matchTangents:true});
    if (arc?.halfTurn) return arc.points;
  }
  const span = Math.hypot(end.lon - start.lon, end.lat - start.lat);
  function handle(origin, fallback, inside) {
    const x = inside ? origin.lon - inside.lon : fallback.lon - origin.lon;
    const y = inside ? origin.lat - inside.lat : fallback.lat - origin.lat;
    const magnitude = Math.hypot(x, y);
    if (magnitude === 0) return origin;
    return { lon: origin.lon + x / magnitude * span / 3, lat: origin.lat + y / magnitude * span / 3 };
  }
  const a = handle(start, end, startInside);
  const b = handle(end, start, endInside);
  const segments = Math.max(12, Math.min(128, Math.ceil(chord / 30)));
  function cubic(t, p0, p1, p2, p3) {
    const u = 1 - t;
    return u ** 3 * p0 + 3 * u ** 2 * t * p1 + 3 * u * t ** 2 * p2 + t ** 3 * p3;
  }
  const samples = new Set(Array.from({length:segments+1},(_,index) => index/segments));
  if (chord && (fineStart || fineEnd)) {
    const approach = stationApproachLength(chord,fineStart && fineEnd);
    const steps = Math.ceil(approach/2);
    for (let i = 1; i <= steps; i++) {
      const t = i/steps*approach/chord;
      if (fineStart) samples.add(t);
      if (fineEnd) samples.add(1-t);
    }
  }
  return [...samples].sort((a,b) => a-b)
    .filter((t,index,ordered) => !index || t-ordered[index-1] > 1e-9).map(t => {
    return {
      lon: cubic(t, start.lon, a.lon, b.lon, end.lon),
      lat: cubic(t, start.lat, a.lat, b.lat, end.lat),
    };
  });
}

export function mercator(point) {
  const lat = Math.max(-85.051129, Math.min(85.051129, point.lat)) * radians;
  return {
    x: earthRadius * point.lon * radians,
    y: earthRadius * Math.log(Math.tan(Math.PI / 4 + lat / 2)),
  };
}

export function geographic({ x, y }) {
  return {
    lon: x / earthRadius / radians,
    lat: (2 * Math.atan(Math.exp(y / earthRadius)) - Math.PI / 2) / radians,
  };
}

export function createProjection(center, pixelsPerMeter, width, height) {
  const origin = mercator(center);
  return {
    project(point) {
      const { x, y } = mercator(point);
      return { x: width / 2 + (x - origin.x) * pixelsPerMeter, y: height / 2 - (y - origin.y) * pixelsPerMeter };
    },
    unproject({ x, y }) {
      return geographic({
        x: origin.x + (x - width / 2) / pixelsPerMeter,
        y: origin.y - (y - height / 2) / pixelsPerMeter,
      });
    },
  };
}
