/**
 * Web Speech API Voice Output Engine for Chef & Waiter
 */
window.VoiceEngine = (function() {
  let muted = localStorage.getItem('ros_voice_muted') === 'true';
  let rate = parseFloat(localStorage.getItem('ros_voice_rate') || '1.05');

  function speak(text) {
    if (muted || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = rate;
      u.pitch = 1.0;
      u.volume = 1.0;
      window.speechSynthesis.speak(u);
    } catch (e) {
      console.warn('Voice output failed:', e);
    }
  }

  return {
    isMuted: () => muted,
    getRate: () => rate,
    toggleMute: () => {
      muted = !muted;
      localStorage.setItem('ros_voice_muted', String(muted));
      if (muted && 'speechSynthesis' in window) window.speechSynthesis.cancel();
      return muted;
    },
    setRate: (r) => {
      rate = Math.max(0.7, Math.min(1.6, parseFloat(r) || 1.0));
      localStorage.setItem('ros_voice_rate', String(rate));
    },
    announceNewOrder: (tableName, items) => {
      const summary = items.map(i => `${i.qty} ${i.name}`).join(', ');
      speak(`New order for Table ${tableName}. ${summary}.`);
    },
    announceOrderReady: (tableName, orderCode) => {
      speak(`Order ${orderCode} is ready! Please deliver to Table ${tableName}.`);
    },
    announcePing: (tableName, type) => {
      const msg = type === 'bill' ? `Table ${tableName} requested the bill.`
        : type === 'water' ? `Table ${tableName} requested water.`
        : `Waiter called to Table ${tableName}.`;
      speak(msg);
    },
    test: (roleLabel) => {
      const wasMuted = muted;
      muted = false;
      speak(`Voice alerts active for ${roleLabel}. Order ready for Table T 0 1.`);
      muted = wasMuted;
    }
  };
})();
