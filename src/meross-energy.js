const fs = require('fs');
const path = require('path');
const MerossCloud = require('meross-cloud');
const eventLogger = require('./event-logger');
const db = require('./db');
const dolomitiBillsSync = require('./dolomiti-bills-sync');

class MerossEnergyService {
  constructor() {
    this.tokenFilePath = path.join(__dirname, '..', 'meross-token.json');
    this.cyclesFilePath = path.join(__dirname, '..', 'appliance-cycles.json');
    this.isConfigured = false;
    this.isConnected = false;
    this.meross = null;
    this.devicesMap = new Map(); // uuid -> { device, def, electricity: null }
    this.metricsByName = new Map(); // normalized name -> { powerW, voltageV, currentA, updatedAt, uuid }
    this.relayStateByName = new Map(); // normalized name -> boolean (stato relè da togglex)
    this.recentTurnOffAt = new Map(); // normalized name -> timestamp ms (grace anti-watt fantasma post-OFF)
    this.turnOffGraceMs = 25000;
    this.rollingHistory = new Map(); // normalized name -> Array of { time, timestamp, powerW, voltageV }
    this.consumptionCache = new Map(); // deviceId -> { timestamp, data }
    this.lastAutoRestoreAt = new Map(); // deviceId/name -> timestamp ms (cooldown anti-loop Always-ON)
    this._lastEmittedByKey = new Map(); // normalized name/uuid -> { isOn, powerW }
    this.pollInterval = null;
    this._modulePaused = false;
    this.lastConnectAt = null;
    this.lastMessageAt = null;
    this.mqttStaleThresholdMs = 12 * 60 * 1000;
    this._lastReconnectAt = 0;
    this._reconnectCooldownMs = 60 * 1000;

    // Tariffe Biorarie / Triorarie (ARERA / Mercato Libero medio)
    this.tariffs = {
      F1: 0.29, // Lun-Ven 08:00 - 19:00
      F2: 0.25, // Lun-Ven 07:00-08:00 & 19:00-23:00, Sab 07:00-23:00
      F3: 0.21  // Lun-Sab 23:00-07:00, Domenica e festivi
    };
    this.meterLimitW = 3000; // Contatore standard 3 kW (3300W tolleranza)
    this.overloadThresholdW = 2850;
    this.overloadPersistMs = 15000;
    this.overloadSinceAt = null;
    this.lastOverloadAlertAt = 0;

    // Stato monitoraggio intelligente ciclo Lavatrice
    this.washerState = {
      status: 'idle', // 'idle' | 'running' | 'finishing'
      startedAt: null,
      lowPowerSince: null,
      accumulatedWh: 0,
      peakWatts: 0,
      lastSampleAt: null
    };

    // Stato monitoraggio intelligente ciclo & sicurezza Forno Elettrico
    this.ovenLongRunAlertMs = 120 * 60 * 1000; // 2 ore
    this.ovenCooldownMs = 12 * 60 * 1000;      // 12 min < 25W per gestire i cicli termostato
    this.ovenStartWatts = 300;                 // Distingue riscaldamento forno da orologio/luce
    this.ovenIdleWatts = 25;
    this.ovenState = {
      status: 'idle', // 'idle' | 'running' | 'cooling'
      startedAt: null,
      lowPowerSince: null,
      accumulatedWh: 0,
      peakWatts: 0,
      lastSampleAt: null,
      longRunAlertSent: false,
      awayAlertSent: false
    };
    this._presenceListenerBound = false;

    this.completedCycles = [];
    this.loadCycles();
  }

  normalizeDisplayName(rawName) {
    const trimmed = String(rawName || '').trim();
    if (!trimmed) return trimmed;
    const lower = trimmed.toLowerCase();
    if (lower === 'spina freezer' || lower === 'freezer') return 'Spina Forno';
    return trimmed;
  }

  isOvenPlug(deviceName) {
    const n = this.normalizeDisplayName(deviceName).toLowerCase();
    return n.includes('forno');
  }

  loadCycles() {
    try {
      if (fs.existsSync(this.cyclesFilePath)) {
        this.completedCycles = JSON.parse(fs.readFileSync(this.cyclesFilePath, 'utf8'));
      }
    } catch (_) {
      this.completedCycles = [];
    }
  }

  saveCycles() {
    try {
      fs.writeFileSync(this.cyclesFilePath, JSON.stringify(this.completedCycles.slice(0, 30), null, 2), 'utf8');
    } catch (_) {}
    try {
      db.setHistory('appliance-cycles', this.completedCycles.slice(0, 30)).catch(() => {});
    } catch (_) {}
  }

  getEffectiveTariffs() {
    try {
      const rates = dolomitiBillsSync.getCurrentRates();
      if (rates && rates.electricitySource !== 'default' && rates.electricityEurPerKwh > 0) {
        const base = rates.electricityEurPerKwh;
        return {
          F1: +(base + 0.015).toFixed(4),
          F2: +base.toFixed(4),
          F3: +(Math.max(0.05, base - 0.015)).toFixed(4),
          baseRate: +base.toFixed(4),
          source: rates.electricitySource,
          billsCount: rates.electricityBillsCount,
          latestPeriod: rates.latestElectricityPeriod
        };
      }
    } catch (_) {}
    return { ...this.tariffs, baseRate: this.tariffs.F2, source: 'default', billsCount: 0, latestPeriod: null };
  }

  /**
   * Calcola la fascia oraria corrente (F1, F2, F3) e il relativo costo €/kWh
   */
  getCurrentTariffBand(date = new Date()) {
    const eff = this.getEffectiveTariffs();
    try {
      const electricityHistory = require('./electricity-history');
      if (electricityHistory && typeof electricityHistory.getTariffBandForRomeDate === 'function') {
        const b = electricityHistory.getTariffBandForRomeDate(date);
        return {
          band: b.band,
          label: b.label,
          priceKwh: eff[b.band] ?? eff.baseRate,
          color: b.color,
          source: eff.source,
          isHoliday: Boolean(b.isHoliday)
        };
      }
    } catch (_) {}

    const day = date.getDay(); // 0 = Dom, 1..5 = Lun..Ven, 6 = Sab
    const hour = date.getHours();
    if (day === 0 || hour >= 23 || hour < 7) {
      return { band: 'F3', label: 'Fascia F3 (Notte/Festivi - Economica)', priceKwh: eff.F3, color: 'emerald', source: eff.source };
    }
    if (day >= 1 && day <= 5 && hour >= 8 && hour < 19) {
      return { band: 'F1', label: 'Fascia F1 (Punta Diurna)', priceKwh: eff.F1, color: 'rose', source: eff.source };
    }
    return { band: 'F2', label: 'Fascia F2 (Intermedia Sera/Sabato)', priceKwh: eff.F2, color: 'amber', source: eff.source };
  }

