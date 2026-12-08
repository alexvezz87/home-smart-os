const defaultMerossEnergy = require('./meross-energy');
const defaultEventLogger = require('./event-logger');
const defaultEventBus = require('./event-bus');
const defaultModuleRegistry = require('./module-registry');

const DEFAULT_SLEEP = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Catalogo dichiarativo delle dipendenze di alimentazione (Presa Meross a monte -> Dispositivi a valle).
 * Regola Solo Auto-ON: le prese a monte vengono accese automaticamente quando il dispositivo
 * viene acceso da App/Planimetria, AI Leda o Google Home; mai spente automaticamente.
 */
const POWER_DEPENDENCIES = {
  angolo_lettura: {
    plugPin: 28,
    plugName: 'Angolo lettura',
    plugAliases: ['angolo lettura', 'angolo bar'],
    children: [
      {
        pin: 51,
        targetKey: 'albero_natale',
        name: 'Albero di Natale',
        aliases: ['albero di natale', 'albero', 'twinkly', 'twinkly-christmas-tree', 'albero_natale'],
        bootTimeoutMs: 12000,
        pollMs: 2000
      },
      {
        pin: 43,
        targetKey: 'stampante',
        name: 'Stampante Pantum P2500W',
        aliases: ['stampante', 'stampante pantum', 'stampante pantum p2500w', 'pantum'],
        powerPlugOnly: true
      }
    ]
  },
  presa_tv: {
    plugPin: 22,
    plugName: 'Presa televisione',
    plugAliases: ['presa televisione', 'presa tv'],
    children: [
      {
        pin: 52,
        targetKey: 'samsung_tv',
        name: 'Samsung TV',
        aliases: ['samsung tv', 'tv salone', 'televisione', 'samsung_tv'],
        bootTimeoutMs: 22000,
        pollMs: 2500
      },
      {
        pin: 50,
        targetKey: 'soundbar',
        name: 'Samsung Soundbar',
        aliases: ['samsung soundbar', 'soundbar', 'soundbar samsung'],
        bootTimeoutMs: 20000,
        pollMs: 2500
      },
      {
        pin: 24,
        targetKey: 'google_tv',
        name: 'Google TV Streamer',
        aliases: ['google tv', 'google tv streamer', 'streamer', 'google_tv'],
        powerPlugOnly: true
      },
      {
        pin: 49,
        targetKey: 'hue_sync',
        name: 'Hue Sync Box',
        aliases: ['hue sync box', 'hue sync', 'sync box', 'hue_sync', 'switch-cinema-mode', 'cinema'],
        bootTimeoutMs: 15000,
        pollMs: 2000
      },
      {
        pin: 23,
        targetKey: 'hue_tv_1',
        name: 'TV 1',
        aliases: ['tv 1', 'tv1', 'hue_tv_1', 'luce tv 1'],
        bootTimeoutMs: 8000,
        pollMs: 1500
      },
      {
        pin: 25,
        targetKey: 'hue_tv_2',
        name: 'TV 2',
        aliases: ['tv 2', 'tv2', 'hue_tv_2', 'luce tv 2'],
        bootTimeoutMs: 8000,
        pollMs: 1500
      }
    ]
  },
  spina_dyson: {
    plugPin: 53,
    plugName: 'Spina Dyson',
    plugAliases: ['spina dyson', 'presa dyson'],
    children: [
      {
        pin: 13,
        targetKey: 'dyson',
        name: 'Purificatore Dyson HP11',
        aliases: ['dyson', 'purificatore dyson', 'purificatore dyson hp11', 'dyson hp11', 'purificatore'],
        bootTimeoutMs: 20000,
        pollMs: 2500
      }
    ]
  },
  presa_ac_cameretta: {
    plugPin: 54,
    plugName: 'Presa Condizionatore Cameretta',
    plugAliases: ['presa condizionatore cameretta', 'presa ac cameretta'],
    children: [
      {
        pin: 46,
        targetKey: 'haier_cameretta',
        name: 'Condizionatore Cameretta',
        aliases: ['haier cameretta', 'haier_cameretta', 'condizionatore cameretta', 'haier-ac-cameretta', 'ac cameretta', 'cameretta'],
        bootTimeoutMs: 25000,
        pollMs: 2500
      }
    ]
  }
};

