/**
 * Global Always-On Admin Order Alarm Engine
 * Runs on every /admin/* screen so incoming pending orders ring immediately
 * even when staff are on Dashboard, Menu, Settings, POS, or Orders.
 */
(() => {
  const cfg = window.FOODAPP_ADMIN_ALARM_CONFIG || {
    globalEnabled: true,
    allowSilence: true,
    activeNav: '',
  };

  let audioCtx = null;
  let alarmTimer = null;
  let snoozeUntil = 0;
  let pendingOrders = [];
  let es = null;
  let fallbackAudio = null;

  // Generate a crisp 0.35s 960Hz PCM WAV data URI once for HTML5 <audio> fallback
  function getFallbackAudio() {
    if (fallbackAudio) return fallbackAudio;
    try {
      const sampleRate = 8000;
      const duration = 0.32;
      const numSamples = Math.floor(sampleRate * duration);
      const buffer = new ArrayBuffer(44 + numSamples);
      const view = new DataView(buffer);
      const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
      writeStr(0, 'RIFF');
      view.setUint32(4, 36 + numSamples, true);
      writeStr(8, 'WAVE');
      writeStr(12, 'fmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate, true);
      view.setUint16(32, 1, true);
      view.setUint16(34, 8, true);
      writeStr(36, 'data');
      view.setUint32(40, numSamples, true);
      for (let i = 0; i < numSamples; i++) {
        const freq = i < numSamples / 2 ? 880 : 1175;
        const t = i / sampleRate;
        const env = Math.min(1, i / 120) * Math.min(1, (numSamples - i) / 160);
        const val = 128 + Math.round(92 * env * Math.sign(Math.sin(2 * Math.PI * freq * t)));
        view.setUint8(44 + i, Math.max(0, Math.min(255, val)));
      }
      const bytes = new Uint8Array(buffer);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      fallbackAudio = new Audio('data:audio/wav;base64,' + btoa(bin));
      fallbackAudio.volume = 1.0;
      return fallbackAudio;
    } catch {
      return null;
    }
  }

  function getAudioCtx() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    return audioCtx;
  }

  function ensureAudioUnlocked() {
    const ctx = getAudioCtx();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      ctx.resume().then(() => {
        if (pendingOrders.length > 0 && cfg.globalEnabled && cfg.activeNav !== 'tablet' && Date.now() >= snoozeUntil) {
          playBeep();
        }
      }).catch(() => {});
    }
    return ctx.state === 'running';
  }

  function playBeep() {
    const ctx = getAudioCtx();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    if (ctx && ctx.state === 'running') {
      try {
        const now = ctx.currentTime;
        const tones = [[880, 0], [1175, 0.18], [880, 0.36], [1175, 0.54]];
        tones.forEach(([freq, delay]) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'square';
          osc.frequency.setValueAtTime(freq, now + delay);
          gain.gain.setValueAtTime(0.28, now + delay);
          gain.gain.exponentialRampToValueAtTime(0.01, now + delay + 0.16);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + delay);
          osc.stop(now + delay + 0.17);
        });
        return;
      } catch {}
    }
    // Fallback to HTML5 <audio> element (works immediately when site is whitelisted for sound in Chrome)
    const el = getFallbackAudio();
    if (el) {
      try {
        el.currentTime = 0;
        el.play().catch(() => {});
      } catch {}
    }
  }

  function playWifiDropBeep() {
    const ctx = getAudioCtx();
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (ctx && ctx.state === 'running') {
      try {
        const now = ctx.currentTime;
        // Distinct loud alternating high-low siren for Wi-Fi / connection drop (audible on small tablet speakers)
        const tones = [[960, 0], [720, 0.2], [960, 0.4], [720, 0.6]];
        tones.forEach(([freq, delay]) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'square';
          osc.frequency.setValueAtTime(freq, now + delay);
          gain.gain.setValueAtTime(0.32, now + delay);
          gain.gain.exponentialRampToValueAtTime(0.01, now + delay + 0.18);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + delay);
          osc.stop(now + delay + 0.19);
        });
        return;
      } catch {}
    }
    const el = getFallbackAudio();
    if (el) {
      try { el.currentTime = 0; el.play().catch(() => {}); } catch {}
    }
  }

  // Silently unlock audio on the very first interaction anywhere on any admin screen
  ['pointerdown', 'click', 'touchstart', 'keydown'].forEach((evt) => {
    document.addEventListener(evt, () => {
      ensureAudioUnlocked();
    }, { passive: true });
  });

  // Attempt immediate unlock on page load
  ensureAudioUnlocked();

  window.FoodAppAdminAlarm = {
    ensureAudioUnlocked,
    playBeep,
    playWifiDropBeep,
    isUnlocked: () => Boolean(audioCtx && audioCtx.state === 'running'),
    snooze: (ms = 15000) => { snoozeUntil = Date.now() + ms; },
  };

  // On /admin/tablet or /admin/oss, the dedicated page manages its own UI/polling (prevents double-beeping)
  if (!cfg.globalEnabled || cfg.activeNav === 'tablet' || cfg.activeNav === 'oss') return;

  function ensureFloatingBanner() {
    let el = document.getElementById('globalOrderAlarmBanner');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'globalOrderAlarmBanner';
    el.className = 'hidden fixed bottom-4 right-4 left-4 sm:left-auto sm:w-[400px] z-50 rounded-2xl border-2 border-rose-500 bg-rose-600 text-white p-4 shadow-2xl space-y-2.5';
    document.body.appendChild(el);
    return el;
  }

  function syncBanner() {
    const el = ensureFloatingBanner();
    if (!pendingOrders.length) {
      el.classList.add('hidden');
      stopLoop();
      return;
    }
    const latest = pendingOrders[0];
    el.classList.remove('hidden');
    el.innerHTML = `
      <div class="flex items-start justify-between gap-2">
        <div>
          <div class="font-extrabold text-sm flex items-center gap-1.5">
            <span class="material-symbols-outlined text-lg animate-bounce">notifications_active</span>
            <span>${pendingOrders.length} NEW ORDER${pendingOrders.length > 1 ? 'S' : ''} WAITING</span>
          </div>
          <div class="text-xs text-white/90 mt-0.5">
            #${latest.token || '--'} · ${latest.customer_name || 'Guest'} · $${Number(latest.total || 0).toFixed(2)}
          </div>
        </div>
      </div>
      <div class="flex items-center gap-2 pt-1">
        <a href="/admin/tablet" class="flex-1 text-center py-2 px-3 rounded-xl bg-white text-rose-700 font-extrabold text-xs hover:opacity-95">Open Order Receiver &rarr;</a>
        ${cfg.allowSilence ? '<button type="button" id="globalAlarmSilenceBtn" class="py-2 px-3 rounded-xl bg-rose-800/80 border border-white/25 text-white font-bold text-xs">Silence 15s</button>' : ''}
      </div>
    `;
    document.getElementById('globalAlarmSilenceBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      snoozeUntil = Date.now() + 15000;
    });
    startLoop();
  }

  function startLoop() {
    if (alarmTimer) return;
    if (Date.now() >= snoozeUntil) playBeep();
    alarmTimer = setInterval(() => {
      if (pendingOrders.length > 0 && Date.now() >= snoozeUntil) {
        playBeep();
      }
    }, 3000);
  }

  function stopLoop() {
    if (alarmTimer) {
      clearInterval(alarmTimer);
      alarmTimer = null;
    }
  }

  async function pollPending() {
    try {
      const res = await fetch('/api/admin/orders?status=pending');
      if (!res.ok) return;
      const data = await res.json();
      pendingOrders = (data.orders || []).filter((o) => o.status === 'pending');
      syncBanner();
    } catch {}
  }

  function connectGlobalSse() {
    try {
      if (es) es.close();
      es = new EventSource('/api/admin/events');
      es.addEventListener('order.created', () => {
        snoozeUntil = 0;
        pollPending().then(() => playBeep());
      });
      es.addEventListener('order.updated', () => {
        pollPending();
      });
    } catch {}
  }

  pollPending();
  connectGlobalSse();
  setInterval(pollPending, 12000);
})();
