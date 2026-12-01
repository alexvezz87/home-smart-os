const aiGateway = require('./ai-gateway');
const evClimateHub = require('./ev-climate-hub');
const mcp = require('./google-home-mcp');
const geminiVision = require('./gemini-vision');
const securitySystem = require('./security-system');
const hueLocal = require('./hue-local');
const eventLogger = require('./event-logger');
const githubAssistant = require('./github-assistant');

function unwrapJsonResult(res) {
  if (!res) return {};
  if (res.data && typeof res.data === 'object') return res.data;
  if (typeof res === 'object') return res;
  return {};
}

class AIOrchestrator {
  constructor(deps = {}) {
    this.aiGateway = deps.aiGateway || aiGateway;
    this.evClimateHub = deps.evClimateHub || evClimateHub;
    this.mcp = deps.mcp || mcp;
    this.geminiVision = deps.geminiVision || geminiVision;
    this.securitySystem = deps.securitySystem || securitySystem;
    this.hueLocal = deps.hueLocal || hueLocal;
    this.githubAssistant = deps.githubAssistant || githubAssistant;
    this._deps = deps;
  }

  _dep(name, modPath) {
    if (this._deps[name]) return this._deps[name];
    try {
      return require(modPath);
    } catch (_) {
      return null;
    }
  }

