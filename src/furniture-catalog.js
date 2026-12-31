/**
 * Catalogo parametrico e modello isotropo 2D/3D per Furniture Studio (#224 Fase 2).
 * Unità SVG euclidee 1:1 (x: 0..1000, y: 0..1300) compatibili con l'estrusione 3D (Fase 3).
 */

const FURNITURE_CATEGORIES = [
  { id: 'notte_studio', label: 'Notte & Studio', icon: 'fa-bed' },
  { id: 'living_salone', label: 'Living & Salone', icon: 'fa-couch' },
  { id: 'cucina_pranzo', label: 'Cucina & Pranzo', icon: 'fa-utensils' },
  { id: 'bagni_lavanderia', label: 'Bagni & Lavanderia', icon: 'fa-bath' },
  { id: 'esterni_garage', label: 'Esterni & Box Auto', icon: 'fa-warehouse' }
];

const FURNITURE_CATALOG = {
  // Notte & Studio
  double_bed: {
    type: 'double_bed',
    label: 'Letto Matrimoniale',
    category: 'notte_studio',
    defaultWidth: 142,
    defaultHeight: 122,
    height3d: 48,
    zOrder: 1,
    icon: 'fa-bed'
  },
  single_bed: {
    type: 'single_bed',
    label: 'Letto Singolo',
    category: 'notte_studio',
    defaultWidth: 60,
    defaultHeight: 115,
    height3d: 48,
    zOrder: 1,
    icon: 'fa-bed'
  },
  nightstand: {
    type: 'nightstand',
    label: 'Comodino',
    category: 'notte_studio',
    defaultWidth: 38,
    defaultHeight: 36,
    height3d: 45,
    zOrder: 1,
    icon: 'fa-square'
  },
  wardrobe: {
    type: 'wardrobe',
    label: 'Armadio',
    category: 'notte_studio',
    defaultWidth: 36,
    defaultHeight: 150,
    height3d: 125,
    zOrder: 1,
    icon: 'fa-door-closed'
  },
  walkin_rack: {
    type: 'walkin_rack',
    label: 'Scaffale Cabina',
    category: 'notte_studio',
    defaultWidth: 255,
    defaultHeight: 34,
    height3d: 125,
    zOrder: 1,
    icon: 'fa-shirt'
  },
  desk_l: {
    type: 'desk_l',
    label: 'Scrivania ad L',
    category: 'notte_studio',
    defaultWidth: 135,
    defaultHeight: 78,
    height3d: 74,
    zOrder: 1,
    icon: 'fa-laptop'
  },
  desk: {
    type: 'desk',
    label: 'Scrivania Lineare',
    category: 'notte_studio',
    defaultWidth: 110,
    defaultHeight: 52,
    height3d: 74,
    zOrder: 1,
    icon: 'fa-desktop'
  },
  bench_pouf: {
    type: 'bench_pouf',
    label: 'Panca / Pouf',
    category: 'notte_studio',
    defaultWidth: 65,
    defaultHeight: 30,
    height3d: 42,
    zOrder: 1,
    icon: 'fa-chair'
  },

  // Living & Salone
  sofa_l: {
    type: 'sofa_l',
    label: 'Divano ad L',
    category: 'living_salone',
    defaultWidth: 160,
    defaultHeight: 160,
    height3d: 76,
    zOrder: 1,
    icon: 'fa-couch'
  },
  sofa: {
    type: 'sofa',
    label: 'Divano Lineare',
    category: 'living_salone',
    defaultWidth: 108,
    defaultHeight: 68,
    height3d: 76,
    zOrder: 1,
    icon: 'fa-couch'
  },
  armchair: {
    type: 'armchair',
    label: 'Poltrona',
    category: 'living_salone',
    defaultWidth: 44,
    defaultHeight: 44,
    height3d: 74,
    zOrder: 1,
    icon: 'fa-chair'
  },
  coffee_table: {
    type: 'coffee_table',
    label: 'Tavolino Salone',
    category: 'living_salone',
    defaultWidth: 68,
    defaultHeight: 44,
    height3d: 38,
    zOrder: 1,
    icon: 'fa-table'
  },
  rug: {
    type: 'rug',
    label: 'Tappeto',
    category: 'living_salone',
    defaultWidth: 135,
    defaultHeight: 135,
    height3d: 2,
    zOrder: 0,
    icon: 'fa-rug'
  },
  tv_unit: {
    type: 'tv_unit',
    label: 'Mobile TV & Ambilight',
    category: 'living_salone',
    defaultWidth: 22,
    defaultHeight: 175,
    height3d: 56,
    zOrder: 1,
    icon: 'fa-tv'
  },
  bookshelf: {
    type: 'bookshelf',
    label: 'Libreria',
    category: 'living_salone',
    defaultWidth: 92,
    defaultHeight: 20,
    height3d: 120,
    zOrder: 1,
    icon: 'fa-book'
  },
  round_pouf: {
    type: 'round_pouf',
    label: 'Pouf Rotondo',
    category: 'living_salone',
    defaultWidth: 48,
    defaultHeight: 48,
    height3d: 42,
    zOrder: 1,
    icon: 'fa-circle'
  },

  // Cucina & Pranzo
  kitchen_l: {
    type: 'kitchen_l',
    label: 'Blocco Cucina ad L',
    category: 'cucina_pranzo',
    defaultWidth: 198,
    defaultHeight: 240,
    height3d: 88,
    zOrder: 1,
    icon: 'fa-kitchen-set'
  },
  kitchen_linear: {
    type: 'kitchen_linear',
    label: 'Cucina Lineare',
    category: 'cucina_pranzo',
    defaultWidth: 140,
    defaultHeight: 48,
    height3d: 88,
    zOrder: 1,
    icon: 'fa-kitchen-set'
  },
  stove_unit: {
    type: 'stove_unit',
    label: 'Piano Cottura',
    category: 'cucina_pranzo',
    defaultWidth: 34,
    defaultHeight: 54,
    height3d: 90,
    zOrder: 2,
    icon: 'fa-fire-burner'
  },
  sink_unit: {
    type: 'sink_unit',
    label: 'Lavello Cucina',
    category: 'cucina_pranzo',
    defaultWidth: 64,
    defaultHeight: 32,
    height3d: 90,
    zOrder: 2,
    icon: 'fa-faucet'
  },
  dining_table_round: {
    type: 'dining_table_round',
    label: 'Tavolo Rotondo',
    category: 'cucina_pranzo',
    defaultWidth: 76,
    defaultHeight: 76,
    height3d: 75,
    zOrder: 1,
    icon: 'fa-utensils'
  },
  dining_table_rect: {
    type: 'dining_table_rect',
    label: 'Tavolo Rettangolare',
    category: 'cucina_pranzo',
    defaultWidth: 120,
    defaultHeight: 74,
    height3d: 75,
    zOrder: 1,
    icon: 'fa-table'
  },

  // Bagni & Lavanderia
  shower: {
    type: 'shower',
    label: 'Box Doccia',
    category: 'bagni_lavanderia',
    defaultWidth: 68,
    defaultHeight: 62,
    height3d: 16,
    zOrder: 1,
    icon: 'fa-shower'
  },
  bathtub: {
    type: 'bathtub',
    label: 'Vasca da Bagno',
    category: 'bagni_lavanderia',
    defaultWidth: 66,
    defaultHeight: 122,
    height3d: 55,
    zOrder: 1,
    icon: 'fa-bath'
  },
  vanity_double: {
    type: 'vanity_double',
    label: 'Mobile Doppio Lavabo',
    category: 'bagni_lavanderia',
    defaultWidth: 82,
    defaultHeight: 34,
    height3d: 82,
    zOrder: 1,
    icon: 'fa-sink'
  },
  vanity_single: {
    type: 'vanity_single',
    label: 'Mobile Lavabo Singolo',
    category: 'bagni_lavanderia',
    defaultWidth: 36,
    defaultHeight: 48,
    height3d: 82,
    zOrder: 1,
    icon: 'fa-sink'
  },
  wc_bidet: {
    type: 'wc_bidet',
    label: 'Sanitario WC / Bidet',
    category: 'bagni_lavanderia',
    defaultWidth: 24,
    defaultHeight: 34,
    height3d: 42,
    zOrder: 1,
    icon: 'fa-toilet'
  },
  washer_dryer: {
    type: 'washer_dryer',
    label: 'Colonna Lavanderia',
    category: 'bagni_lavanderia',
    defaultWidth: 58,
    defaultHeight: 58,
    height3d: 85,
    zOrder: 1,
    icon: 'fa-soap'
  },

  // Esterni & Box Auto
  garage_shelf: {
    type: 'garage_shelf',
    label: 'Scaffale Box Auto',
    category: 'esterni_garage',
    defaultWidth: 50,
    defaultHeight: 28,
    height3d: 135,
    zOrder: 1,
    icon: 'fa-boxes-stacked'
  },
  workbench: {
    type: 'workbench',
    label: 'Banco da Lavoro',
    category: 'esterni_garage',
    defaultWidth: 80,
    defaultHeight: 34,
    height3d: 85,
    zOrder: 1,
    icon: 'fa-screwdriver-wrench'
  },
  boiler_cabinet: {
    type: 'boiler_cabinet',
    label: 'Vano Tecnico / Caldaia',
    category: 'esterni_garage',
    defaultWidth: 50,
    defaultHeight: 58,
    height3d: 140,
    zOrder: 1,
    icon: 'fa-fire'
  },
  planter: {
    type: 'planter',
    label: 'Fioriera',
    category: 'esterni_garage',
    defaultWidth: 16,
    defaultHeight: 155,
    height3d: 55,
    zOrder: 1,
    icon: 'fa-seedling'
  },
  outdoor_table: {
    type: 'outdoor_table',
    label: 'Tavolino Balcone',
    category: 'esterni_garage',
    defaultWidth: 44,
    defaultHeight: 44,
    height3d: 70,
    zOrder: 1,
    icon: 'fa-umbrella-beach'
  },
  custom_box: {
    type: 'custom_box',
    label: 'Elemento Custom',
    category: 'esterni_garage',
    defaultWidth: 60,
    defaultHeight: 40,
    height3d: 75,
    zOrder: 1,
    icon: 'fa-cube'
  }
};

