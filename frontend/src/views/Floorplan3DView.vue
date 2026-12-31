<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as THREE from 'three';
import { useFloorplanStore } from '../stores/floorplanStore';
import {
  ROOMS_3D_DEFS,
  pinPctToWorld3D,
  svgToWorld3D
} from '../constants/spatialGeometry';
import {
  applySmartWallCutaway,
  buildActiveLightsGroup,
  buildBoxAutoShowroomGroup,
  buildFurniture3DMesh,
  buildRoomFloorMesh,
  buildWalls3DGroup,
  disposeObject3D
} from '../utils/furniture3dBuilder';
import { buildKitchen3DScene } from '../utils/kitchen3dBuilder';
import { buildBedroom3DScene } from '../utils/bedroom3dBuilder';
import { buildLivingEntrance3DScene } from '../utils/livingEntrance3dBuilder';
import { buildCorridor3DScene } from '../utils/corridor3dBuilder';
import { buildSunShaftsGroup, computeSolarAtmosphere } from '../utils/atmosphere3dEngine';

const KITCHEN_DEFAULT_FURNITURE_IDS = new Set([
  'kitchen_l_cucina',
  'stove_cucina',
  'sink_cucina',
  'dining_table_cucina'
]);

const BEDROOM_DEFAULT_FURNITURE_IDS = new Set([
  'nightstand_n',
  'bed_master',
  'nightstand_s',
  'wardrobe_master',
  'dresser_nord_camera',
  'dresser_sud_camera'
]);

const LIVING_ENTRANCE_DEFAULT_FURNITURE_IDS = new Set([
  'console_ingresso_n',
  'console_ingresso_e',
  'bookshelf_nord_salone',
  'sofa_l_salone',
  'coffee_table_salone',
  'pouf_salone',
  'side_table_salone',
  'credenza_antica_salone',
  'vetrinetta_sw_salone',
  'dining_table_salone',
  'vetrina_bianca_se',
  'cassapanca_tv_salone',
  'bookshelf_rientranza',
  // Legacy IDs to prevent overlap with saved layouts
  'rug_salone',
  'sofa_salone',
  'tv_unit_salone',
  'bookshelf_salone',
  'armchair_salone'
]);

const CORRIDOR_DEFAULT_FURNITURE_IDS = new Set([
  'bookshelf_corridoio_nord',
  'manga_shelf_corridoio_est'
]);

const props = defineProps({
  embedMode: { type: Boolean, default: false }
});

const store = useFloorplanStore();
const canvasHostRef = ref(null);
const webglError = ref(null);
const projectedRooms = ref([]);
const projectedPins = ref([]);

let renderer = null;
let scene = null;
let camera = null;
let worldRoot = null;
let hemiLight = null;
let dirLight = null;
let resizeObserver = null;
let raycaster = null;
let wallsGroupRef = null;
let kitchenSceneRef = null;
let bedroomSceneRef = null;
let livingEntranceSceneRef = null;
let corridorSceneRef = null;
const targetVec = new THREE.Vector3();

// Camera spherical orbit state
const DEFAULT_CAM = { targetX: -35, targetZ: 0, distance: props.embedMode ? 1580 : 1920, polarDeg: 46, azimuthDeg: 38 };
const camState = { ...DEFAULT_CAM };
let tweenState = null;
let rafId = null;
let renderPending = false;
let isDragging = false;
let dragMoved = false;
let lastPointer = { x: 0, y: 0 };
let pinchStartDist = 0;
let pinchStartCamDist = 0;

function isBoxAutoVisible() {
  const isModOn = typeof window !== 'undefined' && typeof window.isModuleEnabled === 'function'
    ? window.isModuleEnabled
    : () => true;
  return isModOn('volvo_ev') || isModOn('abb_wallbox') || store.pins.some((p) => p.room === 'Box Auto');
}

const activeAtmosphere = computed(() => {
  // Touch homeReactiveTick so solar progression stays fresh when data refreshes
  void store.homeReactiveTick;
  return computeSolarAtmosphere({
    now: new Date(),
    dayPhaseOverride: store.dayPhaseOverride,
    weather: store.weather,
    weatherOverride: store.weatherOverride3d
  });
});

function resolveDayPhase() {
  return activeAtmosphere.value.phase;
}

