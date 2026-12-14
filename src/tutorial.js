export const overviewGuide = [
  ['Explore the map', 'This is Atlanta. Drag the map to pan and scroll to zoom. Try City to return to Atlanta or U.S. for the national view. The scale below these buttons changes as you zoom.', '.map-controls > button'],
  ['Build a railway', 'Build lays out stations and track. Projects turns those drafts into a working railway. Tool windows can be moved by their title bar, resized from the lower-right corner, and closed with ×.', ['.toolbar > button', 'Build', 'Projects']],
  ['Plan train service', 'Stations lists your stations and their platforms. Trains manages your fleet. Routes connects stations into a service and controls when trains run.', ['.toolbar > button', 'Stations', 'Trains', 'Routes']],
  ['Control the clock', 'The clock and speed buttons are in the bottom bar. Pause while planning, use 1× to watch trains accelerate, cruise, and brake at stops. Each train model has its own representative acceleration and braking rate, and moving trains update over the map as the clock runs. Speed up to reach the next departure. The track key explains the colors and markers on the map.', '.statusbar .row > button'],
  ['Change your view and get help', 'Map controls the visible layers. Settings has units, appearance, and saves. Help has the controls reference and a replay button for every guide. Population and Metrics are marked Coming soon.', ['.toolbar > button', 'Map', 'Settings', 'Help']],
  ['Start your own world', 'On Home, choose New World and use Starting city to browse or search for a city. Pick a save slot and optionally name the world. You can replay each tool’s first-use guide from Help.', ['.toolbar > button', 'Home']],
];

export const toolGuides = {
  Map: [
    ['Find a place to build', 'Pan and zoom around your city. Use Roads to check how your two station sites fit into the street network.', ['label', 'Roads']],
    ['Choose what to show', 'Use the Track group to show or hide track, station names, trains, routes, and arrows. Toggle Buildings or Terrain relief to see more of the city as you zoom in.', '.map-layer-group:first-child input'],
    ['Read the track key', 'The key explains track colors and symbols. Show it in the bottom bar or in the lower-right of the map.', ['label', 'Track key']],
  ],
  Build: [
    ['Pick a project', 'Use the Project menu to pick a draft or choose Create a project on placement. The draft holds your work until you build it from Projects.', ['label', 'Project']],
    ['Place two stations', 'In Station mode, click two points on the map to set the ends of a straight platform. Repeat for a second station and leave a gap between them. Keep the default gauge and an unpowered track for your first diesel line.', ['button', 'Station'], {pages:['Station']}],
    ['Connect the stations', 'In Track mode, hover over the inner endpoint of each station to see the connection highlight. Click one endpoint and then the other to draft the connection. Open Projects when the line is ready.', ['button', 'Track'], {pages:['Track']}],
    ['Correct a draft', 'Use Ctrl+Z to undo construction or Ctrl+Shift+Z to redo it. Delete mode removes a draft item with one click. Close Build to see the drafted work dim.', ['button', 'Delete'], {pages:['Delete']}],
  ],
  Projects: [
    ['Open a draft', 'Choose Details beside an existing project. If your list is empty, create a project here or start one by placing a station from Build.', ['button', 'Details', 'Create'], {pages:['All projects']}],
    ['Build the line', 'Review each drafted station and track segment. Select Build project to complete the work and make the line available for service. Create a draft first if the project list is empty.', ['button', 'Build project'], {pages:['Details']}],
  ],
  Stations: [
    ['Inspect a platform', 'After a project is built, each station row shows platform count, platform length, and gauge. Select Locate to center the map there. Check both platform lengths before choosing a train.', ['button', 'Locate'], {pages:['All stations']}],
    ['Check drafts and service', 'Draft stations lists unbuilt stations and their projects. After saving a route, return here to see its name under the stations it serves.', ['summary', 'Draft stations'], {pages:['All stations','Draft stations']}],
  ],
  Trains: [
    ['Choose a trainset', 'For a standard-gauge first line, try the two-car Regional diesel. Compare its length with both platforms, then select Add. The button says Buy when finances are enabled.', '[data-train-model="diesel"]', {pages:['Catalog']}],
    ['Check the fleet', 'Fleet shows each trainset’s length and route assignment.', ['button', 'Fleet'], {pages:['Fleet']}],
    ['Design a custom train', 'In Custom, choose an engine and add cars to assemble your train. Review the total length before adding it to your fleet.', '.train-engine-select', {pages:['Custom']}],
  ],
  Routes: [
    ['Name the route', 'In Identity, give the route a name. You can also choose a color and symbol.', ['label', 'Route name'], {pages:['Create route','Identity']}],
    ['Add stops in order', 'Choose a built station from Add stop, select Add, and repeat for the next station. The stops need a built rail connection.', ['button', 'Stops', 'Add'], {pages:['Create route','Stops']}],
    ['Guide the route on the map', 'In Stops, select Edit on map. Use the green plus beside a platform to add the station and choose where the train stops. Use the plus beside a junction to choose a track for the selected section, or click a track to require it. Select Done to return to Stops, then save the route.', ['button','Edit on map'], {pages:['Create route','Stops']}],
    ['Assign a train and operating period', 'In Service, choose a train type from your fleet and enable a demand period. The demand information button shows the hours for each period. A two-car Regional diesel fits a standard-gauge line with platforms at least 50 m (164 ft) long.', ['button', 'Service', 'Demand schedule information'], {pages:['Create route','Service']}],
    ['Save and watch the first run', 'Select Save route. Use the clock at the bottom to reach an enabled period and watch the first train arrive at the second station. If it doesn’t depart, check the built connection, train type, and active period.', ['button', 'Save route'], {extra:'.statusbar .row > button'}],
  ],
  Settings: [
    ['Choose your preferences', 'Use the Metric / Imperial switch to change displayed units. Appearance offers high contrast, and Train assignment changes how service frequency is specified.', '.units-toggle input'],
    ['Save your world', 'Select Save game to write a manual save. On Home, select the same save slot to keep building.', ['button', 'Save game']],
    ['Review autosaves', 'In a saved world, this section shows the latest and previous autosaves. Use Create autosave now to make a snapshot immediately.', '.save-snapshot', {pages:['View autosaves']}],
  ],
  Help: [
    ['Find a guide', 'Choose Interface tour to revisit the layout, or choose a tool to replay its guide. The controls reference below is always available.', '.help-guides button'],
  ],
};

