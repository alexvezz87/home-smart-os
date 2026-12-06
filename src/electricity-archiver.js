const fs = require('fs');
const path = require('path');

const ARCHIVE_FILENAME_REGEX = /^electricity-\d{4}-\d{2}-\d{2}\.json$/;

function getRomeParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Rome',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).formatToParts(date);
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour) % 24,
    minute: Number(map.minute),
    second: Number(map.second),
    dateKey: `${map.year}-${map.month}-${map.day}`
  };
}

function formatUtcDateKey(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isRowIncludedInHouseSum(row) {
  if (!row) return false;
  if (row.source === 'wallbox') return false;
  return row.include_in_house_sum !== 0 && row.include_in_house_sum !== false;
}

class ElectricityArchiver {
  constructor(deps = {}) {
    this.db = deps.db || require('./db');
    this.archiveDir = deps.archiveDir || process.env.ELECTRICITY_ARCHIVE_DIR || path.join(__dirname, '..', 'data', 'electricity-archive');
    this.retentionDays = Math.max(1, Number(deps.retentionDays ?? process.env.ELECTRICITY_DB_RETENTION_DAYS ?? 60));
    this.nowFn = typeof deps.nowFn === 'function' ? deps.nowFn : () => Date.now();

    this._running = false;
    this._paused = false;
    this.status = {
      lastRunAt: null,
      lastDayArchived: null,
      lastArchivedDays: 0,
      lastDeletedHourly: 0,
      lastDeletedDaily: 0,
      lastError: null
    };
  }

  getCutoffDateKey(retentionDays = this.retentionDays, nowDate = new Date(this.nowFn())) {
    const safeRetention = Math.max(1, Number(retentionDays ?? this.retentionDays) || 60);
    const p = getRomeParts(nowDate);
    const targetDayUtcRef = new Date(Date.UTC(p.year, p.month - 1, p.day - safeRetention));
    return formatUtcDateKey(targetDayUtcRef);
  }

  _buildDailySummary(dailyByDevice = [], hourlyRows = []) {
    const sourceRows = dailyByDevice.length > 0 ? dailyByDevice : hourlyRows;
    let totalHouseKwh = 0;
    let wallboxKwh = 0;
    let totalCostEur = 0;
    const deviceKeys = new Set();

    for (const r of sourceRows) {
      if (!r || typeof r !== 'object') continue;
      const kwh = Number(r.kwh) || 0;
      const cost = Number(r.cost_eur) || 0;
      deviceKeys.add(`${r.source}|${r.device_id}`);
      if (r.source === 'wallbox') {
        wallboxKwh += kwh;
      } else if (isRowIncludedInHouseSum(r)) {
        totalHouseKwh += kwh;
      }
      totalCostEur += cost;
    }

    return {
      totalHouseKwh: +totalHouseKwh.toFixed(4),
      wallboxKwh: +wallboxKwh.toFixed(4),
      totalCostEur: +totalCostEur.toFixed(4),
      devicesCount: deviceKeys.size
    };
  }

  _getIndexPath() {
    return path.join(this.archiveDir, 'daily-index.json');
  }

  _readDailyIndex() {
    const idxPath = this._getIndexPath();
    if (!fs.existsSync(idxPath)) {
      return { schemaVersion: 1, updatedAt: null, days: {} };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.days && typeof parsed.days === 'object') {
        return parsed;
      }
    } catch (_) {}
    return { schemaVersion: 1, updatedAt: null, days: {} };
  }

  _writeDailyIndex(dayEntries = {}, nowIso = new Date(this.nowFn()).toISOString()) {
    fs.mkdirSync(this.archiveDir, { recursive: true });
    const index = this._readDailyIndex();
    const mergedDays = { ...(index.days || {}) };
    for (const [dateKey, rows] of Object.entries(dayEntries)) {
      mergedDays[dateKey] = rows;
    }
    const payload = {
      schemaVersion: 1,
      updatedAt: nowIso,
      days: mergedDays
    };
    const idxPath = this._getIndexPath();
    const tmpPath = `${idxPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmpPath, idxPath);
  }

  async archiveAndPrune({ dryRun = false, retentionDays = this.retentionDays } = {}) {
    if (this._running) {
      return { skipped: true, reason: 'already_running', archivedDays: 0, deletedHourly: 0, deletedDaily: 0, files: [] };
    }
    this._running = true;
    try {
      const nowMs = this.nowFn();
      const nowDate = new Date(nowMs);
      const nowIso = nowDate.toISOString();
      const cutoffDateKey = this.getCutoffDateKey(retentionDays, nowDate);

      const { hourlyRows = [], dailyRows = [] } = typeof this.db.getElectricityDataBefore === 'function'
        ? await this.db.getElectricityDataBefore(cutoffDateKey)
        : { hourlyRows: [], dailyRows: [] };

      if (hourlyRows.length === 0 && dailyRows.length === 0) {
        this.status = {
          ...this.status,
          lastRunAt: nowIso,
          lastError: null
        };
        return { archivedDays: 0, deletedHourly: 0, deletedDaily: 0, files: [], cutoffDateKey };
      }

      const byDay = new Map();
      const ensureDay = (dateKey) => {
        if (!byDay.has(dateKey)) byDay.set(dateKey, { hourly: [], daily: [] });
        return byDay.get(dateKey);
      };

      for (const r of hourlyRows) {
        if (r?.date_key) ensureDay(String(r.date_key)).hourly.push(r);
      }
      for (const r of dailyRows) {
        if (r?.date_key) ensureDay(String(r.date_key)).daily.push(r);
      }

      const sortedDays = Array.from(byDay.keys()).sort();
      const writtenFiles = [];
      const indexUpdates = {};

      for (const dateKey of sortedDays) {
        const { hourly: dayHourly, daily: dayDaily } = byDay.get(dateKey);
        const month = dateKey.slice(0, 7);
        const monthDir = path.join(this.archiveDir, month);
        fs.mkdirSync(monthDir, { recursive: true });
        const fileName = `electricity-${dateKey}.json`;
        const filePath = path.join(monthDir, fileName);
        const tmpPath = `${filePath}.tmp`;

        const hourlyMap = new Map();
        const dailyMap = new Map();

        if (fs.existsSync(filePath)) {
          const existingRaw = fs.readFileSync(filePath, 'utf8');
          const existingJson = JSON.parse(existingRaw);
          if (Array.isArray(existingJson?.hourly)) {
            for (const h of existingJson.hourly) {
              if (h?.source && h?.device_id && h?.hour_key) {
                hourlyMap.set(`${h.source}|${h.device_id}|${h.hour_key}`, h);
              }
            }
          }
          if (Array.isArray(existingJson?.dailyByDevice)) {
            for (const d of existingJson.dailyByDevice) {
              if (d?.source && d?.device_id && d?.date_key) {
                dailyMap.set(`${d.source}|${d.device_id}|${d.date_key}`, d);
              }
            }
          }
        }

        for (const h of dayHourly) {
          hourlyMap.set(`${h.source}|${h.device_id}|${h.hour_key}`, h);
        }
        for (const d of dayDaily) {
          dailyMap.set(`${d.source}|${d.device_id}|${d.date_key}`, d);
        }

        const mergedHourly = Array.from(hourlyMap.values()).sort((a, b) =>
          String(a.hour_key).localeCompare(String(b.hour_key)) || String(a.device_id).localeCompare(String(b.device_id))
        );
        const mergedDaily = Array.from(dailyMap.values()).sort((a, b) =>
          String(a.device_id).localeCompare(String(b.device_id))
        );

        const payload = {
          schemaVersion: 1,
          date: dateKey,
          timezone: 'Europe/Rome',
          archivedAt: nowIso,
          dailySummary: this._buildDailySummary(mergedDaily, mergedHourly),
          dailyByDevice: mergedDaily,
          hourly: mergedHourly
        };

        fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
        fs.renameSync(tmpPath, filePath);

        // Verifica obbligatoria su disco prima di qualsiasi DELETE su TiDB
        if (!fs.existsSync(filePath)) {
          throw new Error(`Verifica fallita: file archivio elettrico mancante (${filePath})`);
        }
        const stat = fs.statSync(filePath);
        if (!stat || stat.size <= 0) {
          throw new Error(`Verifica fallita: file archivio elettrico vuoto (${filePath})`);
        }
        const diskParsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (
          !Array.isArray(diskParsed?.hourly) ||
          !Array.isArray(diskParsed?.dailyByDevice) ||
          diskParsed.hourly.length < dayHourly.length ||
          diskParsed.dailyByDevice.length < dayDaily.length
        ) {
          throw new Error(`Verifica fallita: conteggio record incoerente in ${filePath}`);
        }

        indexUpdates[dateKey] = mergedDaily;
        writtenFiles.push({
          fileName,
          date: dateKey,
          month,
          hourlyCount: diskParsed.hourly.length,
          dailyCount: diskParsed.dailyByDevice.length,
          sizeBytes: stat.size
        });
      }

      this._writeDailyIndex(indexUpdates, nowIso);

      let deletedHourly = 0;
      let deletedDaily = 0;
      if (!dryRun && typeof this.db.deleteElectricityDataByDates === 'function') {
        const delRes = await this.db.deleteElectricityDataByDates(sortedDays);
        deletedHourly = Number(delRes?.deletedHourly || 0);
        deletedDaily = Number(delRes?.deletedDaily || 0);
      }

      this.status = {
        ...this.status,
        lastRunAt: nowIso,
        lastDayArchived: sortedDays.length > 0 ? sortedDays[sortedDays.length - 1] : this.status.lastDayArchived,
        lastArchivedDays: sortedDays.length,
        lastDeletedHourly: deletedHourly,
        lastDeletedDaily: deletedDaily,
        lastError: null
      };

      if (!dryRun && this.db && typeof this.db.set === 'function') {
        await this.db.set('electricity-archiver-status', this.status, false).catch(() => {});
      }

      return {
        archivedDays: sortedDays.length,
        deletedHourly,
        deletedDaily,
        files: writtenFiles,
        cutoffDateKey
      };
    } catch (err) {
      this.status.lastError = err.message;
      throw err;
    } finally {
      this._running = false;
    }
  }

  _collectMonthDirsInRange(startDate, endDate) {
    if (!fs.existsSync(this.archiveDir)) return [];
    const startMonth = startDate ? startDate.slice(0, 7) : '0000-00';
    const endMonth = endDate ? endDate.slice(0, 7) : '9999-99';
    return fs.readdirSync(this.archiveDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^\d{4}-\d{2}$/.test(e.name) && e.name >= startMonth && e.name <= endMonth)
      .map((e) => e.name)
      .sort();
  }

  queryArchivedRange({ startDate, endDate, source = null, needHourly = false } = {}) {
    const dailyRows = [];
    const hourlyRows = [];
    const archivedDatesSet = new Set();

    if (!fs.existsSync(this.archiveDir)) {
      return { dailyRows, hourlyRows, archivedDatesUsed: [] };
    }

    if (!needHourly) {
      const idxPath = this._getIndexPath();
      if (fs.existsSync(idxPath)) {
        const idx = this._readDailyIndex();
        for (const [dateKey, rows] of Object.entries(idx.days || {})) {
          if (startDate && dateKey < startDate) continue;
          if (endDate && dateKey > endDate) continue;
          if (!Array.isArray(rows)) continue;
          let addedForDay = false;
          for (const r of rows) {
            if (source && r?.source !== source) continue;
            dailyRows.push(r);
            addedForDay = true;
          }
          if (addedForDay) archivedDatesSet.add(dateKey);
        }
        return {
          dailyRows,
          hourlyRows,
          archivedDatesUsed: Array.from(archivedDatesSet).sort()
        };
      }
    }

    const monthDirs = this._collectMonthDirsInRange(startDate, endDate);
    for (const month of monthDirs) {
      const dirPath = path.join(this.archiveDir, month);
      const files = fs.readdirSync(dirPath).filter((f) => ARCHIVE_FILENAME_REGEX.test(f)).sort();
      for (const fileName of files) {
        const dateKey = fileName.slice(12, 22);
        if (startDate && dateKey < startDate) continue;
        if (endDate && dateKey > endDate) continue;
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(dirPath, fileName), 'utf8'));
          let used = false;
          if (Array.isArray(parsed?.dailyByDevice)) {
            for (const d of parsed.dailyByDevice) {
              if (source && d?.source !== source) continue;
              dailyRows.push(d);
              used = true;
            }
          }
          if (needHourly && Array.isArray(parsed?.hourly)) {
            for (const h of parsed.hourly) {
              if (source && h?.source !== source) continue;
              hourlyRows.push(h);
              used = true;
            }
          }
          if (used) archivedDatesSet.add(dateKey);
        } catch (_) {}
      }
    }

    return {
      dailyRows,
      hourlyRows,
      archivedDatesUsed: Array.from(archivedDatesSet).sort()
    };
  }

  listArchives() {
    if (!fs.existsSync(this.archiveDir)) return [];
    const results = [];
    const entries = fs.readdirSync(this.archiveDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const monthDir = path.join(this.archiveDir, entry.name);
      const files = fs.readdirSync(monthDir);
      for (const fileName of files) {
        if (!ARCHIVE_FILENAME_REGEX.test(fileName)) continue;
        const fullPath = path.join(monthDir, fileName);
        const stat = fs.statSync(fullPath);
        let dailySummary = null;
        let hourlyCount = 0;
        try {
          const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
          dailySummary = parsed?.dailySummary || null;
          hourlyCount = Array.isArray(parsed?.hourly) ? parsed.hourly.length : 0;
        } catch (_) {}
        const date = fileName.slice(12, 22);
        results.push({
          fileName,
          date,
          month: entry.name,
          sizeBytes: stat.size,
          hourlyCount,
          dailySummary,
          updatedAt: stat.mtime.toISOString()
        });
      }
    }
    return results.sort((a, b) => b.date.localeCompare(a.date));
  }

  readArchive(fileName, { raw = false } = {}) {
    if (!ARCHIVE_FILENAME_REGEX.test(String(fileName || ''))) {
      throw new Error('Nome archivio elettrico non valido');
    }
    const month = fileName.slice(12, 19);
    const fullPath = path.join(this.archiveDir, month, fileName);
    if (!fs.existsSync(fullPath)) {
      throw new Error('Archivio elettrico non trovato');
    }
    const content = fs.readFileSync(fullPath, 'utf8');
    const stat = fs.statSync(fullPath);
    if (raw) {
      return { fileName, content, sizeBytes: stat.size };
    }
    return JSON.parse(content);
  }

  getStatus() {
    return {
      ...this.status,
      paused: this._paused,
      archiveDir: this.archiveDir,
      retentionDays: this.retentionDays
    };
  }

  pause() {
    this._paused = true;
    this._running = false;
  }

  stop() {
    this._paused = true;
    this._running = false;
  }
}

const electricityArchiver = new ElectricityArchiver();
electricityArchiver.ElectricityArchiver = ElectricityArchiver;
module.exports = electricityArchiver;
