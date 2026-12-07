/**
 * Home Smart OS - Core Application Router & Lifecycle Manager
 * Coordina la navigazione tra le 3 macro-aree (La Mia Casa, Consumi & Energia, Amministrazione),
 * la gestione sessioni / PIN Kiosk, la barra rapida superiore, i comandi vocali/AI
 * e il ciclo di refresh continuo della telemetria domestica.
 */

window.currentArea = 'home';
window.homeData = null;
window.isModuleEnabled = (id) => window.homeData?.modules?.states?.[id] !== false;

window.applyModuleVisibilityToNav = function applyModuleVisibilityToNav() {
  if (!window.homeData?.modules?.states) return;
  const vis = {
    calendar: window.isModuleEnabled('calendar_hub'),
    mobility: window.isModuleEnabled('volvo_ev') || window.isModuleEnabled('abb_wallbox'),
    energy: window.isModuleEnabled('meross_plugs') || window.isModuleEnabled('dolomiti_bills') || window.isModuleEnabled('bosch_climate')
  };
  for (const [area, allowed] of Object.entries(vis)) {
    document.querySelectorAll(`[data-area="${area}"]`).forEach((el) => {
      el.classList.toggle('hidden', !allowed);
    });
  }
  if (Object.prototype.hasOwnProperty.call(vis, window.currentArea) && !vis[window.currentArea]) {
    if (typeof switchArea === 'function') switchArea('home');
  }
  window.homeVueBridge?.syncAdminSnapshot?.();
};
let currentPinBuffer = '';
const HOME_SNAPSHOT_CACHE_KEY = 'home_smart_os_snapshot_v1';
const HOME_SNAPSHOT_MAX_AGE_MS = 15 * 60 * 1000;

function hydrateDashboardFromCache() {
  try {
    const raw = localStorage.getItem(HOME_SNAPSHOT_CACHE_KEY);
    if (!raw) return false;
    const cached = JSON.parse(raw);
    if (!cached || !cached.data || !cached.ts) return false;
    if ((Date.now() - Number(cached.ts)) > HOME_SNAPSHOT_MAX_AGE_MS) return false;
    window.homeData = {
      ...cached.data,
      avatars: window._homeAvatarsCache || { alex: null, cinzia: null }
    };
    window.applyModuleVisibilityToNav();
    updateHeaderMetrics(window.homeData);
    if (window.currentArea === 'home' && window.floorplan) {
      window.floorplan.render();
    }
    return true;
  } catch (_) {
    return false;
  }
}

function saveDashboardCache(data) {
  try {
    if (!data || typeof data !== 'object') return;
    const slimData = { ...data, avatars: undefined };
    localStorage.setItem(HOME_SNAPSHOT_CACHE_KEY, JSON.stringify({
      ts: Date.now(),
      data: slimData
    }));
  } catch (_) {}
}

function loadHomeAvatarsOnce() {
  if (window._homeAvatarsLoaded) return Promise.resolve(window._homeAvatarsCache || { alex: null, cinzia: null });
  if (window._homeAvatarsPromise) return window._homeAvatarsPromise;
  window._homeAvatarsPromise = fetch('/api/avatars')
    .then((res) => (res.ok ? res.json() : null))
    .then((json) => {
      if (json && json.success && json.data) {
        window._homeAvatarsCache = json.data;
        window._homeAvatarsLoaded = true;
        if (window.homeData) {
          window.homeData.avatars = json.data;
        }
        if (window.currentArea === 'home' && window.floorplan) {
          window.floorplan.render();
        }
      }
      return window._homeAvatarsCache || { alex: null, cinzia: null };
    })
    .catch(() => window._homeAvatarsCache || { alex: null, cinzia: null })
    .finally(() => {
      window._homeAvatarsPromise = null;
    });
  return window._homeAvatarsPromise;
}

