'use strict';

const crypto = require('crypto');

const GAS_KWH_PER_SMC = 10.69;
const BOILER_EFFICIENCY = 0.95;
const AI_REPORT_KV_KEY = 'dolomiti-bills-ai-report';

const MONTH_SHORT_IT = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
const MONTH_NAMES_IT = [
  'Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno',
  'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'
];

let _aiReportMemoryCache = null;

function round(val, dec = 2) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  const f = 10 ** dec;
  return Math.round(n * f) / f;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function daysInMonth(year, month1Based) {
  return new Date(year, month1Based, 0).getDate();
}

function parseMonthKey(key) {
  const m = String(key || '').match(/^(\d{4})-(\d{1,2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null;
  return { year, month, ym: `${year}-${pad2(month)}`, key: `${year}-${month}` };
}

function formatMonthLabel(year, month) {
  return `${MONTH_SHORT_IT[month - 1] || month} ${year}`;
}

function csvEscape(val) {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function safeIsoDate(val) {
  if (!val) return null;
  const m = String(val).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function deriveDatesFromMonths(monthsCovered) {
  const parsed = (Array.isArray(monthsCovered) ? monthsCovered : [])
    .map(parseMonthKey)
    .filter(Boolean)
    .sort((a, b) => (a.year - b.year) || (a.month - b.month));
  if (!parsed.length) return { startDate: null, endDate: null };
  const first = parsed[0];
  const last = parsed[parsed.length - 1];
  return {
    startDate: `${first.year}-${pad2(first.month)}-01`,
    endDate: `${last.year}-${pad2(last.month)}-${pad2(daysInMonth(last.year, last.month))}`
  };
}

function normalizeBillRecord(bill) {
  if (!bill || typeof bill !== 'object') return null;
  const type = bill.type === 'gas' || String(bill.id || '').startsWith('gas|') ? 'gas' : 'electricity';
  const monthsCovered = Array.isArray(bill.monthsCovered) ? bill.monthsCovered.slice() : [];
  const monthsCount = Math.max(1, Number(bill.monthsCount) || monthsCovered.length || 1);
  const derivedDates = deriveDatesFromMonths(monthsCovered);
  const startDate = safeIsoDate(bill.startDate) || derivedDates.startDate;
  const endDate = safeIsoDate(bill.endDate) || derivedDates.endDate;

  const quantity = round(bill.quantity ?? bill.quantityKwh ?? bill.quantitySmc ?? 0, 2);
  const quotaConsumiEur = round(bill.quotaConsumiEur ?? 0, 2);
  const fixedNetEur = round(bill.fixedNetEur ?? 0, 2);
  const canoneTvEur = round(bill.canoneTvEur ?? 0, 2);
  const billExCanoneEur = round(bill.totalBollettaEur ?? (quotaConsumiEur + fixedNetEur), 2);

  let variableGrossEur;
  if (Number.isFinite(Number(bill.variableGrossEur))) {
    variableGrossEur = round(bill.variableGrossEur, 2);
  } else {
    const denomNet = quotaConsumiEur + fixedNetEur;
    variableGrossEur = denomNet > 0 ? round(billExCanoneEur * (quotaConsumiEur / denomNet), 2) : quotaConsumiEur;
  }

  const fixedGrossEur = Number.isFinite(Number(bill.fixedGrossEur))
    ? round(Math.max(0, Number(bill.fixedGrossEur)), 2)
    : round(Math.max(0, billExCanoneEur - variableGrossEur), 2);

  const taxesAndVatEur = Number.isFinite(Number(bill.taxesAndVatEur))
    ? round(Math.max(0, Number(bill.taxesAndVatEur)), 2)
    : round(Math.max(0, billExCanoneEur - (quotaConsumiEur + fixedNetEur)), 2);

  const totalToPayEur = Number.isFinite(Number(bill.totalToPayEur))
    ? round(Number(bill.totalToPayEur), 2)
    : round(billExCanoneEur + canoneTvEur, 2);

  const unitPriceNet = Number.isFinite(Number(bill.unitPriceNet))
    ? round(bill.unitPriceNet, 4)
    : (quantity > 0 ? round(quotaConsumiEur / quantity, 4) : 0);

  const unitPriceGross = Number.isFinite(Number(bill.unitPriceGross))
    ? round(bill.unitPriceGross, 4)
    : (quantity > 0 ? round(variableGrossEur / quantity, 4) : 0);

  const driveFileId = bill.driveFileId || null;
  const driveWebViewLink = bill.driveWebViewLink
    || (driveFileId ? `https://drive.google.com/file/d/${driveFileId}/view` : null);

  const validReadingTypes = ['conguaglio', 'stimata', 'autolettura', 'effettiva', 'unknown'];
  const readingType = validReadingTypes.includes(bill.readingType) ? bill.readingType : 'unknown';

  const bands = (type === 'electricity' && bill.bands && typeof bill.bands === 'object')
    ? {
        scheme: bill.bands.scheme || 'trioraria',
        f1Kwh: bill.bands.f1Kwh !== undefined && bill.bands.f1Kwh !== null ? round(bill.bands.f1Kwh, 2) : null,
        f2Kwh: bill.bands.f2Kwh !== undefined && bill.bands.f2Kwh !== null ? round(bill.bands.f2Kwh, 2) : null,
        f3Kwh: bill.bands.f3Kwh !== undefined && bill.bands.f3Kwh !== null ? round(bill.bands.f3Kwh, 2) : null,
        f23Kwh: bill.bands.f23Kwh !== undefined && bill.bands.f23Kwh !== null ? round(bill.bands.f23Kwh, 2) : null
      }
    : null;

  const correctionFactorC = type === 'gas' && Number.isFinite(Number(bill.correctionFactorC))
    ? round(bill.correctionFactorC, 6)
    : null;

  return {
    id: String(bill.id || `${type}|${startDate || 'na'}|${endDate || 'na'}`),
    type,
    sortKey: Number(bill.sortKey) || 0,
    periodLabel: String(bill.periodLabel || ''),
    monthsCovered,
    monthsCount,
    startDate,
    endDate,
    issuedDate: safeIsoDate(bill.issuedDate),
    dueDate: safeIsoDate(bill.dueDate),
    offer: String(bill.offer || 'Dolomiti Energia'),
    quantity,
    unit: type === 'gas' ? 'Smc' : 'kWh',
    quotaConsumiEur,
    fixedNetEur,
    fixedGrossEur,
    taxesAndVatEur,
    canoneTvEur,
    totalBollettaEur: billExCanoneEur,
    totalToPayEur,
    variableGrossEur,
    unitPriceNet,
    unitPriceGross,
    bands,
    readingType,
    correctionFactorC,
    driveFileId,
    driveWebViewLink,
    sourceFile: String(bill.sourceFile || '')
  };
}

function getEstimatedCopFromOutdoorTemp(outdoorTempC) {
  if (typeof outdoorTempC !== 'number' || !Number.isFinite(outdoorTempC)) return 3.2;
  if (outdoorTempC >= 10) return 3.6;
  if (outdoorTempC >= 5) return 3.2;
  if (outdoorTempC >= 0) return 2.8;
  return 2.4;
}

function computeThermalEconomics({
  electricityEurPerKwh = 0.22,
  gasEurPerSmc = 0.87,
  effectiveTariffs = null,
  outdoorTempC = null
} = {}) {
  const elecRate = Number(electricityEurPerKwh) > 0 ? Number(electricityEurPerKwh) : 0.22;
  const gasRate = Number(gasEurPerSmc) > 0 ? Number(gasEurPerSmc) : 0.87;
  const tempVal = typeof outdoorTempC === 'number' && Number.isFinite(outdoorTempC) ? round(outdoorTempC, 1) : null;
  const estimatedCop = getEstimatedCopFromOutdoorTemp(tempVal);

  const gasEurPerThermalKwh = round(gasRate / (GAS_KWH_PER_SMC * BOILER_EFFICIENCY), 4);
  const haierEurPerThermalKwh = round(elecRate / estimatedCop, 4);
  const breakevenCop = gasEurPerThermalKwh > 0 ? round(elecRate / gasEurPerThermalKwh, 2) : null;

  const bandsRates = {
    F1: Number(effectiveTariffs?.F1) > 0 ? Number(effectiveTariffs.F1) : round(elecRate * 1.12, 4),
    F2: Number(effectiveTariffs?.F2) > 0 ? Number(effectiveTariffs.F2) : round(elecRate, 4),
    F3: Number(effectiveTariffs?.F3) > 0 ? Number(effectiveTariffs.F3) : round(elecRate * 0.86, 4)
  };

  const haierByBand = {
    F1: round(bandsRates.F1 / estimatedCop, 4),
    F2: round(bandsRates.F2 / estimatedCop, 4),
    F3: round(bandsRates.F3 / estimatedCop, 4)
  };

  const copSensitivity = [2.5, 3.0, 3.5].map((cop) => {
    const eurPerThermalKwh = round(elecRate / cop, 4);
    const deltaPct = gasEurPerThermalKwh > 0
      ? round(((eurPerThermalKwh - gasEurPerThermalKwh) / gasEurPerThermalKwh) * 100, 1)
      : 0;
    return { cop, haierEurPerThermalKwh: eurPerThermalKwh, deltaVsGasPct: deltaPct };
  });

  let winner = 'tie';
  let savingsPct = 0;
  let summaryLabel = 'Pareggio sostanziale tra pompa di calore Haier e caldaia Gas Bosch';

  if (gasEurPerThermalKwh > 0 && haierEurPerThermalKwh > 0) {
    const diffRatio = (haierEurPerThermalKwh - gasEurPerThermalKwh) / gasEurPerThermalKwh;
    if (Math.abs(diffRatio) <= 0.03) {
      winner = 'tie';
      savingsPct = round(Math.abs(diffRatio) * 100, 1);
    } else if (haierEurPerThermalKwh < gasEurPerThermalKwh) {
      winner = 'haier_ac';
      savingsPct = round(((gasEurPerThermalKwh - haierEurPerThermalKwh) / gasEurPerThermalKwh) * 100, 1);
      summaryLabel = `Haier AC più conveniente di circa ${savingsPct}% a COP ${estimatedCop}`;
    } else {
      winner = 'bosch_gas';
      savingsPct = round(((haierEurPerThermalKwh - gasEurPerThermalKwh) / haierEurPerThermalKwh) * 100, 1);
      summaryLabel = `Caldaia Bosch Gas più conveniente di circa ${savingsPct}% a COP ${estimatedCop}`;
    }
  }

  return {
    constants: {
      gasKwhPerSmc: GAS_KWH_PER_SMC,
      boilerEfficiency: BOILER_EFFICIENCY
    },
    inputs: {
      electricityEurPerKwh: round(elecRate, 4),
      gasEurPerSmc: round(gasRate, 4),
      outdoorTempC: tempVal
    },
    estimatedCop,
    breakevenCop,
    gasEurPerThermalKwh,
    haierEurPerThermalKwh,
    haierByBand,
    copSensitivity,
    winner,
    savingsPct,
    summaryLabel
  };
}

function buildWallboxMonthlyMap(wallboxSync) {
  const map = new Map();
  const raw = typeof wallboxSync?.getHistoryData === 'function'
    ? wallboxSync.getHistoryData({ year: 'all', month: 'all', limit: 300 })
    : (wallboxSync?.data || wallboxSync || {});
  const monthlySummaries = Array.isArray(raw?.monthlySummaries) ? raw.monthlySummaries : [];
  for (const ms of monthlySummaries) {
    if (!ms?.year || !ms?.monthIndex) continue;
    const key = `${ms.year}-${ms.monthIndex}`;
    map.set(key, round((map.get(key) || 0) + (Number(ms.energyKwh) || 0), 2));
  }
  return map;
}

function buildBoschMonthlyMap(boschHistory) {
  const byYm = new Map();
  const monthly = Array.isArray(boschHistory?.monthly) ? boschHistory.monthly : [];
  for (const m of monthly) {
    const year = Number(m?.year);
    const month = Number(m?.month);
    if (!year || !month) continue;
    const key = `${year}-${month}`;
    const total = Number(m.gasTotal ?? ((Number(m.gasHeating) || 0) + (Number(m.gasDhw) || 0)));
    byYm.set(key, round((byYm.get(key) || 0) + (Number.isFinite(total) ? total : 0), 2));
  }

  const daily = Array.isArray(boschHistory?.daily) ? boschHistory.daily : [];
  const dailyByYm = new Map();
  for (const d of daily) {
    const ym = String(d?.yearMonth || '');
    const m = ym.match(/^(\d{4})-(\d{1,2})$/);
    if (!m) continue;
    const key = `${Number(m[1])}-${Number(m[2])}`;
    const total = Number(d.gasTotal ?? ((Number(d.gasHeating) || 0) + (Number(d.gasDhw) || 0)));
    dailyByYm.set(key, round((dailyByYm.get(key) || 0) + (Number.isFinite(total) ? total : 0), 2));
  }

  for (const [k, v] of dailyByYm.entries()) {
    if (!byYm.has(k) || v > (byYm.get(k) || 0)) {
      byYm.set(k, v);
    }
  }
  return byYm;
}

function buildDataSignature(electricityBills, gasBills) {
  const compact = [...electricityBills, ...gasBills]
    .map((b) => `${b.id}|${b.quantity}|${b.totalToPayEur}|${b.readingType}`)
    .sort()
    .join(';');
  return crypto.createHash('sha256').update(compact).digest('hex').slice(0, 16);
}

function detectCycleMonths(bills, defaultCycle = 1) {
  if (!Array.isArray(bills) || bills.length === 0) return defaultCycle;
  const counts = { 1: 0, 2: 0 };
  for (const b of bills) {
    if (b.monthsCount === 2) counts[2]++;
    else if (b.monthsCount === 1) counts[1]++;
  }
  if (counts[2] > counts[1]) return 2;
  if (counts[1] > counts[2]) return 1;
  return defaultCycle;
}

function buildYoySeries(bills) {
  const monthBuckets = new Map(); // year -> Map<month, { qty, eur, isProRata }>
  for (const b of bills) {
    const count = Math.max(1, b.monthsCount || 1);
    const isProRata = count > 1;
    const qtyPerMonth = b.quantity / count;
    const eurPerMonth = b.totalToPayEur / count;
    for (const mk of b.monthsCovered) {
      const parsed = parseMonthKey(mk);
      if (!parsed) continue;
      if (!monthBuckets.has(parsed.year)) monthBuckets.set(parsed.year, new Map());
      const ymMap = monthBuckets.get(parsed.year);
      const prev = ymMap.get(parsed.month) || { qty: 0, eur: 0, isProRata: false };
      prev.qty += qtyPerMonth;
      prev.eur += eurPerMonth;
      prev.isProRata = prev.isProRata || isProRata;
      ymMap.set(parsed.month, prev);
    }
  }

  const years = Array.from(monthBuckets.keys()).sort((a, b) => b - a);
  const currentYear = years[0] || null;
  const previousYear = years[1] || null;
  const curMap = currentYear ? monthBuckets.get(currentYear) : new Map();
  const prevMap = previousYear ? monthBuckets.get(previousYear) : new Map();

  const labels = MONTH_SHORT_IT.slice();
  const currentYearMonthly = [];
  const previousYearMonthly = [];
  let ytdCurQty = 0;
  let ytdPrevQty = 0;
  let ytdCurEur = 0;
  let ytdPrevEur = 0;
  let commonMonthsCount = 0;

  for (let m = 1; m <= 12; m++) {
    const c = curMap.get(m) || null;
    const p = prevMap.get(m) || null;
    currentYearMonthly.push(c ? { month: m, qty: round(c.qty, 2), eur: round(c.eur, 2), isProRata: c.isProRata } : null);
    previousYearMonthly.push(p ? { month: m, qty: round(p.qty, 2), eur: round(p.eur, 2), isProRata: p.isProRata } : null);
    if (c && p) {
      ytdCurQty += c.qty;
      ytdPrevQty += p.qty;
      ytdCurEur += c.eur;
      ytdPrevEur += p.eur;
      commonMonthsCount++;
    }
  }

  const deltaQtyPct = ytdPrevQty > 0 ? round(((ytdCurQty - ytdPrevQty) / ytdPrevQty) * 100, 1) : null;
  const deltaEurPct = ytdPrevEur > 0 ? round(((ytdCurEur - ytdPrevEur) / ytdPrevEur) * 100, 1) : null;

  return {
    currentYear,
    previousYear,
    labels,
    currentYearMonthly,
    previousYearMonthly,
    ytd: {
      commonMonthsCount,
      currentQty: round(ytdCurQty, 2),
      previousQty: round(ytdPrevQty, 2),
      currentEur: round(ytdCurEur, 2),
      previousEur: round(ytdPrevEur, 2),
      deltaQtyPct,
      deltaEurPct
    }
  };
}

function buildCostBreakdownSeries(bills) {
  return bills.map((b) => {
    const monthlyFactor = 1 / Math.max(1, b.monthsCount);
    return {
      id: b.id,
      periodLabel: b.periodLabel,
      shortLabel: b.monthsCovered.length > 0
        ? (b.monthsCount > 1
            ? `${b.monthsCovered[0].slice(5)}–${b.monthsCovered[b.monthsCovered.length - 1].slice(5)}/${b.monthsCovered[b.monthsCovered.length - 1].slice(2, 4)}`
            : `${b.monthsCovered[0].slice(5)}/${b.monthsCovered[0].slice(2, 4)}`)
        : b.periodLabel,
      monthsCount: b.monthsCount,
      monthlyFactor: round(monthlyFactor, 4),
      quantity: b.quantity,
      quantityMonthly: round(b.quantity * monthlyFactor, 2),
      variableGrossEur: b.variableGrossEur,
      fixedGrossEur: b.fixedGrossEur,
      canoneTvEur: b.canoneTvEur,
      totalToPayEur: b.totalToPayEur,
      variableGrossMonthlyEur: round(b.variableGrossEur * monthlyFactor, 2),
      fixedGrossMonthlyEur: round(b.fixedGrossEur * monthlyFactor, 2),
      canoneTvMonthlyEur: round(b.canoneTvEur * monthlyFactor, 2),
      totalToPayMonthlyEur: round(b.totalToPayEur * monthlyFactor, 2),
      quotaConsumiEur: b.quotaConsumiEur,
      fixedNetEur: b.fixedNetEur,
      taxesAndVatEur: b.taxesAndVatEur,
      unitPriceNet: b.unitPriceNet,
      unitPriceGross: b.unitPriceGross
    };
  });
}

function findPendingClosedPeriods(bills, nowDate) {
  if (!Array.isArray(bills) || bills.length === 0) return [];
  const billedKeys = new Set();
  let lastParsed = null;
  for (const b of bills) {
    for (const mk of b.monthsCovered) {
      billedKeys.add(mk);
      const p = parseMonthKey(mk);
      if (p && (!lastParsed || (p.year > lastParsed.year) || (p.year === lastParsed.year && p.month > lastParsed.month))) {
        lastParsed = p;
      }
    }
  }
  if (!lastParsed) return [];

  const curYear = nowDate.getFullYear();
  const curMonth = nowDate.getMonth() + 1;
  const pending = [];
  let y = lastParsed.year;
  let m = lastParsed.month + 1;
  if (m > 12) { m = 1; y++; }
  let guard = 0;
  while ((y < curYear || (y === curYear && m < curMonth)) && guard < 24) {
    const key = `${y}-${m}`;
    if (!billedKeys.has(key)) {
      pending.push({
        key,
        ym: `${y}-${pad2(m)}`,
        label: `${MONTH_NAMES_IT[m - 1]} ${y}`
      });
    }
    m++;
    if (m > 12) { m = 1; y++; }
    guard++;
  }
  return pending;
}

function readOutdoorTempFromSources(evClimateHub, boschHistory, thermalAnalytics) {
  const candidates = [
    evClimateHub?.getUnifiedStatus?.()?.bosch?.outdoorTemp,
    evClimateHub?.getUnifiedStatus?.()?.bosch?.outsideTemperature,
    boschHistory?.totals?.outdoorTempAvg,
    thermalAnalytics?.outdoorTempAvg
  ];
  for (const c of candidates) {
    const n = Number(c);
    if (Number.isFinite(n)) return n;
  }
  const daily = Array.isArray(boschHistory?.daily) ? boschHistory.daily : [];
  if (daily.length > 0) {
    const last = daily[daily.length - 1];
    if (typeof last?.outdoorTempAvg === 'number' && Number.isFinite(last.outdoorTempAvg)) {
      return last.outdoorTempAvg;
    }
  }
  return null;
}

async function computeBillsAnalytics({
  electricityBills = [],
  gasBills = [],
  electricityHistory = null,
  wallboxSync = null,
  boschHistory = null,
  thermalAnalytics = null,
  merossEnergy = null,
  evClimateHub = null,
  aiReport = null,
  nowDate = new Date()
} = {}) {
  const now = nowDate instanceof Date ? nowDate : new Date(nowDate);
  const normElec = (Array.isArray(electricityBills) ? electricityBills : [])
    .map(normalizeBillRecord)
    .filter(Boolean)
    .sort((a, b) => a.sortKey - b.sortKey);

  const normGas = (Array.isArray(gasBills) ? gasBills : [])
    .map(normalizeBillRecord)
    .filter(Boolean)
    .sort((a, b) => a.sortKey - b.sortKey);

  const wallboxMonthlyMap = buildWallboxMonthlyMap(wallboxSync);
  const boschMonthlyMap = buildBoschMonthlyMap(boschHistory);

  const queryDaily = async (startDate, endDate) => {
    if (!startDate || !endDate || typeof electricityHistory?._queryMergedDailyRange !== 'function') {
      return [];
    }
    try {
      const rows = await electricityHistory._queryMergedDailyRange(startDate, endDate);
      return Array.isArray(rows) ? rows : [];
    } catch (_) {
      return [];
    }
  };

  // 1. Riconciliazione Ufficiale Luce
  const electricityRecon = [];
  for (const bill of normElec) {
    const rows = await queryDaily(bill.startDate, bill.endDate);
    let liveDailyWallboxKwh = 0;
    let merossKwh = 0;
    let shellyKwh = 0;
    let measuredF1 = 0;
    let measuredF2 = 0;
    let measuredF3 = 0;

    for (const r of rows) {
      const kwh = Number(r?.kwh) || 0;
      const src = String(r?.source || '').toLowerCase();
      if (src === 'wallbox') {
        liveDailyWallboxKwh += kwh;
      } else if (r?.include_in_house_sum !== 0) {
        if (src === 'shelly') shellyKwh += kwh;
        else merossKwh += kwh;
        measuredF1 += Number(r?.kwh_f1) || 0;
        measuredF2 += Number(r?.kwh_f2) || 0;
        measuredF3 += Number(r?.kwh_f3) || 0;
      }
    }

    let pdfMonthlyWallboxKwh = 0;
    for (const mk of bill.monthsCovered) {
      pdfMonthlyWallboxKwh += wallboxMonthlyMap.get(mk) || 0;
    }

    const wallboxKwh = round(Math.max(pdfMonthlyWallboxKwh, liveDailyWallboxKwh), 2);
    const plugsKwh = round(merossKwh + shellyKwh, 2);
    const billKwh = bill.quantity;
    const unmonitoredKwh = round(Math.max(0, billKwh - wallboxKwh - plugsKwh), 2);

    const hasPlugsTelemetry = plugsKwh > 0.5;
    const totalShareBase = billKwh > 0 ? Math.max(billKwh, wallboxKwh + plugsKwh) : 0;
    let wallboxPct = 0;
    let plugsPct = 0;
    let unmonitoredPct = 0;
    if (totalShareBase > 0) {
      wallboxPct = Math.round((wallboxKwh / totalShareBase) * 100);
      plugsPct = Math.round((plugsKwh / totalShareBase) * 100);
      unmonitoredPct = Math.max(0, 100 - wallboxPct - plugsPct);
    }

    const unitRateGross = bill.unitPriceGross || 0;
    const monthsCount = Math.max(1, bill.monthsCount);

    electricityRecon.push({
      id: bill.id,
      periodLabel: bill.periodLabel,
      monthsCovered: bill.monthsCovered,
      monthsCount,
      billKwh,
      wallboxKwh,
      plugsKwh,
      merossKwh: round(merossKwh, 2),
      shellyKwh: round(shellyKwh, 2),
      unmonitoredKwh,
      wallboxPct,
      plugsPct,
      unmonitoredPct,
      wallboxEstEur: round(wallboxKwh * unitRateGross, 2),
      plugsEstEur: round(plugsKwh * unitRateGross, 2),
      unmonitoredEstEur: round(unmonitoredKwh * unitRateGross, 2),
      hasPlugsTelemetry,
      billBands: bill.bands,
      measuredBands: (measuredF1 + measuredF2 + measuredF3) > 0
        ? { f1Kwh: round(measuredF1, 2), f2Kwh: round(measuredF2, 2), f3Kwh: round(measuredF3, 2) }
        : null,
      normalizedMonthly: {
        billKwh: round(billKwh / monthsCount, 2),
        wallboxKwh: round(wallboxKwh / monthsCount, 2),
        plugsKwh: round(plugsKwh / monthsCount, 2),
        unmonitoredKwh: round(unmonitoredKwh / monthsCount, 2)
      }
    });
  }

  // 2. Riconciliazione Ufficiale Gas
  const gasRecon = [];
  const ratioSamples = [];
  for (const bill of normGas) {
    let boschM3 = 0;
    let hasBoschData = false;
    for (const mk of bill.monthsCovered) {
      if (boschMonthlyMap.has(mk)) {
        boschM3 += boschMonthlyMap.get(mk) || 0;
        hasBoschData = true;
      }
    }
    boschM3 = round(boschM3, 2);
    if (hasBoschData && boschM3 > 1 && bill.quantity > 1) {
      const r = bill.quantity / boschM3;
      if (r >= 0.8 && r <= 1.3) ratioSamples.push(r);
    }

    const deltaUnits = hasBoschData ? round(bill.quantity - boschM3, 2) : null;
    const deltaPct = (hasBoschData && boschM3 > 0)
      ? round(((bill.quantity - boschM3) / boschM3) * 100, 1)
      : null;

    const reasons = [];
    if (hasBoschData && deltaPct !== null && Math.abs(deltaPct) > 20) {
      reasons.push(`Scostamento ${deltaPct > 0 ? '+' : ''}${deltaPct}% rispetto a Bosch`);
    }
    if (bill.readingType === 'stimata') reasons.push('Lettura stimata in bolletta');
    if (bill.readingType === 'conguaglio') reasons.push('Bolletta di conguaglio');

    const anomalyFlag = reasons.length > 0;
    const monthsCount = Math.max(1, bill.monthsCount);

    gasRecon.push({
      id: bill.id,
      periodLabel: bill.periodLabel,
      monthsCovered: bill.monthsCovered,
      monthsCount,
      billSmc: bill.quantity,
      boschM3: hasBoschData ? boschM3 : null,
      hasBoschData,
      deltaUnits,
      deltaPct,
      readingType: bill.readingType,
      correctionFactorC: bill.correctionFactorC,
      anomalyFlag,
      anomalyReason: reasons.join(' · ') || null,
      normalizedMonthly: {
        billSmc: round(bill.quantity / monthsCount, 2),
        boschM3: hasBoschData ? round(boschM3 / monthsCount, 2) : null
      }
    });
  }

  // 3. Scomposizione Costi & Trend Prezzi
  const costBreakdown = {
    electricity: buildCostBreakdownSeries(normElec),
    gas: buildCostBreakdownSeries(normGas)
  };
  const priceTrend = {
    electricity: normElec.map((b) => ({
      id: b.id,
      periodLabel: b.periodLabel,
      unitPriceNet: b.unitPriceNet,
      unitPriceGross: b.unitPriceGross
    })),
    gas: normGas.map((b) => ({
      id: b.id,
      periodLabel: b.periodLabel,
      unitPriceNet: b.unitPriceNet,
      unitPriceGross: b.unitPriceGross
    }))
  };

  // 4. Proiezione Live "Prossima Bolletta in Arrivo"
  const curYear = now.getFullYear();
  const curMonth = now.getMonth() + 1;
  const curDay = now.getDate();

  // Luce projection
  const elecCycleMonths = detectCycleMonths(normElec, 2);
  const elecPendingClosed = findPendingClosedPeriods(normElec, now);
  const latestElec = normElec.length > 0 ? normElec[normElec.length - 1] : null;
  const latestElecRate = latestElec?.unitPriceGross || 0.22;

  let cycleStartYear = curYear;
  let cycleStartMonth = curMonth;
  if (elecCycleMonths === 2) {
    // Allinea alla parità dell'ultima bolletta se presente, altrimenti dispari (Gen-Feb, Mar-Apr, ...)
    const lastEndKey = latestElec?.monthsCovered?.[latestElec.monthsCovered.length - 1];
    const lastEndParsed = parseMonthKey(lastEndKey);
    const startEven = lastEndParsed ? (lastEndParsed.month % 2 === 0 ? false : true) : false;
    if (startEven) {
      cycleStartMonth = curMonth % 2 === 0 ? curMonth : (curMonth === 1 ? 12 : curMonth - 1);
      if (curMonth === 1) cycleStartYear = curYear - 1;
    } else {
      cycleStartMonth = curMonth % 2 === 1 ? curMonth : curMonth - 1;
    }
  }
  const cycleMonthsArr = [];
  let cy = cycleStartYear;
  let cm = cycleStartMonth;
  for (let i = 0; i < elecCycleMonths; i++) {
    cycleMonthsArr.push({ year: cy, month: cm, key: `${cy}-${cm}` });
    cm++;
    if (cm > 12) { cm = 1; cy++; }
  }
  const firstCycleM = cycleMonthsArr[0];
  const lastCycleM = cycleMonthsArr[cycleMonthsArr.length - 1];
  const elecCycleStart = `${firstCycleM.year}-${pad2(firstCycleM.month)}-01`;
  const elecCycleEnd = `${lastCycleM.year}-${pad2(lastCycleM.month)}-${pad2(daysInMonth(lastCycleM.year, lastCycleM.month))}`;
  const todayIso = `${curYear}-${pad2(curMonth)}-${pad2(curDay)}`;
  const cycleTotalDays = Math.max(
    1,
    Math.round((new Date(elecCycleEnd) - new Date(elecCycleStart)) / 86400000) + 1
  );
  const rawElapsed = Math.round((new Date(todayIso) - new Date(elecCycleStart)) / 86400000) + 1;
  const daysElapsed = Math.min(cycleTotalDays, Math.max(1, rawElapsed));
  const progressPct = Math.min(100, Math.round((daysElapsed / cycleTotalDays) * 100));

  const cycleRows = await queryDaily(elecCycleStart, todayIso);
  let cyclePlugsKwh = 0;
  let cycleWallboxKwh = 0;
  for (const r of cycleRows) {
    const kwh = Number(r?.kwh) || 0;
    if (String(r?.source || '').toLowerCase() === 'wallbox') cycleWallboxKwh += kwh;
    else if (r?.include_in_house_sum !== 0) cyclePlugsKwh += kwh;
  }
  let cyclePdfWbKwh = 0;
  for (const mObj of cycleMonthsArr) cyclePdfWbKwh += wallboxMonthlyMap.get(mObj.key) || 0;
  cycleWallboxKwh = Math.max(cycleWallboxKwh, cyclePdfWbKwh);

  const telemetryPeriods = electricityRecon.filter((r) => r.hasPlugsTelemetry);
  let avgMonthlyUnmonitoredKwh = 0;
  let unmonitoredConfidence = 'low';
  let unmonitoredNote = 'Nessun periodo storico con telemetria prese attiva: stima basata sui consumi medi bolletta.';

  if (telemetryPeriods.length > 0) {
    avgMonthlyUnmonitoredKwh = round(
      telemetryPeriods.reduce((s, r) => s + r.normalizedMonthly.unmonitoredKwh, 0) / telemetryPeriods.length,
      2
    );
    if (telemetryPeriods.length >= 3) {
      unmonitoredConfidence = 'high';
      unmonitoredNote = `Basata su ${telemetryPeriods.length} periodi con telemetria prese attiva.`;
    } else {
      unmonitoredConfidence = 'medium';
      unmonitoredNote = `Basata su ${telemetryPeriods.length} ${telemetryPeriods.length === 1 ? 'periodo' : 'periodi'} con telemetria prese attiva.`;
    }
  } else if (normElec.length > 0) {
    const avgMonthlyTotal = normElec.reduce((s, b) => s + (b.quantity / b.monthsCount), 0) / normElec.length;
    avgMonthlyUnmonitoredKwh = round(avgMonthlyTotal, 2);
  }

  const paceFactor = cycleTotalDays / daysElapsed;
  const projectedPlugsKwh = cyclePlugsKwh > 0 ? cyclePlugsKwh * paceFactor : 0;
  const projectedWallboxKwh = cycleWallboxKwh > 0 ? cycleWallboxKwh * paceFactor : 0;
  const projectedUnmonitoredKwh = telemetryPeriods.length > 0
    ? avgMonthlyUnmonitoredKwh * elecCycleMonths
    : Math.max(0, (avgMonthlyUnmonitoredKwh * elecCycleMonths) - projectedPlugsKwh - projectedWallboxKwh);
  const projectedElecKwh = round(projectedPlugsKwh + projectedWallboxKwh + projectedUnmonitoredKwh, 1);

  const avgMonthlyFixedElec = normElec.length > 0
    ? normElec.reduce((s, b) => s + (b.fixedGrossEur / b.monthsCount), 0) / normElec.length
    : 12;
  const projectedElecVariableEur = round(projectedElecKwh * latestElecRate, 2);
  const projectedElecFixedEur = round(avgMonthlyFixedElec * elecCycleMonths, 2);
  const projectedCanoneTvEur = normElec.some((b) => b.canoneTvEur > 0) ? round(9 * elecCycleMonths, 2) : 0;
  const projectedElecTotalEur = round(projectedElecVariableEur + projectedElecFixedEur + projectedCanoneTvEur, 2);

  // Gas projection
  const gasPendingClosed = findPendingClosedPeriods(normGas, now);
  const latestGas = normGas.length > 0 ? normGas[normGas.length - 1] : null;
  const latestGasRate = latestGas?.unitPriceGross || 0.87;
  const gasCycleKey = `${curYear}-${curMonth}`;
  const gasDim = daysInMonth(curYear, curMonth);
  const gasProgressPct = Math.min(100, Math.round((curDay / gasDim) * 100));
  const gasBoschMtdM3 = round(boschMonthlyMap.get(gasCycleKey) || 0, 2);

  const rawAvgFactor = ratioSamples.length > 0
    ? ratioSamples.reduce((s, x) => s + x, 0) / ratioSamples.length
    : 1.0;
  const smcToM3Factor = round(Math.min(1.15, Math.max(0.90, rawAvgFactor)), 3);

  const avgMonthlyFixedGas = normGas.length > 0
    ? round(normGas.reduce((s, b) => s + (b.fixedGrossEur / b.monthsCount), 0) / normGas.length, 2)
    : 10;

  let projectedGasSmc = 0;
  if (gasBoschMtdM3 > 0) {
    projectedGasSmc = round((gasBoschMtdM3 / Math.max(1, curDay)) * gasDim * smcToM3Factor, 1);
  } else if (normGas.length > 0) {
    const sameMonthBills = normGas.filter((b) => b.monthsCovered.some((mk) => parseMonthKey(mk)?.month === curMonth));
    const refBills = sameMonthBills.length > 0 ? sameMonthBills : normGas.slice(-2);
    projectedGasSmc = round(
      refBills.reduce((s, b) => s + (b.quantity / b.monthsCount), 0) / refBills.length,
      1
    );
  }
  const projectedGasVariableEur = round(projectedGasSmc * latestGasRate, 2);
  const projectedGasTotalEur = round(projectedGasVariableEur + avgMonthlyFixedGas, 2);

  const projection = {
    electricity: {
      cycleMonths: elecCycleMonths,
      cycleLabel: elecCycleMonths === 2
        ? `${MONTH_SHORT_IT[firstCycleM.month - 1]}–${MONTH_SHORT_IT[lastCycleM.month - 1]} ${lastCycleM.year}`
        : `${MONTH_NAMES_IT[firstCycleM.month - 1]} ${firstCycleM.year}`,
      startDate: elecCycleStart,
      endDate: elecCycleEnd,
      daysElapsed,
      daysTotal: cycleTotalDays,
      progressPct,
      avgMonthlyUnmonitoredKwh,
      telemetryPeriodsCount: telemetryPeriods.length,
      confidence: unmonitoredConfidence,
      note: unmonitoredNote,
      projectedKwh: projectedElecKwh,
      projectedVariableEur: projectedElecVariableEur,
      projectedFixedEur: projectedElecFixedEur,
      projectedCanoneTvEur,
      projectedTotalEur: projectedElecTotalEur,
      minEur: round(Math.max(0, projectedElecTotalEur * 0.88), 2),
      maxEur: round(projectedElecTotalEur * 1.12, 2),
      pendingClosedPeriods: elecPendingClosed
    },
    gas: {
      cycleLabel: `${MONTH_NAMES_IT[curMonth - 1]} ${curYear}`,
      yearMonth: `${curYear}-${pad2(curMonth)}`,
      daysElapsed: curDay,
      daysTotal: gasDim,
      progressPct: gasProgressPct,
      boschMtdM3: gasBoschMtdM3,
      smcToM3Factor,
      projectedSmc: projectedGasSmc,
      projectedVariableEur: projectedGasVariableEur,
      avgMonthlyFixedGrossEur: avgMonthlyFixedGas,
      projectedTotalEur: projectedGasTotalEur,
      minEur: round(Math.max(0, projectedGasTotalEur * 0.85), 2),
      maxEur: round(projectedGasTotalEur * 1.15, 2),
      pendingClosedPeriods: gasPendingClosed
    }
  };

  // 5. YoY
  const yoy = {
    electricity: buildYoySeries(normElec),
    gas: buildYoySeries(normGas)
  };

  // 6. Convenienza Termica
  const effectiveTariffs = merossEnergy?.getEffectiveTariffs?.() || null;
  const outdoorTempC = readOutdoorTempFromSources(evClimateHub, boschHistory, thermalAnalytics);
  const thermalEconomics = computeThermalEconomics({
    electricityEurPerKwh: latestElecRate,
    gasEurPerSmc: latestGasRate,
    effectiveTariffs,
    outdoorTempC
  });

  // 7. Archivio Unificato (più recente prima)
  const archive = [...normElec, ...normGas].sort((a, b) => {
    if (b.sortKey !== a.sortKey) return b.sortKey - a.sortKey;
    return a.type.localeCompare(b.type);
  });

  // 8. Data signature & AI staleness
  const dataSignature = buildDataSignature(normElec, normGas);
  const aiReportStale = Boolean(aiReport && aiReport.dataSignature && aiReport.dataSignature !== dataSignature);

  return {
    generatedAt: now.toISOString(),
    dataSignature,
    summary: {
      electricityBillsCount: normElec.length,
      gasBillsCount: normGas.length,
      latestElectricityRate: round(latestElecRate, 4),
      latestGasRate: round(latestGasRate, 4),
      latestElectricityPeriod: latestElec?.periodLabel || null,
      latestGasPeriod: latestGas?.periodLabel || null,
      totalElectricityEur: round(normElec.reduce((s, b) => s + b.totalToPayEur, 0), 2),
      totalGasEur: round(normGas.reduce((s, b) => s + b.totalToPayEur, 0), 2)
    },
    reconciliation: {
      electricity: electricityRecon,
      gas: gasRecon
    },
    costBreakdown,
    priceTrend,
    projection,
    yoy,
    thermalEconomics,
    archive,
    aiReport: aiReport || null,
    aiReportStale
  };
}

function buildBillsCsv({ electricityBills = [], gasBills = [], type = 'all' } = {}) {
  const filter = ['electricity', 'gas'].includes(type) ? type : 'all';
  const rows = [];
  if (filter === 'all' || filter === 'electricity') {
    for (const b of electricityBills) {
      const n = normalizeBillRecord(b);
      if (n) rows.push(n);
    }
  }
  if (filter === 'all' || filter === 'gas') {
    for (const b of gasBills) {
      const n = normalizeBillRecord(b);
      if (n) rows.push(n);
    }
  }
  rows.sort((a, b) => b.sortKey - a.sortKey || a.type.localeCompare(b.type));

  const header = [
    'Tipo', 'Periodo', 'Mesi', 'Offerta', 'Emissione', 'Scadenza', 'Lettura',
    'Quantità', 'Unità', 'F1_kWh', 'F2_kWh', 'F3_kWh',
    'Consumi_Netti_EUR', 'Fissi_Netti_EUR', 'Imposte_IVA_EUR',
    'Variabile_Lorda_EUR', 'Fissi_Lordi_EUR', 'Canone_TV_EUR',
    'Totale_Bolletta_EUR', 'Totale_Da_Pagare_EUR',
    'Prezzo_Unitario_Netto', 'Prezzo_Unitario_Lordo', 'Link_Drive'
  ].join(',');

  const lines = rows.map((b) => [
    csvEscape(b.type === 'gas' ? 'Gas' : 'Luce'),
    csvEscape(b.periodLabel),
    csvEscape(b.monthsCount),
    csvEscape(b.offer),
    csvEscape(b.issuedDate || ''),
    csvEscape(b.dueDate || ''),
    csvEscape(b.readingType),
    csvEscape(b.quantity),
    csvEscape(b.unit),
    csvEscape(b.bands?.f1Kwh ?? ''),
    csvEscape(b.bands?.f2Kwh ?? ''),
    csvEscape(b.bands?.f3Kwh ?? ''),
    csvEscape(b.quotaConsumiEur),
    csvEscape(b.fixedNetEur),
    csvEscape(b.taxesAndVatEur),
    csvEscape(b.variableGrossEur),
    csvEscape(b.fixedGrossEur),
    csvEscape(b.canoneTvEur),
    csvEscape(b.totalBollettaEur),
    csvEscape(b.totalToPayEur),
    csvEscape(b.unitPriceNet),
    csvEscape(b.unitPriceGross),
    csvEscape(b.driveWebViewLink || '')
  ].join(','));

  return '\uFEFF' + [header, ...lines].join('\n');
}

async function getCachedBillsAiAnalysis(db) {
  if (_aiReportMemoryCache) return _aiReportMemoryCache;
  if (db && typeof db.getSetting === 'function') {
    try {
      const saved = await db.getSetting(AI_REPORT_KV_KEY);
      if (saved && typeof saved === 'object' && saved.generatedAt) {
        _aiReportMemoryCache = saved;
        return saved;
      }
    } catch (_) {}
  }
  return null;
}

function sanitizeAiReport(raw, dataSignature) {
  const validCategories = ['fasce', 'clima', 'consumi', 'anomalie'];
  const validSeverities = ['info', 'warning', 'opportunity'];
  const rawInsights = Array.isArray(raw?.insights) ? raw.insights : [];
  const insights = rawInsights.slice(0, 6).map((ins) => ({
    category: validCategories.includes(ins?.category) ? ins.category : 'consumi',
    severity: validSeverities.includes(ins?.severity) ? ins.severity : 'info',
    title: String(ins?.title || 'Suggerimento energetico').slice(0, 120),
    detail: String(ins?.detail || '').slice(0, 500),
    estimatedSavingsEurPerYear: round(Math.max(0, Number(ins?.estimatedSavingsEurPerYear) || 0), 0)
  }));

  const anomalies = (Array.isArray(raw?.anomalies) ? raw.anomalies : [])
    .slice(0, 6)
    .map((a) => String(a || '').slice(0, 240))
    .filter(Boolean);

  return {
    generatedAt: new Date().toISOString(),
    dataSignature,
    headline: String(raw?.headline || 'Analisi energetica completata').slice(0, 160),
    summary: String(raw?.summary || '').slice(0, 800),
    estimatedAnnualSavingsEur: round(Math.max(0, Number(raw?.estimatedAnnualSavingsEur) || 0), 0),
    thermalVerdict: String(raw?.thermalVerdict || '').slice(0, 400),
    anomalies,
    insights
  };
}

async function runBillsAiAnalysis({ analytics, thermalReport = null, aiGateway = null, db = null, force = false } = {}) {
  const dataSignature = analytics?.dataSignature || '';
  const cached = await getCachedBillsAiAnalysis(db);
  if (!force && cached && cached.dataSignature === dataSignature) {
    return cached;
  }
  if (!aiGateway || typeof aiGateway.generateJSON !== 'function') {
    throw new Error('AI Gateway Gemini non disponibile per analisi bollette.');
  }

  // Payload 100% anonimizzato: zero nomi file, POD, PDR, codici cliente, indirizzi
  const anonymizedPayload = {
    summary: analytics?.summary || {},
    thermalEconomics: analytics?.thermalEconomics || {},
    projection: {
      electricity: {
        cycleLabel: analytics?.projection?.electricity?.cycleLabel,
        projectedKwh: analytics?.projection?.electricity?.projectedKwh,
        projectedTotalEur: analytics?.projection?.electricity?.projectedTotalEur,
        confidence: analytics?.projection?.electricity?.confidence
      },
      gas: {
        cycleLabel: analytics?.projection?.gas?.cycleLabel,
        projectedSmc: analytics?.projection?.gas?.projectedSmc,
        projectedTotalEur: analytics?.projection?.gas?.projectedTotalEur
      }
    },
    yoy: {
      electricityYtd: analytics?.yoy?.electricity?.ytd || {},
      gasYtd: analytics?.yoy?.gas?.ytd || {}
    },
    electricityPeriods: (analytics?.reconciliation?.electricity || []).slice(-6).map((r) => ({
      periodLabel: r.periodLabel,
      billKwh: r.billKwh,
      wallboxKwh: r.wallboxKwh,
      plugsKwh: r.plugsKwh,
      unmonitoredKwh: r.unmonitoredKwh,
      hasPlugsTelemetry: r.hasPlugsTelemetry,
      billBands: r.billBands
    })),
    gasPeriods: (analytics?.reconciliation?.gas || []).slice(-6).map((r) => ({
      periodLabel: r.periodLabel,
      billSmc: r.billSmc,
      boschM3: r.boschM3,
      deltaPct: r.deltaPct,
      readingType: r.readingType,
      anomalyFlag: r.anomalyFlag
    })),
    thermalContext: thermalReport ? {
      avgOutdoorTempC: thermalReport.outdoorTempAvg ?? null,
      worstZone: thermalReport.summary?.worstEfficiencyZone || null
    } : null
  };

  const systemInstruction = 'Sei un analista energetico domestico italiano esperto. Rispondi ESCLUSIVAMENTE in JSON valido in italiano, con consigli pratici, concisi e numerici basati solo sui dati ricevuti.';
  const prompt = `Analizza i seguenti dati aggregati e anonimizzati delle bollette luce/gas domestiche e della convenienza termica (Pompa di calore Haier vs Caldaia Gas Bosch).
Dati: ${JSON.stringify(anonymizedPayload)}

Restituisci esattamente un oggetto JSON con queste chiavi:
{
  "headline": "titolo sintetico",
  "summary": "sintesi chiara in 2-3 frasi",
  "estimatedAnnualSavingsEur": 0,
  "thermalVerdict": "verdetto pratico Gas vs Haier AC",
  "anomalies": ["eventuale anomalia 1"],
  "insights": [
    {
      "category": "fasce|clima|consumi|anomalie",
      "severity": "info|warning|opportunity",
      "title": "titolo breve",
      "detail": "spiegazione operativa",
      "estimatedSavingsEurPerYear": 0
    }
  ]
}`;

  const aiRes = await aiGateway.generateJSON({
    prompt,
    systemInstruction,
    temperature: 0.25,
    feature: 'bills_analytics'
  });

  const report = sanitizeAiReport(aiRes?.data || aiRes || {}, dataSignature);
  _aiReportMemoryCache = report;

  if (db && typeof db.saveSetting === 'function') {
    try {
      await db.saveSetting(AI_REPORT_KV_KEY, report);
    } catch (_) {}
  }

  return report;
}

function __clearBillsAiMemoryCacheForTest() {
  _aiReportMemoryCache = null;
}

module.exports = {
  GAS_KWH_PER_SMC,
  BOILER_EFFICIENCY,
  AI_REPORT_KV_KEY,
  normalizeBillRecord,
  computeThermalEconomics,
  computeBillsAnalytics,
  buildBillsCsv,
  getCachedBillsAiAnalysis,
  runBillsAiAnalysis,
  __clearBillsAiMemoryCacheForTest
};
