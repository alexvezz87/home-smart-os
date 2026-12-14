const db = require('./db');
const logger = require('./logger');
const eventBus = require('./event-bus');

const CONFIG_KEY = 'notifications-config';
const FEED_KEY = 'notifications-feed';

const DEFAULT_AUTO_PRUNE = {
  enabled: true,
  readDays: 7,
  informativeDays: 14,
  resolvedMailDays: 3,
  preservePendingActionable: true,
  intervalMinutes: 60
};

const DEFAULT_CONFIG = {
  categories: {
    security: true,
    climate: true,
    energy: true,
    system: true
  },
  defaultCooldownMs: 5 * 60 * 1000,
  mutedUntil: {},
  autoPrune: { ...DEFAULT_AUTO_PRUNE },
  gmailSync: {
    trashOnRead: true
  }
};

class Notifier {
  constructor() {
    this.config = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
    this.cooldowns = new Map(); // dedupKey -> timestamp
    this.history = [];
    this.maxHistory = 80;
    this.feed = [];
    this.maxFeed = 150;
    this.dismissedSourceKeys = new Set();
    this.deps = {};
    this.listenersAttached = false;
    this.pruneTimer = null;
    this.autoPruneStats = {
      lastRunAt: null,
      lastTrigger: null,
      lastRemovedCount: 0,
      lastBreakdown: { resolvedMail: 0, read: 0, informative: 0 },
      totalRemovedCount: 0,
      nextRunAt: null
    };
  }

  _normalizeAutoPruneConfig(patch = {}, current = DEFAULT_AUTO_PRUNE) {
    const base = current && typeof current === 'object' ? current : DEFAULT_AUTO_PRUNE;
    const src = patch && typeof patch === 'object' ? patch : {};
    const clampInt = (val, fallback, min, max) => {
      if (val === undefined || val === null || val === '') return fallback;
      const n = Number(val);
      if (!Number.isFinite(n)) return fallback;
      return Math.min(max, Math.max(min, Math.round(n)));
    };
    return {
      enabled: src.enabled !== undefined ? Boolean(src.enabled) : Boolean(base.enabled ?? DEFAULT_AUTO_PRUNE.enabled),
      resolvedMailDays: clampInt(src.resolvedMailDays, base.resolvedMailDays ?? DEFAULT_AUTO_PRUNE.resolvedMailDays, 1, 90),
      readDays: clampInt(src.readDays, base.readDays ?? DEFAULT_AUTO_PRUNE.readDays, 1, 90),
      informativeDays: clampInt(src.informativeDays, base.informativeDays ?? DEFAULT_AUTO_PRUNE.informativeDays, 1, 180),
      preservePendingActionable: src.preservePendingActionable !== undefined
        ? Boolean(src.preservePendingActionable)
        : Boolean(base.preservePendingActionable ?? DEFAULT_AUTO_PRUNE.preservePendingActionable),
      intervalMinutes: clampInt(src.intervalMinutes, base.intervalMinutes ?? DEFAULT_AUTO_PRUNE.intervalMinutes, 15, 1440)
    };
  }

  _normalizeGmailSyncConfig(patch = {}, current = DEFAULT_CONFIG.gmailSync) {
    const base = current && typeof current === 'object' ? current : DEFAULT_CONFIG.gmailSync;
    const src = patch && typeof patch === 'object' ? patch : {};
    return {
      trashOnRead: src.trashOnRead !== undefined
        ? Boolean(src.trashOnRead)
        : Boolean(base.trashOnRead ?? true)
    };
  }

  async init(deps = {}) {
    this.deps = deps;
    await this.loadConfig();
    await this.loadFeed();
    if (this.config.autoPrune?.enabled) {
      await this.pruneFeed({ trigger: 'startup' }).catch(() => {});
    }
    this._startAutoPruneScheduler();
    this._attachEventListeners();
    logger.info('Notifier Hub inizializzato', { categories: this.config.categories, feedCount: this.feed.length }, 'notifier');
  }

  async loadConfig() {
    try {
      const saved = await db.get(CONFIG_KEY);
      if (saved && typeof saved === 'object') {
        this.config = {
          ...DEFAULT_CONFIG,
          ...saved,
          categories: {
            ...DEFAULT_CONFIG.categories,
            ...(saved.categories || {})
          },
          mutedUntil: saved.mutedUntil || {},
          autoPrune: this._normalizeAutoPruneConfig(saved.autoPrune, DEFAULT_AUTO_PRUNE),
          gmailSync: this._normalizeGmailSyncConfig(saved.gmailSync, DEFAULT_CONFIG.gmailSync)
        };
      } else {
        this.config.autoPrune = this._normalizeAutoPruneConfig({}, DEFAULT_AUTO_PRUNE);
        this.config.gmailSync = this._normalizeGmailSyncConfig({}, DEFAULT_CONFIG.gmailSync);
      }
    } catch (_) {
      this.config.autoPrune = this._normalizeAutoPruneConfig(this.config.autoPrune, DEFAULT_AUTO_PRUNE);
      this.config.gmailSync = this._normalizeGmailSyncConfig(this.config.gmailSync, DEFAULT_CONFIG.gmailSync);
    }
    return this.config;
  }

  async updateConfig(patch = {}) {
    if (patch.categories && typeof patch.categories === 'object') {
      this.config.categories = {
        ...this.config.categories,
        ...patch.categories
      };
    }
    if (typeof patch.defaultCooldownMs === 'number' && patch.defaultCooldownMs >= 0) {
      this.config.defaultCooldownMs = patch.defaultCooldownMs;
    }
    if (patch.mutedUntil && typeof patch.mutedUntil === 'object') {
      this.config.mutedUntil = { ...this.config.mutedUntil, ...patch.mutedUntil };
    }
    let autoPruneChanged = false;
    if (patch.autoPrune && typeof patch.autoPrune === 'object') {
      this.config.autoPrune = this._normalizeAutoPruneConfig(patch.autoPrune, this.config.autoPrune);
      autoPruneChanged = true;
    }
    if (patch.gmailSync && typeof patch.gmailSync === 'object') {
      this.config.gmailSync = this._normalizeGmailSyncConfig(patch.gmailSync, this.config.gmailSync);
    }
    await db.set(CONFIG_KEY, this.config, false);
    if (autoPruneChanged) {
      this._startAutoPruneScheduler();
    }
    return this.config;
  }

  muteCategory(category = 'all', durationMs = 60 * 60 * 1000) {
    const until = Date.now() + durationMs;
    this.config.mutedUntil[category] = until;
    db.set(CONFIG_KEY, this.config, false).catch(() => {});
    return until;
  }

