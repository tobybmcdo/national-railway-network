import { access, open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cities } from './railway.js';
import { collegeCityMaps, largeCityMaps } from './city-map-locations.js';
import { geographyLayers } from './geography-layers.js';

const bundles = new Set(cities.flatMap(city => {
  const key = city.name.split(',')[0].toLowerCase().replaceAll(' ','-');
  return [key,`${key}-regional`];
}));
for (const {bundle} of Object.values(geographyLayers)) bundles.add(bundle);
for (const zoom of [12,15]) bundles.add(`street-names-${zoom}`);
const indexes = new Map();

export function createMapTileStore(addOnDirectory,bundledDirectory = fileURLToPath(new URL('./basemap/',import.meta.url))) {
  const locations = [...largeCityMaps.filter(city => !city.existing),...collegeCityMaps];
  const installedBundles = new Map();
  const installedTerrain = new Map();
  const cityIndexes = new Map();
  let installed;

  function listCityMaps() {
    installed ??= Promise.all(locations.map(async ({key,addOn}) => {
      if (addOn && !addOnDirectory) return null;
      const directory = addOn ? addOnDirectory : bundledDirectory;
      const detail = join(directory,key);
      const regional = join(directory,`${key}-regional`);
      const terrain = `${detail}-terrain.png`;
      try {
        await Promise.all([terrain,...[detail,regional].flatMap(path => [
          `${path}.tiles`,`${path}-index.json`,
        ])].map(path => access(path)));
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
      installedBundles.set(key,detail);
      installedBundles.set(`${key}-regional`,regional);
      installedTerrain.set(key,terrain);
      return key;
    })).then(keys => keys.filter(Boolean));
    return installed;
  }

  async function readCityIndex(bundle) {
    await listCityMaps();
    const path = installedBundles.get(bundle);
    if (!path) throw Error('Unknown city map bundle.');
    if (!cityIndexes.has(bundle)) {
      cityIndexes.set(bundle,readFile(`${path}-index.json`,'utf8').then(JSON.parse));
    }
    return cityIndexes.get(bundle);
  }

  async function readCityTerrain(key) {
    await listCityMaps();
    const path = installedTerrain.get(key);
    if (!path) throw Error('Unknown city terrain map.');
    return `data:image/png;base64,${await readFile(path,'base64')}`;
  }

  async function readMapTile(bundle,id) {
    if (typeof id !== 'string' || !/^\d+,\d+$/.test(id)) {
      throw Error('Invalid offline map tile request.');
    }
    if (bundles.has(bundle)) {
      if (!indexes.has(bundle)) indexes.set(bundle,import(`./basemap/${bundle}-index.js`));
      const {default:{index}} = await indexes.get(bundle);
      return readTile(new URL(`./basemap/${bundle}.tiles`,import.meta.url),index[id]);
    }
    const {index} = await readCityIndex(bundle);
    return readTile(`${installedBundles.get(bundle)}.tiles`,index[id]);
  }

  return {listCityMaps,readCityIndex,readCityTerrain,readMapTile};
}

export const {readMapTile} = createMapTileStore();

async function readTile(path,entry) {
  if (!Array.isArray(entry) || entry.length !== 2) {
    throw Error('Offline map tile is outside the bundle.');
  }
  const [offset,length] = entry;
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) ||
      length <= 0 || length > 32 * 1024 * 1024) {
    throw Error('Invalid offline map tile request.');
  }
  const file = await open(path);
  try {
    const bytes = new Uint8Array(length);
    const {bytesRead} = await file.read(bytes,0,length,offset);
    if (bytesRead !== length) throw Error('Incomplete offline map tile.');
    return bytes;
  } finally {
    await file.close();
  }
}
