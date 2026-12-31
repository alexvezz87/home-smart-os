import * as THREE from 'three';
import {
  svgToWorld3D,
  WALL_SEGMENTS_3D,
  OPENINGS_3D
} from '../constants/spatialGeometry';
import { createKitchenDiagonalTileTexture } from './kitchen3dBuilder';
import { createBedroomDiagonalTileTexture } from './bedroom3dBuilder';
import { getRoomDaylightFactor } from './atmosphere3dEngine';

const _textureCache = new Map();

export function createFloorTexture(floorType = 'parquet', dayPhase = 'evening') {
  const key = `${floorType}:${dayPhase}`;
  if (_textureCache.has(key)) return _textureCache.get(key);

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  const nightBoost = dayPhase === 'night' ? 0.78 : dayPhase === 'morning' ? 1.08 : 1.0;
  const tint = (r, g, b) =>
    `rgb(${Math.min(255, Math.round(r * nightBoost))}, ${Math.min(255, Math.round(g * nightBoost))}, ${Math.min(255, Math.round(b * nightBoost))})`;

  if (floorType === 'parquet') {
    ctx.fillStyle = tint(36, 44, 62);
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 2;
    for (let y = 0; y < 256; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
      const offset = (y / 32) % 2 === 0 ? 0 : 64;
      for (let x = offset; x < 256; x += 128) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + 32);
        ctx.stroke();
      }
    }
  } else if (floorType === 'tile') {
    ctx.fillStyle = tint(28, 37, 54);
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = 'rgba(148,163,184,0.12)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 256; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 256);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(256, i);
      ctx.stroke();
    }
  } else if (floorType === 'deck') {
    ctx.fillStyle = tint(32, 29, 34);
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 2;
    for (let x = 0; x < 256; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 256);
      ctx.stroke();
    }
  } else {
    // garage
    ctx.fillStyle = tint(22, 28, 40);
    ctx.fillRect(0, 0, 256, 256);
    ctx.strokeStyle = 'rgba(56,189,248,0.09)';
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 4, 248, 248);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(0.015, 0.015);
  tex.colorSpace = THREE.SRGBColorSpace;
  _textureCache.set(key, tex);
  return tex;
}

function createRadialGlowTexture() {
  const key = '__radial_glow__';
  if (_textureCache.has(key)) return _textureCache.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.38)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  _textureCache.set(key, tex);
  return tex;
}

export function buildRoomFloorMesh(roomDef, dayPhase = 'evening', isSelected = false, isDimmed = false, atmosphere = null) {
  const shape = new THREE.Shape();
  roomDef.vertices.forEach(([vx, vy], idx) => {
    const p = svgToWorld3D(vx, vy);
    if (idx === 0) shape.moveTo(p.x, -p.z);
    else shape.lineTo(p.x, -p.z);
  });
  shape.closePath();

  const geom = new THREE.ShapeGeometry(shape);
  geom.rotateX(-Math.PI / 2);

  const isKitchen = roomDef.id === 'Cucina';
  const isBedroom = roomDef.id === 'Camera da letto';
  const isDiagTile = isBedroom || roomDef.id === 'Ingresso' || roomDef.id === 'Salone' || roomDef.id === 'Corridoio';
  const tex = isKitchen
    ? createKitchenDiagonalTileTexture(dayPhase)
    : isDiagTile
      ? createBedroomDiagonalTileTexture(dayPhase)
      : createFloorTexture(roomDef.floorType, dayPhase);
  const baseFloorColor = (isKitchen || isDiagTile)
    ? (isDimmed ? new THREE.Color('#64748b') : new THREE.Color('#ffffff'))
    : (isSelected ? new THREE.Color('#dbeafe') : isDimmed ? new THREE.Color('#64748b') : new THREE.Color('#cbd5e1'));
  if (atmosphere && !isDimmed) {
    const factor = getRoomDaylightFactor(roomDef.id, atmosphere);
    baseFloorColor.multiplyScalar(factor);
  }
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    roughness: roomDef.floorType === 'tile' ? 0.55 : 0.78,
    metalness: 0.08,
    color: baseFloorColor,
    transparent: isDimmed,
    opacity: isDimmed ? 0.48 : 1.0,
    side: THREE.DoubleSide
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.receiveShadow = true;
  mesh.position.y = 0;
  mesh.userData = { roomId: roomDef.id, interactive: roomDef.interactive };
  return mesh;
}

