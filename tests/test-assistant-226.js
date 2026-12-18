const assert = require('node:assert/strict');
const EventEmitter = require('node:events');

const { AIGateway } = require('../src/ai-gateway');
const { AIOrchestrator } = require('../src/ai-orchestrator');
const registerHueAppliancesSpatialRoutes = require('../src/routes/hue-appliances-spatial.routes');

async function testAiGatewayThinkingBudgetAndFallback() {
  const gateway = new AIGateway();
  gateway.getApiKey = () => 'test-dummy-key';
  gateway.acquireQuota = () => ({ allowed: true, model: 'gemini-3.5-flash', role: 'fast', downgraded: false });

  const capturedPayloads = [];
  gateway.httpClient = {
    post: async (url, payload) => {
      capturedPayloads.push({ url, payload: JSON.parse(JSON.stringify(payload)) });
      // Prima chiamata: simula HTTP 400 generico ("Request contains an invalid argument.") con thinkingConfig
      if (capturedPayloads.length === 1) {
        const err = new Error('Request failed with status code 400');
        err.response = {
          status: 400,
          data: { error: { message: 'Request contains an invalid argument.' } }
        };
        throw err;
      }
      // Seconda chiamata sullo stesso modello senza thinkingConfig: successo
      return {
        data: {
          candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }]
        }
      };
    }
  };

  const res = await gateway.generateJSON({
    role: 'fast',
    prompt: 'Test prompt',
    thinkingBudget: 0,
    generationConfig: { temperature: 0.15, maxOutputTokens: 700 }
  });

  assert.equal(capturedPayloads.length, 2, 'Deve ritentare una volta sullo stesso modello dopo HTTP 400');
  assert.equal(capturedPayloads[0].payload.generationConfig.temperature, 0.15);
  assert.equal(capturedPayloads[0].payload.generationConfig.maxOutputTokens, 700);
  assert.equal(capturedPayloads[0].payload.generationConfig.responseMimeType, 'application/json');
  assert.deepEqual(capturedPayloads[0].payload.generationConfig.thinkingConfig, { thinkingBudget: 0 });

  assert.equal(capturedPayloads[1].payload.generationConfig.thinkingConfig, undefined, 'Il retry deve rimuovere thinkingConfig');
  assert.ok(capturedPayloads[1].url.includes('gemini-3.5-flash'), 'Il retry deve avvenire sullo stesso modello');
  assert.deepEqual(res.data, { ok: true });
}

async function testOrchestratorLiveContextAndProgress() {
  const progressEvents = [];
  const fakeGateway = {
    getApiKey: () => 'test-dummy-key',
    generateJSON: async (opts) => {
      assert.equal(opts.thinkingBudget, 0);
      assert.equal(opts.generationConfig.temperature, 0.1);
      assert.equal(opts.generationConfig.maxOutputTokens, 700);
      return {
        data: {
          transcript: 'Accendi presa cucina e dimmi i consumi',
          reply: 'Presa cucina accesa.',
          actions: [{ tool: 'controlMerossPlug', args: { plugName: 'Cucina', on: true } }]
        }
      };
    }
  };

  const orchestrator = new AIOrchestrator({
    aiGateway: fakeGateway,
    evClimateHub: {
      getUnifiedStatus: () => ({
        bosch: { outdoorTemp: 12, zones: [] },
        wallbox: { powerW: 3680, isCharging: true }
      })
    }
  });

  // Inietta dipendenze mock per _buildLiveHomeContext
  orchestrator._dep = (name) => {
    if (name === 'moduleRegistry') return { isEnabled: () => true, isAiToolEnabled: () => true };
    if (name === 'merossEnergy') {
      return {
        getStatus: () => ({
          totalWatts: 0, // Simula bug 0W riportato dal totale Meross
          plugs: [
            { name: 'Forno', isOn: true, powerW: 1200 },
            { name: 'TV', isOn: true, powerW: 150 },
            { name: 'Lavatrice', isOn: false, powerW: 500 }
          ]
        })
      };
    }
    if (name === 'shellyEnergy') {
      return {
        paused: false,
        getTotalPowerW: () => 450
      };
    }
    return null;
  };

  const ctx = orchestrator._buildLiveHomeContext();
  assert.ok(ctx.includes('Energia: totCasa=1800W (Meross=1350W, Shelly=450W, Wallbox=3680W)'), `Contesto energia inatteso: ${ctx}`);

  orchestrator.executeAction = async (act) => ({ tool: act.tool, executed: true });

  const result = await orchestrator.processCommand('Accendi presa cucina', {
    onProgress: (ev) => progressEvents.push(ev)
  });

  assert.equal(result.success, true);
  assert.deepEqual(
    progressEvents.map((e) => e.stage),
    ['context', 'thinking', 'executing']
  );
  assert.equal(progressEvents[2].message, 'Comando presa Meross...');
}

