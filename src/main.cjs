const { app, BrowserWindow, ipcMain, shell } = require('electron');
const { join } = require('node:path');

let window;

async function start() {
  const { createSaveStore } = await import('./saves.js');
  const { createMapTileStore } = await import('./map-tile-store.js');
  const maps = createMapTileStore(join(app.getPath('userData'), 'college-map-addon'));
  const store = createSaveStore(join(app.getPath('userData'), 'saves'));
  ipcMain.handle('save:load', (_event, slot, kind) => store.load(slot, kind));
  ipcMain.handle('save:write', (_event, slot, world, kind) => store.save(slot, world, kind));
  ipcMain.handle('save:remove', (_event, slot, id) => store.remove(slot, id));
  ipcMain.handle('map:tile', (_event,bundle,id) => maps.readMapTile(bundle,id));
  ipcMain.handle('map:city-list', () => maps.listCityMaps());
  ipcMain.handle('map:city-index', (_event,bundle) => maps.readCityIndex(bundle));
  ipcMain.handle('map:city-terrain', (_event,key) => maps.readCityTerrain(key));
  if (!app.isPackaged) {
    const { enableDevReload } = require('./dev-reload.cjs');
    enableDevReload(ipcMain, () => window, join(__dirname, '..', '.railway-reload'));
  }

  function openWindow() {
    window = new BrowserWindow({
      title: 'National Railway Network',
      icon: join(__dirname, '..', 'app-icon.png'),
      width: 1440,
      height: 900,
      minWidth: 800,
      minHeight: 560,
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        additionalArguments: app.isPackaged ? [] : ['--railway-dev-reload'],
      },
    });
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (url === 'https://www.openstreetmap.org/copyright' ||
          url === 'https://www.geonames.org/' ||
          url === 'https://catalog.data.gov/dataset/fs-national-forests-dataset-us-forest-service-proclaimed-forests') {
        shell.openExternal(url).catch(console.error);
      }
      return { action:'deny' };
    });
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.on('closed', () => { window = null; });
    window.loadFile(join(__dirname, 'index.html'));
  }

  openWindow();
  app.on('activate', () => { if (!window) openWindow(); });
}

app.whenReady().then(start).catch(error => {
  console.error(error);
  app.exit(1);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
