const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('railwaySaves', {
  load: (slot, kind) => ipcRenderer.invoke('save:load', slot, kind),
  save: (slot, world, kind) => ipcRenderer.invoke('save:write', slot, world, kind),
  remove: (slot, id) => ipcRenderer.invoke('save:remove', slot, id),
});
contextBridge.exposeInMainWorld('railwayMap', {
  readTile: (bundle,id) => ipcRenderer.invoke('map:tile',bundle,id),
  listCityMaps: () => ipcRenderer.invoke('map:city-list'),
  readCityIndex: bundle => ipcRenderer.invoke('map:city-index',bundle),
  readCityTerrain: key => ipcRenderer.invoke('map:city-terrain',key),
});
if (process.argv.includes('--railway-dev-reload')) {
  contextBridge.exposeInMainWorld('railwayDevReload', {
    onRequest: callback => { ipcRenderer.on('dev:reload-request', () => callback()); },
    ready: state => { ipcRenderer.send('dev:reload-ready', state); },
    resume: () => ipcRenderer.invoke('dev:reload-resume'),
  });
}
