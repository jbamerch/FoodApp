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
  let doorbellFallbackAudio = null;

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

  function getDoorbellFallbackAudio() {
    if (!doorbellFallbackAudio) {
      // Classic tubular doorbell "Ding-Dong" (E5 659.25Hz -> C5 523.25Hz with warm bell decay)
      doorbellFallbackAudio = buildWavAudio(1.15, (i, n, sr) => {
        const t = i / sr;
        if (t < 0.5) {
          const env = Math.exp(-t * 5.2);
          return env * (0.72 * Math.sin(2 * Math.PI * 659.25 * t) + 0.28 * Math.sin(2 * Math.PI * 1318.5 * t));
        }
        const t2 = t - 0.5;
        const env = Math.exp(-t2 * 4.0);
        return env * (0.72 * Math.sin(2 * Math.PI * 523.25 * t2) + 0.28 * Math.sin(2 * Math.PI * 1046.5 * t2));
      });
    }
    return doorbellFallbackAudio;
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

  function playDoorbellTones(ctx) {
    try {
      const now = ctx.currentTime;
      const ringOnce = (start) => {
        const notes = [
          { freq: 659.25, overtone: 1318.5, delay: 0, dur: 0.55 },
          { freq: 523.25, overtone: 1046.5, delay: 0.42, dur: 0.78 },
        ];
        notes.forEach(({ freq, overtone, delay, dur }) => {
          const t0 = start + delay;
          const osc1 = ctx.createOscillator();
          const osc2 = ctx.createOscillator();
          const g1 = ctx.createGain();
          const g2 = ctx.createGain();
          osc1.type = 'sine';
          osc2.type = 'triangle';
          osc1.frequency.setValueAtTime(freq, t0);
          osc2.frequency.setValueAtTime(overtone, t0);
          g1.gain.setValueAtTime(0.001, t0);
          g1.gain.exponentialRampToValueAtTime(0.45, t0 + 0.015);
          g1.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
          g2.gain.setValueAtTime(0.001, t0);
          g2.gain.exponentialRampToValueAtTime(0.14, t0 + 0.01);
          g2.gain.exponentialRampToValueAtTime(0.001, t0 + dur * 0.65);
          osc1.connect(g1); g1.connect(ctx.destination);
          osc2.connect(g2); g2.connect(ctx.destination);
          osc1.start(t0); osc1.stop(t0 + dur + 0.02);
          osc2.start(t0); osc2.stop(t0 + dur + 0.02);
        });
      };
      ringOnce(now);
      ringOnce(now + 1.25);
    } catch {}
  }

  // Sequential sound queue so Order Chime, Doorbell, and Wi-Fi Buzzer NEVER overlap
  const SOUND_DURATIONS = { order: 900, wifi: 950, doorbell: 2550 };
  const SOUND_PRIORITY = { order: 1, doorbell: 2, wifi: 3 };
  const soundQueue = [];
  let soundBusyUntil = 0;
  let soundFlushTimer = null;

  function playSoundNow(kind) {
    const ctx = getAudioCtx();
    const runSynth = () => {
      if (kind === 'order') playOrderTones(ctx);
      else if (kind === 'doorbell') playDoorbellTones(ctx);
      else if (kind === 'wifi') playErrorBuzzerTones(ctx);
    };
    const runFallback = () => {
      if (kind === 'order') playHtmlAudio(getOrderFallbackAudio());
      else if (kind === 'doorbell') playHtmlAudio(getDoorbellFallbackAudio());
      else if (kind === 'wifi') playHtmlAudio(getErrorFallbackAudio());
    };
    if (ctx && ctx.state === 'running') {
      runSynth();
      return;
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().then(() => {
        if (ctx.state === 'running') runSynth();
        else runFallback();
      }).catch(runFallback);
      return;
    }
    runFallback();
  }

  function flushSoundQueue() {
    if (soundFlushTimer) { clearTimeout(soundFlushTimer); soundFlushTimer = null; }
    if (!soundQueue.length) return;
    const now = Date.now();
    if (now < soundBusyUntil) {
      soundFlushTimer = setTimeout(flushSoundQueue, soundBusyUntil - now + 80);
      return;
    }
    soundQueue.sort((a, b) => (SOUND_PRIORITY[a] || 9) - (SOUND_PRIORITY[b] || 9));
    const nextKind = soundQueue.shift();
    soundBusyUntil = now + (SOUND_DURATIONS[nextKind] || 900);
    playSoundNow(nextKind);
    if (soundQueue.length) {
      soundFlushTimer = setTimeout(flushSoundQueue, (SOUND_DURATIONS[nextKind] || 900) + 120);
    }
  }

  function enqueueSound(kind) {
    if (!soundQueue.includes(kind)) soundQueue.push(kind);
    flushSoundQueue();
  }

  function playBeep() { enqueueSound('order'); }
  function playWifiDropBeep() { enqueueSound('wifi'); }
  function playDoorbell() { enqueueSound('doorbell'); }

  function showArrivalToast(data) {
    let el = document.getElementById('globalArrivalToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'globalArrivalToast';
      el.className = 'fixed top-20 right-4 z-[65] max-w-sm rounded-2xl bg-cyan-500 text-slate-950 shadow-2xl border-2 border-cyan-200 p-4 space-y-2';
      document.body.appendChild(el);
    }
    const name = String(data?.customer_name || 'Customer').replace(/</g, '&lt;');
    const token = data?.token ? `#${String(data.token).replace(/</g, '&lt;')}` : '';
    const note = data?.arrival_note ? String(data.arrival_note).replace(/</g, '&lt;') : 'Waiting at pickup';
    el.innerHTML = `
      <div class="flex items-start justify-between gap-2">
        <div>
          <div class="font-extrabold text-sm">🔔 CUSTOMER HERE ${token}</div>
          <div class="text-xs font-bold mt-0.5">${name} · ${note}</div>
        </div>
        <button type="button" onclick="this.closest('#globalArrivalToast').remove()" class="text-lg font-bold leading-none px-1">&times;</button>
      </div>`;
    clearTimeout(showArrivalToast._t);
    showArrivalToast._t = setTimeout(() => el.remove(), 12000);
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
    playDoorbell,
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
      es.addEventListener('order.arrived', (ev) => {
        playDoorbell();
        try { showArrivalToast(JSON.parse(ev.data || '{}')); } catch { showArrivalToast({}); }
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
