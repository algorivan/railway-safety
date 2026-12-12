/**
 * RAILSAFE-EH — DAOP 2 Bandung Slope Monitoring & Live GAPEKA 2025 Console
 *
 * - Light cartographic UI/UX following Railway Manager (Sepur Simulator) design.md
 * - Interactive DAOP 2 Bandung isometric canvas map (38 stations, 37 route blocks,
 *   KM+ chainage codes, 8 mountain slope sensors, and live GAPEKA 2025 trains)
 * - Navbar-driven expand/collapse workspace drawers without leaving the main screen
 * - Auto-connects to RAILSAFE backend (/api/state, /api/stream, /api/telemetry)
 */
(() => {
  'use strict';

  const DATA = window.RAILSAFE_DAOP2;
  const ENERGY = window.RAILSAFE_ENERGY;
  if (!DATA || !ENERGY) return;

  const THRESHOLD_CAUTION = 2.0;
  const THRESHOLD_ALARM = 5.0;
  const MAX_HISTORY = 45;
  const MAX_LOGS = 100;

  const STATUS_DISPLAY = {
    NORMAL: 'NORMAL',
    WASPADA: 'CAUTION',
    BAHAYA: 'ALARM',
  };

  const STATUS_COLORS = {
    NORMAL: '#2ea44f',
    WASPADA: '#ec7d00',
    BAHAYA: '#c81e2b',
  };

  const LIVERY_COLORS = {
    argo:      { loco: '#005a9c', stripe: '#ec7d00', coach: '#1d4ed8', badgeBg: '#005a9c', badgeText: '#ffffff' },
    intercity: { loco: '#004376', stripe: '#f59e0b', coach: '#2563eb', badgeBg: '#1b2a41', badgeText: '#ffffff' },
    economy:   { loco: '#15803d', stripe: '#ec7d00', coach: '#2ea44f', badgeBg: '#166534', badgeText: '#ffffff' },
    commuter:  { loco: '#d97706', stripe: '#005a9c', coach: '#ec7d00', badgeBg: '#b45309', badgeText: '#ffffff' },
  };

  const DRAWER_META = {
    inspector: { code: '01', title: 'Channel Inspector' },
    pipeline:  { code: '02', title: 'MCU Pipeline' },
    simulator: { code: '03', title: 'Energy & Sensor Simulator' },
    gapeka:    { code: '04', title: 'GAPEKA 2025 Traffic' },
    log:       { code: '05', title: 'Event Log' },
    standards: { code: '06', title: 'Thresholds & Standards' },
  };

  // -------------------- STATION, SPLINE & GRAPH GEOMETRY --------------------
  const stationById = new Map();
  const stationWorld = new Map();
  DATA.STATIONS.forEach((st) => {
    stationById.set(st.id, st);
    const p = DATA.geoToWorld(st.lat, st.lng);
    stationWorld.set(st.id, { x: p.x, y: p.y - (st.elevM || 0) * 0.0045 });
  });

  function sampleCatmullRom(controls, subdivisions = 12) {
    if (controls.length <= 2) return controls;
    const out = [];
    for (let i = 0; i < controls.length - 1; i++) {
      const p0 = controls[Math.max(0, i - 1)];
      const p1 = controls[i];
      const p2 = controls[i + 1];
      const p3 = controls[Math.min(controls.length - 1, i + 2)];
      for (let s = 0; s < subdivisions; s++) {
        const t = s / subdivisions;
        const t2 = t * t;
        const t3 = t2 * t;
        const x =
          0.5 *
          (2 * p1.x +
            (-p0.x + p2.x) * t +
            (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
            (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
        const y =
          0.5 *
          (2 * p1.y +
            (-p0.y + p2.y) * t +
            (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
            (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
        out.push({ x, y });
      }
    }
    out.push(controls[controls.length - 1]);
    return out;
  }

  const blockById = new Map();
  const adj = new Map();
  const blockGeometries = DATA.ROUTE_BLOCKS.map((blk) => {
    blockById.set(blk.id, blk);
    if (!adj.has(blk.fromId)) adj.set(blk.fromId, []);
    if (!adj.has(blk.toId)) adj.set(blk.toId, []);
    adj.get(blk.fromId).push({ next: blk.toId, blockId: blk.id, reversed: false });
    adj.get(blk.toId).push({ next: blk.fromId, blockId: blk.id, reversed: true });

    const a = stationWorld.get(blk.fromId);
    const b = stationWorld.get(blk.toId);
    const wp = (blk.waypoints || []).map(([lat, lng]) => DATA.geoToWorld(lat, lng));
    const controls = [a, ...wp, b].filter(Boolean);
    const points = sampleCatmullRom(controls, 12);
    const cumLen = [0];
    let totalLen = 0;
    for (let i = 1; i < points.length; i++) {
      totalLen += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
      cumLen.push(totalLen);
    }
    return { block: blk, points, cumLen, totalLen: Math.max(0.001, totalLen) };
  });

  const blockGeomById = new Map(blockGeometries.map((g) => [g.block.id, g]));

  function samplePolylineAtDist(geom, dist, reversed = false) {
    const clamped = Math.max(0, Math.min(geom.totalLen, dist));
    const target = reversed ? geom.totalLen - clamped : clamped;
    const { points, cumLen } = geom;
    for (let i = 0; i < points.length - 1; i++) {
      if (target <= cumLen[i + 1] || i === points.length - 2) {
        const span = Math.max(0.0001, cumLen[i + 1] - cumLen[i]);
        const f = (target - cumLen[i]) / span;
        const pA = points[i];
        const pB = points[i + 1];
        const dx = reversed ? pA.x - pB.x : pB.x - pA.x;
        const dy = reversed ? pA.y - pB.y : pB.y - pA.y;
        return {
          x: pA.x + (pB.x - pA.x) * f,
          y: pA.y + (pB.y - pA.y) * f,
          angle: Math.atan2(dy, dx),
        };
      }
    }
    return { x: points[0].x, y: points[0].y, angle: 0 };
  }

  function sampleBlockPoint(geom, tNorm) {
    return samplePolylineAtDist(geom, tNorm * geom.totalLen, false);
  }

  // BFS shortest path between any two DAOP 2 stations to stitch GAPEKA train splines
  function findBlockPath(fromId, toId) {
    if (fromId === toId) return [];
    const queue = [[fromId, []]];
    const visited = new Set([fromId]);
    while (queue.length > 0) {
      const [curr, path] = queue.shift();
      for (const edge of adj.get(curr) || []) {
        if (visited.has(edge.next)) continue;
        const nextPath = [...path, { blockId: edge.blockId, reversed: edge.reversed }];
        if (edge.next === toId) return nextPath;
        visited.add(edge.next);
        queue.push([edge.next, nextPath]);
      }
    }
    return [];
  }

  function parseGapekaMin(hhmm) {
    const [h, m] = hhmm.split(':').map(Number);
    return h * 60 + m;
  }

  // Pre-compile GAPEKA 2025 train legs into stitched multi-block arcs
  const compiledGapekaTrains = (DATA.GAPEKA_TRAINS || []).map((train) => {
    const legs = [];
    for (let i = 0; i < train.stops.length - 1; i++) {
      const [fromSt, depStr] = train.stops[i];
      const [toSt, arrStr] = train.stops[i + 1];
      const t0 = parseGapekaMin(depStr);
      const t1 = parseGapekaMin(arrStr);
      const blocks = findBlockPath(fromSt, toSt);
      let acc = 0;
      const items = blocks.map(({ blockId, reversed }) => {
        const geom = blockGeomById.get(blockId);
        const startArc = acc;
        acc += geom.totalLen;
        return { blockId, geom, reversed, isDoubleTrack: geom.block.isDoubleTrack, startArc, endArc: acc };
      });
      if (items.length > 0 && t1 > t0) {
        legs.push({ fromSt, toSt, depStr, arrStr, t0, t1, items, totalLen: Math.max(0.001, acc) });
      }
    }
    const startMin = legs.length ? legs[0].t0 : 0;
    const endMin = legs.length ? legs[legs.length - 1].t1 : 0;
    return { ...train, legs, startMin, endMin };
  });

  function sampleTrainLeg(leg, dist) {
    const clamped = Math.max(0, Math.min(leg.totalLen, dist));
    for (let i = 0; i < leg.items.length; i++) {
      const it = leg.items[i];
      if (clamped <= it.endArc || i === leg.items.length - 1) {
        const pt = samplePolylineAtDist(it.geom, clamped - it.startArc, it.reversed);
        return { ...pt, blockId: it.blockId, isDoubleTrack: it.isDoubleTrack };
      }
    }
    const first = leg.items[0];
    return { ...samplePolylineAtDist(first.geom, 0, first.reversed), blockId: first.blockId, isDoubleTrack: first.isDoubleTrack };
  }

  const sensorWorld = new Map();
  DATA.SENSOR_MODULES.forEach((mod) => {
    const geom = blockGeomById.get(mod.blockId);
    if (geom) sensorWorld.set(mod.id, sampleBlockPoint(geom, mod.t ?? 0.5));
  });

  // -------------------- TIME & MATH HELPERS (ISO 8601 / SI) --------------------
  function getJakartaNowParts(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const get = (t) => parts.find((p) => p.type === t)?.value || '00';
    return {
      year: get('year'),
      month: get('month'),
      day: get('day'),
      hour: Number(get('hour')),
      minute: Number(get('minute')),
      second: Number(get('second')),
    };
  }

  function formatIsoClock(date = new Date()) {
    const p = getJakartaNowParts(date);
    const pad = (n) => String(n).padStart(2, '0');
    return `${p.year}-${p.month}-${p.day} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)} UTC+07:00`;
  }

  function formatIsoTimeOnly(date = new Date()) {
    const p = getJakartaNowParts(date);
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
  }

  function formatMinutesHHMM(totalMin) {
    const wrapped = ((Math.floor(totalMin) % 1440) + 1440) % 1440;
    return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
  }

  function calcDelta(pitch, roll) {
    return ENERGY.evaluateSlopeVector(pitch, roll, 0).deltaDeg;
  }

  function evalStatus(delta) {
    if (delta >= THRESHOLD_ALARM) return 'BAHAYA';
    if (delta >= THRESHOLD_CAUTION) return 'WASPADA';
    return 'NORMAL';
  }

  // Paper Section 4.4.4 usable supercapacitor window: 5.5 V down to 3.5 V -> E = 0.5*C*(V^2 - 3.5^2)
  function vcapToPercent(vcap) {
    const v = Math.max(3.5, Math.min(5.5, Number(vcap) || 3.5));
    return Math.max(0, Math.min(100, Math.round(((v * v - 12.25) / (30.25 - 12.25)) * 100)));
  }

  // -------------------- APPLICATION STATE --------------------
  function createDefaultNode(meta) {
    const delta = calcDelta(meta.pitch, meta.roll);
    return {
      id: meta.id,
      blockId: meta.blockId,
      corridor: meta.corridor,
      loc: meta.sector,
      kmCode: meta.kmCode,
      siteNote: meta.siteNote,
      elevM: meta.elevM,
      pitch: meta.pitch,
      roll: meta.roll,
      delta,
      vcap: meta.vcap,
      harvestMw: 14.2,
      status: evalStatus(delta),
      lastTxPitch: meta.pitch,
      lastTxRoll: meta.roll,
      lastTxStatus: evalStatus(delta),
      lastTxTime: formatIsoTimeOnly(),
      txCount: 1,
      savedCount: meta.saved ?? 12,
      mcuMode: 'SLEEP',
      txActive: false,
      history: Array.from({ length: 18 }, () => ({
        delta: Number(Math.max(0, delta + (Math.random() * 0.08 - 0.04)).toFixed(2)),
        vcap: Number(meta.vcap.toFixed(2)),
        tx: false,
      })),
    };
  }

  const nowJkt = getJakartaNowParts();
  const state = {
    backendOnline: false,
    soundEnabled: true,
    acknowledgedDanger: false,
    activeDangerIds: new Set(),
    activeDrawer: null,
    activeCorridor: 'all',
    showKmLabels: true,
    showTrains: true,
    gapekaTempo: 1, // 1 = real-time WIB, 15 = accelerated 15x motion
    gapekaSimMinutes: nowJkt.hour * 60 + nowJkt.minute + nowJkt.second / 60,
    gapekaUsingLiveClock: true,
    lastFrameMs: performance.now(),
    selectedNodeId: 'CH-01',
    selectedBlockId: 'BLK-CCL-NG',
    selectedTrainNumber: null,
    deadband: 0.75,
    simTargetPitch: 0.12,
    simTargetRoll: -0.08,
    simVibNoiseG: 0.01,
    activeUseCaseId: 'paper_nagreg',
    energyCfg: { ...ENERGY.DEFAULT_CONFIG },
    energyResult: null,
    harvestedTrainKeys: new Set(),
    nodes: Object.fromEntries(DATA.SENSOR_MODULES.map((m) => [m.id, createDefaultNode(m)])),
    logs: [],
  };

  let activeTrainSnapshots = [];

  // -------------------- DOM REFERENCES --------------------
  const el = {
    connBadge: document.getElementById('connBadge'),
    connText: document.getElementById('connText'),
    liveClock: document.getElementById('liveClock'),
    topActiveTrains: document.getElementById('topActiveTrains'),
    btnTopTrains: document.getElementById('btnTopTrains'),
    btnSound: document.getElementById('btnSound'),
    soundState: document.getElementById('soundState'),
    btnExportCsv: document.getElementById('btnExportCsv'),
    btnInfoStandards: document.getElementById('btnInfoStandards'),

    navPills: [...document.querySelectorAll('.nav-pill[data-drawer]')],
    channelSelect: document.getElementById('channelSelect'),
    gapekaCountBadge: document.getElementById('gapekaCountBadge'),
    logCountBadge: document.getElementById('logCountBadge'),

    drawerHost: document.getElementById('drawerHost'),
    drawerCode: document.getElementById('drawerCode'),
    drawerTitle: document.getElementById('drawerTitle'),
    btnCollapseDrawer: document.getElementById('btnCollapseDrawer'),
    drawerPanels: {
      inspector: document.getElementById('panel-inspector'),
      pipeline: document.getElementById('panel-pipeline'),
      simulator: document.getElementById('panel-simulator'),
      gapeka: document.getElementById('panel-gapeka'),
      log: document.getElementById('panel-log'),
      standards: document.getElementById('panel-standards'),
    },

    alertBanner: document.getElementById('alertBanner'),
    globalStatusBadge: document.getElementById('globalStatusBadge'),
    globalStatusDesc: document.getElementById('globalStatusDesc'),
    btnAck: document.getElementById('btnAck'),
    ackState: document.getElementById('ackState'),

    mapViewport: document.getElementById('mapViewport'),
    mapCanvas: document.getElementById('daopMapCanvas'),
    mapHoverHud: document.getElementById('mapHoverHud'),
    hudTitle: document.getElementById('hudTitle'),
    hudTag: document.getElementById('hudTag'),
    hudBody: document.getElementById('hudBody'),
    mapTrainChip: document.getElementById('mapTrainChip'),
    corridorBtns: [...document.querySelectorAll('[data-corridor]')],
    btnToggleKm: document.getElementById('btnToggleKm'),
    btnToggleTrains: document.getElementById('btnToggleTrains'),
    btnToggleTempo: document.getElementById('btnToggleTempo'),
    btnZoomIn: document.getElementById('btnZoomIn'),
    btnZoomOut: document.getElementById('btnZoomOut'),
    btnZoomFit: document.getElementById('btnZoomFit'),

    blkName: document.getElementById('blkName'),
    blkId: document.getElementById('blkId'),
    blkKm: document.getElementById('blkKm'),
    blkTrack: document.getElementById('blkTrack'),
    blkSpeed: document.getElementById('blkSpeed'),
    blkDist: document.getElementById('blkDist'),

    activeNodeHeading: document.getElementById('activeNodeHeading'),
    railKmBadge: document.getElementById('railKmBadge'),
    railElevBadge: document.getElementById('railElevBadge'),
    railStatusBadge: document.getElementById('railStatusBadge'),
    railNodeSector: document.getElementById('railNodeSector'),
    railDelta: document.getElementById('railDelta'),
    railPitch: document.getElementById('railPitch'),
    railRoll: document.getElementById('railRoll'),
    railVcap: document.getElementById('railVcap'),
    railMcu: document.getElementById('railMcu'),
    railSavedRate: document.getElementById('railSavedRate'),
    sensorList: document.getElementById('sensorList'),
    btnQuickInspect: document.getElementById('btnQuickInspect'),
    btnQuickSimulate: document.getElementById('btnQuickSimulate'),

    selectedNodeTitle: document.getElementById('selectedNodeTitle'),
    selectedNodeKm: document.getElementById('selectedNodeKm'),
    selectedNodeElev: document.getElementById('selectedNodeElev'),
    nodeStatusPill: document.getElementById('nodeStatusPill'),
    detailDelta: document.getElementById('detailDelta'),
    slopeAssembly: document.getElementById('slopeAssembly'),
    detailPitch: document.getElementById('detailPitch'),
    detailRoll: document.getElementById('detailRoll'),
    detailVcap: document.getElementById('detailVcap'),
    detailLastTx: document.getElementById('detailLastTx'),
    tiltChart: document.getElementById('tiltChart'),
    vcapChart: document.getElementById('vcapChart'),

    kpiTotalCycles: document.getElementById('kpiTotalCycles'),
    kpiTxSent: document.getElementById('kpiTxSent'),
    kpiTxSaved: document.getElementById('kpiTxSaved'),
    kpiPowerSavedPct: document.getElementById('kpiPowerSavedPct'),
    txPulseBadge: document.getElementById('txPulseBadge'),
    txPulseText: document.getElementById('txPulseText'),
    valHarvestPower: document.getElementById('valHarvestPower'),
    subHarvester: document.getElementById('subHarvester'),
    valVcap: document.getElementById('valVcap'),
    capBarFill: document.getElementById('capBarFill'),
    subSupercap: document.getElementById('subSupercap'),
    valMcuMode: document.getElementById('valMcuMode'),
    subMcu: document.getElementById('subMcu'),
    valDeltaTilt: document.getElementById('valDeltaTilt'),
    subAccel: document.getElementById('subAccel'),
    valTxState: document.getElementById('valTxState'),
    subTx: document.getElementById('subTx'),
    pipeMcu: document.getElementById('pipeMcu'),
    pipeAccel: document.getElementById('pipeAccel'),
    pipeTx: document.getElementById('pipeTx'),

    simVerdictNavPill: document.getElementById('simVerdictNavPill'),
    simUseCaseBtns: document.getElementById('simUseCaseBtns'),
    btnSyncNodeCorridor: document.getElementById('btnSyncNodeCorridor'),
    simCorridorMeta: document.getElementById('simCorridorMeta'),
    simCorridorSelect: document.getElementById('simCorridorSelect'),
    simTrainsSlider: document.getElementById('simTrainsSlider'),
    simTrainsVal: document.getElementById('simTrainsVal'),
    simHarvesterTier: document.getElementById('simHarvesterTier'),
    simHarvPowerSlider: document.getElementById('simHarvPowerSlider'),
    simHarvPowerVal: document.getElementById('simHarvPowerVal'),
    simVibDurSlider: document.getElementById('simVibDurSlider'),
    simVibDurVal: document.getElementById('simVibDurVal'),
    simEtaSlider: document.getElementById('simEtaSlider'),
    simEtaVal: document.getElementById('simEtaVal'),
    simCapSlider: document.getElementById('simCapSlider'),
    simCapVal: document.getElementById('simCapVal'),
    simLeakSlider: document.getElementById('simLeakSlider'),
    simLeakVal: document.getElementById('simLeakVal'),

    simStageRatio: document.getElementById('simStageRatio'),
    simScenarioBtns: [...document.querySelectorAll('#simScenarioBtns .seg-btn')],
    simRadioBtns: [...document.querySelectorAll('#simRadioBtns .seg-btn')],
    simReadIntSlider: document.getElementById('simReadIntSlider'),
    simReadIntVal: document.getElementById('simReadIntVal'),
    simTxIntSlider: document.getElementById('simTxIntSlider'),
    simTxIntVal: document.getElementById('simTxIntVal'),
    simEventTxSlider: document.getElementById('simEventTxSlider'),
    simEventTxVal: document.getElementById('simEventTxVal'),
    simDeadbandSlider: document.getElementById('simDeadbandSlider'),
    simDeadbandVal: document.getElementById('simDeadbandVal'),
    simFilterBadge: document.getElementById('simFilterBadge'),
    simConfirmBadge: document.getElementById('simConfirmBadge'),
    simPitchSlider: document.getElementById('simPitchSlider'),
    simPitchVal: document.getElementById('simPitchVal'),
    simRollSlider: document.getElementById('simRollSlider'),
    simRollVal: document.getElementById('simRollVal'),
    simNoiseSlider: document.getElementById('simNoiseSlider'),
    simNoiseVal: document.getElementById('simNoiseVal'),
    simAutoTick: document.getElementById('simAutoTick'),
    btnResetBaseline: document.getElementById('btnResetBaseline'),

    simVerdictBadge: document.getElementById('simVerdictBadge'),
    simKpiCoverage: document.getElementById('simKpiCoverage'),
    simKpiHarvest: document.getElementById('simKpiHarvest'),
    simKpiDemand: document.getElementById('simKpiDemand'),
    simKpiAutonomy: document.getElementById('simKpiAutonomy'),
    simKpiMinCap: document.getElementById('simKpiMinCap'),
    simKpiUsableCap: document.getElementById('simKpiUsableCap'),
    simSplitRead: document.getElementById('simSplitRead'),
    simSplitTx: document.getElementById('simSplitTx'),
    simSplitSleep: document.getElementById('simSplitSleep'),
    barRead: document.getElementById('barRead'),
    barTx: document.getElementById('barTx'),
    barSleep: document.getElementById('barSleep'),
    simTraceSummary: document.getElementById('simTraceSummary'),
    energyBalanceChart: document.getElementById('energyBalanceChart'),
    simMatrixBody: document.getElementById('simMatrixBody'),

    gapekaClockBadge: document.getElementById('gapekaClockBadge'),
    gapekaModeBadge: document.getElementById('gapekaModeBadge'),
    btnGapekaSpeed: document.getElementById('btnGapekaSpeed'),
    btnGapekaPeak: document.getElementById('btnGapekaPeak'),
    btnGapekaSync: document.getElementById('btnGapekaSync'),
    gapekaTableBody: document.getElementById('gapekaTableBody'),

    btnClearLogs: document.getElementById('btnClearLogs'),
    logTableBody: document.getElementById('logTableBody'),
  };

  // -------------------- EXTEND / COLLAPSE DRAWER --------------------
  function setDrawer(drawerKey) {
    const next = state.activeDrawer === drawerKey ? null : drawerKey;
    state.activeDrawer = next;

    el.navPills.forEach((btn) => {
      btn.setAttribute('aria-expanded', String(btn.dataset.drawer === next));
    });

    Object.entries(el.drawerPanels).forEach(([key, panel]) => {
      panel.hidden = key !== next;
    });

    if (next && DRAWER_META[next]) {
      el.drawerCode.textContent = DRAWER_META[next].code;
      el.drawerTitle.textContent = DRAWER_META[next].title;
      el.drawerHost.dataset.open = 'true';
      if (next === 'inspector') requestAnimationFrame(() => renderCharts());
      if (next === 'gapeka') renderGapekaTable();
      if (next === 'simulator') requestAnimationFrame(() => renderEnergyChart());
    } else {
      el.drawerHost.dataset.open = 'false';
    }
  }

  el.navPills.forEach((btn) => btn.addEventListener('click', () => setDrawer(btn.dataset.drawer)));
  el.btnCollapseDrawer.addEventListener('click', () => setDrawer(null));
  el.btnTopTrains.addEventListener('click', () => setDrawer('gapeka'));
  el.btnInfoStandards.addEventListener('click', () => setDrawer('standards'));
  document.querySelectorAll('[data-open-standards]').forEach((btn) => {
    btn.addEventListener('click', () => setDrawer('standards'));
  });
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && state.activeDrawer) setDrawer(null);
  });
  el.btnQuickInspect.addEventListener('click', () => {
    if (state.activeDrawer !== 'inspector') setDrawer('inspector');
  });
  el.btnQuickSimulate.addEventListener('click', () => {
    if (state.activeDrawer !== 'simulator') setDrawer('simulator');
  });

  // -------------------- LIVE GAPEKA 2025 TRAIN ENGINE --------------------
  function getBlockSafetyStatus(blockId) {
    let worst = 'NORMAL';
    DATA.SENSOR_MODULES.forEach((m) => {
      if (m.blockId !== blockId) return;
      const node = state.nodes[m.id];
      if (!node) return;
      if (node.status === 'BAHAYA') worst = 'BAHAYA';
      else if (node.status === 'WASPADA' && worst !== 'BAHAYA') worst = 'WASPADA';
    });
    return worst;
  }

  function evaluateActiveTrains(simMinutes) {
    const active = [];
    // Check both current-day minute and +1440 wrap for overnight trains (e.g. KA 274 Kahuripan)
    const testMinutes = [simMinutes, simMinutes + 1440];

    for (const train of compiledGapekaTrains) {
      let matched = null;
      for (const tNow of testMinutes) {
        if (tNow < train.startMin || tNow > train.endMin) continue;
        for (const leg of train.legs) {
          if (tNow >= leg.t0 && tNow <= leg.t1) {
            const frac = (tNow - leg.t0) / Math.max(0.001, leg.t1 - leg.t0);
            const dist = frac * leg.totalLen;
            const head = sampleTrainLeg(leg, dist);
            const block = blockById.get(head.blockId);

            // Check slope safety along the current leg blocks (current or upcoming)
            let clearance = 'NORMAL';
            for (const it of leg.items) {
              const st = getBlockSafetyStatus(it.blockId);
              if (st === 'BAHAYA') {
                clearance = 'BAHAYA';
                break;
              }
              if (st === 'WASPADA') clearance = 'WASPADA';
            }

            matched = {
              train,
              leg,
              dist,
              head,
              block,
              nextStop: stationById.get(leg.toSt),
              eta: leg.arrStr,
              clearance,
            };
            break;
          }
        }
        if (matched) break;
      }
      if (matched) active.push(matched);
    }

    return active;
  }

  function renderGapekaTable() {
    const timeLabel = `${formatMinutesHHMM(state.gapekaSimMinutes)} WIB`;
    el.gapekaClockBadge.textContent = timeLabel;
    el.gapekaModeBadge.textContent = state.gapekaTempo > 1
      ? `${state.gapekaTempo}× DEMO`
      : state.gapekaUsingLiveClock
      ? 'LIVE CLOCK'
      : 'PEAK SNAPSHOT';

    el.gapekaTableBody.replaceChildren();
    if (activeTrainSnapshots.length === 0) {
      el.gapekaTableBody.innerHTML =
        '<tr><td colspan="8" class="empty-cell">No scheduled GAPEKA 2025 trains active at this minute. Click "Jump 18:15 Peak" to preview peak traffic.</td></tr>';
      return;
    }

    activeTrainSnapshots.forEach((snap) => {
      const tr = document.createElement('tr');
      tr.className = 'clickable-row';
      const clearBadge =
        snap.clearance === 'BAHAYA'
          ? '<span class="status-chip status-bahaya">HOLD · ALARM</span>'
          : snap.clearance === 'WASPADA'
          ? '<span class="status-chip status-waspada">CAUTION</span>'
          : '<span class="status-chip status-normal">CLEAR</span>';

      tr.innerHTML = `
        <td class="mono"><strong></strong></td>
        <td></td>
        <td class="mono"></td>
        <td></td>
        <td><span class="rs-badge rs-neutral mono"></span></td>
        <td></td>
        <td class="mono"></td>
        <td>${clearBadge}</td>
      `;
      const tds = tr.querySelectorAll('td');
      tds[0].querySelector('strong').textContent = snap.train.number;
      tds[1].textContent = snap.train.name;
      tds[2].textContent = snap.train.loco;
      tds[3].textContent = snap.train.relation;
      tds[4].querySelector('span').textContent = snap.block ? snap.block.id : '—';
      tds[5].textContent = snap.nextStop ? `${snap.nextStop.code} ${snap.nextStop.name}` : '—';
      tds[6].textContent = `${snap.eta} WIB`;

      tr.addEventListener('click', () => {
        state.selectedTrainNumber = snap.train.number;
        if (snap.block) {
          state.selectedBlockId = snap.block.id;
          renderBlockBar();
        }
        focusCameraOnWorldPoint(snap.head.x, snap.head.y, 3.2);
      });
      el.gapekaTableBody.appendChild(tr);
    });
  }

  function updateGapekaBadges() {
    const count = activeTrainSnapshots.length;
    el.topActiveTrains.textContent = `${count} KA ACTIVE`;
    el.mapTrainChip.textContent = `${count} KA`;
    el.gapekaCountBadge.textContent = String(count);
    if (state.activeDrawer === 'gapeka') renderGapekaTable();
  }

  // -------------------- AUDIO ALARM --------------------
  let audioCtx = null;
  let lastBeepAt = 0;

  function playAlarmTone() {
    if (!state.soundEnabled || state.acknowledgedDanger) return;
    const now = Date.now();
    if (now - lastBeepAt < 2500) return;
    lastBeepAt = now;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(880, audioCtx.currentTime);
      osc.frequency.setValueAtTime(660, audioCtx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.06, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.34);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.35);
    } catch (_) {}
  }

  // -------------------- TELEMETRY & SIMULATION LOGIC --------------------
  function pushLog(entry) {
    state.logs.unshift(entry);
    if (state.logs.length > MAX_LOGS) state.logs.pop();
  }

  let txAnimTimer = null;
  function triggerTxPulse(reason) {
    const node = state.nodes[state.selectedNodeId];
    if (!node) return;
    node.txActive = true;
    node.mcuMode = 'TX';
    el.txPulseBadge.classList.add('transmitting');
    el.txPulseText.textContent = `RF TX · ${reason}`;
    el.pipeMcu.classList.add('active-pulse');
    el.pipeAccel.classList.add('active-pulse');
    el.pipeTx.classList.add('active-pulse');
    document.querySelectorAll('.pipe-link').forEach((b) => b.classList.add('lit'));

    clearTimeout(txAnimTimer);
    txAnimTimer = setTimeout(() => {
      node.txActive = false;
      node.mcuMode = 'SLEEP';
      el.txPulseBadge.classList.remove('transmitting');
      el.txPulseText.textContent = 'RF STANDBY · 0 mA';
      el.pipeMcu.classList.remove('active-pulse');
      el.pipeAccel.classList.remove('active-pulse');
      el.pipeTx.classList.remove('active-pulse');
      document.querySelectorAll('.pipe-link').forEach((b) => b.classList.remove('lit'));
      renderPipeline();
      renderActiveNodeRail();
    }, 1050);
  }

  function applyIncomingPacket(pkt, fromBackend = false) {
    const id = pkt.id || state.selectedNodeId;
    if (!state.nodes[id]) {
      state.nodes[id] = createDefaultNode({
        id,
        blockId: 'BLK-CCL-NG',
        corridor: 'east',
        sector: pkt.loc || 'DAOP 2 Corridor',
        kmCode: pkt.kmCode || 'KM 185+000',
        siteNote: 'External node',
        elevM: 700,
        vcap: Number(pkt.vcap ?? 4.2),
        pitch: Number(pkt.pitch ?? 0),
        roll: Number(pkt.roll ?? 0),
        saved: 0,
      });
    }

    const node = state.nodes[id];
    const pitch = Number(pkt.pitch ?? node.pitch);
    const roll = Number(pkt.roll ?? node.roll);
    const delta = Number(pkt.delta ?? calcDelta(pitch, roll));
    const vcap = Number(pkt.vcap ?? node.vcap);
    const status = pkt.status || evalStatus(delta);

    node.pitch = pitch;
    node.roll = roll;
    node.delta = delta;
    node.vcap = vcap;
    node.status = status;
    node.lastTxPitch = pitch;
    node.lastTxRoll = roll;
    node.lastTxStatus = status;
    node.lastTxTime = (pkt.time || formatIsoTimeOnly()).replace(/\./g, ':');
    if (typeof pkt.tx_count === 'number') node.txCount = pkt.tx_count;
    else if (typeof pkt.txCount === 'number') node.txCount = pkt.txCount;
    else node.txCount += 1;
    if (typeof pkt.saved_count === 'number') node.savedCount = pkt.saved_count;
    else if (typeof pkt.savedCount === 'number') node.savedCount = pkt.savedCount;

    node.history.push({ delta, vcap, tx: true });
    if (node.history.length > MAX_HISTORY) node.history.shift();

    pushLog({
      time: node.lastTxTime,
      id: node.id,
      kmCode: node.kmCode,
      loc: node.loc,
      pitch: pitch.toFixed(2),
      roll: roll.toFixed(2),
      delta: delta.toFixed(2),
      vcap: vcap.toFixed(2),
      status,
      reason: pkt.reason || 'TILT_CHANGE',
    });

    if (id === state.selectedNodeId) triggerTxPulse(pkt.reason || 'TILT_CHANGE');

    if (!fromBackend && state.backendOnline) {
      fetch('/api/telemetry', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'ngrok-skip-browser-warning': 'true',
        },
        body: JSON.stringify({
          id: node.id,
          loc: `${node.kmCode} ${node.loc}`,
          pitch,
          roll,
          delta,
          vcap,
          status,
          reason: pkt.reason || 'TILT_CHANGE',
          tx_count: node.txCount,
          saved_count: node.savedCount,
        }),
      }).catch(() => {});
    }

    renderAll();
  }

  function runSimulationStep(forcePitch = null, forceRoll = null) {
    const node = state.nodes[state.selectedNodeId];
    if (!node) return;

    // Paper Section 4.2: vibration rejection gate (| ||a|| - 1 g | > 0.05 g)
    const vecCheck = ENERGY.evaluateSlopeVector(state.simTargetPitch, state.simTargetRoll, state.simVibNoiseG);
    if (vecCheck.vibrationRejected && forcePitch === null) {
      renderEnergySimulator();
      return;
    }

    const jitterP = forcePitch !== null ? 0 : Math.random() * 0.12 - 0.06;
    const jitterR = forceRoll !== null ? 0 : Math.random() * 0.12 - 0.06;
    const newPitch = Number((state.simTargetPitch + jitterP).toFixed(2));
    const newRoll = Number((state.simTargetRoll + jitterR).toFixed(2));
    const newDelta = calcDelta(newPitch, newRoll);
    const newStatus = evalStatus(newDelta);

    // Couple node supercapacitor charge rate to active energy simulator harvester & radio model
    const res = state.energyResult || ENERGY.simulateEnergy(state.energyCfg);
    const harvPowerMw = state.energyCfg.harvesterPowerMw;
    const trainsFactor = Math.min(1.5, (state.energyCfg.trainsPerDay || 0) / 40);
    const chargeDeltaV = trainsFactor > 0 ? Math.min(0.06, (harvPowerMw / 193) * 0.032 * trainsFactor) : 0;
    const drainDeltaV = Math.max(0.002, (res.demand.totalDayJ / 26.6) * 0.004);
    let nextVcap = Math.max(3.5, Math.min(5.5, node.vcap + chargeDeltaV - drainDeltaV));

    const deltaFromLastTx = Math.max(
      Math.abs(newPitch - node.lastTxPitch),
      Math.abs(newRoll - node.lastTxRoll)
    );
    const statusChanged = newStatus !== node.lastTxStatus;
    const tiltChanged = deltaFromLastTx >= state.deadband;

    node.harvestMw = trainsFactor > 0 ? Number(harvPowerMw.toFixed(1)) : 0;

    if (statusChanged || tiltChanged) {
      const txDropV = state.energyCfg.radioId === 'lora' ? 0.015 : state.energyCfg.radioId === 'nbiot' ? 0.12 : 0.06;
      nextVcap = Math.max(3.5, nextVcap - txDropV);
      applyIncomingPacket(
        {
          id: node.id,
          pitch: newPitch,
          roll: newRoll,
          delta: newDelta,
          vcap: Number(nextVcap.toFixed(2)),
          status: newStatus,
          reason: statusChanged ? 'STATUS_CHANGE' : 'TILT_CHANGE',
          tx_count: node.txCount + 1,
          saved_count: node.savedCount,
        },
        false
      );
    } else {
      node.pitch = newPitch;
      node.roll = newRoll;
      node.delta = newDelta;
      node.status = newStatus;
      node.vcap = Number(nextVcap.toFixed(2));
      node.savedCount += 1;
      node.history.push({ delta: newDelta, vcap: node.vcap, tx: false });
      if (node.history.length > MAX_HISTORY) node.history.shift();
      renderAll();
    }
  }

  // -------------------- MAP CAMERA & HIT-TESTING --------------------
  const camera = { x: 0, y: 0, scale: 1, targetX: 0, targetY: 0, targetScale: 1 };
  let hoverItem = null; // { type: 'train'|'sensor'|'station'|'block', id: string }
  let isDragging = false;
  let dragMoved = false;
  let dragLastX = 0;
  let dragLastY = 0;

  function computeBounds(stationIds) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    stationIds.forEach((id) => {
      const p = stationWorld.get(id);
      if (!p) return;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    });
    return { minX, maxX, minY, maxY };
  }

  function fitCameraToCorridor(corridorKey, immediate = false) {
    const view = DATA.CORRIDOR_VIEWS[corridorKey] || DATA.CORRIDOR_VIEWS.all;
    const rect = el.mapViewport.getBoundingClientRect();
    const w = Math.max(300, rect.width);
    const h = Math.max(260, rect.height);
    const b = computeBounds(view.stationIds);
    const spanX = Math.max(20, b.maxX - b.minX);
    const spanY = Math.max(20, b.maxY - b.minY);
    const padX = Math.max(52, w * 0.10);
    const padY = Math.max(44, h * 0.12);
    const scale = Math.min((w - padX * 2) / spanX, (h - padY * 2) / spanY);

    camera.targetX = (b.minX + b.maxX) / 2;
    camera.targetY = (b.minY + b.maxY) / 2;
    camera.targetScale = Math.max(0.85, Math.min(18, scale));

    if (immediate) {
      camera.x = camera.targetX;
      camera.y = camera.targetY;
      camera.scale = camera.targetScale;
    }
  }

  function focusCameraOnWorldPoint(wx, wy, minScale = null) {
    camera.targetX = wx;
    camera.targetY = wy;
    if (minScale !== null && camera.targetScale < minScale) {
      camera.targetScale = Math.min(18, minScale);
    }
  }

  function worldToScreen(wx, wy, w, h) {
    return {
      x: (wx - camera.x) * camera.scale + w / 2,
      y: (wy - camera.y) * camera.scale + h / 2,
    };
  }

  function screenToWorld(sx, sy, w, h) {
    return {
      x: (sx - w / 2) / camera.scale + camera.x,
      y: (sy - h / 2) / camera.scale + camera.y,
    };
  }

  function distPointToSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function hitTestMap(sx, sy) {
    const rect = el.mapCanvas.getBoundingClientRect();
    const w = rect.width, h = rect.height;

    // 1. Live GAPEKA trains
    if (state.showTrains) {
      let bestTrain = null, bestDist = 20;
      activeTrainSnapshots.forEach((snap) => {
        const sp = worldToScreen(snap.head.x, snap.head.y, w, h);
        const d = Math.hypot(sx - sp.x, sy - sp.y);
        if (d < bestDist) {
          bestDist = d;
          bestTrain = snap.train.number;
        }
      });
      if (bestTrain) return { type: 'train', id: bestTrain };
    }

    // 2. Slope sensor modules
    let bestSensor = null, bestSensorDist = 20;
    DATA.SENSOR_MODULES.forEach((mod) => {
      const wp = sensorWorld.get(mod.id);
      if (!wp) return;
      const sp = worldToScreen(wp.x, wp.y, w, h);
      const d = Math.hypot(sx - sp.x, sy - sp.y);
      if (d < bestSensorDist) {
        bestSensorDist = d;
        bestSensor = mod.id;
      }
    });
    if (bestSensor) return { type: 'sensor', id: bestSensor };

    // 3. Stations
    let bestStation = null, bestStationDist = 14;
    DATA.STATIONS.forEach((st) => {
      const wp = stationWorld.get(st.id);
      if (!wp) return;
      const sp = worldToScreen(wp.x, wp.y, w, h);
      const d = Math.hypot(sx - sp.x, sy - sp.y);
      if (d < bestStationDist) {
        bestStationDist = d;
        bestStation = st.id;
      }
    });
    if (bestStation) return { type: 'station', id: bestStation };

    // 4. Route blocks
    let bestBlock = null, bestBlockDist = 12;
    blockGeometries.forEach(({ block, points }) => {
      for (let i = 0; i < points.length - 1; i++) {
        const a = worldToScreen(points[i].x, points[i].y, w, h);
        const b = worldToScreen(points[i + 1].x, points[i + 1].y, w, h);
        const d = distPointToSeg(sx, sy, a.x, a.y, b.x, b.y);
        if (d < bestBlockDist) {
          bestBlockDist = d;
          bestBlock = block.id;
        }
      }
    });
    if (bestBlock) return { type: 'block', id: bestBlock };
    return null;
  }

  function updateHoverHud(hit) {
    if (!hit) {
      el.mapHoverHud.hidden = true;
      return;
    }
    el.mapHoverHud.hidden = false;
    el.hudTag.className = 'rs-badge rs-cobalt mono';

    if (hit.type === 'train') {
      const snap = activeTrainSnapshots.find((s) => s.train.number === hit.id);
      if (!snap) {
        el.mapHoverHud.hidden = true;
        return;
      }
      el.hudTitle.textContent = `${snap.train.number} ${snap.train.name}`;
      el.hudTag.textContent = snap.clearance === 'BAHAYA' ? 'HOLD · ALARM' : snap.train.loco;
      if (snap.clearance === 'BAHAYA') el.hudTag.className = 'rs-badge rs-danger mono';
      else if (snap.clearance === 'WASPADA') el.hudTag.className = 'rs-badge rs-orange mono';
      const nextSt = snap.nextStop ? `${snap.nextStop.code} ${snap.nextStop.name}` : '—';
      el.hudBody.innerHTML =
        `<div>${snap.train.relation} · ${snap.train.serviceClass}</div>` +
        `<div>Block ${snap.block?.id || '—'} · Next ${nextSt} (${snap.eta} WIB)</div>`;
    } else if (hit.type === 'sensor') {
      const node = state.nodes[hit.id];
      el.hudTitle.textContent = `${node.id} · ${node.loc}`;
      el.hudTag.textContent = STATUS_DISPLAY[node.status] || node.status;
      el.hudTag.className =
        node.status === 'BAHAYA'
          ? 'rs-badge rs-danger mono'
          : node.status === 'WASPADA'
          ? 'rs-badge rs-orange mono'
          : 'rs-badge rs-normal mono';
      el.hudBody.innerHTML =
        `<div>${node.kmCode} · +${node.elevM} m ASL</div>` +
        `<div>Δ ${node.delta.toFixed(2)}° · Vcap ${node.vcap.toFixed(2)} V</div>`;
    } else if (hit.type === 'station') {
      const st = stationById.get(hit.id);
      el.hudTitle.textContent = `${st.code} ${st.name}`;
      el.hudTag.textContent = st.km;
      el.hudBody.innerHTML = `<div>${st.lineRef} · +${st.elevM} m ASL · ${st.terrain}</div>`;
    } else if (hit.type === 'block') {
      const blk = blockById.get(hit.id);
      el.hudTitle.textContent = blk.name;
      el.hudTag.textContent = blk.id;
      el.hudBody.innerHTML =
        `<div>${blk.kmRange}</div>` +
        `<div>${blk.isDoubleTrack ? 'Double' : 'Single'} · ${blk.grade} · ${blk.distanceKm} km · ${blk.maxSpeedKmh} km/h</div>`;
    }
  }

  // -------------------- LIGHT CARTOGRAPHIC CANVAS + LIVE GAPEKA TRAINS --------------------
  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
  }

  let lastBadgeUpdateSec = -1;

  function drawMapFrame(nowMs) {
    const dtSec = Math.min(0.2, Math.max(0, (nowMs - state.lastFrameMs) / 1000));
    state.lastFrameMs = nowMs;

    // Advance GAPEKA operational clock (1x real WIB or 15x smooth demo)
    if (state.gapekaTempo === 1 && state.gapekaUsingLiveClock) {
      const p = getJakartaNowParts();
      state.gapekaSimMinutes = p.hour * 60 + p.minute + p.second / 60;
    } else {
      state.gapekaSimMinutes = (state.gapekaSimMinutes + (dtSec * state.gapekaTempo) / 60) % 1440;
    }

    activeTrainSnapshots = evaluateActiveTrains(state.gapekaSimMinutes);
    const secBucket = Math.floor(nowMs / 1000);
    if (secBucket !== lastBadgeUpdateSec) {
      lastBadgeUpdateSec = secBucket;
      updateGapekaBadges();

      // Live coupling: when an active GAPEKA train traverses a monitored block, pulse vibration harvest
      if (state.energyResult && state.energyResult.harvest.perTrainJ > 0) {
        activeTrainSnapshots.forEach((snap) => {
          if (!snap.block) return;
          const mod = DATA.SENSOR_MODULES.find((m) => m.blockId === snap.block.id);
          if (!mod) return;
          const key = `${snap.train.number}_${mod.id}_${Math.floor(state.gapekaSimMinutes / 20)}`;
          if (state.harvestedTrainKeys.has(key)) return;
          state.harvestedTrainKeys.add(key);
          const node = state.nodes[mod.id];
          if (node) {
            const C = Math.max(0.25, state.energyCfg.capacitanceF || 1.0);
            const curE = 0.5 * C * Math.max(0, node.vcap * node.vcap - 12.25);
            const nextE = Math.min(0.5 * C * (30.25 - 12.25), curE + state.energyResult.harvest.perTrainJ);
            node.vcap = Number(Math.sqrt(12.25 + (2 * nextE) / C).toFixed(2));
            node.harvestMw = Number(state.energyCfg.harvesterPowerMw.toFixed(1));
          }
        });
      }
    }

    // Smooth camera interpolation
    camera.x += (camera.targetX - camera.x) * 0.16;
    camera.y += (camera.targetY - camera.y) * 0.16;
    camera.scale += (camera.targetScale - camera.scale) * 0.16;

    const canvas = el.mapCanvas;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Warm Architectural Cartographic Parchment (Sepur Simulator worldTextures.ts)
    ctx.fillStyle = '#f4f2ea';
    ctx.fillRect(0, 0, w, h);

    // 2. Soft Shaded Priangan Mountain Highlands
    (DATA.HIGHLAND_PATCHES || []).forEach((hp) => {
      const wp = DATA.geoToWorld(hp.lat, hp.lng);
      const sp = worldToScreen(wp.x, wp.y, w, h);
      const rx = hp.rx * camera.scale;
      const ry = hp.ry * camera.scale;
      ctx.save();
      ctx.fillStyle = 'rgba(214, 232, 200, 0.72)';
      ctx.beginPath();
      ctx.ellipse(sp.x, sp.y, rx, ry, -0.25, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(192, 220, 169, 0.62)';
      ctx.beginPath();
      ctx.ellipse(sp.x, sp.y - 3, rx * 0.62, ry * 0.58, -0.25, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(171, 207, 142, 0.48)';
      ctx.beginPath();
      ctx.ellipse(sp.x, sp.y - 5, rx * 0.3, ry * 0.28, -0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });

    // 3. Soft Urban Footprints (Bandung Metro & Tasikmalaya)
    (DATA.URBAN_ZONES || []).forEach((uz) => {
      const wp = DATA.geoToWorld(uz.lat, uz.lng);
      const sp = worldToScreen(wp.x, wp.y, w, h);
      ctx.save();
      ctx.fillStyle = 'rgba(222, 224, 218, 0.78)';
      ctx.beginPath();
      ctx.ellipse(sp.x, sp.y, uz.rx * camera.scale, uz.ry * camera.scale, 0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });

    // 4. Subtle Cobalt Cartographic Graticule
    const gridSpacing = 54;
    ctx.strokeStyle = 'rgba(0, 90, 156, 0.055)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = ((w / 2 - camera.x * camera.scale) % gridSpacing + gridSpacing) % gridSpacing; x < w; x += gridSpacing) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = ((h / 2 - camera.y * camera.scale) % gridSpacing + gridSpacing) % gridSpacing; y < h; y += gridSpacing) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();

    // Regional Watermark
    {
      const wm = worldToScreen(DATA.geoToWorld(-6.80, 107.98).x, DATA.geoToWorld(-6.80, 107.98).y, w, h);
      ctx.save();
      ctx.fillStyle = 'rgba(138, 150, 133, 0.36)';
      ctx.font = '800 13px "Plus Jakarta Sans", sans-serif';
      ctx.fillText('DAOP 2  PRIANGAN', wm.x, wm.y);
      ctx.restore();
    }

    // 5. Gentle Blue Rivers (Citarum, Cimanuk, Citanduy)
    DATA.RIVERS.forEach((river) => {
      const pts = river.points.map(([lat, lng]) => {
        const wp = DATA.geoToWorld(lat, lng);
        return worldToScreen(wp.x, wp.y, w, h);
      });
      ctx.save();
      ctx.strokeStyle = 'rgba(116, 179, 222, 0.72)';
      ctx.lineWidth = Math.max(1.8, Math.min(4.2, camera.scale * 0.95));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      const mid = pts[Math.floor(pts.length / 2)];
      if (mid && mid.x > 0 && mid.x < w && mid.y > 0 && mid.y < h) {
        ctx.fillStyle = 'rgba(0, 90, 156, 0.52)';
        ctx.font = '700 9px "JetBrains Mono", monospace';
        ctx.fillText(river.name.toUpperCase(), mid.x + 6, mid.y - 4);
      }
      ctx.restore();
    });

    // 6. Two-Tone Isometric Volcano Peaks
    DATA.LANDMARKS.forEach((lm) => {
      const wp = DATA.geoToWorld(lm.lat, lm.lng);
      const sp = worldToScreen(wp.x, wp.y, w, h);
      if (sp.x < -80 || sp.x > w + 80 || sp.y < -40 || sp.y > h + 40) return;
      ctx.save();
      // Left sunlit slope
      ctx.fillStyle = '#8fb382';
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y - 8);
      ctx.lineTo(sp.x - 7, sp.y + 4);
      ctx.lineTo(sp.x, sp.y + 4);
      ctx.closePath();
      ctx.fill();
      // Right shaded slope
      ctx.fillStyle = '#6c9261';
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y - 8);
      ctx.lineTo(sp.x + 7, sp.y + 4);
      ctx.lineTo(sp.x, sp.y + 4);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#5b6c5a';
      ctx.font = '700 9px "JetBrains Mono", monospace';
      ctx.fillText(`${lm.name} +${lm.elevM} m`, sp.x + 9, sp.y + 3);
      ctx.restore();
    });

    // 7. Route Blocks (Petak Rute) — KAI Cobalt Double Track & Orange Mountain Single Track
    blockGeometries.forEach(({ block, points }) => {
      const screenPts = points.map((p) => worldToScreen(p.x, p.y, w, h));
      const isSelected = block.id === state.selectedBlockId;
      const isHovered = hoverItem?.type === 'block' && hoverItem.id === block.id;
      const blockAlert = getBlockSafetyStatus(block.id);

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (isSelected || isHovered || blockAlert !== 'NORMAL') {
        ctx.beginPath();
        screenPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.strokeStyle =
          blockAlert === 'BAHAYA'
            ? 'rgba(200, 30, 43, 0.34)'
            : blockAlert === 'WASPADA'
            ? 'rgba(236, 125, 0, 0.32)'
            : 'rgba(0, 90, 156, 0.24)';
        ctx.lineWidth = isSelected || blockAlert !== 'NORMAL' ? 11 : 8;
        ctx.stroke();
      }

      // Crisp architectural ballast casing
      ctx.beginPath();
      screenPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = block.isDoubleTrack ? 7.2 : 5.2;
      ctx.stroke();

      if (block.isDoubleTrack) {
        const offset = 1.9;
        [-offset, offset].forEach((lane) => {
          ctx.beginPath();
          for (let i = 0; i < screenPts.length; i++) {
            const p = screenPts[i];
            const prev = screenPts[Math.max(0, i - 1)];
            const next = screenPts[Math.min(screenPts.length - 1, i + 1)];
            const ang = Math.atan2(next.y - prev.y, next.x - prev.x);
            const ox = -Math.sin(ang) * lane;
            const oy = Math.cos(ang) * lane;
            if (i === 0) ctx.moveTo(p.x + ox, p.y + oy);
            else ctx.lineTo(p.x + ox, p.y + oy);
          }
          ctx.strokeStyle = isSelected ? '#004376' : '#005a9c';
          ctx.lineWidth = 1.65;
          ctx.stroke();
        });
      } else {
        ctx.beginPath();
        if (block.isBranch) ctx.setLineDash([5, 4]);
        screenPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.strokeStyle =
          blockAlert === 'BAHAYA'
            ? '#c81e2b'
            : blockAlert === 'WASPADA'
            ? '#ec7d00'
            : block.isBranch
            ? '#64748b'
            : block.grade === 'mountain'
            ? '#ec7d00'
            : '#3b6d8c';
        ctx.lineWidth = isSelected ? 3.0 : 2.3;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    });

    // 8. Stations & NE KM+ Labels (Collision-Free)
    const placedLabels = [];
    const overlapsAny = (x, y, lw, lh, pad = 4) => {
      for (const box of placedLabels) {
        if (x < box.x + box.w + pad && x + lw + pad > box.x && y < box.y + box.h + pad && y + lh + pad > box.y) {
          return true;
        }
      }
      return false;
    };
    const canPlaceLabel = (x, y, lw, lh) => {
      if (overlapsAny(x, y, lw, lh, 4)) return false;
      placedLabels.push({ x, y, w: lw, h: lh });
      return true;
    };

    DATA.SENSOR_MODULES.forEach((mod) => {
      const wp = sensorWorld.get(mod.id);
      if (!wp) return;
      const sp = worldToScreen(wp.x, wp.y, w, h);
      placedLabels.push({ x: sp.x - 10, y: sp.y - 10, w: 20, h: 20 });
    });

    const orderedStations = [...DATA.STATIONS].sort((a, b) => Number(!!b.isHub) - Number(!!a.isHub));

    orderedStations.forEach((st) => {
      const wp = stationWorld.get(st.id);
      if (!wp) return;
      const sp = worldToScreen(wp.x, wp.y, w, h);
      if (sp.x < -60 || sp.x > w + 60 || sp.y < -40 || sp.y > h + 40) return;

      const isHovered = hoverItem?.type === 'station' && hoverItem.id === st.id;
      const r = st.stationClass === 'major' ? 5.8 : st.isHub ? 4.4 : 2.9;

      ctx.save();
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, r + 1.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
      ctx.fillStyle = st.stationClass === 'major' ? '#005a9c' : st.isHub ? '#ffffff' : '#e6f1fa';
      ctx.fill();
      ctx.strokeStyle = isHovered ? '#ec7d00' : '#005a9c';
      ctx.lineWidth = st.isHub || isHovered ? 2 : 1.2;
      ctx.stroke();

      const showLabel = st.isHub || isHovered || camera.scale >= 2.2;
      if (showLabel) {
        const primaryText = st.isHub || camera.scale >= 3.2 ? `${st.code} ${st.name}` : st.code;
        const showKm = state.showKmLabels && (st.isHub || camera.scale >= 2.9 || isHovered);

        ctx.font = st.isHub
          ? '800 10px "Plus Jakarta Sans", sans-serif'
          : '700 9px "Plus Jakarta Sans", sans-serif';
        const tw = ctx.measureText(primaryText).width;
        ctx.font = '600 8.5px "JetBrains Mono", monospace';
        const kmW = showKm ? ctx.measureText(st.km).width : 0;
        const boxW = Math.max(tw, kmW) + 10;
        const boxH = showKm ? 24 : 15;

        const candidates = [
          { lx: sp.x + r + 7, ly: sp.y - boxH - 2 },
          { lx: sp.x + r + 8, ly: sp.y - boxH / 2 },
          { lx: sp.x - boxW / 2, ly: sp.y - boxH - r - 6 },
        ];
        const chosen = isHovered
          ? candidates[0]
          : candidates.find((c) => c.lx >= 6 && c.lx + boxW <= w - 6 && c.ly >= 6 && c.ly + boxH <= h - 38 && canPlaceLabel(c.lx, c.ly, boxW, boxH));

        if (chosen) {
          const { lx, ly } = chosen;
          drawRoundedRect(ctx, lx, ly, boxW, boxH, 5);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(0, 90, 156, 0.22)';
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.font = st.isHub
            ? '800 10px "Plus Jakarta Sans", sans-serif'
            : '700 9px "Plus Jakarta Sans", sans-serif';
          ctx.fillStyle = '#1b2a41';
          ctx.fillText(primaryText, lx + 5, ly + 10.5);

          if (showKm) {
            ctx.font = '600 8.5px "JetBrains Mono", monospace';
            ctx.fillStyle = '#005a9c';
            ctx.fillText(st.km, lx + 5, ly + 20.5);
          }
        }
      }
      ctx.restore();
    });

    // 9. Live GAPEKA 2025 Articulated Trains on DAOP 2 Corridors
    if (state.showTrains) {
      const trainBadges = [];

      activeTrainSnapshots.forEach((snap) => {
        const { train, leg, dist, head, clearance } = snap;
        const livery = LIVERY_COLORS[train.livery] || LIVERY_COLORS.intercity;
        const isSelTrain = state.selectedTrainNumber === train.number;
        const isHovTrain = hoverItem?.type === 'train' && hoverItem.id === train.number;

        // Indonesian Right-Hand Running lateral offset on double-track lines
        const laneOffsetPx = head.isDoubleTrack ? 2.4 : 0;

        // Draw articulated locomotive + coaches strictly along curved rail spline
        const unitCount = Math.min(5, 1 + Math.ceil(train.coaches / 2));
        const unitSpacingWorld = Math.max(2.6, 8.5 / camera.scale);
        const unitLenPx = Math.max(7, Math.min(13, 8.5 + camera.scale * 0.5));
        const unitWidPx = Math.max(3.6, Math.min(5.2, 4 + camera.scale * 0.15));

        for (let u = unitCount - 1; u >= 0; u--) {
          const sample = sampleTrainLeg(leg, Math.max(0, dist - u * unitSpacingWorld));
          const sp = worldToScreen(sample.x, sample.y, w, h);
          if (sp.x < -40 || sp.x > w + 40 || sp.y < -40 || sp.y > h + 40) continue;

          const ox = -Math.sin(sample.angle) * laneOffsetPx;
          const oy = Math.cos(sample.angle) * laneOffsetPx;
          const cx = sp.x + ox;
          const cy = sp.y + oy;

          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(sample.angle);

          // Drop shadow
          ctx.fillStyle = 'rgba(15, 23, 42, 0.22)';
          drawRoundedRect(ctx, -unitLenPx / 2 + 1, -unitWidPx / 2 + 1.5, unitLenPx, unitWidPx, 1.5);
          ctx.fill();

          // Car body
          ctx.fillStyle = u === 0 ? livery.loco : livery.coach;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 0.9;
          drawRoundedRect(ctx, -unitLenPx / 2, -unitWidPx / 2, unitLenPx, unitWidPx, 1.5);
          ctx.fill();
          ctx.stroke();

          // KAI Orange stripe on locomotive & nose headlight beam
          if (u === 0) {
            ctx.fillStyle = livery.stripe;
            ctx.fillRect(0, -unitWidPx / 2 + 0.5, unitLenPx / 2 - 1, unitWidPx - 1);
            // Soft warm headlight cone
            ctx.fillStyle = 'rgba(254, 240, 138, 0.55)';
            ctx.beginPath();
            ctx.moveTo(unitLenPx / 2, -1.2);
            ctx.lineTo(unitLenPx / 2 + 8, -3.5);
            ctx.lineTo(unitLenPx / 2 + 8, 3.5);
            ctx.lineTo(unitLenPx / 2, 1.2);
            ctx.closePath();
            ctx.fill();
          }
          ctx.restore();
        }

        // Queue train badge for collision-checked placement
        const spHead = worldToScreen(head.x, head.y, w, h);
        if (spHead.x > -40 && spHead.x < w + 40 && spHead.y > -40 && spHead.y < h + 40) {
          trainBadges.push({ snap, spHead, livery, isSelTrain, isHovTrain, clearance });
        }
      });

      // Render crisp rounded-square train pills above active trains
      trainBadges.forEach(({ snap, spHead, livery, isSelTrain, isHovTrain, clearance }) => {
        const label =
          clearance === 'BAHAYA'
            ? `${snap.train.number} HOLD`
            : `${snap.train.number} ${snap.train.name}`;
        ctx.save();
        ctx.font = '800 8.5px "JetBrains Mono", monospace';
        const tw = ctx.measureText(label).width;
        const bw = tw + 10;
        const bh = 15;
        const candidates = [
          { bx: spHead.x - bw / 2, by: spHead.y - bh - 9 },
          { bx: spHead.x + 10, by: spHead.y - bh - 4 },
          { bx: spHead.x - bw / 2, by: spHead.y + 9 },
        ];
        const chosen =
          isSelTrain || isHovTrain
            ? candidates[0]
            : candidates.find((c) => c.bx >= 6 && c.bx + bw <= w - 6 && c.by >= 6 && c.by + bh <= h - 38 && canPlaceLabel(c.bx, c.by, bw, bh));

        if (chosen) {
          const { bx, by } = chosen;
          drawRoundedRect(ctx, bx, by, bw, bh, 5);
          ctx.fillStyle = clearance === 'BAHAYA' ? '#c81e2b' : clearance === 'WASPADA' ? '#ec7d00' : livery.badgeBg;
          ctx.fill();
          ctx.strokeStyle = isSelTrain || isHovTrain ? '#f59e0b' : '#ffffff';
          ctx.lineWidth = isSelTrain || isHovTrain ? 1.8 : 1.1;
          ctx.stroke();

          ctx.fillStyle = '#ffffff';
          ctx.fillText(label, bx + 5, by + 10.5);
        }
        ctx.restore();
      });
    }

    // 10. Slope Sensor Modules (Diamond Pins + Non-Overlapping White Rounded-Square Callouts)
    const pulsePhase = ((nowMs || performance.now()) % 1800) / 1800;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const sensorBoxes = [];
    const visibleSensors = [];

    DATA.SENSOR_MODULES.forEach((mod) => {
      const wp = sensorWorld.get(mod.id);
      const node = state.nodes[mod.id];
      if (!wp || !node) return;
      const sp = worldToScreen(wp.x, wp.y, w, h);
      if (sp.x < -80 || sp.x > w + 80 || sp.y < -60 || sp.y > h + 60) return;
      visibleSensors.push({ mod, node, sp });

      const color = STATUS_COLORS[node.status] || '#2ea44f';
      const isSelected = mod.id === state.selectedNodeId;
      const isHovered = hoverItem?.type === 'sensor' && hoverItem.id === mod.id;

      ctx.save();
      if ((node.status === 'BAHAYA' || node.status === 'WASPADA') && !reduceMotion) {
        const ringR = 8 + pulsePhase * 18;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, ringR, 0, Math.PI * 2);
        ctx.strokeStyle =
          node.status === 'BAHAYA'
            ? `rgba(200, 30, 43, ${(1 - pulsePhase) * 0.8})`
            : `rgba(236, 125, 0, ${(1 - pulsePhase) * 0.7})`;
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }

      if (isSelected || isHovered) {
        drawRoundedRect(ctx, sp.x - 10, sp.y - 10, 20, 20, 4);
        ctx.strokeStyle = isSelected ? '#005a9c' : '#ec7d00';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }

      ctx.translate(sp.x, sp.y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = color;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      const sz = isSelected ? 6 : 5;
      ctx.fillRect(-sz, -sz, sz * 2, sz * 2);
      ctx.strokeRect(-sz, -sz, sz * 2, sz * 2);
      ctx.restore();
    });

    visibleSensors.sort((a, b) => a.sp.y - b.sp.y);

    visibleSensors.forEach(({ mod, node, sp }) => {
      const color = STATUS_COLORS[node.status] || '#2ea44f';
      const isSelected = mod.id === state.selectedNodeId;

      ctx.save();
      const tagText = `${mod.id} ${node.delta.toFixed(2)}°`;
      const subText = state.showKmLabels ? mod.kmCode : '';
      ctx.font = '800 9px "JetBrains Mono", monospace';
      const tw = ctx.measureText(tagText).width;
      const sw = subText ? ctx.measureText(subText).width : 0;
      const bw = Math.max(tw, sw) + 12;
      const bh = subText ? 25 : 16;

      const compactScreen = w < 520;
      const offsets = compactScreen
        ? [
            [18, -bh / 2],
            [-bw - 18, -bh / 2],
            [-bw / 2, 18],
            [-bw / 2, -bh - 18],
            [22, 16],
            [-bw - 20, 18],
          ]
        : [
            [-bw - 22, 4],
            [-bw - 22, -bh / 2],
            [-bw - 26, 22],
            [-bw - 26, -bh - 12],
            [-bw / 2, 24],
            [-bw - 30, 44],
            [-bw - 30, -bh - 34],
            [24, 18],
            [24, -bh - 18],
            [-bw / 2, 46],
          ];

      let chosen = null;
      const minX = 8, maxX = w - bw - 8, minY = 8, maxY = h - bh - 38;

      for (const [dx, dy] of offsets) {
        const bx = Math.max(minX, Math.min(maxX, sp.x + dx));
        const by = Math.max(minY, Math.min(maxY, sp.y + dy));
        const hitsSensor = sensorBoxes.some(
          (b) => bx < b.x + b.w + 5 && bx + bw + 5 > b.x && by < b.y + b.h + 4 && by + bh + 4 > b.y
        );
        if (!hitsSensor && !overlapsAny(bx, by, bw, bh, 3)) {
          chosen = { bx, by };
          break;
        }
      }

      if (!chosen) {
        let bx = Math.max(minX, Math.min(maxX, sp.x - bw - 22));
        let by = Math.max(minY, Math.min(maxY, sp.y + 4));
        for (let step = 0; step < 12; step++) {
          const hits = sensorBoxes.some(
            (b) => bx < b.x + b.w + 5 && bx + bw + 5 > b.x && by < b.y + b.h + 4 && by + bh + 4 > b.y
          );
          if (!hits) break;
          by = Math.min(maxY, by + bh + 5);
        }
        chosen = { bx, by };
      }

      const { bx, by } = chosen;
      sensorBoxes.push({ x: bx, y: by, w: bw, h: bh });
      placedLabels.push({ x: bx, y: by, w: bw, h: bh });

      // Crisp leader line
      const anchorX = bx + bw < sp.x ? bx + bw : bx > sp.x ? bx : bx + bw / 2;
      const anchorY = by + bh / 2;
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y);
      ctx.lineTo(anchorX, anchorY);
      ctx.strokeStyle = isSelected ? '#005a9c' : 'rgba(27, 42, 65, 0.35)';
      ctx.lineWidth = isSelected ? 1.5 : 1;
      ctx.stroke();

      // White KAI rounded-square card callout
      drawRoundedRect(ctx, bx, by, bw, bh, 6);
      ctx.fillStyle = isSelected ? '#e6f1fa' : 'rgba(255, 255, 255, 0.96)';
      ctx.fill();
      ctx.strokeStyle = isSelected ? '#005a9c' : color;
      ctx.lineWidth = isSelected ? 1.8 : 1.3;
      ctx.stroke();

      ctx.fillStyle = '#1b2a41';
      ctx.fillText(tagText, bx + 6, by + 11);
      if (subText) {
        ctx.font = '600 8px "JetBrains Mono", monospace';
        ctx.fillStyle = '#005a9c';
        ctx.fillText(subText, bx + 6, by + 21);
      }
      ctx.restore();
    });

    // 11. Bottom-Right Live GAPEKA Clock Pill inside Canvas
    ctx.save();
    const chipText = `GAPEKA ${formatMinutesHHMM(state.gapekaSimMinutes)} WIB · ${activeTrainSnapshots.length} KA · ${camera.scale.toFixed(1)}x`;
    ctx.font = '700 9.5px "JetBrains Mono", monospace';
    const cw = ctx.measureText(chipText).width + 16;
    drawRoundedRect(ctx, w - cw - 10, h - 32, cw, 22, 7);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.fill();
    ctx.strokeStyle = '#c5d4e4';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#1b2a41';
    ctx.fillText(chipText, w - cw - 2, h - 18);
    ctx.restore();
  }

  function startMapLoop() {
    const tick = (now) => {
      drawMapFrame(now);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // -------------------- MAP INTERACTION HANDLERS --------------------
  el.mapCanvas.addEventListener('pointerdown', (ev) => {
    isDragging = true;
    dragMoved = false;
    dragLastX = ev.clientX;
    dragLastY = ev.clientY;
    el.mapCanvas.setPointerCapture(ev.pointerId);
  });

  el.mapCanvas.addEventListener('pointermove', (ev) => {
    const rect = el.mapCanvas.getBoundingClientRect();
    const sx = ev.clientX - rect.left;
    const sy = ev.clientY - rect.top;

    if (isDragging) {
      const dx = ev.clientX - dragLastX;
      const dy = ev.clientY - dragLastY;
      if (Math.hypot(dx, dy) > 2) dragMoved = true;
      camera.targetX -= dx / camera.scale;
      camera.targetY -= dy / camera.scale;
      camera.x = camera.targetX;
      camera.y = camera.targetY;
      dragLastX = ev.clientX;
      dragLastY = ev.clientY;
      return;
    }

    hoverItem = hitTestMap(sx, sy);
    el.mapCanvas.style.cursor = hoverItem ? 'pointer' : 'grab';
    updateHoverHud(hoverItem);
  });

  el.mapCanvas.addEventListener('pointerup', (ev) => {
    if (!isDragging) return;
    isDragging = false;
    try { el.mapCanvas.releasePointerCapture(ev.pointerId); } catch (_) {}

    if (!dragMoved) {
      const rect = el.mapCanvas.getBoundingClientRect();
      const hit = hitTestMap(ev.clientX - rect.left, ev.clientY - rect.top);
      if (hit?.type === 'train') {
        state.selectedTrainNumber = hit.id;
        const snap = activeTrainSnapshots.find((s) => s.train.number === hit.id);
        if (snap?.block) {
          state.selectedBlockId = snap.block.id;
          renderBlockBar();
        }
        if (snap) focusCameraOnWorldPoint(snap.head.x, snap.head.y, 3.0);
      } else if (hit?.type === 'sensor') {
        selectSensorNode(hit.id, true);
      } else if (hit?.type === 'block') {
        state.selectedBlockId = hit.id;
        const mod = DATA.SENSOR_MODULES.find((m) => m.blockId === hit.id);
        if (mod) selectSensorNode(mod.id, false);
        else renderBlockBar();
      } else if (hit?.type === 'station') {
        const blk = DATA.ROUTE_BLOCKS.find((b) => b.fromId === hit.id || b.toId === hit.id);
        if (blk) {
          state.selectedBlockId = blk.id;
          renderBlockBar();
        }
      }
    }
  });

  el.mapCanvas.addEventListener('pointerleave', () => {
    if (!isDragging) {
      hoverItem = null;
      updateHoverHud(null);
    }
  });

  el.mapCanvas.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault();
      const rect = el.mapCanvas.getBoundingClientRect();
      const sx = ev.clientX - rect.left;
      const sy = ev.clientY - rect.top;
      const before = screenToWorld(sx, sy, rect.width, rect.height);
      const factor = ev.deltaY < 0 ? 1.18 : 0.85;
      camera.targetScale = Math.max(0.85, Math.min(20, camera.targetScale * factor));
      camera.scale = camera.targetScale;
      const after = screenToWorld(sx, sy, rect.width, rect.height);
      camera.targetX += before.x - after.x;
      camera.targetY += before.y - after.y;
      camera.x = camera.targetX;
      camera.y = camera.targetY;
    },
    { passive: false }
  );

  // Map toolbar controls
  el.corridorBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeCorridor = btn.dataset.corridor;
      el.corridorBtns.forEach((b) => b.classList.toggle('active', b === btn));
      fitCameraToCorridor(state.activeCorridor, false);
    });
  });

  el.btnToggleKm.addEventListener('click', () => {
    state.showKmLabels = !state.showKmLabels;
    el.btnToggleKm.classList.toggle('active', state.showKmLabels);
    el.btnToggleKm.setAttribute('aria-pressed', String(state.showKmLabels));
  });

  el.btnToggleTrains.addEventListener('click', () => {
    state.showTrains = !state.showTrains;
    el.btnToggleTrains.classList.toggle('active', state.showTrains);
    el.btnToggleTrains.setAttribute('aria-pressed', String(state.showTrains));
  });

  function toggleGapekaSpeed() {
    state.gapekaTempo = state.gapekaTempo === 1 ? 15 : 1;
    if (state.gapekaTempo > 1) state.gapekaUsingLiveClock = false;
    el.btnToggleTempo.textContent = `${state.gapekaTempo}×`;
    el.btnToggleTempo.classList.toggle('active', state.gapekaTempo > 1);
    el.btnGapekaSpeed.textContent = state.gapekaTempo === 1 ? 'Speed: 1× Live' : 'Speed: 15× Demo';
    if (state.activeDrawer === 'gapeka') renderGapekaTable();
  }

  el.btnToggleTempo.addEventListener('click', toggleGapekaSpeed);
  el.btnGapekaSpeed.addEventListener('click', toggleGapekaSpeed);

  el.btnGapekaPeak.addEventListener('click', () => {
    state.gapekaUsingLiveClock = false;
    state.gapekaSimMinutes = 18 * 60 + 15; // 18:15 WIB evening peak across DAOP 2
    activeTrainSnapshots = evaluateActiveTrains(state.gapekaSimMinutes);
    updateGapekaBadges();
  });

  el.btnGapekaSync.addEventListener('click', () => {
    const p = getJakartaNowParts();
    state.gapekaTempo = 1;
    state.gapekaUsingLiveClock = true;
    state.gapekaSimMinutes = p.hour * 60 + p.minute + p.second / 60;
    el.btnToggleTempo.textContent = '1×';
    el.btnToggleTempo.classList.remove('active');
    el.btnGapekaSpeed.textContent = 'Speed: 1× Live';
    activeTrainSnapshots = evaluateActiveTrains(state.gapekaSimMinutes);
    updateGapekaBadges();
  });

  el.btnZoomIn.addEventListener('click', () => { camera.targetScale = Math.min(20, camera.targetScale * 1.3); });
  el.btnZoomOut.addEventListener('click', () => { camera.targetScale = Math.max(0.85, camera.targetScale / 1.3); });
  el.btnZoomFit.addEventListener('click', () => fitCameraToCorridor(state.activeCorridor, false));

  // -------------------- UI RENDERERS --------------------
  function selectSensorNode(nodeId, panMap = false) {
    const node = state.nodes[nodeId];
    if (!node) return;
    state.selectedNodeId = node.id;
    if (node.blockId && blockById.has(node.blockId)) state.selectedBlockId = node.blockId;
    state.simTargetPitch = node.pitch;
    state.simTargetRoll = node.roll;
    syncSlidersFromState();
    if (panMap) {
      const wp = sensorWorld.get(node.id);
      if (wp) focusCameraOnWorldPoint(wp.x, wp.y, 3.0);
    }
    renderAll();
  }

  function getWorstGlobalStatus() {
    const nodes = Object.values(state.nodes);
    if (nodes.some((n) => n.status === 'BAHAYA')) return 'BAHAYA';
    if (nodes.some((n) => n.status === 'WASPADA')) return 'WASPADA';
    return 'NORMAL';
  }

  function renderBanner() {
    const worst = getWorstGlobalStatus();
    el.alertBanner.className = `status-strip status-${worst.toLowerCase()}`;
    el.globalStatusBadge.className = `status-chip status-${worst.toLowerCase()}`;
    el.globalStatusBadge.textContent = STATUS_DISPLAY[worst] || worst;

    const alarmNodes = Object.values(state.nodes).filter((n) => n.status === 'BAHAYA');
    if (!alarmNodes.length || alarmNodes.some((n) => !state.activeDangerIds.has(n.id))) {
      state.acknowledgedDanger = false;
    }
    state.activeDangerIds = new Set(alarmNodes.map((n) => n.id));

    const ackActive = worst === 'BAHAYA' && state.acknowledgedDanger;
    el.ackState.hidden = !ackActive;
    el.ackState.textContent = ackActive ? 'ACKNOWLEDGED · ACTIVE' : '';

    if (worst === 'BAHAYA') {
      const list = alarmNodes.map((n) => `${n.id} (${n.kmCode})`).join(', ');
      el.globalStatusDesc.textContent = `Alarm threshold (≥ 5.00°) exceeded at ${list}. Hold approaching trains.`;
      el.btnAck.classList.toggle('hidden', state.acknowledgedDanger);
      playAlarmTone();
    } else if (worst === 'WASPADA') {
      const list = Object.values(state.nodes)
        .filter((n) => n.status === 'WASPADA')
        .map((n) => `${n.id} (${n.kmCode})`)
        .join(', ');
      el.globalStatusDesc.textContent = `Caution threshold (≥ 2.00°) reached at ${list}.`;
      el.btnAck.classList.add('hidden');
    } else {
      el.globalStatusDesc.textContent = `All ${Object.keys(state.nodes).length} DAOP 2 slope modules are within normal limits.`;
      el.btnAck.classList.add('hidden');
    }
  }

  function renderBlockBar() {
    const blk = blockById.get(state.selectedBlockId) || DATA.ROUTE_BLOCKS[0];
    el.blkName.textContent = blk.name;
    el.blkId.textContent = blk.id;
    el.blkKm.textContent = blk.kmRange;
    el.blkTrack.textContent = `${blk.isDoubleTrack ? 'Double' : 'Single'} · ${blk.grade === 'mountain' ? 'Mountain' : 'Flat'}`;
    el.blkTrack.className = blk.isDoubleTrack ? 'rs-badge rs-cobalt' : 'rs-badge rs-orange';
    el.blkSpeed.textContent = `${blk.maxSpeedKmh} km/h`;
    el.blkDist.textContent = `${blk.distanceKm.toFixed(1)} km`;
  }

  function renderActiveNodeRail() {
    const node = state.nodes[state.selectedNodeId];
    if (!node) return;
    el.activeNodeHeading.textContent = node.id;
    el.railKmBadge.textContent = node.kmCode;
    el.railElevBadge.textContent = `+${node.elevM} m`;
    el.railStatusBadge.className = `status-chip status-${node.status.toLowerCase()}`;
    el.railStatusBadge.textContent = STATUS_DISPLAY[node.status] || node.status;
    el.railNodeSector.textContent = node.loc;
    el.railDelta.textContent = `${node.delta.toFixed(2)}°`;
    el.railDelta.style.color = STATUS_COLORS[node.status] || '#1b2a41';
    el.railPitch.textContent = `${node.pitch.toFixed(2)}°`;
    el.railRoll.textContent = `${node.roll.toFixed(2)}°`;
    el.railVcap.textContent = `${node.vcap.toFixed(2)} V`;
    el.railMcu.textContent = node.txActive ? 'TX' : 'SLEEP';
  }

  function renderSensorList() {
    const focusedId = document.activeElement?.dataset?.sensorId;
    let refocusEl = null;

    el.sensorList.replaceChildren();
    Object.values(state.nodes).forEach((node) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'listitem');
      btn.dataset.sensorId = node.id;
      btn.className = `sensor-row status-${node.status.toLowerCase()}${node.id === state.selectedNodeId ? ' selected' : ''}`;

      const statusText = STATUS_DISPLAY[node.status] || node.status;
      btn.innerHTML = `
        <span class="sensor-row-top">
          <span class="sensor-row-id"></span>
          <span class="sensor-row-km"></span>
          <span class="status-chip status-${node.status.toLowerCase()}">${statusText}</span>
        </span>
        <span class="sensor-row-sector"></span>
        <span class="sensor-row-metrics">
          <span class="sensor-row-delta"></span>
          <span class="sensor-row-vcap"></span>
        </span>
      `;
      btn.querySelector('.sensor-row-id').textContent = node.id;
      btn.querySelector('.sensor-row-km').textContent = node.kmCode;
      btn.querySelector('.sensor-row-sector').textContent = node.loc;
      const deltaEl = btn.querySelector('.sensor-row-delta');
      deltaEl.textContent = `${node.delta.toFixed(2)}°`;
      deltaEl.style.color = STATUS_COLORS[node.status] || '#1b2a41';
      btn.querySelector('.sensor-row-vcap').textContent = `${node.vcap.toFixed(2)} V`;

      btn.addEventListener('click', () => selectSensorNode(node.id, true));
      el.sensorList.appendChild(btn);
      if (focusedId === node.id) refocusEl = btn;
    });

    if (refocusEl) refocusEl.focus({ preventScroll: true });
  }

  function renderChannelSelect() {
    const nodes = Object.values(state.nodes);
    if (
      el.channelSelect.options.length !== nodes.length ||
      nodes.some((n, i) => el.channelSelect.options[i].value !== n.id)
    ) {
      el.channelSelect.replaceChildren(...nodes.map((n) => new Option(`${n.id} · ${n.kmCode}`, n.id)));
    }
    el.channelSelect.value = state.selectedNodeId;
  }

  function renderInspector() {
    const node = state.nodes[state.selectedNodeId];
    if (!node) return;
    el.selectedNodeTitle.textContent = `${node.id} · ${node.loc}`;
    el.selectedNodeKm.textContent = node.kmCode;
    el.selectedNodeElev.textContent = `+${node.elevM} m`;
    el.nodeStatusPill.className = `status-chip status-${node.status.toLowerCase()}`;
    el.nodeStatusPill.textContent = STATUS_DISPLAY[node.status] || node.status;
    el.detailDelta.textContent = `${node.delta.toFixed(2)}°`;
    el.detailDelta.style.color = STATUS_COLORS[node.status] || '#1b2a41';
    el.detailPitch.textContent = `${node.pitch.toFixed(2)}°`;
    el.detailRoll.textContent = `${node.roll.toFixed(2)}°`;
    el.detailVcap.textContent = `${node.vcap.toFixed(2)} V (${vcapToPercent(node.vcap)}%)`;
    el.detailLastTx.textContent = node.lastTxTime;

    const visualAngle = Math.max(-24, Math.min(24, node.pitch * 2.2));
    el.slopeAssembly.setAttribute('transform', `rotate(${visualAngle.toFixed(1)} 140 64)`);
  }

  function renderPipeline() {
    const node = state.nodes[state.selectedNodeId];
    if (!node) return;
    const capPct = vcapToPercent(node.vcap);

    el.valHarvestPower.textContent = node.harvestMw.toFixed(1);
    el.subHarvester.textContent = node.harvestMw > 2 ? `${state.energyCfg.harvesterTier.toUpperCase()} · Active` : 'Standby';
    el.valVcap.textContent = node.vcap.toFixed(2);
    el.capBarFill.style.width = `${capPct}%`;
    el.subSupercap.textContent = node.vcap >= 3.5 ? `${capPct}% · ${state.energyCfg.capacitanceF.toFixed(2)} F` : `${capPct}% · Low`;
    el.valMcuMode.textContent = node.mcuMode;
    el.subMcu.textContent = node.txActive ? 'Active TX' : '15 µA · Sleep';
    el.valDeltaTilt.textContent = node.delta.toFixed(2);
    el.subAccel.textContent = `P ${node.pitch.toFixed(2)}° · R ${node.roll.toFixed(2)}°`;
    const radioLabel = ENERGY.RADIO_PROFILES[state.energyCfg.radioId]?.shortLabel || 'Wi-Fi';
    el.valTxState.textContent = node.txActive ? `${radioLabel} TX` : 'OFF';
    el.subTx.textContent = `Δ ≥ ${state.deadband.toFixed(2)}°`;

    const all = Object.values(state.nodes);
    const totalTx = all.reduce((acc, n) => acc + n.txCount, 0);
    const totalSaved = all.reduce((acc, n) => acc + n.savedCount, 0);
    const totalCycles = totalTx + totalSaved;
    const savedPct = totalCycles > 0 ? ((totalSaved / totalCycles) * 100).toFixed(1) : '0.0';

    el.kpiTotalCycles.textContent = String(totalCycles);
    el.kpiTxSent.textContent = String(totalTx);
    el.kpiTxSaved.textContent = String(totalSaved);
    el.kpiPowerSavedPct.textContent = `${savedPct}%`;
    el.railSavedRate.textContent = `TX saved ${savedPct}%`;
  }

  // -------------------- LIGHT THEME TELEMETRY CHARTS --------------------
  function prepareChartCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  function drawChartGuide(ctx, x1, x2, y, color, label) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.setLineDash([3, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(x2, y);
    ctx.stroke();
    ctx.fillStyle = '#64748b';
    ctx.font = '600 9.5px "JetBrains Mono", monospace';
    ctx.fillText(label, 4, y + 3);
    ctx.restore();
  }

  function renderCharts() {
    if (state.activeDrawer !== 'inspector') return;
    const node = state.nodes[state.selectedNodeId];
    if (!node) return;
    const history = node.history;

    // Tilt chart
    {
      const { ctx, w, h } = prepareChartCanvas(el.tiltChart);
      const maxDeg = Math.max(8, ...history.map((p) => p.delta));
      const padL = 82, padR = 8, padT = 10, padB = 12;
      const plotW = Math.max(1, w - padL - padR);
      const plotH = Math.max(1, h - padT - padB);
      const yOf = (d) => padT + plotH - (Math.min(maxDeg, Math.max(0, d)) / maxDeg) * plotH;

      ctx.fillStyle = 'rgba(200, 30, 43, 0.06)';
      ctx.fillRect(padL, padT, plotW, yOf(THRESHOLD_ALARM) - padT);
      ctx.fillStyle = 'rgba(236, 125, 0, 0.08)';
      ctx.fillRect(padL, yOf(THRESHOLD_ALARM), plotW, yOf(THRESHOLD_CAUTION) - yOf(THRESHOLD_ALARM));

      drawChartGuide(ctx, padL, padL + plotW, yOf(THRESHOLD_ALARM), '#c81e2b', '5.0° Alarm');
      drawChartGuide(ctx, padL, padL + plotW, yOf(THRESHOLD_CAUTION), '#ec7d00', '2.0° Caution');
      drawChartGuide(ctx, padL, padL + plotW, yOf(0), '#cbd5e1', '0.0°');

      if (history.length >= 2) {
        ctx.beginPath();
        ctx.strokeStyle = '#005a9c';
        ctx.lineWidth = 2.2;
        history.forEach((pt, idx) => {
          const x = padL + ((MAX_HISTORY - history.length + idx) / (MAX_HISTORY - 1)) * plotW;
          const y = yOf(pt.delta);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();

        history.forEach((pt, idx) => {
          if (!pt.tx) return;
          const x = padL + ((MAX_HISTORY - history.length + idx) / (MAX_HISTORY - 1)) * plotW;
          const y = yOf(pt.delta);
          ctx.beginPath();
          ctx.arc(x, y, 4, 0, Math.PI * 2);
          ctx.fillStyle =
            pt.delta >= THRESHOLD_ALARM ? '#c81e2b' : pt.delta >= THRESHOLD_CAUTION ? '#ec7d00' : '#2ea44f';
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.4;
          ctx.stroke();
        });
      }
    }

      // Vcap chart
    {
      const { ctx, w, h } = prepareChartCanvas(el.vcapChart);
      const minV = 3.0, maxV = 5.6;
      const padL = 82, padR = 8, padT = 10, padB = 12;
      const plotW = Math.max(1, w - padL - padR);
      const plotH = Math.max(1, h - padT - padB);
      const yOf = (v) => padT + plotH - ((Math.min(maxV, Math.max(minV, v)) - minV) / (maxV - minV)) * plotH;

      drawChartGuide(ctx, padL, padL + plotW, yOf(5.5), '#cbd5e1', '5.5 V Max');
      drawChartGuide(ctx, padL, padL + plotW, yOf(3.5), '#ec7d00', '3.5 V Min');

      if (history.length >= 2) {
        ctx.beginPath();
        ctx.strokeStyle = '#2ea44f';
        ctx.lineWidth = 2.2;
        history.forEach((pt, idx) => {
          const x = padL + ((MAX_HISTORY - history.length + idx) / (MAX_HISTORY - 1)) * plotW;
          const y = yOf(pt.vcap);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
      }
    }
  }

  function renderLogs() {
    el.logCountBadge.textContent = String(state.logs.length);
    el.logTableBody.replaceChildren();
    if (state.logs.length === 0) {
      el.logTableBody.innerHTML = '<tr><td colspan="10" class="empty-cell">No transmission records.</td></tr>';
      return;
    }

    state.logs.forEach((row) => {
      const tr = document.createElement('tr');
      const statusText = STATUS_DISPLAY[row.status] || row.status;
      tr.innerHTML = `
        <td class="mono"></td>
        <td class="mono"><strong></strong></td>
        <td class="mono"></td>
        <td></td>
        <td class="mono"></td>
        <td class="mono"></td>
        <td class="mono"><strong></strong></td>
        <td class="mono"></td>
        <td><span class="status-chip status-${row.status.toLowerCase()}">${statusText}</span></td>
        <td><span class="rs-badge rs-cobalt mono"></span></td>
      `;
      const tds = tr.querySelectorAll('td');
      tds[0].textContent = row.time;
      tds[1].querySelector('strong').textContent = row.id;
      tds[2].textContent = row.kmCode || '—';
      tds[3].textContent = row.loc;
      tds[4].textContent = `${row.pitch}°`;
      tds[5].textContent = `${row.roll}°`;
      tds[6].querySelector('strong').textContent = `${row.delta}°`;
      tds[7].textContent = `${row.vcap} V`;
      tds[9].querySelector('span').textContent = row.reason;
      el.logTableBody.appendChild(tr);
    });
  }

  // -------------------- INTEGRATED ENERGY & SENSOR SIMULATOR --------------------
  function initEnergySimulatorControls() {
    // 1. Use-case preset buttons
    el.simUseCaseBtns.replaceChildren();
    ENERGY.USE_CASE_PRESETS.forEach((preset) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'usecase-btn';
      btn.dataset.usecaseId = preset.id;
      btn.innerHTML = `<span></span><span class="uc-tag"></span>`;
      btn.querySelector('span').textContent = preset.label;
      btn.querySelector('.uc-tag').textContent = preset.tag;
      btn.addEventListener('click', () => applyUseCasePreset(preset.id));
      el.simUseCaseBtns.appendChild(btn);
    });

    // 2. Local DAOP 2 corridor dropdown
    el.simCorridorSelect.replaceChildren(
      ...Object.values(ENERGY.CORRIDOR_PROFILES).map((c) => new Option(c.label, c.id))
    );

    // 3. Piezoelectric harvester tier dropdown
    el.simHarvesterTier.replaceChildren(
      ...Object.values(ENERGY.HARVESTER_TIERS).map((t) => new Option(t.label, t.id))
    );
  }

  function applyUseCasePreset(presetId) {
    const preset = ENERGY.USE_CASE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    state.activeUseCaseId = preset.id;
    state.energyCfg = { ...ENERGY.DEFAULT_CONFIG, ...preset.config };
    state.simTargetPitch = preset.config.pitchDeg;
    state.simTargetRoll = preset.config.rollDeg;
    state.simVibNoiseG = preset.config.vibNoiseG ?? 0.01;

    // Also switch active sensor node to match the preset's local DAOP 2 corridor if available
    const prof = ENERGY.CORRIDOR_PROFILES[state.energyCfg.corridorId];
    if (prof?.nodeIds?.length && !prof.nodeIds.includes(state.selectedNodeId)) {
      selectSensorNode(prof.nodeIds[0], false);
    }

    syncEnergyControlsFromState();
    runSimulationStep(state.simTargetPitch, state.simTargetRoll);
    renderEnergySimulator();
  }

  function syncCorridorFromActiveNode() {
    const match = Object.values(ENERGY.CORRIDOR_PROFILES).find((p) =>
      p.nodeIds.includes(state.selectedNodeId)
    );
    if (!match) return;
    state.activeUseCaseId = null;
    state.energyCfg.corridorId = match.id;
    state.energyCfg.trainsPerDay = match.trainsPerDay;
    state.energyCfg.maxGapMin = match.maxGapMin;
    syncEnergyControlsFromState();
    renderEnergySimulator();
  }

  function syncEnergyControlsFromState() {
    const c = state.energyCfg;
    el.simCorridorSelect.value = c.corridorId;
    el.simTrainsSlider.value = c.trainsPerDay;
    el.simTrainsVal.textContent = `${c.trainsPerDay} KA`;

    el.simHarvesterTier.value = c.harvesterTier;
    el.simHarvPowerSlider.value = Math.min(300, c.harvesterPowerMw);
    el.simHarvPowerVal.textContent =
      c.harvesterPowerMw < 1 ? `${(c.harvesterPowerMw * 1000).toFixed(0)} µW` : `${Number(c.harvesterPowerMw).toFixed(1)} mW`;

    el.simVibDurSlider.value = c.vibDurationS;
    el.simVibDurVal.textContent = `${c.vibDurationS} s`;
    el.simEtaSlider.value = c.convEfficiencyPct;
    el.simEtaVal.textContent = `${c.convEfficiencyPct}%`;
    el.simCapSlider.value = c.capacitanceF;
    el.simCapVal.textContent = `${Number(c.capacitanceF).toFixed(2)} F`;
    el.simLeakSlider.value = c.leakageUw;
    el.simLeakVal.textContent = `${c.leakageUw} µW`;

    el.simReadIntSlider.value = Math.min(180, c.readIntervalS);
    el.simReadIntVal.textContent = `${c.readIntervalS} s`;
    el.simTxIntSlider.value = Math.max(1, Math.min(120, Math.round(c.txIntervalMin)));
    el.simTxIntVal.textContent = c.txIntervalMin < 1 ? `${Math.round(c.txIntervalMin * 60)} s` : `${Math.round(c.txIntervalMin)} min`;
    el.simEventTxSlider.value = c.eventTxPerDay;
    el.simEventTxVal.textContent = `${c.eventTxPerDay} daily`;
    el.simDeadbandSlider.value = state.deadband;
    el.simDeadbandVal.textContent = `${state.deadband.toFixed(2)}°`;

    el.simNoiseSlider.value = state.simVibNoiseG;
    el.simNoiseVal.textContent = `${Number(state.simVibNoiseG).toFixed(2)} g`;

    el.simScenarioBtns.forEach((b) => b.classList.toggle('active', b.dataset.scen === c.scenarioId));
    el.simRadioBtns.forEach((b) => b.classList.toggle('active', b.dataset.radio === c.radioId));
    el.simUseCaseBtns.querySelectorAll('.usecase-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.usecaseId === state.activeUseCaseId);
    });
    syncSlidersFromState();
  }

  function renderEnergyChart() {
    if (state.activeDrawer !== 'simulator' || !el.energyBalanceChart || !state.energyResult) return;
    const res = state.energyResult;
    const { ctx, w, h } = prepareChartCanvas(el.energyBalanceChart);
    const padL = 56, padR = 10, padT = 12, padB = 22;
    const plotW = Math.max(1, w - padL - padR);
    const plotH = Math.max(1, h - padT - padB);

    const vMinAxis = 3.2;
    const vMaxAxis = 5.65;
    const xOf = (min) => padL + (Math.max(0, Math.min(1440, min)) / 1440) * plotW;
    const yOf = (v) => padT + plotH - ((Math.max(vMinAxis, Math.min(vMaxAxis, v)) - vMinAxis) / (vMaxAxis - vMinAxis)) * plotH;

    // 1. Shade night headway gap (00:00 -> first train & 23:35 -> 24:00)
    const gapEndMin = res.passTimesMin.length ? res.passTimesMin[0] : 1440;
    ctx.fillStyle = 'rgba(236, 125, 0, 0.08)';
    ctx.fillRect(xOf(0), padT, xOf(gapEndMin) - xOf(0), plotH);
    if (res.passTimesMin.length) {
      ctx.fillRect(xOf(1415), padT, xOf(1440) - xOf(1415), plotH);
    }

    // 2. Shade brownout zone below V_min (3.5 V)
    ctx.fillStyle = 'rgba(200, 30, 43, 0.08)';
    ctx.fillRect(padL, yOf(res.storage.vMin), plotW, padT + plotH - yOf(res.storage.vMin));

    // 3. Voltage guide lines
    drawChartGuide(ctx, padL, padL + plotW, yOf(res.storage.vMax), '#94a3b8', `${res.storage.vMax.toFixed(1)} V`);
    drawChartGuide(ctx, padL, padL + plotW, yOf(4.5), '#cbd5e1', '4.5 V');
    drawChartGuide(ctx, padL, padL + plotW, yOf(res.storage.vMin), '#c81e2b', `${res.storage.vMin.toFixed(1)} V`);

    // 4. Time axis ticks (00:00, 06:00, 12:00, 18:00, 24:00)
    ctx.fillStyle = '#64748b';
    ctx.font = '600 9px "JetBrains Mono", monospace';
    [0, 360, 720, 1080, 1440].forEach((m) => {
      const tx = xOf(m);
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.55)';
      ctx.beginPath();
      ctx.moveTo(tx, padT);
      ctx.lineTo(tx, padT + plotH);
      ctx.stroke();
      const lbl = `${String(m / 60).padStart(2, '0')}:00`;
      ctx.fillText(lbl, m === 1440 ? tx - 28 : tx - 12, h - 6);
    });

    // 5. Train harvest pulse markers along bottom axis
    ctx.strokeStyle = 'rgba(236, 125, 0, 0.72)';
    ctx.lineWidth = 1.5;
    res.passTimesMin.forEach((m) => {
      const tx = xOf(m);
      ctx.beginPath();
      ctx.moveTo(tx, padT + plotH - 7);
      ctx.lineTo(tx, padT + plotH);
      ctx.stroke();
    });

    // 6. Supercapacitor Voltage V(t) curve (Cobalt when healthy, Vermilion during deficit)
    if (res.trace.length >= 2) {
      ctx.lineWidth = 2.1;
      for (let i = 1; i < res.trace.length; i++) {
        const a = res.trace[i - 1];
        const b = res.trace[i];
        ctx.beginPath();
        ctx.strokeStyle = b.deficit || b.voltage <= res.storage.vMin + 0.02 ? '#c81e2b' : '#005a9c';
        ctx.moveTo(xOf(a.min), yOf(a.voltage));
        ctx.lineTo(xOf(b.min), yOf(b.voltage));
        ctx.stroke();
      }
    }
  }

  function renderEnergySimulator() {
    const res = ENERGY.simulateEnergy(state.energyCfg);
    state.energyResult = res;

    // Corridor & stage ratio badges
    el.simCorridorMeta.textContent = `${res.harvest.trainsPerDay} KA · ${res.storage.maxGapMin} min gap`;
    el.simStageRatio.textContent = `1 TX = ${Math.round(res.stage.txToReadRatio)} reads`;

    // Slope vibration gate check
    const vec = ENERGY.evaluateSlopeVector(state.simTargetPitch, state.simTargetRoll, state.simVibNoiseG);
    el.simFilterBadge.textContent = vec.vibrationRejected ? 'FILTERED > 0.05 g' : 'GATE PASS';
    el.simFilterBadge.className = vec.vibrationRejected ? 'rs-badge rs-orange mono' : 'rs-badge rs-normal mono';
    el.simConfirmBadge.textContent = vec.vibrationRejected ? 'HOLD 0/3' : '3× CONFIRMED';

    // Verdict & KPI tiles
    const toneClass = `status-${res.verdictTone}`;
    el.simVerdictBadge.className = `status-chip ${toneClass}`;
    el.simVerdictBadge.textContent = res.verdict;

    const covStr = res.harvest.trainsPerDay === 0 ? `${res.storage.autonomyHours.toFixed(1)} h` : `${Math.round(res.harvest.coveragePct)}%`;
    el.simVerdictNavPill.textContent = covStr;
    el.simKpiCoverage.textContent = `${Math.round(res.harvest.coveragePct)}%`;
    el.simKpiCoverage.className =
      res.verdictTone === 'normal'
        ? 'mono text-emerald'
        : res.verdictTone === 'waspada'
        ? 'mono text-orange'
        : 'mono text-danger';

    el.simKpiHarvest.textContent =
      res.harvest.totalDayJ < 1 ? `${res.harvest.totalDayJ.toFixed(3)} J` : `${res.harvest.totalDayJ.toFixed(1)} J`;
    el.simKpiDemand.textContent =
      res.demand.totalDayJ >= 1000 ? `${Math.round(res.demand.totalDayJ)} J` : `${res.demand.totalDayJ.toFixed(1)} J`;
    el.simKpiAutonomy.textContent = `${res.storage.autonomyHours.toFixed(1)} h`;
    el.simKpiMinCap.textContent = `${res.storage.minCapRequiredF.toFixed(2)} F`;
    el.simKpiUsableCap.textContent = `${res.storage.usableCapJ.toFixed(2)} J`;

    // Stacked demand breakdown bar
    const tot = Math.max(0.001, res.demand.totalDayJ);
    const readPct = (res.demand.readJ / tot) * 100;
    const txPct = (res.demand.txJ / tot) * 100;
    const sleepPct = Math.max(0, 100 - readPct - txPct);
    el.barRead.style.width = `${readPct.toFixed(1)}%`;
    el.barTx.style.width = `${txPct.toFixed(1)}%`;
    el.barSleep.style.width = `${sleepPct.toFixed(1)}%`;
    el.simSplitRead.textContent = `Read ${res.demand.readJ.toFixed(1)} J`;
    el.simSplitTx.textContent = `TX ${res.demand.txJ.toFixed(1)} J`;
    el.simSplitSleep.textContent = `Sleep ${(res.demand.sleepJ + res.demand.leakageJ).toFixed(1)} J`;

    // Trace summary
    el.simTraceSummary.textContent =
      res.harvest.deficitJ > 0.05
        ? `Min ${res.storage.minVoltage24h.toFixed(2)} V · Deficit ${res.harvest.deficitJ.toFixed(1)} J`
        : `Min ${res.storage.minVoltage24h.toFixed(2)} V · Spill ${res.harvest.spilledJ.toFixed(1)} J`;

    // Scenario A-D live comparison matrix
    el.simMatrixBody.replaceChildren();
    res.scenarioMatrix.forEach((row) => {
      const tr = document.createElement('tr');
      tr.className = `clickable-row${row.id === state.energyCfg.scenarioId ? ' active-scen' : ''}`;
      const badge =
        res.harvest.trainsPerDay === 0
          ? `<span class="status-chip status-waspada">${row.autonomyHours.toFixed(1)} h</span>`
          : row.feasible
          ? '<span class="status-chip status-normal">SUFFICIENT</span>'
          : '<span class="status-chip status-bahaya">DEFICIT</span>';
      tr.innerHTML = `
        <td class="mono"><strong>${row.id}</strong></td>
        <td class="mono">${row.readIntervalS} s</td>
        <td>${row.txLabel}</td>
        <td class="mono">${row.demandDayJ >= 1000 ? Math.round(row.demandDayJ) : row.demandDayJ.toFixed(1)} J</td>
        <td class="mono"><strong>${Math.round(row.coveragePct)}%</strong></td>
        <td class="mono">${row.autonomyHours.toFixed(1)} h</td>
        <td>${badge}</td>
      `;
      tr.addEventListener('click', () => selectOperatingScenario(row.id));
      el.simMatrixBody.appendChild(tr);
    });

    renderEnergyChart();
  }

  function selectOperatingScenario(scenId) {
    const sc = ENERGY.OPERATING_SCENARIOS[scenId];
    if (!sc) return;
    state.activeUseCaseId = null;
    state.energyCfg.scenarioId = sc.id;
    state.energyCfg.readIntervalS = sc.readIntervalS;
    state.energyCfg.txIntervalMin = sc.txIntervalMin;
    syncEnergyControlsFromState();
    renderEnergySimulator();
  }

  function renderAll() {
    renderBanner();
    renderBlockBar();
    renderActiveNodeRail();
    renderSensorList();
    renderChannelSelect();
    renderInspector();
    renderPipeline();
    renderCharts();
    renderLogs();
    renderEnergySimulator();
    if (state.activeDrawer === 'gapeka') renderGapekaTable();
  }

  // -------------------- SIMULATOR & UTILITY HANDLERS --------------------
  function syncSlidersFromState() {
    el.simPitchSlider.value = state.simTargetPitch;
    el.simRollSlider.value = state.simTargetRoll;
    el.simPitchVal.textContent = `${Number(state.simTargetPitch).toFixed(2)}°`;
    el.simRollVal.textContent = `${Number(state.simTargetRoll).toFixed(2)}°`;
  }

  el.channelSelect.addEventListener('change', () => selectSensorNode(el.channelSelect.value, true));
  el.btnSyncNodeCorridor.addEventListener('click', syncCorridorFromActiveNode);

  el.simCorridorSelect.addEventListener('change', (ev) => {
    const prof = ENERGY.CORRIDOR_PROFILES[ev.target.value];
    if (!prof) return;
    state.activeUseCaseId = null;
    state.energyCfg.corridorId = prof.id;
    state.energyCfg.trainsPerDay = prof.trainsPerDay;
    state.energyCfg.maxGapMin = prof.maxGapMin;
    syncEnergyControlsFromState();
    renderEnergySimulator();
  });

  el.simTrainsSlider.addEventListener('input', (ev) => {
    state.activeUseCaseId = null;
    state.energyCfg.trainsPerDay = parseInt(ev.target.value, 10);
    el.simTrainsVal.textContent = `${state.energyCfg.trainsPerDay} KA`;
    renderEnergySimulator();
  });

  el.simHarvesterTier.addEventListener('change', (ev) => {
    const tier = ENERGY.HARVESTER_TIERS[ev.target.value];
    if (!tier) return;
    state.activeUseCaseId = null;
    state.energyCfg.harvesterTier = tier.id;
    state.energyCfg.harvesterPowerMw = tier.powerMw;
    syncEnergyControlsFromState();
    renderEnergySimulator();
  });

  el.simHarvPowerSlider.addEventListener('input', (ev) => {
    state.activeUseCaseId = null;
    state.energyCfg.harvesterTier = 'custom';
    state.energyCfg.harvesterPowerMw = parseFloat(ev.target.value);
    el.simHarvesterTier.value = 'custom';
    el.simHarvPowerVal.textContent = `${state.energyCfg.harvesterPowerMw.toFixed(1)} mW`;
    renderEnergySimulator();
  });

  el.simVibDurSlider.addEventListener('input', (ev) => {
    state.activeUseCaseId = null;
    state.energyCfg.vibDurationS = parseInt(ev.target.value, 10);
    el.simVibDurVal.textContent = `${state.energyCfg.vibDurationS} s`;
    renderEnergySimulator();
  });

  el.simEtaSlider.addEventListener('input', (ev) => {
    state.activeUseCaseId = null;
    state.energyCfg.convEfficiencyPct = parseInt(ev.target.value, 10);
    el.simEtaVal.textContent = `${state.energyCfg.convEfficiencyPct}%`;
    renderEnergySimulator();
  });

  el.simCapSlider.addEventListener('input', (ev) => {
    state.activeUseCaseId = null;
    state.energyCfg.capacitanceF = parseFloat(ev.target.value);
    el.simCapVal.textContent = `${state.energyCfg.capacitanceF.toFixed(2)} F`;
    renderEnergySimulator();
    renderPipeline();
  });

  el.simLeakSlider.addEventListener('input', (ev) => {
    state.activeUseCaseId = null;
    state.energyCfg.leakageUw = parseInt(ev.target.value, 10);
    el.simLeakVal.textContent = `${state.energyCfg.leakageUw} µW`;
    renderEnergySimulator();
  });

  el.simScenarioBtns.forEach((btn) => {
    btn.addEventListener('click', () => selectOperatingScenario(btn.dataset.scen));
  });

  el.simRadioBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeUseCaseId = null;
      state.energyCfg.radioId = btn.dataset.radio;
      syncEnergyControlsFromState();
      renderEnergySimulator();
      renderPipeline();
    });
  });

  el.simReadIntSlider.addEventListener('input', (ev) => {
    state.activeUseCaseId = null;
    state.energyCfg.scenarioId = null;
    state.energyCfg.readIntervalS = parseInt(ev.target.value, 10);
    el.simReadIntVal.textContent = `${state.energyCfg.readIntervalS} s`;
    el.simScenarioBtns.forEach((b) => b.classList.remove('active'));
    renderEnergySimulator();
  });

  el.simTxIntSlider.addEventListener('input', (ev) => {
    state.activeUseCaseId = null;
    state.energyCfg.scenarioId = null;
    state.energyCfg.txIntervalMin = parseInt(ev.target.value, 10);
    el.simTxIntVal.textContent = `${state.energyCfg.txIntervalMin} min`;
    el.simScenarioBtns.forEach((b) => b.classList.remove('active'));
    renderEnergySimulator();
  });

  el.simEventTxSlider.addEventListener('input', (ev) => {
    state.activeUseCaseId = null;
    state.energyCfg.eventTxPerDay = parseInt(ev.target.value, 10);
    el.simEventTxVal.textContent = `${state.energyCfg.eventTxPerDay} daily`;
    renderEnergySimulator();
  });

  el.simDeadbandSlider.addEventListener('input', (ev) => {
    state.deadband = parseFloat(ev.target.value);
    el.simDeadbandVal.textContent = `${state.deadband.toFixed(2)}°`;
    renderPipeline();
  });

  el.simPitchSlider.addEventListener('input', (ev) => {
    state.simTargetPitch = parseFloat(ev.target.value);
    el.simPitchVal.textContent = `${state.simTargetPitch.toFixed(2)}°`;
    runSimulationStep(state.simTargetPitch, state.simTargetRoll);
  });

  el.simRollSlider.addEventListener('input', (ev) => {
    state.simTargetRoll = parseFloat(ev.target.value);
    el.simRollVal.textContent = `${state.simTargetRoll.toFixed(2)}°`;
    runSimulationStep(state.simTargetPitch, state.simTargetRoll);
  });

  el.simNoiseSlider.addEventListener('input', (ev) => {
    state.simVibNoiseG = parseFloat(ev.target.value);
    el.simNoiseVal.textContent = `${state.simVibNoiseG.toFixed(2)} g`;
    renderEnergySimulator();
  });

  document.querySelectorAll('.btn-preset[data-pitch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.simTargetPitch = parseFloat(btn.dataset.pitch);
      state.simTargetRoll = parseFloat(btn.dataset.roll);
      syncSlidersFromState();
      runSimulationStep(state.simTargetPitch, state.simTargetRoll);
    });
  });

  el.btnResetBaseline.addEventListener('click', () => {
    state.simTargetPitch = 0;
    state.simTargetRoll = 0;
    state.simVibNoiseG = 0.01;
    el.simNoiseSlider.value = 0.01;
    el.simNoiseVal.textContent = '0.01 g';
    syncSlidersFromState();
    runSimulationStep(0, 0);
  });

  el.btnSound.addEventListener('click', () => {
    state.soundEnabled = !state.soundEnabled;
    el.btnSound.setAttribute('aria-pressed', String(state.soundEnabled));
    el.soundState.textContent = state.soundEnabled ? 'ON' : 'OFF';
  });

  el.btnAck.addEventListener('click', () => {
    state.acknowledgedDanger = true;
    renderBanner();
  });

  el.btnClearLogs.addEventListener('click', () => {
    state.logs = [];
    renderLogs();
    if (state.backendOnline) {
      fetch('/api/logs/clear', {
        method: 'POST',
        headers: { 'ngrok-skip-browser-warning': 'true' },
      }).catch(() => {});
    }
  });

  el.btnExportCsv.addEventListener('click', () => {
    const header =
      'Time_UTC07,Node_ID,KM_Code,Route_Block,Pitch_deg,Roll_deg,Deviation_deg,Supercapacitor_V,State,TX_Trigger\n';
    const rows = state.logs
      .map((r) => `"${r.time}","${r.id}","${r.kmCode || ''}","${r.loc}",${r.pitch},${r.roll},${r.delta},${r.vcap},"${STATUS_DISPLAY[r.status] || r.status}","${r.reason}"`)
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `railsafe_daop2_telemetry_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  });

  // -------------------- LIVE BACKEND CONNECTION (SSE) --------------------
  async function connectBackend() {
    if (window.location.protocol === 'file:') return;
    try {
      const res = await fetch('/api/state', { headers: { 'ngrok-skip-browser-warning': 'true' } });
      if (!res.ok) return;
      const data = await res.json();
      state.backendOnline = true;
      el.connBadge.classList.remove('offline');
      el.connBadge.classList.add('online');
      el.connText.textContent = 'LIVE SSE';

      if (data.nodes && typeof data.nodes === 'object') {
        Object.entries(data.nodes).forEach(([k, v]) => {
          if (state.nodes[k]) {
            state.nodes[k] = {
              ...state.nodes[k],
              pitch: Number(v.pitch ?? state.nodes[k].pitch),
              roll: Number(v.roll ?? state.nodes[k].roll),
              delta: Number(v.delta ?? state.nodes[k].delta),
              vcap: Number(v.vcap ?? state.nodes[k].vcap),
              status: v.status || evalStatus(Number(v.delta ?? state.nodes[k].delta)),
              txCount: Number(v.txCount ?? v.tx_count ?? state.nodes[k].txCount),
              savedCount: Number(v.savedCount ?? v.saved_count ?? state.nodes[k].savedCount),
              lastTxTime: String(v.lastTxTime || state.nodes[k].lastTxTime).replace(/\./g, ':'),
            };
          }
        });
        el.simAutoTick.checked = false;
      }

      if (Array.isArray(data.logs)) {
        state.logs = data.logs.slice(0, MAX_LOGS).map((row) => ({
          ...row,
          time: String(row.time || '').replace(/\./g, ':'),
          kmCode: state.nodes[row.id]?.kmCode || row.kmCode || '—',
        }));
      }

      const active = state.nodes[state.selectedNodeId];
      if (active) {
        state.simTargetPitch = active.pitch;
        state.simTargetRoll = active.roll;
        syncSlidersFromState();
      }
      renderAll();

      const sse = new EventSource('/api/stream');
      sse.onopen = () => {
        state.backendOnline = true;
        el.connBadge.classList.remove('offline');
        el.connBadge.classList.add('online');
        el.connText.textContent = 'LIVE SSE';
      };
      sse.onmessage = (ev) => {
        try { applyIncomingPacket(JSON.parse(ev.data), true); } catch (_) {}
      };
      sse.onerror = () => {
        el.connBadge.classList.remove('online');
        el.connBadge.classList.add('offline');
        el.connText.textContent = 'RECONNECTING';
      };
    } catch (_) {
      state.backendOnline = false;
    }
  }

  // -------------------- INITIALIZATION --------------------
  el.liveClock.textContent = formatIsoClock();
  setInterval(() => {
    el.liveClock.textContent = formatIsoClock();
  }, 1000);

  setInterval(() => {
    if (el.simAutoTick.checked) runSimulationStep();
  }, 2200);

  pushLog({
    time: formatIsoTimeOnly(),
    id: 'CH-01',
    kmCode: state.nodes['CH-01'].kmCode,
    loc: state.nodes['CH-01'].loc,
    pitch: state.nodes['CH-01'].pitch.toFixed(2),
    roll: state.nodes['CH-01'].roll.toFixed(2),
    delta: state.nodes['CH-01'].delta.toFixed(2),
    vcap: state.nodes['CH-01'].vcap.toFixed(2),
    status: state.nodes['CH-01'].status,
    reason: 'BOOT_INIT',
  });

  initEnergySimulatorControls();
  syncEnergyControlsFromState();
  activeTrainSnapshots = evaluateActiveTrains(state.gapekaSimMinutes);
  renderAll();
  updateGapekaBadges();
  fitCameraToCorridor('all', true);
  startMapLoop();

  const resizeObserver = new ResizeObserver(() => {
    if (state.activeDrawer === 'inspector') renderCharts();
    if (state.activeDrawer === 'simulator') renderEnergyChart();
  });
  resizeObserver.observe(el.mapViewport);
  resizeObserver.observe(el.tiltChart);
  resizeObserver.observe(el.vcapChart);
  resizeObserver.observe(el.energyBalanceChart);

  connectBackend();
})();
