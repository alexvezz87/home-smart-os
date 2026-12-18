const db = require('./db');
const eventBus = require('./event-bus');

const CONFIG_DB_KEY = 'load-shedding-config';
const EVENTS_DB_KEY = 'load-shedding-events';
const MAX_EVENTS = 30;
const POLL_INTERVAL_MS = 5000;
const WARNING_COOLDOWN_MS = 120000;
const SAME_DEVICE_COOLDOWN_MS = 60000;
const WALLBOX_COORD_COOLDOWN_MS = 20000;
const PENDING_SHED_CREDIT_TTL_MS = 45000;
const MARGINAL_LOAD_MAX_W = 300;

const DEFAULT_PRIORITY_LIST = [
  { id: 'dyson_hp11', name: 'Purificatore Dyson (Cameretta)', room: 'Cameretta', kind: 'dyson', enabled: true },
  { id: 'haier_cameretta', name: 'Condizionatore Cameretta', room: 'Cameretta', kind: 'haier', unitId: 'cameretta', plugName: 'Presa Condizionatore Cameretta', enabled: true },
  { id: 'haier_salone', name: 'Condizionatore Salone', room: 'Salone', kind: 'haier', unitId: 'salone', estimatedW: 1000, enabled: true },
  { id: 'plug_cucina', name: 'Presa Cucina (Angolo Snack)', room: 'Cucina', kind: 'meross', plugName: 'Presa cucina', enabled: true },
  { id: 'plug_asciugatrice', name: 'Asciugatrice', room: 'Bagno Alex', kind: 'meross', plugName: 'Spina asciugatrice', enabled: true },
  { id: 'plug_lavastoviglie', name: 'Lavastoviglie', room: 'Cucina', kind: 'meross', plugName: 'Presa lavastoviglie', enabled: true },
  { id: 'plug_lavatrice', name: 'Lavatrice', room: 'Bagno Alex', kind: 'meross', plugName: 'Spina lavatrice', enabled: true },
  { id: 'plug_forno', name: 'Forno', room: 'Cucina', kind: 'meross', plugName: 'Spina Forno', enabled: true },
  { id: 'shelly_cappa_cucina', name: 'Presa Cappa Cucina', room: 'Cucina', kind: 'shelly', shellyId: 'cappa_cucina', enabled: true },
  { id: 'plug_angolo_lettura', name: 'Angolo lettura', room: 'Salone', kind: 'meross', plugName: 'Angolo lettura', enabled: true },
  { id: 'plug_ciabatta_salotto', name: 'Ciabatta salotto', room: 'Salone', kind: 'meross', plugName: 'Ciabatta salotto', enabled: true },
  { id: 'plug_televisione', name: 'Presa televisione', room: 'Salone', kind: 'meross', plugName: 'Presa televisione', enabled: true }
];

const DEFAULT_CONFIG = {
  enabled: true,
  dryRun: false,
  indoorWarningW: 2800,
  indoorShedW: 3300,
  indoorCriticalShedW: 4000,
  mainBreakerShedW: 6000,
  useThermalCurve: true,
  moderatePersistSeconds: 45,
  persistSeconds: 15,
  dysonShedMode: 'heat_off',
  wallboxProactiveBalance: true,
  wallboxMaxAmps: 26,
  wallboxMinAmps: 6,
  wallboxSafetyMarginW: 300,
  wallboxRestoreHoldSeconds: 150,
  wallboxStepCooldownSeconds: 25,
  cooldownBetweenShedsSeconds: 20,
  compressorLockMinutes: 5,
  minDevicePowerW: 80,
  announceOnNest: true,
  nestActiveStartHour: 8,
  nestActiveEndHour: 20,
  nestTimeZone: 'Europe/Rome',
  priorityList: DEFAULT_PRIORITY_LIST
};

function clonePriorityList(list) {
  return (Array.isArray(list) ? list : DEFAULT_PRIORITY_LIST).map((item) => ({ ...item }));
}