  _buildLiveHomeContext() {
    const lines = [];

    // 1. Presenza & Sicurezza
    try {
      const iliadbox = this._dep('iliadboxClient', './iliadbox-client');
      const p = iliadbox?.getPresenceState?.() || {};
      const sec = this.securitySystem?.getStatus?.() || {};
      const alexSt = p.alex?.status || 'n/d';
      const cinziaSt = p.cinzia?.status || 'n/d';
      lines.push(`Presenza: Alex=${alexSt}, Cinzia=${cinziaSt}; Allarme=${sec.mode || 'n/d'}`);
    } catch (_) {}

    // 2. Clima Bosch & Meteo
    try {
      const unified = this.evClimateHub?.getUnifiedStatus?.() || {};
      const bosch = unified.bosch || {};
      const opt = this._dep('climateOptimizer', './climate-optimizer');
      const optStatus = opt?.getStatus?.() || {};
      const weatherTemp = optStatus.metrics?.weatherSummary?.outdoorTemp ?? bosch.outdoorTemp;
      const zones = Array.isArray(bosch.zones) ? bosch.zones : [];
      const zStr = zones
        .slice(0, 9)
        .map((z) => `${z.name || z.id}:${z.tempActual ?? '--'}°/${z.tempSetpoint ?? '--'}°`)
        .join(', ');
      lines.push(`Clima(${weatherTemp != null ? `Ext ${weatherTemp}°C` : 'Ext n/d'}): ${zStr || 'n/d'}`);
    } catch (_) {}

    // 3. Split Haier
    try {
      const haier = this._dep('haierAc', './haier-ac');
      const units = haier?.getStatus?.()?.units || [];
      if (units.length > 0) {
        const uStr = units
          .map((u) => `${u.id}:${u.isOn ? `ON(${u.mode || 'auto'} ${u.targetTemperature ?? '--'}° fan:${u.fanSpeed || 'auto'}${u.quiet ? ',quiet' : ''})` : 'OFF'}`)
          .join(', ');
        lines.push(`HaierAC: ${uStr}`);
      }
    } catch (_) {}

    // 4. Energia 3kW, Prese Meross & Zona Cinema
    try {
      const meross = this._dep('merossEnergy', './meross-energy');
      const mStatus = meross?.getStatus?.() || {};
      const plugs = Array.isArray(mStatus.plugs) ? mStatus.plugs : [];
      const onPlugs = plugs.filter((pl) => pl.isOn).map((pl) => `${pl.name}(${Math.round(pl.powerW || 0)}W)`);
      const tvPlug = plugs.find((pl) => String(pl.name || '').toLowerCase().includes('televisione'));
      const syncBox = this._dep('hueSyncBox', './hue-sync-box')?.getState?.() || {};
      const sb = this._dep('samsungSoundbar', './samsung-soundbar')?.getState?.() || {};
      const stTv = this._dep('smartthings', './smartthings')?.getTvState?.() || {};
      const localTv = this._dep('samsungTvLocal', './samsung-tv-local')?.getState?.() || {};
      const tvLabel = localTv.configured
        ? (localTv.isOn ? 'ON(Tizen/HDMI1)' : 'Standby')
        : (stTv.configured ? (stTv.isOn ? `ON(${stTv.pictureMode || 'std'}, ${stTv.inputSource || 'HDMI'})` : 'OFF') : 'n/d');
      lines.push(`Energia: tot=${Math.round(mStatus.totalPowerW || 0)}W, PreseON=[${onPlugs.slice(0, 6).join(', ') || 'nessuna'}]`);
      lines.push(
        `Cinema: PresaTV=${tvPlug ? (tvPlug.isOn ? `ON(${Math.round(tvPlug.powerW || 0)}W)` : 'OFF') : 'n/d'}, ` +
        `SamsungTV=${tvLabel}, ` +
        `SyncBox=${syncBox.syncActive ? `ON(${syncBox.mode || 'video'})` : 'OFF'}, ` +
        `Soundbar=${sb.isOn ? `ON(vol ${sb.volumePct ?? '--'}%${sb.muted ? ' muto' : ''}${sb.soundMode ? `, ${sb.soundMode}` : ''}${sb.nightMode ? ', Notte' : ''})` : 'OFF'}`
      );
    } catch (_) {}

    // 5. Luci Hue & Aria/Elettrodomestici
    try {
      const lights = Array.isArray(this.hueLocal?.lights) ? this.hueLocal.lights : [];
      const onLights = lights.filter((l) => l.isOn).map((l) => l.name).slice(0, 8);
      const sensor = this.hueLocal?.motionSensor || {};
      const dyson = this._dep('dysonPurifier', './dyson-purifier')?.getStatus?.() || {};
      const thinq = this._dep('lgThinq', './lg-thinq')?.getStatus?.() || {};
      const printer = this._dep('pantumPrinter', './pantum-printer')?.getStatus?.() || {};
      lines.push(
        `Casa: LuciON=[${onLights.join(', ') || 'nessuna'}], ` +
        `Corridoio=${sensor.temperature ?? '--'}°C/${sensor.lux ?? '--'}lx, ` +
        `Dyson=${dyson.isOn ? `ON(PM2.5:${dyson.pm25 ?? '--'},vel:${dyson.speed ?? '--'})` : 'OFF'}, ` +
        `Lavastoviglie=${thinq.dishwasher?.statusLabel || 'n/d'}, Asciugatrice=${thinq.dryer?.statusLabel || 'n/d'}, ` +
        `Stampante=${printer.tonerPercent != null ? `toner ${printer.tonerPercent}%` : (printer.statusLabel || 'n/d')}`
      );
    } catch (_) {}

    // 6. Mobilità Volvo & Wallbox
    try {
      const unified = this.evClimateHub?.getUnifiedStatus?.() || {};
      const v = unified.volvo || {};
      const wb = unified.wallbox || {};
      lines.push(
        `Mobilita: Volvo(SoC=${v.batteryPercent ?? '--'}%, ${v.rangeKm ?? '--'}km, ${v.chargingStatus || 'n/d'}), ` +
        `Wallbox(${wb.status || (wb.isCharging ? 'charging' : 'idle')}, ${wb.powerKw ?? 0}kW, ${wb.currentLimitA ?? '--'}A)`
      );
    } catch (_) {}

    // 7. Calendario
    try {
      const cal = this._dep('calendarHub', './calendar-hub');
      const agenda = cal?.formatAgendaText?.({ days: 2, html: false });
      if (agenda && !/nessun evento/i.test(agenda)) {
        lines.push(`Agenda: ${String(agenda).replace(/\s+/g, ' ').slice(0, 220)}`);
      }
    } catch (_) {}

    return lines.join('\n').slice(0, 1500);
  }

