import overview from './basemap/us-boundaries-overview.js';
import countries from './basemap/international-boundaries.js';

const levels = [
  {minZoom:0,data:overview},
  {minZoom:.0009,load:() => import('./basemap/us-boundaries-regional.js')},
  {minZoom:.009,load:() => import('./basemap/us-boundaries-local.js')},
  {minZoom:.08,load:() => import('./basemap/us-boundaries-detail.js')},
];
const cachedPaths = new WeakMap();
const coastGroups = new WeakMap();

function paths(data) {
  if (!cachedPaths.has(data)) {
    const path = new Path2D();
    for (const coordinates of data) {
      let x = coordinates[0];
      let y = coordinates[1];
      path.moveTo(x,y);
      for (let i = 2; i < coordinates.length; i += 2) {
        x += coordinates[i];
        y += coordinates[i+1];
        path.lineTo(x,y);
      }
    }
    cachedPaths.set(data,path);
  }
  return cachedPaths.get(data);
}

export function boundariesForZoom(zoom,onLoad) {
  const selected = levels.findLast(level => zoom >= level.minZoom);
  if (!selected.data) {
    selected.onLoad = onLoad;
    selected.pending ??= selected.load().then(({default:data}) => {
      selected.data = data;
      selected.onLoad();
      delete selected.onLoad;
    }).catch(error => console.error('Could not load offline borders',error));
  }
  const {data} = levels.findLast(level => level.data && zoom >= level.minZoom);
  return {land:paths(data.land),coast:coastGroups.get(data.land) ?? groupCoast(data.land),
    countries,states:data.states,counties:data.counties};
}

function groupCoast(paths) {
  const groups = paths.map(path => {
    let x = path[0], y = path[1];
    let left = x, right = x, top = y, bottom = y;
    for (let i = 2; i < path.length; i += 2) {
      x += path[i];
      y += path[i+1];
      left = Math.min(left,x);
      right = Math.max(right,x);
      top = Math.min(top,y);
      bottom = Math.max(bottom,y);
    }
    return [left,top,right,bottom,[path]];
  });
  coastGroups.set(paths,groups);
  return groups;
}

export function boundaryLabelAnchors(groups,x,y,width,height,zoom) {
  const anchors = new Map();
  const halfWidth = width/zoom/2;
  const halfHeight = height/zoom/2;
  for (const [left,top,right,bottom,paths,names] of groups) {
    if (left > x+halfWidth || right < x-halfWidth || top > y+halfHeight || bottom < y-halfHeight) continue;
    for (const [index,path] of paths.entries()) {
      const pair = names[index];
      const key = [...pair].sort().join('\0');
      let px = path[0], py = path[1];
      for (let i = 2; i < path.length; i += 2) {
        const dx = path[i], dy = path[i+1];
        const lengthSquared = dx*dx+dy*dy;
        if (lengthSquared*zoom*zoom >= 4) {
          const t = Math.max(0,Math.min(1,((x-px)*dx+(y-py)*dy)/lengthSquared));
          const sx = (px+t*dx-x)*zoom+width/2;
          const sy = (py+t*dy-y)*zoom+height/2;
          if (sx >= 36 && sx <= width-36 && sy >= 26 && sy <= height-26) {
            const score = Math.hypot(sx-width/2,sy-height/2);
            if (score < (anchors.get(key)?.score ?? Infinity)) {
              const length = Math.sqrt(lengthSquared);
              anchors.set(key,{pair,x:sx,y:sy,nx:-dy/length,ny:dx/length,score});
            }
          }
        }
        px += dx;
        py += dy;
      }
    }
  }
  return [...anchors.values()].sort((a,b) => a.score-b.score);
}

export function strokeBoundaryGroups(ctx, groups, x, y, width, height, zoom, segments) {
  // Clip before stroking so the canvas only dashes nearby geometry.
  const padding = 16;
  const halfWidth = (width/2+padding)/zoom;
  const halfHeight = (height/2+padding)/zoom;
  const visible = ctx ? new Path2D() : null;
  for (const [left,top,right,bottom,data] of groups) {
    if (left > x+halfWidth || right < x-halfWidth || top > y+halfHeight || bottom < y-halfHeight) continue;
    for (const coordinates of data) {
      let px = (coordinates[0]-x)*zoom+width/2;
      let py = (coordinates[1]-y)*zoom+height/2;
      let connected = false;
      for (let i = 2; i < coordinates.length; i += 2) {
        const dx = coordinates[i]*zoom;
        const dy = coordinates[i+1]*zoom;
        const [xStart,xEnd] = segmentRange(px,dx,-padding,width+padding);
        const [yStart,yEnd] = segmentRange(py,dy,-padding,height+padding);
        const start = Math.max(0,xStart,yStart);
        const end = Math.min(1,xEnd,yEnd);
        if (start < end) {
          const x1 = px+start*dx, y1 = py+start*dy;
          const x2 = px+end*dx, y2 = py+end*dy;
          if (!connected || start > 0) visible?.moveTo(x1,y1);
          visible?.lineTo(x2,y2);
          segments?.push([x1,y1,x2,y2]);
        }
        connected = start < end && end === 1;
        px += dx;
        py += dy;
      }
    }
  }
  ctx?.stroke(visible);
}

export function borderIntersectsLabel(segments,x,y,halfWidth,halfHeight,angle = 0) {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const extentX = Math.abs(cos)*halfWidth+Math.abs(sin)*halfHeight;
  const extentY = Math.abs(sin)*halfWidth+Math.abs(cos)*halfHeight;
  for (const [x1,y1,x2,y2] of segments) {
    if (Math.max(x1,x2) < x-extentX || Math.min(x1,x2) > x+extentX ||
        Math.max(y1,y2) < y-extentY || Math.min(y1,y2) > y+extentY) continue;
    const u = (x1-x)*cos+(y1-y)*sin, v = -(x1-x)*sin+(y1-y)*cos;
    const du = (x2-x1)*cos+(y2-y1)*sin, dv = -(x2-x1)*sin+(y2-y1)*cos;
    const [uStart,uEnd] = segmentRange(u,du,-halfWidth,halfWidth);
    const [vStart,vEnd] = segmentRange(v,dv,-halfHeight,halfHeight);
    if (Math.max(0,uStart,vStart) <= Math.min(1,uEnd,vEnd)) return true;
  }
  return false;
}

function segmentRange(origin,delta,min,max) {
  if (delta === 0) return origin >= min && origin <= max ? [-Infinity,Infinity] : [Infinity,-Infinity];
  return delta > 0 ? [(min-origin)/delta,(max-origin)/delta] : [(max-origin)/delta,(min-origin)/delta];
}
