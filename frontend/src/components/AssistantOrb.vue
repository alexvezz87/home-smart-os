<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

const props = defineProps({
  state: {
    type: String,
    default: 'idle',
    validator: (v) => ['idle', 'listening', 'thinking', 'speaking'].includes(v)
  },
  size: {
    type: String,
    default: 'lg',
    validator: (v) => ['lg', 'sm'].includes(v)
  },
  audioLevel: {
    type: Number,
    default: 0
  },
  active: {
    type: Boolean,
    default: true
  }
});

const emit = defineEmits(['click']);

const canvasRef = ref(null);
const logoSrc = '/assets/logo-icon.png';
let rafId = null;
let startTime = 0;

const pxSize = computed(() => (props.size === 'sm' ? 38 : 124));
const logoSizeClass = computed(() => (props.size === 'sm' ? 'w-5 h-5' : 'w-12 h-12'));

const stateLabel = computed(() => {
  switch (props.state) {
    case 'listening':
      return 'In ascolto — tocca per fermare';
    case 'thinking':
      return 'Elaborazione in corso';
    case 'speaking':
      return 'Risposta vocale in corso';
    default:
      return 'Tocca per parlare con Smart Home Bot';
  }
});

function drawOrb(now) {
  const canvas = canvasRef.value;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  if (!startTime) startTime = now;
  const t = (now - startTime) / 1000;

  const size = pxSize.value;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.round(size * dpr);
  const targetH = Math.round(size * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;
  const isSmall = props.size === 'sm';
  const baseR = isSmall ? 12 : 34;
  const lvl = Math.max(0, Math.min(1, Number(props.audioLevel) || 0));

  // Ambient radial glow
  const glowR = baseR * (props.state === 'thinking' ? 1.55 : props.state === 'listening' ? 1.5 + lvl * 0.35 : 1.45);
  const glow = ctx.createRadialGradient(cx, cy, baseR * 0.25, cx, cy, glowR);
  if (props.state === 'listening') {
    glow.addColorStop(0, 'rgba(34, 211, 238, 0.38)');
    glow.addColorStop(0.6, 'rgba(52, 211, 153, 0.20)');
    glow.addColorStop(1, 'rgba(129, 140, 248, 0)');
  } else if (props.state === 'thinking') {
    glow.addColorStop(0, 'rgba(129, 140, 248, 0.42)');
    glow.addColorStop(0.6, 'rgba(34, 211, 238, 0.24)');
    glow.addColorStop(1, 'rgba(52, 211, 153, 0)');
  } else if (props.state === 'speaking') {
    glow.addColorStop(0, 'rgba(52, 211, 153, 0.42)');
    glow.addColorStop(0.6, 'rgba(34, 211, 238, 0.22)');
    glow.addColorStop(1, 'rgba(129, 140, 248, 0)');
  } else {
    const breath = 0.22 + 0.08 * Math.sin(t * 1.8);
    glow.addColorStop(0, `rgba(34, 211, 238, ${breath})`);
    glow.addColorStop(0.65, 'rgba(52, 211, 153, 0.12)');
    glow.addColorStop(1, 'rgba(129, 140, 248, 0)');
  }
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
  ctx.fill();

  const colors = ['#22d3ee', '#34d399', '#818cf8'];

  if (props.state === 'idle') {
    // 2 smooth breathing organic rings
    for (let ring = 0; ring < 2; ring++) {
      const speed = ring === 0 ? 1.4 : -1.1;
      const amp = isSmall ? 0.9 : 2.4;
      const rBase = baseR + (ring === 0 ? (isSmall ? 2 : 6) : (isSmall ? 4.5 : 13));
      ctx.beginPath();
      const steps = 64;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const wave = Math.sin(a * 3 + t * speed + ring * 1.7) * amp
          + Math.cos(a * 2 - t * 0.9) * (amp * 0.5);
        const r = rBase + wave;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = ring === 0 ? 'rgba(34, 211, 238, 0.65)' : 'rgba(52, 211, 153, 0.40)';
      ctx.lineWidth = isSmall ? 1.2 : 1.8;
      ctx.stroke();
    }
  } else if (props.state === 'listening') {
    // Reactive circular waveform driven by audioLevel (or smooth fallback oscillation)
    const effectiveLevel = lvl > 0.01 ? lvl : 0.22 + 0.16 * Math.sin(t * 4.2);
    for (let ring = 0; ring < 3; ring++) {
      const steps = 72;
      const rBase = baseR + (isSmall ? 2 + ring * 1.8 : 5 + ring * 6.5);
      const amp = (isSmall ? 2.2 : 8.5) * (0.35 + effectiveLevel * 0.95) * (1 - ring * 0.2);
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const w = Math.sin(a * (5 + ring) + t * (5.5 - ring)) * amp
          + Math.cos(a * 3 - t * 3.8) * (amp * 0.45);
        const r = rBase + w;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = colors[ring];
      ctx.globalAlpha = 0.85 - ring * 0.22;
      ctx.lineWidth = isSmall ? 1.3 : 2;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else if (props.state === 'thinking') {
    // Accelerated wave + rotating orbital arc
    for (let ring = 0; ring < 2; ring++) {
      const steps = 64;
      const rBase = baseR + (isSmall ? 2.5 + ring * 2 : 7 + ring * 7);
      const amp = isSmall ? 1.5 : 4.2;
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const w = Math.sin(a * 4 + t * (ring === 0 ? 6.5 : -5.2)) * amp;
        const r = rBase + w;
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = ring === 0 ? 'rgba(129, 140, 248, 0.72)' : 'rgba(34, 211, 238, 0.55)';
      ctx.lineWidth = isSmall ? 1.3 : 1.8;
      ctx.stroke();
    }

    // Bright orbital arc
    const arcR = baseR + (isSmall ? 5.2 : 17);
    const startA = t * 4.4;
    ctx.beginPath();
    ctx.arc(cx, cy, arcR, startA, startA + Math.PI * 0.72);
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = isSmall ? 1.8 : 2.8;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, arcR, startA + Math.PI, startA + Math.PI * 1.45);
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = isSmall ? 1.5 : 2.2;
    ctx.lineCap = 'round';
    ctx.stroke();
  } else if (props.state === 'speaking') {
    // Radial equalizer bars + emerald/cyan pulse
    const bars = isSmall ? 18 : 32;
    const innerR = baseR + (isSmall ? 1.5 : 5);
    const maxLen = isSmall ? 4.5 : 15;
    for (let i = 0; i < bars; i++) {
      const a = (i / bars) * Math.PI * 2;
      const energy = 0.25 + 0.75 * Math.abs(Math.sin(t * 7.5 + i * 0.7) * Math.cos(t * 3.1 - i * 0.4));
      const len = maxLen * energy;
      const x1 = cx + Math.cos(a) * innerR;
      const y1 = cy + Math.sin(a) * innerR;
      const x2 = cx + Math.cos(a) * (innerR + len);
      const y2 = cy + Math.sin(a) * (innerR + len);

      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.strokeStyle = colors[i % colors.length];
      ctx.globalAlpha = 0.7 + 0.3 * energy;
      ctx.lineWidth = isSmall ? 1.3 : 2.2;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  ctx.restore();

  if (props.active) {
    rafId = requestAnimationFrame(drawOrb);
  } else {
    rafId = null;
  }
}

function startLoop() {
  if (rafId !== null || !props.active) return;
  rafId = requestAnimationFrame(drawOrb);
}

function stopLoop() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

watch(
  () => props.active,
  (isActive) => {
    if (isActive) {
      startLoop();
    } else {
      stopLoop();
    }
  }
);

onMounted(() => {
  if (props.active) startLoop();
});

onBeforeUnmount(() => {
  stopLoop();
});
</script>

<template>
  <button
    type="button"
    :aria-label="stateLabel"
    :title="stateLabel"
    class="relative inline-flex items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/70 transition-transform active:scale-95 shrink-0 select-none"
    :style="{ width: `${pxSize}px`, height: `${pxSize}px` }"
    @click="emit('click', $event)"
  >
    <canvas
      ref="canvasRef"
      class="block pointer-events-none"
      :style="{ width: `${pxSize}px`, height: `${pxSize}px` }"
    />
    <img
      :src="logoSrc"
      alt="Smart Home Bot"
      class="absolute rounded-full object-cover ring-1 ring-cyan-300/45 shadow-[0_0_16px_rgba(34,211,238,0.35)] pointer-events-none"
      :class="logoSizeClass"
    />
  </button>
</template>
