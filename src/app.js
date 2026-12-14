import {
  buildProject, buyCustomTrain, buyTrain, catalog, cities, customCars, customEngines, customTrainDetails, fleetTrainTypes,
  maximumCatalogCars, maximumCustomCars, maximumCustomStationTracks, maximumTrackLanes, minimumCustomCars,
  maximumStationLength, minimumStationLength, newWorld, normalizedPower, pathLength, powerTypes, seatingClasses,
  endpoint, routeCatalogCarSteps, sameTrackCharacteristics, stationCenter, stationLayouts, stationLengthRange, stationPassSpeed, stationPlatformSlots,
  trackTypes, trainModel, trainTypeKey, validateConstructionItem, validateTrackConnections, validStationLength,
} from './railway.js';
import { formatLength, formatSpeed, mapScaleBars } from './units.js';
import { legacyCoordinateName, stationAreaName, unnamedStation } from './station-names.js';
import { allStations, nearbyStationGroup, stationGroups } from './station-groups.js';
import { closestEndpoint, closestInfrastructure, closestTrackPosition, createProjection, crossoverOnTrack, elevationAt, elevationNames, elevationProfile, elevationType, mercator, geographic, maximumGrade, parallelTrackPaths, sliceTrackPath, stationLaneMapping, stationOnTrack, stationPlatformBlocks, trackCurvePercent, trackCurveSpeed, trackLaneMapping, trackSectionGeometry, tracksWithStationApproaches, validateElevationClearance } from './geometry.js';
import { compileServices, demandLevels, demandServicesFor, getActiveTrains, maximumServiceTrains, periodIsActive, validateRoute } from './simulation.js';
import { drawMap, drawRouteSymbol, elevatedTrackEdgeColor, layerOptions, railPowerStyles, stationPlatformStyles } from './map.js';
import { clearMapTiles, landUseStyles } from './basemap.js';
import { boundaryLayers, mapLayerEnabled } from './geography-layers.js';
import { findToolPosition, toolGap } from './tool-layout.js';
import { createTutorialSpotlight, overviewGuide, toolGuides } from './tutorial.js';
import { collegeCityMaps, largeCityMaps } from './city-map-locations.js';
import { timeRenderer } from './performance-profile.js';