// Inizializzazione al caricamento della pagina
document.addEventListener('DOMContentLoaded', async () => {
  setupNavigation();
  setupAssistantForm();
  initKioskWakeLock();
  hydrateDashboardFromCache();
  await Promise.all([checkAuth(), loadDashboard()]);

  // Gestione deep-link post-callback OAuth (es. Google Drive sync)
  const urlParams = new URLSearchParams(window.location.search);
  const reqArea = urlParams.get('area');
  const reqTab = urlParams.get('tab');
  if (reqArea) {
    if (reqArea === 'mobility' && reqTab && window.mobilityManager) {
      window.mobilityManager.activeTab = reqTab;
    }
    if (reqArea === 'admin' && reqTab && window.adminManager) {
      window.adminManager.activeTab = reqTab;
    }
    switchArea(reqArea);
    if (urlParams.get('drive_connected') === '1') {
      showToast('Google Drive collegato! Sincronizzazione viaggi avviata.', 'success');
      if (window.mobilityManager) window.mobilityManager.loadTripsData();
    } else if (urlParams.get('drive_error')) {
      showToast('Errore Google Drive: ' + urlParams.get('drive_error'), 'error');
    } else if (urlParams.get('gmail_connected')) {
      showToast('Gmail (' + urlParams.get('gmail_connected') + ') collegato!', 'success');
    } else if (urlParams.get('gmail_error')) {
      showToast('Errore Gmail OAuth: ' + urlParams.get('gmail_error'), 'error');
    }
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  // Polling automatico adattivo: 60s quando SSE è connesso, 30s in fallback
  const scheduleNextPoll = () => {
    const delayMs = window.sseConnected ? 60000 : 30000;
    setTimeout(async () => {
      await loadDashboard();
      window.notificationsManager?.refreshBadgeAndFeed(true);
      scheduleNextPoll();
    }, delayMs);
  };
  scheduleNextPoll();
  window.notificationsManager?.refreshBadgeAndFeed(true);

  // Registrazione Service Worker PWA per Web Push
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
});

function _urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

window.subscribeWebPush = async function subscribeWebPush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    throw new Error('Web Push non supportato su questo browser');
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Permesso notifiche negato dall\'utente');
  }
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const keyRes = await fetch('/api/push/vapid-public-key');
  const keyData = await keyRes.json();
  if (!keyRes.ok || !keyData.publicKey) {
    throw new Error(keyData.error || 'Chiave VAPID pubblica non disponibile');
  }
  const subscription = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: _urlBase64ToUint8Array(keyData.publicKey)
  });
  const subRes = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      subscription,
      userAgent: navigator.userAgent
    })
  });
  const subData = await subRes.json();
  if (!subRes.ok || !subData.success) {
    throw new Error(subData.error || 'Errore salvataggio sottoscrizione');
  }
  return subData;
};

function escapeMailHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Routing tra le Macro-Aree
 */
function switchArea(area) {
  window.currentArea = area;

  const areaHome = document.getElementById('area-home');
  const areaCalendar = document.getElementById('area-calendar');
  const areaEnergy = document.getElementById('area-energy');
  const areaMobility = document.getElementById('area-mobility');
  const areaAdmin = document.getElementById('area-admin');
  const areaStatus = document.getElementById('area-status');
  const areaNotifications = document.getElementById('area-notifications');

  // Gestione visibilità sezioni
  if (areaHome) areaHome.classList.toggle('hidden', area !== 'home');
  if (areaCalendar) areaCalendar.classList.toggle('hidden', area !== 'calendar');
  if (areaEnergy) areaEnergy.classList.toggle('hidden', area !== 'energy');
  if (areaMobility) areaMobility.classList.toggle('hidden', area !== 'mobility');
  if (areaAdmin) areaAdmin.classList.toggle('hidden', area !== 'admin');
  if (areaStatus) areaStatus.classList.toggle('hidden', area !== 'status');
  if (areaNotifications) areaNotifications.classList.toggle('hidden', area !== 'notifications');

  // Aggiorna pulsanti Navigazione nella Sidebar Sinistra
  document.querySelectorAll('.nav-area-btn').forEach(btn => {
    const isTarget = btn.getAttribute('data-area') === area;
    if (isTarget) {
      btn.className = 'nav-area-btn w-full px-3.5 py-2.5 rounded-xl text-xs font-bold bg-gradient-to-r from-cyan-600 to-emerald-600 text-white shadow-md shadow-cyan-500/25 transition-all flex items-center gap-3';
    } else {
      btn.className = 'nav-area-btn w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-slate-900/80 text-slate-300 hover:text-white hover:bg-slate-800 transition-all flex items-center gap-3';
    }
  });

  // Mostra pulsante Filtri & Device solo nella vista Casa
  const rightBtn = document.getElementById('btn-right-drawer');
  if (rightBtn) rightBtn.classList.toggle('hidden', area !== 'home');

  // Aggiorna stato attivo del pulsante rapido Amministrazione nell'header
  const headerAdminBtn = document.getElementById('btn-header-admin');
  if (headerAdminBtn) {
    headerAdminBtn.className = area === 'admin'
      ? 'h-9 w-9 rounded-xl bg-gradient-to-r from-cyan-600 to-emerald-600 text-white border border-cyan-400/50 flex items-center justify-center shadow-md shadow-cyan-500/20 transition-all active:scale-95'
      : 'h-9 w-9 rounded-xl bg-slate-800/80 hover:bg-cyan-500/15 text-cyan-400 hover:text-cyan-200 border border-slate-700/60 hover:border-cyan-500/40 flex items-center justify-center transition-all active:scale-95';
    headerAdminBtn.title = area === 'admin'
      ? 'Torna alla Piantina (La Mia Casa)'
      : 'Amministrazione & Hub';
  }

  // Chiudi sidebar sinistra dopo il cambio sezione
  if (typeof toggleLeftSidebar === 'function') toggleLeftSidebar(false);

  // Aggiorna Bottom Navigation Bar (Mobile, se presente)
  document.querySelectorAll('.mobile-nav-btn').forEach(btn => {
    const isTarget = btn.getAttribute('data-area') === area;
    if (isTarget) {
      btn.className = 'mobile-nav-btn flex-1 py-3 text-indigo-400 flex flex-col items-center justify-center text-xs font-bold border-t-2 border-indigo-500 bg-slate-900/90 transition-all';
    } else {
      btn.className = 'mobile-nav-btn flex-1 py-3 text-slate-400 hover:text-slate-200 flex flex-col items-center justify-center text-xs font-medium border-t-2 border-transparent transition-all';
    }
  });

  // Renderizza modulo di destinazione
  if (area === 'home' && window.floorplan) {
    if (typeof window.floorplan.setViewMode === 'function') {
      window.floorplan.setViewMode(window.floorplan.viewMode || 'bento');
    } else {
      window.floorplan.render();
    }
  } else if (area === 'calendar' && window.calendarManager) {
    window.calendarManager.renderView();
  } else if (area === 'energy' && window.energyManager) {
    window.energyManager.renderView();
  } else if (area === 'mobility' && window.mobilityManager) {
    window.mobilityManager.renderView();
  } else if (area === 'admin' && window.adminManager) {
    window.adminManager.renderView();
  } else if (area === 'status' && window.statusManager) {
    window.statusManager.renderView();
  } else if (area === 'notifications' && window.notificationsManager) {
    window.notificationsManager.renderView();
  }
}

