import { mercator } from './geometry.js';
import { cities } from './railway.js';
import { collegeCityMaps, largeCityMaps } from './city-map-locations.js';
import nationalData from './basemap/national-data.js';
import publicLandData from './basemap/public-land-data.js';
import airportData from './basemap/airport-data.js';
import { corridorTiles, corridorTileSize } from './terrain-corridors.js';
import { geographyLayers, mapLayerEnabled } from './geography-layers.js';
import { decodeMapTile } from './map-tile-decoder.js';
import { boundariesForZoom, strokeBoundaryGroups } from './map-boundaries.js';
import majorPlacesIndex from './basemap/geo-major-places-index.js';
import placesIndex from './basemap/geo-places-index.js';
import countiesIndex from './basemap/geo-counties-index.js';
import zipsIndex from './basemap/geo-zips-index.js';
import { endRendererTimer, startRendererTimer } from './performance-profile.js';

export const landUseStyles = {
  schools:{label:'Schools, colleges and universities',color:'#514235'},
  commercial:{label:'Shopping and commercial areas',color:'#49405e'},
  hospitals:{label:'Hospitals',color:'#3b3647'},
  airports:{label:'Airports',color:'#465d6d'},
  nationalForests:{label:'National forests',color:'#1d4140'},
  nationalParks:{label:'National parks',color:'#24504a'},
};

const terrainRadius = 18000;
const cityTerrainEdgeFade = .15;
const tileExtent = 4096;
const tilePadding = 128;
const maxTileReads = 6;
const streamZoom = .05;
const circumference = mercator({lat:0,lon:180}).x*2;
const detailTileWidth = circumference/2**15;
const regionalTileWidth = circumference/2**12;
const regions = cities.map(city => ({
  key:city.name.split(',')[0].toLowerCase().replaceAll(' ','-'),
  center:mercator(city),
}));
let cityMapsRequested = false;
const geographyIndexes = {majorPlaces:majorPlacesIndex,places:placesIndex,counties:countiesIndex,zips:zipsIndex};
let wantedTiles = new Map();
const decodedTiles = new Map();
const pendingTiles = new Set();
let refreshFrame = 0;
const refreshCallbacks = new Set();
export let basemapRevision = 0;
const cityTerrain = regions
  .map(({key,center}) => ({key,...center}))
  .filter(city => !corridorTiles.some(tile =>
    Math.abs(tile.x-city.x) <= corridorTileSize/2 && Math.abs(tile.y-city.y) <= corridorTileSize/2));

function loadCityMaps(repaint) {
  if (cityMapsRequested || !window.railwayMap?.listCityMaps) return;
  cityMapsRequested = true;
  window.railwayMap.listCityMaps().then(keys => {
    const available = new Set(keys);
    for (const city of [...largeCityMaps,...collegeCityMaps]) {
      if (!available.has(city.key)) continue;
      const center = mercator(city);
      regions.push({key:city.key,center,external:true});
      cityTerrain.push({key:city.key,...center,external:true});
    }
    refreshMap(repaint);
  }).catch(error => console.error('Could not list installed city maps',error));
}

function releaseTerrain(tile) {
  if (!tile.image) return;
  tile.image.onload = null;
  delete tile.image;
  delete tile.featheredImage;
}

function featherTerrain(image) {
  const {naturalWidth:width,naturalHeight:height} = image;
  const canvas = new OffscreenCanvas(width,height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image,0,0);
  ctx.globalCompositeOperation = 'destination-in';
  for (const [x,y] of [[width,0],[0,height]]) {
    const gradient = ctx.createLinearGradient(0,0,x,y);
    gradient.addColorStop(0,'transparent');
    gradient.addColorStop(cityTerrainEdgeFade,'black');
    gradient.addColorStop(1-cityTerrainEdgeFade,'black');
    gradient.addColorStop(1,'transparent');
    ctx.fillStyle = gradient;
    ctx.fillRect(0,0,width,height);
  }
  return canvas;
}