  init() {
    if (this._modulePaused) return;
    if (!this._presenceListenerBound) {
      this._presenceListenerBound = true;
      try {
        const eventBus = require('./event-bus');
        eventBus?.on?.('presence:changed', (evt) => {
          this.handlePresenceChanged(evt);
        });
      } catch (_) {}
    }
    const email = process.env.MEROSS_EMAIL || process.env.EMAIL;
    const password = process.env.MEROSS_PASSWORD || process.env.MEROSS_PASSW || process.env.MEROSS_PASS || process.env.PASSWORD;

    if (!email || !password) {
      console.log('⚡ [Meross Energy] Nessuna credenziale MEROSS_EMAIL/MEROSS_PASSWORD in .env. Monitoraggio consumi disabilitato.');
      return;
    }

    this.isConfigured = true;
    console.log(`⚡ [Meross Energy] Avvio modulo consumi e intelligenza carichi per: ${email}`);

    let tokenData = null;
    if (fs.existsSync(this.tokenFilePath)) {
      try {
        tokenData = JSON.parse(fs.readFileSync(this.tokenFilePath, 'utf8'));
      } catch (e) {
        console.warn('⚡ [Meross Energy] Impossibile leggere meross-token.json:', e.message);
      }
    }

    const options = {
      email,
      password,
      tokenData,
      localHttpFirst: false,
      timeout: 5000,
      logger: (msg) => {
        if (typeof msg === 'string' && (msg.includes('error') || msg.includes('Failed') || msg.includes('Connected'))) {
          console.log(`⚡ [Meross Cloud] ${msg}`);
        }
      }
    };

    try {
      this.meross = new MerossCloud(options);

      this.meross.on('deviceInitialized', (deviceId, deviceDef, device) => {
        const name = (deviceDef.devName || '').trim();
        console.log(`⚡ [Meross Energy] Dispositivo trovato: "${name}" (${deviceDef.deviceType || 'Sconosciuto'}, id: ${deviceId})`);

        this.devicesMap.set(deviceId, { device, def: deviceDef });

        device.on('connected', () => {
          this.lastMessageAt = Date.now();
          this.queryDeviceElectricity(deviceId, device, name);
        });

        device.on('data', () => {
          this.lastMessageAt = Date.now();
        });

        device.on('error', () => {});
      });

      this.meross.on('connected', () => {
        this.isConnected = true;
        this.lastConnectAt = Date.now();
        console.log('⚡ [Meross Energy] Connessione al broker Meross completata.');

        try {
          const newToken = this.meross.getTokenData();
          if (newToken) {
            fs.writeFileSync(this.tokenFilePath, JSON.stringify(newToken, null, 2), 'utf8');
            db.set('meross-token', newToken, true).catch(() => {});
          }
        } catch (e) {
          console.warn('⚡ [Meross Energy] Errore salvataggio token:', e.message);
        }

        this.startPolling();
      });

      this.meross.on('error', (deviceId, error) => {
        console.warn(`⚡ [Meross Energy Warning]:`, error?.message || error);
      });

      this.meross.on('close', () => {
        this.isConnected = false;
        console.log('⚡ [Meross Energy] Connessione chiusa.');
      });

      this.meross.connect((err) => {
        if (err) {
          console.error('⚡ [Meross Energy Error] Connessione fallita:', err.message || err);
        }
      });
    } catch (err) {
      console.error('⚡ [Meross Energy Error] Inizializzazione fallita:', err.message);
    }
  }

  queryDeviceElectricity(deviceId, device, rawName) {
    if (!device) return;

    const name = this.normalizeDisplayName(rawName);
    const normKey = (name || '').toLowerCase();
    if (typeof device.getSystemAllData === 'function') {
      device.getSystemAllData((errAll, resAll) => {
        if (errAll || !resAll) return;
        this.lastMessageAt = Date.now();
        const toggleArr = resAll?.all?.digest?.togglex;
        if (Array.isArray(toggleArr) && toggleArr.length > 0) {
          const ch0 = toggleArr.find(t => t.channel === 0) || toggleArr[0];
          if (ch0 && ch0.onoff !== undefined) {
            const relayOn = ch0.onoff === 1 || ch0.onoff === true;
            this.relayStateByName.set(normKey, relayOn);
            const existing = this.metricsByName.get(normKey);
            if (existing) {
              existing.isOn = relayOn;
              if (relayOn === false) {
                existing.powerW = 0;
                existing.currentA = 0;
              }
            }
            if (relayOn === true) {
              const offAt = this.recentTurnOffAt.get(normKey);
              if (!offAt || (Date.now() - offAt) >= 3000) {
                this.recentTurnOffAt.delete(normKey);
              }
            }
            if (relayOn === false && this.isAlwaysOnProtectedPlug(name)) {
              this.enforceAlwaysOnPlug(deviceId, device, name, relayOn);
            }
          }
        }
      });
    }

    if (typeof device.getControlElectricity !== 'function') return;

    device.getControlElectricity((err, res) => {
      if (err) return;
      if (res) this.lastMessageAt = Date.now();

      if (res && res.electricity) {
        const el = res.electricity;
        let powerW = el.power !== undefined ? +(el.power / 1000).toFixed(1) : 0;
        const voltageV = el.voltage !== undefined ? +(el.voltage / 10).toFixed(1) : 0;
        let currentA = el.current !== undefined ? +(el.current / 10000).toFixed(2) : 0;

        const nowMs = Date.now();
        const knownRelay = this.relayStateByName.get(normKey);
        const offAt = this.recentTurnOffAt.get(normKey);
        const inTurnOffGrace = Boolean(offAt && (nowMs - offAt) < this.turnOffGraceMs);
        if (offAt && !inTurnOffGrace) {
          this.recentTurnOffAt.delete(normKey);
        }
        let isOn = typeof knownRelay === 'boolean' ? knownRelay : (el.power !== undefined ? powerW > 0.1 : false);
        if (knownRelay === false || inTurnOffGrace) {
          powerW = 0;
          currentA = 0;
          isOn = false;
        }
        const data = {
          name,
          uuid: deviceId,
          powerW,
          voltageV,
          currentA,
          isOn,
          updatedAt: nowMs
        };

        const normName = name.toLowerCase();
        this.metricsByName.set(normName, data);

        // Aggiungi a cronologia live (rolling last 60 points)
        let history = this.rollingHistory.get(normName) || [];
        const now = new Date();
        const timeStr = now.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        history.push({
          time: timeStr,
          timestamp: nowMs,
          powerW,
          voltageV
        });
        if (history.length > 60) history.shift();
        this.rollingHistory.set(normName, history);

        // Se è la Lavatrice, aggiorna la macchina a stati per rilevamento automatico ciclo
        if (normName.includes('lavatrice')) {
          this.updateWasherCycleTracker(powerW, nowMs);
        }

        // Se è il Forno Elettrico, aggiorna la macchina a stati per cottura e sicurezza
        if (this.isOvenPlug(name)) {
          this.updateOvenCycleTracker(powerW, nowMs);
        }

        // Controlla se la somma totale supera la soglia di guardia contatore (3 kW)
        this.checkMeterGuard();

        this._maybePublishMerossState({
          name,
          uuid: deviceId,
          isOn: data.isOn,
          powerW,
          voltageV,
          currentA
        });

        // Registra campione nello storico elettrico persistente (lazy require per evitare circular dependency)
        try {
          const electricityHistory = require('./electricity-history');
          if (electricityHistory && typeof electricityHistory.recordSample === 'function') {
            electricityHistory.recordSample({
              source: 'meross',
              deviceId,
              deviceName: name,
              room: this.getPlugRoomName(name),
              powerW,
              isAlwaysOn: this.isAlwaysOnProtectedPlug(name),
              includeInHouseSum: true,
              ts: nowMs
            });
          }
        } catch (_) {}
      }
    });
  }

