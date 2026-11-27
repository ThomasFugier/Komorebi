const weekdays = ['日曜日', '月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日'];
const dateFormat = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const conditions = { clear: 'Dégagé', cloudy: 'Nuageux', rain: 'Pluie' };
const twoDigits = value => String(value).padStart(2, '0');

export function mountSettings(scene) {
  const audio = scene.sceneAudio;
  const mutePreference = 'nenuphars:muted';
  const controls = document.getElementById('scene-controls');
  const triggers = [...controls.querySelectorAll('[data-panel]')];
  const clock = document.getElementById('scene-time');
  const date = document.getElementById('scene-date');
  const day = document.getElementById('scene-day');
  const slider = document.getElementById('time-slider');
  const output = document.getElementById('time-value');
  const realtime = document.getElementById('realtime-toggle');
  const sound = document.getElementById('sound-setting');
  const weather = document.getElementById('weather-trigger');
  try { audio.setMuted(localStorage.getItem(mutePreference) === '1'); } catch {}

  let preview = null;
  let lastTime;
  let lastDate;
  let activeTrigger = null;

  function refreshClock() {
    const local = scene.lighting.clockAt(Date.now());
    const total = preview ?? (local.hour * 60 + local.minute);
    if (total !== lastTime) {
      lastTime = total;
      const hour = Math.floor(total / 60);
      const minute = total % 60;
      const time = twoDigits(hour) + ':' + twoDigits(minute);
      const suffix = hour < 12 ? 'am' : 'pm';
      const display = (hour % 12 || 12) + (minute ? ':' + twoDigits(minute) : '') + suffix;
      clock.textContent = display;
      clock.dateTime = time;
      slider.value = String(total);
      slider.setAttribute('aria-valuetext', time);
      output.value = display;
    }
    const localDate = [local.year, twoDigits(local.month), twoDigits(local.day)].join('-');
    if (localDate !== lastDate) {
      lastDate = localDate;
      date.dateTime = localDate;
      const calendar = new Date(Date.UTC(local.year, local.month - 1, local.day));
      date.textContent = dateFormat.format(calendar);
      day.textContent = weekdays[calendar.getUTCDay()];
    }
  }

  function refreshWeather() {
    const current = scene.weather;
    const mode = current.mode !== 'auto' ? current.mode
      : current.rain ? 'rain' : current.uniforms.cloudCover.value > 0.34 ? 'cloudy' : 'clear';
    if (weather.dataset.conditions === mode) return;
    weather.dataset.conditions = mode;
    controls.dataset.sky = mode;
    weather.setAttribute('aria-label', 'Météo, ' + conditions[mode].toLowerCase());
  }

  function useTime(minutes) {
    preview = minutes;
    scene.setPreviewTime(minutes);
    realtime.setAttribute('aria-pressed', String(minutes === null));
    refreshClock();
  }

  function bindOptions(key, read, write) {
    const buttons = [...controls.querySelectorAll('[data-' + key + ']')];
    function sync() {
      for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset[key] === read()));
    }
    for (const button of buttons) {
      button.addEventListener('click', () => { write(button.dataset[key]); sync(); refreshWeather(); });
    }
    sync();
  }

  function syncSound() {
    sound.setAttribute('aria-pressed', String(!audio.muted));
  }

  function toggleSound() {
    audio.setMuted(!audio.muted);
    try { localStorage.setItem(mutePreference, audio.muted ? '1' : '0'); } catch {}
    if (!audio.muted) audio.unlock();
    syncSound();
  }

  function openPanel(trigger) {
    activeTrigger = trigger;
    for (const button of triggers) {
      const open = button === trigger;
      button.setAttribute('aria-expanded', String(open));
      document.getElementById(button.dataset.panel).hidden = !open;
    }
  }

  for (const trigger of triggers) {
    trigger.addEventListener('click', event => {
      openPanel(activeTrigger === trigger ? null : trigger);
      if (activeTrigger && event.detail === 0) {
        document.getElementById(trigger.dataset.panel).querySelector('input, button').focus();
      }
    });
  }
  document.addEventListener('pointerdown', event => {
    if (activeTrigger && !controls.contains(event.target)) openPanel(null);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && activeTrigger) {
      const trigger = activeTrigger;
      openPanel(null);
      trigger.focus();
    }
  });

  slider.addEventListener('input', () => useTime(Number(slider.value)));
  realtime.addEventListener('click', () => useTime(null));
  bindOptions('weather', () => scene.weather.mode, scene.weather.setMode);
  bindOptions('wind', () => scene.weather.windMode, scene.weather.setWindMode);
  sound.addEventListener('click', toggleSound);

  function refresh() {
    refreshClock();
    refreshWeather();
  }
  refresh();
  syncSound();
  setInterval(refresh, 1000);
  return toggleSound;
}
