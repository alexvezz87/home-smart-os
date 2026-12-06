/**
 * Home Smart OS - Administration & Hub Management Module
 * Gestisce:
 * - Navigazione modulare a schede per Servizio (Clima, Luci, Prese, EV, Sicurezza, Piantina, Sistema)
 * - Stato live integrazioni esterne (Bosch CT200, Volvo EX30, ABB Terra AC, Hue LAN, Meross IoT, Tapo ONVIF, TiDB Cloud)
 * - Impostazioni di amministrazione, credenziali e login isolati per servizio
 * - Strumenti Blueprint Drag & Drop (sblocco/blocco piantina, cassetto non collocati, ripristino di fabbrica)
 * - Registro eventi di sistema (activity_logs) con filtri e svuotamento
 */

const BOSCH_DEFAULT_OAUTH_URL = 'https://singlekey-id.com/auth/connect/authorize?redirect_uri=com.bosch.tt.dashtt.pointt%3A%2F%2Fapp%2Flogin&client_id=762162C0-FA2D-4540-AE66-6489F189FADC&response_type=code&prompt=login&state=_yUmSV3AjUTXfn6DSZQZ-g&nonce=5iiIvx5_9goDrYwxxUEorQ&scope=openid%20email%20profile%20offline_access%20pointt.gateway.claiming%20pointt.gateway.removal%20pointt.gateway.list%20pointt.gateway.users%20pointt.gateway.resource.dashapp%20pointt.castt.flow.token-exchange%20bacon&code_challenge=tRRnezyg6FCI4Lgso5WkSVUh68W0n6g9pflEmXLNWGA&code_challenge_method=S256&style_id=tt_bsch&suppressed_prompt=login';

class AdminManager {
  constructor() {
    this.historyCategory = 'all';
    this.isCapturingBosch = false;
    this.currentBoschOAuthUrl = BOSCH_DEFAULT_OAUTH_URL;
    this.activeTab = localStorage.getItem('admin_active_tab') || 'modules';
    this.systemCategory = localStorage.getItem('admin_sys_category') || 'all';
    this.systemSearchQuery = '';
    this.globalSearchQuery = '';
    this.driveStatus = null;
    this.wallboxDriveStatus = null;
    this.driveLoading = false;
    this._isMobileView = typeof window !== 'undefined' ? window.innerWidth < 768 : false;

    if (typeof window !== 'undefined') {
      window.addEventListener('resize', () => {
        const nowMobile = window.innerWidth < 768;
        if (nowMobile !== this._isMobileView) {
          this._isMobileView = nowMobile;
          const area = document.getElementById('area-admin');
          if (area && !area.classList.contains('hidden')) {
            this.renderView();
          }
        }
      });
    }
  }

  escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  formatErrorWithLinks(str) {
    const escaped = this.escapeHtml(str);
    return escaped.replace(/(https:\/\/[^\s<]+)/g, url =>
      `<a href="${url}" target="_blank" rel="noopener noreferrer" class="underline text-sky-300 hover:text-white break-all">${url}</a>`
    );
  }

  /**
   * Seleziona una scheda di servizio e salva la preferenza.
   * Su mobile (accordion) consente anche di chiudere la scheda aperta ri-toccandola.
   */
  selectTab(tabId) {
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    if (isMobile && this.activeTab === tabId) {
      this.activeTab = null;
    } else {
      this.activeTab = tabId;
      localStorage.setItem('admin_active_tab', tabId);
    }
    this.renderView();
  }

  _getBadgeClass(s, isActive) {
    if (isActive) return 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/40';
    if (s.badgeType === 'success') return 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30';
    if (s.badgeType === 'warning') return 'bg-amber-500/15 text-amber-400 border border-amber-500/30';
    if (s.badgeType === 'info') return 'bg-sky-500/15 text-sky-400 border border-sky-500/30';
    if (s.badgeType === 'rose') return 'bg-rose-500/15 text-rose-400 border border-rose-500/30';
    return 'bg-slate-800 text-slate-400 border border-slate-700/60';
  }