/**
 * Configura pulsanti di navigazione
 */
function setupNavigation() {
  document.querySelectorAll('.nav-area-btn, .mobile-nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetArea = btn.getAttribute('data-area');
      if (targetArea) switchArea(targetArea);
    });
  });
}

function updateSidebarBackdrop() {
  const leftOpen = !document.getElementById('left-sidebar')?.classList.contains('-translate-x-full');
  const rightOpen = !document.getElementById('right-sidebar')?.classList.contains('translate-x-full');
  const backdrop = document.getElementById('sidebar-backdrop');
  if (backdrop) backdrop.classList.toggle('hidden', !(leftOpen || rightOpen));
}

function toggleLeftSidebar(forceState) {
  const sb = document.getElementById('left-sidebar');
  if (!sb) return;
  const isClosed = sb.classList.contains('-translate-x-full');
  const open = typeof forceState === 'boolean' ? forceState : isClosed;
  if (open) {
    // Chiudi eventuale sidebar destra per evitare sovrapposizioni
    const rsb = document.getElementById('right-sidebar');
    if (rsb) rsb.classList.add('translate-x-full');
    if (window.floorplan) window.floorplan.rightDrawerOpen = false;
    sb.classList.remove('-translate-x-full');
  } else {
    sb.classList.add('-translate-x-full');
  }
  updateSidebarBackdrop();
}

function closeAllSidebars() {
  document.getElementById('left-sidebar')?.classList.add('-translate-x-full');
  document.getElementById('right-sidebar')?.classList.add('translate-x-full');
  if (window.floorplan) window.floorplan.rightDrawerOpen = false;
  updateSidebarBackdrop();
}

function toggleAiPopover(forceState) {
  const pop = document.getElementById('ai-popover');
  if (!pop) return;
  const isHidden = pop.classList.contains('hidden');
  const open = typeof forceState === 'boolean' ? forceState : isHidden;
  pop.classList.toggle('hidden', !open);
  if (open) {
    setTimeout(() => document.getElementById('assistant-input')?.focus(), 50);
  }
}

window.toggleLeftSidebar = toggleLeftSidebar;
window.closeAllSidebars = closeAllSidebars;
window.toggleAiPopover = toggleAiPopover;
window.updateSidebarBackdrop = updateSidebarBackdrop;

/**
 * Caricamento globale stato dashboard
 */
