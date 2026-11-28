/**
 * Restaurant OS Pro v4.2 — Rock-Solid 3x Repeating Bell + Voice Engine
 * Auto-unlocks audio on first tap/click, fixes Chrome speechSynthesis hang, repeats 3 times clearly.
 */
window.VoiceEngine = (function() {
  let muted = localStorage.getItem('ros_v4_muted') === 'true';
  let rate = parseFloat(localStorage.getItem('ros_v4_rate') || '1.0');
  let audioCtx = null;
  let repeatTimers = [];
  let voices = [];

  function loadVoices() {
    if ('speechSynthesis' in window) {
      voices = window.speechSynthesis.getVoices() || [];
    }
  }
  loadVoices();
  if ('speechSynthesis' in window && window.speechSynthesis.onvoiceschanged !== undefined) {
    window.speechSynthesis.onvoiceschanged = loadVoices;
  }

  // Unlock AudioContext & SpeechSynthesis on first user interaction
  function unlock() {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) {}
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.resume();
        loadVoices();
      } catch (e) {}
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

  function stopAll() {
    repeatTimers.forEach(t => clearTimeout(t));
    repeatTimers = [];
    if ('speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch (e) {}
    }
  }

  function speakOnce(text, onDone) {
    if (muted || !('speechSynthesis' in window)) { onDone && onDone(); return; }
    try {
      window.speechSynthesis.resume();
      const u = new SpeechSynthesisUtterance(text);
      const preferred = voices.find(v => /en-IN|en_IN/i.test(v.lang)) || voices.find(v => /^en/i.test(v.lang));
      if (preferred) u.voice = preferred;
      u.rate = rate;
      u.pitch = 1.0;
      u.volume = 1.0;
      u.onend = () => onDone && onDone();
      u.onerror = () => onDone && onDone();
      window.speechSynthesis.speak(u);
    } catch (e) { onDone && onDone(); }
  }

  // Speak 3 times sequentially with bell chime before first & short pause between repeats
  function speakRepeat(text, times = 3) {
    if (muted) return;
    stopAll();
    playBell();
    let count = 0;
    function next() {
      if (muted || count >= times) return;
      count++;
      if (count > 1) playBell();
      const t = setTimeout(() => {
        speakOnce(text, () => {
          if (count < times && !muted) {
            const pause = setTimeout(next, 900);
            repeatTimers.push(pause);
          }
        });
      }, 320);
      repeatTimers.push(t);
    }
    next();
  }

  return {
    isMuted: () => muted,
    stop: stopAll,
    toggleMute: () => {
      muted = !muted;
      localStorage.setItem('ros_v4_muted', String(muted));
      if (muted) stopAll();
      else unlock();
      return muted;
    },
    announceNewOrder: (tableLabel, items) => {
      const summary = (items || []).map(i => `${i.qty} ${i.name}`).join(', ');
      speakRepeat(`Attention Chef! New order for Table ${tableLabel}. ${summary}.`, 3);
    },
    announceOrderReady: (tableLabel, code) => {
      speakRepeat(`Attention Waiter! Order ${code} is ready for Table ${tableLabel}.`, 3);
    },
    announcePing: (tableLabel, label) => {
      speakRepeat(`Table ${tableLabel} requested ${label}.`, 3);
    },
    test: (role) => {
      unlock();
      const was = muted; muted = false;
      speakRepeat(`Bell and 3 time voice alert active for ${role}. Order ready for Table T 0 1.`, 1);
      muted = was;
    }
  };
})();