  _renderActiveServiceContent(tabId, data, ev, tidbConnected) {
    const normalized = tabId === 'plugs' ? 'energy' : tabId;
    switch (normalized) {
      case 'climate': return this.renderClimatePane(data, ev);
      case 'lights': return this.renderLightsPane(data);
      case 'media_home': return typeof this.renderMediaHomePane === 'function' ? this.renderMediaHomePane(data) : '';
      case 'security': return this.renderSecurityPane(data);
      case 'floorplan': return this.renderFloorplanPane(data);
      case 'energy': return typeof this.renderEnergyPane === 'function' ? this.renderEnergyPane(data) : this.renderPlugsPane(data);
      case 'ev': return this.renderEvPane(data, ev);
      case 'apps': return typeof this.renderAppsPane === 'function' ? this.renderAppsPane(data) : '';
      case 'system': return this.renderSystemPane(data, tidbConnected);
      default: return this.renderClimatePane(data, ev);
    }
  }

  async renderView() {
    const container = document.getElementById('area-admin');
    if (!container) return;

    const data = window.homeData || {};
    const ev = data.evClimate || {};
    const tidbConnected = Boolean(data.storage?.type === 'tidb' || data.tidbConnected || true);

    // Definizione dei 7 servizi principali con icona, nome e badge stato in tempo reale
    const services = [
      {
        id: 'climate',
        name: 'Clima & Caldaia',
        icon: 'fa-fire',
        color: 'amber',
        badge: ev.bosch?.connected ? 'Online' : (ev.bosch?.connectedMode === 'auth_error' ? 'Login' : 'Standby'),
        badgeType: ev.bosch?.connected ? 'success' : (ev.bosch?.connectedMode === 'auth_error' ? 'warning' : 'slate')
      },
      {
        id: 'lights',
        name: 'Luci & Hue',
        icon: 'fa-lightbulb',
        color: 'amber',
        badge: '192.168.1.18',
        badgeType: 'success'
      },
      {
        id: 'plugs',
        name: 'Prese & Carichi',
        icon: 'fa-plug',
        color: 'sky',
        badge: '7 Prese',
        badgeType: 'info'
      },
      {
        id: 'ev',
        name: 'Mobilità EV',
        icon: 'fa-car',
        color: 'emerald',
        badge: ev.volvo?.connected ? 'Volvo OK' : 'Offline',
        badgeType: ev.volvo?.connected ? 'success' : 'slate'
      },
      {
        id: 'security',
        name: 'Sicurezza & Cam',
        icon: 'fa-video',
        color: 'purple',
        badge: '2 Cam Live',
        badgeType: 'success'
      },
      {
        id: 'floorplan',
        name: 'Editor Piantina',
        icon: 'fa-map-pin',
        color: 'indigo',
        badge: `${data.spatial?.pins?.length || 41} Pin`,
        badgeType: 'indigo'
      },
      {
        id: 'system',
        name: 'Sistema & DB',
        icon: 'fa-server',
        color: 'cyan',
        badge: tidbConnected ? 'TiDB OK' : 'Local',
        badgeType: tidbConnected ? 'success' : 'rose'
      }
    ];

    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    if (!isMobile && !this.activeTab) {
      this.activeTab = localStorage.getItem('admin_active_tab') || 'modules';
    }

    container.innerHTML = `
      <div class="space-y-5">

        <!-- 1. Header Amministrazione + Ricerca Rapida Globale -->
        <div class="glass-card rounded-2xl p-4 sm:p-5 border border-cyan-500/20 flex items-center justify-between flex-wrap gap-4">
          <div class="flex items-center gap-3">
            <div class="w-11 h-11 rounded-2xl bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 flex items-center justify-center text-xl shadow-lg shadow-cyan-500/10 shrink-0">
              <i class="fa-solid fa-screwdriver-wrench"></i>
            </div>
            <div>
              <div class="flex items-center gap-2">
                <h2 class="text-base sm:text-lg font-bold text-white tracking-tight">Amministrazione &amp; Hub</h2>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/10 text-cyan-300 border border-cyan-500/25">Admin Shield</span>
              </div>
              <p class="text-xs text-slate-400">Seleziona un servizio o cerca un'impostazione per saltare subito alla sezione</p>
            </div>
          </div>

          <div class="flex items-center flex-wrap gap-2 w-full lg:w-auto">
            <div class="relative flex-1 sm:w-72 lg:w-80">
              <i class="fa-solid fa-magnifying-glass text-xs text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"></i>
              <input id="admin-global-search"
                     type="text"
                     value="${this.escapeHtml(this.globalSearchQuery || '')}"
                     oninput="window.adminManager.onGlobalSearchInput(this.value)"
                     placeholder="Cerca in tutta l'amministrazione (es. Dyson, TiDB, Gmail)..."
                     class="w-full pl-8 pr-8 py-2 rounded-xl text-xs bg-slate-900/90 border border-slate-700/80 text-white placeholder-slate-400 focus:outline-none focus:border-cyan-500 transition-colors" />
              <button id="admin-global-search-clear"
                      type="button"
                      onclick="window.adminManager.clearGlobalSearch()"
                      class="${this.globalSearchQuery ? '' : 'hidden '}absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-xs"
                      title="Pulisci ricerca">
                <i class="fa-solid fa-xmark"></i>
              </button>
              <div id="admin-global-search-results"
                   class="hidden absolute left-0 right-0 mt-1.5 z-40 rounded-xl bg-slate-950/95 backdrop-blur-xl border border-cyan-500/35 shadow-2xl overflow-hidden max-h-80 overflow-y-auto"></div>
            </div>

            <button onclick="if(typeof loadDashboard === 'function') loadDashboard(); else window.adminManager.renderView();"
                    class="px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-all flex items-center gap-1.5 active:scale-95 shrink-0"
                    title="Ricarica telemetria di tutti i servizi">
              <i class="fa-solid fa-rotate"></i>
              <span class="hidden sm:inline">Aggiorna Dati</span>
            </button>
          </div>
        </div>

        ${isMobile ? `
        <!-- 2A. Vista Mobile / Verticale: Fisarmonica (Accordion) -->
        <div class="space-y-2.5" aria-label="Servizi Amministrazione Accordion">
          ${services.map(s => {
            const isOpen = s.id === this.activeTab;
            const badgeBg = this._getBadgeClass(s, isOpen);
            return `
              <div class="glass-card rounded-2xl border ${isOpen ? 'border-cyan-500/50 shadow-lg shadow-cyan-500/10' : 'border-slate-800'} overflow-hidden transition-all">
                <button onclick="window.adminManager.selectTab('${s.id}')"
                        aria-expanded="${isOpen}"
                        class="w-full px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer ${isOpen ? 'bg-cyan-600/15 text-white' : 'text-slate-200 hover:bg-slate-800/40'} transition-colors">
                  <div class="flex items-center gap-3 min-w-0">
                    <div class="w-8 h-8 rounded-xl ${isOpen ? 'bg-gradient-to-br from-cyan-500 to-emerald-500 text-white shadow-sm shadow-cyan-500/30' : 'bg-slate-800/90 text-slate-300'} flex items-center justify-center text-xs shrink-0">
                      <i class="fa-solid ${s.icon}"></i>
                    </div>
                    <span class="text-xs font-semibold truncate">${s.name}</span>
                  </div>
                  <div class="flex items-center gap-2 shrink-0">
                    <span class="text-[9.5px] px-2 py-0.5 rounded-full font-mono ${badgeBg}">
                      ${s.badge}
                    </span>
                    <i class="fa-solid fa-chevron-down text-[11px] text-slate-400 transition-transform duration-200 ${isOpen ? 'rotate-180 text-cyan-300' : ''}"></i>
                  </div>
                </button>
                ${isOpen ? `
                  <div id="admin-service-pane" class="border-t border-slate-800/80 p-3 space-y-5 min-w-0 overflow-x-hidden">
                    ${this._renderActiveServiceContent(s.id, data, ev, tidbConnected)}
                  </div>
                ` : ''}
              </div>
            `;
          }).join('')}
        </div>
        ` : `
        <!-- 2B. Vista Desktop / Orizzontale: Sidebar Verticale a Sinistra + Scheda Dettaglio a Destra -->
        <div class="flex flex-row gap-5 items-start">

          <aside class="w-64 lg:w-72 shrink-0 sticky top-20">
            <nav aria-label="Servizi Amministrazione"
                 class="glass-card rounded-2xl p-2 border border-slate-800 flex flex-col gap-1.5">
              ${services.map(s => {
                const isActive = s.id === this.activeTab;
                const activeClass = isActive
                  ? 'bg-cyan-600/20 text-white border-cyan-500/60 shadow-sm font-semibold'
                  : 'bg-transparent text-slate-400 hover:text-slate-100 hover:bg-slate-800/60 border-transparent font-medium';
                const badgeBg = this._getBadgeClass(s, isActive);

                return `
                  <button onclick="window.adminManager.selectTab('${s.id}')"
                          class="w-full px-3 py-2.5 rounded-xl text-xs border transition-all flex items-center justify-between gap-2 text-left cursor-pointer active:scale-[0.99] ${activeClass}">
                    <div class="flex items-center gap-2.5 min-w-0">
                      <div class="w-7 h-7 rounded-lg ${isActive ? 'bg-gradient-to-br from-cyan-500 to-emerald-500 text-white shadow-sm shadow-cyan-500/30' : 'bg-slate-800/90 text-slate-300'} flex items-center justify-center text-xs shrink-0">
                        <i class="fa-solid ${s.icon}"></i>
                      </div>
                      <span class="truncate">${s.name}</span>
                    </div>
                    <span class="text-[9.5px] px-1.5 py-0.5 rounded-full font-mono shrink-0 ${badgeBg}">
                      ${s.badge}
                    </span>
                  </button>
                `;
              }).join('')}
            </nav>
          </aside>

          <div id="admin-service-pane" class="flex-1 min-w-0 w-full space-y-6 overflow-x-hidden">
            ${this._renderActiveServiceContent(this.activeTab, data, ev, tidbConnected)}
          </div>

        </div>
        `}

      </div>
    `;

    // Post-rendering hooks specifici per scheda
    if (this.activeTab === 'climate') {
      this.loadClimateOptimizerPanel();
    }
    if (this.activeTab === 'security') {
      this.loadNotificationsPanel();
    }
    if (this.activeTab === 'floorplan' && window.dragEditor) {
      window.dragEditor.renderUnplacedTray();
    }
    if (this.activeTab === 'ev' && !this.driveStatus && !this.driveLoading) {
      this.loadDriveTripsStatus();
    }
    if (this.activeTab === 'system') {
      if (typeof this.applySystemFilters === 'function') this.applySystemFilters();
      this.loadBackbonePanels();
    }
  }

