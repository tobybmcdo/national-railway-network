import {distance, stationCenter} from './railway.js';

const groupDistance = 150;
const cachedGroups = new WeakMap();

export function allStations(world) {
  return [...world.stations,...(world.projects ?? []).flatMap(project =>
    project.items.filter(item => item.kind === 'station'))];
}

export function stationGroups(world) {
  const cached = cachedGroups.get(world);
  if (cached?.stations === world.stations && cached.count === world.stations.length &&
      cached.projects === world.projects) return cached.groups;

  const stations = allStations(world);
  const centers = stations.map(stationCenter);
  const membership = new Map();
  for (const [index,station] of stations.entries()) {
    if (membership.has(station.id)) continue;
    const group = {id:station.id,name:station.name,members:[]};
    const nearby = [index];
    membership.set(station.id,group);
    for (const member of nearby) {
      for (const [candidate,other] of stations.entries()) {
        if (membership.has(other.id) || distance(centers[member],centers[candidate]) > groupDistance) continue;
        membership.set(other.id,group);
        nearby.push(candidate);
      }
    }
    group.members = nearby.sort((a,b) => a-b).map(member => stations[member]);
  }
  cachedGroups.set(world,{stations:world.stations,count:world.stations.length,projects:world.projects,groups:membership});
  return membership;
}

export function nearbyStationGroup(world,station) {
  const midpoint = stationCenter(station);
  const nearby = allStations(world).find(other => distance(midpoint,stationCenter(other)) <= groupDistance);
  return nearby ? stationGroups(world).get(nearby.id) : undefined;
}
