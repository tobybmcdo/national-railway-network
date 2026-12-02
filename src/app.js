import { buildProject, buyTrain, catalog, cities, newWorld, pathLength, projectCost } from './railway.js';
import { closestEndpoint, createProjection, mercator, geographic, overlapsTrackAtSameElevation, stationGeometry, trackCurvePercent, trackLaneMapping, trackSectionGeometry } from './geometry.js';
import { compileServices, getActiveTrains, servicePeriods, validateRoute } from './simulation.js';
import { drawMap, layerOptions } from './map.js';
import { clearMapTiles, landUseStyles } from './basemap.js';
import { boundaryLayers, mapLayerEnabled } from './geography-layers.js';
import { findToolPosition, toolGap } from './tool-layout.js';

const app = document.querySelector('#app');
const notice = document.querySelector('#notice');
const saves = window.railwaySaves;
const money = new Intl.NumberFormat('en-US', { style:'currency', currency:'USD', maximumFractionDigits:0 });
const speeds = [0,1,5,20];
const routeColorPresets = [
  ['Signal Red','#d62f3a'], ['Coral','#fa7167'], ['Burnt Orange','#b84c18'], ['Tangerine','#f28b24'],
  ['Amber','#ffc145'], ['Mustard','#a68416'], ['Chartreuse','#b8d94b'], ['Leaf Green','#429a35'],
  ['Forest Green','#196441'], ['Mint','#69ddb2'], ['Jade','#008c73'], ['Deep Teal','#006a78'],
  ['Turquoise','#24c8d2'], ['Sky Blue','#67b9f5'], ['Azure','#207dcf'], ['Royal Blue','#344dbd'],
  ['Navy','#243264'], ['Periwinkle','#9298f3'], ['Violet','#7844ba'], ['Plum','#69265d'],
  ['Magenta','#bd3594'], ['Rose Pink','#f18aba'], ['Slate','#647287'], ['White','#ffffff'],
  ['Black','#000000'], ['Grey','#808080'], ['Red','#ff0000'], ['Orange','#ff8000'],
  ['Yellow','#ffff00'], ['Green','#00c000'], ['Blue','#0000ff'],
];
const tools = ['Projects','Build','Trains','Stations','Routes','Population','Metrics','Finances','Map','Settings','Help'];
const windows = new Map();
let slots = [];
let world, slot, canvas, viewport, budget, clock, hint, trackReadout, camera;
let schedules = [];
let speed = 0;
let placement = null;
let preview = null;
let hoveredConnection = null;
let selectedProject;
const buildUndo = [];
const buildRedo = [];
let zIndex = 0;
let noticeTimer;
let loading = false;
let repaintFrame = 0;
let mapInteracting = false;
let mapInteractionTimer = 0;

function element(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key,value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value;
    else if (value != null) node.setAttribute(key,value);
  }
  node.append(...children.flat().filter(child => child != null));
  return node;
}
const div = (style,...children) => element('div',{class:style},...children);
const p = text => element('p',{},text);
const small = text => element('small',{},text);
const title = text => element('h3',{},text);
function tell(message) {
  clearTimeout(noticeTimer);
  notice.textContent = message;
  noticeTimer = setTimeout(() => { notice.textContent = ''; },4500);
}
function action(label, fn, options = {}) {
  const button = element('button',{type:'button',class:options.primary ? 'primary' : '',title:options.title,'aria-label':options.label},label);
  if (options.active != null) button.setAttribute('aria-pressed',options.active);
  button.disabled = !!options.disabled;
  button.addEventListener('click',async () => {
    try { await fn(); } catch (error) { tell(error.message); }
  });
  return button;
}
function input(type,value,attributes = {}) {
  const node = element('input',{type,...attributes});
  node.value = value ?? '';
  return node;
}
function select(values, value) {
  const node = element('select',{},values.map(option => {
    const [id,label] = Array.isArray(option) ? option : [option,option];
    return element('option',{value:id},String(label));
  }));
  if (value != null) node.value = value;
  return node;
}
const field = (label,control) => element('label',{class:'field'},element('span',{},label),control);
function toggle(label, checked, onChange) {
  const node = input('checkbox');
  node.checked = checked;
  node.addEventListener('change',() => onChange(node.checked));
  return element('label',{class:'row'},node,label);
}
async function readSlots() {
  slots = await Promise.all([1,2,3].map(async id => {
    try { return { id, world:await saves.load(id) ?? await saves.load(id,'auto') }; }
    catch (error) { return { id,error:error.message }; }
  }));
}

