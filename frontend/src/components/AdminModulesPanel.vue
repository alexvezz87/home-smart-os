<script setup>
import { ref, computed, onMounted } from 'vue';
import { useAdminStore } from '../stores/adminStore';

const store = useAdminStore();

const searchQuery = ref('');
const statusFilter = ref('all'); // 'all' | 'active' | 'inactive' | 'optional'
const fallbackSnapshot = ref(null);
const loading = ref(false);
const togglingIds = ref({});
const toastMsg = ref(null);

const modulesData = computed(() => {
  return store.homeSnapshot?.modules || fallbackSnapshot.value || { states: {}, groups: [], modules: [] };
});

const allModules = computed(() => Array.isArray(modulesData.value?.modules) ? modulesData.value.modules : []);
const allGroups = computed(() => Array.isArray(modulesData.value?.groups) ? modulesData.value.groups : []);

const activeCount = computed(() => allModules.value.filter((m) => m.enabled).length);
const totalCount = computed(() => allModules.value.length);
const inactiveCount = computed(() => allModules.value.filter((m) => !m.enabled).length);

const filteredModulesByGroup = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  const filter = statusFilter.value;

  const matches = allModules.value.filter((m) => {
    if (filter === 'active' && !m.enabled) return false;
    if (filter === 'inactive' && m.enabled) return false;
    if (filter === 'optional' && m.tier !== 'seasonal' && m.tier !== 'device') return false;

    if (q) {
      const pinsStr = (m.pins || []).map((p) => `#${p} pin ${p}`).join(' ');
      const hay = `${m.name} ${m.description} ${m.id} ${m.tier} ${pinsStr}`.toLowerCase();
      if (!q.split(/\s+/).every((tok) => hay.includes(tok))) return false;
    }
    return true;
  });

  const byGroup = new Map();
  for (const g of allGroups.value) {
    byGroup.set(g.id, { ...g, items: [] });
  }
  for (const m of matches) {
    if (!byGroup.has(m.group)) {
      byGroup.set(m.group, { id: m.group, name: m.group, icon: 'fa-cubes', items: [] });
    }
    byGroup.get(m.group).items.push(m);
  }
  return Array.from(byGroup.values()).filter((g) => g.items.length > 0);
});

async function fetchModulesFallback() {
  loading.value = true;
  try {
    const res = await fetch('/api/system/modules', { credentials: 'include' });
    const json = await res.json();
    if (json?.success && json.data) {
      fallbackSnapshot.value = json.data;
      if (window.homeData && typeof window.homeData === 'object') {
        window.homeData.modules = json.data;
        store.syncFromHomeData();
      }
    }
  } catch (err) {
    console.warn('[AdminModulesPanel] Errore fetch /api/system/modules:', err.message);
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  if (!store.homeSnapshot?.modules?.modules?.length) {
    fetchModulesFallback();
  }
});

function showToast(text, type = 'success') {
  toastMsg.value = { text, type };
  setTimeout(() => {
    if (toastMsg.value?.text === text) toastMsg.value = null;
  }, 3200);
}

