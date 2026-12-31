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
  const key = '__corridor_halo__';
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
  const key = '__corridor_walnut__';
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(128, 256);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#4b2d1c';
  ctx.fillRect(0, 0, 128, 256);
  for (let x = 0; x < 128; x += 4) {
    ctx.fillStyle = x % 8 === 0 ? 'rgba(92, 58, 34, 0.32)' : 'rgba(30, 16, 10, 0.28)';
    ctx.fillRect(x, 0, 3, 256);
  }
  ctx.strokeStyle = 'rgba(120, 74, 42, 0.20)';
  ctx.lineWidth = 1.2;
  for (let i = 10; i < 128; i += 20) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.bezierCurveTo(i + 4, 85, i - 4, 175, i + 2, 256);
    ctx.stroke();
  }
  return finalizeTexture(canvas, key, 1, 1, true);
}

function getPosterTexture(kind = 'cannes') {
  const key = `__corridor_poster_${kind}__`;
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(128, 176);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  if (kind === 'cannes') {
    const sky = ctx.createLinearGradient(0, 0, 0, 120);
    sky.addColorStop(0, '#0ea5e9');
    sky.addColorStop(0.55, '#bae6fd');
    sky.addColorStop(1, '#fde68a');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 128, 176);
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(0, 104, 128, 42);
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(0, 134, 128, 14);
    ctx.fillStyle = '#faf6ee';
    ctx.fillRect(0, 144, 128, 32);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 22px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('CANNES', 64, 166);
    // Palma stilizzata
    ctx.fillStyle = '#065f46';
    ctx.beginPath();
    ctx.arc(28, 56, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#78350f';
    ctx.fillRect(25, 68, 6, 66);
  } else if (kind === 'antibes') {
    const sky = ctx.createLinearGradient(0, 0, 0, 120);
    sky.addColorStop(0, '#1d4ed8');
    sky.addColorStop(0.6, '#7dd3fc');
    sky.addColorStop(1, '#fef08a');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 128, 176);
    ctx.fillStyle = '#0369a1';
    ctx.fillRect(0, 96, 128, 48);
    ctx.fillStyle = '#d97706';
    ctx.beginPath();
    ctx.moveTo(0, 118);
    ctx.quadraticCurveTo(50, 92, 128, 122);
    ctx.lineTo(128, 146);
    ctx.lineTo(0, 146);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#faf6ee';
    ctx.fillRect(0, 144, 128, 32);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 20px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('ANTIBES', 64, 166);
  } else if (kind === 'floral') {
    ctx.fillStyle = '#f5f0e6';
    ctx.fillRect(0, 0, 128, 176);
    ctx.strokeStyle = '#15803d';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(64, 152);
    ctx.quadraticCurveTo(54, 100, 62, 56);
    ctx.moveTo(64, 152);
    ctx.quadraticCurveTo(84, 106, 90, 68);
    ctx.stroke();
    for (const [col, x, y, r] of [['#e11d48', 60, 56, 16], ['#f59e0b', 88, 68, 13], ['#fb7185', 44, 82, 12], ['#facc15', 74, 92, 11]]) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'blue_violet') {
    const grad = ctx.createLinearGradient(0, 0, 128, 176);
    grad.addColorStop(0, '#1e3a8a');
    grad.addColorStop(0.5, '#6d28d9');
    grad.addColorStop(1, '#312e81');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 176);
    ctx.fillStyle = 'rgba(224,231,255,0.45)';
    ctx.beginPath();
    ctx.arc(64, 84, 34, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Paesaggio impressionista (cornice argento)
    const sky = ctx.createLinearGradient(0, 0, 0, 92);
    sky.addColorStop(0, '#93c5fd');
    sky.addColorStop(1, '#fef9c3');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 128, 92);
    ctx.fillStyle = '#4d7c0f';
    ctx.beginPath();
    ctx.moveTo(0, 112);
    ctx.quadraticCurveTo(40, 74, 86, 98);
    ctx.quadraticCurveTo(110, 82, 128, 96);
    ctx.lineTo(128, 176);
    ctx.lineTo(0, 176);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#60a5fa';
    ctx.fillRect(0, 128, 128, 48);
  }

  return finalizeTexture(canvas, key, 1, 1, false);
}