  /**
   * Macchina a stati per il rilevamento intelligente del ciclo della Lavatrice tramite Meross Wattage
   */
  updateWasherCycleTracker(powerW, nowMs) {
    const st = this.washerState;
    if (st.lastSampleAt) {
      const dtHours = (nowMs - st.lastSampleAt) / 3600000;
      if (st.status !== 'idle' && dtHours > 0 && dtHours < 0.2) {
        st.accumulatedWh += powerW * dtHours;
      }
    }
    st.lastSampleAt = nowMs;

    if (st.status === 'idle') {
      if (powerW > 35) {
        st.status = 'running';
        st.startedAt = new Date(nowMs).toISOString();
        st.lowPowerSince = null;
        st.accumulatedWh = 0;
        st.peakWatts = powerW;
        eventLogger.log('appliance', `🧺 Lavatrice: Inizio ciclo di lavaggio rilevato (${powerW} W)`, {
          device: 'Lavatrice',
          room: 'Bagno Alex',
          source: 'Smart Energy AI'
        });
      }
    } else if (st.status === 'running' || st.status === 'finishing') {
      if (powerW > st.peakWatts) st.peakWatts = powerW;

      if (powerW < 4.5) {
        if (!st.lowPowerSince) {
          st.lowPowerSince = nowMs;
          st.status = 'finishing';
        } else if (nowMs - st.lowPowerSince >= 150000) { // 2.5 minuti sotto 4.5W -> Ciclo completato!
          const durationMin = Math.max(1, Math.round((nowMs - new Date(st.startedAt).getTime()) / 60000));
          const kwh = +(st.accumulatedWh / 1000).toFixed(3);
          const tariff = this.getCurrentTariffBand();
          const costEur = +(kwh * tariff.priceKwh).toFixed(2);

          const cycleEntry = {
            id: `wash_${nowMs}`,
            appliance: 'Lavatrice',
            startedAt: st.startedAt,
            finishedAt: new Date(nowMs).toISOString(),
            durationMin,
            kwh,
            costEur,
            band: tariff.band,
            peakWatts: Math.round(st.peakWatts)
          };

          this.completedCycles.unshift(cycleEntry);
          this.saveCycles();

          eventLogger.log('appliance', `✅ Lavatrice ha terminato il lavaggio! Durata: ${durationMin} min · Consumo: ${kwh} kWh (${costEur} € in ${tariff.band})`, {
            device: 'Lavatrice',
            room: 'Bagno Alex',
            source: 'Smart Energy AI'
          });

          st.status = 'idle';
          st.startedAt = null;
          st.lowPowerSince = null;
          st.accumulatedWh = 0;
          st.peakWatts = 0;
        }
      } else {
        st.lowPowerSince = null;
        st.status = 'running';
      }
    }
  }

  checkMeterGuard(now = Date.now()) {
    let totalW = 0;
    const activeHeavy = [];
    for (const m of this.metricsByName.values()) {
      const effectivePowerW = m?.isOn === false ? 0 : (Number(m?.powerW) || 0);
      totalW += effectivePowerW;
      if (effectivePowerW > 150) {
        activeHeavy.push(`${m.name} (${effectivePowerW}W)`);
      }
    }

    if (totalW >= this.overloadThresholdW) {
      if (!this.overloadSinceAt) {
        this.overloadSinceAt = now;
        return false;
      }
      if ((now - this.overloadSinceAt) >= this.overloadPersistMs && (now - this.lastOverloadAlertAt) > 120000) {
        this.lastOverloadAlertAt = now;
        eventLogger.log('security', `⚠️ ALLERTA CONTATORE 3 kW: Assorbimento critico a ${Math.round(totalW)} W! Carichi attivi: ${activeHeavy.join(', ')}`, {
          source: 'Guardia Contatore 3kW',
          value: totalW
        });
        return true;
      }
      return false;
    }

    this.overloadSinceAt = null;
    return false;
  }

  disconnectMeross() {
    if (this.meross) {
      try { this.meross.disconnectAll?.(true); } catch (_) {}
      try { this.meross.removeAllListeners?.(); } catch (_) {}
      this.meross = null;
    }
    this.isConnected = false;
    this.devicesMap.clear();
  }

  reconnectMeross(reason = 'stale_mqtt') {
    if (this._modulePaused || !this.isConfigured) return false;
    console.warn(`⚡ [Meross Energy] Riavvio connessione MQTT (reason=${reason})...`);
    this.stopPolling();
    this.disconnectMeross();
    this.init();
    return true;
  }

  checkMqttHealth(nowMs = Date.now()) {
    if (this._modulePaused || !this.isConfigured || !this.isConnected) {
      return { stale: false };
    }
    const refTs = this.lastMessageAt || this.lastConnectAt;
    if (refTs && (nowMs - refTs) > this.mqttStaleThresholdMs && (nowMs - this._lastReconnectAt) >= this._reconnectCooldownMs) {
      this._lastReconnectAt = nowMs;
      console.warn(`⚠️ [Meross MQTT] Nessuna telemetria da oltre ${Math.round(this.mqttStaleThresholdMs / 60000)}m (possibile half-open). Riconnessione...`);
      this.reconnectMeross('half_open_stale');
      return { stale: true, reconnecting: true };
    }
    return { stale: false };
  }

  startPolling() {
    if (this._modulePaused) return;
    if (this.pollInterval) clearInterval(this.pollInterval);

    this.pollInterval = setInterval(() => {
      this.checkMqttHealth();
      for (const [deviceId, item] of this.devicesMap.entries()) {
        const name = (item.def?.devName || '').trim();
        this.queryDeviceElectricity(deviceId, item.device, name);
      }
    }, 10000);
    if (typeof this.pollInterval.unref === 'function') {
      this.pollInterval.unref();
    }
  }

  stopPolling() {
    if (this.pollInterval) clearInterval(this.pollInterval);
    this.pollInterval = null;
  }

  pause() {
    this._modulePaused = true;
    this.stopPolling();
    this.disconnectMeross();
  }

  resume() {
    this._modulePaused = false;
    this.init();
  }