function clampNum(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

class LoadSheddingService {
  constructor(deps = {}) {
    this.deps = { ...deps };
    this.db = deps.db || db;
    this.eventBus = deps.eventBus || eventBus;
    this.config = {
      ...DEFAULT_CONFIG,
      priorityList: clonePriorityList(DEFAULT_PRIORITY_LIST)
    };
    this.events = [];
    this._paused = false;
    this._pollTimer = null;
    this._evaluating = false;
    this.overloadSinceAt = null;
    this.lastShedAt = null;
    this.lastWarningAt = null;
    this.lastWallboxCoordAt = null;
    this.lastShedById = new Map();
    this.pendingShedCredits = new Map();
    this.compressorLockUntilByUnit = new Map();
    this.pendingDysonVerification = null;
    this.wallboxBalanceState = {
      throttled: false,
      pausedByShedding: false,
      originalAmps: null,
      appliedAmps: null,
      lastAdjustAt: null,
      headroomSinceAt: null,
      lastAction: null
    };
    this.lastEvaluation = null;
  }

  getEffectivePersistMs(effectiveIndoorLoadW = 0, effectiveMainMeterTotalW = 0) {
    if (!this.config.useThermalCurve) {
      return {
        persistMs: (this.config.persistSeconds ?? 0) * 1000,
        tier: 'flat'
      };
    }
    const criticalW = this.config.indoorCriticalShedW ?? 4000;
    const mainCriticalW = (this.config.mainBreakerShedW || 6000) + 600;
    const isCritical = effectiveIndoorLoadW >= criticalW || effectiveMainMeterTotalW >= mainCriticalW;
    if (isCritical) {
      return {
        persistMs: (this.config.persistSeconds ?? 15) * 1000,
        tier: 'critical'
      };
    }
    return {
      persistMs: (this.config.moderatePersistSeconds ?? 45) * 1000,
      tier: 'moderate'
    };
  }

  _computePendingPhantomW(nowMs = Date.now()) {
    let phantomW = 0;
    const activeCredits = [];
    if (!this.pendingShedCredits || this.pendingShedCredits.size === 0) {
      return { phantomW: 0, activeCredits };
    }
    const list = this.getEffectivePriorityList();
    for (const [id, credit] of this.pendingShedCredits.entries()) {
      if (!credit || (nowMs - credit.shedAt) >= PENDING_SHED_CREDIT_TTL_MS) {
        this.pendingShedCredits.delete(id);
        continue;
      }
      const entry = list.find((item) => item.id === id);
      if (!entry) {
        this.pendingShedCredits.delete(id);
        continue;
      }
      const st = this.resolveCandidateState(entry);
      if (!st.active && st.powerW < 20) {
        this.pendingShedCredits.delete(id);
        continue;
      }
      const creditW = Math.min(credit.powerW, st.powerW > 0 ? st.powerW : credit.powerW);
      phantomW += creditW;
      activeCredits.push({
        deviceId: credit.deviceId,
        powerW: credit.powerW,
        shedAt: credit.shedAt
      });
    }
    return { phantomW: Math.round(phantomW), activeCredits };
  }

  _orderEligibleForMinimumShed(eligible, excessW) {
    if (!Array.isArray(eligible) || eligible.length <= 1 || excessW <= 0) {
      return eligible;
    }
    if (eligible[0].st.powerW >= excessW) {
      return eligible;
    }
    if (eligible[0].st.powerW < MARGINAL_LOAD_MAX_W) {
      const idx = eligible.findIndex((item, i) => i > 0 && item.st.powerW >= excessW);
      if (idx > 0) {
        return [eligible[idx], ...eligible.slice(0, idx), ...eligible.slice(idx + 1)];
      }
    }
    return eligible;
  }

  isWithinNestActiveHours(nowMs = Date.now()) {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: this.config.nestTimeZone || 'Europe/Rome',
        hour: '2-digit',
        hour12: false
      }).formatToParts(new Date(nowMs));
      const hourStr = parts.find((p) => p.type === 'hour')?.value || '12';
      const hour = Number(hourStr) % 24;
      const startH = Number(this.config.nestActiveStartHour ?? 8);
      const endH = Number(this.config.nestActiveEndHour ?? 20);
      if (startH === endH) return true;
      if (startH < endH) {
        return hour >= startH && hour < endH;
      }
      return hour >= startH || hour < endH;
    } catch (_) {
      return true;
    }
  }

  _dep(key) {
    return this.deps?.[key] || null;
  }

  _normalizeConfig(raw = {}, base = this.config) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const cur = base && typeof base === 'object' ? base : DEFAULT_CONFIG;
    const priorityList = Array.isArray(src.priorityList) && src.priorityList.length > 0
      ? src.priorityList
        .filter((item) => item && typeof item === 'object' && item.id)
        .map((item) => ({
          id: String(item.id).trim(),
          name: String(item.name || item.id).trim(),
          room: item.room ? String(item.room).trim() : '',
          kind: String(item.kind || 'meross').trim().toLowerCase(),
          ...(item.unitId ? { unitId: String(item.unitId).trim() } : {}),
          ...(item.plugName ? { plugName: String(item.plugName).trim() } : {}),
          ...(item.shellyId ? { shellyId: String(item.shellyId).trim() } : {}),
          ...(Number.isFinite(Number(item.estimatedW)) ? { estimatedW: Math.max(0, Math.round(Number(item.estimatedW))) } : {}),
          enabled: item.enabled !== false
        }))
      : clonePriorityList(cur.priorityList || DEFAULT_PRIORITY_LIST);

    const indoorShedW = clampNum(src.indoorShedW, cur.indoorShedW ?? DEFAULT_CONFIG.indoorShedW, 1000, 6000);
    const rawCriticalW = clampNum(src.indoorCriticalShedW, cur.indoorCriticalShedW ?? DEFAULT_CONFIG.indoorCriticalShedW, 1500, 8000);
    const indoorCriticalShedW = Math.max(indoorShedW, rawCriticalW);
    const wallboxMaxAmps = clampNum(src.wallboxMaxAmps, cur.wallboxMaxAmps ?? DEFAULT_CONFIG.wallboxMaxAmps, 6, 32);
    const rawWallboxMinAmps = clampNum(src.wallboxMinAmps, cur.wallboxMinAmps ?? DEFAULT_CONFIG.wallboxMinAmps, 6, 16);
    const wallboxMinAmps = Math.min(wallboxMaxAmps, rawWallboxMinAmps);
    const rawDysonMode = String(src.dysonShedMode ?? cur.dysonShedMode ?? DEFAULT_CONFIG.dysonShedMode).trim().toLowerCase();
    const dysonShedMode = rawDysonMode === 'power_off' ? 'power_off' : 'heat_off';

    return {
      enabled: src.enabled !== undefined ? Boolean(src.enabled) : Boolean(cur.enabled),
      dryRun: src.dryRun !== undefined ? Boolean(src.dryRun) : Boolean(cur.dryRun),
      indoorWarningW: clampNum(src.indoorWarningW, cur.indoorWarningW ?? DEFAULT_CONFIG.indoorWarningW, 500, 5000),
      indoorShedW,
      indoorCriticalShedW,
      mainBreakerShedW: clampNum(src.mainBreakerShedW, cur.mainBreakerShedW ?? DEFAULT_CONFIG.mainBreakerShedW, 2000, 10000),
      useThermalCurve: src.useThermalCurve !== undefined ? Boolean(src.useThermalCurve) : (cur.useThermalCurve !== false),
      moderatePersistSeconds: clampNum(src.moderatePersistSeconds, cur.moderatePersistSeconds ?? DEFAULT_CONFIG.moderatePersistSeconds, 5, 300),
      persistSeconds: clampNum(src.persistSeconds, cur.persistSeconds ?? DEFAULT_CONFIG.persistSeconds, 0, 120),
      dysonShedMode,
      wallboxProactiveBalance: src.wallboxProactiveBalance !== undefined ? Boolean(src.wallboxProactiveBalance) : (cur.wallboxProactiveBalance !== false),
      wallboxMaxAmps,
      wallboxMinAmps,
      wallboxSafetyMarginW: clampNum(src.wallboxSafetyMarginW, cur.wallboxSafetyMarginW ?? DEFAULT_CONFIG.wallboxSafetyMarginW, 0, 1500),
      wallboxRestoreHoldSeconds: clampNum(src.wallboxRestoreHoldSeconds, cur.wallboxRestoreHoldSeconds ?? DEFAULT_CONFIG.wallboxRestoreHoldSeconds, 15, 900),
      wallboxStepCooldownSeconds: clampNum(src.wallboxStepCooldownSeconds, cur.wallboxStepCooldownSeconds ?? DEFAULT_CONFIG.wallboxStepCooldownSeconds, 5, 120),
      cooldownBetweenShedsSeconds: clampNum(src.cooldownBetweenShedsSeconds, cur.cooldownBetweenShedsSeconds ?? DEFAULT_CONFIG.cooldownBetweenShedsSeconds, 5, 300),
      compressorLockMinutes: clampNum(src.compressorLockMinutes, cur.compressorLockMinutes ?? DEFAULT_CONFIG.compressorLockMinutes, 1, 30),
      minDevicePowerW: clampNum(src.minDevicePowerW, cur.minDevicePowerW ?? DEFAULT_CONFIG.minDevicePowerW, 10, 1000),
      announceOnNest: src.announceOnNest !== undefined ? Boolean(src.announceOnNest) : (cur.announceOnNest !== false),
      nestActiveStartHour: clampNum(src.nestActiveStartHour, cur.nestActiveStartHour ?? DEFAULT_CONFIG.nestActiveStartHour, 0, 23),
      nestActiveEndHour: clampNum(src.nestActiveEndHour, cur.nestActiveEndHour ?? DEFAULT_CONFIG.nestActiveEndHour, 0, 23),
      nestTimeZone: String(src.nestTimeZone || cur.nestTimeZone || DEFAULT_CONFIG.nestTimeZone).trim() || 'Europe/Rome',
      priorityList
    };
  }

  async init(deps = {}) {
    this.deps = { ...this.deps, ...deps };
    if (deps.db) this.db = deps.db;
    if (deps.eventBus) this.eventBus = deps.eventBus;

    try {
      const savedCfg = await this.db?.get?.(CONFIG_DB_KEY);
      if (savedCfg && typeof savedCfg === 'object') {
        this.config = this._normalizeConfig(savedCfg, DEFAULT_CONFIG);
      }
    } catch (_) {}

    try {
      const savedEvents = await this.db?.get?.(EVENTS_DB_KEY);
      if (Array.isArray(savedEvents)) {
        this.events = savedEvents.slice(0, MAX_EVENTS);
      }
    } catch (_) {}

    this.start();
    return this.getStatus();
  }

  start() {
    if (this._paused || !this.config.enabled) return;
    if (this._pollTimer) clearInterval(this._pollTimer);
    this._pollTimer = setInterval(() => {
      if (this._paused || !this.config.enabled) return;
      this.evaluate().catch(() => {});
    }, POLL_INTERVAL_MS);
    if (typeof this._pollTimer.unref === 'function') {
      this._pollTimer.unref();
    }
  }

  stop() {
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
  }

  pause() {
    this._paused = true;
    this.stop();
  }

  resume() {
    this._paused = false;
    this.start();
  }

  async updateConfig(nextConfig = {}) {
    this.config = this._normalizeConfig(nextConfig, this.config);
    try {
      await this.db?.set?.(CONFIG_DB_KEY, this.config);
    } catch (_) {}

    if (this.config.enabled && !this._paused) {
      this.start();
    } else {
      this.stop();
    }
    return this.getStatus();
  }

  getCurrentLoads() {
    const climateOptimizer = this._dep('climateOptimizer');
    if (climateOptimizer && typeof climateOptimizer.getElectricalLoads === 'function') {
      const loads = climateOptimizer.getElectricalLoads();
      if (loads && typeof loads === 'object') {
        return {
          indoorLoadW: Math.max(0, Math.round(Number(loads.indoorLoadW || 0))),
          mainMeterTotalW: Math.max(0, Math.round(Number(loads.mainMeterTotalW || loads.indoorLoadW || 0))),
          wallboxWatts: Math.max(0, Math.round(Number(loads.wallboxWatts || 0))),
          maxBreakerWatts: Math.max(1000, Math.round(Number(loads.maxBreakerWatts || 6000)))
        };
      }
    }

    const merossEnergy = this._dep('merossEnergy');
    const shellyEnergy = this._dep('shellyEnergy');
    const evClimateHub = this._dep('evClimateHub');

    const merossStatus = merossEnergy?.getStatus?.();
    const merossW = Number(merossStatus?.totalWatts ?? merossStatus?.totalPowerW ?? 0) || 0;
    const shellyW = (!shellyEnergy?._paused && typeof shellyEnergy?.getTotalPowerW === 'function')
      ? (Number(shellyEnergy.getTotalPowerW()) || 0)
      : 0;
    const unified = evClimateHub?.getUnifiedStatus?.();
    const wallboxWatts = Number(
      unified?.loadBalance?.wallboxWatts
      ?? (unified?.wallbox?.connected && unified?.wallbox?.isCharging ? unified?.wallbox?.powerW : 0)
      ?? 0
    ) || 0;
    const maxBreakerWatts = Number(unified?.loadBalance?.maxBreakerWatts ?? 6000) || 6000;
    const indoorLoadW = Math.max(0, Math.round(merossW + shellyW));
    const mainMeterTotalW = Math.max(0, Math.round(indoorLoadW + wallboxWatts));

    return { indoorLoadW, mainMeterTotalW, wallboxWatts: Math.round(wallboxWatts), maxBreakerWatts };
  }

  _getShellyConfigDevice(shellyId) {
    const shellyEnergy = this._dep('shellyEnergy');
    const devices = Array.isArray(shellyEnergy?.config?.devices) ? shellyEnergy.config.devices : [];
    return devices.find((d) => d && d.id === shellyId) || null;
  }

  isProtectedEntry(entry) {
    if (!entry || typeof entry !== 'object') return true;
    const merossEnergy = this._dep('merossEnergy');
    const namesToCheck = [entry.name, entry.plugName, entry.shellyId, entry.id]
      .filter(Boolean)
      .map((s) => String(s).trim().toLowerCase());

    for (const n of namesToCheck) {
      if (n.includes('frigo') || n.includes('caldaia') || n.includes('ups')) {
        return true;
      }
      if (typeof merossEnergy?.isAlwaysOnProtectedPlug === 'function' && merossEnergy.isAlwaysOnProtectedPlug(n)) {
        return true;
      }
    }

    if (entry.kind === 'shelly' && entry.shellyId) {
      const dev = this._getShellyConfigDevice(entry.shellyId);
      const st = this._dep('shellyEnergy')?.getDeviceState?.(entry.shellyId);
      if (dev?.alwaysOn || dev?.powerCutProtected || st?.alwaysOn || st?.powerCutProtected) {
        return true;
      }
    }

    return false;
  }

  getEffectivePriorityList() {
    const base = Array.isArray(this.config.priorityList) ? this.config.priorityList : [];
    const seenShellyIds = new Set(
      base.filter((item) => item?.kind === 'shelly' && item?.shellyId).map((item) => item.shellyId)
    );
    const shellyEnergy = this._dep('shellyEnergy');
    const shellyDevices = Array.isArray(shellyEnergy?.config?.devices) ? shellyEnergy.config.devices : [];

    const discovered = [];
    for (const dev of shellyDevices) {
      if (!dev || !dev.id || dev.enabled === false) continue;
      if (seenShellyIds.has(dev.id)) continue;
      if (dev.alwaysOn || dev.powerCutProtected) continue;
      const autoEntry = {
        id: `shelly_${dev.id}`,
        name: dev.name || dev.id,
        room: dev.room || '',
        kind: 'shelly',
        shellyId: dev.id,
        enabled: true,
        autoDiscovered: true
      };
      if (!this.isProtectedEntry(autoEntry)) {
        discovered.push(autoEntry);
      }
    }

    return [...base, ...discovered];
  }

  _findMerossPlug(plugName) {
    const merossEnergy = this._dep('merossEnergy');
    const plugs = Array.isArray(merossEnergy?.getStatus?.()?.plugs) ? merossEnergy.getStatus().plugs : [];
    const target = String(plugName || '').trim().toLowerCase();
    if (!target) return null;
    return plugs.find((p) => String(p?.name || '').trim().toLowerCase() === target)
      || plugs.find((p) => String(p?.name || '').trim().toLowerCase().includes(target))
      || null;
  }

  resolveCandidateState(entry) {
    if (!entry || typeof entry !== 'object') {
      return { active: false, powerW: 0, isOn: false, protected: true };
    }
    if (this.isProtectedEntry(entry)) {
      return { active: false, powerW: 0, isOn: false, protected: true };
    }

    const minW = this.config.minDevicePowerW ?? 80;

    if (entry.kind === 'dyson') {
      const dysonPurifier = this._dep('dysonPurifier');
      const dysonSt = dysonPurifier?.getStatus?.() || {};
      const dysonPlug = this._findMerossPlug(entry.plugName || 'Spina Dyson');
      const plugPowerW = dysonPlug && Number.isFinite(Number(dysonPlug.powerW))
        ? Math.max(0, Math.round(Number(dysonPlug.powerW)))
        : null;
      const heatMode = Boolean(dysonSt.heatMode);
      const isOn = Boolean(dysonSt.isOn) || Boolean(dysonPlug?.isOn);
      const powerW = plugPowerW !== null
        ? plugPowerW
        : ((dysonSt.isOn && heatMode) ? (entry.estimatedW || 1600) : 0);
      const active = (isOn && heatMode) || powerW >= minW;
      return { active, powerW, isOn, heatMode, protected: false };
    }

    if (entry.kind === 'haier') {
      const haierAc = this._dep('haierAc');
      const units = Array.isArray(haierAc?.getStatus?.()?.units) ? haierAc.getStatus().units : [];
      const unitId = String(entry.unitId || '').toLowerCase();
      const unit = units.find((u) => {
        const uId = String(u?.id || '').toLowerCase();
        const uRoom = String(u?.room || '').toLowerCase();
        return uId === unitId || (unitId && uRoom.includes(unitId));
      });
      const isOn = Boolean(unit?.isOn ?? unit?.power);
      let powerW = 0;

      if (entry.plugName) {
        const plug = this._findMerossPlug(entry.plugName);
        if (plug && Number.isFinite(Number(plug.powerW))) {
          powerW = Math.max(0, Math.round(Number(plug.powerW)));
        }
      }

      if (powerW === 0 && unitId === 'salone') {
        const shellyDevices = Array.isArray(this._dep('shellyEnergy')?.getStatus?.()?.devices)
          ? this._dep('shellyEnergy').getStatus().devices
          : [];
        const acShelly = shellyDevices.find((d) => {
          if (!d || d.online === false) return false;
          const txt = `${d.id || ''} ${d.name || ''} ${d.room || ''}`.toLowerCase();
          return txt.includes('salone') && (txt.includes('clima') || txt.includes('condiz') || txt.includes('haier') || /\bac\b/.test(txt));
        });
        if (acShelly && Number.isFinite(Number(acShelly.powerW))) {
          powerW = Math.max(0, Math.round(Number(acShelly.powerW)));
        }
      }

      if (powerW === 0 && isOn) {
        powerW = Number(entry.estimatedW || 1000);
      }

      const active = isOn && powerW >= minW;
      return { active, powerW, isOn, protected: false };
    }

    if (entry.kind === 'shelly') {
      const shellyEnergy = this._dep('shellyEnergy');
      const st = shellyEnergy?.getDeviceState?.(entry.shellyId);
      const online = Boolean(st?.online);
      const isOn = Boolean(st?.isOn);
      const powerW = st && Number.isFinite(Number(st.powerW)) ? Math.max(0, Math.round(Number(st.powerW))) : 0;
      const active = online && isOn && powerW >= minW;
      return { active, powerW, isOn, online, protected: false };
    }

    // Default: 'meross'
    const plug = this._findMerossPlug(entry.plugName || entry.name);
    const isOn = plug ? (plug.isOn !== false) : false;
    const powerW = plug && Number.isFinite(Number(plug.powerW)) ? Math.max(0, Math.round(Number(plug.powerW))) : 0;
    const active = isOn && powerW >= minW;
    return { active, powerW, isOn, protected: false };
  }

  async _executeShedCommand(entry, nowMs) {
    if (entry.kind === 'dyson') {
      const dysonPurifier = this._dep('dysonPurifier');
      if (!dysonPurifier || typeof dysonPurifier.sendControl !== 'function') {
        throw new Error('dysonPurifier non disponibile');
      }
      const dysonMode = this.config.dysonShedMode === 'power_off' ? 'power_off' : 'heat_off';
      if (dysonMode === 'power_off') {
        await dysonPurifier.sendControl({ heatMode: false, power: false });
      } else {
        await dysonPurifier.sendControl({ heatMode: false });
      }
      this.pendingDysonVerification = { entry, mode: dysonMode, shedAt: nowMs, retried: false };
      return {
        command: dysonMode === 'power_off'
          ? 'dysonPurifier.sendControl({ heatMode: false, power: false })'
          : 'dysonPurifier.sendControl({ heatMode: false })',
        dysonShedMode: dysonMode
      };
    }

    if (entry.kind === 'haier') {
      const haierAc = this._dep('haierAc');
      if (!haierAc || typeof haierAc.controlUnit !== 'function') {
        throw new Error('haierAc non disponibile');
      }
      const unitId = entry.unitId || 'salone';
      await haierAc.controlUnit(unitId, { power: false });
      const lockMs = (this.config.compressorLockMinutes || 5) * 60000;
      this.compressorLockUntilByUnit.set(unitId, nowMs + lockMs);
      return { command: `haierAc.controlUnit(${unitId}, { power: false })`, lockUntilMs: nowMs + lockMs };
    }

    if (entry.kind === 'shelly') {
      const shellyEnergy = this._dep('shellyEnergy');
      if (!shellyEnergy || typeof shellyEnergy.setSwitch !== 'function') {
        throw new Error('shellyEnergy non disponibile');
      }
      const res = await shellyEnergy.setSwitch(entry.shellyId, false);
      if (res && res.success === false) {
        throw new Error(res.error || 'Errore spegnimento Shelly');
      }
      return { command: `shellyEnergy.setSwitch(${entry.shellyId}, false)` };
    }

    const merossEnergy = this._dep('merossEnergy');
    if (!merossEnergy || typeof merossEnergy.togglePlugByName !== 'function') {
      throw new Error('merossEnergy non disponibile');
    }
    const targetName = entry.plugName || entry.name;
    await merossEnergy.togglePlugByName(targetName, false);
    return { command: `merossEnergy.togglePlugByName(${targetName}, false)` };
  }

  async _recordEvent(evt) {
    this.events.unshift(evt);
    if (this.events.length > MAX_EVENTS) {
      this.events = this.events.slice(0, MAX_EVENTS);
    }
    try {
      await this.db?.set?.(EVENTS_DB_KEY, this.events);
    } catch (_) {}
  }

  async _coordinateWallbox(loads, nowMs) {
    const evClimateHub = this._dep('evClimateHub');
    if (!evClimateHub || typeof evClimateHub.controlWallbox !== 'function') return false;
    if (this.lastWallboxCoordAt && (nowMs - this.lastWallboxCoordAt) < WALLBOX_COORD_COOLDOWN_MS) {
      return false;
    }

    const availableW = Math.max(0, (this.config.mainBreakerShedW || 5600) - loads.indoorLoadW);
    const targetAmps = Math.floor(availableW / 230);
    this.lastWallboxCoordAt = nowMs;

    if (targetAmps >= 6) {
      await evClimateHub.controlWallbox('set_current', targetAmps);
    } else {
      await evClimateHub.controlWallbox('stop');
    }
    return true;
  }

  async _verifyPendingDysonShed(nowMs) {
    if (!this.pendingDysonVerification) return;
    const { entry, mode, shedAt, retried } = this.pendingDysonVerification;
    const plug = this._findMerossPlug(entry.plugName || 'Spina Dyson');
    const powerW = Number(plug?.powerW) || 0;
    if (!plug || powerW <= 100) {
      this.pendingDysonVerification = null;
      return;
    }

    if ((nowMs - shedAt) >= 30000 && retried && powerW > 300) {
      this.pendingDysonVerification = null;
      this.pendingShedCredits.delete(entry.id);
      const notifier = this._dep('notifier');
      if (typeof notifier?.send === 'function') {
        await notifier.send({
          level: 'warning',
          category: 'energy',
          title: `Verifica Dyson fallita: ${entry.name}`,
          message: `Dyson non risponde al comando MQTT (${powerW} W ancora assorbiti), passo al carico successivo senza spegnere la spina a caldo.`,
          dedupKey: `load-shedding-dyson-verify-${entry.id}`
        }).catch(() => {});
      }
      return;
    }

    if ((nowMs - shedAt) >= 15000 && !retried && powerW > 300) {
      this.pendingDysonVerification.retried = true;
      const dysonPurifier = this._dep('dysonPurifier');
      try {
        await dysonPurifier?.sendControl?.(mode === 'heat_off' ? { heatMode: false } : { heatMode: false, power: false });
      } catch (err) {
        console.warn(`⚠️ [LoadShedding] Retry MQTT Dyson fallito:`, err.message);
      }
    }
  }

  async _evaluateWallboxProactiveBalance(loads, effectiveIndoorLoadW, nowMs) {
    const evClimateHub = this._dep('evClimateHub');
    const unified = evClimateHub?.getUnifiedStatus?.();
    const wb = unified?.wallbox;
    if (!evClimateHub || typeof evClimateHub.controlWallbox !== 'function' || !wb || wb.connected === false || wb.autoLoadBalance === false) {
      return null;
    }

    const voltageV = (Number(wb.voltageV) >= 200 && Number(wb.voltageV) <= 255) ? Number(wb.voltageV) : 230;
    const phases = Number(wb.phases) === 3 ? 3 : 1;
    const minAmps = this.config.wallboxMinAmps || 6;
    const maxAllowedAmps = Math.min(this.config.wallboxMaxAmps || 26, Number(wb.ratedCurrentA) || 32);
    const mainLimitW = this.config.mainBreakerShedW || 6000;
    const safetyMarginW = this.config.wallboxSafetyMarginW ?? 300;
    const targetBudgetW = Math.max(0, mainLimitW - safetyMarginW - effectiveIndoorLoadW);
    const desiredAmps = Math.min(maxAllowedAmps, Math.floor(targetBudgetW / (voltageV * phases)));
    const stepCooldownMs = (this.config.wallboxStepCooldownSeconds || 25) * 1000;
    const lastAdjustAt = this.wallboxBalanceState.lastAdjustAt;

    let didThrottle = false;
    if (wb.isCharging || loads.wallboxWatts > 0) {
      const currentAmps = Number(wb.currentLimitA) || Math.ceil((loads.wallboxWatts || 0) / (voltageV * phases)) || maxAllowedAmps;
      const overBudget = (effectiveIndoorLoadW + (loads.wallboxWatts || 0)) > (mainLimitW - safetyMarginW);
      const needsThrottle = overBudget && (desiredAmps < minAmps || desiredAmps <= currentAmps - 1);

      if (needsThrottle) {
        didThrottle = true;
        this.wallboxBalanceState.headroomSinceAt = null;
        const effectiveCooldownMs = (effectiveIndoorLoadW + (loads.wallboxWatts || 0)) >= mainLimitW
          ? Math.min(stepCooldownMs, 10000)
          : stepCooldownMs;
        if (!lastAdjustAt || (nowMs - lastAdjustAt) >= effectiveCooldownMs) {
          const originalAmps = this.wallboxBalanceState.originalAmps || Math.min(maxAllowedAmps, currentAmps);
          if (desiredAmps >= minAmps) {
            await evClimateHub.controlWallbox('set_current', desiredAmps);
            this.wallboxBalanceState = {
              throttled: true,
              pausedByShedding: false,
              originalAmps,
              appliedAmps: desiredAmps,
              lastAdjustAt: nowMs,
              headroomSinceAt: null,
              lastAction: 'throttled'
            };
            this.eventBus?.publish?.('energy:wallbox_balanced', {
              action: 'throttled',
              fromAmps: currentAmps,
              toAmps: desiredAmps,
              targetBudgetW,
              indoorLoadW: effectiveIndoorLoadW,
              timestamp: new Date(nowMs).toISOString()
            }, { source: 'load-shedding' });
            if (effectiveIndoorLoadW < this.config.indoorShedW) {
              this.overloadSinceAt = null;
              return { action: 'wallbox_throttled', fromAmps: currentAmps, toAmps: desiredAmps, targetBudgetW, loads };
            }
          } else {
            await evClimateHub.controlWallbox('stop');
            this.wallboxBalanceState = {
              throttled: true,
              pausedByShedding: true,
              originalAmps,
              appliedAmps: 0,
              lastAdjustAt: nowMs,
              headroomSinceAt: null,
              lastAction: 'paused'
            };
            const notifier = this._dep('notifier');
            if (typeof notifier?.send === 'function') {
              await notifier.send({
                level: 'info',
                category: 'energy',
                title: 'Wallbox ABB in pausa temporanea',
                message: 'Wallbox ABB in pausa temporanea per priorità casa.',
                dedupKey: 'load-shedding-wallbox-paused'
              }).catch(() => {});
            }
            this.eventBus?.publish?.('energy:wallbox_balanced', {
              action: 'paused',
              fromAmps: currentAmps,
              toAmps: 0,
              targetBudgetW,
              indoorLoadW: effectiveIndoorLoadW,
              timestamp: new Date(nowMs).toISOString()
            }, { source: 'load-shedding' });
            if (effectiveIndoorLoadW < this.config.indoorShedW) {
              this.overloadSinceAt = null;
              return { action: 'wallbox_paused', fromAmps: currentAmps, toAmps: 0, targetBudgetW, loads };
            }
          }
        }
      }
    }

    if (!didThrottle && this.wallboxBalanceState.throttled === true) {
      if (wb.isConnected === false) {
        this.wallboxBalanceState = {
          throttled: false,
          pausedByShedding: false,
          originalAmps: null,
          appliedAmps: null,
          lastAdjustAt: this.wallboxBalanceState.lastAdjustAt,
          headroomSinceAt: null,
          lastAction: 'disconnected_reset'
        };
        return null;
      }

      const restoreTargetAmps = Math.min(this.wallboxBalanceState.originalAmps || maxAllowedAmps, desiredAmps);
      const canStepUp = this.wallboxBalanceState.pausedByShedding
        ? (restoreTargetAmps >= minAmps + 2)
        : (restoreTargetAmps >= (this.wallboxBalanceState.appliedAmps || minAmps) + 2);

      if (canStepUp) {
        if (!this.wallboxBalanceState.headroomSinceAt) {
          this.wallboxBalanceState.headroomSinceAt = nowMs;
        }
        const holdMs = (this.config.wallboxRestoreHoldSeconds || 150) * 1000;
        if ((nowMs - this.wallboxBalanceState.headroomSinceAt) >= holdMs && (!lastAdjustAt || (nowMs - lastAdjustAt) >= stepCooldownMs)) {
          if (this.wallboxBalanceState.pausedByShedding) {
            await evClimateHub.controlWallbox('set_current', restoreTargetAmps);
            await evClimateHub.controlWallbox('start');
          } else {
            await evClimateHub.controlWallbox('set_current', restoreTargetAmps);
          }
          const fullyRestored = restoreTargetAmps >= (this.wallboxBalanceState.originalAmps || maxAllowedAmps);
          this.wallboxBalanceState.pausedByShedding = false;
          this.wallboxBalanceState.appliedAmps = restoreTargetAmps;
          this.wallboxBalanceState.lastAdjustAt = nowMs;
          this.wallboxBalanceState.headroomSinceAt = null;
          this.wallboxBalanceState.lastAction = 'restored';
          if (fullyRestored) {
            this.wallboxBalanceState.throttled = false;
            this.wallboxBalanceState.originalAmps = null;
          }
          this.eventBus?.publish?.('energy:wallbox_balanced', {
            action: 'restored',
            toAmps: restoreTargetAmps,
            fullyRestored,
            indoorLoadW: effectiveIndoorLoadW,
            timestamp: new Date(nowMs).toISOString()
          }, { source: 'load-shedding' });
          return { action: 'wallbox_restored', toAmps: restoreTargetAmps, fullyRestored, loads };
        }
      } else {
        this.wallboxBalanceState.headroomSinceAt = null;
      }
    }

    return null;
  }

  async evaluate(nowMs = Date.now(), { forceDryRun = false } = {}) {
    if ((this._paused || !this.config.enabled) && !forceDryRun) {
      return { action: 'paused', loads: this.getCurrentLoads() };
    }
    if (this._evaluating) {
      return { action: 'busy' };
    }

    this._evaluating = true;
    try {
      if (!forceDryRun && this.pendingDysonVerification) {
        await this._verifyPendingDysonShed(nowMs);
      }

      const loads = this.getCurrentLoads();
      const { indoorLoadW, mainMeterTotalW, wallboxWatts } = loads;
      const notifier = this._dep('notifier');
      const nestCaster = this._dep('nestCaster');

      const { phantomW } = forceDryRun ? { phantomW: 0 } : this._computePendingPhantomW(nowMs);
      const effectiveIndoorLoadW = Math.max(0, indoorLoadW - phantomW);
      const effectiveMainMeterTotalW = Math.max(0, mainMeterTotalW - phantomW);

      if (!forceDryRun && !this.config.dryRun && this.config.wallboxProactiveBalance !== false) {
        try {
          const wbRes = await this._evaluateWallboxProactiveBalance(loads, effectiveIndoorLoadW, nowMs);
          if (wbRes) {
            this.lastEvaluation = { ...wbRes, at: new Date(nowMs).toISOString() };
            return wbRes;
          }
        } catch (err) {
          console.warn('⚠️ [LoadShedding] Errore bilanciamento proattivo Wallbox (proseguo protezione casa):', err.message);
        }
      }

      if (
        (indoorLoadW >= this.config.indoorShedW || mainMeterTotalW >= this.config.mainBreakerShedW) &&
        effectiveIndoorLoadW < this.config.indoorShedW &&
        effectiveMainMeterTotalW < this.config.mainBreakerShedW
      ) {
        this.overloadSinceAt = null;
        const res = {
          action: 'settling_after_shed',
          phantomW,
          effectiveIndoorLoadW,
          effectiveMainMeterTotalW,
          loads
        };
        this.lastEvaluation = { ...res, at: new Date(nowMs).toISOString() };
        return res;
      }

      const indoorOver = effectiveIndoorLoadW >= this.config.indoorShedW;
      const mainOver = effectiveMainMeterTotalW >= this.config.mainBreakerShedW;

      if (!indoorOver && !mainOver) {
        this.overloadSinceAt = null;
        if (effectiveIndoorLoadW >= this.config.indoorWarningW) {
          if (!this.lastWarningAt || (nowMs - this.lastWarningAt) >= WARNING_COOLDOWN_MS) {
            this.lastWarningAt = nowMs;
            if (typeof notifier?.send === 'function') {
              await notifier.send({
                level: 'warning',
                category: 'energy',
                title: 'Pre-allarme Carico Elettrico',
                message: `Carico casa a ${effectiveIndoorLoadW} W (soglia pre-allarme ${this.config.indoorWarningW} W).`,
                dedupKey: 'load-shedding-prewarning'
              }).catch(() => {});
            }
          }
          const res = { action: 'pre_warning', loads };
          this.lastEvaluation = { ...res, at: new Date(nowMs).toISOString() };
          return res;
        }
        const res = { action: 'nominal', loads };
        this.lastEvaluation = { ...res, at: new Date(nowMs).toISOString() };
        return res;
      }

      // Stato di sovraccarico
      if (this.overloadSinceAt === null) {
        this.overloadSinceAt = nowMs;
      }
      const { persistMs, tier } = this.getEffectivePersistMs(effectiveIndoorLoadW, effectiveMainMeterTotalW);
      if (!forceDryRun && (nowMs - this.overloadSinceAt) < persistMs) {
        const res = {
          action: 'waiting_persist',
          tier,
          elapsedMs: nowMs - this.overloadSinceAt,
          persistMs,
          loads
        };
        this.lastEvaluation = { ...res, at: new Date(nowMs).toISOString() };
        return res;
      }

      const cooldownMs = (this.config.cooldownBetweenShedsSeconds || 20) * 1000;
      if (!forceDryRun && this.lastShedAt !== null && (nowMs - this.lastShedAt) < cooldownMs) {
        const res = {
          action: 'cooldown',
          remainingMs: cooldownMs - (nowMs - this.lastShedAt),
          loads
        };
        this.lastEvaluation = { ...res, at: new Date(nowMs).toISOString() };
        return res;
      }

      // Se sfora solo il contatore 6 kW con Wallbox in carica, coordina prima Wallbox
      if (!forceDryRun && mainOver && !indoorOver && wallboxWatts > 0) {
        const coordinated = await this._coordinateWallbox(loads, nowMs).catch(() => false);
        if (coordinated) {
          const res = { action: 'wallbox_coordinated', loads };
          this.lastEvaluation = { ...res, at: new Date(nowMs).toISOString() };
          return res;
        }
      }

      // Seleziona i candidati validi in lista priorità (in ordine)
      const candidates = this.getEffectivePriorityList();
      const eligible = [];

      for (const entry of candidates) {
        if (!entry || entry.enabled === false) continue;
        if (this.isProtectedEntry(entry)) continue;
        const lastDeviceShed = this.lastShedById.get(entry.id);
        if (!forceDryRun && lastDeviceShed && (nowMs - lastDeviceShed) < SAME_DEVICE_COOLDOWN_MS) {
          continue;
        }
        const st = this.resolveCandidateState(entry);
        if (st.active) {
          eligible.push({ entry, st });
        }
      }

      if (eligible.length === 0) {
        const res = { action: 'no_candidate', loads };
        this.lastEvaluation = { ...res, at: new Date(nowMs).toISOString() };
        return res;
      }

      const excessW = indoorOver
        ? Math.max(0, effectiveIndoorLoadW - this.config.indoorShedW)
        : Math.max(0, effectiveMainMeterTotalW - this.config.mainBreakerShedW);
      const orderedEligible = this._orderEligibleForMinimumShed(eligible, excessW);

      const isDryRun = Boolean(this.config.dryRun || forceDryRun);
      const reason = indoorOver
        ? `Quadro casa ${effectiveIndoorLoadW}W >= ${this.config.indoorShedW}W`
        : `Contatore generale ${effectiveMainMeterTotalW}W >= ${this.config.mainBreakerShedW}W`;

      if (isDryRun) {
        const { entry: chosen, st: chosenState } = orderedEligible[0];
        const evt = {
          id: `shed_${nowMs}_${chosen.id}`,
          timestamp: new Date(nowMs).toISOString(),
          simulated: true,
          deviceId: chosen.id,
          deviceName: chosen.name,
          kind: chosen.kind,
          powerW: chosenState.powerW,
          indoorLoadW,
          effectiveIndoorLoadW,
          mainMeterTotalW,
          excessW,
          overloadTier: tier,
          reason
        };
        if (!forceDryRun) {
          this.lastShedAt = nowMs;
          this.lastShedById.set(chosen.id, nowMs);
          this.overloadSinceAt = null;
        }
        await this._recordEvent(evt);
        if (typeof notifier?.send === 'function') {
          await notifier.send({
            level: 'warning',
            category: 'energy',
            title: `[SIMULAZIONE] Taglio Carico: ${chosen.name}`,
            message: `[SIMULAZIONE] Verrebbe spento ${chosen.name} (${chosenState.powerW} W) — ${reason}.`,
            dedupKey: `load-shedding-dryrun-${chosen.id}`
          }).catch(() => {});
        }
        const res = { action: 'simulated_shed', event: evt, loads };
        this.lastEvaluation = { ...res, at: new Date(nowMs).toISOString() };
        return res;
      }

      // Taglio reale con failover automatico sul candidato successivo in caso di errore comando
      let chosen = null;
      let chosenState = null;
      let execRes = null;
      const errors = [];

      for (const item of orderedEligible) {
        try {
          execRes = await this._executeShedCommand(item.entry, nowMs);
          chosen = item.entry;
          chosenState = item.st;
          break;
        } catch (err) {
          console.warn(`⚠️ [LoadShedding] Errore stacco "${item.entry.name}" (${item.entry.id}), passo al successivo:`, err.message);
          this.lastShedById.set(item.entry.id, nowMs);
          errors.push({ id: item.entry.id, name: item.entry.name, error: err.message });
        }
      }

      if (!chosen) {
        const res = { action: 'shed_failed', errors, loads };
        this.lastEvaluation = { ...res, at: new Date(nowMs).toISOString() };
        return res;
      }

      this.lastShedAt = nowMs;
      this.lastShedById.set(chosen.id, nowMs);
      this.overloadSinceAt = null;
      this.pendingShedCredits.set(chosen.id, {
        deviceId: chosen.id,
        powerW: chosenState.powerW,
        shedAt: nowMs,
        prevIndoorLoadW: indoorLoadW
      });

      const canSpeakNow = this.config.announceOnNest !== false && this.isWithinNestActiveHours(nowMs);
      const nestSkippedReason = (this.config.announceOnNest !== false && !this.isWithinNestActiveHours(nowMs))
        ? 'quiet_hours'
        : null;

      const evt = {
        id: `shed_${nowMs}_${chosen.id}`,
        timestamp: new Date(nowMs).toISOString(),
        simulated: false,
        deviceId: chosen.id,
        deviceName: chosen.name,
        kind: chosen.kind,
        powerW: chosenState.powerW,
        indoorLoadW,
        effectiveIndoorLoadW,
        mainMeterTotalW,
        excessW,
        overloadTier: tier,
        reason,
        command: execRes.command,
        nestAnnounced: Boolean(canSpeakNow && typeof nestCaster?.speak === 'function'),
        ...(nestSkippedReason ? { nestSkippedReason } : {})
      };
      await this._recordEvent(evt);

      this.eventBus?.publish?.('energy:load_shed', evt, { source: 'load-shedding' });

      const isDysonHeatOff = execRes?.dysonShedMode === 'heat_off';
      if (typeof notifier?.send === 'function') {
        await notifier.send({
          level: 'critical',
          category: 'energy',
          title: isDysonHeatOff
            ? `Declassamento Carico Automatico: ${chosen.name}`
            : `Taglio Carico Automatico: ${chosen.name}`,
          message: isDysonHeatOff
            ? `Disattivato riscaldamento su ${chosen.name} (${chosenState.powerW} W → sola purificazione) per evitare distacco contatore (${reason}).`
            : `Spento ${chosen.name} (${chosenState.powerW} W) per evitare distacco contatore (${reason}).`,
          force: true,
          dedupKey: `load-shedding-${chosen.id}`
        }).catch(() => {});
      }

      if (canSpeakNow && typeof nestCaster?.speak === 'function') {
        const spokenW = indoorOver ? effectiveIndoorLoadW : effectiveMainMeterTotalW;
        const speech = isDysonHeatOff
          ? `Attenzione, carico elettrico a ${spokenW} watt, oltre la soglia di sicurezza. Ho disattivato il riscaldamento su ${chosen.name} lasciando attiva la purificazione.`
          : `Attenzione, carico elettrico a ${spokenW} watt, oltre la soglia di sicurezza. Ho spento ${chosen.name} per evitare il distacco della corrente.`;
        Promise.resolve(nestCaster.speak(speech)).catch(() => {});
      }

      const res = { action: 'shed', event: evt, loads };
      this.lastEvaluation = { ...res, at: new Date(nowMs).toISOString() };
      return res;
    } finally {
      this._evaluating = false;
    }
  }

  async testShedDryRun(nowMs = Date.now()) {
    const res = await this.evaluate(nowMs, { forceDryRun: true });
    if (res && (res.action === 'nominal' || res.action === 'pre_warning')) {
      let nextCandidate = null;
      for (const entry of this.getEffectivePriorityList()) {
        if (!entry || entry.enabled === false || this.isProtectedEntry(entry)) continue;
        const st = this.resolveCandidateState(entry);
        if (st.active) {
          nextCandidate = { id: entry.id, name: entry.name, powerW: st.powerW, kind: entry.kind };
          break;
        }
      }
      res.nextCandidate = nextCandidate;
    }
    return res;
  }

  getStatus() {
    const loads = this.getCurrentLoads();
    const candidates = this.getEffectivePriorityList().map((entry) => {
      const st = this.resolveCandidateState(entry);
      return {
        ...entry,
        livePowerW: st.powerW,
        isOn: st.isOn,
        active: st.active,
        protected: st.protected
      };
    });

    const lockEntries = {};
    const now = Date.now();
    for (const [unitId, untilMs] of this.compressorLockUntilByUnit.entries()) {
      if (untilMs > now) lockEntries[unitId] = untilMs;
    }
    const { activeCredits: pendingShedCredits } = this._computePendingPhantomW(now);

    return {
      enabled: Boolean(this.config.enabled),
      paused: Boolean(this._paused),
      dryRun: Boolean(this.config.dryRun),
      state: this._paused ? 'paused' : (!this.config.enabled ? 'disabled' : (this.config.dryRun ? 'dry_run' : 'active')),
      loads,
      config: this.config,
      candidates,
      events: this.events.slice(0, MAX_EVENTS),
      overloadSinceAt: this.overloadSinceAt,
      lastShedAt: this.lastShedAt,
      pendingShedCredits,
      compressorLocks: lockEntries,
      wallboxBalance: { ...this.wallboxBalanceState },
      pendingDysonVerification: this.pendingDysonVerification
        ? {
            retried: this.pendingDysonVerification.retried,
            mode: this.pendingDysonVerification.mode,
            shedAt: this.pendingDysonVerification.shedAt
          }
        : null,
      lastEvaluation: this.lastEvaluation
    };
  }
}

const loadShedding = new LoadSheddingService();
module.exports = loadShedding;
module.exports.LoadSheddingService = LoadSheddingService;
