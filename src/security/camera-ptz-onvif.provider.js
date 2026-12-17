const fs = require('fs');
const path = require('path');
const net = require('net');
const db = require('../db');
const go2rtc = require('../go2rtc-manager');
const eventLogger = require('../event-logger');
const logger = require('../logger');
let eventBus = null;
try { eventBus = require('../event-bus'); } catch (_) {}

let Cam;
try { Cam = require('onvif').Cam; } catch (_) {}

let TapoCamera;
try { TapoCamera = require('tapo-camera-client').TapoCamera; } catch (_) {}

module.exports = {
  getRTSPUrl(cameraId) {
    const cam = this.resolveCamera(cameraId);
    if (!cam) return null;

    const user = cam.user || process.env.TAPO_USER;
    const pass = cam.password || process.env.TAPO_PASSWORD;
    const ip = cam.ip || (cam.name === 'Salone' ? '192.168.1.74' : (cam.name.toLowerCase().includes('letto') ? '192.168.1.161' : null));

    if (!ip || !user || !pass) return null;

    if (cam.rtspPath) {
      const port = cam.rtspPort || 8554;
      return `rtsp://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${ip}:${port}${cam.rtspPath}`;
    }

    const stream = cam.streamQuality || 'stream2';
    return `rtsp://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${ip}:554/${stream}`;
  },

  updateCameraNetwork(cameraId, { ip, user, password, cloudPassword, streamQuality }) {
    const cam = this.resolveCamera(cameraId);
    if (!cam) throw new Error(`Telecamera ${cameraId} non trovata.`);

    if (ip !== undefined && ip !== '') cam.ip = String(ip).trim();
    if (user !== undefined && user !== '') cam.user = String(user).trim();
    if (password !== undefined && password !== '') cam.password = String(password).trim();
    if (cloudPassword !== undefined && cloudPassword !== '') cam.cloudPassword = String(cloudPassword).trim();
    if (streamQuality) cam.streamQuality = streamQuality;

    // Reset cached connections
    this._onvifCams = {};
    this._tapoCams = {};

    this.saveConfig();
    go2rtc.reload(this.cameras);

    eventLogger.log('security', `Configurazione RTSP/Tapo aggiornata per "${cam.name}" (IP: ${cam.ip})`, {
      device: cam.name,
      source: 'Telecamere'
    });

    return {
      success: true,
      cameraId: cam.id,
      name: cam.name,
      ip: cam.ip,
      user: cam.user || '',
      streamQuality: cam.streamQuality || 'stream2',
      isConfigured: Boolean(cam.ip && (cam.user || process.env.TAPO_USER) && (cam.password || process.env.TAPO_PASSWORD))
    };
  },

  async getTapoClient(cam) {
    if (!TapoCamera || !cam.ip) return null;
    const cloudPass = cam.cloudPassword || process.env.TAPO_CLOUD_PASSWORD || cam.password || process.env.TAPO_PASSWORD;
    if (!cloudPass) return null;

    const key = `${cam.ip}:${cloudPass}`;
    if (this._tapoCams[key]) return this._tapoCams[key];

    // Tapo local HTTPS API uses username 'admin' and the TP-Link Cloud password (or local password on older fw)
    for (const candidateUser of ['admin', cam.user || 'admin']) {
      try {
        const client = new TapoCamera({
          host: cam.ip,
          user: candidateUser,
          password: String(cloudPass),
          reuseSession: true
        });
        client.isSecureConnectionCached = null;
        await client.init();
        this._tapoCams[key] = client;
        console.log(`🔒 [Tapo Native API] Connesso a ${cam.name} (${cam.ip}) come '${candidateUser}'`);
        return client;
      } catch (_) {}
    }
    return null;
  },

  getOnvifCam(cam) {
    if (!Cam || !cam.ip || !cam.user || !cam.password) return Promise.resolve(null);
    const key = `${cam.ip}:${cam.user}`;
    if (this._onvifCams && this._onvifCams[key]) {
      return Promise.resolve(this._onvifCams[key]);
    }
    return new Promise((resolve) => {
      const c = new Cam({
        hostname: cam.ip,
        username: cam.user,
        password: cam.password,
        port: cam.onvifPort || 2020,
        timeout: 4000
      }, (err) => {
        if (err) {
          console.warn(`⚠️ [ONVIF] Impossibile connettersi a ${cam.name} (${cam.ip}):`, err.message);
          resolve(null);
        } else {
          // Risolvi capabilities per popolare gli endpoint corretti (es. /onvif/ptz_services per GHB vs /onvif/ptz_service per Tapo)
          c.getCapabilities((errCaps) => {
            if (errCaps) console.warn(`⚠️ [ONVIF Caps] ${cam.name}:`, errCaps.message);
            console.log(`🎮 [ONVIF] Connesso con successo a ${cam.name} (${cam.ip}) - PTZ: ${c.uri?.ptz?.path || 'N/A'}`);
            if (!this._onvifCams) this._onvifCams = {};
            this._onvifCams[key] = c;
            resolve(c);
          });
        }
      });
    });
  },

  async checkCameraReachable(cam, timeoutMs = 1200) {
    if (!cam || !cam.ip) return false;
    const net = require('net');
    const ports = cam.rtspPort ? [cam.rtspPort, 8000, 554] : [554, 2020];

    return new Promise((resolve) => {
      let resolved = false;
      let pending = ports.length;

      ports.forEach((port) => {
        const sock = new net.Socket();
        sock.setTimeout(timeoutMs);
        sock.on('connect', () => {
          if (!resolved) {
            resolved = true;
            resolve(true);
          }
          sock.destroy();
        });
        const onFail = () => {
          sock.destroy();
          pending--;
          if (pending === 0 && !resolved) {
            resolved = true;
            resolve(false);
          }
        };
        sock.on('timeout', onFail);
        sock.on('error', onFail);
        sock.connect(port, cam.ip);
      });
    });
  },

  supportsOnvifEvents(cam) {
    if (!cam || cam._onvifEventsUnsupported === true || cam.supportsOnvifEvents === false) return false;
    if (Number(cam.onvifPort) === 8000) return false;
    if (/\bghb\b|baby6t/i.test(String(cam.model || ''))) return false;
    return true;
  },

  async refreshCamerasReachability() {
    for (const cam of Object.values(this.cameras)) {
      cam.online = await this.checkCameraReachable(cam);
      if (cam.online && this._eventPollingStarted && this.supportsOnvifEvents(cam) && cam.ip && cam.user && cam.password) {
        if (this._onvifAttachInFlight?.[cam.id] || this._onvifEventRecoveryInFlight?.[cam.id]) {
          continue;
        }
        const key = `${cam.ip}:${cam.user}`;
        const onvifCam = this._onvifCams && this._onvifCams[key];
        const termTime = onvifCam?.events?.terminationTime ? new Date(onvifCam.events.terminationTime).getTime() : null;
        const isExpired = termTime !== null && Number.isFinite(termTime) && (Date.now() - termTime > 90000);
        const transientStalled = Boolean(onvifCam?._transientEventsError)
          && (Date.now() - (onvifCam?._lastEventsErrorAt || 0) > 90000)
          && (termTime === null || Date.now() > termTime);
        const needsRecovery = !onvifCam
          || !onvifCam._homeOsEventsAttached
          || Boolean(onvifCam._eventsErrorPending)
          || isExpired
          || transientStalled;
        if (needsRecovery) {
          this.recoverOnvifEventWatcher(cam).catch(() => {});
        }
      }
    }
  },

  async recoverOnvifEventWatcher(cam) {
    if (!cam || !this.supportsOnvifEvents(cam) || !cam.ip || !cam.user || !cam.password) return false;
    this._onvifEventRecoveryInFlight = this._onvifEventRecoveryInFlight || {};
    if (this._onvifEventRecoveryInFlight[cam.id]) return false;
    this._onvifEventRecoveryInFlight[cam.id] = true;
    try {
      const key = `${cam.ip}:${cam.user}`;
      const existing = this._onvifCams && this._onvifCams[key];
      if (existing) {
        try { existing.removeAllListeners?.('event'); } catch (_) {}
        try { existing.removeAllListeners?.('eventsError'); } catch (_) {}
        delete this._onvifCams[key];
      }
      await this.attachCameraEventWatcher(cam);
      return true;
    } finally {
      this._onvifEventRecoveryInFlight[cam.id] = false;
    }
  },

  /**
   * Avvia listener ONVIF PullPoint in tempo reale per i sensori integrati nelle telecamere Tapo
   * (CellMotionDetector, PeopleDetector, TamperDetector, TPSmartEvent)
   */
  async startOnvifEventListeners() {
    if (this._eventPollingStarted) return;
    this._eventPollingStarted = true;

    for (const cam of Object.values(this.cameras)) {
      if (this.supportsOnvifEvents(cam)) {
        this.attachCameraEventWatcher(cam);
      }
    }

    // Controllo immediato e periodico dello stato di raggiungibilità reale delle telecamere
    this.refreshCamerasReachability().catch(() => {});
    setInterval(() => this.refreshCamerasReachability().catch(() => {}), 30000);
  },

  async attachCameraEventWatcher(cam) {
    if (!this.supportsOnvifEvents(cam)) return;
    this._onvifAttachInFlight = this._onvifAttachInFlight || {};
    if (this._onvifAttachInFlight[cam?.id]) return;
    if (cam?.id) this._onvifAttachInFlight[cam.id] = true;
    try {
      const onvifCam = await this.getOnvifCam(cam);
      if (!onvifCam) return;
      if (onvifCam._homeOsEventsAttached) return;
      onvifCam._homeOsEventsAttached = true;
      onvifCam._eventsErrorPending = false;
      onvifCam._transientEventsError = false;

      onvifCam.on('eventsError', (err) => {
        const msg = String(err?.message || err || '');
        if (/reading 'getTime'|terminationTime/i.test(msg)) {
          cam._onvifEventsUnsupported = true;
          try { onvifCam.removeAllListeners?.('event'); } catch (_) {}
          try { onvifCam.removeAllListeners?.('eventsError'); } catch (_) {}
          console.info(`ℹ️ [ONVIF Events] Listener disattivato per ${cam.name} (PullPoint senza terminationTime).`);
          return;
        }
        onvifCam._lastEventsErrorAt = Date.now();
        if (/socket hang up|ECONNRESET/i.test(msg)) {
          // Tapo chiude fisiologicamente la long-poll PullMessages ogni ~60s: node-onvif auto-rinnova; interveniamo solo se scade davvero
          onvifCam._transientEventsError = true;
          return;
        }
        onvifCam._eventsErrorPending = true;
        this._lastOnvifErrLogAt = this._lastOnvifErrLogAt || {};
        const now = Date.now();
        if (now - (this._lastOnvifErrLogAt[cam.id] || 0) > 60000) {
          this._lastOnvifErrLogAt[cam.id] = now;
          console.warn(`⚠️ [ONVIF Events] Errore listener per ${cam.name} (verrà ripristinato):`, msg);
        }
      });

      onvifCam.on('event', async (camMessage) => {
        onvifCam._eventsErrorPending = false;
        onvifCam._transientEventsError = false;
        try {
          const topic = camMessage?.topic?._ || '';
          const simpleItems = camMessage?.message?.message?.data?.simpleItem;
          const itemArr = Array.isArray(simpleItems) ? simpleItems : simpleItems ? [simpleItems] : [];

          for (const item of itemArr) {
            const name = item?.$?.Name || '';
            const val = item?.$?.Value === true || item?.$?.Value === 'true';
            if ((name === 'IsMotion' || name === 'IsPeople' || name === 'IsTPSmartEvent') && val) {
              const now = Date.now();
              this._lastCameraBusEmit = this._lastCameraBusEmit || {};
              const busKey = `${cam.id}:${name}`;
              if (now - (this._lastCameraBusEmit[busKey] || 0) > 3000) {
                this._lastCameraBusEmit[busKey] = now;
                if (eventBus && typeof eventBus.publish === 'function') {
                  eventBus.publish('security:camera_motion', {
                    cameraId: cam.id,
                    cameraName: cam.name,
                    room: cam.room,
                    eventName: name,
                    isPeople: name === 'IsPeople',
                    privacyMode: Boolean(cam.privacyMode),
                    timestamp: new Date(now).toISOString()
                  });
                }
              }

              const lastTs = cam.lastMotion ? new Date(cam.lastMotion).getTime() : 0;
              // Cooldown di 30 secondi per evitare flood di notifiche
              if (now - lastTs > 30000) {
                cam.lastMotion = new Date().toISOString();
                cam.lastEventType = name === 'IsPeople' ? 'Persona Rilevata (AI)' : 'Movimento Ottico';
                this.saveConfig();

                const label = name === 'IsPeople' ? '🧍 RILEVATA PERSONA (AI ONVIF)' : '🏃 RILEVATO MOVIMENTO';
                eventLogger.log('security', `${label} su telecamera "${cam.name}" (${cam.room})`, {
                  device: cam.name,
                  room: cam.room,
                  source: 'Sensore ONVIF Tapo'
                });

                // Scatto snapshot automatico e Gemini Vision SOLO se Fuori Casa, senza Ospite Fidato e senza Privacy Mode
                const shouldAnalyzeAway = this._isCasaAway() && !this.isTrustedGuestActive() && !cam.privacyMode;
                if (shouldAnalyzeAway) {
                  this.captureSnapshot(cam.id, 'Sensore Movimento ONVIF').catch(() => {});
                }

                // Rolling Memory Buffer + Analisi Temporale Ibrida (#34/#92)
                if (!cam.privacyMode) {
                  this.captureRollingFrame(cam.id).catch(() => {});
                  if (shouldAnalyzeAway && (name === 'IsPeople' || name === 'IsTPSmartEvent' || this.mode === 'away')) {
                    try {
                      const geminiVision = require('../gemini-vision');
                      geminiVision.analyzeTemporalSequence(cam.id, '', this, {
                        triggerSource: `onvif:${name}`,
                        frameCount: 3,
                        intervalMs: 1200
                      }).catch(() => {});
                    } catch (_) {}
                  }
                }
              }
            }
          }
        } catch (_) {}
      });

      console.log(`📡 [ONVIF Events] Sensore movimento/persone attivo in ascolto per: ${cam.name}`);
    } catch (e) {
      console.warn(`⚠️ [ONVIF Events] Impossibile avviare listener per ${cam.name}:`, e.message);
    } finally {
      if (cam?.id && this._onvifAttachInFlight) {
        this._onvifAttachInFlight[cam.id] = false;
      }
    }
  },

  setSecurityMode(targetMode, mcpClient = null) {
    if (!['home', 'away'].includes(targetMode)) {
      throw new Error(`Modalità non valida: ${targetMode}. Usa 'home' o 'away'.`);
    }

    this.mode = targetMode;
    const isPrivacy = targetMode === 'home';

    for (const cam of Object.values(this.cameras)) {
      cam.privacyMode = isPrivacy;
      cam.motionDetection = !isPrivacy;
      this.toggleCameraPrivacy(cam.id, isPrivacy).catch(() => {});
    }

    this.saveConfig();

    if (targetMode === 'away') {
      try {
        const spatialEngine = require('../spatial-engine');
        if (spatialEngine && typeof spatialEngine.shutdownEntertainmentArea === 'function') {
          spatialEngine.shutdownEntertainmentArea('fuori_casa').catch(() => {});
        }
      } catch (_) {}
    }

    const desc = targetMode === 'home'
      ? '🏠 Modalità "A Casa" inserita: telecamere in Privacy Mode (obiettivi ruotati/oscurati).'
      : '🚨 Modalità "Fuori Casa / Notte" inserita: telecamere armate e rilevamento movimento ONVIF attivo.';

    eventLogger.log('security', desc, {
      source: 'Sicurezza',
      mode: targetMode
    });

    return {
      success: true,
      mode: targetMode,
      message: desc,
      status: this.getStatus()
    };
  },

  async toggleCameraPrivacy(cameraId, forceState = null) {
    const cam = this.resolveCamera(cameraId);
    if (!cam) throw new Error(`Telecamera ${cameraId} non trovata.`);

    cam.privacyMode = forceState !== null ? Boolean(forceState) : !cam.privacyMode;
    cam.motionDetection = !cam.privacyMode;

    let hwMode = 'ONVIF Physical Hide';
    // 1. Prova prima con il client nativo Tapo (setLensMaskConfig) se configurato con Cloud Password
    const tapoClient = await this.getTapoClient(cam);
    if (tapoClient) {
      try {
        await tapoClient.setPrivacyMode(cam.privacyMode);
        hwMode = 'Tapo LensMask Hardware';
      } catch (_) {}
    }

    // 2. Esegui anche rotazione fisica di privacy tramite motore ONVIF:
    // quando Privacy = ON, ruota fisicamente la lente sul retro/basso (inquadratura coperta),
    // quando Privacy = OFF, riporta la telecamera sul preset principale (Centra stanza / Divano)
    if (cam.ip && cam.user && cam.password) {
      try {
        const onvifCam = await this.getOnvifCam(cam);
        if (onvifCam) {
          const isDeg = this.isDegreeSpace(cam);
          if (cam.privacyMode) {
            const hideX = isDeg ? 170 : 1.0;
            const hideY = isDeg ? -32 : -1.0;
            await new Promise(r => onvifCam.absoluteMove({ x: hideX, y: hideY }, () => r()));
          } else {
            const homePreset = (cam.presets && cam.presets[0]) || { x: 0, y: 0 };
            await new Promise(r => onvifCam.absoluteMove({ x: homePreset.x || 0, y: homePreset.y || 0 }, () => r()));
          }
        }
      } catch (_) {}
    }

    this.saveConfig();

    const actionText = cam.privacyMode ? 'attivata (Obiettivo nascosto)' : 'disattivata (Obiettivo operativo)';
    const logMsg = `Privacy Mode ${actionText} su "${cam.name}" [${hwMode}]`;

    eventLogger.log('security', logMsg, {
      device: cam.name,
      source: 'Telecamere'
    });

    return {
      success: true,
      cameraId: cam.id,
      name: cam.name,
      privacyMode: cam.privacyMode,
      hwMode,
      message: logMsg
    };
  },

  /**
   * Regola i parametri ottici del sensore CMOS della telecamera tramite protocollo ONVIF Imaging
   */
  async updateCameraImaging(cameraId, { brightness, contrast, colorSaturation, sharpness, preset }) {
    const cam = this.resolveCamera(cameraId);
    if (!cam) throw new Error(`Telecamera ${cameraId} non trovata.`);

    if (!cam.imaging) {
      cam.imaging = { brightness: 50, contrast: 50, colorSaturation: 50, sharpness: 50 };
    }

    if (preset === 'standard') {
      cam.imaging = { brightness: 50, contrast: 50, colorSaturation: 50, sharpness: 50 };
      cam.nightVision = 'auto';
    } else if (preset === 'night_boost') {
      cam.imaging = { brightness: 78, contrast: 65, colorSaturation: 0, sharpness: 75 };
      cam.nightVision = 'night';
    } else if (preset === 'vivid_hd') {
      cam.imaging = { brightness: 54, contrast: 62, colorSaturation: 72, sharpness: 70 };
      cam.nightVision = 'day';
    } else {
      if (brightness !== undefined) cam.imaging.brightness = Math.max(0, Math.min(100, Number(brightness)));
      if (contrast !== undefined) cam.imaging.contrast = Math.max(0, Math.min(100, Number(contrast)));
      if (colorSaturation !== undefined) cam.imaging.colorSaturation = Math.max(0, Math.min(100, Number(colorSaturation)));
      if (sharpness !== undefined) cam.imaging.sharpness = Math.max(0, Math.min(100, Number(sharpness)));
    }

    if (cam.ip && cam.user && cam.password) {
      const onvifCam = await this.getOnvifCam(cam);
      if (onvifCam) {
        await new Promise((resolve) => {
          onvifCam.setImagingSettings({
            brightness: cam.imaging.brightness,
            contrast: cam.imaging.contrast,
            colorSaturation: cam.imaging.colorSaturation,
            sharpness: cam.imaging.sharpness
          }, (err) => {
            if (err) console.warn(`[ONVIF Imaging] ${cam.name}:`, err.message);
            resolve();
          });
        });
      }
    }

    this.saveConfig();

    const msg = `Ottica CMOS aggiornata su "${cam.name}" (Lum: ${cam.imaging.brightness}%, Contr: ${cam.imaging.contrast}%, Sat: ${cam.imaging.colorSaturation}%)`;
    eventLogger.log('security', msg, { device: cam.name, source: 'ONVIF Imaging' });

    return {
      success: true,
      cameraId: cam.id,
      imaging: cam.imaging,
      nightVision: cam.nightVision,
      message: msg
    };
  },

  /**
   * Cattura un'istantanea JPEG ad alta definizione dal flusso RTSP tramite go2rtc
   */
  async captureSnapshot(cameraId, reason = 'Scatto Manuale') {
    const cam = this.resolveCamera(cameraId);
    if (!cam) throw new Error(`Telecamera ${cameraId} non trovata.`);

    const buffer = await go2rtc.captureSnapshotBuffer(cam.id, cam.name);
    const prefix = cam.name.toLowerCase().includes('salone') ? 'salone' : 'letto';
    const tag = reason.toLowerCase().includes('ronda') ? 'patrol' : reason.toLowerCase().includes('movimento') ? 'motion' : 'manual';
    const ts = Date.now();
    const filename = `${prefix}_${tag}_${ts}.jpg`;
    const filePath = path.join(this.snapshotsDir, filename);

    fs.writeFileSync(filePath, buffer);

    const snapEntry = {
      id: `${prefix}_${ts}`,
      filename,
      url: `/snapshots/${filename}`,
      cameraId: cam.id,
      cameraName: cam.name,
      room: cam.room,
      ptz: { ...cam.ptz },
      reason,
      timestamp: new Date(ts).toISOString()
    };

    this.snapshots.unshift(snapEntry);
    if (this.snapshots.length > 24) {
      const removed = this.snapshots.pop();
      if (removed && removed.filename) {
        try { fs.unlinkSync(path.join(this.snapshotsDir, removed.filename)); } catch (_) {}
      }
    }

    eventLogger.log('security', `📸 Snapshot HD catturato da "${cam.name}" (${reason})`, {
      device: cam.name,
      room: cam.room,
      source: 'Fotocamera RTSP'
    });

    return {
      success: true,
      snapshot: snapEntry,
      snapshots: this.snapshots.slice(0, 12),
      message: `Foto HD salvata da "${cam.name}"!`
    };
  },

  /**
   * Avvia o ferma la Ronda Automatica (Auto-Patrol) tra i preset salvati della telecamera
   */
  async toggleAutoPatrol(cameraId, forceState = null) {
    const cam = this.resolveCamera(cameraId);
    if (!cam) throw new Error(`Telecamera ${cameraId} non trovata.`);

    const target = forceState !== null ? Boolean(forceState) : !cam.patrolActive;
    cam.patrolActive = target;

    if (this._patrolIntervals[cam.id]) {
      clearInterval(this._patrolIntervals[cam.id]);
      delete this._patrolIntervals[cam.id];
    }

    if (target) {
      let stepIndex = 0;
      const runPatrolStep = async () => {
        if (!cam.patrolActive || cam.privacyMode) return;
        const presets = cam.presets || [];
        if (presets.length === 0) return;
        const p = presets[stepIndex % presets.length];
        stepIndex++;
        try {
          await this.applyPreset(cam.id, p.id);
          // Attendi 3.5 secondi che il motore arrivi a destinazione e scatta uno snapshot
          setTimeout(() => {
            if (cam.patrolActive) {
              this.captureSnapshot(cam.id, `Ronda: ${p.name}`).catch(() => {});
            }
          }, 3500);
        } catch (_) {}
      };

      // Esegui subito il primo passo e poi ogni 20 secondi
      runPatrolStep();
      this._patrolIntervals[cam.id] = setInterval(runPatrolStep, 20000);
    }

    const msg = target
      ? `🚓 Ronda Automatica (Auto-Patrol) AVVIATA su "${cam.name}" (scansione preset + foto ogni 20s)`
      : `⏹️ Ronda Automatica FERMATA su "${cam.name}"`;

    eventLogger.log('security', msg, { device: cam.name, source: 'Auto-Patrol' });

    return {
      success: true,
      cameraId: cam.id,
      patrolActive: cam.patrolActive,
      message: msg
    };
  },

  isDegreeSpace(cam) {
    return Boolean(cam.model && cam.model.includes('v1')) || (cam.name && cam.name.toLowerCase().includes('salone'));
  },

  async ptzMove(cameraId, direction) {
    const cam = this.resolveCamera(cameraId);
    if (!cam) throw new Error(`Telecamera ${cameraId} non trovata.`);

    const isDeg = this.isDegreeSpace(cam);
    const isMeari = Boolean(cam.model && (cam.model.includes('GHB') || cam.model.includes('BABY') || cam.model.includes('Meari'))) || String(cam.id).includes('ghb');
    const panStep = isDeg ? 20 : 0.08;
    const tiltStep = isDeg ? 12 : 0.08;

    let desc = '';
    let moveVector = null;

    switch (direction.toLowerCase()) {
      case 'up':
        desc = `Inclinata verso l'alto`;
        moveVector = { x: 0, y: isMeari ? 0.6 : tiltStep };
        break;
      case 'down':
        desc = `Inclinata verso il basso`;
        moveVector = { x: 0, y: isMeari ? -0.6 : -tiltStep };
        break;
      case 'left':
        desc = `Ruotata a sinistra`;
        moveVector = { x: isMeari ? -0.6 : (isDeg ? -panStep : panStep), y: 0 };
        break;
      case 'right':
        desc = `Ruotata a destra`;
        moveVector = { x: isMeari ? 0.6 : (isDeg ? panStep : -panStep), y: 0 };
        break;
      case 'center':
      case 'home':
        desc = `Ricentrata in posizione iniziale (Home)`;
        moveVector = { center: true };
        break;
      default:
        throw new Error(`Direzione PTZ sconosciuta: ${direction}`);
    }

    if (moveVector && cam.ip && cam.user && cam.password) {
      try {
        const onvifCam = await this.getOnvifCam(cam);
        if (onvifCam) {
          if (moveVector.center) {
            await new Promise((resolve) => {
              if (isMeari && typeof onvifCam.gotoHomePosition === 'function') {
                onvifCam.gotoHomePosition({}, (err) => {
                  if (err) console.warn('[ONVIF gotoHomePosition]', err.message);
                  resolve();
                });
              } else {
                onvifCam.absoluteMove({ x: 0, y: 0 }, (err) => {
                  if (err) console.warn('[ONVIF absoluteMove]', err.message);
                  resolve();
                });
              }
            });
            cam.ptz = { pan: 0, tilt: 0 };
          } else if (isMeari) {
            // Su telecamere GHB / Meari si utilizza continuousMove a impulso (350ms) per rotazione fluida dello stepper motor
            await new Promise((resolve) => {
              onvifCam.continuousMove({ x: moveVector.x, y: moveVector.y }, (err) => {
                if (err) console.warn('[ONVIF continuousMove GHB]', err.message);
                setTimeout(() => {
                  onvifCam.stop({}, (errStop) => {
                    if (errStop) console.warn('[ONVIF stop GHB]', errStop.message);
                    resolve();
                  });
                }, 350);
              });
            });
            if (direction === 'left') cam.ptz.pan = Math.max(-170, (cam.ptz.pan || 0) - 15);
            if (direction === 'right') cam.ptz.pan = Math.min(170, (cam.ptz.pan || 0) + 15);
            if (direction === 'up') cam.ptz.tilt = Math.min(45, (cam.ptz.tilt || 0) + 10);
            if (direction === 'down') cam.ptz.tilt = Math.max(-45, (cam.ptz.tilt || 0) - 10);
          } else {
            await new Promise((resolve) => {
              onvifCam.relativeMove({ x: moveVector.x, y: moveVector.y }, (err) => {
                if (err) console.warn('[ONVIF relativeMove]', err.message);
                resolve();
              });
            });

            try {
              const status = await new Promise((resolve) => {
                onvifCam.getStatus({}, (err, res) => resolve(res));
              });
              if (status && status.position) {
                const posX = isDeg ? Math.round(status.position.x) : Math.round(status.position.x * 100);
                const posY = isDeg ? Math.round(status.position.y) : Math.round(status.position.y * 100);
                cam.ptz = { pan: posX, tilt: posY };
              }
            } catch (_) {}
          }
        }
      } catch (onvifErr) {
        console.warn(`[ONVIF PTZ Move] ${cam.name}:`, onvifErr.message);
      }
    } else {
      if (direction === 'left') cam.ptz.pan = Math.max(-170, cam.ptz.pan - 15);
      if (direction === 'right') cam.ptz.pan = Math.min(170, cam.ptz.pan + 15);
      if (direction === 'up') cam.ptz.tilt = Math.min(45, cam.ptz.tilt + 10);
      if (direction === 'down') cam.ptz.tilt = Math.max(-45, cam.ptz.tilt - 10);
      if (direction === 'center') cam.ptz = { pan: 0, tilt: 0 };
    }

    this.saveConfig();

    eventLogger.log('security', `PTZ "${cam.name}": ${desc}`, {
      device: cam.name,
      ptz: cam.ptz,
      source: 'Telecamere'
    });

    return {
      success: true,
      camera: cam.name,
      direction,
      ptz: cam.ptz,
      message: `Telecamera "${cam.name}": ${desc}`
    };
  },

  /**
   * Ruota direttamente la telecamera a un angolo Pan desiderato (usato dal click sulla piantina 2D Digital Twin)
   */
  async pointToAngle(cameraId, panDeg, tiltDeg = 0) {
    const cam = this.resolveCamera(cameraId);
    if (!cam) throw new Error(`Telecamera ${cameraId} non trovata.`);

    const isDeg = this.isDegreeSpace(cam);
    const clampedPan = Math.max(-165, Math.min(165, Math.round(Number(panDeg) || 0)));
    const clampedTilt = Math.max(-30, Math.min(30, Math.round(Number(tiltDeg) || 0)));

    const targetX = isDeg ? clampedPan : +(clampedPan / 165).toFixed(2);
    const targetY = isDeg ? clampedTilt : +(clampedTilt / 35).toFixed(2);

    if (cam.ip && cam.user && cam.password) {
      try {
        const onvifCam = await this.getOnvifCam(cam);
        if (onvifCam) {
          await new Promise((resolve) => {
            onvifCam.absoluteMove({ x: targetX, y: targetY }, () => resolve());
          });
        }
      } catch (_) {}
    }

    cam.ptz = { pan: clampedPan, tilt: clampedTilt };
    this.saveConfig();

    eventLogger.log('security', `Puntamento radar piantina su "${cam.name}" (${clampedPan}°, ${clampedTilt}°)`, {
      device: cam.name,
      ptz: cam.ptz,
      source: 'Digital Twin 2D'
    });

    return {
      success: true,
      cameraId: cam.id,
      camera: cam.name,
      ptz: cam.ptz,
      message: `"${cam.name}" ruotata verso l'angolo selezionato (${clampedPan}°)`
    };
  },

  async applyPreset(cameraId, presetId) {
    const cam = this.resolveCamera(cameraId);
    if (!cam) throw new Error(`Telecamera ${cameraId} non trovata.`);

    const preset = cam.presets.find(p => p.id === Number(presetId) || p.name.toLowerCase().includes(String(presetId).toLowerCase()));
    if (!preset) throw new Error(`Preset "${presetId}" non trovato per telecamera ${cam.name}.`);

    const isDeg = this.isDegreeSpace(cam);
    let targetX = 0;
    let targetY = 0;

    if (preset.x !== undefined && preset.y !== undefined) {
      targetX = preset.x;
      targetY = preset.y;
    } else {
      targetX = isDeg ? (preset.pan || 0) : (preset.pan || 0) / 100;
      targetY = isDeg ? (preset.tilt || 0) : (preset.tilt || 0) / 100;
    }

    if (cam.ip && cam.user && cam.password) {
      try {
        const onvifCam = await this.getOnvifCam(cam);
        if (onvifCam) {
          await new Promise((resolve) => {
            onvifCam.absoluteMove({ x: targetX, y: targetY }, (err) => {
              if (err) console.warn('[ONVIF Preset absoluteMove]', err.message);
              resolve();
            });
          });

          try {
            const status = await new Promise((resolve) => {
              onvifCam.getStatus({}, (err, res) => resolve(res));
            });
            if (status && status.position) {
              const posX = isDeg ? Math.round(status.position.x) : Math.round(status.position.x * 100);
              const posY = isDeg ? Math.round(status.position.y) : Math.round(status.position.y * 100);
              cam.ptz = { pan: posX, tilt: posY };
            }
          } catch (_) {}
        }
      } catch (onvifErr) {
        console.warn(`[ONVIF Preset Move] ${cam.name}:`, onvifErr.message);
      }
    } else {
      cam.ptz = { pan: preset.pan, tilt: preset.tilt };
    }

    this.saveConfig();

    const msg = `Puntamento "${preset.name}" applicato a "${cam.name}"`;
    eventLogger.log('security', msg, {
      device: cam.name,
      source: 'Telecamere'
    });

    return {
      success: true,
      camera: cam.name,
      preset: preset.name,
      ptz: cam.ptz,
      message: msg
    };
  },

  async saveCurrentPositionAsPreset(cameraId, presetId, customName = null) {
    const cam = this.resolveCamera(cameraId);
    if (!cam) throw new Error(`Telecamera ${cameraId} non trovata.`);

    let currentX = 0;
    let currentY = 0;
    const isDeg = this.isDegreeSpace(cam);

    if (cam.ip && cam.user && cam.password) {
      try {
        const onvifCam = await this.getOnvifCam(cam);
        if (onvifCam) {
          const status = await new Promise((resolve) => {
            onvifCam.getStatus({}, (err, res) => resolve(res));
          });
          if (status && status.position) {
            currentX = Number(status.position.x) || 0;
            currentY = Number(status.position.y) || 0;
            const posX = isDeg ? Math.round(currentX) : Math.round(currentX * 100);
            const posY = isDeg ? Math.round(currentY) : Math.round(currentY * 100);
            cam.ptz = { pan: posX, tilt: posY };
          }
        }
      } catch (err) {
        console.warn(`[Save Preset ONVIF Err] ${cam.name}:`, err.message);
      }
    } else {
      currentX = isDeg ? cam.ptz.pan : cam.ptz.pan / 100;
      currentY = isDeg ? cam.ptz.tilt : cam.ptz.tilt / 100;
    }

    if (!cam.presets) cam.presets = [];
    let preset = cam.presets.find(p => p.id === Number(presetId));

    if (preset) {
      if (customName) preset.name = String(customName).trim();
      preset.pan = isDeg ? Math.round(currentX) : Math.round(currentX * 100);
      preset.tilt = isDeg ? Math.round(currentY) : Math.round(currentY * 100);
      preset.x = currentX;
      preset.y = currentY;
    } else {
      const newId = Number(presetId) || (cam.presets.length ? Math.max(...cam.presets.map(p => p.id)) + 1 : 1);
      preset = {
        id: newId,
        name: customName ? String(customName).trim() : `Punto ${newId}`,
        pan: isDeg ? Math.round(currentX) : Math.round(currentX * 100),
        tilt: isDeg ? Math.round(currentY) : Math.round(currentY * 100),
        x: currentX,
        y: currentY
      };
      cam.presets.push(preset);
    }

    this.saveConfig();

    eventLogger.log('security', `Preset "${preset.name}" memorizzato su inquadratura attuale (${preset.pan}°, ${preset.tilt}°) per "${cam.name}"`, {
      device: cam.name,
      preset: preset.name,
      ptz: cam.ptz,
      source: 'Telecamere'
    });

    return {
      success: true,
      camera: cam.name,
      preset,
      presets: cam.presets,
      message: `Inquadratura corrente memorizzata in "${preset.name}"!`
    };
  },

  deletePreset(cameraId, presetId) {
    const cam = this.resolveCamera(cameraId);
    if (!cam) throw new Error(`Telecamera ${cameraId} non trovata.`);

    if (cam.presets) {
      cam.presets = cam.presets.filter(p => p.id !== Number(presetId));
      this.saveConfig();
    }

    return {
      success: true,
      presets: cam.presets || [],
      message: `Preset rimosso`
    };
  }

  ,
  simulateMotion(cameraId) {
    const cam = this.resolveCamera(cameraId);
    if (!cam) throw new Error(`Telecamera ${cameraId} non trovata.`);

    cam.lastMotion = new Date().toISOString();
    cam.lastEventType = 'Test Allarme Manuale';
    const alertMsg = `⚠️ RILEVATO MOVIMENTO / PERSONA: Telecamera "${cam.name}" (${cam.room})`;

    eventLogger.log('security', alertMsg, {
      device: cam.name,
      room: cam.room,
      source: 'Allarme Sensori'
    });

    this.captureSnapshot(cam.id, 'Allarme Movimento').catch(() => {});

    return {
      success: true,
      camera: cam.name,
      alert: alertMsg,
      timestamp: cam.lastMotion
    };
  }

  /**
   * Aggancio Sentinella istantaneo a latenza zero su movimento Sensore Corridoio Hue SSE.
   */
};