function normalizeTerm(val) {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

class PowerDependenciesManager {
  constructor(deps = {}) {
    this.merossEnergy = deps.merossEnergy || defaultMerossEnergy;
    this.eventLogger = deps.eventLogger || defaultEventLogger;
    this.eventBus = deps.eventBus || defaultEventBus;
    this.moduleRegistry = deps.moduleRegistry !== undefined ? deps.moduleRegistry : defaultModuleRegistry;
    this.sleepFn = typeof deps.sleepFn === 'function' ? deps.sleepFn : DEFAULT_SLEEP;
    this._pendingJobs = new Map();

    // Indici pre-calcolati per lookup O(1)
    this._byPin = new Map();
    this._byTargetKey = new Map();
    this._allEntries = [];

    for (const [groupKey, group] of Object.entries(POWER_DEPENDENCIES)) {
      for (const child of group.children) {
        const entry = {
          groupKey,
          plugPin: group.plugPin,
          plugName: group.plugName,
          plugAliases: group.plugAliases || [normalizeTerm(group.plugName)],
          ...child
        };
        this._byPin.set(Number(child.pin), entry);
        this._byTargetKey.set(normalizeTerm(child.targetKey), entry);
        this._allEntries.push(entry);
      }
    }
  }

  getDependencyForPin(pinNum) {
    const num = Number(pinNum);
    if (!Number.isFinite(num)) return null;
    return this._byPin.get(num) || null;
  }

  getDependencyForTarget({ targetKey, pin, name } = {}) {
    if (pin !== undefined && pin !== null) {
      const byPin = this.getDependencyForPin(pin);
      if (byPin) return byPin;
    }

    if (targetKey) {
      const byKey = this._byTargetKey.get(normalizeTerm(targetKey));
      if (byKey) return byKey;
    }

    const normName = normalizeTerm(name);
    if (!normName) return null;

    // 1. Match esatto su targetKey, name o alias
    for (const entry of this._allEntries) {
      if (normalizeTerm(entry.targetKey) === normName || normalizeTerm(entry.name) === normName) {
        return entry;
      }
      if (Array.isArray(entry.aliases) && entry.aliases.some((a) => normalizeTerm(a) === normName)) {
        return entry;
      }
    }

    // 2. Match parziale sicuro (es. "luce tv 1 salone" -> "tv 1")
    for (const entry of this._allEntries) {
      if (Array.isArray(entry.aliases) && entry.aliases.some((a) => {
        const aliasNorm = normalizeTerm(a);
        return aliasNorm.length >= 4 && normName.includes(aliasNorm);
      })) {
        return entry;
      }
    }

    return null;
  }

  _findParentPlug(plugName) {
    const plugs = this.merossEnergy?.getStatus?.()?.plugs;
    if (!Array.isArray(plugs) || plugs.length === 0) return null;

    const normTarget = normalizeTerm(plugName);
    const group = Object.values(POWER_DEPENDENCIES).find(
      (g) => normalizeTerm(g.plugName) === normTarget
    );
    const candidates = new Set([normTarget, ...(group?.plugAliases || []).map(normalizeTerm)]);

    const exact = plugs.find((pl) => candidates.has(normalizeTerm(pl?.name)));
    if (exact) return exact;

    return plugs.find((pl) => {
      const plName = normalizeTerm(pl?.name);
      return plName && Array.from(candidates).some((c) => plName.includes(c) || c.includes(plName));
    }) || null;
  }

  isParentPlugOff(plugName) {
    const plug = this._findParentPlug(plugName);
    if (!plug) return false;
    return plug.isOn === false;
  }

  getPendingJob(targetKey) {
    return this._pendingJobs.get(normalizeTerm(targetKey)) || null;
  }

  async waitForPendingJob(targetKey) {
    const job = this.getPendingJob(targetKey);
    if (job?.promise) {
      await job.promise;
    }
  }

  async _runWaitForReadyJob(dep) {
    const key = normalizeTerm(dep.targetKey);
    const pollMs = Math.max(50, Number(dep.pollMs) || 2000);
    const bootTimeoutMs = Math.max(pollMs, Number(dep.bootTimeoutMs) || 15000);
    let elapsedMs = 0;
    let ready = false;

    try {
      while (elapsedMs < bootTimeoutMs) {
        await this.sleepFn(pollMs);
        elapsedMs += pollMs;
        const job = this._pendingJobs.get(key);
        if (!job) return;
        try {
          ready = typeof job.isReadyFn === 'function' ? Boolean(await job.isReadyFn()) : true;
        } catch (_) {
          ready = false;
        }
        if (ready) break;
      }

      const finalJob = this._pendingJobs.get(key);
      if (!finalJob) return;

      let result;
      let actionError = null;
      try {
        if (typeof finalJob.actionFn === 'function') {
          result = await finalJob.actionFn();
        }
      } catch (err) {
        actionError = err;
        this.eventLogger?.log?.('energy', `⚠️ Auto-ON ${dep.name}: errore esecuzione comando post-avvio (${err?.message || err})`);
      }

      this.eventBus?.publish?.('power:dependency_ready_executed', {
        source: finalJob.source || 'app',
        plugPin: dep.plugPin,
        plugName: dep.plugName,
        targetKey: dep.targetKey,
        pin: dep.pin,
        name: dep.name,
        ready,
        timedOut: !ready,
        error: actionError ? (actionError.message || String(actionError)) : null
      });

      return result;
    } finally {
      this._pendingJobs.delete(key);
    }
  }

  /**
   * Garantisce che la presa a monte sia accesa prima di eseguire un comando di accensione.
   * Non va MAI chiamato per comandi di spegnimento.
   */
  async ensurePoweredAndRun({ targetKey, pin, name, isReadyFn, actionFn, source = 'app' } = {}) {
    const runAction = async () => (typeof actionFn === 'function' ? actionFn() : undefined);

    // Regola #244: se meross_plugs è disabilitato, bypass pulito
    if (this.moduleRegistry && typeof this.moduleRegistry.isEnabled === 'function' && !this.moduleRegistry.isEnabled('meross_plugs')) {
      const result = await runAction();
      return { autoPoweredPlug: null, queued: false, executed: true, result };
    }

    const dep = this.getDependencyForTarget({ targetKey, pin, name });
    if (!dep || !this.isParentPlugOff(dep.plugName)) {
      const result = await runAction();
      return { autoPoweredPlug: null, queued: false, executed: true, result };
    }

    // Presa a monte spenta: accensione automatica
    await this.merossEnergy.togglePlugByName(dep.plugName, true);
    this.eventLogger?.log?.('energy', `🔌 Auto-ON presa "${dep.plugName}" (#${dep.plugPin}) per accensione ${dep.name} (#${dep.pin}) [${source}]`);
    this.eventBus?.publish?.('power:dependency_auto_on', {
      source,
      plugPin: dep.plugPin,
      plugName: dep.plugName,
      targetKey: dep.targetKey,
      pin: dep.pin,
      name: dep.name,
      powerPlugOnly: Boolean(dep.powerPlugOnly)
    });

    if (dep.powerPlugOnly === true) {
      const result = await runAction();
      return {
        autoPoweredPlug: dep.plugName,
        queued: false,
        executed: true,
        result,
        message: `Presa ${dep.plugName} accesa automaticamente`
      };
    }

    const key = normalizeTerm(dep.targetKey);
    const existingJob = this._pendingJobs.get(key);
    if (existingJob) {
      // Single-flight: sostituisce l'azione pendente senza avviare loop paralleli
      existingJob.actionFn = actionFn;
      if (typeof isReadyFn === 'function') existingJob.isReadyFn = isReadyFn;
      existingJob.source = source;
    } else {
      const job = {
        actionFn,
        isReadyFn,
        source,
        startedAt: Date.now(),
        promise: null
      };
      this._pendingJobs.set(key, job);
      job.promise = this._runWaitForReadyJob(dep).catch(() => {});
    }

    return {
      autoPoweredPlug: dep.plugName,
      queued: true,
      executed: false,
      targetKey: dep.targetKey,
      message: `Presa ${dep.plugName} accesa automaticamente, avvio dispositivo appena pronto.`
    };
  }
}

const instance = new PowerDependenciesManager();

module.exports = instance;
module.exports.PowerDependenciesManager = PowerDependenciesManager;
module.exports.POWER_DEPENDENCIES = POWER_DEPENDENCIES;
