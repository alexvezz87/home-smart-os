const crypto = require('crypto');
const db = require('./db');
const eventBus = require('./event-bus');

let defaultElectricityHistory = null;
try {
  defaultElectricityHistory = require('./electricity-history');
} catch (_) {}

const CONFIG_DB_KEY = 'eco-guard-config';
const TRAINING_DB_KEY = 'eco-guard-training';
const EVENTS_DB_KEY = 'eco-guard-events';

const MAX_EVENTS = 150;
const SAMPLE_INTERVAL_MS = 60 * 1000;
const EVAL_INTERVAL_MS = 60 * 1000;
const FLUSH_INTERVAL_MS = 60 * 60 * 1000;
const CORRIDOR_MOTION_WINDOW_MS = 15 * 60 * 1000;
const NIGHT_MOTION_WINDOW_MS = 20 * 60 * 1000;
const PLUG_OVERRIDE_WINDOW_MS = 60 * 60 * 1000;
const LIGHT_OVERRIDE_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_SNOOZE_MINUTES = 180;
const NOTIFY_COOLDOWN_MS = 2 * 60 * 1000;
const HOURS_PER_DAY = 24;
const DAYS_PER_YEAR = 365;
const WEEKDAYS_PER_YEAR = 252;
const WEEKENDS_PER_YEAR = 113;

const DEFAULT_TARIFF_EUR_PER_KWH = {
  F1: 0.28,
  F2: 0.26,
  F3: 0.22
};

const DEFAULT_NIGHT_WINDOW = { start: '23:30', end: '07:00' };

const DEFAULT_LIGHT_DAYTIME_THRESHOLDS = {
  Corridoio: 30,
  Cucina: 90,
  'Camera da letto': 90,
  Ingresso: 90,
  Salone: 120,
  Cameretta: 90
};

const WEATHER_CACHE_TTL_MS = 60 * 60 * 1000;
const CLIMATE_WEATHER_MAX_AGE_MS = 90 * 60 * 1000;
const WEATHER_FETCH_TIMEOUT_MS = 4000;

function extractHhMm(value) {
  if (!value) return null;
  const s = String(value).trim();
  const isoMatch = /T(\d{2}:\d{2})/.exec(s);
  if (isoMatch) return isoMatch[1];
  const plainMatch = /^(\d{1,2}:\d{2})$/.exec(s);
  if (plainMatch) {
    const [h, m] = plainMatch[1].split(':');
    return `${String(Number(h)).padStart(2, '0')}:${m}`;
  }
  return null;
}

function formatMinutesToHhMm(totalMinutes) {
  const safe = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

const DEFAULT_PLUG_CATALOG = [
  {
    id: 'Spina Frigo',
    name: 'Spina Frigo',
    pin: 55,
    source: 'meross',
    profile: 'locked_always_on',
    lockedAlwaysOn: true,
    mode: 'excluded',
    cycleGuard: false,
    autoOffNight: false,
    autoOffAway: false,
    autoOnMorning: false,
    autoOnOnHome: false,
    standbyMaxW: 0
  },
  {
    id: 'Presa Cappa Cucina',
    name: 'Presa Cappa Cucina',
    pin: 59,
    source: 'shelly',
    shellyId: 'cappa_cucina',
    profile: 'protected',
    lockedAlwaysOn: false,
    mode: 'excluded',
    cycleGuard: false,
    autoOffNight: false,
    autoOffAway: false,
    autoOnMorning: false,
    autoOnOnHome: false,
    standbyMaxW: 8
  },
  {
    id: 'Spina Dyson',
    name: 'Spina Dyson',
    pin: 53,
    source: 'meross',
    profile: 'protected',
    lockedAlwaysOn: false,
    mode: 'excluded',
    cycleGuard: false,
    autoOffNight: false,
    autoOffAway: false,
    autoOnMorning: false,
    autoOnOnHome: false,
    standbyMaxW: 10
  },
  {
    id: 'Spina lavatrice',
    name: 'Spina lavatrice',
    pin: 7,
    source: 'meross',
    profile: 'appliance',
    lockedAlwaysOn: false,
    mode: 'learning',
    cycleGuard: true,
    cycleStartW: 40,
    cycleIdleW: 12,
    cycleEndGraceMinutes: 25,
    standbyMaxW: 12,
    autoOffNight: true,
    autoOffAway: true,
    autoOnMorning: true,
    autoOnOnHome: true,
    nightWindow: { ...DEFAULT_NIGHT_WINDOW }
  },
  {
    id: 'Spina asciugatrice',
    name: 'Spina asciugatrice',
    pin: 47,
    source: 'meross',
    profile: 'appliance',
    lockedAlwaysOn: false,
    mode: 'learning',
    cycleGuard: true,
    cycleStartW: 80,
    cycleIdleW: 12,
    cycleEndGraceMinutes: 25,
    standbyMaxW: 12,
    autoOffNight: true,
    autoOffAway: true,
    autoOnMorning: true,
    autoOnOnHome: true,
    nightWindow: { ...DEFAULT_NIGHT_WINDOW }
  },
  {
    id: 'Presa lavastoviglie',
    name: 'Presa lavastoviglie',
    pin: 48,
    source: 'meross',
    profile: 'appliance',
    lockedAlwaysOn: false,
    mode: 'learning',
    cycleGuard: true,
    cycleStartW: 60,
    cycleIdleW: 12,
    cycleEndGraceMinutes: 25,
    standbyMaxW: 12,
    autoOffNight: true,
    autoOffAway: true,
    autoOnMorning: true,
    autoOnOnHome: true,
    nightWindow: { ...DEFAULT_NIGHT_WINDOW }
  },
  {
    id: 'Spina Forno',
    name: 'Spina Forno',
    pin: 56,
    source: 'meross',
    profile: 'appliance',
    lockedAlwaysOn: false,
    mode: 'learning',
    cycleGuard: true,
    cycleStartW: 250,
    cycleIdleW: 25,
    cycleEndGraceMinutes: 20,
    standbyMaxW: 25,
    autoOffNight: true,
    autoOffAway: true,
    autoOnMorning: true,
    autoOnOnHome: true,
    nightWindow: { ...DEFAULT_NIGHT_WINDOW }
  },
  {
    id: 'Presa cucina',
    name: 'Presa cucina',
    pin: 32,
    source: 'meross',
    profile: 'utility_home',
    lockedAlwaysOn: false,
    mode: 'learning',
    cycleGuard: false,
    standbyMaxW: 10,
    autoOffNight: true,
    autoOffAway: true,
    autoOnMorning: true,
    autoOnOnHome: true,
    nightWindow: { ...DEFAULT_NIGHT_WINDOW }
  },
  {
    id: 'Presa televisione',
    name: 'Presa televisione',
    pin: 22,
    source: 'meross',
    profile: 'on_demand_tv',
    lockedAlwaysOn: false,
    mode: 'learning',
    cycleGuard: false,
    standbyMaxW: 25,
    safeCooldownMinutes: 25,
    autoOffStandbyMinutes: 25,
    autoOffNight: true,
    autoOffAway: true,
    autoOnMorning: false,
    autoOnOnHome: false,
    checkChildLights: ['TV 1', 'TV 2'],
    nightWindow: { ...DEFAULT_NIGHT_WINDOW }
  },
  {
    id: 'Ciabatta salotto',
    name: 'Ciabatta salotto',
    pin: 19,
    source: 'meross',
    profile: 'on_demand',
    lockedAlwaysOn: false,
    mode: 'learning',
    cycleGuard: false,
    standbyMaxW: 12,
    autoOffStandbyMinutes: 40,
    autoOffNight: true,
    autoOffAway: true,
    autoOnMorning: false,
    autoOnOnHome: false,
    nightWindow: { ...DEFAULT_NIGHT_WINDOW }
  },
  {
    id: 'Angolo lettura',
    name: 'Angolo lettura',
    pin: 28,
    source: 'meross',
    profile: 'on_demand',
    lockedAlwaysOn: false,
    mode: 'learning',
    cycleGuard: false,
    standbyMaxW: 12,
    autoOffStandbyMinutes: 45,
    autoOffNight: true,
    autoOffAway: true,
    autoOnMorning: false,
    autoOnOnHome: false,
    checkTwinkly: true,
    nightWindow: { ...DEFAULT_NIGHT_WINDOW }
  },
  {
    id: 'Presa Condizionatore Cameretta',
    name: 'Presa Condizionatore Cameretta',
    pin: 54,
    source: 'meross',
    profile: 'on_demand_ac',
    lockedAlwaysOn: false,
    mode: 'learning',
    cycleGuard: false,
    standbyMaxW: 15,
    safeCooldownMinutes: 20,
    autoOffStandbyMinutes: 45,
    autoOffNight: true,
    autoOffAway: true,
    autoOnMorning: false,
    autoOnOnHome: false,
    nightWindow: { ...DEFAULT_NIGHT_WINDOW }
  }
];

function clonePlugDefaults() {
  const map = {};
  for (const p of DEFAULT_PLUG_CATALOG) {
    map[p.id] = {
      ...p,
      nightWindow: p.nightWindow ? { ...p.nightWindow } : null,
      checkChildLights: Array.isArray(p.checkChildLights) ? [...p.checkChildLights] : undefined
    };
  }
  return map;
}

function createDefaultConfig() {
  return {
    enabled: true,
    trainingDays: 14,
    minRoiStandbyW: 1.5,
    awayPlugDelayMinutes: 15,
    notifyTelegram: true,
    notifyApp: true,
    plugs: clonePlugDefaults(),
    lights: {
      mode: 'active', // 'active' | 'dry_run' | 'paused'
      awayEnabled: true,
      awayDelayMinutes: 15,
      daytimeEnabled: true,
      daytimeWindow: { start: '09:00', end: '17:30' },
      useSolarWeatherFilter: true,
      solarMarginMinutes: 45,
      maxDaytimeCloudCover: 70,
      saloneTvActiveThresholdW: 30,
      daytimeEnabledRooms: ['Cameretta'],
      useLuxFilter: true,
      minDaytimeLux: 15,
      daytimeThresholdsMinutes: { ...DEFAULT_LIGHT_DAYTIME_THRESHOLDS },
      nightEnabled: true,
      nightWindow: { start: '01:30', end: '06:30' },
      nightEnabledRooms: ['Cameretta', 'Cucina'],
      nightMaxMinutes: 60,
      protectedLights: [],
      wattOverrides: {},
      maxWDefaults: {
        hue: 9,
        nessinoBulb: 4.5,
        nessinoMaster: 18,
        twinkly: 18
      }
    }
  };
}

function makeEmptyHourlyBuckets() {
  return Array.from({ length: HOURS_PER_DAY }, () => ({
    active: 0,
    standby: 0,
    zeroIdle: 0,
    offManual: 0,
    standbyWSum: 0,
    standbyWCount: 0,
    activeWSum: 0,
    activeWCount: 0
  }));
}

function createEmptyPlugTraining() {
  return {
    weekday: makeEmptyHourlyBuckets(),
    weekend: makeEmptyHourlyBuckets(),
    savedKwh: 0,
    savedEur: 0,
    offEcoGuardMinutes: 0,
    overrideCount: 0,
    baselineStandbyW: 0,
    annualWasteKwh: 0,
    annualWasteEur: 0,
    roiLevel: 'low',
    confidencePct: 0,
    suggestedWindows: {
      weekday: null,
      weekend: null
    }
  };
}

function createEmptyTraining() {
  const plugs = {};
  for (const p of DEFAULT_PLUG_CATALOG) {
    plugs[p.id] = createEmptyPlugTraining();
  }
  return {
    version: 1,
    startedAt: null,
    warmStartCompleted: false,
    warmStarted: false,
    observedMinutes: 0,
    observedDayKeys: [],
    lastComputedAt: null,
    plugs,
    lightEnergy: {
      todayKey: null,
      monthKey: null,
      todayKwh: 0,
      monthKwh: 0,
      monthCostEur: 0,
      byRoomTodayKwh: {},
      byRoomMonthKwh: {},
      byRoomMonthCostEur: {},
      savedKwh: 0,
      savedEur: 0
    }
  };
}

function sha1Hex(str) {
  return crypto.createHash('sha1').update(String(str)).digest('hex');
}

function normalizeNameKey(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function parseTimeToMinutes(hhmm, fallbackMinutes = 0) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return fallbackMinutes;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return fallbackMinutes;
  }
  return h * 60 + min;
}

