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

function getLightHaloTexture() {
  const key = '__bedroom_light_halo__';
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

/**
 * Piastrelle ceramiche beige caldo / sabbia posate a 45° per Camera da letto.
 */
export function createBedroomDiagonalTileTexture(dayPhase = 'evening') {
  const key = `bedroom_diag_tile:${dayPhase}`;
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(256, 256);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  const boost = dayPhase === 'night' ? 0.80 : dayPhase === 'morning' ? 1.06 : dayPhase === 'afternoon' ? 1.04 : 0.96;
  const c = (r, g, b) =>
    `rgb(${Math.min(255, Math.round(r * boost))}, ${Math.min(255, Math.round(g * boost))}, ${Math.min(255, Math.round(b * boost))})`;

  ctx.fillStyle = c(214, 198, 174);
  ctx.fillRect(0, 0, 256, 256);

  ctx.save();
  ctx.translate(128, 128);
  ctx.rotate(Math.PI / 4);

  const tile = 64;
  for (let gx = -256; gx < 256; gx += tile) {
    for (let gy = -256; gy < 256; gy += tile) {
      const alt = ((Math.round(gx / tile) + Math.round(gy / tile)) % 2) === 0;
      ctx.fillStyle = alt ? c(222, 206, 182) : c(210, 193, 168);
      ctx.fillRect(gx + 2, gy + 2, tile - 4, tile - 4);
      ctx.fillStyle = 'rgba(255, 250, 242, 0.08)';
      ctx.fillRect(gx + 4, gy + 4, tile - 10, 6);
    }
  }

  ctx.strokeStyle = c(154, 138, 118);
  ctx.lineWidth = 2.2;
  for (let i = -256; i <= 256; i += tile) {
    ctx.beginPath();
    ctx.moveTo(i, -256);
    ctx.lineTo(i, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-256, i);
    ctx.lineTo(256, i);
    ctx.stroke();
  }
  ctx.restore();

  return finalizeTexture(canvas, key, 0.018, 0.018, true);
}

/**
 * Legno chiaro betulla/acero con venature verticali morbide.
 */
export function createBirchWoodTexture() {
  const key = 'bedroom_birch_wood';
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(128, 256);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#e6d3b3';
  ctx.fillRect(0, 0, 128, 256);

  for (let x = 0; x < 128; x += 5) {
    ctx.fillStyle = x % 10 === 0 ? 'rgba(196, 164, 120, 0.25)' : 'rgba(247, 236, 218, 0.28)';
    ctx.fillRect(x, 0, 3, 256);
  }
  ctx.strokeStyle = 'rgba(166, 124, 72, 0.18)';
  ctx.lineWidth = 1.2;
  for (let i = 10; i < 128; i += 22) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.bezierCurveTo(i + 4, 80, i - 4, 170, i + 2, 256);
    ctx.stroke();
  }

  return finalizeTexture(canvas, key, 1, 1, true);
}

/**
 * Legno noce scuro antico con venatura calda per baule e porta.
 */
export function createWalnutWoodTexture() {
  const key = 'bedroom_walnut_wood';
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(128, 256);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#4a2e1b';
  ctx.fillRect(0, 0, 128, 256);

  for (let x = 0; x < 128; x += 6) {
    ctx.fillStyle = x % 12 === 0 ? '#3b2313' : '#583822';
    ctx.fillRect(x, 0, 4, 256);
  }
  ctx.strokeStyle = 'rgba(30, 16, 8, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(8, 10, 112, 236);

  return finalizeTexture(canvas, key, 1, 1, false);
}

/**
 * Copriletto trapuntato verde ottanio/smeraldo con cuciture a quadri e motivo paisley sottile.
 */
export function createTealPaisleyBedspreadTexture() {
  const key = 'bedroom_teal_paisley';
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(256, 256);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#0d5c5c';
  ctx.fillRect(0, 0, 256, 256);

  // Motivo paisley sottile
  ctx.strokeStyle = 'rgba(94, 234, 212, 0.16)';
  ctx.lineWidth = 1.6;
  for (let y = 16; y < 256; y += 32) {
    for (let x = 16; x < 256; x += 32) {
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 1.65);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x + 4, y - 3, 2.5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // Cuciture trapuntate a quadri
  ctx.strokeStyle = 'rgba(4, 47, 46, 0.48)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 256; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(256, i);
    ctx.stroke();
  }

  return finalizeTexture(canvas, key, 2, 2, true);
}

/**
 * Cuscini rosso cremisi (#b91c1c) con ricami geometrici bianchi.
 */
export function createRedPillowTexture() {
  const key = 'bedroom_red_pillow';
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(128, 128);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#b91c1c';
  ctx.fillRect(0, 0, 128, 128);

  ctx.strokeStyle = 'rgba(254, 242, 242, 0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(10, 10, 108, 108);
  for (let y = 24; y < 110; y += 24) {
    for (let x = 24; x < 110; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, y - 6);
      ctx.lineTo(x + 6, y);
      ctx.lineTo(x, y + 6);
      ctx.lineTo(x - 6, y);
      ctx.closePath();
      ctx.stroke();
    }
  }

  return finalizeTexture(canvas, key, 1, 1, false);
}

function createTartanBolsterTexture() {
  const key = 'bedroom_tartan_bolster';
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(128, 128);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#991b1b';
  ctx.fillRect(0, 0, 128, 128);

  ctx.fillStyle = 'rgba(6, 78, 59, 0.65)';
  for (let i = 0; i < 128; i += 24) {
    ctx.fillRect(i, 0, 10, 128);
    ctx.fillRect(0, i, 128, 10);
  }
  ctx.strokeStyle = 'rgba(253, 224, 71, 0.45)';
  ctx.lineWidth = 1.5;
  for (let i = 5; i < 128; i += 24) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 128);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(128, i);
    ctx.stroke();
  }

  return finalizeTexture(canvas, key, 2, 1, true);
}

/**
 * 3 varianti monocromatiche/seppia per i 3 quadri verticali sopra la testata:
 * 0: lago e bosco nella nebbia, 1: castello riflesso sull'acqua, 2: ponte ad archi in pietra.
 */
