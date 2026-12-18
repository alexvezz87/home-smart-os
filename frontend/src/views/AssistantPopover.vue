<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import AssistantOrb from '../components/AssistantOrb.vue';

const HISTORY_STORAGE_KEY = 'homeSmartOs_assistantHistory';
const MAX_STORED_MESSAGES = 12;
const MAX_BACKEND_HISTORY = 8;
const LOGO_SRC = '/assets/logo-icon.png';

const isOpen = ref(false);
const inputText = ref('');
const history = ref([]);
const isThinking = ref(false);
const isListening = ref(false);
const isSpeaking = ref(false);
const ttsEnabled = ref(false);
const audioLevel = ref(0);
const liveStatusText = ref('');
const errorBanner = ref('');

const inputEl = ref(null);
const chatScrollEl = ref(null);

let activeSpeechRecognition = null;
let activeMediaRecorder = null;
let audioContext = null;
let audioAnalyser = null;
let audioStream = null;
let audioLevelRaf = null;

const isChatMode = computed(() => history.value.length > 0 || isThinking.value);

const orbState = computed(() => {
  if (isListening.value) return 'listening';
  if (isThinking.value) return 'thinking';
  if (isSpeaking.value) return 'speaking';
  return 'idle';
});

const statusPillText = computed(() => {
  if (isListening.value) return 'Ti ascolto... parla ora';
  if (isThinking.value) return liveStatusText.value || 'Elaboro la richiesta...';
  if (isSpeaking.value) return 'Risposta vocale attiva...';
  return '';
});

function loadHistory() {
  try {
    const raw = sessionStorage.getItem(HISTORY_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    history.value = Array.isArray(parsed) ? parsed.slice(-MAX_STORED_MESSAGES) : [];
  } catch {
    history.value = [];
  }
}

function saveHistory(list) {
  const trimmed = (list || []).slice(-MAX_STORED_MESSAGES);
  history.value = trimmed;
  try {
    sessionStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

function appendMessage(role, text, meta = null) {
  const next = [
    ...history.value,
    {
      role: role === 'assistant' ? 'assistant' : 'user',
      text: String(text || ''),
      ...(meta ? { meta } : {})
    }
  ];
  saveHistory(next);
  scrollToBottom();
}

function clearChat() {
  try {
    sessionStorage.removeItem(HISTORY_STORAGE_KEY);
  } catch {
    // ignore
  }
  history.value = [];
  errorBanner.value = '';
  liveStatusText.value = '';
}

function scrollToBottom() {
  nextTick(() => {
    const el = chatScrollEl.value;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  });
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMessageHtml(text) {
  const safe = escapeHtml(text);
  return safe.replace(
    /https:\/\/github\.com\/alexvezz87\/home-smart-os\/issues\/(\d+)/g,
    (url, num) => `<a href="${url}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 hover:underline font-mono text-[10px]">#${num} ↗</a>`
  );
}

function togglePopover(forceState) {
  const next = typeof forceState === 'boolean' ? forceState : !isOpen.value;
  isOpen.value = next;
  if (next) {
    nextTick(() => {
      scrollToBottom();
      if (window.innerWidth >= 768) {
        inputEl.value?.focus();
      }
    });
  }
}

function toggleTts() {
  ttsEnabled.value = !ttsEnabled.value;
  if (!ttsEnabled.value && typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
    isSpeaking.value = false;
  }
  window.showToast?.(
    ttsEnabled.value ? 'Risposte vocali TTS attive' : 'Risposte vocali TTS disattive',
    'info'
  );
}

function speakReply(text, forceSpeak = false) {
  if ((!ttsEnabled.value && !forceSpeak) || !text) return;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(String(text));
    utter.lang = 'it-IT';
    utter.rate = 1.05;
    utter.onstart = () => {
      isSpeaking.value = true;
    };
    utter.onend = () => {
      isSpeaking.value = false;
    };
    utter.onerror = () => {
      isSpeaking.value = false;
    };
    window.speechSynthesis.speak(utter);
  } catch {
    isSpeaking.value = false;
  }
}

function stopAudioMeter() {
  if (audioLevelRaf !== null) {
    cancelAnimationFrame(audioLevelRaf);
    audioLevelRaf = null;
  }
  audioLevel.value = 0;
  if (audioStream) {
    try {
      audioStream.getTracks().forEach((t) => t.stop());
    } catch {
      // ignore
    }
    audioStream = null;
  }
  if (audioContext) {
    try {
      audioContext.close();
    } catch {
      // ignore
    }
    audioContext = null;
  }
  audioAnalyser = null;
}

async function startAudioMeter(existingStream = null) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    const stream = existingStream || (await navigator.mediaDevices?.getUserMedia?.({ audio: true }));
    if (!stream) return null;
    audioStream = stream;
    audioContext = new AudioCtx();
    const src = audioContext.createMediaStreamSource(stream);
    audioAnalyser = audioContext.createAnalyser();
    audioAnalyser.fftSize = 64;
    src.connect(audioAnalyser);

    const data = new Uint8Array(audioAnalyser.frequencyBinCount);
    const tick = () => {
      if (!audioAnalyser || !isListening.value) {
        audioLevel.value = 0;
        return;
      }
      audioAnalyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i];
      const avg = data.length > 0 ? sum / data.length : 0;
      audioLevel.value = Math.min(1, avg / 90);
      audioLevelRaf = requestAnimationFrame(tick);
    };
    audioLevelRaf = requestAnimationFrame(tick);
    return stream;
  } catch {
    // Fallback: Orb animates smoothly even without AnalyserNode
    return existingStream;
  }
}