function applyCameraFromState() {
  if (!camera) return;
  const polar = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(camState.polarDeg, 22, 60));
  const azim = THREE.MathUtils.degToRad(camState.azimuthDeg);
  const sinP = Math.sin(polar);
  const x = camState.targetX + camState.distance * sinP * Math.sin(azim);
  const y = camState.distance * Math.cos(polar);
  const z = camState.targetZ + camState.distance * sinP * Math.cos(azim);
  camera.position.set(x, y, z);
  camera.lookAt(camState.targetX, 12, camState.targetZ);
}

function updateProjectedOverlays() {
  if (!camera || !canvasHostRef.value) return;
  const rect = canvasHostRef.value.getBoundingClientRect();
  const w = rect.width || 1;
  const h = rect.height || 1;
  const showBox = isBoxAutoVisible();

  const nextRooms = [];
  if (!store.selectedRoom) {
    for (const r of ROOMS_3D_DEFS) {
      if (!r.interactive) continue;
      if (r.id === 'Box Auto' && !showBox) continue;
      const wp = svgToWorld3D(r.centerSvg[0], r.centerSvg[1]);
      const v = new THREE.Vector3(wp.x, 18, wp.z).project(camera);
      if (v.z > 1) continue;
      const px = (v.x * 0.5 + 0.5) * w;
      const py = (-v.y * 0.5 + 0.5) * h;

      const roomPins = store.pins.filter((p) => p.room === r.id && (Number(p.pin) !== 51 || store.christmasDecor3d));
      const lights = roomPins.filter((p) => p.category === 'light' || p.category === 'chandelier');
      const activeLights = lights.filter((p) => p.isOn).length;
      const watts = roomPins.reduce((acc, p) => acc + (Number(p.powerW) || 0), 0);
      const tempPin = roomPins.find((p) => p.category === 'valve' && p.temperature != null)
        || roomPins.find((p) => p.temperature != null);
      const evPin = r.id === 'Box Auto' ? roomPins.find((p) => p.category === 'ev') : null;

      nextRooms.push({
        id: r.id,
        label: r.shortLabel || r.id,
        x: Math.round(px),
        y: Math.round(py),
        temp: tempPin ? Number(tempPin.temperature).toFixed(1) : null,
        activeLights,
        totalLights: lights.length,
        watts: Math.round(watts),
        evPct: evPin && evPin.batteryPct != null ? evPin.batteryPct : null
      });
    }
  }
  projectedRooms.value = nextRooms;

  const nextPins = [];
  if (store.selectedRoom || store.showAllPins3d) {
    const scopePins = store.selectedRoom
      ? store.filteredPins.filter((p) => p.room === store.selectedRoom)
      : store.filteredPins;

    for (const p of scopePins) {
      if (Number(p.pin) === 51 && !store.christmasDecor3d) continue;
      const wp = pinPctToWorld3D(p.x, p.y);
      const v = new THREE.Vector3(wp.x, 42, wp.z).project(camera);
      if (v.z > 1) continue;
      const px = (v.x * 0.5 + 0.5) * w;
      const py = (-v.y * 0.5 + 0.5) * h;
      nextPins.push({
        pin: p.pin,
        name: p.name,
        category: p.category,
        isOn: Boolean(p.isOn || p.isCharging || p.isClimateOn),
        hovered: Number(store.hoveredPin) === Number(p.pin),
        selected: Number(store.selectedPin) === Number(p.pin),
        badge: p.category === 'valve' && p.temperature != null
          ? `${p.temperature}°`
          : (p.category === 'ev' && p.batteryPct != null ? `${p.batteryPct}%` : (p.powerW > 10 ? `${Math.round(p.powerW)}W` : '')),
        x: Math.round(px),
        y: Math.round(py)
      });
    }
  }
  projectedPins.value = nextPins;
}

function isRenderActive() {
  if (props.embedMode) return store.viewMode === 'bento';
  return store.viewMode === '3d';
}

