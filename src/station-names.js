import {distance, mercator, offsetPoint} from './geometry.js';
import {geographyLayers} from './geography-layers.js';
import places from './basemap/geo-places-index.js';

const {bundle,tileZoom} = geographyLayers.places;
const worldEdge = mercator({lat:0,lon:180}).x;
const tileWidth = 2*worldEdge/2**tileZoom;
const placeRadius = 25000;
const neighborhoodRadius = 4000;

function nearbyTileIds(point) {
  if (Math.abs(point.lat) > 85) return [];
  const north = offsetPoint(point,-placeRadius,placeRadius);
  const south = offsetPoint(point,placeRadius,-placeRadius);
  const upper = mercator(north);
  const lower = mercator(south);
  const ids = [];
  for (let y = Math.floor((worldEdge-upper.y)/tileWidth); y <= Math.floor((worldEdge-lower.y)/tileWidth); y++) {
    for (let x = Math.floor((worldEdge+upper.x)/tileWidth); x <= Math.floor((worldEdge+lower.x)/tileWidth); x++) {
      const id = `${x},${y}`;
      if (places.index[id]) ids.push(id);
    }
  }
  return ids;
}

export async function stationAreaName(point,readTile) {
  const tiles = await Promise.allSettled(nearbyTileIds(point).map(async id => {
    const bytes = await readTile(bundle,id);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return (await new Response(stream).json()).labels ?? [];
  }));
  let closest;
  let bestScore = Infinity;
  for (const tile of tiles) {
    if (tile.status !== 'fulfilled') continue;
    for (const [name,lon,lat,,type] of tile.value) {
      const separation = distance(point,{lat,lon});
      const neighborhood = type === 'neighborhood';
      if (!name || separation > (neighborhood ? neighborhoodRadius : placeRadius)) continue;
      // Prefer a neighborhood over a similarly close town or city.
      const score = neighborhood ? separation : separation+1500;
      if (score >= bestScore) continue;
      bestScore = score;
      closest = name;
    }
  }
  return closest ?? `${Math.abs(point.lat).toFixed(3)}°${point.lat < 0 ? 'S' : 'N'} ${Math.abs(point.lon).toFixed(3)}°${point.lon < 0 ? 'W' : 'E'}`;
}