  isMuted(category) {
    const now = Date.now();
    const globalMute = this.config.mutedUntil.all || 0;
    const catMute = this.config.mutedUntil[category] || 0;
    return now < globalMute || now < catMute;
  }

  isCategoryEnabled(category) {
    if (!category) return true;
    if (Object.prototype.hasOwnProperty.call(this.config.categories, category)) {
      return Boolean(this.config.categories[category]);
    }
    return true;
  }

  _isInCooldown(dedupKey, cooldownMs) {
    if (!dedupKey) return false;
    const last = this.cooldowns.get(dedupKey);
    if (!last) return false;
    const windowMs = typeof cooldownMs === 'number' ? cooldownMs : this.config.defaultCooldownMs;
    return Date.now() - last < windowMs;
  }

  _recordHistory(entry) {
    this.history.unshift(entry);
    if (this.history.length > this.maxHistory) {
      this.history.length = this.maxHistory;
    }
  }

  _buildReplyMarkup(actionButtons) {
    if (!Array.isArray(actionButtons) || actionButtons.length === 0) return undefined;
    const row = actionButtons.map((btn) => ({
      text: btn.text,
      callback_data: btn.callback_data
    }));
    return { inline_keyboard: [row] };
  }

  async send(payload = {}) {
    const {
      level = 'info',
      category = 'system',
      title = 'Home Smart OS',
      message = '',
      imageBuffer = null,
      actionButtons = [],
      targetUrl = '/',
      data = {},
      dedupKey = null,
      cooldownMs = undefined,
      force = false,
      sendEmail = false
    } = payload;

    if (!force && (!this.isCategoryEnabled(category) || this.isMuted(category))) {
      return { sent: false, skipped: true, reason: 'category_disabled_or_muted' };
    }

    if (!force && this._isInCooldown(dedupKey, cooldownMs)) {
      return { sent: false, skipped: true, reason: 'cooldown_active' };
    }

    if (dedupKey) {
      this.cooldowns.set(dedupKey, Date.now());
    }

    const record = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      level,
      category,
      title,
      message,
      targetUrl,
      channels: []
    };

    const telegramBot = this.deps.telegramBot;
    const webPushManager = this.deps.webPushManager;
    const replyMarkup = this._buildReplyMarkup(actionButtons);
    const tgText = `<b>${this._escapeHtml(title)}</b>\n${this._escapeHtml(message)}`;

    if (level === 'critical') {
      if (telegramBot && telegramBot.token) {
        const res = Buffer.isBuffer(imageBuffer)
          ? await telegramBot.sendPhoto(imageBuffer, tgText, { replyMarkup })
          : await telegramBot.sendMessage(tgText, { replyMarkup });
        if (res && res.sent > 0) record.channels.push('telegram');
      }
      if (webPushManager) {
        const pushRes = await webPushManager.sendNotification({
          title: `🚨 ${title}`,
          body: message,
          url: targetUrl,
          tag: dedupKey || `critical-${category}`,
          requireInteraction: true,
          data
        });
        if (pushRes && pushRes.sent > 0) record.channels.push('webpush');
      }
    } else if (level === 'warning') {
      if (telegramBot && telegramBot.token) {
        const res = await telegramBot.sendMessage(`⚠️ ${tgText}`, { replyMarkup });
        if (res && res.sent > 0) record.channels.push('telegram');
      }
    } else {
      // info -> Web Push discreto
      if (webPushManager) {
        const pushRes = await webPushManager.sendNotification({
          title,
          body: message,
          url: targetUrl,
          tag: dedupKey || `info-${category}`,
          requireInteraction: false,
          data
        });
        if (pushRes && pushRes.sent > 0) record.channels.push('webpush');
      }
    }

    if (sendEmail === true && this.deps.emailSender && typeof this.deps.emailSender.sendAlertEmail === 'function') {
      const emailRes = await this.deps.emailSender.sendAlertEmail({
        level,
        category,
        title,
        message,
        details: data
      }).catch(() => null);
      if (emailRes && emailRes.sent) record.channels.push('email');
    }

    this._recordHistory(record);
    logger.recordAudit({
      level: level === 'critical' ? 'error' : (level === 'warning' ? 'warn' : 'action'),
      source: 'notifier',
      action: `notification:${category}`,
      message: `${title}: ${message}`,
      meta: { level, category, channels: record.channels, dedupKey },
      persistDb: true
    });
    const isPresenceAutomation = payload.sourceType === 'automation'
      || String(dedupKey || '').startsWith('presence:')
      || Boolean(data?.person);
    const allowTrustGuest = category === 'security' && !isPresenceAutomation && level !== 'info';
    this.upsertFeedItem({
      sourceKey: dedupKey || `alert:${record.id}`,
      sourceType: payload.sourceType || (category === 'mail' ? 'mail_delivery' : category),
      level,
      category,
      title,
      message,
      elaboratedText: payload.elaboratedText,
      actionHints: payload.actionHints,
      metadata: { ...data, targetUrl, ...(allowTrustGuest ? { canTrustGuest: true } : {}) }
    }).catch(() => {});

    eventBus.publish('alert:triggered', {
      id: record.id,
      level,
      category,
      title,
      message,
      channels: record.channels
    });