async function loadDashboard() {
  const icon = document.getElementById('refresh-icon');
  if (icon) icon.classList.add('fa-spin');

  try {
    const res = await fetch('/api/home');
    if (res.status === 401) {
      try { localStorage.removeItem(HOME_SNAPSHOT_CACHE_KEY); } catch (_) {}
      showAuthModal();
      return;
    }
    const json = await res.json();
    const data = json.data || json;
    data.avatars = data.avatars || window._homeAvatarsCache || window.homeData?.avatars || { alex: null, cinzia: null };
    window.homeData = data;
    window.applyModuleVisibilityToNav();
    saveDashboardCache(data);
    loadHomeAvatarsOnce();

    updateHeaderMetrics(data);

    // Rinfresca vista attiva (evita di sovrascrivere i form se l'utente sta digitando in Amministrazione)
    const activeTag = document.activeElement?.tagName;
    const isTypingInForm = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
    const hasPendingDysonInput = [
      'dyson-email-input',
      'dyson-otp-input',
      'dyson-pwd-input',
      'admin-gmail-client-id',
      'admin-gmail-client-secret',
      'admin-global-search',
      'admin-sys-search'
    ].some(
      (id) => Boolean(document.getElementById(id)?.value)
    );

    if (window.currentArea === 'home' && window.floorplan) {
      window.floorplan.render();
      const drawer = document.getElementById('device-drawer');
      if (drawer && !drawer.classList.contains('hidden') && window.deviceSheet?.currentPin && Array.isArray(data?.spatial?.pins)) {
        const freshPin = data.spatial.pins.find((p) => Number(p.pin) === Number(window.deviceSheet.currentPin.pin));
        if (freshPin) window.deviceSheet.open(freshPin);
      }
    } else if (window.currentArea === 'calendar' && window.calendarManager) {
      window.calendarManager.renderView();
    } else if (window.currentArea === 'energy' && window.energyManager) {
      window.energyManager.renderView();
    } else if (window.currentArea === 'mobility' && window.mobilityManager) {
      window.mobilityManager.renderView();
    } else if (window.currentArea === 'admin' && window.adminManager && !isTypingInForm && !hasPendingDysonInput) {
      window.adminManager.renderView();
    }
  } catch (err) {
    console.warn('Errore refresh dashboard:', err);
  } finally {
    if (icon) icon.classList.remove('fa-spin');
  }
}

/**
 * Formatta la potenza Wallbox in forma compatta (es. "3,6 kW" oppure "850 W")
 */
function formatWallboxPowerShort(watts) {
  const w = Math.max(0, Math.round(Number(watts) || 0));
  if (w >= 1000) {
    return `${(w / 1000).toFixed(1).replace('.', ',')} kW`;
  }
  return `${w} W`;
}

/**
 * Apre direttamente la tab "Ricarica EV & Risparmio" dentro Consumi & Energy
 */
function openEnergyEvTab() {
  try {
    localStorage.setItem('energy_active_tab', 'ev');
  } catch (_) {}
  if (window.energyManager && typeof window.energyManager.selectTab === 'function') {
    window.energyManager.selectTab('ev');
  }
  switchArea('energy');
}

/**
 * Aggiorna le metriche rapide nella topbar
 */
function updateHeaderMetrics(data) {
  const stats = data.stats || {};
  const elPower = document.getElementById('stat-power');
  const elEnergyBadge = document.getElementById('energy-badge');
  const elWallboxBadge = document.getElementById('wallbox-header-badge');
  const elWallboxPower = document.getElementById('stat-wallbox-power');
  const elWallboxInline = document.getElementById('stat-wallbox-inline');
  const elTemp = document.getElementById('stat-temp');
  const elLights = document.getElementById('stat-lights-on');
  const elPlugs = document.getElementById('stat-plugs-on');
  const elOnline = document.getElementById('stat-online');

  const livePowerW = Math.round(Number(data.energySummary?.meterGuard?.currentW ?? stats.totalPowerW ?? 0) || 0);
  if (elPower) elPower.innerText = `${livePowerW} W`;

  const wb = data?.evClimate?.wallbox;
  const wbAllowed = typeof window.isModuleEnabled === 'function' ? window.isModuleEnabled('abb_wallbox') : true;
  const wbPowerW = Math.max(0, Math.round(Number(wb?.powerW) || 0));
  const wbActive = Boolean(wbAllowed && wb && (wb.isCharging || wbPowerW > 50));

  if (wbActive) {
    const shortLabel = formatWallboxPowerShort(wbPowerW);
    const totalMeterW = livePowerW + wbPowerW;
    const tooltip = `Casa: ${livePowerW} W · Wallbox ABB: ${wbPowerW} W · Totale contatore: ${totalMeterW} W (clicca per aprire Ricarica EV)`;
    if (elWallboxBadge) {
      elWallboxBadge.classList.remove('hidden', 'sm:flex');
      elWallboxBadge.classList.add('hidden', 'sm:flex');
      elWallboxBadge.title = tooltip;
    }
    if (elWallboxPower) elWallboxPower.innerText = shortLabel;
    if (elWallboxInline) {
      elWallboxInline.innerText = `🚗 ${shortLabel}`;
      elWallboxInline.classList.remove('hidden');
    }
    if (elEnergyBadge) elEnergyBadge.title = tooltip;
  } else {
    if (elWallboxBadge) {
      elWallboxBadge.classList.remove('sm:flex');
      elWallboxBadge.classList.add('hidden');
    }
    if (elWallboxInline) {
      elWallboxInline.innerText = '';
      elWallboxInline.classList.add('hidden');
    }
    if (elEnergyBadge) {
      elEnergyBadge.title = 'Potenza istantanea prese Meross (clicca per aprire Consumi & Energia)';
    }
  }

  if (elTemp) elTemp.innerText = `${stats.temperature || '--'}°C`;
  if (elLights) elLights.innerText = stats.lightsOn || 0;
  if (elPlugs) elPlugs.innerText = stats.plugsOn || 0;
  if (elOnline) elOnline.innerText = stats.onlineDevices || 0;
}

