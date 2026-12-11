/**
 * RAILSAFE-EH Smart Monitoring Dashboard
 * - Terhubung otomatis ke Backend API (/api/state, /api/telemetry, /api/stream) jika tersedia
 * - Fallback otomatis ke Simulator Node IoT lokal di browser jika dibuka via file://
 * - Mengimplementasikan logika "Transmit HANYA saat ada perubahan kemiringan"
 */

(() => {
  const THRESHOLD_WASPADA = 2.0;
  const THRESHOLD_BAHAYA  = 5.0;
  const MAX_HISTORY       = 45;
  const MAX_LOGS          = 80;
  // Railway Manager route topology, with intermediate stations from DJKA's timetable.
  // The module IDs and readings below belong to the local simulation.
  const ROUTE_CORRIDORS = [
    {
      name: 'Ciganea – Padalarang',
      stations: ['Ciganea', 'Sukatani', 'Plered', 'Cikadongdong', 'Rendeh', 'Maswati', 'Sasaksaat', 'Cilame', 'Padalarang'],
    },
    {
      name: 'Padalarang – Cicalengka',
      stations: ['Padalarang', 'Gadobangkong', 'Cimahi', 'Cimindi', 'Andir', 'Bandung', 'Cikudapateuh', 'Kiaracondong', 'Gedebage', 'Cimekar', 'Rancaekek', 'Haurpugur', 'Cicalengka'],
    },
    {
      name: 'Cicalengka – Leles',
      stations: ['Cicalengka', 'Nagreg', 'Lebakjero', 'Leles'],
    },
  ];

  const ROUTE_MODULES = [
    { id: 'WJ-01', from: 'Ciganea', to: 'Sukatani', vcap: 4.35, pitch: 0.10, roll: -0.11 },
    { id: 'WJ-02', from: 'Plered', to: 'Cikadongdong', vcap: 4.62, pitch: 0.18, roll: 0.09 },
    { id: 'WJ-03', from: 'Sasaksaat', to: 'Cilame', vcap: 4.10, pitch: -0.15, roll: 0.12 },
    { id: 'WJ-04', from: 'Cicalengka', to: 'Nagreg', vcap: 4.24, pitch: 0.24, roll: 0.08 },
    { id: 'WJ-05', from: 'Nagreg', to: 'Lebakjero', vcap: 4.46, pitch: -0.22, roll: 0.11 },
    { id: 'WJ-06', from: 'Lebakjero', to: 'Leles', vcap: 4.38, pitch: 0.12, roll: -0.08 },
  ].map((module) => ({ ...module, location: `${module.from} – ${module.to}` }));

  const STATUS_LABELS = { NORMAL: 'Normal', WASPADA: 'Warning', BAHAYA: 'Danger' };
  const operatorViews = [...document.querySelectorAll('[data-operator-view]')];
  const viewLinks = [...document.querySelectorAll('[data-view-link]')];
  const channelTools = document.getElementById('channelTools');
  const channelSelect = document.getElementById('channelSelect');
  const channelView = document.getElementById('channel');

  function showOperatorView(focusHeading = false) {
    const view = operatorViews.find((panel) => `#${panel.id}` === location.hash) ?? operatorViews[0];
    for (const panel of operatorViews) panel.hidden = panel !== view;
    for (const link of viewLinks) {
      if (link.hash === `#${view.id}`) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    channelTools.hidden = !['channel', 'perangkat', 'simulator'].includes(view.id);
    renderCharts();
    if (focusHeading && location.hash === `#${view.id}`) {
      window.scrollTo(0, 0);
      view.querySelector('h2').focus({ preventScroll: true });
    }
  }

  // State aplikasi
  const state = {
    backendOnline: false,
    soundEnabled: true,
    acknowledgedDanger: false,
    activeDangerIds: new Set(),
    selectedNodeId: ROUTE_MODULES[0].id,
    selectedRouteModuleId: ROUTE_MODULES[0].id,
    deadband: 0.75,
    simHarvesterMw: 14,
    simTargetPitch: 0.0,
    simTargetRoll: 0.0,
    nodes: Object.fromEntries(ROUTE_MODULES.map(({ id, location, vcap, pitch, roll }) => [
      id, createDefaultNode(id, location, vcap, pitch, roll),
    ])),
    logs: [],
  };

  function createDefaultNode(id, loc, vcap, pitch, roll) {
    const delta = calcDelta(pitch, roll);
    return {
      id,
      loc,
      pitch,
      roll,
      delta,
      vcap,
      harvestMw: 14.2,
      status: evalStatus(delta),
      lastTxPitch: pitch,
      lastTxRoll: roll,
      lastTxStatus: evalStatus(delta),
      lastTxTime: new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta' }),
      txCount: 1,
      savedCount: 12,
      mcuMode: 'DEEP SLEEP',
      txActive: false,
      history: Array.from({ length: 16 }, () => ({
        delta: Number((delta + (Math.random() * 0.08 - 0.04)).toFixed(2)),
        vcap: Number(vcap.toFixed(2)),
        tx: false,
      })),
    };
  }

  function calcDelta(pitch, roll) {
    return Number(Math.sqrt(pitch * pitch + roll * roll).toFixed(2));
  }

  function evalStatus(delta) {
    if (delta >= THRESHOLD_BAHAYA) return 'BAHAYA';
    if (delta >= THRESHOLD_WASPADA) return 'WASPADA';
    return 'NORMAL';
  }

  // -------------------- AUDIO ALARM (WEB AUDIO API) --------------------
  let audioCtx = null;
  let lastBeepAt = 0;

  function playDangerBeep() {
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
      osc.frequency.setValueAtTime(660, audioCtx.currentTime + 0.16);
      gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.36);
    } catch (_) {
      // Abaikan jika browser memblokir audio sebelum interaksi user
    }
  }

  // -------------------- ELEMEN DOM --------------------
  const el = {
    connBadge: document.getElementById('connBadge'),
    connText: document.getElementById('connText'),
    btnSound: document.getElementById('btnSound'),
    soundState: document.getElementById('soundState'),
    btnExportCsv: document.getElementById('btnExportCsv'),
    liveClock: document.getElementById('liveClock'),
    alertBanner: document.getElementById('alertBanner'),
    globalStatusBadge: document.getElementById('globalStatusBadge'),
    globalStatusDesc: document.getElementById('globalStatusDesc'),
    btnAck: document.getElementById('btnAck'),
    ackState: document.getElementById('ackState'),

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
    pipeTx: document.getElementById('pipeTx'),
    pipeMcu: document.getElementById('pipeMcu'),
    pipeAccel: document.getElementById('pipeAccel'),

    nodeCards: document.getElementById('nodeCards'),
    kpiTotalCycles: document.getElementById('kpiTotalCycles'),
    kpiTxSent: document.getElementById('kpiTxSent'),
    kpiTxSaved: document.getElementById('kpiTxSaved'),
    kpiPowerSavedPct: document.getElementById('kpiPowerSavedPct'),

    selectedNodeTitle: document.getElementById('selectedNodeTitle'),
    nodeStatusPill: document.getElementById('nodeStatusPill'),
    slopeAssembly: document.getElementById('slopeAssembly'),
    detailPitch: document.getElementById('detailPitch'),
    detailRoll: document.getElementById('detailRoll'),
    detailDelta: document.getElementById('detailDelta'),
    detailLastTx: document.getElementById('detailLastTx'),

    tiltChart: document.getElementById('tiltChart'),
    vcapChart: document.getElementById('vcapChart'),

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

  // -------------------- LOGIKA INTI TELEMETRI & HEMAT DAYA --------------------
  function pushLog(entry) {
    state.logs.unshift(entry);
    if (state.logs.length > MAX_LOGS) state.logs.pop();
  }

  function applyIncomingPacket(pkt, fromBackend = false) {
    const id = pkt.id || 'RAIL-NODE-01';
    if (!state.nodes[id]) {
      state.nodes[id] = createDefaultNode(id, pkt.loc || 'New slope sector', pkt.vcap || 4.0, pkt.pitch || 0, pkt.roll || 0);
    }
    const node = state.nodes[id];
    const pitch = Number(pkt.pitch ?? node.pitch);
    const roll  = Number(pkt.roll ?? node.roll);
    const delta = Number(pkt.delta ?? calcDelta(pitch, roll));
    const vcap  = Number(pkt.vcap ?? node.vcap);
    const status = pkt.status || evalStatus(delta);

    node.loc = pkt.loc || node.loc;
    node.pitch = pitch;
    node.roll = roll;
    node.delta = delta;
    node.vcap = vcap;
    node.status = status;
    node.lastTxPitch = pitch;
    node.lastTxRoll = roll;
    node.lastTxStatus = status;
    node.lastTxTime = pkt.time || new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta' });
    if (typeof pkt.tx_count === 'number') node.txCount = pkt.tx_count;
    else node.txCount += 1;
    if (typeof pkt.saved_count === 'number') node.savedCount = pkt.saved_count;

    node.history.push({ delta, vcap, tx: true });
    if (node.history.length > MAX_HISTORY) node.history.shift();

    pushLog({
      time: node.lastTxTime,
      id: node.id,
      loc: node.loc,
      pitch: pitch.toFixed(2),
      roll: roll.toFixed(2),
      delta: delta.toFixed(2),
      vcap: vcap.toFixed(2),
      status,
      reason: pkt.reason || 'TILT_CHANGE',
    });

    if (id === state.selectedNodeId) {
      triggerTxAnimation(pkt.reason || 'TILT_CHANGE');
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
          loc: node.loc,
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

  let txAnimTimer = null;
  function triggerTxAnimation(reason) {
    const node = state.nodes[state.selectedNodeId];
    if (!node) return;
    node.txActive = true;
    node.mcuMode = 'ACTIVE TX';
    el.txPulseBadge.classList.add('transmitting');
    el.txPulseText.textContent = `TX ACTIVE (${reason})`;
    el.pipeTx.classList.add('active-pulse');
    el.pipeMcu.classList.add('active-pulse');
    el.pipeAccel.classList.add('active-pulse');
    document.querySelectorAll('.pipe-arrow').forEach((a) => a.classList.add('lit'));

    clearTimeout(txAnimTimer);
    txAnimTimer = setTimeout(() => {
      node.txActive = false;
      node.mcuMode = 'DEEP SLEEP';
      el.txPulseBadge.classList.remove('transmitting');
      el.txPulseText.textContent = 'TX standby (0 mA)';
      el.pipeTx.classList.remove('active-pulse');
      el.pipeMcu.classList.remove('active-pulse');
      el.pipeAccel.classList.remove('active-pulse');
      document.querySelectorAll('.pipe-arrow').forEach((a) => a.classList.remove('lit'));
      renderPipeline();
    }, 1100);
  }

  // Simulasi siklus bangun Mikrokontroler pada node aktif:
  // Meniru logika persis dari firmware ESP32:
  // 1. Harvester mengisi Superkapasitor
  // 2. Mikrokontroler bangun & baca Accelerometer
  // 3. Jika |Δ dari TX terakhir| < Deadband DAN status sama -> TIDAK TRANSMIT (Hemat Daya!)
  function runSimulationStep(forcePitch = null, forceRoll = null) {
    const node = state.nodes[state.selectedNodeId];
    if (!node) return;

    const jitterP = forcePitch !== null ? 0 : (Math.random() * 0.14 - 0.07);
    const jitterR = forceRoll  !== null ? 0 : (Math.random() * 0.14 - 0.07);
    const newPitch = Number((state.simTargetPitch + jitterP).toFixed(2));
    const newRoll  = Number((state.simTargetRoll + jitterR).toFixed(2));
    const newDelta = calcDelta(newPitch, newRoll);
    const newStatus = evalStatus(newDelta);

    // Simulasi pengisian Superkapasitor oleh Energy Harvester (maks 5.5V)
    const chargeRate = (state.simHarvesterMw / 30) * 0.045;
    let nextVcap = Math.min(5.5, node.vcap + chargeRate - 0.004);

    // Evaluasi apakah perlu transmit data (Logika Hemat Daya Maksimal)
    const dPitchLast = Math.abs(newPitch - node.lastTxPitch);
    const dRollLast  = Math.abs(newRoll - node.lastTxRoll);
    const deltaFromLastTx = Math.max(dPitchLast, dRollLast);

    const statusChanged = newStatus !== node.lastTxStatus;
    const tiltChanged   = deltaFromLastTx >= state.deadband;

    node.harvestMw = Number((state.simHarvesterMw + (Math.random() * 1.4 - 0.7)).toFixed(1));
    if (node.harvestMw < 0) node.harvestMw = 0;

    if (statusChanged || tiltChanged) {
      // Konsumsi energi saat radio TX menyala singkat
      nextVcap = Math.max(2.1, nextVcap - 0.08);
      const reason = statusChanged ? 'STATUS_CHANGE' : 'TILT_CHANGE';
      applyIncomingPacket({
        id: node.id,
        loc: node.loc,
        pitch: newPitch,
        roll: newRoll,
        delta: newDelta,
        vcap: Number(nextVcap.toFixed(2)),
        status: newStatus,
        reason,
        tx_count: node.txCount + 1,
        saved_count: node.savedCount,
      }, false);
    } else {
      // TIDAK ADA PERUBAHAN KEMIRINGAN SIGNIFIKAN -> TRANSMITTER TETAP MATI!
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

  // -------------------- RENDERING UI --------------------
  function getWorstGlobalStatus() {
    const list = Object.values(state.nodes);
    if (list.some((n) => n.status === 'BAHAYA')) return 'BAHAYA';
    if (list.some((n) => n.status === 'WASPADA')) return 'WASPADA';
    return 'NORMAL';
  }

  function renderBanner() {
    const worst = getWorstGlobalStatus();
    el.alertBanner.className = `alert-banner status-${worst.toLowerCase()}`;
    el.globalStatusBadge.className = `status-pill status-${worst.toLowerCase()}`;
    const statusLabel = STATUS_LABELS[worst];
    if (el.globalStatusBadge.textContent !== statusLabel) el.globalStatusBadge.textContent = statusLabel;

    const dangerNodes = Object.values(state.nodes).filter((node) => node.status === 'BAHAYA');
    if (!dangerNodes.length || dangerNodes.some((node) => !state.activeDangerIds.has(node.id))) {
      state.acknowledgedDanger = false;
    }
    state.activeDangerIds = new Set(dangerNodes.map((node) => node.id));
    const acknowledged = worst === 'BAHAYA' && state.acknowledgedDanger;
    el.ackState.hidden = !acknowledged;
    if (acknowledged && el.ackState.textContent !== 'Acknowledged · alarm active') {
      el.ackState.textContent = 'Acknowledged · alarm active';
    } else if (!acknowledged && el.ackState.textContent) {
      el.ackState.textContent = '';
    }
    let description;

    if (worst === 'BAHAYA') {
      const channels = dangerNodes.map((node) => `${node.id} (${node.loc})`).join(', ');
      description = `Slope deviation reached the danger threshold at ${channels}.`;
      el.btnAck.classList.toggle('hidden', state.acknowledgedDanger);
      playDangerBeep();
    } else if (worst === 'WASPADA') {
      const warnNodes = Object.values(state.nodes)
        .filter((n) => n.status === 'WASPADA')
        .map((n) => `${n.id} (${n.loc})`)
        .join(', ');
      description = `Slope deviation reached the warning threshold at ${warnNodes}.`;
      el.btnAck.classList.add('hidden');
    } else {
      description = 'All channels are below the prototype warning threshold.';
      el.btnAck.classList.add('hidden');
    }
    if (el.globalStatusDesc.textContent !== description) el.globalStatusDesc.textContent = description;
  }

  function renderPipeline() {
    const node = state.nodes[state.selectedNodeId];
    if (!node) return;

    const capPct = Math.max(0, Math.min(100, Math.round(((node.vcap - 2.0) / 3.5) * 100)));
    el.valHarvestPower.textContent = node.harvestMw.toFixed(1);
    el.subHarvester.textContent = node.harvestMw > 2 ? 'Harvesting track vibrations' : 'Low vibration (standby)';

    el.valVcap.textContent = node.vcap.toFixed(2);
    el.capBarFill.style.width = `${capPct}%`;
    el.subSupercap.textContent = node.vcap >= 2.6
      ? `Capacity ${capPct}% (TX ready)`
      : `Capacity ${capPct}% (charging)`;

    el.valMcuMode.textContent = node.mcuMode;
    el.subMcu.textContent = node.txActive
      ? 'Evaluating slope and transmitting'
      : 'Deep sleep (~10 µA), wake on interrupt';

    el.valDeltaTilt.textContent = node.delta.toFixed(2);
    el.subAccel.textContent = `Pitch: ${node.pitch.toFixed(2)}° | Roll: ${node.roll.toFixed(2)}°`;

    el.valTxState.textContent = node.txActive ? 'TX ON' : 'OFF (0 mA)';
    el.subTx.textContent = `Change ≥ ${state.deadband.toFixed(2)}° or status change`;
  }

  function renderNodeList() {
    const focusedNodeId = document.activeElement?.dataset.nodeId;
    let focusedButton;
    el.nodeCards.replaceChildren();
    Object.values(state.nodes).forEach((node) => {
      const button = document.createElement('button');
      const selected = node.id === state.selectedNodeId;
      button.type = 'button';
      button.className = selected ? 'node-item selected' : 'node-item';
      button.dataset.nodeId = node.id;
      button.classList.add(`status-${node.status.toLowerCase()}`);
      button.innerHTML = `
        <span class="node-item-top">
          <span class="node-id"></span>
          <span class="status-pill"></span>
        </span>
        <span class="node-loc"></span>
        <span class="node-metrics">
          <span>Δ <strong></strong></span>
          <span>Vcap <strong></strong></span>
          <span>TX <strong></strong></span>
        </span>
      `;
      button.querySelector('.node-id').textContent = node.id;
      button.querySelector('.node-loc').textContent = node.loc;
      const status = button.querySelector('.status-pill');
      status.classList.add(`status-${node.status.toLowerCase()}`);
      status.textContent = STATUS_LABELS[node.status] ?? node.status;
      const [delta, voltage, transmissions] = button.querySelectorAll('.node-metrics strong');
      delta.textContent = `${node.delta.toFixed(2)}°`;
      voltage.textContent = `${node.vcap.toFixed(2)} V`;
      transmissions.textContent = node.txCount;
      button.addEventListener('click', () => {
        selectChannel(node);
        location.hash = 'channel';
      });
      el.nodeCards.appendChild(button);
      if (focusedNodeId === node.id) focusedButton = button;
    });
    focusedButton?.focus({ preventScroll: true });
  }

  function selectChannel(node) {
    state.selectedNodeId = node.id;
    state.simTargetPitch = node.pitch;
    state.simTargetRoll = node.roll;
    syncSlidersFromState();
    renderAll();
  }

  function renderChannelSelect() {
    const nodes = Object.values(state.nodes);
    if (channelSelect.options.length !== nodes.length || nodes.some((node, index) => channelSelect.options[index].value !== node.id)) {
      channelSelect.replaceChildren(...nodes.map((node) => new Option(node.id, node.id)));
    }
    channelSelect.value = state.selectedNodeId;
  }

  channelSelect.addEventListener('change', () => selectChannel(state.nodes[channelSelect.value]));

  const routePins = new Map();

  function buildRouteMap() {
    const corridors = document.getElementById('routeCorridors');

    for (const corridor of ROUTE_CORRIDORS) {
      const section = document.createElement('section');
      section.className = 'route-corridor';
      const heading = document.createElement('h4');
      heading.textContent = corridor.name;
      const viewport = document.createElement('div');
      viewport.className = 'route-scroll';
      viewport.tabIndex = 0;
      viewport.setAttribute('role', 'region');
      viewport.setAttribute('aria-label', `${corridor.name} station sequence`);
      const track = document.createElement('ol');
      track.className = corridor.stations.length > 10 ? 'route-track dense-track' : 'route-track';
      track.style.setProperty('--station-count', corridor.stations.length);

      for (const [index, station] of corridor.stations.entries()) {
        const stop = document.createElement('li');
        const label = document.createElement('span');
        label.className = 'route-stop-label';
        label.textContent = station;
        stop.append(label);

        const module = ROUTE_MODULES.find(({ from, to }) => from === station && to === corridor.stations[index + 1]);
        if (module) {
          const pin = document.createElement('button');
          pin.type = 'button';
          pin.className = 'route-module';
          pin.textContent = module.id;
          pin.addEventListener('click', () => {
            state.selectedRouteModuleId = module.id;
            renderRouteMap();
            if (window.matchMedia('(max-width: 760px)').matches) {
              document.getElementById('moduleHeading').focus();
            }
          });
          routePins.set(module.id, pin);
          stop.append(pin);
        }

        track.append(stop);
      }

      viewport.append(track);
      section.append(heading, viewport);
      corridors.append(section);
    }
  }

  function renderRouteMap() {
    for (const module of ROUTE_MODULES) {
      const pin = routePins.get(module.id);
      const node = state.nodes[module.id];
      const status = node ? (STATUS_LABELS[node.status] ?? node.status) : 'No telemetry';
      pin.className = node ? `route-module status-${node.status.toLowerCase()}` : 'route-module';
      const label = `${module.id}, ${module.location}, ${status}`;
      if (pin.getAttribute('aria-label') !== label) pin.setAttribute('aria-label', label);
      pin.setAttribute('aria-pressed', String(module.id === state.selectedRouteModuleId));
    }

    const module = ROUTE_MODULES.find(({ id }) => id === state.selectedRouteModuleId);
    const node = state.nodes[module.id];
    const status = document.getElementById('routeModuleStatus');
    status.className = node ? `status-pill status-${node.status.toLowerCase()}` : 'status-pill status-normal';
    const values = {
      routeModuleId: module.id,
      routeModuleLocation: module.location,
      routeModuleStatus: node ? (STATUS_LABELS[node.status] ?? node.status) : 'No telemetry',
      routeModuleDelta: node ? `${node.delta.toFixed(2)}°` : '—',
      routeModuleVoltage: node ? `${node.vcap.toFixed(2)} V` : '—',
    };
    for (const [id, value] of Object.entries(values)) {
      const output = document.getElementById(id);
      if (output.textContent !== value) output.textContent = value;
    }
    document.getElementById('routeModuleDetails').hidden = !node;
  }

  document.getElementById('routeModuleDetails').addEventListener('click', () => {
    const node = state.nodes[state.selectedRouteModuleId];
    if (node) selectChannel(node);
  });

  function renderKpis() {
    const all = Object.values(state.nodes);
    const totalTx = all.reduce((s, n) => s + n.txCount, 0);
    const totalSaved = all.reduce((s, n) => s + n.savedCount, 0);
    const totalCycles = totalTx + totalSaved;
    const pct = totalCycles > 0 ? ((totalSaved / totalCycles) * 100).toFixed(1) : '0.0';

    el.kpiTotalCycles.textContent = totalCycles;
    el.kpiTxSent.textContent = totalTx;
    el.kpiTxSaved.textContent = totalSaved;
    el.kpiPowerSavedPct.textContent = `${pct}%`;
  }

  function renderGauge() {
    const node = state.nodes[state.selectedNodeId];
    if (!node) return;
    el.selectedNodeTitle.textContent = `${node.id} (${node.loc})`;
    el.nodeStatusPill.className = `status-pill status-${node.status.toLowerCase()}`;
    el.nodeStatusPill.textContent = STATUS_LABELS[node.status] ?? node.status;

    const visualAngle = Math.max(-25, Math.min(25, node.pitch * 2.2));
    el.slopeAssembly.setAttribute('transform', `rotate(${visualAngle.toFixed(1)} 145 73)`);

    el.detailPitch.textContent = `${node.pitch.toFixed(2)}°`;
    el.detailRoll.textContent = `${node.roll.toFixed(2)}°`;
    el.detailDelta.textContent = `${node.delta.toFixed(2)}°`;
    el.detailLastTx.textContent = node.lastTxTime;
  }

  function renderCharts() {
    if (channelView.hidden) return;
    const node = state.nodes[state.selectedNodeId];
    if (!node) return;
    drawTiltChart(node.history);
    drawVcapChart(node.history);
  }

  function prepareChart(canvas) {
    const { width, height } = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const scale = window.devicePixelRatio || 1;
    const pixelWidth = Math.round(w * scale);
    const pixelHeight = Math.round(h * scale);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  function drawSampleGrid(ctx, x, y, width, height) {
    ctx.beginPath();
    ctx.strokeStyle = '#344840';
    ctx.lineWidth = 1;
    for (let tick = 0; tick <= 8; tick += 1) {
      const tickX = x + (tick / 8) * width;
      ctx.moveTo(tickX, y);
      ctx.lineTo(tickX, y + height);
    }
    ctx.stroke();
  }

  function drawTiltChart(history) {
    const { ctx, w, h } = prepareChart(el.tiltChart);

    const maxDeg = Math.max(10, ...history.map((point) => point.delta));
    const padL = 86, padR = 8, padT = 10, padB = 14;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const yOf = (deg) => padT + plotH - (Math.min(maxDeg, Math.max(0, deg)) / maxDeg) * plotH;

    // Zona Bahaya (>= 5 deg)
    ctx.fillStyle = 'rgba(255, 150, 144, 0.07)';
    ctx.fillRect(padL, padT, plotW, yOf(THRESHOLD_BAHAYA) - padT);
    // Zona Waspada (2 - 5 deg)
    ctx.fillStyle = 'rgba(243, 199, 128, 0.08)';
    ctx.fillRect(padL, yOf(THRESHOLD_BAHAYA), plotW, yOf(THRESHOLD_WASPADA) - yOf(THRESHOLD_BAHAYA));

    drawSampleGrid(ctx, padL, padT, plotW, plotH);

    // Garis ambang batas
    drawHLine(ctx, padL, padL + plotW, yOf(THRESHOLD_BAHAYA), '#ff9690', '5° Danger');
    drawHLine(ctx, padL, padL + plotW, yOf(THRESHOLD_WASPADA), '#f3c780', '2° Warning');
    drawHLine(ctx, padL, padL + plotW, yOf(0), '#64786b', '0°');

    if (history.length < 2) return;

    ctx.beginPath();
    ctx.strokeStyle = '#d9e4dd';
    ctx.lineWidth = 2.2;
    history.forEach((pt, idx) => {
      const x = padL + ((MAX_HISTORY - history.length + idx) / (MAX_HISTORY - 1)) * plotW;
      const y = yOf(pt.delta);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Titik TX aktual
    history.forEach((pt, idx) => {
      if (!pt.tx) return;
      const x = padL + ((MAX_HISTORY - history.length + idx) / (MAX_HISTORY - 1)) * plotW;
      const y = yOf(pt.delta);
      ctx.beginPath();
      ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = pt.delta >= THRESHOLD_BAHAYA ? '#ff9690' : pt.delta >= THRESHOLD_WASPADA ? '#f3c780' : '#d9e4dd';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    });
  }

  function drawVcapChart(history) {
    const { ctx, w, h } = prepareChart(el.vcapChart);

    const minV = 2.0, maxV = 5.5;
    const padL = 86, padR = 8, padT = 10, padB = 14;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const yOf = (v) => padT + plotH - ((Math.min(maxV, Math.max(minV, v)) - minV) / (maxV - minV)) * plotH;

    drawSampleGrid(ctx, padL, padT, plotW, plotH);
    drawHLine(ctx, padL, padL + plotW, yOf(5.0), '#64786b', '5.0V');
    drawHLine(ctx, padL, padL + plotW, yOf(2.6), '#f3c780', '2.6V Min TX');

    if (history.length < 2) return;
    ctx.beginPath();
    ctx.strokeStyle = '#aebfb6';
    ctx.lineWidth = 2.2;
    history.forEach((pt, idx) => {
      const x = padL + ((MAX_HISTORY - history.length + idx) / (MAX_HISTORY - 1)) * plotW;
      const y = yOf(pt.vcap);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  function drawHLine(ctx, x1, x2, y, color, label) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x1, y);
    ctx.lineTo(x2, y);
    ctx.stroke();
    ctx.fillStyle = '#c3d5ca';
    ctx.font = '11px Consolas, monospace';
    ctx.fillText(label, 3, y + 4);
    ctx.restore();
  }

  function renderLogs() {
    el.logTableBody.innerHTML = '';
    if (state.logs.length === 0) {
      el.logTableBody.innerHTML = `<tr><td colspan="8" class="empty-log">No transmission records. Run a simulator scenario or wait for telemetry.</td></tr>`;
      return;
    }
    state.logs.forEach((row) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${row.time}</td>
        <td><strong>${row.id}</strong></td>
        <td>${row.loc}</td>
        <td>${row.pitch}° / ${row.roll}°</td>
        <td><strong>${row.delta}°</strong></td>
        <td>${row.vcap} V</td>
        <td><span class="status-pill status-${row.status.toLowerCase()}">${STATUS_LABELS[row.status] ?? row.status}</span></td>
        <td><span class="reason-tag">${row.reason}</span></td>
      `;
      el.logTableBody.appendChild(tr);
    });
  }

  function renderAll() {
    renderBanner();
    renderPipeline();
    renderNodeList();
    renderChannelSelect();
    renderRouteMap();
    renderKpis();
    renderGauge();
    renderCharts();
    renderLogs();
  }

  // -------------------- KONEKSI KE BACKEND SERVER --------------------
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
      el.connText.textContent = 'Live telemetry';

      if (data.nodes && Object.keys(data.nodes).length > 0) {
        state.nodes = {};
        Object.entries(data.nodes).forEach(([k, v]) => {
          state.nodes[k] = {
            ...createDefaultNode(k, v.loc || 'Slope sector', v.vcap || 4.2, v.pitch || 0, v.roll || 0),
            ...v,
            history: v.history || createDefaultNode(k, v.loc, v.vcap, v.pitch, v.roll).history,
          };
        });
        if (!state.nodes[state.selectedNodeId]) state.selectedNodeId = Object.keys(state.nodes)[0];
        const node = state.nodes[state.selectedNodeId];
        state.simTargetPitch = node.pitch;
        state.simTargetRoll = node.roll;
        syncSlidersFromState();
        el.simAutoTick.checked = false;
      }
      if (Array.isArray(data.logs)) {
        state.logs = data.logs;
      }
      renderAll();

      // Buka Server-Sent Events untuk real-time push dari ESP32 / Gateway
      const sse = new EventSource('/api/stream');
      sse.onopen = () => {
        state.backendOnline = true;
        el.connBadge.classList.remove('offline');
        el.connBadge.classList.add('online');
        el.connText.textContent = 'Live telemetry';
      };
      sse.onmessage = (ev) => {
        try {
          const pkt = JSON.parse(ev.data);
          applyIncomingPacket(pkt, true);
        } catch (_) {}
      };
      sse.onerror = () => {
        el.connBadge.classList.remove('online');
        el.connBadge.classList.add('offline');
        el.connText.textContent = 'Telemetry disconnected · reconnecting';
      };
    } catch (_) {
      state.backendOnline = false;
    }
  }

  // -------------------- EVENT HANDLERS --------------------
  function syncSlidersFromState() {
    el.simPitchSlider.value = state.simTargetPitch;
    el.simRollSlider.value = state.simTargetRoll;
    el.simPitchVal.textContent = `${Number(state.simTargetPitch).toFixed(2)}°`;
    el.simRollVal.textContent = `${Number(state.simTargetRoll).toFixed(2)}°`;
  }

  el.simPitchSlider.addEventListener('input', (e) => {
    state.simTargetPitch = parseFloat(e.target.value);
    el.simPitchVal.textContent = `${state.simTargetPitch.toFixed(2)}°`;
    runSimulationStep(state.simTargetPitch, state.simTargetRoll);
  });

  el.simRollSlider.addEventListener('input', (e) => {
    state.simTargetRoll = parseFloat(e.target.value);
    el.simRollVal.textContent = `${state.simTargetRoll.toFixed(2)}°`;
    runSimulationStep(state.simTargetPitch, state.simTargetRoll);
  });

  el.simVibSlider.addEventListener('input', (e) => {
    state.simHarvesterMw = parseInt(e.target.value, 10);
    const label = state.simHarvesterMw < 6 ? 'Low' : state.simHarvesterMw < 18 ? 'Medium' : 'High';
    el.simVibVal.textContent = `${label} (${state.simHarvesterMw} mW)`;
  });

  el.simDeadbandSlider.addEventListener('input', (e) => {
    state.deadband = parseFloat(e.target.value);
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
    state.simTargetPitch = 0.0;
    state.simTargetRoll = 0.0;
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
  });

  el.btnExportCsv.addEventListener('click', () => {
    const header = 'Waktu,Node_ID,Lokasi,Pitch,Roll,Deviasi_Delta,V_Supercap,Status,Alasan_TX\n';
    const rows = state.logs
      .map((r) => `"${r.time}","${r.id}","${r.loc}",${r.pitch},${r.roll},${r.delta},${r.vcap},"${r.status}","${r.reason}"`)
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `railsafe_telemetry_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  });

  // Jam real-time
  setInterval(() => {
    el.liveClock.textContent = `${new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`;
  }, 1000);

  // Siklus simulasi sensor periodik (jika checkbox aktif)
  setInterval(() => {
    if (el.simAutoTick.checked) {
      runSimulationStep();
    }
  }, 2200);

  // Inisialisasi awal
  pushLog({
    time: new Date().toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta' }),
    id: ROUTE_MODULES[0].id,
    loc: ROUTE_MODULES[0].location,
    pitch: '0.10',
    roll: '-0.11',
    delta: '0.15',
    vcap: '4.35',
    status: 'NORMAL',
    reason: 'BOOT_INIT',
  });
  syncSlidersFromState();
  buildRouteMap();
  showOperatorView();
  renderAll();
  window.addEventListener('hashchange', () => showOperatorView(true));
  const chartResizeObserver = new ResizeObserver(renderCharts);
  chartResizeObserver.observe(el.tiltChart);
  chartResizeObserver.observe(el.vcapChart);
  connectBackend();
})();
