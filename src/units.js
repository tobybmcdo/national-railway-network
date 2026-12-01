const whole = new Intl.NumberFormat('en-US',{maximumFractionDigits:0});
const metersPerMile = 1609.344;

export function mapScaleBars(pixelsPerMeter) {
  return [[metersPerMile,'mi',.3048,'ft'],[1000,'km',1,'m']].map(([large,largeUnit,small,smallUnit]) => {
    const [meters,unit] = large*pixelsPerMeter <= 120 ? [large,largeUnit] : [small,smallUnit];
    const maximum = 120/(meters*pixelsPerMeter);
    const magnitude = 10 ** Math.floor(Math.log10(maximum));
    const count = meters === large && large*pixelsPerMeter >= 28 ? 1
      : magnitude * [5,2,1].find(step => step*magnitude <= maximum);
    return {label:`${whole.format(count)} ${unit}`,width:count*meters*pixelsPerMeter};
  });
}

export function formatLength(meters,units,allowLong = false) {
  if (units === 'metric') {
    return allowLong && meters >= 1000 ? `${(meters/1000).toFixed(2)} km` : `${whole.format(meters)} m`;
  }
  return allowLong && meters >= metersPerMile
    ? `${(meters/metersPerMile).toFixed(2)} mi` : `${whole.format(meters/.3048)} ft`;
}

export function formatSpeed(kilometersPerHour,units,roundDown = false) {
  const metric = units === 'metric';
  const speed = metric ? kilometersPerHour : kilometersPerHour*1000/metersPerMile;
  return `${roundDown ? Math.floor(speed) : Math.round(speed)} ${metric ? 'km/h' : 'mph'}`;
}
