import overview from './basemap/us-boundaries-overview.js';
import countries from './basemap/international-boundaries.js';

const levels = [
  {minZoom:0,data:overview},
  {minZoom:.0009,load:() => import('./basemap/us-boundaries-regional.js')},
  {minZoom:.009,load:() => import('./basemap/us-boundaries-local.js')},
  {minZoom:.08,load:() => import('./basemap/us-boundaries-detail.js')},
];
const cachedPaths = new WeakMap();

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
  return {land:paths(data.land),countries,states:data.states,counties:data.counties};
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

export function strokeBoundaryGroups(ctx, groups, x, y, width, height, zoom) {
  const halfWidth = (width/2+2)/zoom;
  const halfHeight = (height/2+2)/zoom;
  for (const [left,top,right,bottom,data] of groups) {
    if (left <= x+halfWidth && right >= x-halfWidth && top <= y+halfHeight && bottom >= y-halfHeight) {
      ctx.stroke(paths(data));
    }
  }
}