const app = document.querySelector('#app');
const notice = document.querySelector('#notice');
const saves = window.railwaySaves;
const startingCities = [...largeCityMaps,...collegeCityMaps].map(({key,name,state,lat,lon}) => ({
  key,name:state === 'DC' ? 'Washington, D.C.' : name,state,lat,lon,
})).sort((a,b) => a.name.localeCompare(b.name) || a.state.localeCompare(b.state));
const speeds = [0,1,5,20];
const routeColorPresets = [
  ['Black','#000000'], ['Blue','#0000ff'], ['Deep Teal','#006a78'], ['Jade','#008c73'],
  ['Green','#00c000'], ['Forest Green','#196441'], ['Azure','#207dcf'], ['Navy','#243264'],
  ['Turquoise','#24c8d2'], ['Royal Blue','#344dbd'], ['Leaf Green','#429a35'], ['Slate','#647287'],
  ['Sky Blue','#67b9f5'], ['Plum','#69265d'], ['Mint','#69ddb2'], ['Violet','#7844ba'],
  ['Grey','#808080'], ['Periwinkle','#9298f3'], ['Mustard','#a68416'], ['Burnt Orange','#b84c18'],
  ['Chartreuse','#b8d94b'], ['Magenta','#bd3594'], ['Signal Red','#d62f3a'], ['Rose Pink','#f18aba'],
  ['Tangerine','#f28b24'], ['Coral','#fa7167'], ['Red','#ff0000'], ['Orange','#ff8000'],
  ['Amber','#ffc145'], ['Yellow','#ffff00'], ['White','#ffffff'],
];
const tools = ['Projects','Build','Trains','Stations','Routes','Population','Metrics','Map','Settings','Help'];
const windows = new Map();
let slots = [];
let world, slot, canvas, viewport, clock, hint, trackReadout, camera;
const guideSeen = name => localStorage.getItem(`tutorial:${name}`) === 'seen';
const guideProgress = new Map();
let guide, guideArea, guideLayer, spotlight, guideTargets = [], guideFrame = 0, spotlightFrame = 0;
let schedules = [];
let speed = 0;
let placement = null;
let routeMapEditor;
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
let mapDragging = false;
let zoomMotion;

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
const dropdownTooltip = element('div',{class:'cursor-popup dropdown-tooltip',hidden:'','aria-hidden':'true'});
const cursorDeleteMenu = element('div',{class:'cursor-popup cursor-delete-menu',hidden:''});
const dropdownTooltipDelay = 2000;
let dropdownHover;
let dropdownTooltipTimer;
let cursorDeleteTarget;
const cursorDelete = action('Delete',() => {
  const target = cursorDeleteTarget;
  hideCursorDeleteMenu();
  if (target?.control.isConnected) target.remove();
});
cursorDeleteMenu.append(cursorDelete);
document.body.append(dropdownTooltip,cursorDeleteMenu);
function positionCursorPopup(popup,x,y) {
  const {width,height} = popup.getBoundingClientRect();
  const left = x+12+width <= window.innerWidth-8 ? x+12 : Math.max(8,x-width-12);
  const top = y+16+height <= window.innerHeight-8 ? y+16 : Math.max(8,y-height-10);
  popup.style.left = `${left}px`;
  popup.style.top = `${top}px`;
}
function hideDropdownTooltip() {
  clearTimeout(dropdownTooltipTimer);
  dropdownHover = undefined;
  dropdownTooltip.hidden = true;
}
function queueDropdownTooltip(control,event) {
  hideDropdownTooltip();
  if (control.matches(':open') || !cursorDeleteMenu.hidden) return;
  dropdownHover = {control,x:event.clientX,y:event.clientY};
  dropdownTooltipTimer = setTimeout(() => {
    const label = control.selectedOptions[0]?.text;
    if (!label || dropdownHover?.control !== control || !control.isConnected || control.matches(':open')) return;
    dropdownTooltip.textContent = label;
    dropdownTooltip.hidden = false;
    positionCursorPopup(dropdownTooltip,dropdownHover.x,dropdownHover.y);
  },dropdownTooltipDelay);
}
function hideCursorDeleteMenu() {
  cursorDeleteMenu.hidden = true;
  cursorDeleteTarget = undefined;
}
function showCursorDeleteMenu(event,control,remove) {
  event.preventDefault();
  hideDropdownTooltip();
  cursorDeleteTarget = {control,remove};
  cursorDeleteMenu.hidden = false;
  const position = event.button === 2 ? event : control.getBoundingClientRect();
  positionCursorPopup(cursorDeleteMenu,position.clientX ?? position.left,position.clientY ?? position.bottom);
  cursorDelete.focus({preventScroll:true});
}
function hideCursorPopups() {
  hideDropdownTooltip();
  hideCursorDeleteMenu();
}
window.addEventListener('resize',hideCursorPopups);
document.addEventListener('scroll',hideCursorPopups,true);
document.addEventListener('pointerdown',event => {
  if (!cursorDeleteMenu.contains(event.target)) hideCursorDeleteMenu();
},true);
document.addEventListener('keydown',event => {
  if (event.key !== 'Escape' || cursorDeleteMenu.hidden) return;
  event.stopPropagation();
  cursorDeleteTarget.control.focus({preventScroll:true});
  hideCursorDeleteMenu();
},true);
const p = text => element('p',{},text);
const small = text => element('small',{},text);
const title = text => element('h3',{},text);
let noticeMotion;
function tell(message,placementNotice = false) {
  clearTimeout(noticeTimer);
  noticeMotion?.cancel();
  notice.textContent = message;
  if (placementNotice && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    noticeMotion = notice.animate([
      {transform:'scale(1.18)',opacity:1,offset:0},
      {transform:'scale(1)',opacity:1,offset:.2,easing:'ease-out'},
      {transform:'scale(1)',opacity:1,offset:.78},
      {transform:'scale(.92)',opacity:0,offset:1},
    ],{duration:3600,fill:'forwards'});
  }
  noticeTimer = setTimeout(() => {
    notice.textContent = '';
    noticeMotion?.cancel();
  },placementNotice ? 3600 : 4500);
}
function action(label, fn, options = {}) {
  const button = element('button',{type:'button',class:options.primary ? 'primary' : '',title:options.title,'aria-label':options.label},label);
  if (options.active != null) button.setAttribute('aria-pressed',options.active);
  button.disabled = !!options.disabled;
  async function invoke(event) {
    try { await fn(event); } catch (error) { tell(error.message,options.placementNotice); }
  }
  button.addEventListener('click',invoke);
  if (options.repeat) repeatOnHold(button,invoke);
  return button;
}
function repeatOnHold(button,invoke) {
  let repeated = false;
  button.addEventListener('click',event => {
    if (event.detail && repeated) {
      repeated = false;
      event.stopImmediatePropagation();
    }
  },true);
  button.addEventListener('pointerdown',event => {
    if (!event.isPrimary || event.button !== 0 || button.disabled) return;
    repeated = false;
    button.setPointerCapture(event.pointerId);
    const hold = new AbortController();
    let timer;
    function stop() {
      clearTimeout(timer);
      hold.abort();
    }
    function repeat() {
      if (!button.isConnected || button.disabled) {
        stop();
        return;
      }
      repeated = true;
      invoke(event);
      timer = setTimeout(repeat,100);
    }
    const options = {capture:true,signal:hold.signal};
    for (const type of ['pointerup','pointercancel']) {
      window.addEventListener(type,release => {
        if (release.pointerId === event.pointerId) stop();
      },options);
    }
    button.addEventListener('lostpointercapture',release => {
      if (release.pointerId === event.pointerId) stop();
    },options);
    window.addEventListener('blur',stop,options);
    timer = setTimeout(repeat,350);
  });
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
  const display = element('button',{type:'button',class:'select-value'},element('selectedcontent'));
  const node = element('select',{},display,values.map(option => {
    const [id,label] = Array.isArray(option) ? option : [option,option];
    return element('option',{value:id},String(label));
  }));
  if (value != null) node.value = value;
  node.addEventListener('pointerenter',event => queueDropdownTooltip(node,event));
  node.addEventListener('pointermove',event => {
    if (dropdownHover?.control !== node) return;
    dropdownHover.x = event.clientX;
    dropdownHover.y = event.clientY;
    if (!dropdownTooltip.hidden) positionCursorPopup(dropdownTooltip,event.clientX,event.clientY);
  });
  for (const type of ['pointerleave','pointerdown','keydown','blur','input']) {
    node.addEventListener(type,hideDropdownTooltip);
  }
  return node;
}
function field(label,control,{shiftStep = 1,detail} = {}) {
  const caption = element('label',{class:'field'},element('span',{},label,detail),control);
  const numeric = control.type === 'number';
  if (!numeric && control.tagName !== 'SELECT') return caption;
  function nextValue(direction,steps = 1) {
    if (control.disabled) return null;
    if (numeric) {
      const value = control.valueAsNumber;
      if (control.step === 'any') return (Number.isFinite(value) ? value : 0)+direction*steps;
      const min = Number(control.min);
      const max = Number(control.max);
      const step = Number(control.step);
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
    },{label:name,repeat:numeric});
    button.classList.add('field-step',numeric ? 'number-step' : 'dropdown-arrow');
    return button;
  }
  const previous = stepButton(-1);
  const next = stepButton(1);
  function syncDropdown() {
    previous.disabled = nextValue(-1) === null;
    next.disabled = nextValue(1) === null;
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
  routeMapEditor = undefined;
  clearGuide();
  hideCursorPopups();
  cancelToolDrag?.();
  clearMapTiles();
  speed = 0;
  world = null;
  finishZoom();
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
    if (entry.world) card.addEventListener('contextmenu',event => {
      showCursorDeleteMenu(event,card,() => confirmWorldDeletion(entry,card));
    });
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
function confirmWorldDeletion(entry,card) {
  const heading = element('h2',{id:'delete-world-title'},'Delete world?');
  const description = element('p',{id:'delete-world-description'},
    `Permanently delete “${entry.world.name}” from Save ${entry.id}, including its autosaves?`);
  const errorMessage = element('small',{role:'alert',hidden:''});
  const cancel = action('Cancel',() => dialog.close());
  const confirm = action('Confirm delete',async () => {
    confirm.disabled = cancel.disabled = true;
    errorMessage.hidden = true;
    try {
      await saves.remove(entry.id,entry.world.id);
    } catch (error) {
      errorMessage.textContent = error.message;
      errorMessage.hidden = false;
      confirm.disabled = cancel.disabled = false;
      return;
    }
    dialog.close();
    await home();
    app.querySelectorAll('.slots > button')[entry.id-1]?.focus();
  },{primary:true});
  const dialog = element('dialog',{class:'delete-world-dialog','aria-labelledby':heading.id,'aria-describedby':description.id},
    div('stack',heading,description,errorMessage,div('row',cancel,confirm)));
  dialog.addEventListener('cancel',event => {
    if (confirm.disabled) event.preventDefault();
  });
  dialog.addEventListener('close',() => {
    dialog.remove();
    if (card.isConnected) card.focus({preventScroll:true});
  },{once:true});
  app.append(dialog);
  dialog.showModal();
  cancel.focus();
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
  const city = cities.find(city => city.name === 'Atlanta');
  startWorld(null,newWorld(city,'Tutorial · Atlanta'),{center:city,zoom:.024});
  if (guideSeen('Overview')) openTool('Help');
  else startGuide('Overview');
}
function clearGuide() {
  guide = null;
  cancelAnimationFrame(guideFrame);
  cancelAnimationFrame(spotlightFrame);
  guideFrame = 0;
  spotlightFrame = 0;
  for (const target of guideTargets) target.removeAttribute('data-tutorial-target');
  guideTargets = [];
  if (guideArea) guideArea.hidden = true;
  if (guideLayer) guideLayer.hidden = true;
}
function paintGuideSpotlight() {
  const panel = windows.get(guide.name)?.panel;
  const fallback = panel?.querySelector('header') ?? app.querySelector('.toolbar');
  spotlight.paint(guideArea,guideTargets,fallback);
}
function trackGuideSpotlight() {
  if (!guide) return;
  paintGuideSpotlight();
  spotlightFrame = requestAnimationFrame(trackGuideSpotlight);
}
function guideControls(scope, selector) {
  if (!Array.isArray(selector)) return [...scope.querySelectorAll(selector)];
  const [tag,...labels] = selector;
  return [...scope.querySelectorAll(tag)]
    .filter(node => labels.includes(node.getAttribute('aria-label') ?? node.textContent.trim()));
}
function updateGuideTargets(reveal = false) {
  if (!guide) return;
  cancelAnimationFrame(guideFrame);
  guideFrame = requestAnimationFrame(() => {
    guideFrame = 0;
    const {name,index,steps} = guide;
    const [, , target, {extra} = {}] = steps[index];
    const panel = windows.get(name)?.panel;
    const scope = panel ?? app;
    const matches = guideControls(scope,target);
    if (extra) matches.push(...app.querySelectorAll(extra));
    for (const node of guideTargets) if (!matches.includes(node)) node.removeAttribute('data-tutorial-target');
    guideTargets = matches;
    for (const node of matches) node.setAttribute('data-tutorial-target','');
    if (reveal) matches.find(node => panel?.contains(node))?.scrollIntoView({block:'nearest'});
    paintGuideSpotlight();
  });
}
function showGuidePages(name, pages) {
  const panel = windows.get(name)?.panel;
  if (!panel) return;
  for (const page of pages) {
    const controls = guideControls(panel,['button,summary',page]);
    const control = controls.find(node => node.dataset.projectId && node.dataset.projectId === selectedProject) ?? controls[0];
    if (control && !control.disabled && control.getAttribute('aria-pressed') !== 'true' &&
        !control.matches('details[open] > summary')) control.click();
  }
}
function startGuide(name, replay = false) {
  if (guide?.name === name && !replay) return;
  clearGuide();
  const steps = name === 'Overview' ? overviewGuide : toolGuides[name];
  guide = {name,steps,index:replay ? 0 : guideProgress.get(name) ?? 0};
  guideArea.hidden = false;
  guideLayer.hidden = false;
  const title = element('strong');
  const instruction = p('');
  const announcement = element('div',{'aria-live':'polite','aria-atomic':'true'},title,instruction);
  function showStep() {
    const [heading, description,,{pages = []} = {}] = steps[guide.index];
    title.textContent = `${name === 'Overview' ? 'Interface tour' : name + ' guide'} · ${guide.index+1}/${steps.length} · ${heading}`;
    instruction.textContent = description;
    back.disabled = guide.index === 0;
    next.textContent = guide.index === steps.length-1 ? 'Finish' : 'Next';
    guideProgress.set(name,guide.index);
    showGuidePages(name,pages);
    updateGuideTargets(true);
  }
  function finish() {
    localStorage.setItem(`tutorial:${name}`,'seen');
    guideProgress.delete(name);
    clearGuide();
    if (name === 'Overview' && slot === null) return home();
    const panel = windows.get(name)?.panel;
    const button = [...document.querySelectorAll('.toolbar > button')].find(button => button.textContent === name);
    (panel?.querySelector('header button') ?? button)?.focus();
  }
  const back = action('Back',() => { guide.index--; showStep(); });
  const next = action('Next',() => {
    if (guide.index === steps.length-1) return finish();
    guide.index++;
    showStep();
  },{primary:true});
  guideArea.replaceChildren(announcement,div('row',back,next,action('Skip',finish,{label:'Skip guide'})));
  showStep();
  spotlightFrame = requestAnimationFrame(trackGuideSpotlight);
  next.focus({preventScroll:true});
}
function pickCity(initialSlot) {
  const choices = slots.filter(entry => !entry.world && !entry.error);
  if (!choices.length) {
    tell('All three save slots are occupied.');
    return;
  }
  const defaultCity = startingCities.find(city => city.key === 'washington');
  const cityLabel = city => city.state === 'DC' ? city.name : `${city.name}, ${city.state}`;
  const citySearch = input('text','',{placeholder:cityLabel(defaultCity),autocomplete:'off',role:'combobox',
    'aria-autocomplete':'list','aria-expanded':'false','aria-controls':'starting-city-results'});
  const cityResults = element('ul',{id:'starting-city-results',class:'city-results',role:'listbox','aria-label':'Starting cities',hidden:''});
  let city = defaultCity;
  let matches = [];
  let activeIndex = 0;
  const slotSelect = select(choices.map(entry => [entry.id,`Save ${entry.id}`]),initialSlot ?? choices[0].id);
  const name = input('text','',{maxlength:60,placeholder:'Use the starting city name'});
  const picker = element('canvas',{class:'map city-map','aria-label':'Map of starting cities'});
  const create = action('Create World',async () => {
    if (loading || !city) return;
    loading = true;
    try {
      const id = Number(slotSelect.value);
      const {name:cityName,lat,lon} = city;
      const created = newWorld({name:cityName,lat,lon},name.value.trim() || cityName);
      await saves.save(id,created);
      startWorld(id,created);
    } finally { loading = false; }
  },{primary:true});
  function activateCity(index, reveal = false) {
    cityResults.children[activeIndex]?.setAttribute('aria-selected','false');
    activeIndex = index;
    city = matches[index];
    create.disabled = !city;
    const option = city && cityResults.children[index];
    if (option) {
      option.setAttribute('aria-selected','true');
      citySearch.setAttribute('aria-activedescendant',option.id);
      if (reveal) option.scrollIntoView({block:'nearest'});
    } else citySearch.removeAttribute('aria-activedescendant');
  }
  function filterCities() {
    const words = citySearch.value.trim().toLowerCase().split(/[\s,]+/).filter(Boolean);
    matches = startingCities.filter(city => words.every(word =>
      `${city.name} ${city.state}`.toLowerCase().includes(word)));
    cityResults.replaceChildren(...matches.map((item,index) => element('li',
      {id:`starting-city-${item.key}`,role:'option','data-index':index,'aria-selected':'false'},cityLabel(item))));
    if (!matches.length) cityResults.append(element('li',{class:'city-no-results'},'No matching cities'));
    cityResults.scrollTop = 0;
    activateCity(Math.max(0,matches.indexOf(city)));
  }
  function showCityResults(show) {
    cityResults.hidden = !show;
    citySearch.setAttribute('aria-expanded',show);
    if (show) filterCities();
    else citySearch.removeAttribute('aria-activedescendant');
  }
  function chooseCity(item) {
    city = item;
    citySearch.value = cityLabel(item);
    create.disabled = false;
    showCityResults(false);
    citySearch.blur();
  }
  citySearch.addEventListener('focus',() => showCityResults(true));
  citySearch.addEventListener('blur',() => showCityResults(false));
  citySearch.addEventListener('click',() => { if (cityResults.hidden) showCityResults(true); });
  citySearch.addEventListener('input',() => showCityResults(true));
  citySearch.addEventListener('keydown',event => {
    if (event.key === 'Escape' && !cityResults.hidden) {
      event.preventDefault();
      showCityResults(false);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (cityResults.hidden) showCityResults(true);
      else if (matches.length) activateCity(Math.max(0,Math.min(matches.length-1,
        activeIndex + (event.key === 'ArrowDown' ? 1 : -1))),true);
    } else if (event.key === 'Enter' && !cityResults.hidden && city) {
      event.preventDefault();
      chooseCity(city);
    }
  });
  cityResults.addEventListener('mousedown',event => {
    if (event.target.closest('[role=option]')) event.preventDefault();
  });
  cityResults.addEventListener('click',event => {
    const option = event.target.closest('[data-index]');
    if (option) chooseCity(matches[Number(option.dataset.index)]);
  });
  app.replaceChildren(element('section',{class:'launch'},element('h1',{},'Pick your city'),picker,
    element('section',{class:'tool world-setup'},div('content stack',
      div('fields world-setup-fields',field('World name',name),
        div('city-search-field',field('Starting city',citySearch),cityResults)),
      field('Save slot',slotSelect),
      div('row',action('Back',home),create)))));
  let pickerProjection;
  function draw() {
    const zoom = Math.min(picker.clientWidth/6800000,picker.clientHeight/4200000);
    pickerProjection = drawMap(picker,{center:{lat:38.8,lon:-96},zoom},null,{picker:true});
  }
  picker.addEventListener('click',event => {
    const rect = picker.getBoundingClientRect();
    const index = cities.findIndex(item => {
      const point = pickerProjection.project(item);
      return Math.hypot(point.x-event.clientX+rect.left,point.y-event.clientY+rect.top) < 14;
    });
    if (index >= 0) {
      const selected = startingCities.find(item => item.name === cities[index].name);
      if (selected) chooseCity(selected);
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
  finishZoom();
  camera = {center:{lat:38.8,lon:-96},zoom:overviewZoom()};
  schedule();
}
function startWorld(id, value, view) {
  clearGuide();
  slot = id;
  world = value;
  const renamed = new Map();
  for (const station of allStations(world)) {
    if (!legacyCoordinateName.test(station.name)) continue;
    if (!renamed.has(station.name)) renamed.set(station.name,availableStationName(unnamedStation));
    station.name = renamed.get(station.name);
  }
  for (const item of [...world.tracks,...world.stations,...world.projects.flatMap(project => project.items)]) {
    if (item.elevationMeters == null) Object.assign(item,elevationProfile(item.points,elevationAt(item),elevationAt(item)));
    else item.elevation = elevationType(elevationAt(item,.5));
  }
  const storedColors = localStorage.getItem(routeColorsKey());
  if (storedColors !== null) world.colors = JSON.parse(storedColors);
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
  canvas = element('canvas',{class:'map','aria-label':'Rail network map',tabindex:'0'});
  viewport = div('',canvas);
  viewport.id = 'viewport';
  hint = div('placement');
  hint.hidden = true;
  trackReadout = div('track-readout');
  trackReadout.hidden = true;
  const scale = element('div',{class:'map-scale',role:'group','aria-label':'Map scale'},
    div('map-scale-bar'),div('map-scale-bar'));
  viewport.append(div('map-bottom-left',div('map-controls',
    action('+',() => zoomAt(1.6),{label:'Zoom in',repeat:true}),
    action('−',() => zoomAt(.625),{label:'Zoom out',repeat:true}),
    action('City',() => { finishZoom(); camera = {center:world.city,zoom:.024}; repaint(); }),
    action('U.S.',() => showUS())
  ),scale),hint,trackReadout);
  clock = element('span',{id:'clock'});
  const speedButtons = speeds.map(rate => action(rate ? `${rate}×` : 'Pause',() => {
    speed = rate;
    speedButtons.forEach((button,index) => button.setAttribute('aria-pressed',rate === speeds[index]));
  },{active:rate === 0}));
  const toolbar = div('toolbar',action('Home',async () => {
    if (slot !== null) await saves.save(slot,world);
    await home();
  }),tools.map(name => Object.hasOwn(renderers,name)
    ? action(name,() => toggleTool(name))
    : element('button',{type:'button','aria-disabled':'true',title:'Coming soon'},name)));
  const status = div('statusbar',
    element('strong',{},world.name),
    trackKeyView(),
    div('row',clock,speedButtons));
  guideArea = element('aside',{class:'tutorial-guide','aria-label':'Tutorial',hidden:''});
  guideLayer = element('div',{class:'tutorial-layer',hidden:''});
  spotlight = createTutorialSpotlight();
  guideLayer.append(spotlight.shade,guideArea);
  app.replaceChildren(div('game',toolbar,viewport,status,guideLayer));
  updateTrackKey();
  bindMap();
  if (view || world.stations.length || world.tracks.length || world.projects.some(project => project.items.length)) repaint();
  else showUS();
}
function trackKeyView() {
  const keyItem = (name,attributes,color) => {
    const swatch = element('span',{class:'track-key-swatch','aria-hidden':'true',...attributes});
    if (attributes?.['data-elevation'] === 'elevated') swatch.style.setProperty('--elevated-track-edge',elevatedTrackEdgeColor);
    if (color) swatch.style.color = color;
    return element('small',{},swatch,name);
  };
  const powerNames = {none:'No power','third rail':'Third rail (3R)','low-voltage':'Low-voltage (LV)',
    'high-voltage':'High-voltage (HV)'};
  return element('aside',{class:'track-key','aria-label':'Track key'},
    div('track-key-group',keyItem('At grade',{'data-elevation':'surface'}),
      keyItem('Elevated',{'data-elevation':'elevated'}),keyItem('Tunnel',{'data-elevation':'tunnel'})),
    div('track-key-group',...Object.entries(railPowerStyles).map(([power,{color}]) =>
      keyItem(powerNames[power],null,color)),keyItem('Change',{'data-joint':''})),
    div('track-key-group',...Object.values(stationPlatformStyles).map(({label,color}) =>
      keyItem(label,null,color))));
}
function updateTrackKey() {
  const key = app.querySelector('.track-key');
  const boxed = world.trackKeyPlacement === 'map';
  const target = boxed ? viewport : app.querySelector('.statusbar');
  key.classList.toggle('track-key-box',boxed);
  key.hidden = world.trackKeyVisible === false;
  if (key.parentElement !== target) {
    if (boxed) target.append(key);
    else target.insertBefore(key,target.lastElementChild);
  }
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
let queuedFullRepaint = false;
function queueRepaint(dynamicOnly = false) {
  if (!dynamicOnly) queuedFullRepaint = true;
  if (!repaintFrame) repaintFrame = requestAnimationFrame(time => {
    repaintFrame = 0;
    const updateStaticScene = queuedFullRepaint;
    queuedFullRepaint = false;
    if (zoomMotion) advanceZoom(time);
    repaint(true,!updateStaticScene);
    if (zoomMotion) queueRepaint();
  });
}
function repaint(fromFrame = false,dynamicOnly = false) {
  if ((mapDragging || zoomMotion) && !fromFrame) {
    queueRepaint();
    return;
  }
  if (repaintFrame) cancelAnimationFrame(repaintFrame);
  repaintFrame = 0;
  queuedFullRepaint = false;
  if (!canvas?.isConnected || !world) return;
  const updatePreview = pendingMapPreview;
  pendingMapPreview = undefined;
  updatePreview?.();
  const current = new Map();
  const moment = world.clock % 1440;
  for (const entry of schedules) {
    const onDuty = periodIsActive(entry.period,moment);
    if (!current.has(entry.route.id) || onDuty) current.set(entry.route.id,entry);
  }
  const visibleDraft = windows.has('Build') ? activeDraft() : undefined;
  const trains = mapLayerEnabled(world.layers,'trains')
    ? timeRenderer('train_simulation',() => getActiveTrains(schedules,world.clock)) : [];
  const view = timeRenderer(dynamicOnly ? 'map_dynamic_draw' : 'map_full_draw',() => drawMap(canvas,camera,world,{
    repaint,
    dragging:mapDragging,
    zooming:!!zoomMotion,
    cacheStaticScene:true,
    dynamicOnly,
    drafts:visibleDraft?.items,preview,anchor:placement?.editTarget?.point ?? placement?.start?.trackPosition?.point ??
      hoveredConnection?.trackPosition?.point ?? (placement?.start?.laneMap ? undefined : placement?.start?.point),
    laneConnections:[placement?.start,placement?.end,hoveredConnection].filter(snap => snap?.laneMap),
    inactiveDrafts:world.projects.flatMap(project => project === visibleDraft ? [] : project.items),
    routes:[...current.values()],
    trains,
  }));
  if (routeMapEditor) {
    drawRouteMapSelections(view);
    positionRouteMapMarkers(view);
  }
  const latitude = view.unproject({x:0,y:canvas.clientHeight-24}).lat;
  const bars = viewport.querySelector('.map-scale').children;
  mapScaleBars(camera.zoom/Math.cos(latitude*Math.PI/180)).forEach(({label,width},index) => {
    const bar = bars[index];
    if (bar.textContent !== label) bar.textContent = label;
    const pixels = `${Math.round(width*2)/2}px`;
    if (bar.style.getPropertyValue('--scale-width') !== pixels) bar.style.setProperty('--scale-width',pixels);
  });
  updateStatus();
}
function drawRouteMapSelections(view) {
  const leg = routeEditLeg();
  if (!leg) return;
  const saved = routeTrackChoice(routeMapEditor.state.draft,leg.from,leg.to)?.segments ?? [];
  const preview = routeMapEditor.menu.hidden ? null : routeMapEditor.branchPreview;
  const selections = preview ? [...saved,preview] : saved;
  if (!selections.length) return;
  const context = canvas.getContext('2d');
  const scaleX = canvas.width/canvas.clientWidth, scaleY = canvas.height/canvas.clientHeight;
  context.save();
  context.setTransform(scaleX,0,0,scaleY,0,0);
  context.lineWidth = 5;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.fillStyle = '#182825';
  for (const selection of selections) {
    context.strokeStyle = selection === preview ? '#f6dc8a' : '#9ee2c7';
    const track = world.tracks.find(item => item.id === selection.itemId);
    const path = track && parallelTrackPaths(track)[selection.lane ?? 0];
    if (!path) continue;
    context.beginPath();
    path.forEach((point,index) => {
      const projected = view.project(point);
      if (index) context.lineTo(projected.x,projected.y);
      else context.moveTo(projected.x,projected.y);
    });
    context.stroke();
    if (selection.node) {
      const [lat,lon] = selection.node.split(',').map(Number);
      const projected = view.project({lat,lon});
      context.beginPath();
      context.arc(projected.x,projected.y,7,0,Math.PI*2);
      context.fill();
      context.stroke();
    }
  }
  context.restore();
}
function zoomAt(factor) {
  const nextZoom = (zoomMotion?.target ?? camera.zoom)*factor;
  if (factor < 1 && nextZoom <= overviewZoom()) {
    if (zoomMotion || camera.zoom !== overviewZoom() || camera.center.lat !== 38.8 || camera.center.lon !== -96) showUS();
    return;
  }
  queueZoom(factor,{x:canvas.clientWidth/2,y:canvas.clientHeight/2});
}
function queueZoom(factor,point,preview) {
  const target = Math.max(overviewZoom(),Math.min(4,(zoomMotion?.target ?? camera.zoom)*factor));
  if (target === camera.zoom && !zoomMotion) return;
  zoomMotion = {target,point,lastFrame:zoomMotion?.lastFrame,preview};
  canvas.classList.add('zooming');
  queueRepaint();
}
function finishZoom() {
  zoomMotion = undefined;
  canvas?.classList.remove('zooming');
}
function setMapZoom(zoom,x,y) {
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
}
function advanceZoom(time) {
  const {target,point,lastFrame,preview} = zoomMotion;
  const difference = Math.log(target/camera.zoom);
  const elapsed = lastFrame == null ? 1000/60 : time-lastFrame;
  const finished = Math.abs(difference) < .002;
  setMapZoom(finished ? target : camera.zoom*Math.exp(difference*(1-Math.exp(-elapsed/38))),point.x,point.y);
  if (preview) pendingMapPreview = preview;
  if (finished) finishZoom();
  else zoomMotion.lastFrame = time;
}
function bindMap() {
  mapDragging = false;
  finishZoom();
  let down;
  let previousDeleteTarget;
  let deleteTarget;
  function mouse(event) {
    const rect = canvas.getBoundingClientRect();
    return {x:event.clientX-rect.left,y:event.clientY-rect.top};
  }
  function mapPosition(point) {
    return createProjection(camera.center,camera.zoom,canvas.clientWidth,canvas.clientHeight).unproject(point);
  }
  function updatePreview(point) {
    if (!placement || placement.end || ['delete','edit'].includes(placement.kind)) return;
    const position = mapPosition(point);
    if (placement.kind === 'crossover') {
      const target = crossoverTarget(position);
      if (target) preview = crossoverOnTrack(target);
      else clearPreview();
      return;
    }
    const {start,lanes} = placement;
    const target = snapped(position);
    if (target.incompatible || (start && (samePoint(start.point,target.point) ||
      (start.trackPosition && !target.trackPosition)))) clearPreview();
    else {
      hoveredConnection = target.item
        ? {...target,laneMap:placementLaneMapping(target,lanes,!start)} : target.trackPosition ? target : null;
      if (start) {
        preview = placementPreview(target);
        showPlacementReadout(point);
      }
    }
  }
  function queuePreview(point) {
    if (!placement || placement.end || ['delete','edit'].includes(placement.kind)) return;
    pendingMapPreview = () => updatePreview(point);
    if (zoomMotion) zoomMotion.preview = pendingMapPreview;
    queueRepaint();
  }
  function panTo(point) {
    if (routeMapEditor) routeMapEditor.menu.hidden = true;
    camera.center = geographic({x:down.center.x-(point.x-down.x)/camera.zoom,
      y:down.center.y+(point.y-down.y)/camera.zoom});
    queueRepaint();
  }
  canvas.addEventListener('wheel',event => {
    event.preventDefault();
    if (routeMapEditor) routeMapEditor.menu.hidden = true;
    const point = mouse(event);
    const delta = event.deltaY*(event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1);
    queueZoom(Math.exp(-delta*.0015),point,down ? null : () => updatePreview(point));
  },{passive:false});
  canvas.addEventListener('pointerdown',event => {
    if (event.button !== 0) return;
    if (zoomMotion) {
      finishZoom();
      queueRepaint();
    }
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
        if (!down.moving) {
          if (!placement?.end) clearPreview();
          mapDragging = true;
        }
        down.moving = true;
        panTo(point);
      }
    } else queuePreview(point);
  });
  canvas.addEventListener('pointerup',async event => {
    const clicked = down && !down.moving;
    const point = clicked ? mapPosition(mouse(event)) : undefined;
    previousDeleteTarget = deleteTarget;
    deleteTarget = undefined;
    if (down?.moving) panTo(mouse(event));
    mapDragging = false;
    down = null;
    if (!clicked) return;
    try {
      if (routeMapEditor) {
        selectRouteMapItem(point);
        return;
      }
      if (!placement || placement.kind === 'delete') {
        const draft = placement ? activeDraft() : undefined;
        const item = mapDeleteTarget(point,draft);
        if (draft?.items.some(candidate => candidate.id === item?.id)) {
          removeDraftItem(draft,item);
          tell('Removed from the draft.',true);
        } else {
          deleteTarget = item?.id;
        }
      } else {
        await place(point);
      }
    } catch (error) {
      tell(error.message,true);
    }
  });
  canvas.addEventListener('contextmenu',event => {
    if (!routeMapEditor) return;
    event.preventDefault();
  });
  canvas.addEventListener('dblclick',event => {
    if (event.button !== 0 || (placement && placement.kind !== 'delete') ||
        !deleteTarget || deleteTarget !== previousDeleteTarget) return;
    try { removeBuiltItem(deleteTarget); } catch (error) { tell(error.message,true); }
    previousDeleteTarget = deleteTarget = undefined;
  });
  function hidePreview() {
    if (placement?.end) return;
    clearPreview();
    queueRepaint();
  }
  canvas.addEventListener('pointerleave',hidePreview);
  canvas.addEventListener('pointercancel',() => {
    const wasDragging = mapDragging;
    mapDragging = false;
    down = null;
    previousDeleteTarget = deleteTarget = undefined;
    hidePreview();
    if (wasDragging) queueRepaint();
  });
}
function samePoint(a,b) {
  return a.lat === b.lat && a.lon === b.lon;
}
function placementPreview(end) {
  return {...placement,...sectionGeometry(end)};
}
function crossoverTarget(point) {
  const drafts = activeDraft()?.items ?? [];
  const tracks = tracksWithStationApproaches([...world.tracks,...drafts.filter(item => item.kind === 'track')],drafts);
  return closestTrackPosition(point,tracks.filter(track => track.lanes >= 2 && !track.crossover),
    12/camera.zoom,false,true);
}
function snapElevation(snap) {
  return snap.item ? elevationAt(snap.item,snap.atStart ? 0 : 1) : snap.elevationMeters ?? elevationAt(placement);
}
function gradedGeometry(geometry,end) {
  if (placement.kind === 'station') {
    const elevation = elevationAt(placement);
    return {...geometry,...elevationProfile(geometry.points,elevation,elevation)};
  }
  const start = snapElevation(placement.start);
  const finish = snapElevation(end);
  return {...geometry,...elevationProfile(geometry.points,start,finish)};
}
function sectionGeometry(end) {
  const {start,lanes,kind,platformSlots,platformWidth,customLength,stationTurn} = placement;
  if (start.trackPosition) {
    const {track,trackType,power} = start.trackPosition.track;
    const platforms = Math.min(placement.platforms,lanes+1);
    const slots = stationPlatformSlots(lanes,platforms,platformSlots);
    return gradedGeometry({lanes,track,trackType,power,platforms,platformSlots:slots,
      ...stationOnTrack(start.trackPosition,end.trackPosition,{lanes,platformSlots:slots,platformWidth,
        sourceFirst:end.sourceFirst,stationFirst:end.stationFirst})},end);
  }
  return gradedGeometry(trackSectionGeometry(start,end,lanes,kind,
    kind === 'station' ? {platformSlots,platformWidth,customLength,stationTurn} : undefined),end);
}
function showPlacementReadout({x,y}) {
  const station = preview.kind === 'station';
  const length = station ? preview.length : pathLength(preview.points);
  const curve = station ? preview.curvePercent : trackCurvePercent(preview);
  const label = formatLength(length,world.units,!station);
  const percent = Number.isFinite(curve) ? `${Math.ceil(curve)}%` : '∞%';
  const details = [label];
  if (station) details.push(`Platform tracks: ${formatSpeed(stationPassSpeed(preview),world.units)}`);
  if (curve > 0) details.push(`Curve ${percent}`);
  if (!station && preview.grade !== 0) details.push(`Grade ${Math.abs(preview.grade).toFixed(2)}%`);
  if (!station) details.push(curve > 0 ? `Curve limit ${formatSpeed(trackCurveSpeed(curve),world.units,true)}` : 'No curve limit');
  trackReadout.textContent = details.join(' · ');
  trackReadout.classList.toggle('too-tight',curve > 100 || Math.abs(preview.grade) > maximumGrade+1e-8 || (station && !validStationLength(length)));
  trackReadout.hidden = false;
  const left = x+14+trackReadout.offsetWidth <= viewport.clientWidth ? x+14 : x-14-trackReadout.offsetWidth;
  const top = y+14+trackReadout.offsetHeight <= viewport.clientHeight ? y+14 : y-14-trackReadout.offsetHeight;
  trackReadout.style.left = Math.max(0,left)+'px';
  trackReadout.style.top = Math.max(0,top)+'px';
}
function snapped(point) {
  if (placement.customLength && placement.start) return {point};
  if (placement.kind === 'station' && !placement.customLength && (!placement.start || placement.start.trackPosition)) {
    const source = placement.start?.trackPosition?.track;
    const radius = Math.min(100/Math.cos(point.lat*Math.PI/180),10/camera.zoom);
    const levelTracks = source ? [source] : world.tracks.filter(item => Math.abs(item.grade ?? 0) < 1e-8 &&
      Math.abs(elevationAt(item)-elevationAt(placement)) < 1e-6);
    const trackPosition = closestTrackPosition(point,levelTracks,radius,true);
    if (trackPosition) return {point:trackPosition.point,trackPosition};
    if (source) return {point};
  }
  const drafts = activeDraft()?.items ?? [];
  const tracks = tracksWithStationApproaches([...world.tracks,...drafts.filter(item => item.kind === 'track')],drafts);
  const items = [...world.stations,...tracks,...drafts.filter(item => item.kind === 'station')];
  const candidates = items.filter(item => !placement.customLength || item.kind === 'track');
  const radius = Math.min(100,12/camera.zoom*Math.cos(point.lat*Math.PI/180));
  const compatible = candidates.filter(item => sameTrackCharacteristics(item,placement));
  const snap = closestEndpoint(point,compatible,radius,placement.lanes,elevationAt(placement));
  if (snap && placement.kind === 'station' && Math.abs(snapElevation(snap)-elevationAt(placement)) > 1e-6) return {point,incompatible:true};
  return snap ??
    (closestEndpoint(point,candidates,radius,placement.lanes) ? {point,incompatible:true} : {point});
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
    const message = placement.kind === 'delete' ? 'Click a draft track or station, or double-click a built track or station to delete it.'
      : placement.kind === 'edit' ? 'Click built track, a station, or an item in the selected draft to edit it.'
      : placement.kind === 'crossover' ? 'Hover over multi-track rail to preview a crossover. Click to place it.'
      : placement.end ? 'Choose the track connections in Build.'
      : placement.start?.trackPosition ? 'Click the station end on the same track.'
      : placement.customLength ? (placement.start ? 'Move the pointer to aim, then click to place the station.'
        : 'Click the custom station start point.')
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
  const refreshBuild = placement?.end || placement?.editTarget;
  if (placement) {
    delete placement.start;
    delete placement.end;
    delete placement.editTarget;
  }
  clearPreview();
  if (world) updatePlacement();
  if (refreshBuild) refresh('Build');
}
function place(point) {
  if (placement.end || stationNameLookups.has(placement)) return;
  if (!validBuildNumbers()) return;
  if (placement.kind === 'edit') {
    const draft = activeDraft();
    const drafts = draft?.items ?? [];
    const tracks = tracksWithStationApproaches([...world.tracks,...drafts.filter(item => item.kind === 'track')],drafts);
    const item = closestInfrastructure(point,[...tracks,...world.stations,...drafts.filter(item => item.kind === 'station')],10/camera.zoom);
    if (!item) throw new Error('Click near a track or station to edit it.');
    placement.editTarget = {id:item.id,point,projectId:drafts.some(candidate => candidate.id === item.id) ? draft.id : undefined};
    refresh('Build');
    updatePlacement();
    return;
  }
  if (placement.kind === 'crossover') {
    const target = crossoverTarget(point);
    if (!target) throw new Error('Choose a section with at least two tracks.');
    finishPlacement(crossoverOnTrack(target));
    return;
  }
  const end = snapped(point);
  if (!validBuildNumbers()) return;
  if (end.incompatible) throw new Error('Connections must match in track type and gauge. Station connections must also match the selected elevation.');
  const {start,lanes} = placement;
  if (start?.trackPosition && !end.trackPosition) throw new Error('Choose an end on the same track, leaving room for the approach.');
  if (!start) {
    if (end.trackPosition && !activeDraft() && selectedProject !== '') {
      throw new Error('Choose a project in progress or select Create a project on placement.');
    }
    hoveredConnection = null;
    if (needsLaneMapping(end,lanes)) end.laneMap = placementLaneMapping(end,lanes,true);
    if (!end.item) end.elevationMeters = elevationAt(placement);
    placement.start = end;
    updatePlacement();
    return;
  }
  if (samePoint(start.point,end.point)) throw new Error('Choose two different points.');
  if (start.trackPosition && lanes !== start.trackPosition.track.lanes) {
    placement.end = end;
    hoveredConnection = null;
    preview = placementPreview(end);
    trackReadout.hidden = true;
    updatePlacement();
    refresh('Build');
    return;
  }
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
    const cut = geometry.trackReplacement;
    if (cut && activeDraft()?.items.some(item => {
      const other = item.trackReplacement;
      return other?.itemId === cut.itemId && other.from <= cut.to && cut.from <= other.to;
    })) throw new Error('Leave room for approaches between stations on the same track.');
    geometry.name = nearbyStationGroup(world,geometry)?.name || placement.name;
    if (!geometry.name) {
      const pending = placement;
      if (stationNameLookups.has(pending)) return;
      const currentProject = selectedProject;
      const endLanes = JSON.stringify([end.laneMap,end.sourceFirst,end.stationFirst]);
      stationNameLookups.add(pending);
      try {
        const area = await stationAreaName(stationCenter(geometry),window.railwayMap.readTile,window.railwayMap);
        if (placement !== pending || placement.start !== start || selectedProject !== currentProject
          || JSON.stringify([end.laneMap,end.sourceFirst,end.stationFirst]) !== endLanes) return;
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
  const owner = placement?.customLength ? 'Stations' : 'Build';
  const invalid = windows.get(owner)?.panel.querySelector('input[type=number]:invalid');
  if (!invalid) return true;
  invalid.focus();
  tell(invalid.validationMessage,true);
  return false;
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
  validateConstructionItem(item,world.units);
  validateTrackConnections([...world.tracks,...world.stations,...(activeDraft()?.items ?? []),item],[item]);
  validateElevationClearance([...world.tracks,...world.stations,...world.projects.flatMap(project => project.items)],[item]);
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
  tell(`Added to ${project.name}.`,true);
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
  editConstruction(() => updateDraftItems(project,project.items.filter(other =>
    other.id !== item.id && other.crossover?.itemId !== item.id)));
  for (const tool of ['Projects','Stations','Routes']) refresh(tool);
  repaint();
}
function mapDeleteTarget(point,draft) {
  const items = draft?.items ?? [];
  const tracks = tracksWithStationApproaches([
    ...(mapLayerEnabled(world.layers,'tracks') ? world.tracks : []),
    ...items.filter(item => item.kind === 'track'),
  ],items);
  const stations = world.stations.filter(() => mapLayerEnabled(world.layers,'stationFootprints') ||
    mapLayerEnabled(world.layers,'stationNames'));
  return closestInfrastructure(point,[...tracks,...stations,...items.filter(item => item.kind === 'station')],10/camera.zoom);
}
function removeBuiltItem(id) {
  const station = world.stations.find(item => item.id === id);
  const removedIds = new Set([id,...world.tracks.filter(item => item.crossover?.itemId === id).map(item => item.id)]);
  for (const {items} of world.projects) {
    if (items.some(item => removedIds.has(item.trackReplacement?.itemId) || removedIds.has(item.crossover?.itemId) ||
      item.trackApproaches?.some(approach => removedIds.has(approach.itemId)))) {
      throw new Error('Remove the dependent draft construction before deleting this track.');
    }
  }
  if (station && world.routes.some(route => route.stops.includes(id) ||
    [...Object.values(route.services ?? {}),...Object.values(route.demandServices ?? {})]
      .some(service => service?.stops?.includes(id)))) {
    throw new Error('Remove this station from its saved routes before deleting it.');
  }
  const tracks = world.tracks.filter(item => !removedIds.has(item.id));
  const stations = world.stations.filter(item => item.id !== id);
  let services;
  try { services = compileServices({...world,tracks,stations}); }
  catch { throw new Error('Deleting this infrastructure would break a saved route.'); }
  editConstruction(() => {
    Object.assign(world,{tracks,stations});
    schedules = services;
  },{built:true});
  for (const tool of ['Build','Projects','Stations','Routes']) refresh(tool);
  repaint();
  tell(station ? 'Station deleted.' : 'Track deleted.',true);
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
      tell('Undo would break a saved route.',true);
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
  tell(redo ? 'Construction change redone.' : 'Construction change undone.',true);
}

const renderers = { Build:buildView,Projects:projectView,Trains:trainView,Stations:stationView,Routes:routeView,Map:mapView,Settings:settingsView,Help:helpView };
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
  if (name === 'Routes') hideCursorDeleteMenu();
  const {panel} = windows.get(name);
  toolResize.unobserve(panel);
  panel.remove();
  windows.delete(name);
  if (guide?.name === name) {
    clearGuide();
    queueRepaint();
  }
  if ((name === 'Build' && !placement?.customLength) || (name === 'Stations' && placement?.customLength)) {
    placement = null;
    cancelPlacement();
  } else if (name === 'Build') repaint();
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
function fitToolContent(panel,compact = false,preferredWidth,preferredPosition) {
  const content = panel.querySelector('.content');
  updateToolColumns(panel);
  if (!compact && !preferredWidth && content.scrollHeight <= content.clientHeight && content.scrollWidth <= content.clientWidth) return;
  const bounds = toolBounds();
  const current = toolRect(panel);
  const style = getComputedStyle(panel);
  const minWidth = parseFloat(style.minWidth);
  const minHeight = parseFloat(style.minHeight);
  const occupied = [...windows.values()].filter(other => other.panel !== panel).map(other => toolRect(other.panel));
  const edges = [0,bounds.width,...occupied.flatMap(rect => [rect.x-toolGap,rect.x+rect.width+toolGap])]
    .filter(edge => edge >= 0 && edge <= bounds.width);
  const targetWidth = preferredWidth ?? current.width;
  const widths = [...new Set([targetWidth,current.width,...edges.flatMap(left => edges.map(right => right-left))])]
    .filter(width => width >= minWidth && width <= bounds.width)
    .sort((a,b) => Math.abs(a-targetWidth)-Math.abs(b-targetWidth));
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
      const preferred = {...current,...preferredPosition,width:candidate,height:compact ? height : Math.max(current.height,height)};
      const minimum = {width:candidate,height};
      if (content.scrollWidth <= content.clientWidth) {
        position = findToolPosition(preferred,minimum,occupied,bounds);
      }
      if (!position && candidate === preferredWidth) {
        position = findToolPosition(preferred,{width:candidate,height:minHeight},occupied,bounds);
      }
      if (position) break;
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
function openTool(name, {introduce = true} = {}) {
  if (name === 'Routes' && routeMapEditor) {
    finishRouteMapEdit();
    return;
  }
  cancelToolDrag?.();
  if (name === 'Build' && placement?.customLength) {
    const stations = windows.get('Stations');
    stations.state.creatingCustom = false;
    placement = null;
    cancelPlacement();
    stations.render();
  }
  if (windows.has(name)) {
    windows.get(name).panel.style.zIndex = ++zIndex;
    return;
  }
  const content = div('content stack');
  const panel = element('section',{class:'tool','aria-label':name});
  const state = {};
  let fittedHeight;
  let renderedTab;
  let trainBoundsBeforeCustom;
  const render = () => {
    content.replaceChildren(...renderers[name](state,render).filter(child => child != null));
    if (!panel.isConnected) return;
    const compact = fittedHeight == null || fittedHeight === panel.offsetHeight;
    let preferredWidth;
    let preferredPosition;
    if (name === 'Trains' && state.tab !== renderedTab) {
      if (state.tab === 'Custom') {
        trainBoundsBeforeCustom = toolRect(panel);
        preferredWidth = Math.max(customTrainWidth(state.consist.cars.length),trainBoundsBeforeCustom.width);
      } else if (renderedTab === 'Custom') {
        preferredWidth = trainBoundsBeforeCustom.width;
        preferredPosition = trainBoundsBeforeCustom;
      }
    }
    renderedTab = state.tab;
    fitToolContent(panel,compact,preferredWidth,preferredPosition);
    if (compact) fittedHeight = panel.offsetHeight;
    if (guide?.name === name) updateGuideTargets();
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
  if (name === 'Build') repaint();
  if (introduce && slot !== null && guide?.name !== 'Overview' && !guideSeen(name)) startGuide(name);
}
function tabs(names, selected, change) {
  return div('tabs',names.map(name => action(name,() => change(name),{active:selected === name})));
}

function endConnectionControls(snap) {
  if (snap?.trackPosition) {
    const stationLanes = placement.lanes;
    const sourceLanes = snap.trackPosition.track.lanes;
    const count = Math.min(stationLanes,sourceLanes);
    const targetsExisting = stationLanes < sourceLanes;
    const choices = Math.max(stationLanes,sourceLanes)-count+1;
    const key = targetsExisting ? 'sourceFirst' : 'stationFirst';
    const control = select(Array.from({length:choices},(_,first) => [
      first,count === 1 ? `Track ${first+1}` : `Tracks ${first+1}–${first+count}`,
    ]),snap[key] ?? Math.floor((choices-1)/2));
    control.addEventListener('change',() => {
      snap[key] = Number(control.value);
      preview = placementPreview(snap);
      repaint();
    });
    return div('stack',title('Track connections'),
      field(targetsExisting ? 'Existing track group' : 'Station track group',control));
  }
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

function infrastructureEditor(target) {
  if (!target) return [];
  const project = target.projectId ? activeDraft() : null;
  const item = (target.projectId ? project?.items ?? [] : [...world.tracks,...world.stations])
    .find(candidate => candidate.id === target.id);
  if (!item || (target.projectId && project.id !== target.projectId)) return [];
  const station = item.kind === 'station';
  const name = station ? input('text',item.name,{maxlength:60,required:''}) : null;
  const power = select(Object.entries(powerTypes),normalizedPower(item.power));
  const unit = world.units === 'metric' ? 'm' : 'ft';
  const metersPerUnit = unit === 'm' ? 1 : .3048;
  const elevation = fraction => `${Number((elevationAt(item,fraction)/metersPerUnit).toFixed(2))} ${unit}`;
  const elevations = item.grade ? `${elevation(0)} → ${elevation(1)} · Grade ${Math.abs(item.grade).toFixed(2)}%` : elevation(0);
  const editableElevation = project && !item.trackReplacement && !item.laneConnection && !item.trackApproaches?.length;
  function elevationInput(fraction) {
    const control = input('number',Number((elevationAt(item,fraction)/metersPerUnit).toFixed(6)),{required:'',step:'any'});
    control.defaultValue = control.value;
    return control;
  }
  const startElevation = editableElevation ? elevationInput(0) : null;
  const endElevation = editableElevation && !station ? elevationInput(1) : null;
  const types = Object.entries(trackTypes).filter(([,type]) => item.customLength || item.lanes <= type.maxLanes);
  if (item.trackType == null && item.lanes > trackTypes.standard.maxLanes) types.unshift(['',{name:'Standard'}]);
  const type = select(types.map(([id,trackType]) => [id,trackType.name]),item.trackType ?? (item.lanes > 4 ? '' : 'standard'));
  const gauge = select([['standard','Standard'],['narrow','Narrow']],item.track);
  function updateGauge() {
    gauge.disabled = !!type.value && type.value !== 'standard';
    if (gauge.disabled) gauge.value = 'standard';
  }
  type.addEventListener('change',updateGauge);
  updateGauge();
  const save = action('Apply changes',() => {
    if (name && !name.reportValidity()) return;
    if ([startElevation,endElevation].some(control => control && !control.reportValidity())) return;
    const updated = {...item,power:power.value === normalizedPower(item.power) ? item.power : power.value};
    if (startElevation) {
      const meters = (control,fraction) => control.value === control.defaultValue ? elevationAt(item,fraction) : control.valueAsNumber*metersPerUnit;
      const start = meters(startElevation,0);
      Object.assign(updated,elevationProfile(item.points,start,endElevation ? meters(endElevation,1) : start));
    }
    if (name) updated.name = name.value.trim();
    if (!item.trackReplacement) {
      updated.track = gauge.value;
      updated.trackType = type.value || undefined;
    }
    validateConstructionItem(updated,world.units);
    const elevationChanged = elevationAt(item) !== elevationAt(updated) || elevationAt(item,1) !== elevationAt(updated,1);
    if (!sameTrackCharacteristics(item,updated) || elevationChanged) {
      validateTrackConnections([...world.tracks,...world.stations,...(project?.items ?? [])], [updated]);
    }
    if (elevationChanged) validateElevationClearance([...world.tracks,...world.stations,...world.projects.flatMap(draft => draft.items)],[updated]);
    if (project) {
      editConstruction(() => updateDraftItems(project,project.items.map(candidate => candidate.id === item.id ? updated : candidate)));
    } else {
      const key = station ? 'stations' : 'tracks';
      const next = {...world,[key]:world[key].map(candidate => candidate.id === item.id ? updated : candidate)};
      let services;
      try {
        services = compileServices(next);
      } catch (error) {
        throw new Error(`This edit would break a saved route. ${error.message}`);
      }
      editConstruction(() => {
        world[key] = next[key];
        schedules = services;
      },{built:true});
    }
    for (const tool of ['Build','Projects','Stations','Routes']) refresh(tool);
    repaint();
    tell(station ? 'Station updated.' : 'Track updated.',true);
  },{primary:true,placementNotice:true});
  return [title(station ? 'Edit station' : 'Edit track'),div('fields',name && field('Station name',name),
    div('stack',field('Electrification',power),startElevation ?
      field(`${station ? 'Elevation' : 'Start elevation'} (${unit})`,startElevation) :
      div('field',element('span',{},'Elevation'),small(elevations)),
    endElevation && field(`End elevation (${unit})`,endElevation)),
    !item.trackReplacement && field('Track type',type),!item.trackReplacement && field('Track Gauge',gauge)),
    div('row',save,action('Deselect',cancelPlacement))];
}

function buildView(state, render, custom = false) {
  const mode = custom ? 'Station' : state.mode ?? 'Track';
  const advancedSettings = custom || state.advanced;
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
  const options = tabs(['Track','Station','Edit'],mode,changeMode);
  options.classList.add('build-modes');
  options.append(
    buildModeIcon('Add crossover','M2 6 C8 6 9 7 12 12 S16 18 22 18 M2 18 C8 18 9 17 12 12 S16 6 22 6',
      () => changeMode('Crossover'),mode === 'Crossover'),
    buildModeIcon('Delete','M4 6 H20 M9 6 V3 H15 V6 M6 6 L7 21 H17 L18 6 M10 10 L10.5 17 M14 10 L13.5 17',
      () => changeMode('Delete'),mode === 'Delete'),
    advanced,
  );
  const project = select([['none','Choose a project'],['','Create a project on placement'],
    ...world.projects.map(item => [item.id,item.name])],selectedProject ?? 'none');
  project.addEventListener('change',() => {
    selectedProject = project.value === 'none' ? undefined : project.value;
    if (placement?.start || placement?.editTarget) cancelPlacement();
    else repaint();
  });
  const kind = mode.toLowerCase();
  if (mode === 'Edit') {
    if (placement?.kind !== kind) startPlacement({kind});
    return [field('Project',project),options,...infrastructureEditor(placement.editTarget)];
  }
  if (mode === 'Crossover' || mode === 'Delete') {
    if (placement?.kind !== kind) startPlacement({kind,lanes:2});
    return [field('Project',project),options];
  }
  const isStation = mode === 'Station';
  const trackType = select(Object.entries(trackTypes).map(([id,type]) => [id,type.name]),state.trackType);
  const maxLanes = custom ? maximumCustomStationTracks : !isStation && state.advanced && trackType.value === 'standard'
    ? maximumTrackLanes : trackTypes[trackType.value].maxLanes;
  const lanes = integer(Math.min(state.lanes ?? 1,maxLanes),1,maxLanes);
  const track = select([['standard','Standard'],['narrow','Narrow']],advancedSettings && trackType.value === 'standard' ? state.track : 'standard');
  const power = select(Object.entries(powerTypes),state.power);
  const name = input('text',state.name ?? '',{maxlength:60,placeholder:'Optional'});
  const platforms = integer(state.platforms ?? 1,1,maxLanes+1);
  const platformWidth = select([['normal','Normal'],['narrow','Narrow'],['wide','Wide']],state.platformWidth ?? 'normal');
  const lengthUnit = world.units === 'metric' ? 'm' : 'ft';
  const metersPerUnit = lengthUnit === 'm' ? 1 : .3048;
  const elevation = input('number',Number(((state.elevationMeters ?? 0)/metersPerUnit).toFixed(6)),{required:'',step:'any'});
  const elevationName = () => elevationNames[elevationType(elevation.valueAsNumber*metersPerUnit)];
  const elevationLabel = element('small',{class:'elevation-classification'},elevationName());
  const elevationField = field(`Elevation (${lengthUnit})`,elevation,{detail:elevationLabel});
  const stationLength = custom ? integer(Math.round((state.customLength ?? 200)/metersPerUnit),
    Math.ceil(minimumStationLength/metersPerUnit),Math.floor(maximumStationLength/metersPerUnit)) : null;
  const stationTurn = custom ? select([[0,'Straight'],...[15,30,45,60,90].flatMap(degrees => [
    [degrees,`Left ${degrees}°`],[-degrees,`Right ${degrees}°`],
  ])],state.stationTurn ?? 0) : null;
  const curveField = custom ? div('',field('Curve',stationTurn)) : null;
  const platformLayout = element('div',{class:'platform-layout',role:'group','aria-label':'Platform layout'});
  const layoutPreset = select([['','Custom']]);
  const presetField = isStation ? div('',field('Platform preset',layoutPreset)) : null;
  const stationName = () => advancedSettings ? name.value.trim() : '';
  const placementSettings = () => ({
    kind:mode.toLowerCase(),lanes:Number(lanes.value),track:track.value,power:power.value,
    elevation:elevationType(state.elevationMeters ?? 0),elevationMeters:state.elevationMeters ?? 0,
    trackType:custom || Number(lanes.value) <= trackTypes[trackType.value].maxLanes ? trackType.value : undefined,
    ...(mode === 'Station' ? {name:stationName(),platforms:Number(platforms.value),
      platformSlots:state.platformSlots,platformWidth:platformWidth.value} : {}),
    ...(custom ? {customLength:Number(stationLength.value)*metersPerUnit,
      stationTurn:Number(lanes.value) <= 4 ? Number(stationTurn.value) : 0} : {}),
  });
  function updatePlatforms() {
    if (!isStation) return;
    const trackCount = Number(lanes.value);
    if (curveField) curveField.hidden = trackCount > 4;
    presetField.hidden = trackCount === 1;
    const limit = trackCount+1;
    platforms.max = limit;
    if (Number(platforms.value)>limit) platforms.value = limit;
    state.platforms = platforms.value;
    state.platformSlots = stationPlatformSlots(trackCount,Number(platforms.value),state.platformSlots);
    const pattern = Array.from({length:limit},(_,slot) =>
      (state.platformSlots.includes(slot) ? 'x' : '') + (slot < trackCount ? 'o' : '')).join('');
    const presets = Object.entries(stationLayouts).filter(([key]) => key.replaceAll('x','').length === trackCount);
    layoutPreset.replaceChildren(layoutPreset.firstElementChild,element('option',{value:'',disabled:''},'Custom'),
      ...presets.map(([key,label]) => element('option',{value:key},label)));
    layoutPreset.value = Object.hasOwn(stationLayouts,pattern) ? pattern : '';
    const platformSize = custom ? '.55rem' : '.85rem';
    const railSize = custom ? '.15rem' : '.23rem';
    platformLayout.style.gridTemplateColumns = `repeat(${trackCount},minmax(${platformSize},1fr) ${railSize}) minmax(${platformSize},1fr)`;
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
  stationLength?.addEventListener('input',() => {
    if (!stationLength.validity.valid) return;
    state.customLength = Number(stationLength.value)*metersPerUnit;
    placement.customLength = state.customLength;
    clearPreview();
    repaint();
  });
  stationTurn?.addEventListener('change',() => {
    state.stationTurn = Number(stationTurn.value);
    placement.stationTurn = state.stationTurn;
    clearPreview();
    repaint();
  });
  updatePlatforms();
  for (const [key,control] of Object.entries({lanes,track,power,elevation,name,platforms,platformWidth})) {
    control.addEventListener('input',() => {
      if (control.type === 'number' && !control.validity.valid) return;
      if (key === 'elevation') {
        state.elevationMeters = elevation.valueAsNumber*metersPerUnit;
        elevationLabel.textContent = elevationName();
      } else state[key] = control.value;
      if (key === 'lanes' || key === 'platforms') updatePlatforms();
      const settings = placementSettings();
      const sameTrack = sameTrackCharacteristics(placement,settings) &&
        (!isStation || elevationAt(placement) === elevationAt(settings));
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
      if ((!sameTrack && key !== 'elevation') || hadEnd && !end || (!sameLanes && (start?.item || hadEnd))) render();
      else if (custom && key === 'lanes') {
        const panel = windows.get('Stations').panel;
        const width = Math.min(toolBounds().width,Math.max(350,settings.lanes*18+48));
        if (width > panel.offsetWidth) fitToolContent(panel,false,width);
      }
    });
  }
  const settings = placementSettings();
  if (placement?.kind !== kind || !!placement.customLength !== custom || placement.lanes !== settings.lanes ||
      !sameTrackCharacteristics(placement,settings) || elevationAt(placement) !== elevationAt(settings)) {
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
  const diagram = div(custom ? 'platform-config custom-station-diagram' : 'platform-config',
    small('Platform layout · left to right from start to end'),platformLayout);
  return [field('Project',project),custom ? null : options,div(custom ? 'fields custom-station-fields' : 'fields',
    isStation && !custom ? div('stack',trackCount,field('Platforms',platforms),
      presetField,
      diagram,
      advancedSettings ? field('Platform width',platformWidth) : null) : trackCount,
    custom ? field('Platforms',platforms) : null,
    custom ? presetField : null,
    custom ? field('Platform width',platformWidth) : null,
    custom ? field(`Station length (${lengthUnit})`,stationLength) : null,curveField,
    field('Track type',trackType),advancedSettings && trackType.value === 'standard' ? field('Track Gauge',track) : null,
    div('stack build-elevation-stack',field('Electrification',power),elevationField),
    isStation && advancedSettings ? field('Station name',name) : null,
    custom ? diagram : null),
    endConnectionControls(end),
    end ? action(`Place ${mode.toLowerCase()}`,() => finishSection(end),{primary:true,placementNotice:true}) : null];
}
function projectView(state, render) {
  const name = input('text','',{placeholder:'Project name',maxlength:60});
  const rows = world.projects.map(item => {
    const details = action('Details',() => {
      selectedProject = item.id;
      state.projectId = item.id;
      render();
      refresh('Build');
      repaint();
    });
    details.dataset.projectId = item.id;
    return div('entry',div('',element('strong',{},item.name),small(`${item.items.length} items`)),details);
  });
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
        if (project.items.some(item => item.trackReplacement)) {
          const next = {...world,stations:world.stations.slice()};
          buildProject(next,project.id,{charge:false});
          schedules = compileServices(next);
          Object.assign(world,next);
        } else buildProject(world,project.id,{charge:false});
        selectedProject = undefined;
        state.projectId = null;
      },{built:true});
      refresh('Build');
      refresh('Stations');
      refresh('Routes');
      render();
      repaint();
      tell('Project built.',true);
    },{primary:true,disabled:!project.items.length,placementNotice:true}),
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
function customTrainWidth(carCount) {
  return Math.min(1280,500 + (carCount - 1) * 180);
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
    const draft = state.consist ??= {engine:'diesel-commuter',
      cars:Array.from({length:minimumCustomCars},() => ({type:'single',seating:'coach'}))};
    const name = input('text',draft.name,{maxlength:60});
    name.addEventListener('input',() => { draft.name = name.value; });
    const count = integer(draft.cars.length+1,minimumCustomCars+1,maximumCustomCars+1);
    const engine = select(Object.entries(customEngines).map(([id,model]) => [id,model.name]),draft.engine);
    engine.classList.add('train-engine-select');
    engine.addEventListener('change',() => { draft.engine = engine.value; render(); });
    const specs = small('');
    const engineCar = div('train-car',element('strong',{},'Car 1'),field('Engine',engine));
    const cars = div('train-consist');
    function carRow(car,index) {
      const type = select(Object.entries(customCars).map(([id,spec]) => [id,spec.name]),car.type);
      type.addEventListener('change',() => {
        car.type = type.value;
        car.seating = car.type === 'cafe' ? null : car.seating ?? 'coach';
        render();
      });
      const seating = car.type === 'cafe' ? null : select(Object.entries(seatingClasses),car.seating);
      seating?.addEventListener('change',() => { car.seating = seating.value; });
      return div('entry train-car',field(`Car ${index+2}`,type),seating && field('Class',seating),
        action('Remove',() => {
          draft.cars.splice(index,1);
          count.value = draft.cars.length+1;
          count.dispatchEvent(new Event('change',{bubbles:true}));
        },
          {label:`Remove car ${index+2}`,disabled:draft.cars.length <= minimumCustomCars}));
    }
    function updateCars() {
      const model = customTrainDetails(draft.engine,draft.cars);
      const speed = model.dieselSpeed
        ? `${formatSpeed(model.dieselSpeed,world.units)} diesel · ${formatSpeed(model.speed,world.units)} electric`
        : formatSpeed(model.speed,world.units);
      specs.textContent = `${speed} · ${formatLength(model.length,world.units)}`;
      cars.replaceChildren(engineCar,...draft.cars.map(carRow));
      addCar.disabled = draft.cars.length >= maximumCustomCars;
      const panel = cars.closest('.tool');
      if (panel) {
        const preferredWidth = customTrainWidth(draft.cars.length);
        fitToolContent(panel,false,preferredWidth > panel.offsetWidth ? preferredWidth : undefined);
      }
    }
    const addCar = action('Add car',() => {
      count.value = draft.cars.length + 2;
      count.dispatchEvent(new Event('change',{bubbles:true}));
    });
    count.addEventListener('change',() => {
      if (!count.validity.valid) return;
      const total = count.valueAsNumber - 1;
      if (total < draft.cars.length) draft.cars.length = total;
      while (draft.cars.length < total) draft.cars.push({type:'single',seating:'coach'});
      updateCars();
    });
    updateCars();
    const nameLabel = ['Trainset name ',element('small',{class:'field-optional'},'(optional)')];
    return [nav,field(nameLabel,name),field('Number of cars',count),specs,cars,
      div('row',addCar,
      action('Add to fleet',() => {
        if (!count.reportValidity()) return;
        buyCustomTrain(world,draft.engine,draft.cars,{charge:false,name:draft.name});
        added();
      },{primary:true}))];
  }
  if (tab === 'Fleet') {
    const fleet = world.fleet.map((unit,index) => {
      const model = trainModel(unit);
      const routes = world.routes.filter(route => {
        const services = Object.values(route.demandServices ? demandServicesFor(route) : route.services);
        return Object.hasOwn(route,'trainType')
          ? route.trainType === trainTypeKey(unit) && services.some(service => service.enabled)
          : services.some(service => service.unitId === unit.id);
      });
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
    const purchase = action(world.financesEnabled === true ? 'Buy' : 'Add',() => {
      if (!cars.reportValidity()) return;
      buyTrain(world,model.id,cars.valueAsNumber,{charge:world.financesEnabled === true});
      added();
    });
    purchase.classList.add('train-catalog-action');
    purchase.dataset.trainModel = model.id;
    return div('entry train-catalog-entry',element('strong',{},model.name),field('Cars',cars,{shiftStep:10}),
      div('',small(`${infrastructure} · ${power} · ${formatSpeed(model.speed,world.units)}`),length),purchase);
  })];
}
function stationView(state,render) {
  if (state.creatingCustom) {
    const back = action('All stations',() => {
      state.creatingCustom = false;
      placement = null;
      cancelPlacement();
      render();
    });
    return [back,...buildView(state.customStation ??= {},render,true)];
  }
  const create = action('Custom station',() => {
    if (windows.has('Build')) closeTool('Build');
    state.creatingCustom = true;
    render();
  },{primary:true});
  const groups = stationGroups(world);
  const draftRows = world.projects.flatMap(project => project.items.filter(item => item.kind === 'station').map(station =>
    div('entry',div('',element('strong',{},groups.get(station.id)?.name ?? station.name ?? 'Unnamed station'),
      small(`Project: ${project.name}`)))));
  const drafts = element('details',{class:'station-drafts',open:state.draftStationsOpen ? '' : null},
    element('summary',{},'Draft stations'),div('stack',draftRows.length ? draftRows : p('No draft stations.')));
  drafts.addEventListener('toggle',() => {
    const panel = drafts.closest('.tool');
    if (!panel?.isConnected) return;
    state.draftStationsOpen = drafts.open;
    if (drafts.open) fitToolContent(panel);
  });
  if (!world.stations.length) return [create,p('Build a project with stations to see them here.'),
    action('Open Build',() => openTool('Build')),drafts];
  const builtByGroup = new Map();
  for (const station of world.stations) {
    const group = groups.get(station.id);
    if (!builtByGroup.has(group)) builtByGroup.set(group,[]);
    builtByGroup.get(group).push(station);
  }
  function stationRow(station,label) {
    const services = schedules.filter(({route,service}) => (service.stops ?? route.stops).includes(station.id));
    const serving = new Set(services.map(({route}) => route.name));
    const models = new Set(services.map(entry => entry.plan.model.name));
    return div('entry',div('',element('strong',{},label),
      small(`${station.platforms} platforms · ${formatLength(station.length,world.units)} · ${station.track} gauge`),
      small([...serving].join(', ') || 'No routes'),
      models.size ? small([...models].join(', ')) : null),
    action('Locate',() => { finishZoom(); camera = {center:station.points[0],zoom:.18}; repaint(); }));
  }
  return [create,...[...builtByGroup].map(([group,stations]) => stations.length === 1 ? stationRow(stations[0],group.name)
    : element('section',{class:'stack'},title(group.name),
      ...stations.map((station,index) => stationRow(station,`Section ${index+1}`)))),drafts];
}
function routeColorsKey() {
  return `route-colors:${world.id}`;
}
function storeRouteColors(colors) {
  localStorage.setItem(routeColorsKey(),JSON.stringify(colors));
  world.colors = colors;
}
function rememberRouteColor(value) {
  const hex = value.toLowerCase();
  const colors = world.colors ??= [];
  if (routeColorPresets.some(([,preset]) => preset === hex) ||
      colors.some(color => color.toLowerCase() === hex)) return false;
  storeRouteColors([...colors,hex]);
  return true;
}
function routeColorField(state,updatePreview) {
  const {draft} = state;
  const savedColors = [...new Set((world.colors ?? []).map(value => value.toLowerCase()))]
    .filter(value => !routeColorPresets.some(([,hex]) => hex === value))
    .sort();
  function swatch(hex,label) {
    const button = action('',() => choose(hex),{label,title:label});
    button.className = 'route-swatch';
    button.style.setProperty('--swatch',hex);
    return button;
  }
  const swatches = routeColorPresets.map(([name,hex]) => swatch(hex,`${name} (${hex.toUpperCase()})`));
  const saved = new Map();
  const savedPalette = div('route-palette');
  const savedSection = element('details',{class:'route-custom-colors',open:state.customColorsOpen === false ? null : ''},
    element('summary',{},small('Custom colors')),savedPalette);
  function updateSavedColors() {
    for (const hex of savedColors) {
      if (saved.has(hex)) continue;
      const label = `Custom color ${hex.toUpperCase()}`;
      const button = swatch(hex,label);
      button.title = `${label} · Right-click for options`;
      button.addEventListener('contextmenu',event => showCursorDeleteMenu(event,button,() => {
        storeRouteColors(world.colors.filter(color => color.toLowerCase() !== hex));
        savedColors.splice(savedColors.indexOf(hex),1);
        saved.delete(hex);
        updateSavedColors();
        updateSelection();
        custom.focus({preventScroll:true});
      }));
      saved.set(hex,button);
    }
    savedPalette.replaceChildren(...savedColors.map(hex => saved.get(hex)));
    savedSection.hidden = savedColors.length === 0;
  }
  savedSection.addEventListener('toggle',() => {
    if (!savedSection.isConnected) return;
    state.customColorsOpen = savedSection.open;
    const panel = savedSection.closest('.tool');
    if (savedSection.open && !savedSection.hidden && panel) fitToolContent(panel);
  });
  const custom = action('',() => {
    if (!editor.hidden) {
      closeEditor();
      return;
    }
    setCandidate(draft.color);
    editor.hidden = false;
    custom.setAttribute('aria-expanded','true');
    const panel = editor.closest('.tool');
    if (panel) fitToolContent(panel);
    hexInput.focus();
  },{label:'Custom color',title:'Custom color'});
  custom.setAttribute('aria-expanded','false');
  custom.setAttribute('aria-controls','route-custom-picker');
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
    saved.forEach((button,hex) => button.setAttribute('aria-pressed',hex === selected));
    custom.setAttribute('aria-pressed',presetIndex === -1 && !savedColors.includes(selected));
    custom.title = presetIndex === -1 ? `Custom color (${selected.toUpperCase()})` : 'Custom color';
  }
  function choose(value) {
    draft.color = value;
    updateSelection();
    updatePreview();
  }
  const hexInput = input('text','',{maxlength:7,spellcheck:'false',autocomplete:'off',class:'route-color-hex'});
  const sample = element('span',{class:'route-color-sample','aria-hidden':'true'});
  const channelNames = ['Red','Green','Blue'];
  const channels = channelNames.map(() => input('range',0,{min:0,max:255}));
  function readHex() {
    const value = hexInput.value.trim().replace(/^#/,'');
    return /^[0-9a-f]{6}$/i.test(value) ? '#' + value.toLowerCase() : null;
  }
  function setCandidate(hex,normalize = true) {
    if (normalize) hexInput.value = hex.toUpperCase();
    channels.forEach((channel,index) => { channel.value = parseInt(hex.slice(index*2+1,index*2+3),16); });
    sample.style.backgroundColor = hex;
    ok.disabled = false;
  }
  function closeEditor() {
    editor.hidden = true;
    custom.setAttribute('aria-expanded','false');
    custom.focus();
  }
  const ok = action('OK',() => {
    const hex = readHex();
    if (!hex) return;
    if (rememberRouteColor(hex)) {
      savedColors.push(hex);
      savedColors.sort();
      updateSavedColors();
    }
    choose(hex);
    closeEditor();
    const panel = savedSection.closest('.tool');
    if (savedSection.open && panel) fitToolContent(panel);
  },{primary:true});
  const editor = element('fieldset',{class:'route-color-picker',id:'route-custom-picker',hidden:''},
    element('legend',{},'Custom color'),
    div('route-color-picker-controls',div('row',field('Hex code',hexInput),sample),
      ...channels.map((channel,index) => field(channelNames[index],channel)),
      div('row',action('Cancel',closeEditor),ok)));
  hexInput.addEventListener('input',() => {
    const hex = readHex();
    if (hex) setCandidate(hex,false);
    else ok.disabled = true;
  });
  for (const channel of channels) channel.addEventListener('input',() => {
    setCandidate('#' + channels.map(control => Number(control.value).toString(16).padStart(2,'0')).join(''));
  });
  editor.addEventListener('keydown',event => {
    if (event.key === 'Escape' || (event.key === 'Enter' && event.target === hexInput)) {
      event.preventDefault();
      if (event.key === 'Escape') closeEditor();
      else ok.click();
    }
  });
  updateSavedColors();
  updateSelection();
  return element('fieldset',{class:'route-color-field'},element('legend',{},'Route color'),
    div('route-palette',swatches,custom),savedSection,editor);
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
function routeSymbolCanvas(route,className,label) {
  const symbolSize = 52;
  const canvas = element('canvas',{class:className,width:symbolSize,height:symbolSize,
    role:label ? 'img' : null,'aria-label':label,'aria-hidden':label ? null : 'true'});
  const context = canvas.getContext('2d');
  function redraw() {
    const pixels = Math.round(canvas.getBoundingClientRect().width * window.devicePixelRatio);
    if (pixels > 0 && canvas.width !== pixels) canvas.width = canvas.height = pixels;
    context.resetTransform();
    context.clearRect(0,0,canvas.width,canvas.height);
    const scale = canvas.width/symbolSize;
    context.scale(scale,scale);
    drawRouteSymbol(context,route,symbolSize/2,symbolSize/2,{outlineText:false,textSize:14});
  }
  requestAnimationFrame(redraw);
  return {canvas,redraw};
}

function routeView(state, render) {
  hideCursorDeleteMenu();
  if (!state.draft) {
    return [action('Create route',() => {
      state.draft = {id:crypto.randomUUID(),name:'',color:'#69ddb2',letter:'',shape:'Circle',type:'Regional',
        group:'',offset:0,loop:false,stops:[],services:{}};
      state.creatingGroup = false;
      state.tab = 'Identity';
      render();
    },{primary:true}),
    ...world.routes.map(route => {
      const label = route.letter ? `Route symbol ${route.letter}` : null;
      const {canvas} = routeSymbolCanvas(route,'route-list-symbol',label);
      return div('entry',div('route-list-identity',canvas,div('',element('strong',{},route.name),
        small([route.type,route.group,`${route.stops.length} stops`].filter(Boolean).join(' · ')))),
        action('Manage',() => {
          state.draft = structuredClone(route);
          state.creatingGroup = false;
          state.tab = 'Stops';
          render();
        }));
    })];
  }
  const draft = state.draft;
  draft.offset ??= 0;
  const tab = state.tab ?? 'Identity';
  const back = action('All routes',() => { state.draft = null; render(); });
  const nav = tabs(['Identity','Stops','Service'],tab,value => { state.tab = value; render(); });
  const routeTitle = title(draft.name?.trim() || 'New route');
  const {canvas:headerIcon,redraw:redrawHeader} = routeSymbolCanvas(draft,'route-header-symbol');
  const heading = [div('route-editor-top',div('route-editor-heading',headerIcon,routeTitle),back),nav];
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
    const {canvas:preview,redraw:redrawPreview} = routeSymbolCanvas(draft,'route-symbol-preview','Route symbol preview');
    function updatePreview() {
      redrawPreview();
      redrawHeader();
    }
    const shapeButtons = ['Circle','Hollow Circle','Square','Rounded Square','Diamond'].map(shape => {
      const button = action('',() => {
        draft.shape = shape;
        for (const choice of shapeButtons) choice.setAttribute('aria-pressed',choice === button);
        updatePreview();
      },{label:shape,title:shape,active:draft.shape === shape});
      button.dataset.shape = shape;
      return button;
    });
    const shapes = element('fieldset',{class:'route-symbol-field'},element('legend',{},'Symbol shape'),
      div('route-symbol-options',shapeButtons));
    const textColorButtons = ['white','black'].map(color => {
      const label = color === 'white' ? 'White text' : 'Black text';
      const button = action('A',() => {
        draft.textColor = color;
        for (const choice of textColorButtons) choice.setAttribute('aria-pressed',choice === button);
        updatePreview();
      },{label,title:label,active:(draft.textColor ?? 'white') === color});
      button.dataset.textColor = color;
      return button;
    });
    const textColors = element('fieldset',{class:'route-symbol-field'},element('legend',{},'Text color'),
      div('route-text-color-options',textColorButtons));
    const type = select(['Regional','Intercity','Heavy Metro','Light Rail'],draft.type);
    const offset = integer(draft.offset,0,359);
    for (const [key,control] of Object.entries({name,letter,type,offset})) {
      control.addEventListener('input',() => { draft[key] = key === 'offset' ? control.valueAsNumber : control.value; });
    }
    name.addEventListener('input',() => { routeTitle.textContent = draft.name.trim() || 'New route'; });
    letter.addEventListener('input',updatePreview);
    const symbolText = field(['Symbol text ',element('small',{class:'field-optional'},'(optional)')],letter);
    const previewField = div('route-preview-field',element('span',{},'Preview'),preview);
    return [...heading,div('fields',div('route-name-fields',field('Route name',name),symbolText,previewField),
      div('route-symbol-settings',shapes,textColors,field('Service type',type)),
      routeColorField(state,updatePreview),
      ...branchGroupFields(state,render),field('Departure offset (min)',offset)),finish];
  }
  if (tab === 'Stops') {
    const platform = (stationId,key,label) => {
      if (draft[key] == null || draft.stopPlatforms?.[stationId] != null) return null;
      const station = world.stations.find(item => item.id === stationId);
      const control = integer(draft[key],1,station?.platforms ?? 0,{required:null,placeholder:'Any'});
      control.addEventListener('input',() => { draft[key] = control.value ? control.valueAsNumber : null; });
      return field(label,control);
    };
    const legs = routeLegs(draft);
    const choices = draft.trackChoices ?? [];
    const legIndex = Math.min(state.trackChoiceLeg ?? 0,Math.max(0,legs.length-1));
    const selectedLeg = legs[legIndex];
    const legPicker = select(legs.map((leg,index) => [String(index),`${stationLabel(leg.from)} → ${stationLabel(leg.to)}`]),String(legIndex));
    legPicker.disabled = legs.length === 0;
    legPicker.addEventListener('change',() => { state.trackChoiceLeg = Number(legPicker.value); render(); });
    const selectedChoices = selectedLeg && choices.find(choice => choice.from === selectedLeg.from && choice.to === selectedLeg.to);
    const pathNodes = div('route-path-nodes',...(selectedChoices?.segments ?? []).map((segment,index) => {
      const name = routeTrackLabel(segment.itemId);
      return div('route-path-node',element('span',{class:'route-node-marker','aria-hidden':'true'},'●'),
        `${segment.node ? `Junction ${index+1} · ` : `Track section ${index+1} · `}${name}`);
    }));
    const clearChoices = action('Clear selected path',() => {
      if (!selectedLeg) return;
      draft.trackChoices = choices.filter(choice => choice !== selectedChoices);
      render();
    },{disabled:!selectedChoices?.segments?.length});
    const legacyPlatforms = !draft.loop && draft.stops.length ? [
      platform(draft.stops[0],'firstPlatform','First terminus'),
      platform(draft.stops.at(-1),'lastPlatform','Last terminus'),
    ].filter(Boolean) : [];
    return [...heading,
      div('route-stop-plan',
        div('row route-map-actions',element('strong',{},`Scheduled stops (${draft.stops.length})`),
          action('Edit on map',() => startRouteMapEdit(state,render),{primary:true})),
        ...stopEditor(draft.stops,render,draft)),
      div('route-path-editor',field('Path between stops',legPicker),
        selectedChoices?.segments?.length ? pathNodes : small('No track choices yet. The game will find a connected path.'),clearChoices),
      toggle('Loop route',draft.loop,value => { draft.loop = value; render(); }),
      legacyPlatforms.length ? div('fields',...legacyPlatforms) : null,finish];
  }
  return [...heading,...routeServiceView(state,draft,render),finish];
}

function routeServiceView(state,draft,render) {
  if (!draft.demandServices?.moderate) draft.demandServices = demandServicesFor(draft);
  const assignments = draft.demandServices;
  const types = fleetTrainTypes(world.fleet);
  if (!Object.hasOwn(draft,'trainType')) {
    const fleet = new Map(world.fleet.map(unit => [unit.id,unit]));
    const first = Object.values(assignments).map(service => fleet.get(service.unitId)).find(Boolean);
    draft.trainType = first ? trainTypeKey(first) : '';
    for (const service of Object.values(assignments)) {
      const unit = fleet.get(service.unitId);
      service.enabled = !!unit;
      if (unit && trainTypeKey(unit) === draft.trainType && unit.modelId !== 'custom') service.cars ??= unit.cars;
      else delete service.cars;
      delete service.unitId;
    }
  }
  const catalogTypes = catalog.filter(model => types.has(model.id)).map(model => [model.id,model.name]);
  const train = select([['','No train type'],...catalogTypes]);
  const customTypes = [...types].filter(([,unit]) => unit.modelId === 'custom');
  if (customTypes.length) {
    train.append(element('optgroup',{label:'Custom'},customTypes.map(([key,unit]) => {
      const consist = unit.consist.map(car =>
        [customCars[car.type].name,seatingClasses[car.seating]].filter(Boolean).join(' ')).join(', ');
      return element('option',{value:key},`${customTrainDetails(unit.engine,unit.consist).name} · ${consist}`);
    })));
  }
  train.value = types.has(draft.trainType) ? draft.trainType : '';
  train.classList.add('route-train-type');
  train.addEventListener('change',() => {
    if (draft.trainType === train.value) return;
    if (!draft.trainType && train.value && !Object.values(assignments).some(service => service.enabled)) {
      assignments.peak.enabled = true;
    }
    draft.trainType = train.value;
    for (const service of Object.values(assignments)) delete service.cars;
    render();
    document.querySelector('.route-train-type')?.focus();
  });
  const unit = types.get(draft.trainType);
  const model = unit && catalog.find(item => item.id === unit.modelId);
  const carStep = model && routeCatalogCarSteps.get(model.id);
  const buyTrains = action('Buy trains',() => {
    openTool('Trains');
    const trains = windows.get('Trains');
    if (!trains || (trains.state.tab ?? 'Catalog') === 'Catalog') return;
    trains.state.tab = 'Catalog';
    trains.render();
  });
  const countMode = world.serviceAssignmentMode === 'trains';
  const time = minute => `${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`;
  const timeline = demandLevels.flatMap(level => level.windows.flatMap(([start,end]) =>
    (end > start ? [[start,end]] : [[start,1440],[0,end]]).map(([from,to]) => ({level,from,to}))))
    .sort((a,b) => a.from-b.from);
  const chart = element('div',{class:'route-demand-chart',role:'img','aria-label':'24-hour demand profile'},
    timeline.map(({level,from,to}) => {
      const bar = element('span',{'data-demand':level.id,title:`${level.name} · ${time(from)}–${time(to)}`});
      bar.style.flexGrow = to-from;
      return bar;
    }));
  const axis = div('route-demand-axis',...[0,360,720,1080,1440].map(minute => small(time(minute))));
  const help = div('route-demand-help',
    small('Demand uses the game clock. Train counts set how many trains circulate at once. Intervals set the time between departures.'),
    div('route-demand-graph',chart,axis),
    ...demandLevels.map(level => element('small',{class:'route-demand-legend','data-demand':level.id},
      `${level.name} · ${level.windows.map(([start,end]) => `${time(start)}–${time(end)}`).join(', ')}`)));
  help.hidden = !state.showDemandInfo;
  const helpRow = element('tr',{},element('td',{colspan:3},help));
  helpRow.hidden = help.hidden;
  const info = action(element('span',{'aria-hidden':'true'},'i'),() => {
    state.showDemandInfo = help.hidden;
    help.hidden = !state.showDemandInfo;
    helpRow.hidden = help.hidden;
    info.setAttribute('aria-expanded',state.showDemandInfo);
    if (state.showDemandInfo) {
      const panel = help.closest('.tool');
      if (panel) fitToolContent(panel);
    }
  },{label:'Demand schedule information',title:'Demand schedule information'});
  info.classList.add('info-button');
  info.setAttribute('aria-expanded',!help.hidden);
  const heading = countMode ? 'Trains in operation' : 'Interval (min)';
  const rows = demandLevels.map(level => {
    const service = assignments[level.id];
    const demand = toggle(level.name,!!service.enabled,value => { service.enabled = value; });
    demand.classList.add('route-demand-name');
    const amountLabel = `${level.name} ${countMode ? 'train count' : 'interval'}`;
    const amount = countMode
      ? integer(service.trainCount ?? (service.enabled ? 1 : 0),0,maximumServiceTrains,{'aria-label':amountLabel})
      : integer(service.interval,1,360,{'aria-label':amountLabel});
    amount.addEventListener('input',() => {
      if (amount.validity.valid) service[countMode ? 'trainCount' : 'interval'] = amount.valueAsNumber;
    });
    demand.firstElementChild.addEventListener('change',() => {
      if (countMode && service.trainCount == null) {
        amount.value = service.enabled ? 1 : 0;
        amount.dispatchEvent(new Event('change',{bubbles:true}));
      }
    });
    let cars = String(unit?.cars ?? '—');
    if (carStep) {
      const label = `${level.name} cars per train`;
      const current = service.cars ?? unit.cars;
      const value = model.minCars + Math.floor((current-model.minCars)/carStep)*carStep;
      const count = integer(value,model.minCars,maximumCatalogCars,{'aria-label':label,step:carStep});
      count.addEventListener('input',() => {
        if (count.validity.valid) service.cars = count.valueAsNumber;
      });
      cars = field(label,count);
    }
    return element('tr',{},element('th',{scope:'row'},demand),
      element('td',{},field(amountLabel,amount)),element('td',{},cars));
  });
  const table = element('table',{class:'route-service-table'},element('thead',{},element('tr',{},
    element('th',{scope:'col'},div('route-demand-heading',element('span',{},'Demand'),info)),
    element('th',{scope:'col'},heading),element('th',{scope:'col'},'Cars per train'))),
    element('tbody',{},helpRow,rows));
  const periodSelect = select(demandLevels.map(level => [level.id,level.name]),
    Object.hasOwn(assignments,state.periodDemand) ? state.periodDemand : 'peak');
  periodSelect.addEventListener('change',() => { state.periodDemand = periodSelect.value; render(); });
  const service = assignments[periodSelect.value];
  const stopOptions = element('details',{class:'route-service-stops',open:state.serviceStopsOpen ? '' : null},
    element('summary',{},'Period-specific stops'),div('stack',field('Demand level',periodSelect),
    toggle('Use different stops for this period',!!service.stops,checked => {
      if (checked) service.stops = [...draft.stops];
      else delete service.stops;
      render();
    }),...(service.stops ? stopEditor(service.stops,render) : [])));
  stopOptions.addEventListener('toggle',() => { if (stopOptions.isConnected) state.serviceStopsOpen = stopOptions.open; });
  return [field('Train type',train),div('row',buyTrains),table,stopOptions];
}
function stopEditor(stops, render, route) {
  const showItinerary = !!route;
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
  const rows = stops.map((stationId,index) => {
      const station = world.stations.find(item => item.id === stationId);
      const label = station ? stopLabel(station) : 'Missing station';
      const controls = div('row',
        action(showItinerary ? '↑' : 'Up',() => move(index,-1),{disabled:index === 0,label:showItinerary ? `Move ${label} up` : null}),
        action(showItinerary ? '↓' : 'Down',() => move(index,1),{disabled:index === stops.length-1,label:showItinerary ? `Move ${label} down` : null}),
        action(showItinerary ? '×' : 'Remove',() => {
          stops.splice(index,1);
          if (route?.stopPlatforms) delete route.stopPlatforms[stationId];
          render();
        },{label:showItinerary ? `Remove ${label}` : null}));
      if (!showItinerary) return div('entry',`${index+1}. ${label}`,controls);
      const platform = station?.platforms ? select([['','Any platform'],
        ...Array.from({length:station.platforms},(_,index) => [String(index+1),`Platform ${index+1}`])],
      String(route.stopPlatforms?.[stationId] ?? '')) : null;
      if (platform) {
        platform.setAttribute('aria-label',`Platform at ${label}`);
        platform.addEventListener('change',() => {
          route.stopPlatforms ??= {};
          if (platform.value) route.stopPlatforms[stationId] = Number(platform.value);
          else delete route.stopPlatforms[stationId];
          render();
        });
      }
      return element('li',{class:'route-stop'},element('span',{class:'route-stop-number','aria-hidden':'true'},index+1),
        div('route-stop-details',element('strong',{},label),platform),controls);
  });
  return [
    ...(showItinerary ? [rows.length ? element('ol',{class:'route-stop-list',role:'list'},...rows)
      : small('Add stations in the order the train should visit them.')] : rows),
    div('row',field('Add stop',candidates),action('Add',() => {
      if (!candidates.value) throw new Error('Select a station.');
      stops.push(candidates.value);
      render();
    },{disabled:remaining.length === 0})),
  ];
}
function routeLegs(route) {
  const stops = route.loop && route.stops.length ? [...route.stops,route.stops[0]] : route.stops;
  return stops.slice(1).map((to,index) => ({from:stops[index],to}));
}
function stationLabel(id) {
  return world.stations.find(station => station.id === id)?.name ?? 'Missing station';
}
function routeTrackLabel(id) {
  const track = world.tracks.find(item => item.id === id);
  if (!track) return 'Missing track';
  return `${trackTypes[track.trackType ?? 'standard']?.name ?? 'Track'} · ${track.lanes} lane${track.lanes === 1 ? '' : 's'}`;
}
function routeTrackChoice(route,from,to) {
  return route.trackChoices?.find(choice => choice.from === from && choice.to === to);
}
function saveRouteTrackChoice(editor,from,to,selection) {
  const route = editor.state.draft;
  route.trackChoices ??= [];
  let leg = routeTrackChoice(route,from,to);
  if (!leg) {
    leg = {from,to,segments:[]};
    route.trackChoices.push(leg);
  }
  if (leg.segments.some(item => item.itemId === selection.itemId && item.node === selection.node && item.lane === selection.lane)) {
    tell('That track is already selected for this part of the route.');
    return;
  }
  leg.segments.push(selection);
  updateRouteMapEditorSummary(editor);
  repaint();
  tell(selection.node ? 'Junction choice added to the route.' : 'Track section added to the route.');
}
function startRouteMapEdit(state,render) {
  const panel = windows.get('Routes')?.panel;
  if (!panel || !state.draft) return;
  if (placement) cancelPlacement();
  routeMapEditor = {state,render,panel,legIndex:Math.min(state.trackChoiceLeg ?? 0,Math.max(0,routeLegs(state.draft).length-1))};
  panel.hidden = true;
  canvas.classList.add('route-editing');
  buildRouteMapEditorBar(routeMapEditor);
  routeMapEditor.menu = div('route-branch-menu');
  routeMapEditor.menu.hidden = true;
  routeMapEditor.menu.addEventListener('keydown',event => {
    if (event.key === 'Escape') {
      routeMapEditor.menu.hidden = true;
      routeMapEditor.menu.trigger?.focus({preventScroll:true});
      repaint();
    }
  });
  viewport.append(routeMapEditor.menu);
  buildRouteMapMarkers(routeMapEditor);
  focusMapOnStops(state.draft.stops);
  repaint();
}
function buildRouteMapEditorBar(editor) {
  editor.bar?.remove();
  const {state} = editor;
  const legs = routeLegs(state.draft);
  editor.legIndex = Math.min(editor.legIndex,Math.max(0,legs.length-1));
  const legPicker = select(legs.map((leg,index) => [String(index),`${stationLabel(leg.from)} → ${stationLabel(leg.to)}`]),String(editor.legIndex));
  legPicker.setAttribute('aria-label','Route section to edit');
  legPicker.disabled = legs.length === 0;
  legPicker.addEventListener('change',() => {
    editor.legIndex = Number(legPicker.value);
    state.trackChoiceLeg = editor.legIndex;
    editor.menu.hidden = true;
    updateRouteMapEditorSummary(editor);
    repaint();
  });
  const leg = legs[editor.legIndex];
  const summary = element('span',{class:'route-map-editor-summary','aria-live':'polite'},routeMapEditorSummary(editor,leg));
  const bar = div('route-map-editor-bar',div('route-map-editor-copy',element('strong',{},`Editing ${state.draft.name?.trim() || 'route'}`),
    small('Use + beside a platform to set a stop or beside a junction to choose a branch. Click track to require that section.'),summary),
    legs.length ? field('Path section',legPicker) : small('Add at least two stops to select track sections.'),
    action('Done',finishRouteMapEdit,{primary:true}));
  viewport.append(bar);
  routeMapEditor.bar = bar;
  editor.summary = summary;
}
function routeMapEditorSummary(editor,leg = routeLegs(editor.state.draft)[editor.legIndex]) {
  if (!leg) return 'Add two stops to start choosing track.';
  const choice = routeTrackChoice(editor.state.draft,leg.from,leg.to);
  const count = choice?.segments.length ?? 0;
  return count ? `${count} path node${count === 1 ? '' : 's'} selected for ${stationLabel(leg.from)} → ${stationLabel(leg.to)}.` : `No track choices for ${stationLabel(leg.from)} → ${stationLabel(leg.to)} yet.`;
}
function updateRouteMapEditorSummary(editor) {
  if (editor?.summary) editor.summary.textContent = routeMapEditorSummary(editor);
}
function focusMapOnStops(stops) {
  const points = stops.map(id => world.stations.find(station => station.id === id)).filter(Boolean).map(station => mercator(stationCenter(station)));
  if (!points.length || !canvas.clientWidth || !canvas.clientHeight) return;
  const xs = points.map(point => point.x), ys = points.map(point => point.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  camera.center = geographic({x:(minX+maxX)/2,y:(minY+maxY)/2});
  const spanX = Math.max(1200,maxX-minX), spanY = Math.max(900,maxY-minY);
  camera.zoom = Math.max(overviewZoom(),Math.min(.4,(canvas.clientWidth-120)/spanX,(canvas.clientHeight-170)/spanY));
}
function finishRouteMapEdit() {
  if (!routeMapEditor) return;
  const {panel,state,render} = routeMapEditor;
  routeMapEditor.menu.remove();
  routeMapEditor.bar.remove();
  routeMapEditor.markerLayer.remove();
  routeMapEditor = undefined;
  canvas.classList.remove('route-editing');
  panel.hidden = false;
  state.tab = 'Stops';
  render();
  panel.style.zIndex = ++zIndex;
  panel.querySelector('.route-map-actions button')?.focus({preventScroll:true});
  repaint();
}
function routeEditLeg() {
  if (!routeMapEditor) return null;
  return routeLegs(routeMapEditor.state.draft)[routeMapEditor.legIndex] ?? null;
}
function selectRouteMapItem(point) {
  if (!routeMapEditor.menu.hidden) {
    routeMapEditor.menu.hidden = true;
    repaint();
    return;
  }
  const radius = 14/camera.zoom;
  const station = closestTrackPosition(point,world.stations,radius,false,true);
  const track = closestTrackPosition(point,world.tracks,radius,false,true);
  if (station && (!track || station.distance <= track.distance)) return;
  if (track) {
    const leg = routeEditLeg();
    if (!leg) {
      tell('Add two route stops first, then select track for that section.');
      return;
    }
    saveRouteTrackChoice(routeMapEditor,leg.from,leg.to,{itemId:track.track.id,lane:track.lane});
    return;
  }
}
function buildRouteMapMarkers(editor) {
  editor.markerLayer = div('route-map-markers');
  editor.markers = [];
  function addMarker(point,button,kind) {
    const marker = div(`route-map-marker route-map-marker-${kind}`,button);
    editor.markerLayer.append(marker);
    editor.markers.push({point,marker});
    return marker;
  }
  for (const station of world.stations) {
    const route = editor.state.draft;
    const platformSlots = stationPlatformSlots(station.lanes,station.platforms,station.platformSlots);
    const blocks = stationPlatformBlocks({...station,platformSlots});
    const stopLabel = element('span',{class:'route-map-stop-label',hidden:''});
    addMarker(stationCenter(station),stopLabel,'stop-label');
    const buttons = blocks.map((block,index) => {
      const platform = index+1;
      const label = `Stop at ${station.name}, platform ${platform}`;
      const button = action('+',() => {
        editor.menu.hidden = true;
        if (!route.stops.includes(station.id)) {
          route.stops.push(station.id);
          buildRouteMapEditorBar(editor);
        }
        route.stopPlatforms ??= {};
        route.stopPlatforms[station.id] = platform;
        updatePlatformSelection();
        repaint();
        tell(`${station.name} · Platform ${platform}`);
      },{label,title:label});
      const half = block.length/2;
      const left = stationCenter({points:block.slice(0,half)});
      const right = stationCenter({points:block.slice(half)});
      addMarker({lat:(left.lat+right.lat)/2,lon:(left.lon+right.lon)/2},button,'station');
      return button;
    });
    function updatePlatformSelection() {
      const index = route.stops.indexOf(station.id);
      const platform = route.stopPlatforms?.[station.id];
      stopLabel.hidden = index < 0;
      stopLabel.textContent = `Stop ${index+1}: ${station.name}${platform == null ? '' : ` · Platform ${platform}`}`;
      buttons.forEach((button,index) => button.setAttribute('aria-pressed',String(platform === index+1)));
    }
    updatePlatformSelection();
  }
  for (const [index,options] of routeMapJunctions().entries()) {
    const label = `Choose track at junction ${index+1}`;
    const button = action('+',() => showRouteBranchMenu(button,options),{label,title:label});
    addMarker(options[0].point,button,'junction');
  }
  viewport.append(editor.markerLayer);
}
function positionRouteMapMarkers(view) {
  const {clientWidth:width,clientHeight:height} = canvas;
  const occupied = new Set();
  for (const {point,marker} of routeMapEditor.markers) {
    const {x,y} = view.project(point);
    const visible = x >= 0 && x <= width && y >= 0 && y <= height;
    if (marker.hidden === visible) marker.hidden = !visible;
    if (visible) {
      const junction = marker.classList.contains('route-map-marker-junction');
      const offsetY = junction ? 6 : -26;
      let offsetX = x > width-32 ? -31 : 8;
      const buttonY = Math.max(0,Math.min(height-18,y+offsetY));
      if (marker.firstElementChild.tagName === 'BUTTON') {
        const row = Math.floor((buttonY+11)/22);
        const direction = x < width/2 ? 22 : -22;
        while (occupied.has(`${Math.floor((x+offsetX+11)/22)}:${row}`) &&
               x+offsetX+direction >= 0 && x+offsetX+direction <= width-22) offsetX += direction;
        occupied.add(`${Math.floor((x+offsetX+11)/22)}:${row}`);
      }
      const transform = `translate(${Math.round(x+offsetX-8)}px,${Math.round(buttonY-offsetY)}px)`;
      if (marker.style.transform !== transform) marker.style.transform = transform;
    }
  }
}
function routeMapJunctions() {
  const nodes = new Map();
  function addOption(item,lane,point,fraction) {
    const elevation = Math.round(elevationAt(item,fraction)*1e6);
    const node = `${endpoint(point)}${elevation ? `,${elevation}` : ''}`;
    if (!nodes.has(node)) nodes.set(node,new Map());
    nodes.get(node).set(`${item.id}:${lane}`,{item,lane,node,point});
  }
  for (const item of world.tracks) for (const [lane,path] of parallelTrackPaths(item).entries()) {
    addOption(item,lane,path[0],0);
    addOption(item,lane,path.at(-1),1);
  }
  for (const crossover of world.tracks.filter(item => item.crossover)) {
    const {itemId,firstLane,from,to} = crossover.crossover;
    const source = world.tracks.find(item => item.id === itemId);
    if (!source) continue;
    const paths = parallelTrackPaths(source);
    for (const lane of [firstLane,firstLane+1]) for (const fraction of [from,to]) {
      const location = sliceTrackPath(paths[lane],fraction,fraction)[0];
      addOption(source,lane,location,fraction);
    }
  }
  return [...nodes.values()].filter(options => options.size >= 2).map(options => [...options.values()]);
}
function showRouteBranchMenu(button,options) {
  if (!routeEditLeg()) {
    tell('Add two route stops first, then select a route section.');
    return;
  }
  const menu = routeMapEditor.menu;
  menu.trigger = button;
  menu.setAttribute('aria-label','Choose a connected track');
  menu.setAttribute('role','group');
  menu.setAttribute('aria-live','polite');
  const choices = options.map((option,index) => {
    const selection = {itemId:option.item.id,lane:option.lane,node:option.node};
    const choice = action(`${index+1}. ${routeTrackLabel(option.item.id)}${option.item.lanes > 1 ? ` · lane ${option.lane+1}` : ''}`,() => {
      const leg = routeEditLeg();
      menu.hidden = true;
      if (leg) saveRouteTrackChoice(routeMapEditor,leg.from,leg.to,selection);
      button.focus({preventScroll:true});
      repaint();
    });
    function previewBranch() {
      routeMapEditor.branchPreview = selection;
      repaint();
    }
    choice.addEventListener('focus',previewBranch);
    choice.addEventListener('pointerenter',previewBranch);
    return choice;
  });
  menu.replaceChildren(element('strong',{},'Choose track at junction'),...choices);
  menu.hidden = false;
  const bounds = viewport.getBoundingClientRect();
  const anchor = button.getBoundingClientRect();
  menu.style.left = `${Math.max(8,Math.min(anchor.right-bounds.left,viewport.clientWidth-menu.offsetWidth-8))}px`;
  menu.style.top = `${Math.max(8,Math.min(anchor.bottom-bounds.top,viewport.clientHeight-menu.offsetHeight-8))}px`;
  menu.querySelector('button')?.focus({preventScroll:true});
}
function mapView() {
  const control = id => (id === 'trains' ? switchToggle : toggle)(layerOptions[id],mapLayerEnabled(world.layers,id),value => {
    world.layers[id] = value;
    repaint();
  });
  function updateKeyLayout() {
    const height = viewport.clientHeight;
    updateTrackKey();
    if (viewport.clientHeight !== height) reflowTools();
    queueRepaint();
  }
  const trackKey = switchToggle('Track key',world.trackKeyVisible !== false,value => {
    world.trackKeyVisible = value;
    updateKeyLayout();
  });
  const trackKeyPlacement = select([['bar','Bottom bar'],['map','Bottom-right map box']],world.trackKeyPlacement ?? 'bar');
  trackKeyPlacement.addEventListener('change',() => {
    world.trackKeyPlacement = trackKeyPlacement.value;
    updateKeyLayout();
  });
  const trackLayers = ['tracks','trackLabels','stationNames','stationFootprints','trains','routes','arrows'];
  const track = element('fieldset',{class:'map-layer-group'},element('legend',{},'Track'),
    div('stack',trackLayers.map(control),trackKey,field('Track key position',trackKeyPlacement)));
  const controls = Object.keys(layerOptions).filter(id => !trackLayers.includes(id) && !boundaryLayers.includes(id)).map(control);
  const boundaries = element('fieldset',{class:'map-layer-group'},element('legend',{},'Boundaries'),
    div('stack',boundaryLayers.map(control),small('Zoom in to see border labels and ZIP Code areas.')));
  const legend = div('map-legend',Object.values(landUseStyles).map(({label,color}) => {
    const swatch = element('span',{class:'map-swatch','aria-hidden':'true'});
    swatch.style.backgroundColor = color;
    return element('small',{},swatch,label);
  }));
  return [track,...controls,boundaries,legend];
}
function settingsView(state, render) {
  const appearance = select([['standard','Standard'],['contrast','High contrast']],document.documentElement.dataset.theme);
  appearance.addEventListener('change',() => {
    world.theme = appearance.value;
    document.documentElement.dataset.theme = appearance.value;
  });
  async function readSnapshots() {
    state.snapshots = await Promise.all(['auto','previous'].map(async type => ({type,snapshot:await saves.load(slot,type)})));
    if (windows.get('Settings')?.state !== state) return;
    render();
    if (guide?.name === 'Settings' && guide.steps[guide.index][3]?.pages?.includes('View autosaves')) updateGuideTargets(true);
  }
  const finances = switchToggle('Finances',world.financesEnabled === true,value => {
    world.financesEnabled = value;
    refresh('Trains');
  });
  const assignment = select([['interval','Interval'],['trains','Trains in operation']],world.serviceAssignmentMode ?? 'interval');
  assignment.addEventListener('change',() => {
    const next = {...world,serviceAssignmentMode:assignment.value};
    try {
      schedules = compileServices(next);
    } catch (error) {
      assignment.value = world.serviceAssignmentMode ?? 'interval';
      tell(error.message);
      return;
    }
    world.serviceAssignmentMode = assignment.value;
    refresh('Routes');
    refresh('Stations');
    repaint();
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
  const preferences = [field('Appearance',appearance),units,field('Train assignment',assignment),
    div('settings-option',finances,small('Catalog train purchases use your budget when enabled.'))];
  if (slot === null) return [...preferences,p('Create a world from Home to use saves and autosaves.')];
  return [...preferences,action('Save game',async () => {
    await saves.save(slot,world);
    tell('Game saved.');
  },{primary:true}),action('Create autosave now',async () => {
    await saves.save(slot,world,'auto');
    await readSnapshots();
    tell('Autosave created.');
  }),action('View autosaves',readSnapshots),
  ...(state.snapshots ?? []).map(({type,snapshot}) => div('entry save-snapshot',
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

function helpView() {
  const guides = div('row help-guides',
    action('Interface tour',() => startGuide('Overview',true)),
    ...Object.keys(toolGuides).map(name => action(name,() => {
      openTool(name,{introduce:false});
      if (windows.has(name)) startGuide(name,true);
    },{label:`Replay ${name} guide`})));
  return [title('Tutorials'),guides,title('Map and construction controls'),
    p('Drag the map to pan. Scroll or use + and − to zoom. City returns to your starting city, and U.S. opens the national view.'),
    p('Press Esc to cancel an active placement. With Build or Projects open, use Ctrl+Z to undo and Ctrl+Shift+Z to redo construction.'),
    p('Double-click built infrastructure in Build’s Delete mode or with Build closed. Remove any route dependencies first.'),
    title('If a train does not depart'),
    p('Check that the project is built, the stops are connected, and the train fits the platforms. In Routes, check the assigned train type and compare the clock with the enabled demand periods.')];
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
  queueRepaint(true);
},100);
setInterval(() => {
  if (!world || slot === null) return;
  saves.save(slot,world,'auto').catch(error => tell(error.message));
},45000);
const devReload = window.railwayDevReload;
devReload?.onRequest(() => devReload.ready(world && slot !== null ? {slot,world,camera} : null));
async function openInitialView() {
  const checkpoint = await devReload?.resume();
  if (checkpoint) startWorld(checkpoint.slot,checkpoint.world,checkpoint.camera);
  else await home();
}
openInitialView().catch(error => tell(error.message));
