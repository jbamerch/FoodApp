/**
 * Global Always-On Admin Order Alarm & Connection Error Engine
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
  let orderFallbackAudio = null;
  let errorFallbackAudio = null;

  // Helper: build an in-memory PCM WAV data URI (works offline with zero network requests)
  function buildWavAudio(durationSec, sampleFn) {
    try {
      const sampleRate = 8000;
      const numSamples = Math.floor(sampleRate * durationSec);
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
        const v = sampleFn(i, numSamples, sampleRate);
        view.setUint8(44 + i, Math.max(0, Math.min(255, Math.round(128 + v * 110))));
      }
      const bytes = new Uint8Array(buffer);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const a = new Audio('data:audio/wav;base64,' + btoa(bin));
      a.volume = 1.0;
      return a;
    } catch {
      return null;
    }
  }

  function getOrderFallbackAudio() {
    if (!orderFallbackAudio) {
      // Bright rising 2-tone order chime (880Hz -> 1175Hz)
      orderFallbackAudio = buildWavAudio(0.36, (i, n, sr) => {
        const freq = i < n / 2 ? 880 : 1175;
        const env = Math.min(1, i / 80) * Math.min(1, (n - i) / 120);
        return env * Math.sign(Math.sin(2 * Math.PI * freq * (i / sr)));
      });
    }
    return orderFallbackAudio;
  }

  function getErrorFallbackAudio() {
    if (!errorFallbackAudio) {
      // Distinct triple error buzzer (BZZ-BZZ-BZZ descending 620Hz -> 440Hz)
      errorFallbackAudio = buildWavAudio(0.72, (i, n, sr) => {
        const t = i / sr;
        const pulse = Math.floor(t / 0.24); // 3 pulses
        const localT = t - pulse * 0.24;
        if (localT > 0.16) return 0; // crisp gap between buzzes
        const freq = pulse === 2 ? 440 : 620;
        const wave = 0.7 * Math.sign(Math.sin(2 * Math.PI * freq * t)) + 0.3 * Math.sin(2 * Math.PI * (freq * 1.5) * t);
        return wave * 0.95;
      });
    }
    return errorFallbackAudio;
  }

  function getAudioCtx() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    return audioCtx;
  }

  function playOrderTones(ctx) {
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
    } catch {}
  }

  function playErrorBuzzerTones(ctx) {
    try {
      const now = ctx.currentTime;
      // Distinct triple descending error buzzer: BZZ (620Hz) - BZZ (620Hz) - BZZZ (420Hz)
      const pulses = [
        [620, 0, 0.16],
        [620, 0.22, 0.16],
        [420, 0.44, 0.28],
      ];
      pulses.forEach(([freq, delay, dur]) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, now + delay);
        gain.gain.setValueAtTime(0.36, now + delay);
        gain.gain.exponentialRampToValueAtTime(0.01, now + delay + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + delay);
        osc.stop(now + delay + dur + 0.02);
      });
    } catch {}
  }

  function playHtmlAudio(el) {
    if (!el) return;
    try {
      el.currentTime = 0;
      el.play().catch(() => {});
    } catch {}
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
    if (ctx && ctx.state === 'running') {
      playOrderTones(ctx);
      return;
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().then(() => {
        if (ctx.state === 'running') playOrderTones(ctx);
        else playHtmlAudio(getOrderFallbackAudio());
      }).catch(() => playHtmlAudio(getOrderFallbackAudio()));
      return;
    }
    playHtmlAudio(getOrderFallbackAudio());
  }

  function playWifiDropBeep() {
    const ctx = getAudioCtx();
    if (ctx && ctx.state === 'running') {
      playErrorBuzzerTones(ctx);
      return;
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().then(() => {
        if (ctx.state === 'running') playErrorBuzzerTones(ctx);
        else playHtmlAudio(getErrorFallbackAudio());
      }).catch(() => playHtmlAudio(getErrorFallbackAudio()));
      return;
    }
    playHtmlAudio(getErrorFallbackAudio());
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

  function closeGlobalSse() {
    if (es) {
      try { es.close(); } catch {}
      es = null;
    }
  }

  // Pages that already open their own EventSource don't need a duplicate SSE socket
  const pageHasOwnSse = ['tablet', 'orders', 'kds', 'oss'].includes(cfg.activeNav);

  function connectGlobalSse() {
    if (pageHasOwnSse || document.hidden) return;
    try {
      closeGlobalSse();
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

  // Release SSE socket immediately when tab is backgrounded or navigated away
  // Prevents exhausting HTTP/1.1's 6-connection-per-origin browser limit!
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      closeGlobalSse();
    } else {
      pollPending();
      connectGlobalSse();
    }
  });
  window.addEventListener('pagehide', closeGlobalSse);
  window.addEventListener('beforeunload', closeGlobalSse);

  pollPending();
  connectGlobalSse();
  setInterval(pollPending, 12000);
})();
