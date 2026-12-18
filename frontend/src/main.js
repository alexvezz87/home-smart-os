import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { useHomeStore } from './stores/homeStore';
import { useCalendarStore } from './stores/calendarStore';
import { useNotificationsStore } from './stores/notificationsStore';
import { useEnergyStore } from './stores/energyStore';
import { useMobilityStore } from './stores/mobilityStore';
import { filterAdminSearchIndex, useAdminStore } from './stores/adminStore';
import { useFloorplanStore } from './stores/floorplanStore';
import StatusView from './views/StatusView.vue';
import CalendarView from './views/CalendarView.vue';
import NotificationsView from './views/NotificationsView.vue';
import NotificationsPopover from './views/NotificationsPopover.vue';
import EnergyView from './views/EnergyView.vue';
import MobilityView from './views/MobilityView.vue';
import AdminView from './views/AdminView.vue';
import FloorplanDrawerView from './views/FloorplanDrawerView.vue';
import Floorplan3DView from './views/Floorplan3DView.vue';
import DashboardView from './views/DashboardView.vue';
import RoomFocusOverlay from './views/RoomFocusOverlay.vue';
import AssistantPopover from './views/AssistantPopover.vue';

function mountHomeVue() {
  const pinia = createPinia();

  const statusEl = document.getElementById('area-status');
  if (statusEl) {
    const statusApp = createApp(StatusView);
    statusApp.use(pinia);
    statusApp.mount(statusEl);
  }

  const calendarEl = document.getElementById('area-calendar');
  if (calendarEl) {
    const calendarApp = createApp(CalendarView);
    calendarApp.use(pinia);
    calendarApp.mount(calendarEl);
  }

  const notificationsEl = document.getElementById('area-notifications');
  if (notificationsEl) {
    const notificationsApp = createApp(NotificationsView);
    notificationsApp.use(pinia);
    notificationsApp.mount(notificationsEl);
  }

  const popoverEl = document.getElementById('header-notifications-popover');
  if (popoverEl) {
    const popoverApp = createApp(NotificationsPopover);
    popoverApp.use(pinia);
    popoverApp.mount(popoverEl);
  }

  const energyEl = document.getElementById('area-energy');
  if (energyEl) {
    const energyApp = createApp(EnergyView);
    energyApp.use(pinia);
    energyApp.mount(energyEl);
  }

  const mobilityEl = document.getElementById('area-mobility');
  if (mobilityEl) {
    const mobilityApp = createApp(MobilityView);
    mobilityApp.use(pinia);
    mobilityApp.mount(mobilityEl);
  }

  const adminEl = document.getElementById('area-admin');
  if (adminEl) {
    const adminApp = createApp(AdminView);
    adminApp.use(pinia);
    adminApp.mount(adminEl);
  }

  const rightDrawerEl = document.getElementById('right-sidebar-content');
  if (rightDrawerEl) {
    const drawerApp = createApp(FloorplanDrawerView);
    drawerApp.use(pinia);
    drawerApp.mount(rightDrawerEl);
    window.__vueFloorplanDrawerMounted = true;
  }

  const dashboardEl = document.getElementById('dashboard-bento-root');
  if (dashboardEl) {
    const dashApp = createApp(DashboardView);
    dashApp.use(pinia);
    dashApp.mount(dashboardEl);
  }

  const floorplan3dEl = document.getElementById('floorplan-3d-root');
  if (floorplan3dEl) {
    const fp3dApp = createApp(Floorplan3DView);
    fp3dApp.use(pinia);
    fp3dApp.mount(floorplan3dEl);
  }

  const roomFocusEl = document.getElementById('room-focus-overlay-root');
  if (roomFocusEl) {
    const roomFocusApp = createApp(RoomFocusOverlay);
    roomFocusApp.use(pinia);
    roomFocusApp.mount(roomFocusEl);
  }

  const aiWrapperEl = document.getElementById('ai-floating-wrapper');
  if (aiWrapperEl) {
    const aiApp = createApp(AssistantPopover);
    aiApp.use(pinia);
    aiApp.mount(aiWrapperEl);
  }

  window.toggleAiPopover = (forceState) => {
    window.dispatchEvent(new CustomEvent('home:ai-toggle', { detail: { forceState } }));
  };
  window.sendQuickCommand = (command) => {
    window.dispatchEvent(new CustomEvent('home:ai-send', { detail: { command } }));
  };

  const store = useHomeStore(pinia);
  const calendarStore = useCalendarStore(pinia);
  const notificationsStore = useNotificationsStore(pinia);
  const energyStore = useEnergyStore(pinia);
  const mobilityStore = useMobilityStore(pinia);
  const adminStore = useAdminStore(pinia);
  const floorplanStore = useFloorplanStore(pinia);

  if (!window.__homeNotificationsClickBound) {
    window.__homeNotificationsClickBound = true;
    document.addEventListener('click', (ev) => {
      if (!notificationsStore.popoverOpen) return;
      const wrapper = document.getElementById('header-notifications-wrapper');
      if (wrapper && !wrapper.contains(ev.target)) {
        notificationsStore.toggleHeaderPopover(false);
      }
    });
  }

  if (!window.__homeEnergyResizeBound) {
    window.__homeEnergyResizeBound = true;
    window.addEventListener('resize', () => {
      energyStore.syncViewportWidth();
      mobilityStore.syncViewportWidth();
      adminStore.syncViewportWidth();
    });
  }

  window.homeVueBridge = {
    pinia,
    useHomeStore,
    useCalendarStore,
    useNotificationsStore,
    useEnergyStore,
    useMobilityStore,
    useAdminStore,
    useFloorplanStore,
    floorplanStore,
    syncAdminSnapshot: () => adminStore.syncFromHomeData(),
    version: '1.0.0'
  };

  window.statusManager = {
    get lastData() { return store.statusData; },
    get isLoading() { return store.isLoadingStatus; },
    renderView: () => store.fetchSystemStatus(),
    refreshNavDot: () => store.fetchSystemStatus({ silent: true }),
    updateNavDot: (globalStatus) => store.updateNavDot(globalStatus)
  };

  window.calendarManager = {
    get activeFilter() { return calendarStore.activeFilter; },
    get selectedDateKey() { return calendarStore.selectedDateKey; },
    get overview() { return calendarStore.overview; },
    renderView: () => calendarStore.loadOverview(),
    loadOverview: () => calendarStore.loadOverview(),
    syncNow: () => calendarStore.syncNow(),
    selectDate: (dateKey) => calendarStore.selectDate(dateKey),
    goToToday: () => calendarStore.goToToday(),
    prevMonth: () => calendarStore.prevMonth(),
    nextMonth: () => calendarStore.nextMonth(),
    setFilter: (filter) => calendarStore.setFilter(filter),
    setViewMode: (mode) => calendarStore.setViewMode(mode),
    markBillPaid: (id) => calendarStore.markBillPaid(id),
    markDeliveryReceived: (id) => calendarStore.markDeliveryReceived(id),
    copyMailItemToCalendar: (type, id) => calendarStore.copyMailItemToCalendar(type, id),
    createQuickEvent: (payload) => calendarStore.createQuickEvent(payload)
  };

  window.notificationsManager = {
    get activeFilter() { return notificationsStore.activeFilter; },
    get feedData() { return notificationsStore.feedData; },
    get popoverItems() { return notificationsStore.popoverItems; },
    get popoverOpen() { return notificationsStore.popoverOpen; },
    get selectedItem() { return notificationsStore.selectedItem; },
    refreshBadgeAndFeed: (silent = true) => notificationsStore.refreshBadgeAndFeed(silent),
    toggleHeaderPopover: (force) => notificationsStore.toggleHeaderPopover(force),
    renderView: () => notificationsStore.renderView(),
    setFilter: (filter) => notificationsStore.setFilter(filter),
    openDetails: (id) => notificationsStore.openDetails(id),
    closeDetails: () => notificationsStore.closeDetails(),
    markAsRead: (id) => notificationsStore.markAsRead(id),
    markAllAsRead: () => notificationsStore.markAllAsRead(),
    deleteNotification: (id) => notificationsStore.deleteNotification(id),
    clearReadArchive: () => notificationsStore.clearReadArchive(),
    markPackageReceived: (id) => notificationsStore.markPackageReceived(id),
    markBillPaid: (id) => notificationsStore.markBillPaid(id),
    trustGuestFromNotification: (notifId) => notificationsStore.trustGuestFromNotification(notifId),
    syncGmailNow: () => notificationsStore.syncGmailNow(),
    addToCalendarFromNotification: (type, id, notifId = null) =>
      notificationsStore.addToCalendarFromNotification(type, id, notifId)
  };

  window.energyManager = {
    get activeTab() { return energyStore.activeTab; },
    get boschTimeframe() { return energyStore.boschTimeframe; },
    get boschUnit() { return energyStore.boschUnit; },
    get thermalDays() { return energyStore.thermalDays; },
    get thermalSelectedZone() { return energyStore.thermalSelectedZone; },
    renderView: (skipFetch = false) => energyStore.renderView(skipFetch),
    selectTab: (tabId) => energyStore.selectTab(tabId),
    toggleHeatmapOnHome: () => energyStore.toggleHeatmapOnHome(),
    switchBoschTimeframe: (tf) => energyStore.switchBoschTimeframe(tf),
    switchBoschUnit: (unit) => energyStore.switchBoschUnit(unit),
    stepBoschPeriod: (delta) => energyStore.stepBoschPeriod(delta),
    renderBoschGasChart: () => energyStore.loadBoschHistoryIfNeeded(),
    openPlugDetail: (name, id, isOn, isKitchen = false) => energyStore.openPlugDetail(name, id, isOn, isKitchen),
    closePlugDetail: () => energyStore.closePlugDetail(),
    loadThermalAnalytics: () => energyStore.loadThermalAnalytics(),
    switchThermalDays: (days) => energyStore.switchThermalDays(days),
    selectThermalZone: (zoneId) => energyStore.selectThermalZone(zoneId),
    runThermalAnalyzeNow: () => energyStore.runThermalAnalyzeNow(),
    renderThermalZoneChart: () => energyStore.loadThermalZoneSeries(),
    loadExtraBills: (statusFilter = 'all') => energyStore.loadExtraBills(statusFilter),
    toggleExtraBillStatus: (id, status) => energyStore.toggleExtraBillStatus(id, status)
  };

  window.mobilityManager = {
    get activeTab() { return mobilityStore.activeTab; },
    set activeTab(val) {
      mobilityStore.activeTab = val;
      if (val && typeof localStorage !== 'undefined') {
        localStorage.setItem('mobility_active_tab', val);
      }
    },
    get tripsData() { return mobilityStore.tripsData; },
    set tripsData(val) { mobilityStore.tripsData = val; },
    get wallboxHistoryData() { return mobilityStore.wallboxHistoryData; },
    set wallboxHistoryData(val) { mobilityStore.wallboxHistoryData = val; },
    get tyreUnit() { return mobilityStore.tyreUnit; },
    set tyreUnit(val) { mobilityStore.setTyreUnit(val); },
    get showTripsList() { return mobilityStore.showTripsList; },
    set showTripsList(val) { mobilityStore.showTripsList = Boolean(val); },
    get showWallboxSessions() { return mobilityStore.showWallboxSessions; },
    set showWallboxSessions(val) { mobilityStore.showWallboxSessions = Boolean(val); },
    renderView: () => mobilityStore.renderView(),
    setTab: (tab) => mobilityStore.setTab(tab),
    setTyreUnit: (unit) => mobilityStore.setTyreUnit(unit),
    sendVolvoCommand: (action) => mobilityStore.sendVolvoCommand(action),
    sendWallboxCommand: (action, value = null) => mobilityStore.sendWallboxCommand(action, value),
    syncAllMobility: () => mobilityStore.syncAllMobility(),
    openVolvoReauth: () => mobilityStore.openVolvoReauth(),
    submitVolvoDirectToken: () => mobilityStore.submitVolvoDirectToken(),
    loadTripsData: () => mobilityStore.loadTripsData(),
    syncTripsFromDrive: (force = false) => mobilityStore.syncTripsFromDrive(force),
    updateTripsFilter: (key, val) => mobilityStore.updateTripsFilter(key, val),
    loadMoreTrips: () => mobilityStore.loadMoreTrips(),
    toggleTripsList: () => mobilityStore.toggleTripsList(),
    loadTimelineCalendar: (opts) => mobilityStore.loadTimelineCalendar(opts),
    loadTimelineDay: (date) => mobilityStore.loadTimelineDay(date),
    setTimelineCategory: (cat) => mobilityStore.setTimelineCategory(cat),
    stepTimelineDay: (dir) => mobilityStore.stepTimelineDay(dir),
    setTripsViewMode: (mode) => mobilityStore.setTripsViewMode(mode),
    openDayInTimeline: (dateStr) => mobilityStore.openDayInTimeline(dateStr),
    reloadMapsConfig: () => mobilityStore.loadMapsConfig(true),
    loadWallboxHistory: () => mobilityStore.loadWallboxHistory(),
    syncWallboxFromDrive: (force = false) => mobilityStore.syncWallboxFromDrive(force),
    updateWallboxFilter: (key, val) => mobilityStore.updateWallboxFilter(key, val),
    loadMoreWallboxSessions: () => mobilityStore.loadMoreWallboxSessions(),
    toggleWallboxSessions: () => mobilityStore.toggleWallboxSessions(),
    openDriveAdminSettings: () => mobilityStore.openDriveAdminSettings()
  };

  const legacyAdmin = window.adminManager || (window.AdminManager ? new window.AdminManager() : {});
  adminStore.bindLegacyManager(legacyAdmin);
  Object.defineProperties(legacyAdmin, {
    activeTab: {
      get() { return adminStore.activeTab; },
      set(val) {
        adminStore.activeTab = val;
        if (val && typeof localStorage !== 'undefined') {
          localStorage.setItem('admin_active_tab', val);
        }
      },
      configurable: true
    },
    systemCategory: {
      get() { return adminStore.systemCategory; },
      set(val) {
        adminStore.systemCategory = val || 'all';
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('admin_sys_category', adminStore.systemCategory);
        }
      },
      configurable: true
    },
    systemSearchQuery: {
      get() { return adminStore.systemSearchQuery; },
      set(val) { adminStore.systemSearchQuery = String(val || ''); },
      configurable: true
    },
    globalSearchQuery: {
      get() { return adminStore.globalSearchQuery; },
      set(val) { adminStore.globalSearchQuery = String(val || ''); },
      configurable: true
    }
  });
  legacyAdmin.renderView = (force = false) => adminStore.renderView(force);
  legacyAdmin.selectTab = (tabId) => adminStore.selectTab(tabId);
  legacyAdmin.getGlobalSearchMatches = (query) => (
    filterAdminSearchIndex(query ?? adminStore.globalSearchQuery)
  );
  legacyAdmin.onGlobalSearchInput = (val) => adminStore.onGlobalSearchInput(val);
  legacyAdmin.clearGlobalSearch = () => adminStore.clearGlobalSearch();
  legacyAdmin.jumpToAdminOption = (entryId) => adminStore.jumpToAdminOption(entryId);
  legacyAdmin.setSystemCategory = (cat) => adminStore.setSystemCategory(cat);
  legacyAdmin.onSystemSearchInput = (val) => adminStore.onSystemSearchInput(val);
  legacyAdmin.resetSystemFilters = () => adminStore.resetSystemFilters();
  window.adminManager = legacyAdmin;

  const legacyFp = window.floorplan || (window.FloorplanEngine ? new window.FloorplanEngine() : null);
  if (legacyFp) {
    floorplanStore.bindLegacyFloorplan(legacyFp);
    if (typeof legacyFp.render === 'function') {
      legacyFp._origRender = legacyFp.render.bind(legacyFp);
    }

    const fpProps = [
      'selectedPin', 'selectedRoom', 'activeLayer', 'bgStyle',
      'showProximity', 'showFurniture', 'heatMapActive', 'zoomPreset',
      'statusFilter', 'rightDrawerOpen', 'rightDrawerTab', 'searchQuery',
      'hueDynamicMode'
    ];
    const propDefs = {};
    for (const k of fpProps) {
      propDefs[k] = {
        get() { return floorplanStore[k]; },
        set(val) { floorplanStore[k] = val; },
        configurable: true
      };
    }
    propDefs.dayPhaseOverride = {
      get() { return floorplanStore.dayPhaseOverride; },
      set(val) {
        floorplanStore.dayPhaseOverride = val || 'auto';
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('fp_day_phase_override', floorplanStore.dayPhaseOverride);
        }
      },
      configurable: true
    };
    propDefs.viewMode = {
      get() { return floorplanStore.viewMode; },
      set(val) { floorplanStore.setViewMode(val); },
      configurable: true
    };
    Object.defineProperties(legacyFp, propDefs);

    legacyFp.setViewMode = (mode) => floorplanStore.setViewMode(mode);
    legacyFp.openRoomFromBento = (roomId) => floorplanStore.openRoomFromBento(roomId);
    floorplanStore.setViewMode(floorplanStore.viewMode);

    legacyFp.render = () => {
      legacyFp._origRender?.();
      floorplanStore.syncFromHomeData();
    };
    legacyFp.renderRightDrawer = () => {
      floorplanStore.syncFromHomeData();
    };
    legacyFp.setLayer = (layer) => floorplanStore.setLayer(layer);
    legacyFp.setStatusFilter = (status) => floorplanStore.setStatusFilter(status);
    legacyFp.selectRoom = (roomName, openDrawer = false) => floorplanStore.selectRoom(roomName, openDrawer);
    legacyFp.exitRoomFocus = () => floorplanStore.exitRoomFocus();
    legacyFp.setRightDrawerTab = (tab) => floorplanStore.setRightDrawerTab(tab);
    legacyFp.setSearchQuery = (q) => floorplanStore.setSearchQuery(q);
    legacyFp.toggleRightDrawer = (forceState) => floorplanStore.toggleRightDrawer(forceState);
    legacyFp.toggleHueDynamicMode = () => floorplanStore.toggleHueDynamicMode();
    window.floorplan = legacyFp;
  }
}

if (document.readyState !== 'loading') {
  mountHomeVue();
} else if (
  document.getElementById('area-status')
  || document.getElementById('area-calendar')
  || document.getElementById('area-notifications')
  || document.getElementById('header-notifications-popover')
  || document.getElementById('area-energy')
  || document.getElementById('area-mobility')
  || document.getElementById('area-admin')
  || document.getElementById('right-sidebar-content')
  || document.getElementById('dashboard-bento-root')
  || document.getElementById('floorplan-3d-root')
  || document.getElementById('room-focus-overlay-root')
) {
  mountHomeVue();
} else {
  document.addEventListener('DOMContentLoaded', mountHomeVue);
}