/**
 * Spegni Tutto (Master Off)
 */
async function triggerMasterOff() {
  if (!confirm('Vuoi spegnere tutte le luci e dispositivi non essenziali della casa?')) return;
  try {
    const res = await fetch('/api/all-off', { method: 'POST' });
    const json = await res.json();
    if (json.success) {
      showToast('🌙 Tutti i dispositivi sono stati spenti.', 'success');
      await loadDashboard();
    }
  } catch (e) {
    showToast('Errore spegnimento generale: ' + e.message, 'error');
  }
}

/**
 * Alterna modalità sicurezza (A Casa / Fuori Casa / Notte)
 */
async function cycleSecurityMode() {
  const current = window.homeData?.security?.mode || 'home';
  const next = current === 'away' ? 'home' : 'away';
  const label = next === 'home' ? 'A Casa (Privacy Cam attiva)' : 'Fuori Casa (Sentinella attiva)';
  try {
    const res = await fetch('/api/security/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: next })
    });
    const json = await res.json();
    if (json.success) {
      showToast(`🛡️ Modalità Sicurezza: ${label}`, 'success');
      await loadDashboard();
    } else {
      showToast(`Errore cambio sicurezza: ${json.error || 'richiesta rifiutata'}`, 'error');
    }
  } catch (e) {
    showToast('Errore cambio sicurezza: ' + e.message, 'error');
  }
}

/**
 * Assistente Vocale / Barra AI
 */
function setupAssistantForm() {
  const form = document.getElementById('assistant-form');
  if (!form) return;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const input = document.getElementById('assistant-input');
    if (!input || !input.value.trim()) return;
    const cmd = input.value.trim();
    input.value = '';
    await sendAssistantCommand(cmd);
  };
}

function sendQuickCommand(cmd) {
  sendAssistantCommand(cmd);
}

let assistantTtsEnabled = false;
let activeSpeechRecognition = null;
let activeMediaRecorder = null;
let kioskWakeLock = null;

function toggleAssistantTts() {
  assistantTtsEnabled = !assistantTtsEnabled;
  const btn = document.getElementById('btn-assistant-tts');
  if (btn) {
    btn.classList.toggle('bg-indigo-600', assistantTtsEnabled);
    btn.classList.toggle('text-white', assistantTtsEnabled);
    btn.innerHTML = assistantTtsEnabled
      ? '<i class="fa-solid fa-volume-high text-[11px]"></i>'
      : '<i class="fa-solid fa-volume-xmark text-[11px]"></i>';
  }
  showToast(assistantTtsEnabled ? 'Risposte vocali TTS attive' : 'Risposte vocali TTS disattive', 'info');
}

function speakAssistantReply(text, forceSpeak = false) {
  if ((!assistantTtsEnabled && !forceSpeak) || !text || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = 'it-IT';
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  } catch (_) {}
}

function setMicButtonListening(listening) {
  const btn = document.getElementById('btn-assistant-mic');
  if (!btn) return;
  btn.classList.toggle('bg-rose-600', listening);
  btn.classList.toggle('animate-pulse', listening);
  btn.classList.toggle('text-white', listening);
  btn.innerHTML = listening
    ? '<i class="fa-solid fa-stop text-[11px]"></i>'
    : '<i class="fa-solid fa-microphone text-[11px]"></i>';
}

