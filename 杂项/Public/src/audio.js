export const DEFAULT_AUDIO_SETTINGS = {
  bgmId: '',
  bgmVolume: 0.45,
  muted: false
};
export const BGM_OFF = '__off__';

export function createAudioEngine() {
  let bgmEl = null;
  let currentBgmSrc = '';
  let fadeTimer = null;

  function fadeBgmTo(targetVol) {
    clearInterval(fadeTimer);
    if (!bgmEl) return;
    const goal = Math.max(0, Math.min(1, targetVol));
    fadeTimer = setInterval(() => {
      if (!bgmEl) { clearInterval(fadeTimer); return; }
      const diff = goal - bgmEl.volume;
      if (Math.abs(diff) < 0.03) {
        bgmEl.volume = goal;
        clearInterval(fadeTimer);
      } else {
        bgmEl.volume = Math.max(0, Math.min(1, bgmEl.volume + diff * 0.25));
      }
    }, 45);
  }

  function setBgm(src, volume) {
    if (!src) {
      clearInterval(fadeTimer);
      currentBgmSrc = '';
      if (bgmEl) {
        bgmEl.pause();
        bgmEl.src = '';
      }
      return;
    }
    if (typeof Audio === 'undefined') return;
    if (!bgmEl) {
      bgmEl = new Audio();
      bgmEl.loop = true;
    }
    if (currentBgmSrc !== src) {
      currentBgmSrc = src;
      bgmEl.src = src;
      bgmEl.volume = 0;
      bgmEl.play().catch(() => {});
    } else if (bgmEl.paused) {
      bgmEl.play().catch(() => {});
    }
    fadeBgmTo(volume);
  }

  return {
    sync(settings, audioAssets = [], sceneBgm = '') {
      const { bgmId, muted, bgmVolume } = { ...DEFAULT_AUDIO_SETTINGS, ...settings };
      const src = muted || bgmId === BGM_OFF ? '' : bgmId ? audioAssets.find(a => a.id === bgmId)?.data : sceneBgm;
      setBgm(src, bgmVolume);
    },
    stopAll() {
      clearInterval(fadeTimer);
      currentBgmSrc = '';
      if (bgmEl) {
        bgmEl.pause();
        bgmEl.src = '';
      }
    }
  };
}