function parseSseEventBlock(block) {
  const lines = block.split(/\r?\n/);
  let eventName = 'message';
  const dataLines = [];
  for (const line of lines) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trim());
    }
  }
  if (dataLines.length === 0) return null;
  const raw = dataLines.join('\n');
  try {
    return { event: eventName, data: JSON.parse(raw) };
  } catch {
    return { event: eventName, data: { message: raw } };
  }
}

async function consumeStreamResponse(res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let finalResult = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx;
    while ((sepIdx = buffer.search(/\r?\n\r?\n/)) !== -1) {
      const match = buffer.match(/\r?\n\r?\n/);
      const sepLen = match ? match[0].length : 2;
      const rawBlock = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + sepLen);

      const parsed = parseSseEventBlock(rawBlock);
      if (!parsed) continue;
      if (parsed.event === 'status') {
        liveStatusText.value = parsed.data?.message || liveStatusText.value;
      } else if (parsed.event === 'done') {
        finalResult = parsed.data;
      } else if (parsed.event === 'error') {
        throw new Error(parsed.data?.error || 'Errore streaming assistente');
      }
    }
  }

  if (buffer.trim()) {
    const parsed = parseSseEventBlock(buffer);
    if (parsed?.event === 'done') finalResult = parsed.data;
    else if (parsed?.event === 'error') throw new Error(parsed.data?.error || 'Errore streaming assistente');
  }

  return finalResult;
}

