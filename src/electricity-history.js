const MONTH_NAMES_IT = [
  'Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno',
  'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'
];
const MONTH_SHORT_IT = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
const WEEKDAY_SHORT_IT = ['Dom', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab'];
const WEEKDAY_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

const SHIFTABLE_KEYWORDS = ['lavatrice', 'asciugatrice', 'lavastoviglie'];

/**
 * Calcola la Domenica di Pasqua gregoriana (algoritmo di Meeus/Jones/Butcher)
 */
function computeEasterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31); // 3 = Marzo, 4 = Aprile
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { year, month, day };
}

/**
 * Calendario Festività Italiane ARERA (1-based month, day)
 * Include: Capodanno, Epifania, Lunedì dell'Angelo (Pasquetta), Liberazione,
 * Festa del Lavoro, Repubblica, Ferragosto, Ognissanti, Immacolata, Natale, S. Stefano
 */
function isItalianPublicHoliday(year, month, day) {
  const fixed = [
    '1-1',   // Capodanno
    '1-6',   // Epifania
    '4-25',  // Festa della Liberazione
    '5-1',   // Festa dei Lavoratori
    '6-2',   // Festa della Repubblica
    '8-15',  // Ferragosto
    '11-1',  // Ognissanti
    '12-8',  // Immacolata Concezione
    '12-25', // Natale
    '12-26'  // Santo Stefano
  ];
  if (fixed.includes(`${month}-${day}`)) return true;

  const easter = computeEasterSunday(year);
  const easterMondayUtc = new Date(Date.UTC(easter.year, easter.month - 1, easter.day + 1));
  return (
    easterMondayUtc.getUTCFullYear() === year &&
    easterMondayUtc.getUTCMonth() + 1 === month &&
    easterMondayUtc.getUTCDate() === day
  );
}

function getRomeDateTimeParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Rome',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hour12: false
  }).formatToParts(date);

  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hour = Number(map.hour) % 24;
  const hourStr = String(hour).padStart(2, '0');
  const dateKey = `${map.year}-${map.month}-${map.day}`;
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour,
    minute: Number(map.minute),
    second: Number(map.second),
    weekday: WEEKDAY_MAP[map.weekday] ?? new Date(date).getDay(),
    dateKey,
    hourKey: `${dateKey} ${hourStr}:00`
  };
}

/**
 * Fascia ARERA reale nel fuso Europe/Rome
 * - F3: Domenica, tutti i Festivi ARERA (00:00–23:59), Lun–Sab 23:00–06:59
 * - F1: Lun–Ven non festivi 08:00–18:59
 * - F2: Lun–Ven non festivi 07:00–07:59 e 19:00–22:59, Sabato non festivo 07:00–22:59
 */
function getTariffBandForRomeDate(date = new Date()) {
  const p = getRomeDateTimeParts(date instanceof Date ? date : new Date(date));
  const holiday = isItalianPublicHoliday(p.year, p.month, p.day);

  if (p.weekday === 0 || holiday || p.hour >= 23 || p.hour < 7) {
    return {
      band: 'F3',
      label: holiday ? 'Fascia F3 (Festivo ARERA - Economica)' : 'Fascia F3 (Notte/Domenica - Economica)',
      color: 'emerald',
      isHoliday: holiday
    };
  }
  if (p.weekday >= 1 && p.weekday <= 5 && p.hour >= 8 && p.hour < 19) {
    return {
      band: 'F1',
      label: 'Fascia F1 (Punta Diurna)',
      color: 'rose',
      isHoliday: false
    };
  }
  return {
    band: 'F2',
    label: 'Fascia F2 (Intermedia Sera/Sabato)',
    color: 'amber',
    isHoliday: false
  };
}

function parseDateKey(dateKey) {
  const m = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

function formatUtcDateKey(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysToDateKey(dateKey, deltaDays) {
  const p = parseDateKey(dateKey);
  if (!p) return dateKey;
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + deltaDays));
  return formatUtcDateKey(d);
}

function getDaysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function isShiftableDeviceName(name = '') {
  const lower = String(name || '').toLowerCase();
  return SHIFTABLE_KEYWORDS.some((kw) => lower.includes(kw));
}

function isRowIncludedInHouseSum(row) {
  if (!row) return false;
  if (row.source === 'wallbox') return false;
  return row.include_in_house_sum !== 0 && row.include_in_house_sum !== false;
}

function normalizeBoschDateKey(dateStr) {
  const s = String(dateStr || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{2}-\d{2}-\d{4}$/.test(s)) {
    const [dd, mm, yyyy] = s.split('-');
    return `${yyyy}-${mm}-${dd}`;
  }
  return null;
}

class ElectricityHistoryService {
  constructor(deps = {}) {
    this.db = deps.db || null;
    this.archiver = deps.archiver || null;
    this.merossEnergy = deps.merossEnergy || null;
    this.dolomitiBillsSync = deps.dolomitiBillsSync || null;
    this.wallboxSync = deps.wallboxSync || null;
    this.nowFn = typeof deps.nowFn === 'function' ? deps.nowFn : () => Date.now();

    this.lastSampleState = new Map(); // key: source|deviceId -> { ts, powerW, counterWh }
    this.pendingHourly = new Map();   // key: source|deviceId|hourKey -> row
    this.pendingDailyTouch = new Map(); // key: source|deviceId|dateKey -> metadata

    this.flushInterval = null;
    this.dailyTimer = null;
    this.bootTimeout = null;
    this._flushing = false;
    this._paused = false;
    this._lastTodaySummary = {
      todayKwh: 0,
      todayCostEur: 0,
      peakW: 0,
      hasMeasuredData: false,
      samplesCount: 0,
      wallboxTodayKwh: 0,
      wallboxTodayCostEur: 0
    };
  }

  _ensureDeps() {
    if (!this.db) this.db = require('./db');
    if (!this.archiver) this.archiver = require('./electricity-archiver');
    if (!this.merossEnergy) {
      try { this.merossEnergy = require('./meross-energy'); } catch (_) {}
    }
    if (!this.dolomitiBillsSync) {
      try { this.dolomitiBillsSync = require('./dolomiti-bills-sync'); } catch (_) {}
    }
    if (!this.wallboxSync) {
      try { this.wallboxSync = require('./wallbox-sync'); } catch (_) {}
    }
  }

  init(deps = {}) {
    if (deps.db) this.db = deps.db;
    if (deps.archiver) this.archiver = deps.archiver;
    if (deps.merossEnergy) this.merossEnergy = deps.merossEnergy;
    if (deps.dolomitiBillsSync) this.dolomitiBillsSync = deps.dolomitiBillsSync;
    if (deps.wallboxSync) this.wallboxSync = deps.wallboxSync;
    if (typeof deps.nowFn === 'function') this.nowFn = deps.nowFn;
    this._ensureDeps();

    this._paused = false;
    this._clearTimers();

    // Flush incrementale ogni 5 minuti
    this.flushInterval = setInterval(() => {
      if (this._paused) return;
      this.flushPending().catch((err) => {
        console.warn('[ElectricityHistory] Errore flush periodico:', err.message);
      });
    }, 5 * 60 * 1000);
    if (typeof this.flushInterval?.unref === 'function') this.flushInterval.unref();

    // Backfill + Archiviazione dopo ~60s dal boot e poi ogni 24h
    this.bootTimeout = setTimeout(() => {
      if (this._paused) return;
      this.runMaintenanceCycle().catch((err) => {
        console.warn('[ElectricityHistory] Errore maintenance boot:', err.message);
      });
    }, 60 * 1000);
    if (typeof this.bootTimeout?.unref === 'function') this.bootTimeout.unref();

    this.dailyTimer = setInterval(() => {
      if (this._paused) return;
      this.runMaintenanceCycle().catch((err) => {
        console.warn('[ElectricityHistory] Errore maintenance giornaliero:', err.message);
      });
    }, 24 * 60 * 60 * 1000);
    if (typeof this.dailyTimer?.unref === 'function') this.dailyTimer.unref();
  }

  _clearTimers() {
    if (this.flushInterval) { clearInterval(this.flushInterval); this.flushInterval = null; }
    if (this.dailyTimer) { clearInterval(this.dailyTimer); this.dailyTimer = null; }
    if (this.bootTimeout) { clearTimeout(this.bootTimeout); this.bootTimeout = null; }
  }

  pause() {
    this._paused = true;
    this._clearTimers();
  }

  stop() {
    this._paused = true;
    this._clearTimers();
  }

  async runMaintenanceCycle() {
    if (this._paused) return { skipped: true };
    const merossRes = await this.backfillFromConsumptionX().catch(() => ({ upserted: 0 }));
    const wallboxRes = await this.backfillFromWallboxSync().catch(() => ({ upserted: 0 }));
    let archiveRes = { archivedDays: 0 };
    if (this.archiver && typeof this.archiver.archiveAndPrune === 'function') {
      archiveRes = await this.archiver.archiveAndPrune({ retentionDays: 60 }).catch(() => ({ archivedDays: 0 }));
    }
    return { merossRes, wallboxRes, archiveRes };
  }

  _getEffectiveTariffsFallback() {
    if (this.merossEnergy && typeof this.merossEnergy.getEffectiveTariffs === 'function') {
      return this.merossEnergy.getEffectiveTariffs();
    }
    return { F1: 0.25, F2: 0.24, F3: 0.21, baseRate: 0.24 };
  }

