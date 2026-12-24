const fs = require('fs');
const path = require('path');
const defaultDb = require('./db');
const defaultEventBus = require('./event-bus');

const INCIDENTS_DB_KEY = 'load-overload-incidents';
const ARCHIVE_FILE = path.join(__dirname, '..', 'data', 'load-incidents-archive.json');
const RETENTION_DAYS = 60;
const MAX_INCIDENTS = 200;
const TIER_ORDER = { warning: 1, moderate: 2, critical: 3, emergency: 4 };
const DAY_MS = 24 * 60 * 60 * 1000;

function formatDurationShort(ms) {
  const sec = Math.max(0, Math.round(Number(ms || 0) / 1000));
  if (sec >= 3600) return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`;
  if (sec >= 60) return `${Math.floor(sec / 60)}m ${sec % 60}s`;
  return `${sec}s`;
}

function getRomeHour(tsMs) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Rome',
      hour: '2-digit',
      hour12: false
    }).formatToParts(new Date(tsMs));
    const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
    return Number.isFinite(h) ? (h % 24) : 0;
  } catch (_) {
    return new Date(tsMs).getHours();
  }
}

function getRomeDateKey(tsMs) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Rome',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date(tsMs));
  } catch (_) {
    return new Date(tsMs).toISOString().slice(0, 10);
  }
}

function formatShortItDate(dateKey) {
  const parts = String(dateKey || '').split('-');
  if (parts.length !== 3) return String(dateKey || '');
  return `${parts[2]}/${parts[1]}`;
}

function normalizeDeviceEntry(d) {
  if (!d || typeof d !== 'object') return null;
  const id = String(d.id || d.name || '').trim();
  if (!id) return null;
  return {
    id,
    name: String(d.name || id).trim(),
    peakW: Math.max(0, Math.round(Number(d.peakW ?? d.powerW ?? 0))),
    source: d.source ? String(d.source) : 'unknown'
  };
}

function classifyPeakTier(peakHouseW, peakTotalW, cfg = {}) {
  const warnW = Number(cfg.indoorWarningW ?? 2800);
  const shedW = Number(cfg.indoorShedW ?? 3300);
  const critW = Number(cfg.indoorCriticalShedW ?? 4000);
  const emergW = Number(cfg.indoorEmergencyShedW ?? 5300);
  const mainLimitW = Number(cfg.mainBreakerShedW ?? 6000);
  const hw = Number(peakHouseW || 0);
  const tw = Number(peakTotalW || hw);

  if (hw >= emergW || tw >= mainLimitW + 1400) return 'emergency';
  if (hw >= critW || tw >= mainLimitW + 600) return 'critical';
  if (hw >= shedW || tw >= mainLimitW) return 'moderate';
  if (hw >= warnW) return 'warning';
  return 'nominal';
}

function requiredPersistSecondsForTier(tier, cfg = {}) {
  if (tier === 'emergency') return Number(cfg.emergencyPersistSeconds ?? 10);
  if (tier === 'critical') return Number(cfg.persistSeconds ?? 15);
  if (tier === 'moderate') return Number(cfg.moderatePersistSeconds ?? 45);
  return Infinity;
}

class LoadAnalyticsService {
  constructor(options = {}) {
    this.db = options.db || defaultDb;
    this.eventBus = options.eventBus || defaultEventBus;
    this.logger = options.logger || null;
    this.archiveFile = options.archiveFile || ARCHIVE_FILE;
    this.incidents = [];
    this.activeIncident = null;
    this._initialized = false;
  }

  async init(deps = {}) {
    if (deps.db) this.db = deps.db;
    if (deps.eventBus) this.eventBus = deps.eventBus;
    if (deps.logger) this.logger = deps.logger;
    if (deps.archiveFile) this.archiveFile = deps.archiveFile;

    let loaded = [];
    try {
      const saved = await this.db?.get?.(INCIDENTS_DB_KEY);
      if (Array.isArray(saved)) loaded = saved;
    } catch (_) {}

    const cutoffMs = Date.now() - RETENTION_DAYS * DAY_MS;
    this.incidents = loaded
      .filter((item) => item && typeof item === 'object' && Number(item.startedAt || 0) > 0)
      .filter((item) => Number(item.startedAt || 0) >= cutoffMs)
      .sort((a, b) => Number(b.startedAt || 0) - Number(a.startedAt || 0))
      .slice(0, MAX_INCIDENTS);

    this._initialized = true;
    return { count: this.incidents.length };
  }

  _readArchive() {
    try {
      if (!this.archiveFile || !fs.existsSync(this.archiveFile)) return [];
      const raw = fs.readFileSync(this.archiveFile, 'utf8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.incidents) ? parsed.incidents : []);
    } catch (_) {
      return [];
    }
  }

  _appendArchive(expired = []) {
    if (!this.archiveFile || !Array.isArray(expired) || expired.length === 0) return;
    try {
      const existing = this._readArchive();
      const map = new Map();
      for (const item of existing) {
        if (item && item.id) map.set(item.id, item);
      }
      for (const item of expired) {
        if (item && item.id) map.set(item.id, item);
      }
      const merged = Array.from(map.values())
        .sort((a, b) => Number(b.startedAt || 0) - Number(a.startedAt || 0))
        .slice(0, 1000);
      const dir = path.dirname(this.archiveFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.archiveFile, JSON.stringify({ updatedAt: new Date().toISOString(), incidents: merged }, null, 2), 'utf8');
    } catch (_) {}
  }

  _applyRetentionAndCap(nowMs = Date.now()) {
    const cutoffMs = nowMs - RETENTION_DAYS * DAY_MS;
    const kept = [];
    const expired = [];
    for (const item of this.incidents) {
      if (!item || typeof item !== 'object') continue;
      if (Number(item.startedAt || 0) >= cutoffMs) {
        kept.push(item);
      } else {
        expired.push(item);
      }
    }
    kept.sort((a, b) => Number(b.startedAt || 0) - Number(a.startedAt || 0));
    if (kept.length > MAX_INCIDENTS) {
      expired.push(...kept.slice(MAX_INCIDENTS));
      this.incidents = kept.slice(0, MAX_INCIDENTS);
    } else {
      this.incidents = kept;
    }
    if (expired.length > 0) {
      this._appendArchive(expired);
    }
  }

  async _persistIncidents() {
    try {
      await this.db?.set?.(INCIDENTS_DB_KEY, this.incidents, false);
    } catch (_) {}
  }

  _serializeActiveIncident(inc, endedAt) {
    const durationMs = Math.max(0, endedAt - inc.startedAt);
    const devices = Array.from(inc.deviceMap.values())
      .sort((a, b) => b.peakW - a.peakW)
      .slice(0, 10);
    return {
      id: inc.id,
      category: 'overload',
      startedAt: inc.startedAt,
      endedAt,
      durationMs,
      durationSeconds: Math.round(durationMs / 1000),
      durationLabel: formatDurationShort(durationMs),
      maxTier: inc.maxTier,
      peakHouseW: Math.round(inc.peakHouseW),
      peakTotalW: Math.round(inc.peakTotalW),
      peakEvW: Math.round(inc.peakEvW),
      devices,
      actions: inc.actions,
      tierTimeline: inc.tierTimeline
    };
  }

  async observeTick(sample = {}) {
    const nowMs = Number(sample.nowMs) || Date.now();
    const houseW = Math.max(0, Number(sample.houseW || 0));
    const totalW = Math.max(houseW, Number(sample.totalW || houseW));
    const evW = Math.max(0, Number(sample.evW || 0));
    const tier = String(sample.tier || 'nominal').toLowerCase();
    const isElevated = Boolean(TIER_ORDER[tier]);

    if (isElevated) {
      if (!this.activeIncident) {
        this.activeIncident = {
          id: `ovl_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
          category: 'overload',
          startedAt: nowMs,
          maxTier: tier,
          peakHouseW: houseW,
          peakTotalW: totalW,
          peakEvW: evW,
          deviceMap: new Map(),
          actions: [],
          tierTimeline: [{ at: nowMs, tier, houseW: Math.round(houseW), totalW: Math.round(totalW) }]
        };
      } else {
        if ((TIER_ORDER[tier] || 0) > (TIER_ORDER[this.activeIncident.maxTier] || 0)) {
          this.activeIncident.maxTier = tier;
        }
        if (houseW > this.activeIncident.peakHouseW) this.activeIncident.peakHouseW = houseW;
        if (totalW > this.activeIncident.peakTotalW) this.activeIncident.peakTotalW = totalW;
        if (evW > this.activeIncident.peakEvW) this.activeIncident.peakEvW = evW;
        const lastTl = this.activeIncident.tierTimeline[this.activeIncident.tierTimeline.length - 1];
        if (!lastTl || lastTl.tier !== tier) {
          this.activeIncident.tierTimeline.push({ at: nowMs, tier, houseW: Math.round(houseW), totalW: Math.round(totalW) });
          if (this.activeIncident.tierTimeline.length > 20) {
            this.activeIncident.tierTimeline = this.activeIncident.tierTimeline.slice(-20);
          }
        }
      }

      const activeDevices = Array.isArray(sample.activeDevices) ? sample.activeDevices : [];
      for (const raw of activeDevices) {
        const d = normalizeDeviceEntry(raw);
        if (!d) continue;
        const prev = this.activeIncident.deviceMap.get(d.id);
        if (!prev) {
          this.activeIncident.deviceMap.set(d.id, d);
        } else if (d.peakW > prev.peakW) {
          prev.peakW = d.peakW;
        }
      }

      if (sample.shedAction && typeof sample.shedAction === 'object') {
        this.activeIncident.actions.push({ at: nowMs, kind: 'shed', ...sample.shedAction });
      }
      if (sample.wallboxAction && typeof sample.wallboxAction === 'object') {
        this.activeIncident.actions.push({ at: nowMs, kind: 'wallbox', ...sample.wallboxAction });
      }

      return { status: 'active', incidentId: this.activeIncident.id, maxTier: this.activeIncident.maxTier };
    }

    if (this.activeIncident) {
      const closed = this._serializeActiveIncident(this.activeIncident, nowMs);
      this.activeIncident = null;
      this.incidents.unshift(closed);
      this._applyRetentionAndCap(nowMs);
      await this._persistIncidents();
      this.eventBus?.publish?.('energy:load_incident', closed, { source: 'load-analytics' });
      return { status: 'closed', incident: closed };
    }

    return { status: 'nominal' };
  }

  async recordOutageEvent(evt = {}, opts = {}) {
    const isMicro = Boolean(opts.isMicro !== undefined ? opts.isMicro : evt.isMicro);
    const startedAt = Number(evt.startedAt || Date.now());
    const endedAt = Number(evt.endedAt || evt.restoredAt || Date.now());
    const durationMs = Math.max(0, Number(evt.durationMs ?? (endedAt - startedAt)));
    const devices = (Array.isArray(evt.activeDevices) ? evt.activeDevices : [])
      .map(normalizeDeviceEntry)
      .filter(Boolean)
      .sort((a, b) => b.peakW - a.peakW)
      .slice(0, 10);
    const peakHouseW = devices
      .filter((d) => d.source !== 'wallbox')
      .reduce((acc, d) => acc + d.peakW, 0) || Math.round(Number(evt.lastKnownPowerW || 0));
    const peakEvW = devices
      .filter((d) => d.source === 'wallbox')
      .reduce((acc, d) => acc + d.peakW, 0);

    const incident = {
      id: `${isMicro ? 'mblk' : 'blk'}_${startedAt}_${Math.random().toString(36).slice(2, 6)}`,
      category: isMicro ? 'micro_blackout' : 'blackout',
      isMicro,
      type: String(evt.type || (isMicro ? 'MICRO_OUTAGE' : 'POWER_OUTAGE_CONFIRMED')),
      probableCause: evt.probableCause ? String(evt.probableCause) : null,
      startedAt,
      endedAt,
      durationMs,
      durationSeconds: Math.round(durationMs / 1000),
      durationLabel: evt.durationLabel || formatDurationShort(durationMs),
      maxTier: isMicro ? 'critical' : 'emergency',
      peakHouseW: Math.round(peakHouseW),
      peakTotalW: Math.round(peakHouseW + peakEvW),
      peakEvW: Math.round(peakEvW),
      devices,
      activeDevices: devices,
      actions: [],
      tierTimeline: []
    };

    this.incidents.unshift(incident);
    this._applyRetentionAndCap(endedAt);
    await this._persistIncidents();
    this.eventBus?.publish?.('energy:load_incident', incident, { source: 'load-analytics' });
    return incident;
  }

  _normalizeWatchdogBlackout(h) {
    if (!h || !h.startedAt) return null;
    const isMicro = Boolean(h.isMicro);
    const startedAt = Number(h.startedAt);
    const endedAt = Number(h.endedAt || h.restoredAt || startedAt);
    const durationMs = Math.max(0, Number(h.durationMs ?? (endedAt - startedAt)));
    const devices = (Array.isArray(h.activeDevices) ? h.activeDevices : [])
      .map(normalizeDeviceEntry)
      .filter(Boolean)
      .sort((a, b) => b.peakW - a.peakW)
      .slice(0, 10);
    const devicesHouseW = devices
      .filter((d) => d.source !== 'wallbox')
      .reduce((acc, d) => acc + d.peakW, 0);
    const peakHouseW = devicesHouseW || Math.round(Number(h.lastKnownPowerW || 0));
    const peakEvW = devices
      .filter((d) => d.source === 'wallbox')
      .reduce((acc, d) => acc + d.peakW, 0);
    return {
      id: `wd_${startedAt}`,
      category: isMicro ? 'micro_blackout' : 'blackout',
      isMicro,
      type: String(h.type || (isMicro ? 'MICRO_OUTAGE' : 'HOME_UNREACHABLE_POSSIBLE_BLACKOUT')),
      probableCause: h.probableCause
        ? String(h.probableCause)
        : (h.type === 'POWER_OUTAGE_CONFIRMED'
            ? 'Interruzione tensione rete domestica (Iliadbox attiva)'
            : (isMicro ? 'Breve interruzione tensione o rete' : 'Casa offline / possibile blackout')),
      startedAt,
      endedAt,
      durationMs,
      durationSeconds: Math.round(durationMs / 1000),
      durationLabel: h.durationLabel || formatDurationShort(durationMs),
      maxTier: isMicro ? 'critical' : 'emergency',
      peakHouseW: Math.round(peakHouseW),
      peakTotalW: Math.round(peakHouseW + peakEvW),
      peakEvW: Math.round(peakEvW),
      devices,
      activeDevices: devices,
      actions: [],
      tierTimeline: []
    };
  }

  getIncidents({ days = 30, tier = null, category = null, limit = 100, watchdogHistory = [] } = {}) {
    const safeDays = Math.max(1, Math.min(365, Number(days) || 30));
    const cutoffMs = Date.now() - safeDays * DAY_MS;
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 100));

    const mergedMap = new Map();
    for (const item of this.incidents) {
      if (item && item.id) mergedMap.set(item.id, item);
    }
    if (safeDays > RETENTION_DAYS || this.incidents.length < safeLimit) {
      for (const item of this._readArchive()) {
        if (item && item.id && !mergedMap.has(item.id)) {
          mergedMap.set(item.id, item);
        }
      }
    }

    if (Array.isArray(watchdogHistory) && watchdogHistory.length > 0) {
      const existingBlackouts = Array.from(mergedMap.values()).filter(
        (item) => item && (item.category === 'blackout' || item.category === 'micro_blackout')
      );
      for (const h of watchdogHistory) {
        if (!h || !h.startedAt) continue;
        const hStart = Number(h.startedAt);
        if (!Number.isFinite(hStart) || hStart < cutoffMs) continue;
        const norm = this._normalizeWatchdogBlackout(h);
        if (!norm || mergedMap.has(norm.id)) continue;
        const duplicate = existingBlackouts.some(
          (ex) => Math.abs(Number(ex.startedAt || 0) - hStart) < 5000
        );
        if (!duplicate) {
          mergedMap.set(norm.id, norm);
          existingBlackouts.push(norm);
        }
      }
    }

    return Array.from(mergedMap.values())
      .filter((item) => Number(item.startedAt || 0) >= cutoffMs)
      .filter((item) => !tier || String(item.maxTier || '') === String(tier))
      .filter((item) => !category || String(item.category || '') === String(category))
      .sort((a, b) => Number(b.startedAt || 0) - Number(a.startedAt || 0))
      .slice(0, safeLimit);
  }

  getAnalytics({ days = 30, currentConfig = {}, watchdogHistory = [] } = {}) {
    const safeDays = Math.max(1, Math.min(365, Number(days) || 30));
    const nowMs = Date.now();
    const incidents = this.getIncidents({ days: safeDays, limit: 500, watchdogHistory });

    const kpi = {
      totalIncidents: incidents.length,
      overloads: 0,
      warningCount: 0,
      moderateCount: 0,
      criticalCount: 0,
      emergencyCount: 0,
      microBlackouts: 0,
      blackouts: 0,
      peakHouseW: 0,
      avgDurationSeconds: 0,
      shedActionsCount: 0
    };

    const hourlyProfile = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      incidents: 0,
      overloadsNormal: 0,
      overloadsCritical: 0,
      criticalOrHigher: 0,
      blackoutCount: 0,
      peakW: 0
    }));

    const dailyProfile = [];
    const dailyMap = new Map();
    for (let i = safeDays - 1; i >= 0; i--) {
      const dateKey = getRomeDateKey(nowMs - i * DAY_MS);
      if (dailyMap.has(dateKey)) continue;
      const entry = {
        date: dateKey,
        label: formatShortItDate(dateKey),
        incidents: 0,
        overloadsNormal: 0,
        overloadsCritical: 0,
        blackoutCount: 0,
        peakW: 0
      };
      dailyProfile.push(entry);
      dailyMap.set(dateKey, entry);
    }

    const deviceStats = new Map();
    const comboStats = new Map();
    let totalDurationSec = 0;

    for (const inc of incidents) {
      const cat = inc.category || 'overload';
      const tier = inc.maxTier || 'warning';
      const houseW = Number(inc.peakHouseW || 0);
      const totalW = Number(inc.peakTotalW || houseW);
      totalDurationSec += Number(inc.durationSeconds || 0);
      if (houseW > kpi.peakHouseW) kpi.peakHouseW = Math.round(houseW);

      if (cat === 'micro_blackout') {
        kpi.microBlackouts += 1;
      } else if (cat === 'blackout') {
        kpi.blackouts += 1;
      } else {
        kpi.overloads += 1;
        if (tier === 'warning') kpi.warningCount += 1;
        else if (tier === 'moderate') kpi.moderateCount += 1;
        else if (tier === 'critical') kpi.criticalCount += 1;
        else if (tier === 'emergency') kpi.emergencyCount += 1;
      }

      if (Array.isArray(inc.actions)) {
        kpi.shedActionsCount += inc.actions.filter((a) => a && a.kind === 'shed').length;
      }

      const isBlk = cat === 'blackout' || cat === 'micro_blackout';
      const isCritOvl = !isBlk && (tier === 'critical' || tier === 'emergency');
      const isNormOvl = !isBlk && !isCritOvl;

      const tsMs = Number(inc.startedAt || nowMs);
      const h = getRomeHour(tsMs);
      const bucket = hourlyProfile[h];
      if (bucket) {
        bucket.incidents += 1;
        if (isCritOvl) bucket.overloadsCritical += 1;
        else if (isNormOvl) bucket.overloadsNormal += 1;
        if (tier === 'critical' || tier === 'emergency') bucket.criticalOrHigher += 1;
        if (isBlk) bucket.blackoutCount += 1;
        if (totalW > bucket.peakW) bucket.peakW = Math.round(totalW);
      }

      const dayBucket = dailyMap.get(getRomeDateKey(tsMs));
      if (dayBucket) {
        dayBucket.incidents += 1;
        if (isBlk) dayBucket.blackoutCount += 1;
        else if (isCritOvl) dayBucket.overloadsCritical += 1;
        else dayBucket.overloadsNormal += 1;
        if (totalW > dayBucket.peakW) dayBucket.peakW = Math.round(totalW);
      }

      const devs = Array.isArray(inc.devices) && inc.devices.length > 0
        ? inc.devices
        : (Array.isArray(inc.activeDevices) ? inc.activeDevices : []);

      for (const d of devs) {
        if (!d || !d.id) continue;
        const cur = deviceStats.get(d.id) || { id: d.id, name: d.name || d.id, count: 0, peakW: 0, sumW: 0 };
        cur.count += 1;
        cur.sumW += Number(d.peakW || d.powerW || 0);
        if (Number(d.peakW || d.powerW || 0) > cur.peakW) cur.peakW = Math.round(Number(d.peakW || d.powerW || 0));
        deviceStats.set(d.id, cur);
      }

      if ((tier === 'critical' || tier === 'emergency' || cat === 'blackout' || cat === 'micro_blackout') && devs.length >= 2) {
        const topNames = devs
          .slice()
          .sort((a, b) => Number(b.peakW || b.powerW || 0) - Number(a.peakW || a.powerW || 0))
          .slice(0, 3)
          .map((d) => String(d.name || d.id));
        const key = [...topNames].sort((a, b) => a.localeCompare(b)).join(' + ');
        const curCombo = comboStats.get(key) || { key, devices: topNames, count: 0, sumPeakW: 0, maxPeakW: 0 };
        curCombo.count += 1;
        curCombo.sumPeakW += totalW;
        if (totalW > curCombo.maxPeakW) curCombo.maxPeakW = Math.round(totalW);
        comboStats.set(key, curCombo);
      }
    }

    if (incidents.length > 0) {
      kpi.avgDurationSeconds = Math.round(totalDurationSec / incidents.length);
    }

    const topDevices = Array.from(deviceStats.values())
      .map((d) => ({ id: d.id, name: d.name, count: d.count, peakW: d.peakW, avgW: Math.round(d.sumW / Math.max(1, d.count)) }))
      .sort((a, b) => b.count - a.count || b.peakW - a.peakW)
      .slice(0, 10);

    const killerCombinations = Array.from(comboStats.values())
      .map((c) => ({ key: c.key, devices: c.devices, count: c.count, avgPeakW: Math.round(c.sumPeakW / Math.max(1, c.count)), maxPeakW: c.maxPeakW }))
      .sort((a, b) => b.count - a.count || b.avgPeakW - a.avgPeakW)
      .slice(0, 8);

    // recentBlackouts già deduplicati e filtrati per days dentro incidents
    const recentBlackouts = incidents
      .filter((inc) => inc.category === 'blackout' || inc.category === 'micro_blackout')
      .slice(0, 20);

    const recommendations = [];
    if (killerCombinations.length > 0 && killerCombinations[0].count >= 2) {
      recommendations.push({
        level: 'high',
        title: 'Combinazione critica ricorrente',
        detail: `${killerCombinations[0].key} si è verificata ${killerCombinations[0].count} volte (picco medio ${killerCombinations[0].avgPeakW} W). Valuta priorità di distacco anticipato o fasce differite.`
      });
    }
    if (kpi.microBlackouts >= 2) {
      recommendations.push({
        level: 'high',
        title: 'Micro-blackout ripetuti rilevati',
        detail: `Rilevati ${kpi.microBlackouts} micro-blackout negli ultimi ${days} giorni. Verifica la soglia Emergenza (${currentConfig.indoorEmergencyShedW ?? 5300} W / ${currentConfig.emergencyPersistSeconds ?? 10}s).`
      });
    }
    if (kpi.emergencyCount >= 2 && Number(currentConfig.emergencyPersistSeconds ?? 10) > 10) {
      recommendations.push({
        level: 'medium',
        title: 'Riduci timer emergenza',
        detail: `Con ${kpi.emergencyCount} episodi emergency, abbassare emergencyPersistSeconds a 10s riduce il rischio di scatto del magnetotermico.`
      });
    }
    if (kpi.warningCount >= 5 && kpi.criticalCount === 0 && kpi.emergencyCount === 0) {
      recommendations.push({
        level: 'info',
        title: 'Margini adeguati',
        detail: `Solo pre-allarmi (${kpi.warningCount}) senza criticità: puoi mantenere le soglie attuali o alzare leggermente moderatePersistSeconds.`
      });
    }
    if (recommendations.length === 0) {
      recommendations.push({
        level: 'info',
        title: 'Impianto bilanciato',
        detail: `Nessuna criticità strutturale rilevata negli ultimi ${days} giorni.`
      });
    }

    return {
      days: safeDays,
      kpi,
      dailyProfile,
      hourlyProfile,
      killerCombinations,
      topDevices,
      recommendations,
      recentBlackouts,
      activeIncident: this.activeIncident ? this._serializeActiveIncident(this.activeIncident, Date.now()) : null
    };
  }

  simulateWhatIf(candidateConfig = {}, { days = 30, baseConfig = {}, watchdogHistory = [] } = {}) {
    const incidents = this.getIncidents({ days, limit: 500, watchdogHistory });
    const base = { ...baseConfig };
    const cand = { ...baseConfig, ...(candidateConfig || {}) };

    const summarize = (cfg) => ({
      nominal: 0,
      warning: 0,
      moderate: 0,
      critical: 0,
      emergency: 0,
      estimatedSheds: 0,
      mitigatedBlackouts: 0
    });

    const baseStats = summarize(base);
    const candStats = summarize(cand);
    const details = [];

    for (const inc of incidents) {
      const bTier = classifyPeakTier(inc.peakHouseW, inc.peakTotalW, base);
      const cTier = classifyPeakTier(inc.peakHouseW, inc.peakTotalW, cand);
      baseStats[bTier] += 1;
      candStats[cTier] += 1;

      const durSec = Number(inc.durationSeconds || 0);
      const bWouldShed = bTier !== 'nominal' && bTier !== 'warning' && durSec >= requiredPersistSecondsForTier(bTier, base);
      const cWouldShed = cTier !== 'nominal' && cTier !== 'warning' && durSec >= requiredPersistSecondsForTier(cTier, cand);
      if (bWouldShed) baseStats.estimatedSheds += 1;
      if (cWouldShed) candStats.estimatedSheds += 1;

      const isBlk = inc.category === 'blackout' || inc.category === 'micro_blackout';
      const bMitigates = isBlk && (bTier === 'emergency' || bTier === 'critical') && requiredPersistSecondsForTier(bTier, base) <= 15;
      const cMitigates = isBlk && (cTier === 'emergency' || cTier === 'critical') && requiredPersistSecondsForTier(cTier, cand) <= 15;
      if (bMitigates) baseStats.mitigatedBlackouts += 1;
      if (cMitigates) candStats.mitigatedBlackouts += 1;

      if (details.length < 50) {
        details.push({
          id: inc.id,
          startedAt: inc.startedAt,
          category: inc.category,
          peakHouseW: inc.peakHouseW,
          peakTotalW: inc.peakTotalW,
          durationSeconds: durSec,
          baseTier: bTier,
          candidateTier: cTier,
          baseWouldShed: bWouldShed,
          candidateWouldShed: cWouldShed
        });
      }
    }

    return {
      days: Number(days) || 30,
      incidentsEvaluated: incidents.length,
      base: baseStats,
      candidate: candStats,
      delta: {
        warning: candStats.warning - baseStats.warning,
        moderate: candStats.moderate - baseStats.moderate,
        critical: candStats.critical - baseStats.critical,
        emergency: candStats.emergency - baseStats.emergency,
        estimatedShedsDelta: candStats.estimatedSheds - baseStats.estimatedSheds,
        mitigatedBlackouts: candStats.mitigatedBlackouts - baseStats.mitigatedBlackouts
      },
      details
    };
  }
}

const instance = new LoadAnalyticsService();
instance.LoadAnalyticsService = LoadAnalyticsService;
module.exports = instance;