function getCopperPlateTexture() {
  const key = '__corridor_copper_plate__';
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(128, 128);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  grad.addColorStop(0, '#f59e0b');
  grad.addColorStop(0.55, '#b45309');
  grad.addColorStop(0.82, '#78350f');
  grad.addColorStop(1, '#d97706');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(254, 243, 199, 0.5)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(64, 64, 46, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(64, 64, 28, 0, Math.PI * 2);
  ctx.stroke();
  return finalizeTexture(canvas, key, 1, 1, false);
}

function getRibbedOpalTexture() {
  const key = '__corridor_ribbed_opal__';
  if (_texCache.has(key)) return _texCache.get(key);
  const canvas = makeCanvas(128, 64);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 128, 64);
  for (let x = 0; x < 128; x += 8) {
    ctx.fillStyle = x % 16 === 0 ? 'rgba(203, 213, 225, 0.45)' : 'rgba(255, 255, 255, 0.7)';
    ctx.fillRect(x, 0, 4, 64);
  }
  return finalizeTexture(canvas, key, 2, 1, true);
}

function addBox(parent, w, h, d, x, y, z, mat, castShadow = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function addPointLightWithHalo(parent, x, y, z, colorHex, intensity, distance, haloSize = 44, haloOpacity = 0.34) {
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

function addFramedArt(parent, w, h, x, y, z, rotY, kind, frameMat) {
  const frame = new THREE.Group();
  frame.position.set(x, y, z);
  frame.rotation.y = rotY;
  addBox(frame, w + 3, h + 3, 1.4, 0, 0, 0, frameMat, false);
  const artMat = new THREE.MeshStandardMaterial({
    map: getPosterTexture(kind),
    color: 0xffffff,
    roughness: 0.7
  });
  addBox(frame, w, h, 0.6, 0, 0, 0.85, artMat, false);
  parent.add(frame);
  return frame;
}

function findPin(pins, num) {
  return pins.find((p) => Number(p.pin) === num) || null;
}

function buildOpalPlafoniera(parent, svgX, svgY, pin, fallbackHex, distance) {
  const pos = svgToWorld3D(svgX, svgY);
  const isOn = Boolean(pin?.isOn);
  const bri = isOn ? Math.max(0.2, Math.min(1, (Number(pin?.brightness) || 85) / 100)) : 0;
  const colHex = pin?.colorHex || fallbackHex;

  const g = new THREE.Group();
  g.position.set(pos.x, 0, pos.z);

  const ringMat = new THREE.MeshStandardMaterial({ color: 0xb8860b, roughness: 0.35, metalness: 0.72 });
  const baseRing = new THREE.Mesh(new THREE.CylinderGeometry(12.5, 13.0, 2.2, 24), ringMat);
  baseRing.position.y = 135.5;
  g.add(baseRing);

  // Vetro opale rigato scolpito con LatheGeometry
  const prof = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(6.5, 0.5),
    new THREE.Vector2(10.8, 2.8),
    new THREE.Vector2(12.2, 6.2),
    new THREE.Vector2(11.6, 7.6)
  ];
  const glassGeom = new THREE.LatheGeometry(prof, 24);
  const glassMat = new THREE.MeshStandardMaterial({
    map: getRibbedOpalTexture(),
    color: 0xffffff,
    emissive: isOn ? new THREE.Color(colHex) : new THREE.Color(0x000000),
    emissiveIntensity: isOn ? (0.85 + bri * 1.15) : 0,
    roughness: 0.32,
    side: THREE.DoubleSide
  });
  const glassMesh = new THREE.Mesh(glassGeom, glassMat);
  glassMesh.position.y = 127.6;
  g.add(glassMesh);

  parent.add(g);

  if (isOn) {
    addPointLightWithHalo(
      parent,
      pos.x,
      121,
      pos.z,
      colHex,
      8.0 + bri * 12.5,
      distance,
      46 + bri * 22,
      0.24 + bri * 0.22
    );
  }
}

function buildWroughtIronChandelier(parent, svgX, svgY, pin, fallbackHex, distance) {
  const pos = svgToWorld3D(svgX, svgY);
  const isOn = Boolean(pin?.isOn);
  const bri = isOn ? Math.max(0.2, Math.min(1, (Number(pin?.brightness) || 85) / 100)) : 0;
  const colHex = pin?.colorHex || fallbackHex;

  const g = new THREE.Group();
  g.position.set(pos.x, 0, pos.z);

  const ironMat = new THREE.MeshStandardMaterial({ color: 0x26211f, roughness: 0.48, metalness: 0.72 });
  const crystalMat = new THREE.MeshStandardMaterial({
    color: 0xe0f2fe,
    emissive: isOn ? new THREE.Color(colHex) : new THREE.Color(0x000000),
    emissiveIntensity: isOn ? (0.25 + bri * 0.45) : 0,
    transparent: true,
    opacity: 0.72,
    roughness: 0.1,
    metalness: 0.2
  });

  // Rosone e catena
  const canopy = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 5.2, 3, 14), ironMat);
  canopy.position.y = 135.8;
  g.add(canopy);
  const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 18, 8), ironMat);
  chain.position.y = 126;
  g.add(chain);

  // Gabbia barocca a 6 volute S-scroll (CatmullRomCurve3 + TubeGeometry)
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(ca * 2.2, 118, sa * 2.2),
      new THREE.Vector3(ca * 10.5, 115, sa * 10.5),
      new THREE.Vector3(ca * 12.6, 106, sa * 12.6),
      new THREE.Vector3(ca * 9.2, 99, sa * 9.2),
      new THREE.Vector3(ca * 3.0, 96, sa * 3.0)
    ]);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.55, 6, false), ironMat);
    g.add(tube);

    // 2 gocce di cristallo a mandorla per voluta (12 + 2 sfalsate = 14 gocce totali)
    const dropA = new THREE.Mesh(new THREE.OctahedronGeometry(1.5, 0), crystalMat);
    dropA.scale.set(0.75, 1.55, 0.75);
    dropA.position.set(ca * 12.0, 102, sa * 12.0);
    g.add(dropA);

    const dropB = new THREE.Mesh(new THREE.OctahedronGeometry(1.25, 0), crystalMat);
    dropB.scale.set(0.7, 1.45, 0.7);
    dropB.position.set(ca * 7.8, 96, sa * 7.8);
    g.add(dropB);
  }
  for (let j = 0; j < 2; j++) {
    const a = j * Math.PI + Math.PI / 6;
    const dropExtra = new THREE.Mesh(new THREE.OctahedronGeometry(1.3, 0), crystalMat);
    dropExtra.scale.set(0.72, 1.5, 0.72);
    dropExtra.position.set(Math.cos(a) * 10.2, 110, Math.sin(a) * 10.2);
    g.add(dropExtra);
  }

  // Goccia centrale inferiore
  const centerDrop = new THREE.Mesh(new THREE.OctahedronGeometry(2.1, 0), crystalMat);
  centerDrop.scale.set(0.8, 1.7, 0.8);
  centerDrop.position.y = 91.5;
  g.add(centerDrop);

  // Singola lampadina Hue centrale
  const bulbMat = new THREE.MeshStandardMaterial({
    color: isOn ? colHex : 0xe2e8f0,
    emissive: isOn ? new THREE.Color(colHex) : new THREE.Color(0x000000),
    emissiveIntensity: isOn ? (1.2 + bri * 1.1) : 0,
    roughness: 0.25
  });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(2.9, 12, 10), bulbMat);
  bulb.position.y = 107;
  g.add(bulb);

  parent.add(g);

  if (isOn) {
    addPointLightWithHalo(
      parent,
      pos.x,
      107,
      pos.z,
      colHex,
      8.5 + bri * 13.0,
      distance,
      50 + bri * 24,
      0.26 + bri * 0.22
    );
  }
}