    return { sent: true, record };
  }

  _escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  _attachEventListeners() {
    if (this.listenersAttached) return;
    this.listenersAttached = true;

    const unwrap = (evt = {}) => (evt && evt.data && typeof evt.data === 'object' ? evt.data : (evt || {}));

    eventBus.on('presence:changed', (evt = {}) => {
      const payload = unwrap(evt);
      if (payload.person === 'Casa') {
        const statusLabel = payload.status === 'home' ? 'Rientro a Casa' : 'Casa in modalità Fuori Casa';
        const warmMsg = payload.status === 'home'
          ? `Bentornati a casa${payload.reason ? ` (${payload.reason})` : ''}: modalità Comfort attiva.`
          : `Tutti fuori casa: modalità ECO e Sentinella attiva${payload.reason ? ` (${payload.reason})` : ''}.`;
        this.send({
          level: 'info',
          category: 'security',
          sourceType: 'automation',
          title: 'Stato Presenza Aggiornato',
          message: `${statusLabel}${payload.reason ? ` (${payload.reason})` : ''}`,
          elaboratedText: warmMsg,
          dedupKey: `presence:${payload.status}`,
          cooldownMs: 2 * 60 * 1000,
          targetUrl: '/#security'
        }).catch(() => {});
      } else if (payload.person) {
        const msg = payload.status === 'home'
          ? `${payload.person} è rientrato a casa`
          : `${payload.person} è uscito di casa`;
        this.upsertFeedItem({
          sourceKey: `presence:${payload.person}:${payload.status}:${new Date().toISOString().slice(0, 13)}`,
          sourceType: 'automation',
          level: 'info',
          category: 'security',
          title: msg,
          message: `${msg}${payload.reason ? ` (${payload.reason})` : ''}.`,
          metadata: { person: payload.person, status: payload.status }
        }).catch(() => {});
      }
    });

    eventBus.on('climate:setpoint_changed', (evt = {}) => {
      const payload = unwrap(evt);
      this.send({
        level: 'info',
        category: 'climate',
        title: 'Clima Adattivo Aggiornato',
        message: `${payload.room || 'Zona'}: ${payload.targetTemp ?? '--'}°C (${payload.reason || 'ottimizzazione'})`,
        dedupKey: `climate:${payload.room || 'all'}:${payload.targetTemp}`,
        cooldownMs: 10 * 60 * 1000,
        targetUrl: '/#climate'
      }).catch(() => {});
    });

    eventBus.on('ai:guardrail_blocked', (evt = {}) => {
      const payload = unwrap(evt);
      this.send({
        level: 'warning',
        category: 'system',
        title: 'AI Guardrail Attivato',
        message: `Azione "${payload.action || 'sconosciuta'}" bloccata: ${payload.reason || 'vincolo di sicurezza'}`,
        dedupKey: `guardrail:${payload.action || 'generic'}`,
        cooldownMs: 3 * 60 * 1000,
        actionButtons: [
          { text: '🔕 Silenzia 1h', callback_data: 'mute_alert:system' }
        ],
        targetUrl: '/#admin'
      }).catch(() => {});
    });

    eventBus.on('security:auth_alert', (evt = {}) => {
      const payload = unwrap(evt);
      this.send({
        level: 'critical',
        category: 'security',
        title: '🚨 Allerta Sicurezza Accesso',
        message: payload.message || 'Tentativo di accesso non autorizzato rilevato.',
        source: 'auth',
        dedupKey: `auth_alert:${payload.reason || 'generic'}:${payload.ip || payload.email || 'unknown'}`
      }).catch(() => {});
    });

    eventBus.on('sensor:motion', (evt = {}) => {
      const payload = unwrap(evt);
      if (payload && payload.away === true) {
        try {
          const sec = this.deps.securitySystem || require('./security-system');
          if (sec && typeof sec.isTrustedGuestActive === 'function' && sec.isTrustedGuestActive()) return;
        } catch (_) {}
        this.send({
          level: 'warning',
          category: 'security',
          title: 'Movimento Rilevato Fuori Casa',
          message: `Sensore ${payload.sensorName || payload.name || 'Hue'} attivo mentre sei fuori casa. Sentinella in verifica...`,
          dedupKey: `motion:away:${payload.sensorId || payload.sensorName || 'hue'}`,
          cooldownMs: 2 * 60 * 1000,
          actionButtons: [
            { text: '🤝 Persona Fidata (fino al rientro)', callback_data: 'trust_guest_away' },
            { text: '🔕 Silenzia 1h', callback_data: 'mute_alert:security' }
          ],
          targetUrl: '/#security'
        }).catch(() => {});
      }
    });

    const handleVisionEvt = (evt = {}) => {
      const payload = unwrap(evt);
      if (payload.anomaly || payload.severity === 'warning' || payload.severity === 'critical') {
        try {
          const sec = this.deps.securitySystem || require('./security-system');
          if (sec && typeof sec.isTrustedGuestActive === 'function' && sec.isTrustedGuestActive()) return;
        } catch (_) {}
        this.upsertFeedItem({
          sourceKey: `vision:${payload.cameraId || 'cam'}:${payload.timestamp || Date.now()}`,
          sourceType: 'security',
          level: payload.severity === 'critical' || payload.anomaly ? 'critical' : 'warning',
          category: 'security',
          title: `Analisi Telecamera ${payload.cameraName || payload.cameraId || ''}`.trim(),
          message: payload.summary || payload.analysis || 'Anomalia rilevata dalla visione AI.',
          elaboratedText: payload.analysis || payload.summary || 'Verifica il feed video dalla sezione Sicurezza.',
          metadata: { ...payload, canTrustGuest: true }
        }).catch(() => {});
      }
    };
    eventBus.on('camera:vision_alert', handleVisionEvt);
    eventBus.on('camera:temporal_analysis', handleVisionEvt);

    eventBus.on('mail:courier_arrived', (evt = {}) => {
      const payload = unwrap(evt);
      this.upsertFeedItem({
        sourceKey: `courier:${payload.deliveryId || Date.now()}`,
        sourceType: 'mail_delivery',
        level: 'warning',
        category: 'mail',
        title: `Corriere rilevato (${payload.courier || 'Consegna'})`,
        message: payload.message || `Possibile arrivo corriere per ${payload.store || 'pacco in consegna'}.`,
        metadata: { ...payload, deliveryStatus: 'out_for_delivery' }
      }).catch(() => {});
    });

    eventBus.on('mail:delivery_update', (evt = {}) => {
      const payload = unwrap(evt);
      if (!payload.deliveryId) return;
      const isDelivered = payload.status === 'delivered';
      this.upsertFeedItem({
        sourceKey: `delivery:${payload.deliveryId}`,
        sourceType: 'mail_delivery',
        level: payload.status === 'out_for_delivery' ? 'warning' : 'info',
        category: 'mail',
        title: isDelivered ? `Pacco ricevuto (${payload.store || 'Negozio'})` : `Aggiornamento spedizione (${payload.store || 'Negozio'})`,
        message: `${payload.itemsDescription || 'Pacco'} (${payload.courier || 'Corriere'}) — Stato: ${payload.status}.`,
        metadata: { ...payload, deliveryStatus: payload.status }
      }).catch(() => {});
    });

    eventBus.on('hue:scene_activated', (evt = {}) => {
      const payload = unwrap(evt);
      const bucket = Math.floor((Number(payload.ts) || Date.now()) / 10000);
      const sceneName = payload.sceneName || 'Atmosfera';
      const room = payload.room || 'Casa';
      const dynamicSuffix = payload.dynamic ? ' (modalità dinamica)' : '';
      this.upsertFeedItem({
        sourceKey: `hue:scene:${payload.sceneId || sceneName}:${bucket}`,
        sourceType: 'automation',
        level: 'info',
        attentionTier: 'informative',
        category: 'lights',
        title: `Scena Hue: ${sceneName}`,
        message: `Attivata in ${room}${dynamicSuffix}.`,
        elaboratedText: `Scena Philips Hue "${sceneName}" attivata in ${room}${payload.dynamic ? ' in modalità dinamica' : ''}.`,
        metadata: {
          actionKind: 'hue_scene',
          sceneId: payload.sceneId || null,
          sceneName,
          room,
          dynamic: Boolean(payload.dynamic),
          source: payload.source || 'hue_bridge'
        }
      }).catch(() => {});
    });

    eventBus.on('hue:effect_changed', (evt = {}) => {
      const payload = unwrap(evt);
      const bucket = Math.floor((Number(payload.ts) || Date.now()) / 10000);
      const effect = payload.effect || 'no_effect';
      const target = payload.target || 'Casa';
      const isStop = effect === 'no_effect';
      const count = Number(payload.lightsCount || 0);
      this.upsertFeedItem({
        sourceKey: `hue:effect:${effect}:${target}:${bucket}`,
        sourceType: 'automation',
        level: 'info',
        attentionTier: 'informative',
        category: 'lights',
        title: isStop ? 'Effetto Hue disattivato' : `Effetto Hue: ${effect}`,
        message: isStop
          ? `Effetti dinamici fermati su ${target}.`
          : `Applicato su ${target}${count > 0 ? ` (${count} ${count === 1 ? 'luce' : 'luci'})` : ''}.`,
        elaboratedText: isStop
          ? `Effetti dinamici Philips Hue disattivati su ${target}.`
          : `Effetto Philips Hue "${effect}" avviato su ${target}${count > 0 ? ` su ${count} ${count === 1 ? 'luce' : 'luci'}` : ''}.`,
        metadata: {
          actionKind: 'hue_effect',
          effect,
          target,
          lightsCount: count
        }
      }).catch(() => {});
    });

    eventBus.on('climate:comfort_changed', (evt = {}) => {
      const payload = unwrap(evt);
      const bucket = Math.floor((Number(payload.ts) || Date.now()) / 10000);
      const isReset = payload.action === 'deactivated' || payload.intent === 'reset';
      const isHot = payload.intent === 'hot';
      const actionKind = isReset ? 'comfort_reset' : (isHot ? 'comfort_hot' : 'comfort_cold');
      const rooms = Array.isArray(payload.updatedRooms) ? payload.updatedRooms.filter(Boolean) : [];
      const roomScope = payload.room || (rooms.length > 0 ? rooms.join(',') : 'all');
      const title = isReset
        ? 'Comfort disattivato'
        : (isHot ? 'Comfort Caldo attivato' : 'Comfort Freddo attivato');

      let message = payload.reply || '';
      if (!message) {
        if (isReset) {
          message = 'Ripristinato il bilanciamento automatico dei termosifoni.';
        } else {
          const targetLabel = rooms.length > 0 ? rooms.join(', ') : (payload.room || 'Casa');
          const tempLabel = payload.temperature !== undefined && payload.temperature !== null ? ` a ${payload.temperature}°C` : '';
          const ttlLabel = payload.ttlMinutes ? ` per ${payload.ttlMinutes} minuti` : '';
          message = `${targetLabel}${tempLabel}${ttlLabel}.`;
        }
      }

      const sourceLabel = payload.source === 'google_smarthome'
        ? 'Google Nest / Smart Home'
        : (payload.source || 'Assistente Domestico');
      const elaboratedParts = [message];
      if (!isReset && rooms.length > 0) elaboratedParts.push(`Stanze: ${rooms.join(', ')}`);
      if (!isReset && payload.temperature !== undefined && payload.temperature !== null) elaboratedParts.push(`Target: ${payload.temperature}°C`);
      if (isReset && payload.clearedCount !== undefined && payload.clearedCount !== null) elaboratedParts.push(`Override azzerati: ${payload.clearedCount}`);
      elaboratedParts.push(`Origine: ${sourceLabel}`);

      this.upsertFeedItem({
        sourceKey: `comfort:${actionKind}:${payload.mode || 'default'}:${roomScope}:${bucket}`,
        sourceType: 'automation',
        level: 'info',
        attentionTier: 'informative',
        category: 'climate',
        title,
        message,
        elaboratedText: elaboratedParts.join(' · '),
        metadata: {
          actionKind,
          action: payload.action || (isReset ? 'deactivated' : 'activated'),
          intent: payload.intent || (isReset ? 'reset' : 'cold'),
          mode: payload.mode || null,
          room: payload.room || null,
          updatedRooms: rooms,
          temperature: payload.temperature ?? null,
          ttlMinutes: payload.ttlMinutes ?? null,
          clearedCount: payload.clearedCount ?? null,
          source: payload.source || 'system'
        }
      }).catch(() => {});
    });

    eventBus.on('nest:welcome_diagnostic', (evt = {}) => {
      const payload = (evt && evt.data && typeof evt.data === 'object') ? evt.data : (evt || {});
      const ts = payload.timestamp ? Date.parse(payload.timestamp) || Date.now() : Date.now();
      const trigger = String(payload.trigger || 'system');
      const reason = String(payload.reason || 'unknown');
      const outcome = String(payload.outcome || 'info');
      const personKey = payload.person
        ? String(payload.person).trim().toLowerCase()
        : (Array.isArray(payload.people) && payload.people.length > 0 ? payload.people.join(',').toLowerCase() : 'all');

      const isNoisyCamera = trigger === 'camera' && (reason === 'not_person_event' || reason === 'no_pending_arrivals');
      const bucket = isNoisyCamera ? Math.floor(ts / 60000) : Math.floor(ts / 5000);
      const sourceKey = isNoisyCamera
        ? `welcome-diag:camera:${reason}:${bucket}`
        : `welcome-diag:${trigger}:${reason}:${personKey}:${bucket}`;

      const triggerLabel = trigger === 'wifi'
        ? 'Wi-Fi'
        : (trigger === 'door' ? 'Porta Shelly' : (trigger === 'camera' ? 'Telecamera Salone' : 'Sistema'));

      let title = `ℹ️ Benvenuto saltato (${reason})`;
      if (outcome === 'announced') {
        title = '🔊 Benvenuto eseguito';
      } else if (outcome === 'queued') {
        title = '⏳ Benvenuto in attesa';
      } else if (outcome === 'error') {
        title = '⚠️ Errore annuncio benvenuto';
      }

      const who = payload.person || (Array.isArray(payload.people) && payload.people.length > 0 ? payload.people.join(', ') : null);
      const msgParts = [`Trigger: ${triggerLabel}`];
      if (who) msgParts.push(`Persona: ${who}`);
      if (payload.greeting) msgParts.push(`"${payload.greeting}"`);
      if (payload.details) msgParts.push(payload.details);
      const message = msgParts.join(' · ');

      const elabParts = [`Trigger: ${triggerLabel}`, `Esito: ${outcome}`, `Motivo: ${reason}`];
      if (who) elabParts.push(`Persona: ${who}`);
      if (payload.previous) elabParts.push(`previous=${payload.previous}`);
      if (payload.status) elabParts.push(`status=${payload.status}`);
      if (payload.eventName) elabParts.push(`evento=${payload.eventName}`);
      if (payload.doorName) elabParts.push(`porta=${payload.doorName}`);
      if (payload.cameraName) elabParts.push(`camera=${payload.cameraName}`);
      if (payload.roomName) elabParts.push(`stanza=${payload.roomName}`);
      if (payload.greeting) elabParts.push(`frase="${payload.greeting}"`);
      if (payload.details) elabParts.push(payload.details);

      this.upsertFeedItem({
        sourceKey,
        sourceType: 'automation',
        level: outcome === 'error' ? 'warning' : 'info',
        attentionTier: 'informative',
        category: 'security',
        title,
        message,
        elaboratedText: elabParts.join(' · '),
        metadata: {
          trigger,
          outcome,
          reason,
          person: payload.person || null,
          people: payload.people || null,
          greeting: payload.greeting || null,
          roomName: payload.roomName || null,
          cameraName: payload.cameraName || null,
          eventName: payload.eventName || null,
          doorName: payload.doorName || null,
          previous: payload.previous || null
        }
      }).catch(() => {});
    });
  }

  async loadFeed() {
    try {
      const saved = await db.get(FEED_KEY);
      if (saved && typeof saved === 'object') {
        if (Array.isArray(saved.items)) this.feed = saved.items.slice(0, this.maxFeed);
        if (Array.isArray(saved.dismissedKeys)) {
          this.dismissedSourceKeys = new Set(saved.dismissedKeys.slice(-300));
        }
        if (saved.autoPruneStats && typeof saved.autoPruneStats === 'object') {
          const lb = saved.autoPruneStats.lastBreakdown && typeof saved.autoPruneStats.lastBreakdown === 'object'
            ? saved.autoPruneStats.lastBreakdown
            : {};
          this.autoPruneStats = {
            lastRunAt: saved.autoPruneStats.lastRunAt || null,
            lastTrigger: saved.autoPruneStats.lastTrigger || null,
            lastRemovedCount: Number(saved.autoPruneStats.lastRemovedCount) || 0,
            lastBreakdown: {
              resolvedMail: Number(lb.resolvedMail) || 0,
              read: Number(lb.read) || 0,
              informative: Number(lb.informative) || 0
            },
            totalRemovedCount: Number(saved.autoPruneStats.totalRemovedCount) || 0,
            nextRunAt: this.autoPruneStats.nextRunAt || null
          };
        }
      }
    } catch (_) {}
    return this.feed;
  }

  async _persistFeed() {
    try {
      await db.set(FEED_KEY, {
        items: this.feed.slice(0, this.maxFeed),
        dismissedKeys: Array.from(this.dismissedSourceKeys).slice(-300),
        autoPruneStats: {
          ...this.autoPruneStats,
          lastBreakdown: { ...(this.autoPruneStats.lastBreakdown || { resolvedMail: 0, read: 0, informative: 0 }) }
        }
      }, false);
    } catch (_) {}
  }

  _evaluatePruneRule(item, nowMs = Date.now(), cfg = this.config.autoPrune || DEFAULT_AUTO_PRUNE) {
    if (!item || typeof item !== 'object') return null;
    const meta = item.metadata && typeof item.metadata === 'object'
      ? item.metadata
      : (item.meta && typeof item.meta === 'object' ? item.meta : {});

    // 1. resolvedMail: pacchi consegnati o bollette pagate
    const isDelivered = (item.sourceType === 'mail_delivery' || Boolean(meta.deliveryId)) && meta.deliveryStatus === 'delivered';
    const isPaidBill = (item.sourceType === 'mail_bill' || Boolean(meta.billId)) && meta.billStatus === 'paid';
    if (isDelivered || isPaidBill) {
      const refTs = meta.receivedAt || meta.paidAt || item.readAt || item.updatedAt || item.createdAt || item.timestamp;
      const refMs = refTs ? Date.parse(refTs) : NaN;
      if (!Number.isFinite(refMs)) return null;
      return (nowMs - refMs >= (cfg.resolvedMailDays ?? DEFAULT_AUTO_PRUNE.resolvedMailDays) * 86400000)
        ? 'resolvedMail'
        : null;
    }

    // 2. Protezione urgent / actionable pendenti
    if (
      cfg.preservePendingActionable !== false &&
      !item.read &&
      (item.attentionTier === 'urgent' || item.attentionTier === 'actionable' || item.level === 'critical')
    ) {
      return null;
    }

    // 3. read: notifiche già lette
    if (item.read === true) {
      const refTs = item.readAt || item.updatedAt || item.createdAt || item.timestamp;
      const refMs = refTs ? Date.parse(refTs) : NaN;
      if (!Number.isFinite(refMs)) return null;
      return (nowMs - refMs >= (cfg.readDays ?? DEFAULT_AUTO_PRUNE.readDays) * 86400000)
        ? 'read'
        : null;
    }

    // 4. informative: notifiche informative / automazioni non lette
    if (
      !item.read &&
      (item.attentionTier === 'informative' || item.sourceType === 'automation' || (!item.attentionTier && item.level === 'info'))
    ) {
      const refTs = item.updatedAt || item.createdAt || item.timestamp;
      const refMs = refTs ? Date.parse(refTs) : NaN;
      if (!Number.isFinite(refMs)) return null;
      return (nowMs - refMs >= (cfg.informativeDays ?? DEFAULT_AUTO_PRUNE.informativeDays) * 86400000)
        ? 'informative'
        : null;
    }

    return null;
  }

  async pruneFeed({ trigger = 'manual', dryRun = false, nowMs = Date.now() } = {}) {
    const cfg = this._normalizeAutoPruneConfig(this.config.autoPrune, DEFAULT_AUTO_PRUNE);
    const breakdown = { resolvedMail: 0, read: 0, informative: 0 };
    const kept = [];
    const removed = [];

    for (const item of this.feed) {
      const reason = this._evaluatePruneRule(item, nowMs, cfg);
      if (reason) {
        breakdown[reason] += 1;
        removed.push({ item, reason });
      } else {
        kept.push(item);
      }
    }

    const removedCount = removed.length;
    const unreadCount = kept.filter((i) => !i.read).length;

    if (dryRun) {
      return {
        dryRun: true,
        removedCount,
        breakdown,
        remainingCount: kept.length,
        unreadCount
      };
    }

    if (removedCount > 0) {
      this.feed = kept;
      for (const { item, reason } of removed) {
        const sk = String(item?.sourceKey || '');
        if (
          sk &&
          (
            reason === 'resolvedMail' ||
            item?.sourceType === 'mail_delivery' ||
            item?.sourceType === 'mail_bill' ||
            sk.startsWith('delivery:') ||
            sk.startsWith('bill:')
          )
        ) {
          this.dismissedSourceKeys.add(sk);
        }
      }
    }

    if (removedCount > 0 || trigger !== 'startup') {
      this.autoPruneStats = {
        ...this.autoPruneStats,
        lastRunAt: new Date(nowMs).toISOString(),
        lastTrigger: trigger,
        lastRemovedCount: removedCount,
        lastBreakdown: { ...breakdown },
        totalRemovedCount: (Number(this.autoPruneStats.totalRemovedCount) || 0) + removedCount
      };
    }

    if (removedCount > 0) {
      await this._persistFeed();
      eventBus.publish('notifications:updated', { unreadCount });
      logger.recordAudit({
        level: 'info',
        source: 'notifier',
        action: 'notifications:auto_prune',
        message: `Auto-Prune (${trigger}): rimosse ${removedCount} notifiche scadute`,
        meta: { trigger, removedCount, breakdown },
        persistDb: true
      });
    } else if (trigger !== 'startup') {
      await this._persistFeed();
    }

    return {
      dryRun: false,
      removedCount,
      breakdown,
      remainingCount: this.feed.length,
      unreadCount,
      stats: {
        ...this.autoPruneStats,
        lastBreakdown: { ...this.autoPruneStats.lastBreakdown }
      }
    };
  }

  _startAutoPruneScheduler() {
    this.stopAutoPruneScheduler();
    const cfg = this._normalizeAutoPruneConfig(this.config.autoPrune, DEFAULT_AUTO_PRUNE);
    this.config.autoPrune = cfg;
    if (!cfg.enabled) {
      this.autoPruneStats.nextRunAt = null;
      return;
    }
    const intervalMs = cfg.intervalMinutes * 60 * 1000;
    this.autoPruneStats.nextRunAt = new Date(Date.now() + intervalMs).toISOString();
    this.pruneTimer = setInterval(() => {
      this.autoPruneStats.nextRunAt = new Date(Date.now() + intervalMs).toISOString();
      this.pruneFeed({ trigger: 'scheduler' }).catch(() => {});
    }, intervalMs);
    this.pruneTimer.unref?.();
  }

  stopAutoPruneScheduler() {
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
    this.autoPruneStats.nextRunAt = null;
  }

  getAutoPruneStatus(nowMs = Date.now()) {
    const cfg = this._normalizeAutoPruneConfig(this.config.autoPrune, DEFAULT_AUTO_PRUNE);
    const eligibleBreakdown = { resolvedMail: 0, read: 0, informative: 0 };
    let eligibleNow = 0;
    let protectedPendingCount = 0;

    for (const item of this.feed) {
      const reason = this._evaluatePruneRule(item, nowMs, cfg);
      if (reason) {
        eligibleBreakdown[reason] += 1;
        eligibleNow += 1;
      } else if (
        cfg.preservePendingActionable !== false &&
        !item?.read &&
        (item?.attentionTier === 'urgent' || item?.attentionTier === 'actionable' || item?.level === 'critical')
      ) {
        protectedPendingCount += 1;
      }
    }

    return {
      config: { ...cfg },
      stats: {
        ...this.autoPruneStats,
        lastBreakdown: { ...(this.autoPruneStats.lastBreakdown || { resolvedMail: 0, read: 0, informative: 0 }) }
      },
      feedCount: this.feed.length,
      maxFeed: this.maxFeed,
      eligibleNow,
      eligibleBreakdown,
      protectedPendingCount,
      gmailSync: {
        trashOnRead: Boolean(this.config.gmailSync?.trashOnRead ?? true),
        accounts: this.deps.gmailHub?.getStatus?.()?.accounts || null
      }
    };
  }

  _enrichIntelligence(entry = {}) {
    const level = entry.level || 'info';
    const sourceType = entry.sourceType || 'system';
    const meta = entry.metadata && typeof entry.metadata === 'object' ? { ...entry.metadata } : {};

    let attentionTier = entry.attentionTier;
    if (!attentionTier) {
      let billSoon = false;
      if (sourceType === 'mail_bill' && meta.dueDate) {
        const dueMs = Date.parse(`${meta.dueDate}T12:00:00Z`);
        if (Number.isFinite(dueMs)) {
          const daysLeft = Math.ceil((dueMs - Date.now()) / 86400000);
          billSoon = daysLeft <= 3;
        }
      }
      if (level === 'critical' || billSoon || (sourceType === 'security' && level === 'warning')) {
        attentionTier = 'urgent';
      } else if (
        level === 'warning' ||
        (sourceType === 'mail_delivery' && (meta.deliveryStatus === 'in_transit' || meta.deliveryStatus === 'out_for_delivery'))
      ) {
        attentionTier = 'actionable';
      } else {
        attentionTier = 'informative';
      }
    }

    let elaboratedText = entry.elaboratedText || '';
    let actionHints = Array.isArray(entry.actionHints) ? [...entry.actionHints] : [];

    if (!elaboratedText) {
      if (sourceType === 'mail_delivery') {
        elaboratedText = `Spedizione da ${meta.store || 'negozio'} tramite ${meta.courier || 'corriere'} per ${meta.recipient || 'Casa'}. Tracking: ${meta.trackingNumber || 'n/d'}. Consegna prevista: ${meta.expectedDate || '--'}.`;
        if (meta.deliveryStatus !== 'delivered' && actionHints.length === 0) {
          actionHints = ['Conferma con "Pacco ricevuto" alla consegna', 'Verifica tracking dal dettaglio email'];
        }
      } else if (sourceType === 'mail_bill') {
        elaboratedText = `Utenza ${meta.provider || 'Fornitore'} (${Number(meta.amountEur || 0).toFixed(2)} €) con scadenza ${meta.dueDate || '--'}.`;
        if (actionHints.length === 0) {
          actionHints = ['Verifica pagamento entro la scadenza'];
        }
      } else if (sourceType === 'climate') {
        elaboratedText = `Ottimizzazione termica su ${meta.room || 'Casa'}: target ${meta.targetTemp ?? '--'}°C (${meta.reason || 'efficienza energetica'}).`;
      } else if (sourceType === 'security') {
        elaboratedText = `${entry.message || 'Evento di sicurezza'} — Verifica i dettagli di accesso o lo stato delle telecamere.`;
        if (actionHints.length === 0) {
          actionHints = ['Controlla IP/utente nei log sicurezza'];
        }
      } else {
        elaboratedText = entry.message || '';
      }
    }

    return {
      ...entry,
      level,
      sourceType,
      category: entry.category || 'system',
      attentionTier,
      elaboratedText,
      actionHints,
      metadata: meta
    };
  }

  async upsertFeedItem(entry = {}) {
    const sourceKey = entry.sourceKey || null;
    if (sourceKey && this.dismissedSourceKeys.has(sourceKey)) {
      return null;
    }

    const now = new Date().toISOString();
    const enriched = this._enrichIntelligence(entry);
    const existingIdx = sourceKey ? this.feed.findIndex((i) => i.sourceKey === sourceKey) : -1;

    let item;
    if (existingIdx >= 0) {
      const prev = this.feed[existingIdx];
      const escalatedToDeliveryToday =
        enriched.metadata?.deliveryStatus === 'out_for_delivery' &&
        prev.metadata?.deliveryStatus !== 'out_for_delivery';
      const escalatedUrgent = enriched.attentionTier === 'urgent' && prev.attentionTier !== 'urgent';

      item = {
        ...prev,
        ...enriched,
        id: prev.id,
        metadata: { ...(prev.metadata || {}), ...(enriched.metadata || {}) },
        read: (escalatedToDeliveryToday || escalatedUrgent) ? false : Boolean(prev.read),
        updatedAt: now
      };
      this.feed.splice(existingIdx, 1);
      this.feed.unshift(item);
    } else {
      item = {
        id: entry.id || `nf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        sourceKey,
        ...enriched,
        read: Boolean(entry.read),
        createdAt: entry.createdAt || now,
        updatedAt: now,
        readAt: entry.read ? now : null
      };
      this.feed.unshift(item);
    }

    if (this.feed.length > this.maxFeed) {
      this.feed.length = this.maxFeed;
    }
    await this._persistFeed();
    const unreadCount = this.feed.filter((i) => !i.read).length;
    eventBus.publish('notifications:updated', { unreadCount });
    return item;
  }

  getFeed({ filter = 'unread', limit = 60 } = {}) {
    const unreadItems = this.feed.filter((i) => !i.read);
    const unreadCount = unreadItems.length;
    const attentionCount = unreadItems.filter((i) => i.attentionTier === 'urgent' || i.attentionTier === 'actionable').length;
    const mailItems = unreadItems.filter((i) => i.sourceType === 'mail_delivery' || i.sourceType === 'mail_bill');
    const mailCount = mailItems.length;
    const automationCount = unreadItems.length - mailCount;
    const archiveCount = this.feed.filter((i) => i.read === true).length;

    let items = this.feed;
    if (filter === 'unread') {
      items = unreadItems;
    } else if (filter === 'mail') {
      items = mailItems;
    } else if (filter === 'automation') {
      items = unreadItems.filter((i) => i.sourceType !== 'mail_delivery' && i.sourceType !== 'mail_bill');
    } else if (filter === 'attention') {
      items = unreadItems.filter((i) => i.attentionTier === 'urgent' || i.attentionTier === 'actionable');
    } else if (filter === 'archive') {
      items = this.feed.filter((i) => i.read === true);
    }

    return {
      unreadCount,
      attentionCount,
      mailCount,
      automationCount,
      archiveCount,
      totalCount: this.feed.length,
      counts: {
        unread: unreadCount,
        attention: attentionCount,
        mail: mailCount,
        automation: automationCount,
        archive: archiveCount,
        total: this.feed.length
      },
      unreadPreview: unreadItems.slice(0, 5),
      items: items.slice(0, Math.max(1, Number(limit) || 60)),
      autoPrune: this.getAutoPruneStatus()
    };
  }

  _extractGmailTargets(item) {
    const meta = item?.metadata || {};
    const account = meta.gmailAccount || meta.account || 'alex';
    const rawIds = [];
    if (Array.isArray(meta.gmailMessageIds)) {
      rawIds.push(...meta.gmailMessageIds);
    }
    if (meta.gmailMessageId) {
      rawIds.push(meta.gmailMessageId);
    }
    const deliveryId = String(meta.deliveryId || '');
    if (deliveryId.startsWith('msg:')) {
      rawIds.push(deliveryId.slice(4));
    }
    const sourceKey = String(item?.sourceKey || '');
    if (sourceKey.startsWith('delivery:msg:')) {
      rawIds.push(sourceKey.slice('delivery:msg:'.length));
    } else if (sourceKey.startsWith('msg:')) {
      rawIds.push(sourceKey.slice(4));
    }
    const messageIds = Array.from(
      new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean))
    );
    return { account, messageIds };
  }

  _attachGmailTrashResult(target, result) {
    this._lastGmailTrash = result || null;
    if (target && typeof target === 'object') {
      Object.defineProperty(target, '_gmailTrashResult', {
        value: result,
        enumerable: false,
        configurable: true,
        writable: true
      });
    }
  }

  async _maybeTrashGmailForItem(item, { trigger = 'read' } = {}) {
    if (!this.config.gmailSync?.trashOnRead) {
      return { skipped: true, reason: 'disabled', trashedCount: 0, needsReauth: false };
    }
    if (!item || item.metadata?.gmailTrashed) {
      return { skipped: true, reason: 'already_trashed', trashedCount: 0, needsReauth: false };
    }
    const { account, messageIds } = this._extractGmailTargets(item);
    if (messageIds.length === 0) {
      return { skipped: true, reason: 'no_gmail_message', trashedCount: 0, needsReauth: false };
    }
    if (!this.deps.gmailHub || typeof this.deps.gmailHub.trashMessages !== 'function') {
      return { skipped: true, reason: 'no_gmail_hub', trashedCount: 0, needsReauth: false };
    }
    try {
      const res = await this.deps.gmailHub.trashMessages(account, messageIds);
      const trashedCount = Array.isArray(res?.trashed) ? res.trashed.length : 0;
      const alreadyGoneCount = Array.isArray(res?.alreadyGone) ? res.alreadyGone.length : 0;
      const failedCount = Array.isArray(res?.failed) ? res.failed.length : 0;
      const needsReauth = Boolean(res?.needsReauth);
      if ((trashedCount > 0 || alreadyGoneCount > 0) && failedCount === 0) {
        item.metadata = {
          ...(item.metadata || {}),
          gmailTrashed: true,
          gmailTrashedAt: new Date().toISOString()
        };
      }
      return {
        skipped: false,
        trigger,
        account,
        trashedCount,
        alreadyGoneCount,
        failedCount,
        needsReauth,
        reason: res?.reason || null
      };
    } catch (err) {
      logger.warn('Errore spostamento email nel cestino Gmail', { trigger, error: err?.message }, 'notifier');
      return {
        skipped: false,
        trigger,
        account,
        trashedCount: 0,
        alreadyGoneCount: 0,
        failedCount: messageIds.length,
        needsReauth: false,
        reason: 'error'
      };
    }
  }

  async markAsRead(id) {
    const item = this.feed.find((i) => i.id === id);
    if (!item) return null;
    item.read = true;
    item.readAt = new Date().toISOString();
    item.updatedAt = item.readAt;
    const gmailTrash = await this._maybeTrashGmailForItem(item, { trigger: 'read' });
    this._attachGmailTrashResult(item, gmailTrash);
    await this._persistFeed();
    const unreadCount = this.feed.filter((i) => !i.read).length;
    eventBus.publish('notifications:updated', { unreadCount });
    return item;
  }

  async markAllAsRead() {
    const now = new Date().toISOString();
    let trashedCount = 0;
    let needsReauth = false;
    let attempted = 0;
    for (const item of this.feed) {
      if (!item.read) {
        item.read = true;
        item.readAt = now;
        item.updatedAt = now;
        const targets = this._extractGmailTargets(item);
        if (targets.messageIds.length > 0) {
          const res = await this._maybeTrashGmailForItem(item, { trigger: 'read_all' });
          if (!res.skipped) {
            attempted += 1;
            trashedCount += Number(res.trashedCount) || 0;
            if (res.needsReauth) needsReauth = true;
          }
        }
      }
    }
    this._lastGmailTrash = {
      skipped: attempted === 0,
      trashedCount,
      needsReauth
    };
    await this._persistFeed();
    eventBus.publish('notifications:updated', { unreadCount: 0 });
    return 0;
  }

  async deleteNotification(id) {
    const idx = this.feed.findIndex((i) => i.id === id);
    if (idx < 0) return false;
    const [removed] = this.feed.splice(idx, 1);
    if (removed && removed.sourceKey) {
      this.dismissedSourceKeys.add(removed.sourceKey);
    }
    const gmailTrash = await this._maybeTrashGmailForItem(removed, { trigger: 'delete' }).catch(() => ({
      skipped: true,
      trashedCount: 0,
      needsReauth: false
    }));
    this._lastGmailTrash = gmailTrash;
    await this._persistFeed();
    const unreadCount = this.feed.filter((i) => !i.read).length;
    eventBus.publish('notifications:updated', { unreadCount });
    return true;
  }

  async markPackageReceived(idOrDeliveryId) {
    const item = this.feed.find(
      (i) => i.id === idOrDeliveryId || i.metadata?.deliveryId === idOrDeliveryId
    );
    const deliveryId = item?.metadata?.deliveryId || (String(idOrDeliveryId).startsWith('trk:') || String(idOrDeliveryId).startsWith('msg:') ? idOrDeliveryId : null);

    if (deliveryId && this.deps.deliveryBillingParser && typeof this.deps.deliveryBillingParser.markDeliveryReceived === 'function') {
      await this.deps.deliveryBillingParser.markDeliveryReceived(deliveryId).catch(() => {});
    }

    if (item) {
      const now = new Date().toISOString();
      item.metadata = { ...(item.metadata || {}), deliveryStatus: 'delivered', receivedAt: now };
      item.attentionTier = 'informative';
      item.level = 'info';
      item.read = true;
      item.readAt = now;
      item.updatedAt = now;
      const gmailTrash = await this._maybeTrashGmailForItem(item, { trigger: 'package_received' });
      this._attachGmailTrashResult(item, gmailTrash);
      await this._persistFeed();
    } else {
      this._lastGmailTrash = { skipped: true, trashedCount: 0, needsReauth: false };
    }

    const unreadCount = this.feed.filter((i) => !i.read).length;
    eventBus.publish('notifications:updated', { unreadCount });
    return item || null;
  }

  async markBillPaid(idOrBillId) {
    const item = this.feed.find(
      (i) => i.id === idOrBillId || i.metadata?.billId === idOrBillId || i.sourceKey === `bill:${idOrBillId}`
    );
    const billId = item?.metadata?.billId || (String(idOrBillId || '').startsWith('bill:') ? String(idOrBillId).slice(5) : idOrBillId);

    if (billId && this.deps.deliveryBillingParser && typeof this.deps.deliveryBillingParser.updateBillStatus === 'function') {
      await this.deps.deliveryBillingParser.updateBillStatus(billId, 'paid').catch(() => {});
    }

    const now = new Date().toISOString();
    let updated = false;
    let trashedCount = 0;
    let needsReauth = false;
    let attempted = 0;
    for (const nf of this.feed) {
      if (nf.id === idOrBillId || (billId && (nf.metadata?.billId === billId || nf.sourceKey === `bill:${billId}`))) {
        nf.metadata = { ...(nf.metadata || {}), billStatus: 'paid', paidAt: now };
        nf.attentionTier = 'informative';
        nf.level = 'info';
        nf.read = true;
        nf.readAt = now;
        nf.updatedAt = now;
        const res = await this._maybeTrashGmailForItem(nf, { trigger: 'bill_paid' });
        if (!res.skipped) {
          attempted += 1;
          trashedCount += Number(res.trashedCount) || 0;
          if (res.needsReauth) needsReauth = true;
        }
        updated = true;
      }
    }

    const summary = {
      skipped: attempted === 0,
      trashedCount,
      needsReauth
    };
    this._attachGmailTrashResult(item, summary);

    if (updated) {
      await this._persistFeed();
    }

    const unreadCount = this.feed.filter((i) => !i.read).length;
    eventBus.publish('notifications:updated', { unreadCount });
    return item || null;
  }

  async clearReadArchive() {
    const remainingUnread = [];
    let clearedCount = 0;

    for (const item of this.feed) {
      if (item.read === true) {
        clearedCount += 1;
        if (item.sourceKey) {
          this.dismissedSourceKeys.add(item.sourceKey);
        }
      } else {
        remainingUnread.push(item);
      }
    }

    this.feed = remainingUnread;
    if (clearedCount > 0) {
      await this._persistFeed();
    }

    const unreadCount = this.feed.filter((i) => !i.read).length;
    eventBus.publish('notifications:updated', { unreadCount });
    return { clearedCount, unreadCount };
  }

  getConfig() {
    return this.config;
  }

  getHistory(limit = 30) {
    return this.history.slice(0, limit);
  }
}

module.exports = new Notifier();
module.exports.Notifier = Notifier;
module.exports.DEFAULT_AUTO_PRUNE = DEFAULT_AUTO_PRUNE;