  _getRateForYearMonthBand(year, month, band) {
    const eff = this._getEffectiveTariffsFallback();
    const baseEff = Number(eff.baseRate || eff.F2 || 0.24);
    const bandRateFallback = Number(eff[band] || baseEff);

    if (this.dolomitiBillsSync && typeof this.dolomitiBillsSync.getElectricityRateForMonth === 'function') {
      const rateInfo = this.dolomitiBillsSync.getElectricityRateForMonth(year, month);
      if (rateInfo && typeof rateInfo.pricePerKwh === 'number' && rateInfo.pricePerKwh > 0 && rateInfo.source === 'bill') {
        const ratio = baseEff > 0 ? bandRateFallback / baseEff : 1;
        return +(rateInfo.pricePerKwh * ratio).toFixed(4);
      }
    }
    return bandRateFallback;
  }

  /**
   * Registra un campione live o da contatore cumulativo (Shelly Gen3 ready)
   */
  recordSample({
    source = 'meross',
    deviceId,
    deviceName = '',
    room = '',
    powerW = 0,
    totalCounterWh = null,
    isAlwaysOn = false,
    includeInHouseSum = true,
    ts = this.nowFn()
  } = {}) {
    if (this._paused) return null;
    if (!deviceId) return null;

    const numTs = Number(ts);
    if (!Number.isFinite(numTs)) return null;

    const cleanSource = String(source || 'meross');
    const cleanId = String(deviceId);
    const cleanName = String(deviceName || cleanId);
    const cleanPowerW = Math.max(0, Number(powerW) || 0);
    const hasCounter = totalCounterWh !== null && totalCounterWh !== undefined && Number.isFinite(Number(totalCounterWh));
    const numCounterWh = hasCounter ? Number(totalCounterWh) : null;
    const effectiveIncludeInHouse = cleanSource === 'wallbox' ? false : Boolean(includeInHouseSum);

    const stateKey = `${cleanSource}|${cleanId}`;
    const prev = this.lastSampleState.get(stateKey);

    let deltaKwh = 0;
    if (hasCounter && prev && prev.counterWh !== null && numCounterWh >= prev.counterWh) {
      deltaKwh = (numCounterWh - prev.counterWh) / 1000;
    } else if (prev && Number.isFinite(prev.ts) && numTs > prev.ts) {
      const maxDtSec = cleanSource === 'wallbox' ? 180 : 120;
      const dtSec = Math.min(maxDtSec, Math.max(0, (numTs - prev.ts) / 1000));
      deltaKwh = (cleanPowerW * (dtSec / 3600)) / 1000;
    }

    this.lastSampleState.set(stateKey, {
      ts: numTs,
      powerW: cleanPowerW,
      counterWh: numCounterWh
    });

    const rome = getRomeDateTimeParts(new Date(numTs));
    const bandInfo = getTariffBandForRomeDate(new Date(numTs));
    const rateEur = this._getRateForYearMonthBand(rome.year, rome.month, bandInfo.band);
    const deltaCostEur = deltaKwh * rateEur;

    const slotKey = `${cleanSource}|${cleanId}|${rome.hourKey}`;
    const existing = this.pendingHourly.get(slotKey);

    if (!existing) {
      this.pendingHourly.set(slotKey, {
        source: cleanSource,
        device_id: cleanId,
        hour_key: rome.hourKey,
        date_key: rome.dateKey,
        hour_num: rome.hour,
        device_name: cleanName,
        room: String(room || ''),
        kwh: deltaKwh,
        avg_w: cleanPowerW,
        peak_w: cleanPowerW,
        min_w: cleanPowerW,
        samples_count: 1,
        tariff_band: bandInfo.band,
        cost_eur: deltaCostEur,
        is_always_on: isAlwaysOn ? 1 : 0,
        include_in_house_sum: effectiveIncludeInHouse ? 1 : 0
      });
    } else {
      const nextSamples = existing.samples_count + 1;
      existing.device_name = cleanName;
      existing.room = String(room || existing.room || '');
      existing.kwh += deltaKwh;
      existing.avg_w = ((existing.avg_w * existing.samples_count) + cleanPowerW) / nextSamples;
      existing.peak_w = Math.max(existing.peak_w, cleanPowerW);
      existing.min_w = Math.min(existing.min_w, cleanPowerW);
      existing.samples_count = nextSamples;
      existing.tariff_band = bandInfo.band;
      existing.cost_eur += deltaCostEur;
      existing.is_always_on = isAlwaysOn ? 1 : 0;
      existing.include_in_house_sum = effectiveIncludeInHouse ? 1 : 0;
    }

    const dailyKey = `${cleanSource}|${cleanId}|${rome.dateKey}`;
    this.pendingDailyTouch.set(dailyKey, {
      source: cleanSource,
      device_id: cleanId,
      date_key: rome.dateKey,
      device_name: cleanName,
      room: String(room || ''),
      is_always_on: isAlwaysOn ? 1 : 0,
      include_in_house_sum: effectiveIncludeInHouse ? 1 : 0
    });

    return {
      slotKey,
      deltaKwh,
      band: bandInfo.band,
      costEur: deltaCostEur
    };
  }

  async flushPending() {
    if (this._flushing) return { flushedHourly: 0, flushedDaily: 0 };
    if (this.pendingHourly.size === 0) return { flushedHourly: 0, flushedDaily: 0 };
    this._ensureDeps();

    this._flushing = true;
    try {
      const entries = Array.from(this.pendingHourly.entries());
      const rows = entries.map(([, row]) => ({ ...row }));
      const touchedDates = Array.from(new Set(rows.map((r) => r.date_key)));

      // Svuota subito gli slot presi in carico (se fallisce il DB li rimettiamo)
      for (const [k] of entries) {
        this.pendingHourly.delete(k);
      }

      try {
        await this.db.upsertElectricityHourlyDelta(rows);

        // Ricostruisci i rollup giornalieri per le date toccate sommando le righe orarie dal DB
        const minDate = touchedDates.reduce((a, b) => (a < b ? a : b));
        const maxDate = touchedDates.reduce((a, b) => (a > b ? a : b));
        const hourlyFromDb = await this.db.queryElectricityHourly({ startDate: minDate, endDate: maxDate });

        const dailyMap = new Map();
        for (const h of hourlyFromDb) {
          if (!touchedDates.includes(h.date_key)) continue;
          const dKey = `${h.source}|${h.device_id}|${h.date_key}`;
          let d = dailyMap.get(dKey);
          if (!d) {
            d = {
              source: h.source,
              device_id: h.device_id,
              date_key: h.date_key,
              device_name: h.device_name,
              room: h.room || '',
              kwh: 0,
              kwh_f1: 0,
              kwh_f2: 0,
              kwh_f3: 0,
              peak_w: 0,
              min_w: Infinity,
              _weightedSumW: 0,
              _totalSamples: 0,
              avg_w: 0,
              cost_eur: 0,
              is_always_on: h.is_always_on ? 1 : 0,
              include_in_house_sum: h.include_in_house_sum === 0 ? 0 : 1,
              reconciled_source: 'samples'
            };
            dailyMap.set(dKey, d);
          }
          const hKwh = Number(h.kwh) || 0;
          const hSamples = Math.max(0, Number(h.samples_count) || 0);
          d.kwh += hKwh;
          if (h.tariff_band === 'F1') d.kwh_f1 += hKwh;
          else if (h.tariff_band === 'F3') d.kwh_f3 += hKwh;
          else d.kwh_f2 += hKwh;
          d.peak_w = Math.max(d.peak_w, Number(h.peak_w) || 0);
          if (hSamples > 0 && Number(h.min_w) >= 0) {
            d.min_w = Math.min(d.min_w, Number(h.min_w));
          }
          d._weightedSumW += (Number(h.avg_w) || 0) * hSamples;
          d._totalSamples += hSamples;
          d.cost_eur += Number(h.cost_eur) || 0;
        }

        const dailyRows = Array.from(dailyMap.values()).map((d) => ({
          source: d.source,
          device_id: d.device_id,
          date_key: d.date_key,
          device_name: d.device_name,
          room: d.room,
          kwh: +d.kwh.toFixed(6),
          kwh_f1: +d.kwh_f1.toFixed(6),
          kwh_f2: +d.kwh_f2.toFixed(6),
          kwh_f3: +d.kwh_f3.toFixed(6),
          peak_w: +d.peak_w.toFixed(2),
          min_w: Number.isFinite(d.min_w) ? +d.min_w.toFixed(2) : 0,
          avg_w: d._totalSamples > 0 ? +(d._weightedSumW / d._totalSamples).toFixed(2) : 0,
          cost_eur: +d.cost_eur.toFixed(6),
          is_always_on: d.is_always_on,
          include_in_house_sum: d.include_in_house_sum,
          reconciled_source: 'samples'
        }));

        if (dailyRows.length > 0) {
          await this.db.upsertElectricityDaily(dailyRows);
        }
        this.pendingDailyTouch.clear();
        return { flushedHourly: rows.length, flushedDaily: dailyRows.length };
      } catch (err) {
        // Ripristina i delta in memoria se il DB ha fallito
        for (const [k, row] of entries) {
          const cur = this.pendingHourly.get(k);
          if (!cur) {
            this.pendingHourly.set(k, row);
          } else {
            const totalSamples = cur.samples_count + row.samples_count;
            cur.avg_w = totalSamples > 0
              ? ((cur.avg_w * cur.samples_count) + (row.avg_w * row.samples_count)) / totalSamples
              : cur.avg_w;
            cur.kwh += row.kwh;
            cur.cost_eur += row.cost_eur;
            cur.peak_w = Math.max(cur.peak_w, row.peak_w);
            cur.min_w = Math.min(cur.min_w, row.min_w);
            cur.samples_count = totalSamples;
          }
        }
        throw err;
      }
    } finally {
      this._flushing = false;
    }
  }

