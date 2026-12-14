const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const { mkdtemp, rm, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { once } = require('node:events');
const { enableDevReload } = require('../src/dev-reload.cjs');

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
let directory;
app.whenReady().then(async () => {
  directory = await mkdtemp(join(process.cwd(), '.railway-smoke-'));
  const { createSaveStore } = await import('../src/saves.js');
  const { createMapTileStore } = await import('../src/map-tile-store.js');
  const maps = createMapTileStore(process.env.RAILWAY_SMOKE_COLLEGE_MAPS);
  const store = createSaveStore(directory);
  ipcMain.handle('save:load', (_event, ...args) => store.load(...args));
  ipcMain.handle('save:write', (_event, ...args) => store.save(...args));
  ipcMain.handle('save:remove', (_event, ...args) => store.remove(...args));
  const tileRequests = [];
  let activeReads = 0;
  let maxActiveReads = 0;
  ipcMain.handle('map:city-list', () => maps.listCityMaps());
  ipcMain.handle('map:city-index', (_event,bundle) => maps.readCityIndex(bundle));
  ipcMain.handle('map:city-terrain', (_event,key) => maps.readCityTerrain(key));
  ipcMain.handle('map:tile',async (_event,bundle,id) => {
    tileRequests.push({bundle,id});
    activeReads++;
    maxActiveReads = Math.max(maxActiveReads,activeReads);
    try {
      return await maps.readMapTile(bundle,id);
    } finally {
      activeReads--;
    }
  });
  const window = new BrowserWindow({
    show: false, width: 1390, height: 880,
    webPreferences: {
      partition:'railway-smoke',
      preload: join(__dirname, '../src/preload.cjs'), sandbox: true, contextIsolation: true,
      backgroundThrottling:false, additionalArguments:['--railway-dev-reload'],
    },
  });
  const reloadSignal = join(directory,'.railway-reload');
  enableDevReload(ipcMain,() => window,reloadSignal);
  const web = window.webContents;
  web.session.webRequest.onBeforeRequest({ urls:['http://*/*','https://*/*'] },(_details,reply) => reply({cancel:true}));
  const errors = [];
  web.on('console-message', event => {
    if (event.level === 'error') errors.push(event.message);
  });
  await window.loadFile(join(__dirname, '../src/index.html'));
  const run = async code => {
    try {
      return await web.executeJavaScript(code);
    } catch (error) {
      throw new Error(`Renderer evaluation failed: ${code.slice(0,240)}\n${errors.join('\n')}`,{cause:error});
    }
  };
  async function waitFor(selector) {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await run(`!!document.querySelector(${JSON.stringify(selector)})`)) return;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw Error(`Timed out waiting for ${selector}. ${errors.join(' ')}`);
  }
  const click = (text, selector = '#app') => run(`(() => {
    const button = [...document.querySelectorAll(${JSON.stringify(selector + ' button')})].find(b => b.textContent.trim() === ${JSON.stringify(text)});
    if (!button || button.disabled) throw Error('Button unavailable: ' + ${JSON.stringify(text)});
    button.click();
  })()`);
  const tool = name => `section[aria-label="${name}"]`;
  if (process.argv.includes('--route-stops')) {
    const {cities,newWorld} = await import('../src/railway.js');
    const saved = newWorld(cities[0],'Route stops test');
    const {lat,lon} = saved.city;
    const point = (y,x) => ({lat:lat+y,lon:lon+x});
    const rail = {kind:'track',track:'standard',trackType:'standard',lanes:1,elevation:'surface',power:'none'};
    const junction = point(0,0);
    const west = point(0,-.008), east = point(0,.008);
    saved.stations = [
      {...rail,kind:'station',id:'west',name:'West Station',platforms:2,platformSlots:[0,1],length:170,points:[point(0,-.01),west]},
      {...rail,kind:'station',id:'east',name:'East Station',platforms:1,length:170,points:[east,point(0,.01)]},
    ];
    saved.tracks = [
      {...rail,id:'west-approach',points:[west,junction]},
      {...rail,id:'east-approach',points:[junction,east]},
      {...rail,id:'branch',points:[junction,point(.008,.006)]},
    ];
    await store.save(1,saved);
    await window.loadFile(join(__dirname,'../src/index.html'));
    await waitFor('.home');
    await click('Save 1' + saved.name,'.slots');
    await waitFor('#viewport');
    await run("localStorage.setItem('tutorial:Routes','seen')");
    await click('Routes','.toolbar');
    await click('Create route',tool('Routes'));
    await click('Stops',tool('Routes'));
    await click('Edit on map',tool('Routes'));
    const clickMarker = selector => run(`(() => {
      const button = document.querySelector(${JSON.stringify(selector)});
      const {left,top,width,height} = button.getBoundingClientRect();
      if (document.elementFromPoint(left+width/2,top+height/2) !== button) return false;
      button.click();
      return true;
    })()`);
    for (const [name,platform] of [['West Station',1],['West Station',2],['East Station',1]]) {
      const selector = `.route-map-marker:not([hidden]) button[aria-label="Stop at ${name}, platform ${platform}"]`;
      await waitFor(selector);
      assert.ok(await clickMarker(selector),`${name} platform ${platform} has a clickable map button`);
    }
    assert.deepEqual(await run("[...document.querySelectorAll('.route-map-stop-label')].map(item => item.textContent)"),
      ['Stop 1: West Station · Platform 2','Stop 2: East Station · Platform 1']);
    assert.equal(await run("document.querySelector('.route-map-marker button').getBoundingClientRect().width"),18);
    assert.ok(await clickMarker('.route-map-marker-junction:not([hidden]) button'),'The junction has a clickable map button');
    await waitFor('.route-branch-menu:not([hidden])');
    assert.equal(await run("document.querySelectorAll('.route-branch-menu button').length"),3);
    await run("document.querySelectorAll('.route-branch-menu button')[1].click()");
    await click('Done','.route-map-editor-bar');
    assert.deepEqual(await run("[...document.querySelectorAll('.route-stop strong')].map(item => item.textContent)"),
      ['West Station','East Station']);
    assert.deepEqual(await run("[...document.querySelectorAll('.route-stop select')].map(item => item.value)"),['2','1']);
    assert.match(await run("document.querySelector('.route-path-node').textContent"),/Junction 1/);
    assert.equal(await run("document.querySelector('.route-map-markers')"),null);
    assert.deepEqual(errors,[]);
    console.log('Route stops smoke test passed');
    return;
  }
  if (process.argv.includes('--starting-cities')) {
    web.debugger.attach('1.3');
    await web.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
    const {largeCityMaps,collegeCityMaps} = await import('../src/city-map-locations.js');
    await waitFor('.home');
    await click('New World');
    await waitFor('.city-search-field');
    const picker = '.city-search-field input[role=combobox]';
    const options = () => run(`[...document.querySelectorAll('.city-results [role=option]')].map(
      option => [option.id.replace('starting-city-',''),option.textContent])`);
    const search = value => run(`(() => {
      const field = document.querySelector('${picker}');
      field.focus();
      field.value = ${JSON.stringify(value)};
      field.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    assert.ok(await run(`document.querySelector('.city-results').hidden`));
    assert.ok(await run(`(() => {
      const [left,right] = [...document.querySelectorAll('.world-setup-fields input')].map(input => input.getBoundingClientRect());
      return left.right < right.left && left.width === right.width && left.height === right.height;
    })()`),'World name and starting city are equal-sized fields');
    await run(`document.querySelector('${picker}').focus()`);
    assert.deepEqual(new Set((await options()).map(([key]) => key)),
      new Set([...largeCityMaps,...collegeCityMaps].map(city => city.key)));
    assert.equal(await run(`document.querySelector('${picker}').value`),'');
    assert.ok(await run(`(() => {
      const list = document.querySelector('.city-results');
      list.scrollTop = 100;
      return !list.hidden && list.scrollTop > 0 && document.activeElement.matches('${picker}');
    })()`),'The empty field opens a scrollable list');
    await search('Newark');
    assert.deepEqual(await options(),[['newark-de','Newark, DE'],['newark-nj','Newark, NJ']]);
    await run(`document.querySelector('.world-setup-fields > label input').focus()`);
    assert.ok(await run(`document.querySelector('.city-results').hidden`));
    await search('not a cataloged city');
    assert.equal(await run(`document.querySelector('.city-no-results').textContent`),'No matching cities');
    assert.ok(await run(`[...document.querySelectorAll('button')].find(button => button.textContent === 'Create World').disabled`));
    await search('NEWARK');
    await run(`(() => {
      const input = document.querySelector('${picker}');
      for (const key of ['ArrowDown','Enter']) input.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
    })()`);
    assert.equal(await run(`document.querySelector('${picker}').value`),'Newark, NJ');
    assert.ok(await run(`document.querySelector('.city-results').hidden`));
    await click('Create World');
    await waitFor('#viewport');
    assert.deepEqual((await store.load(1)).city,{name:'Newark',lat:40.7357,lon:-74.1724});
    assert.deepEqual(errors,[]);
    web.debugger.detach();
    console.log('Starting city search and dropdown smoke test passed');
    return;
  }
  if (process.argv.includes('--delete-world')) {
    const { cities, newWorld } = await import('../src/railway.js');
    const saved = newWorld(cities[0],'Delete test');
    const other = newWorld(cities[1],'Keep test');
    await store.save(1,saved);
    await store.save(1,saved,'auto');
    await store.save(1,saved,'auto');
    await store.save(2,other,'auto');
    await assert.rejects(store.remove(1,other.id),/slot has changed/);
    await window.loadFile(join(__dirname,'../src/index.html'));
    await waitFor('.home');
    const menu = '.cursor-delete-menu:not([hidden])';
    const dialog = '.delete-world-dialog[open]';
    const rightClick = index => run(`document.querySelectorAll('.slots button')[${index}].dispatchEvent(
      new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:250,clientY:200}))`);
    async function waitForEmptySlot(index) {
      const empty = `document.querySelectorAll('.slots button small')[${index}]?.textContent === 'Empty slot'`;
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await run(empty)) return;
        await new Promise(resolve => setTimeout(resolve,30));
      }
      assert.fail('Home did not refresh the deleted slot');
    }
    await rightClick(2);
    assert.equal(await run(`!!document.querySelector('${menu}')`),false,'Empty slots offer no delete action');
    await rightClick(0);
    await waitFor(menu);
    assert.ok(await run(`(() => {
      const {left,top} = document.querySelector('${menu}').getBoundingClientRect();
      return left > 250 && top > 200;
    })()`));
    await click('Delete',menu);
    await waitFor(dialog);
    assert.equal((await store.load(1)).id,saved.id,'Opening confirmation preserves the save');
    await click('Cancel',dialog);
    assert.equal((await store.load(1)).id,saved.id,'Cancel preserves the save');
    await rightClick(0);
    await click('Delete',menu);
    await click('Confirm delete',dialog);
    await waitForEmptySlot(0);
    for (const kind of ['manual','auto','previous']) assert.equal(await store.load(1,kind),null);
    assert.equal((await store.load(2,'auto')).id,other.id,'Deletion preserves other worlds');
    await rightClick(1);
    await click('Delete',menu);
    await click('Confirm delete',dialog);
    await waitForEmptySlot(1);
    assert.equal(await store.load(2,'auto'),null,'An autosave-only world can also be deleted');
    assert.deepEqual(errors,[]);
    console.log('Home world deletion smoke test passed');
    return;
  }
  if (process.argv.includes('--tutorial')) {
    const guide = '.tutorial-guide:not([hidden])';
    const heading = () => run(`document.querySelector('${guide} strong')?.textContent ?? ''`);
    await waitFor('.home');
    await click('Tutorial');
    assert.match(await heading(), /Interface tour · 1\/6/);
    await waitFor('.map-controls button[data-tutorial-target]');
    const spotlight = () => run(`(() => {
      const target = document.querySelector('[data-tutorial-target]');
      const a = target.getBoundingClientRect();
      const b = document.querySelector('${guide}').getBoundingClientRect();
      const x = (a.left+a.right)/2, y = (a.top+a.bottom)/2;
      return {
        mask: !!document.querySelector('.tutorial-shade mask path[d^="M"]'),
        clickable: target.contains(document.elementFromPoint(x,y)),
        inside: b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight,
        gap: Math.max(a.left-b.right,b.left-a.right,a.top-b.bottom,b.top-a.bottom),
        mapTop: document.querySelector('#viewport').getBoundingClientRect().top,
        toolbarBottom: document.querySelector('.toolbar').getBoundingClientRect().bottom,
      };
    })()`);
    for (let step = 1; step <= 2; step++) {
      if (step === 2) {
        await click('Next',guide);
        await waitFor('.toolbar button[data-tutorial-target]');
      }
      const position = await spotlight();
      assert.ok(position.mask && position.clickable && position.inside);
      assert.ok(position.gap >= 0 && position.gap <= 20,`Step ${step} spotlight gap: ${position.gap}px`);
      assert.equal(position.mapTop,position.toolbarBottom,'The guide does not shift the map');
    }
    const toolbarPixel = {x:850,y:12,width:2,height:2};
    const dimmed = (await web.capturePage(toolbarPixel)).toBitmap();
    await run(`(async () => {
      document.querySelector('.tutorial-shade').style.visibility = 'hidden';
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    })()`);
    const original = (await web.capturePage(toolbarPixel)).toBitmap();
    await run("document.querySelector('.tutorial-shade').style.visibility = ''");
    assert.ok(dimmed[0] < original[0],`The shade darkens the toolbar (${dimmed[0]} vs ${original[0]})`);
    await click('Back',guide);
    for (let step = 1; step < 6; step++) await click('Next',guide);
    await click('Finish',guide);
    await waitFor('.home');
    assert.equal(await run("!!document.querySelector('.tutorial-layer:not([hidden])')"),false);
    assert.equal(await store.load(1),null,'The preview uses no save slot');
    await click('Tutorial');
    await waitFor(tool('Help'));
    assert.equal(await heading(),'');
    await click('Home','.toolbar');
    await waitFor('.home');
    await click('New World');
    await click('Create World');
    await waitFor('#viewport');
    const activePage = name => run(`document.querySelector('${tool(name)} .tabs > button[aria-pressed="true"]')?.textContent`);
    for (const name of ['Map','Build','Projects','Stations','Trains','Routes','Settings','Help']) {
      await click(name,'.toolbar');
      assert.ok((await heading()).startsWith(name + ' guide'),name);
      if (name === 'Map') {
        await waitFor(`${tool(name)} label[data-tutorial-target]`);
        assert.equal(await run(`document.querySelector('${tool(name)} label[data-tutorial-target]').textContent`),'Roads');
        await click('Next',guide);
        await click(name,'.toolbar');
        await click(name,'.toolbar');
        assert.match(await heading(), /Map guide · 2\/3/);
        await click('Next',guide);
        await click('Finish',guide);
      } else {
        if (name === 'Build') {
          await click('Next',guide);
          assert.equal(await activePage(name),'Station');
          await click('Next',guide);
          assert.equal(await activePage(name),'Track');
          await click('Next',guide);
          assert.equal(await run(`document.querySelector('${tool(name)} button[aria-label="Delete"]').getAttribute('aria-pressed')`),'true');
        }
        if (name === 'Projects') {
          await click('Create',tool(name));
          await click('All projects',tool(name));
          await click('Next',guide);
          await waitFor(`${tool(name)} button[data-tutorial-target]`);
          assert.equal(await run(`document.querySelector('${tool(name)} button[data-tutorial-target]').textContent`),'Build project');
        }
        if (name === 'Stations') {
          await click('Next',guide);
          await waitFor(`${tool(name)} .station-drafts[open]`);
        }
        if (name === 'Trains') {
          await click('Next',guide);
          assert.equal(await activePage(name),'Fleet');
          await click('Next',guide);
          assert.equal(await activePage(name),'Custom');
          await click('Back',guide);
          assert.equal(await activePage(name),'Fleet');
        }
        if (name === 'Routes') {
          assert.equal(await activePage(name),'Identity');
          const routeName = `${tool(name)} .route-name-fields input[type=text]`;
          await run(`(() => {
            const name = document.querySelector('${routeName}');
            name.value = 'Tutorial line';
            name.dispatchEvent(new Event('input'));
          })()`);
          await click('Next',guide);
          assert.equal(await activePage(name),'Stops');
          await click('Next',guide);
          assert.equal(await activePage(name),'Service');
          await click('Back',guide);
          await click('Back',guide);
          assert.equal(await activePage(name),'Identity');
          assert.equal(await run(`document.querySelector('${routeName}').value`),'Tutorial line');
        }
        if (name === 'Settings') {
          await click('Next',guide);
          await click('Next',guide);
          await waitFor(`${tool(name)} .save-snapshot[data-tutorial-target]`);
        }
        await click('Skip',guide);
      }
      await click(name,'.toolbar');
      await click(name,'.toolbar');
      assert.equal(await heading(),'');
      if (name !== 'Help') await click(name,'.toolbar');
    }
    await click('Map',tool('Help'));
    assert.match(await heading(), /Map guide · 1\/3/);
    await click('Skip',guide);
    await click('Interface tour',tool('Help'));
    assert.match(await heading(), /Interface tour · 1\/6/);
    await click('Skip',guide);
    await click('Home','.toolbar');
    await waitFor('.home');
    const saved = await store.load(1);
    await window.loadFile(join(__dirname,'../src/index.html'));
    await waitFor('.home');
    await click('Save 1' + saved.name,'.slots');
    await waitFor('#viewport');
    await click('Map','.toolbar');
    assert.equal(await heading(),'');
    assert.deepEqual(errors,[]);
    console.log('Tutorial and Help smoke test passed');
    return;
  }
  if (process.argv.includes('--city-maps')) {
    const installed = await maps.listCityMaps();
    assert.equal(installed.length,process.env.RAILWAY_SMOKE_COLLEGE_MAPS ? 105 : 31);
    const locations = [{key:'houston-tx',lat:29.7604,lon:-95.3698}];
    if (process.env.RAILWAY_SMOKE_COLLEGE_MAPS) locations.push({key:'ithaca-ny',lat:42.4440,lon:-76.5019});
    for (const location of locations) {
      const result = await run(`(async () => {
        const {drawBasemap} = await import('./basemap.js');
        const {key,lat,lon} = ${JSON.stringify(location)};
        const terrain = new Image();
        terrain.src = await window.railwayMap.readCityTerrain(key);
        await terrain.decode();
        const ctx = new OffscreenCanvas(240,180).getContext('2d');
        const camera = {center:{lat,lon},zoom:.12};
        for (let attempt = 0; attempt < 100; attempt++) {
          ctx.clearRect(0,0,240,180);
          drawBasemap(ctx,camera,240,180,{terrain:false,roads:true,buildings:true},() => {});
          const pixels = ctx.getImageData(0,0,240,180).data;
          for (let offset = 0; offset < pixels.length; offset += 4) {
            if (pixels[offset] === 113 && pixels[offset+1] === 131 && pixels[offset+2] === 148) {
              return {buildings:true,terrainWidth:terrain.naturalWidth};
            }
          }
          await new Promise(resolve => setTimeout(resolve,30));
        }
        return {buildings:false,terrainWidth:terrain.naturalWidth};
      })()`);
      assert.deepEqual(result,{buildings:true,terrainWidth:400},location.key);
      assert.ok(tileRequests.some(({bundle}) => bundle === location.key),location.key);
    }
    assert.deepEqual(errors,[]);
    console.log('Offline city map smoke test passed');
    return;
  }
  const backgroundPaints = await run(`(async () => {
    const {drawMap} = await import('./map.js');
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:fixed;left:-1000px;width:360px;height:260px';
    document.body.append(canvas);
    const offsets = [];
    const ctx = canvas.getContext('2d');
    const drawImage = ctx.drawImage;
    ctx.drawImage = function (...args) {
      offsets.push(args[1]);
      return drawImage.apply(this,args);
    };
    const world = {tracks:[],stations:[],layers:{
      terrain:false,roads:false,buildings:false,water:false,green:false,landUse:false,cities:false,
    }};
    let paints = 0;
    const getContext = OffscreenCanvas.prototype.getContext;
    OffscreenCanvas.prototype.getContext = function (...args) {
      paints++;
      return getContext.apply(this,args);
    };
    try {
      const center = {lat:38.9072,lon:-77.0369};
      const counts = [];
      for (const zoom of [.0001,.0384]) {
        const camera = {center,zoom};
        for (let frame = 0; frame < 12; frame++) {
          drawMap(canvas,camera,world,{trains:[{point:{lat:center.lat,lon:center.lon+frame*.0001},color:'white'}]});
        }
        counts.push(paints);
      }
      const camera = {center,zoom:.0384};
      world.layers.states = false;
      drawMap(canvas,camera,world);
      counts.push(paints);
      canvas.style.width = '400px';
      drawMap(canvas,camera,world);
      counts.push(paints);
      for (const [delta,dragging] of [[.001,true],[.1,true],[.101,true],[.101,false]]) {
        drawMap(canvas,{...camera,center:{...center,lon:center.lon+delta}},world,{dragging});
        counts.push(paints);
      }
      const pixelAlignedDrag = offsets.every(Number.isInteger);
      const dpiDescriptor = Object.getOwnPropertyDescriptor(window,'devicePixelRatio');
      Object.defineProperty(window,'devicePixelRatio',{configurable:true,value:2});
      try {
        const pixelWidths = [false,true,false].map(zooming => {
          drawMap(canvas,camera,world,{zooming});
          return canvas.width;
        });
        return {counts,pixelAlignedDrag,pixelWidths,dpiPaints:paints-counts.at(-1)};
      } finally {
        if (dpiDescriptor) Object.defineProperty(window,'devicePixelRatio',dpiDescriptor);
        else delete window.devicePixelRatio;
      }
    } finally {
      OffscreenCanvas.prototype.getContext = getContext;
      canvas.remove();
    }
  })()`);
  assert.deepEqual(backgroundPaints,{counts:[2,4,6,8,8,10,10,12],pixelAlignedDrag:true,pixelWidths:[800,800,800],dpiPaints:2},
    'Pan copies the basemap at whole device pixels and motion preserves the canvas resolution');
  const decodedTile = await run(`(async () => {
    const {decodeMapTile} = await import('./map-tile-decoder.js');
    const {default:{index}} = await import('./basemap/washington-index.js');
    const bytes = await window.railwayMap.readTile('washington',Object.keys(index)[0]);
    const {labels,paths} = await decodeMapTile(bytes);
    return Array.isArray(labels) && Object.keys(paths).length > 0;
  })()`);
  assert.equal(decodedTile,true,'The desktop renderer decodes bundled map tiles in a worker');
  const pathRebuilds = await run(`(async () => {
    const {drawMap} = await import('./map.js');
    const {offsetPoint,trackSectionGeometry} = await import('./geometry.js');
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:fixed;left:-1000px;width:300px;height:130px';
    document.body.append(canvas);
    const camera = {center:{lat:0,lon:0},zoom:1};
    const point = east => offsetPoint(camera.center,east,0);
    const layout = {platformSlots:[1,3,5],platformWidth:'wide'};
    const station = {kind:'station',id:'station',lanes:6,...layout,
      ...trackSectionGeometry({point:point(-100)},{point:point(100)},6,'station',layout)};
    const world = {tracks:[],stations:[station],layers:{cities:false,terrain:false}};
    const lineTo = Path2D.prototype.lineTo;
    let calls = 0;
    Path2D.prototype.lineTo = function (...args) {
      calls++;
      return lineTo.apply(this,args);
    };
    try {
      drawMap(canvas,camera,world);
      const initial = calls;
      calls = 0;
      drawMap(canvas,camera,world);
      const stationary = calls;
      calls = 0;
      drawMap(canvas,{...camera,center:point(20)},world);
      return [initial,stationary,calls];
    } finally {
      Path2D.prototype.lineTo = lineTo;
      canvas.remove();
    }
  })()`);
  assert.ok(pathRebuilds[0] > 500,'The fixture uses dense station rails and platform outlines');
  assert.deepEqual(pathRebuilds.slice(1),[0,0],'Station paths are reused across frames and camera movement');
  const trackPixels = await run(`(async () => {
    const {drawMap} = await import('./map.js');
    const {closestEndpoint,createProjection,trackSectionGeometry} = await import('./geometry.js');
    const camera = {center:{lat:0,lon:0},zoom:1};
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:fixed;left:-1000px;width:160px;height:100px';
    document.body.append(canvas);
    try {
      const {unproject} = createProjection(camera.center,camera.zoom,160,100);
      const dpi = window.devicePixelRatio || 1;
      const centerOfPixel = y => (Math.floor(y*dpi)+.5)/dpi;
      const track = (y,start = 24,end = 136) => ({kind:'track',lanes:1,points:[
        unproject({x:start,y:centerOfPixel(y)}),unproject({x:end,y:centerOfPixel(y)}),
      ]});
      const world = {tracks:[track(45)],stations:[],layers:{cities:false,terrain:false}};
      drawMap(canvas,camera,world,{drafts:[track(51)],preview:track(75)});
      const ctx = canvas.getContext('2d');
      const pixel = (x,y) => [...ctx.getImageData(Math.floor(x*dpi),Math.floor(y*dpi),1,1).data];
      const solid = [45,51,75].map(y => Array.from({length:24},(_,index) => pixel(35+index,y)));
      const backing = pixel(80,48);
      const empty = {...world,tracks:[]};
      const sampleJoin = () => [42,45,48,51,54].map(y =>
        Array.from({length:20},(_,index) => pixel(55+index,y)));
      drawMap(canvas,camera,empty,{inactiveDrafts:[track(45),track(51)]});
      const continuous = sampleJoin();
      const left = [track(45,24,65),track(51,24,65)];
      const right = [track(45,65,136),track(51,65,136)];
      drawMap(canvas,camera,empty,{inactiveDrafts:[...left,...right]});
      const joined = sampleJoin();
      drawMap(canvas,camera,empty,{inactiveDrafts:left,drafts:right});
      const mixed = [pixel(62,45),pixel(63,45),pixel(67,45)];
      const connection = {item:{trackPaths:[track(45).points,track(58).points]},atStart:false,laneMap:[1]};
      drawMap(canvas,camera,empty,{laneConnections:[connection]});
      const dots = [pixel(136,45),pixel(136,58)];
      const stationPoints = track(50).points;
      const layout = {platformSlots:[1],platformWidth:'wide'};
      const station = {id:'test-station',kind:'station',lanes:2,...layout,
        ...trackSectionGeometry({point:stationPoints[0]},{point:stationPoints[1]},2,'station',layout)};
      drawMap(canvas,camera,empty,{preview:station});
      const stationPreview = [pixel(25,50),pixel(60,50),pixel(134,50)];
      drawMap(canvas,camera,{...empty,stations:[station]});
      const stationBuilt = [pixel(25,50),pixel(60,50),pixel(134,50)];
      const approach = {...track(50,4,60),id:'station-approach',lanes:2};
      const join = closestEndpoint(approach.points.at(-1),[approach],1,2);
      const joinedStation = {...station,...trackSectionGeometry(join,{point:stationPoints[1]},2,'station',layout)};
      const sampleApproach = () => [19,20,21].map(x => pixel(x,48));
      const sampleTrackEnd = () => [...ctx.getImageData(Math.round(51*dpi),Math.round(41*dpi),
        Math.round(6*dpi),Math.round(17*dpi)).data];
      drawMap(canvas,camera,{...empty,tracks:[approach]});
      const approachBefore = sampleApproach();
      const endBefore = sampleTrackEnd();
      drawMap(canvas,camera,{...empty,tracks:[approach]},{drafts:[joinedStation]});
      const approachAfter = sampleApproach();
      const endReshaped = sampleTrackEnd().some((channel,index) => channel !== endBefore[index]);
      const city = {lat:38.9072,lon:-77.0369};
      const cityCamera = {center:city,zoom:1};
      const cityProjection = createProjection(city,1,160,100);
      const cityTrack = {kind:'track',lanes:1,points:[
        cityProjection.unproject({x:24,y:50}),cityProjection.unproject({x:136,y:50}),
      ]};
      drawMap(canvas,cityCamera,{...empty,tracks:[cityTrack],layers:{...empty.layers,cities:true}});
      const cityOverTrack = pixel(80,50);
      return {solid,backing,continuous,joined,mixed,cityOverTrack,dots,stationPreview,stationBuilt,approachBefore,approachAfter,endReshaped};
    } finally {
      canvas.remove();
    }
  })()`);
  for (const pixels of trackPixels.solid) {
    assert.ok(pixels.every(pixel => pixel.every(channel => channel === 255)),
      'Built, draft and preview track strokes are solid white');
  }
  assert.deepEqual(trackPixels.backing,[24,33,43,255],'Independently placed tracks share a dark backing');
  assert.deepEqual(trackPixels.stationPreview,Array(3).fill([228,185,107,255]),'The preview platform reaches both station endpoints');
  assert.deepEqual(trackPixels.stationBuilt,Array(3).fill([145,180,199,255]),'The built platform reaches both station endpoints');
  assert.deepEqual(trackPixels.approachAfter,trackPixels.approachBefore,'The station backing keeps the adjoining rails visible');
  assert.ok(trackPixels.endReshaped,'A station draft reshapes nearby pixels on the existing approach track');
  assert.deepEqual(trackPixels.joined,trackPixels.continuous,'Dimmed sections and adjacent rails render as a uniform track');
  assert.ok(trackPixels.mixed.every(([red]) => red > 80),'A dimmed rail stays visible up to its active connection');
  assert.deepEqual(trackPixels.cityOverTrack,[185,205,218,255],'The city marker draws above a track');
  assert.equal(trackPixels.dots[0][3],0,'Unselected track ends have no marker');
  assert.ok(Math.abs(trackPixels.dots[1][3]-128) <= 1,'The selected endpoint has a translucent marker');
  const stationLabels = await run(`(async () => {
    const {drawMap} = await import('./map.js');
    const {createProjection} = await import('./geometry.js');
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:fixed;left:-1000px;width:520px;height:180px';
    document.body.append(canvas);
    try {
      const camera = {center:{lat:38.9072,lon:-77.0369},zoom:.024};
      const {unproject} = createProjection(camera.center,camera.zoom,520,180);
      const station = (id,name,y) => ({id,name,kind:'station',lanes:1,
        points:[unproject({x:255,y}),unproject({x:265,y})]});
      const ctx = canvas.getContext('2d');
      const labels = [];
      ctx.fillText = function(name,x,y) {
        labels.push({name,x,y,font:this.font,width:this.measureText(name).width});
      };
      drawMap(canvas,camera,{tracks:[],stations:[station('a','First Station',90),station('b','Second Station',95)],
        routes:[{letter:'A',color:'#ff0000',shape:'Circle',stops:['a']}],layers:{terrain:false}});
      return labels;
    } finally {
      canvas.remove();
    }
  })()`);
  const firstStationLabel = stationLabels.find(label => label.name === 'First Station');
  const secondStationLabel = stationLabels.find(label => label.name === 'Second Station');
  const stationRouteIcon = stationLabels.find(label => label.name === 'A');
  assert.ok(firstStationLabel && secondStationLabel && stationRouteIcon,'Station labels and the assigned route icon appear');
  assert.ok(firstStationLabel.y > 95 || firstStationLabel.x+firstStationLabel.width < 255,
    'The station name avoids the city label above and to its right');
  assert.ok(Math.abs(firstStationLabel.y-secondStationLabel.y) >= 18 ||
    firstStationLabel.x+firstStationLabel.width < secondStationLabel.x ||
    secondStationLabel.x+secondStationLabel.width < firstStationLabel.x,'Nearby station labels do not overlap');
  assert.equal(stationRouteIcon.y,firstStationLabel.y);
  assert.ok(stationRouteIcon.x > firstStationLabel.x+firstStationLabel.width);
  assert.match(stationRouteIcon.font,/8px/);
  assert.ok(await run(`(async () => {
    const {drawMap} = await import('./map.js');
    const {createProjection} = await import('./geometry.js');
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:fixed;left:-1000px;width:360px;height:120px';
    document.body.append(canvas);
    try {
      const camera = {center:{lat:0,lon:0},zoom:1};
      const {unproject} = createProjection(camera.center,1,360,120);
      const track = (x,end,y,power,elevation) => ({kind:'track',lanes:1,track:'standard',power,elevation,
        points:[unproject({x,y}),unproject({x:end,y})]});
      const elevated = track(35,160,35,'third rail','elevated');
      elevated.points[1] = unproject({x:160,y:60});
      const tracks = [elevated,track(30,140,80,'high-voltage','tunnel'),
        track(140,330,80,'low-voltage','tunnel')];
      const ctx = canvas.getContext('2d');
      const strokes = [];
      const labels = [];
      const stroke = ctx.stroke;
      const fillText = ctx.fillText;
      ctx.stroke = function (path) {
        strokes.push([this.strokeStyle,this.getLineDash(),this.lineCap,this.lineWidth]);
        return stroke.call(this,path);
      };
      ctx.fillText = function (...args) {
        const {a,b} = this.getTransform();
        labels.push({text:args[0],font:this.font,slope:b/a});
        return fillText.apply(this,args);
      };
      drawMap(canvas,camera,{tracks,stations:[],layers:{cities:false,terrain:false}});
      drawMap(canvas,{...camera,zoom:.5},{tracks,stations:[],layers:{cities:false,terrain:false}});
      drawMap(canvas,{...camera,zoom:.05},{tracks,stations:[],layers:{cities:false,terrain:false}});
      const backings = strokes.filter(([color]) => color === '#18212b');
      const elevatedEdges = strokes.filter(([color]) => color === '#bdd9ea');
      const angledLabel = labels.some(({text,font,slope}) => text === 'Elevated · 3R' &&
        font === '8px system-ui' && Math.abs(slope-.2) < .001);
      const jointLabel = labels.some(({text}) => text === 'HV ↔ LV');
      labels.length = 0;
      const tunnelStyles = strokes.filter(([color,dash,cap]) => color === '#beb0d3' && dash.join() === '5,4' && cap === 'butt').length === 2 &&
        strokes.some(([color,dash,cap]) => color === '#beb0d3' && cap === 'butt' &&
          dash[0] === 1.75 && Math.abs(dash[1]-1.4) < .001) &&
        backings.length === 9 && backings.every(([,dash]) => dash.length === 0) &&
        elevatedEdges.length === 3 && elevatedEdges.every((edge,index) =>
          Math.abs(edge[3]-backings[index*3][3]-[4,2.75,1.625][index]) < .001);
      drawMap(canvas,camera,{tracks,stations:[],layers:{cities:false,terrain:false,trackLabels:false}});
      return tunnelStyles && angledLabel && jointLabel && !labels.some(({text}) => text === 'Elevated · 3R' || text === 'HV ↔ LV');
    } finally { canvas.remove(); }
  })()`),'Track rendering distinguishes elevation and electrification independently');
  const corridorCoverage = await run(`(async () => {
    const {drawBasemap} = await import('./basemap.js');
    const {geographic,mercator} = await import('./geometry.js');
    const {cities} = await import('./railway.js');
    const [start,end] = cities.slice(0,2).map(mercator);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 120;
    const ctx = canvas.getContext('2d');
    const layers = {roads:false,water:false,green:false,landUse:false,buildings:false,cities:false};
    function sample(center,terrain) {
      ctx.fillStyle = '#102d3d';
      ctx.fillRect(0,0,120,120);
      drawBasemap(ctx,{center,zoom:.003},120,120,{...layers,terrain},() => {});
      const pixels = ctx.getImageData(0,0,120,120).data;
      return pixels.some((value,index) => index%4 === 0 && value !== 16);
    }
    const centers = [0,.25,.5,.75,1].map(fraction => geographic({
      x:start.x+(end.x-start.x)*fraction,y:start.y+(end.y-start.y)*fraction,
    }));
    for (const center of centers) {
      for (let attempt = 0; attempt < 100 && !sample(center,true); attempt++) {
        await new Promise(resolve => setTimeout(resolve,25));
      }
      if (!sample(center,true) || sample(center,false)) return false;
    }
    return true;
  })()`);
  assert.ok(corridorCoverage,'Offline terrain renders between nearby cities and respects the terrain toggle');
  async function waitForTileReads() {
    for (let attempt = 0; attempt < 100; attempt++) {
      const count = tileRequests.length;
      await new Promise(resolve => setTimeout(resolve,450));
      if (!activeReads && count === tileRequests.length) return;
    }
    throw Error('Map tile reads did not settle.');
  }
  const hasOverview = selector => run(`(() => {
    const canvas = document.querySelector(${JSON.stringify(selector)});
    const context = canvas.getContext('2d');
    const alphaAt = (x,y) => context.getImageData(Math.floor(canvas.width*x),Math.floor(canvas.height*y),1,1).data[3];
    return alphaAt(.5,.5) === 255 && alphaAt(.01,.01) < 255;
  })()`);
  const field = (name, value, selector) => run(`(() => {
    const label = [...document.querySelectorAll(${JSON.stringify(selector + ' label')})].find(e => e.firstElementChild?.textContent === ${JSON.stringify(name)});
    const input = label?.querySelector('input,select');
    if (!input) throw Error('Missing field ' + ${JSON.stringify(name)});
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  async function mapPointer(x, y, ...events) {
    const top = await run("Math.round(document.querySelector('#viewport').getBoundingClientRect().top)");
    web.debugger.attach('1.3');
    try {
      for (const type of events) {
        await web.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y: y + top, button:'left', clickCount:1 });
      }
    } finally { web.debugger.detach(); }
  }
  const mapClick = (x,y) => mapPointer(x,y,'mousePressed','mouseReleased');
  const mapMove = async (x,y) => {
    await mapPointer(x,y,'mouseMoved');
    await run('new Promise(requestAnimationFrame)');
  };
  const waitForZoom = () => waitFor('.map:not(.zooming)');

  await waitFor('.slots');
  assert.ok(await run(`(async () => {
    const {createProjection} = await import('./geometry.js');
    const image = document.querySelector('.home-map');
    if (!(image instanceof HTMLImageElement)) return false;
    await image.decode();
    const {naturalWidth:width,naturalHeight:height} = image;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const {project} = createProjection({lat:37.8,lon:-78.5},Math.min(width/2900000,height/3400000),width,height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image,0,0);
    const opacityAt = (lat,lon) => {
      const {x,y} = project({lat,lon});
      return ctx.getImageData(Math.floor(x*canvas.width/width),Math.floor(y*canvas.height/height),1,1).data[3];
    };
    const home = document.querySelector('.home');
    return image.clientWidth === home.clientWidth && image.clientHeight === home.clientHeight &&
      image.src.endsWith('/basemap/home-map.png') && getComputedStyle(image).pointerEvents === 'none' &&
      opacityAt(42.3,-72) === 255 && opacityAt(32,-82) === 255 && opacityAt(35,-71) === 0;
  })()`), 'Home background shows the Eastern Seaboard and the Atlantic');
  assert.deepEqual(await run(`(() => {
    const { backgroundColor, backgroundImage } = getComputedStyle(document.querySelector('.home'));
    return [backgroundColor, backgroundImage];
  })()`), ['rgb(3, 25, 38)', 'none']);
  const backgroundOf = selector => run(`getComputedStyle(
    document.querySelector(${JSON.stringify(selector)})
  ).backgroundColor`);
  assert.equal(await backgroundOf('.home .tool'), 'rgb(16, 45, 61)');
  assert.equal(await backgroundOf('.home .slots button'), 'rgb(34, 70, 91)');
  assert.ok(await run(`(() => {
    const home = document.querySelector('.home');
    const { left, top } = home.querySelector('h1').getBoundingClientRect();
    const style = getComputedStyle(home);
    return left === parseFloat(style.paddingLeft) && top === parseFloat(style.paddingTop);
  })()`), 'Home title sits at the top-left inset');
  assert.ok(await run(`(async () => {
    const title = document.querySelector('.home h1');
    const style = getComputedStyle(title);
    if (!style.fontFamily.startsWith('"Momo Trust Display"')) return false;
    const faces = await document.fonts.load(style.fontSize + ' "Momo Trust Display"', title.textContent);
    return faces.some(face => face.status === 'loaded');
  })()`), 'Home title uses the bundled display font');
  assert.ok(await run(`(async () => {
    const faces = await document.fonts.load('16px "Bpmf Huninn"');
    return faces.some(face => face.status === 'loaded');
  })()`), 'The local button font loads');
  const buttonsUseBundledFont = () => run(`Array.from(document.querySelectorAll('button')).every(
    button => getComputedStyle(button).fontFamily.startsWith('"Bpmf Huninn"')
  )`);
  assert.ok(await buttonsUseBundledFont(), 'Home buttons use the bundled font');
  await click('New World');
  await waitFor('.city-map');
  assert.ok(await hasOverview('.city-map'), 'City picker renders the U.S. outline');
  await click('Create World');
  await waitFor('#viewport');
  assert.ok(await run(`!document.querySelector('#budget') &&
    ![...document.querySelectorAll('.toolbar button')].some(button => button.textContent === 'Finances')`));
  for (const name of ['Population','Metrics']) {
    await click(name,'.toolbar');
    assert.equal(await run(`!!document.querySelector(${JSON.stringify(tool(name))})`),false);
  }
  await run(`for (const name of ['Map','Build','Projects','Stations','Trains','Routes','Settings','Help']) {
    localStorage.setItem('tutorial:' + name,'seen');
  }`);
  const topButton = '.toolbar button';
  assert.ok(await run("document.querySelector('.toolbar').getBoundingClientRect().height <= 40"),
    'The top toolbar fits in a compact single row');
  assert.equal(await backgroundOf(topButton),'rgba(0, 0, 0, 0)');
  const hoverPoint = await run(`(() => {
    const {left,top,width,height} = document.querySelector(${JSON.stringify(topButton)}).getBoundingClientRect();
    return {x:left+width/2,y:top+height/2};
  })()`);
  web.debugger.attach('1.3');
  try {
    await web.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',...hoverPoint});
    assert.equal(await backgroundOf(topButton),'rgb(16, 38, 53)');
    await web.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:0,y:100});
    assert.equal(await backgroundOf(topButton),'rgba(0, 0, 0, 0)');
  } finally { web.debugger.detach(); }
  const trainWidth = () => run("document.querySelector('section[aria-label=Trains]').getBoundingClientRect().width");
  await click('Trains','.toolbar');
  assert.equal(await trainWidth(),420);
  await click('Custom',tool('Trains'));
  assert.equal(await trainWidth(),680);
  assert.ok(await run(`(() => {
    const engine = document.querySelector('.train-engine-select');
    const label = engine.querySelector('selectedcontent');
    return engine.getBoundingClientRect().width === 192 &&
      label.textContent === 'Diesel Commuter' && label.scrollWidth <= label.clientWidth;
  })()`),'The wider engine dropdown fits the full selected name');
  assert.ok(await run(`(() => {
    const [engine,car] = document.querySelectorAll('.train-consist .train-car');
    return engine.querySelector('strong').textContent === 'Car 1' &&
      engine.getBoundingClientRect().top === car.getBoundingClientRect().top &&
      engine.getBoundingClientRect().right < car.getBoundingClientRect().left;
  })()`),'The engine is Car 1 and trailing car selectors sit beside it');
  assert.ok(await run(`(() => {
    const cars = document.querySelectorAll('.train-consist .entry');
    return cars.length === 2 && [...cars].every(car => car.querySelector('button[aria-label^="Remove car"]').disabled);
  })()`),'Custom trains start with two cars behind the engine and cannot remove either');
  await field('Number of cars','4',tool('Trains'));
  assert.equal(await trainWidth(),860);
  await field('Number of cars','17',tool('Trains'));
  assert.ok(await run(`(() => {
    const panel = document.querySelector('section[aria-label=Trains]');
    const content = panel.querySelector('.content');
    const cars = panel.querySelectorAll('.train-consist .train-car');
    return cars.length === 17 && panel.offsetWidth >= 1200 &&
      content.scrollWidth <= content.clientWidth && content.scrollHeight <= content.clientHeight;
  })()`),'The expanded creator fits the engine and all 16 cars at once');
  await click('Catalog',tool('Trains'));
  assert.equal(await trainWidth(),420);
  await click('Trains','.toolbar');
  await click('Build','.toolbar');
  const closeBuild = '[aria-label="Close Build"]';
  assert.equal(await backgroundOf(closeBuild),'rgba(0, 0, 0, 0)');
  const closeBox = await run(`document.querySelector(${JSON.stringify(closeBuild)}).getBoundingClientRect().toJSON()`);
  assert.equal(closeBox.width,closeBox.height,'The close button is square');
  assert.ok(closeBox.width >= 32,'The close button has a larger hit area');
  web.debugger.attach('1.3');
  try {
    await web.debugger.sendCommand('Input.dispatchMouseEvent',{
      type:'mouseMoved',x:Math.round(closeBox.left+closeBox.width/2),y:Math.round(closeBox.top+closeBox.height/2),
    });
    const hover = await run(`(async () => {
      const button = document.querySelector(${JSON.stringify(closeBuild)});
      const style = getComputedStyle(button);
      const duration = style.transitionDuration;
      const centered = ['::before','::after'].every(part => {
        const icon = getComputedStyle(button,part);
        return icon.top === '16px' && icon.left === '16px' && icon.translate === '-50% -50%';
      });
      await Promise.all(button.getAnimations().map(animation => animation.finished));
      return {background:style.backgroundColor,duration,centered};
    })()`);
    assert.deepEqual(hover,{background:'rgba(185, 205, 218, 0.12)',duration:'0.16s',centered:true});
    await web.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:0,y:100});
  } finally { web.debugger.detach(); }
  await click('Build','.toolbar');
  assert.ok(await run(`!document.querySelector('section[aria-label=Build]') &&
    !document.querySelector('.map').classList.contains('placing')`),'The toolbar closes Build and cancels placement');
  await click('Build','.toolbar');
  await click('Projects','.toolbar');
  assert.ok(await run(`(() => {
    const content = document.querySelector('section[aria-label=Build] .content');
    const [project,modes] = content.children;
    const [track,station,edit,crossover,remove,advanced] = modes.children;
    const square = button => button.offsetWidth === button.offsetHeight;
    const row = modes.getBoundingClientRect();
    const leftGap = track.getBoundingClientRect().left - row.left;
    const rightGap = row.right - advanced.getBoundingClientRect().right;
    const controls = [...modes.children].map(control => control.getBoundingClientRect());
    const gap = parseFloat(getComputedStyle(modes).columnGap);
    const fixedSpacing = controls.slice(1).every((control,index) =>
      Math.abs(control.left-controls[index].right-gap) < .1);
    return project.textContent.startsWith('Project') && track.textContent === 'Track' &&
      station.textContent === 'Station' && edit.textContent === 'Edit' && crossover.getAttribute('aria-label') === 'Add crossover' &&
      remove.getAttribute('aria-label') === 'Delete' && advanced.textContent === 'ADVANCED' &&
      square(crossover) && square(remove) &&
      [track,station,edit,remove].every(button => button.offsetHeight === crossover.offsetHeight) &&
      leftGap > 0 && Math.abs(leftGap-rightGap) < 1 && fixedSpacing &&
      advanced.getBoundingClientRect().left > remove.getBoundingClientRect().right;
  })()`),'Build orders the project selector, modes, and compact Advanced toggle');
  const toolFits = name => run(`(() => {
    const content = document.querySelector(${JSON.stringify(tool(name)+' .content')});
    return content.scrollHeight <= content.clientHeight && content.scrollWidth <= content.clientWidth;
  })()`);
  const dropdownChecks = await run(`(async () => {
    const control = document.querySelector('[aria-label="Next Electrification option"]').parentElement;
    const select = control.querySelector('select');
    const caption = control.querySelector('span');
    const [previous,next] = control.querySelectorAll(':scope > button');
    const rect = node => node.getBoundingClientRect();
    const aligned = rect(caption).right <= rect(previous).left && rect(previous).right <= rect(select).left &&
      rect(select).right <= rect(next).left && rect(caption).top < rect(select).bottom;
    const ctx = document.createElement('canvas').getContext('2d');
    const style = getComputedStyle(select);
    ctx.font = style.fontSize + ' ' + style.fontFamily;
    const longest = Math.max(...[...select.options].map(option => ctx.measureText(option.text).width));
    const compact = rect(select).width >= longest && rect(select).width <= longest + 42;
    const captionWidth = ctx.measureText(caption.textContent).width * parseFloat(getComputedStyle(caption).fontSize) / parseFloat(style.fontSize);
    control.style.width = (captionWidth + 87) + 'px';
    const prioritizesLabel = rect(caption).width >= captionWidth && rect(select).width < longest &&
      style.textOverflow === 'ellipsis';
    control.style.width = '';
    const smallerFont = parseFloat(style.fontSize) < parseFloat(getComputedStyle(caption).fontSize);
    const arrowStyle = getComputedStyle(next);
    const matchesClose = arrowStyle.backgroundColor === 'rgba(0, 0, 0, 0)' &&
      arrowStyle.transitionDuration === getComputedStyle(document.querySelector('.tool-close')).transitionDuration;
    const events = [];
    for (const type of ['input','change']) select.addEventListener(type,() => events.push(type));
    select.options[1].disabled = true;
    select.options[2].disabled = true;
    next.click();
    const tooltip = document.querySelector('.dropdown-tooltip');
    select.dispatchEvent(new PointerEvent('pointerenter',{clientX:120,clientY:140}));
    const delayed = tooltip.hidden;
    select.dispatchEvent(new PointerEvent('pointermove',{clientX:130,clientY:150}));
    await new Promise(resolve => setTimeout(resolve,2050));
    const tooltipPosition = tooltip.getBoundingClientRect();
    select.dispatchEvent(new PointerEvent('pointermove',{clientX:140,clientY:160}));
    const styledTooltip = delayed && !tooltip.hidden && tooltip.textContent === 'Third Rail' &&
      getComputedStyle(tooltip).borderRadius === '6px' &&
      tooltipPosition.left === 142 && tooltipPosition.top === 166 &&
      tooltip.getBoundingClientRect().left === 152 && tooltip.getBoundingClientRect().top === 176;
    select.dispatchEvent(new PointerEvent('pointerleave'));
    const advanced = select.value === 'third rail' && !next.disabled && styledTooltip && tooltip.hidden;
    next.click();
    const wrapsForward = select.value === 'none';
    previous.click();
    const wrapsBackward = select.value === 'third rail';
    next.click();
    select.options[1].disabled = false;
    select.options[2].disabled = false;
    return {aligned,compact,prioritizesLabel,smallerFont,matchesClose,advanced,wrapsForward,wrapsBackward,events};
  })()`);
  assert.deepEqual(dropdownChecks,{
    aligned:true,compact:true,prioritizesLabel:true,smallerFont:true,matchesClose:true,
    advanced:true,wrapsForward:true,wrapsBackward:true,
    events:['input','change','input','change','input','change','input','change'],
  },'Dropdown arrows skip disabled options and run the same handlers as the menu');
  assert.ok(await run(`(() => {
    const plus = document.querySelector('[aria-label="Increase Parallel tracks"]');
    const minus = document.querySelector('[aria-label="Decrease Parallel tracks"]');
    const input = plus.parentElement.querySelector('input[type=number]');
    if (!input || !minus.disabled || plus.textContent !== '+' || minus.textContent !== '−') return false;
    plus.click();
    const increased = input.value === '2';
    input.value = '4';
    input.dispatchEvent(new Event('input',{bubbles:true}));
    const typed = plus.disabled && input.validity.valid;
    minus.click();
    const decreased = input.value === '3';
    input.value = '1';
    input.dispatchEvent(new Event('input',{bubbles:true}));
    return increased && typed && decreased && minus.disabled;
  })()`),'Numeric controls accept typing and step within their limits');
  const counterDimensions = await run(`[...document.querySelector('[aria-label="Increase Parallel tracks"]')
    .parentElement.querySelectorAll('input,button')].map(node => [node.offsetWidth,node.offsetHeight])`);
  assert.ok(await toolFits('Build'),'Build opens without scrolling');
  assert.ok(await toolFits('Projects'),'Projects opens without scrolling');
  assert.ok(await run(`[...document.querySelector('section[aria-label=Build] .content').childNodes]
    .every(node => node.nodeType !== Node.TEXT_NODE || !node.textContent.trim())`),
    'Track mode omits the placement button without rendering placeholder text');
  const fieldColumns = await run(`(async () => {
    const panel = document.querySelector('section[aria-label=Build]');
    const fields = panel.querySelector('.fields');
    const columnCount = () => getComputedStyle(fields).gridTemplateColumns.split(' ').length;
    const layout = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const originalHeight = panel.style.height;
    const stacked = columnCount();
    panel.style.height = '250px';
    await layout();
    const squeezed = columnCount();
    panel.style.height = originalHeight;
    await layout();
    return [stacked,squeezed,columnCount()];
  })()`);
  assert.deepEqual(fieldColumns,[1,2,1],'Tool fields only use two columns while vertically squeezed');
  const toolBox = name => run(`document.querySelector(${JSON.stringify(tool(name))}).getBoundingClientRect().toJSON()`);
  const buildBefore = await toolBox('Build');
  const projectsBefore = await toolBox('Projects');
  assert.equal(buildBefore.width,350,'Build opens at the narrower default width');
  assert.equal(projectsBefore.width,350,'Projects opens at the narrower default width');
  assert.deepEqual(await run(`(() => {
    const panel = document.querySelector('section[aria-label=Build]');
    const {width,height} = panel.style;
    panel.style.width = panel.style.height = '100px';
    const style = getComputedStyle(panel);
    const size = [panel.offsetWidth,panel.offsetHeight,style.borderTopWidth];
    Object.assign(panel.style,{width,height});
    return size;
  })()`),[340,240,'0px'],'Tool windows enforce their minimum size and have no border');
  assert.ok(buildBefore.left-projectsBefore.right >= 8, 'Opening a tool leaves room between tools');
  web.debugger.attach('1.3');
  try {
    const x = Math.round(projectsBefore.left + 20);
    const y = Math.round(projectsBefore.top + 15);
    await web.debugger.sendCommand('Input.dispatchMouseEvent', {type:'mousePressed',x,y,button:'left',clickCount:1});
    await web.debugger.sendCommand('Input.dispatchMouseEvent', {type:'mouseMoved',x:x+60,y,buttons:1});
    assert.ok((await toolBox('Projects')).right > buildBefore.left,'Tools can overlap during a drag');
    assert.deepEqual(await toolBox('Build'),buildBefore,'Dragging leaves the other tool in place');
    await web.debugger.sendCommand('Input.dispatchMouseEvent', {type:'mouseReleased',x:x+60,y,button:'left',clickCount:1});
  } finally { web.debugger.detach(); }
  await run(`Promise.all(document.querySelector(${JSON.stringify(tool('Projects'))}).getAnimations()
    .map(animation => animation.finished))`);
  const projectsAfter = await toolBox('Projects');
  assert.equal(buildBefore.left-projectsAfter.right,8,'The dropped tool leaves a small gap beside the other tool');
  assert.ok(projectsAfter.width >= 300,'Dropping Projects preserves its hard minimum width');
  assert.deepEqual(await toolBox('Build'),buildBefore,'Dropping leaves the other tool in place');
  await click('×',tool('Projects'));
  await click('×',tool('Build'));
  const toolMinimums = {Trains:[360,280],Stations:[340,260],Routes:[340,300],Map:[290,220],Settings:[290,240]};
  for (const name of ['Trains','Stations','Routes','Map','Settings']) {
    await click(name,'.toolbar');
    assert.deepEqual(await run(`(() => {
      const style = getComputedStyle(document.querySelector(${JSON.stringify(tool(name))}));
      return [parseFloat(style.minWidth),parseFloat(style.minHeight)];
    })()`),toolMinimums[name],name + ' uses its own minimum size');
    if (name === 'Trains') {
      assert.ok(await run(`(() => {
        const content = document.querySelector('section[aria-label=Trains] .content');
        const last = content.querySelector('.entry:last-child');
        content.scrollTop = content.scrollHeight;
        return content.scrollWidth <= content.clientWidth &&
          last.getBoundingClientRect().bottom <= content.getBoundingClientRect().bottom;
      })()`),'The full train catalog can be reached by scrolling vertically');
    } else {
      assert.ok(await toolFits(name),name + ' opens without scrolling');
    }
    await click('×',tool(name));
  }
  assert.equal(await backgroundOf('.game .map'), 'rgb(3, 25, 38)');
  assert.equal(await backgroundOf('.game .toolbar'), 'rgb(3, 25, 38)');
  assert.equal(await backgroundOf('.game .statusbar'), 'rgb(3, 25, 38)');
  assert.ok(await hasOverview('#viewport canvas'), 'New world renders the U.S. outline');
  const wheelPaints = await run(`(async () => {
    const canvas = document.querySelector('#viewport canvas');
    const {left,top,width,height} = canvas.getBoundingClientRect();
    const getContext = OffscreenCanvas.prototype.getContext;
    let paints = 0;
    const ctx = canvas.getContext('2d');
    const drawImage = ctx.drawImage;
    const composites = [];
    ctx.drawImage = function (...args) {
      if (args[0] instanceof OffscreenCanvas) composites.push(args[3]/args[0].width);
      return drawImage.apply(this,args);
    };
    OffscreenCanvas.prototype.getContext = function (...args) {
      paints++;
      return getContext.apply(this,args);
    };
    try {
      for (let index = 0; index < 8; index++) {
        canvas.dispatchEvent(new WheelEvent('wheel',{
          deltaY:-10,clientX:left+width/3,clientY:top+height/2,cancelable:true,
        }));
      }
      await new Promise(requestAnimationFrame);
      const firstFrame = {paints,composites:composites.length};
      for (let frame = 0; frame < 60 && canvas.classList.contains('zooming'); frame++) await new Promise(requestAnimationFrame);
      return {firstFrame,fullResolution:composites.every(scale => scale <= 1),paints};
    } finally {
      OffscreenCanvas.prototype.getContext = getContext;
      ctx.drawImage = drawImage;
    }
  })()`);
  assert.deepEqual(wheelPaints.firstFrame,{paints:0,composites:2},
    'Wheel events start zooming with the cached basemap and labels');
  assert.ok(wheelPaints.fullResolution && wheelPaints.paints === 2,JSON.stringify(wheelPaints));
  await click('City','.map-controls');
  assert.equal(await hasOverview('#viewport canvas'), false, 'City button opens the local construction view');
  await click('U.S.','.map-controls');
  assert.ok(await hasOverview('#viewport canvas'), 'U.S. button restores the overview');
  await click('Map','.toolbar');
  assert.deepEqual(await run(`[...document.querySelectorAll('.map-boundaries label')].map(label =>
    [label.textContent.trim(),label.querySelector('input').checked])`),
    [['State borders',true],['County borders',true],['ZIP Code areas',false]]);
  const toggleLayer = name => run(`[...document.querySelectorAll('section[aria-label="Map"] label')].find(
    label => label.textContent.trim() === ${JSON.stringify(name)}
  ).querySelector('input').click()`);
  const landUsePixels = () => run(`(async () => {
    const {landUseStyles} = await import('./basemap.js');
    const counts = Object.fromEntries(Object.keys(landUseStyles).map(layer => [layer,0]));
    const colors = new Map(Object.entries(landUseStyles).map(([layer,{color}]) => [parseInt(color.slice(1),16),layer]));
    const canvas = document.querySelector('#viewport canvas');
    const pixels = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    for (let i = 0; i < pixels.length; i += 4) {
      const layer = colors.get((pixels[i] << 16) | (pixels[i+1] << 8) | pixels[i+2]);
      if (layer && pixels[i+3] === 255) counts[layer]++;
    }
    return counts;
  })()`);
  const publicLand = await landUsePixels();
  assert.ok(publicLand.nationalForests > 0 && publicLand.nationalParks > 0,'National view colors forests and parks separately');
  await toggleLayer('Land-use colors');
  assert.equal((await landUsePixels()).nationalForests,0);
  assert.equal((await landUsePixels()).nationalParks,0);
  await toggleLayer('Land-use colors');
  assert.deepEqual(await landUsePixels(),publicLand);
  assert.equal(await run("document.querySelectorAll('.map-legend .map-swatch').length"),6);
  assert.ok(await run("[...document.querySelectorAll('.map-legend small')].some(entry => entry.textContent === 'Airports')"));
  assert.deepEqual(await run(`[...document.querySelectorAll('.map-legend small')].map(entry => entry.textContent)
    .filter(label => /Schools|Shopping/.test(label))`),
    ['Schools, colleges and universities','Shopping and commercial areas']);
  const airportPixels = await run(`(async () => {
    const {drawBasemap,landUseStyles} = await import('./basemap.js');
    const ctx = new OffscreenCanvas(320,240).getContext('2d');
    const camera = {center:{lat:38.852,lon:-77.038},zoom:.07};
    const airportColor = Number.parseInt(landUseStyles.airports.color.slice(1),16);
    return [true,false].map(landUse => {
      ctx.clearRect(0,0,320,240);
      drawBasemap(ctx,camera,320,240,{landUse,terrain:false,roads:false,buildings:false,water:false,green:false},() => {});
      const pixels = ctx.getImageData(0,0,320,240).data;
      let count = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        if (((pixels[i] << 16) | (pixels[i+1] << 8) | pixels[i+2]) === airportColor && pixels[i+3] === 255) count++;
      }
      return count;
    });
  })()`);
  assert.ok(airportPixels[0] > 100,'Reagan National Airport renders its land-use fill offline');
  assert.equal(airportPixels[1],0,'Land-use toggle hides the airport fill');
  const borderStyles = await run(`(async () => {
    const {drawNationalBorders} = await import('./basemap.js');
    const ctx = document.createElement('canvas').getContext('2d');
    const camera = {center:{lat:0,lon:0},zoom:.05};
    const groups = [[0,0,100,0,[[0,0,100,0]]]];
    const styles = {};
    ctx.stroke = () => {
      const pixels = length => Number((length*camera.zoom).toFixed(2));
      styles[ctx.strokeStyle] = {width:pixels(ctx.lineWidth),dash:ctx.getLineDash().map(pixels)};
    };
    drawNationalBorders(ctx,camera,300,150,{},
      {land:new Path2D(),countries:groups,states:groups,counties:groups});
    return styles;
  })()`);
  assert.deepEqual(borderStyles['#8b9aa8'],{width:1.05,dash:[]});
  assert.deepEqual(borderStyles['#7894a8'],{width:1.9,dash:[]});
  assert.deepEqual(borderStyles['#8ea5b7'],{width:2.1,dash:[1,4]});
  const nationalPixels = () => run(`(() => {
    const canvas = document.querySelector('#viewport canvas');
    const pixels = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    let borders = 0;
    let lakes = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 18 && pixels[i+1] === 61 && pixels[i+2] === 84 && pixels[i+3] === 255) lakes++;
      if (pixels[i] === 147 && pixels[i+1] === 183 && pixels[i+2] === 204 && pixels[i+3] === 255) borders++;
    }
    return {borders,lakes};
  })()`);
  const overview = await nationalPixels();
  assert.ok(overview.lakes > 1000, 'National view renders lake polygons');
  await toggleLayer('Water');
  assert.equal((await nationalPixels()).lakes,0,'Water toggle hides the national water layer');
  await toggleLayer('Water');
  await toggleLayer('State borders');
  assert.ok((await nationalPixels()).borders < overview.borders,'State borders toggle hides inland boundary strokes');
  await toggleLayer('State borders');
  await run("document.querySelector('[aria-label=\"Close Map\"]').click()");
  await click('City','.map-controls');
  for (let step = 0; step < 14; step++) await click('−','.map-controls');
  assert.deepEqual(await nationalPixels(),overview,'Zooming all the way out returns to the national view');
  await click('City','.map-controls');
  await waitForTileReads();
  const waterDraws = () => run(`(() => {
    const drawing = OffscreenCanvasRenderingContext2D.prototype;
    const fill = drawing.fill;
    const stroke = drawing.stroke;
    const operations = [];
    drawing.fill = function (...args) {
      if (this.fillStyle === '#144763') operations.push('body');
      return fill.apply(this,args);
    };
    drawing.stroke = function (...args) {
      if (this.strokeStyle === '#34718b') operations.push('stream');
      return stroke.apply(this,args);
    };
    try {
      const label = [...document.querySelectorAll('section[aria-label="Map"] label')]
        .find(node => node.textContent.trim() === 'Water');
      const checkbox = label.querySelector('input');
      checkbox.click();
      checkbox.click();
      return operations;
    } finally {
      drawing.fill = fill;
      drawing.stroke = stroke;
    }
  })()`);
  await click('Map','.toolbar');
  const cityWater = await waterDraws();
  await run("document.querySelector('[aria-label=\"Close Map\"]').click()");
  await click('+','.map-controls');
  await waitForZoom();
  await waitForTileReads();
  const mapPixels = () => run(`(() => {
    const canvas = document.querySelector('#viewport canvas');
    const pixels = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    let hash = 0;
    let buildings = 0;
    let outskirtsRoads = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      hash = Math.imul(hash,31) + pixels[i] + 3*pixels[i+1] + 7*pixels[i+2] + 11*pixels[i+3] | 0;
      if (pixels[i] === 113 && pixels[i+1] === 131 && pixels[i+2] === 148 && pixels[i+3] === 255) buildings++;
      if ((i/4)%canvas.width < canvas.width*.22 && pixels[i] === 72 && pixels[i+1] === 95 && pixels[i+2] === 112) outskirtsRoads++;
    }
    return {hash,buildings,outskirtsRoads};
  })()`);
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await mapPixels()).outskirtsRoads) break;
    await new Promise(resolve => setTimeout(resolve,30));
  }
  assert.equal((await mapPixels()).buildings,0,'Buildings stay hidden at the wider street zoom');
  assert.ok((await mapPixels()).outskirtsRoads, 'Main roads render well beyond the downtown extract while offline');
  assert.equal(await run("!!document.querySelector('.statusbar .map-credit')"),false);
  await click('Map','.toolbar');
  await waitForTileReads();
  const streetWater = await waterDraws();
  await click('+','.map-controls');
  await waitForZoom();
  await waitForTileReads();
  const closeWater = await waterDraws();
  await click('−','.map-controls');
  await waitForZoom();
  await waitForTileReads();
  assert.ok(cityWater.includes('body') && !cityWater.includes('stream'),
    'City view draws water bodies without creek centerlines');
  assert.ok(streetWater.includes('body') && !streetWater.includes('stream'),
    'The first street zoom still hides creek centerlines');
  assert.ok(closeWater.includes('stream') && closeWater.every((entry,index) =>
    entry !== 'stream' || closeWater[index+1] === 'body'),
    'Closer zoom draws line-only streams beneath filled water bodies');
  const localLandUse = await landUsePixels();
  for (const layer of ['schools','commercial','hospitals']) assert.ok(localLandUse[layer] > 0,layer + ' render locally');
  await toggleLayer('Land-use colors');
  const hiddenLandUse = await landUsePixels();
  for (const layer of ['schools','commercial','hospitals']) assert.equal(hiddenLandUse[layer],0);
  await toggleLayer('Land-use colors');
  await waitForTileReads();
  const restoredLandUse = await landUsePixels();
  for (const layer of ['schools','commercial','hospitals']) {
    assert.ok(restoredLandUse[layer] > 0,layer + ' return when the land-use layer is restored');
  }
  for (const name of ['Roads','Terrain relief','Water','Parks and woodland']) {
    const before = await mapPixels();
    await toggleLayer(name);
    const hidden = await mapPixels();
    assert.notEqual(hidden.hash,before.hash,`${name} toggle changes the rendered map`);
    await toggleLayer(name);
    const restored = await mapPixels();
    assert.notEqual(restored.hash,hidden.hash,`${name} toggle restores the rendered layer`);
    if (name === 'Roads') assert.ok(restored.outskirtsRoads > 0);
  }
  for (let step = 0; step < 2; step++) await click('+','.map-controls');
  await waitForZoom();
  await waitForTileReads();
  assert.equal((await mapPixels()).buildings,0,'Building rectangles are omitted at neighborhood zoom');
  await click('+','.map-controls');
  await waitForZoom();
  await waitForTileReads();
  assert.ok((await mapPixels()).buildings > 0,'Building footprints appear at the fourth zoom step from City');
  await toggleLayer('Buildings');
  assert.equal((await mapPixels()).buildings,0,'The Buildings toggle hides close-up footprints');
  await toggleLayer('Buildings');
  assert.ok((await mapPixels()).buildings > 0);
  for (let step = 0; step < 3; step++) await click('−','.map-controls');
  await waitForZoom();
  await toggleLayer('County borders');
  await toggleLayer('County borders');
  await toggleLayer('ZIP Code areas');
  for (let attempt = 0; attempt < 100; attempt++) {
    if (['geo-counties','geo-zips'].every(bundle => tileRequests.some(tile => tile.bundle === bundle))) break;
    await new Promise(resolve => setTimeout(resolve,50));
  }
  await waitForTileReads();
  const geography = await run(`(() => {
    const labels = [];
    const strokes = new Set();
    const drawing = OffscreenCanvasRenderingContext2D.prototype;
    const fillText = drawing.fillText;
    const stroke = drawing.stroke;
    drawing.fillText = function (label,...args) {
      labels.push(label);
      return fillText.call(this,label,...args);
    };
    drawing.stroke = function (...args) {
      strokes.add(this.strokeStyle);
      return stroke.apply(this,args);
    };
    try {
      const state = [...document.querySelectorAll('.map-boundaries label')].find(label => label.textContent.trim() === 'State borders');
      state.querySelector('input').click();
      const withoutStates = [...strokes];
      strokes.clear();
      state.querySelector('input').click();
      return {labels,withoutStates,withStates:[...strokes]};
    } finally {
      drawing.fillText = fillText;
      drawing.stroke = stroke;
    }
  })()`);
  assert.ok(geography.labels.some(name => ['Foggy Bottom','Adams Morgan','Dupont Circle','Capitol Hill','Georgetown','Chinatown'].includes(name)),
    'Neighborhood labels render at street zoom');
  assert.ok(geography.labels.some(name => ['Falls Church','Hyattsville','Bladensburg'].includes(name)),
    'Smaller cities and towns render at street zoom');
  assert.ok(geography.labels.some(name => /^\d{5}$/.test(name)),'ZIP Code area numbers render at street zoom');
  assert.ok(geography.withoutStates.includes('#8ea5b7') && geography.withoutStates.includes('#8b7967'),
    'County and ZIP Code outlines render independently of the state layer');
  assert.ok(!geography.withoutStates.includes('#7894a8') && geography.withStates.includes('#7894a8'));
  await run("document.querySelector('[aria-label=\"Close Map\"]').click()");
  await click('City','.map-controls');
  await click('Build','.toolbar');
  await field('Track type','maglev',tool('Build'));
  assert.equal(await run("document.querySelector('section[aria-label=Build] input[type=number]').max"),'2');
  await field('Track type','high-speed',tool('Build'));
  assert.equal(await run("document.querySelector('section[aria-label=Build] input[type=number]').max"),'4');
  await field('Track type','standard',tool('Build'));
  await click('Station',tool('Build'));
  assert.ok(await run(`(() => {
    const labels = [...document.querySelectorAll('section[aria-label=Build] .fields label')];
    const tracks = labels.find(label => label.firstElementChild.textContent === 'Parallel tracks');
    const platforms = labels[labels.indexOf(tracks)+1];
    const tracksRow = tracks.parentElement.getBoundingClientRect();
    const platformsRow = platforms.parentElement.getBoundingClientRect();
    return platforms.firstElementChild.textContent === 'Platforms' &&
      platformsRow.left === tracksRow.left && platformsRow.top >= tracksRow.bottom;
  })()`),'Platforms is directly below Parallel tracks');
  await field('Parallel tracks','2',tool('Build'));
  await field('Platform preset','xoox',tool('Build'));
  assert.deepEqual(await run(`[...document.querySelectorAll('.platform-layout button[aria-pressed=true]')]
    .map(button => button.getAttribute('aria-label'))`),['Left of track 1','Right of track 2']);
  await field('Platform preset','oxo',tool('Build'));
  await field('Parallel tracks','1',tool('Build'));
  assert.ok(await run(`(() => {
    const preset = [...document.querySelectorAll('section[aria-label=Build] label')]
      .find(label => label.firstElementChild?.textContent === 'Platform preset').querySelector('select');
    const layout = document.querySelector('.platform-layout');
    if (preset.getClientRects().length) return false;
    layout.querySelector('[aria-label="Left of track 1"]').click();
    layout.querySelector('[aria-label="Right of track 1"]').click();
    return layout.querySelector('[aria-pressed=true]').getAttribute('aria-label') === 'Left of track 1';
  })()`),'Single-track stations hide presets and still support manual platform placement');
  await field('Parallel tracks','2',tool('Build'));
  assert.deepEqual(await run(`(() => {
    const layout = document.querySelector('.platform-layout');
    const platforms = [...document.querySelectorAll('section[aria-label=Build] label')]
      .find(label => label.firstElementChild?.textContent === 'Platforms').querySelector('input');
    layout.querySelector('[aria-label="Between tracks 1 and 2"]').click();
    return [platforms.max,platforms.value,layout.querySelectorAll('button').length,
      layout.querySelector('[aria-label="Between tracks 1 and 2"]').getAttribute('aria-pressed')];
  })()`),['3','2',3,'true'],'Two tracks provide three platform positions, and selecting a position updates the count');
  await field('Parallel tracks','1',tool('Build'));
  await run(`document.querySelector('.platform-layout [aria-label="Left of track 1"]').click()`);
  assert.deepEqual(await run(`[...document.querySelectorAll('.platform-layout button[aria-pressed=true]')]
    .map(button => button.getAttribute('aria-label'))`),['Right of track 1']);
  assert.ok(await buttonsUseBundledFont(), 'In-game buttons use the bundled font');
  assert.ok(await run(`
    document.querySelector('.map').classList.contains('placing') &&
    ![...document.querySelectorAll('section[aria-label=Build] button')].some(button => button.textContent === 'Place on map')
  `),'The Station tab enables placement automatically');
  const toggleBuildAdvanced = () => run("document.querySelector('.build-advanced input').click()");
  const advancedIsOn = () => run("document.querySelector('.build-advanced input[role=switch]')?.checked");
  const gauge = () => run(`(() => {
    const label = [...document.querySelectorAll('section[aria-label=Build] label')]
      .find(node => node.firstElementChild?.textContent === 'Track Gauge');
    return label ? [...label.querySelector('select').options].map(option => option.text) : null;
  })()`);
  assert.equal(await gauge(),null,'Basic Station mode hides track gauge');
  await toggleBuildAdvanced();
  assert.deepEqual(await gauge(),['Standard','Narrow']);
  await field('Parallel tracks','4',tool('Build'));
  assert.deepEqual(await run(`(() => {
    const layout = document.querySelector('.platform-layout');
    const count = label => [...document.querySelectorAll('section[aria-label=Build] label')]
      .find(node => node.firstElementChild?.textContent === label).querySelector('input');
    return [count('Parallel tracks').max,count('Platforms').max,layout.querySelectorAll('button').length];
  })()`),['4','5',5],'Advanced stations are capped at four tracks and five platforms');
  await click('Track',tool('Build'));
  assert.deepEqual(await gauge(),['Standard','Narrow']);
  await field('Parallel tracks','24',tool('Build'));
  assert.ok(await run("document.querySelector('section[aria-label=Build] input[type=number][max=\"24\"]').value === '24'"));
  await click('Station',tool('Build'));
  assert.ok(await run("document.querySelector('section[aria-label=Build] input[type=number][max=\"4\"]').value === '4'"));
  await toggleBuildAdvanced();
  assert.equal(await gauge(),null);
  assert.ok(await run("document.querySelector('section[aria-label=Build] input[type=number][max=\"4\"]').value === '4'"));
  await field('Parallel tracks','1',tool('Build'));
  const stationNameField = () => run("!!document.querySelector('section[aria-label=Build] input[type=text]')");
  const localStationName = await run(`(async () => {
    const {createProjection} = await import('./geometry.js');
    const {stationAreaName} = await import('./station-names.js');
    const canvas = document.querySelector('.map');
    const projection = createProjection({lat:38.9072,lon:-77.0369},.024,canvas.clientWidth,canvas.clientHeight);
    return stationAreaName(projection.unproject({x:575,y:300}),window.railwayMap.readTile);
  })()`);
  assert.ok(!localStationName.includes('°'),'The station location has a nearby offline place name');
  assert.equal(await stationNameField(),false,'Basic Build hides the station name field');
  assert.equal(await advancedIsOn(),false,'Advanced starts with the switch off');
  for (const [name,start,end] of [['West Station',297,303],['',572,578]]) {
    if (name) {
      await toggleBuildAdvanced();
      assert.equal(await advancedIsOn(),true);
      assert.ok(await stationNameField(),'Advanced reveals the station name field');
      await field('Platform width','wide',tool('Build'));
      await field('Station name',name,tool('Build'));
    } else {
      await toggleBuildAdvanced();
      assert.equal(await advancedIsOn(),false);
      assert.equal(await stationNameField(),false,'Turning Advanced off hides the station name field again');
    }
    await mapClick(start,300);
    await mapMove(start+40,300);
    assert.ok(await run(`
      !document.querySelector('.track-readout').hidden &&
      document.querySelector('.track-readout').classList.contains('too-tight')
    `),'The station readout warns when endpoints are too far apart');
    await mapClick(start+40,300);
    assert.match(await run("document.querySelector('#notice').textContent"), /98 ft to 3,937 ft/);
    await mapMove(end,300);
    assert.ok(await run(`
      !document.querySelector('.track-readout').hidden &&
      !document.querySelector('.track-readout').classList.contains('too-tight') &&
      /^[\\d,]+ ft · Platform tracks: 40 mph$/.test(document.querySelector('.track-readout').textContent)
    `),'The station preview shows the measured length beside the pointer');
    await mapClick(end,300);
    await waitFor('.placement:not([hidden]):not(:has(button))');
    assert.match(await run("document.querySelector('#notice').textContent"), /Added to/);
    assert.match(await run("document.querySelector('.placement').textContent"), /station start point/);
  }
  await click('Track',tool('Build'));
  assert.ok(await run(`
    document.querySelector('.map').classList.contains('placing') &&
    ![...document.querySelectorAll('section[aria-label=Build] button')].some(button => button.textContent === 'Place on map')
  `),'The Track tab enables placement automatically');
  await run(`(() => {
    const ctx = document.querySelector('.map').getContext('2d');
    const arc = ctx.arc;
    window.hoverDots = [];
    ctx.arc = function (x,y,radius,...args) {
      if (this.globalAlpha === .5) window.hoverDots.push(radius);
      return arc.call(this,x,y,radius,...args);
    };
    window.restoreHoverProbe = () => { ctx.arc = arc; };
  })()`);
  await mapMove(303,300);
  const hoverDots = await run('new Promise(resolve => requestAnimationFrame(() => resolve(window.hoverDots)))');
  assert.ok(hoverDots.includes(5),'A larger translucent dot appears before clicking a snapped track end');
  await run('window.restoreHoverProbe()');
  await mapClick(303,300);
  const previewUpdates = await run(`(async () => {
    const canvas = document.querySelector('.map');
    const readout = document.querySelector('.track-readout');
    const rect = canvas.getBoundingClientRect();
    let changes = 0;
    const countChanges = records => { changes += records.length; };
    const updates = new MutationObserver(countChanges);
    updates.observe(readout,{childList:true});
    try {
      for (let x = 350; x < 366; x++) {
        canvas.dispatchEvent(new PointerEvent('pointermove',{clientX:rect.left+x,clientY:rect.top+300}));
      }
      await new Promise(requestAnimationFrame);
      countChanges(updates.takeRecords());
      return {changes,left:readout.offsetLeft};
    } finally { updates.disconnect(); }
  })()`);
  assert.deepEqual(previewUpdates,{changes:1,left:379},'A burst of pointer events builds only the latest preview');
  await mapMove(303,305);
  const tight = await run(`(() => {
    const readout = document.querySelector('.track-readout');
    return {text:readout.textContent,visible:!readout.hidden,color:getComputedStyle(readout).backgroundColor,
      left:readout.offsetLeft,top:readout.offsetTop};
  })()`);
  assert.ok(tight.visible);
  assert.match(tight.text,/^[\d,]+ ft · Curve \d+% · Curve limit \d+ mph$/);
  assert.ok(Number(tight.text.match(/(\d+) mph/)[1]) < 21,'Tight curves have a lower estimated speed than a 100 m radius');
  assert.equal(tight.color,'rgb(162, 37, 45)');
  assert.deepEqual([tight.left,tight.top],[317,319]);
  await mapMove(460,300);
  assert.ok(await run(`
    !document.querySelector('.track-readout').hidden &&
    !document.querySelector('.track-readout').classList.contains('too-tight') &&
    /^\\d+\\.\\d+ mi · No curve limit$/.test(document.querySelector('.track-readout').textContent)
  `),'The straight preview has no curve speed limit and uses the normal color');
  await mapClick(572,300);
  const constructionShortcut = (redo = false) => run(`window.dispatchEvent(new KeyboardEvent('keydown',{
    key:${redo ? "'Z'" : "'z'"},ctrlKey:true,shiftKey:${redo},cancelable:true,
  }))`);
  assert.ok(await run(`
    document.querySelector('.track-readout').hidden &&
    document.querySelector('.placement').textContent.includes('start point')
  `),'Finishing a track immediately readies the next placement');
  await click('Station',tool('Build'));
  await mapClick(297,304);
  await mapClick(303,304);
  await waitFor('.placement:not([hidden]):not(:has(button))');
  await click('Projects','.toolbar');
  await click('Details',tool('Projects'));
  assert.equal(await run(`[...document.querySelectorAll('section[aria-label=Projects] .entry strong')]
    .filter(node => node.textContent === 'West Station').length`),2,'Nearby stations use the same project item name');
  await click('Projects','.toolbar');
  await constructionShortcut();
  await click('Track',tool('Build'));
  await mapClick(303,300);
  await mapClick(572,300);
  assert.match(await run("document.querySelector('#notice').textContent"),/15 ft.*vertical clearance/);
  await run("document.querySelector('.placement button').click()");
  await constructionShortcut();
  assert.match(await run("document.querySelector('#notice').textContent"),/change undone/);
  await constructionShortcut(true);
  assert.match(await run("document.querySelector('#notice').textContent"),/change redone/);
  await field('Parallel tracks','2',tool('Build'));
  await mapClick(360,400);
  await mapClick(420,400);
  await mapClick(500,400);
  await mapClick(570,400);
  await run("document.querySelector('[aria-label=\"Add crossover\"]').click()");
  await mapMove(390,400);
  assert.ok(await run(`(() => {
    const canvas = document.querySelector('.map');
    const dpi = canvas.width/canvas.clientWidth;
    const pixels = canvas.getContext('2d').getImageData(
      Math.floor(382*dpi),Math.floor(394*dpi),Math.ceil(16*dpi),Math.ceil(12*dpi)).data;
    return pixels.some((red,index) => index % 4 === 0 && red > 200 &&
      pixels[index+1] > 160 && pixels[index+2] < 145);
  })()`),'Hovering over double track shows the crossover preview');
  await mapClick(390,400);
  assert.match(await run("document.querySelector('#notice').textContent"),/Added to/);
  await run("document.querySelector('section[aria-label=Build] [aria-label=\"Delete\"]').click()");
  await mapClick(390,400);
  assert.match(await run("document.querySelector('#notice').textContent"),/Removed from the draft/);
  for (let index = 0; index < 4; index++) await constructionShortcut();
  await click('Track',tool('Build'));
  await field('Parallel tracks','2',tool('Build'));
  await mapClick(360,400);
  await mapClick(570,400);
  await click('Station',tool('Build'));
  await field('Parallel tracks','4',tool('Build'));
  assert.deepEqual(await run(`['Parallel tracks','Platforms'].map(name => [...document.querySelectorAll('section[aria-label=Build] label')]
    .find(label => label.firstElementChild?.textContent === name).querySelector('input').max)`),['4','5']);
  await mapClick(590,400);
  await mapClick(570,400);
  assert.deepEqual(await run(`(() => {
    const label = [...document.querySelectorAll('section[aria-label=Build] label')]
      .find(label => label.firstElementChild?.textContent === 'Station track group');
    const control = label.querySelector('select');
    return [control.selectedOptions[0].text,[...control.options].map(option => option.text)];
  })()`),['Tracks 2–3',['Tracks 1–2','Tracks 2–3','Tracks 3–4']]);
  await field('Station track group','2',tool('Build'));
  await click('Place station',tool('Build'));
  await waitFor('.placement:not([hidden]):not(:has(button))');
  assert.match(await run("document.querySelector('#notice').textContent"), /Added to/);
  await constructionShortcut();
  await constructionShortcut();
  await click('Track',tool('Build'));
  if (!await advancedIsOn()) await toggleBuildAdvanced();
  await field('Parallel tracks','6',tool('Build'));
  await mapClick(360,400);
  await mapClick(570,400);
  await click('Station',tool('Build'));
  assert.equal(await run(`[...document.querySelectorAll('section[aria-label=Build] label')]
    .find(label => label.firstElementChild?.textContent === 'Parallel tracks').querySelector('input').value`),'4');
  await field('Station name','',tool('Build'));
  await field('Parallel tracks','2',tool('Build'));
  await mapClick(570,400);
  assert.ok(await run(`![...document.querySelectorAll('section[aria-label=Build] h3')]
    .some(heading => heading.textContent === 'Start connections')`),'Snapping to a multi-track start needs no Build controls');
  await mapMove(575,407);
  assert.ok(await run(`
    !document.querySelector('.track-readout').hidden &&
    document.querySelector('.track-readout').classList.contains('too-tight') &&
    document.querySelector('.track-readout').textContent.includes('Curve')
  `),'A tight station curve warns beside the pointer');
  await mapClick(575,407);
  assert.match(await run("document.querySelector('#notice').textContent"), /Station curve is too tight/);
  await run("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  await mapClick(590,400);
  await mapClick(570,400);
  await field('Track pair','3',tool('Build'));
  await click('Place station',tool('Build'));
  await waitFor('.placement:not([hidden]):not(:has(button))');
  assert.match(await run("document.querySelector('#notice').textContent"), /Added to/);
  await constructionShortcut();
  await click('Track',tool('Build'));
  await field('Parallel tracks','1',tool('Build'));
  await mapClick(690,400);
  await mapClick(570,400);
  assert.ok(await run(`[...document.querySelectorAll('section[aria-label=Build] h3')]
    .some(heading => heading.textContent === 'End connections')`));
  await field('New track 1','6',tool('Build'));
  await click('Place track',tool('Build'));
  assert.match(await run("document.querySelector('#notice').textContent"), /Added to/);
  await constructionShortcut();
  await field('Parallel tracks','2',tool('Build'));
  await mapClick(690,400);
  await mapClick(570,400);
  assert.equal(await run(`[...document.querySelectorAll('section[aria-label=Build] option')]
    .filter(option => /^Tracks /.test(option.textContent)).map(option => option.textContent).join(',')`),
    'Tracks 1–2,Tracks 2–3,Tracks 3–4,Tracks 4–5,Tracks 5–6');
  await field('Track pair','1',tool('Build'));
  await click('Place track',tool('Build'));
  assert.match(await run("document.querySelector('#notice').textContent"), /Added to/);
  await constructionShortcut();
  await field('Parallel tracks','3',tool('Build'));
  await mapClick(690,400);
  await mapClick(570,400);
  assert.equal(await run(`[...document.querySelectorAll('section[aria-label=Build] option')]
    .filter(option => /^Tracks /.test(option.textContent)).map(option => option.textContent).join(',')`),
    'Tracks 1–3,Tracks 2–4,Tracks 3–5,Tracks 4–6');
  await field('Track group','2',tool('Build'));
  await click('Place track',tool('Build'));
  assert.match(await run("document.querySelector('#notice').textContent"), /Added to/);
  await constructionShortcut();
  await constructionShortcut();
  await field('Parallel tracks','1',tool('Build'));
  await mapClick(460,340);
  await mapMove(520,340);
  assert.ok(await run("!document.querySelector('.track-readout').hidden"));
  await run("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
  assert.ok(await run(`
    document.querySelector('.track-readout').hidden && document.querySelector('.map').classList.contains('placing')
  `),'Escape clears the current track without leaving Track mode');
  await click('Projects','.toolbar');
  await field('New project name','Second project',tool('Projects'));
  await click('Create',tool('Projects'));
  const projectStrokes = await run(`(() => {
    const canvas = document.querySelector('.map');
    const ctx = canvas.getContext('2d');
    const stroke = ctx.stroke;
    const drawImage = ctx.drawImage;
    const project = document.querySelector('section[aria-label=Build] select');
    const otherProject = project.value;
    const originalProject = [...project.options].find(option => option.value && option.value !== 'none' && option.value !== otherProject).value;
    const strokes = [];
    ctx.stroke = function (...args) {
      if (this.strokeStyle === '#c4ced5') strokes.push(this.globalAlpha);
      return stroke.apply(this,args);
    };
    ctx.drawImage = function (...args) {
      if (this.globalAlpha < 1) strokes.push(this.globalAlpha);
      return drawImage.apply(this,args);
    };
    try {
      return [otherProject,originalProject,otherProject,originalProject].map(id => {
        strokes.length = 0;
        project.value = id;
        project.dispatchEvent(new Event('change'));
        return [...new Set(strokes)];
      });
    } finally {
      ctx.stroke = stroke;
      ctx.drawImage = drawImage;
    }
  })()`);
  assert.deepEqual(projectStrokes,[[.35],[1],[.35],[1]],'Changing projects dims and restores the previous project track');
  await click('×',tool('Build'));
  assert.ok(await run("!document.querySelector('.map').classList.contains('placing')"));
  await click('All projects',tool('Projects'));
  await click('Details',tool('Projects'));
  const draftItems = () => run("document.querySelectorAll('section[aria-label=Projects] .entry').length");
  assert.equal(await draftItems(),3);
  await click('Remove',tool('Projects'));
  assert.equal(await draftItems(),2);
  await constructionShortcut();
  assert.equal(await draftItems(),3);
  await constructionShortcut(true);
  assert.equal(await draftItems(),2);
  await constructionShortcut();
  assert.ok(await run(`!document.querySelector('section[aria-label=Projects]').textContent.includes('$')`));
  await click('Build project',tool('Projects'));
  assert.match(await run("document.querySelector('#notice').textContent"), /Project built/);
  await constructionShortcut();
  assert.equal(await draftItems(),3);
  await constructionShortcut(true);
  assert.ok(await run(`![...document.querySelectorAll('section[aria-label=Projects] button')]
    .some(button => button.textContent === 'Build project')`),'Redo finishes construction again');
  await click('Trains','.toolbar');
  assert.ok(await run(`!document.querySelector('section[aria-label=Trains]').textContent.includes('$')`));
  const carCounter = await run(`(() => {
    const row = document.querySelector('section[aria-label=Trains] .entry');
    const input = row.querySelector('input');
    const [minus,plus] = row.querySelectorAll('.number-step');
    const shiftClick = button => button.dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}));
    const values = [input.valueAsNumber];
    plus.click();
    values.push(input.valueAsNumber);
    shiftClick(plus);
    values.push(input.valueAsNumber);
    shiftClick(plus);
    values.push(input.valueAsNumber);
    shiftClick(minus);
    values.push(input.valueAsNumber);
    shiftClick(minus);
    values.push(input.valueAsNumber);
    return {
      values,
      dimensions:[...input.closest('.integer-field').querySelectorAll('input,button')]
        .map(node => [node.offsetWidth,node.offsetHeight]),
      besideName:row.querySelector('strong').getBoundingClientRect().right <=
        input.closest('.integer-field').getBoundingClientRect().left,
    };
  })()`);
  assert.deepEqual(carCounter.values,[2,3,13,16,6,2]);
  assert.ok(carCounter.besideName);
  const [[trainInputWidth,trainInputHeight],...trainSteppers] = carCounter.dimensions;
  const [[buildInputWidth,buildInputHeight],...buildSteppers] = counterDimensions;
  assert.ok(trainInputWidth < buildInputWidth,'Only the Trains tool uses the narrower number box');
  assert.equal(trainInputHeight,buildInputHeight);
  assert.deepEqual(trainSteppers,buildSteppers);
  await field('Cars','4',tool('Trains'));
  await click('Add',tool('Trains')+' .entry');
  await click('Custom',tool('Trains'));
  await field('Engine','hybrid-commuter',tool('Trains'));
  await field('Trainset name (optional)','Harbor Commuter',tool('Trains'));
  await field('Class','business',tool('Trains'));
  await click('Add car',tool('Trains'));
  await field('Car 3','cafe',tool('Trains'));
  await field('Number of cars','4',tool('Trains'));
  assert.equal(await run("document.querySelectorAll('section[aria-label=Trains] .entry').length"),3);
  await field('Number of cars','3',tool('Trains'));
  assert.equal(await run("document.querySelectorAll('section[aria-label=Trains] .entry').length"),2);
  await click('Add to fleet',tool('Trains'));
  await click('Fleet',tool('Trains'));
  assert.match(await run("document.querySelector('section[aria-label=Trains]').textContent"),/Harbor Commuter.*Single Decker · Business, Cafe/);
  await click('Catalog',tool('Trains'));
  await click('Routes','.toolbar');
  await click('Create route',tool('Routes'));
  await field('Route name','Future Line',tool('Routes'));
  await click('Save route',tool('Routes'));
  assert.match(await run("document.querySelector('section[aria-label=Routes] .entry').textContent"),/Future Line.*0 stops/);
  await click('Manage',tool('Routes'));
  await click('Identity',tool('Routes'));
  const branchGroupOptions = () => run(`(() => {
    const group = document.querySelector('.route-group-select');
    return {options:[...group.options].map(option => option.text),selected:group.selectedOptions[0].text};
  })()`);
  assert.deepEqual(await branchGroupOptions(),{
    options:['No branch group','Create branch group'],selected:'No branch group',
  });
  assert.ok(await toolFits('Routes'),'The route identity form fits when opened');
  assert.ok(await run(`[...document.querySelectorAll('section[aria-label=Routes] select, section[aria-label=Routes] input[type=text]')]
    .every(control => {
      const style = getComputedStyle(control);
      return parseFloat(style.paddingTop) < 4 && style.borderRadius === '4px' && style.width === '96px';
    })`),'Route dropdowns and text boxes share a compact width and corner radius');
  assert.equal(await run(`getComputedStyle(document.querySelector('.route-group-select option:checked'),
    '::checkmark').display`),'none','Dropdown menus hide the checkmark beside the selected option');
  await field('Branch group','create',tool('Routes'));
  await field('Branch group name','North Corridor',tool('Routes'));
  assert.ok(await toolFits('Routes'),'The route editor fits with the new group name field');
  const palette = await run(`(() => {
    const grid = document.querySelector('.route-palette');
    const swatches = [...grid.querySelectorAll('.route-swatch')];
    const custom = grid.querySelector('.route-custom-color');
    const editor = document.querySelector('.route-color-picker');
    const picker = editor.querySelector('.route-color-hex');
    const icon = custom.querySelector('svg');
    const center = element => {
      const {x,y,width,height} = element.getBoundingClientRect();
      return [x+width/2,y+height/2];
    };
    const centeredBlackIcon = getComputedStyle(icon).fill === 'rgb(0, 0, 0)' &&
      center(icon).every((coordinate,index) => Math.abs(coordinate-center(custom)[index]) < 1);
    const tops = [...swatches,custom].map(button => button.getBoundingClientRect().top);
    const rowSizes = [...new Set(tops)].map(top => tops.filter(value => value === top).length);
    const white = swatches.find(button => button.getAttribute('aria-label') === 'White (#FFFFFF)');
    const whitePaint = getComputedStyle(white).backgroundColor;
    const preview = document.querySelector('.route-symbol-preview');
    const initialPreview = preview.toDataURL();
    white.click();
    const presetSelected = white.getAttribute('aria-pressed') === 'true';
    const presetPreview = preview.toDataURL();
    custom.click();
    const pickerOpened = !editor.hidden && picker.value === '#FFFFFF';
    picker.value = 'invalid';
    picker.dispatchEvent(new Event('input'));
    const ok = [...editor.querySelectorAll('button')].find(button => button.textContent === 'OK');
    const invalidDisabled = ok.disabled;
    picker.value = '#123456';
    picker.dispatchEvent(new Event('input'));
    return {
      rowSizes,
      distinctColors:new Set(swatches.map(button => getComputedStyle(button).backgroundColor)).size,
      customAtEnd:grid.lastElementChild.contains(custom),
      whitePaint,presetSelected,pickerOpened,centeredBlackIcon,
      confirmedOnly:initialPreview !== presetPreview && presetPreview === preview.toDataURL() &&
        white.getAttribute('aria-pressed') === 'true',
      invalidDisabled,
    };
  })()`);
  assert.deepEqual(palette,{
    rowSizes:[8,8,8,8],distinctColors:31,customAtEnd:true,whitePaint:'rgb(255, 255, 255)',
    presetSelected:true,pickerOpened:true,centeredBlackIcon:true,confirmedOnly:true,invalidDisabled:true,
  });
  const routeColorsStorageKey = JSON.stringify(`route-colors:${(await store.load(1)).id}`);
  assert.ok(await run(`(() => {
    const editor = document.querySelector('.route-color-picker');
    const preview = document.querySelector('.route-symbol-preview');
    const previous = preview.toDataURL();
    [...editor.querySelectorAll('button')].find(button => button.textContent === 'OK').click();
    if (!editor.hidden || preview.toDataURL() === previous) return false;
    const section = document.querySelector('details.route-custom-colors');
    const swatch = section.querySelector('button[aria-label="Custom color #123456"]');
    if (section.hidden || !section.open || swatch?.getAttribute('aria-pressed') !== 'true') return false;
    const summary = section.querySelector('summary');
    summary.click();
    if (section.open) return false;
    summary.click();
    const key = ${routeColorsStorageKey};
    return section.open && swatch.getClientRects().length > 0 &&
      JSON.parse(localStorage.getItem(key)).includes('#123456');
  })()`),'A confirmed custom color appears before saving the route and can be collapsed');
  const customDelete = await run(`(() => {
    const editor = document.querySelector('.route-color-picker');
    const picker = editor.querySelector('.route-color-hex');
    document.querySelector('.route-custom-color').click();
    picker.value = '#654321';
    picker.dispatchEvent(new Event('input'));
    [...editor.querySelectorAll('button')].find(button => button.textContent === 'OK').click();
    const swatch = document.querySelector('[aria-label="Custom color #654321"]');
    const key = ${routeColorsStorageKey};
    const openMenu = () => swatch.dispatchEvent(new MouseEvent('contextmenu',{
      bubbles:true,cancelable:true,button:2,clientX:120,clientY:140,
    }));
    openMenu();
    const menu = document.querySelector('.cursor-delete-menu');
    const remove = menu.querySelector('button');
    const {left,top} = menu.getBoundingClientRect();
    const opened = {hidden:menu.hidden,intact:swatch.isConnected && JSON.parse(localStorage.getItem(key)).includes('#654321'),
      left,top,text:remove.textContent,color:getComputedStyle(remove).color};
    remove.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    const cancelled = menu.hidden && swatch.isConnected;
    openMenu();
    remove.click();
    const stored = JSON.parse(localStorage.getItem(key));
    document.querySelector('[aria-label="Custom color #123456"]').click();
    return {opened,cancelled,deleted:menu.hidden && !swatch.isConnected && !stored.includes('#654321') && stored.includes('#123456')};
  })()`);
  assert.deepEqual(customDelete,{
    opened:{hidden:false,intact:true,left:132,top:156,text:'Delete',color:'rgb(255, 146, 155)'},
    cancelled:true,deleted:true,
  },'Right-click opens a menu and only clicking Delete removes the swatch');
  await field('Route name','Main Line',tool('Routes'));
  assert.ok(await run(`(() => {
    const header = document.querySelector('.route-editor-heading');
    return header.querySelector('h3').textContent === 'Main Line' &&
      header.querySelector('canvas').clientWidth === document.querySelector('.route-symbol-preview').clientWidth;
  })()`),'The route heading updates with the draft name and matches the preview size');
  const readPreview = () => run("document.querySelector('.route-symbol-preview').toDataURL()");
  const blankPreview = await readPreview();
  await field('Symbol text (optional)','A',tool('Routes'));
  const letterPreview = await readPreview();
  assert.notEqual(letterPreview,blankPreview);
  assert.deepEqual(await run(`(() => {
    const buttons = [...document.querySelectorAll('.route-symbol-options button')];
    buttons.find(button => button.dataset.shape === 'Diamond').click();
    return buttons.map(button => [button.getAttribute('aria-label'),button.getAttribute('aria-pressed')]);
  })()`),[['Circle','false'],['Hollow Circle','false'],['Square','false'],['Rounded Square','false'],['Diamond','true']]);
  assert.notEqual(await readPreview(),letterPreview);
  const whiteTextPreview = await readPreview();
  assert.deepEqual(await run(`(() => {
    const choices = [...document.querySelectorAll('.route-text-color-options button')];
    choices.find(button => button.dataset.textColor === 'black').click();
    return choices.map(button => button.getAttribute('aria-pressed'));
  })()`),['false','true']);
  assert.notEqual(await readPreview(),whiteTextPreview);
  await click('Stops',tool('Routes'));
  for (const name of ['West Station',localStationName]) {
    const id = await run(`[...document.querySelectorAll('select option')].find(e => e.textContent === ${JSON.stringify(name)}).value`);
    await field('Add stop',id,tool('Routes'));
    await click('Add',tool('Routes'));
  }
  await click('Service',tool('Routes'));
  const serviceHeadings = () => run(`[...document.querySelectorAll('.route-service-table thead th')]
    .map(cell => cell.querySelector('.route-demand-heading > span')?.textContent ?? cell.textContent)`);
  assert.deepEqual(await serviceHeadings(),
    ['Demand','Interval (min)','Cars per train']);
  assert.ok(await run("!!document.querySelector('.route-demand-heading > .info-button')"));
  assert.deepEqual(await run("[...document.querySelectorAll('.route-demand-name')].map(cell => cell.textContent)"),
    ['Peak','Moderate','Low','Minimal']);
  await click('i',tool('Routes'));
  assert.ok(await run(`(() => {
    const help = document.querySelector('.route-demand-help');
    const bars = [...help.querySelectorAll('.route-demand-chart > span')];
    const colors = new Set(bars.map(bar => getComputedStyle(bar).backgroundColor));
    const heights = new Set(bars.map(bar => bar.getBoundingClientRect().height));
    return !help.hidden && help.textContent.includes('06:30–09:30') && help.textContent.includes('21:30–00:30') &&
      colors.size === 4 && heights.size === 4 && bars.reduce((sum,bar) => sum+Number(bar.style.flexGrow),0) === 1440;
  })()`),'Demand info shows four levels across the full day in a color-coded chart');
  await click('i',tool('Routes'));
  assert.ok(await run(`(() => {
    const picker = document.querySelector('.route-train-type');
    const types = [...picker.options].map(option => option.value);
    const group = picker.querySelector('optgroup');
    return types.includes('diesel') && !types.includes('maglev') && group === picker.lastElementChild &&
      group.label === 'Custom' && group.querySelector('option').value.startsWith('custom:');
  })()`),'Purchased catalog types appear above the separate Custom group');
  await click('Fleet',tool('Trains'));
  await click('Buy trains',tool('Routes'));
  await click('Add',tool('Trains')+' .entry:nth-child(6)');
  await field('Train type','maglev',tool('Routes'));
  assert.ok(await run(`(() => {
    const cars = document.querySelector('[aria-label="Peak cars per train"]');
    const [,plus] = cars.closest('.integer-field').querySelectorAll('button');
    plus.click();
    return cars.step === '2' && cars.valueAsNumber === 6;
  })()`),'Purchased Maglev allows adding cars in pairs');
  const customType = await run("[...document.querySelector('.route-train-type').options].find(option => option.value.startsWith('custom:')).value");
  await field('Train type',customType,tool('Routes'));
  await click('Save route',tool('Routes'));
  assert.match(await run("document.querySelector('#notice').textContent"), /Route saved/);
  assert.ok(await run(`(async () => {
    await new Promise(requestAnimationFrame);
    const identity = document.querySelector('.route-list-identity');
    const symbol = identity.querySelector('canvas');
    const name = identity.querySelector('strong');
    const pixels = symbol.getContext('2d').getImageData(0,0,symbol.width,symbol.height).data;
    const painted = pixels.some((value,index) => index % 4 === 3 && value > 0);
    return painted && symbol.clientWidth === 60 && symbol.width === Math.round(symbol.clientWidth*devicePixelRatio) &&
      symbol.getAttribute('aria-label') === 'Route symbol A' && name.textContent === 'Main Line' &&
      symbol.getBoundingClientRect().right < name.getBoundingClientRect().left;
  })()`),'The route list shows a high-DPI symbol beside the name');
  await click('Create route',tool('Routes'));
  assert.deepEqual(await branchGroupOptions(),{
    options:['No branch group','Create branch group','North Corridor'],selected:'No branch group',
  });
  await field('Branch group','group:North Corridor',tool('Routes'));
  assert.equal((await branchGroupOptions()).selected,'North Corridor');
  assert.ok(await run(`(() => {
    const section = document.querySelector('.route-custom-colors');
    const swatch = section.querySelector('button[aria-label="Custom color #123456"]');
    swatch.click();
    return section.previousElementSibling.classList.contains('route-palette') &&
      section.querySelector('small').textContent === 'Custom colors' &&
      swatch.getAttribute('aria-pressed') === 'true';
  })()`),'The new route can reuse the saved custom swatch beneath the presets');
  assert.ok(await toolFits('Routes'),'The palette with saved colors fits without scrolling');
  await click('All routes',tool('Routes'));
  await click('Map','.toolbar');
  await run("document.querySelector('section[aria-label=Map] input').click()");
  await run("[...document.querySelectorAll('section[aria-label=Map] label')].find(label => label.textContent.trim() === 'Terrain relief').querySelector('input').click()");
  await toggleLayer('Land-use colors');
  assert.ok(await run(`(() => {
    const section = [...document.querySelectorAll('section[aria-label=Map] fieldset')]
      .find(group => group.querySelector('legend').textContent === 'Track');
    return [...section.querySelectorAll('label')].some(label =>
      label.textContent === 'Electrification and elevation labels' && label.querySelector('input').checked);
  })()`));
  await toggleLayer('Electrification and elevation labels');
  await toggleLayer('Electrification and elevation labels');
  assert.ok(await run("!!document.querySelector('.statusbar .track-key:not([hidden])')"));
  await toggleLayer('Track key');
  assert.ok(await run("document.querySelector('.track-key').hidden"));
  await field('Track key position','map',tool('Map'));
  await toggleLayer('Track key');
  assert.ok(await run("!!document.querySelector('#viewport > .track-key-box:not([hidden])')"));
  await click('Map','.toolbar');
  await click('Routes','.toolbar');
  await click('Settings','.toolbar');
  const settingSwitch = (label,operation) => run(`[...document.querySelectorAll('section[aria-label=Settings] label')]
    .find(item => item.textContent === ${JSON.stringify(label)}).querySelector('[role=switch]').${operation}`);
  const financesEnabled = () => settingSwitch('Finances','checked');
  const toggleFinances = () => settingSwitch('Finances','click()');
  const unitsSwitch = operation => run(`document.querySelector('[aria-label="Use imperial units"]').${operation}`);
  const unitMode = () => run(`[...document.querySelectorAll('.units-toggle span')]
    .find(label => getComputedStyle(label).fontWeight === '650').textContent`);
  assert.ok(await run(`(() => {
    const [metric,switchInput,imperial] = document.querySelector('.units-toggle').children;
    return metric.textContent === 'Metric' && imperial.textContent === 'Imperial' &&
      metric.getBoundingClientRect().right < switchInput.getBoundingClientRect().left &&
      switchInput.getBoundingClientRect().right < imperial.getBoundingClientRect().left;
  })()`),'Metric and Imperial flank the units switch');
  assert.equal(await unitsSwitch('checked'),true);
  assert.equal(await unitMode(),'Imperial');
  assert.match(await run("document.querySelector('section[aria-label=Trains] .entry').textContent"),/93 mph.*164 ft/);
  await unitsSwitch('click()');
  assert.equal(await unitMode(),'Metric');
  assert.match(await run("document.querySelector('section[aria-label=Trains] .entry').textContent"),/150 km\/h.*50 m/);
  assert.equal(await financesEnabled(),false);
  await toggleFinances();
  assert.equal(await financesEnabled(),true);
  assert.ok(await run(`(() => {
    const panel = document.querySelector('section[aria-label=Trains]');
    const action = panel.querySelector('.train-catalog-action');
    const tab = panel.querySelector('.tabs button');
    return action.textContent === 'Buy' && action.offsetHeight === tab.offsetHeight;
  })()`),'Finances changes Add to Buy and preserves the tab button sizing');
  await click('Buy',tool('Trains')+' .entry');
  await toggleFinances();
  assert.equal(await financesEnabled(),false);
  assert.equal(await run("document.querySelector('.train-catalog-action').textContent"),'Add');
  await toggleFinances();
  await field('Train assignment','trains',tool('Settings'));
  await click('Create autosave now',tool('Settings'));
  await waitFor('section[aria-label=Settings] .entry');
  assert.deepEqual(await run(`[...document.querySelectorAll('section[aria-label=Settings] .content > .map-credit:last-child a')]
    .map(link => link.href)`),[
    'https://www.openstreetmap.org/copyright',
    'https://catalog.data.gov/dataset/fs-national-forests-dataset-us-forest-service-proclaimed-forests',
    'https://www.geonames.org/',
  ]);
  assert.equal((await store.load(1)).routes.length,0,'The test route has not been saved manually');
  const reloaded = once(web,'did-finish-load',{signal:AbortSignal.timeout(10000)});
  await writeFile(reloadSignal,'desktop smoke reload');
  await reloaded;
  await waitFor('#viewport');
  await click('Settings','.toolbar');
  assert.equal(await financesEnabled(),true,'The Finances preference survives a reload');
  assert.equal(await unitsSwitch('checked'),false,'Metric units survive a reload');
  assert.equal(await unitMode(),'Metric','Settings shows the restored unit system');
  await click('Settings','.toolbar');
  await click('Stations','.toolbar');
  assert.match(await run("document.querySelector('section[aria-label=Stations] .entry').textContent"),/\d+ m · standard gauge/);
  await click('Stations','.toolbar');
  await click('Routes','.toolbar');
  assert.match(await run("document.querySelector('section[aria-label=Routes]').textContent"),/Main Line/);
  await click('Manage',tool('Routes'));
  for (const tab of ['Identity','Stops','Service']) {
    await click(tab,tool('Routes'));
    assert.deepEqual(await run(`(() => {
      const header = document.querySelector('.route-editor-heading');
      return [header.querySelector('h3').textContent,header.querySelector('canvas').clientWidth];
    })()`),['Main Line',60],tab + ' shows the route name and full-size symbol');
  }
  assert.deepEqual(await serviceHeadings(),
    ['Demand','Trains in operation','Cars per train']);
  assert.ok(await run(`(() => {
    const type = document.querySelector('.route-train-type');
    return type.value.startsWith('custom:') && [...type.options].filter(option => option.value === 'maglev').length === 1 &&
      document.querySelectorAll('.route-service-table select').length === 0;
  })()`),'The route chooses one fleet type regardless of how many matching trainsets are owned');
  const serviceCounter = await run(`(() => {
    const trains = document.querySelector('[aria-label="Peak train count"]');
    const [minus,plus] = trains.closest('.integer-field').querySelectorAll('button');
    plus.click();
    plus.click();
    minus.click();
    plus.click();
    return {width:trains.offsetWidth,height:trains.offsetHeight,value:trains.valueAsNumber};
  })()`);
  assert.deepEqual(serviceCounter,{width:trainInputWidth,height:trainInputHeight,value:3});
  await click('Save route',tool('Routes'));
  assert.equal((await store.load(1)).routes.length,0,'The reload checkpoint leaves the manual save intact');
  await click('Home','.toolbar');
  await waitFor('.slots');
  const saved = await store.load(1);
  assert.equal(saved.city.name,'Washington, D.C.');
  assert.equal(saved.stations.length,2);
  assert.deepEqual(saved.stations.map(station => station.platformSlots),[[1],[1]]);
  assert.deepEqual(saved.stations.map(station => station.platformWidth),['wide','wide']);
  assert.deepEqual(saved.stations.map(station => station.name),['West Station',localStationName]);
  assert.equal(saved.tracks.length,1);
  assert.deepEqual(saved.fleet.map(unit => unit.modelId),['diesel','custom','maglev','diesel']);
  assert.equal(saved.fleet[1].engine,'hybrid-commuter');
  assert.deepEqual(saved.fleet[1].consist,[{type:'single',seating:'business'},{type:'cafe',seating:null}]);
  assert.equal(saved.fleet[1].name,'Harbor Commuter');
  assert.equal(saved.budget,246400000,'Only the catalog purchase made with Finances enabled charges the balance');
  assert.equal(saved.financesEnabled,true);
  assert.equal(saved.units,'metric');
  assert.equal(saved.serviceAssignmentMode,'trains');
  assert.equal(saved.trackKeyPlacement,'map');
  assert.equal(saved.trackKeyVisible,true);
  assert.equal(saved.routes[0].name,'Main Line');
  assert.equal(saved.routes[0].shape,'Diamond');
  assert.equal(saved.routes[0].textColor,'black');
  assert.equal(saved.routes[0].color,'#123456');
  assert.equal(saved.routes[0].group,'North Corridor');
  assert.equal(saved.routes[0].demandServices.peak.cars,undefined);
  assert.equal(saved.routes[0].demandServices.peak.trainCount,3);
  assert.equal(saved.routes[0].trainType,customType);
  assert.equal(saved.routes[0].demandServices.peak.unitId,undefined);
  assert.deepEqual(saved.colors,['#123456']);
  assert.equal(saved.layers.tracks,false);
  assert.equal(saved.layers.terrain,false);
  assert.equal(saved.layers.landUse,false);
  assert.equal(saved.layers.counties,true);
  assert.equal(saved.layers.zips,true);
  assert.equal((await store.load(1,'auto')).id,saved.id);
  const {newWorld} = await import('../src/railway.js');
  const {offsetPoint} = await import('../src/geometry.js');
  const infillWorld = newWorld(saved.city,'Infill station test');
  infillWorld.tracks.push({id:'existing-track',kind:'track',track:'standard',trackType:'standard',
    lanes:4,power:'third rail',elevation:'surface',
    points:[offsetPoint(saved.city,-500,0),offsetPoint(saved.city,500,0)]});
  await store.save(2,infillWorld);
  await click('Settings','.home');
  await click('Back','.launch');
  await waitFor('.slots');
  await click('Save 2Infill station test','.slots');
  await waitFor('#viewport');
  const center = await run(`(() => {
    const canvas = document.querySelector('.map');
    const x = canvas.clientWidth/2;
    const y = canvas.clientHeight/2;
    const rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new WheelEvent('wheel',{deltaY:-1500,clientX:rect.left+x,clientY:rect.top+y,cancelable:true}));
    return {x,y};
  })()`);
  await waitForZoom();
  await waitForTileReads();
  await click('Build','.toolbar');
  await click('Station',tool('Build'));
  await field('Parallel tracks','2',tool('Build'));
  await mapClick(center.x-30,center.y+4);
  assert.match(await run("document.querySelector('#notice').textContent"),/Choose a project in progress/);
  assert.ok(await run(`(() => {
    const notice = document.querySelector('#notice');
    const frames = notice.getAnimations()[0]?.effect.getKeyframes();
    return frames?.[0].transform === 'scale(1.18)' && frames.at(-1).opacity === '0';
  })()`),'Placement notices start large and fade after shrinking');
  await field('Project','',tool('Build'));
  await mapClick(center.x-30,center.y+4);
  assert.match(await run("document.querySelector('.placement').textContent"),/station end on the same track/);
  await mapMove(center.x+30,center.y-4);
  assert.ok(await run("!document.querySelector('.track-readout').hidden"));
  await mapClick(center.x+30,center.y-4);
  await field('Existing track group','2',tool('Build'));
  await click('Place station',tool('Build'));
  await click('Projects','.toolbar');
  await waitFor('section[aria-label=Projects] .entry');
  await click('Details',tool('Projects'));
  await click('Build project',tool('Projects'));
  assert.ok(await run(`(() => {
    const project = [...document.querySelectorAll('section[aria-label=Build] select')][0];
    return project.value === 'none' && project.options.length === 2;
  })()`),'A built project disappears from the station project selector');
  await click('Projects','.toolbar');
  await click('Stations','.toolbar');
  await click('Custom station',tool('Stations'));
  await field('Station length (ft)','1000',tool('Stations'));
  await field('Curve','45',tool('Stations'));
  await field('Parallel tracks','48',tool('Stations'));
  assert.ok(await run(`(() => {
    const panel = document.querySelector('section[aria-label=Stations]');
    const curve = [...panel.querySelectorAll('label')].find(label => label.firstElementChild?.textContent === 'Curve');
    const layout = panel.querySelector('.platform-layout');
    return !curve.querySelector('select').getClientRects().length &&
      layout.querySelectorAll('button').length === 49 && layout.scrollWidth <= layout.clientWidth;
  })()`),'The expanded station creator shows all 49 platform positions for 48 straight tracks');
  await field('Station name','Grand Terminal',tool('Stations'));
  await mapClick(115,center.y+120);
  assert.match(await run("document.querySelector('.placement').textContent"),/Move the pointer to aim/);
  await mapMove(175,center.y+120);
  const customStationReadout = () => run(`(() => {
    const readout = document.querySelector('.track-readout');
    return readout.hidden ? null : readout.textContent;
  })()`);
  assert.equal(await customStationReadout(),'1,000 ft · Platform tracks: 40 mph');
  await mapMove(155,center.y+165);
  assert.equal(await customStationReadout(),'1,000 ft · Platform tracks: 40 mph');
  await mapClick(155,center.y+165);
  await click('Projects','.toolbar');
  await waitFor('section[aria-label=Projects] .entry');
  await click('Details',tool('Projects'));
  await click('Build project',tool('Projects'));
  await click('Stations','.toolbar');
  await click('Projects','.toolbar');
  await click('Build','.toolbar');
  await click('Edit',tool('Build'));
  await mapClick(center.x-80,center.y);
  assert.match(await run("document.querySelector('section[aria-label=Build] .content').textContent"),/Edit track/);
  await field('Electrification','high-voltage',tool('Build'));
  await click('Apply changes',tool('Build'));
  assert.match(await run("document.querySelector('#notice').textContent"),/Track updated/);
  await mapClick(140,center.y+150);
  assert.match(await run("document.querySelector('section[aria-label=Build] .content').textContent"),/Edit station/);
  await field('Station name','Grand Terminal East',tool('Build'));
  await field('Electrification','third rail',tool('Build'));
  await click('Apply changes',tool('Build'));
  assert.match(await run("document.querySelector('#notice').textContent"),/Station updated/);
  await click('Home','.toolbar');
  await waitFor('.slots');
  const builtInfill = await store.load(2);
  assert.equal(builtInfill.tracks.length,4);
  assert.equal(builtInfill.stations.length,2);
  assert.equal(builtInfill.stations[0].lanes,2);
  assert.equal(builtInfill.stations[0].power,'third rail');
  const customStation = builtInfill.stations[1];
  assert.equal(builtInfill.tracks.find(track => track.id === 'existing-track').power,'high-voltage');
  assert.equal(customStation.name,'Grand Terminal East');
  assert.equal(customStation.power,'third rail');
  assert.equal(customStation.lanes,48);
  assert.equal(customStation.length,304.8);
  assert.equal(customStation.stationTurn,0);
  await run(`(async () => {
    const {drawBasemap} = await import('./basemap.js');
    const ctx = document.createElement('canvas').getContext('2d');
    let center;
    function repaint() {
      drawBasemap(ctx,{center,zoom:.5},120,100,{terrain:false,cities:false,counties:false},repaint);
    }
    window.testMapViewport = point => { center = point; repaint(); };
  })()`);
  const {mercator} = await import('../src/geometry.js');
  const circumference = mercator({lat:0,lon:180}).x*2;
  const chicago = {lat:41.8781,lon:-87.6298};
  async function checkTileReads(center,expected) {
    const start = tileRequests.length;
    await run(`window.testMapViewport(${JSON.stringify(center)})`);
    for (let attempt = 0; attempt < 100; attempt++) {
      if (tileRequests.slice(start).some(({bundle}) => bundle === expected)) break;
      await new Promise(resolve => setTimeout(resolve,50));
    }
    await waitForTileReads();
    const requests = tileRequests.slice(start);
    assert.ok(requests.some(({bundle}) => bundle === expected),'Requested detailed tiles for ' + expected);
    const origin = mercator(center);
    for (const {bundle,id} of requests) {
      const [column,row] = id.split(',').map(Number);
      const size = circumference / (bundle.endsWith('-regional') ? 4096 : 32768);
      const left = 60+(column*size-circumference/2-origin.x)*.5;
      const top = 50+(row*size-circumference/2+origin.y)*.5;
      assert.ok(left+size*.5 >= -128 && left <= 248 && top+size*.5 >= -128 && top <= 228,
        'Tile overlaps the viewport or its immediate margin');
    }
  }
  await checkTileReads(chicago,'chicago');
  await checkTileReads({lat:34.0522,lon:-118.2437},'los-angeles');
  await checkTileReads(chicago,'chicago');
  const boulevard = await run(`(async () => {
    const {drawBasemap} = await import('./basemap.js');
    const ctx = new OffscreenCanvas(120,100).getContext('2d');
    const camera = {center:{lat:38.9025892,lon:-77.039},zoom:.6};
    const layers = {terrain:false,cities:false,landUse:false,buildings:false,green:false,water:false};
    const asphalt = [72,95,112,255];
    const matches = pixel => asphalt.every((channel,index) => pixel[index] === channel);
    const paint = (roads,view = camera) => {
      ctx.clearRect(0,0,120,100);
      drawBasemap(ctx,view,120,100,{...layers,roads},() => {});
      return Array.from({length:11},(_,index) => matches(ctx.getImageData(60,45+index,1,1).data));
    };
    for (let attempt = 0; attempt < 100; attempt++) {
      const slice = paint(true);
      if (slice.some(Boolean)) {
        const widths = [.17,.19].map(zoom => paint(true,{center:{lat:38.9025329,lon:-77.039},zoom})
          .filter(Boolean).length);
        return {slice,hidden:paint(false),widths};
      }
      await new Promise(resolve => setTimeout(resolve,30));
    }
    return {slice:[],hidden:[]};
  })()`);
  assert.deepEqual(boulevard.slice,Array(11).fill(true),'Parallel K Street carriageways form a continuous surface');
  assert.ok(boulevard.hidden.every(value => !value),'The Roads toggle hides the close-up road surface');
  assert.ok(boulevard.widths.every(width => width > 0) && Math.abs(boulevard.widths[0]-boulevard.widths[1]) <= 2,
    'Roads keep the same color and scale smoothly across the old style cutoff');
  assert.ok(maxActiveReads <= 6,'Map reads are concurrency limited');
  assert.deepEqual(errors,[]);
  console.log('Electron smoke test passed');
  window.destroy();
}).then(async () => {
  if (directory) await rm(directory, {recursive:true, force:true});
  app.exit(0);
}).catch(async error => {
  console.error(error);
  if (directory) await rm(directory, {recursive:true, force:true}).catch(() => {});
  app.exit(1);
});