function drawTerrain(ctx,tiles,tileSize,origin,zoom,width,height,repaint,enabled,featherEdges = false) {
  const size = tileSize*zoom;
  ctx.save();
  ctx.globalAlpha = .30;
  ctx.globalCompositeOperation = 'soft-light';
  for (const tile of tiles) {
    const left = width/2+(tile.x-origin.x)*zoom-size/2;
    const top = height/2+(origin.y-tile.y)*zoom-size/2;
    if (left+size <= 0 || left >= width || top+size <= 0 || top >= height) {
      releaseTerrain(tile);
      continue;
    }
    if (!enabled) continue;
    if (!tile.image) {
      tile.image = new Image();
      tile.image.onload = () => refreshMap(repaint);
      if (tile.external) {
        const image = tile.image;
        window.railwayMap.readCityTerrain(tile.key).then(source => {
          if (tile.image === image) image.src = source;
        }).catch(error => console.error('Could not load terrain for ' + tile.key,error));
      } else {
        tile.image.src = new URL(`./basemap/${tile.key}-terrain.png`,import.meta.url).href;
      }
    }
    if (tile.image.naturalWidth) {
      if (featherEdges) tile.featheredImage ??= featherTerrain(tile.image);
      ctx.drawImage(tile.featheredImage ?? tile.image,left,top,size,size);
    }
  }
  ctx.restore();
}

function makePaths(data, project) {
  return Object.fromEntries(Object.entries(data).map(([layer,features]) => {
    const path = new Path2D();
    for (const coordinates of features) {
      for (let index = 0; index < coordinates.length; index += 2) {
        const x = coordinates[index];
        const y = coordinates[index+1];
        if (project) {
          const point = project({lon:x,lat:y});
          if (index === 0) path.moveTo(point.x,-point.y);
          else path.lineTo(point.x,-point.y);
          continue;
        }
        if (index === 0) path.moveTo(x,y);
        else path.lineTo(x,y);
      }
    }
    return [layer,path];
  }));
}

function simplifyRoads(roads) {
  return roads.map(road => {
    if (road.length <= 4) return road;
    const simplified = road.slice(0,2);
    let [x,y] = simplified;
    for (let i = 2; i < road.length-2; i += 2) {
      const dx = road[i]-x;
      const dy = road[i+1]-y;
      // Twelve tile units are under one pixel at the regional zoom cutoff.
      if (dx*dx+dy*dy < 144) continue;
      x = road[i];
      y = road[i+1];
      simplified.push(x,y);
    }
    simplified.push(road.at(-2),road.at(-1));
    return simplified;
  });
}

const buildingFootprintZoom = .12;

const {lakes,greatLakes,rivers} = makePaths(nationalData,mercator);
const publicLandPaths = makePaths(publicLandData,mercator);
const airportTiles = Object.entries(airportData).map(([id,rings]) => {
  const [x,y] = id.split(',').map(Number);
  return {x,y,paths:makePaths({airports:rings})};
});

function drawAirports(ctx,origin,zoom,width,height) {
  const size = regionalTileWidth*zoom;
  const mapLeft = width/2-(circumference/2+origin.x)*zoom;
  const mapTop = height/2-(circumference/2-origin.y)*zoom;
  for (const {x,y,paths} of airportTiles) {
    const left = mapLeft+x*size;
    const top = mapTop+y*size;
    if (left+size <= 0 || left >= width || top+size <= 0 || top >= height) continue;
    ctx.save();
    ctx.beginPath();
    ctx.rect(left,top,size,size);
    ctx.clip();
    ctx.translate(left,top);
    ctx.scale(size/tileExtent,size/tileExtent);
    drawLandUse(ctx,paths);
    ctx.restore();
  }
}

function drawLandUse(ctx,paths) {
  for (const [layer,path] of Object.entries(paths)) {
    const style = landUseStyles[layer];
    if (style) {
      ctx.fillStyle = style.color;
      ctx.fill(path);
    }
  }
}

export function drawNationalMap(ctx,camera,width,height,layers,repaint) {
  const {zoom} = camera;
  const {x,y} = mercator(camera.center);
  const boundaries = boundariesForZoom(zoom,() => refreshMap(repaint));
  const {land} = boundaries;
  ctx.save();
  ctx.translate(width/2-x*zoom,height/2+y*zoom);
  ctx.scale(zoom,zoom);
  if (layers.water !== false && zoom < .008) {
    ctx.fillStyle = '#123d54';
    ctx.fill(greatLakes,'evenodd');
  }
  ctx.fillStyle = '#102d3d';
  ctx.fill(land,'evenodd');
  ctx.clip(land,'evenodd');
  if (layers.landUse !== false) drawLandUse(ctx,publicLandPaths);
  if (layers.water !== false && zoom < .008) {
    ctx.fillStyle = '#123d54';
    ctx.strokeStyle = '#34718b';
    ctx.lineWidth = .85/zoom;
    ctx.stroke(rivers);
    ctx.fill(lakes,'evenodd');
  }
  ctx.restore();
  return boundaries;
}

