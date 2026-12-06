/**
 * Home Smart OS - Digital Twin Drag & Drop Editor
 * Gestisce la modalità modifica planimetria, il trascinamento fluido dei pin,
 * il ricalcolo istantaneo delle stanze, il cassetto dispositivi non collocati
 * e la persistenza delle coordinate (x%, y%) su TiDB Cloud (/api/spatial/move-pin).
 */

class DragEditorEngine {
  constructor() {
    this.editMode = false;
    this.editorSubMode = 'pins'; // 'pins' | 'furniture'
    this.selectedFurnitureId = null;
    this.catalogOpen = false;
    this.isDragging = false;
    this.dragState = null;
    this.furnDragState = null;

    this.onDragMoveBind = this.onDragMove.bind(this);
    this.endDragBind = this.endDrag.bind(this);
    this.onFurnMoveBind = this.onFurnitureDragMove.bind(this);
    this.endFurnDragBind = this.endFurnitureDrag.bind(this);
  }

  openFurnitureEditor() {
    if (window.floorplan?.viewMode === '3d' && typeof window.floorplan.setViewMode === 'function') {
      window.floorplan.setViewMode('2d');
    }
    this.editMode = true;
    this.editorSubMode = 'furniture';
    this.catalogOpen = false;
    if (window.floorplan) window.floorplan.render();
    this.renderFurnitureStudioHud();
  }

  setEditorSubMode(mode) {
    this.editorSubMode = mode === 'furniture' ? 'furniture' : 'pins';
    if (this.editorSubMode === 'pins') {
      this.catalogOpen = false;
      this.selectedFurnitureId = null;
    }
    const hud = document.getElementById('drag-pin-live-hud');
    if (hud) {
      if (this.editMode && this.editorSubMode === 'pins') {
        hud.classList.remove('hidden');
      } else {
        hud.classList.add('hidden');
      }
    }
    if (window.floorplan) window.floorplan.render();
    this.renderFurnitureStudioHud();
  }

  toggleEditMode() {
    if (!this.editMode && window.floorplan?.viewMode === '3d' && typeof window.floorplan.setViewMode === 'function') {
      window.floorplan.setViewMode('2d');
    }
    this.editMode = !this.editMode;
    const hud = document.getElementById('drag-pin-live-hud');
    const btn = document.getElementById('btn-toggle-edit-mode');
    const btnFp = document.getElementById('btn-toggle-edit-mode-fp');

    if (this.editMode) {
      if (typeof showToast === 'function') {
        showToast('✋ Modalità Modifica Attiva: sposta Pin o Arredi 2D!', 'info');
      }
      if (hud && this.editorSubMode === 'pins') {
        hud.classList.remove('hidden');
        hud.innerHTML = '<i class="fa-solid fa-up-down-left-right text-amber-400 mr-1.5"></i>Modalità Modifica Attiva: tocca o trascina qualsiasi pin per spostarlo.';
      }
      if (btn) {
        btn.classList.add('bg-amber-600', 'text-white');
        btn.classList.remove('bg-slate-800', 'text-slate-300');
        btn.innerHTML = '<i class="fa-solid fa-lock-open mr-1.5"></i>Blocca Piantina';
      }
      if (btnFp) {
        btnFp.className = 'p-2 rounded-xl text-xs font-semibold border bg-amber-600 text-white border-amber-500 shadow-md transition-all active:scale-95';
      }
    } else {
      if (typeof showToast === 'function') {
        showToast('🔒 Posizioni dispositivi salvate e bloccate.', 'info');
      }
      if (hud) hud.classList.add('hidden');
      if (btn) {
        btn.classList.remove('bg-amber-600', 'text-white');
        btn.classList.add('bg-slate-800', 'text-slate-300');
        btn.innerHTML = '<i class="fa-solid fa-pen-ruler mr-1.5"></i>Modifica Piantina';
      }
      if (btnFp) {
        btnFp.className = 'p-2 rounded-xl text-xs font-semibold border bg-slate-800 border-slate-700 text-slate-300 hover:text-white transition-all active:scale-95';
      }
    }

    if (window.floorplan) {
      window.floorplan.render();
    }
    this.renderUnplacedTray();
    this.renderFurnitureStudioHud();
  }

