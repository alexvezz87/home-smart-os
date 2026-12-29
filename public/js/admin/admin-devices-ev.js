Object.assign(window.AdminManager.prototype, {
  renderLightsPane(data) {
    const modOn = (id) => (typeof window.isModuleEnabled === 'function' ? window.isModuleEnabled(id) : true);
    const lightPins = (data.spatial?.pins || []).filter(p => p.category === 'light' || p.category === 'chandelier');
    const onCount = lightPins.filter(p => p.isOn).length;

    const hueMarkup = modOn('hue_lights') ? `
      <div data-admin-card="hue-bridge" class="glass-card rounded-2xl p-6 border border-slate-800 space-y-6 transition-all">
        
        <!-- Header Sezione & Stato Hue -->
        <div class="flex items-center justify-between flex-wrap gap-4 border-b border-slate-800 pb-4">
          <div class="flex items-center gap-3">
            <div class="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-300 border border-amber-500/30 flex items-center justify-center text-2xl shadow-lg shadow-amber-500/10">
              <i class="fa-solid fa-lightbulb"></i>
            </div>
            <div>
              <div class="flex items-center gap-2">
                <h3 class="text-base font-bold text-white tracking-tight">Philips Hue Bridge LAN (REST v2)</h3>
                <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center gap-1.5">
                  <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>Connesso (192.168.1.18)
                </span>
              </div>
              <p class="text-xs text-slate-400">Comunicazione locale a zero latenza su rete domestica · 25 luci e lampadari multi-bulbo</p>
            </div>
          </div>

          <div class="flex items-center gap-2 flex-wrap">
            <button id="btn-hue-pair" onclick="window.adminManager.pairHueBridge()"
                    class="px-3.5 py-2 rounded-xl text-xs font-bold bg-amber-600 hover:bg-amber-500 text-white shadow-md shadow-amber-600/20 border border-amber-500 transition-all flex items-center gap-2 active:scale-95"
                    title="Associa il Bridge Philips Hue premendo il tasto rotondo sul dispositivo fisico">
              <i class="fa-solid fa-link"></i>
              <span>Associa Bridge (Link Button)</span>
            </button>
          </div>
        </div>

        <!-- Parametri di Configurazione LAN -->
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1">
            <span class="text-[10px] text-slate-400 uppercase font-semibold">Indirizzo IP Bridge LAN</span>
            <div class="text-base font-bold text-white font-mono">192.168.1.18</div>
            <div class="text-[10.5px] text-emerald-400">Porta 443 HTTPS / Clip v2</div>
          </div>

          <div class="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1">
            <span class="text-[10px] text-slate-400 uppercase font-semibold">Punti Luce Attivi</span>
            <div class="text-base font-bold text-amber-300 font-mono">${onCount} / ${lightPins.length} accesi</div>
            <div class="text-[10.5px] text-slate-400">Controllo sincrono 0-100%</div>
          </div>

          <div class="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1">
            <span class="text-[10px] text-slate-400 uppercase font-semibold">Latenza Locale</span>
            <div class="text-base font-bold text-emerald-400 font-mono">&lt; 15 ms</div>
            <div class="text-[10.5px] text-slate-400">Zero dipendenza da cloud esterni</div>
          </div>
        </div>

        <!-- Lampadari Multi-Bulbo Speciali -->
        <div class="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-3">
          <div class="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-2">
            <i class="fa-solid fa-wand-magic-sparkles text-amber-400"></i>
            <span>Lampadari Multi-Bulbo Sincronizzati</span>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div class="p-3 rounded-lg bg-slate-950/80 border border-slate-800 space-y-1">
              <div class="flex items-center justify-between text-xs font-bold text-white">
                <span>Lampadario Salotto (3 Bulbi)</span>
                <span class="text-amber-400 font-mono text-[11px]">Pin #20</span>
              </div>
              <p class="text-[11px] text-slate-400">Bulbi sincronizzati: <em>Salotto 1, Salotto 2, Salotto 3</em> con dimmer unificato e accensione progressiva.</p>
            </div>

            <div class="p-3 rounded-lg bg-slate-950/80 border border-slate-800 space-y-1">
              <div class="flex items-center justify-between text-xs font-bold text-white">
                <span>Lampadario Camera da Letto (4 Bulbi)</span>
                <span class="text-amber-400 font-mono text-[11px]">Pin #1</span>
              </div>
              <p class="text-[11px] text-slate-400">Bulbi sincronizzati: <em>Camera 1, Camera 2, Camera 3, Camera 4</em> con controllo luminosità e temperatura colore.</p>
            </div>
          </div>
        </div>

        <!-- Sensore Corridoio Hue (SSE Real-Time) -->
        ${(() => {
          const sPin = (data.spatial?.pins || []).find(p => p.category === 'sensor' || p.pin === 8) || {};
          const sensVal = Number(sPin.sensitivity ?? 2);
          const enabledVal = sPin.enabled !== false;
          const nightTrailVal = sPin.nightTrailEnabled !== false;
          return `
            <div data-admin-card="hue-sensor" class="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-3 transition-all">
              <div class="flex items-center justify-between flex-wrap gap-2 border-b border-slate-800 pb-2">
                <div class="flex items-center gap-2">
                  <i class="fa-solid fa-rss ${sPin.motion ? 'text-emerald-400 animate-pulse' : 'text-cyan-400'}"></i>
                  <h4 class="text-xs font-bold text-white uppercase tracking-wider">Sensore Corridoio Hue (Pin #8 · SSE Push)</h4>
                  <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${sPin.sseConnected ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'}">
                    ${sPin.sseConnected ? 'SSE Live < 50ms' : 'Polling / Standby'}
                  </span>
                </div>
                <div class="flex items-center gap-3 text-[11px] font-mono">
                  <span class="${sPin.motion ? 'text-emerald-400 font-bold' : 'text-slate-400'}">${sPin.motion ? 'Movimento ATTIVO' : 'Nessun movimento'}</span>
                  <span class="text-amber-300">${sPin.lux !== null && sPin.lux !== undefined ? sPin.lux + ' lux' : 'N/D lux'}</span>
                  <span class="text-cyan-300">${sPin.temperature ?? '--'}°C</span>
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs items-center">
                <label class="flex items-center gap-2 cursor-pointer">
                  <input id="hue-sensor-enabled" type="checkbox" ${enabledVal ? 'checked' : ''} class="rounded bg-slate-950 border-slate-700 text-emerald-500" />
                  <span class="text-slate-200">Sensore movimento attivo</span>
                </label>
                <label class="flex items-center gap-2 cursor-pointer">
                  <input id="hue-night-trail-enabled" type="checkbox" ${nightTrailVal ? 'checked' : ''} class="rounded bg-slate-950 border-slate-700 text-amber-500" />
                  <span class="text-slate-200">Scia Notturna Antiriflesso (23:00-06:30)</span>
                </label>
                <div class="flex items-center gap-2">
                  <span class="text-slate-400 shrink-0">Sensibilità (0-4):</span>
                  <input id="hue-sensor-sensitivity" type="range" min="0" max="4" step="1" value="${sensVal}"
                         oninput="document.getElementById('hue-sens-val').textContent=this.value"
                         class="w-full accent-cyan-500" />
                  <span id="hue-sens-val" class="font-mono font-bold text-white w-4">${sensVal}</span>
                  <button onclick="window.saveHueSensorConfig()" class="px-2.5 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-[11px] shrink-0">Salva</button>
                </div>
              </div>
            </div>
          `;
        })()}

      </div>
    ` : '';

    const nessinoMarkup = modOn('nessino_bridge')
      ? this.renderNessinoBridgeCard(data)
      : '';

    const twinklyMarkup = (modOn('twinkly') && typeof this.renderTwinklyCinemaCard === 'function')
      ? this.renderTwinklyCinemaCard(data)
      : '';

    return `<div class="space-y-5">${hueMarkup}${nessinoMarkup}${twinklyMarkup}</div>`;
  },

  renderNessinoBridgeCard(data) {
    setTimeout(() => {
      if (typeof this.loadNessinoAdminCard === 'function') this.loadNessinoAdminCard();
    }, 0);
    const pin1 = (data.spatial?.pins || []).find((p) => Number(p.pin) === 1) || {};
    const bulbs = Array.isArray(pin1.bulbs) && pin1.bulbs.length === 4
      ? pin1.bulbs
      : [1, 2, 3, 4].map((i) => ({ name: `Comodino Cinzia ${i}`, isOn: false, brightness: 0 }));
    const activeColorHex = pin1.colorHex || '#ffd9a0';
    const activeBri = pin1.brightness ?? 0;

    return `
      <div data-admin-card="nessino-bridge" class="glass-card rounded-2xl p-6 border border-orange-500/25 space-y-5 transition-all">
        <div class="flex items-center justify-between flex-wrap gap-4 border-b border-slate-800 pb-4">
          <div class="flex items-center gap-3">
            <div class="w-12 h-12 rounded-2xl bg-orange-500/15 text-orange-300 border border-orange-500/30 flex items-center justify-center text-2xl shadow-lg shadow-orange-500/10">
              <i class="fa-solid fa-lightbulb"></i>
            </div>
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <h3 class="text-base font-bold text-white tracking-tight">Artemide Nessino — 4x IKEA Matter (Comodino Cinzia)</h3>
                <span id="nessino-hg-badge" class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700">Verifica HomeGraph...</span>
              </div>
              <p class="text-xs text-slate-400">Pin #1 · 4 bulbi KAJPLATS E14 CWS 806lm (Matter-over-Thread) via Google HomeGraph &amp; Script Editor</p>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <button id="btn-nessino-sync" type="button" onclick="window.adminManager?.syncNessinoGoogleHome?.()"
                    class="px-3.5 py-2 rounded-xl text-xs font-bold bg-orange-600 hover:bg-orange-500 text-white shadow-md shadow-orange-600/20 border border-orange-500 transition-all flex items-center gap-2 active:scale-95">
              <i class="fa-solid fa-rotate"></i>
              <span>Sincronizza dispositivi Google Home</span>
            </button>
          </div>
        </div>

        <div id="nessino-hg-error" class="hidden p-3 rounded-xl bg-amber-950/40 border border-amber-500/40 text-xs text-amber-200"></div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1">
            <span class="text-[10px] text-slate-400 uppercase font-semibold">Bulbi Attivi</span>
            <div id="nessino-active-bulbs" class="text-base font-bold text-amber-300 font-mono">${bulbs.filter((b) => b.isOn).length} / 4 accesi</div>
            <div class="text-[10.5px] text-slate-400">Gruppo sincronizzato Matter</div>
          </div>
          <div class="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1">
            <span class="text-[10px] text-slate-400 uppercase font-semibold">Luminosità Master</span>
            <div id="nessino-active-bri" class="text-base font-bold text-white font-mono">${activeBri}%</div>
            <div class="text-[10.5px] text-slate-400">10 step (10% – 100%)</div>
          </div>
          <div class="p-3.5 rounded-xl bg-slate-900/80 border border-slate-800 space-y-1">
            <span class="text-[10px] text-slate-400 uppercase font-semibold">Colore Attivo</span>
            <div class="flex items-center gap-2">
              <span id="nessino-color-dot" style="background-color: ${activeColorHex};" class="w-4 h-4 rounded-full border border-white/40 inline-block"></span>
              <span id="nessino-color-label" class="text-sm font-bold text-white font-mono">${String(activeColorHex).toUpperCase()}</span>
            </div>
            <div class="text-[10.5px] text-slate-400">12 RGB + 4 bianchi Kelvin</div>
          </div>
        </div>

        <div id="nessino-bulbs-live" class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          ${bulbs.map((b) => `
            <div class="p-2.5 rounded-xl bg-slate-950/80 border ${b.isOn ? 'border-amber-500/40' : 'border-slate-800'} flex items-center justify-between gap-2">
              <span class="truncate font-semibold ${b.isOn ? 'text-amber-200' : 'text-slate-400'}">${b.name}</span>
              <span class="px-1.5 py-0.5 rounded text-[10px] font-bold ${b.isOn ? 'bg-amber-500/20 text-amber-300' : 'bg-slate-800 text-slate-500'}">${b.isOn ? 'ON' : 'OFF'}</span>
            </div>
          `).join('')}
        </div>

        <div class="space-y-3 pt-2 border-t border-slate-800">
          <div class="text-xs font-bold text-slate-200 uppercase tracking-wider flex items-center gap-2">
            <i class="fa-solid fa-code text-orange-400"></i>
            <span>Script YAML Google Home Script Editor (Copia 1-click)</span>
          </div>
          <div id="nessino-scripts-container" class="space-y-3 text-xs text-slate-400">
            <i class="fa-solid fa-circle-notch fa-spin mr-1.5 text-orange-400"></i>Caricamento script YAML...
          </div>
        </div>
      </div>
    `;
  },

  async loadNessinoAdminCard() {
    const badgeEl = document.getElementById('nessino-hg-badge');
    const errEl = document.getElementById('nessino-hg-error');
    const scriptsEl = document.getElementById('nessino-scripts-container');
    try {
      const [statusRes, scriptsRes] = await Promise.all([
        fetch('/api/nessino/status'),
        fetch('/api/nessino/scripts')
      ]);
      const statusJson = await statusRes.json().catch(() => ({}));
      const scriptsJson = await scriptsRes.json().catch(() => ({}));

      if (statusJson.success && statusJson.data) {
        const st = statusJson.data;
        const hg = st.homegraph || {};
        if (badgeEl) {
          if (hg.ready) {
            badgeEl.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30';
            badgeEl.textContent = 'HomeGraph Operativo';
          } else {
            badgeEl.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30';
            badgeEl.textContent = 'HomeGraph API da abilitare';
          }
        }
        if (errEl) {
          if (!hg.ready && hg.lastError) {
            errEl.textContent = hg.lastError;
            errEl.classList.remove('hidden');
          } else {
            errEl.classList.add('hidden');
          }
        }
        const activeBulbsEl = document.getElementById('nessino-active-bulbs');
        if (activeBulbsEl) activeBulbsEl.textContent = `${st.activeBulbs || 0} / 4 accesi`;
        const briEl = document.getElementById('nessino-active-bri');
        if (briEl) briEl.textContent = `${st.brightness ?? 0}%`;
        const dotEl = document.getElementById('nessino-color-dot');
        if (dotEl && st.colorHex) dotEl.style.backgroundColor = st.colorHex;
        const labelEl = document.getElementById('nessino-color-label');
        if (labelEl) labelEl.textContent = `${st.colorName || ''} · ${String(st.colorHex || '').toUpperCase()}`;
      }

      if (scriptsEl && scriptsJson.success && scriptsJson.data?.scripts) {
        const scripts = Object.values(scriptsJson.data.scripts);
        window._nessinoScriptsCache = scriptsJson.data.scripts;
        scriptsEl.innerHTML = scripts.map((sc) => `
          <div class="p-3.5 rounded-xl bg-slate-950/90 border border-slate-800 space-y-2">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <div class="font-bold text-white text-xs">${sc.title}</div>
                <div class="text-[10.5px] text-slate-500">${sc.rulesCount} regole YAML pronte per home.google.com</div>
              </div>
              <button type="button" onclick="window.adminManager?.copyNessinoScript?.('${sc.id}', this)"
                      class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-orange-600 text-slate-200 hover:text-white border border-slate-700 text-[11px] font-bold transition-colors">
                <i class="fa-regular fa-copy mr-1"></i>Copia YAML
              </button>
            </div>
            <pre class="max-h-44 overflow-auto p-2.5 rounded-lg bg-slate-900 border border-slate-800 text-[10.5px] font-mono text-emerald-300/90 whitespace-pre">${String(sc.yaml || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</pre>
          </div>
        `).join('');
      }
    } catch (e) {
      if (scriptsEl) scriptsEl.textContent = 'Errore caricamento script YAML: ' + e.message;
    }
  },

  async copyNessinoScript(scriptId, btnEl) {
    const yaml = window._nessinoScriptsCache?.[scriptId]?.yaml;
    if (!yaml) return;
    try {
      await navigator.clipboard.writeText(yaml);
      if (btnEl) {
        const prev = btnEl.innerHTML;
        btnEl.innerHTML = '<i class="fa-solid fa-check mr-1 text-emerald-300"></i>Copiato!';
        setTimeout(() => { btnEl.innerHTML = prev; }, 1800);
      }
      if (typeof showToast === 'function') showToast('Script YAML copiato negli appunti!', 'success');
    } catch (_) {
      if (typeof showToast === 'function') showToast('Impossibile copiare automaticamente: seleziona il testo YAML.', 'warning');
    }
  },

  async syncNessinoGoogleHome() {
    const btn = document.getElementById('btn-nessino-sync');
    if (btn) btn.disabled = true;
    try {
      const res = await fetch('/api/nessino/sync', { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      if (json.success) {
        if (typeof showToast === 'function') showToast('Sincronizzazione Google Home richiesta!', 'success');
      } else {
        if (typeof showToast === 'function') showToast(json.error || 'Errore sync HomeGraph', 'error');
      }
      await this.loadNessinoAdminCard();
    } catch (e) {
      if (typeof showToast === 'function') showToast('Errore sync: ' + e.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  renderMediaHomePane(data) {
    const modOn = (id) => (typeof window.isModuleEnabled === 'function' ? window.isModuleEnabled(id) : true);
    const stMarkup = (modOn('cinema_media') && typeof this.renderSmartThingsCard === 'function') ? this.renderSmartThingsCard(data) : '';
    const thinqMarkup = (modOn('lg_thinq') && typeof this.renderThinqCard === 'function') ? this.renderThinqCard(data) : '';
    const pantumMarkup = (modOn('pantum_printer') && typeof this.renderPantumCard === 'function') ? this.renderPantumCard(data) : '';
    return `
      <div id="admin-media-home-pane" class="space-y-5">
        <div class="glass-card rounded-2xl p-5 border border-indigo-500/20 flex items-center gap-3">
          <div class="w-11 h-11 rounded-2xl bg-indigo-500/15 text-indigo-400 border border-indigo-500/30 flex items-center justify-center text-xl shrink-0">
            <i class="fa-solid fa-tv"></i>
          </div>
          <div>
            <h3 class="text-base font-bold text-white tracking-tight">TV, Media &amp; Casa</h3>
            <p class="text-xs text-slate-400">Samsung SmartThings (TV &amp; Soundbar), Elettrodomestici LG ThinQ e Stampante Pantum P2500W</p>
          </div>
        </div>
        ${stMarkup}
        ${thinqMarkup}
        ${pantumMarkup}
      </div>
    `;
  },

  renderEnergyPane(data) {
    const modOn = (id) => (typeof window.isModuleEnabled === 'function' ? window.isModuleEnabled(id) : true);
    const loadSheddingMarkup = modOn('load_shedding') ? this.renderLoadSheddingPane(data) : '';
    const ecoGuardMarkup = this.renderEcoGuardPane(data);
    const merossMarkup = modOn('meross_plugs') ? this.renderPlugsPane(data) : '';
    const shellyMarkup = modOn('shelly_energy') ? this.renderShellyGen3Pane(data) : '';
    const dolomitiEnabled = modOn('dolomiti_bills');
    if (dolomitiEnabled) {
      setTimeout(() => this.loadDolomitiBillsStatus(), 0);
    }
    const dolomitiMarkup = dolomitiEnabled ? `
      <div data-admin-card="dolomiti-bills" class="glass-card rounded-2xl p-5 border border-amber-500/25 space-y-4 transition-all">
        <div class="flex items-center justify-between flex-wrap gap-2 border-b border-slate-800 pb-3">
          <div class="flex items-center gap-2.5">
            <i class="fa-solid fa-file-invoice-dollar text-amber-400 text-lg"></i>
            <div>
              <h4 class="text-sm font-bold text-white">Sync Bollette Dolomiti Energia (Google Drive)</h4>
              <p class="text-[11px] text-slate-400">Sincronizzazione fatture PDF luce/gas da Drive e tariffe energetiche</p>
            </div>
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            <button type="button" id="dolomiti-sync-btn" onclick="window.adminManager?.syncDolomitiBillsNow(false)" class="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition shadow-sm">
              <i class="fa-solid fa-rotate mr-1"></i>Sincronizza da Drive
            </button>
            <button type="button" id="dolomiti-force-sync-btn" onclick="window.adminManager?.syncDolomitiBillsNow(true)" class="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold transition" title="Riesegue il parsing di tutti i PDF">
              Forza Ri-Sync
            </button>
            <button type="button" onclick="localStorage.setItem('energy_active_tab', 'bills'); if(typeof switchArea==='function'){ switchArea('energy'); }" class="px-3 py-1.5 rounded-xl bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border border-amber-500/30 text-xs font-semibold transition">
              Apri Scadenzario &amp; Bollette →
            </button>
          </div>
        </div>
        <div id="dolomiti-bills-admin-status" class="text-xs text-slate-400">
          <i class="fa-solid fa-circle-notch fa-spin mr-1.5 text-amber-400"></i>Caricamento stato bollette Dolomiti Energia...
        </div>
      </div>
    ` : '';
    return `<div class="space-y-5">${loadSheddingMarkup}${ecoGuardMarkup}${merossMarkup}${shellyMarkup}${dolomitiMarkup}</div>`;
  },

  renderEcoGuardPane() {
    setTimeout(() => {
      if (typeof window.loadEcoGuardAdminPanel === 'function') window.loadEcoGuardAdminPanel();
    }, 0);
    const enabled = typeof window.isModuleEnabled === 'function' ? window.isModuleEnabled('eco_guard') : true;
    return `
      <div data-admin-card="eco-guard" class="glass-card rounded-2xl p-6 border border-emerald-500/25 space-y-5 transition-all">
        <div class="flex items-center justify-between flex-wrap gap-4 border-b border-slate-800 pb-4">
          <div class="flex items-center gap-3">
            <div class="w-12 h-12 rounded-2xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center justify-center text-2xl">
              <i class="fa-solid fa-leaf"></i>
            </div>
            <div>
              <h4 class="text-base font-bold text-white">Eco-Guard &amp; Antispreco</h4>
              <p class="text-xs text-slate-400">Training 14gg prese smart, Cycle Guard e spegnimento luci dimenticate</p>
            </div>
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            <label class="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-slate-200 cursor-pointer">
              <input id="eg-admin-master-toggle" type="checkbox" ${enabled ? 'checked' : ''} onchange="window.toggleEcoGuardMaster?.(this.checked)" class="accent-emerald-500" />
              <span>Abilitato</span>
            </label>
            <button type="button" onclick="window.openEcoGuardTab?.()" class="px-3 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-xs font-semibold">
              Apri Eco-Guard &amp; Antispreco →
            </button>
          </div>
        </div>
        <div id="eg-admin-summary" class="text-xs text-slate-400">
          ${enabled ? 'Caricamento stato Eco-Guard...' : 'Modulo disattivato: riattivalo con l\'interruttore sopra senza perdere i dati salvati su TiDB.'}
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <label class="space-y-1">
            <span class="text-slate-400">Giorni Training</span>
            <select id="eg-admin-training-days" class="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-1.5 text-white">
              <option value="7">7 giorni</option>
              <option value="14" selected>14 giorni</option>
              <option value="30">30 giorni</option>
            </select>
          </label>
          <label class="space-y-1">
            <span class="text-slate-400">Soglia minima ROI (W)</span>
            <input id="eg-admin-min-roi-w" type="number" step="0.5" value="1.5" class="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-1.5 text-white" />
          </label>
          <label class="space-y-1">
            <span class="text-slate-400">Modalità Luci</span>
            <select id="eg-admin-lights-mode" class="w-full bg-slate-950 border border-slate-700 rounded-xl px-2.5 py-1.5 text-white">
              <option value="active">Attivo</option>
              <option value="dry_run">Dry-Run</option>
              <option value="paused">Pausa</option>
            </select>
          </label>
        </div>
        <div class="flex justify-end">
          <button type="button" onclick="window.saveEcoGuardAdminConfig?.()" class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold">
            <i class="fa-solid fa-floppy-disk mr-1"></i>Salva
          </button>
        </div>
      </div>
    `;
  },

  renderLoadSheddingPane() {
    setTimeout(() => {
      if (typeof window.loadLoadSheddingPanel === 'function') window.loadLoadSheddingPanel();
    }, 0);
    return `
      <div data-admin-card="load-shedding" class="glass-card rounded-2xl p-6 border border-rose-500/25 space-y-5 transition-all">
        <div class="flex items-center justify-between flex-wrap gap-4 border-b border-slate-800 pb-4">
          <div class="flex items-center gap-3">
            <div class="w-12 h-12 rounded-2xl bg-rose-500/15 text-rose-400 border border-rose-500/30 flex items-center justify-center text-2xl">
              <i class="fa-solid fa-shield-halved"></i>
            </div>
            <div>
              <div class="flex items-center gap-2 flex-wrap">
                <h3 class="text-base font-bold text-white tracking-tight">Load Shedding Dual-Breaker (3 kW / 6 kW)</h3>
                <span id="ls-state-badge" class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700">Caricamento...</span>
                <span class="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-300 border border-emerald-500/25">Anti-cascata attivo</span>
              </div>
              <p class="text-xs text-slate-400">Controllo carichi e taglio automatico anti-distacco con protezione Always-ON e annuncio Google Nest · <span class="text-emerald-300/90">Assestamento post-taglio + nuova persistenza + filtro watt fantasma OFF</span></p>
            </div>
          </div>
          <div class="flex items-center gap-4 text-right">
            <div>
              <span class="text-[11px] text-slate-400 block">Carico Casa</span>
              <span id="ls-indoor-w" class="text-xl font-black text-amber-300 font-mono">0 W</span>
            </div>
            <div>
              <span class="text-[11px] text-slate-400 block">Contatore Generale</span>
              <span id="ls-main-w" class="text-xl font-black text-cyan-300 font-mono">0 W</span>
            </div>
          </div>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
          <div>
            <label class="block text-[11px] text-slate-400 mb-1">Pre-allarme Casa (W)</label>
            <input id="ls-cfg-warning-w" type="number" min="500" max="5000" value="2800" class="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono" />
          </div>
          <div>
            <label class="block text-[11px] text-slate-400 mb-1">Taglio Casa 3kW (W)</label>
            <input id="ls-cfg-indoor-shed-w" type="number" min="1000" max="6000" value="3300" class="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono" />
          </div>
          <div>
            <label class="block text-[11px] text-slate-400 mb-1">Soglia Critica 3kW (W)</label>
            <input id="ls-cfg-critical-shed-w" type="number" min="1500" max="8000" value="4000" class="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono" />
          </div>
          <div>
            <label class="block text-[11px] text-slate-400 mb-1">Soglia Emergenza 3kW (W)</label>
            <input id="ls-cfg-emergency-shed-w" type="number" min="2000" max="8000" value="5300" class="w-full px-3 py-2 rounded-lg bg-slate-950 border border-rose-700/60 text-rose-200 font-mono" />
          </div>
          <div>
            <label class="block text-[11px] text-slate-400 mb-1">Taglio Generale 6kW (W)</label>
            <input id="ls-cfg-main-shed-w" type="number" min="2000" max="10000" value="6000" class="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono" />
          </div>
          <div>
            <label class="block text-[11px] text-slate-400 mb-1">Tolleranza moderata (s)</label>
            <input id="ls-cfg-moderate-persist-s" type="number" min="5" max="300" value="45" class="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono" />
          </div>
          <div>
            <label class="block text-[11px] text-slate-400 mb-1">Anti-spunto critico (s)</label>
            <input id="ls-cfg-persist-s" type="number" min="0" max="120" value="15" class="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono" />
          </div>
          <div>
            <label class="block text-[11px] text-slate-400 mb-1">Taglio emergenza (s)</label>
            <input id="ls-cfg-emergency-persist-s" type="number" min="0" max="60" value="10" class="w-full px-3 py-2 rounded-lg bg-slate-950 border border-rose-700/60 text-rose-200 font-mono" />
          </div>
          <div>
            <label class="block text-[11px] text-slate-400 mb-1">Cooldown tagli (s)</label>
            <input id="ls-cfg-cooldown-s" type="number" min="5" max="300" value="20" class="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono" />
          </div>
          <div>
            <label class="block text-[11px] text-slate-400 mb-1">Soglia minima (W)</label>
            <input id="ls-cfg-min-w" type="number" min="10" max="1000" value="80" class="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono" />
          </div>
          <div>
            <label class="block text-[11px] text-slate-400 mb-1">Stacco Dyson</label>
            <select id="ls-cfg-dyson-mode" class="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white text-xs">
              <option value="heat_off">Solo Riscaldamento (Purificazione ON)</option>
              <option value="power_off">Spegnimento Totale</option>
            </select>
          </div>
        </div>

        <div class="flex items-center flex-wrap gap-5 text-xs text-slate-300">
          <label class="inline-flex items-center gap-2 cursor-pointer">
            <input id="ls-cfg-enabled" type="checkbox" checked class="rounded border-slate-600 bg-slate-950" />
            <span class="font-semibold text-white">Attivo</span>
          </label>
          <label class="inline-flex items-center gap-2 cursor-pointer">
            <input id="ls-cfg-thermal-curve" type="checkbox" checked class="rounded border-slate-600 bg-slate-950" />
            <span>Curva Tempo–Potenza (anti-spunto PTC)</span>
          </label>
          <label class="inline-flex items-center gap-2 cursor-pointer">
            <input id="ls-cfg-dryrun" type="checkbox" class="rounded border-slate-600 bg-slate-950" />
            <span>Modalità Simulazione (Dry-Run)</span>
          </label>
          <label class="inline-flex items-center gap-2 cursor-pointer">
            <input id="ls-cfg-nest" type="checkbox" checked class="rounded border-slate-600 bg-slate-950" />
            <span>Annuncio Vocale Google Nest</span>
          </label>
          <div class="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
            <span>Dalle h</span>
            <input id="ls-cfg-nest-start-h" type="number" min="0" max="23" value="8" class="w-14 px-2 py-1 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono text-center" />
            <span>alle h</span>
            <input id="ls-cfg-nest-end-h" type="number" min="0" max="23" value="20" class="w-14 px-2 py-1 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono text-center" />
            <span class="text-slate-500">(notte silenzioso)</span>
          </div>
          <label class="inline-flex items-center gap-2 cursor-pointer">
            <input id="ls-cfg-shelly-autorestore" type="checkbox" checked class="rounded border-slate-600 bg-slate-950" />
            <span>Auto-ripristino Shelly</span>
          </label>
          <div class="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
            <span>Attesa ripristino Shelly (s):</span>
            <input id="ls-cfg-shelly-restore-s" type="number" min="5" max="300" value="15" class="w-16 px-2 py-1 rounded-lg bg-slate-950 border border-slate-700 text-emerald-300 font-mono text-center" />
          </div>
        </div>

        <div class="rounded-xl bg-slate-900/60 border border-cyan-500/20 p-3.5 space-y-2.5 text-xs">
          <div class="flex items-center justify-between flex-wrap gap-2">
            <div class="flex items-center gap-2">
              <i class="fa-solid fa-charging-station text-cyan-400"></i>
              <span class="font-bold text-cyan-300">Wallbox ABB Dinamica Proattiva (Casa → Auto)</span>
            </div>
            <span id="ls-wb-balance-badge" class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700">Normale</span>
          </div>
          <div class="flex items-center flex-wrap gap-4 text-slate-300">
            <label class="inline-flex items-center gap-2 cursor-pointer">
              <input id="ls-cfg-wb-proactive" type="checkbox" checked class="rounded border-slate-600 bg-slate-950" />
              <span>Bilanciamento Proattivo Wallbox</span>
            </label>
            <div class="inline-flex items-center gap-1.5 text-[11px]">
              <span class="text-slate-400">Max Ampere:</span>
              <input id="ls-cfg-wb-max-a" type="number" min="6" max="32" value="26" class="w-16 px-2 py-1 rounded-lg bg-slate-950 border border-slate-700 text-cyan-300 font-mono text-center" />
            </div>
            <div class="inline-flex items-center gap-1.5 text-[11px]">
              <span class="text-slate-400">Attesa Ripristino (s):</span>
              <input id="ls-cfg-wb-restore-s" type="number" min="15" max="900" value="150" class="w-16 px-2 py-1 rounded-lg bg-slate-950 border border-slate-700 text-emerald-300 font-mono text-center" />
            </div>
          </div>
        </div>

        <div class="space-y-2">
          <div class="text-xs font-bold text-slate-200 uppercase tracking-wider">Ordine di Priorità Taglio (dal primo sacrificabile)</div>
          <div id="ls-priority-list" class="space-y-1.5 max-h-72 overflow-y-auto pr-1 text-xs text-slate-300">
            Caricamento lista priorità...
          </div>
        </div>

        <div class="flex items-center justify-between flex-wrap gap-3 pt-1">
          <div class="flex items-center gap-2">
            <button type="button" onclick="window.simulateLoadShedding?.()" class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-amber-500/30 text-xs font-semibold">
              <i class="fa-solid fa-flask mr-1"></i>Simula Ora
            </button>
            <button type="button" onclick="window.saveLoadSheddingConfig?.()" class="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold">
              <i class="fa-solid fa-floppy-disk mr-1"></i>Salva Regole
            </button>
          </div>
        </div>

        <div class="space-y-2 border-t border-slate-800 pt-3">
          <div class="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Ultimi Interventi Registrati</div>
          <div id="ls-events-list" class="space-y-1 text-xs text-slate-400">
            Nessun intervento registrato.
          </div>
        </div>
      </div>
    `;
  },

  renderShellyGen3Pane() {
    setTimeout(() => {
      if (typeof window.loadShellyGen3Panel === 'function') window.loadShellyGen3Panel();
    }, 0);
    return `
      <div data-admin-card="shelly-gen3" class="glass-card rounded-2xl p-6 border border-slate-800 space-y-5 transition-all">
        <div class="flex items-center justify-between flex-wrap gap-4 border-b border-slate-800 pb-4">
          <div class="flex items-center gap-3">
            <div class="w-12 h-12 rounded-2xl bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 flex items-center justify-center text-2xl">
              <i class="fa-solid fa-bolt"></i>
            </div>
            <div>
              <div class="flex items-center gap-2">
                <h3 class="text-base font-bold text-white tracking-tight">Shelly Gen3 (RPC LAN)</h3>
                <span id="admin-shelly-summary-badge" class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-300 border border-slate-700">Caricamento...</span>
              </div>
              <p class="text-xs text-slate-400">Dispositivi Shelly Gen3 locali via HTTP RPC (es. Presa Cappa Cucina Pin #59)</p>
            </div>
          </div>
          <div class="text-right">
            <span class="text-xs text-slate-400 block font-medium">Potenza Shelly:</span>
            <span id="admin-shelly-total-w" class="text-2xl font-black text-cyan-300 font-mono">0 W</span>
          </div>
        </div>

        <div id="admin-shelly-devices-list" class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-400">
          Caricamento dispositivi Shelly...
        </div>

        <div class="p-4 rounded-xl bg-slate-900/70 border border-slate-800 space-y-3">
          <div class="text-xs font-bold text-slate-200 uppercase tracking-wider">Aggiungi / Aggiorna Dispositivo Shelly Gen3</div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label class="block text-[11px] text-slate-400 mb-1">ID dispositivo</label>
              <input id="shelly-form-id" type="text" value="cappa_cucina" placeholder="es. cappa_cucina" class="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white" />
            </div>
            <div>
              <label class="block text-[11px] text-slate-400 mb-1">Nome</label>
              <input id="shelly-form-name" type="text" value="Presa Cappa Cucina" placeholder="Nome dispositivo" class="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white" />
            </div>
            <div>
              <label class="block text-[11px] text-slate-400 mb-1">Stanza</label>
              <input id="shelly-form-room" type="text" value="Cucina" placeholder="es. Cucina" class="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white" />
            </div>
            <div>
              <label class="block text-[11px] text-slate-400 mb-1">Host / IP LAN</label>
              <input id="shelly-form-host" type="text" placeholder="es. 192.0.2.59" class="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono" />
            </div>
          </div>
          <div class="flex items-center flex-wrap gap-4 text-xs text-slate-300 pt-1">
            <label class="inline-flex items-center gap-1.5 cursor-pointer">
              <input id="shelly-form-always-on" type="checkbox" class="rounded border-slate-600 bg-slate-950" />
              <span>Always-ON</span>
            </label>
            <label class="inline-flex items-center gap-1.5 cursor-pointer">
              <input id="shelly-form-protected" type="checkbox" class="rounded border-slate-600 bg-slate-950" />
              <span>Protetto (auto-ripristino)</span>
            </label>
            <label class="inline-flex items-center gap-1.5 cursor-pointer">
              <input id="shelly-form-include-sum" type="checkbox" checked class="rounded border-slate-600 bg-slate-950" />
              <span>Includi in carico casa 3 kW</span>
            </label>
          </div>
          <div class="flex items-center justify-end gap-2 pt-2">
            <button type="button" onclick="window.testShellyGen3Device?.()" class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-500/30 text-xs font-semibold">
              Testa RPC
            </button>
            <button type="button" onclick="window.saveShellyGen3Device?.()" class="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold">
              Salva Configurazione
            </button>
          </div>
        </div>
      </div>
    `;
  },

  // =========================================================================
  // SCHEDA 3: ⚡ PRESE & CARICHI MEROSS SMART PLUG
  // =========================================================================
  renderPlugsPane(data) {
    const plugs = (data.energySummary?.plugs || []).filter((p) => p?.provider !== 'shelly');
    const totalW = Math.round(plugs.reduce((sum, p) => sum + (Number(p?.powerW) || 0), 0));

    return `
      <div data-admin-card="meross-plugs" class="glass-card rounded-2xl p-6 border border-slate-800 space-y-6 transition-all">
        
        <!-- Header Sezione & Stato Meross -->
        <div class="flex items-center justify-between flex-wrap gap-4 border-b border-slate-800 pb-4">
          <div class="flex items-center gap-3">
            <div class="w-12 h-12 rounded-2xl bg-sky-500/15 text-sky-400 border border-sky-500/30 flex items-center justify-center text-2xl shadow-lg shadow-sky-500/10">
              <i class="fa-solid fa-plug"></i>
            </div>
            <div>
              <div class="flex items-center gap-2">
                <h3 class="text-base font-bold text-white tracking-tight">Prese Smart Meross &amp; Monitoraggio Carichi</h3>
                <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 flex items-center gap-1.5">
                  <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>${plugs.length} Prese Online
                </span>
              </div>
              <p class="text-xs text-slate-400">Telemetria in tempo reale (Watt, Volt, Ampere), chip di memoria persistente e anti-distacco contatore</p>
            </div>
          </div>

          <div class="text-right">
            <span class="text-xs text-slate-400 block font-medium">Potenza Totale Prese:</span>
            <span class="text-2xl font-black text-amber-300 font-mono">${totalW} W</span>
          </div>
        </div>

        <!-- 1. Dettaglio Speciale Presa Cucina (Angolo Snack & Colazione) -->
        <div class="p-4 rounded-xl bg-gradient-to-r from-amber-950/30 via-slate-900 to-slate-950 border border-amber-500/40 space-y-3">
          <div class="flex items-center justify-between flex-wrap gap-2">
            <div class="flex items-center gap-2 text-xs font-bold text-amber-400">
              <i class="fa-solid fa-kitchen-set text-base"></i>
              <span>Presa Cucina (Pin #32): Angolo Snack &amp; Colazione</span>
            </div>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">Meross MSS305</span>
          </div>

          <p class="text-xs text-slate-300 leading-relaxed">
            Alimenta esclusivamente il banco snack e preparazione rapida: <strong>Tostapane, Bollitore elettrico, Forno a microonde e Friggitrice ad aria</strong>.
          </p>

          <div class="p-2.5 rounded-lg bg-slate-950/80 border border-slate-800 text-[11px] text-slate-400 flex items-start gap-2">
            <i class="fa-solid fa-shield-halved text-amber-400 text-xs mt-0.5 shrink-0"></i>
            <span><strong>Separazione Quadro Generale:</strong> Il piano cottura a induzione NON transita da questa presa (linea dedicata 16A/25A separata); il forno da incasso elettrico è monitorato separatamente su <strong>Spina Forno (#56)</strong>.</span>
          </div>
        </div>

        <!-- 2. Griglia di tutte le Prese Smart Meross -->
        <div class="space-y-3">
          <div class="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center justify-between">
            <span>Elenco Prese Smart &amp; Carichi Locali</span>
            <span class="text-[11px] text-slate-500">Aggiornamento push 100ms</span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            ${plugs.map(p => {
              const isKitchen = Boolean(p.name && p.name.toLowerCase().includes('cucina'));
              const plugId = p.uuid || p.id || p.name || '';
              const isOn = typeof p.isOn === 'boolean' ? p.isOn : Number(p.powerW || 0) > 0;
              const escAttr = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
              const escId = escAttr(plugId);
              const escName = escAttr(p.name || plugId);
              return `
                <div class="p-3.5 rounded-xl bg-slate-900/70 border ${isKitchen ? 'border-amber-500/30 bg-amber-950/10' : isOn ? 'border-emerald-500/30' : 'border-slate-800'} space-y-2">
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-bold text-white text-xs truncate flex items-center gap-1.5">
                      <i class="fa-solid fa-plug text-sky-400 text-[10px]"></i>
                      <span class="truncate">${escName}</span>
                    </span>
                    <button type="button"
                            role="switch"
                            aria-checked="${isOn}"
                            aria-label="${isOn ? 'Spegni' : 'Accendi'} ${escName}"
                            title="${isOn ? 'Clicca per spegnere' : 'Clicca per accendere'}"
                            data-plug-id="${escId}"
                            data-plug-name="${escName}"
                            onclick="event.stopPropagation(); window.energyManager?.togglePlug(this.dataset.plugId, this.dataset.plugName, ${!isOn}, event, this)"
                            class="relative inline-flex items-center shrink-0 w-12 h-6 rounded-full transition-colors duration-200 ${isOn ? 'bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.45)]' : 'bg-slate-700/90 hover:bg-slate-600'}">
                      <span class="absolute left-1.5 text-[9px] font-black tracking-tight text-white ${isOn ? 'opacity-100' : 'opacity-0'}">ON</span>
                      <span class="absolute right-1.5 text-[9px] font-black tracking-tight text-slate-300 ${isOn ? 'opacity-0' : 'opacity-100'}">OFF</span>
                      <span class="inline-block w-4 h-4 rounded-full bg-white shadow-md transform transition-transform duration-200 ${isOn ? 'translate-x-7' : 'translate-x-1'}"></span>
                    </button>
                  </div>

                  <div class="flex items-baseline justify-between pt-1 border-t border-slate-800/80">
                    <div>
                      <span class="text-lg font-black text-amber-300 font-mono">${p.powerW || 0} W</span>
                      <span class="text-[10px] text-slate-400 font-mono block">${p.voltageV || p.voltage || 230} V</span>
                    </div>
                    <span class="text-[10.5px] font-bold ${isOn ? 'text-emerald-400' : 'text-slate-500'}">
                      ${isOn ? (Number(p.powerW || 0) > 0 ? 'In funzione' : 'Accesa') : 'Spenta'}
                    </span>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>

        <!-- Archivio Storico Elettrico (.json · Retention 60gg) -->
        <div class="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-3">
          <div class="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h4 class="text-xs font-bold text-cyan-300">🗄️ Archivio Storico Elettrico (.json · Retention 60gg)</h4>
              <p class="text-[11px] text-slate-400">Esportazione automatica oltre 60gg da TiDB su JSON locale con verifica integrità.</p>
            </div>
            <div class="flex items-center gap-2">
              <span id="elec-archive-count-badge" class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-800 text-slate-300 border border-slate-700">
                Archivi: --
              </span>
              <button type="button"
                      onclick="window.adminManager?.runElectricityArchiveNow()"
                      class="px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/30 text-[11px] font-semibold transition">
                <i class="fa-solid fa-box-archive mr-1"></i>Archivia Ora
              </button>
            </div>
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            <select id="elec-archive-select" class="flex-1 min-w-[200px] bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200">
              <option value="">Caricamento archivi...</option>
            </select>
            <button type="button"
                    onclick="window.adminManager?.downloadSelectedElectricityArchive()"
                    class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold transition">
              <i class="fa-solid fa-download mr-1"></i>Scarica .json
            </button>
            <button type="button"
                    onclick="window.adminManager?.loadElectricityArchives()"
                    class="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-400 border border-slate-700 text-xs transition"
                    title="Aggiorna elenco archivi">
              <i class="fa-solid fa-rotate"></i>
            </button>
          </div>
        </div>

      </div>
    `;
  },

  // =========================================================================
  // SCHEDA 4: 🚗 MOBILITÀ ELETTRICA (VOLVO EX30 & ABB TERRA AC)
  // =========================================================================
  renderEvPane(data, ev) {
    const volvo = ev.volvo || {};
    const wallbox = ev.wallbox || {};
    const volvoCfg = ev.config?.volvo || {};
    const socText = volvo.batteryChargeLevel !== null && volvo.batteryChargeLevel !== undefined ? `${volvo.batteryChargeLevel}%` : '--%';
    const rangeText = volvo.electricRangeKm !== null && volvo.electricRangeKm !== undefined ? `${volvo.electricRangeKm} km` : '-- km';
    const wbCurrentText = wallbox.currentLimitA ?? wallbox.ratedCurrentA ?? '--';
    const lockLabel = volvo.carLocked === true ? 'Bloccata' : volvo.carLocked === false ? 'Sbloccata' : 'N/D';

    return `
      <div class="glass-card rounded-2xl p-6 border border-slate-800 space-y-6">
        
        <!-- Header Mobilità Elettrica -->
        <div class="flex items-center justify-between flex-wrap gap-4 border-b border-slate-800 pb-4">
          <div class="flex items-center gap-3">
            <div class="w-12 h-12 rounded-2xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center justify-center text-2xl shadow-lg shadow-emerald-500/10">
              <i class="fa-solid fa-car"></i>
            </div>
            <div>
              <div class="flex items-center gap-2">
                <h3 class="text-base font-bold text-white tracking-tight">Mobilità Elettrica &amp; Ricarica Intelligente</h3>
                <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">Eco-Mobility</span>
              </div>
              <p class="text-xs text-slate-400">Integrazione Volvo Cars API v2, Wallbox ABB Terra AC e Dynamic Load Balancing contatore</p>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <button onclick="if(window.mobilityManager) window.mobilityManager.syncAllMobility()" class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 flex items-center gap-1.5">
              <i class="fa-solid fa-rotate"></i> Sincronizza
            </button>
            <button onclick="if(typeof switchArea==='function') switchArea('mobility')" class="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-md shadow-indigo-600/20">
              <i class="fa-solid fa-stethoscope"></i> Centro Diagnostico
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <!-- Card Volvo EX30 -->
          <div data-admin-card="volvo-ev" class="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-4 transition-all">
            <div class="flex items-center justify-between border-b border-slate-800 pb-3">
              <div class="flex items-center gap-2.5">
                <i class="fa-solid fa-car text-emerald-400 text-lg"></i>
                <div>
                  <h4 class="text-sm font-bold text-white">${volvo.model || 'Volvo EX30'}</h4>
                  <span class="text-[10.5px] text-slate-400">Connected Car API v2 ${volvo.vin ? '• ••••' + String(volvo.vin).slice(-6) : ''}</span>
                </div>
              </div>
              <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold ${volvo.connected ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'}">
                ${volvo.connected ? 'Connessa' : 'Non Autenticata'}
              </span>
            </div>

            <div class="grid grid-cols-2 gap-3">
              <div class="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                <span class="text-[10px] text-slate-400 uppercase font-semibold">Batteria (SOC)</span>
                <div class="text-xl font-black text-emerald-400 font-mono mt-0.5">${socText}</div>
              </div>
              <div class="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                <span class="text-[10px] text-slate-400 uppercase font-semibold">Autonomia Residua</span>
                <div class="text-xl font-black text-white font-mono mt-0.5">${rangeText}</div>
              </div>
            </div>

            ${volvo.lastError ? `<div class="p-2.5 rounded-xl bg-rose-950/40 border border-rose-500/30 text-[11px] text-rose-200">${volvo.lastError}</div>` : ''}

            <!-- Autenticazione Volvo ID -->
            <div class="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 space-y-2.5">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-bold text-slate-200"><i class="fa-solid fa-key text-sky-400 mr-1.5"></i>Autenticazione Volvo ID</span>
                <button onclick="if(window.mobilityManager) window.mobilityManager.openVolvoReauth()" class="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold flex items-center gap-1.5">
                  <i class="fa-solid fa-right-to-bracket"></i> Accedi OAuth2
                </button>
              </div>
              <div class="text-[10.5px] text-slate-400">
                Client ID: <span class="text-slate-300 font-mono">${volvoCfg.clientId ? volvoCfg.clientId.slice(0, 14) + '…' : 'N/D'}</span> •
                API Key: <span class="${volvoCfg.hasApiKey ? 'text-emerald-400' : 'text-rose-400'}">${volvoCfg.hasApiKey ? 'OK' : 'Mancante'}</span> •
                Token: <span class="${volvoCfg.hasAccessToken ? 'text-emerald-400' : 'text-amber-400'}">${volvoCfg.hasAccessToken ? 'Presente' : 'Assente'}</span>
              </div>
              <div class="flex gap-2">
                <input id="admin-volvo-token" type="text" placeholder="Incolla URL callback (?code=...) o Access Token" class="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-sky-500" />
                <button onclick="window.adminManager.submitAdminVolvoAuth()" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shrink-0">Collega</button>
              </div>
            </div>

            <div class="flex items-center gap-2 pt-1">
              <button onclick="if(window.mobilityManager) window.mobilityManager.sendVolvoCommand('${volvo.carLocked ? 'unlock' : 'lock'}')" class="flex-1 py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 active:scale-95">
                <i class="fa-solid fa-lock"></i>
                <span>${lockLabel}</span>
              </button>
              <button onclick="if(window.mobilityManager) window.mobilityManager.sendVolvoCommand('climatization_start')" class="flex-1 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 active:scale-95 shadow-md shadow-emerald-600/20">
                <i class="fa-solid fa-fan"></i>
                <span>Avvia Clima</span>
              </button>
            </div>
          </div>

          <!-- Card Wallbox ABB Terra AC -->
          <div data-admin-card="abb-wallbox" class="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-4 transition-all">
            <div class="flex items-center justify-between border-b border-slate-800 pb-3">
              <div class="flex items-center gap-2.5">
                <i class="fa-solid fa-charging-station text-sky-400 text-lg"></i>
                <div>
                  <h4 class="text-sm font-bold text-white">Wallbox ABB Terra AC</h4>
                  <span class="text-[10.5px] text-slate-400">ChargerSync Cloud</span>
                </div>
              </div>
              <span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold ${wallbox.connected ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'bg-slate-800 text-slate-400'}">
                ${wallbox.connected ? (wallbox.isCharging ? 'In Carica' : 'Pronta') : 'Standby'}
              </span>
            </div>

            <div class="grid grid-cols-2 gap-3">
              <div class="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                <span class="text-[10px] text-slate-400 uppercase font-semibold">Potenza Erogata</span>
                <div class="text-xl font-black text-sky-400 font-mono mt-0.5">${wallbox.powerW ?? 0} W</div>
              </div>
              <div class="p-3 rounded-xl bg-slate-950/80 border border-slate-800">
                <span class="text-[10px] text-slate-400 uppercase font-semibold">Corrente Massima</span>
                <div class="text-xl font-black text-white font-mono mt-0.5">${wbCurrentText} A</div>
              </div>
            </div>

            <div class="flex items-center gap-2 pt-2">
              <button onclick="if(window.mobilityManager) window.mobilityManager.sendWallboxCommand('${wallbox.isCharging ? 'stop' : 'start'}')" class="w-full py-2 px-3 rounded-xl ${wallbox.isCharging ? 'bg-rose-600 hover:bg-rose-500 text-white' : 'bg-sky-600 hover:bg-sky-500 text-white'} text-xs font-bold flex items-center justify-center gap-1.5 active:scale-95 shadow-md">
                <i class="fa-solid fa-bolt"></i>
                <span>${wallbox.isCharging ? 'Interrompi Ricarica' : 'Avvia Ricarica'}</span>
              </button>
            </div>
          </div>
        </div>

        ${this.renderDriveTripsAdminCard()}

      </div>
    `;
  },

  renderDriveTripsAdminCard() {
    const st = this.driveStatus;
    const badgeHtml = !st
      ? '<span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-slate-400">Verifica...</span>'
      : st.authMode === 'service_account'
        ? '<span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">Service Account Attivo</span>'
        : st.hasDriveToken
          ? `<span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">OAuth2 (${this.escapeHtml(st.driveEmail || 'Connesso')})</span>`
          : st.configured
            ? '<span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-sky-500/15 text-sky-300 border border-sky-500/30">Pronto</span>'
            : '<span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">Da Configurare</span>';

    const lastSyncStr = st?.lastSyncAt ? new Date(st.lastSyncAt).toLocaleString('it-IT') : 'Mai';
    const redirectUri = `${window.location.origin}/api/auth/google/callback`;

    return `
      <div data-admin-card="drive-trips-sync" class="p-5 rounded-2xl bg-slate-900/80 border border-slate-800 space-y-4 transition-all">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div class="flex items-center gap-2.5">
            <i class="fa-brands fa-google-drive text-emerald-400 text-lg"></i>
            <div>
              <div class="flex items-center gap-2">
                <h4 class="text-sm font-bold text-white">Google Drive &amp; Storico Viaggi Volvo</h4>
                ${badgeHtml}
              </div>
              <span class="text-[10.5px] text-slate-400">Sync automatico ogni 24h • Viaggi: <strong class="text-slate-200">${st?.totalTrips ?? '--'}</strong> (${st?.totalMonths ?? '--'} mesi) • Ultimo sync: ${this.escapeHtml(lastSyncStr)}</span>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button onclick="window.adminManager.syncAdminDriveNow(true)" ${this.driveLoading ? 'disabled' : ''} class="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1.5">
              <i class="fa-solid fa-rotate ${this.driveLoading ? 'fa-spin' : ''}"></i> Sincronizza Drive Ora
            </button>
            <label class="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold cursor-pointer flex items-center gap-1.5">
              <i class="fa-solid fa-file-excel text-emerald-400"></i> Importa .xlsx / .csv
              <input type="file" multiple accept=".xlsx,.csv" onchange="window.adminManager.importAdminLocalTripFiles(this.files)" class="hidden" />
            </label>
            <button onclick="if(window.mobilityManager){ window.mobilityManager.activeTab='trips'; } if(typeof switchArea==='function'){ switchArea('mobility'); }" class="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5">
              <i class="fa-solid fa-route text-sky-400"></i> Apri Storico Viaggi
            </button>
          </div>
        </div>

        ${st?.serviceAccountEmail ? `
          <div class="p-3.5 rounded-xl bg-emerald-950/25 border border-emerald-500/25 text-xs space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="font-bold text-emerald-300"><i class="fa-solid fa-robot mr-1.5"></i>Service Account Google rilevato sul server (consigliato — senza Client ID/Secret)</span>
              <button onclick="window.adminManager.copyDriveText('${this.escapeHtml(st.serviceAccountEmail)}')" class="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 text-[11px] font-semibold">
                <i class="fa-regular fa-copy mr-1"></i>Copia Email Service Account
              </button>
            </div>
            <div class="text-[11px] text-slate-300 font-mono bg-slate-950/70 px-2.5 py-1.5 rounded-lg border border-slate-800 break-all">${this.escapeHtml(st.serviceAccountEmail)}</div>
            <p class="text-[11px] text-slate-400 leading-relaxed">
              Per usarlo: 1) Abilita la <strong>Google Drive API</strong> nel tuo progetto Google Cloud Console • 2) Apri Google Drive e condividi la cartella <em>Consumi</em> con l'email qui sopra impostandola come <strong>Visualizzatore</strong> • 3) Clicca <strong>Sincronizza Drive Ora</strong>.
            </p>
          </div>
        ` : ''}

        ${st?.lastSyncError ? `
          <div class="p-3 rounded-xl bg-rose-950/40 border border-rose-500/30 text-[11px] text-rose-200 leading-relaxed">
            <i class="fa-solid fa-triangle-exclamation mr-1.5"></i>${this.formatErrorWithLinks(st.lastSyncError)}
          </div>
        ` : ''}

        <div data-admin-card="google-maps-ev" class="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2.5 transition-all">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span class="text-xs font-bold text-slate-200"><i class="fa-solid fa-charging-station text-emerald-400 mr-1.5"></i>Wallbox ABB Drive (Report PDF Mensili)</span>
              <div class="text-[10.5px] text-slate-400 mt-0.5">
                Sessioni: <strong class="text-slate-200">${this.wallboxDriveStatus?.totalSessions ?? '--'}</strong> (${this.wallboxDriveStatus?.totalMonths ?? '--'} mesi) •
                Stato: <span class="${this.wallboxDriveStatus?.configured ? 'text-emerald-400' : 'text-amber-400'}">${this.wallboxDriveStatus?.configured ? 'Connesso' : 'Da configurare'}</span>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <button onclick="window.adminManager.syncAdminWallboxDriveNow(true)" ${this.driveLoading ? 'disabled' : ''} class="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1.5">
                <i class="fa-solid fa-rotate ${this.driveLoading ? 'fa-spin' : ''}"></i> Sincronizza Wallbox Ora
              </button>
              <button onclick="if(window.mobilityManager){ window.mobilityManager.activeTab='wallbox'; } if(typeof switchArea==='function'){ switchArea('mobility'); }" class="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5">
                <i class="fa-solid fa-chart-column text-emerald-400"></i> Apri Storico Wallbox
              </button>
            </div>
          </div>
          <div class="flex flex-col sm:flex-row gap-2">
            <input id="admin-wallbox-drive-folder" type="text" placeholder="URL o ID cartella Drive Wallbox (${this.wallboxDriveStatus?.hasFolderId ? 'già impostato sul server' : 'opzionale'})" class="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500" />
            <button onclick="window.adminManager.saveWallboxDriveFolder()" ${this.driveLoading ? 'disabled' : ''} class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold shrink-0">Salva Cartella Wallbox</button>
          </div>
        </div>

        <div class="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs font-bold text-slate-200"><i class="fa-solid fa-sliders text-sky-400 mr-1.5"></i>Cartella Drive Volvo &amp; Credenziali OAuth2 (alternativa al Service Account)</span>
            <span class="text-[10.5px] text-slate-400">Redirect URI: <code class="text-slate-300">${this.escapeHtml(redirectUri)}</code></span>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <input id="admin-drive-folder" type="text" placeholder="URL o ID cartella Drive (${st?.hasFolderId ? 'già impostato sul server' : 'obbligatorio'})" class="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500" />
            <input id="admin-drive-client-id" type="text" placeholder="${st?.clientIdPreview ? 'Client ID: ' + this.escapeHtml(st.clientIdPreview) : 'Google OAuth Client ID (...apps.googleusercontent.com)'}" class="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500" />
            <input id="admin-drive-client-secret" type="password" placeholder="${st?.hasGoogleOAuth ? 'Client Secret già presente (lascia vuoto per mantenere)' : 'Google OAuth Client Secret'}" class="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500" />
          </div>
          <div class="flex flex-wrap items-center justify-end gap-2">
            <button onclick="window.adminManager.saveAndSyncDriveConfig(false)" ${this.driveLoading ? 'disabled' : ''} class="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold">
              Salva &amp; Sincronizza
            </button>
            <button onclick="window.adminManager.saveAndSyncDriveConfig(true)" ${this.driveLoading ? 'disabled' : ''} class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5">
              <i class="fa-brands fa-google-drive"></i> Autorizza OAuth2 Google
            </button>
          </div>
        </div>

        <div data-admin-card="google-maps-ev" class="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2.5 transition-all">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span class="text-xs font-bold text-slate-200"><i class="fa-solid fa-map-location-dot text-amber-400 mr-1.5"></i>Google Maps API (Mappa &amp; Geocoding EV Timeline)</span>
              <div class="text-[10.5px] text-slate-400 mt-0.5">
                Stato: <span class="${this.mapsConfigStatus?.configured ? 'text-emerald-400 font-semibold' : 'text-amber-400'}">${this.mapsConfigStatus?.configured ? 'Google Maps Attivo (' + this.escapeHtml(this.mapsConfigStatus.keyPreview || 'OK') + ')' : 'Fallback OpenStreetMap'}</span>
                • <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer" class="text-sky-400 hover:underline">Google Cloud Credentials ↗</a>
              </div>
            </div>
          </div>
          <div class="flex flex-col sm:flex-row gap-2">
            <input id="admin-google-maps-key" type="password" placeholder="${this.mapsConfigStatus?.configured ? 'Chiave Google Maps già salvata (incolla per sostituire)' : 'Incolla Google Maps API Key (Maps JS + Geocoding API)'}" class="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-emerald-500" />
            <button onclick="window.adminManager.saveGoogleMapsKey()" ${this.driveLoading ? 'disabled' : ''} class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shrink-0">Salva Chiave</button>
            ${this.mapsConfigStatus?.configured ? `<button onclick="window.adminManager.clearGoogleMapsKey()" ${this.driveLoading ? 'disabled' : ''} class="px-3 py-2 rounded-xl bg-slate-800 hover:bg-rose-950/60 text-slate-300 hover:text-rose-300 border border-slate-700 text-xs font-semibold shrink-0">Rimuovi</button>` : ''}
          </div>
        </div>
      </div>
    `;
  },

  async loadDriveTripsStatus() {
    this.driveLoading = true;
    try {
      const [volvoRes, wbRes, mapsRes] = await Promise.all([
        fetch('/api/ev-climate/volvo/trips?limit=1'),
        fetch('/api/ev-climate/wallbox/history?limit=1'),
        fetch('/api/ev-climate/volvo/trips/maps-config')
      ]);
      const volvoJson = await volvoRes.json();
      const wbJson = await wbRes.json();
      const mapsJson = await mapsRes.json();
      if (volvoJson.success) this.driveStatus = volvoJson.data?.status || null;
      if (wbJson.success) this.wallboxDriveStatus = wbJson.data?.status || null;
      if (mapsJson.success) this.mapsConfigStatus = mapsJson.data || null;
    } catch (_) {
      // silent
    } finally {
      this.driveLoading = false;
      if (this.activeTab === 'ev') this.renderView();
    }
  },

  async saveGoogleMapsKey() {
    const apiKey = document.getElementById('admin-google-maps-key')?.value?.trim() || '';
    if (!apiKey) {
      if (typeof window.showToast === 'function') window.showToast('Inserisci la Google Maps API Key', 'error');
      return;
    }
    this.driveLoading = true;
    this.renderView();
    try {
      const res = await fetch('/api/ev-climate/volvo/trips/maps-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey })
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Errore salvataggio chiave Google Maps');
      this.mapsConfigStatus = json.data || null;
      window.mobilityManager?.reloadMapsConfig?.();
      if (typeof window.showToast === 'function') window.showToast('Google Maps API Key salvata!', 'success');
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast(err.message, 'error');
    } finally {
      this.driveLoading = false;
      this.renderView();
    }
  },

  async clearGoogleMapsKey() {
    this.driveLoading = true;
    this.renderView();
    try {
      const res = await fetch('/api/ev-climate/volvo/trips/maps-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clear: true })
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Errore rimozione chiave Google Maps');
      this.mapsConfigStatus = json.data || null;
      window.mobilityManager?.reloadMapsConfig?.();
      if (typeof window.showToast === 'function') window.showToast('Chiave Google Maps rimossa (attivo fallback OSM)', 'info');
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast(err.message, 'error');
    } finally {
      this.driveLoading = false;
      this.renderView();
    }
  },

  async saveWallboxDriveFolder() {
    const folder = document.getElementById('admin-wallbox-drive-folder')?.value?.trim() || '';
    if (!folder) {
      if (typeof window.showToast === 'function') window.showToast('Inserisci URL o ID cartella Wallbox Drive', 'error');
      return;
    }
    this.driveLoading = true;
    this.renderView();
    try {
      const res = await fetch('/api/ev-climate/wallbox/history/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder })
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Errore salvataggio cartella Wallbox');
      this.wallboxDriveStatus = json.status || this.wallboxDriveStatus;
      await this.syncAdminWallboxDriveNow(true);
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast(err.message, 'error');
    } finally {
      this.driveLoading = false;
      this.renderView();
    }
  },

  async syncAdminWallboxDriveNow(force = true) {
    this.driveLoading = true;
    this.renderView();
    try {
      const res = await fetch('/api/ev-climate/wallbox/history/sync?limit=1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force })
      });
      const json = await res.json();
      this.wallboxDriveStatus = json.data?.status || this.wallboxDriveStatus;
      if (!json.success) throw new Error(json.error || 'Sincronizzazione Wallbox fallita');
      if (window.mobilityManager) window.mobilityManager.wallboxHistoryData = null;
      if (typeof window.showToast === 'function') {
        window.showToast(`Wallbox sincronizzata: ${json.data?.status?.totalSessions || 0} sessioni`, 'success');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast(err.message, 'error');
      await this.loadDriveTripsStatus();
    } finally {
      this.driveLoading = false;
      this.renderView();
    }
  },

  async copyDriveText(text) {
    try {
      await navigator.clipboard.writeText(text);
      if (typeof window.showToast === 'function') window.showToast('Email Service Account copiata', 'success');
    } catch (_) {
      if (typeof window.showToast === 'function') window.showToast(text, 'info');
    }
  },

  async saveAndSyncDriveConfig(triggerOAuth = false) {
    const folder = document.getElementById('admin-drive-folder')?.value?.trim() || '';
    const clientId = document.getElementById('admin-drive-client-id')?.value?.trim() || '';
    const clientSecret = document.getElementById('admin-drive-client-secret')?.value?.trim() || '';
    this.driveLoading = true;
    this.renderView();
    try {
      if (folder || clientId || clientSecret) {
        const cfgRes = await fetch('/api/ev-climate/volvo/trips/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ folder, clientId, clientSecret })
        });
        const cfgJson = await cfgRes.json();
        if (!cfgJson.success) throw new Error(cfgJson.error || 'Errore salvataggio configurazione Drive');
        this.driveStatus = cfgJson.status || this.driveStatus;
      }
      if (triggerOAuth) {
        const qs = folder ? `?folder=${encodeURIComponent(folder)}` : '';
        const res = await fetch(`/api/ev-climate/volvo/trips/drive-oauth${qs}`);
        const json = await res.json();
        if (!json.success || !json.url) throw new Error(json.error || 'Impossibile generare URL Google OAuth2');
        window.location.href = json.url;
        return;
      }
      await this.syncAdminDriveNow(true);
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast(err.message, 'error');
    } finally {
      this.driveLoading = false;
      this.renderView();
    }
  },

  async syncAdminDriveNow(force = true) {
    this.driveLoading = true;
    this.renderView();
    try {
      const res = await fetch('/api/ev-climate/volvo/trips/sync?limit=1', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force })
      });
      const json = await res.json();
      this.driveStatus = json.data?.status || this.driveStatus;
      if (!json.success) throw new Error(json.error || 'Sincronizzazione Drive fallita');
      if (window.mobilityManager) window.mobilityManager.tripsData = null;
      if (typeof window.showToast === 'function') {
        window.showToast(`Drive sincronizzato: ${json.data?.status?.totalTrips || 0} viaggi`, 'success');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast(err.message, 'error');
      await this.loadDriveTripsStatus();
    } finally {
      this.driveLoading = false;
      this.renderView();
    }
  },

  async importAdminLocalTripFiles(fileList) {
    if (!fileList || !fileList.length) return;
    this.driveLoading = true;
    this.renderView();
    try {
      const files = [];
      for (const file of Array.from(fileList)) {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
        files.push({ filename: file.name, contentBase64: btoa(binary) });
      }
      const res = await fetch('/api/ev-climate/volvo/trips/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files })
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Importazione fallita');
      this.driveStatus = json.data?.status || this.driveStatus;
      if (window.mobilityManager) window.mobilityManager.tripsData = null;
      if (typeof window.showToast === 'function') {
        window.showToast(`Importati ${json.importedCount} file nello storico viaggi`, 'success');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast(err.message, 'error');
    } finally {
      this.driveLoading = false;
      this.renderView();
    }
  },

  async submitAdminVolvoAuth() {
    const val = document.getElementById('admin-volvo-token')?.value?.trim();
    if (!val) {
      if (typeof window.showToast === 'function') window.showToast('Inserisci Access Token o URL callback', 'error');
      return;
    }
    try {
      const isCallbackOrCode = val.includes('code=') || !val.includes('.');
      const endpoint = isCallbackOrCode ? '/api/ev-climate/volvo/oauth-callback' : '/api/ev-climate/volvo/direct-token';
      const payload = isCallbackOrCode
        ? { callbackUrl: val, redirectUri: `${window.location.origin}/callback` }
        : { accessToken: val };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Autenticazione Volvo fallita');
      if (typeof window.showToast === 'function') window.showToast('Volvo EX30 collegata!', 'success');
      if (typeof window.loadDashboard === 'function') await window.loadDashboard();
    } catch (err) {
      if (typeof window.showToast === 'function') window.showToast(err.message, 'error');
    }
  }

  // =========================================================================
  // SCHEDA 5: 📹 SICUREZZA, TELECAMERE TAPO & GO2RTC
  // =========================================================================
  ,
  async pairHueBridge() {
    const btn = document.getElementById('btn-hue-pair');
    if (btn) btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i><span>Associazione in corso...</span>';
    try {
      const res = await fetch('/api/hue/pair', { method: 'POST' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Pairing fallito');
      showToast('Bridge Philips Hue associato con successo!', 'success');
      this.renderView();
    } catch (err) {
      showToast('Associazione Hue: ' + err.message, 'error');
    } finally {
      if (btn) btn.innerHTML = '<i class="fa-solid fa-link"></i><span>Associa Bridge (Link Button)</span>';
    }
  },

  async loadElectricityArchives() {
    const badge = document.getElementById('elec-archive-count-badge');
    const sel = document.getElementById('elec-archive-select');
    try {
      const res = await fetch('/api/admin/electricity/archives');
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Errore archivi elettrici');
      const archives = Array.isArray(json.archives) ? json.archives : [];
      if (badge) badge.textContent = `Archivi: ${archives.length}`;
      if (sel) {
        if (archives.length === 0) {
          sel.innerHTML = '<option value="">Nessun archivio JSON oltre 60gg presente</option>';
        } else {
          sel.innerHTML = archives.map((a) => {
            const kwh = a.dailySummary?.totalHouseKwh ?? '--';
            return `<option value="${a.fileName}">${a.date} · ${kwh} kWh (${Math.round((a.sizeBytes || 0) / 1024)} KB)</option>`;
          }).join('');
        }
      }
    } catch (err) {
      if (badge) badge.textContent = 'Archivi: N/D';
      if (typeof showToast === 'function') showToast(err.message, 'error');
    }
  },

  async runElectricityArchiveNow() {
    try {
      const res = await fetch('/api/admin/electricity/archive-now', { method: 'POST' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Errore archiviazione');
      if (typeof showToast === 'function') {
        showToast(`Archiviazione completata: ${json.archivedDays || 0} giorni esportati`, 'success');
      }
      await this.loadElectricityArchives();
    } catch (err) {
      if (typeof showToast === 'function') showToast(`Archivio Elettrico: ${err.message}`, 'error');
    }
  },

  downloadSelectedElectricityArchive() {
    const sel = document.getElementById('elec-archive-select');
    const fileName = sel?.value;
    if (!fileName) {
      if (typeof showToast === 'function') showToast('Seleziona prima un file archivio .json', 'warning');
      return;
    }
    window.open(`/api/admin/electricity/archives/${encodeURIComponent(fileName)}?download=1`, '_blank');
  },

  async loadDolomitiBillsStatus() {
    const box = document.getElementById('dolomiti-bills-admin-status');
    if (!box) return;
    try {
      const res = await fetch('/api/ev-climate/dolomiti/bills');
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Errore lettura stato bollette');
      this._renderDolomitiBillsBox(box, json.data);
    } catch (err) {
      box.innerHTML = `<div class="text-xs text-rose-400"><i class="fa-solid fa-triangle-exclamation mr-1"></i>${err.message}</div>`;
    }
  },

  async syncDolomitiBillsNow(force = false) {
    const box = document.getElementById('dolomiti-bills-admin-status');
    const btn = document.getElementById(force ? 'dolomiti-force-sync-btn' : 'dolomiti-sync-btn');
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin mr-1"></i>Sync in corso...';
    }
    try {
      const res = await fetch('/api/ev-climate/dolomiti/bills/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force: Boolean(force) })
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || 'Sync fallito');
      if (box && json.data) this._renderDolomitiBillsBox(box, json.data);
      if (typeof showToast === 'function') {
        const s = json.summary || json.data?.status || {};
        showToast(`Bollette Dolomiti sincronizzate (${s.electricityBillsCount ?? 0} Luce, ${s.gasBillsCount ?? 0} Gas)`, 'success');
      }
    } catch (err) {
      if (typeof showToast === 'function') showToast(`Sync Bollette: ${err.message}`, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  },

  _renderDolomitiBillsBox(box, data) {
    const st = data?.status || {};
    const elecBills = Array.isArray(data?.electricityBills) ? data.electricityBills : [];
    const gasBills = Array.isArray(data?.gasBills) ? data.gasBills : [];
    const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const lastSync = st.lastSyncAt ? new Date(st.lastSyncAt).toLocaleString('it-IT') : 'Mai';
    const recentElec = elecBills.slice(0, 3).map(b =>
      `<div class="flex items-center justify-between gap-2 text-[11px] py-1 border-b border-slate-800/60 last:border-0">
        <span class="text-slate-300 truncate">${esc(b.periodLabel || b.sourceFile)}</span>
        <span class="font-mono text-amber-300 shrink-0">${b.totalBollettaEur != null ? Number(b.totalBollettaEur).toFixed(2) + ' €' : '--'}</span>
      </div>`
    ).join('') || '<div class="text-[11px] text-slate-500">Nessuna bolletta luce sincronizzata.</div>';
    const recentGas = gasBills.slice(0, 3).map(b =>
      `<div class="flex items-center justify-between gap-2 text-[11px] py-1 border-b border-slate-800/60 last:border-0">
        <span class="text-slate-300 truncate">${esc(b.periodLabel || b.sourceFile)}</span>
        <span class="font-mono text-orange-300 shrink-0">${b.totalBollettaEur != null ? Number(b.totalBollettaEur).toFixed(2) + ' €' : '--'}</span>
      </div>`
    ).join('') || '<div class="text-[11px] text-slate-500">Nessuna bolletta gas sincronizzata.</div>';

    box.innerHTML = `
      <div class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          <span>Ultimo sync: <strong class="text-slate-200">${esc(lastSync)}</strong></span>
          ${st.lastSyncError ? `<span class="text-rose-400">Errore: ${esc(st.lastSyncError)}</span>` : '<span class="text-emerald-400">● Drive collegato (Luce &amp; Gas)</span>'}
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div class="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-bold text-amber-300">⚡ Luce (${st.electricityBillsCount ?? elecBills.length} bollette)</span>
              <span class="text-[11px] font-mono text-slate-300">${Number(st.electricityEurPerKwh || 0).toFixed(4)} €/kWh</span>
            </div>
            <div class="text-[10.5px] text-slate-400 truncate">${esc(st.electricityOffer || 'Tariffa Luce')} · Ultima: ${esc(st.latestElectricityPeriod || '--')}</div>
            <div class="pt-1 border-t border-slate-800/80">${recentElec}</div>
          </div>
          <div class="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-bold text-orange-300">🔥 Gas (${st.gasBillsCount ?? gasBills.length} bollette)</span>
              <span class="text-[11px] font-mono text-slate-300">${Number(st.gasEurPerSmc || 0).toFixed(4)} €/Smc</span>
            </div>
            <div class="text-[10.5px] text-slate-400 truncate">${esc(st.gasOffer || 'Tariffa Gas')} · Ultima: ${esc(st.latestGasPeriod || '--')}</div>
            <div class="pt-1 border-t border-slate-800/80">${recentGas}</div>
          </div>
        </div>
      </div>
    `;
  }

});

window.saveHueSensorConfig = async function() {
  const enabled = Boolean(document.getElementById('hue-sensor-enabled')?.checked);
  const nightTrailEnabled = Boolean(document.getElementById('hue-night-trail-enabled')?.checked);
  const sensitivity = Number(document.getElementById('hue-sensor-sensitivity')?.value ?? 2);

  try {
    const res = await fetch('/api/hue/sensor/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled, sensitivity, nightTrailEnabled })
    }).then((r) => r.json());
    if (res.success) {
      if (typeof showToast === 'function') showToast('✅ Configurazione Sensore Corridoio salvata', 'success');
      if (typeof loadDashboard === 'function') loadDashboard();
    } else {
      throw new Error(res.error || 'Errore salvataggio');
    }
  } catch (err) {
    if (typeof showToast === 'function') showToast('Errore Sensore Hue: ' + err.message, 'error');
  }
};

window._shellyDevicesCache = [];

window.loadShellyGen3Panel = async function() {
  const listEl = document.getElementById('admin-shelly-devices-list');
  if (!listEl) return;
  try {
    const json = await fetch('/api/shelly/status').then((r) => r.json());
    if (!json.success) throw new Error(json.error || 'Errore stato Shelly');
    const st = json.data || {};
    const devices = Array.isArray(st.devices) ? st.devices : [];
    window._shellyDevicesCache = devices;

    const badgeEl = document.getElementById('admin-shelly-summary-badge');
    if (badgeEl) {
      badgeEl.textContent = st.configuredCount > 0
        ? `${st.onlineCount || 0}/${st.configuredCount} Online`
        : 'Non configurato';
    }
    const totalEl = document.getElementById('admin-shelly-total-w');
    if (totalEl) totalEl.textContent = `${Math.round(st.totalPowerW || 0)} W`;

    if (devices.length === 0) {
      listEl.innerHTML = '<div class="col-span-full text-xs text-slate-500">Nessun dispositivo Shelly configurato.</div>';
      return;
    }

    const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    listEl.innerHTML = devices.map((d) => `
      <div class="p-3.5 rounded-xl bg-slate-900/70 border ${d.online ? (d.isOn ? 'border-emerald-500/30' : 'border-slate-700') : 'border-slate-800'} space-y-2">
        <div class="flex items-center justify-between gap-2">
          <div class="font-bold text-white text-xs truncate">${esc(d.name)} ${d.pin ? `<span class="text-[10px] text-cyan-400">#${esc(d.pin)}</span>` : ''}</div>
          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${d.online ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-800 text-slate-400'}">
            ${d.online ? 'Online' : (d.configured ? 'Offline' : 'Host mancante')}
          </span>
        </div>
        <div class="text-[11px] text-slate-400 flex items-center justify-between">
          <span>${esc(d.room)} · <code class="text-slate-300">${esc(d.host || '—')}</code></span>
          <span class="font-mono text-cyan-300 font-bold">${Math.round(d.powerW || 0)} W</span>
        </div>
        <div class="flex items-center justify-between pt-1">
          <div class="flex items-center gap-1.5 text-[10px]">
            ${d.alwaysOn ? '<span class="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">Always-ON</span>' : ''}
          </div>
          <button type="button" onclick="window.toggleShellyGen3Device?.('${esc(d.id)}', ${!d.isOn})" class="px-2.5 py-1 rounded-lg text-[11px] font-bold ${d.isOn ? 'bg-rose-600/80 hover:bg-rose-500 text-white' : 'bg-emerald-600/80 hover:bg-emerald-500 text-white'}">
            ${d.isOn ? 'Spegni (OFF)' : 'Accendi (ON)'}
          </button>
        </div>
      </div>
    `).join('');
  } catch (err) {
    const safeMsg = String(err?.message || 'Errore').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    listEl.innerHTML = `<div class="col-span-full text-xs text-rose-400">Errore caricamento Shelly: ${safeMsg}</div>`;
  }
};

window.testShellyGen3Device = async function() {
  const host = (document.getElementById('shelly-form-host')?.value || '').trim();
  if (!host) {
    if (typeof showToast === 'function') showToast('Inserisci un Host/IP LAN prima del test', 'warning');
    return;
  }
  try {
    const json = await fetch('/api/shelly/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host })
    }).then((r) => r.json());
    if (!json.success) throw new Error(json.error || 'Test RPC fallito');
    if (typeof showToast === 'function') {
      showToast(`✅ Shelly OK (${json.info?.model || 'Gen3'}): ${json.status?.isOn ? 'ON' : 'OFF'} · ${Math.round(json.status?.powerW || 0)}W`, 'success');
    }
  } catch (err) {
    if (typeof showToast === 'function') showToast(`Errore test Shelly: ${err.message}`, 'error');
  }
};

window.saveShellyGen3Device = async function() {
  const id = (document.getElementById('shelly-form-id')?.value || '').trim().toLowerCase();
  const name = (document.getElementById('shelly-form-name')?.value || '').trim();
  const room = (document.getElementById('shelly-form-room')?.value || 'Casa').trim();
  const host = (document.getElementById('shelly-form-host')?.value || '').trim();
  const alwaysOn = Boolean(document.getElementById('shelly-form-always-on')?.checked);
  const powerCutProtected = Boolean(document.getElementById('shelly-form-protected')?.checked);
  const includeInHouseSum = document.getElementById('shelly-form-include-sum')?.checked !== false;

  if (!id || !name) {
    if (typeof showToast === 'function') showToast('ID e Nome sono obbligatori', 'warning');
    return;
  }

  const list = Array.isArray(window._shellyDevicesCache) ? [...window._shellyDevicesCache] : [];
  const idx = list.findIndex((d) => d.id === id);
  const nextDev = {
    id,
    name,
    room,
    host,
    model: (idx >= 0 && list[idx].model) || 'S3SW-001P16EU',
    pin: idx >= 0 ? list[idx].pin : (id === 'cappa_cucina' ? 59 : null),
    alwaysOn,
    powerCutProtected,
    includeInHouseSum,
    enabled: true
  };
  if (idx >= 0) list[idx] = nextDev;
  else list.push(nextDev);

  try {
    const json = await fetch('/api/shelly/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ devices: list })
    }).then((r) => r.json());
    if (!json.success) throw new Error(json.error || 'Errore salvataggio');
    if (typeof showToast === 'function') showToast('✅ Configurazione Shelly Gen3 salvata', 'success');
    await window.loadShellyGen3Panel();
  } catch (err) {
    if (typeof showToast === 'function') showToast(`Errore salvataggio Shelly: ${err.message}`, 'error');
  }
};

window.toggleShellyGen3Device = async function(deviceId, turnOn) {
  try {
    const json = await fetch(`/api/shelly/devices/${encodeURIComponent(deviceId)}/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ on: Boolean(turnOn) })
    }).then((r) => r.json());
    if (!json.success) throw new Error(json.error || 'Comando fallito');
    if (typeof showToast === 'function') showToast(`Shelly ${deviceId}: ${turnOn ? 'ON' : 'OFF'}`, 'success');
    await window.loadShellyGen3Panel();
  } catch (err) {
    if (typeof showToast === 'function') showToast(`Errore toggle Shelly: ${err.message}`, 'error');
  }
};

window._lsStateCache = null;

window.renderLoadSheddingPriorityList = function() {
  const container = document.getElementById('ls-priority-list');
  const st = window._lsStateCache;
  if (!container || !st) return;
  const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const list = Array.isArray(st.config?.priorityList) ? st.config.priorityList : [];
  const liveById = new Map((st.candidates || []).map((c) => [c.id, c]));

  if (list.length === 0) {
    container.innerHTML = '<div class="text-slate-500">Nessun dispositivo in lista priorità.</div>';
    return;
  }

  container.innerHTML = list.map((item, idx) => {
    const live = liveById.get(item.id) || {};
    const powerW = Math.round(Number(live.livePowerW || 0));
    const isProt = Boolean(live.protected);
    const powerBadge = powerW > 0
      ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">${powerW} W</span>`
      : `<span class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-800 text-slate-400 border border-slate-700">0 W</span>`;
    const protBadge = isProt
      ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">Always-ON</span>`
      : '';
    return `
      <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-900/70 border border-slate-800">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="text-[10px] font-mono text-slate-500 w-5">#${idx + 1}</span>
          <input type="checkbox" ${item.enabled !== false ? 'checked' : ''} onchange="window.toggleLoadSheddingPriority(${idx}, this.checked)" class="rounded border-slate-600 bg-slate-950" />
          <div class="truncate">
            <span class="font-semibold text-white">${esc(item.name)}</span>
            ${item.room ? `<span class="text-[11px] text-slate-400 ml-1">(${esc(item.room)})</span>` : ''}
          </div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          ${protBadge}
          ${powerBadge}
          <button type="button" onclick="window.moveLoadSheddingPriority(${idx}, -1)" ${idx === 0 ? 'disabled' : ''} class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-200">↑</button>
          <button type="button" onclick="window.moveLoadSheddingPriority(${idx}, 1)" ${idx === list.length - 1 ? 'disabled' : ''} class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-200">↓</button>
        </div>
      </div>
    `;
  }).join('');
};

window.moveLoadSheddingPriority = function(idx, dir) {
  const list = window._lsStateCache?.config?.priorityList;
  if (!Array.isArray(list)) return;
  const target = idx + dir;
  if (target < 0 || target >= list.length) return;
  const [moved] = list.splice(idx, 1);
  list.splice(target, 0, moved);
  window.renderLoadSheddingPriorityList();
};

window.toggleLoadSheddingPriority = function(idx, enabled) {
  const list = window._lsStateCache?.config?.priorityList;
  if (!Array.isArray(list) || !list[idx]) return;
  list[idx].enabled = Boolean(enabled);
};

window.loadLoadSheddingPanel = async function() {
  try {
    const json = await fetch('/api/load-shedding/status').then((r) => r.json());
    if (!json.success || !json.data) return;
    const st = json.data;
    window._lsStateCache = st;

    const badge = document.getElementById('ls-state-badge');
    if (badge) {
      const map = {
        active: ['Attivo', 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'],
        dry_run: ['Simulazione (Dry-Run)', 'bg-amber-500/15 text-amber-300 border-amber-500/30'],
        paused: ['In pausa', 'bg-slate-800 text-slate-400 border-slate-700'],
        disabled: ['Disabilitato', 'bg-rose-500/15 text-rose-300 border-rose-500/30']
      };
      const [label, cls] = map[st.state] || map.active;
      badge.textContent = label;
      badge.className = `px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${cls}`;
    }

    const indoorEl = document.getElementById('ls-indoor-w');
    const mainEl = document.getElementById('ls-main-w');
    if (indoorEl) indoorEl.textContent = `${Math.round(st.loads?.indoorLoadW || 0)} W`;
    if (mainEl) mainEl.textContent = `${Math.round(st.loads?.mainMeterTotalW || 0)} W`;

    const cfg = st.config || {};
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };
    setVal('ls-cfg-warning-w', cfg.indoorWarningW ?? 2800);
    setVal('ls-cfg-indoor-shed-w', cfg.indoorShedW ?? 3300);
    setVal('ls-cfg-critical-shed-w', cfg.indoorCriticalShedW ?? 4000);
    setVal('ls-cfg-emergency-shed-w', cfg.indoorEmergencyShedW ?? 5300);
    setVal('ls-cfg-main-shed-w', cfg.mainBreakerShedW ?? 6000);
    setVal('ls-cfg-moderate-persist-s', cfg.moderatePersistSeconds ?? 45);
    setVal('ls-cfg-persist-s', cfg.persistSeconds ?? 15);
    setVal('ls-cfg-emergency-persist-s', cfg.emergencyPersistSeconds ?? 10);
    setVal('ls-cfg-cooldown-s', cfg.cooldownBetweenShedsSeconds ?? 20);
    setVal('ls-cfg-min-w', cfg.minDevicePowerW ?? 80);
    setVal('ls-cfg-dyson-mode', cfg.dysonShedMode || 'heat_off');
    setChk('ls-cfg-enabled', cfg.enabled !== false);
    setChk('ls-cfg-thermal-curve', cfg.useThermalCurve !== false);
    setChk('ls-cfg-dryrun', Boolean(cfg.dryRun));
    setChk('ls-cfg-nest', cfg.announceOnNest !== false);
    setVal('ls-cfg-nest-start-h', cfg.nestActiveStartHour ?? 8);
    setVal('ls-cfg-nest-end-h', cfg.nestActiveEndHour ?? 20);
    setChk('ls-cfg-wb-proactive', cfg.wallboxProactiveBalance !== false);
    setVal('ls-cfg-wb-max-a', cfg.wallboxMaxAmps ?? 26);
    setVal('ls-cfg-wb-restore-s', cfg.wallboxRestoreHoldSeconds ?? 150);
    setChk('ls-cfg-shelly-autorestore', cfg.shellyAutoRestoreEnabled !== false);
    setVal('ls-cfg-shelly-restore-s', cfg.shellyAutoRestoreSeconds ?? 15);

    const wbBadge = document.getElementById('ls-wb-balance-badge');
    if (wbBadge) {
      const wb = st.wallboxBalance || {};
      const wbErr = st.wallboxError || {};
      if (wbErr.consecutiveErrors > 0 && wbErr.backoffUntilMs > Date.now()) {
        wbBadge.textContent = 'Cloud ABB in backoff';
        wbBadge.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-rose-500/40';
      } else if (wb.pausedByShedding) {
        wbBadge.textContent = 'In pausa per casa';
        wbBadge.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-300 border border-rose-500/30';
      } else if (wb.throttled && wb.appliedAmps) {
        wbBadge.textContent = `Modulata a ${wb.appliedAmps}A`;
        wbBadge.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30';
      } else {
        wbBadge.textContent = 'Normale';
        wbBadge.className = 'px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30';
      }
    }

    window.renderLoadSheddingPriorityList();

    const evEl = document.getElementById('ls-events-list');
    if (evEl) {
      const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const evs = Array.isArray(st.events) ? st.events.slice(0, 8) : [];
      evEl.innerHTML = evs.length === 0
        ? '<div class="text-slate-500">Nessun intervento registrato.</div>'
        : evs.map((e) => `
          <div class="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-slate-900/50 border border-slate-800/80">
            <div>
              <span class="font-bold ${e.simulated ? 'text-amber-300' : 'text-rose-300'}">${e.simulated ? '[SIM]' : '[TAGLIO]'}</span>
              <span class="text-white font-semibold ml-1">${esc(e.deviceName)}</span>
              <span class="text-slate-400 ml-1">(${Math.round(e.powerW || 0)} W · ${esc(e.reason)})</span>
            </div>
            <span class="text-[10px] font-mono text-slate-500 shrink-0">${esc(new Date(e.timestamp).toLocaleString('it-IT'))}</span>
          </div>
        `).join('');
    }
  } catch (_) {}
};

window.saveLoadSheddingConfig = async function() {
  const num = (id, fb) => Number(document.getElementById(id)?.value ?? fb);
  const chk = (id) => Boolean(document.getElementById(id)?.checked);
  const str = (id, fb) => String(document.getElementById(id)?.value ?? fb);
  const payload = {
    enabled: chk('ls-cfg-enabled'),
    dryRun: chk('ls-cfg-dryrun'),
    useThermalCurve: chk('ls-cfg-thermal-curve'),
    dysonShedMode: str('ls-cfg-dyson-mode', 'heat_off'),
    announceOnNest: chk('ls-cfg-nest'),
    nestActiveStartHour: num('ls-cfg-nest-start-h', 8),
    nestActiveEndHour: num('ls-cfg-nest-end-h', 20),
    indoorWarningW: num('ls-cfg-warning-w', 2800),
    indoorShedW: num('ls-cfg-indoor-shed-w', 3300),
    indoorCriticalShedW: num('ls-cfg-critical-shed-w', 4000),
    indoorEmergencyShedW: num('ls-cfg-emergency-shed-w', 5300),
    mainBreakerShedW: num('ls-cfg-main-shed-w', 6000),
    moderatePersistSeconds: num('ls-cfg-moderate-persist-s', 45),
    persistSeconds: num('ls-cfg-persist-s', 15),
    emergencyPersistSeconds: num('ls-cfg-emergency-persist-s', 10),
    cooldownBetweenShedsSeconds: num('ls-cfg-cooldown-s', 20),
    minDevicePowerW: num('ls-cfg-min-w', 80),
    wallboxProactiveBalance: chk('ls-cfg-wb-proactive'),
    wallboxMaxAmps: num('ls-cfg-wb-max-a', 26),
    wallboxRestoreHoldSeconds: num('ls-cfg-wb-restore-s', 150),
    shellyAutoRestoreEnabled: chk('ls-cfg-shelly-autorestore'),
    shellyAutoRestoreSeconds: num('ls-cfg-shelly-restore-s', 15),
    priorityList: window._lsStateCache?.config?.priorityList
  };
  try {
    const json = await fetch('/api/load-shedding/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then((r) => r.json());
    if (!json.success) throw new Error(json.error || 'Salvataggio fallito');
    if (typeof showToast === 'function') showToast('✅ Regole Load Shedding salvate', 'success');
    await window.loadLoadSheddingPanel();
  } catch (err) {
    if (typeof showToast === 'function') showToast(`Errore salvataggio Load Shedding: ${err.message}`, 'error');
  }
};

window.simulateLoadShedding = async function() {
  try {
    const json = await fetch('/api/load-shedding/simulate', { method: 'POST' }).then((r) => r.json());
    if (!json.success) throw new Error(json.error || 'Simulazione fallita');
    const act = json.result?.action || 'nominal';
    const nextCand = json.result?.nextCandidate;
    const msg = act === 'simulated_shed'
      ? `🧪 Simulazione: verrebbe spento ${json.result?.event?.deviceName} (${json.result?.event?.powerW} W)`
      : nextCand
        ? `🧪 Simulazione: carico nominale — prossimo candidato attivo: ${nextCand.name} (${nextCand.powerW} W)`
        : `🧪 Simulazione completata: stato ${act} (nessun carico attivo sacrificabile)`;
    if (typeof showToast === 'function') showToast(msg, 'info');
    await window.loadLoadSheddingPanel();
  } catch (err) {
    if (typeof showToast === 'function') showToast(`Errore simulazione: ${err.message}`, 'error');
  }
};

window.openEcoGuardTab = function() {
  localStorage.setItem('energy_active_tab', 'ecoguard');
  if (typeof switchArea === 'function') switchArea('energy');
};

window.toggleEcoGuardMaster = async function(enabled) {
  try {
    const res = await fetch('/api/system/modules/eco_guard/toggle', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: Boolean(enabled) })
    });
    const json = await res.json();
    if (!res.ok || !json?.success) throw new Error(json?.error || 'Toggle fallito');
    if (json.data) {
      if (typeof window.homeData === 'object' && window.homeData !== null) {
        window.homeData.modules = json.data;
      }
      window.applyModuleVisibilityToNav?.();
      window.dispatchEvent(new CustomEvent('modules:changed', { detail: json.data }));
    }
    if (typeof showToast === 'function') {
      showToast(enabled ? '✅ Eco-Guard abilitato' : '⏸️ Eco-Guard disabilitato (dati preservati su TiDB)', 'success');
    }
    await window.loadEcoGuardAdminPanel?.();
  } catch (err) {
    if (typeof showToast === 'function') showToast(`Errore toggle Eco-Guard: ${err.message}`, 'error');
  }
};

window.loadEcoGuardAdminPanel = async function() {
  const sumEl = document.getElementById('eg-admin-summary');
  if (!sumEl) return;
  try {
    const res = await fetch('/api/eco-guard/status');
    if (res.status === 503) {
      sumEl.textContent = 'Modulo Eco-Guard in pausa o non inizializzato.';
      return;
    }
    const json = await res.json();
    if (!json?.success || !json.data) return;
    const d = json.data;
    const td = document.getElementById('eg-admin-training-days');
    const mr = document.getElementById('eg-admin-min-roi-w');
    const lm = document.getElementById('eg-admin-lights-mode');
    if (td) td.value = String(d.config?.trainingDays || 14);
    if (mr) mr.value = String(d.config?.minRoiStandbyW ?? 1.5);
    if (lm) lm.value = d.config?.lights?.mode || 'active';
    const pct = d.training?.progressPct ?? 0;
    const saved = Number(d.summary?.savedEur || 0).toFixed(2);
    sumEl.innerHTML = `Training: <strong class="text-white">${d.training?.daysObserved || 0}/${d.training?.trainingDays || 14} gg (${pct}%)</strong> · Luci: <strong class="text-emerald-300">${d.lights?.mode || 'active'}</strong> · Risparmio certificato: <strong class="text-emerald-400">€${saved}</strong>`;
  } catch (_) {}
};

window.saveEcoGuardAdminConfig = async function() {
  try {
    const trainingDays = Number(document.getElementById('eg-admin-training-days')?.value || 14);
    const minRoiStandbyW = Number(document.getElementById('eg-admin-min-roi-w')?.value ?? 1.5);
    const lightsMode = document.getElementById('eg-admin-lights-mode')?.value || 'active';
    const res = await fetch('/api/eco-guard/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trainingDays, minRoiStandbyW, lights: { mode: lightsMode } })
    });
    const json = await res.json();
    if (!res.ok || !json?.success) throw new Error(json?.error || 'Salvataggio fallito');
    if (typeof showToast === 'function') showToast('✅ Configurazione Eco-Guard salvata', 'success');
    await window.loadEcoGuardAdminPanel();
  } catch (err) {
    if (typeof showToast === 'function') showToast(`Errore salvataggio Eco-Guard: ${err.message}`, 'error');
  }
};