async function toggleVoiceAssistant() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (activeSpeechRecognition) {
    try { activeSpeechRecognition.stop(); } catch (_) {}
    activeSpeechRecognition = null;
    setMicButtonListening(false);
    return;
  }
  if (activeMediaRecorder && activeMediaRecorder.state === 'recording') {
    activeMediaRecorder.stop();
    setMicButtonListening(false);
    return;
  }

  if (SpeechRec) {
    const rec = new SpeechRec();
    rec.lang = 'it-IT';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    activeSpeechRecognition = rec;
    setMicButtonListening(true);

    rec.onresult = async (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript || '';
      const input = document.getElementById('assistant-input');
      if (input) input.value = transcript;
      setMicButtonListening(false);
      activeSpeechRecognition = null;
      if (transcript.trim()) await sendAssistantCommand(transcript.trim(), { speakReply: true });
    };
    rec.onerror = () => {
      setMicButtonListening(false);
      activeSpeechRecognition = null;
    };
    rec.onend = () => {
      setMicButtonListening(false);
      activeSpeechRecognition = null;
    };
    rec.start();
    return;
  }

  // Fallback MediaRecorder -> /api/assistant/audio
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast('Microfono non supportato su questo browser.', 'warning');
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [];
    const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/ogg';
    const recorder = new MediaRecorder(stream, { mimeType });
    activeMediaRecorder = recorder;
    setMicButtonListening(true);

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      setMicButtonListening(false);
      activeMediaRecorder = null;
      const blob = new Blob(chunks, { type: mimeType });
      const reader = new FileReader();
      reader.onloadend = async () => {
        const base64 = String(reader.result || '').split(',')[1];
        if (!base64) return;
        const box = document.getElementById('assistant-response-box');
        const textEl = document.getElementById('assistant-response-text');
        if (box && textEl) {
          box.classList.remove('hidden');
          textEl.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-2"></i>Analisi audio Gemini in corso...';
        }
        try {
          const history = getAssistantHistory();
          const res = await fetch('/api/assistant/audio', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64: base64, mimeType, history })
          });
          const json = await res.json();
          const reply = json.reply || json.error || 'Audio elaborato.';
          if (json.transcript) appendAssistantMessage('user', json.transcript);
          appendAssistantMessage('assistant', reply, { githubResult: json.githubResult || null });
          if (box) box.classList.add('hidden');
          speakAssistantReply(reply, true);
          await loadDashboard();
        } catch (err) {
          if (textEl) textEl.innerText = 'Errore audio AI: ' + err.message;
        }
      };
      reader.readAsDataURL(blob);
    };

    recorder.start();
    setTimeout(() => {
      if (recorder.state === 'recording') recorder.stop();
    }, 6000);
  } catch (err) {
    setMicButtonListening(false);
    showToast('Permesso microfono negato: ' + err.message, 'error');
  }
}

async function initKioskWakeLock() {
  if (!('wakeLock' in navigator)) return;
  const acquire = async () => {
    try {
      if (document.visibilityState === 'visible') {
        kioskWakeLock = await navigator.wakeLock.request('screen');
      }
    } catch (_) {}
  };
  await acquire();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') acquire();
  });
}

const ASSISTANT_HISTORY_KEY = 'homeSmartOs_assistantHistory';

