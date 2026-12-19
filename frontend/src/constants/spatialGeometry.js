/**
 * Geometria architettonica 1:1 condivisa per il motore 3D isometrico (autonoma in frontend/src/).
 * Nessun import da ../../src o ../../public per garantire il build Docker isolated frontend-builder.
 */

export const WORLD_ORIGIN = Object.freeze({ x: 435, y: 640 });

export function svgToWorld3D(svgX, svgY) {
  return {
    x: Number(svgX) - WORLD_ORIGIN.x,
    z: Number(svgY) - WORLD_ORIGIN.y
  };
}

export function pinPctToWorld3D(xPct, yPct) {
  return svgToWorld3D(Number(xPct) * 10, Number(yPct) * 13.37);
}

export const ROOMS_3D_DEFS = [
  {
    id: 'Camera da letto',
    shortLabel: 'Camera',
    floorType: 'parquet',
    interactive: true,
    isPertinence: false,
    vertices: [[240, 55], [530, 55], [530, 252], [492, 252], [492, 320], [240, 320]],
    centerSvg: [385, 185],
    cameraFocus: { target: [385, 185], distance: 660, polarDeg: 44, azimuthDeg: 34 }
  },
  {
    id: 'Balcone Nord',
    shortLabel: 'Balcone Nord',
    floorType: 'deck',
    interactive: false,
    isPertinence: false,
    vertices: [[530, 55], [735, 55], [735, 252], [530, 252]],
    centerSvg: [635, 150],
    cameraFocus: { target: [635, 150], distance: 520, polarDeg: 44, azimuthDeg: 36 }
  },
  {
    id: 'Bagno Alex',
    shortLabel: 'Bagno Alex',
    floorType: 'tile',
    interactive: true,
    isPertinence: false,
    vertices: [[240, 320], [390, 320], [390, 492], [240, 492]],
    centerSvg: [315, 405],
    cameraFocus: { target: [315, 405], distance: 470, polarDeg: 42, azimuthDeg: 34 }
  },
  {
    id: 'Cameretta',
    shortLabel: 'Cameretta',
    floorType: 'parquet',
    interactive: true,
    isPertinence: false,
    vertices: [[492, 252], [735, 252], [735, 455], [492, 455]],
    centerSvg: [614, 355],
    cameraFocus: { target: [614, 355], distance: 580, polarDeg: 44, azimuthDeg: 36 }
  },
  {
    id: 'Bagno Cinzia',
    shortLabel: 'Bagno Cinzia',
    floorType: 'tile',
    interactive: true,
    isPertinence: false,
    vertices: [[600, 455], [815, 455], [815, 592], [600, 592]],
    centerSvg: [705, 524],
    cameraFocus: { target: [705, 524], distance: 520, polarDeg: 44, azimuthDeg: 36 }
  },
  {
    id: 'Ripostiglio',
    shortLabel: 'Rip.',
    floorType: 'tile',
    interactive: false,
    isPertinence: false,
    vertices: [[452, 518], [538, 518], [538, 665], [452, 665]],
    centerSvg: [495, 592],
    cameraFocus: { target: [495, 592], distance: 440, polarDeg: 42, azimuthDeg: 36 }
  },
  {
    id: 'Cabina armadio',
    shortLabel: 'Cabina',
    floorType: 'parquet',
    interactive: true,
    isPertinence: false,
    vertices: [[538, 592], [815, 592], [815, 758], [538, 758]],
    centerSvg: [676, 675],
    cameraFocus: { target: [676, 675], distance: 580, polarDeg: 44, azimuthDeg: 36 }
  },
  {
    id: 'Corridoio',
    shortLabel: 'Corridoio',
    floorType: 'parquet',
    interactive: true,
    isPertinence: false,
    vertices: [[390, 320], [492, 320], [492, 455], [600, 455], [600, 592], [538, 592], [538, 518], [452, 518], [452, 665], [390, 665]],
    centerSvg: [445, 480],
    cameraFocus: { target: [460, 490], distance: 680, polarDeg: 45, azimuthDeg: 36 }
  },
  {
    id: 'Ingresso',
    shortLabel: 'Ingresso',
    floorType: 'tile',
    interactive: true,
    isPertinence: false,
    vertices: [[390, 665], [538, 665], [538, 768], [390, 768]],
    centerSvg: [464, 716],
    cameraFocus: { target: [464, 716], distance: 460, polarDeg: 42, azimuthDeg: 36 }
  },
  {
    id: 'Salone',
    shortLabel: 'Salone',
    floorType: 'tile',
    interactive: true,
    isPertinence: false,
    vertices: [[235, 768], [538, 768], [538, 1010], [640, 1010], [640, 1112], [538, 1112], [538, 1222], [235, 1222]],
    centerSvg: [390, 980],
    cameraFocus: { target: [390, 980], distance: 840, polarDeg: 46, azimuthDeg: 38 }
  },
  {
    id: 'Cucina',
    shortLabel: 'Cucina',
    floorType: 'tile',
    interactive: true,
    isPertinence: false,
    vertices: [[538, 758], [748, 758], [748, 1010], [538, 1010]],
    centerSvg: [643, 884],
    cameraFocus: { target: [643, 884], distance: 600, polarDeg: 44, azimuthDeg: -38 }
  },
  {
    id: 'Box Auto',
    shortLabel: 'Box Auto',
    floorType: 'garage',
    interactive: true,
    isPertinence: true,
    vertices: [[55, 500], [205, 500], [205, 755], [55, 755]],
    centerSvg: [130, 628],
    cameraFocus: { target: [130, 628], distance: 540, polarDeg: 44, azimuthDeg: 34 }
  },
  {
    id: 'Balcone Sud',
    shortLabel: 'Balcone Sud',
    floorType: 'deck',
    interactive: false,
    isPertinence: false,
    vertices: [[640, 1010], [748, 1010], [748, 1222], [538, 1222], [538, 1112], [640, 1112]],
    centerSvg: [644, 1150],
    cameraFocus: { target: [644, 1150], distance: 520, polarDeg: 44, azimuthDeg: 38 }
  }
];