  detectRoomFromSvgCoords(sx, sy) {
    if (sx >= 55 && sx <= 205 && sy >= 500 && sy <= 755) return 'Box Auto';
    if (sx >= 492 && sx <= 735 && sy >= 252 && sy <= 455) return 'Cameretta';
    if (sx >= 240 && sx <= 530 && sy >= 55 && sy <= 320) return 'Camera da letto';
    if (sx > 530 && sx <= 735 && sy >= 55 && sy < 252) return 'Balcone Nord';
    if (sx >= 240 && sx <= 390 && sy > 320 && sy <= 492) return 'Bagno Alex';
    if (sx >= 600 && sx <= 815 && sy > 455 && sy <= 592) return 'Bagno Cinzia';
    if (sx >= 452 && sx <= 538 && sy >= 518 && sy <= 665) return 'Ripostiglio';
    if (sx >= 538 && sx <= 815 && sy > 592 && sy <= 758) return 'Cabina armadio';
    if (
      (sx >= 235 && sx <= 538 && sy >= 768 && sy <= 1222) ||
      (sx > 538 && sx <= 640 && sy >= 1010 && sy <= 1112)
    ) {
      return 'Salone';
    }
    if (sx > 538 && sx <= 748 && sy >= 758 && sy <= 1010) return 'Cucina';
    if (
      (sx > 640 && sx <= 748 && sy > 1010 && sy <= 1222) ||
      (sx >= 538 && sx <= 748 && sy > 1112 && sy <= 1222)
    ) {
      return 'Balcone Sud';
    }
    if (sx >= 390 && sx <= 538 && sy > 665 && sy <= 768) return 'Ingresso';
    if (sx >= 385 && sx <= 600 && sy >= 320 && sy <= 665) return 'Corridoio';
    return null;
  }

  clientEventToSvgCoords(evt) {
    const svg = document.getElementById('casetta-blueprint-svg');
    if (!svg) return null;
    const pt = svg.createSVGPoint();
    const touch = evt.touches?.[0] || evt.changedTouches?.[0];
    pt.x = touch ? touch.clientX : evt.clientX;
    pt.y = touch ? touch.clientY : evt.clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    return pt.matrixTransform(ctm.inverse());
  }

  startDrag(pinNum, evt) {
    if (!this.editMode) return;
    evt.stopPropagation();
    evt.preventDefault();

    const pins = window.homeData?.spatial?.pins || [];
    const p = pins.find(item => item.pin === Number(pinNum));
    if (!p) return;

    const svgPt = this.clientEventToSvgCoords(evt);
    if (!svgPt) return;

    this.isDragging = true;
    this.dragState = {
      pin: p.pin,
      name: p.name,
      oldRoom: p.room,
      curSvgX: svgPt.x,
      curSvgY: svgPt.y,
      detectedRoom: this.detectRoomFromSvgCoords(svgPt.x, svgPt.y) || p.room
    };

    window.addEventListener('mousemove', this.onDragMoveBind);
    window.addEventListener('mouseup', this.endDragBind);
    window.addEventListener('touchmove', this.onDragMoveBind, { passive: false });
    window.addEventListener('touchend', this.endDragBind);
  }

  onDragMove(evt) {
    if (!this.isDragging || !this.dragState) return;
    evt.preventDefault();
    const svgPt = this.clientEventToSvgCoords(evt);
    if (!svgPt) return;

    const clampedX = Math.max(40, Math.min(950, svgPt.x));
    const clampedY = Math.max(20, Math.min(1280, svgPt.y));
    this.dragState.curSvgX = clampedX;
    this.dragState.curSvgY = clampedY;

    const roomUnder = this.detectRoomFromSvgCoords(clampedX, clampedY);
    this.dragState.outsideHouse = !roomUnder;
    if (roomUnder) {
      this.dragState.detectedRoom = roomUnder;
    }

    // Aggiornamento grafico in tempo reale
    const gEl = document.getElementById(`spatial-pin-group-${this.dragState.pin}`);
    if (gEl) {
      gEl.setAttribute('transform', `translate(${clampedX.toFixed(1)}, ${clampedY.toFixed(1)})`);
      gEl.setAttribute('opacity', this.dragState.outsideHouse ? '0.45' : '1');
    }

    const hudEl = document.getElementById('drag-pin-live-hud');
    if (hudEl) {
      if (this.dragState.outsideHouse) {
        hudEl.innerHTML = `
          <span class="text-rose-300 font-bold">
            <i class="fa-solid fa-trash-can mr-1.5 animate-bounce"></i>
            Rilascia fuori dal perimetro per eliminare <strong>#${this.dragState.pin} ${this.dragState.name}</strong> dalla piantina
          </span>
        `;
      } else {
        const roomChanged = this.dragState.detectedRoom !== this.dragState.oldRoom;
        hudEl.innerHTML = `
          <i class="fa-solid fa-up-down-left-right text-amber-400 mr-1.5 animate-pulse"></i>
          Spostando <strong>#${this.dragState.pin} ${this.dragState.name}</strong>
          → Nuova Stanza: <strong class="${roomChanged ? 'text-emerald-300 font-bold underline' : 'text-cyan-300'}">${this.dragState.detectedRoom}</strong>
          ${roomChanged ? `<span class="ml-1.5 px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">Cambio da ${this.dragState.oldRoom}</span>` : ''}
        `;
      }
    }
  }