  async backfillFromConsumptionX() {
    this._ensureDeps();
    const devMap = this.merossEnergy?.devicesMap || this.merossEnergy?.deviceMap;
    if (!this.merossEnergy || !devMap || typeof this.merossEnergy.fetchDeviceDailyConsumption !== 'function') {
      return { upserted: 0 };
    }

    const dailyRows = [];
    for (const [deviceId, item] of devMap.entries()) {
      const rawName = item?.def?.devName || deviceId;
      const name = typeof this.merossEnergy.normalizeDisplayName === 'function'
        ? this.merossEnergy.normalizeDisplayName(rawName)
        : rawName;
      const room = typeof this.merossEnergy.getPlugRoomName === 'function' ? this.merossEnergy.getPlugRoomName(name) : '';
      const isAlwaysOn = typeof this.merossEnergy.isAlwaysOnProtectedPlug === 'function' ? this.merossEnergy.isAlwaysOnProtectedPlug(name) : false;

      let rawList = [];
      try {
        rawList = await this.merossEnergy.fetchDeviceDailyConsumption(deviceId, item);
      } catch (_) {
        rawList = [];
      }
      if (!Array.isArray(rawList)) continue;

      for (const entry of rawList) {
        const rawDate = String(entry?.date || '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) continue;
        const kwh = Math.max(0, (Number(entry?.value) || 0) / 1000);
        const p = parseDateKey(rawDate);
        const dUtc = new Date(Date.UTC(p.year, p.month - 1, p.day, 12, 0, 0));
        const isHolidayOrSunday = dUtc.getUTCDay() === 0 || isItalianPublicHoliday(p.year, p.month, p.day);
        const band = isHolidayOrSunday ? 'F3' : 'F2';
        const rate = this._getRateForYearMonthBand(p.year, p.month, band);

        dailyRows.push({
          source: 'meross',
          device_id: String(deviceId),
          date_key: rawDate,
          device_name: name,
          room,
          kwh: +kwh.toFixed(4),
          kwh_f1: 0,
          kwh_f2: isHolidayOrSunday ? 0 : +kwh.toFixed(4),
          kwh_f3: isHolidayOrSunday ? +kwh.toFixed(4) : 0,
          peak_w: 0,
          min_w: 0,
          avg_w: 0,
          cost_eur: +(kwh * rate).toFixed(4),
          is_always_on: isAlwaysOn ? 1 : 0,
          include_in_house_sum: 1,
          reconciled_source: 'consumptionx'
        });
      }
    }

    if (dailyRows.length === 0) return { upserted: 0 };
    const upserted = await this.db.upsertElectricityDaily(dailyRows);
    return { upserted };
  }

  async backfillFromWallboxSync() {
    this._ensureDeps();
    if (!this.wallboxSync || typeof this.wallboxSync.getHistoryData !== 'function') {
      return { upserted: 0 };
    }

    const hist = this.wallboxSync.getHistoryData({ year: 'all', month: 'all', limit: 300 });
    const sessions = Array.isArray(hist?.sessions) ? hist.sessions : [];
    const byDate = new Map();

    for (const s of sessions) {
      const startStr = String(s?.startedAt || '').trim();
      const dateKey = startStr.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
      const isoStart = startStr.replace(' ', 'T');
      const parsedStart = new Date(isoStart);
      const band = Number.isNaN(parsedStart.getTime()) ? 'F2' : getTariffBandForRomeDate(parsedStart).band;
      const kwh = Math.max(0, Number(s?.energyKwh) || 0);
      const cost = Math.max(0, Number(s?.costEur) || 0);

      let acc = byDate.get(dateKey);
      if (!acc) {
        acc = {
          source: 'wallbox',
          device_id: 'abb-wallbox',
          date_key: dateKey,
          device_name: 'Wallbox ABB Terra AC',
          room: 'Garage',
          kwh: 0,
          kwh_f1: 0,
          kwh_f2: 0,
          kwh_f3: 0,
          peak_w: 0,
          min_w: 0,
          avg_w: 0,
          cost_eur: 0,
          is_always_on: 0,
          include_in_house_sum: 0,
          reconciled_source: 'wallbox_sync'
        };
        byDate.set(dateKey, acc);
      }
      acc.kwh += kwh;
      if (band === 'F1') acc.kwh_f1 += kwh;
      else if (band === 'F3') acc.kwh_f3 += kwh;
      else acc.kwh_f2 += kwh;
      acc.cost_eur += cost;
    }

    const rows = Array.from(byDate.values()).map((r) => ({
      ...r,
      kwh: +r.kwh.toFixed(4),
      kwh_f1: +r.kwh_f1.toFixed(4),
      kwh_f2: +r.kwh_f2.toFixed(4),
      kwh_f3: +r.kwh_f3.toFixed(4),
      cost_eur: +r.cost_eur.toFixed(4)
    }));

    if (rows.length === 0) return { upserted: 0 };
    const upserted = await this.db.upsertElectricityDaily(rows);
    return { upserted };
  }

  /**
   * Somma rapida dei dati odierni (DB + delta pendenti in RAM)
   */
  async getTodaySummary() {
    this._ensureDeps();
    const todayKey = getRomeDateTimeParts(new Date(this.nowFn())).dateKey;

    const dbHourly = await this.db.queryElectricityHourly({ startDate: todayKey, endDate: todayKey });
    const dbDaily = await this.db.queryElectricityDaily({ startDate: todayKey, endDate: todayKey });

    // Unisci DB orario + delta pendenti in RAM
    const mergedHourly = new Map();
    for (const r of dbHourly) {
      mergedHourly.set(`${r.source}|${r.device_id}|${r.hour_key}`, { ...r });
    }
    for (const r of this.pendingHourly.values()) {
      if (r.date_key !== todayKey) continue;
      const k = `${r.source}|${r.device_id}|${r.hour_key}`;
      const prev = mergedHourly.get(k);
      if (!prev) {
        mergedHourly.set(k, { ...r });
      } else {
        prev.kwh = (Number(prev.kwh) || 0) + (Number(r.kwh) || 0);
        prev.cost_eur = (Number(prev.cost_eur) || 0) + (Number(r.cost_eur) || 0);
        prev.peak_w = Math.max(Number(prev.peak_w) || 0, Number(r.peak_w) || 0);
        prev.samples_count = (Number(prev.samples_count) || 0) + (Number(r.samples_count) || 0);
      }
    }

    let todayKwh = 0;
    let todayCostEur = 0;
    let peakW = 0;
    let samplesCount = 0;
    let wallboxTodayKwh = 0;
    let wallboxTodayCostEur = 0;

    if (mergedHourly.size > 0) {
      for (const r of mergedHourly.values()) {
        if (r.source === 'wallbox') {
          wallboxTodayKwh += Number(r.kwh) || 0;
          wallboxTodayCostEur += Number(r.cost_eur) || 0;
        } else if (isRowIncludedInHouseSum(r)) {
          todayKwh += Number(r.kwh) || 0;
          todayCostEur += Number(r.cost_eur) || 0;
          peakW = Math.max(peakW, Number(r.peak_w) || 0);
          samplesCount += Number(r.samples_count) || 0;
        }
      }
    } else {
      for (const r of dbDaily) {
        if (r.source === 'wallbox') {
          wallboxTodayKwh += Number(r.kwh) || 0;
          wallboxTodayCostEur += Number(r.cost_eur) || 0;
        } else if (isRowIncludedInHouseSum(r)) {
          todayKwh += Number(r.kwh) || 0;
          todayCostEur += Number(r.cost_eur) || 0;
          peakW = Math.max(peakW, Number(r.peak_w) || 0);
        }
      }
    }

    const summary = {
      todayKwh: +todayKwh.toFixed(3),
      todayCostEur: +todayCostEur.toFixed(2),
      peakW: Math.round(peakW),
      hasMeasuredData: todayKwh > 0 || samplesCount > 0,
      samplesCount,
      wallboxTodayKwh: +wallboxTodayKwh.toFixed(3),
      wallboxTodayCostEur: +wallboxTodayCostEur.toFixed(2)
    };
    this._lastTodaySummary = summary;
    return summary;
  }

  getTodaySummaryCached() {
    return this._lastTodaySummary;
  }

  _resolvePeriod(timeframe = 'day', dateStr = null) {
    const todayKey = getRomeDateTimeParts(new Date(this.nowFn())).dateKey;
    const refKey = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || '')) ? String(dateStr) : todayKey;
    const p = parseDateKey(refKey) || parseDateKey(todayKey);

    if (timeframe === 'week') {
      const dUtc = new Date(Date.UTC(p.year, p.month - 1, p.day));
      const dow = dUtc.getUTCDay(); // 0=Sun..6=Sat
      const diffToMonday = dow === 0 ? -6 : 1 - dow;
      const startDate = addDaysToDateKey(refKey, diffToMonday);
      const endDate = addDaysToDateKey(startDate, 6);
      const prevDate = addDaysToDateKey(startDate, -7);
      const nextDate = addDaysToDateKey(startDate, 7);
      return {
        timeframe: 'week',
        label: `${startDate} → ${endDate}`,
        startDate,
        endDate,
        prevDate,
        nextDate,
        canGoNext: nextDate <= todayKey
      };
    }

