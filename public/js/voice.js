/**
 * Kitchen Bell Chime (Web Audio API) + Voice Output (Web Speech API)
 */
window.VoiceEngine = (function() {
  let muted = localStorage.getItem('ros_v4_muted') === 'true';
  let rate = parseFloat(localStorage.getItem('ros_v4_rate') || '1.05');

  function playBell() {
    if (muted) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1046.5, ctx.currentTime); // C6 sharp bell
      osc.frequency.exponentialRampToValueAtTime(1318.5, ctx.currentTime + 0.09);
      gain.gain.setValueAtTime(0.35, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.55);
    } catch (e) {}
  }

  function speak(text) {
    if (muted) return;
    playBell();
    if (!('speechSynthesis' in window)) return;
    setTimeout(() => {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.rate = rate;
        u.volume = 1.0;
        window.speechSynthesis.speak(u);
      } catch (e) {}
    }, 320);
  }

  return {
    isMuted: () => muted,
    toggleMute: () => {
      muted = !muted;
      localStorage.setItem('ros_v4_muted', String(muted));
      if (muted && 'speechSynthesis' in window) window.speechSynthesis.cancel();
      return muted;
    },
    announceNewOrder: (table, items) => {
      const summary = (items || []).map(i => `${i.qty} ${i.name}`).join(', ');
      speak(`New order for Table ${table}. ${summary}.`);
    },
    announceOrderReady: (table, code) => {
      speak(`Order ${code} is ready! Please deliver to Table ${table}.`);
    },
    announcePing: (table, label) => {
      speak(`Table ${table} requested ${label}.`);
    },
    test: (role) => {
      const was = muted; muted = false;
      speak(`Bell and voice alerts active for ${role}. Order ready for Table T 0 1.`);
      muted = was;
    }
  };
})();
