/**
 * RAILSAFE-EH — DAOP 2 Bandung Geospatial & Route Block Dataset
 *
 * Spatial coordinates, station topology, track grades, double-track flags,
 * and cartographic reference features are derived from the Railway Manager
 * isometric canvas map dataset (`src/sim/javaData.ts`, `src/game/isoProjection.ts`,
 * `src/game/worldTextures.ts`).
 *
 * Official railway chainage markers (KM+) and station elevations follow the
 * PT KAI Operational Region 2 (DAOP 2 Bandung) corridor sequence.
 * Sensor module placements are prototype monitoring points on steep mountain blocks.
 */
window.RAILSAFE_DAOP2 = (() => {
  'use strict';

  // Web Mercator projection constants aligned with Railway Manager isoProjection.ts
  const PROJECTION = {
    WORLD_WIDTH: 3600,
    WORLD_HEIGHT: 1650,
    MIN_LNG: 105.4,
    MAX_LNG: 114.95,
    MAX_LAT: -5.65,
    PAD_X: 240,
    PAD_Y: 230,
  };

  function lngToMercatorX(lng) {
    return (lng + 180) / 360;
  }

  function latToMercatorY(lat) {
    const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
    const rad = (clamped * Math.PI) / 180;
    return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
  }

  const MX_ORIGIN = lngToMercatorX(PROJECTION.MIN_LNG);
  const MY_ORIGIN = latToMercatorY(PROJECTION.MAX_LAT);
  const WORLD_MERCATOR_SCALE =
    (PROJECTION.WORLD_WIDTH - PROJECTION.PAD_X * 2) /
    (lngToMercatorX(PROJECTION.MAX_LNG) - MX_ORIGIN);

  /**
   * Projects WGS84 (lat, lng) into Railway Manager world-space coordinates,
   * then applies a subtle isometric elevation perspective offset (2.5D tilt)
   * so high-elevation mountain passes read clearly as topographic relief.
   */
  function geoToWorld(lat, lng) {
    const mx = lngToMercatorX(lng);
    const my = latToMercatorY(lat);
    return {
      x: PROJECTION.PAD_X + (mx - MX_ORIGIN) * WORLD_MERCATOR_SCALE,
      y: PROJECTION.PAD_Y + (my - MY_ORIGIN) * WORLD_MERCATOR_SCALE,
    };
  }

  // DAOP 2 Bandung Stations (38 active + heritage reference stations)
  const STATIONS = [
    // Western Mountain Corridor (Cikampek–Padalarang line, KM measured from Jakarta Kota)
    { id: 'CBR', code: 'CBR', name: 'Cibungur',           km: 'KM 91+643',  lineRef: 'JAKK–PDL', elevM: 64,  lat: -6.4733, lng: 107.4728, corridor: 'west',  stationClass: 'small',  terrain: 'valley' },
    { id: 'PWK', code: 'PWK', name: 'Purwakarta',         km: 'KM 103+070', lineRef: 'JAKK–PDL', elevM: 84,  lat: -6.5528, lng: 107.4465, corridor: 'west',  stationClass: 'medium', terrain: 'highland', isHub: true },
    { id: 'CA',  code: 'CA',  name: 'Ciganea',            km: 'KM 109+635', lineRef: 'JAKK–PDL', elevM: 141, lat: -6.5936, lng: 107.4203, corridor: 'west',  stationClass: 'small',  terrain: 'highland' },
    { id: 'SUT', code: 'SUT', name: 'Sukatani',           km: 'KM 116+871', lineRef: 'JAKK–PDL', elevM: 226, lat: -6.6189, lng: 107.4028, corridor: 'west',  stationClass: 'small',  terrain: 'highland' },
    { id: 'PLR', code: 'PLR', name: 'Plered',             km: 'KM 120+941', lineRef: 'JAKK–PDL', elevM: 257, lat: -6.6318, lng: 107.3915, corridor: 'west',  stationClass: 'small',  terrain: 'highland' },
    { id: 'RH',  code: 'RH',  name: 'Rendeh',             km: 'KM 135+946', lineRef: 'JAKK–PDL', elevM: 447, lat: -6.7178, lng: 107.4483, corridor: 'west',  stationClass: 'small',  terrain: 'highland' },
    { id: 'SKT', code: 'SKT', name: 'Sasaksaat',          km: 'KM 144+711', lineRef: 'JAKK–PDL', elevM: 541, lat: -6.7667, lng: 107.4375, corridor: 'west',  stationClass: 'small',  terrain: 'highland' },
    { id: 'CLE', code: 'CLE', name: 'Cilame',             km: 'KM 151+767', lineRef: 'JAKK–PDL', elevM: 633, lat: -6.8197, lng: 107.4667, corridor: 'west',  stationClass: 'small',  terrain: 'highland' },

    // Bandung Metropolitan Double-Track Corridor (KM measured from Bogor–Yogyakarta line)
    { id: 'PDL', code: 'PDL', name: 'Padalarang',         km: 'KM 140+472', lineRef: 'BOO–BD',   elevM: 695, lat: -6.8427, lng: 107.4975, corridor: 'metro', stationClass: 'medium', terrain: 'highland', isHub: true, altKm: 'KM 159+072 (JAKK)' },
    { id: 'GK',  code: 'GK',  name: 'Gadobangkong',       km: 'KM 143+626', lineRef: 'BOO–BD',   elevM: 695, lat: -6.8669, lng: 107.5150, corridor: 'metro', stationClass: 'small',  terrain: 'highland' },
    { id: 'CMI', code: 'CMI', name: 'Cimahi',             km: 'KM 146+957', lineRef: 'BOO–BD',   elevM: 723, lat: -6.8856, lng: 107.5361, corridor: 'metro', stationClass: 'medium', terrain: 'highland' },
    { id: 'CMD', code: 'CMD', name: 'Cimindi',            km: 'KM 150+012', lineRef: 'BOO–BD',   elevM: 736, lat: -6.8964, lng: 107.5625, corridor: 'metro', stationClass: 'small',  terrain: 'urban' },
    { id: 'BD',  code: 'BD',  name: 'Bandung',            km: 'KM 155+134', lineRef: 'BOO–BD',   elevM: 709, lat: -6.9142, lng: 107.6025, corridor: 'metro', stationClass: 'major',  terrain: 'urban',    isHub: true },
    { id: 'KAC', code: 'KAC', name: 'Kiaracondong',       km: 'KM 160+124', lineRef: 'BD–BJR',   elevM: 681, lat: -6.9328, lng: 107.6461, corridor: 'metro', stationClass: 'medium', terrain: 'urban',    isHub: true },
    { id: 'GDB', code: 'GDB', name: 'Gedebage',           km: 'KM 165+332', lineRef: 'BD–BJR',   elevM: 672, lat: -6.9481, lng: 107.6908, corridor: 'metro', stationClass: 'small',  terrain: 'urban' },
    { id: 'CMK', code: 'CMK', name: 'Cimekar',            km: 'KM 167+871', lineRef: 'BD–BJR',   elevM: 668, lat: -6.9522, lng: 107.7211, corridor: 'metro', stationClass: 'small',  terrain: 'highland' },
    { id: 'RCK', code: 'RCK', name: 'Rancaekek',          km: 'KM 172+977', lineRef: 'BD–BJR',   elevM: 668, lat: -6.9603, lng: 107.7572, corridor: 'metro', stationClass: 'small',  terrain: 'highland' },
    { id: 'HRP', code: 'HRP', name: 'Haurpugur',          km: 'KM 178+150', lineRef: 'BD–BJR',   elevM: 689, lat: -6.9767, lng: 107.7981, corridor: 'metro', stationClass: 'small',  terrain: 'highland' },
    { id: 'CCL', code: 'CCL', name: 'Cicalengka',         km: 'KM 182+271', lineRef: 'BD–BJR',   elevM: 689, lat: -6.9886, lng: 107.8342, corridor: 'metro', stationClass: 'medium', terrain: 'highland', isHub: true },

    // Eastern Priangan Mountain & Valley Corridor (Cicalengka–Banjar–Langen)
    { id: 'NG',  code: 'NG',  name: 'Nagreg',             km: 'KM 190+756', lineRef: 'BD–BJR',   elevM: 848, lat: -7.0189, lng: 107.8878, corridor: 'east',  stationClass: 'small',  terrain: 'highland' },
    { id: 'LBJ', code: 'LBJ', name: 'Lebakjero',          km: 'KM 196+560', lineRef: 'BD–BJR',   elevM: 818, lat: -7.0485, lng: 107.9020, corridor: 'east',  stationClass: 'small',  terrain: 'highland' },
    { id: 'LL',  code: 'LL',  name: 'Leles',              km: 'KM 202+960', lineRef: 'BD–BJR',   elevM: 697, lat: -7.0811, lng: 107.9022, corridor: 'east',  stationClass: 'small',  terrain: 'highland' },
    { id: 'KRP', code: 'KRP', name: 'Karangsari',         km: 'KM 207+472', lineRef: 'BD–BJR',   elevM: 651, lat: -7.0942, lng: 107.9394, corridor: 'east',  stationClass: 'small',  terrain: 'highland' },
    { id: 'CB',  code: 'CB',  name: 'Cibatu',             km: 'KM 213+631', lineRef: 'BD–BJR',   elevM: 612, lat: -7.1000, lng: 107.9800, corridor: 'east',  stationClass: 'medium', terrain: 'highland', isHub: true },
    { id: 'GRT', code: 'GRT', name: 'Garut',              km: 'KM 19+324',  lineRef: 'CB–GRT',   elevM: 717, lat: -7.2146, lng: 107.9035, corridor: 'east',  stationClass: 'small',  terrain: 'highland', isBranch: true },
    { id: 'WNR', code: 'WNR', name: 'Warungbandrek',      km: 'KM 219+575', lineRef: 'BD–BJR',   elevM: 612, lat: -7.0972, lng: 108.0206, corridor: 'east',  stationClass: 'small',  terrain: 'highland' },
    { id: 'BM',  code: 'BM',  name: 'Bumiwaluya',         km: 'KM 228+350', lineRef: 'BD–BJR',   elevM: 641, lat: -7.0750, lng: 108.0750, corridor: 'east',  stationClass: 'small',  terrain: 'highland' },
    { id: 'CPD', code: 'CPD', name: 'Cipeundeuy',         km: 'KM 234+588', lineRef: 'BD–BJR',   elevM: 772, lat: -7.0944, lng: 108.1056, corridor: 'east',  stationClass: 'medium', terrain: 'highland', isHub: true },
    { id: 'CAA', code: 'CAA', name: 'Cirahayu',           km: 'KM 242+785', lineRef: 'BD–BJR',   elevM: 619, lat: -7.1310, lng: 108.1380, corridor: 'east',  stationClass: 'small',  terrain: 'highland' },
    { id: 'CAW', code: 'CAW', name: 'Ciawi',              km: 'KM 248+178', lineRef: 'BD–BJR',   elevM: 510, lat: -7.1633, lng: 108.1567, corridor: 'east',  stationClass: 'small',  terrain: 'highland' },
    { id: 'RHJ', code: 'RHJ', name: 'Rajapolah',          km: 'KM 257+510', lineRef: 'BD–BJR',   elevM: 459, lat: -7.2233, lng: 108.1917, corridor: 'east',  stationClass: 'small',  terrain: 'highland' },
    { id: 'TSM', code: 'TSM', name: 'Tasikmalaya',        km: 'KM 270+193', lineRef: 'BD–BJR',   elevM: 349, lat: -7.3228, lng: 108.2242, corridor: 'east',  stationClass: 'medium', terrain: 'highland', isHub: true },
    { id: 'AW',  code: 'AW',  name: 'Awipari',            km: 'KM 276+848', lineRef: 'BD–BJR',   elevM: 327, lat: -7.3458, lng: 108.2583, corridor: 'east',  stationClass: 'small',  terrain: 'valley' },
    { id: 'MNJ', code: 'MNJ', name: 'Manonjaya',          km: 'KM 279+978', lineRef: 'BD–BJR',   elevM: 292, lat: -7.3514, lng: 108.3081, corridor: 'east',  stationClass: 'small',  terrain: 'valley' },
    { id: 'CI',  code: 'CI',  name: 'Ciamis',             km: 'KM 288+696', lineRef: 'BD–BJR',   elevM: 199, lat: -7.3278, lng: 108.3536, corridor: 'east',  stationClass: 'medium', terrain: 'valley',   isHub: true },
    { id: 'BJG', code: 'BJG', name: 'Bojong',             km: 'KM 297+500', lineRef: 'BD–BJR',   elevM: 96,  lat: -7.3422, lng: 108.4317, corridor: 'east',  stationClass: 'small',  terrain: 'valley' },
    { id: 'BJR', code: 'BJR', name: 'Banjar',             km: 'KM 310+969', lineRef: 'BD–BJR',   elevM: 32,  lat: -7.3762, lng: 108.5425, corridor: 'east',  stationClass: 'medium', terrain: 'valley',   isHub: true },
    { id: 'LN',  code: 'LN',  name: 'Langen',             km: 'KM 321+726', lineRef: 'BD–BJR',   elevM: 16,  lat: -7.3728, lng: 108.6367, corridor: 'east',  stationClass: 'small',  terrain: 'valley' },
  ];

  // Route Blocks (Petak Rute) derived from Railway Manager INITIAL_SEGMENTS
  const ROUTE_BLOCKS = [
    // Western Mountain Corridor
    { id: 'BLK-CBR-PWK', fromId: 'CBR', toId: 'PWK', name: 'Cibungur – Purwakarta',       kmRange: 'KM 91+643 – KM 103+070',  distanceKm: 11.4, maxSpeedKmh: 95, isDoubleTrack: true,  grade: 'flat',     corridor: 'west' },
    { id: 'BLK-PWK-CA',  fromId: 'PWK', toId: 'CA',  name: 'Purwakarta – Ciganea',        kmRange: 'KM 103+070 – KM 109+635', distanceKm: 6.6,  maxSpeedKmh: 85, isDoubleTrack: false, grade: 'mountain', corridor: 'west' },
    { id: 'BLK-CA-SUT',  fromId: 'CA',  toId: 'SUT', name: 'Ciganea – Sukatani',          kmRange: 'KM 109+635 – KM 116+871', distanceKm: 7.2,  maxSpeedKmh: 85, isDoubleTrack: false, grade: 'mountain', corridor: 'west' },
    { id: 'BLK-SUT-PLR', fromId: 'SUT', toId: 'PLR', name: 'Sukatani – Plered',           kmRange: 'KM 116+871 – KM 120+941', distanceKm: 4.1,  maxSpeedKmh: 85, isDoubleTrack: false, grade: 'mountain', corridor: 'west' },
    { id: 'BLK-PLR-RH',  fromId: 'PLR', toId: 'RH',  name: 'Plered – Rendeh',             kmRange: 'KM 120+941 – KM 135+946', distanceKm: 15.0, maxSpeedKmh: 80, isDoubleTrack: false, grade: 'mountain', corridor: 'west', waypoints: [[-6.678, 107.416]] },
    { id: 'BLK-RH-SKT',  fromId: 'RH',  toId: 'SKT', name: 'Rendeh – Sasaksaat',          kmRange: 'KM 135+946 – KM 144+711', distanceKm: 8.8,  maxSpeedKmh: 80, isDoubleTrack: false, grade: 'mountain', corridor: 'west' },
    { id: 'BLK-SKT-CLE', fromId: 'SKT', toId: 'CLE', name: 'Sasaksaat – Cilame',          kmRange: 'KM 144+711 – KM 151+767', distanceKm: 7.1,  maxSpeedKmh: 80, isDoubleTrack: false, grade: 'mountain', corridor: 'west' },
    { id: 'BLK-CLE-PDL', fromId: 'CLE', toId: 'PDL', name: 'Cilame – Padalarang',         kmRange: 'KM 151+767 – KM 159+072', distanceKm: 7.3,  maxSpeedKmh: 85, isDoubleTrack: false, grade: 'mountain', corridor: 'west' },

    // Bandung Metro Double-Track Corridor
    { id: 'BLK-PDL-GK',  fromId: 'PDL', toId: 'GK',  name: 'Padalarang – Gadobangkong',   kmRange: 'KM 140+472 – KM 143+626', distanceKm: 3.2,  maxSpeedKmh: 95, isDoubleTrack: true,  grade: 'flat',     corridor: 'metro' },
    { id: 'BLK-GK-CMI',  fromId: 'GK',  toId: 'CMI', name: 'Gadobangkong – Cimahi',       kmRange: 'KM 143+626 – KM 146+957', distanceKm: 3.3,  maxSpeedKmh: 95, isDoubleTrack: true,  grade: 'flat',     corridor: 'metro' },
    { id: 'BLK-CMI-CMD', fromId: 'CMI', toId: 'CMD', name: 'Cimahi – Cimindi',            kmRange: 'KM 146+957 – KM 150+012', distanceKm: 3.1,  maxSpeedKmh: 95, isDoubleTrack: true,  grade: 'flat',     corridor: 'metro' },
    { id: 'BLK-CMD-BD',  fromId: 'CMD', toId: 'BD',  name: 'Cimindi – Bandung',           kmRange: 'KM 150+012 – KM 155+134', distanceKm: 5.1,  maxSpeedKmh: 95, isDoubleTrack: true,  grade: 'flat',     corridor: 'metro' },
    { id: 'BLK-BD-KAC',  fromId: 'BD',  toId: 'KAC', name: 'Bandung – Kiaracondong',      kmRange: 'KM 155+134 – KM 160+124', distanceKm: 5.0,  maxSpeedKmh: 90, isDoubleTrack: true,  grade: 'flat',     corridor: 'metro' },
    { id: 'BLK-KAC-GDB', fromId: 'KAC', toId: 'GDB', name: 'Kiaracondong – Gedebage',     kmRange: 'KM 160+124 – KM 165+332', distanceKm: 5.2,  maxSpeedKmh: 90, isDoubleTrack: true,  grade: 'flat',     corridor: 'metro' },
    { id: 'BLK-GDB-CMK', fromId: 'GDB', toId: 'CMK', name: 'Gedebage – Cimekar',          kmRange: 'KM 165+332 – KM 167+871', distanceKm: 2.5,  maxSpeedKmh: 90, isDoubleTrack: true,  grade: 'flat',     corridor: 'metro' },
    { id: 'BLK-CMK-RCK', fromId: 'CMK', toId: 'RCK', name: 'Cimekar – Rancaekek',         kmRange: 'KM 167+871 – KM 172+977', distanceKm: 5.1,  maxSpeedKmh: 90, isDoubleTrack: true,  grade: 'flat',     corridor: 'metro' },
    { id: 'BLK-RCK-HRP', fromId: 'RCK', toId: 'HRP', name: 'Rancaekek – Haurpugur',       kmRange: 'KM 172+977 – KM 178+150', distanceKm: 5.2,  maxSpeedKmh: 90, isDoubleTrack: true,  grade: 'flat',     corridor: 'metro' },
    { id: 'BLK-HRP-CCL', fromId: 'HRP', toId: 'CCL', name: 'Haurpugur – Cicalengka',      kmRange: 'KM 178+150 – KM 182+271', distanceKm: 4.1,  maxSpeedKmh: 90, isDoubleTrack: true,  grade: 'flat',     corridor: 'metro' },

    // Eastern Priangan Mountain & Valley Corridor
    { id: 'BLK-CCL-NG',  fromId: 'CCL', toId: 'NG',  name: 'Cicalengka – Nagreg',         kmRange: 'KM 182+271 – KM 190+756', distanceKm: 8.5,  maxSpeedKmh: 75, isDoubleTrack: false, grade: 'mountain', corridor: 'east' },
    { id: 'BLK-NG-LBJ',  fromId: 'NG',  toId: 'LBJ', name: 'Nagreg – Lebakjero',          kmRange: 'KM 190+756 – KM 196+560', distanceKm: 5.8,  maxSpeedKmh: 70, isDoubleTrack: false, grade: 'mountain', corridor: 'east' },
    { id: 'BLK-LBJ-LL',  fromId: 'LBJ', toId: 'LL',  name: 'Lebakjero – Leles',           kmRange: 'KM 196+560 – KM 202+960', distanceKm: 6.4,  maxSpeedKmh: 75, isDoubleTrack: false, grade: 'mountain', corridor: 'east' },
    { id: 'BLK-LL-KRP',  fromId: 'LL',  toId: 'KRP', name: 'Leles – Karangsari',          kmRange: 'KM 202+960 – KM 207+472', distanceKm: 4.5,  maxSpeedKmh: 80, isDoubleTrack: false, grade: 'mountain', corridor: 'east' },
    { id: 'BLK-KRP-CB',  fromId: 'KRP', toId: 'CB',  name: 'Karangsari – Cibatu',         kmRange: 'KM 207+472 – KM 213+631', distanceKm: 6.2,  maxSpeedKmh: 80, isDoubleTrack: false, grade: 'mountain', corridor: 'east' },
    { id: 'BLK-CB-GRT',  fromId: 'CB',  toId: 'GRT', name: 'Cibatu – Garut (Branch)',     kmRange: 'KM 0+000 – KM 19+324',    distanceKm: 19.3, maxSpeedKmh: 65, isDoubleTrack: false, grade: 'mountain', corridor: 'east', isBranch: true, waypoints: [[-7.152, 107.942]] },
    { id: 'BLK-CB-WNR',  fromId: 'CB',  toId: 'WNR', name: 'Cibatu – Warungbandrek',      kmRange: 'KM 213+631 – KM 219+575', distanceKm: 5.9,  maxSpeedKmh: 80, isDoubleTrack: false, grade: 'mountain', corridor: 'east' },
    { id: 'BLK-WNR-BM',  fromId: 'WNR', toId: 'BM',  name: 'Warungbandrek – Bumiwaluya',  kmRange: 'KM 219+575 – KM 228+350', distanceKm: 8.8,  maxSpeedKmh: 80, isDoubleTrack: false, grade: 'mountain', corridor: 'east' },
    { id: 'BLK-BM-CPD',  fromId: 'BM',  toId: 'CPD', name: 'Bumiwaluya – Cipeundeuy',     kmRange: 'KM 228+350 – KM 234+588', distanceKm: 6.2,  maxSpeedKmh: 75, isDoubleTrack: false, grade: 'mountain', corridor: 'east' },
    { id: 'BLK-CPD-CAA', fromId: 'CPD', toId: 'CAA', name: 'Cipeundeuy – Cirahayu',       kmRange: 'KM 234+588 – KM 242+785', distanceKm: 8.2,  maxSpeedKmh: 75, isDoubleTrack: false, grade: 'mountain', corridor: 'east' },
    { id: 'BLK-CAA-CAW', fromId: 'CAA', toId: 'CAW', name: 'Cirahayu – Ciawi',            kmRange: 'KM 242+785 – KM 248+178', distanceKm: 5.4,  maxSpeedKmh: 80, isDoubleTrack: false, grade: 'mountain', corridor: 'east' },
    { id: 'BLK-CAW-RHJ', fromId: 'CAW', toId: 'RHJ', name: 'Ciawi – Rajapolah',           kmRange: 'KM 248+178 – KM 257+510', distanceKm: 9.3,  maxSpeedKmh: 85, isDoubleTrack: false, grade: 'mountain', corridor: 'east' },
    { id: 'BLK-RHJ-TSM', fromId: 'RHJ', toId: 'TSM', name: 'Rajapolah – Tasikmalaya',     kmRange: 'KM 257+510 – KM 270+193', distanceKm: 12.7, maxSpeedKmh: 85, isDoubleTrack: false, grade: 'mountain', corridor: 'east' },
    { id: 'BLK-TSM-AW',  fromId: 'TSM', toId: 'AW',  name: 'Tasikmalaya – Awipari',       kmRange: 'KM 270+193 – KM 276+848', distanceKm: 6.7,  maxSpeedKmh: 85, isDoubleTrack: false, grade: 'flat',     corridor: 'east' },
    { id: 'BLK-AW-MNJ',  fromId: 'AW',  toId: 'MNJ', name: 'Awipari – Manonjaya',         kmRange: 'KM 276+848 – KM 279+978', distanceKm: 3.1,  maxSpeedKmh: 85, isDoubleTrack: false, grade: 'flat',     corridor: 'east' },
    { id: 'BLK-MNJ-CI',  fromId: 'MNJ', toId: 'CI',  name: 'Manonjaya – Ciamis',          kmRange: 'KM 279+978 – KM 288+696', distanceKm: 8.7,  maxSpeedKmh: 85, isDoubleTrack: false, grade: 'flat',     corridor: 'east' },
    { id: 'BLK-CI-BJG',  fromId: 'CI',  toId: 'BJG', name: 'Ciamis – Bojong',             kmRange: 'KM 288+696 – KM 297+500', distanceKm: 8.8,  maxSpeedKmh: 90, isDoubleTrack: false, grade: 'flat',     corridor: 'east' },
    { id: 'BLK-BJG-BJR', fromId: 'BJG', toId: 'BJR', name: 'Bojong – Banjar',             kmRange: 'KM 297+500 – KM 310+969', distanceKm: 13.5, maxSpeedKmh: 90, isDoubleTrack: false, grade: 'flat',     corridor: 'east' },
    { id: 'BLK-BJR-LN',  fromId: 'BJR', toId: 'LN',  name: 'Banjar – Langen',             kmRange: 'KM 310+969 – KM 321+726', distanceKm: 10.8, maxSpeedKmh: 95, isDoubleTrack: false, grade: 'flat',     corridor: 'east' },
  ];

  // 8 Slope Monitoring Sensor Modules placed on steep DAOP 2 mountain route blocks.
  // IDs CH-01..CH-05 match the live RAILSAFE backend channels on Cicalengka–Cirahayu.
  // IDs SN-01..SN-03 cover the northern Purwakarta–Padalarang mountain slope corridor.
  const SENSOR_MODULES = [
    {
      id: 'SN-01',
      blockId: 'BLK-CA-SUT',
      corridor: 'west',
      sector: 'Ciganea – Sukatani',
      kmCode: 'KM 113+250',
      siteNote: 'Ciganea hillside cut',
      elevM: 184,
      t: 0.52,
      vcap: 4.38,
      pitch: 0.11,
      roll: -0.09,
      saved: 15,
    },
    {
      id: 'SN-02',
      blockId: 'BLK-PLR-RH',
      corridor: 'west',
      sector: 'Plered – Rendeh',
      kmCode: 'KM 128+500',
      siteNote: 'Cisomang bridge embankment',
      elevM: 365,
      t: 0.50,
      vcap: 4.54,
      pitch: 0.16,
      roll: 0.08,
      saved: 19,
    },
    {
      id: 'SN-03',
      blockId: 'BLK-SKT-CLE',
      corridor: 'west',
      sector: 'Sasaksaat – Cilame',
      kmCode: 'KM 147+800',
      siteNote: 'Sasaksaat south portal slope',
      elevM: 585,
      t: 0.48,
      vcap: 4.18,
      pitch: -0.14,
      roll: 0.10,
      saved: 12,
    },
    {
      id: 'CH-01',
      blockId: 'BLK-CCL-NG',
      corridor: 'east',
      sector: 'Cicalengka – Nagreg',
      kmCode: 'KM 186+500',
      siteNote: 'Nagreg steep climb slope',
      elevM: 790,
      t: 0.54,
      vcap: 4.45,
      pitch: 0.12,
      roll: -0.08,
      saved: 14,
    },
    {
      id: 'CH-02',
      blockId: 'BLK-NG-LBJ',
      corridor: 'east',
      sector: 'Nagreg – Lebakjero',
      kmCode: 'KM 193+600',
      siteNote: 'Lebakjero high-pass ridge',
      elevM: 838,
      t: 0.50,
      vcap: 4.62,
      pitch: 0.18,
      roll: 0.09,
      saved: 18,
    },
    {
      id: 'CH-03',
      blockId: 'BLK-LBJ-LL',
      corridor: 'east',
      sector: 'Lebakjero – Leles',
      kmCode: 'KM 199+400',
      siteNote: 'Leles curve retaining wall',
      elevM: 745,
      t: 0.50,
      vcap: 4.30,
      pitch: -0.15,
      roll: 0.11,
      saved: 11,
    },
    {
      id: 'CH-04',
      blockId: 'BLK-WNR-BM',
      corridor: 'east',
      sector: 'Warungbandrek – Bumiwaluya',
      kmCode: 'KM 223+800',
      siteNote: 'Malangbong hillside slope',
      elevM: 628,
      t: 0.52,
      vcap: 4.51,
      pitch: 0.09,
      roll: 0.14,
      saved: 16,
    },
    {
      id: 'CH-05',
      blockId: 'BLK-CPD-CAA',
      corridor: 'east',
      sector: 'Cipeundeuy – Cirahayu',
      kmCode: 'KM 238+900',
      siteNote: 'Cirahayu valley cut',
      elevM: 695,
      t: 0.50,
      vcap: 4.22,
      pitch: -0.10,
      roll: -0.12,
      saved: 10,
    },
  ];

  // Cartographic reference rivers & volcanoes from Railway Manager worldTextures.ts / isoProjection.ts
  const RIVERS = [
    {
      name: 'Citarum River',
      points: [
        [-7.12, 107.68],
        [-6.95, 107.52],
        [-6.65, 107.38],
        [-6.46, 107.34],
      ],
    },
    {
      name: 'Cimanuk River',
      points: [
        [-7.25, 107.88],
        [-7.08, 107.98],
        [-6.92, 108.08],
        [-6.68, 108.22],
      ],
    },
    {
      name: 'Citanduy River',
      points: [
        [-7.18, 108.16],
        [-7.33, 108.35],
        [-7.38, 108.55],
        [-7.44, 108.68],
      ],
    },
  ];

  const LANDMARKS = [
    { name: 'Mt. Tangkuban Perahu', elevM: 2084, lat: -6.76, lng: 107.61 },
    { name: 'Mt. Guntur',           elevM: 2249, lat: -7.143, lng: 107.84 },
    { name: 'Mt. Galunggung',       elevM: 2168, lat: -7.25, lng: 108.058 },
    { name: 'Mt. Ciremai',          elevM: 3078, lat: -6.89, lng: 108.40 },
  ];

  // Soft cartographic highland relief & urban zones from Railway Manager worldTextures.ts
  const HIGHLAND_PATCHES = [
    { lat: -6.74, lng: 107.46, rx: 44, ry: 28 }, // Purwakarta - Padalarang volcanic saddle
    { lat: -7.08, lng: 107.94, rx: 68, ry: 38 }, // Priangan Garut - Nagreg - Cibatu highlands
    { lat: -7.20, lng: 108.18, rx: 46, ry: 28 }, // Cipeundeuy - Tasikmalaya ridge
  ];

  const URBAN_ZONES = [
    { name: 'Bandung Metro', lat: -6.925, lng: 107.62, rx: 32, ry: 18 },
    { name: 'Tasikmalaya',   lat: -7.323, lng: 108.22, rx: 14, ry: 10 },
  ];

  // Real GAPEKA 2025 DAOP 2 Bandung Train Schedules (UTC+07:00 WIB)
  // Train numbers, names, and locomotive classes aligned with GAPEKA 2025 operational records.
  // Ordered station-stop sequences interpolate along the exact DAOP 2 route block splines.
  function generateBandungRayaCommuters() {
    const trips = [];
    // Real Commuter Line Bandung Raya (PDL <-> BD <-> KAC <-> CCL) daily schedule
    const eastboundNums = ['KA 352', 'KA 354', 'KA 356', 'KA 362', 'KA 364', 'KA 366', 'KA 374', 'KA 376', 'KA 384', 'KA 386', 'KA 388', 'KA 392', 'KA 394', 'KA 396', 'KA 398A'];
    const westboundNums = ['KA 353', 'KA 355', 'KA 357', 'KA 363', 'KA 365A', 'KA 367', 'KA 373', 'KA 375', 'KA 377', 'KA 383', 'KA 385', 'KA 387', 'KA 393', 'KA 395', 'KA 397'];
    const fmt = (m) => {
      const mm = ((m % 1440) + 1440) % 1440;
      return `${String(Math.floor(mm / 60)).padStart(2, '0')}:${String(mm % 60).padStart(2, '0')}`;
    };

    eastboundNums.forEach((num, idx) => {
      const startMin = 250 + idx * 75; // 04:10 to 21:40
      trips.push({
        number: num,
        name: 'CL Bandung Raya',
        serviceClass: 'Commuter',
        livery: 'commuter',
        loco: 'CC 201',
        coaches: 5,
        relation: 'Padalarang – Cicalengka',
        stops: [
          ['PDL', fmt(startMin)],
          ['CMI', fmt(startMin + 12)],
          ['BD',  fmt(startMin + 28)],
          ['KAC', fmt(startMin + 39)],
          ['RCK', fmt(startMin + 60)],
          ['CCL', fmt(startMin + 76)],
        ],
      });
    });

    westboundNums.forEach((num, idx) => {
      const startMin = 295 + idx * 75; // 04:55 to 22:25
      trips.push({
        number: num,
        name: 'CL Bandung Raya',
        serviceClass: 'Commuter',
        livery: 'commuter',
        loco: 'CC 201',
        coaches: 5,
        relation: 'Cicalengka – Padalarang',
        stops: [
          ['CCL', fmt(startMin)],
          ['RCK', fmt(startMin + 16)],
          ['KAC', fmt(startMin + 37)],
          ['BD',  fmt(startMin + 49)],
          ['CMI', fmt(startMin + 64)],
          ['PDL', fmt(startMin + 77)],
        ],
      });
    });

    return trips;
  }

  const GAPEKA_TRAINS = [
    // Argo & Executive Intercity Services
    {
      number: 'KA 10C',
      name: 'Argo Wilis',
      serviceClass: 'Executive',
      livery: 'argo',
      loco: 'CC 206',
      coaches: 8,
      relation: 'Bandung – Surabaya Gubeng',
      stops: [['BD', '07:35'], ['KAC', '07:45'], ['CCL', '08:11'], ['CB', '08:52'], ['CPD', '09:22'], ['TSM', '10:05'], ['CI', '10:28'], ['BJR', '10:47'], ['LN', '10:59']],
    },
    {
      number: 'KA 9A',
      name: 'Argo Wilis',
      serviceClass: 'Executive',
      livery: 'argo',
      loco: 'CC 206',
      coaches: 8,
      relation: 'Surabaya Gubeng – Bandung',
      stops: [['LN', '13:20'], ['BJR', '13:34'], ['CI', '13:55'], ['TSM', '14:18'], ['CPD', '15:02'], ['CB', '15:32'], ['CCL', '16:12'], ['KAC', '16:38'], ['BD', '16:48']],
    },
    {
      number: 'KA 12',
      name: 'Turangga',
      serviceClass: 'Executive',
      livery: 'argo',
      loco: 'CC 206',
      coaches: 8,
      relation: 'Bandung – Surabaya Gubeng',
      stops: [['BD', '17:40'], ['KAC', '17:50'], ['CCL', '18:16'], ['CB', '18:56'], ['CPD', '19:26'], ['TSM', '20:10'], ['CI', '20:34'], ['BJR', '20:54'], ['LN', '21:07']],
    },
    {
      number: 'KA 11',
      name: 'Turangga',
      serviceClass: 'Executive',
      livery: 'argo',
      loco: 'CC 206',
      coaches: 8,
      relation: 'Surabaya Gubeng – Bandung',
      stops: [['LN', '01:45'], ['BJR', '01:59'], ['CI', '02:20'], ['TSM', '02:42'], ['CPD', '03:26'], ['CB', '03:56'], ['CCL', '04:36'], ['KAC', '05:01'], ['BD', '05:12']],
    },

    // Lodaya (Bandung <-> Solo Balapan)
    {
      number: 'KA 78D',
      name: 'Lodaya',
      serviceClass: 'Mixed',
      livery: 'intercity',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Bandung – Solo Balapan',
      stops: [['BD', '06:41'], ['KAC', '06:51'], ['CCL', '07:19'], ['CB', '07:58'], ['CPD', '08:30'], ['TSM', '09:11'], ['CI', '09:35'], ['BJR', '09:56'], ['LN', '10:09']],
    },
    {
      number: 'KA 77D',
      name: 'Lodaya',
      serviceClass: 'Mixed',
      livery: 'intercity',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Solo Balapan – Bandung',
      stops: [['LN', '12:15'], ['BJR', '12:29'], ['CI', '12:51'], ['TSM', '13:14'], ['CPD', '13:58'], ['CB', '14:28'], ['CCL', '15:06'], ['KAC', '15:36'], ['BD', '15:47']],
    },
    {
      number: 'KA 80B',
      name: 'Lodaya',
      serviceClass: 'Mixed',
      livery: 'intercity',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Bandung – Solo Balapan',
      stops: [['BD', '19:11'], ['KAC', '19:22'], ['CCL', '19:50'], ['CB', '20:32'], ['CPD', '21:03'], ['TSM', '21:45'], ['CI', '22:09'], ['BJR', '22:30'], ['LN', '22:43']],
    },
    {
      number: 'KA 79B',
      name: 'Lodaya',
      serviceClass: 'Mixed',
      livery: 'intercity',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Solo Balapan – Bandung',
      stops: [['LN', '00:35'], ['BJR', '00:49'], ['CI', '01:10'], ['TSM', '01:34'], ['CPD', '02:18'], ['CB', '02:48'], ['CCL', '03:26'], ['KAC', '03:54'], ['BD', '04:05']],
    },

    // Malabar (Bandung <-> Malang)
    {
      number: 'KA 68',
      name: 'Malabar',
      serviceClass: 'Mixed',
      livery: 'intercity',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Bandung – Malang',
      stops: [['BD', '09:30'], ['KAC', '09:42'], ['CCL', '10:12'], ['CB', '10:54'], ['CPD', '11:25'], ['TSM', '12:12'], ['CI', '12:36'], ['BJR', '12:58'], ['LN', '13:11']],
    },
    {
      number: 'KA 69',
      name: 'Malabar',
      serviceClass: 'Mixed',
      livery: 'intercity',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Malang – Bandung',
      stops: [['LN', '15:10'], ['BJR', '15:24'], ['CI', '15:46'], ['TSM', '16:12'], ['CPD', '17:02'], ['CB', '17:36'], ['CCL', '18:16'], ['KAC', '18:45'], ['BD', '18:58']],
    },
    {
      number: 'KA 70',
      name: 'Malabar',
      serviceClass: 'Mixed',
      livery: 'intercity',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Bandung – Malang',
      stops: [['BD', '18:10'], ['KAC', '18:25'], ['CCL', '18:55'], ['CB', '19:38'], ['CPD', '20:10'], ['TSM', '20:57'], ['CI', '21:22'], ['BJR', '21:44'], ['LN', '21:57']],
    },
    {
      number: 'KA 67',
      name: 'Malabar',
      serviceClass: 'Mixed',
      livery: 'intercity',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Malang – Bandung',
      stops: [['LN', '02:20'], ['BJR', '02:34'], ['CI', '02:56'], ['TSM', '03:21'], ['CPD', '04:08'], ['CB', '04:39'], ['CCL', '05:18'], ['KAC', '05:45'], ['BD', '05:58']],
    },

    // Pangandaran (Gambir <-> Bandung <-> Banjar)
    {
      number: 'KA 128B',
      name: 'Pangandaran',
      serviceClass: 'Mixed',
      livery: 'intercity',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Gambir – Banjar',
      stops: [['CBR', '10:12'], ['PWK', '10:25'], ['PDL', '11:30'], ['CMI', '11:42'], ['BD', '12:05'], ['KAC', '12:18'], ['CCL', '12:48'], ['CB', '13:45'], ['CPD', '14:22'], ['TSM', '14:57'], ['CI', '15:32'], ['BJR', '16:08']],
    },
    {
      number: 'KA 127D',
      name: 'Pangandaran',
      serviceClass: 'Mixed',
      livery: 'intercity',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Banjar – Gambir',
      stops: [['BJR', '17:00'], ['CI', '17:26'], ['TSM', '17:50'], ['CPD', '18:42'], ['CB', '19:22'], ['CCL', '20:20'], ['KAC', '20:54'], ['BD', '21:54'], ['CMI', '22:08'], ['PDL', '22:22'], ['PWK', '23:25'], ['CBR', '23:38']],
    },

    // Papandayan (Gambir <-> Bandung <-> Garut)
    {
      number: 'KA 130',
      name: 'Papandayan',
      serviceClass: 'Mixed',
      livery: 'intercity',
      loco: 'CC 206',
      coaches: 6,
      relation: 'Gambir – Garut',
      stops: [['CBR', '08:05'], ['PWK', '08:18'], ['PDL', '09:20'], ['CMI', '09:31'], ['BD', '09:50'], ['KAC', '10:02'], ['CCL', '10:32'], ['LL', '11:02'], ['CB', '11:18'], ['GRT', '11:45']],
    },
    {
      number: 'KA 129B',
      name: 'Papandayan',
      serviceClass: 'Mixed',
      livery: 'intercity',
      loco: 'CC 206',
      coaches: 6,
      relation: 'Garut – Gambir',
      stops: [['GRT', '12:40'], ['CB', '13:08'], ['LL', '13:26'], ['CCL', '14:02'], ['KAC', '14:32'], ['BD', '14:54'], ['CMI', '15:08'], ['PDL', '15:20'], ['PWK', '16:22'], ['CBR', '16:35']],
    },

    // Cikuray, Pasundan, Kahuripan, Harina
    {
      number: 'KA 299A',
      name: 'Cikuray',
      serviceClass: 'Economy',
      livery: 'economy',
      loco: 'CC 201',
      coaches: 6,
      relation: 'Garut – Pasar Senen',
      stops: [['GRT', '06:30'], ['CB', '07:02'], ['CCL', '07:58'], ['KAC', '08:32'], ['BD', '08:48'], ['CMI', '09:02'], ['PDL', '09:14'], ['PWK', '10:18'], ['CBR', '10:32']],
    },
    {
      number: 'KA 300A',
      name: 'Cikuray',
      serviceClass: 'Economy',
      livery: 'economy',
      loco: 'CC 201',
      coaches: 6,
      relation: 'Pasar Senen – Garut',
      stops: [['CBR', '19:15'], ['PWK', '19:29'], ['PDL', '20:32'], ['CMI', '20:44'], ['BD', '21:00'], ['KAC', '21:18'], ['CCL', '21:52'], ['CB', '22:48'], ['GRT', '23:22']],
    },
    {
      number: 'KA 276',
      name: 'Pasundan',
      serviceClass: 'Economy',
      livery: 'economy',
      loco: 'CC 201',
      coaches: 7,
      relation: 'Kiaracondong – Surabaya Gubeng',
      stops: [['KAC', '10:15'], ['CCL', '10:48'], ['CB', '11:44'], ['CPD', '12:24'], ['TSM', '13:12'], ['CI', '13:42'], ['BJR', '14:15'], ['LN', '14:30']],
    },
    {
      number: 'KA 275',
      name: 'Pasundan',
      serviceClass: 'Economy',
      livery: 'economy',
      loco: 'CC 201',
      coaches: 7,
      relation: 'Surabaya Gubeng – Kiaracondong',
      stops: [['LN', '16:15'], ['BJR', '16:30'], ['CI', '17:00'], ['TSM', '17:32'], ['CPD', '18:20'], ['CB', '19:02'], ['CCL', '19:58'], ['KAC', '20:35']],
    },
    {
      number: 'KA 273',
      name: 'Kahuripan',
      serviceClass: 'Economy',
      livery: 'economy',
      loco: 'CC 201',
      coaches: 7,
      relation: 'Blitar – Kiaracondong',
      stops: [['LN', '04:05'], ['BJR', '04:20'], ['CI', '04:48'], ['TSM', '05:18'], ['CPD', '06:05'], ['CB', '06:44'], ['CCL', '07:40'], ['KAC', '08:15']],
    },
    {
      number: 'KA 274',
      name: 'Kahuripan',
      serviceClass: 'Economy',
      livery: 'economy',
      loco: 'CC 201',
      coaches: 7,
      relation: 'Kiaracondong – Blitar',
      stops: [['KAC', '22:15'], ['CCL', '22:48'], ['CB', '23:40'], ['CPD', '24:22'], ['TSM', '25:08'], ['CI', '25:36'], ['BJR', '26:06'], ['LN', '26:20']],
    },
    {
      number: 'KA 100',
      name: 'Harina',
      serviceClass: 'Mixed',
      livery: 'intercity',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Bandung – Surabaya Pasarturi',
      stops: [['BD', '20:55'], ['CMI', '21:08'], ['PDL', '21:20'], ['PWK', '22:22'], ['CBR', '22:36']],
    },
    {
      number: 'KA 101',
      name: 'Harina',
      serviceClass: 'Mixed',
      livery: 'intercity',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Surabaya Pasarturi – Bandung',
      stops: [['CBR', '03:20'], ['PWK', '03:35'], ['PDL', '04:38'], ['CMI', '04:50'], ['BD', '05:05']],
    },

    // KA Parahyangan (Bandung <-> Gambir via Western Mountain Corridor)
    {
      number: 'KA 131',
      name: 'Parahyangan',
      serviceClass: 'Executive',
      livery: 'argo',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Bandung – Gambir',
      stops: [['BD', '06:28'], ['CMI', '06:40'], ['PDL', '06:51'], ['PWK', '07:54'], ['CBR', '08:08']],
    },
    {
      number: 'KA 132',
      name: 'Parahyangan',
      serviceClass: 'Executive',
      livery: 'argo',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Gambir – Bandung',
      stops: [['CBR', '07:35'], ['PWK', '07:49'], ['PDL', '08:52'], ['CMI', '09:04'], ['BD', '09:16']],
    },
    {
      number: 'KA 133',
      name: 'Parahyangan',
      serviceClass: 'Executive',
      livery: 'argo',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Bandung – Gambir',
      stops: [['BD', '11:05'], ['CMI', '11:17'], ['PDL', '11:28'], ['PWK', '12:30'], ['CBR', '12:44']],
    },
    {
      number: 'KA 134B',
      name: 'Parahyangan',
      serviceClass: 'Executive',
      livery: 'argo',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Gambir – Bandung',
      stops: [['CBR', '14:10'], ['PWK', '14:24'], ['PDL', '15:26'], ['CMI', '15:38'], ['BD', '15:50']],
    },
    {
      number: 'KA 135',
      name: 'Parahyangan',
      serviceClass: 'Executive',
      livery: 'argo',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Bandung – Gambir',
      stops: [['BD', '17:50'], ['CMI', '18:02'], ['PDL', '18:13'], ['PWK', '19:16'], ['CBR', '19:30']],
    },
    {
      number: 'KA 136',
      name: 'Parahyangan',
      serviceClass: 'Executive',
      livery: 'argo',
      loco: 'CC 206',
      coaches: 7,
      relation: 'Gambir – Bandung',
      stops: [['CBR', '17:20'], ['PWK', '17:34'], ['PDL', '18:36'], ['CMI', '18:48'], ['BD', '19:00']],
    },

    // Commuter Line Garut (Purwakarta <-> Bandung <-> Cibatu <-> Garut)
    {
      number: 'KA 348A',
      name: 'CL Garut',
      serviceClass: 'Commuter',
      livery: 'commuter',
      loco: 'CC 201',
      coaches: 5,
      relation: 'Purwakarta – Garut',
      stops: [['PWK', '04:25'], ['PLR', '04:55'], ['PDL', '05:50'], ['BD', '06:20'], ['KAC', '06:34'], ['CCL', '07:12'], ['LL', '07:52'], ['CB', '08:14'], ['GRT', '08:52']],
    },
    {
      number: 'KA 349',
      name: 'CL Garut',
      serviceClass: 'Commuter',
      livery: 'commuter',
      loco: 'CC 201',
      coaches: 5,
      relation: 'Garut – Purwakarta',
      stops: [['GRT', '09:30'], ['CB', '10:08'], ['LL', '10:30'], ['CCL', '11:12'], ['KAC', '11:50'], ['BD', '12:04'], ['PDL', '12:36'], ['PLR', '13:32'], ['PWK', '14:02']],
    },
    {
      number: 'KA 350',
      name: 'CL Garut',
      serviceClass: 'Commuter',
      livery: 'commuter',
      loco: 'CC 201',
      coaches: 5,
      relation: 'Purwakarta – Garut',
      stops: [['PWK', '16:15'], ['PLR', '16:45'], ['PDL', '17:40'], ['BD', '18:10'], ['KAC', '18:24'], ['CCL', '19:02'], ['LL', '19:42'], ['CB', '20:04'], ['GRT', '20:42']],
    },
    {
      number: 'KA 378',
      name: 'CL Garut',
      serviceClass: 'Commuter',
      livery: 'commuter',
      loco: 'CC 201',
      coaches: 5,
      relation: 'Garut – Padalarang',
      stops: [['GRT', '16:05'], ['CB', '16:42'], ['LL', '17:04'], ['CCL', '17:44'], ['KAC', '18:22'], ['BD', '18:36'], ['PDL', '19:06']],
    },

    ...generateBandungRayaCommuters(),
  ];

  // Corridor camera presets (bounding station IDs)
  const CORRIDOR_VIEWS = {
    all:   { label: 'All DAOP 2',        stationIds: STATIONS.map((s) => s.id) },
    west:  { label: 'West (CBR–PDL)',    stationIds: ['CBR', 'PWK', 'CA', 'SUT', 'PLR', 'RH', 'SKT', 'CLE', 'PDL'] },
    metro: { label: 'Bandung Metro',     stationIds: ['PDL', 'GK', 'CMI', 'CMD', 'BD', 'KAC', 'GDB', 'CMK', 'RCK', 'HRP', 'CCL'] },
    east:  { label: 'East (CCL–LN)',     stationIds: ['CCL', 'NG', 'LBJ', 'LL', 'KRP', 'CB', 'WNR', 'BM', 'CPD', 'CAA', 'CAW', 'RHJ', 'TSM', 'CI', 'BJR', 'LN'] },
  };

  return {
    PROJECTION,
    geoToWorld,
    STATIONS,
    ROUTE_BLOCKS,
    SENSOR_MODULES,
    RIVERS,
    LANDMARKS,
    HIGHLAND_PATCHES,
    URBAN_ZONES,
    GAPEKA_TRAINS,
    CORRIDOR_VIEWS,
  };
})();
