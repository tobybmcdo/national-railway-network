import {
  buildProject, buyCustomTrain, buyTrain, catalog, cities, customCars, customEngines, customTrainDetails,
  maximumCatalogCars, maximumCustomCars, maximumTrackLanes, newWorld, normalizedPower, pathLength, powerTypes, seatingClasses,
  stationCenter, stationLayouts, stationLengthRange, stationPlatformSlots, trackTypes, trainModel, validStationLength,
} from './railway.js';
import { formatLength, formatSpeed } from './units.js';
import { stationAreaName } from './station-names.js';
import { allStations, nearbyStationGroup, stationGroups } from './station-groups.js';
import { closestEndpoint, closestInfrastructure, createProjection, crossoverGeometry, mercator, geographic, overlapsTrackAtSameElevation, stationLaneMapping, trackCurvePercent, trackCurveSpeed, trackLaneMapping, trackSectionGeometry, tracksWithStationApproaches } from './geometry.js';
import { compileServices, getActiveTrains, servicePeriods, validateRoute } from './simulation.js';
import { drawMap, layerOptions } from './map.js';
import { clearMapTiles, landUseStyles } from './basemap.js';
import { boundaryLayers, mapLayerEnabled } from './geography-layers.js';
import { findToolPosition, toolGap } from './tool-layout.js';

