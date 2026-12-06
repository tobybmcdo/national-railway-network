import { createProjection, elevationAt, elevationNames, elevationStyleSections, elevationType, mercator, parallelTrackPaths, sliceTrackPath, stationPlatformBlocks, trackSpacing, tracksWithStationApproaches } from './geometry.js';
import { cities, endpoint, normalizedPower, stationCenter, stationPathHalves } from './railway.js';
import { stationGroups } from './station-groups.js';
import { basemapRevision, drawBasemap, drawNationalBorders, drawNationalMap } from './basemap.js';
import { mapLayerEnabled, placeLabelStyle } from './geography-layers.js';
import { borderIntersectsLabel, boundaryLabelAnchors } from './map-boundaries.js';

export const layerOptions = {
  tracks:'Track', trackLabels:'Electrification and elevation labels', trains:'Moving trains', routes:'Route lines', arrows:'Route direction',
  stationNames:'Station names', stationFootprints:'Station footprints', cities:'Place names',
  roads:'Roads', buildings:'Buildings', terrain:'Terrain relief', water:'Water', green:'Parks and woodland',
  states:'State borders', counties:'County borders', zips:'ZIP Code areas', landUse:'Land-use colors',
};
const gridSteps = [.0002,.0005,.001,.002,.005,.01,.02,.05,.1,.2,.5,1,2];
export const stationPlatformStyles = {
  built:{label:'Station platform',color:'#91b4c7'},
  draft:{label:'Draft platform',color:'#e4b96b'},
};
export const elevatedTrackEdgeColor = '#bdd9ea';
export const railPowerStyles = {
  none:{color:'#c4ced5',label:'No power'},
  'third rail':{color:'#9acac1',label:'3R'},
  'low-voltage':{color:'#d5bd9b',label:'LV'},
  'high-voltage':{color:'#beb0d3',label:'HV'},
};
const metersPerDegree = mercator({lat:0,lon:1}).x;
const basemapLayers = ['states','counties','zips','landUse','water','terrain','roads','buildings','green','cities'];
const backgrounds = new WeakMap();
const staticScenes = new WeakMap();
const inactiveTrackLayers = new WeakMap();
const inactiveDraftOpacity = .6;
const zoomSnapshotScale = 1.25;
const pathBounds = new WeakMap();
const localPaths = new WeakMap();
const slopePaths = new WeakMap();
const platformCenterlines = new WeakMap();
const startingCityKeys = cities.map(city => ({...city,key:city.name.split(',')[0].toLowerCase()}));
const boundaryLabels = {
  counties:{minZoom:.0016,font:'9px system-ui',color:'#b3c1d4',priority:6},
  zips:{minZoom:.004,font:'9px system-ui',color:'#e7c4a4',priority:7},
};

function boundsFor(points) {
  let bounds = pathBounds.get(points);
  if (!bounds) {
    bounds = {west:Infinity,east:-Infinity,south:Infinity,north:-Infinity};
    for (const {lat,lon} of points) {
      bounds.west = Math.min(bounds.west,lon);
      bounds.east = Math.max(bounds.east,lon);
      bounds.south = Math.min(bounds.south,lat);
      bounds.north = Math.max(bounds.north,lat);
    }
    pathBounds.set(points,bounds);
  }
  return bounds;
}

function slopeSections(points,start,end) {
  const cached = slopePaths.get(points);
  if (cached?.start === start && cached.end === end) return cached.sections;
  let offset = 0;
  const sections = elevationStyleSections(start,end).map(section => {
    const segment = sliceTrackPath(points,section.from,section.to);
    const result = {...section,points:segment,offset};
    let previous = mercator(segment[0]);
    for (const point of segment.slice(1)) {
      const next = mercator(point);
      offset += Math.hypot(next.x-previous.x,next.y-previous.y);
      previous = next;
    }
    return result;
  });
  slopePaths.set(points,{start,end,sections});
  return sections;
}

function localPath(points) {
  let path = localPaths.get(points);
  if (path) return path;
  // Use a local origin so Path2D retains subpixel precision at street zoom.
  const origin = mercator(points[0]);
  path = new Path2D();
  path.moveTo(0,0);
  for (let i = 1; i < points.length; i++) {
    const {x,y} = mercator(points[i]);
    path.lineTo(x-origin.x,origin.y-y);
  }
  localPaths.set(points,path);
  return path;
}

function platformCenterline(block) {
  let middle = platformCenterlines.get(block);
  if (!middle) {
    middle = block.slice(0,block.length/2).map((point,index) => {
      const opposite = block.at(-1-index);
      return {lat:(point.lat+opposite.lat)/2,lon:(point.lon+opposite.lon)/2};
    });
    platformCenterlines.set(block,middle);
  }
  return middle;
}