  /**
   * Calcola l'analisi completa di Intelligenza Energetica (Vampire Power, Guardia 3kW, Fascia F1/F2/F3, Elettrodomestici)
   */
  getIntelligenceSummary(allHomeDevices = []) {
    const tariff = this.getCurrentTariffBand();
    const plugs = [];
    let totalWatts = 0;
    let standbyWatts = 0;

    for (const m of this.metricsByName.values()) {
      const effectivePowerW = m?.isOn === false ? 0 : (Number(m?.powerW) || 0);
      totalWatts += effectivePowerW;
      const isProtected = this.isAlwaysOnProtectedPlug(m.name);
      const isOvenClock = this.isOvenPlug(m.name) && effectivePowerW <= 3;
      const isVampire = (isProtected || isOvenClock) ? false : (effectivePowerW > 0.4 && effectivePowerW <= 18);
      if (isVampire) {
        standbyWatts += effectivePowerW;
      }

      const annualStandbyKwh = +((effectivePowerW * 24 * 365) / 1000).toFixed(1);
      const annualStandbyEur = +(annualStandbyKwh * 0.25).toFixed(2);

      plugs.push({
        name: m.name,
        uuid: m.uuid,
        powerW: effectivePowerW,
        voltageV: m.voltageV,
        currentA: m?.isOn === false ? 0 : m.currentA,
        isOn: typeof m.isOn === 'boolean' ? m.isOn : (effectivePowerW > 0.1),
        alwaysOn: isProtected,
        powerCutProtected: isProtected,
        isStandbyVampire: isVampire,
        hourlyCostEur: +((effectivePowerW / 1000) * tariff.priceKwh).toFixed(4),
        annualProjectionEur: annualStandbyEur,
        updatedAt: m.updatedAt
      });
    }

    plugs.sort((a, b) => b.powerW - a.powerW);

    const loadPercent = Math.min(100, Math.round((totalWatts / this.meterLimitW) * 100));
    const meterStatus = totalWatts >= this.overloadThresholdW
      ? 'CRITICAL'
      : totalWatts >= 2100
        ? 'WARNING'
        : 'SAFE';

    // Estrai stato elettrodomestici smart da Google Home (Lavastoviglie, Asciugatrice, Dyson) + Lavatrice Meross
    const smartAppliances = [];
    const washerMetric = this.metricsByName.get('spina lavatrice') || this.metricsByName.get('lavatrice');
    smartAppliances.push({
      name: 'Lavatrice (Meross Smart)',
      room: 'Bagno Alex',
      type: 'washer',
      status: this.washerState.status === 'idle' ? 'Pronta / Standby' : this.washerState.status === 'finishing' ? 'Scarico / Fine Ciclo' : 'Lavaggio in corso',
      isRunning: this.washerState.status !== 'idle',
      powerW: washerMetric ? washerMetric.powerW : 0,
      accumulatedKwh: +(this.washerState.accumulatedWh / 1000).toFixed(3),
      startedAt: this.washerState.startedAt
    });

    const ovenMetric = this.metricsByName.get('spina forno') || this.metricsByName.get('forno');
    smartAppliances.push({
      name: 'Forno Elettrico (Meross Smart)',
      room: 'Cucina',
      type: 'oven',
      status: this.ovenState.status === 'idle'
        ? 'Spento / Standby'
        : this.ovenState.status === 'cooling'
          ? 'Mantenimento / Raffreddamento'
          : 'Cottura in corso',
      isRunning: this.ovenState.status !== 'idle',
      powerW: ovenMetric ? ovenMetric.powerW : 0,
      accumulatedKwh: +(this.ovenState.accumulatedWh / 1000).toFixed(3),
      startedAt: this.ovenState.startedAt,
      peakWatts: Math.round(this.ovenState.peakWatts || 0)
    });

    for (const d of allHomeDevices) {
      if (d.category === 'appliance' || d.category === 'climate') {
        const isRunning = d.isOn || (d.extra?.operationalState && !['Standby', 'IDLE', 'OFF'].includes(String(d.extra.operationalState)));
        smartAppliances.push({
          id: d.id,
          name: d.name,
          room: d.room,
          type: d.category,
          status: d.extra?.phase || d.extra?.fanState || (d.isOn ? 'Attivo' : 'Standby'),
          operationalState: d.extra?.operationalState || (d.isOn ? 'RUNNING' : 'STANDBY'),
          countdownSeconds: d.extra?.countdownSeconds || 0,
          fanSpeed: d.extra?.fanSpeed || null,
          isRunning: Boolean(isRunning)
        });
      }
    }

    return {
      isConfigured: this.isConfigured,
      isConnected: this.isConnected,
      lastMessageAt: this.lastMessageAt,
      totalWatts: +totalWatts.toFixed(1),
      meterGuard: {
        limitW: this.meterLimitW,
        overloadW: this.overloadThresholdW,
        currentW: +totalWatts.toFixed(1),
        loadPercent,
        status: meterStatus,
        availableW: Math.max(0, Math.round(this.meterLimitW - totalWatts))
      },
      tariff: {
        ...tariff,
        allBands: this.getEffectiveTariffs(),
        currentHourlyCostEur: +((totalWatts / 1000) * tariff.priceKwh).toFixed(3),
        advice: tariff.band === 'F1'
          ? 'Sei in Fascia F1 (più cara). Avviando Lavatrice/Lavastoviglie dopo le 19:00 (F2) o le 23:00 (F3) risparmi fino al 28%.'
          : tariff.band === 'F2'
            ? 'Sei in Fascia F2 intermedia. Buon momento per i carichi domestici.'
            : 'Sei in Fascia F3 economica! Momento ideale per avviare Lavatrice, Asciugatrice e Lavastoviglie.'
      },
      vampireAnalysis: {
        standbyWatts: +standbyWatts.toFixed(1),
        annualWasteKwh: +((standbyWatts * 24 * 365) / 1000).toFixed(1),
        annualWasteEur: +(((standbyWatts * 24 * 365) / 1000) * (this.getEffectiveTariffs().baseRate || 0.25)).toFixed(2),
        vampireDevices: plugs.filter(p => p.isStandbyVampire)
      },
      plugs,
      washerTracker: {
        ...this.washerState,
        recentCycles: this.completedCycles.slice(0, 10)
      },
      ovenTracker: {
        ...this.ovenState,
        recentCycles: this.completedCycles.filter((c) => c.appliance === 'Forno Elettrico').slice(0, 5)
      },
      smartAppliances,
      todayMeasured: (() => {
        try {
          const eh = require('./electricity-history');
          return eh && typeof eh.getTodaySummaryCached === 'function' ? eh.getTodaySummaryCached() : null;
        } catch (_) {
          return null;
        }
      })()
    };
  }

