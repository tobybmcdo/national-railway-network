import { distance, fleetTrainTypes, routePlan } from './railway.js';

export const servicePeriods = [
  { id: 'night', name: 'Night', start: 0, end: 360 },
  { id: 'morning', name: 'Morning peak', start: 360, end: 600 },
  { id: 'day', name: 'Midday', start: 600, end: 960 },
  { id: 'evening', name: 'Evening peak', start: 960, end: 1200 },
  { id: 'late', name: 'Late evening', start: 1200, end: 1440 },
];

export const demandLevels = [
  {id:'peak',name:'Peak',windows:[[390,570],[960,1140]],legacyPeriod:'morning'},
  {id:'moderate',name:'Moderate',windows:[[360,390],[570,960],[1140,1290]],legacyPeriod:'day'},
  {id:'low',name:'Low',windows:[[300,360],[1290,30]],legacyPeriod:'late'},
  {id:'minimal',name:'Minimal',windows:[[30,300]],legacyPeriod:'night'},
];
export const maximumServiceTrains = 64;

const demandPeriods = demandLevels.flatMap(level => level.windows.map(([start,end]) => ({
  id:level.id,start,end:end > start ? end : end+1440,trafficPeriod:level.legacyPeriod,
})));

function demandAssignment(route,level) {
  const saved = route.demandServices;
  if (!saved) return route.services[level.legacyPeriod];
  if (level.id !== 'moderate' || saved.moderate) return saved[level.id];
  return !saved.medium?.unitId && saved.high?.unitId ? saved.high : saved.medium ?? saved.high;
}

export function demandServicesFor(route) {
  return Object.fromEntries(demandLevels.map(level => [
    level.id,structuredClone(demandAssignment(route,level) ?? {unitId:'',interval:15}),
  ]));
}

export function periodIsActive(period,minute) {
  return (minute >= period.start && minute < period.end) || minute+1440 < period.end;
}

export function validateRoute(world, route) {
  if (!route.name?.trim() || !/^#[0-9a-f]{6}$/i.test(route.color)) {
    throw new Error('Enter a route name and a valid color.');
  }
  compileRouteServices(world,route);
  return route;
}

function compileRouteServices(world,route) {
  const countMode = world.serviceAssignmentMode === 'trains';
  const periods = route.demandServices ? demandPeriods : servicePeriods;
  const assignments = route.demandServices ? demandServicesFor(route) : route.services;
  const byType = Object.hasOwn(route,'trainType');
  const typeUnit = route.trainType && fleetTrainTypes(world.fleet).get(route.trainType);
  return periods.flatMap(period => {
    const service = assignments[period.id];
    const stops = service?.stops ?? route.stops;
    if (stops.length < 2 || !(byType ? route.trainType && service?.enabled : service?.unitId)) return [];
    const trainCount = countMode ? service.trainCount ?? 1 : null;
    if (trainCount === 0) return [];
    if (countMode && (!Number.isInteger(trainCount) || trainCount < 0 || trainCount > maximumServiceTrains)) {
      throw new Error(`Enter a train count from 0 to ${maximumServiceTrains}.`);
    }
    if (byType && !typeUnit) throw new Error('Choose an available train type.');
    const assignment = {...service,unitId:byType ? typeUnit.id : service.unitId};
    const plan = addAccelerationProfiles(routePlan(world,route,countMode ? {...assignment,interval:15} : assignment,
      period.trafficPeriod ?? period.id));
    return [{route,period,service,trainCount,plan}];
  });
}

export function compileServices(world) {
  return world.routes.flatMap(route => compileRouteServices(world,route));
}

const trainAcceleration = .65; // m/s², shared acceleration and service-braking rate

function addAccelerationProfiles(plan) {
  const legs = plan.legs.map(leg => {
    const source = leg.segments;
    const boundaries = new Array(source.length+1).fill(0);
    for (let index = 1; index < source.length; index++) {
      boundaries[index] = Math.min(source[index-1].speed,source[index].speed)/3.6;
    }
    for (let index = 0; index < source.length; index++) {
      const reachable = Math.sqrt(boundaries[index]**2+2*trainAcceleration*source[index].length);
      boundaries[index+1] = Math.min(boundaries[index+1],reachable);
    }
    for (let index = source.length-1; index >= 0; index--) {
      const reachable = Math.sqrt(boundaries[index+1]**2+2*trainAcceleration*source[index].length);
      boundaries[index] = Math.min(boundaries[index],reachable);
    }
    const segments = source.map((segment,index) => {
      const motionProfile = segmentMotionProfile(segment.length,segment.speed/3.6,
        boundaries[index],boundaries[index+1]);
      return {...segment,motionProfile,minutes:motionProfile.durationSeconds/60};
    });
    return {...leg,segments,travelMinutes:segments.reduce((sum,segment) => sum+segment.minutes,0)};
  });
  return {...plan,legs,minutes:legs.reduce((sum,leg) => sum+leg.travelMinutes+1,0)};
}