function getAssistantHistory() {
  try {
    const raw = sessionStorage.getItem(ASSISTANT_HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(-8) : [];
  } catch (_) {
    return [];
  }
}

function saveAssistantHistory(list) {
  try {
    sessionStorage.setItem(ASSISTANT_HISTORY_KEY, JSON.stringify((list || []).slice(-8)));
  } catch (_) {}
}

function formatAssistantMessageHtml(text) {
  const safe = escapeMailHtml(String(text || ''));
  return safe.replace(
    /https:\/\/github\.com\/alexvezz87\/home-smart-os\/issues\/(\d+)/g,
    (url, num) => `<a href="${url}" target="_blank" rel="noopener" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 hover:underline font-mono text-[10px]">#${num} ↗</a>`
  );
}

function renderAssistantChatHistory() {
  const container = document.getElementById('assistant-chat-history');
  if (!container) return;
  const history = getAssistantHistory();
  if (history.length === 0) {
    container.classList.add('hidden');
    container.innerHTML = '';
    return;
  }
  container.classList.remove('hidden');
  container.innerHTML = history.map((msg) => {
    const isUser = msg.role === 'user';
    const gh = msg.meta?.githubResult;
    const ghBadge = gh?.url
      ? `<div class="mt-1"><a href="${escapeMailHtml(gh.url)}" target="_blank" rel="noopener" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 hover:underline font-mono text-[10px]">Issue #${escapeMailHtml(String(gh.number || gh.issueNumber || ''))} su GitHub ↗</a></div>`
      : '';
    return isUser
      ? `<div class="flex justify-end"><div class="max-w-[85%] px-2.5 py-1.5 rounded-xl bg-cyan-600/30 border border-cyan-400/30 text-slate-100 text-xs">${formatAssistantMessageHtml(msg.text)}</div></div>`
      : `<div class="flex justify-start"><div class="max-w-[92%] px-2.5 py-1.5 rounded-xl bg-slate-900/90 border border-slate-700/80 text-slate-200 text-xs leading-relaxed">${formatAssistantMessageHtml(msg.text)}${ghBadge}</div></div>`;
  }).join('');
  container.scrollTop = container.scrollHeight;
}

function appendAssistantMessage(role, text, meta = null) {
  const history = getAssistantHistory();
  history.push({ role: role === 'assistant' ? 'assistant' : 'user', text: String(text || ''), meta: meta || undefined });
  saveAssistantHistory(history.slice(-8));
  renderAssistantChatHistory();
}

function clearAssistantChat() {
  try {
    sessionStorage.removeItem(ASSISTANT_HISTORY_KEY);
  } catch (_) {}
  const box = document.getElementById('assistant-response-box');
  if (box) box.classList.add('hidden');
  renderAssistantChatHistory();
}

function sendAssistantQuickChip(text) {
  const input = document.getElementById('assistant-input');
  if (!input) return;
  if (text.endsWith(': ')) {
    input.value = text;
    input.focus();
    return;
  }
  input.value = '';
  sendAssistantCommand(text);
}

async function sendAssistantCommand(cmd, options = {}) {
  const box = document.getElementById('assistant-response-box');
  const text = document.getElementById('assistant-response-text');

  const prevHistory = getAssistantHistory();
  if (!options.humanConfirmed) {
    appendAssistantMessage('user', cmd);
  }

  if (box && text) {
    box.classList.remove('hidden');
    text.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-2"></i>Elaborazione: "${escapeMailHtml(cmd)}"...`;
  }

  try {
    const res = await fetch('/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        command: cmd,
        message: cmd,
        humanConfirmed: Boolean(options.humanConfirmed),
        history: prevHistory
      })
    });
    const json = await res.json();

    if (json.requiresConfirmation && !options.humanConfirmed) {
      if (window.confirm(`${json.reply || 'Azione sensibile.'}\nVuoi confermare l'esecuzione?`)) {
        return sendAssistantCommand(cmd, { ...options, humanConfirmed: true });
      }
    }

    const replyText = json.reply || json.response || 'Comando eseguito.';
    appendAssistantMessage('assistant', replyText, { githubResult: json.githubResult || null });
    if (box) box.classList.add('hidden');
    speakAssistantReply(replyText, Boolean(options.speakReply));
    showToast('Comando recepito', 'info');
    await loadDashboard();
  } catch (err) {
    if (text) text.innerText = 'Errore assistente: ' + err.message;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  renderAssistantChatHistory();
});

/**
 * Sistema Toast
 */
