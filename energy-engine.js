/**
 * RAILSAFE-EH — Energy Demand & Rail Vibration Harvesting Simulation Engine
 *
 * Physics and parameter baselines derived from:
 * "Design of a Railway Slope Movement Monitoring System Powered by a Rail
 * Vibration Energy Harvester for Supporting Railway Safety" (2026)
 * & event-based energy conservation integration (energy_model.py).
 *
 * Core Equations:
 *   E_stage   = V_sys * I_stage * t_stage                 [J]
 *   E_pass    = P_harv * t_vib * eta_conv                 [J / train]
 *   E_cap     = 0.5 * C * (V_max^2 - V_min^2)             [J usable]
 *   V(E)      = sqrt(V_min^2 + 2 * E_stored / C)          [V]
 *   Delta_deg = arccos((a . a0) / (||a|| * ||a0||))       [deg]
 */
window.RAILSAFE_ENERGY = (() => {
  'use strict';

  // Local DAOP 2 Bandung corridor traffic profiles (Gapeka 2025/2026)
  const CORRIDOR_PROFILES = {
    nagreg: {
      id: 'nagreg',
      label: 'Cicalengka – Leles (Nagreg)',
      shortLabel: 'Nagreg · 40 KA',
      trainsPerDay: 40,
      breakdown: '32 IC · 6 CL · 2 Freight',
      maxGapMin: 168, // 2h 48m (23:35 -> 02:23)
      maxGapWindow: '23:35 – 02:23 WIB',
      nodeIds: ['CH-01', 'CH-02', 'CH-03'],
    },
    cipeundeuy: {
      id: 'cipeundeuy',
      label: 'Warungbandrek – Cirahayu (Cipeundeuy)',
      shortLabel: 'Cipeundeuy · 30 KA',
      trainsPerDay: 30,
      breakdown: '28 IC · 2 Freight',
      maxGapMin: 168, // 2h 48m
      maxGapWindow: '23:35 – 02:23 WIB',
      nodeIds: ['CH-04', 'CH-05'],
    },
    sasaksaat: {
      id: 'sasaksaat',
      label: 'Purwakarta – Padalarang (Sasaksaat)',
      shortLabel: 'Sasaksaat · 28 KA',
      trainsPerDay: 28,
      breakdown: '22 IC · 4 CL Garut · 2 Freight',
      maxGapMin: 190, // 3h 10m
      maxGapWindow: '23:40 – 02:50 WIB',
      nodeIds: ['SN-01', 'SN-02', 'SN-03'],
    },
    metro: {
      id: 'metro',
      label: 'Padalarang – Cicalengka (Bandung Metro)',
      shortLabel: 'Bandung Metro · 62 KA',
      trainsPerDay: 62,
      breakdown: '30 CL Bandung Raya · 30 IC · 2 Freight',
      maxGapMin: 110, // 1h 50m
      maxGapWindow: '00:15 – 02:05 WIB',
      nodeIds: [],
    },
    closure: {
      id: 'closure',
      label: 'Landslide Track Closure (Outage)',
      shortLabel: 'Closure · 0 KA',
      trainsPerDay: 0,
      breakdown: '0 trains · Emergency holdover',
      maxGapMin: 1440,
      maxGapWindow: '00:00 – 24:00 WIB',
      nodeIds: [],
    },
  };

  // Three literature piezoelectric harvester tiers (Paper Table 4.5)
  const HARVESTER_TIERS = {
    low: {
      id: 'low',
      label: 'Low · 16 µW (Shan et al., 2022)',
      shortLabel: '16 µW',
      powerMw: 0.016,
      source: 'Compact piezo stack (lab RMS)',
    },
    medium: {
      id: 'medium',
      label: 'Medium · 1.05 mW (Min et al., 2024)',
      shortLabel: '1.05 mW',
      powerMw: 1.05,
      source: 'Double-arch piezo (3 Hz, 8 kN)',
    },
    high: {
      id: 'high',
      label: 'High · 193 mW (Min et al., 2023)',
      shortLabel: '193 mW',
      powerMw: 193.0,
      source: 'Arch piezo stack (3 Hz, 21 kN)',
    },
    custom: {
      id: 'custom',
      label: 'Custom Harvester',
      shortLabel: 'Custom',
      powerMw: 120.0,
      source: 'User-defined mechanical output',
    },
  };

  // Communication radio profiles (Paper Table 3.2 Wi-Fi + Ch. 5.2 LoRa rec.)
  const RADIO_PROFILES = {
    wifi: {
      id: 'wifi',
      label: 'Wi-Fi ESP32 (Paper Baseline)',
      shortLabel: 'Wi-Fi',
      txCurrentMa: 150,
      txDurationS: 1.0, // 495 mJ @ 3.3 V
    },
    lora: {
      id: 'lora',
      label: 'LoRa 920–923 MHz (Ch. 5.2 Rec.)',
      shortLabel: 'LoRa',
      txCurrentMa: 45,
      txDurationS: 0.25, // 37.1 mJ @ 3.3 V
    },
    nbiot: {
      id: 'nbiot',
      label: 'NB-IoT Cellular (Remote Slope)',
      shortLabel: 'NB-IoT',
      txCurrentMa: 180,
      txDurationS: 1.8, // 1,069 mJ @ 3.3 V
    },
  };

  // Four paper operating scenarios (Paper Table 4.4)
  const OPERATING_SCENARIOS = {
    A: { id: 'A', label: 'Scenario A · Continuous TX', readIntervalS: 10, txIntervalMin: 10 / 60, periodicTxPerDay: 8640 },
    B: { id: 'B', label: 'Scenario B · 5-min TX',     readIntervalS: 10, txIntervalMin: 5,       periodicTxPerDay: 288 },
    C: { id: 'C', label: 'Scenario C · 10 s / 1 h TX', readIntervalS: 10, txIntervalMin: 60,      periodicTxPerDay: 24 },
    D: { id: 'D', label: 'Scenario D · 60 s / 1 h TX', readIntervalS: 60, txIntervalMin: 60,      periodicTxPerDay: 24 },
  };

  // Integrated multi-use-case presets
  const USE_CASE_PRESETS = [
    {
      id: 'paper_nagreg',
      label: 'Paper Scen. D · Nagreg',
      tag: '203% Baseline',
      config: {
        corridorId: 'nagreg',
        trainsPerDay: 40,
        maxGapMin: 168,
        harvesterTier: 'high',
        harvesterPowerMw: 193,
        vibDurationS: 10,
        convEfficiencyPct: 70,
        capacitanceF: 1.0,
        vMax: 5.5,
        vMin: 3.5,
        leakageUw: 0,
        scenarioId: 'D',
        readIntervalS: 60,
        txIntervalMin: 60,
        radioId: 'wifi',
        eventTxPerDay: 0,
        pitchDeg: 0.14,
        rollDeg: -0.09,
        vibNoiseG: 0.01,
      },
    },
    {
      id: 'paper_cipeundeuy',
      label: 'Paper Scen. D · Cipeundeuy',
      tag: '152% East',
      config: {
        corridorId: 'cipeundeuy',
        trainsPerDay: 30,
        maxGapMin: 168,
        harvesterTier: 'high',
        harvesterPowerMw: 193,
        vibDurationS: 10,
        convEfficiencyPct: 70,
        capacitanceF: 1.0,
        vMax: 5.5,
        vMin: 3.5,
        leakageUw: 0,
        scenarioId: 'D',
        readIntervalS: 60,
        txIntervalMin: 60,
        radioId: 'wifi',
        eventTxPerDay: 0,
        pitchDeg: 0.16,
        rollDeg: -0.10,
        vibNoiseG: 0.01,
      },
    },
    {
      id: 'paper_scen_c',
      label: 'Legacy 10 s · Scen. C',
      tag: '69% Deficit',
      config: {
        corridorId: 'nagreg',
        trainsPerDay: 40,
        maxGapMin: 168,
        harvesterTier: 'high',
        harvesterPowerMw: 193,
        vibDurationS: 10,
        convEfficiencyPct: 70,
        capacitanceF: 1.0,
        vMax: 5.5,
        vMin: 3.5,
        leakageUw: 0,
        scenarioId: 'C',
        readIntervalS: 10,
        txIntervalMin: 60,
        radioId: 'wifi',
        eventTxPerDay: 2,
        pitchDeg: 2.8,
        rollDeg: 1.1,
        vibNoiseG: 0.02,
      },
    },
    {
      id: 'lora_upgrade',
      label: 'LoRa 920 MHz · East',
      tag: 'Ch. 5.2 Rec.',
      config: {
        corridorId: 'cipeundeuy',
        trainsPerDay: 30,
        maxGapMin: 168,
        harvesterTier: 'high',
        harvesterPowerMw: 193,
        vibDurationS: 10,
        convEfficiencyPct: 70,
        capacitanceF: 1.0,
        vMax: 5.5,
        vMin: 3.5,
        leakageUw: 10,
        scenarioId: 'D',
        readIntervalS: 60,
        txIntervalMin: 15,
        radioId: 'lora',
        eventTxPerDay: 4,
        pitchDeg: 0.22,
        rollDeg: 0.11,
        vibNoiseG: 0.01,
      },
    },
    {
      id: 'sasaksaat_west',
      label: 'Sasaksaat · West',
      tag: '28 KA Local',
      config: {
        corridorId: 'sasaksaat',
        trainsPerDay: 28,
        maxGapMin: 190,
        harvesterTier: 'high',
        harvesterPowerMw: 193,
        vibDurationS: 10,
        convEfficiencyPct: 70,
        capacitanceF: 1.0,
        vMax: 5.5,
        vMin: 3.5,
        leakageUw: 5,
        scenarioId: 'D',
        readIntervalS: 60,
        txIntervalMin: 60,
        radioId: 'wifi',
        eventTxPerDay: 1,
        pitchDeg: -0.18,
        rollDeg: 0.14,
        vibNoiseG: 0.02,
      },
    },
    {
      id: 'landslide_outage',
      label: 'Landslide Outage · 0 KA',
      tag: 'Holdover Alarm',
      config: {
        corridorId: 'closure',
        trainsPerDay: 0,
        maxGapMin: 1440,
        harvesterTier: 'high',
        harvesterPowerMw: 193,
        vibDurationS: 10,
        convEfficiencyPct: 70,
        capacitanceF: 1.0,
        vMax: 5.5,
        vMin: 3.5,
        leakageUw: 0,
        scenarioId: 'D',
        readIntervalS: 60,
        txIntervalMin: 60,
        radioId: 'wifi',
        eventTxPerDay: 6,
        pitchDeg: 6.8,
        rollDeg: -3.2,
        vibNoiseG: 0.02,
      },
    },
    {
      id: 'harvester_medium',
      label: 'Mid Piezo · 1.05 mW',
      tag: 'Min 2024 Check',
      config: {
        corridorId: 'nagreg',
        trainsPerDay: 40,
        maxGapMin: 168,
        harvesterTier: 'medium',
        harvesterPowerMw: 1.05,
        vibDurationS: 10,
        convEfficiencyPct: 70,
        capacitanceF: 1.0,
        vMax: 5.5,
        vMin: 3.5,
        leakageUw: 0,
        scenarioId: 'D',
        readIntervalS: 60,
        txIntervalMin: 60,
        radioId: 'wifi',
        eventTxPerDay: 0,
        pitchDeg: 0.15,
        rollDeg: -0.08,
        vibNoiseG: 0.01,
      },
    },
  ];

  // Default engineering constants (Paper Table 3.2)
  const DEFAULT_CONFIG = {
    vSys: 3.3,
    readCurrentMa: 44,
    readDurationMs: 50,
    sleepCurrentUa: 15,
    ...USE_CASE_PRESETS[0].config,
  };

  /**
   * Computes gravity-vector angular deviation per Paper Eq. (4.2):
   *   Delta = arccos((a . a0) / (||a|| * ||a0||))
   * Plus vibration rejection check: | ||a|| - 1 g | > 0.05 g
   */
  function evaluateSlopeVector(pitchDeg, rollDeg, vibNoiseG = 0) {
    const pRad = (pitchDeg * Math.PI) / 180;
    const rRad = (rollDeg * Math.PI) / 180;

    // Reference gravity vector a0 = (0, 0, 1)
    // Tilted gravity vector a = (sin(p), cos(p)*sin(r), cos(p)*cos(r))
    const ax = Math.sin(pRad);
    const ay = Math.cos(pRad) * Math.sin(rRad);
    const az = Math.cos(pRad) * Math.cos(rRad);
    const magBase = Math.hypot(ax, ay, az) || 1;
    const cosTheta = Math.max(-1, Math.min(1, az / magBase));
    const deltaDeg = Number(((Math.acos(cosTheta) * 180) / Math.PI).toFixed(2));

    const accelMagG = Number((1.0 + Math.abs(vibNoiseG)).toFixed(3));
    const vibrationRejected = Math.abs(accelMagG - 1.0) > 0.05;

    let status = 'NORMAL';
    if (deltaDeg >= 5.0) status = 'BAHAYA';
    else if (deltaDeg >= 2.0) status = 'WASPADA';

    return { deltaDeg, accelMagG, vibrationRejected, status };
  }

  /**
   * Builds realistic 24-hour train passage timestamps (in minutes, 0..1440)
   * honoring the local corridor's daily count and longest night headway gap
   * (e.g., Nagreg 23:35 -> 02:23 = 168 min).
   */
  function buildTrainPassageTimes(trainsPerDay, maxGapMin) {
    const count = Math.max(0, Math.round(trainsPerDay));
    if (count === 0) return [];

    // Place the longest night gap centered around 01:00 WIB (23:35 -> 02:23)
    const gapStart = 1440 - 25; // 23:35 -> wraps into next day
    const gapLen = Math.min(720, Math.max(30, maxGapMin || 168));
    const firstTrainMin = Math.max(10, gapLen - 25); // ~02:23 WIB (143 min)
    const lastTrainMin = gapStart; // 23:35 WIB (1415 min)
    const activeSpan = Math.max(60, lastTrainMin - firstTrainMin);

    if (count === 1) return [Math.round(firstTrainMin + activeSpan / 2)];

    const times = [];
    for (let i = 0; i < count; i++) {
      // Slight realistic peak clustering (morning 06:00-09:00 & evening 16:00-20:00)
      const u = i / (count - 1);
      const wave = 0.025 * Math.sin(u * Math.PI * 4);
      const t = firstTrainMin + Math.max(0, Math.min(1, u + wave)) * activeSpan;
      times.push(Math.round(t));
    }
    return times.sort((a, b) => a - b);
  }

  /**
   * Computes full daily energy demand, harvesting yield, supercapacitor sizing,
   * 24-hour event-based voltage/energy trace, and Scenario A-D matrix.
   */
  function simulateEnergy(rawCfg) {
    const cfg = { ...DEFAULT_CONFIG, ...rawCfg };
    const radio = RADIO_PROFILES[cfg.radioId] || RADIO_PROFILES.wifi;
    const vSys = Number(cfg.vSys) || 3.3;
    const readCurrentA = (Number(cfg.readCurrentMa) || 44) / 1000;
    const readDurS = (Number(cfg.readDurationMs) || 50) / 1000;
    const txCurrentA = (Number(cfg.txCurrentMa ?? radio.txCurrentMa)) / 1000;
    const txDurS = Number(cfg.txDurationS ?? radio.txDurationS);
    const sleepCurrentA = (Number(cfg.sleepCurrentUa) || 15) / 1e6;
    const leakageW = Math.max(0, Number(cfg.leakageUw) || 0) / 1e6;

    const readIntervalS = Math.max(1, Number(cfg.readIntervalS) || 60);
    const txIntervalMin = Math.max(readIntervalS / 60, Number(cfg.txIntervalMin) || 60);
    const eventTxPerDay = Math.max(0, Number(cfg.eventTxPerDay) || 0);

    // 1. Single-event stage energies (Paper Table 4.3)
    const eReadJ = vSys * readCurrentA * readDurS;       // 7.26 mJ baseline
    const eTxJ = vSys * txCurrentA * txDurS;             // 495 mJ Wi-Fi / 37.1 mJ LoRa
    const pSleepW = vSys * sleepCurrentA;                // 49.5 µW baseline
    const txToReadRatio = eReadJ > 0 ? eTxJ / eReadJ : 0;

    // 2. Daily demand breakdown (86,400 s/day)
    const readsPerDay = 86400 / readIntervalS;
    const periodicTxPerDay = 1440 / txIntervalMin;
    const totalTxPerDay = periodicTxPerDay + eventTxPerDay;

    const totalReadTimeS = Math.min(86400, readsPerDay * readDurS);
    const totalTxTimeS = Math.min(86400 - totalReadTimeS, totalTxPerDay * txDurS);
    const totalSleepTimeS = Math.max(0, 86400 - totalReadTimeS - totalTxTimeS);

    const demandReadJ = readsPerDay * eReadJ;
    const demandTxJ = totalTxPerDay * eTxJ;
    const demandSleepJ = totalSleepTimeS * pSleepW;
    const demandLeakageJ = 86400 * leakageW;
    const totalDemandDayJ = demandReadJ + demandTxJ + demandSleepJ + demandLeakageJ;
    const meanPowerW = totalDemandDayJ / 86400;

    // 3. Vibration energy harvesting (Paper Table 4.5)
    const harvesterPowerW = Math.max(0, Number(cfg.harvesterPowerMw) || 0) / 1000;
    const vibDurationS = Math.max(1, Number(cfg.vibDurationS) || 10);
    const eta = Math.max(0.05, Math.min(1.0, (Number(cfg.convEfficiencyPct) || 70) / 100));
    const trainsPerDay = Math.max(0, Number(cfg.trainsPerDay) || 0);

    const harvestPerTrainJ = harvesterPowerW * vibDurationS * eta; // 1.351 J @ 193 mW, 10 s, 70%
    const totalHarvestDayJ = harvestPerTrainJ * trainsPerDay;
    const coveragePct = totalDemandDayJ > 0 ? (totalHarvestDayJ / totalDemandDayJ) * 100 : 0;
    const netBalanceDayJ = totalHarvestDayJ - totalDemandDayJ;

    // 4. Supercapacitor storage & holdover (Paper Section 4.4.4)
    const C = Math.max(0.1, Number(cfg.capacitanceF) || 1.0);
    const vMax = Math.max(3.6, Number(cfg.vMax) || 5.5);
    const vMin = Math.max(2.0, Math.min(vMax - 0.5, Number(cfg.vMin) || 3.5));
    const usableCapJ = 0.5 * C * (vMax * vMax - vMin * vMin); // 9.0 J for 1 F (5.5->3.5 V)
    const maxGapMin = Math.max(10, Number(cfg.maxGapMin) || 168);
    const maxGapEnergyJ = meanPowerW * (maxGapMin * 60);
    const minCapRequiredF = (2 * maxGapEnergyJ) / (vMax * vMax - vMin * vMin);
    const autonomyHours = meanPowerW > 0 ? usableCapJ / meanPowerW / 3600 : 999;

    // 5. Event-based 24-hour energy conservation simulation (00:00 -> 24:00 WIB)
    const passTimesMin = buildTrainPassageTimes(trainsPerDay, maxGapMin);
    const vFromStored = (eStored) => Math.sqrt(vMin * vMin + (2 * Math.max(0, eStored)) / C);

    // Start at 80% usable charge (or 100% during emergency closure check to show full holdover curve)
    let storedJ = trainsPerDay === 0 ? usableCapJ : usableCapJ * 0.8;
    let minStoredJ = storedJ;
    let spilledJ = 0;
    let deficitJ = 0;

    // Build 96 quarter-hour sample points + exact train-pass events for crisp canvas plotting
    const events = [];
    for (let m = 0; m <= 1440; m += 15) events.push({ min: m, type: 'sample' });
    passTimesMin.forEach((m) => events.push({ min: m, type: 'train' }));
    events.sort((a, b) => a.min - b.min || (a.type === 'sample' ? -1 : 1));

    const trace = [{ min: 0, storedJ, voltage: vFromStored(storedJ), train: false, deficit: false }];
    let lastMin = 0;

    for (const ev of events) {
      const dtS = Math.max(0, (ev.min - lastMin) * 60);
      if (dtS > 0) {
        const consumed = meanPowerW * dtS;
        if (consumed > storedJ) {
          deficitJ += consumed - storedJ;
          storedJ = 0;
        } else {
          storedJ -= consumed;
        }
        if (storedJ < minStoredJ) minStoredJ = storedJ;
        lastMin = ev.min;
      }

      if (ev.type === 'train') {
        // Record pre-pulse point then post-pulse harvest step
        trace.push({ min: ev.min, storedJ, voltage: vFromStored(storedJ), train: false, deficit: storedJ <= 0.001 });
        const nextE = storedJ + harvestPerTrainJ;
        if (nextE > usableCapJ) {
          spilledJ += nextE - usableCapJ;
          storedJ = usableCapJ;
        } else {
          storedJ = nextE;
        }
        trace.push({ min: ev.min, storedJ, voltage: vFromStored(storedJ), train: true, deficit: false });
      } else {
        trace.push({ min: ev.min, storedJ, voltage: vFromStored(storedJ), train: false, deficit: storedJ <= 0.001 });
      }
    }

    const endStoredJ = storedJ;
    const minVoltage24h = vFromStored(minStoredJ);
    const endVoltage24h = vFromStored(endStoredJ);

    // Verdict per engineering feasibility rules
    let verdict = 'SELF-SUSTAINING';
    let verdictTone = 'normal';
    if (trainsPerDay === 0) {
      verdict = `HOLDOVER ${autonomyHours.toFixed(1)} h`;
      verdictTone = autonomyHours >= 6 ? 'waspada' : 'bahaya';
    } else if (coveragePct >= 110 && deficitJ < 0.01 && C >= minCapRequiredF) {
      verdict = 'SELF-SUSTAINING';
      verdictTone = 'normal';
    } else if (coveragePct >= 85 && deficitJ < 0.5) {
      verdict = 'MARGINAL';
      verdictTone = 'waspada';
    } else {
      verdict = 'ENERGY DEFICIT';
      verdictTone = 'bahaya';
    }

    // 6. Scenario A-D comparison matrix under current corridor, harvester, and radio
    const scenarioMatrix = Object.values(OPERATING_SCENARIOS).map((sc) => {
      const rDay = 86400 / sc.readIntervalS;
      const tDay = sc.periodicTxPerDay + eventTxPerDay;
      const rTime = Math.min(86400, rDay * readDurS);
      const tTime = Math.min(86400 - rTime, tDay * txDurS);
      const sTime = Math.max(0, 86400 - rTime - tTime);
      const demJ = rDay * eReadJ + tDay * eTxJ + sTime * pSleepW + demandLeakageJ;
      const cov = demJ > 0 ? (totalHarvestDayJ / demJ) * 100 : 0;
      const holdH = demJ > 0 ? usableCapJ / (demJ / 86400) / 3600 : 999;
      return {
        id: sc.id,
        readIntervalS: sc.readIntervalS,
        txLabel: sc.id === 'A' ? 'Every read' : sc.id === 'B' ? '5 min' : '1 h + event',
        demandDayJ: demJ,
        coveragePct: cov,
        autonomyHours: holdH,
        feasible: cov >= 100 && trainsPerDay > 0,
      };
    });

    return {
      cfg,
      radio,
      stage: {
        eReadMj: eReadJ * 1000,
        eTxMj: eTxJ * 1000,
        pSleepUw: pSleepW * 1e6,
        txToReadRatio,
      },
      demand: {
        readsPerDay,
        totalTxPerDay,
        readJ: demandReadJ,
        txJ: demandTxJ,
        sleepJ: demandSleepJ,
        leakageJ: demandLeakageJ,
        totalDayJ: totalDemandDayJ,
        meanPowerMw: meanPowerW * 1000,
      },
      harvest: {
        perTrainJ: harvestPerTrainJ,
        totalDayJ: totalHarvestDayJ,
        trainsPerDay,
        coveragePct,
        netBalanceDayJ,
        spilledJ,
        deficitJ,
      },
      storage: {
        capacitanceF: C,
        vMax,
        vMin,
        usableCapJ,
        maxGapMin,
        maxGapEnergyJ,
        minCapRequiredF,
        autonomyHours,
        minVoltage24h,
        endVoltage24h,
      },
      verdict,
      verdictTone,
      passTimesMin,
      trace,
      scenarioMatrix,
    };
  }

  return {
    CORRIDOR_PROFILES,
    HARVESTER_TIERS,
    RADIO_PROFILES,
    OPERATING_SCENARIOS,
    USE_CASE_PRESETS,
    DEFAULT_CONFIG,
    evaluateSlopeVector,
    simulateEnergy,
  };
})();