async function sendCommand(cmd, options = {}) {
  const cleanCmd = String(cmd || '').trim();
  if (!cleanCmd) return;

  if (!isOpen.value) isOpen.value = true;
  errorBanner.value = '';

  const prevHistory = history.value.slice(-MAX_BACKEND_HISTORY);
  if (!options.humanConfirmed) {
    appendMessage('user', cleanCmd);
  }

  isThinking.value = true;
  liveStatusText.value = 'Connessione a Smart Home Bot...';

  try {
    const payload = JSON.stringify({
      command: cleanCmd,
      message: cleanCmd,
      humanConfirmed: Boolean(options.humanConfirmed),
      history: prevHistory
    });

    let json = null;
    const streamRes = await fetch('/api/assistant/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload
    });

    const contentType = streamRes.headers.get('content-type') || '';
    if (streamRes.ok && contentType.includes('text/event-stream') && streamRes.body) {
      json = await consumeStreamResponse(streamRes);
    } else {
      const fallbackRes = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload
      });
      json = await fallbackRes.json();
    }

    if (!json) {
      throw new Error('Nessuna risposta ricevuta dall\'assistente.');
    }

    if (json.requiresConfirmation && !options.humanConfirmed) {
      isThinking.value = false;
      liveStatusText.value = '';
      if (window.confirm(`${json.reply || 'Azione sensibile.'}\nVuoi confermare l'esecuzione?`)) {
        return sendCommand(cleanCmd, { ...options, humanConfirmed: true });
      }
      appendMessage('assistant', 'Operazione annullata dall\'utente.');
      return;
    }

    const replyText = json.reply || json.response || 'Comando eseguito.';
    appendMessage('assistant', replyText, { githubResult: json.githubResult || null });
    speakReply(replyText, Boolean(options.speakReply));

    if (Array.isArray(json.actionsExecuted) && json.actionsExecuted.length > 0) {
      window.loadDashboard?.();
    }
  } catch (err) {
    errorBanner.value = `Errore assistente: ${err.message}`;
  } finally {
    isThinking.value = false;
    liveStatusText.value = '';
  }
}

function handleSubmit() {
  const cmd = inputText.value.trim();
  if (!cmd || isThinking.value) return;
  inputText.value = '';
  sendCommand(cmd);
}

function handleQuickChip(chipText) {
  if (chipText.endsWith(': ')) {
    inputText.value = chipText;
    nextTick(() => inputEl.value?.focus());
    return;
  }
  sendCommand(chipText);
}

async function toggleVoiceAssistant() {
  if (activeSpeechRecognition) {
    try {
      activeSpeechRecognition.stop();
    } catch {
      // ignore
    }
    activeSpeechRecognition = null;
    isListening.value = false;
    stopAudioMeter();
    return;
  }

  if (activeMediaRecorder && activeMediaRecorder.state === 'recording') {
    activeMediaRecorder.stop();
    isListening.value = false;
    stopAudioMeter();
    return;
  }

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SpeechRec) {
    const rec = new SpeechRec();
    rec.lang = 'it-IT';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    activeSpeechRecognition = rec;
    isListening.value = true;
    errorBanner.value = '';

    startAudioMeter();

    rec.onresult = async (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript || '';
      isListening.value = false;
      activeSpeechRecognition = null;
      stopAudioMeter();
      if (transcript.trim()) {
        inputText.value = '';
        await sendCommand(transcript.trim(), { speakReply: true });
      }
    };
    rec.onerror = () => {
      isListening.value = false;
      activeSpeechRecognition = null;
      stopAudioMeter();
    };
    rec.onend = () => {
      isListening.value = false;
      activeSpeechRecognition = null;
      stopAudioMeter();
    };
    rec.start();
    return;
  }

  // Fallback MediaRecorder -> /api/assistant/audio
  if (!navigator.mediaDevices?.getUserMedia) {
    window.showToast?.('Microfono non supportato su questo browser.', 'warning');
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [];
    const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/ogg';
    const recorder = new MediaRecorder(stream, { mimeType });
    activeMediaRecorder = recorder;
    isListening.value = true;
    errorBanner.value = '';

    startAudioMeter(stream);

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    recorder.onstop = () => {
      isListening.value = false;
      activeMediaRecorder = null;
      stopAudioMeter();
      const blob = new Blob(chunks, { type: mimeType });
      const reader = new FileReader();
      reader.onloadend = async () => {
        const base64 = String(reader.result || '').split(',')[1];
        if (!base64) return;
        isThinking.value = true;
        liveStatusText.value = 'Analisi audio Gemini in corso...';
        try {
          const res = await fetch('/api/assistant/audio', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64: base64,
              mimeType,
              history: history.value.slice(-MAX_BACKEND_HISTORY)
            })
          });
          const json = await res.json();
          const reply = json.reply || json.error || 'Audio elaborato.';
          if (json.transcript) appendMessage('user', json.transcript);
          appendMessage('assistant', reply, { githubResult: json.githubResult || null });
          speakReply(reply, true);
          if (Array.isArray(json.actionsExecuted) && json.actionsExecuted.length > 0) {
            window.loadDashboard?.();
          }
        } catch (err) {
          errorBanner.value = `Errore audio AI: ${err.message}`;
        } finally {
          isThinking.value = false;
          liveStatusText.value = '';
        }
      };
      reader.readAsDataURL(blob);
    };

    recorder.start();
    setTimeout(() => {
      if (recorder.state === 'recording') recorder.stop();
    }, 6000);
  } catch (err) {
    isListening.value = false;
    stopAudioMeter();
    window.showToast?.(`Permesso microfono negato: ${err.message}`, 'error');
  }
}