async function testAssistantStreamRouteSse() {
  const routes = {};
  const fakeApp = {
    get: () => {},
    post: (path, handler) => {
      routes[path] = handler;
    },
    put: () => {},
    delete: () => {}
  };

  registerHueAppliancesSpatialRoutes(fakeApp, {
    processAssistantCommand: async (command, opts) => {
      opts.onProgress?.({ stage: 'context', message: 'Leggo lo stato live della casa...' });
      opts.onProgress?.({ stage: 'thinking', message: 'Elaboro la richiesta con Gemini...' });
      return {
        success: true,
        reply: `Risposta per: ${command}`,
        actionsExecuted: []
      };
    }
  });

  const streamHandler = routes['/api/assistant/stream'];
  assert.equal(typeof streamHandler, 'function', 'La route POST /api/assistant/stream deve essere registrata');

  const req = new EventEmitter();
  req.body = { command: 'Stato casa', history: [] };

  const chunks = [];
  const headers = {};
  let ended = false;
  const res = new EventEmitter();
  res.writableEnded = false;
  res.destroyed = false;
  res.setHeader = (k, v) => { headers[k.toLowerCase()] = v; };
  res.flushHeaders = () => {};
  res.write = (chunk) => { chunks.push(String(chunk)); };
  res.end = () => {
    ended = true;
    res.writableEnded = true;
  };

  // Simula Node 20: req 'close' dopo parsing body non deve bloccare gli eventi SSE
  req.emit('close');
  await streamHandler(req, res);

  assert.equal(headers['content-type'], 'text/event-stream; charset=utf-8');
  assert.equal(ended, true);

  const rawSse = chunks.join('');
  assert.ok(rawSse.includes('event: status\n'), 'Deve emettere eventi status');
  assert.ok(rawSse.includes('event: done\n'), 'Deve emettere evento done');

  const blocks = rawSse.trim().split('\n\n');
  const parsedBlocks = blocks.map((b) => {
    const evLine = b.split('\n').find((l) => l.startsWith('event:'));
    const dataLine = b.split('\n').find((l) => l.startsWith('data:'));
    return {
      event: evLine.slice(6).trim(),
      data: JSON.parse(dataLine.slice(5).trim())
    };
  });

  assert.equal(parsedBlocks[0].event, 'status');
  assert.equal(parsedBlocks[0].data.stage, 'context');
  assert.equal(parsedBlocks[1].event, 'status');
  assert.equal(parsedBlocks[1].data.stage, 'thinking');
  assert.equal(parsedBlocks[2].event, 'done');
  assert.equal(parsedBlocks[2].data.success, true);
  assert.equal(parsedBlocks[2].data.reply, 'Risposta per: Stato casa');
}

(async () => {
  await testAiGatewayThinkingBudgetAndFallback();
  console.log('PASS testAiGatewayThinkingBudgetAndFallback');
  await testOrchestratorLiveContextAndProgress();
  console.log('PASS testOrchestratorLiveContextAndProgress');
  await testAssistantStreamRouteSse();
  console.log('PASS testAssistantStreamRouteSse');
  console.log('ALL #226 TESTS PASSED');
  process.exit(0);
})();