function drawingTools(ctx,project,width,height) {
  function line(points, color, weight) {
    ctx.beginPath();
    points.forEach((point, index) => {
      const { x,y } = project(point);
      if (index) ctx.lineTo(x,y);
      else ctx.moveTo(x,y);
    });
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.stroke();
  }
  function mark(point, size, color, label) {
    const { x,y } = project(point);
    if (x < -70 || y < -30 || x > width+30 || y > height+30) return;
    ctx.beginPath();
    ctx.arc(x,y,size,0,Math.PI*2);
    ctx.fillStyle = color;
    ctx.fill();
    if (label) {
      ctx.font = '13px system-ui';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#031926';
      ctx.strokeText(label,x+9,y-7);
      ctx.fillStyle = '#e9f3f0';
      ctx.fillText(label,x+9,y-7);
    }
    return true;
  }
  return {line,mark};
}

function drawBackground(ctx,labelContext,camera,projection,width,height,layers,world,options) {
  const {line} = drawingTools(ctx,projection.project,width,height);
  const boundaries = drawNationalMap(ctx,camera,width,height,layers,options.repaint);
  if (camera.zoom > .0004) {
    const step = gridSteps.find(degrees => degrees*metersPerDegree*camera.zoom >= 96);
    const nw = projection.unproject({ x:0,y:0 });
    const se = projection.unproject({ x:width,y:height });
    for (let lon = Math.ceil(nw.lon/step)*step; lon < se.lon; lon += step) {
      line([{lat:nw.lat,lon},{lat:se.lat,lon}],'#a4c6dc23',1);
    }
    for (let lat = Math.ceil(se.lat/step)*step; lat < nw.lat; lat += step) {
      line([{lat,lon:nw.lon},{lat,lon:se.lon}],'#a4c6dc23',1);
    }
  }
  const segments = world && camera.zoom >= boundaryLabels.counties.minZoom ? [] : undefined;
  const labels = world ? drawBasemap(ctx,camera,width,height,layers,options.repaint,segments) : [];
  drawNationalBorders(ctx,camera,width,height,layers,boundaries,segments);
  if (layers.cities !== false) {
    const {mark} = drawingTools(labelContext,projection.project,width,height);
    for (const city of cities) mark(city,options.picker ? 6 : 3,'#b9cdda',city.name);
  }
  const occupied = drawGeographyLabels(labelContext,projection,width,height,camera.zoom,labels,layers.cities !== false,segments);
  if (world) drawBorderLabels(labelContext,camera,width,height,layers,boundaries,occupied,segments);
  return occupied;
}

function labelOverlap(a,b) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function drawBorderLabels(ctx,camera,width,height,layers,boundaries,occupied,segments) {
  const {zoom} = camera;
  if (zoom < .009) return;
  const {x,y} = mercator(camera.center);
  const groups = [boundaries.countries];
  if (mapLayerEnabled(layers,'states')) groups.push(boundaries.states);
  if (zoom >= .032 && mapLayerEnabled(layers,'counties')) groups.push(boundaries.counties);
  ctx.save();
  ctx.font = '9px system-ui';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = '#031926';
  ctx.lineWidth = 2;
  ctx.fillStyle = '#cbd7e0';
  for (const boundaries of groups) {
    for (const anchor of boundaryLabelAnchors(boundaries,x,-y,width,height,zoom)) {
      const {nx,ny} = anchor;
      const direction = ny < 0 ? -1 : 1;
      const angle = Math.atan2(-nx*direction,Math.abs(ny));
      const placed = [];
      for (const [index,name] of anchor.pair.entries()) {
        const half = ctx.measureText(name).width/2+2.5;
        const halfHeight = 6;
        const extentX = Math.abs(ny)*half+Math.abs(nx)*halfHeight;
        const extentY = Math.abs(nx)*half+Math.abs(ny)*halfHeight;
        const side = index ? -1 : 1;
        const label = [7,9,11].map(distance => {
          const x = anchor.x+nx*distance*side, y = anchor.y+ny*distance*side;
          return {x,y,left:x-extentX,right:x+extentX,top:y-extentY,bottom:y+extentY};
        }).find(box => box.left >= 0 && box.right <= width && box.top >= 0 && box.bottom <= height &&
          !occupied.some(other => labelOverlap(box,other)) &&
          !borderIntersectsLabel(segments,box.x,box.y,half,halfHeight,angle));
        if (!label) continue;
        ctx.save();
        ctx.translate(label.x,label.y);
        ctx.rotate(angle);
        ctx.strokeText(name,0,0);
        ctx.fillText(name,0,0);
        ctx.restore();
        placed.push(label);
      }
      occupied.push(...placed);
    }
  }
  ctx.restore();
}