function showToast(message, type = 'info') {
  let toastContainer = document.getElementById('toast-container');
  if (!toastContainer) {
    toastContainer = document.createElement('div');
    toastContainer.id = 'toast-container';
    toastContainer.className = 'fixed bottom-20 sm:bottom-6 right-4 sm:right-6 z-50 flex flex-col gap-2 max-w-sm pointer-events-none';
    document.body.appendChild(toastContainer);
  }

  const toast = document.createElement('div');
  const bg = type === 'error' ? 'bg-rose-950/90 border-rose-500/50 text-rose-200' :
             type === 'success' ? 'bg-emerald-950/90 border-emerald-500/50 text-emerald-200' :
             'bg-slate-900/90 border-indigo-500/50 text-indigo-200';

  toast.className = `p-3.5 rounded-2xl border ${bg} backdrop-blur-md shadow-2xl text-xs flex items-center gap-2.5 transition-all duration-300 translate-y-3 opacity-0`;
  toast.innerHTML = `
    <i class="fa-solid ${type === 'error' ? 'fa-triangle-exclamation text-rose-400' : type === 'success' ? 'fa-circle-check text-emerald-400' : 'fa-circle-info text-indigo-400'} shrink-0 text-sm"></i>
    <span class="font-medium">${message}</span>
  `;

  toastContainer.appendChild(toast);
  setTimeout(() => {
    toast.classList.remove('translate-y-3', 'opacity-0');
  }, 10);

  setTimeout(() => {
    toast.classList.add('translate-y-3', 'opacity-0');
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

/**
 * Autenticazione & PIN Kiosk Tablet
 */
function showAuthModal(errMsg = '') {
  const modal = document.getElementById('auth-modal');
  const errBanner = document.getElementById('auth-error-banner');
  const errText = document.getElementById('auth-error-msg');

  if (modal) {
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }
  if (errBanner && errText) {
    if (errMsg) {
      errText.innerText = errMsg;
      errBanner.classList.remove('hidden');
    } else {
      errBanner.classList.add('hidden');
    }
  }
}

function hideAuthModal() {
  const modal = document.getElementById('auth-modal');
  if (modal) {
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }
}

function handlePinDigit(digit) {
  if (currentPinBuffer.length < 4) {
    currentPinBuffer += digit;
    updatePinDisplay();
  }
  if (currentPinBuffer.length === 4) {
    submitKioskPin();
  }
}

function handlePinClear() {
  currentPinBuffer = '';
  updatePinDisplay();
}

function updatePinDisplay() {
  const dots = document.querySelectorAll('.pin-dot');
  dots.forEach((dot, index) => {
    if (index < currentPinBuffer.length) {
      dot.className = 'pin-dot w-4 h-4 rounded-full border-2 border-indigo-400 bg-indigo-500 shadow-md shadow-indigo-500/50 transition-all';
    } else {
      dot.className = 'pin-dot w-4 h-4 rounded-full border-2 border-slate-600 bg-transparent transition-all';
    }
  });
}

async function submitKioskPin() {
  const pin = currentPinBuffer;
  if (!pin) return;

  try {
    const res = await fetch('/api/auth/kiosk-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin })
    });

    const json = await res.json();
    if (!json.success) {
      showAuthModal(json.error || 'PIN errato');
      handlePinClear();
      return;
    }

    hideAuthModal();
    handlePinClear();
    updateUserBadge(json.user);
    showToast('Autenticazione Tablet Kiosk riuscita!', 'success');
    await loadDashboard();
  } catch (err) {
    showAuthModal('Errore server: ' + err.message);
    handlePinClear();
  }
}

let isKioskPinAllowed = true;

function applyAuthModalMode(kioskAllowed) {
  isKioskPinAllowed = kioskAllowed !== false;
  const pinSection = document.getElementById('kiosk-pin-section');
  const divider = document.getElementById('auth-divider-or');
  const externalNotice = document.getElementById('auth-external-notice');

  if (!isKioskPinAllowed) {
    if (pinSection) pinSection.classList.add('hidden');
    if (divider) divider.classList.add('hidden');
    if (externalNotice) externalNotice.classList.remove('hidden');
  } else {
    if (pinSection) pinSection.classList.remove('hidden');
    if (divider) divider.classList.remove('hidden');
    if (externalNotice) externalNotice.classList.add('hidden');
  }
}

async function checkAuth() {
  try {
    const res = await fetch('/api/auth/status');
    if (res.status === 401) {
      applyAuthModalMode(false);
      showAuthModal();
      return;
    }
    const json = await res.json();
    applyAuthModalMode(json.kioskPinAllowed);
    if (json.authenticated) {
      hideAuthModal();
      updateUserBadge(json.user);
    } else {
      showAuthModal();
    }
  } catch (_) {
    showAuthModal();
  }
}

function updateUserBadge(user) {
  const display = document.getElementById('user-display');
  if (display && user) {
    display.innerText = user.name || user.email || 'Kiosk Tablet';
  }
}

async function logoutNow() {
  try {
    await fetch('/api/auth/logout', { method: 'POST' });
    showAuthModal('Disconnesso con successo.');
  } catch (_) {
    location.reload();
  }
}

window.switchArea = switchArea;
window.loadDashboard = loadDashboard;
window.updateHeaderMetrics = updateHeaderMetrics;
window.openEnergyEvTab = openEnergyEvTab;
window.formatWallboxPowerShort = formatWallboxPowerShort;
window.showToast = showToast;
window.handlePinDigit = handlePinDigit;
window.handlePinClear = handlePinClear;
window.submitKioskPin = submitKioskPin;
window.logoutNow = logoutNow;
window.triggerMasterOff = triggerMasterOff;
window.cycleSecurityMode = cycleSecurityMode;
window.sendQuickCommand = sendQuickCommand;

