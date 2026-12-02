const largeCityData = `
New York|NY|40.7128|-74.0060
Los Angeles|CA|34.0522|-118.2437
Chicago|IL|41.8781|-87.6298
Houston|TX|29.7604|-95.3698
Phoenix|AZ|33.4484|-112.0740
Philadelphia|PA|39.9526|-75.1652
San Antonio|TX|29.4241|-98.4936
San Diego|CA|32.7157|-117.1611
Dallas|TX|32.7767|-96.7970
Fort Worth|TX|32.7555|-97.3308
Jacksonville|FL|30.3322|-81.6557
Austin|TX|30.2672|-97.7431
San Jose|CA|37.3382|-121.8863
Charlotte|NC|35.2271|-80.8431
Columbus|OH|39.9612|-82.9988
Indianapolis|IN|39.7684|-86.1581
San Francisco|CA|37.7749|-122.4194
Seattle|WA|47.6062|-122.3321
Denver|CO|39.7392|-104.9903
Nashville|TN|36.1627|-86.7816
Oklahoma City|OK|35.4676|-97.5164
Washington|DC|38.9072|-77.0369
El Paso|TX|31.7619|-106.4850
Las Vegas|NV|36.1699|-115.1398
Boston|MA|42.3601|-71.0589
Detroit|MI|42.3314|-83.0458
Louisville|KY|38.2527|-85.7585
Portland|OR|45.5152|-122.6784
Memphis|TN|35.1495|-90.0490
Baltimore|MD|39.2904|-76.6122
Milwaukee|WI|43.0389|-87.9065
Albuquerque|NM|35.0844|-106.6504
Fresno|CA|36.7378|-119.7871
Tucson|AZ|32.2226|-110.9747
Sacramento|CA|38.5816|-121.4944
Atlanta|GA|33.7490|-84.3880
Kansas City|MO|39.0997|-94.5786
Mesa|AZ|33.4152|-111.8315
Raleigh|NC|35.7796|-78.6382
`;

const collegeData = `
Cambridge|MA|42.3736|-71.1097
Princeton|NJ|40.3573|-74.6672
New Haven|CT|41.3083|-72.9279
Pasadena|CA|34.1478|-118.1445
Stanford|CA|37.4275|-122.1697
Durham|NC|35.9940|-78.8986
Evanston|IL|42.0451|-87.6877
Hanover|NH|43.7022|-72.2896
Pittsburgh|PA|40.4406|-79.9959
Ithaca|NY|42.4440|-76.5019
Providence|RI|41.8240|-71.4128
St. Louis|MO|38.6270|-90.1994
Berkeley|CA|37.8715|-122.2730
Notre Dame|IN|41.7056|-86.2353
Ann Arbor|MI|42.2808|-83.7430
Charlottesville|VA|38.0293|-78.4767
Chapel Hill|NC|35.9132|-79.0558
Chestnut Hill|MA|42.3355|-71.1685
Medford|MA|42.4184|-71.1062
Davis|CA|38.5449|-121.7405
Irvine|CA|33.6846|-117.8265
Gainesville|FL|29.6516|-82.3248
Champaign–Urbana|IL|40.1020|-88.2272
Madison|WI|43.0731|-89.4012
Winston-Salem|NC|36.0999|-80.2442
Villanova|PA|40.0370|-75.3420
Cleveland|OH|41.4993|-81.6944
Bethlehem|PA|40.6259|-75.3705
New Brunswick|NJ|40.4862|-74.4518
Santa Barbara|CA|34.4208|-119.6982
College Park|MD|38.9897|-76.9378
Rochester|NY|43.1566|-77.6088
Athens|GA|33.9519|-83.3576
Blacksburg|VA|37.2296|-80.4139
Williamsburg|VA|37.2707|-76.7075
University Park|PA|40.7982|-77.8599
West Lafayette|IN|40.4259|-86.9081
Santa Clara|CA|37.3541|-121.9552
Coral Gables|FL|25.7215|-80.2684
Waltham|MA|42.3765|-71.2356
Tallahassee|FL|30.4383|-84.2807
Hoboken|NJ|40.7433|-74.0324
Stony Brook|NY|40.9124|-73.1224
College Station|TX|30.6280|-96.3344
New Orleans|LA|29.9511|-90.0715
Amherst|MA|42.3732|-72.5199
Minneapolis|MN|44.9778|-93.2650
East Lansing|MI|42.7370|-84.4839
Troy|NY|42.7284|-73.6918
Merced|CA|37.3022|-120.4830
Syracuse|NY|43.0481|-76.1474
Vestal|NY|42.0889|-75.9694
Bloomington|IN|39.1653|-86.5264
Newark|NJ|40.7357|-74.1724
Storrs|CT|41.8084|-72.2495
Worcester|MA|42.2626|-71.8023
Clemson|SC|34.6834|-82.8374
Golden|CO|39.7555|-105.2211
Malibu|CA|34.0414|-118.7089
Riverside|CA|33.9806|-117.3755
University Park|TX|32.8459|-96.7888
Buffalo|NY|42.8864|-78.8784
Newark|DE|39.6837|-75.7497
Waco|TX|31.5493|-97.1467
Spokane|WA|47.6588|-117.4260
Camden|NJ|39.9259|-75.1196
Columbia|MO|38.9517|-92.3341
Auburn|AL|32.6099|-85.4808
Orange|CA|33.7879|-117.8531
Omaha|NE|41.2565|-95.9345
Elon|NC|36.1029|-79.5067
Miami|FL|25.7617|-80.1918
Iowa City|IA|41.6611|-91.5302
Tampa|FL|27.9506|-82.4572
`;

const existingKeys = new Set(['washington','new-york','chicago','atlanta','denver','seattle','los-angeles','dallas']);

function readLocations(data,addOn) {
  return data.trim().split('\n').map(row => {
    const [name,state,lat,lon] = row.split('|');
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g,'-');
    const existing = !addOn && existingKeys.has(slug);
    return {name,state,lat:Number(lat),lon:Number(lon),key:existing ? slug : `${slug}-${state.toLowerCase()}`,existing,addOn};
  });
}

export const largeCityMaps = readLocations(largeCityData,false);
export const collegeCityMaps = readLocations(collegeData,true);