export function buildWalls3DGroup(showBoxAuto = true, opts = {}) {
  const group = new THREE.Group();
  const wallMatExt = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.75, metalness: 0.1 });
  const wallMatInt = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.78, metalness: 0.08 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.5 });

  const wallMetas = [];
  const openingMetas = [];

  for (const seg of WALL_SEGMENTS_3D) {
    if (seg.kind === 'garage' && !showBoxAuto) continue;
    const p1 = svgToWorld3D(seg.x1, seg.y1);
    const p2 = svgToWorld3D(seg.x2, seg.y2);
    const dx = p2.x - p1.x;
    const dz = p2.z - p1.z;
    const len = Math.hypot(dx, dz);
    if (len < 1) continue;

    const thickness = seg.kind === 'exterior' ? 8 : 6;
    const h = seg.height || 138;
    const lowH = seg.lowHeight || (seg.kind === 'garage' ? 40 : 44);
    const midX = (p1.x + p2.x) / 2;
    const midZ = (p1.z + p2.z) / 2;
    const rotY = -Math.atan2(dz, dx);

    const wallGeom = new THREE.BoxGeometry(len + thickness * 0.5, h, thickness);
    wallGeom.translate(0, h / 2, 0);
    const wallMesh = new THREE.Mesh(
      wallGeom,
      seg.kind === 'interior' ? wallMatInt : wallMatExt
    );
    wallMesh.position.set(midX, 0, midZ);
    wallMesh.rotation.y = rotY;
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;

    const cap = new THREE.Mesh(
      new THREE.BoxGeometry(len + thickness * 0.5, 2.2, thickness + 0.6),
      capMat
    );
    cap.position.set(midX, h + 1.1, midZ);
    cap.rotation.y = rotY;

    const nx = -dz / len;
    const nz = dx / len;
    const wallMeta = { midX, midZ, nx, nz, fullH: h, lowH, kind: seg.kind, wallMesh, capMesh: cap };
    wallMesh.userData.wallMeta = wallMeta;
    wallMetas.push(wallMeta);

    group.add(wallMesh);
    group.add(cap);
  }

  // Finestre, porta d'ingresso, porta cucina, porta-finestra balcone e serranda Box Auto
  const atm = opts?.atmosphere || null;
  const winMat = new THREE.MeshStandardMaterial({
    color: atm?.windowGlassColor ?? 0x38bdf8,
    emissive: atm?.windowGlassEmissive ?? 0x0284c7,
    emissiveIntensity: atm?.windowGlassEmissiveIntensity ?? 0.35,
    transparent: true,
    opacity: atm?.windowGlassOpacity ?? 0.65
  });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x22d3ee, roughness: 0.45 });
  const kitchenDoorMat = new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.58 });
  const garageDoorMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.55 });

  for (const op of OPENINGS_3D) {
    if (op.type === 'garage_door' && !showBoxAuto) continue;
    if (
      op.type === 'balcony_door' ||
      op.type === 'kitchen_door' ||
      op.type === 'bedroom_window' ||
      op.type === 'bedroom_door' ||
      op.type === 'salone_window' ||
      op.type === 'salone_recess_door' ||
      op.type === 'entrance_door'
    ) continue;
    const p1 = svgToWorld3D(op.x1, op.y1);
    const p2 = svgToWorld3D(op.x2, op.y2);
    const dx = p2.x - p1.x;
    const dz = p2.z - p1.z;
    const len = Math.hypot(dx, dz);
    const midX = (p1.x + p2.x) / 2;
    const midZ = (p1.z + p2.z) / 2;

    let fullH = 56;
    let fullY = 84;
    let lowH = 18;
    let lowY = 28;
    let mat = winMat;

    if (op.type === 'garage_door') {
      fullH = 22;
      fullY = 11;
      lowH = 16;
      lowY = 8;
      mat = garageDoorMat;
    } else if (op.type === 'balcony_door') {
      fullH = 114;
      fullY = 57;
      lowH = 38;
      lowY = 19;
      mat = winMat;
    } else if (op.type === 'entrance_door') {
      fullH = 108;
      fullY = 54;
      lowH = 40;
      lowY = 20;
      mat = doorMat;
    } else if (op.type === 'kitchen_door') {
      fullH = 108;
      fullY = 54;
      lowH = 40;
      lowY = 20;
      mat = kitchenDoorMat;
    }

    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(len, fullH, op.type === 'garage_door' ? 6 : 7),
      mat
    );
    mesh.position.set(midX, fullY, midZ);
    mesh.rotation.y = -Math.atan2(dz, dx);

    const openingMeta = {
      midX,
      midZ,
      type: op.type,
      fullH,
      lowH,
      fullY,
      lowY,
      fullScaleY: 1,
      mesh
    };
    mesh.userData.openingMeta = openingMeta;
    openingMetas.push(openingMeta);
    group.add(mesh);
  }

  group.userData.wallMetas = wallMetas;
  group.userData.openingMetas = openingMetas;
  group.userData.wallMode = opts.wallMode || 'smart';

  return group;
}

