import * as THREE from 'three';
import { svgToWorld3D } from '../constants/spatialGeometry';

const _texCache = new Map();

function makeCanvas(w, h) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function finalizeTexture(canvas, key, repeatX = 1, repeatY = 1, wrap = true) {
  if (!canvas) return null;
  const tex = new THREE.CanvasTexture(canvas);
  if (wrap) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
  }
  tex.colorSpace = THREE.SRGBColorSpace;
  _texCache.set(key, tex);
  return tex;
}

function getHaloTexture() {
  const key = '__living_halo__';
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(128, 128);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.42)');
  grad.addColorStop(0.7, 'rgba(255,255,255,0.12)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  _texCache.set(key, tex);
  return tex;
}

function getTvBiasWashTexture() {
  const key = '__living_tv_bias_wash__';
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(256, 256);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 128);
  grad.addColorStop(0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.38, 'rgba(255,255,255,0.72)');
  grad.addColorStop(0.66, 'rgba(255,255,255,0.28)');
  grad.addColorStop(0.86, 'rgba(255,255,255,0.08)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  _texCache.set(key, tex);
  return tex;
}

function getWalnutTexture() {
  const key = '__living_walnut_v2__';
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(128, 256);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#6b4226';
  ctx.fillRect(0, 0, 128, 256);
  for (let x = 0; x < 128; x += 4) {
    ctx.fillStyle = x % 8 === 0 ? 'rgba(125, 80, 48, 0.36)' : 'rgba(82, 48, 24, 0.34)';
    ctx.fillRect(x, 0, 3, 256);
  }
  ctx.strokeStyle = 'rgba(148, 98, 58, 0.24)';
  ctx.lineWidth = 1.2;
  for (let i = 10; i < 128; i += 18) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.bezierCurveTo(i + 5, 85, i - 5, 175, i + 2, 256);
    ctx.stroke();
  }
  return finalizeTexture(canvas, key, 1, 1, true);
}

function getAntiqueTableTopTexture() {
  const key = '__living_antique_table_top__';
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(256, 128);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#683f22';
  ctx.fillRect(0, 0, 256, 128);
  for (let y = 0; y < 128; y += 3) {
    ctx.fillStyle = y % 6 === 0 ? 'rgba(130, 82, 46, 0.30)' : 'rgba(65, 36, 18, 0.28)';
    ctx.fillRect(0, y, 256, 2);
  }
  ctx.strokeStyle = 'rgba(148, 96, 54, 0.20)';
  ctx.lineWidth = 1.1;
  for (let i = 8; i < 128; i += 14) {
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.bezierCurveTo(85, i + 4, 170, i - 4, 256, i + 1);
    ctx.stroke();
  }
  // Bordura perimetrale intarsiata scura
  ctx.strokeStyle = '#3d2211';
  ctx.lineWidth = 6;
  ctx.strokeRect(5, 5, 246, 118);
  ctx.strokeStyle = 'rgba(176, 137, 76, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(11, 11, 234, 106);
  return finalizeTexture(canvas, key, 1, 1, false);
}

function getFlockedPineTexture() {
  const key = '__living_flocked_pine__';
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(256, 256);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  // Base verde bosco fitto
  ctx.fillStyle = '#0b3d2c';
  ctx.fillRect(0, 0, 256, 256);
  // Trama densa di aghi di abete
  for (let i = 0; i < 650; i++) {
    const x = (i * 53) % 256;
    const y = (i * 97) % 256;
    const ang = ((i * 37) % 314) / 100;
    const len = 10 + (i % 9);
    ctx.strokeStyle = i % 3 === 0 ? '#14532d' : i % 3 === 1 ? '#0f4733' : '#1b5e43';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }
  // Generosa nevicatura a fiocchi morbidi sulle punte (~55% copertura sfumata)
  for (let i = 0; i < 240; i++) {
    const cx = (i * 71 + 19) % 256;
    const cy = (i * 43 + 11) % 256;
    const r = 8 + (i % 16);
    const grad = ctx.createRadialGradient(cx, cy, 1, cx, cy, r);
    grad.addColorStop(0, i % 2 === 0 ? 'rgba(255,255,255,0.92)' : 'rgba(238,244,248,0.88)');
    grad.addColorStop(0.6, 'rgba(238,244,248,0.48)');
    grad.addColorStop(1, 'rgba(238,244,248,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  return finalizeTexture(canvas, key, 2, 2, true);
}

function getVelvetTexture() {
  const key = '__living_velvet_v2__';
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(128, 128);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#243e73';
  ctx.fillRect(0, 0, 128, 128);
  // Sfumature morbide del pelo di velluto blu navy reale
  for (let i = 0; i < 24; i++) {
    const cx = (i * 47) % 128;
    const cy = (i * 71) % 128;
    const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 28);
    grad.addColorStop(0, i % 2 === 0 ? 'rgba(49, 81, 143, 0.34)' : 'rgba(29, 51, 95, 0.32)');
    grad.addColorStop(1, 'rgba(36, 62, 115, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  for (let y = 0; y < 128; y += 2) {
    ctx.fillStyle = y % 4 === 0 ? 'rgba(110, 148, 214, 0.08)' : 'rgba(19, 36, 71, 0.10)';
    ctx.fillRect(0, y, 128, 1);
  }
  return finalizeTexture(canvas, key, 2, 2, true);
}

function getBlackMarbleMosaicTexture() {
  const key = '__living_black_mosaic__';
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(128, 128);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(203, 213, 225, 0.30)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(8, 20);
  ctx.bezierCurveTo(40, 35, 70, 90, 120, 108);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(217, 179, 118, 0.55)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(64, 64, 56, 0, Math.PI * 2);
  ctx.stroke();
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    ctx.fillStyle = i % 2 === 0 ? '#e5e7eb' : '#b45309';
    ctx.fillRect(64 + Math.cos(a) * 55 - 2, 64 + Math.sin(a) * 55 - 2, 4, 4);
  }
  return finalizeTexture(canvas, key, 1, 1, false);
}

function getPersianRugTexture() {
  const key = '__living_persian_rug__';
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(256, 192);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#7f1d1d';
  ctx.fillRect(0, 0, 256, 192);
  ctx.strokeStyle = '#d4af37';
  ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, 236, 172);
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 4;
  ctx.strokeRect(22, 22, 212, 148);
  ctx.strokeStyle = '#fef3c7';
  ctx.lineWidth = 2;
  ctx.strokeRect(32, 32, 192, 128);
  ctx.fillStyle = '#991b1b';
  ctx.fillRect(36, 36, 184, 120);
  ctx.fillStyle = '#d4af37';
  ctx.beginPath();
  ctx.moveTo(128, 52);
  ctx.lineTo(176, 96);
  ctx.lineTo(128, 140);
  ctx.lineTo(80, 96);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#172554';
  ctx.beginPath();
  ctx.moveTo(128, 66);
  ctx.lineTo(158, 96);
  ctx.lineTo(128, 126);
  ctx.lineTo(98, 96);
  ctx.closePath();
  ctx.fill();
  return finalizeTexture(canvas, key, 1, 1, false);
}

function getPaintingTexture(variant = 'landscape') {
  const key = `__living_paint_${variant}__`;
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(128, 96);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  if (variant === 'floral') {
    ctx.fillStyle = '#f5f0e6';
    ctx.fillRect(0, 0, 128, 96);
    ctx.strokeStyle = '#15803d';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(64, 88);
    ctx.quadraticCurveTo(56, 56, 62, 34);
    ctx.moveTo(64, 88);
    ctx.quadraticCurveTo(78, 60, 82, 42);
    ctx.stroke();
    const petals = [['#e11d48', 58, 34], ['#f59e0b', 78, 42], ['#fb7185', 46, 52], ['#facc15', 70, 56]];
    for (const [col, x, y] of petals) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (variant === 'olive') {
    ctx.fillStyle = '#f7f3e8';
    ctx.fillRect(0, 0, 128, 96);
    ctx.strokeStyle = '#5c4033';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(22, 80);
    ctx.quadraticCurveTo(60, 44, 104, 24);
    ctx.stroke();
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#65a30d' : '#4d7c0f';
      ctx.beginPath();
      ctx.ellipse(34 + i * 9, 68 - i * 6, 8, 4, -0.4, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (variant === 'diploma') {
    // Grafica astratta e neutra: nessun nome/cognome o testo personale leggibile
    ctx.fillStyle = '#faf6ee';
    ctx.fillRect(0, 0, 128, 96);
    ctx.strokeStyle = '#b0894c';
    ctx.lineWidth = 3;
    ctx.strokeRect(8, 8, 112, 80);
    ctx.strokeStyle = '#d4af37';
    ctx.lineWidth = 1;
    ctx.strokeRect(13, 13, 102, 70);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(34, 24, 60, 5);
    ctx.fillRect(24, 38, 80, 3);
    ctx.fillRect(28, 46, 72, 3);
    ctx.fillRect(36, 54, 56, 3);
    ctx.fillRect(26, 66, 36, 2);
    ctx.fillStyle = '#991b1b';
    ctx.beginPath();
    ctx.arc(92, 66, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d4af37';
    ctx.beginPath();
    ctx.arc(92, 66, 4.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (variant === 'profile') {
    ctx.fillStyle = '#f5f2ea';
    ctx.fillRect(0, 0, 128, 96);
    ctx.strokeStyle = '#1f2937';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(64, 48, 28, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(42, 40);
    ctx.lineTo(86, 40);
    ctx.moveTo(64, 20);
    ctx.lineTo(64, 76);
    ctx.stroke();
  } else {
    const sky = ctx.createLinearGradient(0, 0, 0, 56);
    sky.addColorStop(0, '#60a5fa');
    sky.addColorStop(1, '#fde68a');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 128, 56);
    ctx.fillStyle = '#3f6212';
    ctx.beginPath();
    ctx.moveTo(0, 62);
    ctx.quadraticCurveTo(36, 36, 72, 54);
    ctx.quadraticCurveTo(104, 38, 128, 52);
    ctx.lineTo(128, 96);
    ctx.lineTo(0, 96);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(0, 74, 128, 22);
  }
  return finalizeTexture(canvas, key, 1, 1, false);
}

function getTiffanyTexture() {
  const key = '__living_tiffany__';
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(128, 64);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const cols = ['#f59e0b', '#10b981', '#dc2626', '#fbbf24', '#0284c7', '#fde68a'];
  for (let x = 0; x < 128; x += 16) {
    for (let y = 0; y < 64; y += 16) {
      ctx.fillStyle = cols[((x / 16) + (y / 16)) % cols.length];
      ctx.fillRect(x, y, 16, 16);
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, 16, 16);
    }
  }
  return finalizeTexture(canvas, key, 1, 1, true);
}

function getTvScreenTexture(isOn) {
  const key = isOn ? '__living_tv_on__' : '__living_tv_off__';
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(256, 144);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  if (isOn) {
    const grad = ctx.createLinearGradient(0, 0, 256, 144);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.45, '#1d4ed8');
    grad.addColorStop(0.8, '#7e22ce');
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 144);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.beginPath();
    ctx.arc(192, 54, 34, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = '#090d14';
    ctx.fillRect(0, 0, 256, 144);
    ctx.strokeStyle = 'rgba(148,163,184,0.18)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(20, 12);
    ctx.lineTo(140, 132);
    ctx.stroke();
  }
  return finalizeTexture(canvas, key, 1, 1, false);
}

function addBox(parent, w, h, d, x, y, z, mat, castShadow = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function addPointLightWithHalo(parent, x, y, z, colorHex, intensity, distance, haloSize = 46, haloOpacity = 0.35) {
  const color = new THREE.Color(colorHex);
  const pl = new THREE.PointLight(color, intensity, distance, 0.5);
  pl.position.set(x, y, z);
  parent.add(pl);
  const haloTex = getHaloTexture();
  if (haloTex) {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: haloTex,
        color,
        transparent: true,
        opacity: haloOpacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      })
    );
    sprite.scale.set(haloSize, haloSize, 1);
    sprite.position.set(x, y, z);
    parent.add(sprite);
  }
  return pl;
}

function findPin(pins, num) {
  return pins.find((p) => Number(p.pin) === num) || null;
}

function addFramedArt(parent, w, h, x, y, z, rotY, variant, goldMat) {
  const frame = new THREE.Group();
  frame.position.set(x, y, z);
  frame.rotation.y = rotY;
  addBox(frame, w + 3, h + 3, 1.4, 0, 0, 0, goldMat, false);
  const artMat = new THREE.MeshStandardMaterial({
    map: getPaintingTexture(variant),
    roughness: 0.72
  });
  addBox(frame, w, h, 0.6, 0, 0, 0.85, artMat, false);
  parent.add(frame);
}

function addBookRow(parent, x, y, z, span, depth, alongZ = false, count = 6, seed = 1) {
  const bookCols = [0x991b1b, 0x1e3a8a, 0x065f46, 0xb45309, 0x581c87, 0xd97706, 0x334155, 0xbe123c];
  const step = span / Math.max(1, count);
  for (let i = 0; i < count; i++) {
    const bh = 10 + ((i * 5 + seed * 3) % 7);
    const bt = Math.max(2.0, step * 0.72);
    const offset = -span / 2 + step * (i + 0.5);
    const mat = new THREE.MeshStandardMaterial({
      color: bookCols[(i + seed) % bookCols.length],
      roughness: 0.78
    });
    if (alongZ) {
      addBox(parent, depth, bh, bt, x, y + bh / 2, z + offset, mat, false);
    } else {
      addBox(parent, bt, bh, depth, x + offset, y + bh / 2, z, mat, false);
    }
  }
}

function buildFloorLamp(parent, x, z, poleMat, shadeMat, bulbColor, isOn, bri = 0.8, lightDist = 270, height = 92) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(8, 9, 2.2, 16), poleMat);
  base.position.y = 1.1;
  g.add(base);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, height, 10), poleMat);
  pole.position.y = height / 2;
  g.add(pole);
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 4.2, 9, 16, 1, true), shadeMat);
  cup.position.y = height;
  g.add(cup);
  const bulbMat = new THREE.MeshStandardMaterial({
    color: isOn ? bulbColor : 0xe2e8f0,
    emissive: isOn ? bulbColor : 0x000000,
    emissiveIntensity: isOn ? (1.2 + bri * 0.9) : 0,
    roughness: 0.25
  });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(3.5, 12, 10), bulbMat);
  bulb.position.y = height + 2;
  g.add(bulb);
  if (isOn) {
    addPointLightWithHalo(parent, x, height + 8, z, bulbColor, 8.5 + bri * 12.5, lightDist, 42 + bri * 22, 0.26 + bri * 0.22);
  }
  parent.add(g);
  return g;
}