  _buildSystemPrompt(extraPrompt = '', history = []) {
    let hueSummary = '';
    try {
      if (this.hueLocal && typeof this.hueLocal.getVoiceCatalog === 'function') {
        const cat = this.hueLocal.getVoiceCatalog();
        const rooms = (cat.rooms || []).join(', ');
        const sceneNames = Array.from(new Set((cat.scenes || []).map((s) => s.name))).slice(0, 40).join(', ');
        const lightNames = (cat.lights || []).map((l) => l.name).slice(0, 30).join(', ');
        const effects = (cat.effects || []).join(', ');
        if (rooms || sceneNames || lightNames) {
          hueSummary =
            `Catalogo Philips Hue sincronizzato:\n` +
            `- Stanze Hue: ${rooms || 'n/d'}\n` +
            `- Scene Hue: ${sceneNames || 'n/d'}\n` +
            `- Luci Hue: ${lightNames || 'n/d'}\n` +
            `- Effetti Hue: ${effects}\n`;
        }
      }
    } catch (_) {}

    const liveContext = this._buildLiveHomeContext();
    const cleanHistory = Array.isArray(history) ? history.slice(-8) : [];
    const historyBlock = cleanHistory.length > 0
      ? `Cronologia recente chat:\n` +
        cleanHistory.map((m) => `- ${m.role === 'assistant' ? 'Bot' : 'Utente'}: ${String(m.text || '').slice(0, 220)}`).join('\n') + `\n`
      : '';

    return (
      `Sei Smart Home Bot 2.0, il cervello orchestratore conversazionale di Home Smart OS (casa di Alex e Cinzia). ` +
      `Interpreta il comando o la domanda dell'utente (testo o audio) usando lo stato live della casa e restituisci una risposta concisa in italiano e le eventuali azioni.\n` +
      `Regole chiave:\n` +
      `- Per domande informative (temperature, consumi, stato auto, prese, calendario, ecc.), rispondi direttamente usando lo stato live con "actions": [].\n` +
      `- Usa "githubIssues" (action "create" o "comment") SOLO quando l'utente chiede esplicitamente di segnare/aprire/salvare un'idea, issue, bug o nota su GitHub.\n` +
      `Stato Live Casa:\n${liveContext}\n` +
      `Strumenti disponibili:\n` +
      `1. controlBoschClimate: { action: "query"|"set_temp"|"set_mode"|"baby_comfort"|"boost_dhw", zone: "salone"|"cucina"|"camera da letto"|"cameretta"|"bagno cinzia"|"bagno alex"|"cabina armadio"|"ingresso"|"corridoio"|"zn1", temperature: number, mode: "clock"|"manual" }\n` +
      `2. controlVolvo: { action: "query"|"climatization_start"|"climatization_stop"|"lock"|"unlock"|"flash"|"honk" }\n` +
      `3. controlWallbox: { action: "query"|"start"|"stop"|"set_current"|"toggle_load_balance", amps: number }\n` +
      `4. controlLightsAndPlugs: { action: "turn_on_room"|"turn_off_room"|"set_room_brightness"|"toggle_device"|"all_off", room: string, device: string, brightness: number, on: boolean }\n` +
      `5. analyzeCameraScene: { camera: "salone"|"letto"|"baby", prompt: string }\n` +
      `6. activateHueScene: { sceneName: string, roomName: string, dynamic: boolean }\n` +
      `7. setHueLightEffect: { effect: string, roomName: string, lightName: string }\n` +
      `8. setHueColorOrBrightness: { targetName: string, roomName: string, lightName: string, brightness: number, colorName: string, kelvin: number, hex: string }\n` +
      `9. controlHaierAc: { unit: "salone"|"cameretta", power: boolean, mode: "heat"|"cool"|"dry"|"fan"|"auto", targetTemperature: number, fanSpeed: "auto"|"min"|"mid"|"max", quiet: boolean, swing: boolean|"vertical"|"off" }\n` +
      `10. controlCinemaAndSyncBox: { action: "cinema_on"|"cinema_off"|"sync_start"|"sync_stop"|"set_mode", mode: "video"|"music"|"game", intensity: "subtle"|"moderate"|"high"|"intense", hdmiSource: "input1"|"input2"|"input3"|"input4" }\n` +
      `11. controlSoundbar: { power: boolean, volumePct: number, muted: boolean, stopCast: boolean, soundMode: "standard"|"surround"|"game"|"adaptive sound", inputSource: string, nightMode: boolean, voiceEnhancement: boolean, wooferLevel: number, profile: "cinema"|"night"|"standard" }\n` +
      `12. controlDyson: { power: boolean, autoMode: boolean, nightMode: boolean, speed: number, oscillation: boolean }\n` +
      `13. controlMerossPlug: { name: string, on: boolean }\n` +
      `14. triggerComfortBoost: { intent: "cold"|"hot", room: string, deltaC: number }\n` +
      `15. controlSpatialZone: { zoneId: "cinema_tv"|"angolo_lettura"|"isola_divano"|"lato_cinzia"|"lato_alex"|"studio_focus", chandelier: "giunone"|"eglo", chandelierMode: "off"|"eco1"|"eco2"|"full" }\n` +
      `16. speakOnNest: { room: string, text: string }\n` +
      `17. githubIssues: { action: "list"|"create"|"comment", title: string, body: string, category: "idea"|"feature"|"enhancement"|"bug"|"refactor"|"chore", issueNumber: number, comment: string }\n` +
      `18. controlSamsungTv: { power: boolean, pictureMode: string, inputSource: string, volumePct: number, muted: boolean, coordinatedShutdown: boolean }\n` +
      hueSummary +
      historyBlock +
      (extraPrompt ? `Contesto aggiuntivo: ${extraPrompt}\n` : '') +
      `Restituisci ESCLUSIVAMENTE JSON valido:\n` +
      `{"transcript":"...","reply":"...","actions":[{"tool":"...","args":{}}]}`
    );
  }