async function home() {
  cancelToolDrag?.();
  clearMapTiles();
  speed = 0;
  world = null;
  canvas = null;
  toolResize.disconnect();
  windows.clear();
  document.documentElement.dataset.theme = localStorage.getItem('appearance') ?? 'standard';
  await readSlots();
  const cards = slots.map(entry => action('',() => {
    if (entry.error) throw new Error(entry.error);
    if (entry.world) return startWorld(entry.id,entry.world);
    pickCity(entry.id);
  }));
  cards.forEach((card,index) => {
    const entry = slots[index];
    card.append(element('strong',{},`Save ${entry.id}`),small(entry.world?.name ?? (entry.error ? 'Unable to open' : 'Empty slot')));
  });
  const backdrop = element('img',{class:'home-map',src:'./basemap/home-map.png',alt:''});
  app.replaceChildren(element('section',{class:'launch home'},
    backdrop,
    element('h1',{},'National Railway Network'),
    element('section',{class:'tool'},
      div('content stack',div('row',
        action('New World',() => {
          const empty = slots.find(item => !item.world && !item.error);
          pickCity(empty?.id);
        },{primary:true}),
        action('Settings',showStartSettings),
        action('Tutorial',showTutorial)),
      div('slots',cards)))));
}
function showStartSettings() {
  const appearance = select([['standard','Standard'],['contrast','High contrast']],localStorage.getItem('appearance') ?? 'standard');
  appearance.addEventListener('change',() => {
    localStorage.setItem('appearance',appearance.value);
    document.documentElement.dataset.theme = appearance.value;
  });
  app.replaceChildren(element('section',{class:'launch'},element('h1',{},'Settings'),
    element('section',{class:'tool'},div('content stack',field('Appearance',appearance),action('Back',home)))));
}
function showTutorial() {
  app.replaceChildren(element('section',{class:'launch'},element('h1',{},'Tutorial'),
    element('section',{class:'tool'},div('content stack',
      p('Pick a starting city and create a world. In Build, place two stations, then connect their endpoints with a track. Open Projects to review the costs and build the project.'),
      p('Buy a diesel train with enough cars for your service and short enough to fit the platforms. Open Routes, add the stations in order, and assign the train to at least one operating period. Run the clock to see service on the map.'),
      action('Back',home)))));
}
function pickCity(initialSlot) {
  const choices = slots.filter(entry => !entry.world && !entry.error);
  if (!choices.length) {
    tell('All three save slots are occupied.');
    return;
  }
  let city = cities[0];
  const citySelect = select(cities.map((item,index) => [index,item.name]),0);
  const slotSelect = select(choices.map(entry => [entry.id,`Save ${entry.id}`]),initialSlot ?? choices[0].id);
  const name = input('text','',{maxlength:60,placeholder:'Use the starting city name'});
  const picker = element('canvas',{class:'map city-map','aria-label':'Map of starting cities'});
  app.replaceChildren(element('section',{class:'launch'},element('h1',{},'Pick your city'),picker,
    element('section',{class:'tool'},div('content stack',
      div('fields',field('Starting city',citySelect),field('Save slot',slotSelect),field('World name',name)),
      div('row',action('Back',home),action('Create World',async () => {
        if (loading) return;
        loading = true;
        try {
          const id = Number(slotSelect.value);
          const created = newWorld(city,name.value.trim() || city.name);
          await saves.save(id,created);
          startWorld(id,created);
        } finally { loading = false; }
      },{primary:true}))))));
  let pickerProjection;
  function draw() {
    const zoom = Math.min(picker.clientWidth/6800000,picker.clientHeight/4200000);
    pickerProjection = drawMap(picker,{center:{lat:38.8,lon:-96},zoom},null,{picker:true});
  }
  citySelect.addEventListener('change',() => { city = cities[Number(citySelect.value)]; });
  picker.addEventListener('click',event => {
    const rect = picker.getBoundingClientRect();
    const index = cities.findIndex(item => {
      const point = pickerProjection.project(item);
      return Math.hypot(point.x-event.clientX+rect.left,point.y-event.clientY+rect.top) < 14;
    });
    if (index >= 0) {
      city = cities[index];
      citySelect.value = index;
    }
  });
  draw();
  const resize = new ResizeObserver(() => {
    if (picker.isConnected) draw();
    else resize.disconnect();
  });
  resize.observe(picker);
}
function overviewZoom() {
  return Math.min(canvas.clientWidth/6800000,canvas.clientHeight/4100000);
}
function showUS(schedule = repaint) {
  camera = {center:{lat:38.8,lon:-96},zoom:overviewZoom()};
  schedule();
}
function startWorld(id, value, view) {
  slot = id;
  world = value;
  speed = 0;
  placement = null;
  preview = null;
  hoveredConnection = null;
  selectedProject = world.projects[0]?.id;
  buildUndo.length = 0;
  buildRedo.length = 0;
  toolResize.disconnect();
  windows.clear();
  camera = view ?? { center:world.city,zoom:.024 };
  schedules = compileServices(world);
  document.documentElement.dataset.theme = world.theme ?? localStorage.getItem('appearance') ?? 'standard';
  canvas = element('canvas',{class:'map','aria-label':'Rail network map'});
  viewport = div('',canvas);
  viewport.id = 'viewport';
  hint = div('placement');
  hint.hidden = true;
  trackReadout = div('track-readout');
  trackReadout.hidden = true;
  viewport.append(div('map-controls',
    action('+',() => zoomAt(1.6),{label:'Zoom in'}),
    action('−',() => zoomAt(.625),{label:'Zoom out'}),
    action('City',() => { camera = {center:world.city,zoom:.024}; repaint(); }),
    action('U.S.',showUS)
  ),hint,trackReadout);
  budget = element('span',{id:'budget'});
  clock = element('span',{id:'clock'});
  const speedButtons = speeds.map(rate => action(rate ? `${rate}×` : 'Pause',() => {
    speed = rate;
    speedButtons.forEach((button,index) => button.setAttribute('aria-pressed',rate === speeds[index]));
  },{active:rate === 0}));
  const toolbar = div('toolbar',action('Home',async () => {
    await saves.save(slot,world);
    await home();
  }),tools.map(name => Object.hasOwn(renderers,name)
    ? action(name,() => openTool(name))
    : element('button',{type:'button','aria-disabled':'true',title:'Coming soon'},name)));
  const status = div('statusbar',
    div('row',element('strong',{},world.name),budget),
    div('row',clock,speedButtons));
  app.replaceChildren(div('game',toolbar,viewport,status));
  bindMap();
  if (view || world.stations.length || world.tracks.length || world.projects.some(project => project.items.length)) repaint();
  else showUS();
}
function updateStatus() {
  const balance = money.format(world.budget);
  const day = Math.floor(world.clock/1440) + 1;
  const minute = Math.floor(world.clock)%1440;
  const time = `Day ${day} · ${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`;
  if (budget.textContent !== balance) budget.textContent = balance;
  if (clock.textContent !== time) clock.textContent = time;
}
function activeDraft() {
  return world.projects.find(project => project.id === selectedProject);
}
function queueRepaint() {
  if (!repaintFrame) repaintFrame = requestAnimationFrame(() => {
    repaintFrame = 0;
    repaint();
  });
}
function repaint() {
  if (repaintFrame) cancelAnimationFrame(repaintFrame);
  repaintFrame = 0;
  if (!canvas?.isConnected || !world) return;
  const current = new Map();
  const moment = world.clock % 1440;
  for (const entry of schedules) {
    const onDuty = moment >= entry.period.start && moment < entry.period.end;
    if (!current.has(entry.route.id) || onDuty) current.set(entry.route.id,entry);
  }
  drawMap(canvas,camera,world,{
    repaint,
    interacting:mapInteracting,
    drafts:activeDraft()?.items,preview,anchor:placement?.start?.laneMap ? undefined : placement?.start?.point,
    laneConnections:[placement?.start,placement?.end,hoveredConnection].filter(snap => snap?.laneMap),
    inactiveDrafts:windows.has('Build')
      ? world.projects.flatMap(project => project.id === selectedProject ? [] : project.items)
      : [],
    routes:[...current.values()],trains:getActiveTrains(schedules,world.clock),
  });
  updateStatus();
}
function zoomAt(factor,x = canvas.clientWidth/2,y = canvas.clientHeight/2,schedule = repaint) {
  const nextZoom = camera.zoom*factor;
  if (factor < 1 && nextZoom <= overviewZoom()) {
    if (camera.zoom !== overviewZoom() || camera.center.lat !== 38.8 || camera.center.lon !== -96) showUS(schedule);
    return;
  }
  const zoom = Math.min(4,nextZoom);
  if (zoom === camera.zoom) return;
  const center = mercator(camera.center);
  const dx = x-canvas.clientWidth/2;
  const dy = y-canvas.clientHeight/2;
  const focalShift = 1/camera.zoom-1/zoom;
  camera.center = geographic({
    x:center.x+dx*focalShift,
    y:center.y-dy*focalShift,
  });
  camera.zoom = zoom;
  schedule();
}
function bindMap() {
  let down;
  function markInteracting() {
    mapInteracting = true;
    clearTimeout(mapInteractionTimer);
    mapInteractionTimer = setTimeout(() => {
      mapInteractionTimer = 0;
      mapInteracting = false;
      repaint();
    },140);
  }
  function mouse(event) {
    const rect = canvas.getBoundingClientRect();
    return {x:event.clientX-rect.left,y:event.clientY-rect.top};
  }
  function mapPosition(point) {
    return createProjection(camera.center,camera.zoom,canvas.clientWidth,canvas.clientHeight).unproject(point);
  }
  function updatePreview(point) {
    if (!placement || placement.end) return;
    const position = mapPosition(point);
    if (placement.kind === 'station') {
      preview = {...placement,points:stationGeometry(position,placement.length,placement.heading)};
    } else {
      const {start,lanes} = placement;
      const target = snapped(position);
      if (start && samePoint(start.point,target.point)) clearPreview();
      else {
        hoveredConnection = target.item ? {...target,laneMap:trackLaneMapping(target,lanes,!start)} : null;
        if (start) {
          preview = {...placement,...trackSectionGeometry(start,target,lanes)};
          showTrackReadout(point);
        }
      }
    }
    queueRepaint();
  }
  canvas.addEventListener('wheel',event => {
    event.preventDefault();
    const point = mouse(event);
    markInteracting();
    zoomAt(Math.exp(-event.deltaY*.0015),point.x,point.y,queueRepaint);
    if (!down) updatePreview(point);
  },{passive:false});
  canvas.addEventListener('pointerdown',event => {
    if (event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    down = {...mouse(event),center:mercator(camera.center),moving:false};
  });
  canvas.addEventListener('pointermove',event => {
    const point = mouse(event);
    if (down) {
      const dx = point.x-down.x;
      const dy = point.y-down.y;
      if (down.moving || Math.hypot(dx,dy)>4) {
        down.moving = true;
        markInteracting();
        if (!placement?.end) clearPreview();
        camera.center = geographic({x:down.center.x-dx/camera.zoom,y:down.center.y+dy/camera.zoom});
        queueRepaint();
      }
    } else updatePreview(point);
  });
  canvas.addEventListener('pointerup',event => {
    if (down && !down.moving && placement) {
      try { place(mapPosition(mouse(event))); } catch (error) { tell(error.message); }
    }
    down = null;
  });
  function hidePreview() {
    if (placement?.end) return;
    clearPreview();
    queueRepaint();
  }
  canvas.addEventListener('pointerleave',hidePreview);
  canvas.addEventListener('pointercancel',() => { down = null; hidePreview(); });
}
function samePoint(a,b) {
  return a.lat === b.lat && a.lon === b.lon;
}
function showTrackReadout({x,y}) {
  const length = pathLength(preview.points);
  const curve = trackCurvePercent(preview);
  const label = length >= 1000 ? `${(length/1000).toFixed(2)} km` : `${Math.round(length)} m`;
  const percent = Number.isFinite(curve) ? `${Math.ceil(curve)}%` : '∞%';
  trackReadout.textContent = curve > 0 ? `${label} · Curve ${percent}` : label;
  trackReadout.classList.toggle('too-tight',curve > 100);
  trackReadout.hidden = false;
  const left = x+14+trackReadout.offsetWidth <= viewport.clientWidth ? x+14 : x-14-trackReadout.offsetWidth;
  const top = y+14+trackReadout.offsetHeight <= viewport.clientHeight ? y+14 : y-14-trackReadout.offsetHeight;
  trackReadout.style.left = Math.max(0,left)+'px';
  trackReadout.style.top = Math.max(0,top)+'px';
}
function snapped(point) {
  const items = [...world.stations,...world.tracks,...(activeDraft()?.items ?? [])];
  const candidates = items.filter(item => item.track === placement.track);
  const radius = Math.min(100,12/camera.zoom*Math.cos(point.lat*Math.PI/180));
  return closestEndpoint(point,candidates,radius,placement.lanes) ?? {point};
}
function startPlacement(data) {
  placement = data;
  clearPreview();
  updatePlacement();
}
function updatePlacement() {
  canvas.classList.toggle('placing',!!placement);
  hint.hidden = !placement;
  if (placement) {
    const message = placement.kind === 'station' ? 'Click the map to place the station.'
      : placement.end ? 'Choose the track connections in Build.'
      : placement.start ? 'Click the track end point.' : 'Click the track start point.';
    const cancel = placement.kind === 'station' || placement.start ? action('Cancel',cancelPlacement) : null;
    hint.replaceChildren(div('row',message,cancel));
  }
  repaint();
}
function clearPreview() {
  preview = null;
  hoveredConnection = null;
  trackReadout.hidden = true;
}
function cancelPlacement() {
  const hadConnection = placement?.start?.laneMap || placement?.end?.laneMap;
  if (placement?.kind === 'track') {
    delete placement.start;
    delete placement.end;
  } else placement = null;
  clearPreview();
  if (world) updatePlacement();
  if (hadConnection) refresh('Build');
}
function place(point) {
  if (placement.kind === 'station') {
    finishPlacement({points:stationGeometry(point,placement.length,placement.heading)});
    return;
  }
  if (placement.end) return;
  const end = snapped(point);
  const {start,lanes} = placement;
  if (!start) {
    hoveredConnection = null;
    if (needsLaneMapping(end,lanes)) end.laneMap = trackLaneMapping(end,lanes,true);
    placement.start = end;
    updatePlacement();
    if (end.laneMap) refresh('Build');
    return;
  }
  if (samePoint(start.point,end.point)) throw new Error('Choose two different points.');
  if (needsLaneMapping(end,lanes)) {
    end.laneMap = trackLaneMapping(end,lanes,false);
  }
  if (end.item?.lanes > 1) {
    hoveredConnection = null;
    placement.end = end;
    preview = {kind:'track',lanes,...trackSectionGeometry(start,end,lanes)};
    trackReadout.hidden = true;
    updatePlacement();
    refresh('Build');
    return;
  }
  finishTrack(end);
}
function needsLaneMapping(snap,lanes) {
  return !!snap?.item && (snap.item.lanes > 1 || lanes > 1);
}
function finishTrack(end) {
  const {start,lanes} = placement;
  for (const snap of [start,end]) {
    if (snap.laneMap && new Set(snap.laneMap).size < Math.min(lanes,snap.item.lanes)) {
      throw new Error('Connect to every available track before placing this section.');
    }
  }
  const geometry = trackSectionGeometry(start,end,lanes);
  if (start.laneMap || end.laneMap) {
    const selectedLanes = snap => snap.laneMap
      ? {itemId:snap.itemId,atStart:snap.atStart,lanes:snap.laneMap.slice()}
      : null;
    geometry.laneConnection = {start:selectedLanes(start),end:selectedLanes(end)};
  }
  finishPlacement(geometry);
}
function finishPlacement(geometry) {
  const {start,end,...data} = placement;
  const item = {...data,id:crypto.randomUUID(),...geometry};
  const overlap = item.kind === 'track' && overlapsTrackAtSameElevation(item,[
    ...world.tracks,...world.stations,...world.projects.flatMap(project => project.items),
  ]);
  const project = editConstruction(() => {
    const draft = activeDraft() ?? createProject();
    updateDraftItems(draft,[...draft.items,item]);
    return draft;
  });
  cancelPlacement();
  refresh('Build');
  refresh('Projects');
  tell(overlap ? `Added to ${project.name}. Tracks overlap at the same elevation.` : `Added to ${project.name}.`);
}
function createProject(name = `Project ${world.projects.length+1}`) {
  const project = {id:crypto.randomUUID(),name,items:[]};
  world.projects = [...world.projects,project];
  selectedProject = project.id;
  return project;
}
function updateDraftItems(project,items) {
  world.projects = world.projects.map(draft => draft === project ? {...draft,items} : draft);
}
function refresh(name) { windows.get(name)?.render(); }

function constructionSnapshot() {
  return {
    projects:world.projects,tracks:world.tracks.slice(),stations:world.stations.slice(),
    selectedProject,projectId:windows.get('Projects')?.state.projectId,
  };
}
function editConstruction(edit) {
  const before = constructionSnapshot();
  const balance = world.budget;
  const result = edit();
  buildUndo.push({before,after:constructionSnapshot(),cost:balance-world.budget});
  buildRedo.length = 0;
  return result;
}
function restoreConstruction(redo) {
  const from = redo ? buildRedo : buildUndo;
  const to = redo ? buildUndo : buildRedo;
  const change = from.at(-1);
  if (!change) return;
  const snapshot = redo ? change.after : change.before;
  const budget = world.budget + (redo ? -change.cost : change.cost);
  if (budget < 0) {
    tell('Insufficient funds to redo construction.');
    return;
  }
  if (change.cost) {
    try {
      schedules = compileServices({...world,tracks:snapshot.tracks,stations:snapshot.stations});
    } catch {
      tell('Undo would break a saved route.');
      return;
    }
    world.tracks = snapshot.tracks.slice();
    world.stations = snapshot.stations.slice();
  }
  world.projects = snapshot.projects;
  world.budget = budget;
  selectedProject = snapshot.selectedProject;
  const projects = windows.get('Projects')?.state;
  if (projects) {
    const previous = redo ? change.before : change.after;
    if (projects.projectId === previous.projectId || !world.projects.some(project => project.id === projects.projectId)) {
      projects.projectId = snapshot.projectId;
    }
    projects.confirmDiscard = null;
  }
  from.pop();
  to.push(change);
  cancelPlacement();
  for (const tool of ['Build','Projects','Stations','Routes']) refresh(tool);
  tell(redo ? 'Construction change redone.' : 'Construction change undone.');
}

const renderers = { Build:buildView,Projects:projectView,Trains:trainView,Stations:stationView,Routes:routeView,Map:mapView,Settings:settingsView };
let cancelToolDrag;
const toolBounds = () => ({width:viewport.clientWidth,height:viewport.clientHeight});
const toolRect = panel => ({
  x:panel.offsetLeft,y:panel.offsetTop,width:panel.offsetWidth,height:panel.offsetHeight,
});
function positionTool(panel, {x,y}) {
  panel.style.left = x+'px';
  panel.style.top = y+'px';
  panel.style.right = 'auto';
}
function limitToolResize() {
  if (cancelToolDrag) return;
  const panels = [...windows.values()].map(({panel}) => panel);
  const rects = panels.map(toolRect);
  const bounds = toolBounds();
  panels.forEach((panel,index) => {
    const rect = rects[index];
    let right = bounds.width;
    let bottom = bounds.height;
    for (const other of rects) {
      // Account for diagonal growth from the bottom-right resize handle.
      if (other.x >= rect.x+rect.width+toolGap && other.y+other.height+toolGap > rect.y) {
        right = Math.min(right,other.x-toolGap);
      }
      if (other.y >= rect.y+rect.height+toolGap &&
          other.x-toolGap < rect.x+rect.width && other.x+other.width+toolGap > rect.x) {
        bottom = Math.min(bottom,other.y-toolGap);
      }
    }
    panel.style.maxWidth = right-rect.x+'px';
    panel.style.maxHeight = bottom-rect.y+'px';
  });
}
function updateToolColumns(panel) {
  const content = panel.querySelector('.content');
  panel.classList.remove('compact-fields');
  if (content.querySelector('.fields') && content.scrollHeight > content.clientHeight) {
    panel.classList.add('compact-fields');
  }
}
const toolResize = new ResizeObserver(entries => {
  if (windows.size) limitToolResize();
  for (const {target} of entries) {
    if (target.isConnected) updateToolColumns(target);
  }
});
function closeTool(name) {
  const {panel} = windows.get(name);
  toolResize.unobserve(panel);
  panel.remove();
  windows.delete(name);
  if (name === 'Build') {
    placement = null;
    cancelPlacement();
  }
  if (windows.size) limitToolResize();
}
function fitTool(panel, occupied, bounds, preferred) {
  const {width,height} = toolRect(panel);
  const style = getComputedStyle(panel);
  const minimum = {width:parseFloat(style.minWidth),height:parseFloat(style.minHeight)};
  const position = findToolPosition({...preferred,width,height},minimum,occupied,bounds);
  if (!position) return null;
  panel.style.width = position.width+'px';
  panel.style.height = position.height+'px';
  positionTool(panel,position);
  return position;
}
function fitToolContent(panel,compact = false) {
  const content = panel.querySelector('.content');
  updateToolColumns(panel);
  if (!compact && content.scrollHeight <= content.clientHeight && content.scrollWidth <= content.clientWidth) return;
  const bounds = toolBounds();
  const current = toolRect(panel);
  const style = getComputedStyle(panel);
  const minWidth = parseFloat(style.minWidth);
  const minHeight = parseFloat(style.minHeight);
  const occupied = [...windows.values()].filter(other => other.panel !== panel).map(other => toolRect(other.panel));
  const edges = [0,bounds.width,...occupied.flatMap(rect => [rect.x-toolGap,rect.x+rect.width+toolGap])]
    .filter(edge => edge >= 0 && edge <= bounds.width);
  const widths = [...new Set([current.width,...edges.flatMap(left => edges.map(right => right-left))])]
    .filter(width => width >= minWidth && width <= bounds.width)
    .sort((a,b) => Math.abs(a-current.width)-Math.abs(b-current.width));
  const {width,maxWidth} = panel.style;
  panel.style.maxWidth = bounds.width+'px';
  content.style.flex = 'none';
  let position;
  let neededHeight = current.height;
  for (const columns of content.querySelector('.fields') ? [1,2] : [1]) {
    panel.classList.toggle('compact-fields',columns === 2);
    for (const candidate of widths) {
      panel.style.width = candidate+'px';
      const height = Math.max(minHeight,Math.ceil(content.getBoundingClientRect().height +
        panel.firstElementChild.getBoundingClientRect().height + panel.offsetHeight-panel.clientHeight));
      if (candidate === current.width) neededHeight = height;
      const preferred = {...current,width:candidate,height:compact ? height : Math.max(current.height,height)};
      const minimum = {width:candidate,height};
      if (content.scrollWidth <= content.clientWidth) {
        position = findToolPosition(preferred,minimum,occupied,bounds);
        if (position) break;
      }
    }
    if (position) break;
  }
  content.style.flex = '';
  panel.style.width = width;
  panel.style.maxWidth = maxWidth;
  // Keep overflowing content scrollable if the viewport cannot fit it at any width.
  position ??= findToolPosition({...current,height:Math.max(current.height,neededHeight)},
    {width:current.width,height:minHeight},occupied,bounds);
  if (position) {
    panel.style.maxWidth = bounds.width+'px';
    panel.style.maxHeight = bounds.height+'px';
    panel.style.width = position.width+'px';
    panel.style.height = position.height+'px';
    positionTool(panel,position);
    limitToolResize();
  }
  updateToolColumns(panel);
}
function reflowTools() {
  cancelToolDrag?.();
  if (!windows.size) return;
  const bounds = toolBounds();
  const occupied = [];
  const overflow = [];
  for (const [name,{panel}] of windows) {
    const {x,y,width,height} = toolRect(panel);
    const preferred = {
      x:Math.max(0,Math.min(bounds.width-width,x)),
      y:Math.max(0,Math.min(bounds.height-height,y)),
    };
    const position = fitTool(panel,occupied,bounds,preferred);
    if (position) occupied.push(position);
    else overflow.push(name);
  }
  overflow.forEach(closeTool);
  limitToolResize();
  for (const {panel} of windows.values()) fitToolContent(panel);
  if (overflow.length) tell('Some tools closed because the window is too small.');
}
function openTool(name) {
  cancelToolDrag?.();
  if (windows.has(name)) {
    windows.get(name).panel.style.zIndex = ++zIndex;
    return;
  }
  const content = div('content stack');
  const panel = element('section',{class:'tool','aria-label':name});
  const state = {};
  let fittedHeight;
  const render = () => {
    content.replaceChildren(...renderers[name](state,render).filter(child => child != null));
    if (!panel.isConnected) return;
    const compact = fittedHeight == null || fittedHeight === panel.offsetHeight;
    fitToolContent(panel,compact);
    if (compact) fittedHeight = panel.offsetHeight;
  };
  let settleAnimation;
  const settle = (target, fallback) => {
    const before = toolRect(panel);
    settleAnimation?.cancel();
    const occupied = [...windows.values()].filter(other => other.panel !== panel).map(other => toolRect(other.panel));
    const after = fitTool(panel,occupied,toolBounds(),target) ?? fallback;
    positionTool(panel,after);
    limitToolResize();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches ||
        (before.x === after.x && before.y === after.y && before.width === after.width && before.height === after.height)) return;
    settleAnimation = panel.animate([
      {
        transformOrigin:'top left',
        transform:`translate(${before.x-after.x}px,${before.y-after.y}px) scale(${before.width/after.width},${before.height/after.height})`,
      },
      {transformOrigin:'top left',transform:'none'},
    ],{duration:170,easing:'ease-out'});
  };
  const header = element('header',{},element('h2',{},name),
    action('×',() => closeTool(name),{label:`Close ${name}`}));
  panel.append(header,content);
  panel.style.zIndex = ++zIndex;
  panel.addEventListener('pointerdown',() => { panel.style.zIndex = ++zIndex; });
  let drag;
  header.addEventListener('pointerdown',event => {
    if (event.button !== 0 || cancelToolDrag || event.target.closest('button')) return;
    settleAnimation?.cancel();
    const origin = toolRect(panel);
    drag = {origin,x:event.clientX-origin.x,y:event.clientY-origin.y,id:event.pointerId};
    cancelToolDrag = () => {
      const {id} = drag;
      drag = null;
      cancelToolDrag = null;
      positionTool(panel,origin);
      if (header.hasPointerCapture(id)) header.releasePointerCapture(id);
      limitToolResize();
    };
    header.setPointerCapture(event.pointerId);
  });
  header.addEventListener('pointermove',event => {
    if (drag?.id !== event.pointerId) return;
    positionTool(panel,{
      x:Math.max(0,Math.min(viewport.clientWidth-drag.origin.width,event.clientX-drag.x)),
      y:Math.max(0,Math.min(viewport.clientHeight-drag.origin.height,event.clientY-drag.y)),
    });
  });
  header.addEventListener('pointerup',event => {
    if (drag?.id !== event.pointerId) return;
    const {origin} = drag;
    drag = null;
    cancelToolDrag = null;
    settle(toolRect(panel),origin);
  });
  header.addEventListener('lostpointercapture',event => {
    if (drag?.id === event.pointerId) cancelToolDrag();
  });
  viewport.append(panel);
  const occupied = [...windows.values()].map(({panel}) => toolRect(panel));
  const bounds = toolBounds();
  const preferred = toolRect(panel);
  const columns = occupied.map(({x,width}) => ({x,width,y:0,height:bounds.height}));
  if (!fitTool(panel,columns,bounds,preferred) && !fitTool(panel,occupied,bounds,preferred)) {
    panel.remove();
    tell('Close or move another tool to make room.');
    return;
  }
  windows.set(name,{panel,render,state});
  limitToolResize();
  toolResize.observe(panel);
  render();
}
function tabs(names, selected, change) {
  return div('tabs',names.map(name => action(name,() => change(name),{active:selected === name})));
}

