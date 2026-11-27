const weekdays = ['日曜日', '月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日'];

export function mountSettings(scene) {
  const audio = scene.sceneAudio;
  const mutePreference = 'nenuphars:muted';
  const gear = document.getElementById('settings-toggle');
  const panel = document.getElementById('settings-panel');
  const clock = document.getElementById('scene-time');
  const day = document.getElementById('scene-day');
  const slider = document.getElementById('time-slider');
  const output = document.getElementById('time-value');
  const realtime = document.getElementById('realtime-toggle');
  const sound = document.getElementById('sound-setting');
  const weather = [...panel.querySelectorAll('[data-weather]')];
  try { audio.setMuted(localStorage.getItem(mutePreference) === '1'); } catch {}

  let preview = null;
  let lastTime;
  let lastDay;
  function refreshClock() {
    const now = new Date();
    const total = preview ?? (now.getHours() * 60 + now.getMinutes());
    if (total !== lastTime) {
      lastTime = total;
      const hour = Math.floor(total / 60);
      const minute = total % 60;
      const time = [hour, minute].map(value => String(value).padStart(2, '0')).join(':');
      const suffix = hour < 12 ? 'am' : 'pm';
      const display = (hour % 12 || 12) + (minute ? ':' + String(minute).padStart(2, '0') : '') + suffix;
      clock.textContent = display;
      clock.dateTime = time;
      slider.value = String(total);
      slider.setAttribute('aria-valuetext', time);
      output.value = display;
    }
    const weekday = now.getDay();
    if (weekday !== lastDay) {
      lastDay = weekday;
      day.textContent = weekdays[weekday];
    }
  }

  function useTime(minutes) {
    preview = minutes;
    scene.setPreviewTime(minutes);
    realtime.setAttribute('aria-pressed', String(minutes === null));
    refreshClock();
  }

  function syncWeather() {
    for (const button of weather) {
      button.setAttribute('aria-pressed', String(button.dataset.weather === scene.weather.mode));
    }
  }

  function syncSound() {
    sound.textContent = audio.muted ? 'Coupé' : 'Activé';
    sound.setAttribute('aria-checked', String(!audio.muted));
  }

  function toggleSound() {
    audio.setMuted(!audio.muted);
    try { localStorage.setItem(mutePreference, audio.muted ? '1' : '0'); } catch {}
    if (!audio.muted) audio.unlock();
    syncSound();
  }

  function show(open) {
    panel.hidden = !open;
    gear.setAttribute('aria-expanded', String(open));
  }

  gear.addEventListener('click', () => show(panel.hidden));
  document.addEventListener('pointerdown', event => {
    if (!panel.hidden && !panel.contains(event.target) && !gear.contains(event.target)) show(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) {
      show(false);
      gear.focus();
    }
  });
  slider.addEventListener('input', () => useTime(Number(slider.value)));
  realtime.addEventListener('click', () => useTime(null));
  for (const button of weather) {
    button.addEventListener('click', () => {
      scene.weather.setMode(button.dataset.weather);
      syncWeather();
    });
  }
  sound.addEventListener('click', toggleSound);
  refreshClock();
  syncWeather();
  syncSound();
  setInterval(refreshClock, 1000);
  return toggleSound;
}
