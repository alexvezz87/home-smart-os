const axios = require('axios');
const db = require('./db');
const eventBus = require('./event-bus');

let defaultElectricityHistory = null;
try {
  defaultElectricityHistory = require('./electricity-history');
} catch (_) {}

const CONFIG_DB_KEY = 'shelly-devices-config';
const DEFAULT_POLL_INTERVAL_MS = 15000;
const MIN_POLL_INTERVAL_MS = 5000;
const RPC_TIMEOUT_MS = 4000;

function createDefaultConfig() {
  return {
    pollIntervalMs: DEFAULT_POLL_INTERVAL_MS,
    devices: [
      {
        id: 'cappa_cucina',
        name: 'Presa Cappa Cucina',
        room: 'Cucina',
        host: '',
        model: 'S3SW-001P16EU',
        pin: 59,
        alwaysOn: false,
        powerCutProtected: false,
        restoreAfterOutage: true,
        includeInHouseSum: true,
        enabled: true
      }
    ]
  };
}

function normalizeHost(rawHost) {
  return String(rawHost || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
}

function normalizeDevice(dev = {}, idx = 0) {
  const id = String(dev.id || `shelly_${idx + 1}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const pinNum = dev.pin !== undefined && dev.pin !== null && dev.pin !== '' ? Number(dev.pin) : null;
  return {
    id,
    name: String(dev.name || id).trim(),
    room: String(dev.room || 'Casa').trim(),
    host: normalizeHost(dev.host),
    model: String(dev.model || 'S3SW-001P16EU').trim(),
    pin: Number.isFinite(pinNum) ? pinNum : null,
    alwaysOn: Boolean(dev.alwaysOn),
    powerCutProtected: Boolean(dev.powerCutProtected),
    restoreAfterOutage: dev.restoreAfterOutage !== undefined
      ? Boolean(dev.restoreAfterOutage)
      : (String(dev.id || '').trim() === 'cappa_cucina'),
    includeInHouseSum: dev.includeInHouseSum !== false,
    enabled: dev.enabled !== false
  };
}

class ShellyEnergyService {
  constructor(options = {}) {
    this.db = options.db || db;
    this.http = options.axios || axios;
    this.eventBus = options.eventBus || eventBus;
    this.electricityHistory = options.electricityHistory || defaultElectricityHistory;

    this.config = createDefaultConfig();
    this.statesById = new Map();
    this.rollingHistoryById = new Map();
    this.pollTimer = null;
    this._paused = false;
    this._polling = false;
    this._initialized = false;
    this._powerOnConfiguredIds = new Set();
    this._powerRestoredSubscribed = false;
  }

  _getHistory() {
    if (this.electricityHistory) return this.electricityHistory;
    try {
      this.electricityHistory = require('./electricity-history');
    } catch (_) {}
    return this.electricityHistory;
  }

  async loadConfig() {
    try {
      const saved = await this.db.get(CONFIG_DB_KEY);
      if (saved && typeof saved === 'object') {
        const pollMs = Number(saved.pollIntervalMs);
        const devices = Array.isArray(saved.devices) && saved.devices.length > 0
          ? saved.devices.map((d, i) => normalizeDevice(d, i))
          : createDefaultConfig().devices;
        this.config = {
          pollIntervalMs: Number.isFinite(pollMs) && pollMs >= MIN_POLL_INTERVAL_MS ? pollMs : DEFAULT_POLL_INTERVAL_MS,
          devices
        };
      }
    } catch (err) {
      console.warn('⚡ [Shelly Energy] Errore caricamento config da TiDB:', err.message);
    }
    return this.config;
  }

  async updateConfig(nextConfig = {}) {
    const pollMs = Number(nextConfig.pollIntervalMs);
    const devices = Array.isArray(nextConfig.devices)
      ? nextConfig.devices.map((d, i) => normalizeDevice(d, i))
      : this.config.devices;

    this.config = {
      pollIntervalMs: Number.isFinite(pollMs) && pollMs >= MIN_POLL_INTERVAL_MS ? pollMs : this.config.pollIntervalMs,
      devices
    };

    const validIds = new Set(this.config.devices.map((d) => d.id));
    for (const key of this.statesById.keys()) {
      if (!validIds.has(key)) this.statesById.delete(key);
    }
    for (const key of this.rollingHistoryById.keys()) {
      if (!validIds.has(key)) this.rollingHistoryById.delete(key);
    }

    await this.db.set(CONFIG_DB_KEY, this.config, false).catch((err) => {
      console.warn('⚡ [Shelly Energy] Errore salvataggio config su TiDB:', err.message);
    });

    if (!this._paused) {
      this.start();
      this.pollAll().catch(() => {});
    }
    return this.getStatus();
  }

  async init() {
    if (this._paused) return this.getStatus();
    await this.loadConfig();
    if (!this._powerRestoredSubscribed && typeof this.eventBus?.subscribe === 'function') {
      this._powerRestoredSubscribed = true;
      this.eventBus.subscribe('power:restored', () => {
        this.restoreDevicesAfterOutage().catch(() => {});
      });
    }
    this._initialized = true;
    this.start();
    this.pollAll().catch(() => {});
    return this.getStatus();
  }

  start() {
    if (this._paused) return;
    this.stop();
    const intervalMs = Math.max(MIN_POLL_INTERVAL_MS, Number(this.config.pollIntervalMs) || DEFAULT_POLL_INTERVAL_MS);
    this.pollTimer = setInterval(() => {
      this.pollAll().catch(() => {});
    }, intervalMs);
    if (typeof this.pollTimer.unref === 'function') {
      this.pollTimer.unref();
    }
  }

  stop() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  pause() {
    this._paused = true;
    this.stop();
  }

  resume() {
    this._paused = false;
    this.start();
    this.pollAll().catch(() => {});
  }

  async pollAll() {
    if (this._paused || this._polling) return [];
    this._polling = true;
    try {
      const devices = (this.config.devices || []).filter((d) => d.enabled !== false && normalizeHost(d.host));
      const results = [];
      for (const dev of devices) {
        const res = await this.pollDevice(dev);
        results.push(res);
      }
      return results;
    } finally {
      this._polling = false;
    }
  }

  async pollDevice(device) {
    if (this._paused || !device) return null;
    const host = normalizeHost(device.host);
    if (!host) return null;

    const prev = this.statesById.get(device.id) || null;
    const nowIso = new Date().toISOString();

    try {
      const res = await this.http.get(`http://${host}/rpc/Switch.GetStatus?id=0`, { timeout: RPC_TIMEOUT_MS });
      if (this._paused) return null;
      const data = res?.data || {};
      let isOn = Boolean(data.output);
      const powerW = Number(data.apower) || 0;
      const voltageV = data.voltage !== undefined && data.voltage !== null ? Number(data.voltage) : null;
      const currentA = data.current !== undefined && data.current !== null ? Number(data.current) : null;
      const totalCounterWh = data.aenergy?.total !== undefined && data.aenergy?.total !== null
        ? Number(data.aenergy.total)
        : null;
      const temperatureC = data.temperature?.tC !== undefined && data.temperature?.tC !== null
        ? Number(data.temperature.tC)
        : null;

      if (device.alwaysOn && device.powerCutProtected && !isOn) {
        console.warn(`⚠️ [Shelly Energy] Rilevato spegnimento su dispositivo Always-ON "${device.name}" (${device.id}). Tentativo auto-ripristino...`);
        try {
          await this.http.get(`http://${host}/rpc/Switch.Set?id=0&on=true`, { timeout: RPC_TIMEOUT_MS });
          isOn = true;
        } catch (restoreErr) {
          console.warn(`⚠️ [Shelly Energy] Auto-ripristino fallito per "${device.name}":`, restoreErr.message);
        }
      }

      if (device.restoreAfterOutage && !this._powerOnConfiguredIds.has(device.id)) {
        this.ensurePowerOnDefault(device.id, 'on').catch(() => {});
      }

      const nextState = {
        id: device.id,
        name: device.name,
        room: device.room,
        pin: device.pin,
        model: device.model,
        online: true,
        isOn,
        powerW: +powerW.toFixed(1),
        voltageV: voltageV !== null && Number.isFinite(voltageV) ? +voltageV.toFixed(1) : null,
        currentA: currentA !== null && Number.isFinite(currentA) ? +currentA.toFixed(2) : null,
        totalCounterWh: totalCounterWh !== null && Number.isFinite(totalCounterWh) ? +totalCounterWh.toFixed(2) : null,
        temperatureC: temperatureC !== null && Number.isFinite(temperatureC) ? +temperatureC.toFixed(1) : null,
        alwaysOn: Boolean(device.alwaysOn),
        powerCutProtected: Boolean(device.powerCutProtected),
        includeInHouseSum: device.includeInHouseSum !== false,
        lastSeen: nowIso,
        lastError: null
      };
      this.statesById.set(device.id, nextState);

      let rolling = this.rollingHistoryById.get(device.id);
      if (!Array.isArray(rolling)) {
        rolling = [];
        this.rollingHistoryById.set(device.id, rolling);
      }
      rolling.push({ ts: Date.now(), powerW: nextState.powerW });
      if (rolling.length > 60) {
        rolling.shift();
      }

      const history = this._getHistory();
      if (history && typeof history.recordSample === 'function') {
        history.recordSample({
          source: 'shelly',
          deviceId: device.id,
          deviceName: device.name,
          room: device.room,
          powerW: nextState.powerW,
          totalCounterWh: nextState.totalCounterWh,
          isAlwaysOn: Boolean(device.alwaysOn),
          includeInHouseSum: device.includeInHouseSum !== false
        });
      }

      const powerChanged = !prev || Math.abs((prev.powerW || 0) - nextState.powerW) >= 2;
      const stateChanged = !prev || prev.isOn !== nextState.isOn || prev.online !== nextState.online;
      if (powerChanged || stateChanged) {
        this.eventBus?.publish?.('shelly:telemetry', {
          source: 'shelly-energy',
          deviceId: device.id,
          name: device.name,
          room: device.room,
          pin: device.pin,
          isOn: nextState.isOn,
          powerW: nextState.powerW,
          online: true,
          totalPowerW: this.getTotalPowerW()
        });
      }

      return nextState;
    } catch (err) {
      if (this._paused) return null;
      const offlineState = {
        ...(prev || {}),
        id: device.id,
        name: device.name,
        room: device.room,
        pin: device.pin,
        model: device.model,
        online: false,
        isOn: prev ? Boolean(prev.isOn) : false,
        powerW: 0,
        voltageV: prev?.voltageV ?? null,
        currentA: null,
        totalCounterWh: prev?.totalCounterWh ?? null,
        temperatureC: prev?.temperatureC ?? null,
        alwaysOn: Boolean(device.alwaysOn),
        powerCutProtected: Boolean(device.powerCutProtected),
        includeInHouseSum: device.includeInHouseSum !== false,
        lastSeen: prev?.lastSeen || null,
        lastError: err.message
      };
      this.statesById.set(device.id, offlineState);
      if (!prev || prev.online !== false) {
        this.eventBus?.publish?.('shelly:status', {
          source: 'shelly-energy',
          deviceId: device.id,
          online: false,
          error: err.message
        });
      }
      return offlineState;
    }
  }

  async ensurePowerOnDefault(deviceId, initialState = 'on') {
    const dev = (this.config.devices || []).find(
      (d) => d && (d.id === deviceId || String(d.pin) === String(deviceId))
    );
    if (!dev) {
      return { success: false, error: `Dispositivo Shelly "${deviceId}" non trovato` };
    }
    const host = normalizeHost(dev.host);
    if (!host) {
      return { success: false, error: `Host/IP non configurato per "${dev.name}"` };
    }
    try {
      const cfg = encodeURIComponent(JSON.stringify({ initial_state: initialState }));
      await this.http.get(`http://${host}/rpc/Switch.SetConfig?id=0&config=${cfg}`, { timeout: RPC_TIMEOUT_MS });
      this._powerOnConfiguredIds.add(dev.id);
      return { success: true, deviceId: dev.id, initialState };
    } catch (err) {
      return { success: false, deviceId: dev.id, error: err.message };
    }
  }

  async restoreDevicesAfterOutage() {
    const targets = (this.config.devices || []).filter(
      (d) => d && d.enabled !== false && d.restoreAfterOutage === true
    );
    const results = [];
    for (const dev of targets) {
      const st = this.statesById.get(dev.id);
      if (!st || !st.isOn) {
        const res = await this.setSwitch(dev.id, true).catch((err) => ({ success: false, error: err.message }));
        results.push({ deviceId: dev.id, ...res });
      }
    }
    return results;
  }

  async setSwitch(deviceId, turnOn, { force = false } = {}) {
    const dev = (this.config.devices || []).find(
      (d) => d.id === deviceId || String(d.pin) === String(deviceId)
    );
    if (!dev) {
      return { success: false, error: `Dispositivo Shelly "${deviceId}" non trovato` };
    }
    const targetOn = Boolean(turnOn);
    if ((dev.alwaysOn || dev.powerCutProtected) && !targetOn && !force) {
      return {
        success: false,
        blocked: true,
        error: `Dispositivo "${dev.name}" protetto Always-ON: spegnimento bloccato`
      };
    }

    const host = normalizeHost(dev.host);
    if (!host) {
      return { success: false, error: `Host/IP non configurato per "${dev.name}"` };
    }

    try {
      await this.http.get(`http://${host}/rpc/Switch.Set?id=0&on=${targetOn}`, { timeout: RPC_TIMEOUT_MS });
      const prev = this.statesById.get(dev.id) || {};
      const updated = {
        ...prev,
        id: dev.id,
        name: dev.name,
        room: dev.room,
        pin: dev.pin,
        model: dev.model,
        online: true,
        isOn: targetOn,
        powerW: targetOn ? (prev.powerW || 0) : 0,
        alwaysOn: Boolean(dev.alwaysOn),
        powerCutProtected: Boolean(dev.powerCutProtected),
        includeInHouseSum: dev.includeInHouseSum !== false,
        lastSeen: new Date().toISOString(),
        lastError: null
      };
      this.statesById.set(dev.id, updated);
      this.eventBus?.publish?.('shelly:telemetry', {
        source: 'shelly-energy',
        deviceId: dev.id,
        name: dev.name,
        room: dev.room,
        pin: dev.pin,
        isOn: updated.isOn,
        powerW: updated.powerW,
        online: true,
        totalPowerW: this.getTotalPowerW()
      });
      return { success: true, deviceId: dev.id, isOn: targetOn, state: updated };
    } catch (err) {
      return { success: false, error: err.message };
    }
  }

  async testDevice(rawHost) {
    const host = normalizeHost(rawHost);
    if (!host) {
      return { success: false, error: 'Host/IP mancante' };
    }
    try {
      const [infoRes, statusRes] = await Promise.all([
        this.http.get(`http://${host}/rpc/Shelly.GetDeviceInfo`, { timeout: RPC_TIMEOUT_MS }),
        this.http.get(`http://${host}/rpc/Switch.GetStatus?id=0`, { timeout: RPC_TIMEOUT_MS })
      ]);
      const info = infoRes?.data || {};
      const sw = statusRes?.data || {};
      return {
        success: true,
        host,
        info: {
          id: info.id || null,
          model: info.model || null,
          mac: info.mac || null,
          fw: info.ver || null,
          app: info.app || null
        },
        status: {
          isOn: Boolean(sw.output),
          powerW: Number(sw.apower) || 0,
          voltageV: sw.voltage !== undefined ? Number(sw.voltage) : null,
          currentA: sw.current !== undefined ? Number(sw.current) : null,
          totalCounterWh: sw.aenergy?.total !== undefined ? Number(sw.aenergy.total) : null,
          temperatureC: sw.temperature?.tC !== undefined ? Number(sw.temperature.tC) : null
        }
      };
    } catch (err) {
      return { success: false, host, error: err.message };
    }
  }

  getDeviceState(id) {
    return this.statesById.get(id) || null;
  }

  getTotalPowerW() {
    if (this._paused) return 0;
    let sum = 0;
    for (const dev of this.config.devices || []) {
      if (dev.enabled === false || dev.includeInHouseSum === false) continue;
      const st = this.statesById.get(dev.id);
      if (st && st.online) {
        sum += Number(st.powerW) || 0;
      }
    }
    return +sum.toFixed(1);
  }

  /**
   * Unisce la potenza dei dispositivi Shelly Gen3 attivi dentro energySummary / meterGuard / plugs / vampireAnalysis
   * (usato da /api/energy/intelligence e /api/home|/api/dashboard).
   */
  mergeIntoEnergySummary(summary) {
    if (!summary || typeof summary !== 'object' || this._paused) return summary;
    const shellyW = this.getTotalPowerW();
    const baseTotalW = Number(summary.meterGuard?.currentW ?? summary.totalWatts ?? 0);
    const mergedTotalW = +(baseTotalW + shellyW).toFixed(1);

    summary.merossWatts = +baseTotalW.toFixed(1);
    summary.shellyWatts = shellyW;
    summary.totalWatts = mergedTotalW;

    if (summary.meterGuard && typeof summary.meterGuard === 'object') {
      const limitW = Number(summary.meterGuard.limitW) || 3000;
      const overloadW = Number(summary.meterGuard.overloadW) || 2600;
      summary.meterGuard.currentW = mergedTotalW;
      summary.meterGuard.loadPercent = Math.min(100, Math.round((mergedTotalW / limitW) * 100));
      summary.meterGuard.status = mergedTotalW >= overloadW
        ? 'CRITICAL'
        : mergedTotalW >= 2100
          ? 'WARNING'
          : 'SAFE';
      summary.meterGuard.availableW = Math.max(0, Math.round(limitW - mergedTotalW));
    }

    if (summary.tariff && typeof summary.tariff === 'object' && Number.isFinite(Number(summary.tariff.priceKwh))) {
      summary.tariff.currentHourlyCostEur = +((mergedTotalW / 1000) * Number(summary.tariff.priceKwh)).toFixed(3);
    }

    const priceKwh = Number(summary.tariff?.priceKwh) || 0.25;
    const configuredDevices = (this.config.devices || []).filter((dev) => dev.enabled !== false && normalizeHost(dev.host));
    const shellyPlugs = [];

    for (const dev of configuredDevices) {
      const st = this.statesById.get(dev.id) || null;
      const online = Boolean(st?.online);
      const powerW = online ? +(Number(st.powerW) || 0).toFixed(1) : 0;
      const alwaysOn = Boolean(dev.alwaysOn);
      const powerCutProtected = Boolean(dev.powerCutProtected);
      const isStandbyVampire = !(alwaysOn || powerCutProtected) && online && powerW > 0.4 && powerW <= 18;
      const annualStandbyKwh = +((powerW * 24 * 365) / 1000).toFixed(1);

      shellyPlugs.push({
        id: dev.id,
        uuid: dev.id,
        name: dev.name,
        room: dev.room,
        model: dev.model || 'Shelly 1PM Gen3',
        provider: 'shelly',
        vendor: 'Shelly Gen3',
        powerW,
        voltageV: st?.voltageV ?? 230,
        currentA: st?.currentA ?? 0,
        isOn: Boolean(st?.isOn),
        online,
        alwaysOn,
        powerCutProtected,
        isStandbyVampire,
        hourlyCostEur: +((powerW / 1000) * priceKwh).toFixed(4),
        annualProjectionEur: +(annualStandbyKwh * 0.25).toFixed(2),
        updatedAt: st?.lastSeen ? new Date(st.lastSeen).getTime() : Date.now()
      });
    }

    if (!Array.isArray(summary.plugs)) {
      summary.plugs = [];
    }
    const shellyIds = new Set(shellyPlugs.map((p) => p.id));
    summary.plugs = summary.plugs.filter((p) => !shellyIds.has(p?.id) && !shellyIds.has(p?.uuid));
    summary.plugs.push(...shellyPlugs);
    summary.plugs.sort((a, b) => (Number(b?.powerW) || 0) - (Number(a?.powerW) || 0));

    if (summary.vampireAnalysis && typeof summary.vampireAnalysis === 'object') {
      if (!Array.isArray(summary.vampireAnalysis.vampireDevices)) {
        summary.vampireAnalysis.vampireDevices = [];
      }
      const existingVampireIds = new Set(
        summary.vampireAnalysis.vampireDevices
          .map((d) => d?.id || d?.uuid)
          .filter(Boolean)
      );
      let addedStandbyW = 0;
      for (const sp of shellyPlugs) {
        if (sp.isStandbyVampire && !existingVampireIds.has(sp.id)) {
          summary.vampireAnalysis.vampireDevices.push(sp);
          existingVampireIds.add(sp.id);
          addedStandbyW += sp.powerW;
        }
      }
      if (addedStandbyW > 0) {
        const nextStandbyW = +((Number(summary.vampireAnalysis.standbyWatts) || 0) + addedStandbyW).toFixed(1);
        const rawAnnualKwh = (nextStandbyW * 24 * 365) / 1000;
        const baseRate = Number(summary.tariff?.allBands?.baseRate ?? summary.tariff?.priceKwh) || 0.25;
        summary.vampireAnalysis.standbyWatts = nextStandbyW;
        summary.vampireAnalysis.annualWasteKwh = +rawAnnualKwh.toFixed(1);
        summary.vampireAnalysis.annualWasteEur = +(rawAnnualKwh * baseRate).toFixed(2);
      }
    }

    return summary;
  }

  _filterDailyByTimeframe(daily, timeframe = '30d') {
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

  _getTimeframeLabel(timeframe) {
    switch (timeframe) {
      case 'today': return 'Oggi (Ultime 24h)';
      case '7d': return 'Ultimi 7 Giorni (Settimana)';
      case '14d': return 'Ultimi 14 Giorni (2 Settimane)';
      case 'all': return 'Intero Storico Registrato';
      case '30d':
      default: return 'Ultimi 30 Giorni (Mese)';
    }
  }

  _findDeviceByIdentifier(identifier) {
    const term = String(identifier || '').trim().toLowerCase();
    if (!term) return null;
    return (this.config.devices || []).find((d) => (
      String(d.id || '').trim().toLowerCase() === term
      || String(d.name || '').trim().toLowerCase() === term
    )) || null;
  }

  _getTodayAndYesterdayKeys(history) {
    const nowMs = typeof history?.nowFn === 'function' ? history.nowFn() : Date.now();
    const formatKey = (ms) => {
      if (typeof defaultElectricityHistory?.getRomeDateTimeParts === 'function') {
        return defaultElectricityHistory.getRomeDateTimeParts(new Date(ms)).dateKey;
      }
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date(ms));
    };
    return {
      todayStr: formatKey(nowMs),
      yesterdayStr: formatKey(nowMs - 86400000)
    };
  }

  async getDeviceEnergyDetail(identifier, timeframe = '30d', { priceKwh = 0.25, tariffBand = 'F2' } = {}) {
    const dev = this._findDeviceByIdentifier(identifier);
    if (!dev) return null;

    const history = this._getHistory();
    const daysCount = timeframe === 'all' ? 365 : 30;
    const rawDaily = (history && typeof history.getDeviceDailySeries === 'function')
      ? await history.getDeviceDailySeries('shelly', dev.id, daysCount)
      : [];

    const safePriceKwh = Number(priceKwh) || 0.25;
    const allDaily = (Array.isArray(rawDaily) ? rawDaily : []).map((d) => {
      const kwh = Number(d.kwh) || 0;
      const wh = Number.isFinite(Number(d.wh)) ? Number(d.wh) : Math.round(kwh * 1000);
      const costEur = d.costEur !== undefined ? Number(d.costEur) : +(kwh * safePriceKwh).toFixed(2);
      return {
        date: d.date,
        wh,
        kwh: +kwh.toFixed(3),
        costEur: +costEur.toFixed(2)
      };
    });

    const filteredDaily = this._filterDailyByTimeframe(allDaily, timeframe);
    const { todayStr, yesterdayStr } = this._getTodayAndYesterdayKeys(history);

    const todayItem = allDaily.find((d) => d.date === todayStr);
    const yesterdayItem = allDaily.find((d) => d.date === yesterdayStr);
    const todayKwh = todayItem ? todayItem.kwh : 0;
    const yesterdayKwh = yesterdayItem ? yesterdayItem.kwh : 0;

    const last7DaysKwh = +(allDaily.slice(-7).reduce((acc, curr) => acc + curr.kwh, 0)).toFixed(2);
    const last14DaysKwh = +(allDaily.slice(-14).reduce((acc, curr) => acc + curr.kwh, 0)).toFixed(2);
    const last30DaysKwh = +(allDaily.slice(-30).reduce((acc, curr) => acc + curr.kwh, 0)).toFixed(2);

    const periodWh = filteredDaily.reduce((acc, curr) => acc + curr.wh, 0);
    const periodKwh = +(periodWh / 1000).toFixed(3);
    const periodCostEur = +(periodKwh * safePriceKwh).toFixed(2);
    const daysDiv = Math.max(1, filteredDaily.length);
    const dailyAvgKwh = +(periodKwh / daysDiv).toFixed(2);
    const dailyAvgCostEur = +(dailyAvgKwh * safePriceKwh).toFixed(2);

    let peakDay = null;
    let lowestDay = null;
    if (filteredDaily.length > 0) {
      const byKwh = [...filteredDaily].sort((a, b) => b.kwh - a.kwh);
      peakDay = byKwh[0];
      lowestDay = byKwh[byKwh.length - 1];
    }

    const st = this.statesById.get(dev.id) || null;
    const live = {
      name: dev.name,
      uuid: dev.id,
      powerW: st?.online ? (st.powerW || 0) : 0,
      voltageV: st?.voltageV ?? 230,
      currentA: st?.currentA ?? 0,
      isOn: Boolean(st?.isOn),
      online: Boolean(st?.online),
      updatedAt: st?.lastSeen ? new Date(st.lastSeen).getTime() : Date.now()
    };

    return {
      success: true,
      timeframe,
      timeframeLabel: this._getTimeframeLabel(timeframe),
      device: {
        name: dev.name,
        uuid: dev.id,
        room: dev.room,
        model: dev.model || 'Shelly 1PM Gen3',
        provider: 'shelly'
      },
      live,
      realtimeHistory: [...(this.rollingHistoryById.get(dev.id) || [])],
      daily: filteredDaily,
      allDaily,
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
        currentBand: tariffBand,
        currentPriceKwh: safePriceKwh,
        estimatedCostMonth: +(last30DaysKwh * safePriceKwh).toFixed(2)
      }
    };
  }

  async getPlugsReportEntries(timeframe = '30d', { priceKwh = 0.25 } = {}) {
    if (this._paused) return [];
    const safePriceKwh = Number(priceKwh) || 0.25;
    const history = this._getHistory();
    const daysFetch = timeframe === 'all' ? 365 : 30;
    const devices = (this.config.devices || []).filter((dev) => dev.enabled !== false && normalizeHost(dev.host));

    const entries = await Promise.all(devices.map(async (dev) => {
      const st = this.statesById.get(dev.id) || null;
      const online = Boolean(st?.online);
      const powerW = online ? +(Number(st.powerW) || 0).toFixed(1) : 0;
      const rawDaily = (history && typeof history.getDeviceDailySeries === 'function')
        ? await history.getDeviceDailySeries('shelly', dev.id, daysFetch)
        : [];
      const sortedDaily = (Array.isArray(rawDaily) ? rawDaily : []).map((d) => {
        const kwh = Number(d.kwh) || 0;
        const wh = Number.isFinite(Number(d.wh)) ? Number(d.wh) : Math.round(kwh * 1000);
        return {
          date: d.date,
          wh,
          kwh: +kwh.toFixed(3),
          costEur: d.costEur !== undefined ? Number(d.costEur) : +(kwh * safePriceKwh).toFixed(2)
        };
      });

      const filtered = this._filterDailyByTimeframe(sortedDaily, timeframe);
      const periodWh = filtered.reduce((acc, curr) => acc + curr.wh, 0);
      const periodKwh = +(periodWh / 1000).toFixed(3);
      const periodCostEur = +(periodKwh * safePriceKwh).toFixed(2);
      const daysCount = Math.max(1, filtered.length);
      const dailyAvgKwh = +(periodKwh / daysCount).toFixed(2);
      const dailyAvgCostEur = +(dailyAvgKwh * safePriceKwh).toFixed(2);

      let peakDay = null;
      let lowestDay = null;
      if (filtered.length > 0) {
        const byKwh = [...filtered].sort((a, b) => b.kwh - a.kwh);
        peakDay = byKwh[0];
        lowestDay = byKwh[byKwh.length - 1];
      }

      const alwaysOn = Boolean(dev.alwaysOn);
      const powerCutProtected = Boolean(dev.powerCutProtected);
      const isStandbyVampire = !(alwaysOn || powerCutProtected) && online && powerW > 0.4 && powerW <= 18;
      const annualProjectionEur = +(((powerW * 24 * 365) / 1000) * safePriceKwh).toFixed(2);

      return {
        id: dev.id,
        uuid: dev.id,
        name: dev.name,
        room: dev.room,
        model: dev.model || 'Shelly 1PM Gen3',
        provider: 'shelly',
        vendor: 'Shelly Gen3',
        alwaysOn,
        powerCutProtected,
        live: {
          powerW,
          voltageV: st?.voltageV ?? 230,
          currentA: st?.currentA ?? 0,
          isOn: Boolean(st?.isOn),
          online,
          updatedAt: st?.lastSeen ? new Date(st.lastSeen).getTime() : Date.now()
        },
        periodWh,
        periodKwh,
        periodCostEur,
        daysCount,
        dailyAvgKwh,
        dailyAvgCostEur,
        peakDay,
        lowestDay,
        isStandbyVampire,
        annualProjectionEur,
        daily: filtered
      };
    }));

    return entries;
  }

  getStatus() {
    const devices = (this.config.devices || []).map((dev) => {
      const st = this.statesById.get(dev.id) || null;
      return {
        ...dev,
        configured: Boolean(normalizeHost(dev.host)),
        online: Boolean(st?.online),
        isOn: Boolean(st?.isOn),
        powerW: st?.online ? (st.powerW || 0) : 0,
        voltageV: st?.voltageV ?? null,
        currentA: st?.currentA ?? null,
        totalCounterWh: st?.totalCounterWh ?? null,
        temperatureC: st?.temperatureC ?? null,
        lastSeen: st?.lastSeen || null,
        lastError: st?.lastError || null
      };
    });

    const configuredCount = devices.filter((d) => d.enabled !== false && d.configured).length;
    const onlineCount = devices.filter((d) => d.online).length;

    return {
      paused: this._paused,
      initialized: this._initialized,
      pollIntervalMs: this.config.pollIntervalMs,
      configuredCount,
      onlineCount,
      totalPowerW: this.getTotalPowerW(),
      devices
    };
  }
}

module.exports = new ShellyEnergyService();
module.exports.ShellyEnergyService = ShellyEnergyService;