function laneConnectionControls(snap,label,atStart) {
  if (!snap?.laneMap || snap.item.lanes === 1) return null;
  function updateConnectionPreview() {
    const {start,end,lanes} = placement;
    if (end) preview = {kind:'track',lanes,...trackSectionGeometry(start,end,lanes)};
    repaint();
  }
  const lanes = snap.laneMap.length;
  if (lanes <= snap.item.lanes) {
    const groups = Array.from({length:snap.item.lanes-lanes+1},(_,index) =>
      [index,lanes === 1 ? `Existing track ${index+1}` : `Tracks ${index+1}–${index+lanes}`]);
    const control = select(groups,Math.min(...snap.laneMap));
    control.addEventListener('change',() => {
      snap.laneMap = trackLaneMapping(snap,lanes,atStart,Number(control.value));
      updateConnectionPreview();
    });
    return div('stack',title(label),field(lanes === 1 ? 'New track 1' : lanes === 2 ? 'Track pair' : 'Track group',control));
  }
  const options = Array.from({length:snap.item.lanes},(_,index) => [index,`Existing track ${index+1}`]);
  const controls = snap.laneMap.map((target,index) => {
    const control = select(options,target);
    control.addEventListener('change',() => {
      snap.laneMap[index] = Number(control.value);
      updateConnectionPreview();
    });
    return control;
  });
  return div('stack',title(label),div('fields',controls.map((control,index) => field(`New track ${index+1}`,control))));
}

