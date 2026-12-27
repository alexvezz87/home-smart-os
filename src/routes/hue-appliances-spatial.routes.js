/**
 * Route protette per Philips Hue, Elettrodomestici (Pantum, LG ThinQ, Dyson),
 * Dashboard Home, Domotica Spaziale, Controlli Dispositivi/Stanze e Assistente AI.
 */
module.exports = function registerHueAppliancesSpatialRoutes(app, services) {
  const getPowerDeps = () => services.powerDependencies || require('../power-dependencies');

  // API Philips Hue Bridge Locale & CLIP v2
  app.get('/api/hue/status', (req, res) => {
    res.json({ success: true, data: services.hueLocal.getStatus() });
  });

  app.get('/api/hue/sensor', (req, res) => {
    res.json({
      success: true,
      data: {
        sseConnected: services.hueLocal.sseConnected,
        sensor: services.hueLocal.motionSensor,
        nightTrail: services.spatialEngine.getNightTrailConfig()
      }
    });
  });

  app.post('/api/hue/sensor/config', async (req, res) => {
    try {
      const { enabled, sensitivity, nightTrailEnabled } = req.body || {};
      let sensorResult = null;
      if (enabled !== undefined || sensitivity !== undefined) {
        sensorResult = await services.hueLocal.setMotionSensorConfig({ enabled, sensitivity });
      }
      const nightTrail = services.spatialEngine.setNightTrailConfig({ enabled: nightTrailEnabled });
      res.json({
        success: true,
        data: {
          sensor: sensorResult ? sensorResult.sensor : services.hueLocal.motionSensor,
          nightTrail
        }
      });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/hue/pair', async (req, res) => {
    try {
      const r = await services.hueLocal.tryPairOnce();
      res.json({ success: true, data: r, status: services.hueLocal.getStatus() });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Elenco Scene Hue organizzate per stanza/zona con palette colori reale
  app.get('/api/hue/scenes', (req, res) => {
    try {
      const grouped = services.hueLocal.getScenesGrouped();
      res.json({ success: true, data: grouped });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Attivazione Scena per ID (con supporto per Dynamic Palette)
  app.post('/api/hue/scenes/:id/activate', async (req, res) => {
    try {
      const { id } = req.params;
      const { dynamic, speed } = req.body || {};
      const result = await services.hueLocal.activateScene(id, { dynamic, speed });
      res.json({ success: true, data: result });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  // Attivazione Scena per Nome (con risoluzione fuzzy e stanza opzionale)
  app.post('/api/hue/scenes/activate-by-name', async (req, res) => {
    try {
      const { sceneName, roomName, dynamic } = req.body || {};
      if (!sceneName) {
        return res.status(400).json({ success: false, error: 'sceneName obbligatorio' });
      }
      const result = await services.hueLocal.activateSceneByName(sceneName, roomName, Boolean(dynamic));
      if (!result.handled) {
        return res.status(404).json({ success: false, error: result.message || 'Scena non trovata' });
      }
      res.json({ success: true, data: result });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Effetti Dinamici Firmware Hue (Candela, Caminetto, Prisma, Brillio, ecc.)
  app.post('/api/hue/effect', async (req, res) => {
    try {
      const { lightId, lightName, roomName, effect } = req.body || {};
      const isPowerOn = Boolean(effect && effect !== 'no_effect');
      const runEffect = () => services.hueLocal.setEffect({ lightId, lightName, roomName, effect });
      if (isPowerOn && (lightName || lightId)) {
        const depRes = await getPowerDeps().ensurePoweredAndRun({
          name: lightName || lightId,
          source: 'app',
          isReadyFn: () => {
            const st = services.hueLocal?.getLightStateByName?.(lightName || lightId);
            return Boolean(st && st.reachable !== false);
          },
          actionFn: runEffect
        });
        return res.json({
          success: true,
          data: depRes.result ?? null,
          autoPoweredPlug: depRes.autoPoweredPlug || null,
          queued: Boolean(depRes.queued),
          ...(depRes.message ? { message: depRes.message } : {})
        });
      }
      const result = await runEffect();
      res.json({ success: true, data: result });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  // Catalogo vocale completo Hue (stanze, scene, luci, effetti)
  app.get('/api/hue/voice-catalog', (req, res) => {
    try {
      res.json({ success: true, data: services.hueLocal.getVoiceCatalog() });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // Regolazione Colore (Gamut XY), Temperatura Kelvin e Luminosità
  app.post('/api/hue/color', async (req, res) => {
    try {
      const body = req.body || {};
      const { lightId, lightName, roomName, targetName, kelvin, hex, xy, colorName, brightness, pin } = body;
      const lookupName = lightName || targetName || lightId;
      const isNessino = Number(pin) === 1 || /comodino\s*cinzia|nessino/i.test(String(lookupName || ''));
      if (isNessino) {
        const bridge = services.nessinoBridge || require('../nessino-bridge');
        let nRes = null;
        if (hex !== undefined && hex !== null && String(hex).trim() !== '') nRes = await bridge.setColorHex(hex);
        else if (kelvin !== undefined && kelvin !== null && Number.isFinite(Number(kelvin))) nRes = await bridge.setColorTemperature(Number(kelvin));
        if (brightness !== undefined && brightness !== null && Number.isFinite(Number(brightness))) nRes = await bridge.setBrightness(Number(brightness));
        return res.json({ success: true, data: nRes || bridge.getState() });
      }
      const runColor = () => (colorName || brightness !== undefined || targetName)
        ? services.hueLocal.setColorOrBrightness(body)
        : services.hueLocal.setColorOrTemperature({ lightId, lightName, roomName, kelvin, hex, xy });
      const isPowerOn = brightness === undefined || Number(brightness) > 0;
      if (isPowerOn && lookupName) {
        const depRes = await getPowerDeps().ensurePoweredAndRun({
          name: lookupName,
          source: 'app',
          isReadyFn: () => {
            const st = services.hueLocal?.getLightStateByName?.(lookupName);
            return Boolean(st && st.reachable !== false);
          },
          actionFn: runColor
        });
        return res.json({
          success: true,
          data: depRes.result ?? null,
          autoPoweredPlug: depRes.autoPoweredPlug || null,
          queued: Boolean(depRes.queued),
          ...(depRes.message ? { message: depRes.message } : {})
        });
      }
      const result = await runColor();
      res.json({ success: true, data: result });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  // API Stampante Laser Wi-Fi Pantum P2500W (IPP/HTTP LAN)
  app.get('/api/printer/status', (req, res) => {
    res.json({ success: true, data: services.pantumPrinter.getStatus() });
  });

  app.post('/api/printer/config', async (req, res) => {
    try {
      const { ip, port } = req.body || {};
      const status = await services.pantumPrinter.saveConfig({ ip, port });
      res.json({ success: true, data: status });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/printer/discover', async (req, res) => {
    try {
      const result = await services.pantumPrinter.discoverInLan();
      res.json({ success: true, data: result });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/printer/refresh', async (req, res) => {
    try {
      const status = await services.pantumPrinter.refreshStatus();
      res.json({ success: true, data: status });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // 0g. Elettrodomestici LG ThinQ Connect (Lavastoviglie & Asciugatrice)
  app.get('/api/thinq/status', (req, res) => {
    if (!services.lgThinq) return res.status(503).json({ success: false, error: 'Modulo LG ThinQ non inizializzato' });
    res.json({ success: true, data: services.lgThinq.getStatus() });
  });

  app.post('/api/thinq/refresh', async (req, res) => {
    try {
      const status = await services.lgThinq.refreshStatus();
      res.json({ success: true, data: status });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/thinq/config', async (req, res) => {
    try {
      const { pat, country, pollingIntervalSec } = req.body || {};
      const status = await services.lgThinq.saveConfig({ pat, country, pollingIntervalSec });
      res.json({ success: true, data: status });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/thinq/control', async (req, res) => {
    try {
      const { target, command } = req.body || {};
      const result = await services.lgThinq.controlDevice(target || 'dryer', command);
      res.json({ success: true, data: result });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  // 0h. Purificatore Dyson HP11 (MyDyson Cloud + MQTT Locale)
  app.get('/api/dyson/status', (req, res) => {
    if (!services.dysonPurifier) return res.status(503).json({ success: false, error: 'Modulo Dyson non inizializzato' });
    res.json({ success: true, data: services.dysonPurifier.getStatus() });
  });

  app.post('/api/dyson/refresh', async (req, res) => {
    try {
      const status = await services.dysonPurifier.refreshStatus();
      res.json({ success: true, data: status });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/dyson/control', async (req, res) => {
    try {
      const body = req.body || {};
      const isPowerOn = body.power === true || body.on === true || body.action === 'on' || body.heatMode === true;
      const runDyson = async () => {
        if (!services.dysonPurifier.getStatus().mqttConnected && typeof body.power === 'boolean') {
          const snap = await services.mcp.getHomeSnapshot();
          const pur = snap.devices.find((d) => d.name.toLowerCase().includes('purificatore'));
          if (pur) {
            const mcpRes = await services.mcp.toggleDevice(pur.id, body.power);
            return { ok: true, via: 'google_home', isOn: body.power, mcpRes };
          }
        }
        return services.dysonPurifier.sendControl(body);
      };
      if (isPowerOn) {
        const depRes = await getPowerDeps().ensurePoweredAndRun({
          pin: 13,
          targetKey: 'dyson',
          source: 'app',
          isReadyFn: () => {
            const st = services.dysonPurifier?.getStatus?.();
            return Boolean(st?.mqttConnected || st?.online);
          },
          actionFn: runDyson
        });
        return res.json({
          success: true,
          data: depRes.result ?? null,
          autoPoweredPlug: depRes.autoPoweredPlug || null,
          queued: Boolean(depRes.queued),
          ...(depRes.message ? { message: depRes.message } : {})
        });
      }
      const result = await runDyson();
      res.json({ success: true, data: result });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/dyson/auth/start', async (req, res) => {
    try {
      const result = await services.dysonPurifier.startOtpAuth(req.body?.email);
      res.json({ success: true, data: result });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/dyson/auth/verify', async (req, res) => {
    try {
      const result = await services.dysonPurifier.verifyOtpAndProvision(req.body || {});
      res.json({ success: true, data: result });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/dyson/config', async (req, res) => {
    try {
      const result = await services.dysonPurifier.saveStickerConfig(req.body || {});
      res.json({ success: true, data: result });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  // 0i. Condizionatori Haier SmartAir2 (Protocollo Locale TCP :56800, Multi-Unit & Keep-Alive)
  app.get('/api/haier/status', (req, res) => {
    if (!services.haierAc) return res.status(503).json({ success: false, error: 'Modulo Haier AC non inizializzato' });
    res.json({ success: true, data: services.haierAc.getStatus() });
  });

  app.post('/api/haier/control', async (req, res) => {
    try {
      if (!services.haierAc) return res.status(503).json({ success: false, error: 'Modulo Haier AC non inizializzato' });
      const { unitId, ...params } = req.body || {};
      const targetUnit = unitId || 'salone';
      const isCamerettaPowerOn = String(targetUnit).toLowerCase() === 'cameretta'
        && (params.power === true || params.on === true || params.isOn === true);
      if (isCamerettaPowerOn) {
        const depRes = await getPowerDeps().ensurePoweredAndRun({
          pin: 46,
          targetKey: 'haier_cameretta',
          source: 'app',
          // Solo lettura stato in memoria: mai aprire socket TCP extra su :56800
          isReadyFn: () => {
            const units = services.haierAc?.getStatus?.()?.units || [];
            const cam = units.find((u) => u.id === 'cameretta');
            return Boolean(cam?.online || cam?.connected);
          },
          actionFn: () => services.haierAc.controlUnit(targetUnit, params)
        });
        return res.json({
          success: true,
          data: depRes.result ?? null,
          autoPoweredPlug: depRes.autoPoweredPlug || null,
          queued: Boolean(depRes.queued),
          ...(depRes.message ? { message: depRes.message } : {})
        });
      }
      const result = await services.haierAc.controlUnit(targetUnit, params);
      res.json({ success: true, data: result });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/haier/units', async (req, res) => {
    try {
      if (!services.haierAc) return res.status(503).json({ success: false, error: 'Modulo Haier AC non inizializzato' });
      const unit = await services.haierAc.upsertUnit(req.body || {});
      res.json({ success: true, data: unit, status: services.haierAc.getStatus() });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.delete('/api/haier/units/:id', async (req, res) => {
    try {
      if (!services.haierAc) return res.status(503).json({ success: false, error: 'Modulo Haier AC non inizializzato' });
      const removed = await services.haierAc.removeUnit(req.params.id);
      res.json({ success: true, removed, status: services.haierAc.getStatus() });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/haier/refresh', async (req, res) => {
    try {
      if (!services.haierAc) return res.status(503).json({ success: false, error: 'Modulo Haier AC non inizializzato' });
      const status = await services.haierAc.refreshUnit(req.body?.unitId);
      res.json({ success: true, data: status });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/haier/discover', async (req, res) => {
    try {
      if (!services.haierAc) return res.status(503).json({ success: false, error: 'Modulo Haier AC non inizializzato' });
      const found = await services.haierAc.discoverFromIliadbox();
      res.json({ success: true, data: found });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // 0j. Philips Hue Play HDMI Sync Box 8K (API Locale HTTPS /api/v1)
  app.get('/api/hue-sync/state', async (req, res) => {
    try {
      const box = services.hueSyncBox || require('../hue-sync-box');
      if (String(req.query?.refresh || '') === '1') {
        const state = await box.refreshState();
        return res.json({ success: true, ...state });
      }
      return res.json({ success: true, ...box.getState() });
    } catch (error) {
      return res.status(500).json({ success: false, error: String(error?.message || 'Errore lettura stato Sync Box') });
    }
  });

  app.post('/api/hue-sync/control', async (req, res) => {
    try {
      const box = services.hueSyncBox || require('../hue-sync-box');
      const curState = box.getState();
      if (!curState.configured) {
        return res.status(503).json({ success: false, error: 'Hue Sync Box non configurata' });
      }
      const { syncActive, mode, intensity, brightness, hdmiSource } = req.body || {};
      const isPowerOn = syncActive === true || (syncActive === undefined && Boolean(mode || intensity || brightness !== undefined || hdmiSource));
      const runSync = () => box.control({ syncActive, mode, intensity, brightness, hdmiSource });
      if (isPowerOn) {
        const depRes = await getPowerDeps().ensurePoweredAndRun({
          pin: 49,
          targetKey: 'hue_sync',
          source: 'app',
          isReadyFn: async () => {
            const st = typeof box.refreshState === 'function' ? await box.refreshState().catch(() => null) : box.getState();
            return Boolean(st?.online);
          },
          actionFn: runSync
        });
        return res.json({
          success: true,
          ...(depRes.result || {}),
          autoPoweredPlug: depRes.autoPoweredPlug || null,
          queued: Boolean(depRes.queued),
          ...(depRes.message ? { message: depRes.message } : {})
        });
      }
      const result = await runSync();
      return res.json({ success: true, ...result });
    } catch (error) {
      const code = Number(error?.statusCode) || 503;
      const token = process.env.HUE_SYNC_BOX_TOKEN;
      let msg = String(error?.message || 'Errore controllo Sync Box');
      if (token) msg = msg.split(token).join('[REDACTED]');
      return res.status(code).json({ success: false, error: msg });
    }
  });

  // 0k. Samsung Soundbar HW-QS750F (Locale Tizen :8001 + Chromecast :8008/:8009)
  app.get('/api/soundbar/state', async (req, res) => {
    try {
      const sb = services.samsungSoundbar || require('../samsung-soundbar');
      if (String(req.query?.refresh || '') === '1') {
        const state = await sb.refreshState();
        return res.json({ success: true, ...state });
      }
      return res.json({ success: true, ...sb.getState() });
    } catch (error) {
      return res.status(500).json({ success: false, error: String(error?.message || 'Errore stato Soundbar') });
    }
  });

  app.post('/api/soundbar/control', async (req, res) => {
    try {
      const sb = services.samsungSoundbar || require('../samsung-soundbar');
      const cur = sb.getState();
      if (!cur.configured && !cur.smartthingsConfigured) {
        return res.status(503).json({ success: false, error: 'Samsung Soundbar non configurata' });
      }
      const {
        volumePct, muted, stopCast,
        power, soundMode, inputSource, nightMode, voiceEnhancement, wooferLevel, profile,
        cinemaSoundMode, cinemaVolumePct, autoNightModeEnabled
      } = req.body || {};
      const isPowerOn = power === true || power === 'on'
        || (power !== false && power !== 'off' && (profile === 'cinema' || profile === 'standard' || profile === 'night' || volumePct !== undefined || soundMode !== undefined || inputSource !== undefined));
      const runSoundbar = () => sb.control({
        volumePct, muted, stopCast,
        power, soundMode, inputSource, nightMode, voiceEnhancement, wooferLevel, profile,
        cinemaSoundMode, cinemaVolumePct, autoNightModeEnabled
      });
      if (isPowerOn) {
        const depRes = await getPowerDeps().ensurePoweredAndRun({
          pin: 50,
          targetKey: 'soundbar',
          source: 'app',
          isReadyFn: async () => {
            const st = typeof sb.refreshState === 'function' ? await sb.refreshState().catch(() => null) : sb.getState();
            return Boolean(st?.online || st?.smartthingsOnline);
          },
          actionFn: runSoundbar
        });
        return res.json({
          success: true,
          ...(depRes.result || {}),
          autoPoweredPlug: depRes.autoPoweredPlug || null,
          queued: Boolean(depRes.queued),
          ...(depRes.message ? { message: depRes.message } : {})
        });
      }
      const result = await runSoundbar();
      return res.json({ success: true, ...result });
    } catch (error) {
      const code = Number(error?.statusCode) || 503;
      return res.status(code).json({ success: false, error: String(error?.message || 'Errore controllo Soundbar') });
    }
  });

  // 0k-bis. Samsung SmartThings API (OAuth2 + Discovery + Samsung TV #52 + Spegnimento Coordinato)
  app.get('/api/smartthings/status', async (req, res) => {
    try {
      const st = services.smartthings || require('../smartthings');
      if (String(req.query?.refresh || '') === '1') {
        const status = await st.refreshState();
        return res.json({ success: true, ...status });
      }
      return res.json({ success: true, ...st.getPublicStatus() });
    } catch (error) {
      return res.status(500).json({ success: false, error: String(error?.message || 'Errore stato SmartThings') });
    }
  });

  app.get('/api/smartthings/discover', async (req, res) => {
    try {
      const st = services.smartthings || require('../smartthings');
      const result = await st.discoverDevices();
      return res.json({ success: true, ...result, status: st.getPublicStatus() });
    } catch (error) {
      const code = Number(error?.statusCode) || 500;
      return res.status(code).json({ success: false, error: String(error?.message || 'Errore discovery SmartThings') });
    }
  });

  app.get('/api/smartthings/oauth/url', (req, res) => {
    try {
      const st = services.smartthings || require('../smartthings');
      const base = typeof services.getRequestBaseUrl === 'function' ? services.getRequestBaseUrl(req) : '';
      const url = st.getOAuthUrl(base);
      return res.json({ success: true, url });
    } catch (error) {
      return res.status(400).json({ success: false, error: String(error?.message || 'Errore URL OAuth2 SmartThings') });
    }
  });

  app.post('/api/smartthings/config', async (req, res) => {
    try {
      const st = services.smartthings || require('../smartthings');
      const status = await st.saveConfig(req.body || {});
      return res.json({ success: true, status });
    } catch (error) {
      return res.status(400).json({ success: false, error: String(error?.message || 'Errore configurazione SmartThings') });
    }
  });

  // 0k-ter. Samsung Smart TV Locale (Tizen :8001/:8002 + Wake-on-LAN)
  app.get('/api/samsung-tv/state', async (req, res) => {
    try {
      const tv = services.samsungTvLocal || require('../samsung-tv-local');
      if (String(req.query?.refresh || '') === '1') {
        const state = await tv.refreshState();
        return res.json({ success: true, ...state });
      }
      return res.json({ success: true, ...tv.getState() });
    } catch (error) {
      return res.status(500).json({ success: false, error: String(error?.message || 'Errore lettura stato Samsung TV locale') });
    }
  });

  app.post('/api/samsung-tv/control', async (req, res) => {
    try {
      const tv = services.samsungTvLocal || require('../samsung-tv-local');
      const body = req.body || {};
      const isPowerOn = body.power === true || body.on === true || body.action === 'on' || body.switchToGoogleTv === true;
      if (isPowerOn) {
        const depRes = await getPowerDeps().ensurePoweredAndRun({
          pin: 52,
          targetKey: 'samsung_tv',
          source: 'app',
          isReadyFn: async () => {
            const st = typeof tv.refreshState === 'function' ? await tv.refreshState().catch(() => null) : tv.getState();
            return Boolean(st?.online);
          },
          actionFn: () => tv.control(body)
        });
        return res.json({
          success: true,
          ...(depRes.result || {}),
          autoPoweredPlug: depRes.autoPoweredPlug || null,
          queued: Boolean(depRes.queued),
          ...(depRes.message ? { message: depRes.message } : {})
        });
      }
      const result = await tv.control(body);
      return res.json({ success: true, ...result });
    } catch (error) {
      const code = Number(error?.statusCode) || 503;
      return res.status(code).json({ success: false, error: String(error?.message || 'Errore controllo Samsung TV locale') });
    }
  });

  app.post('/api/smartthings/tv/control', async (req, res) => {
    try {
      const st = services.smartthings || require('../smartthings');
      const body = req.body || {};
      const stPub = st.getPublicStatus?.() || {};
      const tvLocal = services.samsungTvLocal || require('../samsung-tv-local');
      const runTv = async () => {
        if ((!stPub.authMode || stPub.authMode === 'none') && tvLocal?.getState?.()?.configured && (typeof body.power === 'boolean' || body.inputSource === 'HDMI1')) {
          return tvLocal.control({
            ...(typeof body.power === 'boolean' ? { power: body.power } : {}),
            ...(body.inputSource === 'HDMI1' ? { switchToGoogleTv: true } : {})
          });
        }
        return st.controlTv(body);
      };
      const isPowerOn = body.power === true || body.on === true || body.action === 'on' || body.inputSource === 'HDMI1';
      if (isPowerOn) {
        const depRes = await getPowerDeps().ensurePoweredAndRun({
          pin: 52,
          targetKey: 'samsung_tv',
          source: 'app',
          isReadyFn: async () => {
            const localSt = typeof tvLocal?.refreshState === 'function' ? await tvLocal.refreshState().catch(() => null) : tvLocal?.getState?.();
            return Boolean(localSt?.online || st.getPublicStatus?.()?.tvOnline);
          },
          actionFn: runTv
        });
        return res.json({
          success: true,
          ...(depRes.result || {}),
          autoPoweredPlug: depRes.autoPoweredPlug || null,
          queued: Boolean(depRes.queued),
          ...(depRes.message ? { message: depRes.message } : {})
        });
      }
      const result = await runTv();
      return res.json({ success: true, ...result });
    } catch (error) {
      const code = Number(error?.statusCode) || 503;
      return res.status(code).json({ success: false, error: String(error?.message || 'Errore controllo Samsung TV') });
    }
  });

  app.post('/api/smartthings/shutdown', async (req, res) => {
    try {
      const se = services.spatialEngine || require('../spatial-engine');
      const reason = String(req.body?.reason || 'manual');
      const result = await se.shutdownEntertainmentArea(reason);
      return res.json({ success: true, ...result });
    } catch (error) {
      return res.status(500).json({ success: false, error: String(error?.message || 'Errore spegnimento coordinato') });
    }
  });

  // 0l. Twinkly Strings 500 RGBW (Locale HTTP /xled/v1/*)
  app.get('/api/twinkly/state', async (req, res) => {
    try {
      const tw = services.twinklyLocal || require('../twinkly-local');
      if (String(req.query?.refresh || '') === '1') {
        const state = await tw.refreshState();
        return res.json({ success: true, ...state });
      }
      return res.json({ success: true, ...tw.getState() });
    } catch (error) {
      return res.status(500).json({ success: false, error: String(error?.message || 'Errore lettura stato Twinkly') });
    }
  });

  app.post('/api/twinkly/control', async (req, res) => {
    try {
      const tw = services.twinklyLocal || require('../twinkly-local');
      const body = req.body || {};
      const isPowerOff = body.action === 'off' || body.power === false || body.on === false;
      const isPowerOn = !isPowerOff && (
        body.action === 'on' || body.power === true || body.on === true
        || (body.brightness !== undefined && Number(body.brightness) > 0)
        || Boolean(body.effect || body.mode || body.colorHex || body.hex)
      );
      if (isPowerOn) {
        const depRes = await getPowerDeps().ensurePoweredAndRun({
          pin: 51,
          targetKey: 'albero_natale',
          source: 'app',
          isReadyFn: async () => {
            const st = typeof tw.refreshState === 'function' ? await tw.refreshState().catch(() => null) : tw.getState();
            return Boolean(st?.online);
          },
          actionFn: () => tw.control(body)
        });
        const state = depRes.result || tw.getState();
        return res.json({
          success: true,
          state,
          ...state,
          autoPoweredPlug: depRes.autoPoweredPlug || null,
          queued: Boolean(depRes.queued),
          ...(depRes.message ? { message: depRes.message } : {})
        });
      }
      const state = await tw.control(body);
      return res.json({ success: true, state, ...state });
    } catch (error) {
      const code = Number(error?.statusCode) || 503;
      const ip = String(process.env.TWINKLY_TREE_IP || '').trim();
      let msg = String(error?.message || 'Errore controllo Twinkly');
      if (ip) msg = msg.split(ip).join('[HOST]');
      return res.status(code).json({ success: false, error: msg });
    }
  });

  // 1. Snapshot completo casa con arricchimento telemetria Meross, Sicurezza e Mappa Spaziale 32 Pin
  app.get(['/api/home', '/api/dashboard'], async (req, res) => {
    try {
      const {
        mcp, merossEnergy, securitySystem, pantumPrinter,
        lgThinq, dysonPurifier, haierAc, smartthings, spatialEngine, evClimateHub,
        climateOptimizer, iliadboxClient, getHomeAvatars, moduleRegistry
      } = services;
      const modOn = (id) => !moduleRegistry || moduleRegistry.isEnabled(id);
      const snapshot = await mcp.getHomeSnapshot();
      const enriched = merossEnergy.enrichDevices(snapshot.devices);
      snapshot.devices = enriched.devices;
      snapshot.energySummary = modOn('meross_plugs') ? enriched.energySummary : null;
      if (snapshot.energySummary && modOn('shelly_energy') && services.shellyEnergy) {
        services.shellyEnergy.mergeIntoEnergySummary?.(snapshot.energySummary);
      }
      snapshot.shelly = (modOn('shelly_energy') && services.shellyEnergy) ? services.shellyEnergy.getStatus?.() : null;
      const rawSec = securitySystem.getStatus();
      if (rawSec && Array.isArray(rawSec.cameras)) {
        rawSec.cameras = rawSec.cameras.filter((cam) => {
          const idOrName = `${cam?.id || ''} ${cam?.name || ''}`.toLowerCase();
          const isBaby = idOrName.includes('baby') || idOrName.includes('ghb') || idOrName.includes('francesco');
          return isBaby ? modOn('baby_monitor') : modOn('security_cameras');
        });
      }
      snapshot.security = rawSec;
      snapshot.printer = (modOn('pantum_printer') && pantumPrinter) ? pantumPrinter.getStatus() : null;
      snapshot.thinq = (modOn('lg_thinq') && lgThinq) ? lgThinq.getStatus() : null;
      snapshot.dyson = (modOn('dyson') && dysonPurifier) ? dysonPurifier.getStatus() : null;
      snapshot.haierAc = (modOn('haier_ac') && haierAc) ? haierAc.getStatus() : null;
      snapshot.smartthings = (modOn('cinema_media') && smartthings) ? smartthings.getPublicStatus() : null;
      snapshot.twinkly = (modOn('twinkly') && services.twinklyLocal) ? services.twinklyLocal.getState() : null;
      snapshot.evClimate = evClimateHub.getUnifiedStatus(snapshot);
      snapshot.spatial = spatialEngine.getEnrichedMapState(snapshot);
      snapshot.presence = (modOn('iliadbox_presence') && iliadboxClient) ? iliadboxClient.getPresenceState() : null;
      snapshot.modules = moduleRegistry ? moduleRegistry.getPublicSnapshot() : null;
      const includeAvatars = req.query?.includeAvatars === '1' || req.query?.includeAvatars === 'true';
      if (includeAvatars) {
        snapshot.avatars = typeof getHomeAvatars === 'function' ? await getHomeAvatars() : { alex: null, cinzia: null };
      }

      const ws = climateOptimizer?.metrics?.weatherSummary || {};
      if (climateOptimizer && typeof climateOptimizer.fetchWeatherForecast === 'function') {
        const ageMs = ws.updatedAt ? (Date.now() - Number(ws.updatedAt)) : Infinity;
        if (ws.weatherCode === undefined || ws.weatherCode === null || !ws.sunrise || ageMs > 15 * 60 * 1000) {
          climateOptimizer.fetchWeatherForecast().catch(() => {});
        }
      }
      const boschOut = snapshot.evClimate?.bosch?.outdoorTemp ?? null;
      snapshot.weather = {
        outdoorTemp: boschOut ?? ws.outdoorTemp ?? null,
        openMeteoTemp: ws.outdoorTemp ?? null,
        weatherCode: ws.weatherCode ?? null,
        cloudCover: ws.cloudCover ?? null,
        sunny: ws.sunny ?? null,
        sunrise: ws.sunrise ?? null,
        sunset: ws.sunset ?? null,
        updatedAt: ws.updatedAt ?? null
      };
      snapshot.logSummary = services.logger
        ? {
            errorCount: services.logger.getStatus().errorCount,
            memoryCount: services.logger.getStatus().memoryCount
          }
        : { errorCount: 0, memoryCount: 0 };

      res.json({ success: true, data: snapshot });
    } catch (error) {
      console.error('[API /api/home Error]:', error.message);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // 1a. API Domotica Spaziale & Prossimità (Lampadari Multi-Bulbo, Micro-Zone, Scia Corridoio, Camera Target-Lock)
  app.post('/api/spatial/chandelier', async (req, res) => {
    try {
      const { chandelierId, mode, brightness } = req.body;
      const result = await services.spatialEngine.setChandelierMode(chandelierId, mode, brightness);
      res.json(result);
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/spatial/chandelier/bulb', async (req, res) => {
    try {
      const { chandelierId, bulbName, targetState, on, state } = req.body || {};
      const cleanChandelierId = String(chandelierId || '').trim();
      const cleanBulbName = String(bulbName || '').trim();
      if (!cleanChandelierId || !cleanBulbName) {
        return res.status(400).json({
          success: false,
          error: 'Parametri chandelierId e bulbName obbligatori.'
        });
      }
      let parsedTargetState;
      const rawState = targetState !== undefined ? targetState : (on !== undefined ? on : state);
      if (typeof rawState === 'boolean') {
        parsedTargetState = rawState;
      } else if (rawState === 'true' || rawState === 1 || rawState === '1') {
        parsedTargetState = true;
      } else if (rawState === 'false' || rawState === 0 || rawState === '0') {
        parsedTargetState = false;
      }

      const result = await services.spatialEngine.toggleChandelierBulb(
        cleanChandelierId,
        cleanBulbName,
        parsedTargetState,
        { mcp: services.mcp }
      );
      res.json(result);
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/spatial/micro-zone', async (req, res) => {
    try {
      const { zoneId } = req.body;
      const result = await services.spatialEngine.activateMicroZone(zoneId);
      res.json(result);
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/spatial/corridor-wave', async (req, res) => {
    try {
      const { direction, brightness } = req.body;
      const result = await services.spatialEngine.triggerCorridorWave(direction, brightness);
      res.json(result);
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/spatial/look-at-pin', async (req, res) => {
    try {
      const { pin } = req.body;
      const result = await services.spatialEngine.lookAtPin(pin);
      res.json(result);
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/spatial/auto-cinema', (req, res) => {
    const { enabled } = req.body;
    services.spatialEngine.autoCinemaEnabled = Boolean(enabled);
    res.json({ success: true, autoCinemaEnabled: services.spatialEngine.autoCinemaEnabled });
  });

  app.post('/api/spatial/move-pin', (req, res) => {
    try {
      const { pin, x, y, room } = req.body;
      const result = services.spatialEngine.movePin(pin, x, y, room);
      res.json(result);
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.delete('/api/spatial/pin/:pin', (req, res) => {
    try {
      const result = services.spatialEngine.removePin(req.params.pin);
      res.json(result);
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/spatial/reset-layout', (req, res) => {
    try {
      const result = services.spatialEngine.resetCustomLayout();
      res.json(result);
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.get('/api/spatial/furniture', (req, res) => {
    try {
      const state = services.spatialEngine.getFurnitureState();
      res.json({ success: true, ...state });
    } catch (error) {
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/spatial/furniture', (req, res) => {
    try {
      const result = services.spatialEngine.upsertFurnitureItem(req.body || {});
      res.json({ success: true, ...result });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.delete('/api/spatial/furniture/:id', (req, res) => {
    try {
      const result = services.spatialEngine.removeFurnitureItem(req.params.id);
      res.json({ success: true, ...result });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  app.post('/api/spatial/furniture/reset', (req, res) => {
    try {
      const result = services.spatialEngine.resetFurnitureLayout();
      res.json({ success: true, ...result });
    } catch (error) {
      res.status(400).json({ success: false, error: error.message });
    }
  });

  // 3. Toggle singolo dispositivo (on/off - luci, prese, purificatore)
  app.post('/api/device/:id/toggle', async (req, res) => {
    try {
      const { id } = req.params;
      const targetState = req.body.targetState !== undefined
        ? Boolean(req.body.targetState)
        : req.body.on !== undefined
        ? Boolean(req.body.on)
        : Boolean(req.body.state);
      if (targetState === true) {
        const snap = await services.mcp.getHomeSnapshot().catch(() => ({ devices: [] }));
        const dev = (snap.devices || []).find((d) => d.id === id || String(d.name || '').toLowerCase() === String(id).toLowerCase());
        const depName = req.body?.name || dev?.name || id;
        const dep = getPowerDeps().getDependencyForTarget({ targetKey: id, pin: req.body?.pin, name: depName });
        if (dep) {
          const depRes = await getPowerDeps().ensurePoweredAndRun({
            targetKey: dep.targetKey,
            pin: dep.pin,
            name: dep.name,
            source: 'app',
            isReadyFn: () => {
              if (dep.pin === 23 || dep.pin === 25) {
                const st = services.hueLocal?.getLightStateByName?.(dep.name);
                return Boolean(st && st.reachable !== false);
              }
              return true;
            },
            actionFn: async () => {
              if (dev) return services.mcp.toggleDevice(dev.id, true);
              if (!dep.powerPlugOnly) return services.mcp.toggleDevice(id, true);
              return { powerPlugOnly: true };
            }
          });
          return res.json({
            success: true,
            isOn: true,
            autoPoweredPlug: depRes.autoPoweredPlug || null,
            queued: Boolean(depRes.queued),
            message: depRes.message || 'Dispositivo impostato a acceso'
          });
        }
      }
      await services.mcp.toggleDevice(id, targetState);
      res.json({ success: true, isOn: targetState, message: `Dispositivo impostato a ${targetState ? 'acceso' : 'spento'}` });
    } catch (error) {
      console.error('[API /api/device/toggle Error]:', error.message);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // 4. Regola luminosità singolo dispositivo
  app.post('/api/device/:id/brightness', async (req, res) => {
    try {
      const { id } = req.params;
      const { brightness } = req.body;
      if (Number(brightness) > 0) {
        const snap = await services.mcp.getHomeSnapshot().catch(() => ({ devices: [] }));
        const dev = (snap.devices || []).find((d) => d.id === id || String(d.name || '').toLowerCase() === String(id).toLowerCase());
        const dep = getPowerDeps().getDependencyForTarget({ targetKey: id, name: dev?.name || id });
        if (dep) {
          const depRes = await getPowerDeps().ensurePoweredAndRun({
            targetKey: dep.targetKey,
            pin: dep.pin,
            name: dep.name,
            source: 'app',
            isReadyFn: () => {
              const st = services.hueLocal?.getLightStateByName?.(dep.name);
              return Boolean(st && st.reachable !== false);
            },
            actionFn: () => services.mcp.setDeviceBrightness(id, brightness)
          });
          return res.json({
            success: true,
            autoPoweredPlug: depRes.autoPoweredPlug || null,
            queued: Boolean(depRes.queued),
            message: depRes.message || `Luminosità impostata al ${brightness}%`
          });
        }
      }
      await services.mcp.setDeviceBrightness(id, brightness);
      res.json({ success: true, message: `Luminosità impostata al ${brightness}%` });
    } catch (error) {
      console.error('[API /api/device/brightness Error]:', error.message);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // 5. Toggle intera stanza
  app.post('/api/room/:roomName/toggle', async (req, res) => {
    try {
      const { roomName } = req.params;
      const targetState = req.body.targetState !== undefined
        ? Boolean(req.body.targetState)
        : req.body.on !== undefined
        ? Boolean(req.body.on)
        : Boolean(req.body.state);
      await services.mcp.setRoomPower(roomName, targetState);
      if (!targetState && String(roomName || '').trim().toLowerCase() === 'camera da letto' && services.spatialEngine?.roomOff) {
        await services.spatialEngine.roomOff(roomName).catch(() => {});
      }
      res.json({ success: true, message: `Stanza ${roomName} ${targetState ? 'accesa' : 'spenta'}` });
    } catch (error) {
      console.error('[API /api/room/toggle Error]:', error.message);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // 6. Regola luminosità intera stanza
  app.post('/api/room/:roomName/brightness', async (req, res) => {
    try {
      const { roomName } = req.params;
      const { brightness } = req.body;
      await services.mcp.setRoomBrightness(roomName, brightness);
      res.json({ success: true, message: `Luminosità ${roomName} al ${brightness}%` });
    } catch (error) {
      console.error('[API /api/room/brightness Error]:', error.message);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // 7. Spegni tutte le luci (Master Off)
  app.post('/api/all-off', async (req, res) => {
    try {
      const result = await services.mcp.turnOffAllLights();
      res.json({ success: true, message: `Spente ${result.count} luci` });
    } catch (error) {
      console.error('[API /api/all-off Error]:', error.message);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  // 8. Assistente AI in linguaggio naturale & Voce Multimodale
  async function handleAssistantCommand(req, res) {
    try {
      const command = req.body?.command || req.body?.message || req.body?.text;
      const humanConfirmed = Boolean(req.body?.humanConfirmed);
      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-8) : [];
      const result = await services.processAssistantCommand(command, { humanConfirmed, history });
      res.json({ success: result?.success !== false, ...result });
    } catch (error) {
      console.error('[API /api/assistant Error]:', error.message);
      res.status(500).json({ success: false, error: error.message });
    }
  }
  app.post('/api/assistant', handleAssistantCommand);
  app.post('/api/assistant/command', handleAssistantCommand);

  app.post('/api/assistant/stream', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    res.on?.('close', () => {
      if (!res.writableEnded) closed = true;
    });

    const sendEvent = (event, data) => {
      if (closed || res.writableEnded || res.destroyed) return;
      try {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      } catch (_) {}
    };

    try {
      const command = req.body?.command || req.body?.message || req.body?.text;
      const humanConfirmed = Boolean(req.body?.humanConfirmed);
      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-8) : [];
      const result = await services.processAssistantCommand(command, {
        humanConfirmed,
        history,
        onProgress: ({ stage, message }) => sendEvent('status', { stage, message })
      });
      sendEvent('done', { success: result?.success !== false, ...result });
    } catch (error) {
      console.error('[API /api/assistant/stream Error]:', error.message);
      sendEvent('error', { success: false, error: error.message });
    } finally {
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    }
  });

  app.post('/api/assistant/audio', async (req, res) => {
    try {
      const { audioBase64, mimeType, prompt, humanConfirmed } = req.body || {};
      const history = Array.isArray(req.body?.history) ? req.body.history.slice(-8) : [];
      if (!audioBase64) {
        return res.status(400).json({ success: false, error: 'audioBase64 mancante.' });
      }
      const result = await services.aiOrchestrator.processAudio({
        audioBase64,
        mimeType,
        prompt,
        humanConfirmed: Boolean(humanConfirmed),
        history
      });
      res.json({ success: result?.success !== false, ...result });
    } catch (error) {
      console.error('[API /api/assistant/audio Error]:', error.message);
      res.status(500).json({ success: false, error: error.message });
    }
  });

  app.post('/api/assistant/comfort-boost', async (req, res) => {
    try {
      const { intent, room, deltaC, text, command, message, humanConfirmed } = req.body || {};
      const cleanIntent = String(intent || '').trim().toLowerCase();
      if (!['cold', 'hot'].includes(cleanIntent)) {
        return res.status(400).json({
          success: false,
          error: 'Parametro intent obbligatorio ("cold" o "hot").'
        });
      }
      const fn = services.handleComfortBoost || require('../assistant').handleComfortBoost;
      const result = await fn({
        intent: cleanIntent,
        deltaC: deltaC !== undefined && deltaC !== null && deltaC !== '' ? Number(deltaC) : null,
        text: text || command || message || '',
        options: { room, humanConfirmed: Boolean(humanConfirmed) }
      });
      res.json({ success: result?.success !== false, ...result });
    } catch (error) {
      console.error('[API /api/assistant/comfort-boost Error]:', error.message);
      res.status(500).json({ success: false, error: error.message });
    }
  });
};
