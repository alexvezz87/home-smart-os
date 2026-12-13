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
    this.pollTimer = null;
    this._paused = false;
    this._polling = false;
    this._initialized = false;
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
   * Unisce la potenza dei dispositivi Shelly Gen3 attivi dentro energySummary / meterGuard
   * (usato da /api/energy/intelligence e /api/home|/api/dashboard).
   */
  mergeIntoEnergySummary(summary) {
    if (!summary || typeof summary !== 'object' || this._paused) return summary;
    const shellyW = this.getTotalPowerW();
    const baseTotalW = Number(summary.totalWatts || 0);
    const mergedTotalW = +(baseTotalW + shellyW).toFixed(1);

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

    return summary;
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