function isMinutesInWindow(currentMinutes, startStr, endStr) {
  const start = parseTimeToMinutes(startStr, 0);
  const end = parseTimeToMinutes(endStr, 0);
  if (start === end) return false;
  if (start < end) {
    return currentMinutes >= start && currentMinutes < end;
  }
  return currentMinutes >= start || currentMinutes < end;
}

function getRomePartsFallback(date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Rome',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hour12: false
  }).formatToParts(date);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const wkMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const hour = Number(map.hour) % 24;
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour,
    minute: Number(map.minute),
    weekday: wkMap[map.weekday] ?? date.getDay(),
    dateKey: `${map.year}-${map.month}-${map.day}`
  };
}

function isValidMode(mode) {
  return mode === 'excluded' || mode === 'learning' || mode === 'active' || mode === 'dry_run';
}

function normalizeDomain(domain) {
  const d = String(domain || '').trim().toLowerCase();
  if (d === 'plug' || d === 'plugs') return 'plugs';
  if (d === 'light' || d === 'lights') return 'lights';
  return d;
}

const PLUG_NAME_ALIASES = {
  'angolo lettura': ['angolo lettura', 'angolo bar'],
  'spina forno': ['spina forno', 'spina freezer']
};

function estimateLightPowerW(isOn, briPct, maxW = 9) {
  if (!isOn) return 0.3;
  const clampedBri = Math.max(1, Math.min(100, Number.isFinite(Number(briPct)) ? Number(briPct) : 100));
  const safeMaxW = Number.isFinite(Number(maxW)) && Number(maxW) > 0 ? Number(maxW) : 9;
  return +(0.3 + safeMaxW * Math.pow(clampedBri / 100, 1.3)).toFixed(2);
}

class EcoGuardService {
  constructor(deps = {}) {
    this.db = deps.db || db;
    this.eventBus = deps.eventBus || eventBus;
    this.merossEnergy = deps.merossEnergy || null;
    this.shellyEnergy = deps.shellyEnergy || null;
    this.hueLocal = deps.hueLocal || null;
    this.nessinoBridge = deps.nessinoBridge || null;
    this.twinklyLocal = deps.twinklyLocal || null;
    this.iliadboxClient = deps.iliadboxClient || null;
    this.securitySystem = deps.securitySystem || null;
    this.loadShedding = deps.loadShedding || null;
    this.notifier = deps.notifier || null;
    this.electricityHistory = deps.electricityHistory || defaultElectricityHistory;
    this.moduleRegistry = deps.moduleRegistry || null;
    this.climateOptimizer = deps.climateOptimizer || null;
    this.hueSyncBox = deps.hueSyncBox || null;
    this._weatherFetchFn = typeof deps.weatherFetchFn === 'function' ? deps.weatherFetchFn : null;
    this._cachedWeather = null;
    this._cachedWeatherAt = 0;
    this._weatherFetchInFlight = false;
    this.nowFn = typeof deps.nowFn === 'function' ? deps.nowFn : () => Date.now();

    this.config = createDefaultConfig();
    this.training = createEmptyTraining();
    this.events = [];

    // Runtime state (RAM only)
    this._paused = false;
    this._initialized = false;
    this._trainingDirty = false;
    this._eventsDirty = false;
    this._lastTrainingHash = null;
    this._lastFlushAt = 0;
    this._lastSampleAt = 0;
    this._lastOccupied = null;
    this._lastAwaySince = null;
    this._plugRuntime = new Map();
    this._lightRuntime = new Map();
    this._eventHandlersBound = false;
    this._onPresenceEvent = (evt) => this._handlePresenceTransition(evt);

    this._evalTimer = null;
    this._flushTimer = null;

    this._ensureAllPlugEntries();
  }

  _now() {
    return this.nowFn();
  }

  _getRomeParts(nowMs = this._now()) {
    const date = new Date(nowMs);
    if (this.electricityHistory && typeof this.electricityHistory.getRomeDateTimeParts === 'function') {
      return this.electricityHistory.getRomeDateTimeParts(date);
    }
    return getRomePartsFallback(date);
  }

  _isWeekendOrHoliday(parts) {
    if (parts.weekday === 0 || parts.weekday === 6) return true;
    if (this.electricityHistory && typeof this.electricityHistory.isItalianPublicHoliday === 'function') {
      return Boolean(this.electricityHistory.isItalianPublicHoliday(parts.year, parts.month, parts.day));
    }
    return false;
  }

  _getTariffInfo(nowMs = this._now()) {
    let band = 'F2';
    if (this.merossEnergy && typeof this.merossEnergy.getCurrentTariffBand === 'function') {
      try {
        const res = this.merossEnergy.getCurrentTariffBand();
        if (typeof res === 'string' && DEFAULT_TARIFF_EUR_PER_KWH[res]) band = res;
        else if (res && res.band && DEFAULT_TARIFF_EUR_PER_KWH[res.band]) band = res.band;
      } catch (_) {}
    } else if (this.electricityHistory && typeof this.electricityHistory.getTariffBandForRomeDate === 'function') {
      try {
        const res = this.electricityHistory.getTariffBandForRomeDate(new Date(nowMs));
        if (res && res.band && DEFAULT_TARIFF_EUR_PER_KWH[res.band]) band = res.band;
      } catch (_) {}
    }

    let rate = DEFAULT_TARIFF_EUR_PER_KWH[band] || 0.25;
    if (this.merossEnergy && typeof this.merossEnergy.getEffectiveTariffs === 'function') {
      try {
        const tariffs = this.merossEnergy.getEffectiveTariffs();
        const candidate = Number(tariffs?.[band] ?? tariffs?.[band.toLowerCase()] ?? tariffs?.average);
        if (Number.isFinite(candidate) && candidate > 0) rate = candidate;
      } catch (_) {}
    }
    return { band, eurPerKwh: rate };
  }

  _ensureAllPlugEntries() {
    if (!this.config.plugs || typeof this.config.plugs !== 'object') {
      this.config.plugs = clonePlugDefaults();
    }
    for (const def of DEFAULT_PLUG_CATALOG) {
      if (!this.config.plugs[def.id]) {
        this.config.plugs[def.id] = {
          ...def,
          nightWindow: def.nightWindow ? { ...def.nightWindow } : null,
          checkChildLights: Array.isArray(def.checkChildLights) ? [...def.checkChildLights] : undefined
        };
      }
      // Hard invariant: Spina Frigo is always locked excluded
      if (def.lockedAlwaysOn) {
        this.config.plugs[def.id].lockedAlwaysOn = true;
        this.config.plugs[def.id].mode = 'excluded';
        this.config.plugs[def.id].autoOffNight = false;
        this.config.plugs[def.id].autoOffAway = false;
      }
      if (!this.training.plugs[def.id]) {
        this.training.plugs[def.id] = createEmptyPlugTraining();
      }
      if (!this._plugRuntime.has(def.id)) {
        this._plugRuntime.set(def.id, {
          cycleState: 'idle',
          cycleStartedAt: null,
          lowPowerSince: null,
          lastCycleEndedAt: null,
          standbySince: null,
          lastOffByEcoGuardAt: null,
          lastOffReason: null,
          lastObservedOn: null,
          lastPowerW: 0,
          snoozeUntil: 0,
          lastKnownState: null
        });
      }
    }
  }

  _publish(eventName, data) {
    try {
      if (this.eventBus && typeof this.eventBus.publish === 'function') {
        this.eventBus.publish(eventName, data, { source: 'EcoGuard' });
      } else if (this.eventBus && typeof this.eventBus.emit === 'function') {
        this.eventBus.emit(eventName, { event: eventName, source: 'EcoGuard', data });
      }
    } catch (_) {}
  }