async function toggleModule(mod) {
  if (!mod || mod.toggleable === false || togglingIds.value[mod.id]) return;
  const targetEnabled = !mod.enabled;
  togglingIds.value = { ...togglingIds.value, [mod.id]: true };

  try {
    const res = await fetch(`/api/system/modules/${encodeURIComponent(mod.id)}/toggle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ enabled: targetEnabled })
    });
    const json = await res.json();
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || `Errore HTTP ${res.status}`);
    }

    fallbackSnapshot.value = json.data;
    if (window.homeData && typeof window.homeData === 'object') {
      window.homeData.modules = json.data;
    }
    store.syncFromHomeData();
    if (typeof window.applyModuleVisibilityToNav === 'function') {
      window.applyModuleVisibilityToNav();
    }
    if (typeof window.loadDashboard === 'function') {
      await window.loadDashboard();
    }
    showToast(`${mod.name}: ${targetEnabled ? 'attivato' : 'disattivato'}`, 'success');
  } catch (err) {
    showToast(err.message || 'Errore aggiornamento modulo', 'error');
  } finally {
    const next = { ...togglingIds.value };
    delete next[mod.id];
    togglingIds.value = next;
  }
}

function getTierMeta(tier) {
  if (tier === 'core') return { label: 'Core', cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' };
  if (tier === 'seasonal') return { label: 'Stagionale', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
  if (tier === 'device') return { label: 'Dispositivo', cls: 'bg-purple-500/15 text-purple-300 border-purple-500/30' };
  return { label: 'Ecosistema', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' };
}
</script>

<template>
  <div class="space-y-5">
    <!-- Header Riepilogativo + Ricerca & Filtri -->
    <div class="glass-card rounded-2xl p-4 sm:p-5 border border-cyan-500/25 space-y-4">
      <div class="flex items-start justify-between flex-wrap gap-3">
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 rounded-xl bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 flex items-center justify-center text-lg shrink-0">
            <i class="fa-solid fa-sliders"></i>
          </div>
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <h3 class="text-sm sm:text-base font-bold text-white">Cabina di Regia — Moduli &amp; Funzionalità</h3>
              <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                {{ activeCount }}/{{ totalCount }} Attivi
              </span>
              <span v-if="inactiveCount > 0" class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-800 text-slate-300 border border-slate-700">
                {{ inactiveCount }} In Pausa
              </span>
            </div>
            <p class="text-xs text-slate-400 mt-0.5">
              Attiva o metti in pausa a caldo i moduli hardware, cloud e app senza perdere credenziali, token OAuth o coordinate pin.
            </p>
          </div>
        </div>

        <div v-if="toastMsg" class="px-3 py-1.5 rounded-xl text-xs font-semibold border"
          :class="toastMsg.type === 'error'
            ? 'bg-rose-500/20 text-rose-200 border-rose-500/40'
            : 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40'"
        >
          {{ toastMsg.text }}
        </div>
      </div>

      <!-- Barra Ricerca + Pillole Filtro -->
      <div class="flex items-center justify-between flex-wrap gap-3">
        <div class="relative flex-1 min-w-[220px] sm:max-w-sm">
          <i class="fa-solid fa-magnifying-glass text-xs text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"></i>
          <input
            v-model="searchQuery"
            type="text"
            placeholder="Filtra moduli per nome, descrizione o pin..."
            class="w-full pl-9 pr-8 py-2 rounded-xl bg-slate-900/90 border border-slate-700 focus:border-cyan-400 focus:outline-none text-xs text-slate-100 placeholder:text-slate-500"
          />
          <button
            v-if="searchQuery"
            type="button"
            @click="searchQuery = ''"
            class="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-xs"
          >
            ✕
          </button>
        </div>

        <div class="flex items-center gap-1.5 flex-wrap">
          <button
            v-for="pill in [
              { id: 'all', label: 'Tutti' },
              { id: 'active', label: 'Attivi' },
              { id: 'inactive', label: 'Disattivati' },
              { id: 'optional', label: 'Stagionali & Opzionali' }
            ]"
            :key="pill.id"
            type="button"
            @click="statusFilter = pill.id"
            class="px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all"
            :class="statusFilter === pill.id
              ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50'
              : 'bg-slate-900/70 text-slate-400 border-slate-800 hover:text-white'"
          >
            {{ pill.label }}
          </button>
        </div>
      </div>
    </div>

    <!-- Stato Loading / Vuoto -->
    <div v-if="loading && allModules.length === 0" class="glass-card rounded-2xl p-8 text-center text-xs text-slate-400 border border-slate-800">
      <i class="fa-solid fa-spinner fa-spin mr-2 text-cyan-400"></i>Caricamento catalogo moduli...
    </div>

    <div v-else-if="filteredModulesByGroup.length === 0" class="glass-card rounded-2xl p-8 text-center text-xs text-slate-400 border border-slate-800">
      Nessun modulo corrisponde ai filtri selezionati.
    </div>

    <!-- Griglia per Gruppo -->
    <div v-for="grp in filteredModulesByGroup" :key="grp.id" class="space-y-3">
      <div class="flex items-center gap-2 px-1">
        <i class="fa-solid text-cyan-400 text-xs" :class="grp.icon"></i>
        <h4 class="text-xs font-bold uppercase tracking-wider text-slate-300">{{ grp.name }}</h4>
        <span class="text-[10px] font-mono text-slate-500">({{ grp.items.length }})</span>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
        <div
          v-for="mod in grp.items"
          :key="mod.id"
          :data-module-card="mod.id"
          class="glass-card rounded-2xl p-4 border transition-all flex flex-col justify-between gap-3"
          :class="mod.enabled
            ? 'border-slate-700/70 bg-slate-900/50 hover:border-cyan-500/40'
            : 'border-slate-800/80 bg-slate-950/60 opacity-75'"
        >
          <div class="space-y-2.5">
            <div class="flex items-start justify-between gap-3">
              <div class="flex items-center gap-2.5 min-w-0">
                <div
                  class="w-9 h-9 rounded-xl flex items-center justify-center text-sm shrink-0 border"
                  :class="mod.enabled
                    ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                    : 'bg-slate-800/80 text-slate-500 border-slate-700/60'"
                >
                  <i class="fa-solid" :class="mod.icon"></i>
                </div>
                <div class="min-w-0">
                  <div class="text-xs font-bold text-white truncate">{{ mod.name }}</div>
                  <div class="flex items-center gap-1.5 mt-1 flex-wrap">
                    <span class="px-1.5 py-0.5 rounded text-[9px] font-bold border" :class="getTierMeta(mod.tier).cls">
                      {{ getTierMeta(mod.tier).label }}
                    </span>
                    <span v-if="mod.pinsCount > 0" class="px-1.5 py-0.5 rounded text-[9px] font-mono bg-slate-800 text-slate-300 border border-slate-700">
                      {{ mod.pinsCount }} Pin
                    </span>
                  </div>
                </div>
              </div>

              <!-- Switch ON/OFF -->
              <button
                type="button"
                role="switch"
                :aria-checked="mod.enabled"
                :disabled="mod.toggleable === false || Boolean(togglingIds[mod.id])"
                @click="toggleModule(mod)"
                class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus:outline-none"
                :class="[
                  mod.toggleable === false
                    ? 'bg-cyan-500/20 border-cyan-500/40 cursor-not-allowed opacity-70'
                    : (mod.enabled
                        ? 'bg-emerald-500/30 border-emerald-400/60 cursor-pointer'
                        : 'bg-slate-800 border-slate-600 cursor-pointer')
                ]"
                :title="mod.toggleable === false ? 'Modulo Core sempre attivo' : (mod.enabled ? 'Disattiva modulo' : 'Attiva modulo')"
              >
                <span v-if="togglingIds[mod.id]" class="mx-auto text-[10px] text-cyan-300">
                  <i class="fa-solid fa-spinner fa-spin"></i>
                </span>
                <span
                  v-else
                  class="inline-block h-4 w-4 transform rounded-full transition-transform shadow"
                  :class="mod.enabled ? 'translate-x-6 bg-emerald-400' : 'translate-x-1 bg-slate-400'"
                ></span>
              </button>
            </div>

            <p class="text-[11px] text-slate-400 leading-relaxed">
              {{ mod.description }}
            </p>
          </div>

          <div class="flex items-center justify-between pt-2 border-t border-slate-800/70 text-[11px]">
            <span class="font-mono" :class="mod.enabled ? 'text-emerald-400' : 'text-slate-500'">
              {{ mod.enabled ? '● ATTIVO' : '○ DISATTIVATO' }}
            </span>

            <button
              v-if="mod.enabled && mod.adminTab"
              type="button"
              @click="store.jumpToAdminCard ? store.jumpToAdminCard(mod.adminTab, mod.adminCard) : store.selectTab(mod.adminTab)"
              class="px-2.5 py-1 rounded-lg font-semibold bg-slate-800/80 hover:bg-cyan-500/20 text-cyan-300 border border-slate-700 hover:border-cyan-500/40 transition-colors"
            >
              Configura →
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
