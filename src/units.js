const whole = new Intl.NumberFormat('en-US',{maximumFractionDigits:0});
const metersPerMile = 1609.344;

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