function renderOneFrame() {
  renderPending = false;
  if (!renderer || !scene || !camera) return;
  if (!isRenderActive()) return;
  if (typeof window !== 'undefined' && window.currentArea && window.currentArea !== 'home') return;
  if (typeof document !== 'undefined' && document.hidden) return;

  if (tweenState) {
    const now = performance.now();
    const t = Math.min(1, (now - tweenState.startAt) / tweenState.durationMs);
    const ease = 1 - Math.pow(1 - t, 3);
    camState.targetX = tweenState.from.targetX + (tweenState.to.targetX - tweenState.from.targetX) * ease;
    camState.targetZ = tweenState.from.targetZ + (tweenState.to.targetZ - tweenState.from.targetZ) * ease;
    camState.distance = tweenState.from.distance + (tweenState.to.distance - tweenState.from.distance) * ease;
    camState.polarDeg = tweenState.from.polarDeg + (tweenState.to.polarDeg - tweenState.from.polarDeg) * ease;
    camState.azimuthDeg = tweenState.from.azimuthDeg + (tweenState.to.azimuthDeg - tweenState.from.azimuthDeg) * ease;
    if (t >= 1) tweenState = null;
  }

  applyCameraFromState();
  targetVec.set(camState.targetX, 12, camState.targetZ);
  if (wallsGroupRef) {
    applySmartWallCutaway(
      wallsGroupRef,
      camera.position,
      targetVec,
      store.wallMode3d,
      store.selectedRoom,
      [kitchenSceneRef, bedroomSceneRef, livingEntranceSceneRef, corridorSceneRef].filter(Boolean)
    );
  }
  renderer.render(scene, camera);
  updateProjectedOverlays();

  if (tweenState) {
    rafId = requestAnimationFrame(renderOneFrame);
  }
}

function scheduleRender() {
  if (renderPending || !renderer) return;
  renderPending = true;
  rafId = requestAnimationFrame(renderOneFrame);
}

function tweenCameraTo(targetCam, durationMs = 450) {
  tweenState = {
    startAt: performance.now(),
    durationMs,
    from: { ...camState },
    to: { ...targetCam }
  };
  scheduleRender();
}

function rebuildSceneContents() {
  if (!scene || !worldRoot) return;
  wallsGroupRef = null;
  kitchenSceneRef = null;
  bedroomSceneRef = null;
  livingEntranceSceneRef = null;
  corridorSceneRef = null;
  disposeObject3D(worldRoot);
  worldRoot.clear();

  const atm = activeAtmosphere.value;
  const phase = atm.phase;
  const showBox = isBoxAutoVisible();

  if (hemiLight && dirLight) {
    hemiLight.color.setHex(atm.hemiSkyColor);
    hemiLight.groundColor.setHex(atm.hemiGroundColor);
    hemiLight.intensity = atm.hemiIntensity;

    dirLight.position.set(atm.dirLightPos[0], atm.dirLightPos[1], atm.dirLightPos[2]);
    dirLight.color.setHex(atm.dirLightColor);
    dirLight.intensity = atm.dirLightIntensity;
  }

  // 1. Pavimenti stanze
  for (const roomDef of ROOMS_3D_DEFS) {
    if (roomDef.id === 'Box Auto' && !showBox) continue;
    const isSel = store.selectedRoom === roomDef.id;
    const isDim = Boolean(store.selectedRoom) && !isSel;
    worldRoot.add(buildRoomFloorMesh(roomDef, phase, isSel, isDim, atm));
  }

  // 2. Muri & aperture (con Smart Cutaway)
  wallsGroupRef = buildWalls3DGroup(showBox, { wallMode: store.wallMode3d, atmosphere: atm });
  worldRoot.add(wallsGroupRef);

  // 3. Arredi 3D sincronizzati con Furniture Studio (esclusi i 4 box default Cucina)
  const items = store.furnitureItems?.length
    ? store.furnitureItems
    : (window.homeData?.spatial?.furniture?.items || []);
  const tvPin = store.pins.find((p) => p.smartthingsTvId);
  const syncPin = store.pins.find((p) => p.syncBoxId);
  const ctx = {
    tvActive: Boolean(tvPin?.isOn),
    syncActive: Boolean(syncPin?.isOn)
  };
  for (const item of items) {
    if (item.room === 'Box Auto' && !showBox) continue;
    if (
      KITCHEN_DEFAULT_FURNITURE_IDS.has(item.id) ||
      BEDROOM_DEFAULT_FURNITURE_IDS.has(item.id) ||
      LIVING_ENTRANCE_DEFAULT_FURNITURE_IDS.has(item.id) ||
      CORRIDOR_DEFAULT_FURNITURE_IDS.has(item.id)
    ) continue;
    worldRoot.add(buildFurniture3DMesh(item, ctx));
  }

  // 3b. Cucina 3D Fotorealistica + Lampadario Verde Salvia Philips Hue (#323)
  kitchenSceneRef = buildKitchen3DScene(store.pins, { wallMode: store.wallMode3d, dayPhase: phase, atmosphere: atm });
  worldRoot.add(kitchenSceneRef.group);

  // 3c. Camera da letto 3D Fotorealistica + Lampadario Nuvoletta Hue (#325)
  bedroomSceneRef = buildBedroom3DScene(store.pins, { wallMode: store.wallMode3d, dayPhase: phase, atmosphere: atm });
  worldRoot.add(bedroomSceneRef.group);

  // 3c-bis. Ingresso & Salone 3D Fotorealistico + Layer opzionale Natale (#359)
  livingEntranceSceneRef = buildLivingEntrance3DScene(store.pins, {
    wallMode: store.wallMode3d,
    dayPhase: phase,
    atmosphere: atm,
    christmasDecor: store.christmasDecor3d
  });
  worldRoot.add(livingEntranceSceneRef.group);

  // 3c-ter. Corridoio 3D Fotorealistico (#404)
  corridorSceneRef = buildCorridor3DScene(store.pins, {
    wallMode: store.wallMode3d,
    dayPhase: phase,
    atmosphere: atm,
    christmasDecor: store.christmasDecor3d
  });
  worldRoot.add(corridorSceneRef.group);

  // 3d. Lame di luce solare / luce diffusa proiettate a pavimento dalle finestre (#346)
  worldRoot.add(buildSunShaftsGroup(atm));

  // 4. Showroom Box Auto (Wallbox + Volvo EX30)
  if (showBox) {
    worldRoot.add(buildBoxAutoShowroomGroup(store.pins));
  }

  // 5. Luci Reali Hue / Twinkly
  worldRoot.add(buildActiveLightsGroup(store.pins, { christmasDecor3d: store.christmasDecor3d }));

  scheduleRender();
}