  async executeAction(actionObj = {}, { humanConfirmed = false } = {}) {
    const tool = actionObj.tool;
    const args = actionObj.args || {};

    if (tool === 'controlBoschClimate') {
      const act = args.action || 'query';
      if (act === 'set_temp') {
        const guard = this.aiGateway.validateHardwareAction({
          action: 'climate:set_temp',
          value: Number(args.temperature)
        });
        if (guard && guard.allowed === false) {
          return { tool, blocked: true, reason: guard.reason };
        }
        const finalTemp = guard?.finalValue ?? Number(args.temperature);
        try {
          await this.evClimateHub.setBoschZoneSetpoint(args.zone || 'zn1', finalTemp);
        } catch (err) {
          if (!String(err.message || '').includes('non conness')) throw err;
        }
        return { tool, action: act, zone: args.zone || 'zn1', temperature: finalTemp, clamped: Boolean(guard?.clamped) };
      }
      if (act === 'baby_comfort' && typeof this.evClimateHub.applyBabyComfortProfile === 'function') {
        const res = await this.evClimateHub.applyBabyComfortProfile({});
        return { tool, action: act, result: res };
      }
      if (act === 'set_mode') {
        const modeVal = args.mode || 'clock';
        let res = null;
        if (typeof this.evClimateHub.controlBosch === 'function') {
          res = await this.evClimateHub.controlBosch('set_mode', modeVal, { zoneId: args.zone || 'zn1' });
        } else if (typeof this.evClimateHub.setBoschMode === 'function') {
          res = await this.evClimateHub.setBoschMode(modeVal);
        }
        return { tool, action: act, mode: modeVal, result: res };
      }
      if (act === 'boost_dhw') {
        let res = null;
        if (typeof this.evClimateHub.controlBosch === 'function') {
          res = await this.evClimateHub.controlBosch('boost_dhw');
        } else if (typeof this.evClimateHub.boostBoschDhw === 'function') {
          res = await this.evClimateHub.boostBoschDhw();
        }
        return { tool, action: act, result: res };
      }
      const status = this.evClimateHub.getUnifiedStatus ? this.evClimateHub.getUnifiedStatus() : {};
      return { tool, action: 'query', bosch: status.bosch || null };
    }

    if (tool === 'controlVolvo') {
      const act = args.action || 'query';
      if (act === 'unlock') {
        const guard = this.aiGateway.validateHardwareAction({
          action: 'volvo:unlock',
          humanConfirmed: Boolean(humanConfirmed)
        });
        if (guard && guard.allowed === false) {
          return { tool, action: act, blocked: true, requiresConfirmation: true, reason: guard.reason };
        }
      }
      if (act === 'query') {
        const status = this.evClimateHub.getUnifiedStatus ? this.evClimateHub.getUnifiedStatus() : {};
        return { tool, action: 'query', volvo: status.volvo || null };
      }
      if (typeof this.evClimateHub.controlVolvo === 'function') {
        const res = await this.evClimateHub.controlVolvo(act);
        return { tool, action: act, result: res };
      }
      return { tool, action: act, ok: true };
    }

    if (tool === 'controlWallbox') {
      const act = args.action || 'query';
      if (act === 'set_current') {
        const guard = this.aiGateway.validateHardwareAction({
          action: 'wallbox:set_amperage',
          value: Number(args.amps)
        });
        if (guard && guard.allowed === false) {
          return { tool, blocked: true, reason: guard.reason };
        }
        const finalAmps = guard?.finalValue ?? Number(args.amps);
        if (typeof this.evClimateHub.controlWallbox === 'function') {
          await this.evClimateHub.controlWallbox('set_current', finalAmps);
        }
        return { tool, action: act, amps: finalAmps, clamped: Boolean(guard?.clamped) };
      }
      if (act === 'query') {
        const status = this.evClimateHub.getUnifiedStatus ? this.evClimateHub.getUnifiedStatus() : {};
        return { tool, action: 'query', wallbox: status.wallbox || null };
      }
      if (typeof this.evClimateHub.controlWallbox === 'function') {
        const res = await this.evClimateHub.controlWallbox(act, args.amps);
        return { tool, action: act, result: res };
      }
      return { tool, action: act, ok: true };
    }

    if (tool === 'controlLightsAndPlugs') {
      const act = args.action || 'all_off';
      if (act === 'all_off') {
        if (typeof this.mcp.turnOffAllLights === 'function') {
          await this.mcp.turnOffAllLights();
        } else if (typeof this.mcp.setAllLightsPower === 'function') {
          await this.mcp.setAllLightsPower(false);
        }
        return { tool, action: act };
      }
      if (act === 'turn_on_room') {
        await this.mcp.setRoomPower(args.room, true);
        return { tool, action: act, room: args.room };
      }
      if (act === 'turn_off_room') {
        await this.mcp.setRoomPower(args.room, false);
        return { tool, action: act, room: args.room };
      }
      if (act === 'set_room_brightness') {
        await this.mcp.setRoomBrightness(args.room, Number(args.brightness));
        return { tool, action: act, room: args.room, brightness: args.brightness };
      }
      if (act === 'toggle_device') {
        await this.mcp.toggleDevice(args.device, Boolean(args.on));
        return { tool, action: act, device: args.device };
      }
    }

    if (tool === 'analyzeCameraScene') {
      const res = await this.geminiVision.analyzeTemporalSequence(
        args.camera || 'salone',
        args.prompt || '',
        this.securitySystem,
        { frameCount: 3, intervalMs: 1000, triggerSource: 'assistant' }
      );
      return { tool, analysis: res.analysis, structured: res.structured || null };
    }

    if (tool === 'activateHueScene') {
      const res = await this.hueLocal.activateSceneByName(
        args.sceneName,
        args.roomName || null,
        Boolean(args.dynamic ?? args.isDynamic)
      );
      return { tool, result: res };
    }

    if (tool === 'setHueLightEffect') {
      const res = await this.hueLocal.setEffect({
        effect: args.effect,
        roomName: args.roomName || null,
        lightName: args.lightName || null
      });
      return { tool, result: res };
    }

    if (tool === 'setHueColorOrBrightness') {
      const res = await this.hueLocal.setColorOrBrightness({
        targetName: args.targetName || null,
        roomName: args.roomName || null,
        lightName: args.lightName || null,
        brightness: args.brightness !== undefined ? Number(args.brightness) : null,
        colorName: args.colorName || null,
        kelvin: args.kelvin !== undefined ? Number(args.kelvin) : null,
        hex: args.hex || null
      });
      return { tool, result: res };
    }

    if (tool === 'controlHaierAc') {
      const haier = this._dep('haierAc', './haier-ac');
      const unitId = String(args.unit || 'salone').toLowerCase();
      const patch = {};
      if (typeof args.power === 'boolean') patch.power = args.power;
      if (args.mode) patch.mode = String(args.mode).toLowerCase();
      if (args.targetTemperature !== undefined) patch.targetTemperature = Number(args.targetTemperature);
      if (args.fanSpeed) patch.fanSpeed = String(args.fanSpeed).toLowerCase();
      if (typeof args.quiet === 'boolean') patch.quiet = args.quiet;
      if (args.swing !== undefined) patch.swing = args.swing;
      const res = await haier.controlUnit(unitId, patch);
      return { tool, unit: unitId, patch, result: res };
    }

    if (tool === 'controlCinemaAndSyncBox') {
      const se = this._dep('spatialEngine', './spatial-engine');
      const sb = this._dep('hueSyncBox', './hue-sync-box');
      const act = args.action || 'cinema_on';
      if (act === 'cinema_on') {
        return { tool, action: act, result: await se.activateMicroZone('cinema_tv') };
      }
      if (act === 'cinema_off') {
        return { tool, action: act, result: await se.deactivateCinemaMode() };
      }
      if (act === 'sync_start') {
        return { tool, action: act, result: await sb.startSync({ mode: args.mode || 'video' }) };
      }
      if (act === 'sync_stop') {
        return { tool, action: act, result: await sb.stopSync() };
      }
      const patch = {};
      if (args.mode) patch.mode = args.mode;
      if (args.intensity) patch.intensity = args.intensity;
      if (args.hdmiSource) patch.hdmiSource = args.hdmiSource;
      return { tool, action: act, result: await sb.control(patch) };
    }

    if (tool === 'controlSoundbar') {
      const soundbar = this._dep('samsungSoundbar', './samsung-soundbar');
      const patch = {};
      if (typeof args.power === 'boolean') patch.power = args.power;
      if (args.volumePct !== undefined) patch.volumePct = Number(args.volumePct);
      if (typeof args.muted === 'boolean') patch.muted = args.muted;
      if (typeof args.stopCast === 'boolean') patch.stopCast = args.stopCast;
      if (typeof args.soundMode === 'string') patch.soundMode = args.soundMode;
      if (typeof args.inputSource === 'string') patch.inputSource = args.inputSource;
      if (typeof args.nightMode === 'boolean') patch.nightMode = args.nightMode;
      if (typeof args.voiceEnhancement === 'boolean') patch.voiceEnhancement = args.voiceEnhancement;
      if (args.wooferLevel !== undefined) patch.wooferLevel = Number(args.wooferLevel);
      if (typeof args.profile === 'string') patch.profile = args.profile;
      const res = await soundbar.control(patch);
      return { tool, patch, result: res };
    }

    if (tool === 'controlSamsungTv') {
      if (args.coordinatedShutdown === true) {
        const se = this._dep('spatialEngine', './spatial-engine');
        return { tool, action: 'coordinated_shutdown', result: await se.shutdownEntertainmentArea('ai_orchestrator') };
      }
      const localTv = this._dep('samsungTvLocal', './samsung-tv-local');
      if (localTv?.getState?.()?.configured && !args.pictureMode && (typeof args.power === 'boolean' || args.switchToGoogleTv || args.key || args.inputSource === 'HDMI1')) {
        const patch = {};
        if (typeof args.power === 'boolean') patch.power = args.power;
        if (args.switchToGoogleTv || args.inputSource === 'HDMI1') patch.switchToGoogleTv = true;
        if (typeof args.key === 'string') patch.key = args.key;
        return { tool, patch, result: await localTv.control(patch) };
      }
      const st = this._dep('smartthings', './smartthings');
      const patch = {};
      if (typeof args.power === 'boolean') patch.power = args.power;
      if (typeof args.pictureMode === 'string') patch.pictureMode = args.pictureMode;
      if (typeof args.inputSource === 'string') patch.inputSource = args.inputSource;
      if (args.volumePct !== undefined) patch.volumePct = Number(args.volumePct);
      if (typeof args.muted === 'boolean') patch.muted = args.muted;
      return { tool, patch, result: await st.controlTv(patch) };
    }

    if (tool === 'controlDyson') {
      const dyson = this._dep('dysonPurifier', './dyson-purifier');
      const results = [];
      if (typeof args.power === 'boolean' && typeof dyson.setPower === 'function') results.push(await dyson.setPower(args.power));
      if (typeof args.autoMode === 'boolean' && typeof dyson.setAutoMode === 'function') results.push(await dyson.setAutoMode(args.autoMode));
      if (typeof args.nightMode === 'boolean' && typeof dyson.setNightMode === 'function') results.push(await dyson.setNightMode(args.nightMode));
      if (args.speed !== undefined && typeof dyson.setSpeed === 'function') results.push(await dyson.setSpeed(Number(args.speed)));
      if (typeof args.oscillation === 'boolean' && typeof dyson.setOscillation === 'function') results.push(await dyson.setOscillation(args.oscillation));
      return { tool, results };
    }

    if (tool === 'controlMerossPlug') {
      const meross = this._dep('merossEnergy', './meross-energy');
      const res = await meross.togglePlugByName(args.name, Boolean(args.on));
      return { tool, name: args.name, on: Boolean(args.on), result: res };
    }

    if (tool === 'triggerComfortBoost') {
      const cb = this._deps.handleComfortBoost || this._dep('assistant', './assistant')?.handleComfortBoost;
      const res = await cb({
        intent: args.intent === 'hot' ? 'hot' : 'cold',
        deltaC: args.deltaC ?? null,
        options: {
          room: args.room || null,
          parametric: Boolean(args.room),
          allLivedRooms: !args.room,
          source: 'ai_orchestrator'
        }
      });
      return { tool, result: res };
    }

    if (tool === 'controlSpatialZone') {
      const se = this._dep('spatialEngine', './spatial-engine');
      if (args.chandelier && args.chandelierMode) {
        return { tool, result: await se.setChandelierMode(args.chandelier, args.chandelierMode) };
      }
      if (args.zoneId) {
        return { tool, result: await se.activateMicroZone(args.zoneId) };
      }
      return { tool, skipped: true, reason: 'missing_zone_or_chandelier' };
    }

    if (tool === 'speakOnNest') {
      const nc = this._dep('nestCaster', './nest-caster');
      const res = await nc.speak(String(args.text || ''), { roomName: args.room || 'Salone' });
      return { tool, room: args.room || 'Salone', result: res };
    }

    if (tool === 'githubIssues') {
      const gh = this.githubAssistant;
      const act = args.action || 'list';
      if (!gh.isConfigured()) {
        return { tool, action: act, error: 'GITHUB_TOKEN non configurato.' };
      }
      if (act === 'list') {
        const issues = await gh.listOpenIssues({ limit: 10 });
        return { tool, action: act, issues };
      }
      if (act === 'create') {
        const created = await gh.createIssue({
          title: args.title,
          body: args.body || '',
          category: args.category || 'idea'
        });
        return { tool, action: act, githubResult: created };
      }
      if (act === 'comment') {
        const commented = await gh.commentOnIssue({
          issueNumber: args.issueNumber,
          comment: args.comment || args.body || ''
        });
        return { tool, action: act, githubResult: commented };
      }
      return { tool, skipped: true, reason: 'unknown_github_action' };
    }

    return { tool, skipped: true, reason: 'unknown_tool' };
  }

