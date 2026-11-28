import { calendarDate, dayOfYear, daysInYear } from './solar';

const weekdays = ['日曜日', '月曜日', '火曜日', '水曜日', '木曜日', '金曜日', '土曜日'];
const kanjiDigits = '〇一二三四五六七八九';
const conditions = { clear: 'Dégagé', cloudy: 'Nuageux', rain: 'Pluie' };
const twoDigits = value => String(value).padStart(2, '0');
const spokenDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' });

function calendarNumber(value) {
  if (value < 10) return kanjiDigits[value];
  const tens = Math.floor(value / 10), units = value % 10;
  return (tens === 1 ? '' : kanjiDigits[tens]) + '十' + (units ? kanjiDigits[units] : '');
}

function preference(name) {
  try { return localStorage.getItem('nenuphars:' + name); } catch { return null; }
}

function savePreference(name, value) {
  try { localStorage.setItem('nenuphars:' + name, value); } catch {}
}

export function readSettings() {
  const time = preference('time');
  const storedDay = preference('day');
  const day = storedDay !== null && /^\d{1,3}$/.test(storedDay) ? Number(storedDay) : NaN;
  const weather = preference('weather');
  const wind = preference('wind');
  const minutes = time !== null && /^\d{1,4}$/.test(time) ? Number(time) : NaN;
  return {
    minutes: time === 'auto' ? null : minutes <= 1439 ? minutes : undefined,
    day: storedDay === 'auto' ? null : day >= 1 && day <= 366 ? day : undefined,
    weather: ['auto', 'clear', 'cloudy', 'rain'].includes(weather) ? weather : undefined,
    wind: ['auto', 'breeze', 'storm'].includes(wind) ? wind : undefined,
    muted: preference('muted') === '1',
  };
}

export function mountSettings(scene, settings) {
  const audio = scene.sceneAudio;
  const controls = document.getElementById('scene-controls');
  const dock = controls.querySelector('.cloud-dock');
  const triggers = [...controls.querySelectorAll('[data-panel]')];
  const clock = document.getElementById('scene-time');
  const date = document.getElementById('scene-date');
  const day = document.getElementById('scene-day');
  const slider = document.getElementById('time-slider');
  const dateSlider = document.getElementById('date-slider');
  const realDate = document.getElementById('realdate-toggle');
  const realtime = document.getElementById('realtime-toggle');
  const sound = document.getElementById('sound-setting');
  const weather = document.getElementById('weather-trigger');
  audio.setMuted(settings.muted);

  let preview = scene.previewMinutes;
  let previewDay = scene.previewDay;
  realDate.setAttribute('aria-pressed', String(previewDay === null));
  realtime.setAttribute('aria-pressed', String(preview === null));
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
    }
    const calendar = calendarDate(local, previewDay);
    const dateKey = calendar.getTime();
    if (dateKey !== lastDate) {
      lastDate = dateKey;
      const month = calendar.getUTCMonth() + 1;
      const dayOfMonth = calendar.getUTCDate();
      date.dateTime = [local.year, twoDigits(month), twoDigits(dayOfMonth)].join('-');
      date.textContent = calendarNumber(month) + '月' + calendarNumber(dayOfMonth) + '日';
      day.textContent = weekdays[calendar.getUTCDay()];
      dateSlider.max = String(daysInYear(local.year));
      dateSlider.value = String(dayOfYear(calendar));
      dateSlider.setAttribute('aria-valuetext', spokenDate.format(calendar));
    }
  }

  function refreshWeather() {
    const current = scene.weather;
    const mode = current.mode !== 'auto' ? current.mode
      : current.rain ? 'rain' : current.uniforms.cloudCover.value > 0.34 ? 'cloudy' : 'clear';
    if (weather.dataset.conditions === mode) return;
    weather.dataset.conditions = mode;
    weather.setAttribute('aria-label', 'Météo, ' + conditions[mode].toLowerCase());
  }

  function useTime(minutes) {
    preview = minutes;
    scene.setPreviewTime(minutes);
    savePreference('time', minutes === null ? 'auto' : String(minutes));
    realtime.setAttribute('aria-pressed', String(minutes === null));
    refreshClock();
  }

  function useDay(day) {
    previewDay = day;
    scene.setPreviewDay(day);
    savePreference('day', day === null ? 'auto' : String(day));
    realDate.setAttribute('aria-pressed', String(day === null));
    refreshClock();
  }

  function bindOptions(key, read, write) {
    const buttons = [...controls.querySelectorAll('[data-' + key + ']')];
    function sync() {
      for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset[key] === read()));
    }
    for (const button of buttons) {
      button.addEventListener('click', () => {
        const mode = button.dataset[key];
        write(mode);
        savePreference(key, mode);
        sync();
        refreshWeather();
      });
    }
    sync();
  }

  function syncSound() {
    sound.setAttribute('aria-pressed', String(!audio.muted));
  }

  function toggleSound() {
    audio.setMuted(!audio.muted);
    savePreference('muted', audio.muted ? '1' : '0');
    if (!audio.muted) audio.unlock();
    syncSound();
  }

  function openPanel(trigger) {
    activeTrigger = trigger;
    dock.hidden = trigger !== null;
    controls.dataset.cloud = trigger === null ? 'dock' : trigger.dataset.panel === 'time-panel' ? 'time' : 'weather';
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
        const panel = document.getElementById(trigger.dataset.panel);
        panel.querySelector('input, [aria-pressed="true"]').focus();
      }
    });
  }
  function backToDock() {
    const trigger = activeTrigger;
    openPanel(null);
    trigger?.focus();
  }

  for (const button of controls.querySelectorAll('[data-back]')) button.addEventListener('click', backToDock);
  document.addEventListener('pointerdown', event => {
    if (activeTrigger && !controls.contains(event.target)) openPanel(null);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && activeTrigger) backToDock();
  });

  slider.addEventListener('input', () => useTime(Number(slider.value)));
  realtime.addEventListener('click', () => useTime(null));
  dateSlider.addEventListener('input', () => useDay(Number(dateSlider.value)));
  realDate.addEventListener('click', () => useDay(null));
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