  async endDrag() {
    window.removeEventListener('mousemove', this.onDragMoveBind);
    window.removeEventListener('mouseup', this.endDragBind);
    window.removeEventListener('touchmove', this.onDragMoveBind);
    window.removeEventListener('touchend', this.endDragBind);

    if (!this.isDragging || !this.dragState) return;
    this.isDragging = false;
    const finalState = { ...this.dragState };
    this.dragState = null;

    const xPct = +(finalState.curSvgX / 10).toFixed(1);
    const yPct = +(finalState.curSvgY / 13.37).toFixed(1);

    try {
      const res = await fetch('/api/spatial/move-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pin: finalState.pin,
          x: xPct,
          y: yPct,
          room: finalState.detectedRoom
        })
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Errore salvataggio posizione');

      if (json.deleted) {
        showToast(`🗑️ #${json.pin} ${json.name} rimosso dalla planimetria.`, 'info');
        if (window.homeData?.spatial?.pins) {
          window.homeData.spatial.pins = window.homeData.spatial.pins.filter(p => p.pin !== finalState.pin);
        }
        if (window.floorplan) window.floorplan.render();
        return;
      }

      if (json.roomChanged) {
        showToast(`📦 #${json.pin} ${json.name} spostato in "${json.newRoom}"! Salvo su TiDB Cloud.`, 'success');
      } else {
        showToast(`📐 Nuova posizione salvata per #${json.pin} (${xPct}%, ${yPct}%).`, 'success');
      }

      // Aggiorna stato locale e rinfresca la vista
      if (window.homeData?.spatial?.pins) {
        const pin = window.homeData.spatial.pins.find(p => p.pin === finalState.pin);
        if (pin) {
          pin.x = xPct;
          pin.y = yPct;
          pin.room = finalState.detectedRoom;
        }
      }
      if (window.floorplan) {
        window.floorplan.render();
      }
    } catch (err) {
      showToast('Errore salvataggio: ' + err.message, 'error');
      if (window.floorplan) window.floorplan.render();
    }
  }

  async resetLayout() {
    if (!confirm('Sei sicuro di voler ripristinare le posizioni dei dispositivi alle impostazioni di fabbrica?')) return;
    try {
      const res = await fetch('/api/spatial/reset-layout', { method: 'POST' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      showToast('🔄 Posizioni e stanze originali ripristinate su TiDB Cloud!', 'success');
      if (typeof loadDashboard === 'function') {
        await loadDashboard();
      }
    } catch (e) {
      showToast('Errore ripristino layout: ' + e.message, 'error');
    }
  }

  /**
   * Renderizza il cassetto "Dispositivi non collocati" (device rilevati senza coordinate sulla mappa)
   */
  renderUnplacedTray() {
    const container = document.getElementById('unplaced-devices-tray');
    if (!container) return;

    const allDevices = window.homeData?.devices || [];
    const pins = window.homeData?.spatial?.pins || [];

    // Trova dispositivi che non hanno corrispondenza in un pin collocato
    const placedNames = new Set(pins.map(p => (p.name || '').toLowerCase()));
    const unplaced = allDevices.filter(d => {
      const name = (d.name || '').toLowerCase();
      return !placedNames.has(name) && !pins.some(p => p.googleName === d.name || p.merossName === d.name);
    });

    if (unplaced.length === 0) {
      container.innerHTML = `
        <div class="p-4 rounded-2xl bg-slate-900/40 border border-slate-800 text-center text-xs text-slate-400">
          <i class="fa-solid fa-circle-check text-emerald-400 text-base mb-1 block"></i>
          Tutti i dispositivi rilevati dal sistema (${pins.length}) sono collocati sulla piantina.
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="space-y-3">
        <div class="flex items-center justify-between text-xs">
          <span class="font-bold text-slate-300 flex items-center gap-1.5">
            <i class="fa-solid fa-box-open text-amber-400"></i>
            Dispositivi non collocati (${unplaced.length})
          </span>
          <span class="text-[10px] text-slate-400">Clicca "Colloca" per aggiungerli alla piantina</span>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          ${unplaced.map(dev => `
            <div class="p-3 rounded-xl bg-slate-900/60 border border-slate-800 flex items-center justify-between gap-3 text-xs">
              <div class="flex items-center gap-2.5 overflow-hidden">
                <div class="w-8 h-8 rounded-lg bg-indigo-500/10 text-indigo-400 flex items-center justify-center shrink-0">
                  <i class="fa-solid ${dev.type === 'light' ? 'fa-lightbulb' : dev.type === 'outlet' ? 'fa-plug' : 'fa-microchip'}"></i>
                </div>
                <div class="truncate">
                  <div class="font-semibold text-slate-200 truncate">${dev.name}</div>
                  <div class="text-[10px] text-slate-400">${dev.room || 'Senza stanza'} · ${dev.type || 'Smart Device'}</div>
                </div>
              </div>
              <button onclick="window.dragEditor.placeUnplacedDevice('${dev.name}', '${dev.room || 'Salone'}')" class="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-[10px] transition-all shrink-0">
                <i class="fa-solid fa-location-dot mr-1"></i>Colloca
              </button>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  async placeUnplacedDevice(deviceName, defaultRoom) {
    try {
      const res = await fetch('/api/spatial/move-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pin: deviceName,
          x: 50,
          y: 50,
          room: defaultRoom
        })
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Errore collocamento');
      showToast(`📍 "${deviceName}" collocato in ${defaultRoom} sulla piantina!`, 'success');
      if (typeof loadDashboard === 'function') await loadDashboard();
    } catch (e) {
      showToast('Errore collocamento: ' + e.message, 'error');
    }
  }

  _escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (m) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[m]));
  }

  _getFurnitureItems() {
    return window.homeData?.spatial?.furniture?.items || [];
  }

  _getSelectedFurniture() {
    if (!this.selectedFurnitureId) return null;
    return this._getFurnitureItems().find((f) => f.id === this.selectedFurnitureId) || null;
  }

  selectFurniture(id, evt = null) {
    if (evt) evt.stopPropagation();
    if (!this.editMode || this.editorSubMode !== 'furniture') return;
    this.selectedFurnitureId = id;
    this.catalogOpen = false;
    if (window.floorplan) window.floorplan.render();
    this.renderFurnitureStudioHud();
  }

  toggleCatalog() {
    this.catalogOpen = !this.catalogOpen;
    this.renderFurnitureStudioHud();
  }

  startFurnitureDrag(id, evt) {
    if (!this.editMode || this.editorSubMode !== 'furniture') return;
    evt.preventDefault();
    evt.stopPropagation();
    const item = this._getFurnitureItems().find((f) => f.id === id);
    if (!item) return;
    this.selectedFurnitureId = id;
    this.catalogOpen = false;

    const svgPt = this.clientEventToSvgCoords(evt);
    if (!svgPt) return;

    this.furnDragState = {
      id,
      offsetX: item.cx - svgPt.x,
      offsetY: item.cy - svgPt.y,
      curX: item.cx,
      curY: item.cy,
      moved: false
    };

    window.addEventListener('mousemove', this.onFurnMoveBind);
    window.addEventListener('mouseup', this.endFurnDragBind);
    window.addEventListener('touchmove', this.onFurnMoveBind, { passive: false });
    window.addEventListener('touchend', this.endFurnDragBind);
  }

  onFurnitureDragMove(evt) {
    if (!this.furnDragState) return;
    if (evt.cancelable) evt.preventDefault();
    const svgPt = this.clientEventToSvgCoords(evt);
    if (!svgPt) return;

    const nx = Math.max(40, Math.min(920, +(svgPt.x + this.furnDragState.offsetX).toFixed(1)));
    const ny = Math.max(40, Math.min(1260, +(svgPt.y + this.furnDragState.offsetY).toFixed(1)));
    if (Math.abs(nx - this.furnDragState.curX) > 0.5 || Math.abs(ny - this.furnDragState.curY) > 0.5) {
      this.furnDragState.moved = true;
    }
    this.furnDragState.curX = nx;
    this.furnDragState.curY = ny;

    const item = this._getFurnitureItems().find((f) => f.id === this.furnDragState.id);
    if (item) {
      item.cx = nx;
      item.cy = ny;
      item.room = this.detectRoomFromSvgCoords(nx, ny) || item.room;
      const gEl = document.getElementById(`spatial-furn-group-${item.id}`);
      if (gEl) {
        gEl.setAttribute('transform', `translate(${nx}, ${ny}) rotate(${item.rotation || 0})`);
      }
    }
  }

  async endFurnitureDrag() {
    window.removeEventListener('mousemove', this.onFurnMoveBind);
    window.removeEventListener('mouseup', this.endFurnDragBind);
    window.removeEventListener('touchmove', this.onFurnMoveBind);
    window.removeEventListener('touchend', this.endFurnDragBind);

    if (!this.furnDragState) return;
    const st = { ...this.furnDragState };
    this.furnDragState = null;
    const item = this._getFurnitureItems().find((f) => f.id === st.id);
    if (item && st.moved) {
      await this.saveFurnitureItem(item);
    } else if (window.floorplan) {
      window.floorplan.render();
    }
  }

  async saveFurnitureItem(item) {
    try {
      const res = await fetch('/api/spatial/furniture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item)
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Errore salvataggio arredo');
      if (window.homeData?.spatial?.furniture && Array.isArray(json.items)) {
        window.homeData.spatial.furniture.items = json.items;
      }
      if (json.item?.id) this.selectedFurnitureId = json.item.id;
      if (window.floorplan) window.floorplan.render();
    } catch (e) {
      if (typeof showToast === 'function') showToast('Errore arredo: ' + e.message, 'error');
    }
  }

  async addFurnitureFromCatalog(type) {
    const catalog = window.homeData?.spatial?.furniture?.catalog || {};
    const spec = catalog[type];
    if (!spec) return;
    const focusedRoom = window.floorplan?.selectedRoom || null;
    const roomCenters = {
      'Camera da letto': [385, 185],
      'Bagno Alex': [315, 405],
      'Cameretta': [615, 355],
      'Bagno Cinzia': [705, 525],
      'Cabina armadio': [675, 675],
      'Corridoio': [445, 490],
      'Ingresso': [465, 715],
      'Salone': [390, 960],
      'Cucina': [640, 880],
      'Box Auto': [130, 620]
    };
    const [cx, cy] = (focusedRoom && roomCenters[focusedRoom]) || [390, 960];
    this.catalogOpen = false;
    await this.saveFurnitureItem({
      type,
      label: spec.label,
      cx,
      cy,
      width: spec.defaultWidth,
      height: spec.defaultHeight,
      rotation: 0
    });
    if (typeof showToast === 'function') showToast(`🛋️ "${spec.label}" aggiunto!`, 'success');
  }

  previewFurniturePatch(patch = {}, persist = false) {
    const item = this._getSelectedFurniture();
    if (!item) return;
    if (patch.label !== undefined) item.label = String(patch.label).slice(0, 48);
    if (patch.rotation !== undefined) {
      const r = Number(patch.rotation);
      if (Number.isFinite(r)) item.rotation = ((Math.round(r) % 360) + 360) % 360;
    }
    if (patch.width !== undefined) {
      const w = Number(patch.width);
      if (Number.isFinite(w)) item.width = Math.max(12, Math.min(360, +w.toFixed(1)));
    }
    if (patch.height !== undefined) {
      const h = Number(patch.height);
      if (Number.isFinite(h)) item.height = Math.max(12, Math.min(360, +h.toFixed(1)));
    }
    if (window.floorplan) window.floorplan.render();
    if (persist) {
      clearTimeout(this._furnSaveTimer);
      this._furnSaveTimer = setTimeout(() => {
        this.saveFurnitureItem(item);
      }, 120);
    }
  }

  async duplicateSelectedFurniture() {
    const item = this._getSelectedFurniture();
    if (!item) return;
    const copy = {
      ...item,
      id: undefined,
      label: `${item.label} (copia)`.slice(0, 48),
      cx: Math.min(920, item.cx + 24),
      cy: Math.min(1260, item.cy + 24)
    };
    await this.saveFurnitureItem(copy);
  }

  async deleteSelectedFurniture() {
    const item = this._getSelectedFurniture();
    if (!item) return;
    try {
      const res = await fetch(`/api/spatial/furniture/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Errore rimozione');
      if (window.homeData?.spatial?.furniture && Array.isArray(json.items)) {
        window.homeData.spatial.furniture.items = json.items;
      }
      this.selectedFurnitureId = null;
      if (window.floorplan) window.floorplan.render();
      if (typeof showToast === 'function') showToast(`🗑️ "${item.label}" eliminato.`, 'info');
    } catch (e) {
      if (typeof showToast === 'function') showToast('Errore eliminazione: ' + e.message, 'error');
    }
  }

  async resetFurnitureLayout(skipConfirm = false) {
    if (!skipConfirm && !confirm('Ripristinare tutti gli arredi ai valori originali di fabbrica?')) return;
    try {
      const res = await fetch('/api/spatial/furniture/reset', { method: 'POST' });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || 'Errore reset');
      if (window.homeData?.spatial?.furniture && Array.isArray(json.items)) {
        window.homeData.spatial.furniture.items = json.items;
      }
      this.selectedFurnitureId = null;
      if (window.floorplan) window.floorplan.render();
      if (typeof showToast === 'function') showToast('🔄 Arredi originali ripristinati!', 'success');
    } catch (e) {
      if (typeof showToast === 'function') showToast('Errore reset arredi: ' + e.message, 'error');
    }
  }

  renderFurnitureStudioHud() {
    const hud = document.getElementById('furniture-studio-hud');
    if (!hud) return;
    if (!this.editMode) {
      hud.classList.add('hidden');
      hud.innerHTML = '';
      return;
    }

    hud.classList.remove('hidden');
    const isFurn = this.editorSubMode === 'furniture';
    const sel = isFurn ? this._getSelectedFurniture() : null;
    const categories = window.homeData?.spatial?.furniture?.categories || [];
    const catalog = window.homeData?.spatial?.furniture?.catalog || {};

    const catalogHtml = isFurn && this.catalogOpen ? `
      <div class="mt-2 p-3 rounded-2xl bg-slate-950/95 border border-cyan-500/40 shadow-2xl max-h-[52vh] overflow-y-auto pointer-events-auto">
        <div class="flex items-center justify-between mb-2">
          <span class="text-xs font-bold text-cyan-300"><i class="fa-solid fa-couch mr-1.5"></i>Catalogo Arredi 2D/3D</span>
          <button onclick="window.dragEditor.toggleCatalog()" class="text-slate-400 hover:text-white text-xs"><i class="fa-solid fa-xmark"></i></button>
        </div>
        <div class="space-y-3">
          ${categories.map((cat) => {
            const entries = Object.values(catalog).filter((c) => c.category === cat.id);
            if (!entries.length) return '';
            return `
              <div>
                <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                  <i class="fa-solid ${cat.icon} mr-1"></i>${this._escapeHtml(cat.label)}
                </div>
                <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-1.5">
                  ${entries.map((entry) => `
                    <button onclick="window.dragEditor.addFurnitureFromCatalog('${entry.type}')"
                            class="p-2 rounded-xl bg-slate-900 hover:bg-cyan-950/50 border border-slate-800 hover:border-cyan-500/50 text-left transition-all">
                      <div class="text-[11px] font-semibold text-slate-200 truncate"><i class="fa-solid ${entry.icon} text-cyan-400 mr-1"></i>${this._escapeHtml(entry.label)}</div>
                      <div class="text-[9px] text-slate-500 font-mono">${entry.defaultWidth}×${entry.defaultHeight} · h${entry.height3d}</div>
                    </button>
                  `).join('')}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    ` : '';

    const inspectorHtml = isFurn && sel ? `
      <div class="mt-2 p-3 rounded-2xl bg-slate-950/95 border border-cyan-500/40 shadow-2xl pointer-events-auto max-w-md space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <input type="text" value="${this._escapeHtml(sel.label)}" maxlength="48"
                 onchange="window.dragEditor.previewFurniturePatch({ label: this.value }, true)"
                 class="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs font-bold text-white focus:border-cyan-400 outline-none" />
          <span class="px-2 py-0.5 rounded-lg bg-cyan-500/15 border border-cyan-500/30 text-[10px] font-semibold text-cyan-300 shrink-0">${this._escapeHtml(sel.room || 'Casa')}</span>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
          <div class="p-2 rounded-xl bg-slate-900/90 border border-slate-800 space-y-1">
            <div class="text-[10px] text-slate-400 font-semibold">Rotazione (°)</div>
            <div class="flex items-center gap-1">
              <button onclick="window.dragEditor.previewFurniturePatch({ rotation: ${(sel.rotation || 0) - 45} }, true)" class="px-1.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200">-45</button>
              <input type="number" min="0" max="359" value="${sel.rotation || 0}"
                     onchange="window.dragEditor.previewFurniturePatch({ rotation: this.value }, true)"
                     class="w-12 px-1 py-1 rounded bg-slate-950 border border-slate-700 text-center text-white font-mono" />
              <button onclick="window.dragEditor.previewFurniturePatch({ rotation: ${(sel.rotation || 0) + 45} }, true)" class="px-1.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200">+45</button>
              <button onclick="window.dragEditor.previewFurniturePatch({ rotation: ${(sel.rotation || 0) + 90} }, true)" class="px-1.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300">+90</button>
            </div>
          </div>
          <div class="p-2 rounded-xl bg-slate-900/90 border border-slate-800 space-y-1">
            <div class="text-[10px] text-slate-400 font-semibold">Larghezza</div>
            <div class="flex items-center gap-1">
              <button onclick="window.dragEditor.previewFurniturePatch({ width: ${sel.width - 5} }, true)" class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200">-5</button>
              <input type="number" min="12" max="360" value="${Math.round(sel.width)}"
                     onchange="window.dragEditor.previewFurniturePatch({ width: this.value }, true)"
                     class="w-14 px-1 py-1 rounded bg-slate-950 border border-slate-700 text-center text-white font-mono" />
              <button onclick="window.dragEditor.previewFurniturePatch({ width: ${sel.width + 5} }, true)" class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200">+5</button>
            </div>
          </div>
          <div class="p-2 rounded-xl bg-slate-900/90 border border-slate-800 space-y-1">
            <div class="text-[10px] text-slate-400 font-semibold">Profondità</div>
            <div class="flex items-center gap-1">
              <button onclick="window.dragEditor.previewFurniturePatch({ height: ${sel.height - 5} }, true)" class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200">-5</button>
              <input type="number" min="12" max="360" value="${Math.round(sel.height)}"
                     onchange="window.dragEditor.previewFurniturePatch({ height: this.value }, true)"
                     class="w-14 px-1 py-1 rounded bg-slate-950 border border-slate-700 text-center text-white font-mono" />
              <button onclick="window.dragEditor.previewFurniturePatch({ height: ${sel.height + 5} }, true)" class="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200">+5</button>
            </div>
          </div>
        </div>
        <div class="flex items-center justify-end gap-2">
          <button onclick="window.dragEditor.duplicateSelectedFurniture()" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold">📋 Duplica</button>
          <button onclick="window.dragEditor.deleteSelectedFurniture()" class="px-2.5 py-1.5 rounded-lg bg-rose-950/80 hover:bg-rose-900 border border-rose-500/40 text-rose-200 text-[11px] font-semibold">🗑️ Elimina</button>
        </div>
      </div>
    ` : '';

    hud.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2 p-2 rounded-2xl bg-slate-950/90 border border-amber-500/40 shadow-xl backdrop-blur-md pointer-events-auto">
        <div class="flex items-center gap-1 bg-slate-900 p-1 rounded-xl border border-slate-800">
          <button onclick="window.dragEditor.setEditorSubMode('pins')" class="px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${!isFurn ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:text-white'}">📍 Dispositivi (Pin)</button>
          <button onclick="window.dragEditor.setEditorSubMode('furniture')" class="px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all ${isFurn ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'}">🛋️ Arredi Casa</button>
        </div>
        <div class="flex items-center gap-1.5">
          ${isFurn ? `
            <button onclick="window.dragEditor.toggleCatalog()" class="px-2.5 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-bold transition-all">+ Aggiungi Arredo</button>
            <button onclick="window.dragEditor.resetFurnitureLayout()" class="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold transition-all">↺ Reset Arredi</button>
          ` : ''}
          <button onclick="window.dragEditor.toggleEditMode()" class="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold transition-all">✓ Chiudi Editor</button>
        </div>
      </div>
      ${catalogHtml}
      ${inspectorHtml}
    `;
  }
}

window.dragEditor = new DragEditorEngine();