export function drawNationalBorders(ctx,camera,width,height,layers,boundaries,segments) {
  const {zoom} = camera;
  const {x,y} = mercator(camera.center);
  const showCounties = mapLayerEnabled(layers,'counties');
  const closeZoom = zoom >= .009;
  const countyColor = closeZoom ? '#8ea5b7' : '#718299';
  const countyWeight = closeZoom ? 2.1 : 1.25;
  const countyDash = closeZoom ? [1,4] : [];
  const strokeGroups = (groups,color,weight,dash = []) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.setLineDash(dash);
    strokeBoundaryGroups(ctx,groups,x,-y,width,height,zoom,segments);
  };
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (showCounties) {
    strokeGroups(boundaries.counties,countyColor,countyWeight,countyDash);
  }
  if (layers.states !== false) {
    strokeGroups(boundaries.states,closeZoom ? '#7894a8' : '#93b7cc',1.9);
  } else if (showCounties) {
    strokeGroups(boundaries.states,countyColor,countyWeight,countyDash);
  }
  ctx.setLineDash([]);
  ctx.save();
  ctx.translate(width/2-x*zoom,height/2+y*zoom);
  ctx.scale(zoom,zoom);
  ctx.strokeStyle = '#48687a';
  ctx.lineWidth = 1.4/zoom;
  ctx.stroke(boundaries.land);
  ctx.restore();
  if (segments && boundaries.coast) strokeBoundaryGroups(null,boundaries.coast,x,-y,width,height,zoom,segments);
  strokeGroups(boundaries.countries,closeZoom ? '#8b9aa8' : '#48687a',closeZoom ? 1.05 : 1.4);
  ctx.restore();
}

function refreshMap(repaint) {
  if (repaint) refreshCallbacks.add(repaint);
  if (refreshFrame) return;
  refreshFrame = requestAnimationFrame(() => {
    refreshFrame = 0;
    basemapRevision++;
    const callbacks = [...refreshCallbacks];
    refreshCallbacks.clear();
    for (const callback of callbacks) callback();
  });
}

function readVisibleTiles(repaint) {
  const available = [...wantedTiles.values()]
    .filter(tile => !decodedTiles.has(tile.key) && !pendingTiles.has(tile.key))
    .sort((a,b) => Number(b.visible)-Number(a.visible) || a.distance-b.distance);
  for (const tile of available.slice(0,Math.max(0,maxTileReads-pendingTiles.size))) {
    pendingTiles.add(tile.key);
    const profileStarted = startRendererTimer();
    window.railwayMap.readTile(tile.bundle,tile.id).then(async bytes => {
      if (!wantedTiles.has(tile.key)) return;
      const {labels,paths} = await decodeMapTile(bytes);
      if (wantedTiles.has(tile.key)) decodedTiles.set(tile.key,{paths,drawPaths:{},labels});
    }).catch(error => {
      if (wantedTiles.has(tile.key)) decodedTiles.set(tile.key,null);
      console.error('Could not load offline map tile ' + tile.key,error);
    }).finally(() => {
      endRendererTimer('tile_read_and_decode',profileStarted);
      pendingTiles.delete(tile.key);
      if (wantedTiles.size) {
        readVisibleTiles(repaint);
        refreshMap(repaint);
      }
    });
  }
}

export function clearMapTiles() {
  wantedTiles.clear();
  decodedTiles.clear();
  if (refreshFrame) cancelAnimationFrame(refreshFrame);
  refreshFrame = 0;
  refreshCallbacks.clear();
  for (const tile of [...corridorTiles,...cityTerrain]) releaseTerrain(tile);
}

function bundleIndex(region,kind,repaint) {
  if (!region[kind]) {
    const bundle = kind === 'detail' ? region.key : `${region.key}-regional`;
    region[kind] = {bundle};
    loadIndex(region[kind],repaint,region.external);
  }
  return region[kind];
}

function loadIndex(entry,repaint,external = false) {
  const index = external ? window.railwayMap.readCityIndex(entry.bundle)
    : import(`./basemap/${entry.bundle}-index.js`).then(module => module.default);
  index.then(data => {
    Object.assign(entry,data);
    refreshMap(repaint);
  }).catch(error => console.error('Could not load offline map index ' + entry.bundle,error));
}

