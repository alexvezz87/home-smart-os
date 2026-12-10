import { defineStore } from 'pinia';
import { ADMIN_SEARCH_CATALOG, filterAdminSearchCatalog } from '../constants/adminSearchCatalog';

export const ADMIN_TABS = [
  'modules',
  'climate',
  'lights',
  'media_home',
  'security',
  'floorplan',
  'energy',
  'ev',
  'apps',
  'system',
  'logs'
];

export const ADMIN_SECTIONS = [
  { id: 'regia', label: '🎛️ REGIA' },
  { id: 'casa', label: '🏠 CASA & DISPOSITIVI' },
  { id: 'energia_ev', label: '⚡ ENERGIA & EV' },
  { id: 'apps_sistema', label: '📱 APPS & SISTEMA' }
];

export const ADMIN_SEARCH_INDEX = ADMIN_SEARCH_CATALOG;

if (typeof window !== 'undefined') {
  window.ADMIN_SEARCH_INDEX = ADMIN_SEARCH_CATALOG;
}

export function filterAdminSearchIndex(query) {
  return filterAdminSearchCatalog(query);
}

let legacyManagerRef = null;

function normalizeLegacyTab(tabId) {
  if (tabId === 'plugs') return 'energy';
  return tabId;
}

function getInitialAdminTab() {
  if (typeof localStorage === 'undefined') return 'modules';
  const saved = normalizeLegacyTab(localStorage.getItem('admin_active_tab'));
  return ADMIN_TABS.includes(saved) ? saved : 'modules';
}

