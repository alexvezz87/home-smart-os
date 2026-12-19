import * as THREE from 'three';
import { svgToWorld3D } from '../constants/spatialGeometry';

const DEFAULT_LAT_DEG = 45.45;
const DEG2RAD = Math.PI / 180;

const PHASE_LABELS = {
  morning: 'Mattino',
  afternoon: 'Pomeriggio',
  evening: 'Sera',
  night: 'Notte'
};

const SOUTH_ROOMS = new Set(['Salone', 'Cucina']);
const NORTH_ROOMS = new Set(['Camera da letto', 'Cameretta', 'Bagno Cinzia']);
const BALCONY_ROOMS = new Set(['Balcone Nord', 'Balcone Sud']);
const INTERIOR_BLIND_ROOMS = new Set([
  'Corridoio',
  'Ingresso',
  'Cabina armadio',
  'Ripostiglio',
  'Bagno Alex',
  'Box Auto'
]);

const WINDOW_SHAFT_DEFS = [
  { id: 'salone_south', x1: 335, x2: 485, y: 1222, outX: 0, outZ: 1, maxDepth: 140, minX: 240, maxX: 534 },
  { id: 'salone_recess_south', x1: 558, x2: 624, y: 1112, outX: 0, outZ: 1, maxDepth: 88, minX: 542, maxX: 636 },
  { id: 'cucina_south', x1: 648, x2: 734, y: 1010, outX: 0, outZ: 1, maxDepth: 120, minX: 542, maxX: 744 },
  { id: 'bedroom_north_w', x1: 274, x2: 338, y: 55, outX: 0, outZ: -1, maxDepth: 90, minX: 246, maxX: 522 },
  { id: 'bedroom_north_e', x1: 418, x2: 482, y: 55, outX: 0, outZ: -1, maxDepth: 90, minX: 246, maxX: 522 },
  { id: 'cameretta_north', x1: 605, x2: 685, y: 252, outX: 0, outZ: -1, maxDepth: 85, minX: 496, maxX: 730 },
  { id: 'bagno_cinzia_north', x1: 750, x2: 800, y: 455, outX: 0, outZ: -1, maxDepth: 65, minX: 604, maxX: 810 }
];