const DEFAULT_FURNITURE_ITEMS = [
  // Camera da letto
  { id: 'nightstand_n', type: 'nightstand', label: 'Comodino Cinzia', room: 'Camera da letto', cx: 264, cy: 92, width: 36, height: 32, rotation: 0, height3d: 34, zOrder: 1 },
  { id: 'bed_master', type: 'double_bed', label: 'Letto Matrimoniale', room: 'Camera da letto', cx: 304, cy: 175, width: 118, height: 122, rotation: 0, height3d: 44, zOrder: 1 },
  { id: 'nightstand_s', type: 'nightstand', label: 'Comodino Alex', room: 'Camera da letto', cx: 264, cy: 258, width: 36, height: 32, rotation: 0, height3d: 34, zOrder: 1 },
  { id: 'wardrobe_master', type: 'wardrobe', label: 'Armadio 6 Ante', room: 'Camera da letto', cx: 509, cy: 143, width: 34, height: 166, rotation: 0, height3d: 128, zOrder: 1 },
  { id: 'dresser_nord_camera', type: 'custom_box', label: 'Settimino Nord', room: 'Camera da letto', cx: 378, cy: 74, width: 58, height: 30, rotation: 0, height3d: 64, zOrder: 1 },
  { id: 'dresser_sud_camera', type: 'custom_box', label: 'Cassettiera TV Sud', room: 'Camera da letto', cx: 337, cy: 301, width: 102, height: 28, rotation: 0, height3d: 44, zOrder: 1 },

  // Balcone Nord
  { id: 'ct_balcone_nord', type: 'boiler_cabinet', label: 'C.T.', room: 'Balcone Nord', cx: 557, cy: 221, width: 50, height: 58, rotation: 0, height3d: 140, zOrder: 1 },
  { id: 'planter_nord', type: 'planter', label: 'Fioriera Nord', room: 'Balcone Nord', cx: 723, cy: 149.5, width: 14, height: 155, rotation: 0, height3d: 55, zOrder: 1 },

  // Bagno Alex
  { id: 'shower_alex', type: 'shower', label: 'Doccia Bagno Alex', room: 'Bagno Alex', cx: 280, cy: 357, width: 68, height: 62, rotation: 0, height3d: 16, zOrder: 1 },
  { id: 'vanity_alex', type: 'vanity_single', label: 'Lavabo Bagno Alex', room: 'Bagno Alex', cx: 264, cy: 429, width: 36, height: 48, rotation: 0, height3d: 82, zOrder: 1 },
  { id: 'washer_alex', type: 'washer_dryer', label: 'Lavatrice / Asciugatrice', room: 'Bagno Alex', cx: 347, cy: 453, width: 58, height: 58, rotation: 0, height3d: 85, zOrder: 1 },

  // Cameretta
  { id: 'desk_l_studio', type: 'desk_l', label: 'Scrivania Studio', room: 'Cameretta', cx: 567.5, cy: 296.5, width: 135, height: 78, rotation: 0, height3d: 74, zOrder: 1 },
  { id: 'pouf_studio', type: 'round_pouf', label: 'Sedia Studio', room: 'Cameretta', cx: 585, cy: 316, width: 28, height: 28, rotation: 0, height3d: 42, zOrder: 1 },
  { id: 'bed_cameretta', type: 'single_bed', label: 'Letto Cameretta', room: 'Cameretta', cx: 698, cy: 321.5, width: 60, height: 115, rotation: 0, height3d: 48, zOrder: 1 },

  // Bagno Cinzia
  { id: 'bathtub_cinzia', type: 'bathtub', label: 'Vasca Bagno Cinzia', room: 'Bagno Cinzia', cx: 775, cy: 523, width: 66, height: 122, rotation: 0, height3d: 55, zOrder: 1 },
  { id: 'vanity_cinzia', type: 'vanity_double', label: 'Doppio Lavabo', room: 'Bagno Cinzia', cx: 666, cy: 477, width: 82, height: 34, rotation: 0, height3d: 82, zOrder: 1 },
  { id: 'wc_cinzia', type: 'wc_bidet', label: 'WC', room: 'Bagno Cinzia', cx: 647, cy: 569, width: 24, height: 34, rotation: 0, height3d: 42, zOrder: 1 },
  { id: 'bidet_cinzia', type: 'wc_bidet', label: 'Bidet', room: 'Bagno Cinzia', cx: 684, cy: 569, width: 24, height: 34, rotation: 0, height3d: 42, zOrder: 1 },

  // Ripostiglio & Cabina armadio
  { id: 'shelf_ripostiglio', type: 'wardrobe', label: 'Scaffale Ripostiglio', room: 'Ripostiglio', cx: 469, cy: 591, width: 22, height: 134, rotation: 0, height3d: 125, zOrder: 1 },
  { id: 'walkin_rack_n', type: 'walkin_rack', label: 'Armadiatura Nord', room: 'Cabina armadio', cx: 677.5, cy: 615, width: 255, height: 34, rotation: 0, height3d: 125, zOrder: 1 },
  { id: 'walkin_rack_s', type: 'walkin_rack', label: 'Armadiatura Sud', room: 'Cabina armadio', cx: 677.5, cy: 735, width: 255, height: 34, rotation: 0, height3d: 125, zOrder: 1 },
  { id: 'bench_walkin', type: 'bench_pouf', label: 'Panca Cabina', room: 'Cabina armadio', cx: 677.5, cy: 675, width: 65, height: 30, rotation: 0, height3d: 42, zOrder: 1 },

  // Corridoio
  { id: 'bookshelf_corridoio_nord', type: 'bookshelf', label: 'Libreria Corridoio Nord', room: 'Corridoio', cx: 482, cy: 388, width: 20, height: 124, rotation: 0, height3d: 104, zOrder: 1 },
  { id: 'manga_shelf_corridoio_est', type: 'bookshelf', label: 'Scaffale Manga Corridoio', room: 'Corridoio', cx: 592, cy: 564, width: 16, height: 48, rotation: 0, height3d: 112, zOrder: 1 },

  // Ingresso
  { id: 'console_ingresso_n', type: 'custom_box', label: 'Tavolino Ingresso', room: 'Ingresso', cx: 472, cy: 678, width: 34, height: 18, rotation: 0, height3d: 52, zOrder: 1 },
  { id: 'console_ingresso_e', type: 'custom_box', label: 'Consolle Marmo', room: 'Ingresso', cx: 523, cy: 722, width: 22, height: 64, rotation: 0, height3d: 58, zOrder: 1 },

  // Salone
  { id: 'bookshelf_nord_salone', type: 'bookshelf', label: 'Libreria Nord', room: 'Salone', cx: 332, cy: 785, width: 108, height: 24, rotation: 0, height3d: 122, zOrder: 1 },
  { id: 'sofa_l_salone', type: 'sofa_l', label: 'Divano ad L', room: 'Salone', cx: 306, cy: 896, width: 136, height: 170, rotation: 0, height3d: 72, zOrder: 1 },
  { id: 'coffee_table_salone', type: 'coffee_table', label: 'Tavolino', room: 'Salone', cx: 356, cy: 928, width: 46, height: 46, rotation: 0, height3d: 32, zOrder: 1 },
  { id: 'pouf_salone', type: 'round_pouf', label: 'Pouf Blu', room: 'Salone', cx: 336, cy: 992, width: 36, height: 36, rotation: 0, height3d: 32, zOrder: 1 },
  { id: 'side_table_salone', type: 'coffee_table', label: 'Tavolino Laterale', room: 'Salone', cx: 258, cy: 998, width: 26, height: 26, rotation: 0, height3d: 40, zOrder: 1 },
  { id: 'credenza_antica_salone', type: 'custom_box', label: 'Credenza Antica', room: 'Salone', cx: 256, cy: 1098, width: 32, height: 148, rotation: 0, height3d: 68, zOrder: 1 },
  { id: 'vetrinetta_sw_salone', type: 'custom_box', label: 'Vetrinetta Cristallo', room: 'Salone', cx: 254, cy: 1202, width: 24, height: 24, rotation: 0, height3d: 112, zOrder: 1 },
  { id: 'dining_table_salone', type: 'custom_box', label: 'Tavolo da Pranzo', room: 'Salone', cx: 386, cy: 1132, width: 140, height: 70, rotation: 0, height3d: 58, zOrder: 1 },
  { id: 'vetrina_bianca_se', type: 'custom_box', label: 'Vetrina Bianca', room: 'Salone', cx: 521, cy: 1166, width: 28, height: 76, rotation: 0, height3d: 108, zOrder: 1 },
  { id: 'cassapanca_tv_salone', type: 'tv_unit', label: 'Cassapanca TV', room: 'Salone', cx: 514, cy: 916, width: 36, height: 116, rotation: 0, height3d: 52, zOrder: 1 },
  { id: 'bookshelf_rientranza', type: 'bookshelf', label: 'Libreria Angolo Lettura', room: 'Salone', cx: 618, cy: 1034, width: 38, height: 38, rotation: 0, height3d: 122, zOrder: 1 },

  // Cucina
  { id: 'kitchen_l_cucina', type: 'kitchen_l', label: 'Blocco Cucina ad L', room: 'Cucina', cx: 643, cy: 874, width: 202, height: 224, rotation: 0, height3d: 90, zOrder: 1 },
  { id: 'stove_cucina', type: 'stove_unit', label: 'Piano Induzione & Cappa', room: 'Cucina', cx: 726, cy: 842, width: 36, height: 48, rotation: 0, height3d: 92, zOrder: 2 },
  { id: 'sink_cucina', type: 'sink_unit', label: 'Lavello 2 Vasche', room: 'Cucina', cx: 726, cy: 924, width: 36, height: 64, rotation: 0, height3d: 92, zOrder: 2 },
  { id: 'dining_table_cucina', type: 'dining_table_round', label: 'Tavolo Marmo & Sedie', room: 'Cucina', cx: 608, cy: 926, width: 72, height: 72, rotation: 0, height3d: 75, zOrder: 1 },

  // Balcone Sud
  { id: 'outdoor_table_sud', type: 'outdoor_table', label: 'Tavolino Terrazzo', room: 'Balcone Sud', cx: 692, cy: 1155, width: 44, height: 44, rotation: 0, height3d: 70, zOrder: 1 },
  { id: 'planter_sud', type: 'planter', label: 'Fioriera Sud', room: 'Balcone Sud', cx: 642.5, cy: 1209, width: 185, height: 14, rotation: 0, height3d: 55, zOrder: 1 },

  // Box Auto
  { id: 'garage_shelf_box', type: 'garage_shelf', label: 'Scaffale Box Auto', room: 'Box Auto', cx: 87, cy: 520, width: 50, height: 28, rotation: 0, height3d: 135, zOrder: 1 }
];