function drawGeographyLabels(ctx,projection,width,height,zoom,labels,showCities,segments) {
  const {project,unproject} = projection;
  const northwest = unproject({x:0,y:0});
  const southeast = unproject({x:width,y:height});
  const occupied = [];
  ctx.font = '13px system-ui';
  if (showCities) for (const city of cities) {
    const {x,y} = project(city);
    occupied.push({left:x-5,right:x+14+ctx.measureText(city.name).width,top:y-23,bottom:y+5});
  }
  const candidates = [];
  for (const [name,lon,lat,rank,type] of labels) {
    if (!(lon >= northwest.lon && lon <= southeast.lon && lat <= northwest.lat && lat >= southeast.lat)) continue;
    if (type === 'place') {
      const key = name.toLowerCase().replace(/ city$/,'');
      if (startingCityKeys.some(city => city.key === key && Math.abs(city.lat-lat) < .16 && Math.abs(city.lon-lon) < .16)) continue;
    }
    const style = boundaryLabels[type] ?? placeLabelStyle(type,rank,zoom);
    if (style && zoom >= style.minZoom) candidates.push({name,lon,lat,rank,style});
  }
  candidates.sort((a,b) => a.style.priority-b.style.priority || b.rank-a.rank || a.name.localeCompare(b.name));
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = '#031926';
  ctx.lineWidth = 3;
  const labelLimit = Math.max(12,Math.floor(width*height/12000));
  for (const {name,lon,lat,style} of candidates) {
    if (occupied.length >= labelLimit) break;
    const {x,y} = project({lon,lat});
    ctx.font = style.font;
    const half = ctx.measureText(name).width/2+7;
    const box = {left:x-half,right:x+half,top:y-10,bottom:y+10};
    if (occupied.some(other => labelOverlap(box,other))) continue;
    if (segments && (style === boundaryLabels.counties || style === boundaryLabels.zips) &&
        borderIntersectsLabel(segments,x,y,half-4,7)) continue;
    occupied.push(box);
    ctx.fillStyle = style.color;
    ctx.strokeText(name,x,y);
    ctx.fillText(name,x,y);
  }
  ctx.restore();
  return occupied;
}

function routeSymbolRadius(route) {
  const rounded = ['Circle','Hollow Circle','Rounded Square'].includes(route.shape);
  return ((route.letter?.length ?? 0) > 2 ? 17 : 11) * (rounded ? 13 / 12 : 1);
}

export function drawRouteSymbol(ctx,route,x,y,{width = Infinity,height = Infinity,outlineText = true,textSize = 11,scale = 1} = {}) {
  const letter = route.letter ?? '';
  const radius = routeSymbolRadius(route)*scale;
  const extent = route.shape === 'Diamond' ? radius * Math.SQRT2 : radius;
  if (x+extent < 0 || x-extent > width || y+extent < 0 || y-extent > height) return;
  ctx.beginPath();
  if (route.shape === 'Square') ctx.rect(x - radius, y - radius, radius * 2, radius * 2);
  else if (route.shape === 'Rounded Square') ctx.roundRect(x - radius, y - radius, radius * 2, radius * 2, radius / 2);
  else if (route.shape === 'Diamond') {
    ctx.moveTo(x, y - extent);
    ctx.lineTo(x + extent, y);
    ctx.lineTo(x, y + extent);
    ctx.lineTo(x - extent, y);
    ctx.closePath();
  } else if (route.shape === 'Hollow Circle') {
    ctx.arc(x, y, radius - 1.25*scale, 0, Math.PI * 2);
  } else ctx.arc(x, y, radius, 0, Math.PI * 2);
  if (route.shape === 'Hollow Circle') {
    ctx.lineWidth = 2.5*scale;
    ctx.strokeStyle = route.color;
    ctx.stroke();
  } else {
    ctx.fillStyle = route.color;
    ctx.fill();
  }
  ctx.font = `bold ${textSize}px system-ui`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const blackText = route.textColor === 'black';
  if (outlineText) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = blackText ? '#fff' : '#031926';
    ctx.strokeText(letter, x, y);
  }
  ctx.fillStyle = blackText ? '#000' : '#fff';
  ctx.fillText(letter, x, y);
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
}

function drawStationLabels(ctx,labels,routesByStation,occupied,width,height) {
  const labeled = new Set();
  const font = '13px system-ui';
  const iconScale = .65;
  ctx.save();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#031926';
  for (const {x,y,name,group,stationId,opacity} of labels) {
    const key = group ?? stationId;
    if (labeled.has(key) || x < 0 || y < 0 || x > width || y > height) continue;
    ctx.font = 'bold 8px system-ui';
    const icons = (routesByStation.get(key) ?? []).map(route => {
      const radius = routeSymbolRadius(route)*iconScale;
      const extent = route.shape === 'Diamond' ? radius*Math.SQRT2 : radius;
      return {route,extent,halfWidth:Math.max(extent,ctx.measureText(route.letter ?? '').width/2)};
    });
    ctx.font = font;
    const textWidth = ctx.measureText(name).width;
    const labelWidth = textWidth + icons.reduce((sum,icon) => sum+2*icon.halfWidth+5,0);
    const halfHeight = Math.max(9,...icons.map(icon => icon.extent));
    const positions = [
      [x+9,y-halfHeight-5],[x+9,y+halfHeight+5],
      [x-labelWidth-9,y-halfHeight-5],[x-labelWidth-9,y+halfHeight+5],
      [x-labelWidth/2,y-halfHeight-8],[x-labelWidth/2,y+halfHeight+8],
    ];
    for (const [left,centerY] of positions) {
      const box = {left:left-3,right:left+labelWidth+3,top:centerY-halfHeight-3,bottom:centerY+halfHeight+3};
      if (box.left < 0 || box.right > width || box.top < 0 || box.bottom > height ||
          occupied.some(other => labelOverlap(box,other))) continue;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.globalAlpha = opacity;
      ctx.strokeText(name,left,centerY);
      ctx.fillStyle = '#e9f3f0';
      ctx.fillText(name,left,centerY);
      let right = left+textWidth;
      for (const {route,halfWidth} of icons) {
        drawRouteSymbol(ctx,route,right+5+halfWidth,centerY,{outlineText:false,textSize:8,scale:iconScale});
        right += 5+2*halfWidth;
      }
      occupied.push(box);
      labeled.add(key);
      break;
    }
  }
  ctx.restore();
}

