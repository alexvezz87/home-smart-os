const fs = require('fs');
const path = require('path');
const axios = require('axios');
const pdfParse = require('pdf-parse');
const db = require('./db');
const eventLogger = require('./event-logger');
const volvoTripsSync = require('./volvo-trips-sync');

const CONFIG_KEY = 'dolomiti-bills-config';
const DATA_KEY = 'dolomiti-bills-data';
const LOCAL_CACHE_PATH = path.resolve(__dirname, '../dolomiti-bills-cache.json');
const DAILY_SYNC_MS = 24 * 60 * 60 * 1000;
const PARSER_VERSION = 2;

const ITALIAN_MONTHS = [
  'gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno',
  'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'
];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toIsoDate(year, monthIndex, day) {
  const y = Number(year);
  const m = Number(monthIndex);
  const d = Number(day);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function parseItNum(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  let s = String(val).trim().replace(/\s+/g, '').replace(/€/g, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function parseItDate(str) {
  const m = String(str || '').trim().toLowerCase().match(/(\d{1,2})\s+([a-zà]+)\s+(20\d{2})/);
  if (!m) return null;
  const monthIdx = ITALIAN_MONTHS.indexOf(m[2]);
  if (monthIdx === -1) return null;
  return { year: Number(m[3]), monthIndex: monthIdx + 1, day: Number(m[1]) };
}

function parseFlexibleItDate(str) {
  const raw = String(str || '').trim();
  if (!raw) return null;
  const it = parseItDate(raw);
  if (it) return toIsoDate(it.year, it.monthIndex, it.day);
  const iso = raw.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (iso) return toIsoDate(iso[1], iso[2], iso[3]);
  const slash = raw.match(/\b(\d{1,2})[/.](\d{1,2})[/.](20\d{2})\b/);
  if (slash) return toIsoDate(slash[3], slash[2], slash[1]);
  return null;
}

function extractBandsFromText(text, totalQuantity) {
  const src = String(text || '');
  if (!totalQuantity || totalQuantity <= 0) return null;

  const findBandValue = (patterns) => {
    for (const re of patterns) {
      const m = src.match(re);
      if (m && m[1]) {
        const val = parseItNum(m[1]);
        if (val !== null && val >= 0) return +val.toFixed(2);
      }
    }
    return null;
  };

  const f1Kwh = findBandValue([
    /\bF1\b[\s\S]{0,60}?([\d.,]+)\s*kWh/i,
    /Fascia\s*1\b[\s\S]{0,60}?([\d.,]+)\s*kWh/i,
    /\bF1\s*[:=\-]\s*([\d.,]+)/i
  ]);
  const f2Kwh = findBandValue([
    /\bF2\b[\s\S]{0,60}?([\d.,]+)\s*kWh/i,
    /Fascia\s*2\b[\s\S]{0,60}?([\d.,]+)\s*kWh/i,
    /\bF2\s*[:=\-]\s*([\d.,]+)/i
  ]);
  const f3Kwh = findBandValue([
    /\bF3\b[\s\S]{0,60}?([\d.,]+)\s*kWh/i,
    /Fascia\s*3\b[\s\S]{0,60}?([\d.,]+)\s*kWh/i,
    /\bF3\s*[:=\-]\s*([\d.,]+)/i
  ]);
  const f23Kwh = findBandValue([
    /\bF23\b[\s\S]{0,60}?([\d.,]+)\s*kWh/i,
    /\bF2\/3\b[\s\S]{0,60}?([\d.,]+)\s*kWh/i,
    /\bF2-3\b[\s\S]{0,60}?([\d.,]+)\s*kWh/i
  ]);

  let scheme = null;
  let sum = 0;
  if (f1Kwh !== null && f2Kwh !== null && f3Kwh !== null) {
    scheme = 'trioraria';
    sum = f1Kwh + f2Kwh + f3Kwh;
  } else if (f1Kwh !== null && f23Kwh !== null) {
    scheme = 'bioraria';
    sum = f1Kwh + f23Kwh;
  } else if (f1Kwh !== null && (f2Kwh !== null || f3Kwh !== null)) {
    scheme = 'trioraria';
    sum = (f1Kwh || 0) + (f2Kwh || 0) + (f3Kwh || 0);
  } else if (/monoraria|fascia\s+unica|\bF0\b/i.test(src)) {
    return {
      scheme: 'monoraria',
      f1Kwh: null,
      f2Kwh: null,
      f3Kwh: null,
      f23Kwh: null
    };
  } else {
    return null;
  }

  if (Math.abs(sum - totalQuantity) > totalQuantity * 0.15) {
    return null;
  }

  return {
    scheme,
    f1Kwh: f1Kwh ?? 0,
    f2Kwh: f2Kwh ?? (scheme === 'trioraria' ? 0 : null),
    f3Kwh: f3Kwh ?? (scheme === 'trioraria' ? 0 : null),
    f23Kwh: f23Kwh ?? (scheme === 'bioraria' ? 0 : null)
  };
}

function detectReadingType(text) {
  const src = String(text || '');
  if (/\bconguaglio\b|ricalcolo\s+consumi|rettifica/i.test(src)) return 'conguaglio';
  if (/lettura\s+stimata|\bstimata\b|\bstima\b|consumo\s+stimato/i.test(src)) return 'stimata';
  if (/\bautolettura\b|auto-lettura|comunicata\s+dal\s+cliente/i.test(src)) return 'autolettura';
  if (/lettura\s+effettiva|\beffettiva\b|\breale\b|rilevat[ao]/i.test(src)) return 'effettiva';
  return 'unknown';
}

function extractCorrectionFactorC(text) {
  const m = String(text || '').match(/Coefficiente(?:\s+di\s+conversione)?\s*C\b[^0-9]{0,20}([\d.,]+)/i);
  if (!m) return null;
  const val = parseItNum(m[1]);
  if (val === null || val < 0.85 || val > 1.25) return null;
  return +val.toFixed(6);
}

function expandMonthsRange(start, end) {
  if (!start || !end) return [];
  const res = [];
  let y = start.year;
  let m = start.monthIndex;
  let guard = 0;
  while ((y < end.year || (y === end.year && m <= end.monthIndex)) && guard < 24) {
    res.push({ year: y, monthIndex: m, key: `${y}-${m}` });
    m++;
    if (m > 12) { m = 1; y++; }
    guard++;
  }
  return res;
}

function extractFolderId(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const match = raw.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  return match ? match[1] : raw;
}

class DolomitiBillsSync {
  constructor() {
    this.config = {
      luceFolderId: process.env.DOLOMITI_LUCE_DRIVE_FOLDER_ID || '',
      gasFolderId: process.env.DOLOMITI_GAS_DRIVE_FOLDER_ID || ''
    };
    this.data = {
      parserVersion: 0,
      electricityBills: [], // { id, periodLabel, monthsCovered, offer, quantity, quotaConsumiEur, fixedNetEur, fixedGrossEur, taxesAndVatEur, canoneTvEur, totalBollettaEur, totalToPayEur, variableGrossEur, unitPriceNet, unitPriceGross, sourceFile, driveFileId, driveWebViewLink, bands, readingType, issuedDate, dueDate, startDate, endDate, monthsCount }
      gasBills: [],         // { id, periodLabel, monthsCovered, offer, quantity, quotaConsumiEur, fixedNetEur, fixedGrossEur, taxesAndVatEur, canoneTvEur, totalBollettaEur, totalToPayEur, variableGrossEur, unitPriceNet, unitPriceGross, sourceFile, driveFileId, driveWebViewLink, readingType, correctionFactorC, issuedDate, dueDate, startDate, endDate, monthsCount }
      fileVersions: {},
      lastSyncAt: null,
      lastSyncError: null
    };
    this._syncing = false;
    this._scheduler = null;
  }

  async init() {
    await this._loadState();
    this._startDailyScheduler();
  }

  async _loadState() {
    try {
      const cfg = await db.getSetting(CONFIG_KEY);
      if (cfg && typeof cfg === 'object') {
        if (cfg.luceFolderId) this.config.luceFolderId = cfg.luceFolderId;
        if (cfg.gasFolderId) this.config.gasFolderId = cfg.gasFolderId;
      }
    } catch (_) {}

    try {
      const saved = await db.getSetting(DATA_KEY);
      if (saved && typeof saved === 'object') {
        this.data = { ...this.data, ...saved };
        return;
      }
    } catch (_) {}

    if (fs.existsSync(LOCAL_CACHE_PATH)) {
      try {
        const raw = JSON.parse(fs.readFileSync(LOCAL_CACHE_PATH, 'utf8'));
        this.data = { ...this.data, ...raw };
      } catch (_) {}
    }
  }

  async _saveConfig() {
    try {
      await db.saveSetting(CONFIG_KEY, this.config);
    } catch (_) {}
  }

  async _saveData() {
    try {
      await db.saveSetting(DATA_KEY, this.data);
    } catch (_) {}
    try {
      fs.writeFileSync(LOCAL_CACHE_PATH, JSON.stringify(this.data));
    } catch (_) {}
  }

  isConfigured() {
    return Boolean(
      (this.config.luceFolderId || this.config.gasFolderId) &&
      (volvoTripsSync._loadServiceAccount() || volvoTripsSync.config.refreshToken || volvoTripsSync.config.accessToken)
    );
  }

  _startDailyScheduler() {
    if (this._scheduler) clearInterval(this._scheduler);
    this._scheduler = setInterval(() => {
      if (this.isConfigured()) {
        this.syncFromDrive({ force: false }).catch((err) => {
          console.warn('[DolomitiBillsSync] Sync giornaliero fallito:', err.message);
        });
      }
    }, DAILY_SYNC_MS);

    if (this.isConfigured()) {
      const last = this.data.lastSyncAt ? new Date(this.data.lastSyncAt).getTime() : 0;
      if (!last || (Date.now() - last) >= DAILY_SYNC_MS) {
        setTimeout(() => {
          this.syncFromDrive({ force: false }).catch((err) => {
            console.warn('[DolomitiBillsSync] Sync iniziale fallito:', err.message);
          });
        }, 14000);
      }
    }
  }

  stop() {
    if (this._scheduler) clearInterval(this._scheduler);
    this._scheduler = null;
  }

  pause() {
    this._modulePaused = true;
    this.stop();
  }

  async setFolders({ luceFolder, gasFolder }) {
    if (luceFolder !== undefined) this.config.luceFolderId = extractFolderId(luceFolder);
    if (gasFolder !== undefined) this.config.gasFolderId = extractFolderId(gasFolder);
    await this._saveConfig();
    return this.getStatus();
  }

  async _collectPdfFiles(folderId, token, depth = 0) {
    if (!folderId) return [];
    const items = await volvoTripsSync._driveList(folderId, token);
    let pdfs = [];
    for (const item of items) {
      if (item.mimeType === 'application/vnd.google-apps.folder' && depth < 2) {
        const sub = await this._collectPdfFiles(item.id, token, depth + 1);
        pdfs = pdfs.concat(sub);
      } else if (/\.pdf$/i.test(item.name)) {
        pdfs.push(item);
      }
    }
    return pdfs;
  }

  async _downloadPdfBuffer(fileId, token) {
    const res = await axios.get(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` },
      responseType: 'arraybuffer',
      timeout: 25000
    });
    return Buffer.from(res.data);
  }

  parseBillText(rawText, { fileName = '', expectedType = null, driveFileId = null, driveWebViewLink = null } = {}) {
    const text = String(rawText || '');
    if (!text.includes("SCONTRINO DELL'ENERGIA")) return null;

    const periodMatch = text.match(/Periodo oggetto di fatturazione:\s*([^\n]+?)\s*-\s*([^\n]+)/i);
    if (!periodMatch) return null;
    const start = parseItDate(periodMatch[1]);
    const end = parseItDate(periodMatch[2]);
    const months = expandMonthsRange(start, end);
    if (!months.length) return null;

    const isGas = expectedType === 'gas' || (/GAS NATURALE/i.test(text) && !/ENERGIA ELETTRICA/i.test(text));
    const unitRegex = isGas ? 'Smc' : 'kWh';

    const scontrinoIdx = text.indexOf("SCONTRINO DELL'ENERGIA");
    const scontrino = text.slice(scontrinoIdx, scontrinoIdx + 1800);

    const qtyMatch = scontrino.match(new RegExp(`QUOTA PER CONSUMI[\\s\\S]*?([\\d.,]+)\\s*${unitRegex}`, 'i'))
      || text.match(new RegExp(`Consumo totale fatturato:\\s*([\\d.,]+)\\s*${unitRegex}`, 'i'));
    const quantity = parseItNum(qtyMatch?.[1]) || 0;
    if (quantity <= 0) return null;

    const quotaConsumiMatch = scontrino.match(new RegExp(`QUOTA PER CONSUMI[\\s\\S]*?€\\/${unitRegex}\\s*([\\d.,]+)`, 'i'));
    const quotaFissaMatch = scontrino.match(/QUOTA FISSA[\s\S]*?€\/mese\s*([\d.,]+)/i);
    const quotaPotenzaMatch = scontrino.match(/quota potenza[\s\S]*?€\/kW\/mese\s*([\d.,]+)/i);
    const totalBollettaMatch = scontrino.match(/TOTALE BOLLETTA\s*([\d.,]+)/i);
    const canoneMatch = text.match(/Canone di abbonamento alla televisione[^0-9]*([\d.,]+)/i);
    const offerMatch = text.match(/Offerta:\s*([^\n]+)/i);

    const issuedMatch = text.match(/(?:Data\s+(?:di\s+)?emissione|Emessa\s+il|Data\s+fattura)\s*:?\s*(\d{1,2}\s+[a-zà]+\s+20\d{2}|\d{1,2}[/.]\d{1,2}[/.]20\d{2}|20\d{2}-\d{1,2}-\d{1,2})/i);
    const dueMatch = text.match(/(?:Data\s+(?:di\s+)?scadenza|Scadenza(?:\s+pagamento)?|Entro\s+il)\s*:?\s*(\d{1,2}\s+[a-zà]+\s+20\d{2}|\d{1,2}[/.]\d{1,2}[/.]20\d{2}|20\d{2}-\d{1,2}-\d{1,2})/i);

    const quotaConsumiEur = parseItNum(quotaConsumiMatch?.[1]) ?? 0;
    const quotaFissaEur = parseItNum(quotaFissaMatch?.[1]) ?? 0;
    const quotaPotenzaEur = parseItNum(quotaPotenzaMatch?.[1]) ?? 0;
    const totalBollettaEur = parseItNum(totalBollettaMatch?.[1]) ?? 0;
    const canoneTvEur = parseItNum(canoneMatch?.[1]) ?? 0;

    if (quotaConsumiEur <= 0 || totalBollettaEur <= 0) return null;

    const fixedNetEur = +(quotaFissaEur + quotaPotenzaEur).toFixed(2);
    // TOTALE BOLLETTA nello Scontrino dell'Energia esclude già il Canone TV (che è sommato solo in TOTALE DA PAGARE)
    const billExCanoneEur = +totalBollettaEur.toFixed(2);
    const denomNet = quotaConsumiEur + fixedNetEur;
    const variableGrossEur = denomNet > 0 ? +(billExCanoneEur * (quotaConsumiEur / denomNet)).toFixed(2) : +quotaConsumiEur.toFixed(2);
    const fixedGrossEur = +(Math.max(0, billExCanoneEur - variableGrossEur)).toFixed(2);
    const taxesAndVatEur = +(Math.max(0, billExCanoneEur - (quotaConsumiEur + fixedNetEur))).toFixed(2);
    const cleanCanoneTv = +canoneTvEur.toFixed(2);
    const totalToPayEur = +(billExCanoneEur + cleanCanoneTv).toFixed(2);

    const unitPriceNet = +(quotaConsumiEur / quantity).toFixed(4);
    const unitPriceGross = +(variableGrossEur / quantity).toFixed(4);

    const lastM = months[months.length - 1];
    const periodLabel = `${periodMatch[1].trim()} - ${periodMatch[2].trim()}`;
    const startDate = toIsoDate(start.year, start.monthIndex, start.day);
    const endDate = toIsoDate(end.year, end.monthIndex, end.day);
    const issuedDate = issuedMatch ? parseFlexibleItDate(issuedMatch[1]) : null;
    const dueDate = dueMatch ? parseFlexibleItDate(dueMatch[1]) : null;
    const resolvedDriveId = driveFileId || null;
    const resolvedDriveUrl = driveWebViewLink || (resolvedDriveId ? `https://drive.google.com/file/d/${resolvedDriveId}/view` : null);
    const bands = isGas ? null : extractBandsFromText(text, quantity);
    const readingType = detectReadingType(text);
    const correctionFactorC = isGas ? extractCorrectionFactorC(text) : null;

    // Sicurezza: nessun POD, PDR, codice cliente, CF o indirizzo estratto o memorizzato
    return {
      id: `${isGas ? 'gas' : 'luce'}|${start.year}-${start.monthIndex}|${end.year}-${end.monthIndex}`,
      type: isGas ? 'gas' : 'electricity',
      sortKey: lastM.year * 100 + lastM.monthIndex,
      periodLabel,
      monthsCovered: months.map((m) => m.key),
      monthsCount: months.length,
      startDate,
      endDate,
      issuedDate,
      dueDate,
      offer: offerMatch ? offerMatch[1].trim() : 'Dolomiti Energia',
      quantity: +quantity.toFixed(2),
      quotaConsumiEur: +quotaConsumiEur.toFixed(2),
      fixedNetEur,
      fixedGrossEur,
      taxesAndVatEur,
      canoneTvEur: cleanCanoneTv,
      totalBollettaEur: billExCanoneEur,
      totalToPayEur,
      variableGrossEur,
      unitPriceNet,
      unitPriceGross,
      bands,
      readingType,
      correctionFactorC,
      driveFileId: resolvedDriveId,
      driveWebViewLink: resolvedDriveUrl,
      sourceFile: fileName
    };
  }

  async _parseBillPdf(buf, fileName, expectedType, fileMeta = {}) {
    const pdf = await pdfParse(buf);
    return this.parseBillText(String(pdf?.text || ''), {
      fileName,
      expectedType,
      driveFileId: fileMeta?.driveFileId || null,
      driveWebViewLink: fileMeta?.driveWebViewLink || null
    });
  }

  async syncFromDrive({ force = false } = {}) {
    if (this._syncing) {
      return { success: true, alreadySyncing: true, summary: this.getStatus() };
    }
    if (!this.config.luceFolderId && !this.config.gasFolderId) {
      throw new Error('Cartelle Dolomiti Energia Drive non configurate.');
    }

    this._syncing = true;
    try {
      const effectiveForce = Boolean(force) || Number(this.data.parserVersion || 0) < PARSER_VERSION;
      const token = await volvoTripsSync._getAccessToken();
      const fileVersions = effectiveForce ? {} : { ...(this.data.fileVersions || {}) };

      const luceMap = new Map();
      if (!effectiveForce && Array.isArray(this.data.electricityBills)) {
        for (const b of this.data.electricityBills) luceMap.set(b.id, b);
      }
      const gasMap = new Map();
      if (!effectiveForce && Array.isArray(this.data.gasBills)) {
        for (const b of this.data.gasBills) gasMap.set(b.id, b);
      }

      let filesProcessed = 0;
      let filesSkipped = 0;

      const processFolder = async (folderId, type, targetMap) => {
        if (!folderId) return;
        const files = await this._collectPdfFiles(folderId, token);
        for (const f of files) {
          if (fileVersions[f.id] === f.modifiedTime && !effectiveForce) {
            filesSkipped++;
            continue;
          }
          try {
            const buf = await this._downloadPdfBuffer(f.id, token);
            const parsed = await this._parseBillPdf(buf, f.name, type, {
              driveFileId: f.id || null,
              driveWebViewLink: f.webViewLink || null
            });
            if (parsed) {
              targetMap.set(parsed.id, parsed);
            }
            fileVersions[f.id] = f.modifiedTime;
            filesProcessed++;
          } catch (err) {
            console.warn(`[DolomitiBillsSync] Errore parsing ${f.name}:`, err.message);
          }
        }
      };

      await processFolder(this.config.luceFolderId, 'electricity', luceMap);
      await processFolder(this.config.gasFolderId, 'gas', gasMap);

      const electricityBills = Array.from(luceMap.values()).sort((a, b) => b.sortKey - a.sortKey);
      const gasBills = Array.from(gasMap.values()).sort((a, b) => b.sortKey - a.sortKey);

      this.data = {
        parserVersion: PARSER_VERSION,
        electricityBills,
        gasBills,
        fileVersions,
        lastSyncAt: new Date().toISOString(),
        lastSyncError: null
      };
      await this._saveData();

      const rates = this.getCurrentRates();
      eventLogger.log('energy', `🧾 [Dolomiti Bollette] Sync completato: ${electricityBills.length} bollette luce (${rates.electricityEurPerKwh} €/kWh), ${gasBills.length} bollette gas (${rates.gasEurPerSmc} €/Smc)`);
      return { success: true, summary: this.getStatus(), rates };
    } catch (err) {
      this.data.lastSyncError = err.message;
      await this._saveData();
      throw err;
    } finally {
      this._syncing = false;
    }
  }

  _getAverageUnitPrice(bills) {
    const valid = (bills || []).filter((b) => typeof b.unitPriceGross === 'number' && b.unitPriceGross > 0);
    if (!valid.length) return null;
    const sum = valid.reduce((s, b) => s + b.unitPriceGross, 0);
    return +(sum / valid.length).toFixed(4);
  }

  getElectricityRateForMonth(year, monthIndex) {
    const key = `${year}-${monthIndex}`;
    const bills = this.data.electricityBills || [];
    const matching = bills.filter((b) => Array.isArray(b.monthsCovered) && b.monthsCovered.includes(key));
    if (matching.length > 0) {
      const avg = matching.reduce((s, b) => s + b.unitPriceGross, 0) / matching.length;
      return {
        pricePerKwh: +avg.toFixed(4),
        source: 'bill',
        billLabel: matching.map((b) => b.periodLabel).join(', ')
      };
    }
    const avgAll = this._getAverageUnitPrice(bills);
    if (avgAll !== null) {
      return {
        pricePerKwh: avgAll,
        source: 'average',
        billLabel: `Media ${bills.length} bollette`
      };
    }
    return {
      pricePerKwh: 0.22,
      source: 'default',
      billLabel: 'Stima base'
    };
  }

  getGasRateForMonth(year, monthIndex) {
    const key = `${year}-${monthIndex}`;
    const bills = this.data.gasBills || [];
    const matching = bills.filter((b) => Array.isArray(b.monthsCovered) && b.monthsCovered.includes(key));
    if (matching.length > 0) {
      const avg = matching.reduce((s, b) => s + b.unitPriceGross, 0) / matching.length;
      return {
        pricePerSmc: +avg.toFixed(4),
        source: 'bill',
        billLabel: matching.map((b) => b.periodLabel).join(', ')
      };
    }
    const avgAll = this._getAverageUnitPrice(bills);
    if (avgAll !== null) {
      return {
        pricePerSmc: avgAll,
        source: 'average',
        billLabel: `Media ${bills.length} bollette`
      };
    }
    return {
      pricePerSmc: 0.87,
      source: 'default',
      billLabel: 'Stima base'
    };
  }

  getCurrentRates() {
    const luceBills = this.data.electricityBills || [];
    const gasBills = this.data.gasBills || [];
    const latestLuce = luceBills[0] || null;
    const latestGas = gasBills[0] || null;
    const avgLuce = this._getAverageUnitPrice(luceBills);
    const avgGas = this._getAverageUnitPrice(gasBills);

    return {
      electricityEurPerKwh: latestLuce?.unitPriceGross ?? avgLuce ?? 0.22,
      electricityAvgEurPerKwh: avgLuce ?? 0.22,
      electricityNetEurPerKwh: latestLuce?.unitPriceNet ?? null,
      electricitySource: latestLuce ? 'bill' : (avgLuce ? 'average' : 'default'),
      electricityBillsCount: luceBills.length,
      latestElectricityPeriod: latestLuce?.periodLabel || null,
      electricityOffer: latestLuce?.offer || 'Mitica Energia 36 Bioraria Web',

      gasEurPerSmc: latestGas?.unitPriceGross ?? avgGas ?? 0.87,
      gasAvgEurPerSmc: avgGas ?? 0.87,
      gasNetEurPerSmc: latestGas?.unitPriceNet ?? null,
      gasSource: latestGas ? 'bill' : (avgGas ? 'average' : 'default'),
      gasBillsCount: gasBills.length,
      latestGasPeriod: latestGas?.periodLabel || null,
      gasOffer: latestGas?.offer || 'Mitica Gas 24 Web',

      lastSyncAt: this.data.lastSyncAt,
      lastSyncError: this.data.lastSyncError
    };
  }

  getStatus() {
    return {
      configured: this.isConfigured(),
      hasLuceFolderId: Boolean(this.config.luceFolderId),
      hasGasFolderId: Boolean(this.config.gasFolderId),
      syncing: this._syncing,
      ...this.getCurrentRates()
    };
  }

  getFullData() {
    return {
      status: { ...this.getStatus(), parserVersion: Number(this.data.parserVersion || 0) },
      electricityBills: this.data.electricityBills || [],
      gasBills: this.data.gasBills || []
    };
  }
}

module.exports = new DolomitiBillsSync();
module.exports.PARSER_VERSION = PARSER_VERSION;
module.exports.parseFlexibleItDate = parseFlexibleItDate;