export const buildWallsAndOpeningsGroup = buildWalls3DGroup;

const _kitchenNorthMid = svgToWorld3D(643, 758);
const _kitchenEastMid = svgToWorld3D(748, 884);
const _kitchenSouthMid = svgToWorld3D(643, 1010);
const _kitchenWestMid = svgToWorld3D(538, 884);

export function applySmartWallCutaway(
  wallsGroup,
  cameraPos,
  targetPos,
  wallMode = 'smart',
  focusRoomId = null,
  roomScenes = null
) {
  if (!wallsGroup?.userData) return;
  const wallMetas = wallsGroup.userData.wallMetas || [];
  const openingMetas = wallsGroup.userData.openingMetas || [];
  const scenes = Array.isArray(roomScenes)
    ? roomScenes.filter(Boolean)
    : (roomScenes ? [roomScenes] : []);

  if (wallMode === 'low') {
    for (const m of wallMetas) {
      m.wallMesh.scale.y = m.lowH / m.fullH;
      m.capMesh.position.y = m.lowH + 1.1;
    }
    for (const o of openingMetas) {
      if (o.type === 'window') {
        o.mesh.visible = false;
      } else {
        o.mesh.visible = true;
        o.mesh.scale.y = o.lowH / o.fullH;
        o.mesh.position.y = o.lowY;
      }
    }
    for (const s of scenes) {
      s?.updateWallCutaway?.({ north: false, east: false, south: false, west: false }, 'low');
    }
    return;
  }

  if (wallMode === 'tall' || !cameraPos || !targetPos) {
    for (const m of wallMetas) {
      m.wallMesh.scale.y = 1;
      m.capMesh.position.y = m.fullH + 1.1;
    }
    for (const o of openingMetas) {
      o.mesh.visible = true;
      o.mesh.scale.y = o.fullScaleY;
      o.mesh.position.y = o.fullY;
    }
    for (const s of scenes) {
      s?.updateWallCutaway?.({ north: true, east: true, south: true, west: true }, 'tall');
    }
    return;
  }

  // Modalità 'smart': abbassa i muri sul lato anteriore tra camera e target
  const vx = cameraPos.x - targetPos.x;
  const vz = cameraPos.z - targetPos.z;
  const vLen = Math.hypot(vx, vz) || 1;
  const ux = vx / vLen;
  const uz = vz / vLen;

  const isForeground = (mx, mz) => {
    const rx = mx - targetPos.x;
    const rz = mz - targetPos.z;
    const dist = Math.hypot(rx, rz) || 1;
    const dot = rx * ux + rz * uz;
    if (focusRoomId) {
      return dot > 12 && (dot / dist) > 0.05;
    }
    return dot > 0.18 * dist;
  };

  for (const m of wallMetas) {
    const front = isForeground(m.midX, m.midZ);
    const targetH = front ? (focusRoomId ? Math.min(m.lowH, 36) : m.lowH) : m.fullH;
    m.wallMesh.scale.y = targetH / m.fullH;
    m.capMesh.position.y = targetH + 1.1;
  }

  for (const o of openingMetas) {
    const front = isForeground(o.midX, o.midZ);
    if (front) {
      if (o.type === 'window') {
        o.mesh.visible = false;
      } else {
        o.mesh.visible = true;
        o.mesh.scale.y = o.lowH / o.fullH;
        o.mesh.position.y = o.lowY;
      }
    } else {
      o.mesh.visible = true;
      o.mesh.scale.y = o.fullScaleY;
      o.mesh.position.y = o.fullY;
    }
  }

  const sidesVisibility = {
    north: !(uz < -0.22),
    east: !(ux > 0.22),
    south: !(uz > 0.22),
    west: !(ux < -0.22)
  };
  for (const s of scenes) {
    s?.updateWallCutaway?.(sidesVisibility, 'smart', { isForeground, focusRoomId });
  }
}