  enrichDevices(devices) {
    if (!Array.isArray(devices)) return devices;

    let totalWatts = 0;

    for (const d of devices) {
      const rawName = (d.name || d.displayName || '').trim().toLowerCase();
      if (!rawName) continue;
      const normName = this.normalizeDisplayName(rawName).toLowerCase();

      let match = this.metricsByName.get(normName) || this.metricsByName.get(rawName);
      if (!match) {
        for (const [key, val] of this.metricsByName.entries()) {
          if (key && key.length > 2 && (normName.includes(key) || key.includes(normName) || rawName.includes(key) || key.includes(rawName))) {
            match = val;
            break;
          }
        }
      }

      if (match) {
        d.energy = {
          powerW: match.powerW,
          voltageV: match.voltageV,
          currentA: match.currentA,
          updatedAt: match.updatedAt
        };
        d.connectivity = 'ONLINE';
        if (match.isOn !== undefined && (d.isOn === undefined || d.isStale)) {
          d.isOn = Boolean(match.isOn);
        }
        if (match.powerW > 1.5) {
          d.isOn = true;
        }
        if (d.isOn && match.powerW > 0) {
          totalWatts += match.powerW;
        }
      }
    }

    const intelligence = this.getIntelligenceSummary(devices);

    return {
      devices,
      energySummary: {
        isConfigured: this.isConfigured,
        isConnected: this.isConnected,
        totalWatts: intelligence.totalWatts,
        monitoredDevicesCount: this.metricsByName.size,
        meterGuard: intelligence.meterGuard,
        tariff: intelligence.tariff,
        vampireAnalysis: intelligence.vampireAnalysis,
        washerTracker: intelligence.washerTracker,
        ovenTracker: intelligence.ovenTracker,
        smartAppliances: intelligence.smartAppliances,
        plugs: intelligence.plugs
      }
    };
  }

