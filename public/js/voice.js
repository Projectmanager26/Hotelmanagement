/**
 * Restaurant OS Pro v5.0 — FIFO 3x Repeating Bell + Multi-Accent Voice Queue
 * Multiple incoming orders/pings queue up cleanly and never cut each other off.
 */
window.VoiceEngine = (function() {
  let muted = localStorage.getItem('ros_v5_muted') === 'true';
  let accent = localStorage.getItem('ros_v5_accent') || 'en-IN';
  let rate = 1.0;
  let audioCtx = null;
  let voices = [];
  let queue = [];
  let processing = false;

  function loadVoices() {
    if ('speechSynthesis' in window) voices = window.speechSynthesis.getVoices() || [];
  }
  loadVoices();
  if ('speechSynthesis' in window && window.speechSynthesis.onvoiceschanged !== undefined) {
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }

  function unlock() {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) {}
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.resume(); loadVoices(); } catch (e) {}
    }
  }
  ['click', 'touchstart', 'keydown'].forEach(ev => window.addEventListener(ev, unlock, { passive: true }));

  function playBell() {
    if (muted) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1046.5, now);
      osc.frequency.exponentialRampToValueAtTime(1318.5, now + 0.1);
      gain.gain.setValueAtTime(0.4, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.55);
    } catch (e) {}
  }

  function speakOnce(text) {
    return new Promise((resolve) => {
      if (muted || !('speechSynthesis' in window)) return resolve();
      try {
        window.speechSynthesis.resume();
        const u = new SpeechSynthesisUtterance(text);
        const preferred = voices.find(v => v.lang.toLowerCase() === accent.toLowerCase())
          || voices.find(v => v.lang.toLowerCase().startsWith(accent.split('-')[0].toLowerCase()))
          || voices.find(v => /^en/i.test(v.lang));
        if (preferred) u.voice = preferred;
        u.lang = accent;
        u.rate = rate;
        u.volume = 1.0;
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(); } };
        u.onend = finish;
        u.onerror = finish;
        setTimeout(finish, 9000); // Safety timeout if browser hangs
        window.speechSynthesis.speak(u);
      } catch (e) { resolve(); }
    });
  }

  async function processQueue() {
    if (processing || muted) return;
    processing = true;
    while (queue.length && !muted) {
      const job = queue.shift();
      for (let i = 0; i < job.times && !muted; i++) {
        playBell();
        await new Promise(r => setTimeout(r, 320));
        await speakOnce(job.text);
        if (i < job.times - 1 && !muted) await new Promise(r => setTimeout(r, 750));
      }
      if (queue.length && !muted) await new Promise(r => setTimeout(r, 500));
    }
    processing = false;
  }

  function enqueue(text, times = 3) {
    if (muted) return;
    queue.push({ text, times });
    processQueue();
  }

  function stopAll() {
    queue = [];
    processing = false;
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch (e) {}
    }
  }

  return {
    isMuted: () => muted,
    setAccent: (a) => { if (a) { accent = a; localStorage.setItem('ros_v5_accent', a); } },
    getAccent: () => accent,
    stop: stopAll,
    toggleMute: () => {
      muted = !muted;
      localStorage.setItem('ros_v5_muted', String(muted));
      if (muted) stopAll(); else unlock();
      return muted;
    },
    announceNewOrder: (tableLabel, items) => {
      const summary = (items || []).map(i => `${i.qty} ${i.name}`).join(', ');
      enqueue(`Attention Chef! New order for ${tableLabel}. ${summary}.`, 3);
    },
    announceOrderReady: (tableLabel, code) => {
      enqueue(`Attention Waiter! Order ${code} is ready for ${tableLabel}.`, 3);
    },
    announcePing: (tableLabel, label) => {
      enqueue(`Table ${tableLabel} requested ${label}.`, 3);
    },
    test: (role) => {
      unlock();
      const was = muted; muted = false;
      enqueue(`Voice queue active for ${role} in ${accent}. Order ready for Table T 0 1.`, 1);
      if (was) setTimeout(() => { muted = true; }, 4500);
    }
  };
})();