const svgElement = (tag, attributes = {}) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg',tag);
  for (const [key,value] of Object.entries(attributes)) node.setAttribute(key,value);
  return node;
};

export function createTutorialSpotlight() {
  const id = 'tutorial-spotlight-mask';
  const shade = svgElement('svg',{class:'tutorial-shade','aria-hidden':'true'});
  const defs = svgElement('defs');
  const mask = svgElement('mask',{id,maskUnits:'userSpaceOnUse',x:0,y:0,width:'100%',height:'100%'});
  const holes = svgElement('path',{fill:'black'});
  mask.append(svgElement('rect',{width:'100%',height:'100%',fill:'white'}),holes);
  defs.append(mask);
  shade.append(defs,svgElement('rect',{width:'100%',height:'100%',fill:'black','fill-opacity':'.64',mask:`url(#${id})`}));

  function paint(popover, targets, fallback) {
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    const visible = target => {
      const bounds = target.getBoundingClientRect();
      const content = target.closest('.tool > .content');
      const clip = content?.getBoundingClientRect();
      const left = Math.max(0,bounds.left-4,clip?.left ?? 0);
      const top = Math.max(0,bounds.top-4,clip?.top ?? 0);
      const right = Math.min(width,bounds.right+4,clip?.right ?? width);
      const bottom = Math.min(height,bounds.bottom+4,clip?.bottom ?? height);
      if (bounds.width && bounds.height && right > left && bottom > top) return {left,top,right,bottom};
    };
    const spots = targets.map(visible).filter(Boolean);
    if (!spots.length && fallback) {
      const spot = visible(fallback);
      if (spot) spots.push(spot);
    }
    const path = spots.map(({left,top,right,bottom}) => `M${left},${top}H${right}V${bottom}H${left}Z`).join('');
    if (holes.getAttribute('d') !== path) holes.setAttribute('d',path);

    const anchor = spots[0] ?? {left:width/2,right:width/2,top:height/2,bottom:height/2};
    const w = popover.offsetWidth;
    const h = popover.offsetHeight;
    const gap = 10;
    const bound = (value,size,limit) => Math.max(gap,Math.min(value,limit-size-gap));
    const centeredX = (anchor.left+anchor.right-w)/2;
    const centeredY = (anchor.top+anchor.bottom-h)/2;
    const positions = [[centeredX,anchor.bottom+gap],[centeredX,anchor.top-h-gap],
      [anchor.left-w-gap,centeredY],[anchor.right+gap,centeredY]];
    let best;
    for (const [x,y] of positions) {
      const left = Math.round(bound(x,w,width));
      const top = Math.round(bound(y,h,height));
      const overlap = spots.reduce((area,spot) => area +
        Math.max(0,Math.min(left+w,spot.right)-Math.max(left,spot.left)) *
        Math.max(0,Math.min(top+h,spot.bottom)-Math.max(top,spot.top)),0);
      const cost = overlap * (width+height) + Math.abs(left-x) + Math.abs(top-y);
      if (!best || cost < best.cost) best = {left,top,cost};
    }
    const position = `translate(${best.left}px, ${best.top}px)`;
    if (popover.style.transform !== position) popover.style.transform = position;
  }
  return {shade,paint};
}
