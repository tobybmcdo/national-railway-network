const earthRadius = 6371000;
const radians = Math.PI / 180;
export const trackSpacing = 4.5;
export const minimumCurveRadius = 100;
const trackPaths = new WeakMap();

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

export function closestEndpoint(point, infrastructure, radius, lanes = 1) {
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
      if (separation <= nearest) {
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

function offsetTrackPaths(points,lanes,startInside,endInside) {
  const bearings = points.map((point,index) => {
    let before = points[Math.max(0,index-1)];
    let after = points[Math.min(points.length-1,index+1)];
    if (index === 0 && startInside) [before,after] = [startInside,point];
    if (index === points.length-1 && endInside) [before,after] = [point,endInside];
    return Math.atan2(after.lat-before.lat,(after.lon-before.lon)*Math.cos(point.lat*radians));
  });
  return Array.from({length:lanes},(_,index) => {
    const offset = (index-(lanes-1)/2)*trackSpacing;
    if (offset === 0) return points;
    return points.map((point,i) => offsetPoint(point,-Math.sin(bearings[i])*offset,Math.cos(bearings[i])*offset));
  });
}

function trackSegments(path) {
  const points = path.map(mercator);
  return points.slice(1).map((end,index) => ({
    start:points[index],end,first:index === 0,last:index === points.length-2,
  }));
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

export function trackSectionGeometry(start, end, lanes) {
  function connections(snap, atStart) {
    if (!snap.item) return [];
    const paths = parallelTrackPaths(snap.item);
    return (snap.laneMap ?? trackLaneMapping(snap,lanes,atStart)).map(index => {
      const path = paths[index];
      return snap.atStart ? [path[0], path[1]] : [path.at(-1), path.at(-2)];
    });
  }

  const starts = connections(start, true);
  const ends = connections(end, false);
  function center(connections,index,fallback) {
    if (!connections.length) return fallback;
    const sum = connections.reduce(({lat,lon},pair) => ({
      lat:lat+pair[index].lat,lon:lon+pair[index].lon,
    }),{lat:0,lon:0});
    return {lat:sum.lat/connections.length,lon:sum.lon/connections.length};
  }
  const startInside = center(starts,1,start.inside);
  const endInside = center(ends,1,end.inside);
  const points = trackGeometry(center(starts,0,start.point),center(ends,0,end.point),startInside,endInside);
  if (lanes === 1 && !starts.length && !ends.length) return {points};

  // Give every lane the same curve. Taper only the corrections needed to reach snapped endpoints.
  const paths = offsetTrackPaths(points,lanes,startInside,endInside);
  const transition = Math.max(1,Math.ceil((points.length-1)/5));
  const weight = index => {
    const t = Math.min(1,index/transition);
    return (1-t)*(1-t)*(1+2*t);
  };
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
        const a = weight(i);
        const b = weight(remaining);
        return {lat:point.lat+a*(from.lat-first.lat)+b*(to.lat-last.lat),
          lon:point.lon+a*(from.lon-first.lon)+b*(to.lon-last.lon)};
      });
    }),
  };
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

export function trackGeometry(start, end, startInside, endInside) {
  if (!startInside && !endInside) return [start, end];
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
  const segments = Math.max(12, Math.min(128, Math.ceil(distance(start, end) / 30)));
  function cubic(t, p0, p1, p2, p3) {
    const u = 1 - t;
    return u ** 3 * p0 + 3 * u ** 2 * t * p1 + 3 * u * t ** 2 * p2 + t ** 3 * p3;
  }
  return Array.from({ length: segments + 1 }, (_, index) => {
    const t = index / segments;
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
