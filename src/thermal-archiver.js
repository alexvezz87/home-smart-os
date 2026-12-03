const fs = require('fs');
const path = require('path');

const ARCHIVE_FILENAME_REGEX = /^thermal-\d{4}-\d{2}-\d{2}\.json$/;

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

function romeMidnightToUtcDate(year, month, day) {
  let guess = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
  for (let i = 0; i < 3; i++) {
    const p = getRomeParts(guess);
    const desiredMs = Date.UTC(year, month - 1, day, 0, 0, 0);
    const actualMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diffMs = desiredMs - actualMs;
    if (diffMs === 0) break;
    guess = new Date(guess.getTime() + diffMs);
  }
  return guess;
}

class ThermalArchiver {
  constructor(deps = {}) {
    this.db = deps.db || require('./db');
    this.archiveDir = deps.archiveDir || process.env.THERMAL_ARCHIVE_DIR || path.join(__dirname, '..', 'data', 'thermal-archive');
    this.retentionDays = Math.max(1, Number(deps.retentionDays ?? process.env.THERMAL_DB_RETENTION_DAYS ?? 60));
    this.nowFn = typeof deps.nowFn === 'function' ? deps.nowFn : () => Date.now();

    this._running = false;
    this.status = {
      lastRunAt: null,
      lastDayArchived: null,
      lastExportedCount: 0,
      lastDeletedCount: 0,
      lastError: null
    };
  }

  getCutoffTs(retentionDays = this.retentionDays, nowDate = new Date(this.nowFn())) {
    const safeRetention = Math.max(1, Number(retentionDays ?? this.retentionDays) || 60);
    const p = getRomeParts(nowDate);
    const targetDayUtcRef = new Date(Date.UTC(p.year, p.month - 1, p.day - safeRetention));
    return romeMidnightToUtcDate(
      targetDayUtcRef.getUTCFullYear(),
      targetDayUtcRef.getUTCMonth() + 1,
      targetDayUtcRef.getUTCDate()
    ).getTime();
  }

  _buildDailySummary(samples = []) {
    const outdoorVals = [];
    let haierOnSamples = 0;
    const zoneAcc = new Map();

    for (const s of samples) {
      if (!s || typeof s !== 'object') continue;
      if (typeof s.outdoorTemp === 'number' && Number.isFinite(s.outdoorTemp)) {
        outdoorVals.push(s.outdoorTemp);
      }
      if (s.haierAc && typeof s.haierAc === 'object') {
        const anyHaierOn = Object.values(s.haierAc).some((u) => Boolean(u?.isOn));
        if (anyHaierOn) haierOnSamples += 1;
      }
      if (s.zones && typeof s.zones === 'object') {
        for (const [zoneId, z] of Object.entries(s.zones)) {
          if (!z || typeof z !== 'object') continue;
          let acc = zoneAcc.get(zoneId);
          if (!acc) {
            acc = {
              name: z.name || zoneId,
              sumTemp: 0,
              cntTemp: 0,
              minTemp: Infinity,
              maxTemp: -Infinity,
              valveOpenSamples: 0
            };
            zoneAcc.set(zoneId, acc);
          }
          if (z.name) acc.name = z.name;
          if (typeof z.tActual === 'number' && Number.isFinite(z.tActual)) {
            acc.sumTemp += z.tActual;
            acc.cntTemp += 1;
            if (z.tActual < acc.minTemp) acc.minTemp = z.tActual;
            if (z.tActual > acc.maxTemp) acc.maxTemp = z.tActual;
          }
          if (typeof z.valvePos === 'number' && z.valvePos > 0) {
            acc.valveOpenSamples += 1;
          }
        }
      }
    }

    const outdoorTemp = outdoorVals.length > 0
      ? {
          avg: +(outdoorVals.reduce((a, b) => a + b, 0) / outdoorVals.length).toFixed(2),
          min: Math.min(...outdoorVals),
          max: Math.max(...outdoorVals)
        }
      : { avg: null, min: null, max: null };

    const zones = {};
    for (const [zoneId, acc] of zoneAcc.entries()) {
      zones[zoneId] = {
        name: acc.name,
        avgTemp: acc.cntTemp > 0 ? +(acc.sumTemp / acc.cntTemp).toFixed(2) : null,
        minTemp: acc.cntTemp > 0 ? acc.minTemp : null,
        maxTemp: acc.cntTemp > 0 ? acc.maxTemp : null,
        valveOpenSamples: acc.valveOpenSamples
      };
    }

    return {
      sampleCount: samples.length,
      outdoorTemp,
      haierOnSamples,
      zones
    };
  }