export function buildCorridor3DScene(pins = [], opts = {}) {
  const group = new THREE.Group();
  group.name = 'Corridor3DScene';

  const wallMode = opts.wallMode || 'smart';
  const christmasDecor = Boolean(opts.christmasDecor);

  const pin8 = findPin(pins, 8);
  const pin9 = findPin(pins, 9);
  const pin14 = findPin(pins, 14);
  const pin15 = findPin(pins, 15);
  const pin41 = findPin(pins, 41);

  const warmWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf3f1eb, roughness: 0.88 });
  const darkWoodMat = new THREE.MeshStandardMaterial({
    map: getWalnutTexture(),
    color: 0xffffff,
    roughness: 0.62
  });
  const blackMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.45, metalness: 0.22 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.38 });
  const silverMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.28, metalness: 0.78 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xd4af37, roughness: 0.32, metalness: 0.78 });
  const frostedGlassMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    transparent: true,
    opacity: 0.56,
    roughness: 0.6
  });
  const clearGlassMat = new THREE.MeshStandardMaterial({
    color: 0xe0f2fe,
    transparent: true,
    opacity: 0.28,
    roughness: 0.08,
    metalness: 0.12
  });

  // =========================================================================
  // 1. PANNELLI MURALI & PORTE CON SMART CUTAWAY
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

  function addWallPanel(svgX1, svgY1, svgX2, svgY2, sideOffsetX, sideOffsetZ, mat, attachUpperFn = null, attachLowerFn = null) {
    const p1 = svgToWorld3D(svgX1, svgY1);
    const p2 = svgToWorld3D(svgX2, svgY2);
    const dx = p2.x - p1.x;
    const dz = p2.z - p1.z;
    const len = Math.hypot(dx, dz);
    if (len < 1) return null;

    const midX = (p1.x + p2.x) / 2 + sideOffsetX;
    const midZ = (p1.z + p2.z) / 2 + sideOffsetZ;
    let rotY = -Math.atan2(dz, dx);
    // Garantisce che la normale locale +Z punti sempre verso l'interno del corridoio
    if (Math.sin(rotY) * sideOffsetX + Math.cos(rotY) * sideOffsetZ < 0) rotY += Math.PI;

    const panelRoot = new THREE.Group();
    panelRoot.position.set(midX, 0, midZ);
    panelRoot.rotation.y = rotY;

    const lowGeom = new THREE.BoxGeometry(len, FULL_LOW_H, 1.4);
    lowGeom.translate(0, FULL_LOW_H / 2, 0);
    const lowerCladding = new THREE.Mesh(lowGeom, mat);
    lowerCladding.receiveShadow = true;
    panelRoot.add(lowerCladding);

    // Battiscopa continuo in legno noce scuro (h=6)
    addBox(panelRoot, len, 6, 2.0, 0, 3, 0.4, darkWoodMat, false);

    if (typeof attachLowerFn === 'function') {
      attachLowerFn(panelRoot, len);
    }

    const upperGroup = new THREE.Group();
    addBox(upperGroup, len, UPPER_H, 1.4, 0, FULL_LOW_H + UPPER_H / 2, 0, mat, false);
    if (typeof attachUpperFn === 'function') {
      attachUpperFn(upperGroup, len);
    }
    panelRoot.add(upperGroup);
    group.add(panelRoot);

    return registerCutawayPanel(midX, midZ, upperGroup, lowerCladding, FULL_LOW_H, CUT_LOW_H);
  }

  function addCorridorDoor(svgX1, svgY1, svgX2, svgY2, sideOffsetX, sideOffsetZ) {
    const p1 = svgToWorld3D(svgX1, svgY1);
    const p2 = svgToWorld3D(svgX2, svgY2);
    const dx = p2.x - p1.x;
    const dz = p2.z - p1.z;
    const len = Math.hypot(dx, dz);
    if (len < 1) return null;

    const midX = (p1.x + p2.x) / 2 + sideOffsetX;
    const midZ = (p1.z + p2.z) / 2 + sideOffsetZ;
    let rotY = -Math.atan2(dz, dx);
    if (Math.sin(rotY) * sideOffsetX + Math.cos(rotY) * sideOffsetZ < 0) rotY += Math.PI;

    const root = new THREE.Group();
    root.position.set(midX, 0, midZ);
    root.rotation.y = rotY;

    // Parte bassa del battente (soggetta a cutaway)
    const lowGeom = new THREE.BoxGeometry(len - 4, FULL_LOW_H, 2.8);
    lowGeom.translate(0, FULL_LOW_H / 2, 0);
    const lowerCladding = new THREE.Mesh(lowGeom, darkWoodMat);
    root.add(lowerCladding);

    // Stipiti bassi (solo fino a CUT_LOW_H per evitare residui su Smart Cutaway)
    addBox(root, 3.2, CUT_LOW_H, 5.2, -len / 2 + 1.6, CUT_LOW_H / 2, 0, darkWoodMat, false);
    addBox(root, 3.2, CUT_LOW_H, 5.2, len / 2 - 1.6, CUT_LOW_H / 2, 0, darkWoodMat, false);

    // Parte alta + sopraluce satinato + porzione intermedia stipiti e maniglia
    const upperGroup = new THREE.Group();
    const midJambH = FULL_LOW_H - CUT_LOW_H;
    addBox(upperGroup, 3.2, midJambH, 5.2, -len / 2 + 1.6, CUT_LOW_H + midJambH / 2, 0, darkWoodMat, false);
    addBox(upperGroup, 3.2, midJambH, 5.2, len / 2 - 1.6, CUT_LOW_H + midJambH / 2, 0, darkWoodMat, false);
    // Maniglia argento (nascosta con cutaway così non fluttua a mezz'aria)
    addBox(upperGroup, 6.2, 1.8, 2.2, len / 2 - 9, 49, 2.2, silverMat, false);
    addBox(upperGroup, len - 4, 34, 2.8, 0, FULL_LOW_H + 17, 0, darkWoodMat, false);
    addBox(upperGroup, 3.2, 60, 5.2, -len / 2 + 1.6, FULL_LOW_H + 30, 0, darkWoodMat, false);
    addBox(upperGroup, 3.2, 60, 5.2, len / 2 - 1.6, FULL_LOW_H + 30, 0, darkWoodMat, false);
    addBox(upperGroup, len, 3.5, 5.4, 0, 108, 0, darkWoodMat, false);
    addBox(upperGroup, len - 4, 24, 2.2, 0, 121.5, 0, frostedGlassMat, false);
    addBox(upperGroup, len, 3.5, 5.4, 0, 134, 0, darkWoodMat, false);

    root.add(upperGroup);
    group.add(root);
    return registerCutawayPanel(midX, midZ, upperGroup, lowerCladding, FULL_LOW_H, CUT_LOW_H);
  }

  // Parete ovest (x=390): segmenti a nord e sud della porta Bagno Alex (355..405)
  addWallPanel(390, 320, 390, 355, 4.2, 0, warmWhiteMat, (ug) => {
    // Poster vintage cornice oro CANNES (y=337)
    addFramedArt(ug, 16, 22, 0, 96, 1.4, 0, 'cannes', goldMat);
  });

  addWallPanel(390, 405, 390, 665, 4.2, 0, warmWhiteMat, (ug) => {
    // Quadro floreale con cornice oro (y=468 => offset locale lungo z da 535 => -67)
    addFramedArt(ug, 18, 22, 67, 94, 1.4, 0, 'floral', goldMat);
    // Termostato Bosch EasyControl CT200 nero lucido con anello ciano (y=538, y_h=78)
    const boschLocalX = 535 - 538;
    addBox(ug, 9.5, 13, 2.2, boschLocalX, 78, 1.5, blackMat, false);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(3.2, 0.45, 8, 20),
      new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x06b6d4, emissiveIntensity: 1.5 })
    );
    ring.position.set(boschLocalX, 78, 2.75);
    ug.add(ring);
    // Appendiabiti a parete (y=570..625)
    addBox(ug, 52, 4.5, 1.8, 535 - 597.5, 92, 1.6, darkWoodMat, false);
    for (let i = 0; i < 4; i++) {
      addBox(ug, 2, 3, 4, 535 - (578 + i * 13), 91, 3.2, silverMat, false);
    }
  });

  // Anta porta Ingresso aperta verso l'interno del corridoio lato ovest (x=394, y=628..663)
  const openDoorPos = svgToWorld3D(394, 645.5);
  addBox(group, 3.2, 106, 35, openDoorPos.x + 2, 53, openDoorPos.z, darkWoodMat);

  // Parete est ramo nord (x=492, y=320..455)
  addWallPanel(492, 320, 492, 455, -4.2, 0, warmWhiteMat);

  // Nicchia nord (y=455, x=492..510)
  addWallPanel(492, 455, 510, 455, 0, 4.2, warmWhiteMat, (ug) => {
    // Grande piatto decorativo sbalzato in rame/ottone (y_h=76)
    const plate = new THREE.Mesh(
      new THREE.CylinderGeometry(8, 7.2, 1.6, 20),
      new THREE.MeshStandardMaterial({ map: getCopperPlateTexture(), color: 0xffffff, roughness: 0.3, metalness: 0.72 })
    );
    plate.rotation.x = Math.PI / 2;
    plate.position.set(0, 82, 1.6);
    ug.add(plate);
    // Quadro quadrato blu-viola con cornice oro (y_h=104)
    addFramedArt(ug, 12, 12, 0, 104, 1.4, 0, 'blue_violet', goldMat);
  });

  // Parete est ramo sud (x=452, y=518..665)
  addWallPanel(452, 518, 452, 665, -4.2, 0, warmWhiteMat, (ug) => {
    // 2 quadri paesaggi impressionisti con cornice argento (y=556, y=618; +X locale punta a Sud/+Z)
    addFramedArt(ug, 20, 15, 556 - 591.5, 94, 1.4, 0, 'impressionist', silverMat);
    addFramedArt(ug, 20, 15, 618 - 591.5, 94, 1.4, 0, 'impressionist', silverMat);
  });

  // Snodo est (x=538, y=518..592) — poster vintage ANTIBES
  addWallPanel(538, 518, 538, 592, 4.2, 0, warmWhiteMat, (ug) => {
    addFramedArt(ug, 22, 30, 0, 96, 1.4, 0, 'antibes', goldMat);
  });

  // Snodo est (x=600, y=535..592) dietro scaffale manga
  addWallPanel(600, 535, 600, 592, -4.2, 0, warmWhiteMat);

  // 5 Porte interne con sopraluce satinato e Smart Cutaway
  // (NON duplichiamo Camera da letto y=320,x=405..462 né Ingresso y=665,x=392..452)
  addCorridorDoor(390, 355, 390, 405, 4.0, 0);   // Bagno Alex
  addCorridorDoor(510, 455, 558, 455, 0, 4.0);   // Cameretta
  addCorridorDoor(600, 485, 600, 535, -4.0, 0);  // Bagno Cinzia
  addCorridorDoor(544, 592, 594, 592, 0, -4.0);  // Cabina armadio
  addCorridorDoor(472, 518, 516, 518, 0, -4.0);  // Ripostiglio

  // =========================================================================
  // 2. ARREDI FISSI & DISPOSITIVI
  // =========================================================================
  // Libreria alta nera a 3 colonne (x=492, y=326..450, h=104) — colonna centrale vetrina porta-tazze
  const libN = svgToWorld3D(480, 388);
  const libNGrp = new THREE.Group();
  libNGrp.position.set(libN.x, 0, libN.z);
  // Struttura cava reale (schienale, top, zoccolo base e 4 montanti verticali)
  addBox(libNGrp, 2, 104, 124, 9, 52, 0, blackMat);
  addBox(libNGrp, 20, 2.2, 124, 0, 103, 0, blackMat);
  addBox(libNGrp, 20, 4, 124, 0, 2, 0, blackMat);
  for (const dz of [-61, -20, 20, 61]) {
    addBox(libNGrp, 20, 104, 2, 0, 52, dz, blackMat, false);
  }
  // 5 ripiani + libri colorati sulle colonne laterali
  const bookCols = [0xdc2626, 0x2563eb, 0xf59e0b, 0x059669, 0x7c3aed, 0xe2e8f0];
  for (let s = 0; s < 5; s++) {
    const sy = 16 + s * 20;
    addBox(libNGrp, 20.2, 2, 122, 0, sy, 0, blackMat, false);
    // Colonne laterali con libri
    for (const baseZ of [-52, 28]) {
      for (let b = 0; b < 4; b++) {
        const bMat = new THREE.MeshStandardMaterial({ color: bookCols[(s + b) % bookCols.length], roughness: 0.72 });
        addBox(libNGrp, 12, 12 + (b % 2) * 3, 4.5, -2, sy + 7.5, baseZ + b * 6, bMat, false);
      }
    }
    // Colonna centrale stretta con tazze colorate
    for (let m = 0; m < 2; m++) {
      const mugMat = new THREE.MeshStandardMaterial({ color: bookCols[(s * 2 + m) % bookCols.length], roughness: 0.35 });
      const mug = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.3, 5.5, 10), mugMat);
      mug.position.set(-2, sy + 3.8, -8 + m * 14);
      libNGrp.add(mug);
    }
  }
  // Anta in vetro centrale
  addBox(libNGrp, 0.8, 96, 36, -10.2, 52, 0, clearGlassMat, false);
  group.add(libNGrp);

  // Decorazione natalizia condizionale sopra la libreria nord (solo quando christmasDecor === true)
  if (christmasDecor) {
    const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.4 });
    const gingerMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.6 });
    const gnome = new THREE.Mesh(new THREE.ConeGeometry(4.2, 11, 10), redMat);
    gnome.position.set(libN.x, 109.5, libN.z - 22);
    group.add(gnome);
    addBox(group, 4.5, 7, 2.4, libN.x, 107.5, libN.z + 14, gingerMat, false);
    addBox(group, 4.5, 7, 2.4, libN.x, 107.5, libN.z + 24, gingerMat, false);
  }

  // Termosifone bianco stretto a 2 elementi nella nicchia nord (Pin #41)
  const radPos = svgToWorld3D(500, 462);
  addBox(group, 4.2, 34, 7.5, radPos.x - 3, 24, radPos.z, whiteMat);
  addBox(group, 4.2, 34, 7.5, radPos.x + 3, 24, radPos.z, whiteMat);
  // Testina valvola Bosch Termovalvola Corridoio 2 (#41)
  const valveMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    emissive: pin41?.isHeating ? 0xf97316 : 0x000000,
    emissiveIntensity: pin41?.isHeating ? 0.55 : 0
  });
  addBox(group, 2.8, 3.2, 2.8, radPos.x + 7.2, 39, radPos.z, valveMat, false);

  // Scaffalatura alta nera porta-manga a 3 colonne (x=600, y=540..588, 8 ripiani)
  const mangaPos = svgToWorld3D(592, 564);
  const mangaGrp = new THREE.Group();
  mangaGrp.position.set(mangaPos.x, 0, mangaPos.z);
  // Struttura cava a 3 colonne (schienale, top, zoccolo base e 4 montanti verticali)
  addBox(mangaGrp, 1.8, 112, 48, 6.6, 56, 0, blackMat);
  addBox(mangaGrp, 15, 2, 48, 0, 111, 0, blackMat);
  addBox(mangaGrp, 15, 3, 48, 0, 1.5, 0, blackMat);
  for (const dz of [-23, -7.8, 7.8, 23]) {
    addBox(mangaGrp, 15, 112, 1.6, 0, 56, dz, blackMat, false);
  }
  for (let s = 0; s < 8; s++) {
    const sy = 12 + s * 12.5;
    addBox(mangaGrp, 15.6, 1.4, 46, 0, sy, 0, blackMat, false);
    for (let c = 0; c < 3; c++) {
      const mMat = new THREE.MeshStandardMaterial({ color: bookCols[(s + c) % bookCols.length], roughness: 0.7 });
      addBox(mangaGrp, 9, 8.5, 9, -2, sy + 5.2, -14 + c * 14, mMat, false);
    }
  }
  // 3 piantine + diffusore in cima
  const plantMat = new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.85 });
  for (const pz of [-15, -2, 11]) {
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.0, 4.5, 10), whiteMat);
    pot.position.set(0, 114.2, pz);
    mangaGrp.add(pot);
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(3.2, 8, 8), plantMat);
    leaf.position.set(0, 118.2, pz);
    mangaGrp.add(leaf);
  }
  const diff = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.4, 6, 10), whiteMat);
  diff.position.set(0, 115, 19);
  mangaGrp.add(diff);
  group.add(mangaGrp);

  // Sensore Hue Motion & Temp (Pin #8) sull'architrave sopra la porta Camera da letto (x=433.5, y=322, y_h=109.5, rivolto a sud)
  const hueSensPos = svgToWorld3D(433.5, 322);
  const sensGrp = new THREE.Group();
  sensGrp.position.set(hueSensPos.x, 109.5, hueSensPos.z);
  addBox(sensGrp, 5.5, 5.5, 2.6, 0, 0, 0, whiteMat, false);
  const irDome = new THREE.Mesh(
    new THREE.SphereGeometry(1.7, 10, 8),
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      emissive: pin8?.isOn ? 0x38bdf8 : 0x000000,
      emissiveIntensity: pin8?.isOn ? 0.6 : 0,
      roughness: 0.25
    })
  );
  irDome.position.set(0, 0, 1.5);
  sensGrp.add(irDome);
  group.add(sensGrp);
  registerCutawayPanel(hueSensPos.x, hueSensPos.z, sensGrp, null);

  // =========================================================================
  // 3. CORPI ILLUMINANTI (decay = 0.5 + THREE.Sprite halo)
  // =========================================================================
  buildOpalPlafoniera(group, 421, 596, pin15, '#fef08a', 250);      // Pin #15 Corridoio salone
  buildOpalPlafoniera(group, 436, 408, pin9, '#fef08a', 260);       // Pin #9 Corridoio letto
  buildWroughtIronChandelier(group, 556, 510, pin14, '#fef08a', 270); // Pin #14 Corridoio studio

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
      if (p.lowerCladding) {
        p.lowerCladding.scale.y = isFront ? (p.cutLowH / p.fullLowH) : 1;
      }
    }
  }

  return { group, updateWallCutaway };
}