export function buildLivingEntrance3DScene(pins = [], opts = {}) {
  const group = new THREE.Group();
  group.name = 'LivingEntrance3DScene';

  const wallMode = opts.wallMode || 'smart';
  const atm = opts.atmosphere || null;
  const christmasDecor = Boolean(opts.christmasDecor);

  const pin16 = findPin(pins, 16);
  const pin17 = findPin(pins, 17);
  const pin18 = findPin(pins, 18);
  const pin20 = findPin(pins, 20);
  const pin21 = findPin(pins, 21);
  const pin23 = findPin(pins, 23);
  const pin25 = findPin(pins, 25);
  const pin26 = findPin(pins, 26);
  const pin27 = findPin(pins, 27);
  const pin43 = findPin(pins, 43);
  const pin45 = findPin(pins, 45);
  const pin51 = findPin(pins, 51);
  const pin52 = findPin(pins, 52);
  const pin60 = findPin(pins, 60);

  // Materiali principali
  const tealWallMat = new THREE.MeshStandardMaterial({ color: 0x0a4c56, roughness: 0.86 });
  const warmWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf3f1eb, roughness: 0.88 });
  const walnutTex = getWalnutTexture();
  const walnutMat = new THREE.MeshStandardMaterial({ map: walnutTex, color: 0xffffff, roughness: 0.56 });
  const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x2a1a12, roughness: 0.62 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.42 });
  const pvcMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35 });
  const blackMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.45, metalness: 0.25 });
  const silverMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.28, metalness: 0.72 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xd4af37, roughness: 0.32, metalness: 0.78 });
  const bronzeMat = new THREE.MeshStandardMaterial({ color: 0x453226, roughness: 0.48, metalness: 0.45 });
  const ivyMat = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.86 });
  const navyVelvetMat = new THREE.MeshStandardMaterial({
    map: getVelvetTexture(),
    color: 0xffffff,
    roughness: 0.80,
    metalness: 0.04,
    emissive: 0x0b1730,
    emissiveIntensity: 0.16
  });
  const navySeamMat = new THREE.MeshStandardMaterial({
    color: 0x132447,
    roughness: 0.90
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: atm?.windowGlassColor ?? 0xbae6fd,
    emissive: atm?.windowGlassEmissive ?? 0x0284c7,
    emissiveIntensity: atm?.windowGlassEmissiveIntensity ?? 0.28,
    transparent: true,
    opacity: atm?.windowGlassOpacity ?? 0.52,
    roughness: 0.1
  });
  const frostedGlassMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    transparent: true,
    opacity: 0.55,
    roughness: 0.6
  });
  const clearGlassMat = new THREE.MeshStandardMaterial({
    color: 0xe0f2fe,
    transparent: true,
    opacity: 0.28,
    roughness: 0.08,
    metalness: 0.1
  });
  const tealDrapeMat = new THREE.MeshStandardMaterial({ color: 0x0f5c6e, roughness: 0.9, side: THREE.DoubleSide });
  const sheerCurtainMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    transparent: true,
    opacity: 0.45,
    roughness: 0.9,
    side: THREE.DoubleSide
  });

  // =========================================================================
  // 1. RIVESTIMENTI MURALI CON SMART CUTAWAY PER SINGOLO PANNELLO
  // =========================================================================
  const wallPanels = [];
  const FULL_LOW_H = 74;
  const CUT_LOW_H = 36;
  const UPPER_H = 64;

  function registerCutawayPanel(midX, midZ, upperGroup, lowerCladding, fullLowH = FULL_LOW_H, cutLowH = CUT_LOW_H) {
    const meta = { midX, midZ, upperGroup, lowerCladding, fullLowH, cutLowH };
    wallPanels.push(meta);
    return meta;
  }

  function addWallPanel(svgX1, svgY1, svgX2, svgY2, sideOffsetX, sideOffsetZ, mat, hasTealTrim = false, attachUpperFn = null) {
    const p1 = svgToWorld3D(svgX1, svgY1);
    const p2 = svgToWorld3D(svgX2, svgY2);
    const dx = p2.x - p1.x;
    const dz = p2.z - p1.z;
    const len = Math.hypot(dx, dz);
    if (len < 1) return null;

    const midX = (p1.x + p2.x) / 2 + sideOffsetX;
    const midZ = (p1.z + p2.z) / 2 + sideOffsetZ;
    let rotY = -Math.atan2(dz, dx);
    // Garantisce che la normale locale +Z punti sempre verso l'interno della stanza
    if (Math.sin(rotY) * sideOffsetX + Math.cos(rotY) * sideOffsetZ < 0) {
      rotY += Math.PI;
    }

    const panelRoot = new THREE.Group();
    panelRoot.position.set(midX, 0, midZ);
    panelRoot.rotation.y = rotY;

    const lowGeom = new THREE.BoxGeometry(len, FULL_LOW_H, 1.4);
    lowGeom.translate(0, FULL_LOW_H / 2, 0);
    const lowerCladding = new THREE.Mesh(lowGeom, mat);
    lowerCladding.receiveShadow = true;
    panelRoot.add(lowerCladding);

    // Battiscopa continuo noce scuro
    addBox(panelRoot, len, 6, 2.0, 0, 3, 0.4, darkWoodMat, false);

    const upperGroup = new THREE.Group();
    addBox(upperGroup, len, UPPER_H, 1.4, 0, FULL_LOW_H + UPPER_H / 2, 0, mat, false);
    if (hasTealTrim) {
      addBox(upperGroup, len, 3.5, 2.0, 0, FULL_LOW_H + UPPER_H - 1.75, 0.4, whiteMat, false);
    }
    if (typeof attachUpperFn === 'function') {
      attachUpperFn(upperGroup, len);
    }
    panelRoot.add(upperGroup);
    group.add(panelRoot);

    return registerCutawayPanel(midX, midZ, upperGroup, lowerCladding, FULL_LOW_H, CUT_LOW_H);
  }

  // Ingresso — Verde Ottanio (#0a4c56)
  addWallPanel(390, 665, 390, 680, 4.4, 0, tealWallMat, true);
  addWallPanel(390, 738, 390, 768, 4.4, 0, tealWallMat, true, (ug) => {
    // Quadretto ulivo dorato + medaglione ceramico circolare verde a sinistra della porta blindata
    addFramedArt(ug, 12, 16, 0, 94, 1.4, 0, 'olive', goldMat);
    const medMat = new THREE.MeshStandardMaterial({ color: 0x059669, roughness: 0.3 });
    const medallion = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 5.5, 1.2, 18), medMat);
    medallion.rotation.x = Math.PI / 2;
    medallion.position.set(0, 78, 1.3);
    ug.add(medallion);
  });
  addWallPanel(452, 665, 538, 665, 0, 4.2, tealWallMat, true, (ug) => {
    addFramedArt(ug, 24, 18, -14, 96, 1.4, 0, 'landscape', goldMat);
  });
  addWallPanel(538, 665, 538, 766, -4.2, 0, tealWallMat, true, (ug) => {
    // Specchiera barocca dorata sulla parete Est Ingresso
    const sp = new THREE.Group();
    sp.position.set(0, 92, 1.4);
    addBox(sp, 36, 36, 1.5, 0, 0, 0, goldMat, false);
    addBox(sp, 28, 28, 0.6, 0, 0, 0.9, silverMat, false);
    addBox(sp, 18, 6, 1.8, 0, 20, 0.2, goldMat, false);
    if (christmasDecor) {
      const wreathMat = new THREE.MeshStandardMaterial({ color: 0x064e3b, roughness: 0.85 });
      const wreath = new THREE.Mesh(new THREE.TorusGeometry(6.5, 1.8, 8, 16), wreathMat);
      wreath.position.set(0, 2, 1.8);
      sp.add(wreath);
      const berryMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.3 });
      for (let b = 0; b < 6; b++) {
        const a = (b / 6) * Math.PI * 2;
        const berry = new THREE.Mesh(new THREE.SphereGeometry(0.9, 6, 6), berryMat);
        berry.position.set(Math.cos(a) * 6.5, 2 + Math.sin(a) * 6.5, 2.9);
        sp.add(berry);
      }
    }
    ug.add(sp);
  });

  // Salone Est TV — Verde Ottanio (#0a4c56)
  const tvWallPanel = addWallPanel(538, 834, 538, 1010, -4.2, 0, tealWallMat, true);

  // Salone Nord, Ovest, Sud, Sud-Est & Rientranza — Bianco Caldo (#f3f1eb)
  addWallPanel(235, 768, 390, 768, 0, 4.2, warmWhiteMat, false);
  addWallPanel(235, 768, 235, 1222, 4.2, 0, warmWhiteMat, false, (ug) => {
    // Con rotY = +Math.PI/2, +X locale punta a Nord e -X locale punta a Sud
    // 3 quadri floreali sopra il divano (zona Nord Ovest)
    addFramedArt(ug, 22, 18, 78, 104, 1.4, 0, 'floral', goldMat);
    addFramedArt(ug, 22, 18, 78, 78, 1.4, 0, 'floral', goldMat);
    addFramedArt(ug, 22, 20, 124, 94, 1.4, 0, 'floral', goldMat);
    // 3 quadri paesaggistici a scalare sopra la credenza antica (zona Sud Ovest)
    addFramedArt(ug, 26, 20, -62, 88, 1.4, 0, 'landscape', goldMat);
    addFramedArt(ug, 28, 22, -108, 95, 1.4, 0, 'landscape', goldMat);
    addFramedArt(ug, 24, 18, -150, 102, 1.4, 0, 'landscape', goldMat);
  });
  addWallPanel(235, 1222, 335, 1222, 0, -4.2, warmWhiteMat, false, (ug) => {
    // Rivolti verso Nord (interno Salone) grazie alla normale corretta +Z
    addFramedArt(ug, 22, 16, -16, 98, 1.4, 0, 'landscape', goldMat);
    addFramedArt(ug, 22, 16, 16, 98, 1.4, 0, 'landscape', goldMat);
  });
  // Finestra doppia Sud Salone (y=1222, x=335..485) con rivestimento bianco e Smart Cutaway
  {
    const w1 = svgToWorld3D(335, 1222);
    const w2 = svgToWorld3D(485, 1222);
    const wLen = Math.hypot(w2.x - w1.x, w2.z - w1.z);
    const wMidX = (w1.x + w2.x) / 2;
    const wMidZ = (w1.z + w2.z) / 2 - 4.2;

    const winRoot = new THREE.Group();
    winRoot.position.set(wMidX, 0, wMidZ);
    winRoot.rotation.y = Math.PI; // Normale +Z verso Nord (interno Salone)

    const winLowH = 52;
    const winLowGeom = new THREE.BoxGeometry(wLen, winLowH, 1.4);
    winLowGeom.translate(0, winLowH / 2, 0);
    const winLower = new THREE.Mesh(winLowGeom, warmWhiteMat);
    winLower.receiveShadow = true;
    winRoot.add(winLower);
    addBox(winRoot, wLen, 6, 2.0, 0, 3, 0.4, darkWoodMat, false);

    const winUpper = new THREE.Group();
    // Architrave superiore bianco caldo
    addBox(winUpper, wLen, 26, 1.4, 0, 125, 0, warmWhiteMat, false);
    // Vetro reattivo davanti al muro strutturale (z_local > 0)
    addBox(winUpper, wLen - 2, 58, 2.4, 0, 82, 1.4, glassMat, false);
    addBox(winUpper, wLen, 4, 4.5, 0, 53, 1.6, pvcMat, false);
    addBox(winUpper, wLen, 4, 4.5, 0, 111, 1.6, pvcMat, false);
    addBox(winUpper, 4, 60, 4.5, 0, 82, 1.6, pvcMat, false);
    addBox(winUpper, 3, 60, 4.5, -wLen / 2 + 1.5, 82, 1.6, pvcMat, false);
    addBox(winUpper, 3, 60, 4.5, wLen / 2 - 1.5, 82, 1.6, pvcMat, false);
    // Tende velate bianche e tendaggi laterali ottanio
    addBox(winUpper, wLen - 24, 114, 1.4, 0, 57, 4.4, sheerCurtainMat, false);
    addBox(winUpper, 20, 116, 4.2, -wLen / 2 + 2, 58, 5.2, tealDrapeMat, false);
    addBox(winUpper, 20, 116, 4.2, wLen / 2 - 2, 58, 5.2, tealDrapeMat, false);
    winRoot.add(winUpper);
    group.add(winRoot);

    registerCutawayPanel(wMidX, wMidZ, winUpper, winLower, winLowH, 36);
  }
  addWallPanel(485, 1222, 538, 1222, 0, -4.2, warmWhiteMat, false);
  addWallPanel(538, 1112, 538, 1222, -4.2, 0, warmWhiteMat, false, (ug) => {
    // Condizionatore Haier (#45) a parete sopra la vetrina bianca
    const acOn = Boolean(pin45?.isOn);
    const acMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: acOn ? 0x0ea5e9 : 0x000000,
      emissiveIntensity: acOn ? 0.25 : 0,
      roughness: 0.28
    });
    addBox(ug, 48, 14, 10, 0, 121, 5.2, acMat, false);
    addBox(ug, 44, 2, 1.2, 0, 116, 10, blackMat, false);
  });
  // Rientranza Sud-Est
  addWallPanel(538, 1010, 640, 1010, 0, 4.2, warmWhiteMat, false, (ug) => {
    // 4 cornici diplomi astratti (zero nomi reali)
    addFramedArt(ug, 16, 12, -32, 92, 1.4, 0, 'diploma', darkWoodMat);
    addFramedArt(ug, 16, 12, -10, 92, 1.4, 0, 'diploma', darkWoodMat);
    addFramedArt(ug, 16, 12, 12, 92, 1.4, 0, 'diploma', darkWoodMat);
    addFramedArt(ug, 16, 12, 34, 92, 1.4, 0, 'diploma', darkWoodMat);
  });
  addWallPanel(640, 1010, 640, 1112, -4.2, 0, warmWhiteMat, false, (ug) => {
    // Poster profilo frenologico/neutro sopra la stampante
    addFramedArt(ug, 18, 22, 20, 96, 1.4, 0, 'profile', blackMat);
  });
  addWallPanel(538, 1112, 558, 1112, 0, -4.2, warmWhiteMat, false);
  addWallPanel(624, 1112, 640, 1112, 0, -4.2, warmWhiteMat, false);

  // =========================================================================
  // 2. SERRAMENTI & PORTA-FINESTRA RIENTRANZA (con Smart Cutaway)
  // =========================================================================
  // Nota: la porta Cucina (x=538, y=766..834) è già renderizzata da kitchen3dBuilder.js

  // Porta blindata Ovest (x=390, y=680..738) + Sensore Shelly #60
  {
    const entDoorPos = svgToWorld3D(390, 680);
    const doorPivot = new THREE.Group();
    doorPivot.position.set(entDoorPos.x + 2, 0, entDoorPos.z);
    doorPivot.rotation.y = pin60?.isOpen ? -0.35 : 0;

    const lowerGeom = new THREE.BoxGeometry(4.5, 44, 58);
    lowerGeom.translate(0, 22, 29);
    const doorLower = new THREE.Mesh(lowerGeom, walnutMat);
    doorLower.castShadow = true;
    doorLower.receiveShadow = true;
    doorPivot.add(doorLower);

    const doorUpper = new THREE.Group();
    addBox(doorUpper, 4.5, 64, 58, 0, 76, 29, walnutMat);
    addBox(doorUpper, 6.2, 66, 3, 0, 77, 1.5, bronzeMat, false);
    addBox(doorUpper, 6.2, 66, 3, 0, 77, 56.5, bronzeMat, false);
    addBox(doorUpper, 6.2, 3, 58, 0, 108.5, 29, bronzeMat, false);
    addBox(doorUpper, 7, 2.2, 9, 2.5, 48, 50, silverMat, false);
    // Sensore Shelly BLU Door/Window (#60)
    addBox(doorUpper, 3.2, 7.5, 2.8, 3.2, 98, 50, whiteMat, false);
    doorPivot.add(doorUpper);

    addBox(doorPivot, 6.2, 44, 3, 0, 22, 1.5, bronzeMat, false);
    addBox(doorPivot, 6.2, 44, 3, 0, 22, 56.5, bronzeMat, false);
    group.add(doorPivot);

    registerCutawayPanel(entDoorPos.x + 2, entDoorPos.z + 29, doorUpper, doorLower, 44, 36);
  }

  // Portale Corridoio (y=665, x=392..452) con sopraluce satinato
  {
    const corrPortal = svgToWorld3D(422, 665);
    const pGroup = new THREE.Group();
    pGroup.position.set(corrPortal.x, 0, corrPortal.z);

    const lowGeom = new THREE.BoxGeometry(4, 44, 6);
    lowGeom.translate(-29, 22, 0);
    const pLower = new THREE.Mesh(lowGeom, darkWoodMat);
    pGroup.add(pLower);
    addBox(pGroup, 4, 44, 6, 29, 22, 0, darkWoodMat, false);

    const pUpper = new THREE.Group();
    addBox(pUpper, 60, 26, 5, 0, 121, 0, frostedGlassMat, false);
    addBox(pUpper, 4, 90, 6, -29, 89, 0, darkWoodMat, false);
    addBox(pUpper, 4, 90, 6, 29, 89, 0, darkWoodMat, false);
    addBox(pUpper, 62, 4, 6, 0, 108, 0, darkWoodMat, false);
    pGroup.add(pUpper);
    group.add(pGroup);

    registerCutawayPanel(corrPortal.x, corrPortal.z, pUpper, pLower, 44, 36);
  }

  // Nuova Porta-Finestra Sud Rientranza (y=1112, x=558..624) con Smart Cutaway
  {
    const rDoor = svgToWorld3D(591, 1112);
    const rdGroup = new THREE.Group();
    rdGroup.position.set(rDoor.x, 0, rDoor.z);

    const rdLowGeom = new THREE.BoxGeometry(66, 40, 4);
    rdLowGeom.translate(0, 20, 0);
    const rdLower = new THREE.Mesh(rdLowGeom, glassMat);
    rdGroup.add(rdLower);

    const rdUpper = new THREE.Group();
    addBox(rdUpper, 66, 68, 4, 0, 74, 0, glassMat, false);
    addBox(rdUpper, 68, 4, 7, 0, 108, 0, pvcMat, false);
    addBox(rdUpper, 4, 68, 7, -32, 74, 0, pvcMat, false);
    addBox(rdUpper, 4, 68, 7, 32, 74, 0, pvcMat, false);
    addBox(rdUpper, 3, 68, 7, 0, 74, 0, pvcMat, false);
    addBox(rdUpper, 68, 22, 10, 0, 119, 0, pvcMat, false); // Cassonetto tapparella
    addBox(rdUpper, 2, 7, 3, 3, 50, -3, whiteMat, false); // Maniglia
    addBox(rdUpper, 60, 112, 1.4, 0, 56, -5, sheerCurtainMat, false);
    rdGroup.add(rdUpper);
    group.add(rdGroup);

    registerCutawayPanel(rDoor.x, rDoor.z, rdUpper, rdLower, 40, 34);
  }

  // =========================================================================
  // 3. INGRESSO — ARREDI & DISPOSITIVI BASE NEUTRO
  // =========================================================================
  // Ovest: portaombrelli ceramica verde smeraldo (a Nord della porta blindata)
  const entWestN = svgToWorld3D(402, 676);
  const umbStand = new THREE.Mesh(
    new THREE.CylinderGeometry(6, 5, 28, 14),
    new THREE.MeshStandardMaterial({ color: 0x059669, roughness: 0.25 })
  );
  umbStand.position.set(entWestN.x, 14, entWestN.z);
  group.add(umbStand);

  // Nord: tavolino ovale nero 2 ripiani + Nest (#16) + Iliadbox + Hue Bridge
  const consoleN = svgToWorld3D(470, 682);
  addBox(group, 34, 2, 18, consoleN.x, 16, consoleN.z, blackMat);
  addBox(group, 36, 2, 20, consoleN.x, 38, consoleN.z, blackMat);
  for (const lx of [-13, 13]) {
    for (const lz of [-6, 6]) {
      addBox(group, 1.8, 38, 1.8, consoleN.x + lx, 19, consoleN.z + lz, blackMat);
    }
  }
  // Nest Salone (#16) charcoal
  const nestMat = new THREE.MeshStandardMaterial({
    color: 0x1f2937,
    emissive: pin16?.isOn ? 0x38bdf8 : 0x000000,
    emissiveIntensity: pin16?.isOn ? 0.5 : 0
  });
  const nestMesh = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.8, 2.6, 16), nestMat);
  nestMesh.position.set(consoleN.x - 9, 18.3, consoleN.z);
  group.add(nestMesh);
  // Iliadbox rotonda bianca con fessura nera superiore e LED
  const iliad = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 6.2, 3.0, 18), whiteMat);
  iliad.position.set(consoleN.x + 2, 18.5, consoleN.z - 1);
  group.add(iliad);
  addBox(group, 7.5, 0.5, 1.4, consoleN.x + 2, 20.1, consoleN.z - 1, blackMat, false);
  // Philips Hue Bridge con 3 LED azzurri
  addBox(group, 7.5, 2.0, 7.5, consoleN.x + 11, 18.0, consoleN.z + 2, whiteMat);
  addBox(
    group,
    4.2,
    0.8,
    0.8,
    consoleN.x + 11,
    19.1,
    consoleN.z + 4.5,
    new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 1.5 }),
    false
  );
  // Ripiano superiore: diffusore bianco e 2 vasi orientali
  const diffuser = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.0, 4.5, 12), whiteMat);
  diffuser.position.set(consoleN.x, 41.2, consoleN.z);
  group.add(diffuser);
  const vaseYellow = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.2, 11, 12), new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.3 }));
  vaseYellow.position.set(consoleN.x - 9, 44.5, consoleN.z);
  group.add(vaseYellow);
  const vaseTerra = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.8, 9, 12), new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.4 }));
  vaseTerra.position.set(consoleN.x + 9, 43.5, consoleN.z);
  group.add(vaseTerra);

  // Calorifero 5 elementi Ingresso (#40) + Telecamera Salone (#17) appoggiata sopra il calorifero
  const radEnt = svgToWorld3D(504, 675);
  for (let i = 0; i < 5; i++) {
    addBox(group, 3.4, 34, 7, radEnt.x - 8 + i * 4.2, 24, radEnt.z, whiteMat);
  }
  const camPos = svgToWorld3D(495, 677);
  const camGrp = new THREE.Group();
  camGrp.position.set(camPos.x, 45.5, camPos.z);
  const camHeadMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: pin17 && !pin17.privacyMode ? 0x10b981 : 0x000000,
    emissiveIntensity: 0.25
  });
  addBox(camGrp, 6.5, 9, 6.5, 0, 0, 0, camHeadMat, false);
  const lens = new THREE.Mesh(new THREE.SphereGeometry(2.1, 10, 10), blackMat);
  lens.position.set(0, 1.5, 3.2);
  camGrp.add(lens);
  group.add(camGrp);

  // Piantana Ingresso (#18)
  const lamp18Pos = svgToWorld3D(526, 678);
  buildFloorLamp(
    group,
    lamp18Pos.x,
    lamp18Pos.z,
    blackMat,
    frostedGlassMat,
    pin18?.colorHex || '#f59e0b',
    Boolean(pin18?.isOn),
    Math.max(0.2, Math.min(1, (Number(pin18?.brightness) || 80) / 100)),
    270
  );

  // Consolle slim Est nera a 4 gambe metalliche + ripiano basso + piano marmo bianco + Foo Dog turchesi
  const consoleE = svgToWorld3D(525, 724);
  for (const lx of [-7.5, 7.5]) {
    for (const lz of [-27, 27]) {
      addBox(group, 1.6, 40, 1.6, consoleE.x + lx, 20, consoleE.z + lz, blackMat);
    }
  }
  addBox(group, 17, 1.6, 56, consoleE.x, 8, consoleE.z, blackMat);
  addBox(group, 19.5, 2.5, 60, consoleE.x, 40.5, consoleE.z, whiteMat);
  // Vaso orientale e bauletto sul ripiano inferiore
  const lowerVaseE = new THREE.Mesh(
    new THREE.CylinderGeometry(3.2, 4.2, 16, 12),
    new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.35 })
  );
  lowerVaseE.position.set(consoleE.x, 16.8, consoleE.z - 14);
  group.add(lowerVaseE);
  addBox(group, 11, 8, 15, consoleE.x, 12.8, consoleE.z + 12, blackMat, false);
  // Sopra: 2 Foo Dog turchesi + vaso rosa
  const fooMat = new THREE.MeshStandardMaterial({ color: 0x0d9488, roughness: 0.28 });
  addBox(group, 5, 9, 6, consoleE.x, 46.2, consoleE.z - 18, fooMat, false);
  addBox(group, 5, 9, 6, consoleE.x, 46.2, consoleE.z + 18, fooMat, false);
  const pinkVase = new THREE.Mesh(
    new THREE.CylinderGeometry(2.8, 3.6, 11, 12),
    new THREE.MeshStandardMaterial({ color: 0xf472b6, roughness: 0.35 })
  );
  pinkVase.position.set(consoleE.x, 47.2, consoleE.z);
  group.add(pinkVase);

  // =========================================================================
  // 4. SALONE — ARREDI & DISPOSITIVI BASE NEUTRO
  // =========================================================================
  // Libreria Nord 2 campate aperta in noce scuro + 4 ripiani in cristallo + libri
  const libN = svgToWorld3D(332, 785);
  addBox(group, 108, 4, 24, libN.x, 2, libN.z, darkWoodMat);
  addBox(group, 108, 4, 24, libN.x, 120, libN.z, darkWoodMat);
  addBox(group, 108, 122, 2, libN.x, 61, libN.z - 11, darkWoodMat, false); // Fondo
  addBox(group, 3, 122, 24, libN.x - 52.5, 61, libN.z, darkWoodMat);
  addBox(group, 3, 122, 24, libN.x, 61, libN.z, darkWoodMat);
  addBox(group, 3, 122, 24, libN.x + 52.5, 61, libN.z, darkWoodMat);
  for (let s = 0; s < 4; s++) {
    const sy = 24 + s * 24;
    addBox(group, 102, 1.8, 22, libN.x, sy, libN.z + 0.5, clearGlassMat, false);
    addBookRow(group, libN.x - 26, sy + 1, libN.z + 2, 42, 11, false, 6, s + 1);
    addBookRow(group, libN.x + 26, sy + 1, libN.z + 2, 42, 11, false, 6, s + 5);
  }
  const cobaltVase = new THREE.Mesh(
    new THREE.CylinderGeometry(4, 5.5, 16, 12),
    new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.25 })
  );
  cobaltVase.position.set(libN.x + 36, 130, libN.z);
  group.add(cobaltVase);

  // Piantana Divano (#20)
  const lamp20Pos = svgToWorld3D(254, 786);
  buildFloorLamp(
    group,
    lamp20Pos.x,
    lamp20Pos.z,
    blackMat,
    frostedGlassMat,
    pin20?.colorHex || '#fb923c',
    Boolean(pin20?.isOn),
    Math.max(0.2, Math.min(1, (Number(pin20?.brightness) || 80) / 100)),
    280
  );

  // Divano ad L modulare in velluto blu navy (piedini cromati, cuscini bombati, schienali + poggiatesta distinti)
  const sofaW = svgToWorld3D(275, 899);
  const sofaN = svgToWorld3D(308, 839);
  const sofaGroup = new THREE.Group();
  sofaGroup.name = 'NavyVelvetSofaL';

  // Scocca inferiore ala Ovest (3 posti + angolo) e penisola Nord
  addBox(sofaGroup, 64, 8, 164, sofaW.x, 7.5, sofaW.z, navySeamMat);
  addBox(sofaGroup, 130, 8, 60, sofaN.x, 7.5, sofaN.z, navySeamMat);

  // Piedini cromati sottili agli angoli
  const footPositions = [
    [sofaW.x - 29, sofaW.z + 79],
    [sofaW.x + 29, sofaW.z + 79],
    [sofaW.x - 29, sofaW.z - 79],
    [sofaN.x + 62, sofaN.z - 27],
    [sofaN.x + 62, sofaN.z + 27]
  ];
  for (const [fx, fz] of footPositions) {
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.1, 3.5, 10), silverMat);
    foot.position.set(fx, 1.75, fz);
    sofaGroup.add(foot);
  }

  // Bracciolo Sud imbottito arrotondato
  addBox(sofaGroup, 64, 22, 13, sofaW.x, 14.5, sofaW.z + 75.5, navyVelvetMat);
  const armRoll = new THREE.Mesh(new THREE.CylinderGeometry(6.5, 6.5, 64, 14), navyVelvetMat);
  armRoll.rotation.z = Math.PI / 2;
  armRoll.position.set(sofaW.x, 25.5, sofaW.z + 75.5);
  sofaGroup.add(armRoll);

  // Cuscini seduta individuali bombati lungo parete Ovest (3 moduli + angolo)
  const westSeatZs = [sofaW.z + 49, sofaW.z + 9, sofaW.z - 31];
  for (const sz of westSeatZs) {
    addBox(sofaGroup, 49, 10, 38, sofaW.x + 6.5, 16.5, sz, navyVelvetMat);
    addBox(sofaGroup, 45, 2.2, 34, sofaW.x + 6.5, 21.8, sz, navyVelvetMat, false);
    // Cucitura leggera
    addBox(sofaGroup, 44, 0.5, 0.8, sofaW.x + 6.5, 23.0, sz, navySeamMat, false);
  }
  // Modulo angolare + 2 moduli ampi penisola Nord
  addBox(sofaGroup, 50, 10, 44, sofaN.x - 28, 16.5, sofaN.z + 6, navyVelvetMat);
  addBox(sofaGroup, 46, 2.2, 40, sofaN.x - 28, 21.8, sofaN.z + 6, navyVelvetMat, false);
  for (const sx of [sofaN.x + 11, sofaN.x + 48]) {
    addBox(sofaGroup, 35.5, 10, 48, sx, 16.5, sofaN.z + 6, navyVelvetMat);
    addBox(sofaGroup, 32.5, 2.2, 44, sx, 21.8, sofaN.z + 6, navyVelvetMat, false);
    addBox(sofaGroup, 0.8, 0.5, 42, sx, 23.0, sofaN.z + 6, navySeamMat, false);
  }

  // Schienali individuali inclinati + poggiatesta reclinabili distinti (parete Ovest)
  for (const bz of [...westSeatZs, sofaW.z - 64]) {
    const back = new THREE.Mesh(new THREE.BoxGeometry(13, 19, 36.5), navyVelvetMat);
    back.position.set(sofaW.x - 23.5, 22, bz);
    back.rotation.z = 0.08;
    back.castShadow = true;
    sofaGroup.add(back);
    const head = new THREE.Mesh(new THREE.BoxGeometry(9.5, 8.5, 34), navyVelvetMat);
    head.position.set(sofaW.x - 25.5, 36.5, bz);
    head.rotation.z = 0.16;
    head.castShadow = true;
    sofaGroup.add(head);
  }
  // Schienali individuali inclinati + poggiatesta reclinabili distinti (penisola Nord)
  for (const bx of [sofaN.x + 11, sofaN.x + 48]) {
    const back = new THREE.Mesh(new THREE.BoxGeometry(34.5, 19, 13), navyVelvetMat);
    back.position.set(bx, 22, sofaN.z - 22.5);
    back.rotation.x = -0.08;
    back.castShadow = true;
    sofaGroup.add(back);
    const head = new THREE.Mesh(new THREE.BoxGeometry(32, 8.5, 9.5), navyVelvetMat);
    head.position.set(bx, 36.5, sofaN.z - 24.5);
    head.rotation.x = -0.16;
    head.castShadow = true;
    sofaGroup.add(head);
  }
  group.add(sofaGroup);

  // Tavolino rotondo marmo/vetro nero mosaico
  const cTable = svgToWorld3D(356, 928);
  const cTop = new THREE.Mesh(
    new THREE.CylinderGeometry(23, 23, 2.6, 24),
    new THREE.MeshStandardMaterial({ map: getBlackMarbleMosaicTexture(), roughness: 0.22, metalness: 0.25 })
  );
  cTop.position.set(cTable.x, 26, cTable.z);
  group.add(cTop);
  addBox(group, 32, 25, 2.8, cTable.x, 12.5, cTable.z, blackMat);
  addBox(group, 2.8, 25, 32, cTable.x, 12.5, cTable.z, blackMat);

  // Pouf rotondo/ovale in velluto blu navy con bordo superiore arrotondato e piedini bassi
  const pouf = svgToWorld3D(336, 992);
  const poufGroup = new THREE.Group();
  poufGroup.position.set(pouf.x, 0, pouf.z);
  const poufBody = new THREE.Mesh(new THREE.CylinderGeometry(18, 17, 20, 24), navyVelvetMat);
  poufBody.position.y = 12;
  poufBody.castShadow = true;
  poufGroup.add(poufBody);
  const poufRim = new THREE.Mesh(new THREE.TorusGeometry(15.2, 3.0, 12, 28), navyVelvetMat);
  poufRim.rotation.x = Math.PI / 2;
  poufRim.position.y = 21.5;
  poufGroup.add(poufRim);
  const poufCap = new THREE.Mesh(new THREE.CylinderGeometry(15.5, 16.5, 3.0, 24), navyVelvetMat);
  poufCap.position.y = 22.8;
  poufGroup.add(poufCap);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const pf = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.0, 2.2, 8), silverMat);
    pf.position.set(Math.cos(a) * 12, 1.1, Math.sin(a) * 12);
    poufGroup.add(pf);
  }
  group.add(poufGroup);

  // Tavolino piccolo tondo nero 2 ripiani
  const sTable = svgToWorld3D(258, 998);
  const st1 = new THREE.Mesh(new THREE.CylinderGeometry(12.5, 12.5, 1.8, 16), blackMat);
  st1.position.set(sTable.x, 18, sTable.z);
  group.add(st1);
  const st2 = new THREE.Mesh(new THREE.CylinderGeometry(13, 13, 1.8, 16), blackMat);
  st2.position.set(sTable.x, 34, sTable.z);
  group.add(st2);
  addBox(group, 2, 34, 2, sTable.x, 17, sTable.z, blackMat);

  // Grande credenza antica noce scuro (h=46) + Lampada Tiffany (#26)
  const cred = svgToWorld3D(256, 1098);
  addBox(group, 32, 46, 148, cred.x, 23, cred.z, walnutMat);
  addBox(group, 34, 2.5, 150, cred.x, 46.5, cred.z, darkWoodMat);
  // Cornici frontali intagliate 3 ante
  for (const dzOff of [-44, 0, 44]) {
    addBox(group, 2.2, 28, 34, cred.x + 16, 22, cred.z + dzOff, darkWoodMat, false);
  }
  // Lampada Tiffany (#26) sul lato Sud della credenza
  const tiffPos = svgToWorld3D(258, 1152);
  const tiffBase = new THREE.Mesh(new THREE.CylinderGeometry(4, 6, 12, 12), bronzeMat);
  tiffBase.position.set(tiffPos.x, 52, tiffPos.z);
  group.add(tiffBase);
  const tiffOn = Boolean(pin26?.isOn);
  const tiffBri = Math.max(0.2, Math.min(1, (Number(pin26?.brightness) || 75) / 100));
  const tiffShade = new THREE.Mesh(
    new THREE.ConeGeometry(12, 10, 12, 1, true),
    new THREE.MeshStandardMaterial({
      map: getTiffanyTexture(),
      emissive: tiffOn ? new THREE.Color(pin26?.colorHex || '#f59e0b') : new THREE.Color(0x000000),
      emissiveIntensity: tiffOn ? (0.9 + tiffBri * 0.7) : 0,
      side: THREE.DoubleSide,
      roughness: 0.35
    })
  );
  tiffShade.position.set(tiffPos.x, 63, tiffPos.z);
  group.add(tiffShade);
  if (tiffOn) {
    addPointLightWithHalo(group, tiffPos.x, 66, tiffPos.z, pin26?.colorHex || '#f59e0b', 7.5 + tiffBri * 10, 265, 38, 0.34);
  }

  // Vetrinetta alta a colonna in cristallo SW + pothos in cima
  const vetSW = svgToWorld3D(254, 1202);
  addBox(group, 24, 112, 24, vetSW.x, 56, vetSW.z, clearGlassMat, false);
  addBox(group, 25, 4, 25, vetSW.x, 2, vetSW.z, darkWoodMat);
  addBox(group, 25, 4, 25, vetSW.x, 112, vetSW.z, darkWoodMat);
  const pothos = new THREE.Mesh(new THREE.SphereGeometry(9, 10, 8), ivyMat);
  pothos.position.set(vetSW.x, 119, vetSW.z);
  group.add(pothos);

  // Calorifero Sud Salone (#33)
  const radSal = svgToWorld3D(410, 1214);
  for (let i = 0; i < 9; i++) {
    addBox(group, 6.2, 34, 7, radSal.x - 32 + i * 8, 24, radSal.z, whiteMat);
  }

  // Tavolo antico rettangolare in noce intagliato a lira/zampe di leone con cristallo + 6 sedie barocche (2+2+1+1)
  const dTable = svgToWorld3D(386, 1132);
  const tableGroup = new THREE.Group();
  tableGroup.name = 'AntiqueCarvedDiningTable';
  tableGroup.position.set(dTable.x, 0, dTable.z);

  const tableTopMat = new THREE.MeshStandardMaterial({
    map: getAntiqueTableTopTexture(),
    color: 0xffffff,
    roughness: 0.42,
    metalness: 0.04
  });
  const tableGlassMat = new THREE.MeshStandardMaterial({
    color: 0xdff6ff,
    roughness: 0.05,
    metalness: 0.25,
    transparent: true,
    opacity: 0.24
  });
  const tableGlassEdgeMat = new THREE.MeshStandardMaterial({
    color: 0x6ee7b7,
    roughness: 0.15,
    transparent: true,
    opacity: 0.45
  });
  const darkLeatherMat = new THREE.MeshStandardMaterial({
    color: 0x3b2419,
    roughness: 0.44,
    metalness: 0.08
  });
  const brassStudMat = new THREE.MeshStandardMaterial({
    color: 0xb0894c,
    roughness: 0.35,
    metalness: 0.78
  });

  // Grembiule sottopiano (apron), piano massello intarsiato e lastra in cristallo con filo verde-acqua
  addBox(tableGroup, 124, 4.4, 54, 0, 34.4, 0, walnutMat);
  addBox(tableGroup, 140, 2.6, 70, 0, 37.8, 0, tableTopMat);
  addBox(tableGroup, 141, 1.1, 71, 0, 39.7, 0, tableGlassMat, false);
  // Filo perimetrale effetto bordo vetro
  addBox(tableGroup, 141.4, 0.7, 0.6, 0, 39.7, -35.5, tableGlassEdgeMat, false);
  addBox(tableGroup, 141.4, 0.7, 0.6, 0, 39.7, 35.5, tableGlassEdgeMat, false);
  addBox(tableGroup, 0.6, 0.7, 71.4, -70.5, 39.7, 0, tableGlassEdgeMat, false);
  addBox(tableGroup, 0.6, 0.7, 71.4, 70.5, 39.7, 0, tableGlassEdgeMat, false);

  // Forma a doppia voluta a lira barocca per i 2 basamenti (ExtrudeGeometry)
  const lyreShape = new THREE.Shape();
  lyreShape.moveTo(-21, 0);
  lyreShape.bezierCurveTo(-24, 8, -10, 12, -14, 21);
  lyreShape.bezierCurveTo(-18, 26, -12, 28, -9, 28);
  lyreShape.lineTo(9, 28);
  lyreShape.bezierCurveTo(12, 28, 18, 26, 14, 21);
  lyreShape.bezierCurveTo(10, 12, 24, 8, 21, 0);
  lyreShape.closePath();
  const lyreGeom = new THREE.ExtrudeGeometry(lyreShape, {
    depth: 9.5,
    bevelEnabled: true,
    bevelThickness: 0.9,
    bevelSize: 0.7,
    bevelSegments: 2
  });
  lyreGeom.center();

  for (const px of [-40, 40]) {
    const ped = new THREE.Group();
    ped.position.set(px, 0, 0);
    // Slitta inferiore sagomata lungo Z
    addBox(ped, 11, 4.0, 56, 0, 4.8, 0, walnutMat);
    // 2 Zampe di leone scolpite (avanti e dietro)
    for (const pz of [-26.5, 26.5]) {
      const claw = new THREE.Mesh(new THREE.SphereGeometry(3.4, 10, 8), darkWoodMat);
      claw.scale.set(1.25, 0.75, 1.45);
      claw.position.set(0, 2.2, pz);
      ped.add(claw);
      // 3 artigli scanalati
      for (const tx of [-2.0, 0, 2.0]) {
        const toe = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.6, 2.4), walnutMat);
        toe.position.set(tx, 1.1, pz + (pz > 0 ? 2.8 : -2.8));
        ped.add(toe);
      }
    }
    // Corpo centrale a lira barocca ruotato per svilupparsi lungo Z
    const lyreMesh = new THREE.Mesh(lyreGeom, walnutMat);
    lyreMesh.rotation.y = Math.PI / 2;
    lyreMesh.position.y = 20.5;
    lyreMesh.castShadow = true;
    lyreMesh.receiveShadow = true;
    ped.add(lyreMesh);
    // Medaglione/intaglio centrale in rilievo su entrambi i fianchi
    for (const sideX of [-5.8, 5.8]) {
      const med = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 4.4, 1.6, 12), darkWoodMat);
      med.rotation.z = Math.PI / 2;
      med.position.set(sideX, 20.5, 0);
      ped.add(med);
    }
    tableGroup.add(ped);
  }
  // Traversa centrale inferiore sagomata (stretcher beam) con 2 rosoni intagliati
  addBox(tableGroup, 82, 4.2, 6.5, 0, 9.5, 0, walnutMat);
  for (const rz of [-3.6, 3.6]) {
    const ros = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 1.2, 12), darkWoodMat);
    ros.rotation.x = Math.PI / 2;
    ros.position.set(0, 9.5, rz);
    tableGroup.add(ros);
  }
  group.add(tableGroup);

  // Geometrie condivise per le 6 sedie barocche intagliate
  const chairFrontLegProfile = [
    new THREE.Vector2(0.8, 0),
    new THREE.Vector2(1.25, 2.2),
    new THREE.Vector2(0.9, 5.0),
    new THREE.Vector2(1.35, 8.2),
    new THREE.Vector2(0.95, 11.4),
    new THREE.Vector2(1.45, 15.2),
    new THREE.Vector2(1.15, 18.8),
    new THREE.Vector2(1.35, 21.0)
  ];
  const chairFrontLegGeom = new THREE.LatheGeometry(chairFrontLegProfile, 12);

  // Cimasa superiore barocca ondulata a volute (ExtrudeGeometry)
  const crestShape = new THREE.Shape();
  crestShape.moveTo(-8.8, 0);
  crestShape.bezierCurveTo(-6.2, 2.6, -3.2, 0.8, 0, 4.2);
  crestShape.bezierCurveTo(3.2, 0.8, 6.2, 2.6, 8.8, 0);
  crestShape.lineTo(8.8, -4.2);
  crestShape.bezierCurveTo(5.6, -2.2, 2.8, -5.0, 0, -2.8);
  crestShape.bezierCurveTo(-2.8, -5.0, -5.6, -2.2, -8.8, -4.2);
  crestShape.closePath();
  const crestGeom = new THREE.ExtrudeGeometry(crestShape, {
    depth: 1.8,
    bevelEnabled: true,
    bevelThickness: 0.35,
    bevelSize: 0.25,
    bevelSegments: 2
  });
  crestGeom.center();

  // Fascia inferiore sagomata dello schienale
  const lowerSplatShape = new THREE.Shape();
  lowerSplatShape.moveTo(-8.8, 0);
  lowerSplatShape.bezierCurveTo(-4.8, 1.8, 4.8, 1.8, 8.8, 0);
  lowerSplatShape.lineTo(8.8, -3.6);
  lowerSplatShape.bezierCurveTo(4.6, -1.8, -4.6, -1.8, -8.8, -3.6);
  lowerSplatShape.closePath();
  const lowerSplatGeom = new THREE.ExtrudeGeometry(lowerSplatShape, {
    depth: 1.5,
    bevelEnabled: true,
    bevelThickness: 0.25,
    bevelSize: 0.2,
    bevelSegments: 1
  });
  lowerSplatGeom.center();

  function buildAntiqueCarvedChair(cx, cz, rotY) {
    const ch = new THREE.Group();
    ch.position.set(cx, 0, cz);
    ch.rotation.y = rotY;

    // 2 gambe anteriori tornite (z = +8.2)
    for (const lx of [-8.2, 8.2]) {
      const fLeg = new THREE.Mesh(chairFrontLegGeom, walnutMat);
      fLeg.position.set(lx, 0, 8.2);
      fLeg.castShadow = true;
      ch.add(fLeg);
    }
    // 2 gambe posteriori continue fino alla cima dello schienale (z = -8.6)
    for (const lx of [-8.5, 8.5]) {
      addBox(ch, 2.3, 52, 2.5, lx, 26, -8.6, walnutMat);
      // Pinnacolo/ricciolo scolpito in cima
      const finial = new THREE.Mesh(new THREE.SphereGeometry(1.45, 8, 8), darkWoodMat);
      finial.scale.set(1.0, 1.4, 1.0);
      finial.position.set(lx, 53.0, -8.6);
      ch.add(finial);
    }
    // Traverse inferiori di rinforzo (H-stretcher, y=7)
    addBox(ch, 1.5, 1.5, 17, -8.2, 7, 0, darkWoodMat, false);
    addBox(ch, 1.5, 1.5, 17, 8.2, 7, 0, darkWoodMat, false);
    addBox(ch, 16.5, 1.6, 1.8, 0, 7, 0, walnutMat, false);
    addBox(ch, 16.5, 1.5, 1.5, 0, 7, 8.2, darkWoodMat, false);

    // Fascia legno sotto seduta + seduta imbottita bombata in pelle cioccolato
    addBox(ch, 19.8, 2.4, 19.8, 0, 20.6, 0, walnutMat);
    addBox(ch, 19.5, 2.6, 19.5, 0, 22.8, 0, darkLeatherMat);
    addBox(ch, 16.5, 1.0, 16.5, 0, 24.3, 0, darkLeatherMat, false);

    // Borchie in ottone antico lungo bordo anteriore e lati
    for (let i = -3; i <= 3; i++) {
      const stud = new THREE.Mesh(new THREE.SphereGeometry(0.42, 6, 6), brassStudMat);
      stud.position.set(i * 2.5, 22.6, 9.8);
      ch.add(stud);
    }
    for (const sx of [-9.8, 9.8]) {
      for (let i = -2; i <= 2; i++) {
        const stud = new THREE.Mesh(new THREE.SphereGeometry(0.42, 6, 6), brassStudMat);
        stud.position.set(sx, 22.6, i * 3.1);
        ch.add(stud);
      }
    }

    // Schienale alto aperto a 2 traverse barocche sagomate (z = -8.6)
    const lowerBar = new THREE.Mesh(lowerSplatGeom, walnutMat);
    lowerBar.position.set(0, 34.0, -8.6);
    ch.add(lowerBar);
    const upperCrest = new THREE.Mesh(crestGeom, walnutMat);
    upperCrest.position.set(0, 47.0, -8.6);
    ch.add(upperCrest);

    group.add(ch);
  }

  // Disposizione reale: 2 Nord + 2 Sud + 1 Capotavola Ovest + 1 Capotavola Est
  buildAntiqueCarvedChair(dTable.x - 28, dTable.z - 44, 0);
  buildAntiqueCarvedChair(dTable.x + 28, dTable.z - 44, 0);
  buildAntiqueCarvedChair(dTable.x - 28, dTable.z + 44, Math.PI);
  buildAntiqueCarvedChair(dTable.x + 28, dTable.z + 44, Math.PI);
  buildAntiqueCarvedChair(dTable.x - 80, dTable.z, Math.PI / 2);
  buildAntiqueCarvedChair(dTable.x + 80, dTable.z, -Math.PI / 2);

  // Vetrina bianca Sud-Est a 2 colonne (h=108, cassettoni inferiori maniglie oro, vani a giorno, ante vetro con libri)
  const vetSE = svgToWorld3D(521, 1166);
  addBox(group, 28, 26, 76, vetSE.x, 13, vetSE.z, whiteMat); // 2 cassettoni inferiori
  addBox(group, 1.4, 1.8, 22, vetSE.x - 14.5, 19, vetSE.z - 19, goldMat, false);
  addBox(group, 1.4, 1.8, 22, vetSE.x - 14.5, 19, vetSE.z + 19, goldMat, false);
  // Schienale e divisori centrali
  addBox(group, 3, 82, 76, vetSE.x + 12.5, 67, vetSE.z, whiteMat, false);
  addBox(group, 28, 82, 3, vetSE.x, 67, vetSE.z - 36.5, whiteMat);
  addBox(group, 28, 82, 3, vetSE.x, 67, vetSE.z, whiteMat);
  addBox(group, 28, 82, 3, vetSE.x, 67, vetSE.z + 36.5, whiteMat);
  addBox(group, 28, 3, 76, vetSE.x, 56, vetSE.z, whiteMat);
  addBox(group, 28, 3, 76, vetSE.x, 70, vetSE.z, whiteMat);
  addBox(group, 29, 3, 78, vetSE.x, 108, vetSE.z, whiteMat);
  addBookRow(group, vetSE.x - 2, 28, vetSE.z - 18, 28, 12, true, 5, 2);
  addBookRow(group, vetSE.x - 2, 28, vetSE.z + 18, 28, 12, true, 5, 6);
  addBookRow(group, vetSE.x - 2, 72, vetSE.z - 18, 28, 12, true, 4, 9);
  addBookRow(group, vetSE.x - 2, 72, vetSE.z + 18, 28, 12, true, 4, 11);
  // Ante superiori e mediane in vetro
  addBox(group, 1.8, 36, 32, vetSE.x - 14, 88, vetSE.z - 18, clearGlassMat, false);
  addBox(group, 1.8, 36, 32, vetSE.x - 14, 88, vetSE.z + 18, clearGlassMat, false);
  addBox(group, 1.8, 28, 32, vetSE.x - 14, 41, vetSE.z - 18, clearGlassMat, false);
  addBox(group, 1.8, 28, 32, vetSE.x - 14, 41, vetSE.z + 18, clearGlassMat, false);
  // Vasi superiori
  const vt1 = new THREE.Mesh(new THREE.CylinderGeometry(4, 3, 12, 12), new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.45 }));
  vt1.position.set(vetSE.x, 115, vetSE.z - 16);
  group.add(vt1);
  const vt2 = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 4.5, 14, 12), new THREE.MeshStandardMaterial({ color: 0x0d9488, roughness: 0.3 }));
  vt2.position.set(vetSE.x, 116, vetSE.z + 18);
  group.add(vt2);

  // Centro Soffitto — Lampadario Giunone (Pin #21, Murano Rezzonico a 6 Bracci)
  const giuPos = svgToWorld3D(386, 965);
  const giu = new THREE.Group();
  giu.name = 'GiunoneMuranoRezzonico';
  giu.position.set(giuPos.x, 0, giuPos.z);

  const bulbsMeta = Array.isArray(pin21?.hueBulbs) ? pin21.hueBulbs : [];
  let litCount = 0;
  let briSum = 0;
  const giuColor = pin21?.colorHex || '#fde047';
  const bulbStates = [];
  for (let i = 0; i < 6; i++) {
    const bMeta = bulbsMeta[i];
    const bOn = bMeta ? Boolean(bMeta.isOn) : Boolean(pin21?.isOn);
    const bCol = bMeta?.colorHex || giuColor;
    const bBri = Math.max(0.2, Math.min(1, (Number(bMeta?.brightness ?? pin21?.brightness) || 85) / 100));
    if (bOn) {
      litCount += 1;
      briSum += bBri;
    }
    bulbStates.push({ bOn, bCol, bBri });
  }

  const milkyMat = new THREE.MeshStandardMaterial({
    color: 0xfaf8f2,
    roughness: 0.18,
    metalness: 0.06,
    emissive: litCount > 0 ? new THREE.Color(giuColor) : new THREE.Color(0x000000),
    emissiveIntensity: litCount > 0 ? 0.22 : 0
  });
  const smokeGlassMat = new THREE.MeshStandardMaterial({
    color: 0x2b323c,
    roughness: 0.22,
    metalness: 0.35
  });

  // Rosone a soffitto con bordino fumé e astina cromata corta
  const canopyCup = new THREE.Mesh(
    new THREE.SphereGeometry(5.6, 18, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
    milkyMat
  );
  canopyCup.position.y = 136.8;
  giu.add(canopyCup);
  const canopyRim = new THREE.Mesh(new THREE.TorusGeometry(5.6, 0.7, 8, 20), smokeGlassMat);
  canopyRim.rotation.x = Math.PI / 2;
  canopyRim.position.y = 136.6;
  giu.add(canopyRim);
  const stemRod = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 7.5, 10), silverMat);
  stemRod.position.y = 130.5;
  giu.add(stemRod);

  // Fusto centrale tornito Rezzonico (LatheGeometry, y=85..128)
  const stemProfile = [
    new THREE.Vector2(0.4, 85.0),
    new THREE.Vector2(2.6, 87.2),
    new THREE.Vector2(4.4, 89.6),
    new THREE.Vector2(2.2, 92.2),
    new THREE.Vector2(5.4, 94.8),
    new THREE.Vector2(7.8, 99.5),
    new THREE.Vector2(6.8, 103.5),
    new THREE.Vector2(3.6, 106.5),
    new THREE.Vector2(2.6, 111.5),
    new THREE.Vector2(4.2, 116.5),
    new THREE.Vector2(2.4, 121.5),
    new THREE.Vector2(4.8, 124.8),
    new THREE.Vector2(3.6, 127.0),
    new THREE.Vector2(0.8, 128.0)
  ];
  const stemLathe = new THREE.Mesh(new THREE.LatheGeometry(stemProfile, 22), milkyMat);
  giu.add(stemLathe);

  // Corona superiore a punte fumé (8 punte inclinate)
  for (let c = 0; c < 8; c++) {
    const ca = (c / 8) * Math.PI * 2;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(1.15, 3.8, 6), smokeGlassMat);
    tip.position.set(Math.cos(ca) * 4.7, 127.3, Math.sin(ca) * 4.7);
    tip.rotation.z = -Math.cos(ca) * 0.45;
    tip.rotation.x = Math.sin(ca) * 0.45;
    giu.add(tip);
  }
  // Collari smerlati fumé su coppa centrale e nodo inferiore
  for (const [ry, rr, rt] of [[103.8, 7.1, 0.75], [95.0, 5.6, 0.65], [89.6, 4.6, 0.65]]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(rr, rt, 8, 22), smokeGlassMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = ry;
    giu.add(ring);
  }
  // Campanella pendente centrale inferiore
  const centerDrop = new THREE.Mesh(new THREE.ConeGeometry(2.1, 4.8, 10), smokeGlassMat);
  centerDrop.position.y = 82.6;
  giu.add(centerDrop);

  // Profilo condiviso delle 6 coppe bianche bobèche (LatheGeometry)
  const bobecheProfile = [
    new THREE.Vector2(1.5, 0),
    new THREE.Vector2(2.6, 0.6),
    new THREE.Vector2(4.4, 2.2),
    new THREE.Vector2(5.9, 4.4),
    new THREE.Vector2(6.2, 6.0),
    new THREE.Vector2(5.6, 6.2),
    new THREE.Vector2(4.8, 4.6),
    new THREE.Vector2(2.2, 1.4),
    new THREE.Vector2(0.8, 1.0)
  ];
  const bobecheGeom = new THREE.LatheGeometry(bobecheProfile, 18);

  // 6 Bracci ricurvi a S in vetro lattimo + bossole/campanelle fumé + bobèche + lampadine a oliva
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    const armHolder = new THREE.Group();
    armHolder.rotation.y = -angle;

    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(4.5, 99.0, 0),
      new THREE.Vector3(12.0, 93.5, 0),
      new THREE.Vector3(19.5, 96.0, 0),
      new THREE.Vector3(23.0, 104.0, 0)
    ]);
    const armTube = new THREE.Mesh(new THREE.TubeGeometry(armCurve, 16, 1.45, 8, false), milkyMat);
    armHolder.add(armTube);

    // 3 anellini bossole fumé lungo il braccio
    for (const t of [0.22, 0.52, 0.80]) {
      const pt = armCurve.getPoint(t);
      const tang = armCurve.getTangent(t);
      const boss = new THREE.Mesh(new THREE.TorusGeometry(1.85, 0.38, 6, 12), smokeGlassMat);
      boss.position.copy(pt);
      boss.rotation.y = Math.PI / 2;
      boss.rotation.x = Math.atan2(tang.y, tang.x) * 0.4;
      armHolder.add(boss);
    }

    // 2 campanelle pendenti fumé sotto la curva
    const drop1 = new THREE.Mesh(new THREE.ConeGeometry(1.25, 3.2, 8), smokeGlassMat);
    drop1.position.set(12.5, 89.5, 0);
    armHolder.add(drop1);
    const drop2 = new THREE.Mesh(new THREE.ConeGeometry(1.15, 2.8, 8), smokeGlassMat);
    drop2.position.set(19.6, 92.0, 0);
    armHolder.add(drop2);

    const { bOn, bCol, bBri } = bulbStates[i];
    const bobMat = new THREE.MeshStandardMaterial({
      color: 0xfaf8f2,
      roughness: 0.16,
      metalness: 0.05,
      emissive: bOn ? new THREE.Color(bCol) : new THREE.Color(0x000000),
      emissiveIntensity: bOn ? (0.28 + bBri * 0.25) : 0
    });
    const bob = new THREE.Mesh(bobecheGeom, bobMat);
    bob.position.set(23.0, 104.0, 0);
    armHolder.add(bob);

    // Bordo superiore smerlato fumé + anello inferiore fumé della coppa
    const bobTopRim = new THREE.Mesh(new THREE.TorusGeometry(6.1, 0.55, 8, 20), smokeGlassMat);
    bobTopRim.rotation.x = Math.PI / 2;
    bobTopRim.position.set(23.0, 110.1, 0);
    armHolder.add(bobTopRim);
    const bobLowRim = new THREE.Mesh(new THREE.TorusGeometry(2.3, 0.42, 6, 14), smokeGlassMat);
    bobLowRim.rotation.x = Math.PI / 2;
    bobLowRim.position.set(23.0, 104.3, 0);
    armHolder.add(bobLowRim);

    // Lampadina a oliva/fiamma verticale
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(2.0, 12, 10),
      new THREE.MeshStandardMaterial({
        color: bOn ? bCol : 0xf1f5f9,
        emissive: bOn ? bCol : 0x000000,
        emissiveIntensity: bOn ? (1.6 + bBri * 0.8) : 0,
        roughness: 0.2
      })
    );
    bulb.scale.set(0.85, 1.9, 0.85);
    bulb.position.set(23.0, 112.5, 0);
    armHolder.add(bulb);

    giu.add(armHolder);

    // Stelo superiore tra i bracci con foglia d'acanto o rosetta floreale fumé
    const decoHolder = new THREE.Group();
    decoHolder.rotation.y = -(angle + Math.PI / 6);
    const stemCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(2.8, 106.0, 0),
      new THREE.Vector3(9.0, 112.0, 0),
      new THREE.Vector3(13.5, 119.5, 0)
    ]);
    const decoStem = new THREE.Mesh(new THREE.TubeGeometry(stemCurve, 10, 0.55, 6, false), milkyMat);
    decoHolder.add(decoStem);
    if (i % 2 === 0) {
      // Foglia d'acanto arcuata in vetro fumé
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(3.2, 8, 6), smokeGlassMat);
      leaf.scale.set(1.5, 0.45, 0.85);
      leaf.position.set(14.5, 120.5, 0);
      leaf.rotation.z = -0.5;
      decoHolder.add(leaf);
    } else {
      // Rosetta floreale a 5 petali fumé
      for (let p = 0; p < 5; p++) {
        const pa = (p / 5) * Math.PI * 2;
        const pet = new THREE.Mesh(new THREE.SphereGeometry(1.15, 7, 6), smokeGlassMat);
        pet.scale.set(1.2, 0.4, 0.9);
        pet.position.set(13.8 + Math.cos(pa) * 1.4, 120.2 + Math.sin(pa) * 1.2, Math.sin(pa) * 0.5);
        decoHolder.add(pet);
      }
    }
    if (i % 2 === 0) {
      // 3 foglie d'acanto ricadenti attorno alla coppa centrale
      const lowLeaf = new THREE.Mesh(new THREE.ConeGeometry(1.8, 7.5, 7), smokeGlassMat);
      lowLeaf.position.set(8.8, 98.0, 0);
      lowLeaf.rotation.z = -0.55;
      decoHolder.add(lowLeaf);
    }
    giu.add(decoHolder);
  }

  if (litCount > 0) {
    const avgBri = briSum / litCount;
    const factor = litCount / 6;
    addPointLightWithHalo(
      group,
      giuPos.x,
      102,
      giuPos.z,
      giuColor,
      10 + factor * 18 * avgBri,
      380,
      72 + factor * 24,
      0.24 + factor * 0.20
    );
  }
  group.add(giu);

  // Parete TV Est (x=538, y=856..976) — Cassapanca h=30 con 4 piedini a zampa di leone
  const tvUnit = svgToWorld3D(514, 916);
  addBox(group, 36, 26, 116, tvUnit.x, 17, tvUnit.z, walnutMat);
  for (const fx of [-15, 15]) {
    for (const fz of [-52, 52]) {
      addBox(group, 5, 4.5, 5, tvUnit.x + fx, 2.25, tvUnit.z + fz, darkWoodMat);
    }
  }
  // Presa TV (#22) alla base lato Nord
  addBox(group, 3.2, 6, 4.5, tvUnit.x + 15, 10, tvUnit.z - 62, whiteMat, false);
  const tvIsOn = Boolean(pin52?.isOn);
  const tvMesh = new THREE.Group();
  tvMesh.position.set(tvUnit.x + 14, 55, tvUnit.z);
  addBox(tvMesh, 3.5, 38, 86, 0, 0, 0, blackMat);
  addBox(tvMesh, 0.8, 35, 82, -2, 0, 0, new THREE.MeshStandardMaterial({
    map: getTvScreenTexture(tvIsOn),
    emissive: tvIsOn ? 0x1e3a8a : 0x000000,
    emissiveIntensity: tvIsOn ? 0.55 : 0
  }), false);
  group.add(tvMesh);
  // Samsung Soundbar (#50)
  addBox(group, 8, 5, 62, tvUnit.x - 4, 32.5, tvUnit.z, blackMat);
  // Google TV Streamer (#24) & Hue Sync Box (#49)
  addBox(group, 8, 2.4, 12, tvUnit.x - 2, 31.2, tvUnit.z + 36, whiteMat);
  addBox(group, 9, 3.0, 14, tvUnit.x - 2, 31.5, tvUnit.z + 48, blackMat);
  // Retroilluminazione Bias Lighting TV 1 (#23 Nord) & TV 2 (#25 Sud)
  // Barre Hue Play montate sui bracci posteriori del TV, rivolte contro la parete Est Verde Ottanio (x_face = 98.1)
  const tvBacklightWallGroup = new THREE.Group();
  tvBacklightWallGroup.name = 'TvBacklightWallWash';
  const tvWashTex = getTvBiasWashTexture();
  const tvWallInnerX = (538 - 435) - 4.2 - 0.7; // 98.1 (faccia interna del rivestimento verde ottanio)
  const tvBarConfigs = [
    { pin: pin23, zOff: -28, label: 'TV1' },
    { pin: pin25, zOff: 28, label: 'TV2' }
  ];
  for (const cfg of tvBarConfigs) {
    const p = cfg.pin;
    const isOn = Boolean(p?.isOn);
    const rawBri = p?.brightness;
    const bri = rawBri === null || rawBri === undefined || rawBri === ''
      ? (isOn ? 0.8 : 0)
      : Math.max(0, Math.min(1, Number(rawBri) / 100));
    const colHex = p?.colorHex || '#a855f7';
    const barZ = tvUnit.z + cfg.zOff;
    const barX = tvUnit.x + 16.3; // nello spazio stretto dietro la scocca TV (94.75 .. 98.1)

    // Braccio di supporto fissato sul retro del TV
    addBox(group, 1.4, 1.6, 8, tvUnit.x + 15.8, 55, barZ - Math.sign(cfg.zOff) * 4, darkWoodMat, false);
    // Corpo barra Philips Hue Play orientata verso il muro (+X)
    addBox(group, 1.6, 18, 3.2, barX, 55, barZ, blackMat, false);
    // Diffusore LED rivolto al muro
    const ledMat = new THREE.MeshStandardMaterial({
      color: isOn && bri > 0 ? colHex : 0x334155,
      emissive: isOn && bri > 0 ? new THREE.Color(colHex) : new THREE.Color(0x000000),
      emissiveIntensity: isOn && bri > 0 ? (0.35 + bri * 1.95) : 0,
      roughness: 0.28
    });
    addBox(group, 0.5, 16.2, 2.4, barX + 0.9, 55, barZ, ledMat, false);

    if (isOn && bri > 0) {
      const col = new THREE.Color(colHex);
      if (tvWashTex) {
        // 1. Alone principale ampio e morbidissimo sulla parete verde ottanio (spilla oltre i bordi SX/DX, sopra e sotto il TV)
        const washMat = new THREE.MeshBasicMaterial({
          map: tvWashTex,
          color: col,
          transparent: true,
          opacity: +(0.08 + bri * 0.72).toFixed(2),
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.FrontSide
        });
        const washW = 68 + bri * 58;
        const washH = 58 + bri * 44;
        const washPlane = new THREE.Mesh(new THREE.PlaneGeometry(washW, washH), washMat);
        washPlane.rotation.y = -Math.PI / 2;
        washPlane.position.set(tvWallInnerX - 0.14, 58, barZ);
        tvBacklightWallGroup.add(washPlane);

        // 2. Nucleo luminoso concentrato aderente al muro lungo il bordo verticale esterno del TV (esalta il contorno nero)
        const coreMat = new THREE.MeshBasicMaterial({
          map: tvWashTex,
          color: col,
          transparent: true,
          opacity: +(0.12 + bri * 0.62).toFixed(2),
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.FrontSide
        });
        const corePlane = new THREE.Mesh(new THREE.PlaneGeometry(46 + bri * 24, 44 + bri * 18), coreMat);
        corePlane.rotation.y = -Math.PI / 2;
        corePlane.position.set(tvWallInnerX - 0.10, 55, tvUnit.z + Math.sign(cfg.zOff) * 30);
        tvBacklightWallGroup.add(corePlane);

        // 3. Riflesso stretto nell'intercapedine tra retro TV e muro (visibile dalle angolazioni oblique)
        const rimMat = new THREE.MeshBasicMaterial({
          map: tvWashTex,
          color: col,
          transparent: true,
          opacity: +(0.08 + bri * 0.48).toFixed(2),
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.FrontSide
        });
        const rimPlane = new THREE.Mesh(new THREE.PlaneGeometry(44 + bri * 18, 42 + bri * 16), rimMat);
        rimPlane.rotation.y = -Math.PI / 2;
        rimPlane.position.set(tvUnit.x + 17.0, 55, barZ);
        tvBacklightWallGroup.add(rimPlane);

        // 4. Rimbalzo morbido sul piano in noce della cassapanca sotto il bordo inferiore del TV (y = 30.25)
        const bounceMat = new THREE.MeshBasicMaterial({
          map: tvWashTex,
          color: col,
          transparent: true,
          opacity: +(0.05 + bri * 0.36).toFixed(2),
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.FrontSide
        });
        const bouncePlane = new THREE.Mesh(new THREE.PlaneGeometry(24 + bri * 10, 42 + bri * 18), bounceMat);
        bouncePlane.rotation.x = -Math.PI / 2;
        bouncePlane.position.set(tvUnit.x + 11.5, 30.25, barZ);
        tvBacklightWallGroup.add(bouncePlane);
      }

      // SpotLight puntata esclusivamente verso il Salone (-X): zero bleed matematico attraverso il muro verso la Cucina
      const spot = new THREE.SpotLight(
        col,
        +(2.2 + bri * 11.0).toFixed(2),
        Math.round(75 + bri * 125),
        Math.PI / 2.3,
        0.9,
        0.5
      );
      spot.position.set(tvUnit.x + 17.6, 55, barZ);
      spot.target.position.set(tvUnit.x - 90, 42, barZ);
      tvBacklightWallGroup.add(spot);
      tvBacklightWallGroup.add(spot.target);
    }
  }
  group.add(tvBacklightWallGroup);

  // Rientranza Sud-Est (x=538..640, y=1010..1112)
  const rugPos = svgToWorld3D(588, 1068);
  const rugMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(76, 56),
    new THREE.MeshStandardMaterial({ map: getPersianRugTexture(), roughness: 0.96, side: THREE.DoubleSide })
  );
  rugMesh.rotation.x = -Math.PI / 2;
  rugMesh.position.set(rugPos.x, 0.8, rugPos.z);
  group.add(rugMesh);

  // Libreria angolare ad L industriale aperta con montanti neri, crociere a X, libri ed edera
  const recLib = svgToWorld3D(616, 1034);
  for (const px of [-20, 18]) {
    addBox(group, 2, 122, 2, recLib.x + px, 61, recLib.z - 19, blackMat);
    addBox(group, 2, 122, 2, recLib.x + px, 61, recLib.z - 3, blackMat);
  }
  for (const pz of [-3, 21]) {
    addBox(group, 2, 122, 2, recLib.x + 2, 61, recLib.z + pz, blackMat);
    addBox(group, 2, 122, 2, recLib.x + 18, 61, recLib.z + pz, blackMat);
  }
  for (let s = 1; s <= 5; s++) {
    const sy = s * 22;
    addBox(group, 39, 2, 16, recLib.x - 1, sy, recLib.z - 11, walnutMat, false);
    addBox(group, 16, 2, 26, recLib.x + 10, sy, recLib.z + 9, walnutMat, false);
    addBookRow(group, recLib.x - 1, sy + 1, recLib.z - 11, 32, 10, false, 5, s * 3);
  }
  // Edera ricadente sul montante sinistro
  for (let iv = 0; iv < 4; iv++) {
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(4.2 - iv * 0.4, 8, 6), ivyMat);
    leaf.position.set(recLib.x - 20, 114 - iv * 11, recLib.z - 11);
    group.add(leaf);
  }

  // Mobiletto (h=28) + risme carta + Stampante Pantum P2500W (#43)
  const printPos = svgToWorld3D(626, 1085);
  addBox(group, 18, 28, 26, printPos.x, 14, printPos.z, walnutMat);
  addBox(group, 12, 3.5, 18, printPos.x - 2, 8, printPos.z, whiteMat, false); // Risma carta
  addBox(group, 16, 12, 22, printPos.x, 34, printPos.z, blackMat);
  addBox(group, 12, 1.8, 16, printPos.x - 3, 29.5, printPos.z, whiteMat, false);
  const printLed = new THREE.MeshStandardMaterial({
    color: pin43?.online !== false ? 0x10b981 : 0xf59e0b,
    emissive: pin43?.online !== false ? 0x10b981 : 0xf59e0b,
    emissiveIntensity: 1.4
  });
  addBox(group, 1.5, 1.5, 2, printPos.x - 8, 37.5, printPos.z + 7, printLed, false);

  // Piantana Libreria (#27) davanti alla porta-finestra
  const lamp27Pos = svgToWorld3D(602, 1094);
  buildFloorLamp(
    group,
    lamp27Pos.x,
    lamp27Pos.z,
    goldMat,
    new THREE.MeshStandardMaterial({ color: 0xfde68a, transparent: true, opacity: 0.72 }),
    pin27?.colorHex || '#fbbf24',
    Boolean(pin27?.isOn),
    Math.max(0.2, Math.min(1, (Number(pin27?.brightness) || 85) / 100)),
    260
  );

  // =========================================================================
  // 5. LAYER OPZIONALE 🎄 ARREDAMENTO NATALIZIO
  // =========================================================================
  if (christmasDecor) {
    const christmasGroup = new THREE.Group();
    christmasGroup.name = 'ChristmasDecorLayer';

    // Albero di Natale innevato fotorealistico Twinkly (#51, cx=512, cy=1036, h=104)
    const treePos = svgToWorld3D(512, 1036);
    const treeG = new THREE.Group();
    treeG.name = 'FlockedChristmasTree';
    treeG.position.set(treePos.x, 0, treePos.z);

    const pineMat = new THREE.MeshStandardMaterial({ color: 0x064e3b, roughness: 0.88 });
    const innerCoreMat = new THREE.MeshStandardMaterial({ color: 0x062e22, roughness: 0.94 });
    const flockedPineMat = new THREE.MeshStandardMaterial({
      map: getFlockedPineTexture(),
      color: 0xffffff,
      roughness: 0.90
    });
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.92 });
    const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35, metalness: 0.15 });
    const velvetBowMat = new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.72, metalness: 0.06 });
    const crimsonGlossMat = new THREE.MeshStandardMaterial({ color: 0xbe123c, metalness: 0.72, roughness: 0.16 });
    const goldGlossMat = new THREE.MeshStandardMaterial({ color: 0xeab308, metalness: 0.85, roughness: 0.18 });
    const champagneMat = new THREE.MeshStandardMaterial({ color: 0xfde68a, metalness: 0.78, roughness: 0.22 });

    // Gonna soffice bianca a terra con corona di ciuffi ondulati
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(20, 23, 1.8, 22), snowMat);
    skirt.position.y = 0.9;
    treeG.add(skirt);
    for (let s = 0; s < 14; s++) {
      const sa = (s / 14) * Math.PI * 2;
      const puff = new THREE.Mesh(new THREE.SphereGeometry(4.2, 8, 6), snowMat);
      puff.scale.set(1.25, 0.35, 1.0);
      puff.position.set(Math.cos(sa) * 19.5, 1.1, Math.sin(sa) * 19.5);
      treeG.add(puff);
    }

    // Tronco centrale in legno scuro + nucleo interno scuro discreto
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 3.8, 96, 10), darkWoodMat);
    trunk.position.y = 48;
    treeG.add(trunk);
    const core = new THREE.Mesh(new THREE.ConeGeometry(11.5, 86, 12), innerCoreMat);
    core.position.y = 50;
    treeG.add(core);

    // 11 palchi sfalsati (y=11..95) di rami radiali spioventi e piumati (~90 rami reali)
    const branchGeom = new THREE.ConeGeometry(3.4, 1, 7);
    branchGeom.rotateX(Math.PI / 2);
    branchGeom.translate(0, 0, 0.5);
    const twigGeom = new THREE.ConeGeometry(2.1, 1, 6);
    twigGeom.rotateX(Math.PI / 2);
    twigGeom.translate(0, 0, 0.5);

    const numTiers = 11;
    let seedIdx = 0;
    for (let t = 0; t < numTiers; t++) {
      const progress = t / (numTiers - 1);
      const yBase = 11 + progress * 84;
      const branchLen = 22.5 * (1 - progress * 0.72) + 2.2;
      const branchCount = Math.round(11 - progress * 6);
      const baseAngle = t * 2.39996; // Golden angle sfalsato

      for (let b = 0; b < branchCount; b++) {
        seedIdx += 1;
        const jitter = ((seedIdx * 37) % 100 - 50) * 0.004;
        const angle = baseAngle + (b / branchCount) * Math.PI * 2 + jitter;
        const droop = 0.28 + (1 - progress) * 0.22 + ((seedIdx * 17) % 10) * 0.012;
        const lenScale = branchLen * (0.9 + ((seedIdx * 23) % 10) * 0.024);

        const bHolder = new THREE.Group();
        bHolder.position.set(0, yBase + ((seedIdx % 3) - 1) * 0.8, 0);
        bHolder.rotation.y = angle;
        bHolder.rotation.x = droop;

        // Ramo principale innevato
        const mainB = new THREE.Mesh(branchGeom, flockedPineMat);
        mainB.scale.set(1.0 + (1 - progress) * 0.65, 0.52, lenScale);
        mainB.castShadow = t < 5;
        bHolder.add(mainB);

        // 2 sotto-rametti laterali inclinati a V
        for (const side of [-1, 1]) {
          const twig = new THREE.Mesh(twigGeom, flockedPineMat);
          twig.position.set(side * 1.4, 0.2, lenScale * 0.34);
          twig.rotation.y = side * 0.56;
          twig.scale.set(0.88, 0.45, lenScale * 0.58);
          bHolder.add(twig);
        }

        // Ciuffo di neve soffice in punta
        const tipSnow = new THREE.Mesh(new THREE.SphereGeometry(1.55 + (1 - progress) * 0.9, 6, 5), snowMat);
        tipSnow.scale.set(1.2, 0.45, 1.5);
        tipSnow.position.set(0, 0.55, lenScale * 0.86);
        bHolder.add(tipSnow);

        treeG.add(bHolder);
      }
    }

    // Grande Fiocco in Velluto Rosso scolpito in cima (VelvetTopperBow)
    const bowGroup = new THREE.Group();
    bowGroup.name = 'VelvetTopperBow';
    bowGroup.position.set(0, 99.5, 0);
    const knot = new THREE.Mesh(new THREE.SphereGeometry(2.8, 12, 10), velvetBowMat);
    knot.scale.set(1.15, 0.95, 0.9);
    bowGroup.add(knot);
    for (const side of [-1, 1]) {
      const loop = new THREE.Mesh(new THREE.TorusGeometry(4.4, 1.55, 10, 18), velvetBowMat);
      loop.position.set(side * 5.0, 1.2, 0.4);
      loop.scale.set(1.15, 0.78, 0.65);
      loop.rotation.z = side * -0.28;
      bowGroup.add(loop);
      const ribbonCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 1.2, -0.5, 1.2),
        new THREE.Vector3(side * 4.5, -7.0, 3.2),
        new THREE.Vector3(side * 6.8, -14.5, 4.6),
        new THREE.Vector3(side * 5.6, -21.0, 5.2)
      ]);
      const ribbon = new THREE.Mesh(new THREE.TubeGeometry(ribbonCurve, 12, 1.05, 6, false), velvetBowMat);
      ribbon.scale.set(1.3, 1.0, 0.42);
      bowGroup.add(ribbon);
    }
    treeG.add(bowGroup);

    // 48 Palline natalizie metallizzate lucide
    const ballMats = [crimsonGlossMat, goldGlossMat, champagneMat];
    for (let i = 0; i < 48; i++) {
      const p = i / 47;
      const a = i * 2.39996 + 0.5;
      const y = 13 + p * 79;
      const rad = (21.5 * (1 - p * 0.74) + 1.8) * (0.86 + (i % 3) * 0.08);
      const ball = new THREE.Mesh(
        new THREE.SphereGeometry(1.3 + (i % 4) * 0.28, 10, 8),
        ballMats[i % ballMats.length]
      );
      ball.position.set(Math.cos(a) * rad, y, Math.sin(a) * rad);
      treeG.add(ball);
    }

    // Binario circolare sospeso con traversine e trenino natalizio multi-vagone (y=64)
    const trainGroup = new THREE.Group();
    trainGroup.position.y = 64;
    const innerRail = new THREE.Mesh(new THREE.TorusGeometry(15.5, 0.42, 6, 36), blackMat);
    innerRail.rotation.x = Math.PI / 2;
    trainGroup.add(innerRail);
    const outerRail = new THREE.Mesh(new THREE.TorusGeometry(17.5, 0.42, 6, 36), blackMat);
    outerRail.rotation.x = Math.PI / 2;
    trainGroup.add(outerRail);
    for (let k = 0; k < 24; k++) {
      const ta = (k / 24) * Math.PI * 2;
      const tie = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.35, 0.7), blackMat);
      tie.position.set(Math.cos(ta) * 16.5, -0.25, Math.sin(ta) * 16.5);
      tie.rotation.y = -ta;
      trainGroup.add(tie);
    }
    for (let s = 0; s < 4; s++) {
      const sa = (s / 4) * Math.PI * 2;
      const strut = new THREE.Mesh(new THREE.BoxGeometry(15.5, 0.45, 0.45), blackMat);
      strut.position.set(Math.cos(sa) * 7.75, -0.3, Math.sin(sa) * 7.75);
      strut.rotation.y = -sa;
      trainGroup.add(strut);
    }
    // Locomotiva a vapore rossa e nera + 2 vagoncini festivi
    const locoAngle = 0.2;
    const loco = new THREE.Group();
    loco.position.set(Math.cos(locoAngle) * 16.5, 1.8, Math.sin(locoAngle) * 16.5);
    loco.rotation.y = -locoAngle;
    const boiler = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 4.4, 10), blackMat);
    boiler.position.set(0, 0.4, 1.4);
    boiler.rotation.x = Math.PI / 2;
    loco.add(boiler);
    const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.45, 2.2, 8), goldGlossMat);
    chimney.position.set(0, 2.1, 2.8);
    loco.add(chimney);
    addBox(loco, 3.2, 3.4, 3.2, 0, 1.1, -1.5, redMat, false);
    addBox(loco, 1.1, 1.1, 0.5, 0, 0.8, 3.7, champagneMat, false);
    trainGroup.add(loco);
    for (const [vOff, vCol] of [[-0.38, goldGlossMat], [-0.74, redMat]]) {
      const va = locoAngle + vOff;
      const car = new THREE.Group();
      car.position.set(Math.cos(va) * 16.5, 1.6, Math.sin(va) * 16.5);
      car.rotation.y = -va;
      addBox(car, 3.0, 2.2, 4.6, 0, 0.5, 0, vCol, false);
      trainGroup.add(car);
    }
    treeG.add(trainGroup);

    // 5 Pacchi regalo con nastri incrociati e fiocchetto + 2 shopper alla base
    const giftSpecs = [
      [-13, 12, 8.5, 6.5, 8.0, redMat, goldGlossMat],
      [11, 13, 7.5, 5.5, 7.5, goldGlossMat, redMat],
      [-5, -14, 7.0, 8.0, 7.0, new THREE.MeshStandardMaterial({ color: 0x059669, roughness: 0.4 }), champagneMat],
      [14, -8, 6.5, 5.0, 6.5, new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.4 }), goldGlossMat],
      [-16, -6, 6.0, 5.2, 6.0, velvetBowMat, goldGlossMat]
    ];
    for (const [gx, gz, gw, gh, gd, gMat, rMat] of giftSpecs) {
      const gift = new THREE.Group();
      gift.position.set(gx, 0, gz);
      addBox(gift, gw, gh, gd, 0, gh / 2, 0, gMat);
      addBox(gift, gw + 0.35, gh + 0.35, 1.0, 0, gh / 2, 0, rMat, false);
      addBox(gift, 1.0, gh + 0.35, gd + 0.35, 0, gh / 2, 0, rMat, false);
      const topBow = new THREE.Mesh(new THREE.SphereGeometry(1.1, 8, 6), rMat);
      topBow.position.y = gh + 0.7;
      gift.add(topBow);
      treeG.add(gift);
    }
    for (const [sx, sz, sMat] of [[3, 19, redMat], [-19, 4, new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.6 })]]) {
      const bag = new THREE.Group();
      bag.position.set(sx, 0, sz);
      addBox(bag, 5.2, 7.5, 2.8, 0, 3.75, 0, sMat);
      const handle = new THREE.Mesh(new THREE.TorusGeometry(1.3, 0.25, 6, 12, Math.PI), goldGlossMat);
      handle.position.y = 7.5;
      bag.add(handle);
      treeG.add(bag);
    }

    // Renna luminosa dorata a LED scolpita (GlowingLedReindeer) su tappetino pelliccia bianca
    const deer = new THREE.Group();
    deer.name = 'GlowingLedReindeer';
    deer.position.set(treePos.x - 25, 0, treePos.z + 10);
    const deerMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.55,
      roughness: 0.22,
      metalness: 0.55
    });
    const deerRug = new THREE.Mesh(new THREE.CylinderGeometry(9, 10, 0.9, 16), snowMat);
    deerRug.scale.set(1.0, 1.0, 1.45);
    deerRug.position.y = 0.45;
    deer.add(deerRug);
    // 4 zampe snelle affusolate
    for (const [lx, lz, rx] of [[-2.3, -4.4, -0.06], [2.3, -4.4, -0.06], [-2.3, 4.4, 0.08], [2.3, 4.4, 0.08]]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.45, 11.5, 8), deerMat);
      leg.position.set(lx, 5.8, lz);
      leg.rotation.x = rx;
      deer.add(leg);
    }
    // Corpo armonioso raccordato
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(3.0, 2.7, 11.5, 12), deerMat);
    torso.rotation.x = Math.PI / 2;
    torso.position.set(0, 11.6, 0);
    deer.add(torso);
    for (const cz of [-5.2, 5.2]) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(2.85, 10, 8), deerMat);
      cap.position.set(0, 11.6, cz);
      deer.add(cap);
    }
    // Collo slanciato ricurvo (TubeGeometry) + testa e muso scolpiti
    const neckCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 12.6, -4.2),
      new THREE.Vector3(0, 17.5, -5.8),
      new THREE.Vector3(0, 21.8, -6.2)
    ]);
    const neckTube = new THREE.Mesh(new THREE.TubeGeometry(neckCurve, 10, 1.65, 8, false), deerMat);
    deer.add(neckTube);
    const head = new THREE.Mesh(new THREE.SphereGeometry(2.15, 10, 8), deerMat);
    head.scale.set(0.9, 0.85, 1.45);
    head.position.set(0, 22.4, -7.8);
    deer.add(head);
    // Orecchie e corna ramificate (TubeGeometry)
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.65, 2.4, 6), deerMat);
      ear.position.set(side * 1.45, 23.6, -6.2);
      ear.rotation.z = side * -0.5;
      deer.add(ear);
      const antlerMain = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.9, 23.8, -6.4),
        new THREE.Vector3(side * 2.4, 27.0, -5.8),
        new THREE.Vector3(side * 3.8, 30.2, -5.4)
      ]);
      deer.add(new THREE.Mesh(new THREE.TubeGeometry(antlerMain, 8, 0.34, 6, false), deerMat));
      const antlerBranch = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 2.1, 26.4, -5.9),
        new THREE.Vector3(side * 1.4, 28.8, -6.8)
      ]);
      deer.add(new THREE.Mesh(new THREE.TubeGeometry(antlerBranch, 6, 0.25, 5, false), deerMat));
    }
    const deerHaloTex = getHaloTexture();
    if (deerHaloTex) {
      const dSprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: deerHaloTex,
          color: 0xfde047,
          transparent: true,
          opacity: 0.32,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        })
      );
      dSprite.scale.set(34, 34, 1);
      dSprite.position.set(0, 14, -2);
      deer.add(dSprite);
    }
    christmasGroup.add(deer);

    // ~72 Micro-LED Twinkly RGBW (#51) — obbedisce a pin51.isOn quando il pin è presente
    const treeOn = pin51 ? Boolean(pin51.isOn) : true;
    if (treeOn) {
      const tCol = pin51?.colorHex || '#10b981';
      const ledColors = ['#e879f9', '#fef3c7', '#fbbf24', tCol, '#f472b6'];
      for (let i = 0; i < 72; i++) {
        const p = i / 71;
        const a = i * 2.15 + 0.3;
        const y = 12 + p * 82;
        const rad = 22.8 * (1 - p * 0.75) + 1.6;
        const ledCol = ledColors[i % ledColors.length];
        const led = new THREE.Mesh(
          new THREE.SphereGeometry(0.68, 6, 6),
          new THREE.MeshStandardMaterial({
            color: ledCol,
            emissive: ledCol,
            emissiveIntensity: 2.2
          })
        );
        led.position.set(Math.cos(a) * rad, y, Math.sin(a) * rad);
        treeG.add(led);
      }
      addPointLightWithHalo(christmasGroup, treePos.x, 56, treePos.z, '#fde68a', 13, 280, 68, 0.38);
    }
    christmasGroup.add(treeG);

    // Credenza antica Ovest (h=46): manto innevato + villaggio natalizio illuminato a y=47
    addBox(christmasGroup, 26, 1.6, 118, cred.x, 48.2, cred.z - 12, snowMat, false);
    for (let i = 0; i < 3; i++) {
      addBox(christmasGroup, 8, 9, 8, cred.x, 53, cred.z - 34 + i * 26, new THREE.MeshStandardMaterial({ color: 0xfef3c7, emissive: 0xf59e0b, emissiveIntensity: 0.45 }), false);
    }

    // Cassapanca TV Est (h=30): ghirlanda + fiocco rosso frontale + 2 Schiaccianoci
    addBox(christmasGroup, 5, 4.5, 92, tvUnit.x - 16, 31, tvUnit.z, pineMat, false);
    addBox(christmasGroup, 2.2, 7.5, 9.5, tvUnit.x - 18.8, 18, tvUnit.z, redMat, false);
    addBox(christmasGroup, 4, 13, 4, tvUnit.x - 14, 37, tvUnit.z - 42, redMat, false);
    addBox(christmasGroup, 4, 13, 4, tvUnit.x - 14, 37, tvUnit.z + 42, redMat, false);

    // Tavolo da pranzo (y=40): centrotavola natalizio
    addBox(christmasGroup, 28, 3.8, 12, dTable.x, 42.2, dTable.z, pineMat, false);
    addBox(christmasGroup, 4, 3.8, 4, dTable.x, 44.5, dTable.z, redMat, false);

    // Divano blu navy: 2 cuscini rossi + plaid piegato
    addBox(christmasGroup, 10, 10, 4, sofaN.x - 24, 28, sofaN.z - 10, redMat, false);
    addBox(christmasGroup, 10, 10, 4, sofaN.x + 26, 28, sofaN.z - 10, redMat, false);
    addBox(christmasGroup, 24, 3, 18, sofaW.x + 8, 24, sofaW.z + 42, redMat, false);

    // Gnomi rossi (Vetrina bianca SE, Vetrinetta SW, Ingresso ripiano inferiore)
    addBox(christmasGroup, 6, 12, 6, vetSE.x, 114, vetSE.z, redMat, false);
    addBox(christmasGroup, 5, 10, 5, vetSW.x + 12, 5, vetSW.z, redMat, false);
    addBox(christmasGroup, 5, 10, 5, consoleE.x, 13.5, consoleE.z, redMat, false);

    // Ingresso consolle: 2 mini-alberelli argentati
    const silverTree1 = new THREE.Mesh(new THREE.ConeGeometry(3.2, 11, 10), silverMat);
    silverTree1.position.set(consoleE.x, 47.2, consoleE.z - 6);
    christmasGroup.add(silverTree1);
    const silverTree2 = new THREE.Mesh(new THREE.ConeGeometry(2.6, 8.5, 10), silverMat);
    silverTree2.position.set(consoleE.x, 46.0, consoleE.z + 6);
    christmasGroup.add(silverTree2);

    group.add(christmasGroup);
  }

  function updateWallCutaway(sidesVisibility, mode = wallMode, ctx = null) {
    for (const p of wallPanels) {
      let isFront = false;
      if (mode === 'low') {
        isFront = true;
      } else if (mode === 'tall') {
        isFront = false;
      } else if (ctx && typeof ctx.isForeground === 'function') {
        isFront = Boolean(ctx.isForeground(p.midX, p.midZ));
      } else if (sidesVisibility) {
        isFront = sidesVisibility.south === false;
      }
      p.upperGroup.visible = !isFront;
      p.lowerCladding.scale.y = isFront ? (p.cutLowH / p.fullLowH) : 1;
      if (p === tvWallPanel) {
        tvBacklightWallGroup.visible = !isFront;
      }
    }
  }

  return { group, updateWallCutaway };
}