  async archiveAndPrune({ dryRun = false, retentionDays = this.retentionDays } = {}) {
    if (this._running) {
      return { skipped: true, reason: 'already_running', archivedCount: 0, deletedCount: 0, files: [] };
    }
    this._running = true;
    try {
      const nowMs = this.nowFn();
      const nowDate = new Date(nowMs);
      const cutoffTs = this.getCutoffTs(retentionDays, nowDate);
      const rows = typeof this.db.getThermalSamplesBefore === 'function'
        ? await this.db.getThermalSamplesBefore(cutoffTs, 5000)
        : [];

      if (!Array.isArray(rows) || rows.length === 0) {
        this.status = {
          ...this.status,
          lastRunAt: nowDate.toISOString(),
          lastError: null
        };
        return { archivedCount: 0, deletedCount: 0, files: [], cutoffTs };
      }

      const byDay = new Map();
      const archivedTsList = [];
      for (const row of rows) {
        const ts = Number(row?.ts ?? row?.snapshot?.ts);
        if (!Number.isFinite(ts)) continue;
        archivedTsList.push(ts);
        const dayKey = getRomeParts(new Date(ts)).dateKey;
        if (!byDay.has(dayKey)) byDay.set(dayKey, []);
        const snap = row.snapshot && typeof row.snapshot === 'object'
          ? { ts, ...row.snapshot }
          : { ts, snapshot: row.snapshot ?? null };
        byDay.get(dayKey).push(snap);
      }

      const writtenFiles = [];
      const sortedDays = Array.from(byDay.keys()).sort();

      for (const dayKey of sortedDays) {
        const daySamples = byDay.get(dayKey);
        const month = dayKey.slice(0, 7);
        const monthDir = path.join(this.archiveDir, month);
        fs.mkdirSync(monthDir, { recursive: true });
        const fileName = `thermal-${dayKey}.json`;
        const filePath = path.join(monthDir, fileName);
        const tmpPath = `${filePath}.tmp`;

        const byTs = new Map();
        if (fs.existsSync(filePath)) {
          const existingRaw = fs.readFileSync(filePath, 'utf8');
          const existingJson = JSON.parse(existingRaw);
          if (Array.isArray(existingJson?.samples)) {
            for (const s of existingJson.samples) {
              const sTs = Number(s?.ts);
              if (Number.isFinite(sTs)) byTs.set(sTs, s);
            }
          }
        }
        for (const s of daySamples) {
          const sTs = Number(s?.ts);
          if (Number.isFinite(sTs)) byTs.set(sTs, s);
        }

        const mergedSamples = Array.from(byTs.values()).sort((a, b) => Number(a.ts) - Number(b.ts));
        const payload = {
          date: dayKey,
          timezone: 'Europe/Rome',
          archivedAt: nowDate.toISOString(),
          dailySummary: this._buildDailySummary(mergedSamples),
          samples: mergedSamples
        };

        fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
        fs.renameSync(tmpPath, filePath);

        // Verifica obbligatoria su disco prima di qualsiasi DELETE su TiDB
        if (!fs.existsSync(filePath)) {
          throw new Error(`Verifica fallita: file archivio termico mancante (${filePath})`);
        }
        const stat = fs.statSync(filePath);
        if (!stat || stat.size <= 0) {
          throw new Error(`Verifica fallita: file archivio termico vuoto (${filePath})`);
        }
        const diskParsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (!Array.isArray(diskParsed?.samples) || diskParsed.samples.length < daySamples.length) {
          throw new Error(`Verifica fallita: conteggio campioni incoerente in ${filePath}`);
        }

        writtenFiles.push({
          fileName,
          date: dayKey,
          month,
          sampleCount: diskParsed.samples.length,
          sizeBytes: stat.size
        });
      }

      let deletedCount = 0;
      if (!dryRun && typeof this.db.deleteThermalSamplesByTs === 'function') {
        deletedCount = await this.db.deleteThermalSamplesByTs(archivedTsList);
      }

      this.status = {
        ...this.status,
        lastRunAt: nowDate.toISOString(),
        lastDayArchived: sortedDays.length > 0 ? sortedDays[sortedDays.length - 1] : this.status.lastDayArchived,
        lastExportedCount: rows.length,
        lastDeletedCount: deletedCount,
        lastError: null
      };

      if (!dryRun && this.db && typeof this.db.set === 'function') {
        await this.db.set('thermal-archiver-status', this.status, false).catch(() => {});
      }

      return {
        archivedCount: rows.length,
        deletedCount,
        files: writtenFiles,
        cutoffTs
      };
    } catch (err) {
      this.status.lastError = err.message;
      throw err;
    } finally {
      this._running = false;
    }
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
        let sampleCount = 0;
        try {
          const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
          sampleCount = Array.isArray(parsed?.samples) ? parsed.samples.length : 0;
        } catch (_) {}
        const date = fileName.slice(8, 18);
        results.push({
          fileName,
          date,
          month: entry.name,
          sizeBytes: stat.size,
          sampleCount,
          updatedAt: stat.mtime.toISOString()
        });
      }
    }
    return results.sort((a, b) => b.date.localeCompare(a.date));
  }

  readArchive(fileName, { raw = false } = {}) {
    if (!ARCHIVE_FILENAME_REGEX.test(String(fileName || ''))) {
      throw new Error('Nome archivio termico non valido');
    }
    const month = fileName.slice(8, 15);
    const fullPath = path.join(this.archiveDir, month, fileName);
    if (!fs.existsSync(fullPath)) {
      throw new Error('Archivio termico non trovato');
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
      archiveDir: this.archiveDir,
      retentionDays: this.retentionDays
    };
  }

  stop() {
    this._running = false;
  }
}

const thermalArchiver = new ThermalArchiver();
thermalArchiver.ThermalArchiver = ThermalArchiver;
module.exports = thermalArchiver;