function resetCamera() {
  if (store.selectedRoom) {
    store.exitRoomFocus();
  }
  tweenCameraTo({ ...DEFAULT_CAM }, 450);
}

function openRoom(roomId) {
  if (props.embedMode) {
    store.openRoomFromBento(roomId);
    return;
  }
  store.selectRoom(roomId, false);
}

function switchToBento() {
  store.setViewMode('bento');
}

function switchTo2D() {
  store.setViewMode('2d');
}

function open2DEditor() {
  store.setViewMode('2d');
  setTimeout(() => {
    window.dragEditor?.toggleEditMode?.();
  }, 50);
}

function handlePointerDown(e) {
  if (e.touches && e.touches.length === 2) {
    pinchStartDist = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
    pinchStartCamDist = camState.distance;
    isDragging = false;
    return;
  }
  const pt = e.touches ? e.touches[0] : e;
  isDragging = true;
  dragMoved = false;
  lastPointer = { x: pt.clientX, y: pt.clientY };
}

function handlePointerMove(e) {
  if (e.touches && e.touches.length === 2 && pinchStartDist > 0) {
    const dist = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
    const ratio = pinchStartDist / Math.max(10, dist);
    camState.distance = THREE.MathUtils.clamp(pinchStartCamDist * ratio, 340, 2900);
    tweenState = null;
    scheduleRender();
    return;
  }
  if (!isDragging) return;
  const pt = e.touches ? e.touches[0] : e;
  const dx = pt.clientX - lastPointer.x;
  const dy = pt.clientY - lastPointer.y;
  if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragMoved = true;
  lastPointer = { x: pt.clientX, y: pt.clientY };
  camState.azimuthDeg -= dx * 0.25;
  camState.polarDeg = THREE.MathUtils.clamp(camState.polarDeg - dy * 0.22, 22, 60);
  tweenState = null;
  scheduleRender();
}

