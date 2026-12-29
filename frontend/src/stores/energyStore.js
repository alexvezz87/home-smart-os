import { defineStore } from 'pinia';

const MONTH_SHORT = ['Gen', 'Feb', 'Mar', 'Apr', 'Mag', 'Giu', 'Lug', 'Ago', 'Set', 'Ott', 'Nov', 'Dic'];
const MONTH_LOWER = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];

function isPlugOn(plug) {
  return typeof plug?.isOn === 'boolean' ? plug.isOn : Number(plug?.powerW) > 0;
}

export const useEnergyStore = defineStore('energy', {
  state: () => ({
    activeTab: typeof localStorage !== 'undefined'
      ? (localStorage.getItem('energy_active_tab') || 'overview')
      : 'overview',
    isMobileView: typeof window !== 'undefined' ? window.innerWidth < 768 : false,
    energyAi: null,
    boschHistory: null,
    boschTimeframe: 'month',
    boschUnit: 'm3',
    boschSelectedDay: null,
    boschSelectedMonth: null,
    boschSelectedYear: null,
    thermalDays: 7,
    thermalSelectedZone: 'zn1',
    thermalReport: null,
    thermalZonePoints: [],
    thermalZoneHasHaierAc: false,
    extraBillsFilter: 'all',
    extraBills: [],
    billsSubTab: 'dolomiti',
    dolomitiBills: null,
    dolomitiLoading: false,
    dolomitiSyncing: false,
    billsAnalytics: null,
    billsAnalyticsLoading: false,
    billsAnalyticsError: null,
    billsAiLoading: false,
    billsNormalizeMonthly: false,
    billsYoyMode: 'eur',
    billsArchiveFilter: 'all',
    billsArchiveSort: { key: 'sortKey', dir: 'desc' },
    electricityHistory: null,
    electricityTimeframe: 'day',
    electricityDate: null,
    electricityUnit: 'kwh',
    electricityGroupBy: 'device',
    electricityIncludeWallbox: false,
    electricityLoading: false,
    electricityError: null,
    overviewPeriod: typeof localStorage !== 'undefined' && ['today', 'month', 'year'].includes(localStorage.getItem('energy_overview_period'))
      ? localStorage.getItem('energy_overview_period')
      : 'today',
    overviewIncludeWallbox: false,
    unifiedOverview: null,
    overviewLoading: false,
    overviewError: null,
    loadDays: 30,
    loadAnalytics: null,
    loadIncidents: [],
    loadStatus: null,
    loadFilterCategory: 'all',
    loadFilterTier: 'all',
    loadLoading: false,
    loadError: null,
    loadWhatIfResult: null,
    loadWhatIfLoading: false,
    loadConfigSaving: false,
    ecoGuardStatus: null,
    ecoGuardAnalytics: null,
    ecoGuardEvents: [],
    ecoGuardSelectedPlug: null,
    ecoGuardDomainFilter: 'all',
    ecoGuardLoading: false,
    ecoGuardError: null,
    ecoGuardSaving: false,
    ecoGuardSimulating: false,
    plugDetailModal: {
      open: false,
      loading: false,
      error: null,
      name: '',
      identifier: '',
      isOn: false,
      isKitchen: false,
      timeframe: '30d',
      data: null
    },
    loading: false,
    busyActionKey: null,
    error: null,
    actionFeedback: null,
    evStatus: null,
    evLoading: false,
    evError: null
  }),

  getters: {
    meterGuard: (state) => state.energyAi?.meterGuard || {
      currentW: 0,
      limitW: 3000,
      loadPercent: 0,
      status: 'SAFE',
      availableW: 3000
    },

    tariff: (state) => state.energyAi?.tariff || {
      band: 'F3',
      label: 'Fascia F3 (Notte)',
      priceKwh: 0.21,
      currentHourlyCostEur: 0,
      advice: 'Ottimo momento per lavatrice, lavastoviglie o ricarica EV!',
      allBands: { F1: 0.29, F2: 0.25, F3: 0.21 }
    },

    plugs: (state) => (
      Array.isArray(state.energyAi?.plugs) ? state.energyAi.plugs : []
    ),

    vampireAnalysis: (state) => state.energyAi?.vampireAnalysis || {
      standbyWatts: 0,
      annualWasteKwh: 0,
      annualWasteEur: 0,
      vampireDevices: []
    },

    smartAppliances: (state) => (
      Array.isArray(state.energyAi?.smartAppliances) ? state.energyAi.smartAppliances : []
    ),

    washerTracker: (state) => state.energyAi?.washerTracker || null,

    ovenTracker: (state) => state.energyAi?.ovenTracker || null,

    liveWallbox: (state) => (
      state.evStatus?.wallbox
      || (typeof window !== 'undefined' ? window.homeData?.evClimate?.wallbox : null)
      || null
    ),

    liveVolvo: (state) => (
      state.evStatus?.volvo
      || (typeof window !== 'undefined' ? window.homeData?.evClimate?.volvo : null)
      || null
    ),

    effectiveBoschHistory: (state) => {
      if (state.boschHistory && (state.boschHistory.daily || Array.isArray(state.boschHistory))) {
        return state.boschHistory;
      }
      return (typeof window !== 'undefined' && window.homeData?.evClimate?.bosch?.energyHistory)
        || state.boschHistory
        || {};
    },

    overviewStats() {
      const rawHist = this.effectiveBoschHistory || {};
      const daily = Array.isArray(rawHist.daily) ? rawHist.daily : [];
      const totals = rawHist.totals || {};
      const gasTariff = Number(totals.dolomitiTariffEurPerSmc) || 0.87;
      const bands = this.tariff.allBands || { F1: 0.29, F2: 0.25, F3: 0.21 };
      const todayRecord = daily.length > 0 ? daily[daily.length - 1] : null;
      const gasM3Today = todayRecord ? Number(todayRecord.gasTotal) || 0 : (Number(totals.totalGasM3) || 1.84);
      const gasCostToday = todayRecord ? Number(todayRecord.costEur) || 0 : +(gasM3Today * gasTariff).toFixed(2);

      const currentPowerW = Number(this.meterGuard.currentW) || 380;
      const tm = this.energyAi?.todayMeasured;
      const hasMeasuredElec = Boolean(tm && tm.hasMeasuredData);
      const estElecKwh = hasMeasuredElec
        ? +(Number(tm.todayKwh) || 0).toFixed(2)
        : +((currentPowerW * 14 / 1000) + 2.5).toFixed(1);
      const elecCostToday = hasMeasuredElec
        ? +(Number(tm.todayCostEur) || 0).toFixed(2)
        : +(estElecKwh * (Number(this.tariff.priceKwh) || Number(bands.F2) || 0.24)).toFixed(2);
      const totalCostToday = +(gasCostToday + elecCostToday).toFixed(2);
      const gasPct = Math.min(100, Math.max(0, Math.round((gasCostToday / (totalCostToday || 1)) * 100)));
      const elecPct = 100 - gasPct;

      return {
        gasTariff,
        gasM3Today,
        gasCostToday,
        currentPowerW,
        hasMeasuredElec,
        estElecKwh,
        elecCostToday,
        totalCostToday,
        gasPct,
        elecPct
      };
    },

    boschChartComputed() {
      const rawHist = this.effectiveBoschHistory || {};
      const hourly = Array.isArray(rawHist) ? rawHist : (rawHist.hourly || []);
      const daily = rawHist.daily || [];
      const monthly = rawHist.monthly || [];
      const yearly = rawHist.yearly || [];

      const defaultTariff = Number(rawHist?.totals?.dolomitiTariffEurPerSmc) || 0.87;
      const isEur = this.boschUnit === 'eur';
      const unitSuffix = isEur ? '€' : 'm³';

      let labels = [];
      let heatingData = [];
      let dhwData = [];
      let tempData = [];
      let periodTitle = '--';
      let canPrev = false;
      let canNext = false;
      let sumChM3 = 0;
      let sumHwM3 = 0;
      let sumCostEur = 0;
      let tempSum = 0;
      let tempCnt = 0;

      if (this.boschTimeframe === '3d') {
        const days = [...new Set(hourly.map((h) => h.date).filter(Boolean))];
        if (days.length > 0) {
          const sel = (this.boschSelectedDay && days.includes(this.boschSelectedDay))
            ? this.boschSelectedDay
            : days[days.length - 1];
          const idx = days.indexOf(sel);
          canPrev = idx > 0;
          canNext = idx < days.length - 1;

          const [dd, mm, yyyy] = sel.split('-');
          periodTitle = `${parseInt(dd, 10)} ${MONTH_LOWER[parseInt(mm, 10) - 1] || mm} ${yyyy}`;

          const dayHours = hourly.filter((h) => h.date === sel);
          const byHour = {};
          dayHours.forEach((h) => { byHour[Number(h.hour)] = h; });

          for (let hr = 0; hr < 24; hr += 1) {
            labels.push(`${hr}h`);
            const rec = byHour[hr];
            const ch = Number(rec?.gasHeating) || 0;
            const hw = Number(rec?.gasDhw) || 0;
            const t = typeof rec?.outdoorTemp === 'number' ? rec.outdoorTemp : null;
            const rate = rec && rec.gasTotal > 0 && rec.costEur > 0 ? (rec.costEur / rec.gasTotal) : defaultTariff;
            sumChM3 += ch;
            sumHwM3 += hw;
            sumCostEur += (ch + hw) * rate;
            if (t !== null) { tempSum += t; tempCnt += 1; }
            heatingData.push(isEur ? +(ch * rate).toFixed(3) : +ch.toFixed(3));
            dhwData.push(isEur ? +(hw * rate).toFixed(3) : +hw.toFixed(3));
            tempData.push(t);
          }
        }
      } else if (this.boschTimeframe === 'month') {
        const months = [...new Set(daily.map((d) => d.yearMonth).filter(Boolean))].sort();
        if (months.length > 0) {
          const sel = (this.boschSelectedMonth && months.includes(this.boschSelectedMonth))
            ? this.boschSelectedMonth
            : months[months.length - 1];
          const idx = months.indexOf(sel);
          canPrev = idx > 0;
          canNext = idx < months.length - 1;

          const [yrStr, moStr] = sel.split('-');
          const yr = parseInt(yrStr, 10);
          const mo = parseInt(moStr, 10);
          periodTitle = `${MONTH_LOWER[mo - 1] || moStr} ${yr}`;

          const daysInMonth = new Date(yr, mo, 0).getDate();
          const dayMap = {};
          daily.filter((d) => d.yearMonth === sel).forEach((d) => {
            const dayNum = parseInt(String(d.date).split('-')[0], 10);
            dayMap[dayNum] = d;
          });

          for (let dNum = 1; dNum <= daysInMonth; dNum += 1) {
            labels.push(String(dNum));
            const rec = dayMap[dNum];
            const ch = Number(rec?.gasHeating) || 0;
            const hw = Number(rec?.gasDhw) || 0;
            const rate = Number(rec?.tariffEurPerSmc) || defaultTariff;
            const t = typeof rec?.outdoorTempAvg === 'number' ? rec.outdoorTempAvg : null;
            sumChM3 += ch;
            sumHwM3 += hw;
            sumCostEur += (ch + hw) * rate;
            if (t !== null) { tempSum += t; tempCnt += 1; }
            heatingData.push(isEur ? +(ch * rate).toFixed(2) : +ch.toFixed(2));
            dhwData.push(isEur ? +(hw * rate).toFixed(2) : +hw.toFixed(2));
            tempData.push(t);
          }
        }
      } else if (this.boschTimeframe === 'year') {
        const years = yearly.map((y) => y.year).filter(Boolean);
        if (years.length > 0) {
          const sel = (this.boschSelectedYear && years.includes(this.boschSelectedYear))
            ? this.boschSelectedYear
            : years[years.length - 1];
          const idx = years.indexOf(sel);
          canPrev = idx > 0;
          canNext = idx < years.length - 1;
          periodTitle = String(sel);

          const moMap = {};
          monthly.filter((m) => m.year === sel).forEach((m) => { moMap[m.month] = m; });

          for (let mNum = 1; mNum <= 12; mNum += 1) {
            labels.push(MONTH_SHORT[mNum - 1]);
            const rec = moMap[mNum];
            const ch = Number(rec?.gasHeating) || 0;
            const hw = Number(rec?.gasDhw) || 0;
            const rate = Number(rec?.tariffEurPerSmc) || defaultTariff;
            const t = typeof rec?.outdoorTempAvg === 'number' ? rec.outdoorTempAvg : null;
            sumChM3 += ch;
            sumHwM3 += hw;
            sumCostEur += (ch + hw) * rate;
            if (t !== null) { tempSum += t; tempCnt += 1; }
            heatingData.push(isEur ? +(ch * rate).toFixed(2) : +ch.toFixed(1));
            dhwData.push(isEur ? +(hw * rate).toFixed(2) : +hw.toFixed(1));
            tempData.push(t);
          }
        }
      } else if (this.boschTimeframe === 'years') {
        if (yearly.length > 0) {
          periodTitle = `${yearly[0].year} - ${yearly[yearly.length - 1].year}`;
          yearly.forEach((y) => {
            labels.push(String(y.year));
            const ch = Number(y.gasHeating) || 0;
            const hw = Number(y.gasDhw) || 0;
            const totM3 = ch + hw;
            const cost = Number(y.costEur) || (totM3 * defaultTariff);
            const ratio = totM3 > 0 ? cost / totM3 : defaultTariff;
            const t = typeof y.outdoorTempAvg === 'number' ? y.outdoorTempAvg : null;
            sumChM3 += ch;
            sumHwM3 += hw;
            sumCostEur += cost;
            if (t !== null) { tempSum += t; tempCnt += 1; }
            heatingData.push(isEur ? +(ch * ratio).toFixed(2) : +ch.toFixed(1));
            dhwData.push(isEur ? +(hw * ratio).toFixed(2) : +hw.toFixed(1));
            tempData.push(t);
          });
        }
      }

      const sumTotM3 = sumChM3 + sumHwM3;
      const avgTemp = tempCnt > 0 ? (tempSum / tempCnt) : null;

      return {
        labels,
        heatingData,
        dhwData,
        tempData,
        periodTitle,
        canPrev,
        canNext,
        sumChM3,
        sumHwM3,
        sumTotM3,
        sumCostEur,
        avgTemp,
        isEur,
        unitSuffix,
        defaultTariff
      };
    },

    thermalZonesOptions: (state) => {
      const reportZones = Array.isArray(state.thermalReport?.zones) ? state.thermalReport.zones : [];
      if (reportZones.length > 0) {
        return reportZones.map((z) => ({ id: z.zoneId, name: z.name }));
      }
      const boschZones = (typeof window !== 'undefined' && window.homeData?.evClimate?.bosch?.zones) || [];
      return boschZones.map((z) => ({ id: z.id, name: z.name }));
    }
  },

  actions: {
    setFeedback(type, message) {
      this.actionFeedback = { type, message };
    },

    clearFeedback() {
      this.actionFeedback = null;
    },

    syncViewportWidth() {
      this.isMobileView = typeof window !== 'undefined' && window.innerWidth < 768;
      if (!this.isMobileView && !this.activeTab) {
        this.activeTab = (typeof localStorage !== 'undefined' && localStorage.getItem('energy_active_tab')) || 'overview';
      }
    },

    async loadBoschHistoryIfNeeded(force = false) {
      const cur = this.effectiveBoschHistory;
      const hasData = Boolean(
        (Array.isArray(cur) && cur.length > 0)
        || (Array.isArray(cur?.daily) && cur.daily.length > 0)
      );
      if (!force && hasData) return cur;

      try {
        const res = await fetch('/api/ev-climate/bosch/energy-history');
        const json = await res.json();
        if (res.ok && json?.success && json.data) {
          this.boschHistory = json.data;
          return this.boschHistory;
        }
      } catch (_) {}
      return cur;
    },

    async loadIntelligence({ silent = false } = {}) {
      if (!silent && !this.energyAi) {
        this.loading = true;
        this.error = null;
      }
      try {
        const res = await fetch('/api/energy/intelligence');
        const json = await res.json();
        if (res.ok && json?.success && json.data) {
          this.energyAi = json.data;
        } else if (!this.energyAi && typeof window !== 'undefined' && window.homeData?.energySummary) {
          this.energyAi = window.homeData.energySummary;
        } else if (!silent && !this.energyAi) {
          this.error = json?.error || 'Errore caricamento Energy Intelligence.';
        }
      } catch (err) {
        if (!this.energyAi && typeof window !== 'undefined' && window.homeData?.energySummary) {
          this.energyAi = window.homeData.energySummary;
        } else if (!silent && !this.energyAi) {
          this.error = err?.message || 'Errore di rete.';
        }
      } finally {
        if (!silent) {
          this.loading = false;
        }
      }

      const homeHist = typeof window !== 'undefined' ? window.homeData?.evClimate?.bosch?.energyHistory : null;
      if (homeHist && !this.boschHistory) {
        this.boschHistory = homeHist;
      } else {
        this.loadBoschHistoryIfNeeded().catch(() => {});
      }
    },

    async loadUnifiedOverview({ force = false } = {}) {
      if (!force && this.overviewLoading) return;
      this.overviewLoading = !this.unifiedOverview || force;
      this.overviewError = null;
      try {
        const p = ['today', 'month', 'year'].includes(this.overviewPeriod) ? this.overviewPeriod : 'today';
        const wb = this.overviewIncludeWallbox ? '1' : '0';
        const res = await fetch(`/api/energy/overview?period=${encodeURIComponent(p)}&includeWallbox=${wb}`);
        const json = await res.json();
        if (res.ok && json?.success && json.data) {
          this.unifiedOverview = json.data;
        } else {
          this.overviewError = json?.error || 'Errore caricamento Panoramica Consumi.';
        }
      } catch (err) {
        this.overviewError = err?.message || 'Errore di rete Panoramica Consumi.';
      } finally {
        this.overviewLoading = false;
      }
    },

    async setOverviewPeriod(period) {
      const next = ['today', 'month', 'year'].includes(period) ? period : 'today';
      if (this.overviewPeriod === next && this.unifiedOverview) return;
      this.overviewPeriod = next;
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('energy_overview_period', next);
      }
      await this.loadUnifiedOverview({ force: true });
    },

    async toggleOverviewWallbox() {
      this.overviewIncludeWallbox = !this.overviewIncludeWallbox;
      await this.loadUnifiedOverview({ force: true });
    },

    async renderView(skipFetch = false) {
      this.syncViewportWidth();
      if (!skipFetch || !this.energyAi) {
        await this.loadIntelligence({ silent: Boolean(this.energyAi) });
      }
      if (this.activeTab === 'overview') {
        await this.loadUnifiedOverview({ force: false });
      } else if (this.activeTab === 'electricity') {
        await this.loadElectricityHistory({ force: false });
      } else if (this.activeTab === 'gas') {
        await this.loadBoschHistoryIfNeeded();
      } else if (this.activeTab === 'ev') {
        await this.loadEvLiveStatus({ silent: true });
      } else if (this.activeTab === 'thermal') {
        await this.loadThermalAnalytics({ silent: true });
      } else if (this.activeTab === 'loads') {
        await this.loadLoadAnalytics({ force: false, silent: Boolean(this.loadAnalytics) });
      } else if (this.activeTab === 'ecoguard') {
        await this.loadEcoGuard({ force: false, silent: Boolean(this.ecoGuardStatus) });
      } else if (this.activeTab === 'bills') {
        await Promise.all([
          this.loadExtraBills(this.extraBillsFilter, { silent: true }),
          this.loadBillsAnalytics({ force: false, silent: true })
        ]);
      }
    },

    async refreshNow() {
      this.busyActionKey = 'refresh-energy';
      try {
        await this.loadIntelligence({ silent: true });
        if (this.activeTab === 'overview') {
          await this.loadUnifiedOverview({ force: true });
        } else if (this.activeTab === 'electricity') {
          await this.loadElectricityHistory({ force: true });
        } else if (this.activeTab === 'gas') {
          await this.loadBoschHistoryIfNeeded(true);
        } else if (this.activeTab === 'ev') {
          await this.loadEvLiveStatus({ silent: true });
        } else if (this.activeTab === 'thermal') {
          await this.loadThermalAnalytics({ silent: true });
        } else if (this.activeTab === 'loads') {
          await this.loadLoadAnalytics({ force: true, silent: true });
        } else if (this.activeTab === 'ecoguard') {
          await this.loadEcoGuard({ force: true, silent: true });
        } else if (this.activeTab === 'bills') {
          await Promise.all([
            this.loadExtraBills(this.extraBillsFilter, { silent: true }),
            this.loadBillsAnalytics({ force: true, silent: true })
          ]);
        }
      } finally {
        this.busyActionKey = null;
      }
    },

    setBillsSubTab(subTab) {
      this.billsSubTab = subTab === 'extra' ? 'extra' : 'dolomiti';
      if (this.billsSubTab === 'dolomiti' && !this.billsAnalytics) {
        this.loadBillsAnalytics({ force: false, silent: true });
      }
    },

    async loadLoadAnalytics({ days, force = false, silent = false } = {}) {
      if (days && [7, 30, 60, 90].includes(Number(days))) {
        this.loadDays = Number(days);
      }
      if (this.loadLoading && !force) return;
      this.loadLoading = true;
      if (!silent) this.loadError = null;
      const d = this.loadDays || 30;
      const fetchWithRetry = async (url) => {
        try {
          return await fetch(url);
        } catch (err) {
          await new Promise((r) => setTimeout(r, 350));
          return await fetch(url);
        }
      };
      try {
        const [aRes, iRes, sRes] = await Promise.all([
          fetchWithRetry(`/api/load-shedding/analytics?days=${d}`),
          fetchWithRetry(`/api/load-shedding/incidents?days=${d}&limit=150`),
          fetchWithRetry('/api/load-shedding/status')
        ]);

        if (aRes.status === 503 || sRes.status === 503) {
          this.loadAnalytics = null;
          this.loadIncidents = [];
          this.loadStatus = null;
          if (!silent) this.loadError = 'Modulo Load Shedding non inizializzato o in pausa.';
          return;
        }

        const [aJson, iJson, sJson] = await Promise.all([
          aRes.json().catch(() => ({})),
          iRes.json().catch(() => ({})),
          sRes.json().catch(() => ({}))
        ]);

        if (aJson?.success) this.loadAnalytics = aJson.data;
        else if (!silent) this.loadError = aJson?.error || 'Errore caricamento analisi carichi.';

        if (iJson?.success && Array.isArray(iJson.data)) this.loadIncidents = iJson.data;
        if (sJson?.success) this.loadStatus = sJson.data;
      } catch (err) {
        if (!silent) this.loadError = err?.message || 'Errore di rete durante il caricamento.';
      } finally {
        this.loadLoading = false;
      }
    },

    setLoadDays(days) {
      const next = [7, 30, 60, 90].includes(Number(days)) ? Number(days) : 30;
      this.loadDays = next;
      this.loadWhatIfResult = null;
      return this.loadLoadAnalytics({ days: next, force: true });
    },

    async runLoadWhatIf(candidateConfig, days = this.loadDays) {
      this.loadWhatIfLoading = true;
      this.loadError = null;
      try {
        const res = await fetch('/api/load-shedding/what-if', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ config: candidateConfig || {}, days: Number(days) || this.loadDays || 30 })
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || 'Simulazione What-If fallita');
        }
        this.loadWhatIfResult = json.data;
        return json.data;
      } catch (err) {
        this.loadError = err?.message || 'Errore di rete durante la simulazione What-If.';
        return null;
      } finally {
        this.loadWhatIfLoading = false;
      }
    },

    async applyLoadConfig(patch) {
      this.loadConfigSaving = true;
      try {
        const res = await fetch('/api/load-shedding/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch || {})
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || 'Salvataggio soglie fallito');
        }
        if (json.data) this.loadStatus = json.data;
        const msg = '✅ Soglie Load Shedding applicate in produzione';
        if (typeof this.setFeedback === 'function') this.setFeedback('success', msg);
        else this.actionFeedback = { type: 'success', text: msg };
        window.showToast?.(msg, 'success');
        await this.loadLoadAnalytics({ force: true, silent: true });
        return { success: true, data: json.data };
      } catch (err) {
        const msg = err?.message || 'Errore di rete durante il salvataggio.';
        if (typeof this.setFeedback === 'function') this.setFeedback('error', msg);
        else this.actionFeedback = { type: 'error', text: msg };
        window.showToast?.(msg, 'error');
        return { success: false, error: msg };
      } finally {
        this.loadConfigSaving = false;
      }
    },

    async loadBillsAnalytics({ force = false, silent = false } = {}) {
      if (this.billsAnalyticsLoading && !force) return;
      this.billsAnalyticsLoading = true;
      if (!silent) this.billsAnalyticsError = null;
      try {
        const res = await fetch('/api/energy/bills-analytics');
        if (res.status === 503) {
          this.billsAnalytics = null;
          return;
        }
        const json = await res.json();
        if (res.ok && json?.success && json.data) {
          this.billsAnalytics = json.data;
          this.billsAnalyticsError = null;
        } else if (!silent) {
          this.billsAnalyticsError = json?.error || 'Errore caricamento analisi bollette.';
        }
      } catch (err) {
        if (!silent) {
          this.billsAnalyticsError = err?.message || 'Errore di rete analisi bollette.';
        }
      } finally {
        this.billsAnalyticsLoading = false;
      }
    },

    async runBillsAiAnalysis({ force = true } = {}) {
      if (this.billsAiLoading) return;
      this.billsAiLoading = true;
      this.clearFeedback();
      try {
        const res = await fetch('/api/energy/bills-ai-analysis', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ force: Boolean(force) })
        });
        const json = await res.json();
        if (!res.ok || !json?.success) {
          this.setFeedback('error', json?.error || 'Errore analisi AI bollette.');
          return;
        }
        if (this.billsAnalytics) {
          this.billsAnalytics = {
            ...this.billsAnalytics,
            aiReport: json.data,
            aiReportStale: false
          };
        }
        const msg = 'Analisi AI bollette aggiornata!';
        this.setFeedback('success', msg);
        window.showToast?.(msg, 'success');
      } catch (err) {
        this.setFeedback('error', err?.message || 'Errore di rete analisi AI.');
      } finally {
        this.billsAiLoading = false;
      }
    },

    async loadDolomitiBills({ silent = false } = {}) {
      if (this.dolomitiLoading) return;
      this.dolomitiLoading = true;
      try {
        const res = await fetch('/api/ev-climate/dolomiti/bills');
        const json = await res.json();
        if (res.ok && json?.success) {
          this.dolomitiBills = json.data || null;
        } else if (!silent) {
          this.setFeedback('error', json?.error || 'Errore caricamento bollette Dolomiti Energia.');
        }
      } catch (err) {
        if (!silent) {
          this.setFeedback('error', err?.message || 'Errore di rete.');
        }
      } finally {
        this.dolomitiLoading = false;
      }
    },

    async syncDolomitiBills(force = false) {
      if (this.dolomitiSyncing) return;
      this.dolomitiSyncing = true;
      this.clearFeedback();
      try {
        const res = await fetch('/api/ev-climate/dolomiti/bills/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ force: Boolean(force) })
        });
        const json = await res.json();
        if (!res.ok || !json?.success) {
          this.setFeedback('error', json?.error || 'Errore sincronizzazione bollette Dolomiti.');
          return;
        }
        if (json.data) this.dolomitiBills = json.data;
        const st = json.summary || json.data?.status || {};
        const msg = `Bollette Dolomiti sincronizzate (${st.electricityBillsCount ?? 0} Luce, ${st.gasBillsCount ?? 0} Gas)`;
        this.setFeedback('success', msg);
        window.showToast?.(msg, 'success');
        await this.loadBillsAnalytics({ force: true, silent: true });
      } catch (err) {
        this.setFeedback('error', err?.message || 'Errore di rete.');
      } finally {
        this.dolomitiSyncing = false;
      }
    },

    selectTab(tabId) {
      if (this.isMobileView && this.activeTab === tabId) {
        this.activeTab = null;
      } else {
        this.activeTab = tabId;
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('energy_active_tab', tabId);
        }
      }
      this.renderView(Boolean(this.energyAi));
    },

    toggleHeatmapOnHome() {
      if (typeof window !== 'undefined') {
        if (window.floorplan) window.floorplan.heatMapActive = true;
        window.switchArea?.('home');
        window.showToast?.('🔥 Heatmap energetica attivata sulla piantina!', 'info');
      }
    },

    switchBoschTimeframe(tf) {
      this.boschTimeframe = tf || 'month';
    },

    switchBoschUnit(unit) {
      this.boschUnit = unit === 'eur' ? 'eur' : 'm3';
    },

    stepBoschPeriod(delta) {
      const rawHist = this.effectiveBoschHistory || {};
      const hourly = Array.isArray(rawHist) ? rawHist : (rawHist.hourly || []);
      const daily = rawHist.daily || [];
      const yearly = rawHist.yearly || [];

      if (this.boschTimeframe === '3d') {
        const days = [...new Set(hourly.map((h) => h.date).filter(Boolean))];
        if (days.length === 0) return;
        const cur = (this.boschSelectedDay && days.includes(this.boschSelectedDay))
          ? this.boschSelectedDay
          : days[days.length - 1];
        const nextIdx = Math.min(days.length - 1, Math.max(0, days.indexOf(cur) + delta));
        this.boschSelectedDay = days[nextIdx];
      } else if (this.boschTimeframe === 'month') {
        const months = [...new Set(daily.map((d) => d.yearMonth).filter(Boolean))].sort();
        if (months.length === 0) return;
        const cur = (this.boschSelectedMonth && months.includes(this.boschSelectedMonth))
          ? this.boschSelectedMonth
          : months[months.length - 1];
        const nextIdx = Math.min(months.length - 1, Math.max(0, months.indexOf(cur) + delta));
        this.boschSelectedMonth = months[nextIdx];
      } else if (this.boschTimeframe === 'year') {
        const years = yearly.map((y) => y.year).filter(Boolean);
        if (years.length === 0) return;
        const cur = (this.boschSelectedYear && years.includes(this.boschSelectedYear))
          ? this.boschSelectedYear
          : years[years.length - 1];
        const nextIdx = Math.min(years.length - 1, Math.max(0, years.indexOf(cur) + delta));
        this.boschSelectedYear = years[nextIdx];
      }
    },

    async openPlugDetail(name, id, isOn, isKitchen = false) {
      const identifier = (id && id !== 'undefined') ? String(id) : String(name || '');
      const cleanName = String(name || '');
      const tf = this.plugDetailModal.timeframe || '30d';
      this.plugDetailModal = {
        open: true,
        loading: true,
        error: null,
        name: cleanName,
        identifier,
        isOn: Boolean(isOn),
        isKitchen: Boolean(isKitchen || cleanName.trim().toLowerCase() === 'presa cucina'),
        timeframe: tf,
        data: null
      };
      await this.fetchPlugDetail(tf);
    },

    async fetchPlugDetail(timeframe = '30d') {
      this.plugDetailModal.timeframe = timeframe;
      this.plugDetailModal.loading = true;
      this.plugDetailModal.error = null;
      try {
        const target = this.plugDetailModal.identifier || this.plugDetailModal.name;
        const res = await fetch(`/api/device/${encodeURIComponent(target)}/energy-detail?timeframe=${encodeURIComponent(timeframe)}`);
        const json = await res.json();
        if (!res.ok || !json?.success) {
          this.plugDetailModal.error = json?.error || 'Errore caricamento storico presa.';
          return;
        }
        this.plugDetailModal.data = json.data || json;
      } catch (err) {
        this.plugDetailModal.error = err?.message || 'Errore di rete.';
      } finally {
        this.plugDetailModal.loading = false;
      }
    },

    closePlugDetail() {
      this.plugDetailModal.open = false;
    },

    async togglePlug(plug, forcedState) {
      const identifier = String(plug?.uuid || plug?.id || plug?.name || '').trim();
      const plugName = plug?.name || identifier;
      if (!identifier) return false;

      const currentOn = isPlugOn(plug);
      const targetState = typeof forcedState === 'boolean' ? forcedState : !currentOn;
      if ((plug?.alwaysOn || plug?.powerCutProtected) && targetState === false) {
        const msg = `🔒 Protezione alimenti attiva: impossibile spegnere ${plugName} (Sempre ON)`;
        this.setFeedback('error', msg);
        if (typeof window !== 'undefined') window.showToast?.(msg, 'warning');
        return false;
      }
      const actionKey = `plug:${identifier}`;
      if (this.busyActionKey === actionKey) return false;

      this.busyActionKey = actionKey;
      try {
        const isShelly = plug?.provider === 'shelly';
        const url = isShelly
          ? `/api/shelly/devices/${encodeURIComponent(identifier)}/toggle`
          : `/api/device/${encodeURIComponent(identifier)}/toggle`;
        const payload = isShelly
          ? { on: targetState }
          : { targetState, state: targetState };
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.success) {
          const msg = json?.error || `Errore comando presa ${plugName}`;
          this.setFeedback('error', msg);
          if (typeof window !== 'undefined') window.showToast?.(msg, 'error');
          return false;
        }

        const matchesPlug = (item) => {
          if (!item) return false;
          const itemId = String(item.uuid || item.id || item.name || '').trim();
          return itemId === identifier || (plugName && item.name === plugName);
        };

        if (Array.isArray(this.energyAi?.plugs)) {
          const found = this.energyAi.plugs.find(matchesPlug);
          if (found) {
            found.isOn = targetState;
            if (!targetState) {
              found.powerW = 0;
              found.currentA = 0;
              found.hourlyCostEur = 0;
            }
          }
        }

        if (typeof window !== 'undefined' && Array.isArray(window.homeData?.energySummary?.plugs)) {
          const homeFound = window.homeData.energySummary.plugs.find(matchesPlug);
          if (homeFound) {
            homeFound.isOn = targetState;
            if (!targetState) {
              homeFound.powerW = 0;
              homeFound.currentA = 0;
              homeFound.hourlyCostEur = 0;
            }
          }
        }

        if (
          this.plugDetailModal.open &&
          (this.plugDetailModal.identifier === identifier || (plugName && this.plugDetailModal.name === plugName))
        ) {
          this.plugDetailModal.isOn = targetState;
        }

        if (typeof window !== 'undefined') {
          window.showToast?.(`${plugName}: ${targetState ? 'Accesa' : 'Spenta'}`, 'success');
        }

        setTimeout(() => {
          this.loadIntelligence({ silent: true });
          if (typeof window !== 'undefined') window.loadDashboard?.();
        }, 900);
        return true;
      } catch (err) {
        const msg = err?.message || `Errore di rete comando presa ${plugName}`;
        this.setFeedback('error', msg);
        if (typeof window !== 'undefined') window.showToast?.(msg, 'error');
        return false;
      } finally {
        if (this.busyActionKey === actionKey) this.busyActionKey = null;
      }
    },

    async loadThermalAnalytics({ silent = false } = {}) {
      try {
        const res = await fetch(`/api/climate/analytics/summary?days=${this.thermalDays}`);
        const json = await res.json();
        if (res.ok && json?.success) {
          this.thermalReport = json.data || {};
          const opts = this.thermalZonesOptions;
          if (opts.length > 0 && !opts.some((o) => o.id === this.thermalSelectedZone)) {
            this.thermalSelectedZone = opts[0].id;
          }
          await this.loadThermalZoneSeries();
        } else if (!silent) {
          this.setFeedback('error', json?.error || 'Errore caricamento Analisi Termica.');
        }
      } catch (err) {
        if (!silent) {
          this.setFeedback('error', err?.message || 'Errore di rete.');
        }
      }
    },

    async loadThermalZoneSeries() {
      try {
        const res = await fetch(`/api/climate/analytics/zone/${encodeURIComponent(this.thermalSelectedZone)}?days=${this.thermalDays}`);
        const json = await res.json();
        if (res.ok && json?.success) {
          this.thermalZonePoints = Array.isArray(json?.data?.points) ? json.data.points : [];
          this.thermalZoneHasHaierAc = Boolean(json?.data?.hasHaierAc ?? json?.data?.stats?.hasHaierAc);
        }
      } catch (_) {}
    },

    switchThermalDays(days) {
      this.thermalDays = Number(days) || 7;
      this.loadThermalAnalytics({ silent: true });
    },

    selectThermalZone(zoneId) {
      this.thermalSelectedZone = zoneId || 'zn1';
      this.loadThermalZoneSeries();
    },

    async runThermalAnalyzeNow() {
      this.busyActionKey = 'thermal-analyze';
      this.clearFeedback();
      try {
        const res = await fetch('/api/climate/analytics/analyze-now', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ days: this.thermalDays })
        });
        const json = await res.json();
        if (!res.ok || !json?.success) {
          this.setFeedback('error', json?.error || 'Errore analisi termica AI.');
          return;
        }
        await this.loadThermalAnalytics({ silent: true });
        const msg = 'Analisi termica aggiornata!';
        this.setFeedback('success', msg);
        window.showToast?.(msg, 'success');
      } catch (err) {
        this.setFeedback('error', err?.message || 'Errore di rete.');
      } finally {
        this.busyActionKey = null;
      }
    },

    async loadExtraBills(statusFilter = this.extraBillsFilter, { silent = false } = {}) {
      this.extraBillsFilter = statusFilter || 'all';
      try {
        const res = await fetch(`/api/mail/bills?status=${encodeURIComponent(this.extraBillsFilter)}`);
        const json = await res.json();
        if (res.ok && json?.success) {
          this.extraBills = Array.isArray(json.items) ? json.items : [];
        } else if (!silent) {
          this.setFeedback('error', json?.error || 'Errore caricamento bollette extra.');
        }
      } catch (err) {
        if (!silent) {
          this.setFeedback('error', err?.message || 'Errore di rete.');
        }
      }
    },

    async toggleExtraBillStatus(id, status) {
      if (!id) return;
      this.busyActionKey = `bill:${id}`;
      this.clearFeedback();
      try {
        const res = await fetch(`/api/mail/bills/${encodeURIComponent(id)}/status`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status })
        });
        const json = await res.json();
        if (!res.ok || !json?.success) {
          this.setFeedback('error', json?.error || 'Errore aggiornamento bolletta.');
          return;
        }
        const msg = `Bolletta aggiornata a "${status}"`;
        this.setFeedback('success', msg);
        window.showToast?.(msg, 'success');
        await this.loadExtraBills(this.extraBillsFilter, { silent: true });
        window.calendarManager?.loadOverview?.();
        window.notificationsManager?.refreshBadgeAndFeed?.(true);
      } catch (err) {
        this.setFeedback('error', err?.message || 'Errore di rete.');
      } finally {
        this.busyActionKey = null;
      }
    },

    async loadElectricityHistory({ force = false } = {}) {
      if (this.electricityLoading && !force) return;
      this.electricityLoading = true;
      this.electricityError = null;
      try {
        const params = new URLSearchParams();
        params.set('timeframe', this.electricityTimeframe || 'day');
        if (this.electricityDate) params.set('date', this.electricityDate);
        params.set('includeWallbox', this.electricityIncludeWallbox ? '1' : '0');
        const res = await fetch(`/api/energy/electricity/history?${params.toString()}`);
        const json = await res.json();
        if (!res.ok || !json?.success) {
          this.electricityError = json?.error || 'Errore caricamento storico elettrico.';
          return;
        }
        this.electricityHistory = json.data || null;
      } catch (err) {
        this.electricityError = err?.message || 'Errore di rete storico elettrico.';
      } finally {
        this.electricityLoading = false;
      }
    },

    setElectricityTimeframe(tf) {
      this.electricityTimeframe = tf || 'day';
      this.electricityDate = null;
      this.loadElectricityHistory({ force: true });
    },

    navigateElectricityPeriod(delta) {
      const p = this.electricityHistory?.period;
      if (!p) return;
      if (delta < 0 && p.prevDate) {
        this.electricityDate = p.prevDate;
        this.loadElectricityHistory({ force: true });
      } else if (delta > 0 && p.canGoNext && p.nextDate) {
        this.electricityDate = p.nextDate;
        this.loadElectricityHistory({ force: true });
      }
    },

    toggleElectricityWallbox() {
      this.electricityIncludeWallbox = !this.electricityIncludeWallbox;
      this.loadElectricityHistory({ force: true });
    },

    setElectricityUnit(unit) {
      this.electricityUnit = unit === 'eur' ? 'eur' : 'kwh';
    },

    setElectricityGroupBy(groupBy) {
      this.electricityGroupBy = groupBy === 'band' ? 'band' : 'device';
    },

    async loadEvLiveStatus({ silent = false } = {}) {
      if (!silent) {
        this.evLoading = true;
        this.evError = null;
      }
      try {
        const res = await fetch('/api/ev-climate/status');
        const json = await res.json();
        if (res.ok && json?.success && json.data) {
          this.evStatus = json.data;
          if (typeof window !== 'undefined' && window.homeData) {
            window.homeData.evClimate = json.data;
            if (typeof window.updateHeaderMetrics === 'function') {
              window.updateHeaderMetrics(window.homeData);
            }
          }
          return json.data;
        }
        if (!silent) {
          this.evError = json?.error || 'Impossibile leggere lo stato Wallbox ABB.';
        }
      } catch (err) {
        if (!silent) {
          this.evError = err?.message || 'Errore di rete stato Wallbox ABB.';
        }
      } finally {
        if (!silent) {
          this.evLoading = false;
        }
      }
      return null;
    },

    async loadEcoGuard({ days = 30, plug = this.ecoGuardSelectedPlug, force = false, silent = false } = {}) {
      if (this.ecoGuardLoading && !force) return;
      if (!silent) {
        this.ecoGuardLoading = true;
        this.ecoGuardError = null;
      }
      try {
        const params = new URLSearchParams();
        params.set('days', String(days || 30));
        if (plug) params.set('plug', String(plug));
        const [stRes, anRes, evRes] = await Promise.all([
          fetch('/api/eco-guard/status'),
          fetch(`/api/eco-guard/analytics?${params.toString()}`),
          fetch('/api/eco-guard/events?limit=100')
        ]);
        if (stRes.status === 503 || anRes.status === 503) {
          if (!silent) this.ecoGuardError = 'Modulo Eco-Guard disattivato o non inizializzato.';
          return;
        }
        const [stJson, anJson, evJson] = await Promise.all([
          stRes.json().catch(() => null),
          anRes.json().catch(() => null),
          evRes.json().catch(() => null)
        ]);
        if (!stRes.ok || !stJson?.success) {
          if (!silent) this.ecoGuardError = stJson?.error || 'Errore caricamento stato Eco-Guard.';
          return;
        }
        this.ecoGuardStatus = stJson.data || null;
        if (anRes.ok && anJson?.success) this.ecoGuardAnalytics = anJson.data || null;
        if (evRes.ok && evJson?.success) this.ecoGuardEvents = Array.isArray(evJson.data) ? evJson.data : [];
        this.ecoGuardError = null;
      } catch (err) {
        if (!silent) this.ecoGuardError = err?.message || 'Errore di rete Eco-Guard.';
      } finally {
        if (!silent) this.ecoGuardLoading = false;
      }
    },

    async updateEcoGuardConfig(patch) {
      this.ecoGuardSaving = true;
      this.clearFeedback();
      try {
        const res = await fetch('/api/eco-guard/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch || {})
        });
        const json = await res.json();
        if (!res.ok || !json?.success) {
          this.setFeedback('error', json?.error || 'Errore salvataggio configurazione Eco-Guard.');
          return null;
        }
        this.ecoGuardStatus = json.data || this.ecoGuardStatus;
        this.setFeedback('success', '✅ Configurazione Eco-Guard salvata.');
        await this.loadEcoGuard({ force: true, silent: true });
        return json.data;
      } catch (err) {
        this.setFeedback('error', err?.message || 'Errore di rete salvataggio Eco-Guard.');
        return null;
      } finally {
        this.ecoGuardSaving = false;
      }
    },

    async restoreEcoGuardTarget({ domain, targetId, snoozeMinutes = 180 }) {
      this.busyActionKey = `eg:restore:${domain}:${targetId}`;
      this.clearFeedback();
      try {
        const res = await fetch('/api/eco-guard/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ domain, targetId, snoozeMinutes })
        });
        const json = await res.json();
        if (!res.ok || !json?.success) {
          this.setFeedback('error', json?.error || 'Errore ripristino dispositivo.');
          return null;
        }
        this.setFeedback('success', `🔄 Dispositivo "${targetId}" riattivato (snooze ${snoozeMinutes} min).`);
        await this.loadEcoGuard({ force: true, silent: true });
        return json.data;
      } catch (err) {
        this.setFeedback('error', err?.message || 'Errore di rete ripristino Eco-Guard.');
        return null;
      } finally {
        this.busyActionKey = null;
      }
    },

    async recomputeEcoGuardTraining() {
      this.busyActionKey = 'eg:recompute';
      this.clearFeedback();
      try {
        const res = await fetch('/api/eco-guard/recompute', { method: 'POST' });
        const json = await res.json();
        if (!res.ok || !json?.success) {
          this.setFeedback('error', json?.error || 'Errore ricalcolo profili Eco-Guard.');
          return null;
        }
        this.setFeedback('success', '📊 Profili orari e raccomandazioni ROI ricalcolati.');
        await this.loadEcoGuard({ force: true, silent: true });
        return json.data;
      } catch (err) {
        this.setFeedback('error', err?.message || 'Errore di rete ricalcolo Eco-Guard.');
        return null;
      } finally {
        this.busyActionKey = null;
      }
    },

    async runEcoGuardDryRun() {
      this.ecoGuardSimulating = true;
      this.clearFeedback();
      try {
        const res = await fetch('/api/eco-guard/evaluate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dryRun: true })
        });
        const json = await res.json();
        if (!res.ok || !json?.success) {
          this.setFeedback('error', json?.error || 'Errore simulazione Eco-Guard.');
          return null;
        }
        const actions = Array.isArray(json.data?.actions) ? json.data.actions : [];
        const msg = actions.length > 0
          ? `🧪 Simulazione Dry-Run: ${actions.length} azioni previste (nessun relè modificato).`
          : '🧪 Simulazione Dry-Run: nessun intervento previsto al momento.';
        this.setFeedback('info', msg);
        await this.loadEcoGuard({ force: true, silent: true });
        return json.data;
      } catch (err) {
        this.setFeedback('error', err?.message || 'Errore di rete simulazione Eco-Guard.');
        return null;
      } finally {
        this.ecoGuardSimulating = false;
      }
    },

    async controlWallbox(action, value = null) {
      this.busyActionKey = `wb:${action}`;
      this.clearFeedback();
      try {
        const res = await fetch('/api/ev-climate/wallbox', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, value })
        });
        const json = await res.json();
        if (!res.ok || !json?.success) {
          this.setFeedback('error', json?.error || `Errore comando Wallbox (${action}).`);
          return null;
        }
        if (json.wallbox) {
          this.evStatus = { ...(this.evStatus || {}), wallbox: json.wallbox };
          if (typeof window !== 'undefined' && window.homeData) {
            window.homeData.evClimate = { ...(window.homeData.evClimate || {}), wallbox: json.wallbox };
            if (typeof window.updateHeaderMetrics === 'function') {
              window.updateHeaderMetrics(window.homeData);
            }
          }
        }
        const msgMap = {
          stop: '⏹️ Ricarica Wallbox ABB interrotta con successo.',
          start: '▶️ Ricarica Wallbox ABB avviata.',
          set_current: `⚡ Limite corrente Wallbox impostato a ${value}A.`,
          toggle_load_balance: json.wallbox?.autoLoadBalance
            ? '⚖️ Load Balancing dinamico attivato.'
            : '⚖️ Load Balancing dinamico disattivato.'
        };
        this.setFeedback('success', msgMap[action] || 'Comando Wallbox eseguito.');
        return json;
      } catch (err) {
        this.setFeedback('error', err?.message || 'Errore di rete comando Wallbox.');
        return null;
      } finally {
        this.busyActionKey = null;
      }
    }
  }
});