export function createLandscapeArtTexture(variant = 0) {
  const v = Number(variant) % 3;
  const key = `bedroom_landscape_art:${v}`;
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(96, 128);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  // Cornice oro + passepartout crema
  ctx.fillStyle = '#c5a059';
  ctx.fillRect(0, 0, 96, 128);
  ctx.fillStyle = '#f5f0e6';
  ctx.fillRect(4, 4, 88, 120);

  const skyGrad = ctx.createLinearGradient(10, 10, 10, 74);
  skyGrad.addColorStop(0, '#d6cfc2');
  skyGrad.addColorStop(1, '#ede8de');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(10, 10, 76, 108);

  // Acqua inferiore
  ctx.fillStyle = '#b9b1a3';
  ctx.fillRect(10, 74, 76, 44);

  ctx.fillStyle = '#5c5346';
  if (v === 0) {
    // Lago e bosco nella nebbia
    for (let tx = 14; tx < 82; tx += 9) {
      const h = 18 + ((tx * 7) % 14);
      ctx.beginPath();
      ctx.moveTo(tx, 74);
      ctx.lineTo(tx + 4, 74 - h);
      ctx.lineTo(tx + 8, 74);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fillRect(10, 68, 76, 8);
  } else if (v === 1) {
    // Castello riflesso sull'acqua
    ctx.fillRect(32, 46, 32, 28);
    ctx.fillRect(28, 36, 8, 38);
    ctx.fillRect(60, 38, 8, 36);
    ctx.beginPath();
    ctx.moveTo(27, 36);
    ctx.lineTo(32, 26);
    ctx.lineTo(37, 36);
    ctx.fill();
    ctx.fillStyle = 'rgba(92, 83, 70, 0.35)';
    ctx.fillRect(32, 76, 32, 22);
  } else {
    // Ponte ad archi in pietra
    ctx.fillRect(12, 58, 72, 16);
    ctx.fillStyle = '#d6cfc2';
    for (const ax of [26, 48, 70]) {
      ctx.beginPath();
      ctx.arc(ax, 74, 7, Math.PI, 0);
      ctx.fill();
    }
  }

  return finalizeTexture(canvas, key, 1, 1, false);
}

/**
 * Specchio con riflesso azzurro-ottanio/argento e cornice barocca dorata intagliata.
 */
export function createBaroqueMirrorTexture(isOval = false) {
  const key = `bedroom_baroque_mirror:${isOval ? 'oval' : 'rect'}`;
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(128, 160);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = isOval ? '#0a4c56' : '#c5a059';
  ctx.fillRect(0, 0, 128, 160);

  const drawGlass = () => {
    const grad = ctx.createLinearGradient(0, 0, 128, 160);
    grad.addColorStop(0, '#cbd5e1');
    grad.addColorStop(0.45, '#e2e8f0');
    grad.addColorStop(0.55, '#99b8be');
    grad.addColorStop(1, '#64748b');
    ctx.fillStyle = grad;
  };

  if (isOval) {
    ctx.fillStyle = '#d4af37';
    ctx.beginPath();
    ctx.ellipse(64, 80, 58, 74, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#926f24';
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.ellipse(64, 80, 48, 63, 0, 0, Math.PI * 2);
    ctx.clip();
    drawGlass();
    ctx.fillRect(10, 10, 108, 140);
    ctx.restore();
  } else {
    ctx.fillStyle = '#d4af37';
    ctx.fillRect(0, 0, 128, 160);
    ctx.strokeStyle = '#926f24';
    ctx.lineWidth = 5;
    ctx.strokeRect(4, 4, 120, 152);
    drawGlass();
    ctx.fillRect(12, 12, 104, 136);
  }

  return finalizeTexture(canvas, key, 1, 1, false);
}

/**
 * Schermata orologio/meteo scura per display Google Nest Hub (Pin #2).
 */
export function createNestHubScreenTexture() {
  const key = 'bedroom_nest_hub_screen';
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(160, 100);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createLinearGradient(0, 0, 160, 100);
  grad.addColorStop(0, '#0f172a');
  grad.addColorStop(1, '#134e4a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 160, 100);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 34px sans-serif';
  ctx.fillText('21:30', 18, 56);

  ctx.fillStyle = '#7dd3fc';
  ctx.font = '13px sans-serif';
  ctx.fillText('18° · Camera', 20, 80);

  return finalizeTexture(canvas, key, 1, 1, false);
}

/**
 * Trapunta piegata bianca e oro barocco da posare sopra il baule in noce.
 */
export function createDamaskQuiltTexture() {
  const key = 'bedroom_damask_quilt';
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(128, 128);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#faf8f2';
  ctx.fillRect(0, 0, 128, 128);

  ctx.strokeStyle = 'rgba(212, 175, 55, 0.55)';
  ctx.lineWidth = 2;
  for (let y = 16; y < 128; y += 32) {
    for (let x = 16; x < 128; x += 32) {
      ctx.beginPath();
      ctx.arc(x, y, 9, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  return finalizeTexture(canvas, key, 2, 2, true);
}

function placeBoxSvg(parent, x1, y1, x2, y2, yBottom, yTop, mat, castShadow = true) {
  const p1 = svgToWorld3D(Math.min(x1, x2), Math.min(y1, y2));
  const p2 = svgToWorld3D(Math.max(x1, x2), Math.max(y1, y2));
  const w = Math.max(0.5, p2.x - p1.x);
  const d = Math.max(0.5, p2.z - p1.z);
  const h = Math.max(0.5, yTop - yBottom);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set((p1.x + p2.x) / 2, yBottom + h / 2, (p1.z + p2.z) / 2);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function placeBottomPivotedBoxSvg(parent, x1, y1, x2, y2, yTop, mat, castShadow = false) {
  const p1 = svgToWorld3D(Math.min(x1, x2), Math.min(y1, y2));
  const p2 = svgToWorld3D(Math.max(x1, x2), Math.max(y1, y2));
  const w = Math.max(0.5, p2.x - p1.x);
  const d = Math.max(0.5, p2.z - p1.z);
  const h = Math.max(0.5, yTop);
  const geom = new THREE.BoxGeometry(w, h, d);
  geom.translate(0, h / 2, 0);
  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.set((p1.x + p2.x) / 2, 0, (p1.z + p2.z) / 2);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function createSideBuckets(root) {
  const sides = {};
  for (const name of ['north', 'east', 'south', 'west']) {
    const holder = new THREE.Group();
    const lowerCladding = new THREE.Group();
    const upperGroup = new THREE.Group();
    holder.add(lowerCladding);
    holder.add(upperGroup);
    root.add(holder);
    sides[name] = { holder, lowerCladding, upperGroup };
  }
  return sides;
}

function buildSculpturalPetalLamp(cx, cy, yBase, pinObj, parentGroup) {
  const lp = svgToWorld3D(cx, cy);
  const isOn = Boolean(pinObj?.isOn);
  const hex = pinObj?.colorHex || pinObj?.lightColor || '#fde68a';
  const bri = Math.max(0.15, Math.min(1, (Number(pinObj?.brightness) || 80) / 100));

  const lampGroup = new THREE.Group();
  lampGroup.position.set(lp.x, yBase, lp.z);

  const baseMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.3 });
  const baseMesh = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4.0, 2, 14), baseMat);
  baseMesh.position.y = 1;
  lampGroup.add(baseMesh);

  const petalMat = new THREE.MeshStandardMaterial({
    color: isOn ? new THREE.Color(hex) : new THREE.Color(0xf8fafc),
    roughness: 0.28,
    transparent: true,
    opacity: isOn ? 0.94 : 0.86,
    emissive: isOn ? new THREE.Color(hex) : new THREE.Color(0x000000),
    emissiveIntensity: isOn ? 0.65 + bri * 0.8 : 0
  });

  // Cluster organico a petali/spirali bianchi
  const offsets = [
    [0, 7.5, 0, 4.4],
    [2.8, 6.2, 2.2, 3.0],
    [-2.8, 6.2, 2.2, 3.0],
    [2.6, 6.5, -2.4, 3.0],
    [-2.6, 6.5, -2.4, 3.0],
    [0, 10.6, 0, 3.2]
  ];
  for (const [ox, oy, oz, r] of offsets) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), petalMat);
    s.position.set(ox, oy, oz);
    s.scale.set(1.0, 1.15, 1.0);
    lampGroup.add(s);
  }

  if (isOn) {
    const pl = new THREE.PointLight(new THREE.Color(hex), 7.5 + bri * 12.0, 260, 0.5);
    pl.position.set(0, 16, 0);
    lampGroup.add(pl);
    const haloTex = getLightHaloTexture();
    if (haloTex) {
      const haloMat = new THREE.SpriteMaterial({
        map: haloTex,
        color: new THREE.Color(hex),
        transparent: true,
        opacity: +(0.24 + bri * 0.24).toFixed(2),
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const halo = new THREE.Sprite(haloMat);
      const s = 38 + bri * 24;
      halo.scale.set(s, s, 1);
      halo.position.set(0, 9, 0);
      lampGroup.add(halo);
    }
  }

  parentGroup.add(lampGroup);
}

function buildNessinoLamp(cx, cy, yBase, pinObj, parentGroup) {
  const lp = svgToWorld3D(cx, cy);
  const isOn = Boolean(pinObj?.isOn);
  const hex = pinObj?.colorHex || pinObj?.lightColor || '#ffd9a0';
  const bri = Math.max(0.15, Math.min(1, (Number(pinObj?.brightness) || 80) / 100));

  const lampGroup = new THREE.Group();
  lampGroup.name = 'ArtemideNessinoLamp';
  lampGroup.position.set(lp.x, yBase, lp.z);

  const shellColor = isOn ? new THREE.Color(hex) : new THREE.Color(0xf8fafc);
  const shellMat = new THREE.MeshStandardMaterial({
    color: shellColor,
    roughness: 0.22,
    metalness: 0.05,
    transparent: true,
    opacity: isOn ? 0.94 : 0.9,
    emissive: isOn ? new THREE.Color(hex) : new THREE.Color(0x000000),
    emissiveIntensity: isOn ? 0.55 + bri * 0.75 : 0
  });

  // Base a calice / tromba iconica Artemide Nessino
  const baseFoot = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 5.2, 2.2, 20), shellMat);
  baseFoot.position.y = 1.1;
  lampGroup.add(baseFoot);

  const stem = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 3.6, 6.2, 20), shellMat);
  stem.position.y = 5.3;
  lampGroup.add(stem);

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 2.1, 1.8, 20), shellMat);
  collar.position.y = 9.0;
  lampGroup.add(collar);

  // Cupola semisferica a fungo traslucida
  const domeMat = new THREE.MeshStandardMaterial({
    color: shellColor,
    roughness: 0.18,
    metalness: 0.02,
    transparent: true,
    opacity: isOn ? 0.92 : 0.88,
    emissive: isOn ? new THREE.Color(hex) : new THREE.Color(0x000000),
    emissiveIntensity: isOn ? 0.75 + bri * 0.95 : 0,
    side: THREE.DoubleSide
  });
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(7.2, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.52),
    domeMat
  );
  dome.position.y = 9.5;
  lampGroup.add(dome);

  if (isOn) {
    const pl = new THREE.PointLight(new THREE.Color(hex), 8.5 + bri * 13.0, 280, 0.5);
    pl.position.set(0, 14, 0);
    lampGroup.add(pl);
    const haloTex = getLightHaloTexture();
    if (haloTex) {
      const haloMat = new THREE.SpriteMaterial({
        map: haloTex,
        color: new THREE.Color(hex),
        transparent: true,
        opacity: +(0.26 + bri * 0.25).toFixed(2),
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const halo = new THREE.Sprite(haloMat);
      const s = 42 + bri * 26;
      halo.scale.set(s, s, 1);
      halo.position.set(0, 11, 0);
      lampGroup.add(halo);
    }
  }

  parentGroup.add(lampGroup);
}

/**
 * Ricostruzione 3D fotorealistica della Camera da letto (Verde Ottanio & Bianco caldo)
 * con Lampadario Nuvoletta Hue (#3) e dispositivi live (#1, #2, #4, #5, #6, #35).
 * Lettino temporaneo esplicitamente ESCLUSO.
 */
export function buildBedroom3DScene(pins = [], opts = {}) {
  const group = new THREE.Group();
  group.name = 'Bedroom3DScene';

  const sides = createSideBuckets(group);

  // Materiali principali
  const tealWallMat = new THREE.MeshStandardMaterial({ color: 0x0a4c56, roughness: 0.78 });
  const warmWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf3f1eb, roughness: 0.82 });
  const pureWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.55 });
  const honeyTrimMat = new THREE.MeshStandardMaterial({ color: 0xb8864b, roughness: 0.55 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xd4af37, roughness: 0.3, metalness: 0.82 });
  const ironDarkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.7 });
  const atm = opts?.atmosphere || null;
  const glassWinMat = new THREE.MeshStandardMaterial({
    color: atm?.windowGlassColor ?? 0xbae6fd,
    emissive: atm?.windowGlassEmissive ?? 0x38bdf8,
    emissiveIntensity: atm?.windowGlassEmissiveIntensity ?? 0.22,
    roughness: 0.15,
    transparent: true,
    opacity: atm?.windowGlassOpacity ?? 0.58
  });
  const curtainBeigeMat = new THREE.MeshStandardMaterial({
    color: 0xc9b99b,
    roughness: 0.9,
    transparent: true,
    opacity: 0.88
  });
  const tieBordeauxMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, roughness: 0.7 });

  const birchMat = new THREE.MeshStandardMaterial({
    map: createBirchWoodTexture(),
    color: 0xffffff,
    roughness: 0.62
  });
  const walnutMat = new THREE.MeshStandardMaterial({
    map: createWalnutWoodTexture(),
    color: 0xffffff,
    roughness: 0.62
  });
  const bedspreadMat = new THREE.MeshStandardMaterial({
    map: createTealPaisleyBedspreadTexture(),
    color: 0xffffff,
    roughness: 0.86
  });
  const redPillowMat = new THREE.MeshStandardMaterial({
    map: createRedPillowTexture(),
    color: 0xffffff,
    roughness: 0.85
  });
  const tartanMat = new THREE.MeshStandardMaterial({
    map: createTartanBolsterTexture(),
    color: 0xffffff,
    roughness: 0.85
  });
  const quiltMat = new THREE.MeshStandardMaterial({
    map: createDamaskQuiltTexture(),
    color: 0xffffff,
    roughness: 0.85
  });

  // Lookup dispositivi live
  const pinList = Array.isArray(pins) ? pins : [];
  const pin1 = pinList.find((p) => Number(p.pin) === 1 || /comodino cinzia/i.test(p.name || '')) || null;
  const pin2 = pinList.find((p) => Number(p.pin) === 2 || /nest hub/i.test(p.name || '')) || null;
  const pin3 = pinList.find((p) => Number(p.pin) === 3 || /nuvoletta/i.test(p.name || '')) || null;
  const pin4 = pinList.find((p) => Number(p.pin) === 4 || /comodino alex/i.test(p.name || '')) || null;
  const pin6 = pinList.find((p) => Number(p.pin) === 6 || (p.category === 'camera' && p.room === 'Camera da letto')) || null;
  const pin35 = pinList.find((p) => Number(p.pin) === 35 || (p.category === 'valve' && p.room === 'Camera da letto')) || null;

  // =========================================================================
  // 1. RIVESTIMENTI PARETI (Verde Ottanio #0a4c56 vs Bianco Caldo #f3f1eb)
  // =========================================================================
  // Parete Ovest (x = 240 + 4.6 = 244.6, y = 55..320) -> 100% Verde Ottanio + battiscopa noce + filettatura bianca
  placeBottomPivotedBoxSvg(sides.west.lowerCladding, 244.2, 59.5, 245.8, 314.2, 74, tealWallMat);
  placeBottomPivotedBoxSvg(sides.west.lowerCladding, 245.8, 59.5, 246.5, 314.2, 5, walnutMat);
  placeBoxSvg(sides.west.upperGroup, 244.2, 59.5, 245.8, 314.2, 74, 135, tealWallMat, false);
  placeBoxSvg(sides.west.upperGroup, 244.2, 59.5, 245.8, 314.2, 135, 137, warmWhiteMat, false);

  // Parete Nord (y = 55, muro strutturale 51..59 -> cladding interno 59.2..60.8)
  // Fascia sinistra (244..274) + pilastro centrale (338..418) -> Verde Ottanio
  placeBottomPivotedBoxSvg(sides.north.lowerCladding, 244, 59.2, 274, 60.8, 74, tealWallMat);
  placeBoxSvg(sides.north.upperGroup, 244, 59.2, 274, 60.8, 74, 135, tealWallMat, false);
  placeBoxSvg(sides.north.upperGroup, 244, 59.2, 274, 60.8, 135, 137, warmWhiteMat, false);

  placeBottomPivotedBoxSvg(sides.north.lowerCladding, 338, 59.2, 418, 60.8, 74, tealWallMat);
  placeBoxSvg(sides.north.upperGroup, 338, 59.2, 418, 60.8, 74, 135, tealWallMat, false);
  placeBoxSvg(sides.north.upperGroup, 338, 59.2, 418, 60.8, 135, 137, warmWhiteMat, false);

  // Sottofinestra (y_h = 0..56) e cassonetti tapparella sporgenti (y_h = 114..136) -> Bianco Caldo
  for (const [wx1, wx2] of [[274, 338], [418, 482]]) {
    placeBottomPivotedBoxSvg(sides.north.lowerCladding, wx1, 59.2, wx2, 60.8, 56, warmWhiteMat);
    placeBoxSvg(sides.north.upperGroup, wx1, 59.2, wx2, 64.0, 114, 136, warmWhiteMat, false);
  }
  // Fascia dietro l'armadio (482..526) -> Bianco Caldo
  placeBottomPivotedBoxSvg(sides.north.lowerCladding, 482, 59.2, 526, 60.8, 74, warmWhiteMat);
  placeBoxSvg(sides.north.upperGroup, 482, 59.2, 526, 60.8, 74, 137, warmWhiteMat, false);

  // Parete Sud (y = 320 - 4.6 = 315.4)
  // Lato Ovest fino alla porta (240..405) -> 100% Verde Ottanio + battiscopa noce + filettatura bianca
  placeBottomPivotedBoxSvg(sides.south.lowerCladding, 244, 314.5, 405, 316.5, 74, tealWallMat);
  placeBottomPivotedBoxSvg(sides.south.lowerCladding, 244, 313.8, 405, 314.6, 5, walnutMat);
  placeBoxSvg(sides.south.upperGroup, 244, 314.5, 405, 316.5, 74, 135, tealWallMat, false);
  placeBoxSvg(sides.south.upperGroup, 244, 314.5, 405, 316.5, 135, 137, warmWhiteMat, false);

  // Lato Est della porta (462..489) + spalla orizzontale -> Bianco Caldo (sides.south)
  placeBottomPivotedBoxSvg(sides.south.lowerCladding, 462, 314.5, 489, 316.5, 74, warmWhiteMat);
  placeBoxSvg(sides.south.upperGroup, 462, 314.5, 489, 316.5, 74, 137, warmWhiteMat, false);
  placeBottomPivotedBoxSvg(sides.south.lowerCladding, 488, 247.5, 526, 249.5, 74, warmWhiteMat);
  placeBoxSvg(sides.south.upperGroup, 488, 247.5, 526, 249.5, 74, 137, warmWhiteMat, false);
  // Spalla a L Sud-Est verticale (parallela alla parete Est) -> sides.east
  placeBottomPivotedBoxSvg(sides.east.lowerCladding, 487.5, 249, 489.5, 316.5, 74, warmWhiteMat);
  placeBoxSvg(sides.east.upperGroup, 487.5, 249, 489.5, 316.5, 74, 137, warmWhiteMat, false);

  // Parete Est (x = 530 - 3.6 = 526.4, y = 58..249) -> 100% Bianco Caldo
  placeBottomPivotedBoxSvg(sides.east.lowerCladding, 525.2, 59.5, 526.8, 249, 74, warmWhiteMat);
  placeBoxSvg(sides.east.upperGroup, 525.2, 59.5, 526.8, 249, 74, 137, warmWhiteMat, false);

  // =========================================================================
  // 2. PARETE NORD — 2 FINESTRE GEMELLE, SETTIMINO, TERMOSIFONE #35, POLTRONCINA
  // =========================================================================
  const graniteMat = new THREE.MeshStandardMaterial({ color: 0xd6d3d1, roughness: 0.4 });
  for (const [wx1, wx2] of [[274, 338], [418, 482]]) {
    const wMid = (wx1 + wx2) / 2;
    // Davanzale granito chiaro sporgente verso l'interno (fuori dal muro strutturale 51..59)
    placeBoxSvg(sides.north.lowerCladding, wx1 - 2, 59.2, wx2 + 2, 63.8, 54, 56.5, graniteMat, false);
    // Telai bianchi doppia anta + vetri visibili (upperGroup Nord)
    placeBoxSvg(sides.north.upperGroup, wx1, 59.5, wx2, 60.4, 56.5, 114, glassWinMat, false);
    placeBoxSvg(sides.north.upperGroup, wx1, 59.2, wx1 + 3, 62.0, 56.5, 114, pureWhiteMat);
    placeBoxSvg(sides.north.upperGroup, wx2 - 3, 59.2, wx2, 62.0, 56.5, 114, pureWhiteMat);
    placeBoxSvg(sides.north.upperGroup, wMid - 1.5, 59.2, wMid + 1.5, 62.0, 56.5, 114, pureWhiteMat);
    placeBoxSvg(sides.north.upperGroup, wx1, 59.2, wx2, 62.0, 56.5, 59, pureWhiteMat);
    placeBoxSvg(sides.north.upperGroup, wx1, 59.2, wx2, 62.0, 111.5, 114, pureWhiteMat);
  }
  // Bastone tenda chiaro + tende lunghe beige-sabbia raccolte ai lati esterni
  placeBoxSvg(sides.north.upperGroup, 260, 63.8, 492, 65.2, 128, 130, goldMat, false);
  // Tenda sinistra raccolta a Ovest (x ~ 268)
  placeBoxSvg(sides.north.upperGroup, 260, 62.2, 276, 69.0, 6, 128, curtainBeigeMat, false);
  placeBoxSvg(sides.north.upperGroup, 259, 61.7, 277, 69.5, 46, 49, tieBordeauxMat, false);
  // Tenda destra raccolta a Est (x ~ 484)
  placeBoxSvg(sides.north.upperGroup, 476, 62.2, 491, 69.0, 6, 128, curtainBeigeMat, false);
  placeBoxSvg(sides.north.upperGroup, 475, 61.7, 492, 69.5, 46, 49, tieBordeauxMat, false);

  // Settimino alto 4 cassetti al pilastro centrale (x=378, y=74 -> x=349..407, y=60..89, h=64)
  placeBoxSvg(group, 349, 60, 407, 89, 0, 64, birchMat);
  for (const dy of [15, 31, 47]) {
    placeBoxSvg(group, 351, 88.5, 405, 89.8, dy, dy + 1.5, honeyTrimMat, false);
  }
  // Vaso vetro con pampas beige/rosa + candele
  const pampasPos = svgToWorld3D(364, 74);
  const vaseGlassMat = new THREE.MeshStandardMaterial({
    color: 0xe0f2fe,
    roughness: 0.15,
    transparent: true,
    opacity: 0.45
  });
  const pampasVase = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 4, 12, 12), vaseGlassMat);
  pampasVase.position.set(pampasPos.x, 70, pampasPos.z);
  group.add(pampasVase);
  const pampasPlume = new THREE.Mesh(
    new THREE.ConeGeometry(5, 16, 10),
    new THREE.MeshStandardMaterial({ color: 0xe7d3c5, roughness: 0.9 })
  );
  pampasPlume.position.set(pampasPos.x, 82, pampasPos.z);
  group.add(pampasPlume);
  const candlePos = svgToWorld3D(392, 74);
  const candle1 = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 7, 10), pureWhiteMat);
  candle1.position.set(candlePos.x, 67.5, candlePos.z);
  group.add(candle1);

  // Specchio barocco rettangolare dorato sopra settimino (su north.upperGroup)
  const rectMirrorMat = new THREE.MeshStandardMaterial({
    map: createBaroqueMirrorTexture(false),
    color: 0xffffff,
    roughness: 0.25,
    metalness: 0.45
  });
  placeBoxSvg(sides.north.upperGroup, 355, 60.5, 401, 62.5, 74, 126, rectMirrorMat, false);

  // Termosifone bianco 7 elementi sotto Finestra Nord-Est (Pin #35, x=450, y=63)
  const radHeating = Boolean(pin35?.isHeating || (Number(pin35?.valvePercent) || 0) > 15);
  const radMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.35,
    emissive: radHeating ? 0xea580c : 0x000000,
    emissiveIntensity: radHeating ? 0.35 : 0
  });
  for (let i = 0; i < 7; i++) {
    const rx = 430 + i * 6.2;
    placeBoxSvg(group, rx, 61, rx + 3.8, 69, 10, 50, radMat);
  }
  placeBoxSvg(group, 429, 63, 471, 67, 12, 15, radMat, false);
  placeBoxSvg(group, 429, 63, 471, 67, 45, 48, radMat, false);
  // Testina termostatica Bosch a destra
  placeBoxSvg(group, 471, 63, 476, 67, 44, 49, pureWhiteMat, false);

  // Poltroncina a conchiglia in velluto rosa antico (#d89fa8) davanti Finestra NE (x=452, y=104)
  const shellPos = svgToWorld3D(452, 104);
  const shellVelvetMat = new THREE.MeshStandardMaterial({ color: 0xd89fa8, roughness: 0.85, side: THREE.DoubleSide });
  const shellChair = new THREE.Group();
  shellChair.position.set(shellPos.x, 0, shellPos.z);
  shellChair.rotation.y = Math.PI * 0.82;
  const shellSeat = new THREE.Mesh(new THREE.CylinderGeometry(13, 12, 5, 18), shellVelvetMat);
  shellSeat.position.y = 22;
  shellSeat.castShadow = true;
  shellChair.add(shellSeat);
  const shellBack = new THREE.Mesh(
    new THREE.CylinderGeometry(13.5, 13.5, 19, 18, 1, true, Math.PI * 0.62, Math.PI * 0.76),
    shellVelvetMat
  );
  shellBack.position.y = 32;
  shellChair.add(shellBack);
  for (const [lx, lz] of [[-7, -7], [7, -7], [-7, 7], [7, 7]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.6, 21, 8), goldMat);
    leg.position.set(lx, 10.5, lz);
    shellChair.add(leg);
  }
  group.add(shellChair);

  // =========================================================================
  // 3. PARETE OVEST — LETTO MATRIMONIALE, 3 QUADRI, BAULE, COMODINI (#1, #2, #4)
  // =========================================================================
  // Letto Matrimoniale (x=246..362, y=114..236) - NESSUNA culla/lettino!
  placeBoxSvg(group, 246, 114, 362, 236, 4, 22, walnutMat);
  // Testata letto contro parete Ovest
  placeBoxSvg(group, 246, 114, 253, 236, 22, 56, walnutMat);
  // Materasso + Copriletto trapuntato verde ottanio paisley
  placeBoxSvg(group, 253, 117, 360, 233, 22, 34, pureWhiteMat);
  placeBoxSvg(group, 266, 115, 363, 235, 20, 36, bedspreadMat);
  // 2 cuscini rossi ricamati contro la testata
  placeBoxSvg(group, 255, 124, 276, 169, 34, 42, redPillowMat);
  placeBoxSvg(group, 255, 181, 276, 226, 34, 42, redPillowMat);
  // Cuscino cilindrico "caramella" tartan rosso/verde
  const bolsterPos = svgToWorld3D(281, 175);
  const bolster = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 4.8, 34, 16), tartanMat);
  bolster.rotation.x = Math.PI / 2;
  bolster.position.set(bolsterPos.x, 39, bolsterPos.z);
  bolster.castShadow = true;
  group.add(bolster);

  // 3 quadri fotografici verticali sopra testata (su west.upperGroup, y=132, 175, 218, y_h=84..120)
  [132, 175, 218].forEach((qy, idx) => {
    const artMat = new THREE.MeshStandardMaterial({
      map: createLandscapeArtTexture(idx),
      color: 0xffffff,
      roughness: 0.55
    });
    placeBoxSvg(sides.west.upperGroup, 245.5, qy - 14, 247.5, qy + 14, 84, 120, artMat, false);
  });

  // Baule antico in legno noce ai piedi del letto (x=366..396, y=138..212, h=34) + trapunta bianca e oro
  placeBoxSvg(group, 366, 138, 396, 212, 0, 5, walnutMat);
  placeBoxSvg(group, 367, 139, 395, 211, 5, 32, walnutMat);
  placeBoxSvg(group, 366, 138, 396, 212, 32, 35, walnutMat);
  // Bugne e maniglie ferro scuro
  placeBoxSvg(group, 395, 148, 396.5, 170, 12, 26, ironDarkMat, false);
  placeBoxSvg(group, 395, 180, 396.5, 202, 12, 26, ironDarkMat, false);
  // Trapunta piegata bianca e oro posata sul coperchio
  placeBoxSvg(group, 370, 152, 392, 198, 35, 42, quiltMat);

  // Comodino Nord — Comodino Cinzia (x=246..282, y=76..108, h=34)
  placeBoxSvg(group, 246, 76, 282, 108, 0, 34, birchMat);
  placeBoxSvg(group, 281.5, 78, 283, 106, 16, 17.5, honeyTrimMat, false);
  // Lampada Artemide Nessino (4x IKEA Matter) Pin #1
  buildNessinoLamp(258, 86, 34, pin1, group);
  // Google Nest Hub Pin #2 rivolto verso il letto
  const nhPos = svgToWorld3D(268, 100);
  const nhGroup = new THREE.Group();
  nhGroup.position.set(nhPos.x, 34, nhPos.z);
  nhGroup.rotation.y = Math.PI * 0.25;
  const nhBase = new THREE.Mesh(new THREE.BoxGeometry(8, 3.5, 5), new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.8 }));
  nhBase.position.y = 1.75;
  nhGroup.add(nhBase);
  const nhOnline = pin2?.online !== false;
  const nhScreenMat = new THREE.MeshStandardMaterial({
    map: createNestHubScreenTexture(),
    color: 0xffffff,
    emissive: nhOnline ? 0x1e293b : 0x000000,
    emissiveIntensity: nhOnline ? 0.55 : 0
  });
  const nhScreen = new THREE.Mesh(new THREE.BoxGeometry(12, 7.5, 1.2), nhScreenMat);
  nhScreen.position.set(0, 6, 1.2);
  nhScreen.rotation.x = -0.22;
  nhGroup.add(nhScreen);
  group.add(nhGroup);

  // Comodino Sud — Comodino Alex (x=246..282, y=242..274, h=34)
  placeBoxSvg(group, 246, 242, 282, 274, 0, 34, birchMat);
  placeBoxSvg(group, 281.5, 244, 283, 272, 16, 17.5, honeyTrimMat, false);
  // Lampada scultorea a petali bianchi Pin #4
  buildSculpturalPetalLamp(262, 258, 34, pin4, group);

  // =========================================================================
  // 4. PARETE SUD — CASSETTIERA TV, TAPO C200 #6, SPECCHIO OVALE, PORTA NOCE
  // =========================================================================
  // Cassettiera Larga 3 Cassetti (x=286..388, y=288..315, h=44)
  placeBoxSvg(group, 286, 288, 388, 315, 0, 44, birchMat);
  for (const dy of [14, 29]) {
    placeBoxSvg(group, 288, 287, 386, 288.5, dy, dy + 1.5, honeyTrimMat, false);
  }
  // Tapo C200 bianca (Pin #6) a x=381, y=294
  const camPos = svgToWorld3D(381, 294);
  const camGroup = new THREE.Group();
  camGroup.position.set(camPos.x, 44, camPos.z);
  const camBase = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 4.2, 2, 14), pureWhiteMat);
  camBase.position.y = 1;
  camGroup.add(camBase);
  const camDome = new THREE.Mesh(new THREE.SphereGeometry(3.6, 14, 12), pureWhiteMat);
  camDome.position.y = 4.6;
  camGroup.add(camDome);
  const camLens = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 1.4, 12), ironDarkMat);
  camLens.rotation.x = Math.PI / 2;
  camLens.position.set(0, 5, -3.2);
  camGroup.add(camLens);
  const camOnline = pin6?.online !== false;
  const camLed = new THREE.Mesh(
    new THREE.SphereGeometry(0.6, 8, 8),
    new THREE.MeshStandardMaterial({
      color: camOnline ? 0x10b981 : 0x475569,
      emissive: camOnline ? 0x22d3ee : 0x000000,
      emissiveIntensity: camOnline ? 1.5 : 0
    })
  );
  camLed.position.set(1.8, 5.5, -3.1);
  camGroup.add(camLed);
  group.add(camGroup);

  // TV Samsung nero lucido decorativo (x=344..376, y=305, y_h=44..72)
  const tvPos = svgToWorld3D(360, 305);
  const tvGroup = new THREE.Group();
  tvGroup.position.set(tvPos.x, 44, tvPos.z);
  tvGroup.rotation.y = 0.16;
  const tvStand = new THREE.Mesh(new THREE.BoxGeometry(14, 2, 8), ironDarkMat);
  tvStand.position.y = 1;
  tvGroup.add(tvStand);
  const tvNeck = new THREE.Mesh(new THREE.BoxGeometry(4, 5, 2), ironDarkMat);
  tvNeck.position.y = 4.5;
  tvGroup.add(tvNeck);
  const tvPanel = new THREE.Mesh(
    new THREE.BoxGeometry(32, 20, 2),
    new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.12, metalness: 0.75 })
  );
  tvPanel.position.y = 16;
  tvGroup.add(tvPanel);
  group.add(tvGroup);

  // Cofanetto scuro decorato + libro sul lato Ovest (x=296..322, y=301)
  placeBoxSvg(group, 296, 296, 310, 308, 44, 51, walnutMat);
  placeBoxSvg(group, 312, 295, 324, 308, 44, 47, new THREE.MeshStandardMaterial({ color: 0x7f1d1d, roughness: 0.7 }));

  // Specchio Barocco Ovale Dorato sopra cassettiera (su south.upperGroup, x=340, y=314.5, y_h=74..118)
  const ovalMirrorMat = new THREE.MeshStandardMaterial({
    map: createBaroqueMirrorTexture(true),
    color: 0xffffff,
    roughness: 0.25,
    metalness: 0.45
  });
  placeBoxSvg(sides.south.upperGroup, 322, 313, 358, 315, 74, 118, ovalMirrorMat, false);

  // Porta Ingresso Noce con Sopraluce (x=405..462, y=320, cardini a x=462) — sincronizzata con Smart Cutaway Sud
  placeBottomPivotedBoxSvg(sides.south.lowerCladding, 404, 316, 408, 323, 36, walnutMat, true);
  placeBottomPivotedBoxSvg(sides.south.lowerCladding, 459, 316, 463, 323, 36, walnutMat, true);
  placeBoxSvg(sides.south.upperGroup, 404, 316, 408, 323, 36, 128, walnutMat);
  placeBoxSvg(sides.south.upperGroup, 459, 316, 463, 323, 36, 128, walnutMat);
  placeBoxSvg(sides.south.upperGroup, 404, 316, 463, 323, 102, 105, walnutMat);
  placeBoxSvg(sides.south.upperGroup, 404, 316, 463, 323, 125, 128, walnutMat);
  const frostedTransomMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.25,
    transparent: true,
    opacity: 0.62
  });
  placeBoxSvg(sides.south.upperGroup, 408, 318, 459, 321, 105, 125, frostedTransomMat, false);
  // Anta socchiusa verso l'interno (cardini a x=460, y=319) su south.upperGroup
  const hingePos = svgToWorld3D(460, 319);
  const doorPivot = new THREE.Group();
  doorPivot.position.set(hingePos.x, 0, hingePos.z);
  doorPivot.rotation.y = -0.35;
  const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(52, 102, 3.5), walnutMat);
  doorLeaf.position.set(-26, 51, 0);
  doorLeaf.castShadow = true;
  doorPivot.add(doorLeaf);
  const doorHandle = new THREE.Mesh(new THREE.BoxGeometry(5, 1.8, 5.5), goldMat);
  doorHandle.position.set(-46, 48, 0);
  doorPivot.add(doorHandle);
  sides.south.upperGroup.add(doorPivot);

  // =========================================================================
  // 5. PARETE EST — GRANDE ARMADIO A 6 ANTE (h=128) & NICCHIA BIANCA SUD-EST
  // =========================================================================
  // Zoccolo inferiore + fascia bassa (y_h = 0..36) sempre visibile; parte alta (36..128) in east.upperGroup per Smart Cutaway
  placeBoxSvg(group, 493, 60, 526, 226, 0, 6, honeyTrimMat);
  placeBoxSvg(group, 493, 60, 526, 226, 6, 36, birchMat);
  placeBoxSvg(sides.east.upperGroup, 493, 60, 526, 226, 36, 128, birchMat);
  // Fughe verticali 6 ante + pomelli scuri + serratura
  for (let i = 1; i < 6; i++) {
    const sy = 60 + i * (166 / 6);
    placeBoxSvg(group, 492, sy - 0.5, 493.5, sy + 0.5, 6, 36, honeyTrimMat, false);
    placeBoxSvg(sides.east.upperGroup, 492, sy - 0.5, 493.5, sy + 0.5, 36, 127, honeyTrimMat, false);
  }
  for (const ky of [86, 90, 141, 145, 196, 200]) {
    placeBoxSvg(sides.east.upperGroup, 491.5, ky - 1, 493, ky + 1, 64, 66.5, ironDarkMat, false);
  }
  // Nicchia bianca Sud-Est (x=502..526, y=228..250) con cestino intrecciato beige
  placeBoxSvg(group, 502, 228, 526, 250, 0, 34, pureWhiteMat);
  placeBoxSvg(sides.east.upperGroup, 502, 228, 526, 250, 34, 72, pureWhiteMat);
  placeBoxSvg(group, 506, 232, 522, 246, 8, 20, curtainBeigeMat);

  // =========================================================================
  // 6. SOFFITTO CENTRO — LAMPADARIO "NUVOLETTA" (Pin #3 — Hue Color Singolo)
  // =========================================================================
  const nuvPos = svgToWorld3D(398, 178);
  const nuvGroup = new THREE.Group();
  nuvGroup.position.set(nuvPos.x, 0, nuvPos.z);

  const canopy = new THREE.Mesh(new THREE.CylinderGeometry(4, 5, 2.5, 14), pureWhiteMat);
  canopy.position.y = 136.8;
  nuvGroup.add(canopy);

  const cordCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 136, 0),
    new THREE.Vector3(1.5, 126, -1),
    new THREE.Vector3(0, 117, 0)
  ]);
  const cord = new THREE.Mesh(new THREE.TubeGeometry(cordCurve, 10, 0.55, 6, false), pureWhiteMat);
  nuvGroup.add(cord);

  const nuvOn = Boolean(pin3?.isOn);
  const nuvHex = pin3?.colorHex || pin3?.lightColor || '#fde68a';
  const nuvBri = Math.max(0.15, Math.min(1, (Number(pin3?.brightness) || 85) / 100));

  const cloudMat = new THREE.MeshStandardMaterial({
    color: nuvOn ? new THREE.Color(nuvHex) : new THREE.Color(0xf1f5f9),
    roughness: 0.35,
    transparent: true,
    opacity: nuvOn ? 0.94 : 0.88,
    emissive: nuvOn ? new THREE.Color(nuvHex) : new THREE.Color(0x000000),
    emissiveIntensity: nuvOn ? 0.65 + nuvBri * 0.85 : 0
  });

  // Nuvola scultorea bianca opale (~8 sfere morbide sovrapposte tra y=104..118)
  const cloudPuffs = [
    [0, 110, 0, 8.2],
    [-7.5, 108.5, 1.5, 6.4],
    [7.5, 108.5, -1.5, 6.4],
    [-3.5, 114, -2.5, 6.2],
    [4.0, 113.5, 2.5, 6.0],
    [-11, 106.5, -1.5, 4.8],
    [11, 106.5, 1.5, 4.8],
    [0, 106, 5.5, 5.2]
  ];
  for (const [px, py, pz, r] of cloudPuffs) {
    const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 12), cloudMat);
    puff.position.set(px, py, pz);
    nuvGroup.add(puff);
  }

  if (nuvOn) {
    const pl = new THREE.PointLight(new THREE.Color(nuvHex), 11.0 + nuvBri * 16.0, 340, 0.5);
    pl.position.set(0, 96, 0);
    nuvGroup.add(pl);
    const haloTex = getLightHaloTexture();
    if (haloTex) {
      const haloMat = new THREE.SpriteMaterial({
        map: haloTex,
        color: new THREE.Color(nuvHex),
        transparent: true,
        opacity: +(0.22 + nuvBri * 0.22).toFixed(2),
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const halo = new THREE.Sprite(haloMat);
      const s = 64 + nuvBri * 34;
      halo.scale.set(s, s, 1);
      halo.position.set(0, 110, 0);
      nuvGroup.add(halo);
    }
  }

  group.add(nuvGroup);

  const updateWallCutaway = (wallSidesVisible = {}, wallMode = 'smart') => {
    for (const sideName of ['north', 'east', 'south', 'west']) {
      const bucket = sides[sideName];
      if (!bucket) continue;
      if (wallMode === 'tall') {
        bucket.upperGroup.visible = true;
        bucket.lowerCladding.scale.y = 1;
      } else if (wallMode === 'low') {
        bucket.upperGroup.visible = false;
        bucket.lowerCladding.scale.y = 36 / 74;
      } else {
        const vis = wallSidesVisible?.[sideName] !== false;
        bucket.upperGroup.visible = vis;
        bucket.lowerCladding.scale.y = vis ? 1 : (36 / 74);
      }
    }
  };

  if (opts.wallMode) {
    updateWallCutaway({ north: true, east: true, south: true, west: true }, opts.wallMode);
  }

  return { group, updateWallCutaway };
}