function addBox(group, w, h, d, x, y, z, mat) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

export function buildFurniture3DMesh(item, ctx = {}) {
  const group = new THREE.Group();
  const pos = svgToWorld3D(item.cx, item.cy);
  group.position.set(pos.x, 0, pos.z);
  group.rotation.y = -((Number(item.rotation) || 0) * Math.PI) / 180;

  const w = Math.max(12, Number(item.width) || 40);
  const d = Math.max(12, Number(item.height) || 40);
  const rawH3d = Number(item.height3d) || 50;
  const h = ['wardrobe', 'walkin_rack', 'bookshelf', 'garage_shelf', 'boiler_cabinet'].includes(item.type)
    ? Math.min(rawH3d, 134)
    : rawH3d;

  const woodDark = new THREE.MeshStandardMaterial({ color: 0x3b2f2f, roughness: 0.72 });
  const woodLight = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.65 });
  const fabric = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.88 });
  const fabricAccent = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85 });
  const mattressMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.9 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.35, metalness: 0.65 });
  const ceramicMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.25 });

  switch (item.type) {
    case 'double_bed':
    case 'single_bed': {
      const frameH = Math.max(10, h * 0.35);
      addBox(group, w, frameH, d, 0, frameH / 2, 0, woodDark);
      addBox(group, w * 0.94, h * 0.36, d * 0.92, 0, frameH + h * 0.18, 0, mattressMat);
      addBox(group, 10, h * 0.95, d, -w / 2 + 5, (h * 0.95) / 2, 0, woodDark);
      if (item.type === 'double_bed') {
        addBox(group, w * 0.16, 7, d * 0.34, -w / 2 + 22, frameH + h * 0.38, -d * 0.22, ceramicMat);
        addBox(group, w * 0.16, 7, d * 0.34, -w / 2 + 22, frameH + h * 0.38, d * 0.22, ceramicMat);
      } else {
        addBox(group, w * 0.65, 7, d * 0.18, 0, frameH + h * 0.38, -d / 2 + 16, ceramicMat);
      }
      addBox(group, w * 0.58, 3, d * 0.88, w * 0.14, frameH + h * 0.37, 0, fabric);
      break;
    }
    case 'sofa_l': {
      const arm = Math.min(w, d) * 0.32;
      const seatH = h * 0.45;
      addBox(group, w, seatH, arm, 0, seatH / 2, -d / 2 + arm / 2, fabric);
      addBox(group, arm, seatH, d, -w / 2 + arm / 2, seatH / 2, 0, fabric);
      addBox(group, w, h * 0.45, 10, 0, seatH + h * 0.22, -d / 2 + 5, fabricAccent);
      addBox(group, 10, h * 0.45, d, -w / 2 + 5, seatH + h * 0.22, 0, fabricAccent);
      break;
    }
    case 'sofa':
    case 'armchair': {
      const seatH = h * 0.48;
      addBox(group, w, seatH, d, 0, seatH / 2, 0, fabric);
      addBox(group, w, h * 0.48, 10, 0, seatH + h * 0.24, -d / 2 + 5, fabricAccent);
      addBox(group, 8, h * 0.36, d, -w / 2 + 4, seatH + h * 0.16, 0, fabricAccent);
      addBox(group, 8, h * 0.36, d, w / 2 - 4, seatH + h * 0.16, 0, fabricAccent);
      break;
    }
    case 'bench_pouf':
      addBox(group, w, h * 0.65, d, 0, h * 0.325, 0, fabric);
      break;
    case 'round_pouf': {
      const cyl = new THREE.Mesh(
        new THREE.CylinderGeometry(Math.min(w, d) / 2, Math.min(w, d) / 2, h * 0.7, 20),
        fabric
      );
      cyl.position.y = h * 0.35;
      cyl.castShadow = true;
      group.add(cyl);
      break;
    }
    case 'tv_unit': {
      addBox(group, w, h * 0.45, d, 0, h * 0.225, 0, woodDark);
      const screenMat = new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        roughness: 0.2,
        metalness: 0.7,
        emissive: ctx.tvActive ? 0x3b0764 : 0x000000,
        emissiveIntensity: ctx.tvActive ? 0.55 : 0
      });
      addBox(group, 4, h * 0.82, d * 0.78, 2, h * 0.85, 0, screenMat);
      if (ctx.tvActive || ctx.syncActive) {
        const ambiMat = new THREE.MeshStandardMaterial({
          color: 0xa855f7,
          emissive: 0xa855f7,
          emissiveIntensity: 1.4
        });
        addBox(group, 2, h * 0.72, d * 0.74, -2, h * 0.85, 0, ambiMat);
      }
      break;
    }
    case 'kitchen_l': {
      const topD = d * 0.22;
      const sideW = w * 0.24;
      addBox(group, w, h * 0.9, topD, 0, h * 0.45, -d / 2 + topD / 2, woodLight);
      addBox(group, sideW, h * 0.9, d, w / 2 - sideW / 2, h * 0.45, 0, woodLight);
      addBox(group, w + 2, 4, topD + 2, 0, h * 0.92, -d / 2 + topD / 2, ceramicMat);
      addBox(group, sideW + 2, 4, d + 2, w / 2 - sideW / 2, h * 0.92, 0, ceramicMat);
      break;
    }
    case 'kitchen_linear':
      addBox(group, w, h * 0.9, d, 0, h * 0.45, 0, woodLight);
      addBox(group, w + 2, 4, d + 2, 0, h * 0.92, 0, ceramicMat);
      break;
    case 'stove_unit':
      addBox(group, w, 4, d, 0, h * 0.94, 0, new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2 }));
      break;
    case 'sink_unit':
      addBox(group, w, 4, d, 0, h * 0.94, 0, metalMat);
      break;
    case 'dining_table_round':
    case 'outdoor_table': {
      const r = Math.min(w, d) / 2;
      const top = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 4, 24), woodLight);
      top.position.y = h - 2;
      top.castShadow = true;
      group.add(top);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(4, 6, h - 4, 12), metalMat);
      leg.position.y = (h - 4) / 2;
      group.add(leg);
      break;
    }
    case 'dining_table_rect':
    case 'coffee_table':
    case 'desk': {
      addBox(group, w, 4, d, 0, h - 2, 0, woodLight);
      const legH = h - 4;
      for (const lx of [-w / 2 + 5, w / 2 - 5]) {
        for (const lz of [-d / 2 + 5, d / 2 - 5]) {
          addBox(group, 4, legH, 4, lx, legH / 2, lz, metalMat);
        }
      }
      break;
    }
    case 'desk_l': {
      const armW = w * 0.36;
      const armD = d * 0.56;
      addBox(group, w, 4, armD, 0, h - 2, -d / 2 + armD / 2, woodLight);
      addBox(group, armW, 4, d, -w / 2 + armW / 2, h - 2, 0, woodLight);
      addBox(group, 4, h - 4, armD - 6, w / 2 - 4, (h - 4) / 2, -d / 2 + armD / 2, metalMat);
      addBox(group, armW - 6, h - 4, 4, -w / 2 + armW / 2, (h - 4) / 2, d / 2 - 4, metalMat);
      break;
    }
    case 'shower': {
      addBox(group, w, 5, d, 0, 2.5, 0, ceramicMat);
      const glass = new THREE.MeshStandardMaterial({ color: 0xbae6fd, transparent: true, opacity: 0.32, roughness: 0.1 });
      addBox(group, w, 58, 2, 0, 31, d / 2 - 1, glass);
      break;
    }
    case 'bathtub':
      addBox(group, w, h, d, 0, h / 2, 0, ceramicMat);
      addBox(group, w * 0.78, h * 0.35, d * 0.82, 0, h * 0.86, 0, new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.2 }));
      break;
    case 'vanity_double':
    case 'vanity_single':
      addBox(group, w, h * 0.85, d, 0, h * 0.425, 0, woodLight);
      addBox(group, w + 2, 5, d + 2, 0, h * 0.9, 0, ceramicMat);
      break;
    case 'wc_bidet':
      addBox(group, w, h * 0.8, d, 0, h * 0.4, 0, ceramicMat);
      break;
    case 'washer_dryer': {
      addBox(group, w, h, d, 0, h / 2, 0, ceramicMat);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(Math.min(w, d) * 0.28, 2.5, 10, 20), metalMat);
      ring.position.set(0, h * 0.52, d / 2 + 1);
      group.add(ring);
      break;
    }
    case 'rug':
      addBox(group, w, 2, d, 0, 1, 0, new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.95 }));
      break;
    case 'planter':
      addBox(group, w, h * 0.45, d, 0, h * 0.225, 0, woodDark);
      addBox(group, w * 0.9, h * 0.5, d * 0.92, 0, h * 0.65, 0, new THREE.MeshStandardMaterial({ color: 0x10b981, roughness: 0.85 }));
      break;
    case 'wardrobe':
    case 'walkin_rack':
    case 'bookshelf':
    case 'garage_shelf':
    case 'workbench':
    case 'boiler_cabinet':
    case 'custom_box':
    default:
      addBox(group, w, h, d, 0, h / 2, 0, item.type === 'garage_shelf' || item.type === 'workbench' ? metalMat : woodLight);
      break;
  }

  return group;
}