  async _runActions(actions = [], { humanConfirmed = false } = {}) {
    const actionsExecuted = [];
    let requiresConfirmation = false;
    for (const act of Array.isArray(actions) ? actions : []) {
      try {
        const res = await this.executeAction(act, { humanConfirmed });
        if (res.requiresConfirmation) requiresConfirmation = true;
        actionsExecuted.push(res);
      } catch (err) {
        actionsExecuted.push({ tool: act?.tool || 'unknown', error: err.message });
      }
    }
    return { actionsExecuted, requiresConfirmation };
  }

  async processCommand(input, { humanConfirmed = false, history = [] } = {}) {
    if (!this.aiGateway.getApiKey()) {
      return {
        success: false,
        reply: 'Chiave Gemini API non configurata per l\'orchestratore AI.'
      };
    }

    const parts = [
      { text: this._buildSystemPrompt('', history) },
      { text: `Comando utente: "${String(input || '')}"` }
    ];

    const res = await this.aiGateway.generateJSON({
      role: 'fast',
      taskName: 'assistant_orchestrator',
      parts,
      generationConfig: { temperature: 0.1, maxOutputTokens: 700 }
    });

    const data = unwrapJsonResult(res);
    const { actionsExecuted, requiresConfirmation } = await this._runActions(data.actions, { humanConfirmed });
    const ghExec = actionsExecuted.find((a) => a.tool === 'githubIssues' && a.githubResult?.url);
    const githubResult = ghExec?.githubResult || null;
    let reply = requiresConfirmation
      ? 'Per motivi di sicurezza lo sblocco della Volvo EX30 richiede conferma esplicita.'
      : (data.reply || 'Comando elaborato.');
    if (githubResult && !reply.includes(githubResult.url)) {
      const issueId = githubResult.number || githubResult.issueNumber;
      reply = `${reply} (#${issueId}: ${githubResult.url})`;
    }

    eventLogger.log('assistant', `[AI Orchestrator] ${reply}`, { source: 'AI Orchestrator' });

    return {
      success: !requiresConfirmation,
      transcript: data.transcript || String(input || ''),
      reply,
      actionsExecuted,
      requiresConfirmation,
      ...(githubResult ? { githubResult } : {})
    };
  }