    if (timeframe === 'month') {
      const mStr = String(p.month).padStart(2, '0');
      const daysInMonth = getDaysInMonth(p.year, p.month);
      const startDate = `${p.year}-${mStr}-01`;
      const endDate = `${p.year}-${mStr}-${String(daysInMonth).padStart(2, '0')}`;
      const prevM = new Date(Date.UTC(p.year, p.month - 2, 1));
      const nextM = new Date(Date.UTC(p.year, p.month, 1));
      const prevDate = formatUtcDateKey(prevM);
      const nextDate = formatUtcDateKey(nextM);
      return {
        timeframe: 'month',
        label: `${MONTH_NAMES_IT[p.month - 1]} ${p.year}`,
        startDate,
        endDate,
        prevDate,
        nextDate,
        canGoNext: nextDate.slice(0, 7) <= todayKey.slice(0, 7)
      };
    }

    if (timeframe === 'year') {
      const startDate = `${p.year}-01-01`;
      const endDate = `${p.year}-12-31`;
      const prevDate = `${p.year - 1}-01-01`;
      const nextDate = `${p.year + 1}-01-01`;
      return {
        timeframe: 'year',
        label: `Anno ${p.year}`,
        startDate,
        endDate,
        prevDate,
        nextDate,
        canGoNext: p.year < Number(todayKey.slice(0, 4))
      };
    }

    if (timeframe === 'years') {
      return {
        timeframe: 'years',
        label: 'Confronto Pluriennale',
        startDate: '2020-01-01',
        endDate: todayKey,
        prevDate: null,
        nextDate: null,
        canGoNext: false
      };
    }