export function drawMap(canvas, camera, world, options = {}) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const interacting = options.dragging || options.zooming;
  const dpi = (window.devicePixelRatio || 1) * (interacting ? .75 : 1);
  const pixelsWide = Math.round(width*dpi);
  const pixelsHigh = Math.round(height*dpi);
  if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
    canvas.width = pixelsWide;
    canvas.height = pixelsHigh;
  }
  const projection = createProjection(camera.center,camera.zoom,width,height);
  if (!pixelsWide || !pixelsHigh) return projection;
  const {project} = projection;
  const layers = world?.layers ?? {};
  const padding = world ? Math.round(Math.min(160,width/4,height/4)*dpi) : 0;
  const renderWidth = width+2*padding/dpi;
  const renderHeight = height+2*padding/dpi;
  const surfaceWidth = pixelsWide+2*padding;
  const surfaceHeight = pixelsHigh+2*padding;
  let background = backgrounds.get(canvas);
  if (!background) {
    background = {canvas:new OffscreenCanvas(surfaceWidth,surfaceHeight),labels:new OffscreenCanvas(surfaceWidth,surfaceHeight)};
    backgrounds.set(canvas,background);
  }
  const config = [width,height,!!world,!!options.picker,
    ...basemapLayers.map(layer => mapLayerEnabled(layers,layer))].join('/');
  const center = mercator(camera.center);
  const signature = `${config}/${dpi}/${camera.zoom}/${camera.center.lat}/${camera.center.lon}/${basemapRevision}`;
  const ratio = camera.zoom/background.zoom;
  const cachedWidth = surfaceWidth*ratio;
  const cachedHeight = surfaceHeight*ratio;
  const cachedX = Math.round((pixelsWide-cachedWidth)/2+(background.center?.x-center.x)*camera.zoom*dpi);
  const cachedY = Math.round((pixelsHigh-cachedHeight)/2+(center.y-background.center?.y)*camera.zoom*dpi);
  // The oversampled snapshot has enough pixels for every reused zoom frame.
  const reuse = background.config === config && background.dpi === dpi &&
    ((options.dragging && ratio === 1) || (options.zooming && ratio >= .8 && ratio <= zoomSnapshotScale)) &&
    cachedX <= 0 && cachedY <= 0 && cachedX+cachedWidth >= pixelsWide &&
    cachedY+cachedHeight >= pixelsHigh;
  if (!reuse && background.signature !== signature) {
    const contexts = [background.canvas,background.labels].map(surface => {
      const snapshotWidth = Math.ceil(surfaceWidth*zoomSnapshotScale);
      const snapshotHeight = Math.ceil(surfaceHeight*zoomSnapshotScale);
      if (surface.width !== snapshotWidth) surface.width = snapshotWidth;
      if (surface.height !== snapshotHeight) surface.height = snapshotHeight;
      const context = surface.getContext('2d');
      context.setTransform(1,0,0,1,0,0);
      context.clearRect(0,0,snapshotWidth,snapshotHeight);
      context.setTransform(snapshotWidth/surfaceWidth*dpi,0,0,snapshotHeight/surfaceHeight*dpi,0,0);
      return context;
    });
    const backgroundProjection = createProjection(camera.center,camera.zoom,renderWidth,renderHeight);
    background.labelBounds = drawBackground(...contexts,camera,backgroundProjection,renderWidth,renderHeight,layers,world,options);
    background.signature = signature;
    background.config = config;
    background.center = center;
    background.zoom = camera.zoom;
    background.dpi = dpi;
  }
  const backgroundX = reuse ? cachedX : -padding;
  const backgroundY = reuse ? cachedY : -padding;
  const labelScale = reuse ? ratio : 1;
  function composite(surface) {
    ctx.drawImage(surface,backgroundX,backgroundY,surfaceWidth*labelScale,surfaceHeight*labelScale);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1,0,0,1,0,0);
  ctx.clearRect(0,0,pixelsWide,pixelsHigh);
  composite(background.canvas);
  ctx.setTransform(dpi,0,0,dpi,0,0);
  if (!world) {
    drawLabels();
    return projection;
  }
  const occupiedLabels = background.labelBounds.map(box => ({
    left:box.left*labelScale+backgroundX/dpi,right:box.right*labelScale+backgroundX/dpi,
    top:box.top*labelScale+backgroundY/dpi,bottom:box.bottom*labelScale+backgroundY/dpi,
  }));
  function drawLabels() {
    ctx.setTransform(1,0,0,1,0,0);
    composite(background.labels);
    ctx.setTransform(dpi,0,0,dpi,0,0);
  }
  const routeSignature = (options.routes ?? []).map(({route,period}) => `${route.id}:${period.id}`).join(',');
  const staticSignature = `${signature}/${routeSignature}`;
  const cachedScene = staticScenes.get(canvas);
  if (options.dynamicOnly && cachedScene?.signature === staticSignature
    && cachedScene.canvas.width === pixelsWide && cachedScene.canvas.height === pixelsHigh) {
    ctx.setTransform(1,0,0,1,0,0);
    ctx.clearRect(0,0,pixelsWide,pixelsHigh);
    ctx.drawImage(cachedScene.canvas,0,0);
    ctx.setTransform(dpi,0,0,dpi,0,0);
    drawMovingTrains(ctx,projection.project,width,height,
      mapLayerEnabled(layers,'trains') ? options.trains : []);
    return projection;
  }
  const {mark} = drawingTools(ctx,project,width,height);
  const localZoom = camera.zoom / Math.cos(camera.center.lat * Math.PI / 180);
  const margin = Math.max(100,50*localZoom);
  const northwest = projection.unproject({x:-margin,y:-margin});
  const southeast = projection.unproject({x:width+margin,y:height+margin});
  function pathVisible(points,padding = margin) {
    const {west,east,south,north} = boundsFor(points);
    const nw = padding === margin ? northwest : projection.unproject({x:-padding,y:-padding});
    const se = padding === margin ? southeast : projection.unproject({x:width+padding,y:height+padding});
    return west <= se.lon && east >= nw.lon && south <= nw.lat && north >= se.lat;
  }
  const spacing = interacting ? 0 : trackSpacing * localZoom;
  const drafts = options.drafts ?? [];
  const pending = options.preview ? [...drafts,options.preview] : drafts;
  const tracks = tracksWithStationApproaches([
    ...(layers.tracks === false ? [] : world.tracks),...pending.filter(item => item.kind === 'track'),
  ],pending);
  const trackWeight = 1.5;
  const backingWeight = Math.max(5,((interacting ? 0 : trackSpacing) + 1.5)*localZoom + trackWeight);
  const elevatedTrackEdgeWidth = .75+1.25*Math.min(localZoom,1);
  const tunnelDashScale = .35+.65*Math.max(0,Math.min(1,(localZoom-.05)/.45));
  const tunnelDash = [5*tunnelDashScale,4*tunnelDashScale];
  function visibleTrackPaths(item) {
    const paths = spacing < 1.3 ? [item.points] : parallelTrackPaths(item);
    return paths.filter(points => backingWeight > margin || pathVisible(points));
  }
  function trackStyle(item) {
    const elevation = item.elevation === 'deep-tunnel' || item.elevation === 'cut-and-cover'
      ? 'tunnel' : item.elevation ?? 'surface';
    return {elevation,color:railPowerStyles[normalizedPower(item.power)]?.color ?? '#ffffff'};
  }
  function styledTrackPaths(items) {
    const groups = new Map();
    const slopes = [];
    for (const item of items) {
      const paths = visibleTrackPaths(item);
      if (!paths.length) continue;
      const style = trackStyle(item);
      const start = elevationAt(item);
      const end = elevationAt(item,1);
      if (start !== end) {
        slopes.push({style,path:trackPath(paths),slope:paths.flatMap(points =>
          slopeSections(points,start,end).map(section => ({...section,path:trackPath([section.points])})))});
        continue;
      }
      const key = `${style.elevation}/${style.color}`;
      if (!groups.has(key)) groups.set(key,{style,paths:[]});
      groups.get(key).paths.push(...paths);
    }
    return [...groups.values()].map(({style,paths}) => ({style,path:trackPath(paths)})).concat(slopes);
  }
  const pathTransform = new DOMMatrix([camera.zoom,0,0,camera.zoom,0,0]);
  function trackPath(paths) {
    const path = new Path2D();
    for (const points of paths) {
      if (!points.length) continue;
      const {x,y} = project(points[0]);
      pathTransform.e = x;
      pathTransform.f = y;
      path.addPath(localPath(points),pathTransform);
    }
    return path;
  }
  function strokeTracks(context,path,color,weight) {
    context.strokeStyle = color;
    context.lineWidth = weight;
    context.stroke(path);
  }
  function strokeElevatedEdges(context,path,innerWidth,strength = 1) {
    const alpha = context.globalAlpha;
    context.globalAlpha *= strength;
    strokeTracks(context,path,elevatedTrackEdgeColor,innerWidth+2*elevatedTrackEdgeWidth*strength);
    context.globalAlpha = alpha;
  }
  function strokeTunnelRail(context,path,color,weight) {
    context.save();
    // Flat ends keep stroke thickness from changing the visible dash and gap lengths.
    context.lineCap = 'butt';
    context.setLineDash(tunnelDash);
    strokeTracks(context,path,color,weight);
    context.restore();
  }
  function strokeRail(context,path,style,backing,weight) {
    if (backing) {
      if (style.elevation === 'elevated') strokeElevatedEdges(context,path,backingWeight);
      strokeTracks(context,path,'#18212b',backingWeight);
    } else if (style.elevation === 'tunnel') strokeTunnelRail(context,path,style.color,weight);
    else strokeTracks(context,path,style.color,weight);
  }
  function strokeTrack(context,{path,style,slope},backing) {
    if (!slope) {
      strokeRail(context,path,style,backing,trackWeight);
      return;
    }
    context.save();
    context.lineCap = 'butt';
    for (const section of slope) {
      if (backing) {
        if (!section.elevated) continue;
        strokeElevatedEdges(context,section.path,backingWeight,section.elevated);
      } else {
        const gap = tunnelDash[1]*section.tunnel;
        context.setLineDash(gap ? [tunnelDash[0]+tunnelDash[1]-gap,gap] : []);
        context.lineDashOffset = section.offset*camera.zoom;
        strokeTracks(context,section.path,style.color,trackWeight);
      }
    }
    context.restore();
    if (backing) strokeTracks(context,path,'#18212b',backingWeight);
  }
  function line(points,color,weight) {
    strokeTracks(ctx,trackPath([points]),color,weight);
  }
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const activePaths = styledTrackPaths(tracks.filter(item => !item.crossover));
  for (const track of activePaths) strokeTrack(ctx,track,true);
  const inactiveDrafts = options.inactiveDrafts ?? [];
  const inactivePaths = styledTrackPaths(inactiveDrafts.filter(item => item.kind === 'track' && !item.crossover));
  if (inactivePaths.length) {
    let layer = inactiveTrackLayers.get(canvas);
    if (!layer) {
      layer = new OffscreenCanvas(pixelsWide,pixelsHigh);
      inactiveTrackLayers.set(canvas,layer);
    }
    if (layer.width !== pixelsWide) layer.width = pixelsWide;
    if (layer.height !== pixelsHigh) layer.height = pixelsHigh;
    const dimmed = layer.getContext('2d');
    dimmed.setTransform(1,0,0,1,0,0);
    dimmed.clearRect(0,0,pixelsWide,pixelsHigh);
    dimmed.setTransform(dpi,0,0,dpi,0,0);
    dimmed.lineCap = 'round';
    dimmed.lineJoin = 'round';
    for (const track of inactivePaths) strokeTrack(dimmed,track,true);
    for (const track of inactivePaths) strokeTrack(dimmed,track,false);
    // Fade the finished layer once so overlapping rails and section ends stay uniform.
    ctx.globalAlpha = inactiveDraftOpacity;
    ctx.setTransform(1,0,0,1,0,0);
    ctx.drawImage(layer,0,0);
    ctx.setTransform(dpi,0,0,dpi,0,0);
    ctx.globalAlpha = 1;
  }
  for (const track of activePaths) strokeTrack(ctx,track,false);
  for (const item of [...inactiveDrafts,...tracks]) {
    if (!item.crossover || !pathVisible(item.points)) continue;
    const color = item === options.preview ? '#f3cd7c' : trackStyle(item).color;
    const start = project(item.points[0]);
    const end = project(item.points.at(-1));
    const dx = end.x-start.x;
    const dy = end.y-start.y;
    const length = Math.hypot(dx,dy);
    ctx.globalAlpha = inactiveDrafts.includes(item) ? inactiveDraftOpacity : 1;
    if (spacing < 4 || length < 12) {
      ctx.save();
      ctx.translate(start.x+dx/2,start.y+dy/2);
      ctx.rotate(Math.atan2(dy,dx));
      ctx.beginPath();
      ctx.moveTo(-6,-3);
      ctx.lineTo(6,3);
      ctx.moveTo(-6,3);
      ctx.lineTo(6,-3);
      ctx.strokeStyle = color;
      ctx.lineWidth = trackWeight;
      ctx.stroke();
      ctx.restore();
    } else {
      strokeRail(ctx,trackPath(parallelTrackPaths(item)),{...trackStyle(item),color},false,trackWeight);
    }
  }
  ctx.restore();
  drawLabels();

  const groups = stationGroups(world);
  const stationLabels = [];
  function stationFootprint(item, draft, opacity = 1) {
    if (layers.stationFootprints === false && !draft) return;
    if (!pathVisible(item.points,Math.max(margin,(item.lanes*5+12)*localZoom))) return;
    const color = draft ? '#f3cd7c' : '#a9d5f5';
    const {color:platformColor} = stationPlatformStyles[draft ? 'draft' : 'built'];
    const paths = spacing < 1.3 ? [item.points] : parallelTrackPaths(item);
    const weight = Math.max(2,3*localZoom);
    const blocks = stationPlatformBlocks(item);
    const style = trackStyle(item);
    ctx.save();
    ctx.globalAlpha = opacity;
    if (spacing >= 1.3 && item.platformSlots?.length) {
      const rails = paths.filter(points => backingWeight > margin || pathVisible(points));
      const railPath = trackPath(rails);
      ctx.save();
      // Keep the station backing from covering the rails on the other side of a join.
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'round';
      if (rails.length) strokeRail(ctx,railPath,style,true);
      ctx.fillStyle = platformColor;
      for (const block of blocks) {
        if (pathVisible(block)) ctx.fill(trackPath([block]));
      }
      if (rails.length) strokeRail(ctx,railPath,style,false,Math.min(trackWeight,spacing*.65));
      ctx.restore();
    } else {
      const rails = paths.filter(points => weight > margin || pathVisible(points));
      ctx.save();
      const railColor = item.power == null ? color : style.color;
      if (style.elevation === 'tunnel') {
        const railPath = trackPath(rails);
        strokeRail(ctx,railPath,style,true);
        strokeTunnelRail(ctx,railPath,railColor,weight);
      } else {
        ctx.setLineDash(draft ? [7,5] : []);
        if (style.elevation === 'elevated' && rails.length) strokeElevatedEdges(ctx,trackPath(rails),weight);
        for (const points of rails) line(points,railColor,weight);
      }
      ctx.restore();
      // Preserve a legible platform footprint when individual tracks are below pixel scale.
      for (const block of blocks) {
        if (!pathVisible(block)) continue;
        line(platformCenterline(block),platformColor,3);
      }
    }
    const group = groups.get(item.id);
    const point = stationCenter(item);
    if (mark(point,3,color) && layers.stationNames !== false) {
      const name = group?.name ?? item.name;
      if (name) stationLabels.push({...project(point),name,group,stationId:item.id,opacity});
    }
    ctx.restore();
  }
  for (const item of inactiveDrafts) if (item.kind === 'station') stationFootprint(item,true,inactiveDraftOpacity);
  for (const item of world.stations) stationFootprint(item,false);
  for (const item of pending) if (item.kind === 'station') stationFootprint(item,true);
  stationLabels.sort((a,b) => b.opacity-a.opacity);
  if (!interacting && localZoom >= .24 && mapLayerEnabled(layers,'trackLabels')) {
    const visible = [...tracks,...world.stations.filter(() => layers.stationFootprints !== false),
      ...pending.filter(item => item.kind === 'station')].filter(item => pathVisible(item.points));
    const joints = new Map();
    const occupied = new Set();
    function railLabel(point,tangentStart,tangentEnd,text,joint = false) {
      const {x,y} = project(point);
      if (x < 12 || y < 16 || x > width-12 || y > height-8) return;
      const slot = `${Math.floor(x/74)},${Math.floor(y/27)}`;
      if (occupied.has(slot)) return;
      occupied.add(slot);
      if (joint) {
        ctx.beginPath();
        ctx.arc(x,y,3,0,Math.PI*2);
        ctx.fillStyle = '#e9f3f0';
        ctx.fill();
      }
      const start = project(tangentStart), end = project(tangentEnd);
      let angle = Math.atan2(end.y-start.y,end.x-start.x);
      if (angle > Math.PI/2) angle -= Math.PI;
      if (angle < -Math.PI/2) angle += Math.PI;
      const half = ctx.measureText(text).width/2+3;
      const labelX = x+7*Math.sin(angle), labelY = y-7*Math.cos(angle);
      const extentX = Math.abs(Math.cos(angle))*half+Math.abs(Math.sin(angle))*10;
      const extentY = Math.abs(Math.sin(angle))*half+Math.abs(Math.cos(angle))*10;
      occupiedLabels.push({left:labelX-extentX,right:labelX+extentX,top:labelY-extentY,bottom:labelY+extentY});
      ctx.save();
      ctx.translate(x,y);
      ctx.rotate(angle);
      ctx.strokeText(text,0,-7);
      ctx.fillStyle = '#e9f3f0';
      ctx.fillText(text,0,-7);
      ctx.restore();
    }
    ctx.save();
    ctx.font = '8px system-ui';
    ctx.textAlign = 'center';
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#031926';
    for (const item of visible) {
      const power = normalizedPower(item.power);
      const sloped = elevationAt(item) !== elevationAt(item,1);
      for (const path of spacing < 1.3 ? [item.points] : parallelTrackPaths(item)) {
        for (const [point,neighbor,fraction] of [[path[0],path[1],0],[path.at(-1),path.at(-2),1]]) {
          const elevation = sloped ? elevationType(elevationAt(item,fraction)) : item.elevation ?? 'surface';
          const key = `${item.track}/${item.trackType ?? 'standard'}/${endpoint(point)}`;
          const other = joints.get(key);
          if (!other) joints.set(key,{power,elevation});
          else {
            const labels = [];
            if (other.elevation !== elevation) labels.push(`${elevationNames[other.elevation]} ↔ ${elevationNames[elevation]}`);
            if (other.power !== power && railPowerStyles[other.power] && railPowerStyles[power]) {
              labels.push(`${railPowerStyles[other.power].label} ↔ ${railPowerStyles[power].label}`);
            }
            if (labels.length) railLabel(point,point,neighbor,labels.join(' · '),true);
          }
        }
      }
    }
    for (const item of visible) {
      const labels = [];
      if (item.elevation && item.elevation !== 'surface') labels.push(elevationNames[item.elevation]);
      const power = railPowerStyles[normalizedPower(item.power)];
      if (power) labels.push(power.label);
      if (labels.length) {
        const {before,after} = stationPathHalves(item.points);
        railLabel(after[0],before.at(-2) ?? after[0],after[1] ?? after[0],labels.join(' · '));
      }
    }
    ctx.restore();
  }
  if (options.anchor) mark(options.anchor,6,'#f3cd7c');
  if (options.laneConnections?.length) {
    ctx.save();
    ctx.globalAlpha = .5;
    for (const {item,atStart,laneMap} of options.laneConnections) {
      const adjusted = item.id ? tracks.find(track => track.id === item.id) : null;
      const paths = parallelTrackPaths(adjusted ?? item);
      for (const lane of new Set(laneMap)) {
        if (lane == null) continue;
        mark(atStart ? paths[lane][0] : paths[lane].at(-1),5,'#f3cd7c');
      }
    }
    ctx.restore();
  }
  for (const { route, plan } of options.routes ?? []) {
    if (layers.routes === false && layers.arrows === false) break;
    for (const leg of plan.legs) {
      for (const segment of leg.segments) {
        if (!pathVisible(segment.points)) continue;
        if (layers.routes !== false) line(segment.points,route.color,3);
        if (layers.arrows !== false && segment.length * camera.zoom > 65) {
          const i = Math.ceil((segment.points.length-1)/2);
          const a = project(segment.points[i-1]);
          const b = project(segment.points[i]);
          const bearing = Math.atan2(b.y-a.y,b.x-a.x);
          const x = (a.x+b.x)/2;
          const y = (a.y+b.y)/2;
          ctx.beginPath();
          ctx.moveTo(x-8*Math.cos(bearing-.6),y-8*Math.sin(bearing-.6));
          ctx.lineTo(x,y);
          ctx.lineTo(x-8*Math.cos(bearing+.6),y-8*Math.sin(bearing+.6));
          ctx.strokeStyle = route.color;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }
    }
    if (layers.routes !== false && route.letter && plan.legs.length) {
      const leg = plan.legs[Math.floor(plan.legs.length / 2)];
      const segment = leg.segments.reduce((longest, current) => current.length > longest.length ? current : longest);
      const i = Math.max(1, Math.floor(segment.points.length / 2));
      const a = project(segment.points[i - 1]);
      const b = project(segment.points[i]);
      const x = (a.x + b.x) / 2;
      const y = (a.y + b.y) / 2;
      drawRouteSymbol(ctx,route,x,y,{width,height});
      const extent = routeSymbolRadius(route)*(route.shape === 'Diamond' ? Math.SQRT2 : 1)+3;
      ctx.save();
      ctx.font = 'bold 11px system-ui';
      const half = Math.max(extent,ctx.measureText(route.letter).width/2+3);
      ctx.restore();
      occupiedLabels.push({left:x-half,right:x+half,top:y-extent,bottom:y+extent});
    }
  }
  if (!interacting && stationLabels.length) {
    const routesByStation = new Map();
    for (const route of world.routes ?? []) {
      const stops = new Set(route.stops);
      for (const service of [...Object.values(route.services ?? {}),...Object.values(route.demandServices ?? {})]) {
        for (const id of service?.stops ?? []) stops.add(id);
      }
      for (const id of stops) {
        const key = groups.get(id) ?? id;
        if (!routesByStation.has(key)) routesByStation.set(key,[]);
        const routes = routesByStation.get(key);
        if (routes.at(-1) !== route) routes.push(route);
      }
    }
    drawStationLabels(ctx,stationLabels,routesByStation,occupiedLabels,width,height);
  }
  if (options.cacheStaticScene) {
    const staticCanvas = cachedScene?.canvas ?? new OffscreenCanvas(pixelsWide,pixelsHigh);
    if (staticCanvas.width !== pixelsWide) staticCanvas.width = pixelsWide;
    if (staticCanvas.height !== pixelsHigh) staticCanvas.height = pixelsHigh;
    const staticContext = staticCanvas.getContext('2d');
    staticContext.setTransform(1,0,0,1,0,0);
    staticContext.clearRect(0,0,pixelsWide,pixelsHigh);
    staticContext.drawImage(canvas,0,0);
    staticScenes.set(canvas,{canvas:staticCanvas,signature:staticSignature});
  }
  if (mapLayerEnabled(layers,'trains')) drawMovingTrains(ctx,project,width,height,options.trains);
  return projection;
}

function drawMovingTrains(ctx,project,width,height,trains = []) {
  const {mark} = drawingTools(ctx,project,width,height);
  for (const {point,color} of trains ?? []) {
    mark(point,8,'#031926');
    mark(point,6,'#edf4f8');
    mark(point,4,color);
  }
}