function segmentMotionProfile(length,speedLimit,startSpeed,endSpeed) {
  const accelerateToLimit = Math.max(0,(speedLimit**2-startSpeed**2)/(2*trainAcceleration));
  const brakeFromLimit = Math.max(0,(speedLimit**2-endSpeed**2)/(2*trainAcceleration));
  const peakSpeed = accelerateToLimit+brakeFromLimit <= length
    ? speedLimit
    : Math.min(speedLimit,Math.sqrt(Math.max(0,(2*trainAcceleration*length+startSpeed**2+endSpeed**2)/2)));
  const accelerationDistance = Math.max(0,(peakSpeed**2-startSpeed**2)/(2*trainAcceleration));
  const brakingDistance = Math.max(0,(peakSpeed**2-endSpeed**2)/(2*trainAcceleration));
  const cruiseDistance = Math.max(0,length-accelerationDistance-brakingDistance);
  const phases = [];
  if (peakSpeed > startSpeed) phases.push({
    type:'accelerate',distance:accelerationDistance,startSpeed,acceleration:trainAcceleration,
    durationSeconds:(peakSpeed-startSpeed)/trainAcceleration,
  });
  if (cruiseDistance > 0 && peakSpeed > 0) phases.push({
    type:'cruise',distance:cruiseDistance,startSpeed:peakSpeed,acceleration:0,
    durationSeconds:cruiseDistance/peakSpeed,
  });
  if (peakSpeed > endSpeed) phases.push({
    type:'brake',distance:brakingDistance,startSpeed:peakSpeed,acceleration:-trainAcceleration,
    durationSeconds:(peakSpeed-endSpeed)/trainAcceleration,
  });
  return {phases,durationSeconds:phases.reduce((sum,phase) => sum+phase.durationSeconds,0)};
}

function distanceAtMotionTime(profile,seconds) {
  let remaining = Math.max(0,seconds);
  let traveled = 0;
  for (const phase of profile.phases) {
    const elapsed = Math.min(remaining,phase.durationSeconds);
    traveled += phase.startSpeed*elapsed+.5*phase.acceleration*elapsed**2;
    remaining -= elapsed;
    if (remaining <= 0) break;
  }
  return Math.min(profile.phases.reduce((sum,phase) => sum+phase.distance,0),traveled);
}

export function getActiveTrains(services, clock) {
  const active = [];
  for (const { route, period, service, plan, trainCount } of services) {
    const duration = route.loop ? plan.minutes : plan.minutes * 2;
    if (trainCount != null) {
      const minute = clock % 1440;
      if (!periodIsActive(period,minute)) continue;
      for (let index = 0; index < trainCount; index++) {
        const phase = clock-Number(route.offset ?? 0)+index*duration/trainCount;
        const age = ((phase % duration)+duration)%duration;
        active.push(trainAtAge(route,plan,age,`${route.id}-train-${index}`));
      }
      continue;
    }
    const offset = ((Number(route.offset ?? 0) % service.interval) + service.interval) % service.interval;
    const overnight = Math.max(0,period.end-1440);
    const firstDay = Math.max(overnight ? -1 : 0,Math.floor((clock-duration-overnight)/1440));
    const lastDay = Math.floor(clock / 1440);
    for (let day = firstDay; day <= lastDay; day++) {
      const start = day * 1440 + period.start + offset;
      const end = day * 1440 + period.end;
      const firstDeparture = start + Math.max(0, Math.floor((clock - duration - start) / service.interval)) * service.interval;
      for (let departure = firstDeparture; departure < end && departure <= clock; departure += service.interval) {
        const age = clock - departure;
        if (age >= duration) continue;
        active.push(trainAtAge(route,plan,age,`${route.id}-${departure}`));
      }
    }
  }
  return active.filter(Boolean);
}

function trainAtAge(route,plan,age,id) {
  const reverse = !route.loop && age >= plan.minutes;
  let elapsed = reverse ? age-plan.minutes : age;
  const legs = reverse ? plan.legs.toReversed() : plan.legs;
  for (const leg of legs) {
    const travel = leg.travelMinutes;
    if (elapsed < travel+1) {
      const minutes = Math.min(travel,elapsed);
      return {id,color:route.color,routeId:route.id,point:pointOnLeg(leg,reverse ? travel-minutes : minutes)};
    }
    elapsed -= travel+1;
  }
}

function pointOnLeg(leg, minutes) {
  for (const segment of leg.segments) {
    if (minutes <= segment.minutes) {
      let remaining = segment.motionProfile
        ? distanceAtMotionTime(segment.motionProfile,minutes*60)
        : (segment.minutes ? segment.length * minutes / segment.minutes : 0);
      for (let index = 1; index < segment.points.length; index++) {
        const a = segment.points[index - 1];
        const b = segment.points[index];
        const length = distance(a, b);
        if (length > 0 && remaining <= length) {
          const blend = remaining / length;
          return { lat: a.lat + (b.lat - a.lat) * blend, lon: a.lon + (b.lon - a.lon) * blend };
        }
        remaining -= length;
      }
      return segment.points.at(-1);
    }
    minutes -= segment.minutes;
  }
  return leg.segments.at(-1).points.at(-1);
}
