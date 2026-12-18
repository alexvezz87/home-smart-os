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

function getKitchenHaloTexture() {
  const key = '__kitchen_light_halo__';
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
 * Piastrelle pavimento Cucina beige/cotto caldo posate a 45° con fughe sottili.
 */
export function createKitchenDiagonalTileTexture(dayPhase = 'evening') {
  const key = `kitchen_diag_tile:${dayPhase}`;
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(256, 256);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  const boost = dayPhase === 'night' ? 0.80 : dayPhase === 'morning' ? 1.06 : dayPhase === 'afternoon' ? 1.04 : 0.96;
  const c = (r, g, b) =>
    `rgb(${Math.min(255, Math.round(r * boost))}, ${Math.min(255, Math.round(g * boost))}, ${Math.min(255, Math.round(b * boost))})`;

  ctx.fillStyle = c(209, 188, 160);
  ctx.fillRect(0, 0, 256, 256);

  ctx.save();
  ctx.translate(128, 128);
  ctx.rotate(Math.PI / 4);

  const tile = 64;
  for (let gx = -256; gx < 256; gx += tile) {
    for (let gy = -256; gy < 256; gy += tile) {
      const alt = ((Math.round(gx / tile) + Math.round(gy / tile)) % 2) === 0;
      ctx.fillStyle = alt ? c(216, 194, 165) : c(204, 181, 151);
      ctx.fillRect(gx + 2, gy + 2, tile - 4, tile - 4);

      ctx.fillStyle = 'rgba(255, 248, 238, 0.08)';
      ctx.fillRect(gx + 4, gy + 4, tile - 10, 6);
    }
  }

  ctx.strokeStyle = c(142, 124, 102);
  ctx.lineWidth = 2.5;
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
 * Marmo bianco venato grigio per top cucina ad L e tavolo rotondo.
 */
export function createMarbleTopTexture() {
  const key = 'kitchen_marble_top';
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(256, 256);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 256, 256);

  // Sfumature morbide grigio chiaro
  const grad = ctx.createLinearGradient(0, 0, 256, 256);
  grad.addColorStop(0, 'rgba(226, 232, 240, 0.35)');
  grad.addColorStop(0.5, 'rgba(248, 250, 252, 0.1)');
  grad.addColorStop(1, 'rgba(203, 213, 225, 0.35)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  // Venature grigie organiche
  const veins = [
    [[0, 42], [74, 68], [148, 30], [256, 95], '#cbd5e1', 2.2],
    [[0, 148], [66, 120], [164, 178], [256, 142], '#94a3b8', 1.4],
    [[24, 256], [96, 194], [175, 115], [238, 0], '#cbd5e1', 1.8],
    [[0, 212], [88, 230], [190, 200], [256, 235], '#94a3b8', 1.0]
  ];
  for (const [p0, p1, p2, p3, col, lw] of veins) {
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.moveTo(p0[0], p0[1]);
    ctx.bezierCurveTo(p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  return finalizeTexture(canvas, key, 1, 1, true);
}

/**
 * Passatoia in listelli di bambù marrone scuro con bordatura nera.
 */
export function createBambooRunnerTexture() {
  const key = 'kitchen_bamboo_runner';
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(128, 256);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#4a3222';
  ctx.fillRect(0, 0, 128, 256);

  for (let y = 0; y < 256; y += 8) {
    ctx.fillStyle = (y / 8) % 2 === 0 ? '#5c3f2b' : '#3d281a';
    ctx.fillRect(8, y, 112, 6);
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(8, y + 6, 112, 2);
  }

  // Bordatura tessile nera
  ctx.fillStyle = '#111827';
  ctx.fillRect(0, 0, 8, 256);
  ctx.fillRect(120, 0, 8, 256);
  ctx.fillRect(0, 0, 128, 7);
  ctx.fillRect(0, 249, 128, 7);

  return finalizeTexture(canvas, key, 1, 1, false);
}

/**
 * Piastrelle murali beige crema per fascia bassa (y=0..74) pareti Cucina.
 */
export function createWallTilesTexture() {
  const key = 'kitchen_wall_tiles';
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(128, 128);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#e9dfd0';
  ctx.fillRect(0, 0, 128, 128);

  const step = 32;
  for (let x = 0; x < 128; x += step) {
    for (let y = 0; y < 128; y += step) {
      ctx.fillStyle = ((x / step + y / step) % 2 === 0) ? '#ece3d5' : '#e2d6c3';
      ctx.fillRect(x + 1, y + 1, step - 2, step - 2);
    }
  }
  ctx.strokeStyle = '#cbbba4';
  ctx.lineWidth = 1.5;
  for (let i = 0; i <= 128; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 128);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(128, i);
    ctx.stroke();
  }

  return finalizeTexture(canvas, key, 3, 2, true);
}

/**
 * Legno noce caldo per la porta di ingresso della Cucina.
 */
export function createWoodDoorTexture() {
  const key = 'kitchen_wood_door';
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(128, 256);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#5c3a21';
  ctx.fillRect(0, 0, 128, 256);

  for (let x = 0; x < 128; x += 6) {
    ctx.fillStyle = x % 12 === 0 ? '#4a2e19' : '#684327';
    ctx.fillRect(x, 0, 4, 256);
  }
  ctx.strokeStyle = '#3b2312';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 12, 108, 106);
  ctx.strokeRect(10, 134, 108, 108);

  return finalizeTexture(canvas, key, 1, 1, false);
}

/**
 * 3 micro-texture quadretti stile tarocchi con gatti per parete Ovest.
 */
export function createCatArtTexture(variant = 0) {
  const v = Number(variant) % 3;
  const key = `kitchen_cat_art:${v}`;
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(96, 128);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  const palettes = [
    { bg: '#1e293b', accent: '#f59e0b', cat: '#0f172a' },
    { bg: '#312e4a', accent: '#f472b6', cat: '#f8fafc' },
    { bg: '#1f3a34', accent: '#fde68a', cat: '#d97706' }
  ];
  const pal = palettes[v];

  ctx.fillStyle = '#f5efe6';
  ctx.fillRect(0, 0, 96, 128);
  ctx.fillStyle = pal.bg;
  ctx.fillRect(8, 8, 80, 112);

  ctx.strokeStyle = pal.accent;
  ctx.lineWidth = 2;
  ctx.strokeRect(12, 12, 72, 104);

  // Motivo celeste in alto
  ctx.fillStyle = pal.accent;
  ctx.beginPath();
  ctx.arc(48, 30, 8, 0, Math.PI * 2);
  ctx.fill();

  // Silhouette gatto stilizzato
  ctx.fillStyle = pal.cat;
  ctx.beginPath();
  ctx.ellipse(48, 80, 15, 22, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(48, 54, 10, 0, Math.PI * 2);
  ctx.fill();
  // Orecchie
  ctx.beginPath();
  ctx.moveTo(39, 50);
  ctx.lineTo(41, 38);
  ctx.lineTo(46, 47);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(57, 50);
  ctx.lineTo(55, 38);
  ctx.lineTo(50, 47);
  ctx.fill();

  return finalizeTexture(canvas, key, 1, 1, false);
}

/**
 * Lavagnetta nera "Kitchen Notes" per parete Ovest.
 */
export function createChalkboardTexture() {
  const key = 'kitchen_chalkboard';
  if (_texCache.has(key)) return _texCache.get(key);

  const canvas = makeCanvas(160, 120);
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#6b4f35';
  ctx.fillRect(0, 0, 160, 120);
  ctx.fillStyle = '#14181f';
  ctx.fillRect(8, 8, 144, 104);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 14px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Kitchen Notes', 80, 30);

  ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
  ctx.lineWidth = 1.5;
  for (const ly of [48, 66, 84, 98]) {
    ctx.beginPath();
    ctx.moveTo(22, ly);
    ctx.lineTo(138, ly);
    ctx.stroke();
  }

  return finalizeTexture(canvas, key, 1, 1, false);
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

function placeBottomPivotedBoxSvg(parent, x1, y1, x2, y2, yTop, mat) {
  const p1 = svgToWorld3D(Math.min(x1, x2), Math.min(y1, y2));
  const p2 = svgToWorld3D(Math.max(x1, x2), Math.max(y1, y2));
  const w = Math.max(0.5, p2.x - p1.x);
  const d = Math.max(0.5, p2.z - p1.z);
  const h = Math.max(0.5, yTop);
  const geom = new THREE.BoxGeometry(w, h, d);
  geom.translate(0, h / 2, 0);
  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.set((p1.x + p2.x) / 2, 0, (p1.z + p2.z) / 2);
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

/**
 * Ricostruzione 3D dettagliata della Cucina + Lampadario verde salvia a 3 luci Hue live (#29).
 * Ritorna { group, updateWallCutaway(wallSidesVisible, wallMode) }.
 */
export function buildKitchen3DScene(pins = [], opts = {}) {
  const group = new THREE.Group();
  group.name = 'Kitchen3DScene';

  const sides = createSideBuckets(group);

  // Materiali condivisi
  const creamMat = new THREE.MeshStandardMaterial({ color: 0xd9ceb8, roughness: 0.65, metalness: 0.05 });
  const creamDarkMat = new THREE.MeshStandardMaterial({ color: 0xc9bca3, roughness: 0.7 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xc5a059, roughness: 0.3, metalness: 0.85 });
  const inoxMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.28, metalness: 0.78 });
  const inoxDarkMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.34, metalness: 0.72 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.18, metalness: 0.9 });
  const blackGlassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.15, metalness: 0.6 });
  const frostedGlassMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.25,
    transparent: true,
    opacity: 0.58
  });
  const marbleTex = createMarbleTopTexture();
  const marbleMat = new THREE.MeshStandardMaterial({
    map: marbleTex,
    color: 0xffffff,
    roughness: 0.28,
    metalness: 0.06
  });
  const whitePlasterMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.85 });
  const whiteWoodMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.55 });
  const lightWoodMat = new THREE.MeshStandardMaterial({ color: 0xc8a27a, roughness: 0.62 });
  const wallTileMat = new THREE.MeshStandardMaterial({
    map: createWallTilesTexture(),
    color: 0xffffff,
    roughness: 0.45
  });

  // Lookup dispositivi live dai Pin
  const pinList = Array.isArray(pins) ? pins : [];
  const pin29 = pinList.find((p) => p.chandelierId === 'cucina' || Number(p.pin) === 29) || null;
  const pin31 = pinList.find((p) => Number(p.pin) === 31 || p.thinqRole === 'dishwasher') || null;
  const pin32 = pinList.find((p) => Number(p.pin) === 32 || /presa cucina/i.test(p.name || '')) || null;
  const pin34 = pinList.find((p) => Number(p.pin) === 34 || (p.category === 'valve' && p.room === 'Cucina')) || null;
  const pin56 = pinList.find((p) => Number(p.pin) === 56 || /forno/i.test(p.name || '')) || null;
  const pin59 = pinList.find((p) => Number(p.pin) === 59 || /cappa/i.test(p.name || '')) || null;

  // 1. Passatoia in Bambù (x=666..704, y=795..956)
  const bambooMat = new THREE.MeshStandardMaterial({
    map: createBambooRunnerTexture(),
    color: 0xffffff,
    roughness: 0.82
  });
  placeBoxSvg(group, 666, 795, 704, 956, 0.2, 1.4, bambooMat, false);

  // 2. Rivestimenti Pareti Bicolore (basso piastrelle 0..74, alto bianco 74..136)
  // Nord (y=759..761)
  placeBottomPivotedBoxSvg(sides.north.lowerCladding, 542, 759, 744, 761, 74, wallTileMat);
  placeBoxSvg(sides.north.upperGroup, 542, 759, 744, 761, 74, 136, whitePlasterMat, false);
  // Est (x=744..746)
  placeBottomPivotedBoxSvg(sides.east.lowerCladding, 744, 760, 746, 1007, 74, wallTileMat);
  placeBoxSvg(sides.east.upperGroup, 744, 760, 746, 1007, 74, 136, whitePlasterMat, false);
  // Sud-Ovest (x=541..648, y=1006..1008) - lascia libera porta-finestra x=648..734
  placeBottomPivotedBoxSvg(sides.south.lowerCladding, 541, 1006, 648, 1008, 74, wallTileMat);
  placeBoxSvg(sides.south.upperGroup, 541, 1006, 648, 1008, 74, 136, whitePlasterMat, false);
  placeBottomPivotedBoxSvg(sides.south.lowerCladding, 734, 1006, 745, 1008, 74, wallTileMat);
  placeBoxSvg(sides.south.upperGroup, 734, 1006, 745, 1008, 74, 136, whitePlasterMat, false);
  // Ovest (x=540..542, y=836..1007) - lascia libera porta x=538, y=766..834
  placeBottomPivotedBoxSvg(sides.west.lowerCladding, 540, 836, 542, 1007, 74, wallTileMat);
  placeBoxSvg(sides.west.upperGroup, 540, 836, 542, 1007, 74, 136, whitePlasterMat, false);

  // 3. PARETE NORD (y=758, Ovest -> Est)
  // 3a. Semicolonna Forno (x=554..584, y=761..792)
  placeBoxSvg(group, 554, 761, 584, 790, 0, 6, inoxDarkMat);
  placeBoxSvg(group, 554, 761, 584, 792, 6, 46, creamMat);
  for (const dy of [11, 21, 31, 41]) {
    placeBoxSvg(group, 563, 792, 575, 793.5, dy, dy + 1.5, goldMat, false);
  }
  // Forno ad incasso (y_h=46..76)
  const ovenOn = Boolean(pin56?.isOn && Number(pin56?.powerW) > 25);
  placeBoxSvg(group, 554, 761, 584, 792, 46, 76, inoxMat);
  const ovenGlassMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.12,
    metalness: 0.7,
    emissive: ovenOn ? 0xf59e0b : 0x000000,
    emissiveIntensity: ovenOn ? 0.85 : 0
  });
  placeBoxSvg(group, 557, 791.5, 581, 793, 50, 70, ovenGlassMat);
  placeBoxSvg(group, 558, 793, 580, 794.5, 68, 70, chromeMat, false);
  // Pensiletto vetro satinato sopra forno (in upperGroup Nord)
  placeBoxSvg(sides.north.upperGroup, 554, 761, 584, 784, 78, 122, inoxMat);
  placeBoxSvg(sides.north.upperGroup, 556, 783.5, 582, 785, 80, 120, frostedGlassMat, false);

  // 3b. Colonna Frigo/Freezer Combinato Incasso (x=585..619, y=761..792, h=124)
  placeBoxSvg(group, 585, 761, 619, 790, 0, 6, inoxDarkMat);
  placeBoxSvg(group, 585, 761, 619, 792, 6, 48, creamMat);
  placeBoxSvg(group, 585, 761, 619, 792, 49.5, 124, creamDarkMat);
  placeBoxSvg(group, 612, 792, 614, 793.8, 30, 44, goldMat, false);
  placeBoxSvg(group, 612, 792, 614, 793.8, 56, 76, goldMat, false);

  // 3c. Lato Corto Cucina ad L (x=619..712, y=761..792)
  placeBoxSvg(group, 619, 761, 712, 790, 0, 6, inoxDarkMat);
  placeBoxSvg(group, 619, 761, 712, 792, 6, 45, creamMat);
  placeBoxSvg(group, 619, 761, 712, 793, 45, 47.5, marbleMat);
  for (const hx of [635, 665, 695]) {
    placeBoxSvg(group, hx - 6, 792, hx + 6, 793.5, 38, 39.5, goldMat, false);
  }
  // 3 Pensili superiori Nord + portarotolo (in upperGroup Nord)
  for (const [px1, px2] of [[619, 649], [650, 680], [681, 712]]) {
    placeBoxSvg(sides.north.upperGroup, px1, 761, px2, 783, 78, 122, creamMat);
    placeBoxSvg(sides.north.upperGroup, (px1 + px2) / 2 - 5, 783, (px1 + px2) / 2 + 5, 784.5, 84, 85.5, goldMat, false);
  }
  // Portarotolo sotto pensile
  const rollPos = svgToWorld3D(645, 774);
  const rollMesh = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.8, 14, 12), whiteWoodMat);
  rollMesh.rotation.z = Math.PI / 2;
  rollMesh.position.set(rollPos.x, 73, rollPos.z);
  sides.north.upperGroup.add(rollMesh);

  // Robot da cucina nero stile Bimby (x=698, y=778)
  const bimbyPos = svgToWorld3D(698, 778);
  const bimbyBase = new THREE.Mesh(new THREE.BoxGeometry(11, 5, 12), blackGlassMat);
  bimbyBase.position.set(bimbyPos.x, 50, bimbyPos.z);
  group.add(bimbyBase);
  const bimbyBowl = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 3.2, 9, 14), inoxMat);
  bimbyBowl.position.set(bimbyPos.x - 1, 56, bimbyPos.z);
  group.add(bimbyBowl);

  // 4. PARETE EST (x=748, Nord -> Sud)
  // Basi Nord-Est (y=792..862) + Sud-Est (y=894..958)
  placeBoxSvg(group, 714, 792, 744, 958, 0, 6, inoxDarkMat);
  placeBoxSvg(group, 712, 792, 744, 862, 6, 45, creamMat);
  placeBoxSvg(group, 712, 894, 744, 958, 6, 45, creamMat);
  // Top marmo continuo parete Est
  placeBoxSvg(group, 711, 792, 744, 958, 45, 47.5, marbleMat);
  for (const hy of [812, 844, 916, 944]) {
    placeBoxSvg(group, 710.5, hy - 6, 712, hy + 6, 38, 39.5, goldMat, false);
  }

  // 4a. Piano Cottura a Induzione (x=718..740, y=824..860)
  placeBoxSvg(group, 718, 824, 740, 860, 47.6, 48.6, blackGlassMat);
  const ringMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.4 });
  for (const [rx, ry] of [[724, 833], [734, 833], [724, 850], [734, 850]]) {
    const wp = svgToWorld3D(rx, ry);
    const ring = new THREE.Mesh(new THREE.RingGeometry(3.0, 3.8, 16), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(wp.x, 48.8, wp.z);
    group.add(ring);
  }

  // Cappa Inox a Camino (y_h=82..136, in upperGroup Est)
  const hoodOn = Boolean(pin59?.isOn && Number(pin59?.powerW) > 10);
  placeBoxSvg(sides.east.upperGroup, 714, 822, 744, 862, 82, 88, inoxMat);
  placeBoxSvg(sides.east.upperGroup, 728, 834, 744, 850, 88, 134, inoxDarkMat);
  // Tubo cromato orizzontale verso angolo Nord-Est
  placeBoxSvg(sides.east.upperGroup, 730, 764, 742, 834, 126, 134, chromeMat);
  if (hoodOn) {
    const hoodLedMat = new THREE.MeshStandardMaterial({ color: 0xfef3c7, emissive: 0xfde68a, emissiveIntensity: 1.5 });
    placeBoxSvg(sides.east.upperGroup, 718, 826, 722, 858, 81.2, 82, hoodLedMat, false);
  }

  // 4b. Lavastoviglie LG ThinQ (Pin #31, x=713..744, y=862..894, h=45)
  const dwRunning = Boolean(pin31?.isRunning);
  placeBoxSvg(group, 713, 862, 744, 894, 6, 45, inoxDarkMat);
  placeBoxSvg(group, 711.5, 865, 713, 891, 41, 44, blackGlassMat, false);
  const dwLedMat = new THREE.MeshStandardMaterial({
    color: dwRunning ? 0x10b981 : 0x334155,
    emissive: dwRunning ? 0x22d3ee : 0x000000,
    emissiveIntensity: dwRunning ? 1.8 : 0
  });
  placeBoxSvg(group, 711.2, 874, 712, 882, 42, 43.2, dwLedMat, false);

  // 4c. Lavello Inox 2 Vasche + Gocciolatoio (x=715..743, y=896..956)
  placeBoxSvg(group, 715, 896, 743, 956, 47.5, 48.5, inoxMat);
  placeBoxSvg(group, 718, 916, 738, 934, 48.1, 48.9, inoxDarkMat, false);
  placeBoxSvg(group, 718, 936, 738, 953, 48.1, 48.9, inoxDarkMat, false);
  // Rubinetto cromato a collo d'oca
  const tapBase = svgToWorld3D(739, 935);
  const tapCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(tapBase.x, 48.5, tapBase.z),
    new THREE.Vector3(tapBase.x, 60, tapBase.z),
    new THREE.Vector3(tapBase.x - 5, 64, tapBase.z),
    new THREE.Vector3(tapBase.x - 9, 57, tapBase.z)
  ]);
  const tapMesh = new THREE.Mesh(new THREE.TubeGeometry(tapCurve, 12, 1.1, 8, false), chromeMat);
  group.add(tapMesh);

  // Pensili Beige + Scolapiatti Vetro Satinato sopra Lavello (y_h=76..122, in upperGroup Est)
  placeBoxSvg(sides.east.upperGroup, 722, 895, 744, 957, 76, 86, inoxMat);
  placeBoxSvg(sides.east.upperGroup, 721, 897, 722.5, 955, 77.5, 84.5, frostedGlassMat, false);
  placeBoxSvg(sides.east.upperGroup, 722, 895, 744, 957, 86, 122, creamMat);
  placeBoxSvg(sides.east.upperGroup, 720.8, 910, 722, 922, 89, 90.5, goldMat, false);
  placeBoxSvg(sides.east.upperGroup, 720.8, 932, 722, 944, 89, 90.5, goldMat, false);

  // 4d. Scaffale Bianco 5 Ripiani "Angolo Snack & Colazione" (Pin #32, x=716..744, y=960..1002, h=108)
  for (const [px, py] of [[717, 961], [742, 961], [717, 1001], [742, 1001]]) {
    placeBoxSvg(group, px - 1, py - 1, px + 1, py + 1, 0, 108, whiteWoodMat);
  }
  for (const sy of [14, 38, 62, 86, 106]) {
    placeBoxSvg(group, 716, 960, 744, 1002, sy, sy + 2, whiteWoodMat);
  }
  // Ripiano 5 (top): spremiagrumi & frullatore crema stile Smeg
  const smegCreamMat = new THREE.MeshStandardMaterial({ color: 0xf5ebd6, roughness: 0.32 });
  placeBoxSvg(group, 723, 966, 735, 978, 108, 118, smegCreamMat);
  placeBoxSvg(group, 724, 984, 734, 994, 108, 122, smegCreamMat);
  // Ripiano 4: bollitore & tostapane crema stile Smeg
  placeBoxSvg(group, 723, 965, 735, 977, 88, 99, smegCreamMat);
  placeBoxSvg(group, 722, 982, 736, 996, 88, 96, smegCreamMat);
  // Ripiano 3: Microonde bianco Samsung con sportello scuro
  placeBoxSvg(group, 719, 965, 741, 997, 64, 79, whiteWoodMat);
  placeBoxSvg(group, 718.5, 967, 719.5, 989, 66, 77, blackGlassMat, false);
  // Ripiano 2: Friggitrice ad aria nera doppio cestello (LED caldo se pin32?.powerW > 15)
  const airFryerActive = Number(pin32?.powerW) > 15;
  placeBoxSvg(group, 720, 968, 740, 994, 40, 56, blackGlassMat);
  if (airFryerActive) {
    const afLed = new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 1.8 });
    placeBoxSvg(group, 719.2, 977, 720.2, 985, 52, 54.5, afLed, false);
  }

  // 5. PARETE SUD (y=1010)
  // 5a. Porta-finestra Doppia Bianca (x=648..734, h=122) + tende + cassonetto (in upperGroup Sud)
  const atm = opts?.atmosphere || null;
  const windowGlassMat = new THREE.MeshStandardMaterial({
    color: atm?.windowGlassColor ?? 0xbae6fd,
    emissive: atm?.windowGlassEmissive ?? 0x38bdf8,
    emissiveIntensity: atm?.windowGlassEmissiveIntensity ?? 0.18,
    roughness: 0.15,
    transparent: true,
    opacity: atm?.windowGlassOpacity ?? 0.42
  });
  const curtainMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.9,
    transparent: true,
    opacity: 0.72
  });
  placeBoxSvg(sides.south.upperGroup, 648, 1007, 734, 1011, 2, 122, windowGlassMat, false);
  placeBoxSvg(sides.south.upperGroup, 648, 1006, 651, 1012, 0, 122, whiteWoodMat);
  placeBoxSvg(sides.south.upperGroup, 731, 1006, 734, 1012, 0, 122, whiteWoodMat);
  placeBoxSvg(sides.south.upperGroup, 689.5, 1006, 692.5, 1012, 0, 122, whiteWoodMat);
  placeBoxSvg(sides.south.upperGroup, 648, 1006, 734, 1012, 118, 122, whiteWoodMat);
  // Tende plissettate bianche ai lati
  placeBoxSvg(sides.south.upperGroup, 650, 1003, 666, 1007, 4, 120, curtainMat, false);
  placeBoxSvg(sides.south.upperGroup, 716, 1003, 732, 1007, 4, 120, curtainMat, false);
  // Cassonetto tapparella superiore
  placeBoxSvg(sides.south.upperGroup, 646, 1004, 736, 1012, 122, 136, whiteWoodMat);

  // 5b. Nicchia Sud-Ovest (x=540..634, y=986..1006)
  // Termosifone bianco a elementi (Pin #34)
  const radHeating = Boolean(pin34?.isHeating || (Number(pin34?.valvePercent) || 0) > 15);
  const radMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.35,
    emissive: radHeating ? 0xea580c : 0x000000,
    emissiveIntensity: radHeating ? 0.32 : 0
  });
  for (let rx = 572; rx <= 622; rx += 5.5) {
    placeBoxSvg(group, rx, 995, rx + 3.5, 1004, 12, 58, radMat);
  }
  placeBoxSvg(group, 570, 997, 626, 1002, 14, 17, radMat, false);
  placeBoxSvg(group, 570, 997, 626, 1002, 52, 55, radMat, false);

  // 2 Mensole bianche (y_h=88 e 108) con libri colorati & vasetti (in upperGroup Sud)
  placeBoxSvg(sides.south.upperGroup, 568, 990, 634, 1006, 86, 88, whiteWoodMat);
  placeBoxSvg(sides.south.upperGroup, 574, 990, 634, 1006, 106, 108, whiteWoodMat);
  const bookColors = [0xef4444, 0x3b82f6, 0x10b981, 0xf59e0b, 0x8b5cf6, 0xec4899];
  bookColors.forEach((col, i) => {
    const bx = 576 + i * 6.5;
    placeBoxSvg(
      sides.south.upperGroup,
      bx,
      993,
      bx + 4.5,
      1004,
      88,
      100 + (i % 3) * 2,
      new THREE.MeshStandardMaterial({ color: col, roughness: 0.7 })
    );
  });
  // Mini-TV vintage bianca su mensolina d'angolo (x=554, y=996, y_h=78)
  placeBoxSvg(sides.south.upperGroup, 544, 988, 566, 1005, 76, 78, whiteWoodMat);
  placeBoxSvg(sides.south.upperGroup, 547, 990, 563, 1002, 78, 91, whiteWoodMat);
  placeBoxSvg(sides.south.upperGroup, 549, 989.2, 561, 990.5, 80, 89, blackGlassMat, false);

  // 6. PARETE OVEST (x=538)
  // 6a. Porta Legno Noce con Sopraluce Vetro Scuro (x=538, y=766..834)
  const walnutMat = new THREE.MeshStandardMaterial({
    map: createWoodDoorTexture(),
    color: 0xffffff,
    roughness: 0.6
  });
  placeBottomPivotedBoxSvg(sides.west.lowerCladding, 536, 766, 541, 834, 74, walnutMat);
  placeBoxSvg(sides.west.upperGroup, 536, 766, 541, 834, 74, 102, walnutMat);
  placeBoxSvg(sides.west.upperGroup, 541, 822, 542.5, 829, 48, 50, goldMat, false);
  placeBoxSvg(sides.west.upperGroup, 536, 766, 541, 834, 102, 126, blackGlassMat, false);

  // 6b. Credenzina Bassa Bianca con Top Legno Chiaro (x=542..566, y=882..974, h=46)
  placeBoxSvg(group, 542, 882, 566, 974, 0, 44, whiteWoodMat);
  placeBoxSvg(group, 541, 881, 567, 975, 44, 46, lightWoodMat);
  // Macchina del caffè bianca + Gasatore nero (SodaStream)
  placeBoxSvg(group, 546, 894, 562, 910, 46, 62, whiteWoodMat);
  placeBoxSvg(group, 548, 928, 560, 940, 46, 66, blackGlassMat);
  // Vaschetta/ciotole a terra vicino alla porta (y=844..874)
  placeBoxSvg(group, 544, 844, 564, 874, 0, 1.5, inoxDarkMat, false);
  for (const cy of [852, 866]) {
    const bp = svgToWorld3D(554, cy);
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 3.8, 3, 14), inoxMat);
    bowl.position.set(bp.x, 3, bp.z);
    group.add(bowl);
  }

  // 6c. Decorazioni Parete Ovest (in upperGroup Ovest)
  // 3 quadretti stile tarocchi con gatti (y_h=86..104)
  [892, 922, 952].forEach((cy, idx) => {
    const artMat = new THREE.MeshStandardMaterial({
      map: createCatArtTexture(idx),
      color: 0xffffff,
      roughness: 0.65
    });
    placeBoxSvg(sides.west.upperGroup, 542, cy - 8, 543.5, cy + 8, 86, 104, artMat, false);
  });
  // Orologio rotondo beige sopra (y_h=114)
  const clockPos = svgToWorld3D(543, 922);
  const clockMesh = new THREE.Mesh(new THREE.CylinderGeometry(9, 9, 2, 20), creamMat);
  clockMesh.rotation.z = Math.PI / 2;
  clockMesh.position.set(clockPos.x, 115, clockPos.z);
  sides.west.upperGroup.add(clockMesh);
  // Lavagnetta nera "Kitchen Notes" (y=850, y_h=88)
  const chalkMat = new THREE.MeshStandardMaterial({
    map: createChalkboardTexture(),
    color: 0xffffff,
    roughness: 0.85
  });
  placeBoxSvg(sides.west.upperGroup, 542, 838, 543.5, 864, 80, 98, chalkMat, false);

  // 7. CENTRO SUD-OVEST — ZONA PRANZO
  // 7a. Tavolo Rotondo in Marmo Bianco Venato (cx=608, cy=926, r=34, h=43)
  const tblPos = svgToWorld3D(608, 926);
  const tblTop = new THREE.Mesh(new THREE.CylinderGeometry(34, 34, 2.5, 32), marbleMat);
  tblTop.position.set(tblPos.x, 42.5, tblPos.z);
  tblTop.castShadow = true;
  tblTop.receiveShadow = true;
  group.add(tblTop);

  // Gambe bianche incrociate a X
  for (const ang of [Math.PI / 4, -Math.PI / 4]) {
    const leg1 = new THREE.Mesh(new THREE.BoxGeometry(3.2, 46, 3.2), whiteWoodMat);
    leg1.position.set(tblPos.x, 21, tblPos.z);
    leg1.rotation.y = ang;
    leg1.rotation.z = 0.48;
    leg1.castShadow = true;
    group.add(leg1);

    const leg2 = new THREE.Mesh(new THREE.BoxGeometry(3.2, 46, 3.2), whiteWoodMat);
    leg2.position.set(tblPos.x, 21, tblPos.z);
    leg2.rotation.y = ang;
    leg2.rotation.z = -0.48;
    leg2.castShadow = true;
    group.add(leg2);
  }
  // Centrotavola: vaso rosa con fiori + ciotola
  const vaseMat = new THREE.MeshStandardMaterial({ color: 0xf472b6, roughness: 0.35 });
  const vase = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 4.5, 11, 14), vaseMat);
  vase.position.set(tblPos.x - 4, 49, tblPos.z - 2);
  group.add(vase);
  const flowerMat = new THREE.MeshStandardMaterial({ color: 0x34d399, roughness: 0.75 });
  const foliage = new THREE.Mesh(new THREE.DodecahedronGeometry(6, 0), flowerMat);
  foliage.position.set(tblPos.x - 4, 57, tblPos.z - 2);
  group.add(foliage);
  const centerBowl = new THREE.Mesh(new THREE.CylinderGeometry(6, 4, 3.5, 14), ceramicBowlMat());
  centerBowl.position.set(tblPos.x + 8, 45.5, tblPos.z + 5);
  group.add(centerBowl);

  // 7b. 2 Sedie Imbottite Arrotondate Tortora (#b8ab9c)
  const chairMat = new THREE.MeshStandardMaterial({ color: 0xb8ab9c, roughness: 0.85 });
  const chairLegMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.5, metalness: 0.4 });
  for (const [cx, cy, rotY] of [[608, 878, 0], [648, 932, -Math.PI / 2]]) {
    const cp = svgToWorld3D(cx, cy);
    const chair = new THREE.Group();
    chair.position.set(cp.x, 0, cp.z);
    chair.rotation.y = rotY;
    const seat = new THREE.Mesh(new THREE.CylinderGeometry(11, 11, 4, 18), chairMat);
    seat.position.y = 24;
    seat.castShadow = true;
    chair.add(seat);
    const back = new THREE.Mesh(
      new THREE.CylinderGeometry(11.5, 11.5, 18, 18, 1, true, Math.PI * 0.65, Math.PI * 0.7),
      new THREE.MeshStandardMaterial({ color: 0xb8ab9c, roughness: 0.85, side: THREE.DoubleSide })
    );
    back.position.y = 33;
    chair.add(back);
    for (const [lx, lz] of [[-6, -6], [6, -6], [-6, 6], [6, 6]]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.7, 23, 8), chairLegMat);
      leg.position.set(lx, 11.5, lz);
      chair.add(leg);
    }
    group.add(chair);
  }

  // 7c. Seggiolone grigio-azzurro nell'angolo Sud-Ovest vicino al termosifone
  const hcMat = new THREE.MeshStandardMaterial({ color: 0x7c98ab, roughness: 0.65 });
  const hcPos = svgToWorld3D(558, 974);
  const highChair = new THREE.Group();
  highChair.position.set(hcPos.x, 0, hcPos.z);
  for (const [lx, lz] of [[-6, -6], [6, -6], [-6, 6], [6, 6]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.8, 34, 8), whiteWoodMat);
    leg.position.set(lx, 17, lz);
    highChair.add(leg);
  }
  const hcSeat = new THREE.Mesh(new THREE.BoxGeometry(15, 12, 14), hcMat);
  hcSeat.position.y = 38;
  highChair.add(hcSeat);
  const hcTray = new THREE.Mesh(new THREE.BoxGeometry(16, 2, 10), whiteWoodMat);
  hcTray.position.set(0, 44, -6);
  highChair.add(hcTray);
  group.add(highChair);

  // 8. SOFFITTO CENTRO (Pin #29 — Lampadario Cucina Verde Salvia a 3 Luci Philips Hue)
  const chandPos = svgToWorld3D(640, 884);
  const chand = new THREE.Group();
  chand.position.set(chandPos.x, 0, chandPos.z);

  const sageMat = new THREE.MeshStandardMaterial({ color: 0x7d9b84, roughness: 0.5, metalness: 0.15 });
  const roseMat = new THREE.MeshStandardMaterial({ color: 0xc08497, roughness: 0.45 });

  // Rosone a soffitto verde salvia
  const canopy = new THREE.Mesh(new THREE.CylinderGeometry(5, 7, 3, 16), sageMat);
  canopy.position.y = 136.5;
  chand.add(canopy);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(4, 1, 2), sageMat);
    leaf.position.set(Math.cos(a) * 6, 135, Math.sin(a) * 6);
    leaf.rotation.y = -a;
    chand.add(leaf);
  }

  // 3 catene inclinate fino alla ghiera centrale
  const ringY = 114;
  for (let i = 0; i < 3; i++) {
    const a = (i * 2 * Math.PI) / 3;
    const chainCurve = new THREE.LineCurve3(
      new THREE.Vector3(Math.cos(a) * 2.5, 135, Math.sin(a) * 2.5),
      new THREE.Vector3(Math.cos(a) * 8, ringY + 1, Math.sin(a) * 8)
    );
    const chain = new THREE.Mesh(new THREE.TubeGeometry(chainCurve, 4, 0.55, 6, false), sageMat);
    chand.add(chain);
  }

  // Ghiera centrale verde salvia + roselline rosa
  const centerRing = new THREE.Mesh(new THREE.TorusGeometry(8, 1.4, 8, 20), sageMat);
  centerRing.rotation.x = Math.PI / 2;
  centerRing.position.y = ringY;
  chand.add(centerRing);
  for (let i = 0; i < 3; i++) {
    const a = (i * 2 * Math.PI) / 3 + Math.PI / 3;
    const rose = new THREE.Mesh(new THREE.SphereGeometry(1.6, 8, 8), roseMat);
    rose.position.set(Math.cos(a) * 9, ringY, Math.sin(a) * 9);
    chand.add(rose);
  }

  // Risoluzione stato live dei 3 bulbi Philips Hue
  const bulbsInput = Array.isArray(pin29?.bulbs) && pin29.bulbs.length > 0 ? pin29.bulbs : null;
  const bulbStates = [0, 1, 2].map((idx) => {
    const b = bulbsInput ? (bulbsInput[idx] || bulbsInput[0]) : pin29;
    const isOn = Boolean(b?.isOn);
    const hex = b?.colorHex || b?.lightColor || pin29?.colorHex || '#fde68a';
    const bri = Math.max(0.15, Math.min(1, (Number(b?.brightness ?? pin29?.brightness) || 80) / 100));
    return { isOn, hex, bri };
  });
  const activeBulbs = bulbStates.filter((b) => b.isOn);
  const anyBulbOn = activeBulbs.length > 0;

  // Coppa centrale in vetro satinato inciso
  const bowlMat = new THREE.MeshStandardMaterial({
    color: anyBulbOn ? 0xfef3c7 : 0xe2e8f0,
    roughness: 0.25,
    transparent: true,
    opacity: 0.82,
    emissive: anyBulbOn ? new THREE.Color(activeBulbs[0].hex) : new THREE.Color(0x000000),
    emissiveIntensity: anyBulbOn ? 0.55 : 0
  });
  const centralBowl = new THREE.Mesh(new THREE.SphereGeometry(8.5, 16, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), bowlMat);
  centralBowl.position.y = ringY;
  chand.add(centralBowl);

  // 3 bracci ricurvi verde salvia + 3 gocce pendenti Hue live
  for (let i = 0; i < 3; i++) {
    const a = (i * 2 * Math.PI) / 3;
    const armCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.cos(a) * 8, ringY, Math.sin(a) * 8),
      new THREE.Vector3(Math.cos(a) * 16, ringY + 5, Math.sin(a) * 16),
      new THREE.Vector3(Math.cos(a) * 20, ringY - 2, Math.sin(a) * 20)
    ]);
    const armMesh = new THREE.Mesh(new THREE.TubeGeometry(armCurve, 10, 0.9, 8, false), sageMat);
    chand.add(armMesh);

    const bs = bulbStates[i];
    const dropMat = new THREE.MeshStandardMaterial({
      color: bs.isOn ? new THREE.Color(bs.hex) : new THREE.Color(0xe2e8f0),
      roughness: 0.2,
      transparent: true,
      opacity: bs.isOn ? 0.95 : 0.72,
      emissive: bs.isOn ? new THREE.Color(bs.hex) : new THREE.Color(0x000000),
      emissiveIntensity: bs.isOn ? 0.7 + bs.bri * 0.9 : 0
    });
    const drop = new THREE.Mesh(new THREE.SphereGeometry(3.4, 14, 12), dropMat);
    drop.scale.set(0.85, 1.3, 0.85);
    drop.position.set(Math.cos(a) * 20, ringY - 6.5, Math.sin(a) * 20);
    chand.add(drop);
  }

  if (anyBulbOn) {
    const avgBri = activeBulbs.reduce((s, b) => s + b.bri, 0) / activeBulbs.length;
    const pl = new THREE.PointLight(new THREE.Color(activeBulbs[0].hex), 11.0 + avgBri * 16.0, 340, 0.5);
    pl.position.set(0, 100, 0);
    chand.add(pl);
    const haloTex = getKitchenHaloTexture();
    if (haloTex) {
      const haloMat = new THREE.SpriteMaterial({
        map: haloTex,
        color: new THREE.Color(activeBulbs[0].hex),
        transparent: true,
        opacity: +(0.22 + avgBri * 0.22).toFixed(2),
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const halo = new THREE.Sprite(haloMat);
      const s = 62 + avgBri * 32;
      halo.scale.set(s, s, 1);
      halo.position.set(0, 112, 0);
      chand.add(halo);
    }
  }

  group.add(chand);

  const updateWallCutaway = (wallSidesVisible = {}, wallMode = 'smart') => {
    for (const sideName of ['north', 'east', 'south', 'west']) {
      const bucket = sides[sideName];
      if (!bucket) continue;
      if (wallMode === 'tall') {
        bucket.upperGroup.visible = true;
        bucket.lowerCladding.scale.y = 1;
      } else if (wallMode === 'low') {
        bucket.upperGroup.visible = false;
        bucket.lowerCladding.scale.y = 40 / 74;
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

function ceramicBowlMat() {
  return new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.25 });
}
