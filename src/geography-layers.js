export const geographyLayers = {
  majorPlaces:{bundle:'geo-major-places',tileZoom:7,minZoom:.0003,maxZoom:.003,control:'cities'},
  places:{bundle:'geo-places',tileZoom:7,minZoom:.003,control:'cities'},
  counties:{bundle:'geo-counties',tileZoom:7,minZoom:.0004},
  zips:{bundle:'geo-zips',tileZoom:8,minZoom:.003},
};

export const boundaryLayers = ['states','counties','zips'];

const placeSizes = [
  {population:200000,minZoom:.0003,font:'600 14px system-ui',color:'#edf4f8',priority:0},
  {population:50000,minZoom:.0018,font:'600 13px system-ui',color:'#dae8ef',priority:1},
  {population:10000,minZoom:.005,font:'12px system-ui',color:'#c5d7e3',priority:2},
  {population:2000,minZoom:.018,font:'11px system-ui',color:'#b5cad8',priority:3},
  {population:0,minZoom:.055,font:'11px system-ui',color:'#a6bece',priority:5},
];
const neighborhoodLabel = {minZoom:.036,font:'italic 10px system-ui',color:'#9eb7c9',priority:4};

export function placeLabelStyle(type,population,zoom) {
  const style = type === 'neighborhood' ? neighborhoodLabel : placeSizes.find(size => population >= size.population);
  return style && zoom >= style.minZoom ? style : null;
}

export function mapLayerEnabled(layers,id) {
  if (id === 'counties' || id === 'zips') return layers[id] === true;
  return layers[id] !== false;
}