  formatLocalDate(date = new Date()) {
    const d = new Date(date);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  async fetchDeviceDailyConsumption(deviceId, item) {
    const cachedDaily = this.consumptionCache.get(deviceId);
    if (cachedDaily && (Date.now() - cachedDaily.timestamp < 3 * 60 * 1000)) {
      return cachedDaily.data;
    }
    if (item.device && typeof item.device.getControlPowerConsumptionX === 'function') {
      try {
        const dailyRaw = await new Promise((resolve) => {
          const timeout = setTimeout(() => resolve([]), 4500);
          item.device.getControlPowerConsumptionX((err, res) => {
            clearTimeout(timeout);
            if (err || !res?.consumptionx) return resolve([]);
            resolve(res.consumptionx);
          });
        });
        this.consumptionCache.set(deviceId, { timestamp: Date.now(), data: dailyRaw });
        return dailyRaw;
      } catch (err) {
        console.warn(`[Meross ConsumptionX Error]:`, err.message);
      }
    }
    return [];
  }

  filterDailyByTimeframe(daily, timeframe = '30d') {
    if (!Array.isArray(daily) || daily.length === 0) return [];
    const sorted = [...daily].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    switch (timeframe) {
      case 'today':
        return sorted.slice(-1);
      case 'yesterday':
        return sorted.slice(-2, -1);
      case '7d':
        return sorted.slice(-7);
      case '14d':
        return sorted.slice(-14);
      case 'all':
        return sorted;
      case '30d':
      default:
        return sorted.slice(-30);
    }
  }

  getTimeframeLabel(timeframe) {
    switch (timeframe) {
      case 'today': return 'Oggi (Ultime 24h)';
      case '7d': return 'Ultimi 7 Giorni (Settimana)';
      case '14d': return 'Ultimi 14 Giorni (2 Settimane)';
      case 'all': return 'Intero Storico Registrato';
      case '30d':
      default: return 'Ultimi 30 Giorni (Mese)';
    }
  }

  isAlwaysOnProtectedPlug(deviceName) {
    const n = String(deviceName || '').trim().toLowerCase();
    if (!n) return false;
    return n.includes('frigo');
  }

  enforceAlwaysOnPlug(deviceId, device, name, relayOn) {
    if (!this.isAlwaysOnProtectedPlug(name) || relayOn !== false) {
      return false;
    }
    const key = String(deviceId || name || '').trim().toLowerCase();
    const now = Date.now();
    const lastAt = this.lastAutoRestoreAt.get(key) || 0;
    if (now - lastAt < 30000) {
      return false;
    }
    this.lastAutoRestoreAt.set(key, now);

    const normKey = String(name || '').trim().toLowerCase();
    this.relayStateByName.set(normKey, true);
    const existing = this.metricsByName.get(normKey);
    if (existing) {
      existing.isOn = true;
      existing.updatedAt = now;
    }

    if (device && typeof device.controlToggleX === 'function') {
      try {
        device.controlToggleX(0, true, (err) => {
          if (err) {
            console.warn(`🔒 [Meross Always-ON] Errore auto-ripristino "${name}":`, err?.message || err);
          }
        });
      } catch (err) {
        console.warn(`🔒 [Meross Always-ON] Eccezione auto-ripristino "${name}":`, err?.message || err);
      }
    }

    eventLogger.log('security', `🔒 Auto-ripristino presa Always-ON "${name}" (trovata OFF, riattivata subito per protezione alimenti)`);

    try {
      const notifier = require('./notifier');
      if (notifier && typeof notifier.send === 'function') {
        notifier.send({
          category: 'security',
          level: 'critical',
          force: true,
          title: `🔒 Auto-ripristino ${name}`,
          message: `La presa protetta "${name}" è risultata spenta (OFF) ed è stata riattivata automaticamente per proteggere gli alimenti.`,
          dedupKey: `meross-always-on:${key}`,
          targetUrl: '/#energy'
        }).catch(() => {});
      }
    } catch (_) {}

    return true;
  }

  getPlugRoomName(deviceName) {
    const n = (deviceName || '').toLowerCase();
    if (n.includes('lavatrice') || n.includes('asciugatrice')) return 'Bagno Alex';
    if (n.includes('cucina') || n.includes('lavastoviglie') || n.includes('frigo') || n.includes('freezer') || n.includes('forno')) return 'Cucina';
    if (n.includes('computer') || n.includes('dyson') || n.includes('cameretta')) return 'Cameretta';
    if (n.includes('monitor')) return 'Camera da letto';
    return 'Salone';
  }

  /**
   * Macchina a stati per il rilevamento intelligente del Forno Elettrico (resiliente ai cicli del termostato) e sicurezza
   */
  updateOvenCycleTracker(powerW, nowMs = Date.now()) {
    const st = this.ovenState;
    if (st.lastSampleAt) {
      const dtHours = (nowMs - st.lastSampleAt) / 3600000;
      if (st.status !== 'idle' && dtHours > 0 && dtHours < 0.2) {
        st.accumulatedWh += powerW * dtHours;
      }
    }
    st.lastSampleAt = nowMs;

    if (st.status === 'idle') {
      if (powerW >= this.ovenStartWatts) {
        st.status = 'running';
        st.startedAt = new Date(nowMs).toISOString();
        st.lowPowerSince = null;
        st.accumulatedWh = 0;
        st.peakWatts = powerW;
        st.longRunAlertSent = false;
        st.awayAlertSent = false;
        eventLogger.log('appliance', `🔥 Forno Elettrico: Accensione rilevata (${Math.round(powerW)} W)`, {
          device: 'Forno Elettrico',
          room: 'Cucina',
          source: 'Smart Energy AI'
        });
      }
      return;
    }

    if (powerW > st.peakWatts) st.peakWatts = powerW;

    const elapsedMs = st.startedAt ? (nowMs - new Date(st.startedAt).getTime()) : 0;
    if (!st.longRunAlertSent && elapsedMs >= this.ovenLongRunAlertMs) {
      st.longRunAlertSent = true;
      const elapsedMin = Math.round(elapsedMs / 60000);
      eventLogger.log('security', `🔥 Promemoria Forno Elettrico: attivo da ${elapsedMin} min (${Math.round(powerW)} W).`, {
        device: 'Forno Elettrico',
        room: 'Cucina',
        source: 'Smart Energy AI'
      });
      try {
        const notifier = require('./notifier');
        if (notifier && typeof notifier.send === 'function') {
          notifier.send({
            category: 'security',
            level: 'warning',
            force: true,
            title: '🔥 Promemoria Forno Elettrico',
            message: 'Il Forno Elettrico è attivo da oltre 2 ore. Verifica se è ancora in cottura oppure spegni Spina Forno da app.',
            dedupKey: 'meross-oven-long-run',
            targetUrl: '/#energy'
          }).catch(() => {});
        }
      } catch (_) {}
    }

    if (powerW < this.ovenIdleWatts) {
      if (!st.lowPowerSince) {
        st.lowPowerSince = nowMs;
        st.status = 'cooling';
      } else if ((nowMs - st.lowPowerSince) >= this.ovenCooldownMs) {
        const durationMin = Math.max(1, Math.round((st.lowPowerSince - new Date(st.startedAt).getTime()) / 60000));
        const kwh = +(st.accumulatedWh / 1000).toFixed(3);
        const tariff = this.getCurrentTariffBand();
        const costEur = +(kwh * tariff.priceKwh).toFixed(2);

        const cycleEntry = {
          id: `oven_${nowMs}`,
          appliance: 'Forno Elettrico',
          startedAt: st.startedAt,
          finishedAt: new Date(nowMs).toISOString(),
          durationMin,
          kwh,
          costEur,
          band: tariff.band,
          peakWatts: Math.round(st.peakWatts)
        };

        this.completedCycles.unshift(cycleEntry);
        if (this.completedCycles.length > 30) this.completedCycles.length = 30;
        this.saveCycles();

        eventLogger.log('appliance', `✅ Forno Elettrico spento: cottura completata! Durata: ${durationMin} min · Consumo: ${kwh} kWh (${costEur} € in ${tariff.band})`, {
          device: 'Forno Elettrico',
          room: 'Cucina',
          source: 'Smart Energy AI'
        });

        st.status = 'idle';
        st.startedAt = null;
        st.lowPowerSince = null;
        st.accumulatedWh = 0;
        st.peakWatts = 0;
        st.longRunAlertSent = false;
        st.awayAlertSent = false;
      }
    } else {
      st.lowPowerSince = null;
      st.status = 'running';
    }
  }

  handlePresenceChanged(evt = {}) {
    if (!evt || evt.person !== 'Casa' || evt.status !== 'away') return false;
    if (this.ovenState.status === 'idle' || this.ovenState.awayAlertSent) return false;

    this.ovenState.awayAlertSent = true;
    const ovenMetric = this.metricsByName.get('spina forno') || this.metricsByName.get('forno');
    const ovenW = ovenMetric ? Number(ovenMetric.powerW) || 0 : 0;

    eventLogger.log('security', `🔥 ALLERTA SICUREZZA: Casa vuota (Away) con Forno Elettrico attivo (${Math.round(ovenW)} W)!`, {
      device: 'Forno Elettrico',
      room: 'Cucina',
      source: 'Smart Energy AI'
    });

    try {
      const notifier = require('./notifier');
      if (notifier && typeof notifier.send === 'function') {
        notifier.send({
          category: 'security',
          level: 'critical',
          force: true,
          title: '🔥 Sicurezza Forno: Casa Vuota!',
          message: `Tutti sono usciti di casa ma il Forno Elettrico risulta ancora attivo (${Math.round(ovenW)} W). Puoi spegnere Spina Forno da remoto nell'app.`,
          dedupKey: 'meross-oven-away',
          targetUrl: '/#energy'
        }).catch(() => {});
      }
    } catch (_) {}

    return true;
  }

  async getAllPlugsReport(timeframe = '30d') {
    const tariff = this.getCurrentTariffBand();
    const priceKwh = tariff.priceKwh || 0.25;
    const plugsReport = [];

    // Query parallela di tutte le prese registrate
    const promises = [];
    for (const [deviceId, item] of this.devicesMap.entries()) {
      promises.push((async () => {
        const name = this.normalizeDisplayName(item.def?.devName || '');
        const normName = name.toLowerCase();
        const live = this.metricsByName.get(normName) || {
          name,
          uuid: deviceId,
          powerW: 0,
          voltageV: 230,
          currentA: 0,
          isOn: false,
          updatedAt: Date.now()
        };

        const dailyRaw = await this.fetchDeviceDailyConsumption(deviceId, item);
        const sortedDaily = [...dailyRaw]
          .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
          .map(d => ({
            date: d.date,
            wh: d.value,
            kwh: +(d.value / 1000).toFixed(3),
            costEur: +((d.value / 1000) * priceKwh).toFixed(2)
          }));

        const filtered = this.filterDailyByTimeframe(sortedDaily, timeframe);
        const periodWh = filtered.reduce((acc, curr) => acc + curr.wh, 0);
        const periodKwh = +(periodWh / 1000).toFixed(3);
        const periodCostEur = +(periodKwh * priceKwh).toFixed(2);
        const daysCount = Math.max(1, filtered.length);
        const dailyAvgKwh = +(periodKwh / daysCount).toFixed(2);
        const dailyAvgCostEur = +(dailyAvgKwh * priceKwh).toFixed(2);

        // Calcola giorno di picco e giorno più economico
        let peakDay = null;
        let lowestDay = null;
        if (filtered.length > 0) {
          const byKwh = [...filtered].sort((a, b) => b.kwh - a.kwh);
          peakDay = byKwh[0];
          lowestDay = byKwh[byKwh.length - 1];
        }

        const isProtected = this.isAlwaysOnProtectedPlug(name);
        const isOvenClock = this.isOvenPlug(name) && (live.powerW || 0) <= 3;
        const isVampire = (isProtected || isOvenClock) ? false : (live.powerW > 0.4 && live.powerW <= 18);
        const annualProjectionEur = +(((live.powerW * 24 * 365) / 1000) * priceKwh).toFixed(2);

        return {
          name,
          uuid: deviceId,
          room: this.getPlugRoomName(name),
          model: item.def?.deviceType || 'Smart Plug',
          hardware: item.def?.hdwareVersion,
          firmware: item.def?.fmwareVersion,
          alwaysOn: isProtected,
          powerCutProtected: isProtected,
          live: {
            powerW: live.powerW,
            voltageV: live.voltageV,
            currentA: live.currentA,
            isOn: live.isOn !== false,
            updatedAt: live.updatedAt
          },
          periodWh,
          periodKwh,
          periodCostEur,
          daysCount,
          dailyAvgKwh,
          dailyAvgCostEur,
          peakDay,
          lowestDay,
          isStandbyVampire: isVampire,
          annualProjectionEur,
          daily: filtered
        };
      })());
    }

    const rawPlugs = await Promise.all(promises);

    // Ordina per consumo decrescente
    rawPlugs.sort((a, b) => b.periodKwh - a.periodKwh);

    // Calcola totali generali
    const grandTotalWh = rawPlugs.reduce((acc, p) => acc + p.periodWh, 0);
    const grandTotalKwh = +(grandTotalWh / 1000).toFixed(2);
    const grandTotalCostEur = +(grandTotalKwh * priceKwh).toFixed(2);
    const grandTotalPowerW = +(rawPlugs.reduce((acc, p) => acc + (p.live.powerW || 0), 0)).toFixed(1);
    const maxPeriodKwh = rawPlugs.length > 0 ? Math.max(...rawPlugs.map(p => p.periodKwh)) : 1;

    // Aggiungi percentuale di incidenza sul totale casa e barra normalizzata
    for (const p of rawPlugs) {
      p.sharePercent = grandTotalKwh > 0 ? Math.round((p.periodKwh / grandTotalKwh) * 100) : 0;
      p.barRelativePercent = maxPeriodKwh > 0 ? Math.round((p.periodKwh / maxPeriodKwh) * 100) : 0;
    }

    // Costruisci date uniche per il grafico comparativo Chart.js
    const dateSet = new Set();
    for (const p of rawPlugs) {
      for (const d of p.daily) {
        dateSet.add(d.date);
      }
    }
    const allDates = Array.from(dateSet).sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
    const chartLabels = allDates.map(dt => {
      const parts = dt.split('-');
      return `${parts[2]}/${parts[1]}`;
    });

    const chartDatasets = rawPlugs.map((p, idx) => {
      const colors = [
        'rgba(99, 102, 241, 0.85)',  // Indigo (Lavatrice)
        'rgba(14, 165, 233, 0.85)',  // Sky (Presa cucina)
        'rgba(245, 158, 11, 0.85)',  // Amber (Ciabatta salotto)
        'rgba(16, 185, 129, 0.85)',  // Emerald (Angolo bar)
        'rgba(236, 72, 153, 0.85)',  // Pink (TV)
        'rgba(168, 85, 247, 0.85)'   // Purple
      ];
      const color = colors[idx % colors.length];
      const dayMap = new Map(p.daily.map(d => [d.date, d.kwh]));
      const dataPoints = allDates.map(dt => dayMap.get(dt) || 0);

      return {
        label: p.name,
        data: dataPoints,
        backgroundColor: color,
        borderRadius: 4
      };
    });

    const topConsumer = rawPlugs[0] || null;
    const topVampire = [...rawPlugs].sort((a, b) => (b.live.powerW || 0) - (a.live.powerW || 0))[0] || null;

    return {
      success: true,
      timeframe,
      timeframeLabel: this.getTimeframeLabel(timeframe),
      availableTimeframes: [
        { id: 'today', label: 'Oggi' },
        { id: '7d', label: '7 Giorni' },
        { id: '14d', label: '14 Giorni' },
        { id: '30d', label: '30 Giorni' },
        { id: 'all', label: 'Tutto' }
      ],
      priceKwh,
      tariffBand: tariff.band,
      summary: {
        grandTotalKwh,
        grandTotalWh,
        grandTotalCostEur,
        grandTotalPowerW,
        dailyAverageKwh: +(grandTotalKwh / (allDates.length || 1)).toFixed(2),
        dailyAverageCostEur: +((grandTotalKwh / (allDates.length || 1)) * priceKwh).toFixed(2),
        daysCount: allDates.length,
        topConsumer: topConsumer ? { name: topConsumer.name, kwh: topConsumer.periodKwh, sharePercent: topConsumer.sharePercent } : null,
        topVampire: topVampire ? { name: topVampire.name, powerW: topVampire.live.powerW } : null
      },
      plugs: rawPlugs,
      comparisonChart: {
        labels: chartLabels,
        dates: allDates,
        datasets: chartDatasets
      }
    };
  }

  async getDeviceEnergyDetail(identifier, timeframe = '30d') {
    const term = (identifier || '').trim().toLowerCase();
    const normTerm = this.normalizeDisplayName(term).toLowerCase();
    let foundEntry = null;

    for (const [deviceId, item] of this.devicesMap.entries()) {
      const rawDevName = (item.def?.devName || '').trim().toLowerCase();
      const dispDevName = this.normalizeDisplayName(rawDevName).toLowerCase();
      if (
        deviceId.toLowerCase() === term ||
        rawDevName === term ||
        dispDevName === term ||
        dispDevName === normTerm ||
        rawDevName.includes(term) ||
        term.includes(rawDevName) ||
        dispDevName.includes(normTerm) ||
        normTerm.includes(dispDevName)
      ) {
        foundEntry = { deviceId, item };
        break;
      }
    }

    if (!foundEntry) {
      throw new Error(`Presa "${identifier}" non trovata o non compatibile.`);
    }

    const { deviceId, item } = foundEntry;
    const name = this.normalizeDisplayName(item.def?.devName || identifier);
    const normName = name.toLowerCase();
    const live = this.metricsByName.get(normName) || {
      name,
      uuid: deviceId,
      powerW: 0,
      voltageV: 230,
      currentA: 0,
      updatedAt: Date.now()
    };
    const realtimeHistory = this.rollingHistory.get(normName) || [];

    const dailyRaw = await this.fetchDeviceDailyConsumption(deviceId, item);
    const sorted = [...dailyRaw].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    const daily = sorted.map(item => ({
      date: item.date,
      wh: item.value,
      kwh: +(item.value / 1000).toFixed(3)
    }));

    // Seleziona la finestra temporale richiesta
    const filteredDaily = this.filterDailyByTimeframe(daily, timeframe);

    const todayStr = this.formatLocalDate(new Date());
    const yesterdayStr = this.formatLocalDate(new Date(Date.now() - 86400000));

    const todayItem = daily.find(d => d.date === todayStr);
    const yesterdayItem = daily.find(d => d.date === yesterdayStr);

    const todayKwh = todayItem ? todayItem.kwh : 0;
    const yesterdayKwh = yesterdayItem ? yesterdayItem.kwh : 0;

    const last7Days = daily.slice(-7);
    const last7DaysKwh = +(last7Days.reduce((acc, curr) => acc + curr.kwh, 0)).toFixed(2);

    const last14Days = daily.slice(-14);
    const last14DaysKwh = +(last14Days.reduce((acc, curr) => acc + curr.kwh, 0)).toFixed(2);

    const last30Days = daily.slice(-30);
    const last30DaysKwh = +(last30Days.reduce((acc, curr) => acc + curr.kwh, 0)).toFixed(2);

    const periodWh = filteredDaily.reduce((acc, curr) => acc + curr.wh, 0);
    const periodKwh = +(periodWh / 1000).toFixed(3);

    const tariff = this.getCurrentTariffBand();
    const priceKwh = tariff.priceKwh || 0.25;
    const periodCostEur = +(periodKwh * priceKwh).toFixed(2);
    const daysCount = Math.max(1, filteredDaily.length);
    const dailyAvgKwh = +(periodKwh / daysCount).toFixed(2);
    const dailyAvgCostEur = +(dailyAvgKwh * priceKwh).toFixed(2);

    let peakDay = null;
    let lowestDay = null;
    if (filteredDaily.length > 0) {
      const byKwh = [...filteredDaily].sort((a, b) => b.kwh - a.kwh);
      peakDay = byKwh[0];
      lowestDay = byKwh[byKwh.length - 1];
    }

    return {
      success: true,
      timeframe,
      timeframeLabel: this.getTimeframeLabel(timeframe),
      device: {
        name,
        uuid: deviceId,
        room: this.getPlugRoomName(name),
        model: item.def?.deviceType || 'Smart Plug',
        hardware: item.def?.hdwareVersion,
        firmware: item.def?.fmwareVersion
      },
      live,
      realtimeHistory,
      daily: filteredDaily, // Passa i dati filtrati per la finestra selezionata
      allDaily: daily,      // Conserva tutto lo storico per navigazione rapida
      stats: {
        todayKwh,
        yesterdayKwh,
        last7DaysKwh,
        last14DaysKwh,
        last30DaysKwh,
        periodKwh,
        periodCostEur,
        dailyAvgKwh,
        dailyAvgCostEur,
        peakDay,
        lowestDay,
        currentBand: tariff.band,
        currentPriceKwh: priceKwh,
        estimatedCostMonth: +(last30DaysKwh * priceKwh).toFixed(2)
      }
    };
  }

  /**
   * Comanda direttamente una presa smart Meross tramite MQTT nativo (fallback o controllo primario non-Google)
   */
  async togglePlugByName(deviceName, targetState) {
    const MEROSS_PLUG_ALIASES = {
      'angolo lettura': 'angolo bar',
      'angolo lettura (presa)': 'angolo bar',
      'spina forno': 'spina freezer',
      'forno': 'spina freezer',
      'spina freezer': 'spina forno',
      'freezer': 'spina forno'
    };
    const rawTrimmed = String(deviceName || '').trim();
    const rawTerm = rawTrimmed.toLowerCase();
    const candidates = [rawTerm];
    if (MEROSS_PLUG_ALIASES[rawTerm]) candidates.push(MEROSS_PLUG_ALIASES[rawTerm]);

    // Pass 0: Match diretto per UUID (es. prese Meross non ancora in cache Google Home MCP)
    const uuidMatch = this.devicesMap.get(rawTrimmed) || this.devicesMap.get(rawTerm);
    const entries = Array.from(this.devicesMap.values());
    const sortByOnline = (arr) => [...arr].sort((a, b) => ((b.def?.onlineStatus === 1 ? 1 : 0) - (a.def?.onlineStatus === 1 ? 1 : 0)));
    const exactMatch = uuidMatch || sortByOnline(entries.filter((item) => {
      const devName = (item.def?.devName || '').trim().toLowerCase();
      return candidates.some((term) => devName === term);
    }))[0];
    const partialMatch = exactMatch || sortByOnline(entries.filter((item) => {
      const devName = (item.def?.devName || '').trim().toLowerCase();
      return candidates.some((term) => devName.includes(term) || term.includes(devName));
    }))[0];

    const resolvedName = (partialMatch?.def?.devName || rawTrimmed).trim();
    if (Boolean(targetState) === false && this.isAlwaysOnProtectedPlug(resolvedName || rawTrimmed)) {
      eventLogger.log('security', `🔒 Tentativo di spegnimento bloccato su presa Always-ON "${resolvedName || rawTrimmed}"`);
      throw new Error(`Protezione alimenti attiva: impossibile spegnere "${resolvedName || rawTrimmed}" (presa sempre ON).`);
    }

    if (partialMatch?.device && typeof partialMatch.device.controlToggleX === 'function') {
      const displayDevName = this.normalizeDisplayName(partialMatch.def?.devName || resolvedName);
      const devName = displayDevName.toLowerCase();
      await new Promise((resolve, reject) => {
        partialMatch.device.controlToggleX(0, Boolean(targetState), (err, res) => {
          if (err) return reject(err);
          resolve(res);
        });
      });
      const matchedUuid = partialMatch.def?.uuid || Array.from(this.devicesMap.entries()).find(([, v]) => v === partialMatch)?.[0] || null;
      this.relayStateByName.set(devName, Boolean(targetState));
      if (!targetState) {
        this.recentTurnOffAt.set(devName, Date.now());
      } else {
        this.recentTurnOffAt.delete(devName);
      }
      const m = this.metricsByName.get(devName);
      if (m) {
        m.isOn = Boolean(targetState);
        m.updatedAt = Date.now();
        if (!targetState) {
          m.powerW = 0;
          m.currentA = 0;
        }
      }
      if (matchedUuid) {
        const t = setTimeout(() => {
          this.queryDeviceElectricity(matchedUuid, partialMatch.device, displayDevName);
        }, 800);
        if (typeof t.unref === 'function') t.unref();
      }
      this._maybePublishMerossState({
        name: displayDevName,
        uuid: matchedUuid,
        isOn: Boolean(targetState),
        powerW: m ? m.powerW : 0,
        voltageV: m ? m.voltageV : 0,
        currentA: m ? m.currentA : 0,
        force: true
      });
      return { success: true, uuid: matchedUuid, name: displayDevName, state: Boolean(targetState) };
    }
    return null;
  }

  _computeTotalPowerW() {
    let total = 0;
    for (const m of this.metricsByName.values()) {
      const effectivePowerW = m?.isOn === false ? 0 : (Number(m?.powerW) || 0);
      total += effectivePowerW;
    }
    return +total.toFixed(1);
  }

  _maybePublishMerossState({ name, uuid = null, isOn, powerW = 0, voltageV = 0, currentA = 0, force = false } = {}) {
    const key = String(uuid || name || '').toLowerCase();
    if (!key) return;
    const nextIsOn = Boolean(isOn);
    const nextPowerW = Number(powerW) || 0;
    const prev = this._lastEmittedByKey.get(key);
    if (!force && prev && prev.isOn === nextIsOn && Math.abs(nextPowerW - prev.powerW) < 8) {
      return;
    }
    this._lastEmittedByKey.set(key, { isOn: nextIsOn, powerW: nextPowerW });
    try {
      const eventBus = require('./event-bus');
      eventBus?.publish?.('meross:state_changed', {
        source: 'meross-energy',
        name: name || null,
        uuid: uuid || null,
        isOn: nextIsOn,
        powerW: nextPowerW,
        voltageV: Number(voltageV) || 0,
        currentA: Number(currentA) || 0,
        totalPowerW: this._computeTotalPowerW()
      });
    } catch (_) {}
  }

  getStatus() {
    return this.getIntelligenceSummary([]);
  }
}

module.exports = new MerossEnergyService();
module.exports.MerossEnergyService = MerossEnergyService;