    // Default: 'day'
    const prevDate = addDaysToDateKey(refKey, -1);
    const nextDate = addDaysToDateKey(refKey, 1);
    return {
      timeframe: 'day',
      label: refKey === todayKey ? `Oggi (${refKey})` : refKey,
      startDate: refKey,
      endDate: refKey,
      prevDate,
      nextDate,
      canGoNext: nextDate <= todayKey
    };
  }

  _mergeHourlyWithArchiveAndPending(dbHourly, archHourly, startDate, endDate) {
    const map = new Map();
    for (const r of archHourly) {
      if (!r?.source || !r?.device_id || !r?.hour_key) continue;
      map.set(`${r.source}|${r.device_id}|${r.hour_key}`, { ...r });
    }
    // DB vince sull'archivio a parità di chiave
    for (const r of dbHourly) {
      if (!r?.source || !r?.device_id || !r?.hour_key) continue;
      map.set(`${r.source}|${r.device_id}|${r.hour_key}`, { ...r });
    }
    // Somma delta pendenti in RAM
    for (const r of this.pendingHourly.values()) {
      if (r.date_key < startDate || r.date_key > endDate) continue;
      const k = `${r.source}|${r.device_id}|${r.hour_key}`;
      const prev = map.get(k);
      if (!prev) {
        map.set(k, { ...r });
      } else {
        const totSamples = (Number(prev.samples_count) || 0) + (Number(r.samples_count) || 0);
        prev.avg_w = totSamples > 0
          ? (((Number(prev.avg_w) || 0) * (Number(prev.samples_count) || 0)) + ((Number(r.avg_w) || 0) * (Number(r.samples_count) || 0))) / totSamples
          : (Number(prev.avg_w) || 0);
        prev.kwh = (Number(prev.kwh) || 0) + (Number(r.kwh) || 0);
        prev.cost_eur = (Number(prev.cost_eur) || 0) + (Number(r.cost_eur) || 0);
        prev.peak_w = Math.max(Number(prev.peak_w) || 0, Number(r.peak_w) || 0);
        prev.samples_count = totSamples;
      }
    }
    return Array.from(map.values());
  }

  _mergeDailyWithArchiveAndPending(dbDaily, archDaily, mergedHourly, startDate, endDate) {
    const map = new Map();
    for (const r of archDaily) {
      if (!r?.source || !r?.device_id || !r?.date_key) continue;
      map.set(`${r.source}|${r.device_id}|${r.date_key}`, { ...r });
    }
    for (const r of dbDaily) {
      if (!r?.source || !r?.device_id || !r?.date_key) continue;
      map.set(`${r.source}|${r.device_id}|${r.date_key}`, { ...r });
    }
    // Integra eventuali delta pendenti odierni in RAM non ancora flushati in daily
    for (const r of this.pendingHourly.values()) {
      if (r.date_key < startDate || r.date_key > endDate) continue;
      const k = `${r.source}|${r.device_id}|${r.date_key}`;
      const prev = map.get(k);
      if (!prev) {
        map.set(k, {
          source: r.source,
          device_id: r.device_id,
          date_key: r.date_key,
          device_name: r.device_name,
          room: r.room || '',
          kwh: Number(r.kwh) || 0,
          kwh_f1: r.tariff_band === 'F1' ? (Number(r.kwh) || 0) : 0,
          kwh_f2: r.tariff_band === 'F2' ? (Number(r.kwh) || 0) : 0,
          kwh_f3: r.tariff_band === 'F3' ? (Number(r.kwh) || 0) : 0,
          peak_w: Number(r.peak_w) || 0,
          min_w: Number(r.min_w) || 0,
          avg_w: Number(r.avg_w) || 0,
          cost_eur: Number(r.cost_eur) || 0,
          is_always_on: r.is_always_on ? 1 : 0,
          include_in_house_sum: r.include_in_house_sum === 0 ? 0 : 1,
          reconciled_source: 'samples'
        });
      } else {
        const kwh = Number(r.kwh) || 0;
        prev.kwh = (Number(prev.kwh) || 0) + kwh;
        if (r.tariff_band === 'F1') prev.kwh_f1 = (Number(prev.kwh_f1) || 0) + kwh;
        else if (r.tariff_band === 'F3') prev.kwh_f3 = (Number(prev.kwh_f3) || 0) + kwh;
        else prev.kwh_f2 = (Number(prev.kwh_f2) || 0) + kwh;
        prev.cost_eur = (Number(prev.cost_eur) || 0) + (Number(r.cost_eur) || 0);
        prev.peak_w = Math.max(Number(prev.peak_w) || 0, Number(r.peak_w) || 0);
      }
    }
    return Array.from(map.values());
  }

  _normalizeDailyRowBands(row) {
    const kwh = Math.max(0, Number(row?.kwh) || 0);
    let f1 = Math.max(0, Number(row?.kwh_f1) || 0);
    let f2 = Math.max(0, Number(row?.kwh_f2) || 0);
    let f3 = Math.max(0, Number(row?.kwh_f3) || 0);
    const sum = f1 + f2 + f3;
    if (kwh <= 0) return { f1: 0, f2: 0, f3: 0 };
    if (sum > 0 && Math.abs(kwh - sum) > 1e-5) {
      const scale = kwh / sum;
      f1 = f1 * scale;
      f2 = f2 * scale;
      f3 = Math.max(0, kwh - f1 - f2);
    } else if (sum <= 0) {
      const p = parseDateKey(row?.date_key);
      const isHolidayOrSunday = p
        ? (new Date(Date.UTC(p.year, p.month - 1, p.day, 12, 0, 0)).getUTCDay() === 0 || isItalianPublicHoliday(p.year, p.month, p.day))
        : false;
      if (isHolidayOrSunday) f3 = kwh;
      else f2 = kwh;
    }
    return { f1, f2, f3 };
  }

  _computeCrossCheck(period, houseDailyRows, wallboxDailyRows) {
    if (!['month', 'year', 'years'].includes(period.timeframe)) {
      return null;
    }

    const startYm = period.startDate.slice(0, 7);
    const endYm = period.endDate.slice(0, 7);

    // Mesi nell'intervallo in formato `${year}-${month}` (1-based)
    const targetMonthKeys = [];
    let curY = Number(startYm.slice(0, 4));
    let curM = Number(startYm.slice(5, 7));
    const endY = Number(endYm.slice(0, 4));
    const endM = Number(endYm.slice(5, 7));
    let guard = 0;
    while ((curY < endY || (curY === endY && curM <= endM)) && guard < 120) {
      targetMonthKeys.push(`${curY}-${curM}`);
      curM += 1;
      if (curM > 12) { curM = 1; curY += 1; }
      guard += 1;
    }

    const bills = this.dolomitiBillsSync && typeof this.dolomitiBillsSync.getFullData === 'function'
      ? (this.dolomitiBillsSync.getFullData()?.electricityBills || [])
      : [];

    let billTotalKwh = 0;
    let isBimonthlySplit = false;
    const coveredSet = new Set();

    for (const b of bills) {
      const covered = Array.isArray(b?.monthsCovered) ? b.monthsCovered : [];
      if (covered.length === 0) continue;
      const qty = Number(b.quantityKwh ?? b.quantity ?? 0) || 0;
      const perMonthKwh = qty / covered.length;
      let matchedAny = false;
      for (const mk of covered) {
        if (targetMonthKeys.includes(mk)) {
          billTotalKwh += perMonthKwh;
          coveredSet.add(mk);
          matchedAny = true;
        }
      }
      if (matchedAny && covered.length > 1) {
        // Verifica se almeno un mese della bolletta è fuori dal periodo (tipico caso vista Mese su bolletta bimestrale)
        const outsideCount = covered.filter((mk) => !targetMonthKeys.includes(mk)).length;
        if (outsideCount > 0) isBimonthlySplit = true;
      }
    }

    const coveredMonths = targetMonthKeys.filter((mk) => coveredSet.has(mk));
    const uncoveredMonths = targetMonthKeys.filter((mk) => !coveredSet.has(mk));

    // Wallbox kWh nel periodo: preferisci monthlySummaries certificati PDF per i mesi presenti, altrimenti somma righe live
    const wbHist = this.wallboxSync && typeof this.wallboxSync.getHistoryData === 'function'
      ? this.wallboxSync.getHistoryData({ year: 'all', month: 'all', limit: 300 })
      : { monthlySummaries: [] };
    const wbMonthly = Array.isArray(wbHist?.monthlySummaries) ? wbHist.monthlySummaries : [];
    const wbPdfByYm = new Map();
    for (const m of wbMonthly) {
      const mk = `${m.year}-${m.monthIndex}`;
      wbPdfByYm.set(mk, (wbPdfByYm.get(mk) || 0) + (Number(m.energyKwh) || 0));
    }

    const wbLiveByYm = new Map();
    for (const r of wallboxDailyRows) {
      const y = Number(String(r.date_key).slice(0, 4));
      const m = Number(String(r.date_key).slice(5, 7));
      const mk = `${y}-${m}`;
      wbLiveByYm.set(mk, (wbLiveByYm.get(mk) || 0) + (Number(r.kwh) || 0));
    }

    let wallboxKwh = 0;
    for (const mk of targetMonthKeys) {
      const pdfVal = wbPdfByYm.get(mk) || 0;
      const liveVal = wbLiveByYm.get(mk) || 0;
      wallboxKwh += Math.max(pdfVal, liveVal);
    }

    // Somma dei soli misuratori casa con includeInHouseSum !== false (mai Wallbox)
    let monitoredHouseKwh = 0;
    for (const r of houseDailyRows) {
      if (isRowIncludedInHouseSum(r)) {
        monitoredHouseKwh += Number(r.kwh) || 0;
      }
    }

    const realHouseKwh = Math.max(0, +(billTotalKwh - wallboxKwh).toFixed(2));
    const monitoredRounded = +monitoredHouseKwh.toFixed(2);
    const unmonitoredHouseKwh = Math.max(0, +(realHouseKwh - monitoredRounded).toFixed(2));
    const coveragePercent = realHouseKwh > 0
      ? Math.min(100, Math.round((monitoredRounded / realHouseKwh) * 100))
      : 0;

    return {
      billTotalKwh: +billTotalKwh.toFixed(2),
      wallboxKwh: +wallboxKwh.toFixed(2),
      realHouseKwh,
      monitoredHouseKwh: monitoredRounded,
      unmonitoredHouseKwh,
      coveragePercent,
      unmonitoredHint: 'Piano a induzione, luci LED Hue e rete/router',
      isBimonthlySplit,
      hasBillsData: coveredMonths.length > 0,
      coveredMonths,
      uncoveredMonths
    };
  }

  async getAnalytics({ timeframe = 'day', date = null, includeWallbox = false } = {}) {
    this._ensureDeps();
    const period = this._resolvePeriod(timeframe, date);
    const retentionDays = this.archiver?.retentionDays || 60;
    const cutoffDateKey = this.archiver && typeof this.archiver.getCutoffDateKey === 'function'
      ? this.archiver.getCutoffDateKey(retentionDays)
      : '1970-01-01';

    const needHourly = period.timeframe === 'day' || period.timeframe === 'week' || period.timeframe === 'month';

    const [dbHourly, dbDaily] = await Promise.all([
      needHourly ? this.db.queryElectricityHourly({ startDate: period.startDate, endDate: period.endDate }) : Promise.resolve([]),
      this.db.queryElectricityDaily({ startDate: period.startDate, endDate: period.endDate })
    ]);

    let archRes = { dailyRows: [], hourlyRows: [], archivedDatesUsed: [] };
    if (this.archiver && typeof this.archiver.queryArchivedRange === 'function' && period.startDate <= cutoffDateKey) {
      archRes = this.archiver.queryArchivedRange({
        startDate: period.startDate,
        endDate: period.endDate,
        needHourly
      });
    }

    const mergedHourly = needHourly
      ? this._mergeHourlyWithArchiveAndPending(dbHourly, archRes.hourlyRows || [], period.startDate, period.endDate)
      : [];
    const mergedDaily = this._mergeDailyWithArchiveAndPending(dbDaily, archRes.dailyRows || [], mergedHourly, period.startDate, period.endDate);

    const archivedDaysCount = Array.isArray(archRes.archivedDatesUsed) ? archRes.archivedDatesUsed.length : 0;
    const archiveInfo = {
      usedArchive: archivedDaysCount > 0,
      archivedDaysCount,
      retentionDays
    };

    const houseDailyRows = mergedDaily.filter((r) => isRowIncludedInHouseSum(r));
    const wallboxDailyRows = mergedDaily.filter((r) => r.source === 'wallbox');
    const houseHourlyRows = mergedHourly.filter((r) => isRowIncludedInHouseSum(r));
    const wallboxHourlyRows = mergedHourly.filter((r) => r.source === 'wallbox');

    // KPIs
    let totalHouseKwh = 0;
    let totalHouseCostEur = 0;
    let wallboxKwh = 0;
    let wallboxCostEur = 0;
    let peakW = 0;
    let peakAt = null;
    const activeSensors = new Set();

    for (const r of houseDailyRows) {
      totalHouseKwh += Number(r.kwh) || 0;
      totalHouseCostEur += Number(r.cost_eur) || 0;
      if ((Number(r.kwh) || 0) > 0 || (Number(r.peak_w) || 0) > 0) {
        activeSensors.add(`${r.source}|${r.device_id}`);
      }
      if ((Number(r.peak_w) || 0) > peakW) {
        peakW = Number(r.peak_w) || 0;
        peakAt = r.date_key;
      }
    }
    for (const r of houseHourlyRows) {
      if ((Number(r.peak_w) || 0) >= peakW && (Number(r.peak_w) || 0) > 0) {
        peakW = Number(r.peak_w) || 0;
        peakAt = r.hour_key;
      }
    }
    for (const r of wallboxDailyRows) {
      wallboxKwh += Number(r.kwh) || 0;
      wallboxCostEur += Number(r.cost_eur) || 0;
    }

    const displayTotalKwh = includeWallbox ? (totalHouseKwh + wallboxKwh) : totalHouseKwh;
    const displayTotalCostEur = includeWallbox ? (totalHouseCostEur + wallboxCostEur) : totalHouseCostEur;
    const uniqueDaysCount = Math.max(1, new Set(houseDailyRows.map((r) => r.date_key)).size);

    // Costruzione bucket asse X per series
    const buckets = [];
    if (period.timeframe === 'day') {
      for (let h = 0; h < 24; h++) {
        const hh = String(h).padStart(2, '0');
        buckets.push({ key: `${period.startDate} ${hh}:00`, label: `${hh}:00` });
      }
    } else if (period.timeframe === 'week') {
      for (let i = 0; i < 7; i++) {
        const dk = addDaysToDateKey(period.startDate, i);
        const p = parseDateKey(dk);
        const dow = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
        buckets.push({ key: dk, label: `${WEEKDAY_SHORT_IT[dow]} ${p.day}` });
      }
    } else if (period.timeframe === 'month') {
      const p = parseDateKey(period.startDate);
      const dim = getDaysInMonth(p.year, p.month);
      const ym = period.startDate.slice(0, 7);
      for (let d = 1; d <= dim; d++) {
        const dd = String(d).padStart(2, '0');
        buckets.push({ key: `${ym}-${dd}`, label: String(d) });
      }
    } else if (period.timeframe === 'year') {
      const y = period.startDate.slice(0, 4);
      for (let m = 1; m <= 12; m++) {
        const mm = String(m).padStart(2, '0');
        buckets.push({ key: `${y}-${mm}`, label: MONTH_SHORT_IT[m - 1] });
      }
    } else {
      const yearsSet = new Set(mergedDaily.map((r) => String(r.date_key).slice(0, 4)).filter((y) => /^\d{4}$/.test(y)));
      if (yearsSet.size === 0) yearsSet.add(String(new Date(this.nowFn()).getUTCFullYear()));
      for (const y of Array.from(yearsSet).sort()) {
        buckets.push({ key: y, label: y });
      }
    }

    const bucketIndex = new Map(buckets.map((b, idx) => [b.key, idx]));
    const bucketKeyForRow = (row) => {
      if (period.timeframe === 'day') return row.hour_key;
      if (period.timeframe === 'week' || period.timeframe === 'month') return row.date_key;
      if (period.timeframe === 'year') return String(row.date_key).slice(0, 7);
      return String(row.date_key).slice(0, 4);
    };

    const deviceSeriesMap = new Map();
    const byBand = {
      F1: new Array(buckets.length).fill(0),
      F2: new Array(buckets.length).fill(0),
      F3: new Array(buckets.length).fill(0)
    };
    const wallboxSeries = new Array(buckets.length).fill(0);
    const peakSeries = new Array(buckets.length).fill(0);

    const sourceForSeries = period.timeframe === 'day' ? houseHourlyRows : houseDailyRows;
    const wbSourceForSeries = period.timeframe === 'day' ? wallboxHourlyRows : wallboxDailyRows;

    for (const r of sourceForSeries) {
      const idx = bucketIndex.get(bucketKeyForRow(r));
      if (idx === undefined) continue;
      const devKey = `${r.source}|${r.device_id}`;
      let devEntry = deviceSeriesMap.get(devKey);
      if (!devEntry) {
        devEntry = {
          deviceId: r.device_id,
          name: r.device_name || r.device_id,
          source: r.source,
          data: new Array(buckets.length).fill(0)
        };
        deviceSeriesMap.set(devKey, devEntry);
      }
      const kwh = Number(r.kwh) || 0;
      devEntry.data[idx] += kwh;
      peakSeries[idx] = Math.max(peakSeries[idx], Number(r.peak_w) || 0);

      if (period.timeframe === 'day') {
        const band = ['F1', 'F2', 'F3'].includes(r.tariff_band) ? r.tariff_band : 'F2';
        byBand[band][idx] += kwh;
      } else {
        const nb = this._normalizeDailyRowBands(r);
        byBand.F1[idx] += nb.f1;
        byBand.F2[idx] += nb.f2;
        byBand.F3[idx] += nb.f3;
      }
    }

    for (const r of wbSourceForSeries) {
      const idx = bucketIndex.get(bucketKeyForRow(r));
      if (idx === undefined) continue;
      wallboxSeries[idx] += Number(r.kwh) || 0;
    }

    const roundArr = (arr, dec = 3) => arr.map((v) => +v.toFixed(dec));

    // Profilo Orario "Picchi & Quiete" (00..23)
    const hourBuckets = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      totalKwh: 0,
      peakW: 0,
      weightedSumW: 0,
      totalSamples: 0,
      days: new Set()
    }));
    const quietDeviceDayW = new Map(); // hour 01..05 -> Map(devKey -> { sumW, samples, isAlwaysOn })

    for (const r of houseHourlyRows) {
      const h = Number(r.hour_num);
      if (!Number.isInteger(h) || h < 0 || h > 23) continue;
      const b = hourBuckets[h];
      const samples = Math.max(1, Number(r.samples_count) || 1);
      const avgW = Number(r.avg_w) || ((Number(r.kwh) || 0) * 1000);
      b.totalKwh += Number(r.kwh) || 0;
      b.peakW = Math.max(b.peakW, Number(r.peak_w) || 0);
      b.weightedSumW += avgW * samples;
      b.totalSamples += samples;
      b.days.add(r.date_key);

      if (h >= 1 && h <= 5) {
        const dk = `${r.source}|${r.device_id}`;
        let dAcc = quietDeviceDayW.get(dk);
        if (!dAcc) {
          dAcc = { sumW: 0, samples: 0, isAlwaysOn: Boolean(r.is_always_on) };
          quietDeviceDayW.set(dk, dAcc);
        }
        dAcc.sumW += avgW * samples;
        dAcc.samples += samples;
        if (r.is_always_on) dAcc.isAlwaysOn = true;
      }
    }

    const hoursProfile = hourBuckets.map((b) => {
      const dayCount = Math.max(1, b.days.size);
      const avgW = b.totalSamples > 0 ? +(b.weightedSumW / b.totalSamples).toFixed(1) : 0;
      const avgKwh = +(b.totalKwh / dayCount).toFixed(3);
      return {
        hour: b.hour,
        avgW,
        peakW: Math.round(b.peakW),
        avgKwh
      };
    });

    const peakHours = [...hoursProfile]
      .sort((a, b) => b.avgW - a.avgW)
      .slice(0, 3)
      .filter((h) => h.avgW > 0)
      .map((h) => h.hour);

    let essentialAlwaysOnW = 0;
    let compressibleStandbyW = 0;
    for (const dAcc of quietDeviceDayW.values()) {
      const devAvgW = dAcc.samples > 0 ? dAcc.sumW / dAcc.samples : 0;
      if (dAcc.isAlwaysOn) essentialAlwaysOnW += devAvgW;
      else compressibleStandbyW += devAvgW;
    }
    const totalBaseloadW = essentialAlwaysOnW + compressibleStandbyW;
    const effTariffs = this._getEffectiveTariffsFallback();
    const baseRate = Number(effTariffs.baseRate || effTariffs.F2 || 0.24);
    const toAnnualEur = (w) => +(((w * 24 * 365) / 1000) * baseRate).toFixed(2);

    // Breakdown fasce & Simulatore Risparmio F3 (solo carichi differibili)
    let f1Kwh = 0;
    let f2Kwh = 0;
    let f3Kwh = 0;
    let shiftableKwh = 0;

    for (const r of houseDailyRows) {
      const nb = this._normalizeDailyRowBands(r);
      f1Kwh += nb.f1;
      f2Kwh += nb.f2;
      f3Kwh += nb.f3;
      if (isShiftableDeviceName(r.device_name)) {
        shiftableKwh += nb.f1 + nb.f2;
      }
    }

    const totalBandKwh = f1Kwh + f2Kwh + f3Kwh;
    const f1Rate = Number(effTariffs.F1 || 0.25);
    const f2Rate = Number(effTariffs.F2 || 0.24);
    const f3Rate = Number(effTariffs.F3 || 0.21);
    const avgF1F2Rate = (f1Rate + f2Rate) / 2;
    const scaleToYear = 365 / uniqueDaysCount;
    const shiftToF3AnnualSavingsEur = shiftableKwh > 0 && avgF1F2Rate > f3Rate
      ? +(shiftableKwh * scaleToYear * (avgF1F2Rate - f3Rate)).toFixed(2)
      : 0;

    // Classifica Top Dispositivi
    const topDevMap = new Map();
    const rowsForRanking = includeWallbox ? [...houseDailyRows, ...wallboxDailyRows] : houseDailyRows;
    for (const r of rowsForRanking) {
      const k = `${r.source}|${r.device_id}`;
      let d = topDevMap.get(k);
      if (!d) {
        d = {
          deviceId: r.device_id,
          name: r.device_name || r.device_id,
          room: r.room || '',
          source: r.source,
          kwh: 0,
          costEur: 0,
          peakW: 0,
          isAlwaysOn: Boolean(r.is_always_on),
          isWallbox: r.source === 'wallbox'
        };
        topDevMap.set(k, d);
      }
      d.kwh += Number(r.kwh) || 0;
      d.costEur += Number(r.cost_eur) || 0;
      d.peakW = Math.max(d.peakW, Number(r.peak_w) || 0);
    }

    const topDevices = Array.from(topDevMap.values())
      .map((d) => ({
        ...d,
        kwh: +d.kwh.toFixed(3),
        costEur: +d.costEur.toFixed(2),
        peakW: Math.round(d.peakW),
        sharePercent: displayTotalKwh > 0 ? +((d.kwh / displayTotalKwh) * 100).toFixed(1) : 0
      }))
      .sort((a, b) => b.kwh - a.kwh);

    const crossCheck = this._computeCrossCheck(period, houseDailyRows, wallboxDailyRows);

    return {
      period,
      archiveInfo,
      kpis: {
        totalKwh: +displayTotalKwh.toFixed(3),
        totalCostEur: +displayTotalCostEur.toFixed(2),
        avgDailyKwh: +(displayTotalKwh / uniqueDaysCount).toFixed(2),
        peakW: Math.round(peakW),
        peakAt,
        activeSensorsCount: activeSensors.size,
        wallboxKwh: +wallboxKwh.toFixed(3),
        wallboxCostEur: +wallboxCostEur.toFixed(2)
      },
      series: {
        labels: buckets.map((b) => b.label),
        byDevice: Array.from(deviceSeriesMap.values()).map((d) => ({
          ...d,
          data: roundArr(d.data, 3)
        })),
        byBand: {
          F1: roundArr(byBand.F1, 3),
          F2: roundArr(byBand.F2, 3),
          F3: roundArr(byBand.F3, 3)
        },
        wallboxSeries: includeWallbox ? roundArr(wallboxSeries, 3) : [],
        peakW: roundArr(peakSeries, 0)
      },
      hourlyProfile: {
        hours: hoursProfile,
        quietHours: '01:00–05:00',
        peakHours,
        baseload: {
          totalW: +totalBaseloadW.toFixed(1),
          totalAnnualEur: toAnnualEur(totalBaseloadW),
          essentialAlwaysOnW: +essentialAlwaysOnW.toFixed(1),
          essentialAnnualEur: toAnnualEur(essentialAlwaysOnW),
          compressibleStandbyW: +compressibleStandbyW.toFixed(1),
          compressibleAnnualEur: toAnnualEur(compressibleStandbyW)
        }
      },
      tariffBreakdown: {
        F1: {
          kwh: +f1Kwh.toFixed(3),
          pct: totalBandKwh > 0 ? +((f1Kwh / totalBandKwh) * 100).toFixed(1) : 0,
          eur: +(f1Kwh * f1Rate).toFixed(2)
        },
        F2: {
          kwh: +f2Kwh.toFixed(3),
          pct: totalBandKwh > 0 ? +((f2Kwh / totalBandKwh) * 100).toFixed(1) : 0,
          eur: +(f2Kwh * f2Rate).toFixed(2)
        },
        F3: {
          kwh: +f3Kwh.toFixed(3),
          pct: totalBandKwh > 0 ? +((f3Kwh / totalBandKwh) * 100).toFixed(1) : 0,
          eur: +(f3Kwh * f3Rate).toFixed(2)
        },
        shiftableKwh: +shiftableKwh.toFixed(3),
        shiftToF3AnnualSavingsEur
      },
      topDevices,
      crossCheck
    };
  }

  async _queryMergedDailyRange(startDate, endDate) {
    const retentionDays = this.archiver?.retentionDays || 60;
    const cutoffDateKey = this.archiver && typeof this.archiver.getCutoffDateKey === 'function'
      ? this.archiver.getCutoffDateKey(retentionDays)
      : '1970-01-01';

    const dbDaily = (this.db && typeof this.db.queryElectricityDaily === 'function')
      ? await this.db.queryElectricityDaily({ startDate, endDate })
      : [];
    let archDaily = [];
    if (this.archiver && typeof this.archiver.queryArchivedRange === 'function' && startDate <= cutoffDateKey) {
      const archRes = this.archiver.queryArchivedRange({ startDate, endDate, needHourly: false });
      archDaily = archRes?.dailyRows || [];
    }
    return this._mergeDailyWithArchiveAndPending(dbDaily, archDaily, [], startDate, endDate);
  }

  /**
   * Restituisce la serie storica giornaliera di un singolo dispositivo (DB/cache + archivio + delta pendenti oggi).
   */
  async getDeviceDailySeries(source, deviceId, days = 30) {
    this._ensureDeps();
    const cleanSource = String(source || '').trim();
    const cleanId = String(deviceId || '').trim();
    if (!cleanSource || !cleanId) return [];

    const todayKey = getRomeDateTimeParts(new Date(this.nowFn())).dateKey;
    const safeDays = Number.isFinite(Number(days)) && Number(days) > 0
      ? Math.min(3650, Math.floor(Number(days)))
      : 30;
    const startDate = addDaysToDateKey(todayKey, -(safeDays - 1));

    const mergedDaily = await this._queryMergedDailyRange(startDate, todayKey);
    const byDate = new Map();

    for (const row of mergedDaily) {
      if (String(row?.source || '') !== cleanSource || String(row?.device_id || '') !== cleanId) continue;
      const dateKey = String(row?.date_key || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
      const prev = byDate.get(dateKey) || { date: dateKey, kwh: 0, costEur: 0 };
      prev.kwh += Number(row.kwh) || 0;
      prev.costEur += Number(row.cost_eur) || 0;
      byDate.set(dateKey, prev);
    }

    return Array.from(byDate.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((item) => ({
        date: item.date,
        wh: Math.round(item.kwh * 1000),
        kwh: +item.kwh.toFixed(3),
        costEur: +item.costEur.toFixed(2)
      }));
  }

  _buildBoschGasMaps(boschHistory = null) {
    const hist = boschHistory && typeof boschHistory === 'object' ? boschHistory : {};
    const defaultTariff = Number(hist?.totals?.dolomitiTariffEurPerSmc) || 0.87;

    const byDate = new Map();
    const dailyArr = Array.isArray(hist.daily) ? hist.daily : [];
    for (const d of dailyArr) {
      const dk = normalizeBoschDateKey(d?.date);
      if (!dk) continue;
      const m3 = Number(d.gasTotal ?? ((Number(d.gasHeating) || 0) + (Number(d.gasDhw) || 0))) || 0;
      const tariff = Number(d.tariffEurPerSmc) || defaultTariff;
      const costEur = d.costEur !== undefined && d.costEur !== null
        ? (Number(d.costEur) || 0)
        : +(m3 * tariff).toFixed(2);
      byDate.set(dk, { dateKey: dk, m3, costEur, tariffEurPerSmc: tariff });
    }

    const byMonth = new Map();
    const monthlyArr = Array.isArray(hist.monthly) ? hist.monthly : [];
    for (const m of monthlyArr) {
      const ym = m?.yearMonth || (m?.year && m?.month ? `${m.year}-${String(m.month).padStart(2, '0')}` : null);
      if (!ym) continue;
      const m3 = Number(m.gasTotal ?? ((Number(m.gasHeating) || 0) + (Number(m.gasDhw) || 0))) || 0;
      const tariff = Number(m.tariffEurPerSmc) || defaultTariff;
      const costEur = m.costEur !== undefined && m.costEur !== null
        ? (Number(m.costEur) || 0)
        : +(m3 * tariff).toFixed(2);
      byMonth.set(ym, { yearMonth: ym, m3, costEur, tariffEurPerSmc: tariff });
    }
    if (byMonth.size === 0 && byDate.size > 0) {
      for (const d of byDate.values()) {
        const ym = d.dateKey.slice(0, 7);
        const prev = byMonth.get(ym) || { yearMonth: ym, m3: 0, costEur: 0, tariffEurPerSmc: d.tariffEurPerSmc };
        prev.m3 += d.m3;
        prev.costEur += d.costEur;
        byMonth.set(ym, prev);
      }
    }

    const byYear = new Map();
    const yearlyArr = Array.isArray(hist.yearly) ? hist.yearly : [];
    for (const y of yearlyArr) {
      const yr = y?.year ? String(y.year) : null;
      if (!yr) continue;
      const m3 = Number(y.gasTotal ?? ((Number(y.gasHeating) || 0) + (Number(y.gasDhw) || 0))) || 0;
      const costEur = y.costEur !== undefined && y.costEur !== null
        ? (Number(y.costEur) || 0)
        : +(m3 * defaultTariff).toFixed(2);
      byYear.set(yr, { year: yr, m3, costEur });
    }
    if (byYear.size === 0 && byMonth.size > 0) {
      for (const m of byMonth.values()) {
        const yr = m.yearMonth.slice(0, 4);
        const prev = byYear.get(yr) || { year: yr, m3: 0, costEur: 0 };
        prev.m3 += m.m3;
        prev.costEur += m.costEur;
        byYear.set(yr, prev);
      }
    }

    return { defaultTariff, byDate, byMonth, byYear };
  }

  _countWallboxSessions(period, { todayKey, year, month }) {
    if (!this.wallboxSync || typeof this.wallboxSync.getHistoryData !== 'function') return 0;
    const wbHist = this.wallboxSync.getHistoryData({ year: 'all', month: 'all', limit: 300 });
    const sessions = Array.isArray(wbHist?.sessions) ? wbHist.sessions : [];
    const monthly = Array.isArray(wbHist?.monthlySummaries) ? wbHist.monthlySummaries : [];

    if (period === 'today') {
      return sessions.filter((s) => {
        const dk = normalizeBoschDateKey(s.date_key || s.date) || String(s.startTime || s.startedAt || '').slice(0, 10);
        return dk === todayKey;
      }).length;
    }
    if (period === 'month') {
      const mRow = monthly.find((m) => Number(m.year) === year && Number(m.monthIndex) === month);
      if (mRow && typeof mRow.sessionsCount === 'number') return mRow.sessionsCount;
      return sessions.filter((s) => Number(s.year) === year && Number(s.month) === month).length;
    }
    const ySum = monthly
      .filter((m) => Number(m.year) === year)
      .reduce((acc, m) => acc + (Number(m.sessionsCount) || 0), 0);
    if (ySum > 0) return ySum;
    return sessions.filter((s) => Number(s.year) === year).length;
  }

  /**
   * Aggregatore unificato per Panoramica Consumi (#275):
   * unisce Gas Bosch, Elettricità Casa (#243), Wallbox EV e Cross-Check Bollette.
   */
  async getUnifiedOverview({
    period = 'today',
    includeWallbox = false,
    boschHistory = null,
    nowDate = new Date()
  } = {}) {
    this._ensureDeps();
    const safePeriod = ['today', 'month', 'year'].includes(period) ? period : 'today';
    const refNow = nowDate instanceof Date ? nowDate : new Date(nowDate);
    const rome = getRomeDateTimeParts(refNow);
    const todayKey = rome.dateKey;
    const curYear = rome.year;
    const curMonth = rome.month;
    const curYm = todayKey.slice(0, 7);
    const curY = String(curYear);

    const gasMaps = this._buildBoschGasMaps(boschHistory);
    const timeframeMap = { today: 'day', month: 'month', year: 'year' };
    const curAnalytics = await this.getAnalytics({
      timeframe: timeframeMap[safePeriod],
      date: todayKey,
      includeWallbox: Boolean(includeWallbox)
    });

    // Periodo precedente per delta %
    let prevDateKey;
    if (safePeriod === 'today') {
      prevDateKey = addDaysToDateKey(todayKey, -1);
    } else if (safePeriod === 'month') {
      const prevM = curMonth === 1 ? 12 : curMonth - 1;
      const prevY = curMonth === 1 ? curYear - 1 : curYear;
      prevDateKey = `${prevY}-${String(prevM).padStart(2, '0')}-01`;
    } else {
      prevDateKey = `${curYear - 1}-01-01`;
    }
    const prevAnalytics = await this.getAnalytics({
      timeframe: timeframeMap[safePeriod],
      date: prevDateKey,
      includeWallbox: Boolean(includeWallbox)
    });

    // Gas del periodo corrente & precedente
    let gas = {
      m3: 0,
      costEur: 0,
      tariffEurPerSmc: gasMaps.defaultTariff,
      dateLabel: 'Nessun dato Bosch',
      isFallbackDate: false
    };
    let prevGasCostEur = 0;

    if (safePeriod === 'today') {
      const exact = gasMaps.byDate.get(todayKey);
      if (exact) {
        gas = {
          m3: +exact.m3.toFixed(2),
          costEur: +exact.costEur.toFixed(2),
          tariffEurPerSmc: exact.tariffEurPerSmc,
          dateLabel: 'Oggi',
          isFallbackDate: false
        };
      } else if (gasMaps.byDate.size > 0) {
        const sortedKeys = Array.from(gasMaps.byDate.keys()).sort();
        const pastOrEq = sortedKeys.filter((k) => k <= todayKey);
        const fbKey = pastOrEq.length > 0 ? pastOrEq[pastOrEq.length - 1] : sortedKeys[sortedKeys.length - 1];
        const fb = gasMaps.byDate.get(fbKey);
        const [, mm, dd] = fbKey.split('-');
        gas = {
          m3: +fb.m3.toFixed(2),
          costEur: +fb.costEur.toFixed(2),
          tariffEurPerSmc: fb.tariffEurPerSmc,
          dateLabel: `Ultimo giorno Bosch: ${dd}/${mm}`,
          isFallbackDate: true
        };
      }
      prevGasCostEur = gasMaps.byDate.get(prevDateKey)?.costEur || 0;
    } else if (safePeriod === 'month') {
      let sumM3 = 0;
      let sumCost = 0;
      let hasDaily = false;
      for (const [dk, rec] of gasMaps.byDate.entries()) {
        if (dk.startsWith(curYm)) {
          sumM3 += rec.m3;
          sumCost += rec.costEur;
          hasDaily = true;
        }
      }
      const mRec = hasDaily ? { m3: sumM3, costEur: sumCost } : gasMaps.byMonth.get(curYm);
      if (mRec) {
        gas = {
          m3: +mRec.m3.toFixed(2),
          costEur: +mRec.costEur.toFixed(2),
          tariffEurPerSmc: gasMaps.defaultTariff,
          dateLabel: `${MONTH_NAMES_IT[curMonth - 1]} ${curYear}`,
          isFallbackDate: false
        };
      }
      const prevYm = prevDateKey.slice(0, 7);
      prevGasCostEur = gasMaps.byMonth.get(prevYm)?.costEur || 0;
    } else {
      let sumM3 = 0;
      let sumCost = 0;
      let hasMonthly = false;
      for (const [ym, rec] of gasMaps.byMonth.entries()) {
        if (ym.startsWith(curY)) {
          sumM3 += rec.m3;
          sumCost += rec.costEur;
          hasMonthly = true;
        }
      }
      const yRec = hasMonthly ? { m3: sumM3, costEur: sumCost } : gasMaps.byYear.get(curY);
      if (yRec) {
        gas = {
          m3: +yRec.m3.toFixed(2),
          costEur: +yRec.costEur.toFixed(2),
          tariffEurPerSmc: gasMaps.defaultTariff,
          dateLabel: curY,
          isFallbackDate: false
        };
      }
      prevGasCostEur = gasMaps.byYear.get(String(curYear - 1))?.costEur || 0;
    }

    // Elettricità Casa + Wallbox separati
    const wbKwh = Number(curAnalytics.kpis.wallboxKwh) || 0;
    const wbCostEur = Number(curAnalytics.kpis.wallboxCostEur) || 0;
    const houseKwh = includeWallbox
      ? Math.max(0, +(curAnalytics.kpis.totalKwh - wbKwh).toFixed(3))
      : Number(curAnalytics.kpis.totalKwh) || 0;
    const houseCostEur = includeWallbox
      ? Math.max(0, +(curAnalytics.kpis.totalCostEur - wbCostEur).toFixed(2))
      : Number(curAnalytics.kpis.totalCostEur) || 0;

    const tb = curAnalytics.tariffBreakdown || {};
    const bandEntries = ['F1', 'F2', 'F3'].map((b) => ({ band: b, kwh: Number(tb[b]?.kwh) || 0 }));
    bandEntries.sort((a, b) => b.kwh - a.kwh);
    const dominantBand = bandEntries[0]?.kwh > 0 ? bandEntries[0].band : 'F2';

    const electricityHouse = {
      kwh: +houseKwh.toFixed(3),
      costEur: +houseCostEur.toFixed(2),
      dominantBand,
      peakW: Number(curAnalytics.kpis.peakW) || 0,
      baseloadW: Number(curAnalytics.hourlyProfile?.baseload?.totalW) || 0,
      baseloadAnnualEur: Number(curAnalytics.hourlyProfile?.baseload?.totalAnnualEur) || 0,
      shiftToF3AnnualSavingsEur: Number(tb.shiftToF3AnnualSavingsEur) || 0,
      topDevices: (curAnalytics.topDevices || []).filter((d) => !d.isWallbox).slice(0, 3)
    };

    const wallbox = {
      kwh: +wbKwh.toFixed(3),
      costEur: +wbCostEur.toFixed(2),
      sessionsCount: this._countWallboxSessions(safePeriod, { todayKey, year: curYear, month: curMonth })
    };

    // Totali & Delta %
    const activeWbCost = includeWallbox ? wallbox.costEur : 0;
    const totalCostEur = +(gas.costEur + electricityHouse.costEur + activeWbCost).toFixed(2);
    const prevElecAndWbCost = Number(prevAnalytics.kpis.totalCostEur) || 0;
    const prevTotalCostEur = +(prevGasCostEur + prevElecAndWbCost).toFixed(2);
    const deltaPercent = prevTotalCostEur > 0
      ? +(((totalCostEur - prevTotalCostEur) / prevTotalCostEur) * 100).toFixed(1)
      : null;

    let gasPct = 0;
    let elecPct = 0;
    let wallboxPct = 0;
    if (totalCostEur > 0) {
      gasPct = Math.round((gas.costEur / totalCostEur) * 100);
      wallboxPct = includeWallbox ? Math.round((activeWbCost / totalCostEur) * 100) : 0;
      elecPct = Math.max(0, 100 - gasPct - wallboxPct);
    }

    // Grafico allineato in Euro (€)
    const chart = { labels: [], gasEur: [], elecEur: [], wallboxEur: [], subtitle: '' };

    if (safePeriod === 'today') {
      const start7 = addDaysToDateKey(todayKey, -6);
      const rows7 = await this._queryMergedDailyRange(start7, todayKey);
      const elecByDay = new Map();
      const wbByDay = new Map();
      for (const r of rows7) {
        if (r.source === 'wallbox') {
          wbByDay.set(r.date_key, (wbByDay.get(r.date_key) || 0) + (Number(r.cost_eur) || 0));
        } else if (isRowIncludedInHouseSum(r)) {
          elecByDay.set(r.date_key, (elecByDay.get(r.date_key) || 0) + (Number(r.cost_eur) || 0));
        }
      }
      for (let i = 0; i < 7; i++) {
        const dk = addDaysToDateKey(start7, i);
        const [, mm, dd] = dk.split('-');
        chart.labels.push(`${dd}/${mm}`);
        chart.gasEur.push(+(gasMaps.byDate.get(dk)?.costEur || 0).toFixed(2));
        chart.elecEur.push(+(elecByDay.get(dk) || 0).toFixed(2));
        chart.wallboxEur.push(includeWallbox ? +(wbByDay.get(dk) || 0).toFixed(2) : 0);
      }
      chart.subtitle = 'Andamento ultimi 7 giorni (€)';
    } else if (safePeriod === 'month') {
      const dim = getDaysInMonth(curYear, curMonth);
      const startM = `${curYm}-01`;
      const endM = `${curYm}-${String(dim).padStart(2, '0')}`;
      const rowsM = await this._queryMergedDailyRange(startM, endM);
      const elecByDay = new Map();
      const wbByDay = new Map();
      for (const r of rowsM) {
        if (r.source === 'wallbox') {
          wbByDay.set(r.date_key, (wbByDay.get(r.date_key) || 0) + (Number(r.cost_eur) || 0));
        } else if (isRowIncludedInHouseSum(r)) {
          elecByDay.set(r.date_key, (elecByDay.get(r.date_key) || 0) + (Number(r.cost_eur) || 0));
        }
      }
      for (let d = 1; d <= dim; d++) {
        const dd = String(d).padStart(2, '0');
        const dk = `${curYm}-${dd}`;
        chart.labels.push(dd);
        chart.gasEur.push(+(gasMaps.byDate.get(dk)?.costEur || 0).toFixed(2));
        chart.elecEur.push(+(elecByDay.get(dk) || 0).toFixed(2));
        chart.wallboxEur.push(includeWallbox ? +(wbByDay.get(dk) || 0).toFixed(2) : 0);
      }
      chart.subtitle = `Andamento ${MONTH_NAMES_IT[curMonth - 1]} ${curYear} (€)`;
    } else {
      const startY = `${curY}-01-01`;
      const endY = `${curY}-12-31`;
      const rowsY = await this._queryMergedDailyRange(startY, endY);
      const elecByYm = new Map();
      const wbByYm = new Map();
      for (const r of rowsY) {
        const ym = String(r.date_key || '').slice(0, 7);
        if (r.source === 'wallbox') {
          wbByYm.set(ym, (wbByYm.get(ym) || 0) + (Number(r.cost_eur) || 0));
        } else if (isRowIncludedInHouseSum(r)) {
          elecByYm.set(ym, (elecByYm.get(ym) || 0) + (Number(r.cost_eur) || 0));
        }
      }
      for (let m = 1; m <= 12; m++) {
        const ym = `${curY}-${String(m).padStart(2, '0')}`;
        chart.labels.push(MONTH_SHORT_IT[m - 1]);
        chart.gasEur.push(+(gasMaps.byMonth.get(ym)?.costEur || 0).toFixed(2));
        chart.elecEur.push(+(elecByYm.get(ym) || 0).toFixed(2));
        chart.wallboxEur.push(includeWallbox ? +(wbByYm.get(ym) || 0).toFixed(2) : 0);
      }
      chart.subtitle = `Andamento ${curY} (€)`;
    }

    return {
      period: safePeriod,
      includeWallbox: Boolean(includeWallbox),
      gas,
      electricityHouse,
      wallbox,
      totals: {
        totalCostEur,
        prevTotalCostEur,
        deltaPercent,
        gasPct,
        elecPct,
        wallboxPct
      },
      chart,
      tariffBreakdown: tb,
      crossCheck: safePeriod === 'today' ? null : curAnalytics.crossCheck
    };
  }
}

const electricityHistory = new ElectricityHistoryService();
electricityHistory.ElectricityHistoryService = ElectricityHistoryService;
electricityHistory.computeEasterSunday = computeEasterSunday;
electricityHistory.isItalianPublicHoliday = isItalianPublicHoliday;
electricityHistory.getTariffBandForRomeDate = getTariffBandForRomeDate;
electricityHistory.getRomeDateTimeParts = getRomeDateTimeParts;

module.exports = electricityHistory;