function handlePointerUp(e) {
  if (e.touches && e.touches.length > 0) return;
  const wasDrag = dragMoved;
  isDragging = false;
  pinchStartDist = 0;
  if (wasDrag || !raycaster || !camera || !worldRoot || !canvasHostRef.value) return;

  const pt = e.changedTouches ? e.changedTouches[0] : e;
  const rect = canvasHostRef.value.getBoundingClientRect();
  const ndc = new THREE.Vector2(
    ((pt.clientX - rect.left) / rect.width) * 2 - 1,
    -((pt.clientY - rect.top) / rect.height) * 2 + 1
  );
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(worldRoot.children, true);
  const floorHit = hits.find((h) => h.object?.userData?.roomId && h.object?.userData?.interactive);
  if (floorHit) {
    openRoom(floorHit.object.userData.roomId);
  } else if (store.selectedRoom) {
    store.exitRoomFocus();
  }
}

function handleWheel(e) {
  e.preventDefault();
  const factor = e.deltaY > 0 ? 1.08 : 0.92;
  camState.distance = THREE.MathUtils.clamp(camState.distance * factor, 340, 2900);
  tweenState = null;
  scheduleRender();
}

function pinIconClass(category) {
  const map = {
    light: 'fa-lightbulb',
    chandelier: 'fa-wand-magic-sparkles',
    plug: 'fa-plug',
    valve: 'fa-temperature-half',
    camera: 'fa-video',
    speaker: 'fa-volume-high',
    tv: 'fa-tv',
    sensor: 'fa-rss',
    climate: 'fa-snowflake',
    appliance: 'fa-soap',
    printer: 'fa-print',
    ev: 'fa-car-side',
    wallbox: 'fa-charging-station'
  };
  return map[category] || 'fa-microchip';
}

function onKeyDown(e) {
  if (e.key === 'Escape' && store.viewMode === '3d' && store.selectedRoom) {
    store.exitRoomFocus();
  }
}

function onVisibilityChange() {
  if (!document.hidden && isRenderActive()) {
    scheduleRender();
  }
}

function onDayPhaseChanged(e) {
  const nextMode = e?.detail?.mode;
  if (nextMode && ['auto', 'morning', 'afternoon', 'evening', 'night'].includes(nextMode)) {
    if (store.dayPhaseOverride !== nextMode) {
      store.dayPhaseOverride = nextMode;
    }
  }
  rebuildSceneContents();
}

onMounted(() => {
  const host = canvasHostRef.value;
  if (!host) return;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setSize(host.clientWidth || 800, host.clientHeight || 560);
    host.appendChild(renderer.domElement);

    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(30, (host.clientWidth || 800) / (host.clientHeight || 560), 20, 6000);
    raycaster = new THREE.Raycaster();

    hemiLight = new THREE.HemisphereLight(0xe0f2fe, 0x0f172a, 0.85);
    scene.add(hemiLight);

    dirLight = new THREE.DirectionalLight(0xffffff, 0.85);
    dirLight.position.set(420, 680, 360);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.width = 1024;
    dirLight.shadow.mapSize.height = 1024;
    dirLight.shadow.camera.left = -750;
    dirLight.shadow.camera.right = 750;
    dirLight.shadow.camera.top = 750;
    dirLight.shadow.camera.bottom = -750;
    dirLight.shadow.camera.near = 50;
    dirLight.shadow.camera.far = 2600;
    scene.add(dirLight);

    worldRoot = new THREE.Group();
    scene.add(worldRoot);

    resizeObserver = new ResizeObserver(() => {
      if (!renderer || !camera || !canvasHostRef.value) return;
      const w = canvasHostRef.value.clientWidth || 800;
      const h = canvasHostRef.value.clientHeight || 560;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      scheduleRender();
    });
    resizeObserver.observe(host);

    rebuildSceneContents();
  } catch (err) {
    webglError.value = err?.message || 'WebGL non disponibile';
    renderer = null;
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('home:dayphase-changed', onDayPhaseChanged);
  document.addEventListener('visibilitychange', onVisibilityChange);
});

watch(
  () => [store.pins, store.furnitureItems, store.dayPhaseOverride, store.weatherOverride3d, store.weather, store.activeLayer, store.christmasDecor3d],
  () => rebuildSceneContents(),
  { deep: true }
);

