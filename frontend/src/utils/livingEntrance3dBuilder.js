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

function getWalnutTexture() {
  const key = '__living_walnut__';
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(128, 256);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#3b2416';
  ctx.fillRect(0, 0, 128, 256);
  for (let x = 0; x < 128; x += 4) {
    ctx.fillStyle = x % 8 === 0 ? 'rgba(84, 52, 30, 0.35)' : 'rgba(28, 15, 9, 0.30)';
    ctx.fillRect(x, 0, 3, 256);
  }
  ctx.strokeStyle = 'rgba(110, 68, 38, 0.22)';
  ctx.lineWidth = 1.2;
  for (let i = 10; i < 128; i += 18) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.bezierCurveTo(i + 5, 85, i - 5, 175, i + 2, 256);
    ctx.stroke();
  }
  return finalizeTexture(canvas, key, 1, 1, true);
}

function getVelvetTexture() {
  const key = '__living_velvet__';
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(128, 128);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#172554';
  ctx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 2) {
    ctx.fillStyle = y % 4 === 0 ? 'rgba(59, 130, 246, 0.08)' : 'rgba(15, 23, 42, 0.14)';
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
  // Medaglione geometrico centrale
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
    // Sigillo grafico neutro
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
    // Paesaggio caldo mediterraneo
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

function buildFloorLamp(parent, x, z, poleMat, shadeMat, bulbColor, isOn, bri = 0.8, lightDist = 270, height = 104) {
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
  const walnutMat = new THREE.MeshStandardMaterial({ map: walnutTex, color: 0x5c3a21, roughness: 0.58 });
  const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x2a1a12, roughness: 0.62 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.42 });
  const pvcMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35 });
  const blackMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.45, metalness: 0.25 });
  const silverMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.28, metalness: 0.72 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xd4af37, roughness: 0.32, metalness: 0.78 });
  const bronzeMat = new THREE.MeshStandardMaterial({ color: 0x453226, roughness: 0.48, metalness: 0.45 });
  const navyVelvetMat = new THREE.MeshStandardMaterial({ map: getVelvetTexture(), color: 0x172554, roughness: 0.92 });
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

  function addWallPanel(svgX1, svgY1, svgX2, svgY2, sideOffsetX, sideOffsetZ, mat, hasTealTrim = false, attachUpperFn = null) {
    const p1 = svgToWorld3D(svgX1, svgY1);
    const p2 = svgToWorld3D(svgX2, svgY2);
    const dx = p2.x - p1.x;
    const dz = p2.z - p1.z;
    const len = Math.hypot(dx, dz);
    if (len < 1) return null;

    const midX = (p1.x + p2.x) / 2 + sideOffsetX;
    const midZ = (p1.z + p2.z) / 2 + sideOffsetZ;
    const rotY = -Math.atan2(dz, dx);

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

    const meta = { midX, midZ, upperGroup, lowerCladding, fullLowH: FULL_LOW_H, cutLowH: CUT_LOW_H };
    wallPanels.push(meta);
    return meta;
  }

  // Ingresso — Verde Ottanio (#0a4c56)
  addWallPanel(390, 665, 390, 680, 4.4, 0, tealWallMat, true);
  addWallPanel(390, 738, 390, 768, 4.4, 0, tealWallMat, true);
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
    ug.add(sp);
  });

  // Salone Est TV — Verde Ottanio (#0a4c56)
  addWallPanel(538, 834, 538, 1010, -4.2, 0, tealWallMat, true);

  // Salone Nord, Ovest, Sud, Sud-Est & Rientranza — Bianco Caldo (#f3f1eb)
  addWallPanel(235, 768, 390, 768, 0, 4.2, warmWhiteMat, false);
  addWallPanel(235, 768, 235, 1222, 4.2, 0, warmWhiteMat, false, (ug) => {
    // 3 quadri floreali sopra il divano (lato Nord Ovest)
    addFramedArt(ug, 20, 24, -145, 96, 1.4, 0, 'floral', goldMat);
    addFramedArt(ug, 20, 24, -110, 96, 1.4, 0, 'floral', goldMat);
    addFramedArt(ug, 20, 24, -75, 96, 1.4, 0, 'floral', goldMat);
    // 3 quadri paesaggistici a scalare sopra la credenza antica (lato Sud Ovest)
    addFramedArt(ug, 26, 20, 72, 92, 1.4, 0, 'landscape', goldMat);
    addFramedArt(ug, 28, 22, 114, 100, 1.4, 0, 'landscape', goldMat);
    addFramedArt(ug, 24, 18, 152, 94, 1.4, 0, 'landscape', goldMat);
  });
  addWallPanel(235, 1222, 335, 1222, 0, -4.2, warmWhiteMat, false, (ug) => {
    addFramedArt(ug, 22, 16, -24, 98, 1.4, 0, 'landscape', goldMat);
    addFramedArt(ug, 22, 16, 8, 98, 1.4, 0, 'landscape', goldMat);
  });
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
  // 2. SERRAMENTI & TENDE
  // =========================================================================
  // Porta blindata Ovest (x=390, y=680..738) + Sensore Shelly #60
  const entDoorPos = svgToWorld3D(390, 680);
  const doorPivot = new THREE.Group();
  doorPivot.position.set(entDoorPos.x + 2, 0, entDoorPos.z);
  doorPivot.rotation.y = pin60?.isOpen ? -0.35 : 0;
  addBox(doorPivot, 4.5, 108, 58, 0, 54, 29, walnutMat);
  addBox(doorPivot, 6.2, 110, 3, 0, 55, 1.5, bronzeMat, false);
  addBox(doorPivot, 6.2, 110, 3, 0, 55, 56.5, bronzeMat, false);
  addBox(doorPivot, 6.2, 3, 58, 0, 108.5, 29, bronzeMat, false);
  addBox(doorPivot, 7, 2.2, 9, 2.5, 48, 50, silverMat, false);
  // Sensore Shelly BLU Door/Window (#60)
  addBox(doorPivot, 3.2, 7.5, 2.8, 3.2, 98, 50, whiteMat, false);
  group.add(doorPivot);

  // Portale Corridoio (y=665, x=392..452) con sopraluce satinato
  const corrPortal = svgToWorld3D(422, 665);
  addBox(group, 60, 26, 5, corrPortal.x, 121, corrPortal.z, frostedGlassMat, false);
  addBox(group, 4, 134, 6, corrPortal.x - 29, 67, corrPortal.z, darkWoodMat, false);
  addBox(group, 4, 134, 6, corrPortal.x + 29, 67, corrPortal.z, darkWoodMat, false);
  addBox(group, 62, 4, 6, corrPortal.x, 108, corrPortal.z, darkWoodMat, false);

  // Porta Cucina lato Salone (x=538, y=766..834)
  const kitDoor = svgToWorld3D(538, 800);
  addBox(group, 5, 26, 68, kitDoor.x, 121, kitDoor.z, frostedGlassMat, false);
  addBox(group, 6, 134, 4, kitDoor.x, 67, kitDoor.z - 33, darkWoodMat, false);
  addBox(group, 6, 134, 4, kitDoor.x, 67, kitDoor.z + 33, darkWoodMat, false);
  addBox(group, 6, 4, 70, kitDoor.x, 108, kitDoor.z, darkWoodMat, false);

  // Finestra doppia Sud Salone (y=1222, x=335..485)
  const sWin = svgToWorld3D(410, 1222);
  addBox(group, 150, 58, 4, sWin.x, 82, sWin.z, glassMat, false);
  addBox(group, 152, 4, 7, sWin.x, 53, sWin.z, pvcMat, false);
  addBox(group, 152, 4, 7, sWin.x, 111, sWin.z, pvcMat, false);
  addBox(group, 4, 60, 7, sWin.x, 82, sWin.z, pvcMat, false);
  // Tende velate e tendaggi laterali ottanio
  addBox(group, 126, 116, 1.5, sWin.x, 58, sWin.z - 6, sheerCurtainMat, false);
  addBox(group, 20, 118, 5, sWin.x - 74, 59, sWin.z - 7, tealDrapeMat, false);
  addBox(group, 20, 118, 5, sWin.x + 74, 59, sWin.z - 7, tealDrapeMat, false);

  // Nuova Porta-Finestra Sud Rientranza (y=1112, x=558..624)
  const rDoor = svgToWorld3D(591, 1112);
  addBox(group, 66, 108, 4, rDoor.x, 54, rDoor.z, glassMat, false);
  addBox(group, 68, 4, 7, rDoor.x, 108, rDoor.z, pvcMat, false);
  addBox(group, 4, 108, 7, rDoor.x - 32, 54, rDoor.z, pvcMat, false);
  addBox(group, 4, 108, 7, rDoor.x + 32, 54, rDoor.z, pvcMat, false);
  addBox(group, 3, 108, 7, rDoor.x, 54, rDoor.z, pvcMat, false);
  addBox(group, 68, 22, 10, rDoor.x, 119, rDoor.z, pvcMat, false); // Cassonetto tapparella
  addBox(group, 2, 7, 3, rDoor.x + 3, 50, rDoor.z - 3, whiteMat, false); // Maniglia
  addBox(group, 60, 112, 1.4, rDoor.x, 56, rDoor.z - 5, sheerCurtainMat, false);

  // =========================================================================
  // 3. INGRESSO — ARREDI & DISPOSITIVI BASE NEUTRO
  // =========================================================================
  // Ovest: quadretto ulivo, medaglione verde, portaombrelli ceramica verde
  const entWestS = svgToWorld3D(398, 750);
  addFramedArt(group, 14, 18, entWestS.x, 62, entWestS.z, Math.PI / 2, 'olive', goldMat);
  const entWestN = svgToWorld3D(402, 676);
  const umbStand = new THREE.Mesh(
    new THREE.CylinderGeometry(6, 5, 28, 14),
    new THREE.MeshStandardMaterial({ color: 0x059669, roughness: 0.25 })
  );
  umbStand.position.set(entWestN.x, 14, entWestN.z);
  group.add(umbStand);

  // Nord: tavolino ovale nero 2 ripiani + Nest (#16) + Iliadbox + Hue Bridge
  const consoleN = svgToWorld3D(470, 682);
  addBox(group, 34, 2, 18, consoleN.x, 22, consoleN.z, blackMat);
  addBox(group, 36, 2, 20, consoleN.x, 48, consoleN.z, blackMat);
  for (const lx of [-13, 13]) {
    for (const lz of [-6, 6]) {
      addBox(group, 1.8, 48, 1.8, consoleN.x + lx, 24, consoleN.z + lz, blackMat);
    }
  }
  // Nest Salone (#16) charcoal
  const nestMat = new THREE.MeshStandardMaterial({
    color: 0x1f2937,
    emissive: pin16?.isOn ? 0x38bdf8 : 0x000000,
    emissiveIntensity: pin16?.isOn ? 0.5 : 0
  });
  const nestMesh = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.8, 2.6, 16), nestMat);
  nestMesh.position.set(consoleN.x - 9, 24.3, consoleN.z);
  group.add(nestMesh);
  // Iliadbox rotonda bianca
  const iliad = new THREE.Mesh(new THREE.CylinderGeometry(6.2, 6.2, 3.2, 18), whiteMat);
  iliad.position.set(consoleN.x + 2, 24.6, consoleN.z - 1);
  group.add(iliad);
  // Philips Hue Bridge
  addBox(group, 7.5, 2.0, 7.5, consoleN.x + 11, 24.0, consoleN.z + 2, whiteMat);
  addBox(group, 4.0, 0.8, 0.8, consoleN.x + 11, 25.1, consoleN.z + 4.5, new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 1.5 }), false);
  // Vasi orientali sopra
  const vaseYellow = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.2, 11, 12), new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.3 }));
  vaseYellow.position.set(consoleN.x - 8, 54.5, consoleN.z);
  group.add(vaseYellow);
  const vaseTerra = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.8, 9, 12), new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.4 }));
  vaseTerra.position.set(consoleN.x + 9, 53.5, consoleN.z);
  group.add(vaseTerra);

  // Calorifero 5 elementi Ingresso (#40) + Telecamera Salone (#17)
  const radEnt = svgToWorld3D(504, 675);
  for (let i = 0; i < 5; i++) {
    addBox(group, 3.4, 34, 7, radEnt.x - 8 + i * 4.2, 24, radEnt.z, whiteMat);
  }
  const camPos = svgToWorld3D(495, 677);
  const camGrp = new THREE.Group();
  camGrp.position.set(camPos.x, 82, camPos.z);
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

  // Consolle slim Est nera con piano marmo bianco + Foo Dog turchesi
  const consoleE = svgToWorld3D(525, 724);
  addBox(group, 18, 44, 58, consoleE.x, 22, consoleE.z, blackMat);
  addBox(group, 19.5, 2.5, 60, consoleE.x, 45.2, consoleE.z, whiteMat);
  const fooMat = new THREE.MeshStandardMaterial({ color: 0x0d9488, roughness: 0.28 });
  addBox(group, 5, 9, 6, consoleE.x, 51, consoleE.z - 16, fooMat, false);
  addBox(group, 5, 9, 6, consoleE.x, 51, consoleE.z + 16, fooMat, false);

  // =========================================================================
  // 4. SALONE — ARREDI & DISPOSITIVI BASE NEUTRO
  // =========================================================================
  // Libreria Nord 2 campate noce + ripiani cristallo
  const libN = svgToWorld3D(332, 785);
  addBox(group, 108, 122, 24, libN.x, 61, libN.z, darkWoodMat);
  addBox(group, 102, 2, 22, libN.x, 30, libN.z + 1, clearGlassMat, false);
  addBox(group, 102, 2, 22, libN.x, 62, libN.z + 1, clearGlassMat, false);
  addBox(group, 102, 2, 22, libN.x, 94, libN.z + 1, clearGlassMat, false);
  // Vaso blu cobalto in alto a destra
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

  // Divano ad L velluto blu navy
  const sofaW = svgToWorld3D(275, 899);
  addBox(group, 66, 28, 166, sofaW.x, 14, sofaW.z, navyVelvetMat);
  addBox(group, 16, 56, 166, sofaW.x - 25, 28, sofaW.z, navyVelvetMat);
  const sofaN = svgToWorld3D(308, 839);
  addBox(group, 132, 28, 62, sofaN.x, 14, sofaN.z, navyVelvetMat);
  addBox(group, 132, 56, 14, sofaN.x, 28, sofaN.z - 24, navyVelvetMat);

  // Tavolino rotondo marmo/vetro nero mosaico
  const cTable = svgToWorld3D(356, 928);
  const cTop = new THREE.Mesh(
    new THREE.CylinderGeometry(23, 23, 2.8, 24),
    new THREE.MeshStandardMaterial({ map: getBlackMarbleMosaicTexture(), roughness: 0.22, metalness: 0.25 })
  );
  cTop.position.set(cTable.x, 30.6, cTable.z);
  group.add(cTop);
  addBox(group, 32, 29, 3, cTable.x, 14.5, cTable.z, blackMat);
  addBox(group, 3, 29, 32, cTable.x, 14.5, cTable.z, blackMat);

  // Pouf rotondo blu navy
  const pouf = svgToWorld3D(336, 992);
  const poufMesh = new THREE.Mesh(new THREE.CylinderGeometry(18, 17, 30, 20), navyVelvetMat);
  poufMesh.position.set(pouf.x, 15, pouf.z);
  poufMesh.castShadow = true;
  group.add(poufMesh);

  // Tavolino piccolo tondo nero 2 ripiani
  const sTable = svgToWorld3D(258, 998);
  const st1 = new THREE.Mesh(new THREE.CylinderGeometry(12.5, 12.5, 2, 16), blackMat);
  st1.position.set(sTable.x, 20, sTable.z);
  group.add(st1);
  const st2 = new THREE.Mesh(new THREE.CylinderGeometry(13, 13, 2, 16), blackMat);
  st2.position.set(sTable.x, 40, sTable.z);
  group.add(st2);
  addBox(group, 2, 40, 2, sTable.x, 20, sTable.z, blackMat);

  // Grande credenza antica noce scuro + Lampada Tiffany (#26)
  const cred = svgToWorld3D(256, 1098);
  addBox(group, 32, 68, 148, cred.x, 34, cred.z, walnutMat);
  addBox(group, 34, 3, 150, cred.x, 68.5, cred.z, darkWoodMat);
  // Lampada Tiffany (#26) sul lato Sud della credenza
  const tiffPos = svgToWorld3D(258, 1152);
  const tiffBase = new THREE.Mesh(new THREE.CylinderGeometry(4, 6, 18, 12), bronzeMat);
  tiffBase.position.set(tiffPos.x, 78, tiffPos.z);
  group.add(tiffBase);
  const tiffOn = Boolean(pin26?.isOn);
  const tiffBri = Math.max(0.2, Math.min(1, (Number(pin26?.brightness) || 75) / 100));
  const tiffShade = new THREE.Mesh(
    new THREE.ConeGeometry(12, 12, 12, 1, true),
    new THREE.MeshStandardMaterial({
      map: getTiffanyTexture(),
      emissive: tiffOn ? new THREE.Color(pin26?.colorHex || '#f59e0b') : new THREE.Color(0x000000),
      emissiveIntensity: tiffOn ? (0.9 + tiffBri * 0.7) : 0,
      side: THREE.DoubleSide,
      roughness: 0.35
    })
  );
  tiffShade.position.set(tiffPos.x, 91, tiffPos.z);
  group.add(tiffShade);
  if (tiffOn) {
    addPointLightWithHalo(group, tiffPos.x, 94, tiffPos.z, pin26?.colorHex || '#f59e0b', 7.5 + tiffBri * 10, 265, 38, 0.34);
  }

  // Vetrinetta alta a colonna in cristallo SW + pothos in cima
  const vetSW = svgToWorld3D(254, 1202);
  addBox(group, 24, 112, 24, vetSW.x, 56, vetSW.z, clearGlassMat, false);
  addBox(group, 25, 4, 25, vetSW.x, 2, vetSW.z, darkWoodMat);
  addBox(group, 25, 4, 25, vetSW.x, 112, vetSW.z, darkWoodMat);
  const pothos = new THREE.Mesh(
    new THREE.SphereGeometry(9, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.85 })
  );
  pothos.position.set(vetSW.x, 119, vetSW.z);
  group.add(pothos);

  // Calorifero Sud Salone (#33)
  const radSal = svgToWorld3D(410, 1214);
  for (let i = 0; i < 9; i++) {
    addBox(group, 6.2, 34, 7, radSal.x - 32 + i * 8, 24, radSal.z, whiteMat);
  }

  // Tavolo antico rettangolare in noce con piano in cristallo + 6 sedie (piano libero!)
  const dTable = svgToWorld3D(386, 1132);
  addBox(group, 140, 3.2, 70, dTable.x, 57, dTable.z, clearGlassMat);
  addBox(group, 142, 2.2, 72, dTable.x, 55, dTable.z, walnutMat);
  addBox(group, 16, 54, 48, dTable.x - 42, 27, dTable.z, walnutMat);
  addBox(group, 16, 54, 48, dTable.x + 42, 27, dTable.z, walnutMat);
  for (const cxOff of [-44, 0, 44]) {
    for (const czOff of [-44, 44]) {
      const ch = new THREE.Group();
      ch.position.set(dTable.x + cxOff, 0, dTable.z + czOff);
      addBox(ch, 20, 4, 20, 0, 32, 0, walnutMat);
      addBox(ch, 18, 32, 3, 0, 48, czOff < 0 ? -9 : 9, walnutMat);
      addBox(ch, 18, 30, 18, 0, 15, 0, darkWoodMat);
      group.add(ch);
    }
  }

  // Vetrina bianca Sud-Est a 2 colonne
  const vetSE = svgToWorld3D(521, 1166);
  addBox(group, 28, 108, 76, vetSE.x, 54, vetSE.z, whiteMat);
  addBox(group, 29, 3, 78, vetSE.x, 108, vetSE.z, whiteMat);
  addBox(group, 2, 104, 28, vetSE.x - 14, 54, vetSE.z - 20, clearGlassMat, false);
  addBox(group, 2, 104, 28, vetSE.x - 14, 54, vetSE.z + 20, clearGlassMat, false);
  // Vaso terracotta + turchese in cima
  const vt1 = new THREE.Mesh(new THREE.CylinderGeometry(4, 3, 12, 12), new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.45 }));
  vt1.position.set(vetSE.x, 115, vetSE.z - 16);
  group.add(vt1);
  const vt2 = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 4.5, 14, 12), new THREE.MeshStandardMaterial({ color: 0x0d9488, roughness: 0.3 }));
  vt2.position.set(vetSE.x, 116, vetSE.z + 18);
  group.add(vt2);

  // Centro Soffitto — Lampadario Giunone (Pin #21, Murano Rezzonico 6 Luci)
  const giuPos = svgToWorld3D(386, 965);
  const giu = new THREE.Group();
  giu.position.set(giuPos.x, 0, giuPos.z);
  const milkyMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.2, metalness: 0.05 });
  const smokeMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.25, metalness: 0.3 });
  const chain = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 24, 8), silverMat);
  chain.position.y = 125;
  giu.add(chain);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(5, 7, 26, 12), milkyMat);
  stem.position.y = 104;
  giu.add(stem);
  const bulbsMeta = Array.isArray(pin21?.hueBulbs) ? pin21.hueBulbs : [];
  let litCount = 0;
  let briSum = 0;
  const giuColor = pin21?.colorHex || '#fde047';
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    const armX = Math.cos(angle) * 24;
    const armZ = Math.sin(angle) * 24;
    const bMeta = bulbsMeta[i];
    const bOn = bMeta ? Boolean(bMeta.isOn) : Boolean(pin21?.isOn);
    const bCol = bMeta?.colorHex || giuColor;
    if (bOn) {
      litCount += 1;
      briSum += Math.max(0.2, Math.min(1, (Number(bMeta?.brightness ?? pin21?.brightness) || 85) / 100));
    }
    const arm = new THREE.Mesh(new THREE.BoxGeometry(24, 2.2, 2.2), milkyMat);
    arm.position.set(armX / 2, 100, armZ / 2);
    arm.rotation.y = -angle;
    giu.add(arm);
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 2.2, 4, 10), smokeMat);
    cup.position.set(armX, 102, armZ);
    giu.add(cup);
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(2.6, 10, 8),
      new THREE.MeshStandardMaterial({
        color: bOn ? bCol : 0xe2e8f0,
        emissive: bOn ? bCol : 0x000000,
        emissiveIntensity: bOn ? 1.8 : 0
      })
    );
    bulb.position.set(armX, 106, armZ);
    giu.add(bulb);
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

  // Parete TV Est (x=538, y=856..976)
  const tvUnit = svgToWorld3D(514, 916);
  addBox(group, 36, 52, 116, tvUnit.x, 26, tvUnit.z, walnutMat);
  const tvIsOn = Boolean(pin52?.isOn);
  const tvMesh = new THREE.Group();
  tvMesh.position.set(tvUnit.x + 14, 82, tvUnit.z);
  addBox(tvMesh, 3.5, 52, 92, 0, 0, 0, blackMat);
  addBox(tvMesh, 0.8, 48, 88, -2, 0, 0, new THREE.MeshStandardMaterial({
    map: getTvScreenTexture(tvIsOn),
    emissive: tvIsOn ? 0x1e3a8a : 0x000000,
    emissiveIntensity: tvIsOn ? 0.55 : 0
  }), false);
  group.add(tvMesh);
  // Samsung Soundbar (#50)
  addBox(group, 8, 5.5, 62, tvUnit.x - 4, 54.8, tvUnit.z, blackMat);
  // Google TV Streamer (#24) & Hue Sync Box (#49)
  addBox(group, 8, 2.6, 12, tvUnit.x - 2, 53.3, tvUnit.z + 36, whiteMat);
  addBox(group, 9, 3.2, 14, tvUnit.x - 2, 53.6, tvUnit.z + 48, blackMat);
  // Retroilluminazione Ambilight TV 1 (#23 Nord) & TV 2 (#25 Sud)
  if (pin23?.isOn) {
    const c23 = pin23.colorHex || '#a855f7';
    addPointLightWithHalo(group, tvUnit.x + 18, 82, tvUnit.z - 32, c23, 8.5, 220, 44, 0.34);
  }
  if (pin25?.isOn) {
    const c25 = pin25.colorHex || '#a855f7';
    addPointLightWithHalo(group, tvUnit.x + 18, 82, tvUnit.z + 32, c25, 8.5, 220, 44, 0.34);
  }

  // Rientranza Sud-Est (x=538..640, y=1010..1112)
  const rugPos = svgToWorld3D(588, 1068);
  const rugMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(76, 56),
    new THREE.MeshStandardMaterial({ map: getPersianRugTexture(), roughness: 0.96, side: THREE.DoubleSide })
  );
  rugMesh.rotation.x = -Math.PI / 2;
  rugMesh.position.set(rugPos.x, 0.8, rugPos.z);
  group.add(rugMesh);

  // Libreria angolare ad L industriale (telaio nero + ripiani legno)
  const recLib = svgToWorld3D(616, 1034);
  addBox(group, 40, 122, 18, recLib.x, 61, recLib.z - 12, blackMat);
  addBox(group, 18, 122, 38, recLib.x + 11, 61, recLib.z + 4, blackMat);
  for (let s = 1; s <= 5; s++) {
    addBox(group, 38, 2, 16, recLib.x, s * 22, recLib.z - 12, walnutMat, false);
  }

  // Mobiletto + Stampante Pantum P2500W (#43)
  const printPos = svgToWorld3D(626, 1085);
  addBox(group, 18, 42, 26, printPos.x, 21, printPos.z, walnutMat);
  addBox(group, 16, 14, 22, printPos.x, 49, printPos.z, blackMat);
  addBox(group, 12, 2, 16, printPos.x - 3, 44, printPos.z, whiteMat, false);
  const printLed = new THREE.MeshStandardMaterial({
    color: pin43?.online !== false ? 0x10b981 : 0xf59e0b,
    emissive: pin43?.online !== false ? 0x10b981 : 0xf59e0b,
    emissiveIntensity: 1.4
  });
  addBox(group, 1.5, 1.5, 2, printPos.x - 8, 53, printPos.z + 7, printLed, false);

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

    // Albero di Natale innevato Twinkly (#51, cx=512, cy=1036)
    const treePos = svgToWorld3D(512, 1036);
    const treeG = new THREE.Group();
    treeG.position.set(treePos.x, 0, treePos.z);

    // Gonna soffice bianca a terra
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(20, 22, 1.6, 18), whiteMat);
    skirt.position.y = 0.8;
    treeG.add(skirt);

    const pineMat = new THREE.MeshStandardMaterial({ color: 0x064e3b, roughness: 0.88 });
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.92 });
    const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35, metalness: 0.15 });
    const tiers = [
      [21, 30, 18],
      [17, 26, 40],
      [13, 22, 60],
      [8.5, 18, 78]
    ];
    for (const [r, h, y] of tiers) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 14), pineMat);
      cone.position.y = y;
      cone.castShadow = true;
      treeG.add(cone);
      const snowCap = new THREE.Mesh(new THREE.ConeGeometry(r * 0.72, h * 0.42, 14), snowMat);
      snowCap.position.y = y + h * 0.28;
      treeG.add(snowCap);
    }
    // Fiocco rosso in cima
    addBox(treeG, 10, 6, 4, 0, 92, 0, redMat, false);
    // Binario nero sospeso + trenino rosso
    const track = new THREE.Mesh(new THREE.TorusGeometry(18, 0.7, 8, 24), blackMat);
    track.rotation.x = Math.PI / 2;
    track.position.y = 32;
    treeG.add(track);
    addBox(treeG, 6, 4, 3.5, 18, 34, 0, redMat, false);
    // Pacchi regalo alla base
    addBox(treeG, 8, 7, 8, -12, 3.5, 10, redMat);
    addBox(treeG, 7, 6, 7, 10, 3, 12, goldMat);
    addBox(treeG, 6, 9, 6, -4, 4.5, -14, new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.4 }));
    // Renna luminosa dorata accanto
    addBox(christmasGroup, 9, 14, 16, treePos.x - 26, 11, treePos.z + 8, goldMat);
    // Lucine LED Twinkly (#51)
    const treeOn = Boolean(pin51?.isOn);
    if (treeOn) {
      const tCol = pin51?.colorHex || '#10b981';
      const ledColors = [tCol, '#fde047', '#ef4444', '#38bdf8'];
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 6;
        const y = 14 + i * 4.5;
        const rad = 19 * (1 - i / 19);
        const led = new THREE.Mesh(
          new THREE.SphereGeometry(1.1, 6, 6),
          new THREE.MeshStandardMaterial({
            color: ledColors[i % ledColors.length],
            emissive: ledColors[i % ledColors.length],
            emissiveIntensity: 1.8
          })
        );
        led.position.set(Math.cos(a) * rad, y, Math.sin(a) * rad);
        treeG.add(led);
      }
      addPointLightWithHalo(christmasGroup, treePos.x, 54, treePos.z, '#fde68a', 12, 280, 62, 0.36);
    }
    christmasGroup.add(treeG);

    // Credenza antica Ovest: manto innevato + villaggio natalizio
    addBox(christmasGroup, 26, 1.8, 118, cred.x, 70.5, cred.z - 12, snowMat, false);
    for (let i = 0; i < 3; i++) {
      addBox(christmasGroup, 8, 9, 8, cred.x, 75, cred.z - 34 + i * 26, new THREE.MeshStandardMaterial({ color: 0xfef3c7, emissive: 0xf59e0b, emissiveIntensity: 0.4 }), false);
    }

    // Cassapanca TV Est: ghirlanda + 2 Schiaccianoci
    addBox(christmasGroup, 5, 5, 92, tvUnit.x - 16, 51, tvUnit.z, pineMat, false);
    addBox(christmasGroup, 4, 13, 4, tvUnit.x - 14, 58, tvUnit.z - 42, redMat, false);
    addBox(christmasGroup, 4, 13, 4, tvUnit.x - 14, 58, tvUnit.z + 42, redMat, false);

    // Tavolo da pranzo: centrotavola natalizio
    addBox(christmasGroup, 28, 4, 12, dTable.x, 60.5, dTable.z, pineMat, false);
    addBox(christmasGroup, 4, 4, 4, dTable.x, 63, dTable.z, redMat, false);

    // Divano blu navy: 2 cuscini rossi + plaid piegato
    addBox(christmasGroup, 10, 10, 4, sofaN.x - 24, 34, sofaN.z - 10, redMat, false);
    addBox(christmasGroup, 10, 10, 4, sofaN.x + 26, 34, sofaN.z - 10, redMat, false);
    addBox(christmasGroup, 24, 3, 18, sofaW.x + 8, 30, sofaW.z + 42, redMat, false);

    // Gnomi rossi (Vetrina bianca SE, Vetrinetta SW, Ingresso ripiano inferiore)
    addBox(christmasGroup, 6, 12, 6, vetSE.x, 114, vetSE.z, redMat, false);
    addBox(christmasGroup, 5, 10, 5, vetSW.x + 12, 5, vetSW.z, redMat, false);
    addBox(christmasGroup, 5, 10, 5, consoleE.x, 10, consoleE.z, redMat, false);

    // Ingresso consolle: 2 mini-alberelli argentati
    const silverTree1 = new THREE.Mesh(new THREE.ConeGeometry(3.2, 11, 10), silverMat);
    silverTree1.position.set(consoleE.x, 52, consoleE.z - 6);
    christmasGroup.add(silverTree1);
    const silverTree2 = new THREE.Mesh(new THREE.ConeGeometry(2.6, 8.5, 10), silverMat);
    silverTree2.position.set(consoleE.x, 50.8, consoleE.z + 6);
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
    }
  }

  return { group, updateWallCutaway };
}