  _recordEvent(evt, { persist = false } = {}) {
    const entry = {
      id: `eg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date(evt.timestamp || this._now()).toISOString(),
      domain: evt.domain || 'system', // 'plugs' | 'lights' | 'system'
      action: evt.action || 'info', // 'off' | 'on' | 'restore' | 'override' | 'dry_run'
      targetId: evt.targetId || null,
      targetName: evt.targetName || evt.targetId || '',
      reason: evt.reason || '',
      powerW: Number.isFinite(Number(evt.powerW)) ? +Number(evt.powerW).toFixed(2) : null,
      savedKwh: Number.isFinite(Number(evt.savedKwh)) ? +Number(evt.savedKwh).toFixed(4) : null,
      savedEur: Number.isFinite(Number(evt.savedEur)) ? +Number(evt.savedEur).toFixed(4) : null,
      source: evt.source || 'eco_guard',
      meta: evt.meta || null
    };
    this.events.unshift(entry);
    if (this.events.length > MAX_EVENTS) {
      this.events = this.events.slice(0, MAX_EVENTS);
    }
    this._eventsDirty = true;
    if (persist) {
      this._persistEvents().catch(() => {});
    }
    return entry;
  }

  async _persistConfig() {
    this._ensureAllPlugEntries();
    await this.db?.set?.(CONFIG_DB_KEY, this.config, false);
  }

  async _persistTraining({ force = false } = {}) {
    if (!force && !this._trainingDirty) return false;
    const serialized = JSON.stringify(this.training);
    const hash = sha1Hex(serialized);
    if (!force && this._lastTrainingHash === hash) {
      this._trainingDirty = false;
      return false;
    }
    await this.db?.set?.(TRAINING_DB_KEY, this.training, false);
    this._lastTrainingHash = hash;
    this._trainingDirty = false;
    this._lastFlushAt = this._now();
    return true;
  }

  async _persistEvents() {
    if (!this._eventsDirty) return false;
    await this.db?.set?.(EVENTS_DB_KEY, this.events.slice(0, MAX_EVENTS), false);
    this._eventsDirty = false;
    return true;
  }

  async flushIfDirty({ force = false } = {}) {
    let wrote = false;
    try {
      if (this._trainingDirty || force) {
        const res = await this._persistTraining({ force });
        if (res) wrote = true;
      }
      if (this._eventsDirty) {
        const res = await this._persistEvents();
        if (res) wrote = true;
      }
    } catch (_) {}
    return wrote;
  }

  async init(deps = {}) {
    if (deps.db) this.db = deps.db;
    if (deps.eventBus) this.eventBus = deps.eventBus;
    if (deps.merossEnergy) this.merossEnergy = deps.merossEnergy;
    if (deps.shellyEnergy) this.shellyEnergy = deps.shellyEnergy;
    if (deps.hueLocal) this.hueLocal = deps.hueLocal;
    if (deps.nessinoBridge) this.nessinoBridge = deps.nessinoBridge;
    if (deps.twinklyLocal) this.twinklyLocal = deps.twinklyLocal;
    if (deps.iliadboxClient) this.iliadboxClient = deps.iliadboxClient;
    if (deps.securitySystem) this.securitySystem = deps.securitySystem;
    if (deps.loadShedding) this.loadShedding = deps.loadShedding;
    if (deps.notifier) this.notifier = deps.notifier;
    if (deps.electricityHistory) this.electricityHistory = deps.electricityHistory;
    if (deps.moduleRegistry) this.moduleRegistry = deps.moduleRegistry;
    if (deps.climateOptimizer) this.climateOptimizer = deps.climateOptimizer;
    if (deps.hueSyncBox) this.hueSyncBox = deps.hueSyncBox;
    if (typeof deps.weatherFetchFn === 'function') this._weatherFetchFn = deps.weatherFetchFn;
    if (typeof deps.nowFn === 'function') this.nowFn = deps.nowFn;

    try {
      const savedCfg = await this.db?.get?.(CONFIG_DB_KEY);
      if (savedCfg && typeof savedCfg === 'object') {
        this._mergeConfig(savedCfg);
      }
    } catch (_) {}

    try {
      const savedTraining = await this.db?.get?.(TRAINING_DB_KEY);
      if (savedTraining && typeof savedTraining === 'object') {
        this.training = {
          ...createEmptyTraining(),
          ...savedTraining,
          plugs: {
            ...createEmptyTraining().plugs,
            ...(savedTraining.plugs || {})
          },
          lightEnergy: {
            ...createEmptyTraining().lightEnergy,
            ...(savedTraining.lightEnergy || {})
          }
        };
        this._lastTrainingHash = sha1Hex(JSON.stringify(this.training));
      }
    } catch (_) {}

    try {
      const savedEvents = await this.db?.get?.(EVENTS_DB_KEY);
      if (Array.isArray(savedEvents)) {
        this.events = savedEvents.slice(0, MAX_EVENTS);
      }
    } catch (_) {}

    this._ensureAllPlugEntries();
    if (!this.training.startedAt) {
      this.training.startedAt = new Date(this._now()).toISOString();
    }

    // Warm-start ONCE from electricity_hourly_stats
    if (!this.training.warmStartCompleted && (this.training.observedMinutes || 0) < 24 * 60) {
      await this._runWarmStartOnce();
    }

    this.recomputeTraining();
    this._bindEvents();

    const occ = this.getEffectiveOccupancy(this._now());
    this._lastOccupied = occ.occupied;
    this._lastAwaySince = occ.occupied ? null : this._now();

    if (!this._paused) {
      this._startTimers();
    }
    this._initialized = true;
    return this.getStatus();
  }

  _bindEvents() {
    if (this._eventHandlersBound || !this.eventBus) return;
    if (typeof this.eventBus.on === 'function') {
      this.eventBus.on('presence:changed', this._onPresenceEvent);
      this.eventBus.on('presence:trusted_guest_wifi_changed', this._onPresenceEvent);
      this._eventHandlersBound = true;
    }
  }

  _unbindEvents() {
    if (!this._eventHandlersBound || !this.eventBus) return;
    if (typeof this.eventBus.off === 'function') {
      this.eventBus.off('presence:changed', this._onPresenceEvent);
      this.eventBus.off('presence:trusted_guest_wifi_changed', this._onPresenceEvent);
    }
    this._eventHandlersBound = false;
  }

  _startTimers() {
    this._stopTimers();
    if (this._paused) return;

    this._evalTimer = setInterval(() => {
      this.evaluateTick({ nowMs: this._now(), dryRun: false }).catch(() => {});
    }, EVAL_INTERVAL_MS);
    if (typeof this._evalTimer.unref === 'function') this._evalTimer.unref();

    this._flushTimer = setInterval(() => {
      this.flushIfDirty().catch(() => {});
    }, FLUSH_INTERVAL_MS);
    if (typeof this._flushTimer.unref === 'function') this._flushTimer.unref();
  }

  _stopTimers() {
    if (this._evalTimer) {
      clearInterval(this._evalTimer);
      this._evalTimer = null;
    }
    if (this._flushTimer) {
      clearInterval(this._flushTimer);
      this._flushTimer = null;
    }
  }

  pause() {
    this._paused = true;
    this._stopTimers();
    return { paused: true };
  }

  resume() {
    this._paused = false;
    this._bindEvents();
    this._startTimers();
    return { paused: false };
  }

  stop() {
    this._paused = true;
    this._stopTimers();
    this._unbindEvents();
    return { stopped: true };
  }

  setModuleActive(enabled) {
    if (enabled) {
      return this.resume();
    }
    return this.pause();
  }

  _mergeConfig(patch = {}) {
    if (typeof patch.enabled === 'boolean') this.config.enabled = patch.enabled;
    if ([7, 14, 30].includes(Number(patch.trainingDays))) {
      this.config.trainingDays = Number(patch.trainingDays);
    }
    if (Number.isFinite(Number(patch.minRoiStandbyW)) && Number(patch.minRoiStandbyW) >= 0) {
      this.config.minRoiStandbyW = +Number(patch.minRoiStandbyW).toFixed(2);
    }
    if (Number.isFinite(Number(patch.awayPlugDelayMinutes)) && Number(patch.awayPlugDelayMinutes) >= 1) {
      this.config.awayPlugDelayMinutes = Math.round(Number(patch.awayPlugDelayMinutes));
    }
    if (typeof patch.notifyTelegram === 'boolean') this.config.notifyTelegram = patch.notifyTelegram;
    if (typeof patch.notifyApp === 'boolean') this.config.notifyApp = patch.notifyApp;

    if (patch.plugs && typeof patch.plugs === 'object') {
      for (const [plugId, plugPatch] of Object.entries(patch.plugs)) {
        if (!plugPatch || typeof plugPatch !== 'object') continue;
        const target = this.config.plugs[plugId];
        if (!target) continue;
        // Hard lock on Spina Frigo: refuse any mode or cutoff changes
        if (target.lockedAlwaysOn || plugId === 'Spina Frigo') {
          target.lockedAlwaysOn = true;
          target.mode = 'excluded';
          target.autoOffNight = false;
          target.autoOffAway = false;
          continue;
        }
        if (isValidMode(plugPatch.mode)) target.mode = plugPatch.mode;
        if (typeof plugPatch.autoOffNight === 'boolean') target.autoOffNight = plugPatch.autoOffNight;
        if (typeof plugPatch.autoOffAway === 'boolean') target.autoOffAway = plugPatch.autoOffAway;
        if (typeof plugPatch.autoOnMorning === 'boolean') target.autoOnMorning = plugPatch.autoOnMorning;
        if (typeof plugPatch.autoOnOnHome === 'boolean') target.autoOnOnHome = plugPatch.autoOnOnHome;
        if (typeof plugPatch.cycleGuard === 'boolean') target.cycleGuard = plugPatch.cycleGuard;
        if (typeof plugPatch.forceOverride === 'boolean') target.forceOverride = plugPatch.forceOverride;
        if (Number.isFinite(Number(plugPatch.standbyMaxW)) && Number(plugPatch.standbyMaxW) >= 0) {
          target.standbyMaxW = Number(plugPatch.standbyMaxW);
        }
        if (Number.isFinite(Number(plugPatch.cycleStartW)) && Number(plugPatch.cycleStartW) > 0) {
          target.cycleStartW = Number(plugPatch.cycleStartW);
        }
        if (Number.isFinite(Number(plugPatch.cycleIdleW)) && Number(plugPatch.cycleIdleW) >= 0) {
          target.cycleIdleW = Number(plugPatch.cycleIdleW);
        }
        if (Number.isFinite(Number(plugPatch.cycleEndGraceMinutes)) && Number(plugPatch.cycleEndGraceMinutes) >= 1) {
          target.cycleEndGraceMinutes = Math.round(Number(plugPatch.cycleEndGraceMinutes));
        }
        if (Number.isFinite(Number(plugPatch.safeCooldownMinutes)) && Number(plugPatch.safeCooldownMinutes) >= 1) {
          target.safeCooldownMinutes = Math.round(Number(plugPatch.safeCooldownMinutes));
        }
        if (Number.isFinite(Number(plugPatch.autoOffStandbyMinutes)) && Number(plugPatch.autoOffStandbyMinutes) >= 1) {
          target.autoOffStandbyMinutes = Math.round(Number(plugPatch.autoOffStandbyMinutes));
        }
        if (plugPatch.nightWindow && typeof plugPatch.nightWindow === 'object') {
          target.nightWindow = {
            start: plugPatch.nightWindow.start || target.nightWindow?.start || DEFAULT_NIGHT_WINDOW.start,
            end: plugPatch.nightWindow.end || target.nightWindow?.end || DEFAULT_NIGHT_WINDOW.end
          };
        }
      }
    }

    if (patch.lights && typeof patch.lights === 'object') {
      const l = patch.lights;
      if (['active', 'dry_run', 'paused'].includes(l.mode)) this.config.lights.mode = l.mode;
      if (typeof l.awayEnabled === 'boolean') this.config.lights.awayEnabled = l.awayEnabled;
      if (Number.isFinite(Number(l.awayDelayMinutes)) && Number(l.awayDelayMinutes) >= 1) {
        this.config.lights.awayDelayMinutes = Math.round(Number(l.awayDelayMinutes));
      }
      if (typeof l.daytimeEnabled === 'boolean') this.config.lights.daytimeEnabled = l.daytimeEnabled;
      if (l.daytimeWindow && typeof l.daytimeWindow === 'object') {
        this.config.lights.daytimeWindow = {
          start: l.daytimeWindow.start || this.config.lights.daytimeWindow.start,
          end: l.daytimeWindow.end || this.config.lights.daytimeWindow.end
        };
      }
      if (typeof l.useLuxFilter === 'boolean') this.config.lights.useLuxFilter = l.useLuxFilter;
      if (typeof l.useSolarWeatherFilter === 'boolean') this.config.lights.useSolarWeatherFilter = l.useSolarWeatherFilter;
      if (Number.isFinite(Number(l.solarMarginMinutes))) {
        this.config.lights.solarMarginMinutes = Math.max(0, Math.min(180, Math.round(Number(l.solarMarginMinutes))));
      }
      if (Number.isFinite(Number(l.maxDaytimeCloudCover))) {
        this.config.lights.maxDaytimeCloudCover = Math.max(0, Math.min(100, Math.round(Number(l.maxDaytimeCloudCover))));
      }
      if (Number.isFinite(Number(l.saloneTvActiveThresholdW)) && Number(l.saloneTvActiveThresholdW) >= 5) {
        this.config.lights.saloneTvActiveThresholdW = Number(l.saloneTvActiveThresholdW);
      }
      if (Array.isArray(l.daytimeEnabledRooms)) {
        this.config.lights.daytimeEnabledRooms = l.daytimeEnabledRooms.map((x) => String(x || '').trim()).filter(Boolean);
      }
      if (Array.isArray(l.nightEnabledRooms)) {
        this.config.lights.nightEnabledRooms = l.nightEnabledRooms.map((x) => String(x || '').trim()).filter(Boolean);
      }
      if (Number.isFinite(Number(l.minDaytimeLux)) && Number(l.minDaytimeLux) >= 0) {
        this.config.lights.minDaytimeLux = Number(l.minDaytimeLux);
      }
      if (l.daytimeThresholdsMinutes && typeof l.daytimeThresholdsMinutes === 'object') {
        for (const [room, mins] of Object.entries(l.daytimeThresholdsMinutes)) {
          if (Number.isFinite(Number(mins)) && Number(mins) >= 1) {
            this.config.lights.daytimeThresholdsMinutes[room] = Math.round(Number(mins));
          }
        }
      }
      if (typeof l.nightEnabled === 'boolean') this.config.lights.nightEnabled = l.nightEnabled;
      if (l.nightWindow && typeof l.nightWindow === 'object') {
        this.config.lights.nightWindow = {
          start: l.nightWindow.start || this.config.lights.nightWindow.start,
          end: l.nightWindow.end || this.config.lights.nightWindow.end
        };
      }
      if (Number.isFinite(Number(l.nightMaxMinutes)) && Number(l.nightMaxMinutes) >= 1) {
        this.config.lights.nightMaxMinutes = Math.round(Number(l.nightMaxMinutes));
      }
      if (Array.isArray(l.protectedLights)) {
        this.config.lights.protectedLights = l.protectedLights.map((x) => String(x)).filter(Boolean);
      }
      if (l.wattOverrides && typeof l.wattOverrides === 'object') {
        this.config.lights.wattOverrides = { ...this.config.lights.wattOverrides, ...l.wattOverrides };
      }
    }

    this._ensureAllPlugEntries();
  }

  async updateConfig(patch = {}) {
    this._mergeConfig(patch);
    this.recomputeTraining();
    await this._persistConfig().catch(() => {});
    this._publish('eco_guard:state_changed', this.getStatus());
    return this.getStatus();
  }

  getEffectiveOccupancy(nowMs = this._now()) {
    let presence = null;
    try {
      presence = this.iliadboxClient?.getPresenceState?.() || this.iliadboxClient?.presence || null;
    } catch (_) {}

    const anyHome = Boolean(presence?.anyHome);
    const anyTrustedGuestHome = Boolean(presence?.anyTrustedGuestHome);
    const activeTrustedGuestNames = Array.isArray(presence?.activeTrustedGuestNames)
      ? presence.activeTrustedGuestNames
      : [];

    let manualTrustedGuest = false;
    try {
      manualTrustedGuest = Boolean(this.securitySystem?.isTrustedGuestActive?.());
    } catch (_) {}

    const ms = this.hueLocal?.motionSensor || null;
    let recentCorridorMotion = false;
    let lastMotionAtMs = null;
    if (ms) {
      if (ms.motion === true) {
        recentCorridorMotion = true;
        lastMotionAtMs = nowMs;
      } else if (ms.motionChanged) {
        const parsed = typeof ms.motionChanged === 'number' ? ms.motionChanged : Date.parse(ms.motionChanged);
        if (Number.isFinite(parsed)) {
          lastMotionAtMs = parsed;
          recentCorridorMotion = (nowMs - parsed) <= CORRIDOR_MOTION_WINDOW_MS;
        }
      }
    }

    const occupied = Boolean(anyHome || anyTrustedGuestHome || manualTrustedGuest || recentCorridorMotion);
    return {
      occupied,
      anyHome,
      anyTrustedGuestHome,
      activeTrustedGuestNames,
      manualTrustedGuest,
      recentCorridorMotion,
      lastMotionAt: lastMotionAtMs ? new Date(lastMotionAtMs).toISOString() : null,
      awaySince: this._lastAwaySince ? new Date(this._lastAwaySince).toISOString() : null
    };
  }

  _isLoadSheddingNominal() {
    if (!this.loadShedding) return true;
    try {
      const status = typeof this.loadShedding.getStatus === 'function' ? this.loadShedding.getStatus() : null;
      const candidateState =
        status?.state ||
        status?.level ||
        status?.lastEvaluation?.state ||
        status?.lastEvaluation?.level ||
        this.loadShedding.lastEvaluation?.state ||
        this.loadShedding.lastEvaluation?.level ||
        null;
      if (!candidateState) return true;
      const normalized = String(candidateState).toLowerCase();
      return !['warning', 'moderate', 'critical', 'emergency', 'overload', 'shedding'].includes(normalized);
    } catch (_) {
      return true;
    }
  }

  async _handlePresenceTransition() {
    if (this._paused || !this.config.enabled) return;
    const nowMs = this._now();
    const occ = this.getEffectiveOccupancy(nowMs);
    const prev = this._lastOccupied;
    this._lastOccupied = occ.occupied;

    if (prev === true && occ.occupied === false) {
      this._lastAwaySince = nowMs;
      return;
    }

    if (prev === false && occ.occupied === true) {
      this._lastAwaySince = null;
      await this._handleOccupancyReturn(nowMs, occ);
    }
  }

  async _handleOccupancyReturn(nowMs, occ, { dryRun = false } = {}) {
    if (!this._isLoadSheddingNominal()) {
      this._recordEvent({
        domain: 'plugs',
        action: 'veto_load_shedding',
        reason: 'Auto-ON bloccato: Load Shedding non nominale',
        meta: { occupied: occ.occupied }
      });
      return [];
    }

    const restored = [];
    for (const plugCfg of Object.values(this.config.plugs)) {
      if (plugCfg.lockedAlwaysOn || plugCfg.mode !== 'active' || !plugCfg.autoOnOnHome) continue;
      const live = this._readPlugLiveState(plugCfg);
      if (live && live.isOn === true) continue;
      const rt = this._plugRuntime.get(plugCfg.id);
      if (rt && rt.snoozeUntil > nowMs) continue;

      if (dryRun) {
        restored.push(plugCfg.id);
        continue;
      }

      const ok = await this._setPlugPower(plugCfg, true);
      if (ok) {
        restored.push(plugCfg.id);
        const reason = occ.anyTrustedGuestHome && !occ.anyHome
          ? 'Ingresso Ospite Fidato'
          : 'Rientro a casa';
        this._recordEvent({
          domain: 'plugs',
          action: 'on',
          targetId: plugCfg.id,
          targetName: plugCfg.name,
          reason
        }, { persist: true });
        this._publish('eco_guard:action', { domain: 'plugs', action: 'on', targetId: plugCfg.id, reason });
      }
    }
    return restored;
  }

  _readPlugLiveState(plugCfg) {
    if (plugCfg.source === 'shelly') {
      try {
        const st = this.shellyEnergy?.getStatus?.();
        const devs = Array.isArray(st?.devices) ? st.devices : (Array.isArray(st) ? st : []);
        const match = devs.find((d) =>
          d.id === plugCfg.shellyId ||
          normalizeNameKey(d.name) === normalizeNameKey(plugCfg.name)
        );
        if (match) {
          return {
            found: true,
            isOn: match.isOn !== undefined ? Boolean(match.isOn) : Boolean(match.relayOn),
            powerW: Number(match.powerW ?? match.apower ?? 0) || 0
          };
        }
      } catch (_) {}
      return { found: false, isOn: false, powerW: 0 };
    }

    // Meross lookup (defensive across different mock/service shapes + aliases)
    try {
      const m = this.merossEnergy;
      if (!m) return { found: false, isOn: false, powerW: 0 };
      const targetKey = normalizeNameKey(plugCfg.name);
      const aliasKeys = PLUG_NAME_ALIASES[targetKey] || [targetKey];
      const matchesName = (candidate) => aliasKeys.includes(normalizeNameKey(candidate));

      if (m.metricsByName) {
        const entries = m.metricsByName instanceof Map
          ? Array.from(m.metricsByName.entries())
          : (typeof m.metricsByName === 'object' ? Object.entries(m.metricsByName) : []);
        for (const [k, v] of entries) {
          if (v && (matchesName(k) || matchesName(v.name) || matchesName(v.displayName))) {
            return {
              found: true,
              isOn: v.isOn !== undefined ? Boolean(v.isOn) : Boolean(v.relayOn ?? v.on),
              powerW: Number(v.powerW ?? v.power ?? 0) || 0
            };
          }
        }
      }
      if (Array.isArray(m.plugs)) {
        const found = m.plugs.find((p) => matchesName(p.name) || matchesName(p.displayName));
        if (found) {
          return {
            found: true,
            isOn: found.isOn !== undefined ? Boolean(found.isOn) : Boolean(found.relayOn),
            powerW: Number(found.powerW ?? found.power ?? 0) || 0
          };
        }
      }
      if (typeof m.getPlugState === 'function') {
        for (const ak of aliasKeys) {
          const found = m.getPlugState(ak);
          if (found) {
            return {
              found: true,
              isOn: found.isOn !== undefined ? Boolean(found.isOn) : Boolean(found.relayOn),
              powerW: Number(found.powerW ?? found.power ?? 0) || 0
            };
          }
        }
      }
      if (m.liveTelemetry && typeof m.liveTelemetry === 'object') {
        for (const [k, v] of Object.entries(m.liveTelemetry)) {
          if (matchesName(k) || matchesName(v?.name)) {
            return {
              found: true,
              isOn: v.isOn !== undefined ? Boolean(v.isOn) : Boolean(v.relayOn),
              powerW: Number(v.powerW ?? v.power ?? 0) || 0
            };
          }
        }
      }
      if (typeof m.getStatus === 'function') {
        const st = m.getStatus();
        const plugs = Array.isArray(st?.plugs) ? st.plugs : [];
        const found = plugs.find((p) => matchesName(p.name) || matchesName(p.displayName));
        if (found) {
          return {
            found: true,
            isOn: found.isOn !== undefined ? Boolean(found.isOn) : Boolean(found.relayOn),
            powerW: Number(found.powerW ?? found.power ?? 0) || 0
          };
        }
      }
    } catch (_) {}
    return { found: false, isOn: false, powerW: 0 };
  }

  async _setPlugPower(plugCfg, targetOn) {
    if (plugCfg.lockedAlwaysOn && targetOn === false) return false;
    try {
      if (plugCfg.source === 'shelly') {
        if (typeof this.shellyEnergy?.setSwitch === 'function') {
          await this.shellyEnergy.setSwitch(plugCfg.shellyId, Boolean(targetOn));
          return true;
        }
        if (typeof this.shellyEnergy?.toggleDevice === 'function') {
          await this.shellyEnergy.toggleDevice(plugCfg.shellyId, Boolean(targetOn));
          return true;
        }
        return false;
      }
      if (typeof this.merossEnergy?.togglePlugByName === 'function') {
        await this.merossEnergy.togglePlugByName(plugCfg.name, Boolean(targetOn));
        return true;
      }
      if (typeof this.merossEnergy?.setPlugState === 'function') {
        await this.merossEnergy.setPlugState(plugCfg.name, Boolean(targetOn));
        return true;
      }
    } catch (_) {
      return false;
    }
    return false;
  }

  _collectLights(nowMs = this._now()) {
    const out = [];
    const maxDefs = this.config.lights.maxWDefaults || {};
    const overrides = this.config.lights.wattOverrides || {};

    // 1. Hue lights
    try {
      const hue = this.hueLocal;
      if (hue) {
        // Build hueId -> roomName map from groupsByName (preferring type === 'Room')
        const roomByHueId = new Map();
        const rawGroups = hue.groupsByName;
        const groupEntries = rawGroups instanceof Map
          ? Array.from(rawGroups.entries())
          : (rawGroups && typeof rawGroups === 'object' ? Object.entries(rawGroups) : []);
        // Pass 1: non-Room groups (fallback)
        for (const [gKey, g] of groupEntries) {
          if (!g || g.type === 'Room' || !Array.isArray(g.lights)) continue;
          const rName = g.name || gKey;
          for (const lid of g.lights) {
            if (!roomByHueId.has(String(lid))) roomByHueId.set(String(lid), rName);
          }
        }
        // Pass 2: type === 'Room' groups (authoritative)
        for (const [gKey, g] of groupEntries) {
          if (!g || g.type !== 'Room' || !Array.isArray(g.lights)) continue;
          const rName = g.name || gKey;
          for (const lid of g.lights) {
            roomByHueId.set(String(lid), rName);
          }
        }

        const list = [];
        if (hue.lightsById && hue.lightsById instanceof Map && hue.lightsById.size > 0) {
          for (const [id, l] of hue.lightsById.entries()) list.push({ id: String(id), ...l });
        } else if (hue.lightsById && typeof hue.lightsById === 'object' && !(hue.lightsById instanceof Map)) {
          for (const [id, l] of Object.entries(hue.lightsById)) list.push({ id: String(id), ...l });
        } else if (hue.lightsByName && hue.lightsByName instanceof Map && hue.lightsByName.size > 0) {
          for (const [name, l] of hue.lightsByName.entries()) list.push({ id: String(l.id || name), name, ...l });
        } else if (Array.isArray(hue.lights)) {
          for (const l of hue.lights) list.push(l);
        }

        const seen = new Set();
        for (const l of list) {
          const lid = String(l.id || l.name || '').trim();
          if (!lid || seen.has(lid)) continue;
          seen.add(lid);
          const name = l.name || l.metadata?.name || lid;
          const room = l.roomName || l.room || roomByHueId.get(lid) || 'Casa';
          const isOn = Boolean(l.on?.on ?? l.state?.on ?? l.isOn ?? l.on);
          const briPct = Number(l.dimming?.brightness ?? l.brightness ?? (l.state?.bri != null ? (l.state.bri / 254) * 100 : 100));
          const maxW = Number(overrides[lid] ?? overrides[name] ?? maxDefs.hue ?? 9);
          out.push({
            targetId: `hue:${lid}`,
            rawId: lid,
            source: 'hue',
            name,
            room,
            isOn,
            briPct: Number.isFinite(briPct) ? briPct : 100,
            estimatedW: estimateLightPowerW(isOn, briPct, maxW),
            estimated: true
          });
        }
      }
    } catch (_) {}

    // 2. Nessino (4x IKEA Matter)
    try {
      const nState = this.nessinoBridge?.getState?.();
      if (nState) {
        if (Array.isArray(nState.bulbs) && nState.bulbs.length > 0) {
          for (const b of nState.bulbs) {
            const bid = String(b.id || b.name);
            const isOn = Boolean(b.isOn ?? b.on);
            const briPct = Number(b.brightness ?? 100);
            const maxW = Number(overrides[bid] ?? overrides[b.name] ?? maxDefs.nessinoBulb ?? 4.5);
            out.push({
              targetId: `nessino:${bid}`,
              rawId: bid,
              source: 'nessino_bulb',
              name: b.name || bid,
              room: b.room || 'Camera da letto',
              isOn,
              briPct,
              estimatedW: estimateLightPowerW(isOn, briPct, maxW),
              estimated: true
            });
          }
        } else if (nState.master || nState.isOn !== undefined) {
          const isOn = Boolean(nState.master?.isOn ?? nState.isOn);
          const briPct = Number(nState.master?.brightness ?? nState.brightness ?? 100);
          const maxW = Number(overrides['nessino-master'] ?? maxDefs.nessinoMaster ?? 18);
          out.push({
            targetId: 'nessino:master',
            rawId: 'nessino-master',
            source: 'nessino_master',
            name: 'Lampada Nessino',
            room: 'Camera da letto',
            isOn,
            briPct,
            estimatedW: estimateLightPowerW(isOn, briPct, maxW),
            estimated: true
          });
        }
      }
    } catch (_) {}

    // 3. Twinkly
    try {
      const tw = this.twinklyLocal?.getStatus?.();
      if (tw && tw.configured !== false) {
        const isOn = Boolean(tw.isOn);
        const briPct = Number(tw.brightness ?? 100);
        const maxW = Number(overrides['twinkly'] ?? maxDefs.twinkly ?? 18);
        out.push({
          targetId: 'twinkly:tree',
          rawId: 'twinkly',
          source: 'twinkly',
          name: tw.deviceName || 'Albero di Natale',
          room: 'Salone',
          isOn,
          briPct,
          estimatedW: estimateLightPowerW(isOn, briPct, maxW),
          estimated: true
        });
      }
    } catch (_) {}

    // Ensure runtime tracking exists
    for (const light of out) {
      if (!this._lightRuntime.has(light.targetId)) {
        this._lightRuntime.set(light.targetId, {
          onSince: light.isOn ? nowMs : null,
          lastObservedOn: light.isOn,
          lastOffByEcoGuardAt: null,
          snoozeUntil: 0
        });
      }
    }
    return out;
  }

  async _turnOffLight(light) {
    try {
      if (light.source === 'hue') {
        if (typeof this.hueLocal?.setLightState === 'function') {
          await this.hueLocal.setLightState(light.rawId, { on: false });
          return true;
        }
        if (typeof this.hueLocal?.toggleLightByName === 'function') {
          await this.hueLocal.toggleLightByName(light.name, false);
          return true;
        }
        if (typeof this.hueLocal?.toggleLight === 'function') {
          await this.hueLocal.toggleLight(light.rawId, false);
          return true;
        }
      } else if (light.source === 'nessino_bulb') {
        if (typeof this.nessinoBridge?.toggleBulb === 'function') {
          await this.nessinoBridge.toggleBulb(light.rawId, false);
          return true;
        }
      } else if (light.source === 'nessino_master') {
        if (typeof this.nessinoBridge?.setMasterPower === 'function') {
          await this.nessinoBridge.setMasterPower(false);
          return true;
        }
      } else if (light.source === 'twinkly') {
        if (typeof this.twinklyLocal?.setPower === 'function') {
          await this.twinklyLocal.setPower(false);
          return true;
        }
      }
    } catch (_) {
      return false;
    }
    return false;
  }

  async _turnOnLight(light) {
    try {
      if (light.source === 'hue') {
        if (typeof this.hueLocal?.setLightState === 'function') {
          await this.hueLocal.setLightState(light.rawId, { on: true });
          return true;
        }
        if (typeof this.hueLocal?.toggleLightByName === 'function') {
          await this.hueLocal.toggleLightByName(light.name, true);
          return true;
        }
        if (typeof this.hueLocal?.toggleLight === 'function') {
          await this.hueLocal.toggleLight(light.rawId, true);
          return true;
        }
      } else if (light.source === 'nessino_bulb') {
        if (typeof this.nessinoBridge?.toggleBulb === 'function') {
          await this.nessinoBridge.toggleBulb(light.rawId, true);
          return true;
        }
      } else if (light.source === 'nessino_master') {
        if (typeof this.nessinoBridge?.setMasterPower === 'function') {
          await this.nessinoBridge.setMasterPower(true);
          return true;
        }
      } else if (light.source === 'twinkly') {
        if (typeof this.twinklyLocal?.setPower === 'function') {
          await this.twinklyLocal.setPower(true);
          return true;
        }
      }
    } catch (_) {
      return false;
    }
    return false;
  }

  _triggerBackgroundWeatherFetch() {
    if (this._weatherFetchInFlight) return;
    this._weatherFetchInFlight = true;
    const lat = Number(process.env.HOME_LAT || 45.4642);
    const lon = Number(process.env.HOME_LON || 9.1900);
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=cloud_cover,weather_code&daily=sunrise,sunset&forecast_days=1&timezone=Europe%2FRome`;

    const run = async () => {
      try {
        let data = null;
        if (this._weatherFetchFn) {
          data = await this._weatherFetchFn(url);
        } else if (typeof fetch === 'function') {
          const controller = typeof AbortController === 'function' ? new AbortController() : null;
          const timer = controller ? setTimeout(() => controller.abort(), WEATHER_FETCH_TIMEOUT_MS) : null;
          if (timer && typeof timer.unref === 'function') timer.unref();
          try {
            const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
            if (res && res.ok) data = await res.json();
          } finally {
            if (timer) clearTimeout(timer);
          }
        }
        if (data && typeof data === 'object') {
          const cloudCover = data.current?.cloud_cover ?? data.cloudCover ?? null;
          const weatherCode = data.current?.weather_code ?? data.weatherCode ?? null;
          const sunrise = (Array.isArray(data.daily?.sunrise) ? data.daily.sunrise[0] : data.sunrise) || null;
          const sunset = (Array.isArray(data.daily?.sunset) ? data.daily.sunset[0] : data.sunset) || null;
          this._cachedWeather = {
            cloudCover: cloudCover !== null && Number.isFinite(Number(cloudCover)) ? Number(cloudCover) : null,
            weatherCode: weatherCode !== null && Number.isFinite(Number(weatherCode)) ? Number(weatherCode) : null,
            sunrise: extractHhMm(sunrise),
            sunset: extractHhMm(sunset),
            updatedAt: this._now()
          };
          this._cachedWeatherAt = this._now();
        }
      } catch (_) {
        // Non-blocking fallback: keep previous cache or default window
      } finally {
        this._weatherFetchInFlight = false;
      }
    };
    run().catch(() => {});
  }

  getDaylightContext(nowMs = this._now()) {
    const lightsCfg = this.config.lights;
    const parts = this._getRomeParts(nowMs);
    const currentMinutes = parts.hour * 60 + parts.minute;
    const marginMin = Math.max(0, Math.min(180, Number(lightsCfg.solarMarginMinutes ?? 45)));
    const maxCloud = Math.max(0, Math.min(100, Number(lightsCfg.maxDaytimeCloudCover ?? 70)));

    let weather = null;
    let source = 'fallback_window';

    const coSummary = this.climateOptimizer?.metrics?.weatherSummary || null;
    if (coSummary && typeof coSummary === 'object') {
      const updatedAt = coSummary.updatedAt != null ? Number(coSummary.updatedAt) : null;
      const isFresh = updatedAt === null
        ? (coSummary.sunrise != null || coSummary.sunset != null || coSummary.cloudCover != null || coSummary.weatherCode != null)
        : (Number.isFinite(updatedAt) && (nowMs - updatedAt) < CLIMATE_WEATHER_MAX_AGE_MS);
      if (isFresh) {
        weather = coSummary;
        source = 'climate_optimizer';
      }
    }

    if (!weather && this._cachedWeather && (nowMs - this._cachedWeatherAt) < WEATHER_CACHE_TTL_MS) {
      weather = this._cachedWeather;
      source = 'eco_guard_cache';
    }

    if (!weather) {
      this._triggerBackgroundWeatherFetch();
    }

    const sunrise = extractHhMm(weather?.sunrise);
    const sunset = extractHhMm(weather?.sunset);
    let effectiveStart = lightsCfg.daytimeWindow?.start || '09:00';
    let effectiveEnd = lightsCfg.daytimeWindow?.end || '17:30';
    let inSolarWindow = isMinutesInWindow(currentMinutes, effectiveStart, effectiveEnd);

    if (sunrise && sunset) {
      const srMin = parseTimeToMinutes(sunrise, 8 * 60);
      const ssMin = parseTimeToMinutes(sunset, 18 * 60);
      const effStartMin = Math.min(ssMin, srMin + marginMin);
      const effEndMin = Math.max(effStartMin, ssMin - marginMin);
      effectiveStart = formatMinutesToHhMm(effStartMin);
      effectiveEnd = formatMinutesToHhMm(effEndMin);
      inSolarWindow = effEndMin > effStartMin && currentMinutes >= effStartMin && currentMinutes < effEndMin;
    }

    const rawCloud = weather?.cloudCover;
    const cloudCover = rawCloud !== null && rawCloud !== undefined && Number.isFinite(Number(rawCloud))
      ? Number(rawCloud)
      : null;
    const rawCode = weather?.weatherCode;
    const weatherCode = rawCode !== null && rawCode !== undefined && Number.isFinite(Number(rawCode))
      ? Number(rawCode)
      : null;

    const weatherBright = !(
      (cloudCover !== null && cloudCover >= maxCloud) ||
      (weatherCode !== null && weatherCode >= 51)
    );

    const luxRaw = this.hueLocal?.motionSensor?.lux;
    const luxOk = !lightsCfg.useLuxFilter || luxRaw === null || luxRaw === undefined || Number(luxRaw) >= Number(lightsCfg.minDaytimeLux ?? 15);

    const useSolar = lightsCfg.useSolarWeatherFilter !== false;
    let daylightAllowed = false;
    let reason = 'ok';

    if (useSolar) {
      if (!inSolarWindow) {
        reason = 'outside_solar_window';
      } else if (!weatherBright) {
        reason = 'cloudy_or_rain';
      } else if (!luxOk) {
        reason = 'low_lux';
      } else {
        daylightAllowed = true;
        reason = 'ok';
      }
    } else {
      const inFallback = isMinutesInWindow(currentMinutes, lightsCfg.daytimeWindow?.start || '09:00', lightsCfg.daytimeWindow?.end || '17:30');
      if (!inFallback) {
        reason = 'outside_solar_window';
      } else if (!luxOk) {
        reason = 'low_lux';
      } else {
        daylightAllowed = true;
        reason = 'ok';
      }
    }

    return {
      sunrise,
      sunset,
      effectiveStart,
      effectiveEnd,
      cloudCover,
      weatherCode,
      sunny: weatherBright,
      weatherBright,
      inSolarWindow,
      luxOk,
      daylightAllowed,
      reason,
      source
    };
  }

  getSaloneMediaGuard() {
    let cinemaActive = false;
    try {
      cinemaActive = Boolean(this.hueSyncBox?.state?.syncActive || this.hueSyncBox?.getStatus?.()?.syncActive);
    } catch (_) {}
    const tvPlugCfg = this.config.plugs['Presa televisione'];
    const tvPlugLive = tvPlugCfg ? this._readPlugLiveState(tvPlugCfg) : null;
    const tvPowerW = Number(tvPlugLive?.powerW || 0);
    const thresholdW = Number(this.config.lights.saloneTvActiveThresholdW ?? 30);
    const tvActive = Boolean(tvPlugLive?.isOn && tvPowerW > thresholdW);
    return {
      cinemaActive,
      tvActive,
      tvPowerW: +tvPowerW.toFixed(1),
      thresholdW,
      active: cinemaActive || tvActive
    };
  }

  _isLightInSaloneOrTv(light) {
    const roomKey = normalizeNameKey(light?.room);
    const nameKey = normalizeNameKey(light?.name);
    return roomKey === 'salone' || nameKey === 'tv 1' || nameKey === 'tv 2';
  }

  _isRoomInList(roomName, list) {
    if (!Array.isArray(list) || list.length === 0) return false;
    const key = normalizeNameKey(roomName);
    return list.some((r) => normalizeNameKey(r) === key);
  }

  _isLightProtected(light) {
    const prot = this.config.lights.protectedLights || [];
    if (prot.length === 0) return false;
    const idKey = normalizeNameKey(light.targetId);
    const rawKey = normalizeNameKey(light.rawId);
    const nameKey = normalizeNameKey(light.name);
    return prot.some((p) => {
      const pk = normalizeNameKey(p);
      return pk === idKey || pk === rawKey || pk === nameKey;
    });
  }

  _areAnyChildLightsOn(plugCfg, lights) {
    if (Array.isArray(plugCfg.checkChildLights) && plugCfg.checkChildLights.length > 0) {
      const targets = plugCfg.checkChildLights.map(normalizeNameKey);
      const matchOn = lights.some((l) => l.isOn && targets.includes(normalizeNameKey(l.name)));
      if (matchOn) return true;
    }
    if (plugCfg.checkTwinkly) {
      const twOn = lights.some((l) => l.source === 'twinkly' && l.isOn);
      if (twOn) return true;
    }
    return false;
  }

  _sendSwitchOffNotification({ domain, targetId, targetName, reason, savedHint }) {
    if (!this.notifier || typeof this.notifier.send !== 'function') return;
    if (!this.config.notifyApp && !this.config.notifyTelegram) return;
    const icon = domain === 'lights' ? '💡' : '🔌';
    const title = `${icon} Eco-Guard: ${targetName} spenta`;
    const message = `${reason}${savedHint ? ` · Risparmio stimato: ${savedHint}` : ''}`;
    try {
      Promise.resolve(this.notifier.send({
        level: 'warning',
        category: 'energy',
        title,
        message,
        dedupKey: `eco_guard:${domain}:${targetId}`,
        cooldownMs: NOTIFY_COOLDOWN_MS,
        targetUrl: '/#energy',
        actionButtons: [
          { text: '🔄 Riaccendi', callback_data: `eco_restore:${domain}:${encodeURIComponent(targetId)}` }
        ],
        data: { domain, targetId, reason, savedHint: savedHint || null }
      })).catch(() => {});
    } catch (_) {}
  }

  async _runWarmStartOnce() {
    let rows = [];
    try {
      const end = new Date(this._now());
      const start = new Date(this._now() - 30 * 24 * 60 * 60 * 1000);
      const startDate = this._getRomeParts(start.getTime()).dateKey;
      const endDate = this._getRomeParts(end.getTime()).dateKey;

      if (typeof this.db?.queryElectricityHourly === 'function') {
        rows = await this.db.queryElectricityHourly({ startDate, endDate });
      } else if (typeof this.db?.getElectricityHourlyRange === 'function') {
        rows = await this.db.getElectricityHourlyRange(startDate, endDate);
      } else if (typeof this.db?.query === 'function') {
        rows = await this.db.query(
          'SELECT device_name, date_key, hour_num, avg_w, kwh FROM electricity_hourly_stats WHERE date_key >= DATE_SUB(CURDATE(), INTERVAL 30 DAY) LIMIT 5000'
        );
      } else if (this.db?.memoryElectricityHourly instanceof Map) {
        rows = Array.from(this.db.memoryElectricityHourly.values());
      } else if (Array.isArray(this.db?.memoryElectricityHourly)) {
        rows = this.db.memoryElectricityHourly;
      }
    } catch (_) {
      rows = [];
    }

    if (Array.isArray(rows) && rows.length > 0) {
      const byName = new Map();
      for (const def of DEFAULT_PLUG_CATALOG) {
        const key = normalizeNameKey(def.name);
        byName.set(key, def.id);
        for (const alias of (PLUG_NAME_ALIASES[key] || [])) {
          byName.set(alias, def.id);
        }
      }
      let seeded = 0;
      for (const r of rows) {
        const plugId = byName.get(normalizeNameKey(r.device_name || r.deviceName || r.name));
        if (!plugId) continue;
        const pCfg = this.config.plugs[plugId];
        const pt = this.training.plugs[plugId];
        if (!pCfg || !pt) continue;
        const h = Number(r.hour_num ?? r.hour);
        if (!Number.isFinite(h) || h < 0 || h > 23) continue;
        const rawPower = r.avg_w ?? r.avg_power_w ?? r.avgPowerW ?? r.powerW ?? (r.kwh !== undefined && r.kwh !== null ? Number(r.kwh) * 1000 : r.wh ?? 0);
        const powerW = Number(rawPower);
        if (!Number.isFinite(powerW) || powerW < 0) continue;

        let isWknd = false;
        if (r.date_key) {
          const parsed = Date.parse(`${String(r.date_key).slice(0, 10)}T12:00:00Z`);
          if (Number.isFinite(parsed)) {
            isWknd = this._isWeekendOrHoliday(this._getRomeParts(parsed));
          }
        }
        const bucket = isWknd ? pt.weekend[h] : pt.weekday[h];
        const standbyMax = Number(pCfg.standbyMaxW || 12);
        if (powerW > standbyMax) {
          bucket.active += 1;
          bucket.activeWSum += powerW;
          bucket.activeWCount += 1;
        } else if (powerW >= 0.5) {
          bucket.standby += 1;
          bucket.standbyWSum += powerW;
          bucket.standbyWCount += 1;
        } else {
          bucket.zeroIdle += 1;
        }
        seeded += 1;
      }
      if (seeded > 0) {
        this.training.warmStarted = true;
      }
    }

    this.training.warmStartCompleted = true;
    this._trainingDirty = true;
    await this._persistTraining({ force: true }).catch(() => {});
  }

  _updateCycleGuard(plugCfg, rt, powerW, nowMs) {
    if (!plugCfg.cycleGuard) {
      rt.cycleState = 'idle';
      return 'idle';
    }
    const startW = Number(plugCfg.cycleStartW ?? 40);
    const idleW = Number(plugCfg.cycleIdleW ?? 12);
    const graceMs = Number(plugCfg.cycleEndGraceMinutes ?? 25) * 60000;

    if (rt.cycleState === 'idle') {
      if (powerW >= startW) {
        rt.cycleState = 'running';
        rt.cycleStartedAt = nowMs;
        rt.lowPowerSince = null;
      }
    } else if (rt.cycleState === 'running') {
      if (powerW <= idleW) {
        rt.cycleState = 'finishing';
        rt.lowPowerSince = nowMs;
      }
    } else if (rt.cycleState === 'finishing') {
      if (powerW > idleW) {
        rt.cycleState = 'running';
        rt.lowPowerSince = null;
      } else if (rt.lowPowerSince && (nowMs - rt.lowPowerSince) >= graceMs) {
        rt.cycleState = 'idle';
        rt.lowPowerSince = null;
        rt.lastCycleEndedAt = nowMs;
      }
    }
    return rt.cycleState;
  }

  observeSample(nowMs = this._now()) {
    const parts = this._getRomeParts(nowMs);
    const isWknd = this._isWeekendOrHoliday(parts);
    const tariff = this._getTariffInfo(nowMs);
    const dayKey = parts.dateKey;

    if (!this.training.observedDayKeys.includes(dayKey)) {
      this.training.observedDayKeys.push(dayKey);
      if (this.training.observedDayKeys.length > 60) {
        this.training.observedDayKeys = this.training.observedDayKeys.slice(-60);
      }
    }
    this.training.observedMinutes = (this.training.observedMinutes || 0) + 1;

    // 1. Sample plugs
    for (const plugCfg of Object.values(this.config.plugs)) {
      const live = this._readPlugLiveState(plugCfg);
      const rt = this._plugRuntime.get(plugCfg.id);
      const pt = this.training.plugs[plugCfg.id];
      if (!rt || !pt) continue;

      rt.lastPowerW = live.powerW;
      rt.lastKnownState = live;

      // Override / Frustration guard
      if (!live.isOn && rt.lastObservedOn === true && !rt.lastOffByEcoGuardAt) {
        // Manual OFF
      }
      if (live.isOn && rt.lastOffByEcoGuardAt && (nowMs - rt.lastOffByEcoGuardAt) <= PLUG_OVERRIDE_WINDOW_MS) {
        pt.overrideCount = (pt.overrideCount || 0) + 1;
        rt.snoozeUntil = nowMs + DEFAULT_SNOOZE_MINUTES * 60000;
        rt.lastOffByEcoGuardAt = null;
        this._recordEvent({
          domain: 'plugs',
          action: 'override',
          targetId: plugCfg.id,
          targetName: plugCfg.name,
          reason: `Riaccensione manuale rilevata entro 60 min: snooze ${DEFAULT_SNOOZE_MINUTES} min`
        });
      }
      rt.lastObservedOn = live.isOn;

      const standbyMax = Number(plugCfg.standbyMaxW || 12);
      const bucket = isWknd ? pt.weekend[parts.hour] : pt.weekday[parts.hour];

      // Determine sample class
      const isOffByEcoGuard = !live.isOn && rt.lastOffByEcoGuardAt !== null;
      let sampleClass = 'OFF_MANUAL';
      if (isOffByEcoGuard) {
        sampleClass = 'OFF_ECOGUARD';
      } else if (!live.isOn) {
        sampleClass = 'OFF_MANUAL';
      } else if (live.powerW > standbyMax) {
        sampleClass = 'ACTIVE';
      } else if (live.powerW >= 0.5) {
        sampleClass = 'STANDBY';
      } else {
        sampleClass = 'ZERO_IDLE';
      }

      if (sampleClass === 'OFF_ECOGUARD') {
        // Anti-self-censoring: do NOT pollute usage/baseline buckets!
        const baselineW = Number(pt.baselineStandbyW || 0);
        const savedKwh = (baselineW / 1000) * (1 / 60);
        const savedEur = savedKwh * tariff.eurPerKwh;
        pt.offEcoGuardMinutes = (pt.offEcoGuardMinutes || 0) + 1;
        pt.savedKwh = +(Number(pt.savedKwh || 0) + savedKwh).toFixed(6);
        pt.savedEur = +(Number(pt.savedEur || 0) + savedEur).toFixed(6);
      } else {
        if (sampleClass === 'ACTIVE') {
          bucket.active += 1;
          bucket.activeWSum += live.powerW;
          bucket.activeWCount += 1;
        } else if (sampleClass === 'STANDBY') {
          bucket.standby += 1;
          bucket.standbyWSum += live.powerW;
          bucket.standbyWCount += 1;
        } else if (sampleClass === 'ZERO_IDLE') {
          bucket.zeroIdle += 1;
        } else {
          bucket.offManual += 1;
        }
      }

      this._updateCycleGuard(plugCfg, rt, live.powerW, nowMs);

      // Track standby duration
      if (live.isOn && live.powerW <= standbyMax && rt.cycleState === 'idle') {
        if (!rt.standbySince) rt.standbySince = nowMs;
      } else {
        rt.standbySince = null;
      }
    }

    // 2. Sample lights Virtual Wattmeter
    const monthKey = parts.dateKey.slice(0, 7);
    const le = this.training.lightEnergy;
    if (le.todayKey !== dayKey) {
      le.todayKey = dayKey;
      le.todayKwh = 0;
      le.byRoomTodayKwh = {};
    }
    if (le.monthKey !== monthKey) {
      le.monthKey = monthKey;
      le.monthKwh = 0;
      le.monthCostEur = 0;
      le.byRoomMonthKwh = {};
      le.byRoomMonthCostEur = {};
    }

    const lights = this._collectLights(nowMs);
    for (const light of lights) {
      const rt = this._lightRuntime.get(light.targetId);
      if (rt) {
        if (light.isOn && rt.lastOffByEcoGuardAt && (nowMs - rt.lastOffByEcoGuardAt) <= LIGHT_OVERRIDE_WINDOW_MS) {
          rt.snoozeUntil = nowMs + DEFAULT_SNOOZE_MINUTES * 60000;
          rt.lastOffByEcoGuardAt = null;
          this._recordEvent({
            domain: 'lights',
            action: 'override',
            targetId: light.targetId,
            targetName: light.name,
            reason: `Luce riaccesa entro 15 min: snooze ${DEFAULT_SNOOZE_MINUTES} min`
          });
        }
        if (light.isOn) {
          if (!rt.onSince) rt.onSince = nowMs;
        } else {
          rt.onSince = null;
        }
        rt.lastObservedOn = light.isOn;
      }

      const deltaKwh = (light.estimatedW / 1000) * (1 / 60);
      const deltaEur = deltaKwh * tariff.eurPerKwh;
      le.todayKwh = +(le.todayKwh + deltaKwh).toFixed(6);
      le.monthKwh = +(le.monthKwh + deltaKwh).toFixed(6);
      le.monthCostEur = +(le.monthCostEur + deltaEur).toFixed(6);
      le.byRoomTodayKwh[light.room] = +((le.byRoomTodayKwh[light.room] || 0) + deltaKwh).toFixed(6);
      le.byRoomMonthKwh[light.room] = +((le.byRoomMonthKwh[light.room] || 0) + deltaKwh).toFixed(6);
      le.byRoomMonthCostEur[light.room] = +((le.byRoomMonthCostEur[light.room] || 0) + deltaEur).toFixed(6);
    }

    this._lastSampleAt = nowMs;
    this._trainingDirty = true;
    return { sampledAt: new Date(nowMs).toISOString(), lightsCount: lights.length };
  }

  _suggestWindowFromBuckets(buckets) {
    if (!Array.isArray(buckets) || buckets.length !== HOURS_PER_DAY) return null;
    const isIdle = (b) => {
      const total = b.active + b.standby + b.zeroIdle + b.offManual;
      if (total === 0) return false;
      return (b.active / total) < 0.1;
    };
    let bestStart = -1;
    let bestLen = 0;
    for (let start = 0; start < HOURS_PER_DAY; start++) {
      let len = 0;
      while (len < HOURS_PER_DAY && isIdle(buckets[(start + len) % HOURS_PER_DAY])) {
        len++;
      }
      if (len > bestLen) {
        bestLen = len;
        bestStart = start;
      }
    }
    if (bestLen < 3 || bestStart < 0) return null;
    const endHour = (bestStart + bestLen) % HOURS_PER_DAY;
    return {
      off: `${String(bestStart).padStart(2, '0')}:00`,
      on: `${String(endHour).padStart(2, '0')}:00`,
      hours: bestLen
    };
  }

  recomputeTraining() {
    const avgRate = 0.25;
    const trainingDays = Math.max(1, Number(this.config.trainingDays || 14));
    const observedDays = Math.max(0, (this.training.observedDayKeys || []).length);
    const minRoiW = Number(this.config.minRoiStandbyW ?? 1.5);

    for (const plugCfg of Object.values(this.config.plugs)) {
      const pt = this.training.plugs[plugCfg.id];
      if (!pt) continue;

      let standbyWSum = 0;
      let standbyWCount = 0;
      let weekdayIdleHours = 0;
      let weekendIdleHours = 0;

      for (let h = 0; h < HOURS_PER_DAY; h++) {
        const bw = pt.weekday[h];
        const bk = pt.weekend[h];
        standbyWSum += bw.standbyWSum + bk.standbyWSum;
        standbyWCount += bw.standbyWCount + bk.standbyWCount;
      }

      const wdWin = this._suggestWindowFromBuckets(pt.weekday);
      const wkWin = this._suggestWindowFromBuckets(pt.weekend);
      weekdayIdleHours = wdWin ? wdWin.hours : 0;
      weekendIdleHours = wkWin ? wkWin.hours : 0;

      const baselineStandbyW = standbyWCount > 0 ? +(standbyWSum / standbyWCount).toFixed(2) : 0;
      const annualIdleHours = (weekdayIdleHours * WEEKDAYS_PER_YEAR) + (weekendIdleHours * WEEKENDS_PER_YEAR);
      const fallbackHours = annualIdleHours > 0 ? annualIdleHours : 8 * DAYS_PER_YEAR;
      const annualWasteKwh = +((baselineStandbyW / 1000) * fallbackHours).toFixed(2);
      const annualWasteEur = +(annualWasteKwh * avgRate).toFixed(2);

      let roiLevel = 'low';
      if (baselineStandbyW >= minRoiW) {
        if (annualWasteEur >= 10) roiLevel = 'high';
        else if (annualWasteEur >= 3) roiLevel = 'medium';
      }

      pt.baselineStandbyW = baselineStandbyW;
      pt.annualWasteKwh = annualWasteKwh;
      pt.annualWasteEur = annualWasteEur;
      pt.roiLevel = roiLevel;
      pt.confidencePct = Math.min(100, Math.round((observedDays / trainingDays) * 100));
      pt.suggestedWindows = {
        weekday: wdWin,
        weekend: wkWin
      };
    }

    this.training.lastComputedAt = new Date(this._now()).toISOString();
    return this.training;
  }

  async evaluateTick({ nowMs = this._now(), dryRun = false } = {}) {
    if (this._paused) return { skipped: true, reason: 'paused' };

    const parts = this._getRomeParts(nowMs);
    const currentMinutes = parts.hour * 60 + parts.minute;
    const occ = this.getEffectiveOccupancy(nowMs);
    const prevOcc = this._lastOccupied;
    this._lastOccupied = occ.occupied;

    if (prevOcc === true && occ.occupied === false) {
      this._lastAwaySince = nowMs;
    } else if (occ.occupied === true) {
      this._lastAwaySince = null;
    } else if (this._lastAwaySince === null && occ.occupied === false) {
      this._lastAwaySince = nowMs;
    }

    const actions = [];

    // Pure dry-run MUST NOT mutate observedMinutes or set _trainingDirty
    if (!dryRun) {
      this.observeSample(nowMs);
    }

    // Handle occupancy return (false -> true)
    if (prevOcc === false && occ.occupied === true && this.config.enabled) {
      const restored = await this._handleOccupancyReturn(nowMs, occ, { dryRun });
      for (const id of restored) {
        actions.push({ domain: 'plugs', action: dryRun ? 'dry_run_on' : 'on', targetId: id, reason: 'Rientro / Ospite Fidato' });
      }
    }

    const lights = this._collectLights(nowMs);

    // 1. Evaluate Plugs
    if (this.config.enabled) {
      const awayPlugMs = Number(this.config.awayPlugDelayMinutes ?? 15) * 60000;
      const isAwayLongEnough = !occ.occupied && this._lastAwaySince !== null && (nowMs - this._lastAwaySince) >= awayPlugMs;

      for (const plugCfg of Object.values(this.config.plugs)) {
        if (plugCfg.lockedAlwaysOn || (plugCfg.mode !== 'active' && plugCfg.mode !== 'dry_run')) continue;
        const rt = this._plugRuntime.get(plugCfg.id);
        const pt = this.training.plugs[plugCfg.id];
        if (!rt || !pt) continue;
        if (rt.snoozeUntil > nowMs) continue;

        const isPlugDryRun = dryRun || plugCfg.mode === 'dry_run';
        const live = dryRun ? this._readPlugLiveState(plugCfg) : (rt.lastKnownState || this._readPlugLiveState(plugCfg));
        const nw = plugCfg.nightWindow || DEFAULT_NIGHT_WINDOW;
        const inNightWindowNow = isMinutesInWindow(currentMinutes, nw.start, nw.end);

        // Switch-ON mattutino (autoOnMorning): fine fascia notturna con casa occupata e carico nominale
        if (!live.isOn) {
          if (
            plugCfg.autoOnMorning &&
            rt.lastOffByEcoGuardAt !== null &&
            !inNightWindowNow &&
            occ.occupied === true &&
            this._isLoadSheddingNominal()
          ) {
            const reason = 'Riattivazione mattutina fine fascia notturna';
            if (isPlugDryRun) {
              actions.push({ domain: 'plugs', action: 'dry_run_on', targetId: plugCfg.id, reason });
              continue;
            }
            const okOn = await this._setPlugPower(plugCfg, true);
            if (okOn) {
              rt.lastOffByEcoGuardAt = null;
              rt.lastOffReason = null;
              rt.lastObservedOn = true;
              this._recordEvent({
                domain: 'plugs',
                action: 'on',
                targetId: plugCfg.id,
                targetName: plugCfg.name,
                reason
              }, { persist: true });
              this._publish('eco_guard:action', { domain: 'plugs', action: 'on', targetId: plugCfg.id, reason });
              actions.push({ domain: 'plugs', action: 'on', targetId: plugCfg.id, reason });
            }
          }
          continue;
        }

        // Cycle Guard protection
        if (plugCfg.cycleGuard && (rt.cycleState === 'running' || rt.cycleState === 'finishing')) {
          continue;
        }

        // Anti-wear relay ROI guardrail
        const minRoiW = Number(this.config.minRoiStandbyW ?? 1.5);
        if (!plugCfg.forceOverride && pt.baselineStandbyW > 0 && pt.baselineStandbyW < minRoiW) {
          continue;
        }

        const standbyMax = Number(plugCfg.standbyMaxW ?? 12);
        if (live.powerW > standbyMax) continue;

        // TV / AC safe cooldown & child lights guard
        if (this._areAnyChildLightsOn(plugCfg, lights)) continue;
        const standbyMs = rt.standbySince ? (nowMs - rt.standbySince) : 0;
        const minCooldownMs = Number(plugCfg.safeCooldownMinutes ?? 0) * 60000;
        if (minCooldownMs > 0 && standbyMs < minCooldownMs) continue;

        const inNight = Boolean(plugCfg.autoOffNight && inNightWindowNow);
        const inAway = Boolean(plugCfg.autoOffAway && isAwayLongEnough);
        const autoOffStandbyMs = Number(plugCfg.autoOffStandbyMinutes ?? 0) * 60000;
        const inStandbyTimeout = autoOffStandbyMs > 0 && standbyMs >= autoOffStandbyMs;

        if (!inNight && !inAway && !inStandbyTimeout) continue;

        let reason = 'Standby prolungato';
        if (inNight) reason = `Fascia notturna (${nw.start}-${nw.end})`;
        else if (inAway) reason = `Casa vuota da ${Math.round((nowMs - this._lastAwaySince) / 60000)} min`;
        else if (inStandbyTimeout) reason = `Standby da ${Math.round(standbyMs / 60000)} min`;

        if (isPlugDryRun) {
          actions.push({ domain: 'plugs', action: 'dry_run_off', targetId: plugCfg.id, reason, powerW: live.powerW });
          continue;
        }

        const ok = await this._setPlugPower(plugCfg, false);
        if (ok) {
          rt.lastOffByEcoGuardAt = nowMs;
          rt.lastOffReason = reason;
          rt.lastObservedOn = false;
          const savedHint = pt.baselineStandbyW > 0 ? `${pt.baselineStandbyW}W standby` : null;
          this._recordEvent({
            domain: 'plugs',
            action: 'off',
            targetId: plugCfg.id,
            targetName: plugCfg.name,
            reason,
            powerW: live.powerW
          }, { persist: true });
          this._sendSwitchOffNotification({
            domain: 'plugs',
            targetId: plugCfg.id,
            targetName: plugCfg.name,
            reason,
            savedHint
          });
          this._publish('eco_guard:action', { domain: 'plugs', action: 'off', targetId: plugCfg.id, reason });
          actions.push({ domain: 'plugs', action: 'off', targetId: plugCfg.id, reason, powerW: live.powerW });
        }
      }
    }

    // 2. Evaluate Lights (active / dry_run / paused)
    const lightsCfg = this.config.lights;
    if (this.config.enabled && lightsCfg.mode !== 'paused') {
      const effectiveDryRun = dryRun || lightsCfg.mode === 'dry_run';
      const awayLightMs = Number(lightsCfg.awayDelayMinutes ?? 15) * 60000;
      const isAwayLights = Boolean(lightsCfg.awayEnabled && !occ.occupied && this._lastAwaySince !== null && (nowMs - this._lastAwaySince) >= awayLightMs);

      const daylightCtx = this.getDaylightContext(nowMs);
      const saloneMediaGuard = this.getSaloneMediaGuard();
      const inDaytime = Boolean(lightsCfg.daytimeEnabled && daylightCtx.daylightAllowed);

      const inNightLights = Boolean(
        lightsCfg.nightEnabled &&
        isMinutesInWindow(currentMinutes, lightsCfg.nightWindow.start, lightsCfg.nightWindow.end)
      );
      const ms = this.hueLocal?.motionSensor || null;
      let corridorActive20m = false;
      if (ms) {
        if (ms.motion === true) corridorActive20m = true;
        else if (ms.motionChanged) {
          const t = typeof ms.motionChanged === 'number' ? ms.motionChanged : Date.parse(ms.motionChanged);
          if (Number.isFinite(t) && (nowMs - t) <= NIGHT_MOTION_WINDOW_MS) corridorActive20m = true;
        }
      }

      for (const light of lights) {
        if (!light.isOn) continue;
        if (this._isLightProtected(light)) continue;
        const rt = this._lightRuntime.get(light.targetId);
        if (!rt || rt.snoozeUntil > nowMs) continue;

        const onMinutes = rt.onSince ? (nowMs - rt.onSince) / 60000 : 0;
        const isSaloneOrTv = this._isLightInSaloneOrTv(light);
        const dayRoomAllowed = this._isRoomInList(light.room, lightsCfg.daytimeEnabledRooms);
        const nightRoomAllowed = this._isRoomInList(light.room, lightsCfg.nightEnabledRooms);
        let reason = null;

        if (isAwayLights) {
          reason = `Casa vuota da ${Math.round((nowMs - this._lastAwaySince) / 60000)} min`;
        } else if (inDaytime && dayRoomAllowed && (!isSaloneOrTv || !saloneMediaGuard.active)) {
          const maxMins = Number(lightsCfg.daytimeThresholdsMinutes?.[light.room] ?? 90);
          if (onMinutes >= maxMins) {
            reason = `Luce dimenticata di giorno in ${light.room} (${Math.round(onMinutes)} min)`;
          }
        } else if (inNightLights && !corridorActive20m && nightRoomAllowed && (!isSaloneOrTv || !saloneMediaGuard.active)) {
          const maxNight = Number(lightsCfg.nightMaxMinutes ?? 60);
          if (onMinutes >= maxNight) {
            reason = `Luce dimenticata di notte in ${light.room} (${Math.round(onMinutes)} min)`;
          }
        }

        if (!reason) continue;

        if (effectiveDryRun) {
          actions.push({ domain: 'lights', action: 'dry_run_off', targetId: light.targetId, reason, powerW: light.estimatedW });
          continue;
        }

        const ok = await this._turnOffLight(light);
        if (ok) {
          rt.lastOffByEcoGuardAt = nowMs;
          rt.onSince = null;
          rt.lastObservedOn = false;
          this._recordEvent({
            domain: 'lights',
            action: 'off',
            targetId: light.targetId,
            targetName: light.name,
            reason,
            powerW: light.estimatedW
          }, { persist: true });
          this._sendSwitchOffNotification({
            domain: 'lights',
            targetId: light.targetId,
            targetName: light.name,
            reason,
            savedHint: `~${light.estimatedW}W stimati`
          });
          this._publish('eco_guard:action', { domain: 'lights', action: 'off', targetId: light.targetId, reason });
          actions.push({ domain: 'lights', action: 'off', targetId: light.targetId, reason, powerW: light.estimatedW });
        }
      }
    }

    if (actions.length > 0 && !dryRun) {
      this._publish('eco_guard:state_changed', this.getStatus());
    }

    return {
      ok: true,
      dryRun: Boolean(dryRun),
      occupancy: occ,
      actions
    };
  }

  async restoreTarget({ domain, targetId, snoozeMinutes = DEFAULT_SNOOZE_MINUTES, source = 'app' } = {}) {
    const nowMs = this._now();
    const snoozeMs = Math.max(0, Number(snoozeMinutes || 0)) * 60000;
    const normDomain = normalizeDomain(domain);

    if (normDomain === 'plugs') {
      const plugCfg = this.config.plugs[targetId];
      if (!plugCfg) {
        return { ok: false, error: `Presa "${targetId}" non trovata` };
      }
      const ok = await this._setPlugPower(plugCfg, true);
      const rt = this._plugRuntime.get(targetId);
      if (rt) {
        rt.lastOffByEcoGuardAt = null;
        if (snoozeMs > 0) rt.snoozeUntil = nowMs + snoozeMs;
      }
      this._recordEvent({
        domain: 'plugs',
        action: 'restore',
        targetId,
        targetName: plugCfg.name,
        reason: `Ripristinata manualmente da ${source}${snoozeMs > 0 ? ` (snooze ${snoozeMinutes} min)` : ''}`,
        source
      }, { persist: true });
      this._publish('eco_guard:action', { domain: 'plugs', action: 'restore', targetId, source });
      return { ok, domain: 'plugs', targetId, snoozeUntil: rt?.snoozeUntil || 0 };
    }

    if (normDomain === 'lights') {
      const lights = this._collectLights(nowMs);
      const light = lights.find((l) => l.targetId === targetId || l.rawId === targetId);
      if (!light) {
        return { ok: false, error: `Luce "${targetId}" non trovata` };
      }
      const ok = await this._turnOnLight(light);
      const rt = this._lightRuntime.get(light.targetId);
      if (rt) {
        rt.lastOffByEcoGuardAt = null;
        if (snoozeMs > 0) rt.snoozeUntil = nowMs + snoozeMs;
      }
      this._recordEvent({
        domain: 'lights',
        action: 'restore',
        targetId: light.targetId,
        targetName: light.name,
        reason: `Riaccensione manuale da ${source}${snoozeMs > 0 ? ` (snooze ${snoozeMinutes} min)` : ''}`,
        source
      }, { persist: true });
      this._publish('eco_guard:action', { domain: 'lights', action: 'restore', targetId: light.targetId, source });
      return { ok, domain: 'lights', targetId: light.targetId, snoozeUntil: rt?.snoozeUntil || 0 };
    }

    return { ok: false, error: `Dominio "${domain}" non valido` };
  }

  getStatus() {
    const nowMs = this._now();
    const occ = this.getEffectiveOccupancy(nowMs);
    const trainingDays = Math.max(1, Number(this.config.trainingDays || 14));
    const daysObserved = (this.training.observedDayKeys || []).length;
    const progressPct = Math.min(100, Math.round((daysObserved / trainingDays) * 100));

    let totalSavedKwh = Number(this.training.lightEnergy?.savedKwh || 0);
    let totalSavedEur = Number(this.training.lightEnergy?.savedEur || 0);
    let activePlugsCount = 0;
    let dryRunPlugsCount = 0;
    let learningPlugsCount = 0;
    let excludedPlugsCount = 0;

    const plugs = Object.values(this.config.plugs).map((cfg) => {
      const pt = this.training.plugs[cfg.id] || createEmptyPlugTraining();
      const rt = this._plugRuntime.get(cfg.id) || {};
      totalSavedKwh += Number(pt.savedKwh || 0);
      totalSavedEur += Number(pt.savedEur || 0);
      if (cfg.mode === 'active') activePlugsCount++;
      else if (cfg.mode === 'dry_run') dryRunPlugsCount++;
      else if (cfg.mode === 'learning') learningPlugsCount++;
      else excludedPlugsCount++;

      return {
        ...cfg,
        powerW: rt.lastPowerW || 0,
        isOn: rt.lastKnownState ? Boolean(rt.lastKnownState.isOn) : null,
        cycleState: rt.cycleState || 'idle',
        snoozeUntil: rt.snoozeUntil > nowMs ? new Date(rt.snoozeUntil).toISOString() : null,
        baselineStandbyW: pt.baselineStandbyW || 0,
        annualWasteKwh: pt.annualWasteKwh || 0,
        annualWasteEur: pt.annualWasteEur || 0,
        roiLevel: pt.roiLevel || 'low',
        confidencePct: pt.confidencePct || 0,
        savedKwh: +(Number(pt.savedKwh || 0).toFixed(4)),
        savedEur: +(Number(pt.savedEur || 0).toFixed(4)),
        overrideCount: pt.overrideCount || 0,
        suggestedWindows: pt.suggestedWindows || { weekday: null, weekend: null }
      };
    });

    const lights = this._collectLights(nowMs).map((l) => {
      const rt = this._lightRuntime.get(l.targetId) || {};
      return {
        ...l,
        protected: this._isLightProtected(l),
        onMinutes: rt.onSince ? Math.round((nowMs - rt.onSince) / 60000) : 0,
        snoozeUntil: rt.snoozeUntil > nowMs ? new Date(rt.snoozeUntil).toISOString() : null
      };
    });

    const lightsTotalW = +lights.reduce((acc, l) => acc + (Number(l.estimatedW) || 0), 0).toFixed(2);
    const lightsOnCount = lights.filter((l) => l.isOn).length;

    return {
      initialized: this._initialized,
      enabled: this.config.enabled,
      paused: this._paused,
      training: {
        daysObserved,
        trainingDays,
        progressPct,
        observedMinutes: this.training.observedMinutes || 0,
        warmStarted: Boolean(this.training.warmStarted),
        warmStartCompleted: Boolean(this.training.warmStartCompleted),
        startedAt: this.training.startedAt,
        lastComputedAt: this.training.lastComputedAt
      },
      occupancy: occ,
      summary: {
        savedKwh: +totalSavedKwh.toFixed(4),
        savedEur: +totalSavedEur.toFixed(4),
        activePlugsCount,
        dryRunPlugsCount,
        learningPlugsCount,
        excludedPlugsCount,
        lightsOnCount,
        lightsTotalW,
        lightsTodayKwh: +(Number(this.training.lightEnergy?.todayKwh || 0).toFixed(4)),
        lightsMonthKwh: +(Number(this.training.lightEnergy?.monthKwh || 0).toFixed(4)),
        lightsMonthCostEur: +(Number(this.training.lightEnergy?.monthCostEur || 0).toFixed(2)),
        estimated: true
      },
      plugs,
      lights: {
        mode: this.config.lights.mode,
        totalW: lightsTotalW,
        onCount: lightsOnCount,
        estimated: true,
        daylight: this.getDaylightContext(nowMs),
        saloneMediaGuard: this.getSaloneMediaGuard(),
        items: lights
      },
      config: this.config
    };
  }

  getAnalytics({ days = 30, plug = null } = {}) {
    const weekday = Array.from({ length: HOURS_PER_DAY }, (_, hour) => ({ hour, active: 0, standby: 0, zeroIdle: 0, offManual: 0 }));
    const weekend = Array.from({ length: HOURS_PER_DAY }, (_, hour) => ({ hour, active: 0, standby: 0, zeroIdle: 0, offManual: 0 }));

    const targetIds = plug && this.training.plugs[plug]
      ? [plug]
      : Object.keys(this.training.plugs);

    for (const id of targetIds) {
      const pt = this.training.plugs[id];
      if (!pt) continue;
      for (let h = 0; h < HOURS_PER_DAY; h++) {
        const bw = pt.weekday[h];
        const bk = pt.weekend[h];
        if (bw) {
          weekday[h].active += bw.active || 0;
          weekday[h].standby += bw.standby || 0;
          weekday[h].zeroIdle += bw.zeroIdle || 0;
          weekday[h].offManual += bw.offManual || 0;
        }
        if (bk) {
          weekend[h].active += bk.active || 0;
          weekend[h].standby += bk.standby || 0;
          weekend[h].zeroIdle += bk.zeroIdle || 0;
          weekend[h].offManual += bk.offManual || 0;
        }
      }
    }

    const recommendations = Object.values(this.config.plugs).map((cfg) => {
      const pt = this.training.plugs[cfg.id] || createEmptyPlugTraining();
      return {
        id: cfg.id,
        name: cfg.name,
        mode: cfg.mode,
        lockedAlwaysOn: Boolean(cfg.lockedAlwaysOn),
        baselineStandbyW: pt.baselineStandbyW || 0,
        annualWasteKwh: pt.annualWasteKwh || 0,
        annualWasteEur: pt.annualWasteEur || 0,
        roiLevel: pt.roiLevel || 'low',
        confidencePct: pt.confidencePct || 0,
        suggestedWindows: pt.suggestedWindows || { weekday: null, weekend: null }
      };
    });

    return {
      days: Number(days) || 30,
      plug: plug || 'all',
      profile24h: { weekday, weekend },
      lightsByRoom: {
        todayKwh: { ...(this.training.lightEnergy?.byRoomTodayKwh || {}) },
        monthKwh: { ...(this.training.lightEnergy?.byRoomMonthKwh || {}) },
        monthCostEur: { ...(this.training.lightEnergy?.byRoomMonthCostEur || {}) },
        estimated: true
      },
      recommendations
    };
  }

  getEvents({ limit = 100, domain = 'all' } = {}) {
    const safeLimit = Math.max(1, Math.min(MAX_EVENTS, Number(limit) || 100));
    const normDomain = domain && domain !== 'all' ? normalizeDomain(domain) : 'all';
    const filtered = normDomain !== 'all'
      ? this.events.filter((e) => e.domain === normDomain)
      : this.events;
    return filtered.slice(0, safeLimit);
  }
}

const instance = new EcoGuardService();

module.exports = instance;
module.exports.EcoGuardService = EcoGuardService;
module.exports.DEFAULT_PLUG_CATALOG = DEFAULT_PLUG_CATALOG;
module.exports.estimateLightPowerW = estimateLightPowerW;
module.exports.CONFIG_DB_KEY = CONFIG_DB_KEY;
module.exports.TRAINING_DB_KEY = TRAINING_DB_KEY;
module.exports.EVENTS_DB_KEY = EVENTS_DB_KEY;