watch(
  () => store.selectedRoom,
  (roomId) => {
    rebuildSceneContents();
    if (roomId) {
      const def = ROOMS_3D_DEFS.find((r) => r.id === roomId);
      if (def?.cameraFocus) {
        const w = svgToWorld3D(def.cameraFocus.target[0], def.cameraFocus.target[1]);
        tweenCameraTo({
          targetX: w.x,
          targetZ: w.z,
          distance: def.cameraFocus.distance,
          polarDeg: def.cameraFocus.polarDeg,
          azimuthDeg: def.cameraFocus.azimuthDeg
        }, 450);
      }
    } else {
      tweenCameraTo({ ...DEFAULT_CAM }, 450);
    }
  }
);

watch(
  () => [store.hoveredPin, store.selectedPin, store.showAllPins3d, store.viewMode, store.wallMode3d],
  () => scheduleRender()
);

onBeforeUnmount(() => {
  wallsGroupRef = null;
  kitchenSceneRef = null;
  bedroomSceneRef = null;
  livingEntranceSceneRef = null;
  corridorSceneRef = null;
  if (rafId) cancelAnimationFrame(rafId);
  if (resizeObserver) resizeObserver.disconnect();
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('home:dayphase-changed', onDayPhaseChanged);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  disposeObject3D(worldRoot);
  if (renderer) {
    renderer.dispose();
    if (renderer.domElement && renderer.domElement.parentNode) {
      renderer.domElement.parentNode.removeChild(renderer.domElement);
    }
    renderer = null;
  }
});

const showPinsBar = computed(() => !store.selectedRoom && !props.embedMode);
</script>