export function drawBasemap(ctx, camera, width, height, layers, repaint, borderSegments) {
  loadCityMaps(repaint);
  const { zoom } = camera;
  const showBuildings = layers.buildings !== false && zoom >= buildingFootprintZoom;
  const showLandUse = layers.landUse !== false;
  if (zoom < geographyLayers.majorPlaces.minZoom) {
    clearMapTiles();
    return [];
  }
  const origin = mercator(camera.center);
  if (zoom >= .001) drawTerrain(ctx,corridorTiles,corridorTileSize,origin,zoom,width,height,repaint,layers.terrain !== false);
  else corridorTiles.forEach(releaseTerrain);
  if (zoom >= .008) drawTerrain(ctx,cityTerrain,terrainRadius*2,origin,zoom,width,height,repaint,layers.terrain !== false,true);
  else cityTerrain.forEach(releaseTerrain);
  if (zoom >= .008 && showLandUse) drawAirports(ctx,origin,zoom,width,height);
  const nextTiles = new Map();
  const requestedCityTiles = new Set();
  const regionalTiles = [];
  const detailTiles = [];
  if (zoom >= .008) for (const region of regions) {
    const x = width/2 + (region.center.x-origin.x)*zoom;
    const y = height/2 + (origin.y-region.center.y)*zoom;
    const reach = 100000*zoom+tilePadding;
    if (x+reach < 0 || x-reach > width || y+reach < 0 || y-reach > height) continue;
    if (!showBuildings && !showLandUse && [layers.roads,layers.green,layers.water].every(layer => layer === false)) continue;
    const detailReach = 10000*zoom+tilePadding;
    const useDetail = zoom >= .032 && Math.abs(x-width/2) <= width/2+detailReach && Math.abs(y-height/2) <= height/2+detailReach;
    const detail = useDetail ? visibleTiles(bundleIndex(region,'detail',repaint),detailTileWidth,true) : null;
    const regional = detail?.coversViewport ? [] : visibleTiles(bundleIndex(region,'regional',repaint),regionalTileWidth,true).ready;
    regionalTiles.push(...regional);
    if (detail) detailTiles.push(...detail.ready);
  }
  ctx.save();
  if (detailTiles.length && regionalTiles.length) {
    ctx.beginPath();
    ctx.rect(0,0,width,height);
    for (const {left,top,size} of detailTiles) ctx.rect(left,top,size,size);
    ctx.clip('evenodd');
  }
  drawTiles(regionalTiles,false);
  ctx.restore();
  drawTiles(detailTiles,showBuildings);
  const labels = [];
  for (const [layer,{bundle,tileZoom,minZoom,maxZoom = Infinity,control = layer}] of Object.entries(geographyLayers)) {
    if (zoom < minZoom || zoom >= maxZoom || !mapLayerEnabled(layers,control)) continue;
    const {ready} = visibleTiles({bundle,...geographyIndexes[layer]},circumference/2**tileZoom);
    for (const entry of ready) {
      for (const label of entry.tile.labels) labels.push(label);
      if (layer === 'zips') drawZipBoundary(entry);
    }
  }
  for (const key of decodedTiles.keys()) {
    if (!nextTiles.has(key)) decodedTiles.delete(key);
  }
  wantedTiles = nextTiles;
  readVisibleTiles(repaint);
  return labels;

  function drawZipBoundary({tile,left,top,size}) {
    if (!tile.drawPaths.boundaries) {
      tile.drawPaths = makePaths(tile.paths);
    }
    if (borderSegments) {
      const scale = size/tileExtent;
      for (const points of tile.paths.boundaries ?? []) {
        for (let i = 2; i < points.length; i += 2) {
          borderSegments.push([left+points[i-2]*scale,top+points[i-1]*scale,left+points[i]*scale,top+points[i+1]*scale]);
        }
      }
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(left,top,size,size);
    ctx.clip();
    ctx.translate(left,top);
    ctx.scale(size/tileExtent,size/tileExtent);
    ctx.strokeStyle = '#8b7967';
    ctx.lineWidth = .85*tileExtent/size;
    ctx.stroke(tile.drawPaths.boundaries);
    ctx.restore();
  }

  function visibleTiles({bundle,bounds,index},tileWidth,cityTile = false) {
    if (!bounds) return {ready:[],coversViewport:false};
    const [minX,minY,maxX,maxY] = bounds;
    const size = tileWidth*zoom;
    const mapLeft = width/2-(circumference/2+origin.x)*zoom;
    const mapTop = height/2-(circumference/2-origin.y)*zoom;
    const firstX = Math.max(minX,Math.floor((-tilePadding-mapLeft)/size));
    const firstY = Math.max(minY,Math.floor((-tilePadding-mapTop)/size));
    const lastX = Math.min(maxX,Math.floor((width+tilePadding-mapLeft)/size));
    const lastY = Math.min(maxY,Math.floor((height+tilePadding-mapTop)/size));
    const ready = [];
    let coversViewport = mapLeft+minX*size <= -tilePadding && mapTop+minY*size <= -tilePadding
      && mapLeft+(maxX+1)*size >= width+tilePadding && mapTop+(maxY+1)*size >= height+tilePadding;
    for (let y = firstY; y <= lastY; y++) {
      for (let x = firstX; x <= lastX; x++) {
        const id = `${x},${y}`;
        if (!index[id]) {
          coversViewport = false;
          continue;
        }
        if (cityTile) {
          const location = `${tileWidth}/${id}`;
          if (requestedCityTiles.has(location)) continue;
          requestedCityTiles.add(location);
        }
        const key = `${bundle}/${id}`;
        const left = mapLeft+x*size;
        const top = mapTop+y*size;
        const visible = left+size > 0 && left < width && top+size > 0 && top < height;
        const distance = Math.hypot(
          Math.max(0,left-width/2,width/2-left-size),
          Math.max(0,top-height/2,height/2-top-size),
        );
        nextTiles.set(key,{key,bundle,id,visible,distance});
        const tile = decodedTiles.get(key);
        if (tile && visible) ready.push({tile,left,top,size});
      }
    }
    return {ready,coversViewport};
  }

  function drawTiles(tiles,showFootprints) {
    const showStreams = layers.water !== false && zoom >= streamZoom;
    const showRoadDetail = zoom >= .032;
    const showRoads = layers.roads !== false;
    const enabled = {
      green:layers.green !== false,water:layers.water !== false,streams:showStreams,
      buildings:showFootprints,roads:showRoads && showRoadDetail,
      mainRoads:showRoads && showRoadDetail,roadLinks:showRoads,accessRoads:showRoads && showRoadDetail,
    };
    for (const {tile,left,top,size} of tiles) {
      if (!showRoadDetail && showRoads && !tile.drawPaths.regionalRoads && tile.paths.mainRoads) {
        Object.assign(tile.drawPaths,makePaths({regionalRoads:simplifyRoads(tile.paths.mainRoads)}));
      }
      for (const [layer,paths] of Object.entries(tile.paths)) {
        if (tile.drawPaths[layer]) continue;
        if (!(enabled[layer] ?? (showLandUse && Object.hasOwn(landUseStyles,layer)))) continue;
        Object.assign(tile.drawPaths,makePaths({[layer]:paths}));
        if (layer !== 'mainRoads') delete tile.paths[layer];
      }
      if (tile.drawPaths.mainRoads && tile.drawPaths.regionalRoads) delete tile.paths.mainRoads;
      const { green,water,streams,roads,mainRoads,regionalRoads,roadLinks,accessRoads,buildings } = tile.drawPaths;
      ctx.save();
      ctx.beginPath();
      ctx.rect(left,top,size,size);
      ctx.clip();
      ctx.translate(left,top);
      ctx.scale(size/tileExtent,size/tileExtent);
      if (layers.green !== false) {
        ctx.fillStyle = '#215347';
        ctx.fill(green);
      }
      if (showLandUse) drawLandUse(ctx,tile.drawPaths);
      if (layers.water !== false) {
        if (showStreams) {
          ctx.strokeStyle = '#34718b';
          ctx.lineWidth = tileExtent/size;
          ctx.stroke(streams);
        }
        ctx.fillStyle = '#144763';
        ctx.fill(water);
      }
      if (showFootprints && buildings) {
        ctx.fillStyle = '#718394';
        ctx.fill(buildings);
      }
      if (showRoads) {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (showRoadDetail) {
          strokeRoad(accessRoads,'#354b59',Math.max(.7,4*zoom));
          strokeRoad(roads,'#3c5363',Math.max(.85,8*zoom));
        }
        strokeRoad(roadLinks,'#485f70',Math.max(.85,8*zoom));
        // Let nearby carriageways blend as their projected widths grow.
        strokeRoad(showRoadDetail ? mainRoads : regionalRoads,'#485f70',Math.max(1.15,24*zoom));
      }
      ctx.restore();

      function strokeRoad(path,color,pixels) {
        if (!path) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = pixels*tileExtent/size;
        ctx.stroke(path);
      }
    }
  }
}
