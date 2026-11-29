import { distance } from './railway.js';

const earthRadius = 6371000;
const radians = Math.PI / 180;
export const trackSpacing = 4.5;
export const minimumCurveRadius = 100;
const trackPaths = new WeakMap();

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

export function closestEndpoint(point, infrastructure, radius) {
  let result = null;
  let nearest = radius;
  for (const item of infrastructure) {
    const points = item.points;
    const candidates = [[points[0], points[1]], [points.at(-1), points.at(-2)]];
    for (const [index, [end, inside]] of candidates.entries()) {
      const separation = distance(point, end);
      if (separation <= nearest) {
        result = { point: end, inside, itemId: item.id, item, atStart: index === 0 };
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
    const { points, lanes } = item;
    paths = Array.from({ length: lanes }, (_, index) => {
      const offset = (index - (lanes - 1) / 2) * trackSpacing;
      if (offset === 0) return points;
      return points.map((point, pointIndex) => {
        const before = points[Math.max(0, pointIndex - 1)];
        const after = points[Math.min(points.length - 1, pointIndex + 1)];
        const bearing = Math.atan2(after.lat - before.lat,
          (after.lon - before.lon) * Math.cos(point.lat * radians));
        return offsetPoint(point, -Math.sin(bearing) * offset, Math.cos(bearing) * offset);
      });
    });
    trackPaths.set(item, paths);
  }
  return paths;
}

export function trackSectionGeometry(start, end, lanes) {
  const points = trackGeometry(start.point, end.point, start.inside, end.inside);
  if (lanes === 1 && !start.item && !end.item) return { points };

  function connections(snap, atStart) {
    if (!snap.item) return [];
    const paths = parallelTrackPaths(snap.item);
    // Align lane order with the new section's direction before pairing lanes.
    const ordered = snap.atStart === atStart ? [...paths].reverse() : paths;
    const first = Math.floor((ordered.length - lanes) / 2);
    return Array.from({ length: lanes }, (_, index) => {
      const path = ordered[index + first];
      if (!path) return null;
      return snap.atStart ? [path[0], path[1]] : [path.at(-1), path.at(-2)];
    });
  }

  const starts = connections(start, true);
  const ends = connections(end, false);
  const paths = parallelTrackPaths({ points, lanes });
  return {
    points,
    trackPaths: paths.map((path, index) => {
      const from = starts[index];
      const to = ends[index];
      if (!from && !to) return path;
      return trackGeometry(from ? from[0] : path[0], to ? to[0] : path.at(-1),
        from ? from[1] : undefined, to ? to[1] : undefined);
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
