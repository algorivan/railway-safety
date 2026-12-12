/**
 * RAILSAFE-EH — DAOP 2 Bandung Single-Page Slope Monitoring Console
 *
 * - Renders DAOP 2 Bandung stations, route blocks (petak rute), KM+ chainage,
 *   and slope sensor modules on an interactive HTML5 canvas derived from the
 *   Railway Manager isometric canvas map projection and Catmull-Rom splines.
 * - Provides navbar-driven expand/collapse tool drawers without leaving the
 *   primary monitoring screen.
 * - Connects automatically to the RAILSAFE backend (/api/state, /api/stream,
 *   /api/telemetry, /api/logs/clear) when served over HTTP(S), with automatic
 *   fallback to the local ESP32 deadband simulation.
 */
(() => {
  'use strict';

  const DATA = window.RAILSAFE_DAOP2;
  if (!DATA) return;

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
    NORMAL: '#22c55e',
    WASPADA: '#f59e0b',
    BAHAYA: '#ef4444',
  };

  const DRAWER_META = {
    inspector: {
      code: '01',
      title: 'Channel Inspector',
      summary: 'Review angular deviation, pitch, roll, and trend charts for the active sensor module.',
    },
    pipeline: {
      code: '02',
      title: 'MCU Power Pipeline',
      summary: 'Monitor energy harvesting, supercapacitor charge, ESP32 sleep state, and RF transmission efficiency.',
    },
    simulator: {
      code: '03',
      title: 'Sensor Simulator',
      summary: 'Inject prototype pitch, roll, vibration power, and deadband settings on the active sensor module.',
    },
    log: {
      code: '04',
      title: 'Event Log',
      summary: 'Audit transmitted packets and threshold state changes across all monitored DAOP 2 blocks.',
    },
    standards: {
      code: '05',
      title: 'Thresholds & Standards',
      summary: 'Reference prototype slope limits, KM+ notation, ISO/IEC Directives Part 2, and ISO 24495 guidance.',
    },
  };

  // -------------------- STATION & SPLINE GEOMETRY --------------------
  const stationById = new Map();
  const stationWorld = new Map();
  DATA.STATIONS.forEach((st) => {
    stationById.set(st.id, st);
    const p = DATA.geoToWorld(st.lat, st.lng);
    // Subtle isometric elevation lift so mountain passes visually rise on the canvas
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
  const blockGeometries = DATA.ROUTE_BLOCKS.map((blk) => {
    blockById.set(blk.id, blk);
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

  function sampleBlockPoint(geom, tNorm) {
    const target = Math.max(0, Math.min(1, tNorm)) * geom.totalLen;
    const { points, cumLen } = geom;
    for (let i = 0; i < points.length - 1; i++) {
      if (target <= cumLen[i + 1] || i === points.length - 2) {
        const span = Math.max(0.0001, cumLen[i + 1] - cumLen[i]);
        const f = (target - cumLen[i]) / span;
        const pA = points[i];
        const pB = points[i + 1];
        return {
          x: pA.x + (pB.x - pA.x) * f,
          y: pA.y + (pB.y - pA.y) * f,
          angle: Math.atan2(pB.y - pA.y, pB.x - pA.x),
        };
      }
    }
    return { x: points[0].x, y: points[0].y, angle: 0 };
  }

  const sensorWorld = new Map();
  DATA.SENSOR_MODULES.forEach((mod) => {
    const geom = blockGeomById.get(mod.blockId);
    if (geom) {
      sensorWorld.set(mod.id, sampleBlockPoint(geom, mod.t ?? 0.5));
    }
  });

  // -------------------- TIME & MATH HELPERS (ISO 8601 / SI) --------------------
  function formatIsoClock(date = new Date()) {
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
    const get = (type) => parts.find((p) => p.type === type)?.value || '00';
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')} UTC+07:00`;
  }

  function formatIsoTimeOnly(date = new Date()) {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(date);
  }

  function calcDelta(pitch, roll) {
    return Number(Math.sqrt(pitch * pitch + roll * roll).toFixed(2));
  }

  function evalStatus(delta) {
    if (delta >= THRESHOLD_ALARM) return 'BAHAYA';
    if (delta >= THRESHOLD_CAUTION) return 'WASPADA';
    return 'NORMAL';
  }

  function vcapToPercent(vcap) {
    return Math.max(0, Math.min(100, Math.round(((Number(vcap) - 2.0) / 3.5) * 100)));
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
      mcuMode: 'DEEP SLEEP',
      txActive: false,
      history: Array.from({ length: 18 }, () => ({
        delta: Number(Math.max(0, delta + (Math.random() * 0.08 - 0.04)).toFixed(2)),
        vcap: Number(meta.vcap.toFixed(2)),
        tx: false,
      })),
    };
  }

  const state = {
    backendOnline: false,
    soundEnabled: true,
    acknowledgedDanger: false,
    activeDangerIds: new Set(),
    activeDrawer: null,
    activeCorridor: 'all',
    showKmLabels: true,
    selectedNodeId: 'CH-01',
    selectedBlockId: 'BLK-CCL-NG',
    deadband: 0.75,
    simHarvesterMw: 14,
    simTargetPitch: 0.12,
    simTargetRoll: -0.08,
    nodes: Object.fromEntries(DATA.SENSOR_MODULES.map((m) => [m.id, createDefaultNode(m)])),
    logs: [],
  };

  // -------------------- DOM REFERENCES --------------------
  const el = {
    connBadge: document.getElementById('connBadge'),
    connText: document.getElementById('connText'),
    liveClock: document.getElementById('liveClock'),
    btnSound: document.getElementById('btnSound'),
    soundState: document.getElementById('soundState'),
    btnExportCsv: document.getElementById('btnExportCsv'),

    navToggles: [...document.querySelectorAll('.nav-toggle[data-drawer]')],
    channelSelect: document.getElementById('channelSelect'),
    logCountBadge: document.getElementById('logCountBadge'),

    drawerHost: document.getElementById('drawerHost'),
    drawerCode: document.getElementById('drawerCode'),
    drawerTitle: document.getElementById('drawerTitle'),
    drawerSummary: document.getElementById('drawerSummary'),
    btnCollapseDrawer: document.getElementById('btnCollapseDrawer'),
    drawerPanels: {
      inspector: document.getElementById('panel-inspector'),
      pipeline: document.getElementById('panel-pipeline'),
      simulator: document.getElementById('panel-simulator'),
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
    corridorBtns: [...document.querySelectorAll('.corridor-tabs .seg-btn')],
    btnToggleKm: document.getElementById('btnToggleKm'),
    btnZoomIn: document.getElementById('btnZoomIn'),
    btnZoomOut: document.getElementById('btnZoomOut'),
    btnZoomFit: document.getElementById('btnZoomFit'),

    blkName: document.getElementById('blkName'),
    blkId: document.getElementById('blkId'),
    blkKm: document.getElementById('blkKm'),
    blkSpec: document.getElementById('blkSpec'),
    blkDist: document.getElementById('blkDist'),

    activeNodeHeading: document.getElementById('activeNodeHeading'),
    railStatusBadge: document.getElementById('railStatusBadge'),
    railNodeMeta: document.getElementById('railNodeMeta'),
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

    simAutoTick: document.getElementById('simAutoTick'),
    simPitchSlider: document.getElementById('simPitchSlider'),
    simRollSlider: document.getElementById('simRollSlider'),
    simVibSlider: document.getElementById('simVibSlider'),
    simDeadbandSlider: document.getElementById('simDeadbandSlider'),
    simPitchVal: document.getElementById('simPitchVal'),
    simRollVal: document.getElementById('simRollVal'),
    simVibVal: document.getElementById('simVibVal'),
    simDeadbandVal: document.getElementById('simDeadbandVal'),
    btnResetBaseline: document.getElementById('btnResetBaseline'),
    btnClearLogs: document.getElementById('btnClearLogs'),
    logTableBody: document.getElementById('logTableBody'),
  };

  // -------------------- NAVBAR EXTEND / COLLAPSE DRAWER --------------------
  function setDrawer(drawerKey) {
    const next = state.activeDrawer === drawerKey ? null : drawerKey;
    state.activeDrawer = next;

    el.navToggles.forEach((btn) => {
      const isOpen = btn.dataset.drawer === next;
      btn.setAttribute('aria-expanded', String(isOpen));
    });

    Object.entries(el.drawerPanels).forEach(([key, panel]) => {
      panel.hidden = key !== next;
    });

    if (next && DRAWER_META[next]) {
      el.drawerCode.textContent = DRAWER_META[next].code;
      el.drawerTitle.textContent = DRAWER_META[next].title;
      el.drawerSummary.textContent = DRAWER_META[next].summary;
      el.drawerHost.dataset.open = 'true';
      if (next === 'inspector') {
        requestAnimationFrame(() => renderCharts());
      }
    } else {
      el.drawerHost.dataset.open = 'false';
    }
  }

  el.navToggles.forEach((btn) => {
    btn.addEventListener('click', () => setDrawer(btn.dataset.drawer));
  });

  el.btnCollapseDrawer.addEventListener('click', () => setDrawer(null));

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && state.activeDrawer) {
      setDrawer(null);
    }
  });

  el.btnQuickInspect.addEventListener('click', () => {
    if (state.activeDrawer !== 'inspector') setDrawer('inspector');
  });

  el.btnQuickSimulate.addEventListener('click', () => {
    if (state.activeDrawer !== 'simulator') setDrawer('simulator');
  });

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
      gain.gain.setValueAtTime(0.07, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.34);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.35);
    } catch (_) {
      // Browser autoplay policy may block audio until first user interaction.
    }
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
    node.mcuMode = 'ACTIVE TX';
    el.txPulseBadge.classList.add('transmitting');
    el.txPulseText.textContent = `RF TX ACTIVE (${reason})`;
    el.pipeMcu.classList.add('active-pulse');
    el.pipeAccel.classList.add('active-pulse');
    el.pipeTx.classList.add('active-pulse');
    document.querySelectorAll('.pipe-bus').forEach((b) => b.classList.add('lit'));

    clearTimeout(txAnimTimer);
    txAnimTimer = setTimeout(() => {
      node.txActive = false;
      node.mcuMode = 'DEEP SLEEP';
      el.txPulseBadge.classList.remove('transmitting');
      el.txPulseText.textContent = 'RF STANDBY (0 mA)';
      el.pipeMcu.classList.remove('active-pulse');
      el.pipeAccel.classList.remove('active-pulse');
      el.pipeTx.classList.remove('active-pulse');
      document.querySelectorAll('.pipe-bus').forEach((b) => b.classList.remove('lit'));
      renderPipeline();
      renderActiveNodeRail();
    }, 1050);
  }

  function applyIncomingPacket(pkt, fromBackend = false) {
    const id = pkt.id || state.selectedNodeId;
    if (!state.nodes[id]) {
      // Keep unknown backend nodes accessible without breaking DAOP 2 map pins
      state.nodes[id] = createDefaultNode({
        id,
        blockId: 'BLK-CCL-NG',
        corridor: 'east',
        sector: pkt.loc || 'DAOP 2 Corridor',
        kmCode: pkt.kmCode || 'KM 185+000',
        siteNote: 'External telemetry channel',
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

    if (id === state.selectedNodeId) {
      triggerTxPulse(pkt.reason || 'TILT_CHANGE');
    }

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

    const jitterP = forcePitch !== null ? 0 : Math.random() * 0.14 - 0.07;
    const jitterR = forceRoll !== null ? 0 : Math.random() * 0.14 - 0.07;
    const newPitch = Number((state.simTargetPitch + jitterP).toFixed(2));
    const newRoll = Number((state.simTargetRoll + jitterR).toFixed(2));
    const newDelta = calcDelta(newPitch, newRoll);
    const newStatus = evalStatus(newDelta);

    const chargeRate = (state.simHarvesterMw / 30) * 0.045;
    let nextVcap = Math.min(5.5, node.vcap + chargeRate - 0.004);

    const deltaFromLastTx = Math.max(
      Math.abs(newPitch - node.lastTxPitch),
      Math.abs(newRoll - node.lastTxRoll)
    );
    const statusChanged = newStatus !== node.lastTxStatus;
    const tiltChanged = deltaFromLastTx >= state.deadband;

    node.harvestMw = Math.max(0, Number((state.simHarvesterMw + (Math.random() * 1.2 - 0.6)).toFixed(1)));

    if (statusChanged || tiltChanged) {
      nextVcap = Math.max(2.1, nextVcap - 0.08);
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

  // -------------------- MAP CAMERA & INTERACTION --------------------
  const camera = {
    x: 0,
    y: 0,
    scale: 1,
    targetX: 0,
    targetY: 0,
    targetScale: 1,
  };

  let hoverItem = null; // { type: 'sensor'|'station'|'block', id: string }
  let isDragging = false;
  let dragMoved = false;
  let dragLastX = 0;
  let dragLastY = 0;

  function computeBounds(stationIds) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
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

    const padX = Math.max(48, w * 0.10);
    const padY = Math.max(42, h * 0.12);
    const scale = Math.min((w - padX * 2) / spanX, (h - padY * 2) / spanY);

    camera.targetX = (b.minX + b.maxX) / 2;
    camera.targetY = (b.minY + b.maxY) / 2;
    camera.targetScale = Math.max(0.8, Math.min(18, scale));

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

  function worldToScreen(wx, wy, canvasW, canvasH) {
    return {
      x: (wx - camera.x) * camera.scale + canvasW / 2,
      y: (wy - camera.y) * camera.scale + canvasH / 2,
    };
  }

  function screenToWorld(sx, sy, canvasW, canvasH) {
    return {
      x: (sx - canvasW / 2) / camera.scale + camera.x,
      y: (sy - canvasH / 2) / camera.scale + camera.y,
    };
  }

  function distPointToSeg(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function hitTestMap(sx, sy) {
    const rect = el.mapCanvas.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;

    // 1. Sensor modules have highest click priority
    let bestSensor = null;
    let bestSensorDist = 20;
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

    // 2. Stations
    let bestStation = null;
    let bestStationDist = 14;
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

    // 3. Route blocks (petak rute)
    let bestBlock = null;
    let bestBlockDist = 12;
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
    if (hit.type === 'sensor') {
      const node = state.nodes[hit.id];
      const stLabel = STATUS_DISPLAY[node.status] || node.status;
      el.hudTitle.textContent = `${node.id} · ${node.loc}`;
      el.hudTag.textContent = stLabel;
      el.hudTag.style.color = STATUS_COLORS[node.status] || '#38bdf8';
      el.hudBody.innerHTML =
        `<div>${node.kmCode} · +${node.elevM} m ASL</div>` +
        `<div>Δ ${node.delta.toFixed(2)}° · Vcap ${node.vcap.toFixed(2)} V · ${node.siteNote}</div>`;
    } else if (hit.type === 'station') {
      const st = stationById.get(hit.id);
      el.hudTitle.textContent = `${st.code} · ${st.name}`;
      el.hudTag.textContent = st.km;
      el.hudTag.style.color = '#38bdf8';
      el.hudBody.innerHTML =
        `<div>Line ${st.lineRef} · Elevation +${st.elevM} m ASL</div>` +
        `<div>Terrain: ${st.terrain} · Class: ${st.stationClass}</div>`;
    } else if (hit.type === 'block') {
      const blk = blockById.get(hit.id);
      el.hudTitle.textContent = blk.name;
      el.hudTag.textContent = blk.id;
      el.hudTag.style.color = '#2dd4bf';
      el.hudBody.innerHTML =
        `<div>${blk.kmRange}</div>` +
        `<div>${blk.isDoubleTrack ? 'Double track' : 'Single track'} · ${blk.grade} grade · ${blk.distanceKm} km · Max ${blk.maxSpeedKmh} km/h</div>`;
    }
  }

  // -------------------- ISOMETRIC CANVAS MAP RENDERER --------------------
  function drawMapFrame(nowMs) {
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

    // 1. Recessed OLED Slate Backdrop
    ctx.fillStyle = '#090e11';
    ctx.fillRect(0, 0, w, h);

    // 2. Isometric CAD / Geographic Graticule Grid
    const gridSpacing = 48;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.045)';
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

    // Subtle isometric 30-deg diagonal elevation guide lines
    ctx.strokeStyle = 'rgba(45, 212, 191, 0.025)';
    ctx.beginPath();
    const diagStep = 140;
    for (let offset = -h; offset < w + h; offset += diagStep) {
      ctx.moveTo(offset, 0);
      ctx.lineTo(offset + h * 1.732, h);
    }
    ctx.stroke();

    // 3. Cartographic Rivers (from Railway Manager worldTextures.ts)
    DATA.RIVERS.forEach((river) => {
      const pts = river.points.map(([lat, lng]) => {
        const wp = DATA.geoToWorld(lat, lng);
        return worldToScreen(wp.x, wp.y, w, h);
      });
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
      ctx.lineWidth = Math.max(1.5, Math.min(4, camera.scale * 0.9));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      pts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
      const mid = pts[Math.floor(pts.length / 2)];
      if (mid && mid.x > 0 && mid.x < w && mid.y > 0 && mid.y < h) {
        ctx.fillStyle = 'rgba(125, 211, 252, 0.35)';
        ctx.font = '500 10px "IBM Plex Mono", monospace';
        ctx.fillText(river.name.toUpperCase(), mid.x + 6, mid.y - 4);
      }
      ctx.restore();
    });

    // 4. Priangan Volcanic Landmarks (Topographic Triangles)
    DATA.LANDMARKS.forEach((lm) => {
      const wp = DATA.geoToWorld(lm.lat, lm.lng);
      const sp = worldToScreen(wp.x, wp.y, w, h);
      if (sp.x < -80 || sp.x > w + 80 || sp.y < -40 || sp.y > h + 40) return;
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.fillStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y - 7);
      ctx.lineTo(sp.x - 6, sp.y + 4);
      ctx.lineTo(sp.x + 6, sp.y + 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = 'rgba(148, 163, 184, 0.5)';
      ctx.font = '500 9.5px "IBM Plex Mono", monospace';
      ctx.fillText(`${lm.name} (+${lm.elevM} m)`, sp.x + 9, sp.y + 3);
      ctx.restore();
    });

    // 5. Route Blocks (Petak Rute) — Ballast + Parallel Double or Mountain Single Rail
    blockGeometries.forEach(({ block, points }) => {
      const screenPts = points.map((p) => worldToScreen(p.x, p.y, w, h));
      const isSelected = block.id === state.selectedBlockId;
      const isHovered = hoverItem?.type === 'block' && hoverItem.id === block.id;

      // Check if any sensor on this block is in CAUTION or ALARM
      const blockSensors = DATA.SENSOR_MODULES.filter((m) => m.blockId === block.id);
      let blockAlert = null;
      blockSensors.forEach((m) => {
        const n = state.nodes[m.id];
        if (n?.status === 'BAHAYA') blockAlert = 'BAHAYA';
        else if (n?.status === 'WASPADA' && blockAlert !== 'BAHAYA') blockAlert = 'WASPADA';
      });

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Selection / Alarm Glow Underlay
      if (isSelected || isHovered || blockAlert) {
        ctx.beginPath();
        screenPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.strokeStyle =
          blockAlert === 'BAHAYA'
            ? 'rgba(239, 68, 68, 0.45)'
            : blockAlert === 'WASPADA'
            ? 'rgba(245, 158, 11, 0.4)'
            : isSelected
            ? 'rgba(56, 189, 248, 0.35)'
            : 'rgba(45, 212, 191, 0.28)';
        ctx.lineWidth = isSelected || blockAlert ? 11 : 8;
        ctx.stroke();
      }

      // Ballast roadbed
      ctx.beginPath();
      screenPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.strokeStyle = '#18242a';
      ctx.lineWidth = block.isDoubleTrack ? 6.5 : 4.5;
      ctx.stroke();

      // Main rail stroke(s)
      if (block.isDoubleTrack) {
        // Draw two crisp parallel rails (Indonesian right-hand running double track)
        const offset = 1.8;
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
          ctx.strokeStyle = isSelected ? '#7dd3fc' : '#38bdf8';
          ctx.lineWidth = 1.4;
          ctx.stroke();
        });
      } else {
        ctx.beginPath();
        if (block.isBranch) ctx.setLineDash([5, 4]);
        screenPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
        ctx.strokeStyle =
          blockAlert === 'BAHAYA'
            ? '#ef4444'
            : blockAlert === 'WASPADA'
            ? '#f59e0b'
            : block.isBranch
            ? '#64748b'
            : block.grade === 'mountain'
            ? '#d97706'
            : '#5eead4';
        ctx.lineWidth = isSelected ? 2.8 : 2.1;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.restore();
    });

    // 6. Stations & KM+ Chainage Labels (Zoom-Adaptive NE Placement, Zero Overlap)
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

    // Reserve sensor diamond pin zones so station labels never sit on top of sensor pins
    DATA.SENSOR_MODULES.forEach((mod) => {
      const wp = sensorWorld.get(mod.id);
      if (!wp) return;
      const sp = worldToScreen(wp.x, wp.y, w, h);
      placedLabels.push({ x: sp.x - 10, y: sp.y - 10, w: 20, h: 20 });
    });

    // Render hubs first so their labels win priority over minor halts when zoomed out
    const orderedStations = [...DATA.STATIONS].sort((a, b) => Number(!!b.isHub) - Number(!!a.isHub));

    orderedStations.forEach((st) => {
      const wp = stationWorld.get(st.id);
      if (!wp) return;
      const sp = worldToScreen(wp.x, wp.y, w, h);
      if (sp.x < -60 || sp.x > w + 60 || sp.y < -40 || sp.y > h + 40) return;

      const isHovered = hoverItem?.type === 'station' && hoverItem.id === st.id;
      const r = st.stationClass === 'major' ? 5.5 : st.isHub ? 4.2 : 2.8;

      ctx.save();
      // Station marker
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, r + 1.5, 0, Math.PI * 2);
      ctx.fillStyle = '#090e11';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(sp.x, sp.y, r, 0, Math.PI * 2);
      ctx.fillStyle = st.stationClass === 'major' ? '#38bdf8' : st.isHub ? '#e6efe9' : '#9bb0b8';
      ctx.fill();
      ctx.strokeStyle = isHovered ? '#38bdf8' : st.isHub ? '#38bdf8' : '#26373f';
      ctx.lineWidth = st.isHub || isHovered ? 1.8 : 1;
      ctx.stroke();

      // Decide label visibility by zoom & hub priority
      const showLabel = st.isHub || isHovered || camera.scale >= 2.2;
      if (showLabel) {
        const primaryText = st.isHub || camera.scale >= 3.2 ? `${st.code} ${st.name}` : st.code;
        const showKm = state.showKmLabels && (st.isHub || camera.scale >= 2.9 || isHovered);

        ctx.font = st.isHub
          ? '700 10.5px "IBM Plex Mono", monospace'
          : '500 9.5px "IBM Plex Mono", monospace';
        const tw = ctx.measureText(primaryText).width;
        const kmW = showKm ? ctx.measureText(st.km).width : 0;
        const boxW = Math.max(tw, kmW) + 6;
        const boxH = showKm ? 22 : 13;

        // Place station labels cleanly to the NE (upper-right) of the NW–SE diagonal corridor
        const candidates = [
          { lx: sp.x + r + 7, ly: sp.y - boxH - 2 },
          { lx: sp.x + r + 8, ly: sp.y - boxH / 2 },
          { lx: sp.x - boxW / 2, ly: sp.y - boxH - r - 6 },
        ];
        const chosen = isHovered
          ? candidates[0]
          : candidates.find((c) => c.lx >= 6 && c.lx + boxW <= w - 6 && c.ly >= 6 && c.ly + boxH <= h - 36 && canPlaceLabel(c.lx, c.ly, boxW, boxH));

        if (chosen) {
          const { lx, ly } = chosen;
          ctx.fillStyle = 'rgba(9, 14, 17, 0.86)';
          ctx.fillRect(lx - 2, ly - 1, boxW, boxH);

          ctx.fillStyle = st.isHub ? '#e6efe9' : '#b7cad1';
          ctx.fillText(primaryText, lx + 1, ly + 9);

          if (showKm) {
            ctx.font = '500 8.5px "IBM Plex Mono", monospace';
            ctx.fillStyle = '#6ec6f5';
            ctx.fillText(st.km, lx + 1, ly + 19);
          }
        }
      }
      ctx.restore();
    });

    // 7. Placed Slope Sensor Modules (Diamond Pins + Non-Overlapping PCB-Trace Callouts)
    const pulsePhase = ((nowMs || performance.now()) % 1800) / 1800;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const sensorBoxes = [];

    // First draw all sensor pins and alert rings so leader lines attach cleanly
    const visibleSensors = [];
    DATA.SENSOR_MODULES.forEach((mod) => {
      const wp = sensorWorld.get(mod.id);
      const node = state.nodes[mod.id];
      if (!wp || !node) return;
      const sp = worldToScreen(wp.x, wp.y, w, h);
      if (sp.x < -80 || sp.x > w + 80 || sp.y < -60 || sp.y > h + 60) return;
      visibleSensors.push({ mod, node, sp });

      const color = STATUS_COLORS[node.status] || '#22c55e';
      const isSelected = mod.id === state.selectedNodeId;
      const isHovered = hoverItem?.type === 'sensor' && hoverItem.id === mod.id;

      ctx.save();
      if ((node.status === 'BAHAYA' || node.status === 'WASPADA') && !reduceMotion) {
        const ringR = 8 + pulsePhase * 18;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, ringR, 0, Math.PI * 2);
        ctx.strokeStyle =
          node.status === 'BAHAYA'
            ? `rgba(239, 68, 68, ${(1 - pulsePhase) * 0.78})`
            : `rgba(245, 158, 11, ${(1 - pulsePhase) * 0.68})`;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      if (isSelected || isHovered) {
        ctx.strokeStyle = isSelected ? '#38bdf8' : '#e6efe9';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(sp.x - 10, sp.y - 10, 20, 20);
      }

      ctx.translate(sp.x, sp.y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = color;
      ctx.strokeStyle = '#090e11';
      ctx.lineWidth = 2;
      const sz = isSelected ? 6 : 5;
      ctx.fillRect(-sz, -sz, sz * 2, sz * 2);
      ctx.strokeRect(-sz, -sz, sz * 2, sz * 2);
      ctx.restore();
    });

    // Sort visible sensors top-to-bottom so SW callouts stack cleanly without crossing
    visibleSensors.sort((a, b) => a.sp.y - b.sp.y);

    visibleSensors.forEach(({ mod, node, sp }) => {
      const color = STATUS_COLORS[node.status] || '#22c55e';
      const isSelected = mod.id === state.selectedNodeId;

      ctx.save();
      const tagText = `${mod.id} ${node.delta.toFixed(2)}°`;
      const subText = state.showKmLabels ? mod.kmCode : '';
      ctx.font = '700 9.5px "IBM Plex Mono", monospace';
      const tw = ctx.measureText(tagText).width;
      const sw = subText ? ctx.measureText(subText).width : 0;
      const bw = Math.max(tw, sw) + 10;
      const bh = subText ? 23 : 14;

      // Prefer SW (bottom-left) callout placement away from NE station labels,
      // falling back across fan offsets to guarantee zero overlap & full in-viewport visibility
      const compactScreen = w < 520;
      const offsets = compactScreen
        ? [
            [18, -bh / 2],
            [-bw - 18, -bh / 2],
            [-bw / 2, 18],
            [-bw / 2, -bh - 18],
            [22, 16],
            [-bw - 20, 18],
            [22, -bh - 18],
            [-bw - 20, -bh - 18],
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
      const minX = 8;
      const maxX = w - bw - 8;
      const minY = 8;
      const maxY = h - bh - 34;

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

      // Final guaranteed fallback: nudge vertically below previous conflicting sensor callout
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

      // Crisp PCB-style leader line from diamond pin to callout box anchor
      const anchorX = bx + bw < sp.x ? bx + bw : bx > sp.x ? bx : bx + bw / 2;
      const anchorY = by + bh / 2;
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y);
      ctx.lineTo(anchorX, anchorY);
      ctx.strokeStyle = isSelected ? 'rgba(56, 189, 248, 0.85)' : 'rgba(155, 176, 184, 0.55)';
      ctx.lineWidth = isSelected ? 1.4 : 1;
      ctx.stroke();

      // Callout box
      ctx.fillStyle = isSelected ? 'rgba(13, 30, 40, 0.96)' : 'rgba(9, 14, 17, 0.94)';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = isSelected ? '#38bdf8' : color;
      ctx.lineWidth = isSelected ? 1.5 : 1;
      ctx.strokeRect(bx, by, bw, bh);

      ctx.fillStyle = '#e6efe9';
      ctx.fillText(tagText, bx + 5, by + 10);
      if (subText) {
        ctx.font = '500 8px "IBM Plex Mono", monospace';
        ctx.fillStyle = '#8fa3a8';
        ctx.fillText(subText, bx + 5, by + 19.5);
      }
      ctx.restore();
    });

    // 8. Corner Coordinate / Scale Reticle (Industrial SCADA touch)
    ctx.save();
    ctx.fillStyle = 'rgba(155, 176, 184, 0.55)';
    ctx.font = '600 9.5px "IBM Plex Mono", monospace';
    ctx.fillText(`DAOP 2 BANDUNG · ZOOM ${camera.scale.toFixed(1)}x · 37 BLOCKS / 8 SENSORS`, w - 315, h - 14);
    ctx.restore();
  }

  function startMapLoop() {
    const tick = (now) => {
      drawMapFrame(now);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // Canvas pointer & wheel interactions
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
    try {
      el.mapCanvas.releasePointerCapture(ev.pointerId);
    } catch (_) {}

    if (!dragMoved) {
      const rect = el.mapCanvas.getBoundingClientRect();
      const hit = hitTestMap(ev.clientX - rect.left, ev.clientY - rect.top);
      if (hit?.type === 'sensor') {
        selectSensorNode(hit.id, true);
      } else if (hit?.type === 'block') {
        state.selectedBlockId = hit.id;
        // If this block contains a sensor module, also select it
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
      camera.targetScale = Math.max(0.8, Math.min(20, camera.targetScale * factor));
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

  el.btnZoomIn.addEventListener('click', () => {
    camera.targetScale = Math.min(20, camera.targetScale * 1.3);
  });

  el.btnZoomOut.addEventListener('click', () => {
    camera.targetScale = Math.max(0.8, camera.targetScale / 1.3);
  });

  el.btnZoomFit.addEventListener('click', () => {
    fitCameraToCorridor(state.activeCorridor, false);
  });

  // -------------------- UI RENDERERS --------------------
  function selectSensorNode(nodeId, panMap = false) {
    const node = state.nodes[nodeId];
    if (!node) return;
    state.selectedNodeId = node.id;
    if (node.blockId && blockById.has(node.blockId)) {
      state.selectedBlockId = node.blockId;
    }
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
    const displayLabel = STATUS_DISPLAY[worst] || worst;
    el.alertBanner.className = `alert-strip status-${worst.toLowerCase()}`;
    el.globalStatusBadge.className = `status-badge status-${worst.toLowerCase()}`;
    el.globalStatusBadge.textContent = displayLabel;

    const alarmNodes = Object.values(state.nodes).filter((n) => n.status === 'BAHAYA');
    if (!alarmNodes.length || alarmNodes.some((n) => !state.activeDangerIds.has(n.id))) {
      state.acknowledgedDanger = false;
    }
    state.activeDangerIds = new Set(alarmNodes.map((n) => n.id));

    const ackActive = worst === 'BAHAYA' && state.acknowledgedDanger;
    el.ackState.hidden = !ackActive;
    el.ackState.textContent = ackActive ? 'ACKNOWLEDGED · ALARM ACTIVE' : '';

    if (worst === 'BAHAYA') {
      const list = alarmNodes.map((n) => `${n.id} (${n.kmCode})`).join(', ');
      el.globalStatusDesc.textContent = `Alarm threshold (≥ 5.00°) exceeded at ${list}. Inspect slope immediately.`;
      el.btnAck.classList.toggle('hidden', state.acknowledgedDanger);
      playAlarmTone();
    } else if (worst === 'WASPADA') {
      const list = Object.values(state.nodes)
        .filter((n) => n.status === 'WASPADA')
        .map((n) => `${n.id} (${n.kmCode})`)
        .join(', ');
      el.globalStatusDesc.textContent = `Caution threshold (≥ 2.00°) reached at ${list}. Review channel trends.`;
      el.btnAck.classList.add('hidden');
    } else {
      const total = Object.keys(state.nodes).length;
      el.globalStatusDesc.textContent = `All ${total} DAOP 2 Bandung slope sensor modules are within normal limits.`;
      el.btnAck.classList.add('hidden');
    }
  }

  function renderBlockBar() {
    const blk = blockById.get(state.selectedBlockId) || DATA.ROUTE_BLOCKS[0];
    el.blkName.textContent = blk.name;
    el.blkId.textContent = blk.id;
    el.blkKm.textContent = blk.kmRange;
    const trackLabel = blk.isDoubleTrack ? 'Double' : 'Single';
    const gradeLabel = blk.grade === 'mountain' ? 'Mountain' : 'Flat';
    el.blkSpec.textContent = `${trackLabel} · ${gradeLabel} · ${blk.maxSpeedKmh} km/h`;
    el.blkDist.textContent = `${blk.distanceKm.toFixed(1)} km`;
  }

  function renderActiveNodeRail() {
    const node = state.nodes[state.selectedNodeId];
    if (!node) return;
    const statusText = STATUS_DISPLAY[node.status] || node.status;

    el.activeNodeHeading.textContent = node.id;
    el.railStatusBadge.className = `status-badge status-${node.status.toLowerCase()}`;
    el.railStatusBadge.textContent = statusText;
    el.railNodeMeta.textContent = `${node.loc} · ${node.kmCode} (+${node.elevM} m ASL)`;
    el.railDelta.textContent = `${node.delta.toFixed(2)}°`;
    el.railDelta.style.color = STATUS_COLORS[node.status] || '#e6efe9';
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
          <span class="status-badge status-${node.status.toLowerCase()}">${statusText}</span>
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
      deltaEl.style.color = STATUS_COLORS[node.status] || '#e6efe9';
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
      el.channelSelect.replaceChildren(
        ...nodes.map((n) => new Option(`${n.id} · ${n.kmCode}`, n.id))
      );
    }
    el.channelSelect.value = state.selectedNodeId;
  }

  function renderInspector() {
    const node = state.nodes[state.selectedNodeId];
    if (!node) return;
    el.selectedNodeTitle.textContent = `${node.id} · ${node.loc}`;
    el.selectedNodeKm.textContent = `${node.kmCode} · +${node.elevM} m ASL · ${node.siteNote}`;
    el.nodeStatusPill.className = `status-badge status-${node.status.toLowerCase()}`;
    el.nodeStatusPill.textContent = STATUS_DISPLAY[node.status] || node.status;

    el.detailDelta.textContent = `${node.delta.toFixed(2)}°`;
    el.detailDelta.style.color = STATUS_COLORS[node.status] || '#e6efe9';
    el.detailPitch.textContent = `${node.pitch.toFixed(2)}°`;
    el.detailRoll.textContent = `${node.roll.toFixed(2)}°`;
    el.detailVcap.textContent = `${node.vcap.toFixed(2)} V (${vcapToPercent(node.vcap)}%)`;
    el.detailLastTx.textContent = node.lastTxTime;

    const visualAngle = Math.max(-24, Math.min(24, node.pitch * 2.2));
    el.slopeAssembly.setAttribute('transform', `rotate(${visualAngle.toFixed(1)} 140 66)`);
  }

  function renderPipeline() {
    const node = state.nodes[state.selectedNodeId];
    if (!node) return;
    const capPct = vcapToPercent(node.vcap);

    el.valHarvestPower.textContent = node.harvestMw.toFixed(1);
    el.subHarvester.textContent = node.harvestMw > 2 ? 'Converting rail vibration' : 'Low vibration · standby';

    el.valVcap.textContent = node.vcap.toFixed(2);
    el.capBarFill.style.width = `${capPct}%`;
    el.subSupercap.textContent = node.vcap >= 2.6 ? `Charge ${capPct}% · TX ready` : `Charge ${capPct}% · charging`;

    el.valMcuMode.textContent = node.mcuMode;
    el.subMcu.textContent = node.txActive ? 'Sampling IMU and transmitting' : '10 µA sleep · wake on motion';

    el.valDeltaTilt.textContent = node.delta.toFixed(2);
    el.subAccel.textContent = `Pitch ${node.pitch.toFixed(2)}° · Roll ${node.roll.toFixed(2)}°`;

    el.valTxState.textContent = node.txActive ? 'TX ON' : 'OFF (0 mA)';
    el.subTx.textContent = `Transmit if Δ change ≥ ${state.deadband.toFixed(2)}°`;

    // Global KPIs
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

  // -------------------- TREND CHARTS --------------------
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
    ctx.fillStyle = '#9bb0b8';
    ctx.font = '10px "IBM Plex Mono", monospace';
    ctx.fillText(label, 4, y + 3);
    ctx.restore();
  }

  function renderCharts() {
    if (state.activeDrawer !== 'inspector') return;
    const node = state.nodes[state.selectedNodeId];
    if (!node) return;
    const history = node.history;

    // 1. Slope deviation trend chart
    {
      const { ctx, w, h } = prepareChartCanvas(el.tiltChart);
      const maxDeg = Math.max(8, ...history.map((p) => p.delta));
      const padL = 84, padR = 8, padT = 10, padB = 12;
      const plotW = Math.max(1, w - padL - padR);
      const plotH = Math.max(1, h - padT - padB);
      const yOf = (d) => padT + plotH - (Math.min(maxDeg, Math.max(0, d)) / maxDeg) * plotH;

      ctx.fillStyle = 'rgba(239, 68, 68, 0.08)';
      ctx.fillRect(padL, padT, plotW, yOf(THRESHOLD_ALARM) - padT);
      ctx.fillStyle = 'rgba(245, 158, 11, 0.08)';
      ctx.fillRect(padL, yOf(THRESHOLD_ALARM), plotW, yOf(THRESHOLD_CAUTION) - yOf(THRESHOLD_ALARM));

      drawChartGuide(ctx, padL, padL + plotW, yOf(THRESHOLD_ALARM), '#ef4444', '5.0° Alarm');
      drawChartGuide(ctx, padL, padL + plotW, yOf(THRESHOLD_CAUTION), '#f59e0b', '2.0° Caution');
      drawChartGuide(ctx, padL, padL + plotW, yOf(0), '#324a54', '0.0°');

      if (history.length >= 2) {
        ctx.beginPath();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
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
            pt.delta >= THRESHOLD_ALARM ? '#ef4444' : pt.delta >= THRESHOLD_CAUTION ? '#f59e0b' : '#22c55e';
          ctx.fill();
          ctx.strokeStyle = '#090e11';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        });
      }
    }

    // 2. Supercapacitor voltage trend chart
    {
      const { ctx, w, h } = prepareChartCanvas(el.vcapChart);
      const minV = 2.0, maxV = 5.5;
      const padL = 84, padR = 8, padT = 10, padB = 12;
      const plotW = Math.max(1, w - padL - padR);
      const plotH = Math.max(1, h - padT - padB);
      const yOf = (v) => padT + plotH - ((Math.min(maxV, Math.max(minV, v)) - minV) / (maxV - minV)) * plotH;

      drawChartGuide(ctx, padL, padL + plotW, yOf(5.0), '#324a54', '5.0 V Max');
      drawChartGuide(ctx, padL, padL + plotW, yOf(2.6), '#f59e0b', '2.6 V TX Min');

      if (history.length >= 2) {
        ctx.beginPath();
        ctx.strokeStyle = '#2dd4bf';
        ctx.lineWidth = 2;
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
      el.logTableBody.innerHTML =
        '<tr><td colspan="9" class="empty-log">No transmission records yet. Open Sensor Simulator or wait for live telemetry.</td></tr>';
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
        <td class="mono"><strong></strong></td>
        <td class="mono"></td>
        <td><span class="status-badge status-${row.status.toLowerCase()}">${statusText}</span></td>
        <td><span class="reason-code"></span></td>
      `;
      const cells = tr.querySelectorAll('td');
      cells[0].textContent = row.time;
      cells[1].querySelector('strong').textContent = row.id;
      cells[2].textContent = row.kmCode || '—';
      cells[3].textContent = row.loc;
      cells[4].textContent = `${row.pitch}° / ${row.roll}°`;
      cells[5].querySelector('strong').textContent = `${row.delta}°`;
      cells[6].textContent = `${row.vcap} V`;
      cells[8].querySelector('.reason-code').textContent = row.reason;
      el.logTableBody.appendChild(tr);
    });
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
  }

  // -------------------- SIMULATOR & UTILITY HANDLERS --------------------
  function syncSlidersFromState() {
    el.simPitchSlider.value = state.simTargetPitch;
    el.simRollSlider.value = state.simTargetRoll;
    el.simPitchVal.textContent = `${Number(state.simTargetPitch).toFixed(2)}°`;
    el.simRollVal.textContent = `${Number(state.simTargetRoll).toFixed(2)}°`;
  }

  el.channelSelect.addEventListener('change', () => {
    selectSensorNode(el.channelSelect.value, true);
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

  el.simVibSlider.addEventListener('input', (ev) => {
    state.simHarvesterMw = parseInt(ev.target.value, 10);
    const tier = state.simHarvesterMw < 6 ? 'Low' : state.simHarvesterMw < 18 ? 'Medium' : 'High';
    el.simVibVal.textContent = `${state.simHarvesterMw} mW (${tier})`;
  });

  el.simDeadbandSlider.addEventListener('input', (ev) => {
    state.deadband = parseFloat(ev.target.value);
    el.simDeadbandVal.textContent = `${state.deadband.toFixed(2)}°`;
    renderPipeline();
  });

  document.querySelectorAll('.btn-preset[data-pitch]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.simTargetPitch = parseFloat(btn.dataset.pitch);
      state.simTargetRoll = parseFloat(btn.dataset.roll);
      state.simHarvesterMw = parseInt(btn.dataset.vib, 10);
      el.simVibSlider.value = state.simHarvesterMw;
      el.simVibSlider.dispatchEvent(new Event('input'));
      syncSlidersFromState();
      runSimulationStep(state.simTargetPitch, state.simTargetRoll);
    });
  });

  el.btnResetBaseline.addEventListener('click', () => {
    state.simTargetPitch = 0;
    state.simTargetRoll = 0;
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
      .map((r) => {
        const st = STATUS_DISPLAY[r.status] || r.status;
        return `"${r.time}","${r.id}","${r.kmCode || ''}","${r.loc}",${r.pitch},${r.roll},${r.delta},${r.vcap},"${st}","${r.reason}"`;
      })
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
      const res = await fetch('/api/state', {
        headers: { 'ngrok-skip-browser-warning': 'true' },
      });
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
        try {
          applyIncomingPacket(JSON.parse(ev.data), true);
        } catch (_) {}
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
    if (el.simAutoTick.checked) {
      runSimulationStep();
    }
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

  syncSlidersFromState();
  renderAll();
  fitCameraToCorridor('all', true);
  startMapLoop();

  const resizeObserver = new ResizeObserver(() => {
    if (state.activeDrawer === 'inspector') renderCharts();
  });
  resizeObserver.observe(el.mapViewport);
  resizeObserver.observe(el.tiltChart);
  resizeObserver.observe(el.vcapChart);

  connectBackend();
})();
