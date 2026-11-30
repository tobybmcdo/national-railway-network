const { watchFile } = require('node:fs');

function enableDevReload(ipcMain, getWindow, signalPath) {
  let requested;
  let checkpoint;
  watchFile(signalPath, { interval: 350, persistent: false }, (current, previous) => {
    if (!current.isFile() || current.mtimeMs === previous.mtimeMs) return;
    const contents = getWindow()?.webContents;
    if (!contents || contents.isLoadingMainFrame()) return;
    requested = contents;
    contents.send('dev:reload-request');
  });
  ipcMain.on('dev:reload-ready', (event, state) => {
    if (event.sender !== requested || event.sender !== getWindow()?.webContents) return;
    requested = null;
    checkpoint = { contents: event.sender, state };
    event.sender.reload();
  });
  ipcMain.handle('dev:reload-resume', event => {
    if (event.sender !== checkpoint?.contents) return null;
    const { state } = checkpoint;
    checkpoint = null;
    return state;
  });
}

module.exports = { enableDevReload };