const app = document.querySelector('#app');
const notice = document.querySelector('#notice');
const saves = window.railwaySaves;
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
const tools = ['Projects','Build','Trains','Stations','Routes','Population','Metrics','Map','Settings','Help'];
const windows = new Map();
let slots = [];
let world, slot, canvas, viewport, clock, hint, trackReadout, camera;
let schedules = [];
let speed = 0;
let placement = null;
const stationNameLookups = new WeakSet();
let preview = null;
let hoveredConnection = null;
let selectedProject;
const buildUndo = [];
const buildRedo = [];
let zIndex = 0;
let noticeTimer;
let loading = false;
let repaintFrame = 0;
let pendingMapPreview;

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
  button.addEventListener('click',async event => {
    try { await fn(event); } catch (error) { tell(error.message); }
  });
  return button;
}
function input(type,value,attributes = {}) {
  const node = element('input',{type,...attributes});
  node.value = value ?? '';
  return node;
}
function integer(value,min,max,options = {}) {
  return input('number',value,{min,max,step:1,required:'',...options});
}
function select(values, value) {
  const node = element('select',{},values.map(option => {
    const [id,label] = Array.isArray(option) ? option : [option,option];
    return element('option',{value:id},String(label));
  }));
  if (value != null) node.value = value;
  return node;
}
function field(label,control,{shiftStep = 1} = {}) {
  const caption = element('label',{class:'field'},element('span',{},label),control);
  const numeric = control.type === 'number';
  if (!numeric && control.tagName !== 'SELECT') return caption;
  function nextValue(direction,steps = 1) {
    if (control.disabled) return null;
    if (numeric) {
      const min = Number(control.min);
      const max = Number(control.max);
      const step = Number(control.step);
      const value = control.valueAsNumber;
      if (!Number.isFinite(value)) return direction > 0 && max >= min ? min : null;
      const position = (value-min)/step;
      const target = min+(direction > 0 ? Math.floor(position)+steps : Math.ceil(position)-steps)*step;
      if (target < min) {
        if (direction < 0 && !control.required) return '';
        return direction > 0 || (steps > 1 && value > min) ? min : null;
      }
      if (target > max) return max >= min && (direction < 0 || (steps > 1 && value < max)) ? max : null;
      return target;
    }
    const count = control.options.length;
    let index = control.selectedIndex < 0 && direction < 0 ? 0 : control.selectedIndex;
    for (let read = 0; read < count; read++) {
      index = (index+direction+count)%count;
      const option = control.options[index];
      if (!option.disabled && !option.closest('optgroup:disabled')) {
        return index === control.selectedIndex ? null : index;
      }
    }
    return null;
  }
  function stepButton(direction) {
    const name = numeric ? (direction < 0 ? `Decrease ${label}` : `Increase ${label}`)
      : `${direction < 0 ? 'Previous' : 'Next'} ${label} option`;
    const symbol = numeric ? (direction < 0 ? '−' : '+') : '';
    const button = action(symbol,event => {
      const value = nextValue(direction,event.shiftKey ? shiftStep : 1);
      if (value === null) return;
      if (numeric) control.value = value;
      else control.selectedIndex = value;
      for (const type of ['input','change']) control.dispatchEvent(new Event(type,{bubbles:true}));
    },{label:name});
    button.classList.add('field-step',numeric ? 'number-step' : 'dropdown-arrow');
    return button;
  }
  const previous = stepButton(-1);
  const next = stepButton(1);
  function syncDropdown() {
    previous.disabled = nextValue(-1) === null;
    next.disabled = nextValue(1) === null;
    if (!numeric) control.title = control.selectedOptions[0]?.text ?? '';
  }
  control.addEventListener('input',syncDropdown);
  control.addEventListener('change',syncDropdown);
  new MutationObserver(syncDropdown).observe(control,{attributes:true,attributeFilter:['disabled','min','max'],childList:true,subtree:true});
  syncDropdown();
  return div(numeric ? 'dropdown-field integer-field' : 'dropdown-field',caption,previous,next);
}
function toggle(label, checked, onChange) {
  const node = input('checkbox');
  node.checked = checked;
  node.addEventListener('change',() => onChange(node.checked));
  return element('label',{class:'row'},node,label);
}
function switchToggle(label,checked,onChange) {
  const control = toggle(label,checked,onChange);
  control.classList.add('toggle-switch');
  control.firstElementChild.setAttribute('role','switch');
  return control;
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
      p('Pick a starting city and create a world. In Build, place two stations, then connect their endpoints with a track. Open Projects to review and build the project.'),
      p('Add a diesel train with enough cars for your service and short enough to fit the platforms. Open Routes, add the stations in order, and assign the train to at least one operating period. Run the clock to see service on the map.'),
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
      citySelect.value = index;
      citySelect.dispatchEvent(new Event('change',{bubbles:true}));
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
  pendingMapPreview = undefined;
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
    action('U.S.',() => showUS())
  ),hint,trackReadout);
  clock = element('span',{id:'clock'});
  const speedButtons = speeds.map(rate => action(rate ? `${rate}×` : 'Pause',() => {
    speed = rate;
    speedButtons.forEach((button,index) => button.setAttribute('aria-pressed',rate === speeds[index]));
  },{active:rate === 0}));
  const toolbar = div('toolbar',action('Home',async () => {
    await saves.save(slot,world);
    await home();
  }),tools.map(name => Object.hasOwn(renderers,name)
    ? action(name,() => toggleTool(name))
    : element('button',{type:'button','aria-disabled':'true',title:'Coming soon'},name)));
  const status = div('statusbar',
    element('strong',{},world.name),
    div('row',clock,speedButtons));
  app.replaceChildren(div('game',toolbar,viewport,status));
  bindMap();
  if (view || world.stations.length || world.tracks.length || world.projects.some(project => project.items.length)) repaint();
  else showUS();
}
function updateStatus() {
  const day = Math.floor(world.clock/1440) + 1;
  const minute = Math.floor(world.clock)%1440;
  const time = `Day ${day} · ${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`;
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
  const updatePreview = pendingMapPreview;
  pendingMapPreview = undefined;
  updatePreview?.();
  const current = new Map();
  const moment = world.clock % 1440;
  for (const entry of schedules) {
    const onDuty = moment >= entry.period.start && moment < entry.period.end;
    if (!current.has(entry.route.id) || onDuty) current.set(entry.route.id,entry);
  }
  drawMap(canvas,camera,world,{
    repaint,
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
  function mouse(event) {
    const rect = canvas.getBoundingClientRect();
    return {x:event.clientX-rect.left,y:event.clientY-rect.top};
  }
  function mapPosition(point) {
    return createProjection(camera.center,camera.zoom,canvas.clientWidth,canvas.clientHeight).unproject(point);
  }
  function updatePreview(point) {
    if (!placement || placement.end || placement.kind === 'delete') return;
    const position = mapPosition(point);
    const {start,lanes} = placement;
    const target = snapped(position);
    if (start && samePoint(start.point,target.point)) clearPreview();
    else {
      hoveredConnection = target.item
        ? {...target,laneMap:placementLaneMapping(target,lanes,!start)} : null;
      if (start) {
        if (placement.kind === 'crossover' && !target.item) clearPreview();
        else {
          preview = placementPreview(target);
          showPlacementReadout(point);
        }
      }
    }
  }
  function queuePreview(point) {
    if (!placement || placement.end || placement.kind === 'delete') return;
    pendingMapPreview = () => updatePreview(point);
    queueRepaint();
  }
  canvas.addEventListener('wheel',event => {
    event.preventDefault();
    const point = mouse(event);
    zoomAt(Math.exp(-event.deltaY*.0015),point.x,point.y,queueRepaint);
    if (!down) queuePreview(point);
  },{passive:false});
  canvas.addEventListener('pointerdown',event => {
    if (event.button !== 0) return;
    pendingMapPreview = undefined;
    canvas.setPointerCapture(event.pointerId);
    down = {...mouse(event),center:mercator(camera.center),moving:false};
  });
  canvas.addEventListener('pointermove',event => {
    const point = mouse(event);
    if (down) {
      const dx = point.x-down.x;
      const dy = point.y-down.y;
      if (down.moving || Math.hypot(dx,dy)>4) {
        if (!down.moving && !placement?.end) clearPreview();
        down.moving = true;
        camera.center = geographic({x:down.center.x-dx/camera.zoom,y:down.center.y+dy/camera.zoom});
        queueRepaint();
      }
    } else queuePreview(point);
  });
  canvas.addEventListener('pointerup',async event => {
    const shouldPlace = down && !down.moving && placement;
    down = null;
    if (shouldPlace) {
      try { await place(mapPosition(mouse(event))); } catch (error) { tell(error.message); }
    }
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
function placementPreview(end) {
  if (placement.kind === 'crossover') {
    return {kind:'track',lanes:placement.lanes,...crossoverGeometry(placement.start,end)};
  }
  return {...placement,...sectionGeometry(end)};
}
function sectionGeometry(end) {
  const {start,lanes,kind,platformSlots,platformWidth} = placement;
  return trackSectionGeometry(start,end,lanes,kind,
    kind === 'station' ? {platformSlots,platformWidth} : undefined);
}
function showPlacementReadout({x,y}) {
  const station = preview.kind === 'station';
  const length = station ? preview.length : pathLength(preview.points);
  const curve = station ? preview.curvePercent : trackCurvePercent(preview);
  const label = formatLength(length,world.units,!station);
  const percent = Number.isFinite(curve) ? `${Math.ceil(curve)}%` : '∞%';
  const details = [label];
  if (curve > 0) details.push(`Curve ${percent}`);
  if (!station) details.push(curve > 0 ? `Curve limit ${formatSpeed(trackCurveSpeed(curve),world.units,true)}` : 'No curve limit');
  trackReadout.textContent = details.join(' · ');
  trackReadout.classList.toggle('too-tight',curve > 100 || (station && !validStationLength(length)));
  trackReadout.hidden = false;
  const left = x+14+trackReadout.offsetWidth <= viewport.clientWidth ? x+14 : x-14-trackReadout.offsetWidth;
  const top = y+14+trackReadout.offsetHeight <= viewport.clientHeight ? y+14 : y-14-trackReadout.offsetHeight;
  trackReadout.style.left = Math.max(0,left)+'px';
  trackReadout.style.top = Math.max(0,top)+'px';
}
function snapped(point) {
  const drafts = activeDraft()?.items ?? [];
  const tracks = tracksWithStationApproaches([...world.tracks,...drafts.filter(item => item.kind === 'track')],drafts);
  const items = [...world.stations,...tracks,...drafts.filter(item => item.kind === 'station')];
  const candidates = placement.kind === 'crossover'
    ? items.filter(item => item.lanes >= 2 && (!placement.start ||
      (item.id !== placement.start.item.id && sameTrackType(item,placement.start.item)
        && item.elevation === placement.start.item.elevation
        && normalizedPower(item.power) === normalizedPower(placement.start.item.power))))
    : items.filter(item => item.track === placement.track
      && ((item.trackType === 'maglev') === (placement.trackType === 'maglev')));
  const radius = Math.min(100,12/camera.zoom*Math.cos(point.lat*Math.PI/180));
  return closestEndpoint(point,candidates,radius,placement.lanes) ?? {point};
}
function sameTrackType(a,b) {
  return a.track === b.track && (a.trackType ?? 'standard') === (b.trackType ?? 'standard');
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
    const message = placement.kind === 'delete' ? 'Click a track or station in the selected draft to delete it.'
      : placement.kind === 'crossover' ? `Click the ${placement.start ? 'second' : 'first'} multi-track endpoint.`
      : placement.end ? 'Choose the track connections in Build.'
      : `Click the ${placement.kind} ${placement.start ? 'end' : 'start'} point.`;
    const cancel = placement.start ? action('Cancel',cancelPlacement) : null;
    hint.replaceChildren(div('row',message,cancel));
  }
  repaint();
}
function clearPreview() {
  pendingMapPreview = undefined;
  preview = null;
  hoveredConnection = null;
  trackReadout.hidden = true;
}
function cancelPlacement() {
  const hadEndConnection = !!placement?.end;
  if (placement) {
    delete placement.start;
    delete placement.end;
  }
  clearPreview();
  if (world) updatePlacement();
  if (hadEndConnection) refresh('Build');
}
function place(point) {
  if (placement.end || stationNameLookups.has(placement)) return;
  if (!validBuildNumbers()) return;
  if (placement.kind === 'delete') {
    const draft = activeDraft();
    const items = draft?.items ?? [];
    const item = closestInfrastructure(point,tracksWithStationApproaches(items,items),10/camera.zoom);
    if (!item) throw new Error('Click a track or station in the selected draft.');
    removeDraftItem(draft,item);
    tell('Removed from the draft.');
    return;
  }
  const end = snapped(point);
  const {start,lanes} = placement;
  if (placement.kind === 'crossover') {
    if (!end.item) throw new Error('Choose a compatible multi-track endpoint.');
    if (!start) {
      placement.start = {...end,laneMap:trackLaneMapping(end,2,true)};
      hoveredConnection = null;
      updatePlacement();
      return;
    }
    if (samePoint(start.point,end.point)) throw new Error('Choose two different endpoints.');
    const {track,trackType,power,elevation} = start.item;
    finishPlacement({kind:'track',track,trackType,power,elevation,...crossoverGeometry(start,end)});
    return;
  }
  if (!start) {
    hoveredConnection = null;
    if (needsLaneMapping(end,lanes)) end.laneMap = placementLaneMapping(end,lanes,true);
    placement.start = end;
    updatePlacement();
    return;
  }
  if (samePoint(start.point,end.point)) throw new Error('Choose two different points.');
  if (needsLaneMapping(end,lanes)) {
    end.laneMap = placementLaneMapping(end,lanes,false);
  }
  if (end.item?.lanes > 1) {
    hoveredConnection = null;
    placement.end = end;
    preview = placementPreview(end);
    trackReadout.hidden = true;
    updatePlacement();
    refresh('Build');
    return;
  }
  return finishSection(end);
}
function needsLaneMapping(snap,lanes) {
  return !!snap?.item && (snap.item.lanes > 1 || lanes > 1);
}
function placementLaneMapping(snap,lanes,atStart) {
  const mapping = placement.kind === 'station' ? stationLaneMapping : trackLaneMapping;
  return mapping(snap,lanes,atStart);
}
async function finishSection(end) {
  if (!validBuildNumbers()) return;
  const {start,lanes} = placement;
  for (const snap of [start,end]) {
    if (snap.laneMap && new Set(snap.laneMap.filter(lane => lane != null)).size < Math.min(lanes,snap.item.lanes)) {
      throw new Error('Connect to every available track before placing this section.');
    }
  }
  const {curvePercent,...geometry} = sectionGeometry(end);
  if (placement.kind === 'station') {
    if (curvePercent > 100) throw new Error('Station curve is too tight. Choose a gentler curve.');
    if (!validStationLength(geometry.length)) throw new Error(`Station length must be ${stationLengthRange(world.units)}.`);
    geometry.name = nearbyStationGroup(world,geometry)?.name || placement.name;
    if (!geometry.name) {
      const pending = placement;
      if (stationNameLookups.has(pending)) return;
      const currentProject = selectedProject;
      const endLanes = end.laneMap?.join(',');
      stationNameLookups.add(pending);
      try {
        const area = await stationAreaName(stationCenter(geometry),window.railwayMap.readTile);
        if (placement !== pending || placement.start !== start || selectedProject !== currentProject
          || end.laneMap?.join(',') !== endLanes) return;
        geometry.name = availableStationName(area);
      } finally {
        stationNameLookups.delete(pending);
      }
    }
  }
  if (start.laneMap || end.laneMap) {
    const selectedLanes = snap => snap.laneMap
      ? {itemId:snap.itemId,atStart:snap.atStart,lanes:snap.laneMap.slice()}
      : null;
    geometry.laneConnection = {start:selectedLanes(start),end:selectedLanes(end)};
  }
  finishPlacement(geometry);
}
function validBuildNumbers() {
  const invalid = windows.get('Build')?.panel.querySelector('input[type=number]:invalid');
  return !invalid || invalid.reportValidity();
}
function availableStationName(area) {
  const names = new Set(allStations(world).map(item => item.name));
  if (!names.has(area)) return area;
  let number = 2;
  while (names.has(`${area} ${number}`)) number++;
  return `${area} ${number}`;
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
  if (item.kind === 'station') {
    refresh('Stations');
    refresh('Routes');
  }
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
function removeDraftItem(project,item) {
  editConstruction(() => updateDraftItems(project,project.items.filter(other => other.id !== item.id)));
  for (const tool of ['Projects','Stations','Routes']) refresh(tool);
  repaint();
}
function refresh(name) { windows.get(name)?.render(); }

function constructionSnapshot() {
  return {
    projects:world.projects,tracks:world.tracks.slice(),stations:world.stations.slice(),
    selectedProject,projectId:windows.get('Projects')?.state.projectId,
  };
}
function editConstruction(edit,{built = false} = {}) {
  const before = constructionSnapshot();
  const result = edit();
  buildUndo.push({before,after:constructionSnapshot(),built});
  buildRedo.length = 0;
  return result;
}
function restoreConstruction(redo) {
  const from = redo ? buildRedo : buildUndo;
  const to = redo ? buildUndo : buildRedo;
  const change = from.at(-1);
  if (!change) return;
  const snapshot = redo ? change.after : change.before;
  if (change.built) {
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
  if (!content.querySelector('.fields')) return;
  // Measure at the full width so a scrollbar from the squeezed layout cannot keep fields compact.
  const overflowY = content.style.overflowY;
  content.style.overflowY = 'hidden';
  const squeezed = content.scrollHeight > content.clientHeight;
  content.style.overflowY = overflowY;
  if (squeezed) {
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
function toggleTool(name) {
  if (windows.has(name)) {
    cancelToolDrag?.();
    closeTool(name);
  } else openTool(name);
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
  const close = action('×',() => closeTool(name),{label:`Close ${name}`});
  close.classList.add('tool-close');
  const header = element('header',{},element('h2',{},name),close);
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

function endConnectionControls(snap) {
  if (!snap?.laneMap || snap.item.lanes === 1) return null;
  function updateConnectionPreview() {
    if (placement.end) preview = placementPreview(placement.end);
    repaint();
  }
  const lanes = snap.laneMap.length;
  if (placement.kind === 'station' && lanes > snap.item.lanes) {
    const count = snap.item.lanes;
    const groups = Array.from({length:lanes-count+1},(_,index) => [index,`Tracks ${index+1}–${index+count}`]);
    const control = select(groups,snap.laneMap.findIndex(lane => lane != null));
    control.addEventListener('change',() => {
      snap.laneMap = stationLaneMapping(snap,lanes,false,Number(control.value));
      updateConnectionPreview();
    });
    return div('stack',title('End connections'),field('Station track group',control));
  }
  function laneNumber(target,update) {
    const control = integer(target+1,1,snap.item.lanes);
    control.addEventListener('input',() => {
      if (!control.validity.valid) return;
      update(control.valueAsNumber-1);
      updateConnectionPreview();
    });
    return control;
  }
  if (lanes === 1) {
    const control = laneNumber(snap.laneMap[0],target => { snap.laneMap[0] = target; });
    return div('stack',title('End connections'),field('New track 1',control));
  }
  if (lanes <= snap.item.lanes) {
    const groups = Array.from({length:snap.item.lanes-lanes+1},(_,index) =>
      [index,`Tracks ${index+1}–${index+lanes}`]);
    const control = select(groups,Math.min(...snap.laneMap));
    control.addEventListener('change',() => {
      snap.laneMap = trackLaneMapping(snap,lanes,false,Number(control.value));
      updateConnectionPreview();
    });
    return div('stack',title('End connections'),field(lanes === 2 ? 'Track pair' : 'Track group',control));
  }
  const controls = snap.laneMap.map((target,index) => laneNumber(target,value => { snap.laneMap[index] = value; }));
  return div('stack',title('End connections'),div('fields',controls.map((control,index) => field(`New track ${index+1}`,control))));
}

function buildModeIcon(label,path,change,active) {
  const button = action('',change,{label,title:label,active});
  button.classList.add('build-mode-icon');
  const icon = document.createElementNS('http://www.w3.org/2000/svg','svg');
  icon.setAttribute('viewBox','0 0 24 24');
  icon.setAttribute('aria-hidden','true');
  const shape = document.createElementNS(icon.namespaceURI,'path');
  shape.setAttribute('d',path);
  icon.append(shape);
  button.append(icon);
  return button;
}

function buildView(state, render) {
  const mode = state.mode ?? 'Track';
  const advanced = switchToggle('ADVANCED',!!state.advanced,value => {
    state.advanced = value;
    render();
  });
  advanced.classList.add('build-advanced');
  function changeMode(value) {
    if (value === mode) return;
    state.mode = value;
    placement = null;
    cancelPlacement();
    render();
  }
  const options = tabs(['Track','Station'],mode,changeMode);
  options.classList.add('build-modes');
  options.append(
    buildModeIcon('Add crossover','M2 6 C8 6 9 7 12 12 S16 18 22 18 M2 18 C8 18 9 17 12 12 S16 6 22 6',
      () => changeMode('Crossover'),mode === 'Crossover'),
    buildModeIcon('Delete','M4 6 H20 M9 6 V3 H15 V6 M6 6 L7 21 H17 L18 6 M10 10 L10.5 17 M14 10 L13.5 17',
      () => changeMode('Delete'),mode === 'Delete'),
    advanced,
  );
  const project = select([['','Create a project on placement'],...world.projects.map(item => [item.id,item.name])],selectedProject);
  project.addEventListener('change',() => {
    selectedProject = project.value || undefined;
    if (placement?.start) cancelPlacement();
    else repaint();
  });
  const kind = mode.toLowerCase();
  if (mode === 'Crossover' || mode === 'Delete') {
    if (placement?.kind !== kind) startPlacement({kind,lanes:2});
    return [field('Project',project),options];
  }
  const isStation = mode === 'Station';
  const trackType = select(Object.entries(trackTypes).map(([id,type]) => [id,type.name]),state.trackType);
  const maxLanes = !isStation && state.advanced && trackType.value === 'standard'
    ? maximumTrackLanes : trackTypes[trackType.value].maxLanes;
  const lanes = integer(Math.min(state.lanes ?? 1,maxLanes),1,maxLanes);
  const track = select([['standard','Standard'],['narrow','Narrow']],state.advanced && trackType.value === 'standard' ? state.track : 'standard');
  const power = select(Object.entries(powerTypes),state.power);
  const elevation = select([['surface','At grade'],['elevated','Elevated'],['tunnel','Tunnel']],state.elevation);
  const name = input('text',state.name ?? '',{maxlength:60,placeholder:'Optional'});
  const platforms = integer(state.platforms ?? 1,1,maxLanes+1);
  const platformWidth = select([['normal','Normal'],['narrow','Narrow'],['wide','Wide']],state.platformWidth ?? 'normal');
  const platformLayout = element('div',{class:'platform-layout',role:'group','aria-label':'Platform layout'});
  const layoutPreset = select([['','Custom']]);
  const stationName = () => state.advanced ? name.value.trim() : '';
  const placementSettings = () => ({
    kind:mode.toLowerCase(),lanes:Number(lanes.value),track:track.value,power:power.value,elevation:elevation.value,
    trackType:Number(lanes.value) <= trackTypes[trackType.value].maxLanes ? trackType.value : undefined,
    ...(mode === 'Station' ? {name:stationName(),platforms:Number(platforms.value),
      platformSlots:state.platformSlots,platformWidth:platformWidth.value} : {}),
  });
  function updatePlatforms() {
    if (!isStation) return;
    const trackCount = Number(lanes.value);
    const limit = trackCount+1;
    platforms.max = limit;
    if (Number(platforms.value)>limit) platforms.value = limit;
    state.platforms = platforms.value;
    state.platformSlots = stationPlatformSlots(trackCount,Number(platforms.value),state.platformSlots);
    const pattern = Array.from({length:limit},(_,slot) =>
      (state.platformSlots.includes(slot) ? 'x' : '') + (slot < trackCount ? 'o' : '')).join('');
    const presets = Object.entries(stationLayouts).filter(([key]) => key.replaceAll('x','').length === trackCount);
    layoutPreset.replaceChildren(element('option',{value:'',disabled:''},'Custom'),
      ...presets.map(([key,label]) => element('option',{value:key},label)));
    layoutPreset.value = Object.hasOwn(stationLayouts,pattern) ? pattern : '';
    platformLayout.style.gridTemplateColumns = `repeat(${trackCount},minmax(.85rem,1fr) .23rem) minmax(.85rem,1fr)`;
    const diagram = [];
    for (let slot = 0; slot < limit; slot++) {
      const selected = state.platformSlots.includes(slot);
      const label = slot === 0 ? 'Left of track 1' : slot === trackCount ? `Right of track ${trackCount}`
        : `Between tracks ${slot} and ${slot+1}`;
      const button = action('',() => {
        state.platformSlots = selected ? state.platformSlots.filter(value => value !== slot) : [...state.platformSlots,slot];
        platforms.value = state.platformSlots.length;
        platforms.dispatchEvent(new Event('input',{bubbles:true}));
        platformLayout.children[slot*2]?.focus();
      },{label,title:label,active:selected,disabled:selected && state.platformSlots.length === 1});
      diagram.push(button);
      if (slot < trackCount) diagram.push(element('span',{'aria-hidden':'true'}));
    }
    platformLayout.replaceChildren(...diagram);
  }
  layoutPreset.addEventListener('change',() => {
    if (!layoutPreset.value) return;
    let slot = 0;
    state.platformSlots = [];
    for (const symbol of layoutPreset.value) {
      if (symbol === 'o') slot++;
      else state.platformSlots.push(slot);
    }
    platforms.value = state.platformSlots.length;
    platforms.dispatchEvent(new Event('input',{bubbles:true}));
  });
  trackType.addEventListener('change',() => {
    state.trackType = trackType.value;
    render();
  });
  updatePlatforms();
  for (const [key,control] of Object.entries({lanes,track,power,elevation,name,platforms,platformWidth})) {
    control.addEventListener('input',() => {
      if (control.type === 'number' && !control.validity.valid) return;
      state[key] = control.value;
      if (key === 'lanes' || key === 'platforms') updatePlatforms();
      const settings = placementSettings();
      const sameTrack = sameTrackType(placement,settings);
      const sameLanes = placement.lanes === settings.lanes;
      const hadEnd = !!placement.end;
      const start = sameTrack ? placement.start : undefined;
      const end = sameTrack && sameLanes ? placement.end : undefined;
      if (start?.item && !sameLanes) {
        if (needsLaneMapping(start,settings.lanes)) start.laneMap = placementLaneMapping(start,settings.lanes,true);
        else delete start.laneMap;
      }
      startPlacement({...settings,start,end});
      if (end) {
        preview = placementPreview(end);
        repaint();
      }
      if (!sameTrack || (!sameLanes && (start?.item || hadEnd))) render();
    });
  }
  const settings = placementSettings();
  if (placement?.kind !== kind || placement.lanes !== settings.lanes || !sameTrackType(placement,settings)) {
    startPlacement(settings);
  }
  if (mode === 'Station' && placement.name !== stationName()) {
    placement.name = stationName();
    if (preview) {
      preview.name = placement.name;
      repaint();
    }
  }
  const trackCount = field('Parallel tracks',lanes);
  const end = placement?.end;
  return [field('Project',project),options,div('fields',
    isStation ? div('stack',trackCount,field('Platforms',platforms),
      field('Platform preset',layoutPreset),
      div('platform-config',small('Platform layout · left to right from start to end'),platformLayout),
      state.advanced ? field('Platform width',platformWidth) : null) : trackCount,
    field('Track type',trackType),state.advanced && trackType.value === 'standard' ? field('Track Gauge',track) : null,
    field('Electrification',power),field('Elevation',elevation),
    isStation && state.advanced ? field('Station name',name) : null),
    endConnectionControls(end),
    end ? action(`Place ${mode.toLowerCase()}`,() => finishSection(end),{primary:true}) : null];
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
  const groups = stationGroups(world);
  return [div('row',action('All projects',() => { state.projectId = null; render(); }),title(project.name)),
    ...project.items.map((item,index) => div('entry',div('',element('strong',{},groups.get(item.id)?.name ?? item.name ?? `Track ${index+1}`),
      small(`${item.lanes} track(s) · ${item.elevation}`)),action('Remove',() => removeDraftItem(project,item)))),
    div('row',action('Build project',() => {
      editConstruction(() => {
        buildProject(world,project.id,{charge:false});
        selectedProject = world.projects[0]?.id;
        state.projectId = null;
      },{built:true});
      refresh('Build');
      refresh('Stations');
      refresh('Routes');
      render();
      repaint();
      tell('Project built.');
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
      refresh('Stations');
      refresh('Routes');
      render();
      repaint();
    }),
    state.confirmDiscard === project.id ? small('Click Discard draft again to remove it.') : null)];
}
function trainView(state, render) {
  const tab = state.tab ?? 'Catalog';
  const nav = tabs(['Catalog','Custom','Fleet'],tab,value => { state.tab = value; render(); });
  function added() {
    refresh('Routes');
    repaint();
    tell('Trainset added to your fleet.');
  }
  if (tab === 'Custom') {
    const draft = state.consist ??= {engine:'diesel-commuter',cars:[{type:'single',seating:'coach'}]};
    const engine = select(Object.entries(customEngines).map(([id,model]) => [id,model.name]),draft.engine);
    engine.addEventListener('change',() => { draft.engine = engine.value; render(); });
    const model = customTrainDetails(draft.engine,draft.cars);
    const speed = model.dieselSpeed
      ? `${formatSpeed(model.dieselSpeed,world.units)} diesel · ${formatSpeed(model.speed,world.units)} electric`
      : formatSpeed(model.speed,world.units);
    const cars = draft.cars.map((car,index) => {
      const type = select(Object.entries(customCars).map(([id,spec]) => [id,spec.name]),car.type);
      type.addEventListener('change',() => {
        car.type = type.value;
        car.seating = car.type === 'cafe' ? null : car.seating ?? 'coach';
        render();
      });
      const seating = car.type === 'cafe' ? null : select(Object.entries(seatingClasses),car.seating);
      seating?.addEventListener('change',() => { car.seating = seating.value; });
      return div('entry',div('stack',field(`Car ${index+1}`,type),seating && field('Class',seating)),
        action('Remove',() => { draft.cars.splice(index,1); render(); },
          {label:`Remove car ${index+1}`,disabled:draft.cars.length === 1}));
    });
    return [nav,field('Engine',engine),small(`${speed} · ${formatLength(model.length,world.units)}`),...cars,
      div('row',action('Add car',() => { draft.cars.push({type:'single',seating:'coach'}); render(); },
        {disabled:draft.cars.length >= maximumCustomCars}),
      action('Add to fleet',() => {
        buyCustomTrain(world,draft.engine,draft.cars,{charge:false});
        added();
      },{primary:true}))];
  }
  if (tab === 'Fleet') {
    const fleet = world.fleet.map((unit,index) => {
      const model = trainModel(unit);
      const routes = world.routes.filter(route => Object.values(route.services).some(service => service.unitId === unit.id));
      return div('entry',div('',element('strong',{},`${index+1}. ${model.name}`),
        small(`${unit.cars} cars · ${formatLength(model.length,world.units)} · ${routes.map(route => route.name).join(', ') || 'No route assigned'}`),
        unit.consist && small(unit.consist.map(car => [customCars[car.type].name,seatingClasses[car.seating]].filter(Boolean).join(' · ')).join(', '))));
    });
    return [nav,...(fleet.length ? fleet : [p('No trainsets in your fleet.')])];
  }
  return [nav,...catalog.map(model => {
    const cars = integer(model.minCars,model.minCars,maximumCatalogCars);
    const length = small('');
    const update = () => {
      length.textContent = cars.validity.valid ? formatLength(cars.valueAsNumber*model.carLength,world.units) : '';
    };
    cars.addEventListener('input',update);
    update();
    const infrastructure = model.types ? model.types.map(type => trackTypes[type].name).join(' / ') : `${model.track} gauge`;
    const power = powerTypes[model.power] ?? model.power ?? (model.id === 'maglev' ? 'Powered guideway' : 'diesel');
    return div('entry train-catalog-entry',element('strong',{},model.name),field('Cars',cars,{shiftStep:10}),
      div('',small(`${infrastructure} · ${power} · ${formatSpeed(model.speed,world.units)}`),length),
      action('Add',() => {
        if (!cars.reportValidity()) return;
        buyTrain(world,model.id,cars.valueAsNumber,{charge:false});
        added();
      }));
  })];
}
function stationView() {
  if (!world.stations.length) return [p('Build a project with stations to see them here.'),action('Open Build',() => openTool('Build'))];
  const groups = stationGroups(world);
  const builtByGroup = new Map();
  for (const station of world.stations) {
    const group = groups.get(station.id);
    if (!builtByGroup.has(group)) builtByGroup.set(group,[]);
    builtByGroup.get(group).push(station);
  }
  function stationRow(station,label) {
    const serving = world.routes.filter(route => servicePeriods.some(period => {
      const service = route.services[period.id];
      return service?.unitId && (service.stops ?? route.stops).includes(station.id);
    }));
    const models = new Set(schedules.filter(({route, service}) => (service.stops ?? route.stops).includes(station.id))
      .map(entry => entry.plan.model.name));
    return div('entry',div('',element('strong',{},label),
      small(`${station.platforms} platforms · ${formatLength(station.length,world.units)} · ${station.track} gauge`),
      small(serving.map(route => route.name).join(', ') || 'No routes'),
      models.size ? small([...models].join(', ')) : null),
    action('Locate',() => { camera = {center:station.points[0],zoom:.18}; repaint(); }));
  }
  return [...builtByGroup].map(([group,stations]) => stations.length === 1 ? stationRow(stations[0],group.name)
    : element('section',{class:'stack'},title(group.name),
      ...stations.map((station,index) => stationRow(station,`Section ${index+1}`))));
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
  draft.offset ??= 0;
  const tab = state.tab ?? 'Identity';
  const back = action('All routes',() => { state.draft = null; render(); });
  const nav = tabs(['Identity','Stops','Service'],tab,value => { state.tab = value; render(); });
  const finish = action('Save route',() => {
    const invalid = windows.get('Routes')?.panel.querySelector('input[type=number]:invalid');
    if (invalid && !invalid.reportValidity()) return;
    if (!Number.isInteger(draft.offset) || draft.offset < 0 || draft.offset > 359) {
      throw new Error('Enter a departure offset from 0 to 359 minutes.');
    }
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
    const offset = integer(draft.offset,0,359);
    for (const [key,control] of Object.entries({name,letter,shape,type,offset})) {
      control.addEventListener('input',() => { draft[key] = key === 'offset' ? control.valueAsNumber : control.value; });
    }
    return [back,nav,div('fields',field('Route name',name),field('Symbol text',letter),field('Symbol shape',shape),
      field('Service type',type),routeColorField(draft),
      ...branchGroupFields(state,render),field('Departure offset (min)',offset)),finish];
  }
  if (tab === 'Stops') {
    const platform = (stationId,key,label) => {
      const station = world.stations.find(item => item.id === stationId);
      const control = integer(draft[key],1,station?.platforms ?? 0,{required:null,placeholder:'Any'});
      control.addEventListener('input',() => { draft[key] = control.value ? control.valueAsNumber : null; });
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
    const model = trainModel(unit);
    return [unit.id,`${index+1}. ${model.name}, ${unit.cars} cars`];
  })];
  const train = select(units,service.unitId);
  const interval = integer(service.interval,1,360);
  train.addEventListener('change',() => { service.unitId = train.value; });
  interval.addEventListener('input',() => { service.interval = interval.valueAsNumber; });
  return [back,nav,field('Operating period',periodSelect),div('fields',field('Trainset',train),field('Interval (min)',interval)),
    toggle('Use different stops for this period',!!service.stops,checked => {
      if (checked) service.stops = [...draft.stops];
      else delete service.stops;
      render();
    }),...(service.stops ? stopEditor(service.stops,render) : []),finish];
}
function stopEditor(stops, render) {
  const remaining = world.stations.filter(station => !stops.includes(station.id));
  const groups = stationGroups(world);
  function stopLabel(station) {
    const group = groups.get(station.id);
    const builtMembers = group.members.filter(member => world.stations.includes(member));
    return builtMembers.length === 1 ? group.name : `${group.name} · Section ${builtMembers.indexOf(station)+1}`;
  }
  const candidates = select([['','Select a station'],...remaining.map(station => [station.id,stopLabel(station)])]);
  function move(index,delta) {
    [stops[index],stops[index+delta]] = [stops[index+delta],stops[index]];
    render();
  }
  return [
    ...stops.map((stationId,index) => {
      const station = world.stations.find(item => item.id === stationId);
      return div('entry',`${index+1}. ${station ? stopLabel(station) : 'Missing station'}`,div('row',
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
  const finances = switchToggle('Finances',world.financesEnabled === true,value => {
    world.financesEnabled = value;
  });
  const units = switchToggle('',world.units !== 'metric',value => {
    world.units = value ? 'imperial' : 'metric';
    refresh('Stations');
    refresh('Trains');
  });
  units.classList.add('units-toggle');
  units.firstElementChild.setAttribute('aria-label','Use imperial units');
  units.prepend(element('span',{},'Metric'));
  units.append(element('span',{},'Imperial'));
  return [field('Appearance',appearance),units,div('settings-option',finances,
    small('Finance features will be available in a future update.')),action('Save game',async () => {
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
  queueRepaint();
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