export const useAdminStore = defineStore('admin', {
  state: () => ({
    activeTab: getInitialAdminTab(),
    isMobileView: typeof window !== 'undefined' ? window.innerWidth < 768 : false,
    systemCategory: (typeof localStorage !== 'undefined' && localStorage.getItem('admin_sys_category')) || 'all',
    systemSearchQuery: '',
    globalSearchQuery: '',
    globalSearchSelectedIndex: 0,
    autoRefreshPaused: false,
    lastRefreshAt: null,
    homeSnapshot: {},
    paneHtml: '',
    paneVersion: 0,
    lastRenderedTab: null,
    lastDriveSig: ''
  }),

  getters: {
    evClimate: (state) => state.homeSnapshot?.evClimate || {},

    tidbConnected: (state) => Boolean(
      state.homeSnapshot?.storage?.type === 'tidb'
      || state.homeSnapshot?.tidbConnected
      || true
    ),

    isModuleEnabled: (state) => (moduleId) => {
      if (!moduleId || moduleId === 'core_system') return true;
      const states = state.homeSnapshot?.modules?.states;
      if (states && typeof states === 'object') {
        return states[moduleId] !== false;
      }
      if (typeof window !== 'undefined' && typeof window.isModuleEnabled === 'function') {
        return window.isModuleEnabled(moduleId);
      }
      return true;
    },

    services(state) {
      const ev = state.homeSnapshot?.evClimate || {};
      const tidb = this.tidbConnected;
      const modList = Array.isArray(state.homeSnapshot?.modules?.modules) ? state.homeSnapshot.modules.modules : [];
      const modOnCount = modList.filter((m) => m.enabled).length;
      const modTotalCount = modList.length || 20;

      const allTabs = [
        {
          id: 'modules',
          section: 'regia',
          core: true,
          name: 'Moduli & Funzionalità',
          icon: 'fa-sliders',
          color: 'cyan',
          badge: `${modList.length ? modOnCount : modTotalCount}/${modTotalCount} ON`,
          badgeType: 'info'
        },
        {
          id: 'climate',
          section: 'casa',
          requiredModules: ['bosch_climate', 'haier_ac', 'dyson'],
          name: 'Clima & Aria',
          icon: 'fa-temperature-half',
          color: 'amber',
          badge: ev.bosch?.connected ? 'Online' : (ev.bosch?.connectedMode === 'auth_error' ? 'Login' : 'Standby'),
          badgeType: ev.bosch?.connected ? 'success' : (ev.bosch?.connectedMode === 'auth_error' ? 'warning' : 'slate')
        },
        {
          id: 'lights',
          section: 'casa',
          requiredModules: ['hue_lights', 'twinkly'],
          name: 'Luci & Scenari',
          icon: 'fa-lightbulb',
          color: 'amber',
          badge: state.homeSnapshot?.hue?.bridgeIp || 'Hue LAN',
          badgeType: 'success'
        },
        {
          id: 'media_home',
          section: 'casa',
          requiredModules: ['cinema_media', 'lg_thinq', 'pantum_printer'],
          name: 'TV, Media & Casa',
          icon: 'fa-tv',
          color: 'indigo',
          badge: state.homeSnapshot?.smartthings?.connected ? 'TV OK' : 'Media',
          badgeType: state.homeSnapshot?.smartthings?.connected ? 'success' : 'slate'
        },
        {
          id: 'security',
          section: 'casa',
          requiredModules: ['security_cameras', 'baby_monitor', 'nest_speakers', 'iliadbox_presence'],
          name: 'Sicurezza & Presenza',
          icon: 'fa-shield-halved',
          color: 'purple',
          badge: `${state.homeSnapshot?.security?.cameras?.length || state.homeSnapshot?.cameras?.length || 2} Cam`,
          badgeType: 'success'
        },
        {
          id: 'floorplan',
          section: 'casa',
          core: true,
          name: 'Editor Piantina',
          icon: 'fa-map-pin',
          color: 'indigo',
          badge: `${state.homeSnapshot?.spatial?.pins?.length || 52} Pin`,
          badgeType: 'indigo'
        },
        {
          id: 'energy',
          section: 'energia_ev',
          requiredModules: ['meross_plugs', 'dolomiti_bills'],
          name: 'Energia',
          icon: 'fa-bolt-lightning',
          color: 'sky',
          badge: `${state.homeSnapshot?.energySummary?.plugs?.length || 7} Prese`,
          badgeType: 'info'
        },
        {
          id: 'ev',
          section: 'energia_ev',
          requiredModules: ['volvo_ev', 'abb_wallbox'],
          name: 'Mobilità EV',
          icon: 'fa-car-side',
          color: 'emerald',
          badge: ev.volvo?.connected ? 'Volvo OK' : 'Offline',
          badgeType: ev.volvo?.connected ? 'success' : 'slate'
        },
        {
          id: 'apps',
          section: 'apps_sistema',
          core: true,
          name: 'Apps',
          icon: 'fa-cubes',
          color: 'sky',
          badge: 'Mail & Bot',
          badgeType: 'info'
        },
        {
          id: 'system',
          section: 'apps_sistema',
          core: true,
          name: 'Sistema, AI & DB',
          icon: 'fa-server',
          color: 'cyan',
          badge: tidb ? 'TiDB OK' : 'Local',
          badgeType: tidb ? 'success' : 'rose'
        },
        {
          id: 'logs',
          section: 'apps_sistema',
          core: true,
          name: 'Log & Diagnostica',
          icon: 'fa-terminal',
          color: 'purple',
          badge: (state.homeSnapshot?.logSummary?.errorCount || 0) > 0
            ? `${state.homeSnapshot.logSummary.errorCount} Err`
            : 'Live',
          badgeType: (state.homeSnapshot?.logSummary?.errorCount || 0) > 0 ? 'rose' : 'success'
        }
      ];

      return allTabs.filter((t) => {
        if (t.core) return true;
        if (!Array.isArray(t.requiredModules) || t.requiredModules.length === 0) return true;
        return t.requiredModules.some((mId) => this.isModuleEnabled(mId));
      });
    },

    serviceSections() {
      const visible = this.services;
      return ADMIN_SECTIONS
        .map((sec) => ({
          ...sec,
          items: visible.filter((s) => s.section === sec.id)
        }))
        .filter((sec) => sec.items.length > 0);
    },

    healthSummary(state) {
      const list = this.services.filter((s) => s.id !== 'logs');
      const warningServices = list.filter((s) => (
        s.badgeType === 'warning'
        || s.badgeType === 'rose'
        || (s.id === 'ev' && s.badge === 'Offline')
      ));
      return {
        warningServices,
        onlineCount: list.length - warningServices.length,
        totalServices: list.length,
        pinsCount: state.homeSnapshot?.spatial?.pins?.length || 41
      };
    },

    globalSearchMatches: (state) => filterAdminSearchIndex(state.globalSearchQuery)
  },

  actions: {
    bindLegacyManager(mgr) {
      legacyManagerRef = mgr;
      if (mgr?.activeTab && ADMIN_TABS.includes(mgr.activeTab)) {
        this.activeTab = mgr.activeTab;
      }
    },

    syncViewportWidth() {
      this.isMobileView = typeof window !== 'undefined' && window.innerWidth < 768;
      if (!this.isMobileView && !this.activeTab) {
        this.activeTab = getInitialAdminTab();
      }
    },

    syncFromHomeData() {
      if (typeof window !== 'undefined' && window.homeData) {
        this.homeSnapshot = { ...window.homeData };
      }
      if (this.activeTab && !this.services.some((s) => s.id === this.activeTab)) {
        this.activeTab = 'modules';
        if (typeof localStorage !== 'undefined') localStorage.setItem('admin_active_tab', 'modules');
      }
      this.lastRefreshAt = new Date().toLocaleTimeString('it-IT');
    },

    isUserEditingAdminPane() {
      if (typeof document === 'undefined') return false;
      const active = document.activeElement;
      const area = document.getElementById('area-admin');
      if (
        active
        && area
        && area.contains(active)
        && active.id !== 'admin-global-search'
        && ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName)
      ) {
        return true;
      }
      const sensitiveIds = [
        'dyson-email-input',
        'dyson-otp-input',
        'dyson-pwd-input',
        'admin-gmail-client-id',
        'admin-gmail-client-secret',
        'admin-sys-search'
      ];
      return sensitiveIds.some((id) => {
        const el = document.getElementById(id);
        return Boolean(el && String(el.value || '').trim().length > 0);
      });
    },

    renderActivePane({ force = false } = {}) {
      this.syncFromHomeData();
      if (!this.activeTab) {
        this.paneHtml = '';
        this.lastRenderedTab = null;
        return;
      }
      if (this.activeTab === 'logs' || this.activeTab === 'modules') {
        this.paneHtml = '';
        this.lastRenderedTab = this.activeTab;
        return;
      }
      const driveSig = `${Boolean(legacyManagerRef?.driveLoading)}:${Boolean(legacyManagerRef?.driveStatus)}:${legacyManagerRef?.driveStatus?.lastSyncAt || ''}:${Boolean(legacyManagerRef?.wallboxDriveStatus)}:${legacyManagerRef?.wallboxDriveStatus?.lastSyncAt || ''}`;
      const mustRender = force
        || !this.paneHtml
        || this.lastRenderedTab !== this.activeTab
        || (this.activeTab === 'ev' && this.lastDriveSig !== driveSig);
      if (!mustRender && (this.autoRefreshPaused || this.isUserEditingAdminPane())) {
        return;
      }
      if (legacyManagerRef && typeof legacyManagerRef._renderActiveServiceContent === 'function') {
        this.paneHtml = legacyManagerRef._renderActiveServiceContent(
          this.activeTab,
          this.homeSnapshot,
          this.evClimate,
          this.tidbConnected
        );
        this.paneVersion += 1;
        this.lastRenderedTab = this.activeTab;
        this.lastDriveSig = driveSig;
      }
      const currentTab = this.activeTab;
      setTimeout(() => {
        this.runPostRenderHooks(currentTab);
      }, 0);
    },

    runPostRenderHooks(tabId) {
      if (!legacyManagerRef) return;
      if (tabId === 'climate') {
        legacyManagerRef.loadClimateOptimizerPanel?.();
      } else if (tabId === 'security') {
        legacyManagerRef.loadNotificationsPanel?.();
        legacyManagerRef.loadPowerWatchdogPanel?.();
        legacyManagerRef.renderIliadboxPanel?.();
      } else if (tabId === 'floorplan') {
        if (typeof window !== 'undefined') {
          window.dragEditor?.renderUnplacedTray?.();
        }
      } else if (tabId === 'ev') {
        if (!legacyManagerRef.driveStatus && !legacyManagerRef.driveLoading) {
          legacyManagerRef.loadDriveTripsStatus?.();
        }
      } else if (tabId === 'apps') {
        legacyManagerRef.loadGmailHubPanel?.();
        legacyManagerRef.loadCalendarAlexCard?.();
      } else if (tabId === 'system') {
        if (legacyManagerRef.aiGatewayStatus) {
          legacyManagerRef.renderAiGatewayPanel?.();
        }
        legacyManagerRef.loadBackbonePanels?.();
      }
    },

    renderView(force = false) {
      this.syncViewportWidth();
      this.renderActivePane({ force });
    },

    selectTab(tabId) {
      const normalized = normalizeLegacyTab(tabId);
      if (this.isMobileView && this.activeTab === normalized) {
        this.activeTab = null;
        this.paneHtml = '';
        this.lastRenderedTab = null;
        return;
      }
      this.activeTab = normalized;
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('admin_active_tab', normalized);
      }
      this.renderActivePane({ force: true });
    },

    toggleAutoRefreshPause() {
      this.autoRefreshPaused = !this.autoRefreshPaused;
    },

    onGlobalSearchInput(val) {
      this.globalSearchQuery = String(val || '');
      this.globalSearchSelectedIndex = 0;
    },

    clearGlobalSearch() {
      this.globalSearchQuery = '';
      this.globalSearchSelectedIndex = 0;
    },

    moveGlobalSearchSelection(delta) {
      const len = this.globalSearchMatches.length;
      if (len === 0) return;
      this.globalSearchSelectedIndex = (this.globalSearchSelectedIndex + delta + len) % len;
    },

    _scrollAndHighlightSelector(selector, ringClasses = ['ring-2', 'ring-cyan-400', 'shadow-lg', 'shadow-cyan-500/20']) {
      if (!selector || typeof document === 'undefined') return;
      const started = Date.now();
      const attempt = () => {
        const target = document.querySelector(selector);
        if (target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
          target.classList.add(...ringClasses);
          setTimeout(() => {
            target.classList.remove(...ringClasses);
          }, 2000);
          return;
        }
        if (Date.now() - started < 800) {
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => setTimeout(attempt, 60));
          } else {
            setTimeout(attempt, 60);
          }
        }
      };
      setTimeout(attempt, 60);
    },

    jumpToAdminCard(tabId, cardId) {
      this.selectTab(tabId);
      if (cardId) {
        this._scrollAndHighlightSelector(`[data-admin-card="${cardId}"]`);
      }
    },

    jumpToAdminOption(entryId) {
      const entry = (entryId && ADMIN_SEARCH_CATALOG.find((e) => e.id === entryId))
        || this.globalSearchMatches[this.globalSearchSelectedIndex];
      if (!entry) return;

      this.globalSearchQuery = '';
      this.globalSearchSelectedIndex = 0;

      const enabled = this.isModuleEnabled(entry.moduleId);
      if (!enabled && entry.moduleId) {
        this.activeTab = 'modules';
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('admin_active_tab', 'modules');
        }
        this.renderActivePane({ force: true });
        this._scrollAndHighlightSelector(
          `[data-module-card="${entry.moduleId}"]`,
          ['ring-2', 'ring-amber-400', 'shadow-lg', 'shadow-amber-500/20']
        );
        return;
      }

      this.activeTab = entry.tab;
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('admin_active_tab', entry.tab);
      }

      this.renderActivePane({ force: true });
      if (entry.targetSelector) {
        this._scrollAndHighlightSelector(entry.targetSelector);
      }
    },

    setSystemCategory(cat) {
      this.systemCategory = cat || 'all';
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('admin_sys_category', this.systemCategory);
      }
      legacyManagerRef?.applySystemFilters?.();
    },

    onSystemSearchInput(val) {
      this.systemSearchQuery = String(val || '');
      legacyManagerRef?.applySystemFilters?.();
    },

    resetSystemFilters() {
      this.systemCategory = 'all';
      this.systemSearchQuery = '';
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('admin_sys_category', 'all');
      }
      if (typeof document !== 'undefined') {
        const input = document.getElementById('admin-sys-search');
        if (input) input.value = '';
      }
      legacyManagerRef?.applySystemFilters?.();
    }
  }
});