export function buildBoxAutoShowroomGroup(pins = []) {
  const group = new THREE.Group();
  const evPin = pins.find((p) => p.category === 'ev') || null;
  const wbPin = pins.find((p) => p.category === 'wallbox') || null;
  const carPresent = !evPin || evPin.isAtHome !== false || evPin.cableConnected || evPin.isCharging;
  const isCharging = Boolean(evPin?.isCharging || wbPin?.isCharging);
  const cableReady = Boolean(wbPin?.cablePlugged || evPin?.cableConnected);

  // Scocca Wallbox ABB Terra AC a (156, 510)
  const wbPos = svgToWorld3D(156, 510);
  const wbGroup = new THREE.Group();
  wbGroup.position.set(wbPos.x, 42, wbPos.z);
  addBox(wbGroup, 16, 22, 9, 0, 0, 0, new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.4 }));
  const ledColor = isCharging ? 0x10b981 : cableReady ? 0x38bdf8 : 0x64748b;
  addBox(
    wbGroup,
    10,
    3,
    1.5,
    0,
    4,
    5,
    new THREE.MeshStandardMaterial({ color: ledColor, emissive: ledColor, emissiveIntensity: 1.5 })
  );
  group.add(wbGroup);

  // Stallo a pavimento
  const bayPos = svgToWorld3D(130, 638);
  const bayOutline = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-44, 1.5, -88),
      new THREE.Vector3(44, 1.5, -88),
      new THREE.Vector3(44, 1.5, 88),
      new THREE.Vector3(-44, 1.5, 88)
    ]),
    new THREE.LineBasicMaterial({ color: isCharging ? 0x10b981 : 0x38bdf8, transparent: true, opacity: 0.55 })
  );
  bayOutline.position.set(bayPos.x, 0, bayPos.z);
  group.add(bayOutline);

  if (carPresent) {
    const car = new THREE.Group();
    car.position.set(bayPos.x, 0, bayPos.z);

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.35, metalness: 0.45 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x090d16, roughness: 0.12, metalness: 0.8 });
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.85 });

    // Carrozzeria SUV compatta Volvo EX30
    addBox(car, 68, 22, 148, 0, 17, 0, bodyMat);
    addBox(car, 58, 16, 86, 0, 35, 6, glassMat);
    // 4 Ruote
    for (const wx of [-34, 34]) {
      for (const wz of [-46, 46]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(11, 11, 7, 16), wheelMat);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(wx, 11, wz);
        car.add(wheel);
      }
    }
    // Fari Thor's Hammer anteriori
    const headLight = new THREE.MeshStandardMaterial({ color: 0xe0f2fe, emissive: 0xbae6fd, emissiveIntensity: 1.2 });
    addBox(car, 14, 3, 2, -22, 19, -74, headLight);
    addBox(car, 14, 3, 2, 22, 19, -74, headLight);
    // Fanali posteriori
    const tailLight = new THREE.MeshStandardMaterial({ color: 0xf43f5e, emissive: 0xe11d48, emissiveIntensity: 0.9 });
    addBox(car, 14, 4, 2, -22, 21, 74, tailLight);
    addBox(car, 14, 4, 2, 22, 21, 74, tailLight);

    group.add(car);

    if (isCharging) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(wbPos.x, 36, wbPos.z + 4),
        new THREE.Vector3(wbPos.x + 8, 18, wbPos.z + 24),
        new THREE.Vector3(bayPos.x + 26, 14, bayPos.z - 52),
        new THREE.Vector3(bayPos.x + 30, 20, bayPos.z - 36)
      ]);
      const cableMesh = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 20, 2.2, 8, false),
        new THREE.MeshStandardMaterial({ color: 0x10b981, emissive: 0x10b981, emissiveIntensity: 1.2 })
      );
      group.add(cableMesh);
    }
  }

  return group;
}