let _shaftTextureCache = null;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function formatHHMM(totalMinutes) {
  const m = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const hh = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function parseIsoTimeToMinutes(value) {
  if (typeof value !== 'string') return null;
  const match = value.match(/T(\d{2}):(\d{2})/);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (!Number.isFinite(hh) || !Number.isFinite(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    return null;
  }
  return hh * 60 + mm;
}

function getDayOfYear(date) {
  const start = new Date(date.getFullYear(), 0, 0);
  const diff = date - start;
  return clamp(Math.floor(diff / 86400000), 1, 366);
}

function computeSolarDeclinationDeg(dayOfYear) {
  return 23.44 * Math.sin((2 * Math.PI * (dayOfYear - 81)) / 365);
}

function computeAstronomicalFallback(date, latDeg = DEFAULT_LAT_DEG) {
  const d = getDayOfYear(date);
  const decl = computeSolarDeclinationDeg(d);
  const latRad = latDeg * DEG2RAD;
  const declRad = decl * DEG2RAD;
  const cosH0 = clamp(-Math.tan(latRad) * Math.tan(declRad), -1, 1);
  const halfDayHours = (Math.acos(cosH0) / DEG2RAD) / 15;
  const solarNoonMin = 12 * 60 + 24;
  const srMin = solarNoonMin - halfDayHours * 60;
  const ssMin = solarNoonMin + halfDayHours * 60;
  return { srMin, ssMin, decl };
}

function lerpHex(hexA, hexB, t) {
  const f = clamp(t, 0, 1);
  const rA = (hexA >> 16) & 255;
  const gA = (hexA >> 8) & 255;
  const bA = hexA & 255;
  const rB = (hexB >> 16) & 255;
  const gB = (hexB >> 8) & 255;
  const bB = hexB & 255;
  const r = Math.round(rA + (rB - rA) * f);
  const g = Math.round(gA + (gB - gA) * f);
  const b = Math.round(bA + (bB - bA) * f);
  return (r << 16) | (g << 8) | b;
}

function resolveWeather(weather, weatherOverride) {
  const mode = ['live', 'clear', 'cloudy', 'rain'].includes(weatherOverride) ? weatherOverride : 'live';
  if (mode === 'clear') {
    return { mode, condition: 'clear', label: 'Sereno', cloudCover: 8 };
  }
  if (mode === 'cloudy') {
    return { mode, condition: 'cloudy', label: 'Nuvoloso', cloudCover: 85 };
  }
  if (mode === 'rain') {
    return { mode, condition: 'rain', label: 'Pioggia', cloudCover: 98 };
  }

  const code = Number(weather?.weatherCode);
  const rawCloud = weather?.cloudCover;
  const hasCloud = rawCloud !== null && rawCloud !== undefined && Number.isFinite(Number(rawCloud));
  const cloudCover = hasCloud ? clamp(Number(rawCloud), 0, 100) : 35;

  if (Number.isFinite(code) && code >= 51) {
    return { mode, condition: 'rain', label: code >= 95 ? 'Temporale' : 'Pioggia', cloudCover: Math.max(cloudCover, 85) };
  }
  if ((Number.isFinite(code) && code === 3) || cloudCover >= 75) {
    return { mode, condition: 'cloudy', label: 'Nuvoloso', cloudCover };
  }
  if ((Number.isFinite(code) && (code === 1 || code === 2 || code === 45 || code === 48)) || cloudCover >= 30) {
    return { mode, condition: 'partly_cloudy', label: 'Variabile', cloudCover };
  }
  return { mode, condition: 'clear', label: 'Sereno', cloudCover };
}

function computeViewportBg(phase, isNight, condition) {
  if (isNight) {
    return condition === 'rain'
      ? 'radial-gradient(circle at 50% 0%, #0f172a 0%, #090d16 55%, #020617 100%)'
      : 'radial-gradient(circle at 50% 0%, #172554 0%, #0b1120 55%, #020617 100%)';
  }
  if (condition === 'rain') {
    return phase === 'evening'
      ? 'radial-gradient(circle at 18% 12%, #334155 0%, #1e293b 52%, #0f172a 100%)'
      : 'radial-gradient(circle at 50% 0%, #475569 0%, #1e293b 58%, #0f172a 100%)';
  }
  if (condition === 'cloudy') {
    return phase === 'evening'
      ? 'radial-gradient(circle at 18% 12%, #475569 0%, #273248 54%, #0f172a 100%)'
      : 'radial-gradient(circle at 50% 0%, #64748b 0%, #263349 56%, #0f172a 100%)';
  }
  if (phase === 'morning') {
    return 'radial-gradient(circle at 85% 15%, #3b82f6 0%, #1e3a5f 42%, #0f172a 100%)';
  }
  if (phase === 'afternoon') {
    return 'radial-gradient(circle at 50% 6%, #2563eb 0%, #17345a 46%, #0b1220 100%)';
  }
  // evening golden hour / twilight
  return 'radial-gradient(circle at 15% 20%, #b45309 0%, #3b2240 42%, #0f172a 100%)';
}

export function computeSolarAtmosphere({
  now = new Date(),
  dayPhaseOverride = 'auto',
  weather = null,
  weatherOverride = 'live'
} = {}) {
  const safeDate = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const d = getDayOfYear(safeDate);
  const astro = computeAstronomicalFallback(safeDate, DEFAULT_LAT_DEG);
  const parsedSr = parseIsoTimeToMinutes(weather?.sunrise);
  const parsedSs = parseIsoTimeToMinutes(weather?.sunset);
  const hasRealSun = parsedSr !== null && parsedSs !== null && parsedSs > parsedSr;

  const srMin = hasRealSun ? parsedSr : astro.srMin;
  const ssMin = hasRealSun ? parsedSs : astro.ssMin;
  const solarNoon = (srMin + ssMin) / 2;
  const sunriseStr = formatHHMM(srMin);
  const sunsetStr = formatHHMM(ssMin);

  const override = ['auto', 'morning', 'afternoon', 'evening', 'night'].includes(dayPhaseOverride)
    ? dayPhaseOverride
    : 'auto';
  const isAuto = override === 'auto';
  const nowMin = safeDate.getHours() * 60 + safeDate.getMinutes();

  let phase = 'night';
  let isNight = false;
  let solarProgress = 0.5;

  if (isAuto) {
    solarProgress = (nowMin - srMin) / Math.max(60, ssMin - srMin);
    if (nowMin < srMin - 35 || nowMin > ssMin + 50) {
      phase = 'night';
      isNight = true;
    } else if (nowMin < solarNoon) {
      phase = 'morning';
    } else if (nowMin < ssMin - 45) {
      phase = 'afternoon';
    } else {
      phase = 'evening';
    }
  } else {
    phase = override;
    if (override === 'morning') solarProgress = 0.22;
    else if (override === 'afternoon') solarProgress = 0.64;
    else if (override === 'evening') solarProgress = 0.96;
    else {
      solarProgress = -0.25;
      isNight = true;
    }
  }

  const seasonalFactor = clamp((astro.decl + 23.44) / 46.88, 0, 1);
  const sunriseAzim = 115 - seasonalFactor * 20; // 115° inverno → 95° estate (Est)
  const sunsetAzim = 245 + seasonalFactor * 20;  // 245° inverno → 265° estate (Ovest)
  const pClamped = clamp(solarProgress, 0, 1);

  const sunAzimuthDeg = isNight
    ? 215
    : sunriseAzim + (sunsetAzim - sunriseAzim) * pClamped;
  const maxElev = clamp(90 - DEFAULT_LAT_DEG + astro.decl, 18, 68);
  const sunElevationDeg = isNight
    ? 14
    : Math.max(5, maxElev * Math.sin(Math.PI * pClamped));

  const azimRad = sunAzimuthDeg * DEG2RAD;
  const elevRad = sunElevationDeg * DEG2RAD;
  const sunDir3D = {
    x: +(Math.cos(elevRad) * Math.sin(azimRad)).toFixed(4),
    y: +Math.max(0.14, Math.sin(elevRad)).toFixed(4),
    z: +(-Math.cos(elevRad) * Math.cos(azimRad)).toFixed(4)
  };

  const wInfo = resolveWeather(weather, weatherOverride);

  let directSunFactor = 0;
  if (!isNight) {
    if (wInfo.condition === 'clear') directSunFactor = 1.0;
    else if (wInfo.condition === 'partly_cloudy') directSunFactor = 0.62;
    else if (wInfo.condition === 'cloudy') directSunFactor = 0.20;
    else directSunFactor = 0.10;

    if (pClamped < 0.05) {
      directSunFactor *= clamp(pClamped / 0.05, 0.25, 1);
    } else if (pClamped > 0.95) {
      directSunFactor *= clamp((1 - pClamped) / 0.05, 0.2, 1);
    }
  }
  directSunFactor = +clamp(directSunFactor, 0, 1).toFixed(3);

  // Palette luci direzionali ed emisferiche
  const overcastBlend = wInfo.condition === 'rain' ? 0.72 : wInfo.condition === 'cloudy' ? 0.55 : wInfo.condition === 'partly_cloudy' ? 0.22 : 0;

  let dirLightColor = 0xfef3c7;
  let dirLightIntensity = 1.1;
  let hemiSkyColor = 0xe0f2fe;
  let hemiGroundColor = 0x1e293b;
  let hemiIntensity = 1.05;
  let windowGlassColor = 0xbae6fd;
  let windowGlassEmissive = 0x38bdf8;
  let windowGlassEmissiveIntensity = 0.35;
  let windowGlassOpacity = 0.52;

  if (isNight) {
    dirLightColor = 0x7dd3fc;
    dirLightIntensity = wInfo.condition === 'rain' ? 0.18 : 0.24;
    hemiSkyColor = 0x334155;
    hemiGroundColor = 0x0b1220;
    hemiIntensity = 0.40;
    windowGlassColor = 0x1e3a8a;
    windowGlassEmissive = 0x172554;
    windowGlassEmissiveIntensity = 0.24;
    windowGlassOpacity = 0.68;
  } else if (phase === 'morning') {
    dirLightColor = lerpHex(0xffe4b5, 0xcbd5e1, overcastBlend);
    dirLightIntensity = 0.16 + directSunFactor * 1.12;
    hemiSkyColor = lerpHex(0xdbeafe, 0x94a3b8, overcastBlend);
    hemiGroundColor = 0x1e293b;
    hemiIntensity = 0.92 - overcastBlend * 0.36;
    windowGlassColor = lerpHex(0xe0f2fe, 0x94a3b8, overcastBlend);
    windowGlassEmissive = lerpHex(0xfde68a, 0x64748b, overcastBlend);
    windowGlassEmissiveIntensity = 0.42 - overcastBlend * 0.18;
    windowGlassOpacity = 0.48 + overcastBlend * 0.14;
  } else if (phase === 'afternoon') {
    dirLightColor = lerpHex(0xfffbeb, 0xcbd5e1, overcastBlend);
    dirLightIntensity = 0.18 + directSunFactor * 1.22;
    hemiSkyColor = lerpHex(0xe0f2fe, 0x94a3b8, overcastBlend);
    hemiGroundColor = 0x263142;
    hemiIntensity = 0.98 - overcastBlend * 0.42;
    windowGlassColor = lerpHex(0xf0f9ff, 0x94a3b8, overcastBlend);
    windowGlassEmissive = lerpHex(0x7dd3fc, 0x64748b, overcastBlend);
    windowGlassEmissiveIntensity = 0.48 - overcastBlend * 0.20;
    windowGlassOpacity = 0.44 + overcastBlend * 0.16;
  } else {
    // evening
    dirLightColor = lerpHex(0xfb923c, 0x64748b, overcastBlend);
    dirLightIntensity = 0.18 + directSunFactor * 0.56;
    hemiSkyColor = lerpHex(0xa78bfa, 0x475569, overcastBlend);
    hemiGroundColor = 0x171923;
    hemiIntensity = 0.52 - overcastBlend * 0.16;
    windowGlassColor = lerpHex(0xfed7aa, 0x64748b, overcastBlend);
    windowGlassEmissive = lerpHex(0xf59e0b, 0x475569, overcastBlend);
    windowGlassEmissiveIntensity = 0.45 - overcastBlend * 0.20;
    windowGlassOpacity = 0.56 + overcastBlend * 0.12;
  }

  return {
    phase,
    phaseLabel: PHASE_LABELS[phase] || 'Sera',
    isNight,
    isAuto,
    sunriseStr,
    sunsetStr,
    solarProgress: +solarProgress.toFixed(3),
    sunAzimuthDeg: +sunAzimuthDeg.toFixed(1),
    sunElevationDeg: +sunElevationDeg.toFixed(1),
    sunDir3D,
    weatherCondition: wInfo.condition,
    weatherLabel: wInfo.label,
    weatherMode: wInfo.mode,
    cloudCover: Math.round(wInfo.cloudCover),
    directSunFactor,
    dirLightPos: [
      Math.round(sunDir3D.x * 820),
      Math.round(Math.max(120, sunDir3D.y * 820)),
      Math.round(sunDir3D.z * 820)
    ],
    dirLightColor,
    dirLightIntensity: +dirLightIntensity.toFixed(2),
    hemiSkyColor,
    hemiGroundColor,
    hemiIntensity: +hemiIntensity.toFixed(2),
    viewportBg: computeViewportBg(phase, isNight, wInfo.condition),
    windowGlassColor,
    windowGlassEmissive,
    windowGlassEmissiveIntensity: +windowGlassEmissiveIntensity.toFixed(2),
    windowGlassOpacity: +windowGlassOpacity.toFixed(2)
  };
}

export function getRoomDaylightFactor(roomId, atmosphere) {
  if (!atmosphere) return 1.0;
  const { isNight, directSunFactor = 0, weatherCondition = 'clear' } = atmosphere;
  const isOvercast = weatherCondition === 'cloudy' || weatherCondition === 'rain';

  if (BALCONY_ROOMS.has(roomId)) {
    if (isNight) return 0.54;
    return isOvercast ? 0.68 : 0.90 + directSunFactor * 0.16;
  }
  if (SOUTH_ROOMS.has(roomId)) {
    if (isNight) return 0.66;
    const base = isOvercast ? 0.78 : 0.94;
    const southBonus = Math.max(0, atmosphere.sunDir3D?.z || 0) * directSunFactor * 0.22;
    return +clamp(base + southBonus, 0.50, 1.14).toFixed(3);
  }
  if (NORTH_ROOMS.has(roomId)) {
    if (isNight) return 0.64;
    const base = isOvercast ? 0.74 : 0.88;
    return +clamp(base + directSunFactor * 0.08, 0.48, 0.96).toFixed(3);
  }
  if (INTERIOR_BLIND_ROOMS.has(roomId)) {
    if (isNight) return 0.58;
    return isOvercast ? 0.64 : 0.66 + directSunFactor * 0.06;
  }
  if (isNight) return 0.62;
  return isOvercast ? 0.72 : 0.86 + directSunFactor * 0.12;
}

function getShaftTexture() {
  if (_shaftTextureCache) return _shaftTextureCache;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  grad.addColorStop(0.0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.52)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.16)');
  grad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  // Leggera sfumatura laterale per ammorbidire i bordi della lama di luce
  ctx.globalCompositeOperation = 'destination-in';
  const sideGrad = ctx.createLinearGradient(0, 0, 128, 0);
  sideGrad.addColorStop(0.0, 'rgba(255,255,255,0.15)');
  sideGrad.addColorStop(0.14, 'rgba(255,255,255,1.0)');
  sideGrad.addColorStop(0.86, 'rgba(255,255,255,1.0)');
  sideGrad.addColorStop(1.0, 'rgba(255,255,255,0.15)');
  ctx.fillStyle = sideGrad;
  ctx.fillRect(0, 0, 128, 128);

  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.needsUpdate = true;
  _shaftTextureCache = tex;
  return tex;
}

function createQuadGeometry(p0, p1, p2, p3) {
  const geom = new THREE.BufferGeometry();
  const positions = new Float32Array([
    p0.x, 0, p0.z,
    p1.x, 0, p1.z,
    p2.x, 0, p2.z,
    p0.x, 0, p0.z,
    p2.x, 0, p2.z,
    p3.x, 0, p3.z
  ]);
  const uvs = new Float32Array([
    0, 0,
    1, 0,
    1, 1,
    0, 0,
    1, 1,
    0, 1
  ]);
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.computeVertexNormals();
  return geom;
}

export function buildSunShaftsGroup(atmosphere) {
  const group = new THREE.Group();
  group.name = 'SunShaftsGroup';
  if (!atmosphere || atmosphere.isNight) {
    return group;
  }

  const sunDir = atmosphere.sunDir3D || { x: 0, y: 0.5, z: 1 };
  const directSunFactor = Number(atmosphere.directSunFactor) || 0;
  const elevRad = clamp(atmosphere.sunElevationDeg || 30, 8, 72) * DEG2RAD;
  const shaftTex = getShaftTexture();
  const isOvercast = atmosphere.weatherCondition === 'cloudy' || atmosphere.weatherCondition === 'rain';

  for (const w of WINDOW_SHAFT_DEFS) {
    const pStart = svgToWorld3D(w.x1, w.y);
    const pEnd = svgToWorld3D(w.x2, w.y);
    const alignment = sunDir.x * w.outX + sunDir.z * w.outZ;

    if (alignment > 0.08 && directSunFactor > 0.15) {
      const rawDepth = 95 / Math.max(0.25, Math.tan(elevRad));
      const depth = clamp(rawDepth, 36, w.maxDepth);
      const inX = -sunDir.x;
      const inZ = -sunDir.z;
      const normIn = Math.hypot(inX, inZ) || 1;
      const dx = (inX / normIn) * depth;
      const dz = (inZ / normIn) * depth;
      const spread = 10;
      const minWorldX = svgToWorld3D(w.minX, w.y).x;
      const maxWorldX = svgToWorld3D(w.maxX, w.y).x;

      const p2 = { x: clamp(pEnd.x + dx + spread, minWorldX, maxWorldX), z: pEnd.z + dz };
      const p3 = { x: clamp(pStart.x + dx - spread, minWorldX, maxWorldX), z: pStart.z + dz };
      const geom = createQuadGeometry(pStart, pEnd, p2, p3);
      const opacity = Math.min(0.42, 0.36 * alignment * directSunFactor);
      const mat = new THREE.MeshBasicMaterial({
        color: atmosphere.dirLightColor || 0xfef3c7,
        map: shaftTex || null,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.y = 1.4;
      mesh.userData = { sunShaftId: w.id, mode: 'direct' };
      group.add(mesh);
    } else {
      const depth = 38;
      const inX = -w.outX;
      const inZ = -w.outZ;
      const dx = inX * depth;
      const dz = inZ * depth;
      const geom = createQuadGeometry(
        pStart,
        pEnd,
        { x: pEnd.x + dx, z: pEnd.z + dz },
        { x: pStart.x + dx, z: pStart.z + dz }
      );
      const opacity = isOvercast ? 0.04 : (0.08 + directSunFactor * 0.06);
      const mat = new THREE.MeshBasicMaterial({
        color: isOvercast ? 0x94a3b8 : 0xbae6fd,
        map: shaftTex || null,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.y = 1.4;
      mesh.userData = { sunShaftId: w.id, mode: 'diffuse' };
      group.add(mesh);
    }
  }

  return group;
}