function buildView(state, render) {
  const mode = state.mode ?? 'Track';
  const options = tabs(['Track','Station'],mode,value => {
    if (value === mode) return;
    state.mode = value;
    placement = null;
    cancelPlacement();
    render();
  });
  const project = select([['','Create a project on placement'],...world.projects.map(item => [item.id,item.name])],selectedProject);
  project.addEventListener('change',() => {
    selectedProject = project.value || undefined;
    if (placement?.kind === 'track' && placement.start) cancelPlacement();
    else repaint();
  });
  const lanes = select([1,2,3,4,5,6],state.lanes ?? 1);
  const track = select([['standard','Standard gauge'],['narrow','Narrow gauge']],state.track);
  const power = select([['none','None'],['overhead','Overhead'],['third rail','Third rail']],state.power);
  const elevation = select([['surface','At grade'],['elevated','Elevated'],['tunnel','Tunnel']],state.elevation);
  const name = input('text',state.name ?? '',{maxlength:60});
  const length = input('number',state.length ?? 180,{min:30,max:1200});
  const heading = input('number',state.heading ?? 90,{min:0,max:359});
  const platforms = select([1,2,3,4,5,6,7,8,9,10,11,12],state.platforms ?? 1);
  const placementSettings = () => ({
    kind:mode.toLowerCase(),lanes:Number(lanes.value),track:track.value,power:power.value,elevation:elevation.value,
  });
  function updatePlatforms() {
    const limit = Number(lanes.value)*2;
    for (const option of platforms.options) option.disabled = Number(option.value)>limit;
    if (Number(platforms.value)>limit) platforms.value = limit;
  }
  lanes.addEventListener('change',updatePlatforms);
  updatePlatforms();
  for (const [key,control] of Object.entries({lanes,track,power,elevation,name,length,heading,platforms})) {
    control.addEventListener('input',() => {
      state[key] = control.value;
      if (mode === 'Track') {
        const settings = placementSettings();
        const sameTrack = placement.track === settings.track;
        const sameLanes = placement.lanes === settings.lanes;
        const start = sameTrack ? placement.start : undefined;
        const end = sameTrack && sameLanes ? placement.end : undefined;
        if (start?.item && !sameLanes) {
          if (needsLaneMapping(start,settings.lanes)) start.laneMap = trackLaneMapping(start,settings.lanes,true);
          else delete start.laneMap;
        }
        startPlacement({...settings,start,end});
        if (end) {
          preview = {kind:'track',lanes:settings.lanes,...trackSectionGeometry(start,end,settings.lanes)};
          repaint();
        }
        if (!sameTrack || !sameLanes) render();
      }
    });
  }
  if (mode === 'Track' && placement?.kind !== 'track') startPlacement(placementSettings());
  const extra = mode === 'Station'
    ? [field('Station name',name),field('Platforms',platforms),field('Length (m)',length),field('Heading (°)',heading)] : [];
  const {start,end} = placement ?? {};
  return [options,field('Project',project),div('fields',
    field('Parallel tracks',lanes),field('Track type',track),field('Electrification',power),field('Elevation',elevation),extra),
    laneConnectionControls(start,'Start connections',true),laneConnectionControls(end,'End connections',false),
    end ? action('Place track',() => finishTrack(end),{primary:true}) : null,
    mode === 'Station' ? action('Place on map',() => {
      if (!name.value.trim() || !length.value || !length.checkValidity() || !heading.value || !heading.checkValidity()) {
        throw new Error('Enter a name, a station length from 30 to 1,200 m, and a heading from 0 to 359°.');
      }
      startPlacement({...placementSettings(),name:name.value.trim(),length:Number(length.value),
        heading:Number(heading.value),platforms:Number(platforms.value)});
    },{primary:true}) : null];
}
function projectView(state, render) {
  const name = input('text','',{placeholder:'Project name',maxlength:60});
  const rows = world.projects.map(item => div('entry',
    div('',element('strong',{},item.name),small(`${item.items.length} items`)),
    action('Details',() => {
      selectedProject = item.id;
      state.projectId = item.id;
      render();
      refresh('Build');
      repaint();
    })));
  const project = world.projects.find(item => item.id === state.projectId);
  if (!project) return [div('row',field('New project name',name),action('Create',() => {
    editConstruction(() => { state.projectId = createProject(name.value.trim() || undefined).id; });
    refresh('Build');
    render();
    repaint();
  },{primary:true})),rows.length ? div('stack',rows) : p('No projects yet. Place track or stations in Build to start one.')];
  const costs = projectCost(project);
  return [div('row',action('All projects',() => { state.projectId = null; render(); }),title(project.name)),
    ...project.items.map((item,index) => div('entry',div('',element('strong',{},item.name ?? `Track ${index+1}`),
      small(`${item.lanes} track(s) · ${item.elevation}`)),div('row',money.format(costs[index].cost),
      action('Remove',() => {
        editConstruction(() => updateDraftItems(project,project.items.filter((_,itemIndex) => itemIndex !== index)));
        render();
        repaint();
      })))),
    p(`Total ${money.format(costs.reduce((sum,item) => sum+item.cost,0))}`),
    div('row',action('Build project',() => {
      const paid = editConstruction(() => {
        const cost = buildProject(world,project.id);
        selectedProject = world.projects[0]?.id;
        state.projectId = null;
        return cost;
      });
      refresh('Build');
      refresh('Stations');
      refresh('Routes');
      render();
      repaint();
      tell(`Project built for ${money.format(paid)}.`);
    },{primary:true,disabled:!project.items.length}),
    action('Discard draft',() => {
      if (!state.confirmDiscard) {
        state.confirmDiscard = project.id;
        render();
        return;
      }
      if (state.confirmDiscard !== project.id) {
        state.confirmDiscard = project.id;
        render();
        return;
      }
      editConstruction(() => {
        world.projects = world.projects.filter(item => item.id !== project.id);
        if (selectedProject === project.id) selectedProject = world.projects[0]?.id;
        state.projectId = null;
        state.confirmDiscard = null;
      });
      refresh('Build');
      render();
      repaint();
    }),
    state.confirmDiscard === project.id ? small('Click Discard draft again to remove it.') : null)];
}
function trainView(state, render) {
  const tab = state.tab ?? 'Buy';
  const nav = tabs(['Buy','Owned'],tab,value => { state.tab = value; render(); });
  if (tab === 'Owned') {
    const owned = world.fleet.map((unit,index) => {
      const model = catalog.find(item => item.id === unit.modelId);
      const routes = world.routes.filter(route => Object.values(route.services).some(service => service.unitId === unit.id));
      return div('entry',div('',element('strong',{},`${index+1}. ${model.name}`),
        small(`${unit.cars} cars · ${unit.cars*model.carLength} m · ${routes.map(route => route.name).join(', ') || 'No route assigned'}`)));
    });
    return [nav,...(owned.length ? owned : [p('No trainsets owned.')])];
  }
  return [nav,...catalog.map(model => {
    const cars = select(model.cars);
    const cost = small('');
    const update = () => { cost.textContent = `${money.format(model.price*Number(cars.value))} · ${Number(cars.value)*model.carLength} m`; };
    cars.addEventListener('change',update);
    update();
    return div('entry',div('',element('strong',{},model.name),
      small(`${model.track} gauge · ${model.power ?? 'diesel'} · ${model.speed} km/h`),cost),
      div('row',field('Cars',cars),action('Buy',() => {
        buyTrain(world,model.id,Number(cars.value));
        repaint();
        tell('Trainset added to your fleet.');
      })));
  })];
}
function stationView() {
  if (!world.stations.length) return [p('Build a project with stations to see them here.'),action('Open Build',() => openTool('Build'))];
  return world.stations.map(station => {
    const serving = world.routes.filter(route => servicePeriods.some(period => {
      const service = route.services[period.id];
      return service?.unitId && (service.stops ?? route.stops).includes(station.id);
    }));
    const models = new Set(schedules.filter(({route, service}) => (service.stops ?? route.stops).includes(station.id))
      .map(entry => entry.plan.model.name));
    return div('entry',div('',element('strong',{},station.name),
      small(`${station.platforms} platforms · ${station.length} m · ${station.track} gauge`),
      small(serving.map(route => route.name).join(', ') || 'No routes'),
      models.size ? small([...models].join(', ')) : null),
    action('Locate',() => { camera = {center:station.points[0],zoom:.18}; repaint(); }));
  });
}
function routeColorField(draft) {
  const picker = input('color',draft.color,{tabindex:-1,'aria-hidden':'true'});
  const savedColors = [...new Set((world.colors ?? []).map(value => value.toLowerCase()))]
    .filter(value => !routeColorPresets.some(([,hex]) => hex === value));
  function swatch(hex,label) {
    const button = action('',() => choose(hex),{label,title:label});
    button.className = 'route-swatch';
    button.style.setProperty('--swatch',hex);
    return button;
  }
  const swatches = routeColorPresets.map(([name,hex]) => swatch(hex,`${name} (${hex.toUpperCase()})`));
  const saved = savedColors.map(hex => swatch(hex,`Custom color ${hex.toUpperCase()}`));
  const custom = action('',() => picker.showPicker(),{label:'Custom color',title:'Custom color'});
  custom.className = 'route-custom-color';
  const svgNamespace = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(svgNamespace,'svg');
  icon.setAttribute('viewBox','0 0 24 24');
  icon.setAttribute('aria-hidden','true');
  const palette = document.createElementNS(svgNamespace,'path');
  palette.setAttribute('d','M12 2a10 10 0 0 0 0 20h1.5a2 2 0 0 0 1.5-3.3 1 1 0 0 1 .75-1.7H17a5 5 0 0 0 5-5A10 10 0 0 0 12 2Z M6 10.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Z M9 5.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Z M15 5.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Z M18 10.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Z');
  palette.setAttribute('fill-rule','evenodd');
  icon.append(palette);
  custom.append(icon);
  function updateSelection() {
    const selected = draft.color.toLowerCase();
    const presetIndex = routeColorPresets.findIndex(([,hex]) => hex === selected);
    swatches.forEach((button,index) => button.setAttribute('aria-pressed',index === presetIndex));
    saved.forEach((button,index) => button.setAttribute('aria-pressed',savedColors[index] === selected));
    custom.setAttribute('aria-pressed',presetIndex === -1 && !savedColors.includes(selected));
    custom.title = presetIndex === -1 ? `Custom color (${selected.toUpperCase()})` : 'Custom color';
  }
  function choose(value) {
    draft.color = value;
    picker.value = value;
    updateSelection();
  }
  picker.addEventListener('input',() => choose(picker.value));
  updateSelection();
  return element('fieldset',{class:'route-color-field'},element('legend',{},'Route color'),
    div('route-palette',swatches,div('route-custom-slot',custom,picker)),
    saved.length ? element('div',{class:'route-custom-colors',role:'group','aria-label':'Custom colors'},
      small('Custom colors'),div('route-palette',saved)) : null);
}
function branchGroupFields(state,render) {
  const {draft} = state;
  const groups = [...new Set(world.routes.map(route => route.group).filter(Boolean))];
  const selected = state.creatingGroup ? 'create' : groups.includes(draft.group) ? `group:${draft.group}` : '';
  const group = select([['','No branch group'],['create','Create branch group'],
    ...groups.map(name => [`group:${name}`,name])],selected);
  group.addEventListener('change',() => {
    state.creatingGroup = group.value === 'create';
    draft.group = group.value.startsWith('group:') ? group.value.slice('group:'.length) : '';
    render();
    if (state.creatingGroup) document.querySelector('.route-group-name')?.focus();
    else document.querySelector('.route-group-select')?.focus();
  });
  group.className = 'route-group-select';
  const name = input('text',draft.group,{class:'route-group-name',maxlength:40,required:''});
  name.addEventListener('input',() => { draft.group = name.value; });
  return [field('Branch group',group),state.creatingGroup ? field('Branch group name',name) : null];
}
function routeView(state, render) {
  if (!state.draft) {
    return [action('Create route',() => {
      state.draft = {id:crypto.randomUUID(),name:'',color:'#69ddb2',letter:'',shape:'Circle',type:'Regional',
        group:'',offset:0,loop:false,stops:[],services:{}};
      state.creatingGroup = false;
      state.tab = 'Identity';
      render();
    },{primary:true}),
    ...world.routes.map(route => div('entry',div('',element('strong',{},`${route.letter ? route.letter+' · ' : ''}${route.name}`),
      small([route.type,route.group,`${route.stops.length} stops`].filter(Boolean).join(' · '))),
      action('Manage',() => {
        state.draft = structuredClone(route);
        state.creatingGroup = false;
        state.tab = 'Stops';
        render();
      })))];
  }
  const draft = state.draft;
  const tab = state.tab ?? 'Identity';
  const back = action('All routes',() => { state.draft = null; render(); });
  const nav = tabs(['Identity','Stops','Service'],tab,value => { state.tab = value; render(); });
  const finish = action('Save route',() => {
    if (state.creatingGroup && !draft.group.trim()) {
      state.tab = 'Identity';
      render();
      document.querySelector('.route-group-name')?.focus();
      throw new Error('Enter a name for the new branch group.');
    }
    validateRoute(world,draft);
    const route = state.creatingGroup ? {...draft,group:draft.group.trim()} : draft;
    const next = {...world,routes:[...world.routes.filter(item => item.id !== route.id),route]};
    schedules = compileServices(next);
    world.routes = next.routes;
    const color = route.color.toLowerCase();
    const savedColors = world.colors ??= [];
    if (!routeColorPresets.some(([,hex]) => hex === color) &&
        !savedColors.some(value => value.toLowerCase() === color)) savedColors.push(color);
    state.draft = null;
    repaint();
    refresh('Stations');
    refresh('Trains');
    render();
    tell('Route saved.');
  },{primary:true});
  if (tab === 'Identity') {
    const name = input('text',draft.name,{maxlength:60});
    const letter = input('text',draft.letter,{maxlength:4});
    const shape = select(['Circle','Square','Diamond'],draft.shape);
    const type = select(['Regional','Intercity','Heavy Metro','Light Rail'],draft.type);
    const offset = input('number',draft.offset,{min:0,max:359});
    for (const [key,control] of Object.entries({name,letter,shape,type,offset})) {
      control.addEventListener('input',() => { draft[key] = key === 'offset' ? Number(control.value) : control.value; });
    }
    return [back,nav,div('fields',field('Route name',name),field('Symbol text',letter),field('Symbol shape',shape),
      field('Service type',type),routeColorField(draft),
      ...branchGroupFields(state,render),field('Departure offset (min)',offset)),finish];
  }
  if (tab === 'Stops') {
    const platform = (stationId,key,label) => {
      const station = world.stations.find(item => item.id === stationId);
      const values = [['','Any platform'],...Array.from({length:station?.platforms ?? 0},(_,i) => [i+1,i+1])];
      const control = select(values,draft[key]);
      control.addEventListener('change',() => { draft[key] = Number(control.value) || null; });
      return field(label,control);
    };
    return [back,nav,...stopEditor(draft.stops,render),
      toggle('Loop route',draft.loop,value => { draft.loop = value; render(); }),
      !draft.loop && draft.stops.length ? div('fields',platform(draft.stops[0],'firstPlatform','First terminus'),
        platform(draft.stops.at(-1),'lastPlatform','Last terminus')) : null,finish];
  }
  const periodSelect = select(servicePeriods.map(period => [period.id,period.name]),state.period ?? 'morning');
  periodSelect.addEventListener('change',() => { state.period = periodSelect.value; render(); });
  const service = draft.services[periodSelect.value] ??= {unitId:'',interval:15};
  const units = [['','No service'],...world.fleet.map((unit,index) => {
    const model = catalog.find(item => item.id === unit.modelId);
    return [unit.id,`${index+1}. ${model.name}, ${unit.cars} cars`];
  })];
  const train = select(units,service.unitId);
  const interval = input('number',service.interval,{min:1,max:360});
  train.addEventListener('change',() => { service.unitId = train.value; });
  interval.addEventListener('input',() => { service.interval = Number(interval.value); });
  return [back,nav,field('Operating period',periodSelect),div('fields',field('Trainset',train),field('Interval (min)',interval)),
    toggle('Use different stops for this period',!!service.stops,checked => {
      if (checked) service.stops = [...draft.stops];
      else delete service.stops;
      render();
    }),...(service.stops ? stopEditor(service.stops,render) : []),finish];
}
function stopEditor(stops, render) {
  const remaining = world.stations.filter(station => !stops.includes(station.id));
  const candidates = select([['','Select a station'],...remaining.map(station => [station.id,station.name])]);
  function move(index,delta) {
    [stops[index],stops[index+delta]] = [stops[index+delta],stops[index]];
    render();
  }
  return [
    ...stops.map((stationId,index) => {
      const station = world.stations.find(item => item.id === stationId);
      return div('entry',`${index+1}. ${station?.name ?? 'Missing station'}`,div('row',
        action('Up',() => move(index,-1),{disabled:index === 0}),
        action('Down',() => move(index,1),{disabled:index === stops.length-1}),
        action('Remove',() => { stops.splice(index,1); render(); })));
    }),
    div('row',field('Add stop',candidates),action('Add',() => {
      if (!candidates.value) throw new Error('Select a station.');
      stops.push(candidates.value);
      render();
    },{disabled:remaining.length === 0})),
  ];
}
function mapView() {
  const control = id => toggle(layerOptions[id],mapLayerEnabled(world.layers,id),value => {
    world.layers[id] = value;
    repaint();
  });
  const controls = Object.keys(layerOptions).filter(id => !boundaryLayers.includes(id)).map(control);
  const boundaries = element('fieldset',{class:'map-boundaries'},
    element('legend',{},'Boundaries'),
    div('stack',boundaryLayers.map(control),small('Zoom in to see border labels and ZIP Code areas.')));
  const legend = div('map-legend',Object.values(landUseStyles).map(({label,color}) => {
    const swatch = element('span',{class:'map-swatch','aria-hidden':'true'});
    swatch.style.backgroundColor = color;
    return element('small',{},swatch,label);
  }));
  return [...controls,boundaries,legend];
}
function settingsView(state, render) {
  const appearance = select([['standard','Standard'],['contrast','High contrast']],document.documentElement.dataset.theme);
  appearance.addEventListener('change',() => {
    world.theme = appearance.value;
    document.documentElement.dataset.theme = appearance.value;
  });
  async function readSnapshots() {
    state.snapshots = await Promise.all(['auto','previous'].map(async type => ({type,snapshot:await saves.load(slot,type)})));
    if (world) render();
  }
  return [field('Appearance',appearance),action('Save game',async () => {
    await saves.save(slot,world);
    tell('Game saved.');
  },{primary:true}),action('Create autosave now',async () => {
    await saves.save(slot,world,'auto');
    await readSnapshots();
    tell('Autosave created.');
  }),action('View autosaves',readSnapshots),
  ...(state.snapshots ?? []).map(({type,snapshot}) => div('entry',
    div('',element('strong',{},type === 'auto' ? 'Latest autosave' : 'Previous autosave'),
      small(snapshot ? `${snapshot.name} · ${new Date(snapshot.savedAt).toLocaleString()}` : 'No snapshot')),
    snapshot ? action('Restore',() => {
      if (state.confirm !== type) { state.confirm = type; tell('Click Restore again to open this autosave.'); return; }
      startWorld(slot,snapshot);
      tell('Autosave opened.');
    }) : null)),
  element('small',{class:'map-credit'},
    element('a',{href:'https://www.openstreetmap.org/copyright',target:'_blank',rel:'noopener'},'© OpenStreetMap contributors'),
    ' · Terrain: USGS 3DEP · Public lands: NPS, ',
    element('a',{href:'https://catalog.data.gov/dataset/fs-national-forests-dataset-us-forest-service-proclaimed-forests',target:'_blank',rel:'noopener'},'U.S. Forest Service'),
    ' · Names: ',
    element('a',{href:'https://www.geonames.org/',target:'_blank',rel:'noopener'},'GeoNames'))];
}

window.addEventListener('resize',() => {
  reflowTools();
  queueRepaint();
});
window.addEventListener('keydown',event => {
  if (event.key === 'Escape' && placement) cancelPlacement();
  if (!world || (!windows.has('Build') && !windows.has('Projects')) ||
      !event.ctrlKey || event.altKey || event.metaKey || event.key.toLowerCase() !== 'z') return;
  if (event.target instanceof HTMLElement &&
      (event.target.isContentEditable || event.target.matches('input:not([type=checkbox]):not([type=color]),textarea'))) return;
  event.preventDefault();
  restoreConstruction(event.shiftKey);
});
setInterval(() => {
  if (!world || !speed) return;
  world.clock += speed/10;
  repaint();
},100);
setInterval(() => {
  if (!world) return;
  saves.save(slot,world,'auto').catch(error => tell(error.message));
},45000);
const devReload = window.railwayDevReload;
devReload?.onRequest(() => devReload.ready(world ? {slot,world,camera} : null));
async function openInitialView() {
  const checkpoint = await devReload?.resume();
  if (checkpoint) startWorld(checkpoint.slot,checkpoint.world,checkpoint.camera);
  else await home();
}
openInitialView().catch(error => tell(error.message));