export function buildActiveLightsGroup(pins = [], opts = {}) {
  const group = new THREE.Group();
  const glowTex = createRadialGlowTexture();
  let pointLightsCount = 0;

  for (const p of pins) {
    if (!p.isOn || (p.category !== 'light' && p.category !== 'chandelier')) continue;
    if (Number(p.pin) === 51 && !opts?.christmasDecor3d) continue;
    const pos = svgToWorld3D(Number(p.x) * 10, Number(p.y) * 13.37);
    const hex = p.colorHex || p.lightColor || '#fde047';
    const bri = Math.max(0.15, Math.min(1, (Number(p.brightness) || 80) / 100));

    const discMat = new THREE.MeshBasicMaterial({
      map: glowTex,
      color: new THREE.Color(hex),
      transparent: true,
      opacity: +(0.14 + bri * 0.20).toFixed(2),
      depthWrite: false,
      blending: THREE.AdditiveBlending
    });
    const radius = 58 + bri * 52;
    const disc = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2), discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(pos.x, 1.8, pos.z);
    group.add(disc);

    const isCustomRoomLight =
      p.chandelierId === 'cucina' ||
      p.chandelierId === 'giunone' ||
      [1, 3, 4, 9, 14, 15, 18, 20, 21, 23, 25, 26, 27, 29, 51].includes(Number(p.pin));
    if (!isCustomRoomLight && pointLightsCount < 16) {
      const isChand = p.category === 'chandelier';
      const pl = new THREE.PointLight(
        new THREE.Color(hex),
        isChand ? (10.5 + bri * 15.0) : (8.0 + bri * 12.0),
        isChand ? 330 : 270,
        0.5
      );
      pl.position.set(pos.x, isChand ? 96 : 62, pos.z);
      group.add(pl);
      if (glowTex) {
        const haloMat = new THREE.SpriteMaterial({
          map: glowTex,
          color: new THREE.Color(hex),
          transparent: true,
          opacity: +(0.20 + bri * 0.22).toFixed(2),
          blending: THREE.AdditiveBlending,
          depthWrite: false
        });
        const halo = new THREE.Sprite(haloMat);
        const s = isChand ? (58 + bri * 30) : (40 + bri * 24);
        halo.scale.set(s, s, 1);
        halo.position.set(pos.x, isChand ? 104 : 58, pos.z);
        group.add(halo);
      }
      pointLightsCount += 1;
    }
  }

  return group;
}

export function disposeObject3D(root) {
  if (!root) return;
  root.traverse((obj) => {
    if (obj.geometry && typeof obj.geometry.dispose === 'function') {
      obj.geometry.dispose();
    }
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m && typeof m.dispose === 'function') m.dispose();
      }
    }
  });
}
