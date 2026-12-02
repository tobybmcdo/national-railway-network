import {distance, mercator, offsetPoint} from './geometry.js';
import {geographyLayers} from './geography-layers.js';
import {collegeCityMaps, largeCityMaps} from './city-map-locations.js';
import places from './basemap/geo-places-index.js';
import localStreets from './basemap/street-names-15-index.js';
import regionalStreets from './basemap/street-names-12-index.js';

const {bundle,tileZoom} = geographyLayers.places;
const worldEdge = mercator({lat:0,lon:180}).x;
const placeRadius = 500;
const streetRadius = 35;
const genericArea = /^(?:downtown|city cent(?:er|re)|central business district)(?:\s|$)/i;
export const unnamedStation = 'Station';
export const legacyCoordinateName = /^\d{1,2}\.\d{3}°[NS] \d{1,3}\.\d{3}°[EW](?: \d+)?$/;

function nearbyTiles(point,radius,zoom,index) {
  if (Math.abs(point.lat) > 85) return [];
  const tileWidth = 2*worldEdge/2**zoom;
  const north = offsetPoint(point,-radius,radius);
  const south = offsetPoint(point,radius,-radius);
  const upper = mercator(north);
  const lower = mercator(south);
  const ids = [];
  for (let y = Math.floor((worldEdge-upper.y)/tileWidth); y <= Math.floor((worldEdge-lower.y)/tileWidth); y++) {
    for (let x = Math.floor((worldEdge+upper.x)/tileWidth); x <= Math.floor((worldEdge+lower.x)/tileWidth); x++) {
      const id = `${x},${y}`;
      if (index[id]) ids.push({id,x,y,tileWidth});
    }
  }
  return ids;
}

async function nearbyData(point,radius,zoom,index,bundle,readTile) {
  const tiles = await Promise.allSettled(nearbyTiles(point,radius,zoom,index).map(async tile => {
    const bytes = await readTile(bundle,tile.id);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return {...tile,data:await new Response(stream).json()};
  }));
  return tiles.flatMap(tile => tile.status === 'fulfilled' ? [tile.value] : []);
}

function nearbyStreet(point,tiles) {
  const projected = mercator(point);
  const metersPerProjectedMeter = Math.cos(point.lat*Math.PI/180);
  let closest;
  let bestDistance = streetRadius;
  for (const {x,y,tileWidth,data} of tiles) {
    const unitsPerMeter = 4096/tileWidth;
    const px = ((projected.x+worldEdge)/tileWidth-x)*4096;
    const py = ((worldEdge-projected.y)/tileWidth-y)*4096;
    for (const [name,...line] of data.namedStreets ?? []) {
      for (let i = 2; i < line.length; i += 2) {
        const dx = line[i]-line[i-2];
        const dy = line[i+1]-line[i-1];
        const fromX = px-line[i-2];
        const fromY = py-line[i-1];
        const lengthSquared = dx*dx+dy*dy;
        const fraction = lengthSquared ? Math.max(0,Math.min(1,(fromX*dx+fromY*dy)/lengthSquared)) : 0;
        const separation = Math.hypot(fromX-dx*fraction,fromY-dy*fraction)*metersPerProjectedMeter/unitsPerMeter;
        if (separation >= bestDistance) continue;
        bestDistance = separation;
        closest = name;
      }
    }
  }
  return closest;
}

export async function stationAreaName(point,readTile,cityMaps) {
  let nearbyLocations;
  for (const [zoom,index,reach,suffix] of [
    [15,localStreets.index,12000,''],[12,regionalStreets.index,150000,'-regional'],
  ]) {
    const street = nearbyStreet(point,await nearbyData(point,streetRadius,zoom,index,`street-names-${zoom}`,readTile));
    if (street) return street;
    if (!cityMaps) continue;
    nearbyLocations ??= await cityMaps.listCityMaps().then(keys => {
      const installed = new Set(keys);
      return [...largeCityMaps,...collegeCityMaps].filter(city => installed.has(city.key))
        .map(city => ({key:city.key,distance:distance(point,city)}));
    });
    const extra = await Promise.allSettled(nearbyLocations.filter(city => city.distance < reach).map(async ({key}) => {
      const bundle = `${key}${suffix}`;
      const {index} = await cityMaps.readCityIndex(bundle);
      return nearbyData(point,streetRadius,zoom,index,bundle,readTile);
    }));
    const extraStreet = nearbyStreet(point,extra.flatMap(result => result.status === 'fulfilled' ? result.value : []));
    if (extraStreet) return extraStreet;
  }
  const tiles = await nearbyData(point,placeRadius,tileZoom,places.index,bundle,readTile);
  let closest;
  let bestScore = Infinity;
  for (const {data} of tiles) {
    for (const [name,lon,lat,population,type] of data.labels ?? []) {
      if (!name || genericArea.test(name) || (type === 'place' && population >= 35000)) continue;
      const separation = distance(point,{lat,lon});
      if (separation > placeRadius || separation >= bestScore) continue;
      bestScore = separation;
      closest = name;
    }
  }
  return closest ?? unnamedStation;
}