  async processAudio({ audioBase64, mimeType = 'audio/webm', prompt = '', humanConfirmed = false, history = [] } = {}) {
    if (!audioBase64) {
      return { success: false, reply: 'Nessun dato audio ricevuto.' };
    }
    if (!this.aiGateway.getApiKey()) {
      return { success: false, reply: 'Chiave Gemini API non configurata per elaborare l\'audio.' };
    }

    const cleanBase64 = String(audioBase64).replace(/^data:audio\/[^;]+;base64,/, '');
    const parts = [
      { text: this._buildSystemPrompt(prompt, history) },
      { inlineData: { mimeType, data: cleanBase64 } }
    ];

    const res = await this.aiGateway.generateJSON({
      role: 'fast',
      taskName: 'assistant_audio',
      parts,
      generationConfig: { temperature: 0.1, maxOutputTokens: 700 }
    });

    const data = unwrapJsonResult(res);
    const { actionsExecuted, requiresConfirmation } = await this._runActions(data.actions, { humanConfirmed });
    const ghExec = actionsExecuted.find((a) => a.tool === 'githubIssues' && a.githubResult?.url);
    const githubResult = ghExec?.githubResult || null;
    let reply = requiresConfirmation
      ? 'Per motivi di sicurezza lo sblocco della Volvo EX30 richiede conferma esplicita.'
      : (data.reply || 'Comando vocale eseguito.');
    if (githubResult && !reply.includes(githubResult.url)) {
      const issueId = githubResult.number || githubResult.issueNumber;
      reply = `${reply} (#${issueId}: ${githubResult.url})`;
    }

    eventLogger.log('assistant', `[AI Audio] "${data.transcript || ''}" -> ${reply}`, { source: 'AI Orchestrator' });

    return {
      success: !requiresConfirmation,
      transcript: data.transcript || '',
      reply,
      actionsExecuted,
      requiresConfirmation,
      ...(githubResult ? { githubResult } : {})
    };
  }
}

const orchestrator = new AIOrchestrator();
orchestrator.AIOrchestrator = AIOrchestrator;
module.exports = orchestrator;