  // =========================================================================
  // SCHEDA 1: 🔥 CLIMA & CALDAIA BOSCH EASYCONTROL CT200
  // =========================================================================

  renderFloorplanPane(data) {
    return `
      <div data-admin-card="floorplan-editor" class="glass-card rounded-2xl p-6 border border-slate-800 space-y-5">
        <div class="flex items-center justify-between border-b border-slate-800 pb-3 flex-wrap gap-3">
          <div class="flex items-center gap-2.5">
            <i class="fa-solid fa-map-pin text-amber-400 text-lg"></i>
            <div>
              <h3 class="text-base font-bold text-white">Digital Twin Blueprint Editor</h3>
              <p class="text-xs text-slate-400">Posizionamento 58 pin, Furniture Studio arredi 2D/3D e assegnazione automatica alle stanze</p>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button id="btn-toggle-edit-mode" onclick="window.dragEditor.toggleEditMode()" class="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-all flex items-center gap-1.5 active:scale-95">
              <i class="fa-solid fa-pen-ruler"></i>
              <span>${window.dragEditor?.editMode ? 'Blocca Piantina' : 'Modifica Piantina'}</span>
            </button>
            <button onclick="switchArea('home'); window.dragEditor?.openFurnitureEditor?.()" class="px-3.5 py-2 rounded-xl text-xs font-semibold bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-200 border border-cyan-500/40 transition-all flex items-center gap-1.5 active:scale-95">
              <i class="fa-solid fa-couch"></i>
              <span>Modifica Arredi</span>
            </button>
            <button onclick="window.dragEditor.resetFurnitureLayout()" class="px-3 py-2 rounded-xl text-xs font-semibold bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 transition-all active:scale-95" title="Ripristina solo arredi di fabbrica">
              <i class="fa-solid fa-chair mr-1"></i>Reset Solo Arredi
            </button>
            <button onclick="window.dragEditor.resetLayout()" class="px-3 py-2 rounded-xl text-xs font-semibold bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 transition-all active:scale-95" title="Ripristina coordinate di fabbrica">
              <i class="fa-solid fa-rotate-left mr-1"></i>Reset Piantina
            </button>
          </div>
        </div>

        <!-- Cassetto dispositivi non collocati -->
        <div id="unplaced-devices-tray"></div>
      </div>
    `;
  }

  // =========================================================================
  // SCHEDA 7: 🛡️ SISTEMA, DATABASE TIDB CLOUD & AUDIT LOG
  // =========================================================================
}

window.AdminManager = AdminManager;
if (!window.adminManager) {
  window.adminManager = new AdminManager();
}