function onToggleEvent(ev) {
  togglePopover(ev?.detail?.forceState);
}

function onSendEvent(ev) {
  const cmd = ev?.detail?.command;
  if (cmd) sendCommand(cmd);
}

watch(isOpen, (val) => {
  if (!val && isListening.value) {
    toggleVoiceAssistant();
  }
});

onMounted(() => {
  loadHistory();
  window.addEventListener('home:ai-toggle', onToggleEvent);
  window.addEventListener('home:ai-send', onSendEvent);
});

onBeforeUnmount(() => {
  window.removeEventListener('home:ai-toggle', onToggleEvent);
  window.removeEventListener('home:ai-send', onSendEvent);
  stopAudioMeter();
});
</script>

<template>
  <!-- Mobile Bottom-Sheet Backdrop -->
  <div
    v-if="isOpen"
    class="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px] md:hidden"
    @click="togglePopover(false)"
  />

  <!-- Popover / Bottom-Sheet -->
  <div
    v-if="isOpen"
    id="ai-popover"
    class="fixed inset-x-0 bottom-0 z-50 rounded-t-3xl max-h-[82vh] flex flex-col border-t border-cyan-500/35 bg-[#040d1e]/95 backdrop-blur-xl shadow-2xl md:static md:inset-auto md:z-auto md:mb-3 md:w-[430px] md:max-h-[620px] md:rounded-2xl md:border overflow-hidden"
  >
    <!-- Mobile Drag Handle -->
    <div class="w-10 h-1 rounded-full bg-slate-600/80 mx-auto mt-2.5 mb-0.5 shrink-0 md:hidden" />

    <!-- Header -->
    <div class="flex items-center justify-between px-3.5 py-2.5 border-b border-slate-800/80 shrink-0">
      <div class="flex items-center gap-2 min-w-0">
        <AssistantOrb
          v-if="isChatMode"
          :state="orbState"
          size="sm"
          :audio-level="audioLevel"
          :active="isOpen && isChatMode"
          @click="toggleVoiceAssistant"
        />
        <img
          v-else
          :src="LOGO_SRC"
          alt=""
          class="w-5 h-5 rounded-full ring-1 ring-cyan-400/50 object-cover shrink-0"
        />
        <div class="min-w-0">
          <div class="text-xs font-bold bg-gradient-to-r from-cyan-300 to-emerald-300 bg-clip-text text-transparent truncate">
            Smart Home Bot · Assistente
          </div>
          <div
            v-if="statusPillText"
            class="text-[10px] text-cyan-300/90 flex items-center gap-1 truncate"
          >
            <span class="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse shrink-0" />
            <span class="truncate">{{ statusPillText }}</span>
          </div>
        </div>
      </div>

      <div class="flex items-center gap-1.5 shrink-0">
        <button
          v-if="history.length > 0"
          type="button"
          title="Pulisci chat"
          class="text-[10px] px-2 py-1 rounded-md bg-slate-800/80 hover:bg-slate-700 text-slate-300 border border-slate-700/60 transition-colors"
          @click="clearChat"
        >
          <i class="fa-solid fa-trash-can mr-1" />Pulisci
        </button>
        <button
          type="button"
          aria-label="Chiudi assistente"
          class="text-slate-400 hover:text-white p-1.5 transition-colors"
          @click="togglePopover(false)"
        >
          <i class="fa-solid fa-xmark text-xs" />
        </button>
      </div>
    </div>

    <!-- Body: Welcome State vs Chat State -->
    <div
      ref="chatScrollEl"
      class="flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5 min-h-[180px]"
    >
      <!-- Welcome State -->
      <div
        v-if="!isChatMode"
        class="flex flex-col items-center justify-center text-center py-4 gap-3"
      >
        <AssistantOrb
          :state="orbState"
          size="lg"
          :audio-level="audioLevel"
          :active="isOpen && !isChatMode"
          @click="toggleVoiceAssistant"
        />
        <div class="space-y-1">
          <p class="text-sm font-semibold text-slate-100">
            Ciao! Come posso aiutarti in casa?
          </p>
          <p class="text-[11px] text-slate-400">
            {{ isListening ? 'Ti ascolto... parla ora' : 'Tocca l\'Orb per parlare o scrivi un comando qui sotto' }}
          </p>
        </div>
        <div class="flex flex-wrap justify-center gap-1.5 pt-1">
          <button
            type="button"
            class="px-2.5 py-1.5 rounded-xl bg-slate-800/90 hover:bg-cyan-900/50 border border-cyan-500/25 text-[11px] text-cyan-200 transition-colors"
            @click="handleQuickChip('Dimmi lo stato generale della casa ora')"
          >
            🏠 Stato casa
          </button>
          <button
            type="button"
            class="px-2.5 py-1.5 rounded-xl bg-slate-800/90 hover:bg-cyan-900/50 border border-cyan-500/25 text-[11px] text-amber-200 transition-colors"
            @click="handleQuickChip('Quali sono i consumi e le prese accese ora?')"
          >
            ⚡ Consumi ora
          </button>
          <button
            type="button"
            class="px-2.5 py-1.5 rounded-xl bg-slate-800/90 hover:bg-emerald-900/50 border border-emerald-500/25 text-[11px] text-emerald-200 transition-colors"
            @click="handleQuickChip('Apri una nuova idea su GitHub: ')"
          >
            💡 Nuova idea GitHub
          </button>
        </div>
      </div>

      <!-- Chat State -->
      <template v-else>
        <div
          v-for="(msg, idx) in history"
          :key="idx"
          class="flex"
          :class="msg.role === 'user' ? 'justify-end' : 'justify-start'"
        >
          <div
            v-if="msg.role === 'user'"
            class="max-w-[85%] px-3 py-2 rounded-2xl rounded-br-sm bg-cyan-600/30 border border-cyan-400/30 text-slate-100 text-xs leading-relaxed"
            v-html="formatMessageHtml(msg.text)"
          />
          <div
            v-else
            class="max-w-[92%] px-3 py-2 rounded-2xl rounded-bl-sm bg-slate-900/90 border border-slate-700/80 text-slate-200 text-xs leading-relaxed"
          >
            <div v-html="formatMessageHtml(msg.text)" />
            <div v-if="msg.meta?.githubResult?.url" class="mt-1.5">
              <a
                :href="msg.meta.githubResult.url"
                target="_blank"
                rel="noopener noreferrer"
                class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 hover:underline font-mono text-[10px]"
              >
                Issue #{{ msg.meta.githubResult.number || msg.meta.githubResult.issueNumber || '' }} su GitHub ↗
              </a>
            </div>
          </div>
        </div>

        <!-- Live SSE Progress Bubble -->
        <div v-if="isThinking" class="flex justify-start">
          <div class="px-3 py-2 rounded-2xl rounded-bl-sm bg-cyan-950/45 border border-cyan-500/30 text-cyan-200 text-xs flex items-center gap-2">
            <i class="fa-solid fa-circle-notch fa-spin text-cyan-400" />
            <span>{{ liveStatusText || 'Elaborazione in corso...' }}</span>
          </div>
        </div>
      </template>

      <!-- Error Banner -->
      <div
        v-if="errorBanner"
        class="p-2.5 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2"
      >
        <i class="fa-solid fa-triangle-exclamation text-rose-400 mt-0.5 shrink-0" />
        <span>{{ errorBanner }}</span>
      </div>
    </div>

    <!-- Input Bar Ancorata in Basso -->
    <form
      class="shrink-0 p-3 pt-2 border-t border-slate-800/80 bg-[#040d1e]/90"
      @submit.prevent="handleSubmit"
    >
      <div class="relative flex items-center">
        <input
          ref="inputEl"
          v-model="inputText"
          type="text"
          placeholder="Es: 'Accendi presa cucina', 'Consumi ora'..."
          class="w-full bg-slate-900/90 text-slate-100 placeholder-slate-400 pl-3.5 pr-36 py-2.5 rounded-xl border border-cyan-500/25 focus:outline-none focus:ring-2 focus:ring-cyan-500 text-xs transition-all"
        />
        <div class="absolute right-1.5 flex items-center gap-1">
          <button
            type="button"
            title="Sintesi vocale risposte (TTS)"
            class="px-2 py-1.5 rounded-lg text-xs transition-all border border-slate-700/60"
            :class="ttsEnabled ? 'bg-indigo-600 text-white' : 'bg-slate-800 hover:bg-slate-700 text-slate-300'"
            @click="toggleTts"
          >
            <i
              class="fa-solid text-[11px]"
              :class="ttsEnabled ? 'fa-volume-high' : 'fa-volume-xmark'"
            />
          </button>
          <button
            type="button"
            title="Parla con Home Smart OS"
            class="px-2.5 py-1.5 rounded-lg text-xs transition-all border border-slate-700/60"
            :class="isListening ? 'bg-rose-600 animate-pulse text-white' : 'bg-slate-800 hover:bg-cyan-600/80 text-slate-200'"
            @click="toggleVoiceAssistant"
          >
            <i
              class="fa-solid text-[11px]"
              :class="isListening ? 'fa-stop' : 'fa-microphone'"
            />
          </button>
          <button
            type="submit"
            :disabled="!inputText.trim() || isThinking"
            class="px-3 py-1.5 bg-gradient-to-r from-cyan-600 to-emerald-600 hover:from-cyan-500 hover:to-emerald-500 disabled:opacity-50 text-white rounded-lg text-xs font-semibold shadow-md shadow-cyan-500/25 transition-all flex items-center gap-1"
          >
            <span>Invia</span>
            <i class="fa-solid fa-paper-plane text-[10px]" />
          </button>
        </div>
      </div>
    </form>
  </div>

  <!-- FAB Assistente AI -->
  <button
    type="button"
    id="ai-fab"
    title="Chiedi o comanda alla casa"
    class="h-11 pl-2 pr-4 rounded-full bg-gradient-to-r from-cyan-600/95 to-emerald-600/95 hover:from-cyan-500 hover:to-emerald-500 text-white shadow-[0_0_24px_rgba(6,182,212,0.35)] border border-cyan-300/30 flex items-center gap-2 text-xs font-bold transition-all active:scale-95"
    @click="togglePopover()"
  >
    <img :src="LOGO_SRC" alt="Bot" class="w-7 h-7 rounded-full ring-1 ring-white/40 object-cover" />
    <span class="hidden sm:inline">Chiedi alla casa</span>
  </button>
</template>