export const WALL_SEGMENTS_3D = [
  // Perimetro Casa (Muri a piena altezza 138, con lowHeight 44 per Smart Cutaway)
  { x1: 240, y1: 55, x2: 735, y2: 55, kind: 'exterior', height: 138, lowHeight: 44 },
  { x1: 735, y1: 55, x2: 735, y2: 455, kind: 'exterior', height: 138, lowHeight: 44 },
  { x1: 735, y1: 455, x2: 815, y2: 455, kind: 'exterior', height: 138, lowHeight: 44 },
  { x1: 815, y1: 455, x2: 815, y2: 758, kind: 'exterior', height: 138, lowHeight: 44 },
  { x1: 815, y1: 758, x2: 748, y2: 758, kind: 'exterior', height: 138, lowHeight: 44 },
  { x1: 748, y1: 758, x2: 748, y2: 1010, kind: 'exterior', height: 138, lowHeight: 44 },
  { x1: 748, y1: 1010, x2: 748, y2: 1222, kind: 'exterior', height: 138, lowHeight: 44 },
  { x1: 235, y1: 1222, x2: 748, y2: 1222, kind: 'exterior', height: 138, lowHeight: 44 },
  { x1: 235, y1: 768, x2: 235, y2: 1222, kind: 'exterior', height: 138, lowHeight: 44 },
  { x1: 235, y1: 768, x2: 390, y2: 768, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 390, y1: 492, x2: 240, y2: 492, kind: 'exterior', height: 138, lowHeight: 44 },
  { x1: 240, y1: 55, x2: 240, y2: 492, kind: 'exterior', height: 138, lowHeight: 44 },

  // Tramezzi interni
  { x1: 530, y1: 55, x2: 530, y2: 252, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 240, y1: 320, x2: 405, y2: 320, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 462, y1: 320, x2: 492, y2: 320, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 492, y1: 252, x2: 605, y2: 252, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 685, y1: 252, x2: 735, y2: 252, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 492, y1: 252, x2: 492, y2: 455, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 492, y1: 455, x2: 510, y2: 455, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 558, y1: 455, x2: 735, y2: 455, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 390, y1: 320, x2: 390, y2: 355, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 390, y1: 405, x2: 390, y2: 680, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 390, y1: 738, x2: 390, y2: 768, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 600, y1: 455, x2: 600, y2: 485, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 600, y1: 535, x2: 600, y2: 592, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 600, y1: 592, x2: 815, y2: 592, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 452, y1: 518, x2: 472, y2: 518, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 516, y1: 518, x2: 538, y2: 518, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 538, y1: 518, x2: 538, y2: 758, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 452, y1: 518, x2: 452, y2: 665, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 452, y1: 665, x2: 538, y2: 665, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 538, y1: 758, x2: 748, y2: 758, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 538, y1: 835, x2: 538, y2: 1010, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 538, y1: 1010, x2: 648, y2: 1010, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 734, y1: 1010, x2: 748, y2: 1010, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 640, y1: 1010, x2: 640, y2: 1112, kind: 'interior', height: 138, lowHeight: 44 },
  { x1: 538, y1: 1112, x2: 558, y2: 1112, kind: 'exterior', height: 138, lowHeight: 44 },
  { x1: 624, y1: 1112, x2: 640, y2: 1112, kind: 'exterior', height: 138, lowHeight: 44 },
  { x1: 538, y1: 1112, x2: 538, y2: 1222, kind: 'interior', height: 138, lowHeight: 44 },

  // Pertinenza Box Auto (staccata ad Ovest)
  { x1: 55, y1: 500, x2: 205, y2: 500, kind: 'garage', height: 128, lowHeight: 40 },
  { x1: 205, y1: 500, x2: 205, y2: 755, kind: 'garage', height: 128, lowHeight: 40 },
  { x1: 55, y1: 500, x2: 55, y2: 755, kind: 'garage', height: 128, lowHeight: 40 },
  { x1: 55, y1: 755, x2: 72, y2: 755, kind: 'garage', height: 128, lowHeight: 40 },
  { x1: 188, y1: 755, x2: 205, y2: 755, kind: 'garage', height: 128, lowHeight: 40 }
];

export const OPENINGS_3D = [
  { x1: 274, y1: 55, x2: 338, y2: 55, type: 'bedroom_window' },
  { x1: 418, y1: 55, x2: 482, y2: 55, type: 'bedroom_window' },
  { x1: 405, y1: 320, x2: 462, y2: 320, type: 'bedroom_door' },
  { x1: 605, y1: 252, x2: 685, y2: 252, type: 'window' },
  { x1: 750, y1: 455, x2: 800, y2: 455, type: 'window' },
  { x1: 648, y1: 1010, x2: 734, y2: 1010, type: 'balcony_door' },
  { x1: 538, y1: 766, x2: 538, y2: 834, type: 'kitchen_door' },
  { x1: 335, y1: 1222, x2: 485, y2: 1222, type: 'salone_window' },
  { x1: 558, y1: 1112, x2: 624, y2: 1112, type: 'salone_recess_door' },
  { x1: 390, y1: 680, x2: 390, y2: 738, type: 'entrance_door' },
  { x1: 72, y1: 755, x2: 188, y2: 755, type: 'garage_door' }
];