function validateAndNormalizeFurnitureItem(input = {}, roomResolver = null) {
  const type = String(input.type || '').trim();
  const spec = FURNITURE_CATALOG[type];
  if (!spec) {
    throw new Error(`Tipologia arredo non valida: "${type || 'vuota'}"`);
  }

  const rawCx = Number(input.cx);
  const rawCy = Number(input.cy);
  const cx = Number.isFinite(rawCx) ? Math.max(40, Math.min(920, +rawCx.toFixed(1))) : 386;
  const cy = Number.isFinite(rawCy) ? Math.max(40, Math.min(1260, +rawCy.toFixed(1))) : 920;

  const rawW = Number(input.width);
  const rawH = Number(input.height);
  const width = Number.isFinite(rawW) ? Math.max(12, Math.min(360, +rawW.toFixed(1))) : spec.defaultWidth;
  const height = Number.isFinite(rawH) ? Math.max(12, Math.min(360, +rawH.toFixed(1))) : spec.defaultHeight;

  const rawRot = Number(input.rotation);
  const rotation = Number.isFinite(rawRot) ? ((Math.round(rawRot) % 360) + 360) % 360 : 0;

  const rawH3d = Number(input.height3d);
  const height3d = Number.isFinite(rawH3d) && rawH3d > 0 ? Math.max(1, Math.min(300, Math.round(rawH3d))) : spec.height3d;

  const rawZ = Number(input.zOrder);
  const zOrder = Number.isFinite(rawZ) ? Math.max(0, Math.min(5, Math.round(rawZ))) : spec.zOrder;

  const cleanLabel = String(input.label || spec.label || type)
    .replace(/[<>\r\n\t]/g, ' ')
    .trim()
    .slice(0, 48) || spec.label;

  const resolvedRoom = typeof roomResolver === 'function'
    ? (roomResolver(cx, cy) || input.room || 'Salone')
    : (input.room || 'Salone');

  return {
    id: input.id ? String(input.id).trim().slice(0, 64) : undefined,
    type,
    label: cleanLabel,
    room: String(resolvedRoom),
    cx,
    cy,
    width,
    height,
    rotation,
    height3d,
    zOrder
  };
}

module.exports = {
  FURNITURE_CATEGORIES,
  FURNITURE_CATALOG,
  DEFAULT_FURNITURE_ITEMS,
  validateAndNormalizeFurnitureItem
};