<template>
  <div
    class="relative w-full overflow-hidden select-none"
    :style="{ background: activeAtmosphere.viewportBg }"
    :class="embedMode
      ? 'h-full min-h-[280px] sm:min-h-[360px] rounded-2xl'
      : 'h-[calc(100vh-140px)] sm:h-[calc(100vh-76px)] min-h-[480px] sm:min-h-[540px] rounded-2xl sm:rounded-3xl border border-slate-800/90 shadow-2xl'"
  >
    <!-- Top HUD Controls -->
    <div v-if="!embedMode" class="absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
      <div class="flex items-center gap-1 bg-slate-900/85 backdrop-blur-md p-1 rounded-2xl border border-slate-700/60 shadow-xl pointer-events-auto">
        <button
          v-if="store.returnToBentoOnExit"
          type="button"
          @click="store.exitRoomFocus()"
          class="px-3 py-1.5 rounded-xl text-xs font-bold transition-all bg-amber-500/20 text-amber-200 border border-amber-400/50 hover:bg-amber-500/30"
        >
          ← Torna alla Bento
        </button>
        <button
          type="button"
          @click="switchToBento"
          class="px-3 py-1.5 rounded-xl text-xs font-semibold transition-all text-slate-300 hover:text-white hover:bg-slate-800/70"
        >
          🎛️ Bento
        </button>
        <button
          type="button"
          class="px-3 py-1.5 rounded-xl text-xs font-bold transition-all bg-cyan-500/20 text-cyan-200 border border-cyan-400/50"
        >
          🧊 Vista 3D
        </button>
        <button
          type="button"
          @click="switchTo2D"
          class="px-3 py-1.5 rounded-xl text-xs font-semibold transition-all text-slate-300 hover:text-white hover:bg-slate-800/70"
        >
          📐 Piantina 2D
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-1.5 bg-slate-900/85 backdrop-blur-md p-1 rounded-2xl border border-slate-700/60 shadow-xl pointer-events-auto">
        <div class="flex items-center gap-0.5 bg-slate-950/75 p-0.5 rounded-xl border border-slate-700/60">
          <button
            type="button"
            @click="store.setWallMode3d('smart')"
            class="px-2 py-1 rounded-lg text-[11px] font-semibold transition-all"
            :class="store.wallMode3d === 'smart' ? 'bg-cyan-600 text-white shadow' : 'text-slate-300 hover:text-white hover:bg-slate-800'"
          >
            🧱 Smart
          </button>
          <button
            type="button"
            @click="store.setWallMode3d('tall')"
            class="px-2 py-1 rounded-lg text-[11px] font-semibold transition-all"
            :class="store.wallMode3d === 'tall' ? 'bg-cyan-600 text-white shadow' : 'text-slate-300 hover:text-white hover:bg-slate-800'"
          >
            Alti
          </button>
          <button
            type="button"
            @click="store.setWallMode3d('low')"
            class="px-2 py-1 rounded-lg text-[11px] font-semibold transition-all"
            :class="store.wallMode3d === 'low' ? 'bg-cyan-600 text-white shadow' : 'text-slate-300 hover:text-white hover:bg-slate-800'"
          >
            Bassi
          </button>
        </div>
        <button
          v-if="showPinsBar"
          type="button"
          @click="store.showAllPins3d = !store.showAllPins3d"
          class="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold transition-all"
          :class="store.showAllPins3d ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:text-white hover:bg-slate-800'"
        >
          📍 {{ store.showAllPins3d ? 'Nascondi Pin' : 'Mostra tutti i Pin' }}
        </button>
        <button
          type="button"
          @click="store.toggleChristmasDecor3d()"
          class="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold transition-all border"
          :class="store.christmasDecor3d
            ? 'bg-emerald-600/30 border-emerald-400/70 text-emerald-100 shadow-lg shadow-emerald-950/40'
            : 'bg-transparent border-transparent text-slate-300 hover:text-white hover:bg-slate-800'"
          title="Attiva o disattiva l'arredamento natalizio 3D"
        >
          🎄 Natale
        </button>
        <button
          type="button"
          @click="resetCamera"
          class="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-slate-300 hover:text-white hover:bg-slate-800 transition-all"
        >
          ↺ Reset Vista
        </button>
        <button
          type="button"
          @click="open2DEditor"
          class="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-amber-300 hover:text-amber-200 hover:bg-slate-800 transition-all"
        >
          ✏️ Modifica 2D
        </button>
      </div>

      <!-- Controllo Compatto Atmosfera & Meteo 3D (#346) -->
      <div class="flex flex-wrap items-center gap-1.5 bg-slate-900/80 backdrop-blur-md p-1 rounded-2xl border border-slate-700/60 shadow-xl pointer-events-auto">
        <div
          class="flex items-center gap-0.5 bg-slate-950/75 p-0.5 rounded-xl border border-slate-700/60"
          :title="`${activeAtmosphere.phaseLabel} · Alba ${activeAtmosphere.sunriseStr} · Tramonto ${activeAtmosphere.sunsetStr}`"
        >
          <button
            v-for="opt in [
              { id: 'auto', label: 'Auto' },
              { id: 'morning', label: '🌅' },
              { id: 'afternoon', label: '☀️' },
              { id: 'evening', label: '🌆' },
              { id: 'night', label: '🌙' }
            ]"
            :key="opt.id"
            type="button"
            @click="store.setDayPhaseOverride(opt.id)"
            class="px-1.5 py-1 rounded-lg text-[10px] font-semibold transition-all"
            :class="store.dayPhaseOverride === opt.id ? 'bg-amber-500/80 text-slate-950 shadow' : 'text-slate-300 hover:text-white hover:bg-slate-800'"
            :title="`${opt.id === 'auto' ? 'Automatico' : opt.id} · Alba ${activeAtmosphere.sunriseStr} · Tramonto ${activeAtmosphere.sunsetStr}`"
          >
            {{ opt.label }}
          </button>
        </div>

        <div class="flex items-center gap-0.5 bg-slate-950/75 p-0.5 rounded-xl border border-slate-700/60" title="Anteprima meteo 3D">
          <button
            v-for="w in [
              { id: 'live', label: 'Live' },
              { id: 'clear', label: '☀️' },
              { id: 'cloudy', label: '☁️' },
              { id: 'rain', label: '🌧️' }
            ]"
            :key="w.id"
            type="button"
            @click="store.setWeatherOverride3d(w.id)"
            class="px-1.5 py-1 rounded-lg text-[10px] font-semibold transition-all"
            :class="store.weatherOverride3d === w.id ? 'bg-sky-500/80 text-slate-950 shadow' : 'text-slate-300 hover:text-white hover:bg-slate-800'"
            :title="`Meteo: ${w.id}`"
          >
            {{ w.label }}
          </button>
        </div>

        <div class="px-2 py-0.5 rounded-lg bg-slate-950/60 border border-slate-700/50 text-[10px] text-slate-200 font-medium whitespace-nowrap">
          🌅 {{ activeAtmosphere.sunriseStr }} · 🌇 {{ activeAtmosphere.sunsetStr }} · {{ activeAtmosphere.weatherLabel }} {{ activeAtmosphere.cloudCover }}%
        </div>
      </div>
    </div>

    <!-- WebGL Fallback -->
    <div v-if="webglError" class="w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-3 bg-slate-950">
      <i class="fa-solid fa-cube text-4xl text-slate-600"></i>
      <div class="text-sm font-bold text-slate-200">Motore 3D WebGL non disponibile su questo browser</div>
      <div class="text-xs text-slate-400 max-w-md">{{ webglError }}</div>
      <button
        type="button"
        @click="switchTo2D"
        class="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold transition-all"
      >
        Passa alla Piantina 2D
      </button>
    </div>

    <!-- Three.js Canvas Host -->
    <div
      v-show="!webglError"
      ref="canvasHostRef"
      class="w-full h-full cursor-grab active:cursor-grabbing"
      @mousedown="handlePointerDown"
      @mousemove="handlePointerMove"
      @mouseup="handlePointerUp"
      @touchstart.passive="handlePointerDown"
      @touchmove.prevent="handlePointerMove"
      @touchend="handlePointerUp"
      @wheel.prevent="handleWheel"
    ></div>

    <!-- Projected Room Pills (Global View) -->
    <div v-if="!webglError && !store.selectedRoom" class="absolute inset-0 pointer-events-none z-10 overflow-hidden">
      <button
        v-for="r in projectedRooms"
        :key="r.id"
        type="button"
        @click.stop="openRoom(r.id)"
        :style="{ left: `${r.x}px`, top: `${r.y}px` }"
        class="pointer-events-auto -translate-x-1/2 -translate-y-1/2 absolute px-2.5 py-1 rounded-xl bg-slate-950/80 hover:bg-slate-900 backdrop-blur-md border border-slate-700/70 hover:border-cyan-400/60 text-[10px] text-slate-100 shadow-lg transition-all flex items-center gap-1.5 whitespace-nowrap"
      >
        <span class="font-bold">{{ r.label }}</span>
        <span v-if="r.temp" class="text-sky-300">🌡️{{ r.temp }}°</span>
        <span v-if="r.totalLights > 0" class="text-amber-300">💡{{ r.activeLights }}/{{ r.totalLights }}</span>
        <span v-if="r.watts > 0" class="text-emerald-300">⚡{{ r.watts }}W</span>
        <span v-if="r.evPct != null" class="text-cyan-300">🔋{{ r.evPct }}%</span>
      </button>
    </div>

    <!-- Projected 3D Device Pins (Room Focus or Mostra Tutti) -->
    <div v-if="!webglError && (store.selectedRoom || store.showAllPins3d)" class="absolute inset-0 pointer-events-none z-10 overflow-hidden">
      <div
        v-for="p in projectedPins"
        :key="p.pin"
        :style="{ left: `${p.x}px`, top: `${p.y}px` }"
        class="absolute -translate-x-1/2 -translate-y-full pointer-events-auto flex flex-col items-center"
      >
        <button
          type="button"
          @click.stop="store.handlePinClick(p.pin, $event)"
          @mouseenter="store.setHoveredPin(p.pin)"
          @mouseleave="store.setHoveredPin(null)"
          class="px-2 py-1 rounded-xl border shadow-lg backdrop-blur-md transition-all flex items-center gap-1 text-[10px] font-bold"
          :class="[
            p.hovered || p.selected ? 'scale-110 ring-2 ring-cyan-400' : '',
            p.isOn
              ? 'bg-slate-900/90 border-cyan-400/70 text-white'
              : 'bg-slate-950/85 border-slate-700 text-slate-400 hover:text-white'
          ]"
          :title="`#${p.pin} ${p.name}`"
        >
          <i class="fa-solid" :class="pinIconClass(p.category)"></i>
          <span v-if="p.badge">{{ p.badge }}</span>
        </button>
        <div class="w-px h-3 bg-cyan-400/60"></div>
        <div class="w-1.5 h-1.5 rounded-full bg-cyan-400"></div>
      </div>
    </div>
  </div>
</template>
