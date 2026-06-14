const $ = id => document.getElementById(id);

let alarms = JSON.parse(localStorage.getItem('alarms')) || [];
let settings = JSON.parse(localStorage.getItem('settings')) || {
  format24: false,
  volume: 80,
  defaultSnooze: 10,
  theme: 'dark',
  bedtimeEnabled: false,
  bedtimeHour: 22,
  bedtimeMinute: 0,
  totalCreated: 0,
};
let activeAlarm = null;
let audioCtx = null;
let lastMinute = -1;
let swipeState = null;
let beepTimer = null;
let previewTimer = null;

const NOTES = {
  C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.00, A4: 440.00,
  B4: 493.88, C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99,
  A5: 880.00, B5: 987.77, C6: 1046.50,
};

const SOUNDS = {
  beep: {
    name: 'Classic Beep',
    pattern: [
      { note: 'A5', dur: 0.2, gap: 0.15 },
    ],
  },
  chime: {
    name: 'Chime',
    pattern: [
      { note: 'C5', dur: 0.3, gap: 0.1 },
      { note: 'E5', dur: 0.3, gap: 0.1 },
      { note: 'G5', dur: 0.5, gap: 0.3 },
    ],
  },
  digital: {
    name: 'Digital',
    pattern: [
      { note: 'G5', dur: 0.1, gap: 0.08 },
      { note: 'C6', dur: 0.1, gap: 0.08 },
      { note: 'G5', dur: 0.1, gap: 0.08 },
      { note: 'C6', dur: 0.1, gap: 0.3 },
    ],
  },
  melody: {
    name: 'Morning Melody',
    pattern: [
      { note: 'E5', dur: 0.15, gap: 0.05 },
      { note: 'G5', dur: 0.15, gap: 0.05 },
      { note: 'A5', dur: 0.15, gap: 0.05 },
      { note: 'E5', dur: 0.15, gap: 0.05 },
      { note: 'G5', dur: 0.15, gap: 0.05 },
      { note: 'A5', dur: 0.15, gap: 0.05 },
      { note: 'C6', dur: 0.25, gap: 0.15 },
      { note: 'A5', dur: 0.15, gap: 0.05 },
      { note: 'G5', dur: 0.15, gap: 0.05 },
      { note: 'E5', dur: 0.15, gap: 0.05 },
      { note: 'D5', dur: 0.15, gap: 0.05 },
      { note: 'E5', dur: 0.3, gap: 0.3 },
    ],
  },
};

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function saveAlarms() {
  localStorage.setItem('alarms', JSON.stringify(alarms));
}

function saveSettings() {
  localStorage.setItem('settings', JSON.stringify(settings));
}

function formatTime(hour, minute) {
  if (settings.format24) {
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  }
  const h = hour % 12 || 12;
  const ampm = hour >= 12 ? 'PM' : 'AM';
  return `${h}:${String(minute).padStart(2, '0')} ${ampm}`;
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function timeToMinutes(hour, minute) {
  return hour * 60 + minute;
}

function autoLabel(hour) {
  if (hour >= 5 && hour < 12) return 'Morning Alarm';
  if (hour >= 12 && hour < 17) return 'Afternoon Alarm';
  if (hour >= 17 && hour < 21) return 'Evening Alarm';
  return 'Night Alarm';
}

function getNextAlarm() {
  const now = new Date();
  const nowMin = timeToMinutes(now.getHours(), now.getMinutes());
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const today = dayNames[now.getDay()];

  const active = alarms.filter(a => a.active);
  if (!active.length) return null;

  let best = null;
  let bestDiff = Infinity;

  for (const a of active) {
    const aMin = timeToMinutes(a.hour, a.minute);
    const isOnce = a.days[0] === 'Once';
    const isToday = isOnce || a.days.includes(today);

    if (isToday && aMin > nowMin) {
      const diff = aMin - nowMin;
      if (diff < bestDiff) {
        bestDiff = diff;
        best = a;
      }
    }

    if (isOnce && aMin <= nowMin) {
      const diff = aMin + 1440 - nowMin;
      if (diff < bestDiff) {
        bestDiff = diff;
        best = a;
      }
    }
  }

  if (best) return best;

  for (const a of active) {
    const aMin = timeToMinutes(a.hour, a.minute);
    const days = a.days.filter(d => d !== 'Once');
    if (!days.length) continue;
    let found = false;
    for (let offset = 1; offset <= 7; offset++) {
      const nextDay = dayNames[(now.getDay() + offset) % 7];
      if (days.includes(nextDay)) {
        const diff = offset * 1440 + aMin - nowMin;
        if (diff < bestDiff) {
          bestDiff = diff;
          best = { ...a, _nextDay: nextDay, _offset: offset };
        }
        found = true;
        break;
      }
    }
  }

  return best;
}

function computeStats() {
  const active = alarms.filter(a => a.active);
  const inactive = alarms.filter(a => !a.active);
  const dayCount = {};
  const hourBuckets = { Morning: 0, Afternoon: 0, Evening: 0, Night: 0 };

  for (const a of alarms) {
    if (a.days[0] === 'Once') {
      dayCount['Once'] = (dayCount['Once'] || 0) + 1;
    } else {
      for (const d of a.days) {
        dayCount[d] = (dayCount[d] || 0) + 1;
      }
    }

    if (a.hour >= 5 && a.hour < 12) hourBuckets.Morning++;
    else if (a.hour >= 12 && a.hour < 17) hourBuckets.Afternoon++;
    else if (a.hour >= 17 && a.hour < 21) hourBuckets.Evening++;
    else hourBuckets.Night++;
  }

  const mostCommonDay = Object.entries(dayCount)
    .sort((a, b) => b[1] - a[1])[0];

  const busiestPeriod = Object.entries(hourBuckets)
    .sort((a, b) => b[1] - a[1])[0];

  return {
    total: alarms.length,
    active: active.length,
    inactive: inactive.length,
    mostCommonDay: mostCommonDay ? mostCommonDay[0] : 'N/A',
    busiestPeriod: busiestPeriod && busiestPeriod[1] > 0 ? busiestPeriod[0] : 'N/A',
  };
}

function updateLiveTime() {
  const now = new Date();
  const timeEl = $('live-time');
  const dateEl = $('live-date');
  if (timeEl) timeEl.textContent = formatTime(now.getHours(), now.getMinutes());
  if (dateEl) {
    const opts = { weekday: 'long', month: 'short', day: 'numeric' };
    dateEl.textContent = now.toLocaleDateString(undefined, opts);
  }
}

function startClock() {
  setInterval(() => {
    const now = new Date();
    updateLiveTime();

    const currentMinute = now.getHours() * 60 + now.getMinutes();
    if (currentMinute !== lastMinute) {
      lastMinute = currentMinute;
      checkAlarms(now.getHours(), now.getMinutes());
      checkBedtime(now.getHours(), now.getMinutes());
      renderNextRing();
    }
  }, 1000);
  updateLiveTime();
}

function checkAlarms(h, m) {
  const now = new Date();
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const today = dayNames[now.getDay()];

  for (const alarm of alarms) {
    if (!alarm.active) continue;
    if (alarm.hour !== h || alarm.minute !== m) continue;
    if (alarm.days[0] !== 'Once' && !alarm.days.includes(today)) continue;
    triggerAlarm(alarm);
  }
}

function playPattern(ctx, pattern, vol, loop = false) {
  const baseVol = (vol / 100) * 0.3;
  let totalDelay = 0;

  function playCycle() {
    const startTime = ctx.currentTime + totalDelay;
    pattern.forEach((step, i) => {
      const t = startTime + step.gap * i;
      for (let j = 0; j < (step.dur / 0.05); j++) {
        const noteTime = t + j * 0.05;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.frequency.value = NOTES[step.note];
        osc.type = 'square';
        const fadeIn = Math.min(1, (totalDelay + j * 0.05) / 2);
        gain.gain.value = baseVol * fadeIn;
        osc.start(noteTime);
        osc.stop(noteTime + 0.04);
      }
    });
    const cycleDur = pattern.reduce((acc, s) => acc + s.gap, 0) + pattern[pattern.length - 1].dur;
    totalDelay += cycleDur;
    if (loop || totalDelay < 30000) {
      beepTimer = setTimeout(playCycle, cycleDur * 1000);
    }
  }

  playCycle();
}

function playSound(soundId = null) {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (!document.getElementById('alarm-modal')?.classList.contains('active')) return;

    if (beepTimer) {
      clearTimeout(beepTimer);
      beepTimer = null;
    }

    const sound = SOUNDS[soundId] || SOUNDS.beep;
    playPattern(audioCtx, sound.pattern, settings.volume, true);
  } catch (e) {
    console.log('Audio not available');
  }
}

function previewSound(soundId) {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (previewTimer) {
      clearTimeout(previewTimer);
      previewTimer = null;
    }

    const sound = SOUNDS[soundId] || SOUNDS.beep;
    playPattern(audioCtx, sound.pattern, Math.min(settings.volume, 40), false);
  } catch (e) {
    console.log('Audio not available');
  }
}

function stopAudio() {
  if (beepTimer) {
    clearTimeout(beepTimer);
    beepTimer = null;
  }
  if (previewTimer) {
    clearTimeout(previewTimer);
    previewTimer = null;
  }
  if (audioCtx) {
    audioCtx.close().catch(() => {});
    audioCtx = null;
  }
}

function triggerAlarm(alarm) {
  activeAlarm = alarm;

  const label = $('ring-label');
  const time = $('ring-time');
  const modal = $('alarm-modal');

  if (label) label.textContent = alarm.label;
  if (time) time.textContent = formatTime(alarm.hour, alarm.minute);
  if (modal) modal.classList.add('active');

  playSound(alarm.sound);

  if (navigator.vibrate) navigator.vibrate([500, 200, 500, 200, 500]);

  if ('Notification' in window && Notification.permission === 'granted') {
    new Notification(alarm.label, {
      body: `It's ${formatTime(alarm.hour, alarm.minute)}!`,
      requireInteraction: true,
    });
  }

  if (alarm.days[0] === 'Once') {
    alarm.active = false;
    saveAlarms();
    renderAlarms();
    renderNextRing();
  }
}

function stopAlarm() {
  const modal = $('alarm-modal');
  if (modal) modal.classList.remove('active');
  activeAlarm = null;
  stopAudio();
}

function snoozeAlarm() {
  if (!activeAlarm) return;

  const now = new Date();
  now.setMinutes(now.getMinutes() + settings.defaultSnooze);

  const snoozeAlarm = {
    ...activeAlarm,
    id: Date.now(),
    hour: now.getHours(),
    minute: now.getMinutes(),
    days: ['Once'],
    label: activeAlarm.label + ' (Snooze)',
    active: true,
  };

  alarms.push(snoozeAlarm);
  saveAlarms();
  stopAlarm();
  renderAlarms();
  renderNextRing();
}

function toggleAlarm(id) {
  const alarm = alarms.find(a => a.id === id);
  if (alarm) {
    alarm.active = !alarm.active;
    saveAlarms();
    renderAlarms();
    renderNextRing();
  }
}

function deleteAlarm(id) {
  const card = document.querySelector(`.alarm-card[data-id="${id}"]`);
  if (card) {
    card.classList.add('removing');
    setTimeout(() => {
      alarms = alarms.filter(a => a.id !== id);
      saveAlarms();
      renderAlarms();
      renderNextRing();
    }, 300);
  } else {
    alarms = alarms.filter(a => a.id !== id);
    saveAlarms();
    renderAlarms();
    renderNextRing();
  }
}

function renderAlarms() {
  const list = $('alarms-list');
  const empty = $('empty-state');
  const statsEl = $('stats-panel');

  if (!alarms.length) {
    list.innerHTML = '';
    empty.style.display = 'block';
    if (statsEl) statsEl.style.display = 'none';
    return;
  }

  empty.style.display = 'none';
  if (statsEl) statsEl.style.display = 'block';

  const sorted = [...alarms].sort((a, b) => timeToMinutes(a.hour, a.minute) - timeToMinutes(b.hour, b.minute));
  const next = getNextAlarm();

  list.innerHTML = sorted.map(alarm => {
    const time = formatTime(alarm.hour, alarm.minute);
    const days = alarm.days.join(', ');
    const isNext = next && next.id === alarm.id;

    return `
      <div class="alarm-card${isNext ? ' next-ring' : ''}" data-id="${alarm.id}">
        <div class="alarm-info">
          <h3>${time}</h3>
          <div class="alarm-meta">${escapeHtml(alarm.label)} • ${days}</div>
          ${isNext ? '<span class="next-badge">Next</span>' : ''}
        </div>
        <div class="alarm-actions">
          <button class="delete-btn" data-action="delete" data-id="${alarm.id}" aria-label="Delete">✕</button>
          <label class="switch">
            <input type="checkbox" ${alarm.active ? 'checked' : ''} data-action="toggle" data-id="${alarm.id}">
            <span class="slider"></span>
          </label>
        </div>
      </div>
    `;
  }).join('');

  renderStats();
}

function renderNextRing() {
  const next = getNextAlarm();
  const cards = document.querySelectorAll('.alarm-card');
  cards.forEach(c => c.classList.remove('next-ring'));

  if (next) {
    const el = document.querySelector(`.alarm-card[data-id="${next.id}"]`);
    if (el) el.classList.add('next-ring');
  }
}

function renderStats() {
  const statsEl = $('stats-panel');
  if (!statsEl) return;
  const stats = computeStats();
  statsEl.innerHTML = `
    <div class="stats-header">Alarm Stats</div>
    <div class="stats-grid">
      <div class="stat-item">
        <span class="stat-value">${stats.total}</span>
        <span class="stat-label">Total</span>
      </div>
      <div class="stat-item">
        <span class="stat-value">${stats.active}</span>
        <span class="stat-label">Active</span>
      </div>
      <div class="stat-item">
        <span class="stat-value">${stats.busiestPeriod}</span>
        <span class="stat-label">Peak Time</span>
      </div>
      <div class="stat-item">
        <span class="stat-value">${stats.mostCommonDay}</span>
        <span class="stat-label">Busiest Day</span>
      </div>
    </div>
  `;
}

function checkBedtime(h, m) {
  const banner = $('bedtime-banner');
  if (!banner) return;
  if (!settings.bedtimeEnabled) {
    banner.style.display = 'none';
    return;
  }

  const bedMin = timeToMinutes(settings.bedtimeHour, settings.bedtimeMinute);
  const nowMin = timeToMinutes(h, m);
  const diff = bedMin - nowMin;

  if (diff > 0 && diff <= 60) {
    const minUntil = Math.ceil(diff);
    banner.textContent = minUntil === 1
      ? 'Bedtime in 1 minute  🌙'
      : `Bedtime in ${minUntil} minutes  🌙`;
    banner.style.display = 'flex';

    if (minUntil === 1 && 'Notification' in window && Notification.permission === 'granted') {
      new Notification('Bedtime Reminder', {
        body: 'Time to wind down!',
      });
    }
  } else if (diff <= 0 && diff > -60) {
    banner.textContent = 'Time for bed!  🌙';
    banner.style.display = 'flex';
  } else {
    banner.style.display = 'none';
  }
}

function saveAlarm() {
  const hourInput = $('hour');
  const minInput = $('minute');

  let hour = parseInt(hourInput.value) || 12;
  let minute = parseInt(minInput.value) || 0;
  hour = clamp(hour, 1, 12);
  minute = clamp(minute, 0, 59);

  hourInput.value = String(hour).padStart(2, '0');
  minInput.value = String(minute).padStart(2, '0');

  const isPM = document.querySelector('.am-pm-toggle .active')?.dataset.value === 'PM';
  let h24 = hour;
  if (isPM && hour !== 12) h24 += 12;
  if (!isPM && hour === 12) h24 = 0;

  const dayBtns = document.querySelectorAll('.day-selector button.active');
  const days = Array.from(dayBtns).map(b => b.dataset.day);
  const label = $('alarm-label');
  const customLabel = label.value.trim();

  const alarm = {
    id: Date.now(),
    hour: h24,
    minute: minute,
    label: customLabel || autoLabel(h24),
    sound: $('alarm-sound').value,
    snooze: $('snooze-toggle').checked,
    days: days.length ? days : ['Once'],
    active: true,
  };

  alarms.push(alarm);
  settings.totalCreated = (settings.totalCreated || 0) + 1;
  saveAlarms();
  saveSettings();
  window.location.href = '../index.html';
}

function setAmPm(btn, period) {
  document.querySelectorAll('.am-pm-toggle button').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  btn.dataset.value = period;
}

function toggleDay(btn) {
  btn.classList.toggle('active');
}

function updateSetting(key, value) {
  settings[key] = value;
  saveSettings();
  if (key === 'theme') applyTheme();
}

function applyTheme() {
  const html = document.documentElement;
  if (settings.theme === 'light') {
    html.setAttribute('data-theme', 'light');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#f5f5f7');
  } else {
    html.removeAttribute('data-theme');
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#0a0a0f');
  }
}

function loadSettingsPage() {
  $('format-24').checked = settings.format24;
  $('volume').value = settings.volume;
  $('default-snooze').value = settings.defaultSnooze;
  $('theme').value = settings.theme;
  $('bedtime-enabled').checked = settings.bedtimeEnabled;
  $('bedtime-hour').value = String(settings.bedtimeHour).padStart(2, '0');
  $('bedtime-minute').value = String(settings.bedtimeMinute).padStart(2, '0');
  toggleBedtimeFields();
}

function toggleBedtimeFields() {
  const enabled = $('bedtime-enabled').checked;
  const fields = document.querySelectorAll('.bedtime-field');
  fields.forEach(el => {
    el.style.display = enabled ? 'flex' : 'none';
  });
}

function handleClick(e) {
  const target = e.target;
  const action = target.dataset.action;

  if (action === 'delete') {
    e.preventDefault();
    const id = parseInt(target.dataset.id);
    if (id) deleteAlarm(id);
    return;
  }

  if (target.matches('.btn-snooze')) {
    snoozeAlarm();
    return;
  }

  if (target.matches('.btn-stop')) {
    stopAlarm();
    return;
  }

  if (target.matches('.sound-preview-btn')) {
    const soundId = $('alarm-sound').value;
    previewSound(soundId);
    return;
  }

  if (target.matches('#save-alarm-btn')) {
    saveAlarm();
    return;
  }

  if (target.closest('.am-pm-toggle') && target.matches('button')) {
    setAmPm(target, target.textContent);
    return;
  }

  if (target.closest('.day-selector') && target.matches('button')) {
    toggleDay(target);
    return;
  }

}

function handleChange(e) {
  const target = e.target;

  if (target.dataset.action === 'toggle') {
    const id = parseInt(target.dataset.id);
    if (id) toggleAlarm(id);
    return;
  }

  if (target.id === 'bedtime-enabled') {
    toggleBedtimeFields();
    updateSetting('bedtimeEnabled', target.checked);
    return;
  }

  if (target.id === 'format-24') {
    updateSetting('format24', target.checked);
    return;
  }

  if (target.id === 'volume') {
    updateSetting('volume', parseInt(target.value));
    return;
  }

  if (target.id === 'default-snooze') {
    updateSetting('defaultSnooze', parseInt(target.value));
    return;
  }

  if (target.id === 'theme') {
    updateSetting('theme', target.value);
    return;
  }

  if (target.id === 'bedtime-hour') {
    const v = clamp(parseInt(target.value) || 0, 0, 23);
    target.value = String(v).padStart(2, '0');
    updateSetting('bedtimeHour', v);
    return;
  }

  if (target.id === 'bedtime-minute') {
    const v = clamp(parseInt(target.value) || 0, 0, 59);
    target.value = String(v).padStart(2, '0');
    updateSetting('bedtimeMinute', v);
    return;
  }
}

function initSwipe() {
  const list = $('alarms-list');
  if (!list) return;

  list.addEventListener('touchstart', e => {
    const card = e.target.closest('.alarm-card');
    if (!card) return;
    const touch = e.touches[0];
    swipeState = {
      card,
      startX: touch.clientX,
      currentX: touch.clientX,
      swiping: false,
    };
  }, { passive: true });

  list.addEventListener('touchmove', e => {
    if (!swipeState) return;
    const touch = e.touches[0];
    swipeState.currentX = touch.clientX;
    const dx = swipeState.currentX - swipeState.startX;

    if (Math.abs(dx) > 10) {
      swipeState.swiping = true;
    }

    if (swipeState.swiping) {
      e.preventDefault();
      swipeState.card.style.transform = `translateX(${Math.max(0, dx)}px)`;
      swipeState.card.style.opacity = 1 - Math.min(1, Math.abs(dx) / 200);
      swipeState.card.style.transition = 'none';
    }
  }, { passive: false });

  list.addEventListener('touchend', e => {
    if (!swipeState) return;
    const dx = swipeState.currentX - swipeState.startX;

    swipeState.card.style.transition = 'transform 0.3s ease, opacity 0.3s ease';

    if (dx > 100) {
      const id = parseInt(swipeState.card.dataset.id);
      swipeState.card.style.transform = 'translateX(120%)';
      swipeState.card.style.opacity = '0';
      setTimeout(() => {
        if (id) deleteAlarm(id);
      }, 300);
    } else {
      swipeState.card.style.transform = 'translateX(0)';
      swipeState.card.style.opacity = '1';
    }

    swipeState = null;
  }, { passive: true });
}

function setupAddPage() {
  const hourInput = $('hour');
  const minInput = $('minute');

  [hourInput, minInput].forEach(input => {
    if (!input) return;
    input.addEventListener('blur', () => {
      let val = parseInt(input.value) || 0;
      if (input.id === 'hour') val = clamp(val, 1, 12);
      if (input.id === 'minute') val = clamp(val, 0, 59);
      input.value = String(val).padStart(2, '0');
    });
  });
}

function registerSW() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('../sw.js').catch(() => {});
  }
}

// ===== World Clock =====
const DEFAULT_CITIES = [
  { name: 'London', tz: 'Europe/London' },
  { name: 'New York', tz: 'America/New_York' },
  { name: 'Tokyo', tz: 'Asia/Tokyo' },
  { name: 'Dubai', tz: 'Asia/Dubai' },
  { name: 'Sydney', tz: 'Australia/Sydney' },
  { name: 'Los Angeles', tz: 'America/Los_Angeles' },
  { name: 'Paris', tz: 'Europe/Paris' },
  { name: 'Singapore', tz: 'Asia/Singapore' },
  { name: 'Mumbai', tz: 'Asia/Kolkata' },
  { name: 'Berlin', tz: 'Europe/Berlin' },
  { name: 'Moscow', tz: 'Europe/Moscow' },
  { name: 'São Paulo', tz: 'America/Sao_Paulo' },
  { name: 'Cairo', tz: 'Africa/Cairo' },
  { name: 'Seoul', tz: 'Asia/Seoul' },
  { name: 'Denver', tz: 'America/Denver' },
  { name: 'Chicago', tz: 'America/Chicago' },
];

const ALL_TIMEZONES = [
  { name: 'London', tz: 'Europe/London' },
  { name: 'New York', tz: 'America/New_York' },
  { name: 'Tokyo', tz: 'Asia/Tokyo' },
  { name: 'Dubai', tz: 'Asia/Dubai' },
  { name: 'Sydney', tz: 'Australia/Sydney' },
  { name: 'Los Angeles', tz: 'America/Los_Angeles' },
  { name: 'Paris', tz: 'Europe/Paris' },
  { name: 'Singapore', tz: 'Asia/Singapore' },
  { name: 'Mumbai', tz: 'Asia/Kolkata' },
  { name: 'Berlin', tz: 'Europe/Berlin' },
  { name: 'Moscow', tz: 'Europe/Moscow' },
  { name: 'São Paulo', tz: 'America/Sao_Paulo' },
  { name: 'Cairo', tz: 'Africa/Cairo' },
  { name: 'Seoul', tz: 'Asia/Seoul' },
  { name: 'Denver', tz: 'America/Denver' },
  { name: 'Chicago', tz: 'America/Chicago' },
  { name: 'Hong Kong', tz: 'Asia/Hong_Kong' },
  { name: 'Istanbul', tz: 'Europe/Istanbul' },
  { name: 'Toronto', tz: 'America/Toronto' },
  { name: 'Mexico City', tz: 'America/Mexico_City' },
  { name: 'Jakarta', tz: 'Asia/Jakarta' },
  { name: 'Bangkok', tz: 'Asia/Bangkok' },
  { name: 'Lagos', tz: 'Africa/Lagos' },
  { name: 'Karachi', tz: 'Asia/Karachi' },
  { name: 'Kolkata', tz: 'Asia/Kolkata' },
  { name: 'Shanghai', tz: 'Asia/Shanghai' },
  { name: 'Auckland', tz: 'Pacific/Auckland' },
  { name: 'Honolulu', tz: 'Pacific/Honolulu' },
  { name: 'Anchorage', tz: 'America/Anchorage' },
  { name: 'Vancouver', tz: 'America/Vancouver' },
];

let worldCities = JSON.parse(localStorage.getItem('worldCities')) || null;

function getWorldTime(tz) {
  const now = new Date();
  const f = new Intl.DateTimeFormat('en', {
    timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  });
  const df = new Intl.DateTimeFormat('en', {
    timeZone: tz, weekday: 'short', month: 'short', day: 'numeric',
  });
  return { time: f.format(now), date: df.format(now) };
}

function getGMTOffset(tz) {
  const now = new Date();
  const utcStr = now.toLocaleString('en', { timeZone: 'UTC' });
  const tzStr = now.toLocaleString('en', { timeZone: tz });
  const diff = (new Date(tzStr) - new Date(utcStr)) / 60000;
  const hours = Math.floor(Math.abs(diff) / 60);
  const mins = Math.abs(diff) % 60;
  return `UTC${diff >= 0 ? '+' : '-'}${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function renderWorldClocks() {
  const list = $('world-clock-list');
  const empty = $('world-empty');
  if (!list) return;

  if (!worldCities || !worldCities.length) {
    worldCities = DEFAULT_CITIES.map(c => ({ ...c }));
    localStorage.setItem('worldCities', JSON.stringify(worldCities));
  }

  if (!worldCities.length) {
    list.innerHTML = '';
    empty.style.display = 'block';
    return;
  }

  empty.style.display = 'none';

  list.innerHTML = worldCities.map((city, i) => {
    const wt = getWorldTime(city.tz);
    const offset = getGMTOffset(city.tz);
    return `
      <div class="world-city-card" data-index="${i}">
        <div class="world-city-info">
          <h3>${escapeHtml(city.name)}</h3>
          <div class="city-date">${wt.date}</div>
        </div>
        <div class="world-city-time">
          ${wt.time}
          <span class="city-offset">${offset}</span>
        </div>
        <button class="remove-city-btn" data-action="remove-city" data-index="${i}">✕</button>
      </div>
    `;
  }).join('');
}

function updateWorldClocks() {
  const cards = document.querySelectorAll('.world-city-card');
  cards.forEach((card, i) => {
    const city = worldCities[i];
    if (!city) return;
    const wt = getWorldTime(city.tz);
    const offset = getGMTOffset(city.tz);
    const timeEl = card.querySelector('.world-city-time');
    const dateEl = card.querySelector('.city-date');
    if (timeEl) {
      timeEl.childNodes[0].textContent = wt.time;
      const span = timeEl.querySelector('.city-offset');
      if (span) span.textContent = offset;
    }
    if (dateEl) dateEl.textContent = wt.date;
  });
}

function addWorldCity(tz, name) {
  if (!worldCities) {
    worldCities = DEFAULT_CITIES.map(c => ({ ...c }));
  }
  if (worldCities.some(c => c.tz === tz)) return;
  worldCities.push({ name, tz });
  localStorage.setItem('worldCities', JSON.stringify(worldCities));
  renderWorldClocks();
}

function removeWorldCity(index) {
  worldCities.splice(index, 1);
  localStorage.setItem('worldCities', JSON.stringify(worldCities));
  renderWorldClocks();
}

function searchTimezones(query) {
  const results = $('city-results');
  if (!results) return;
  if (!query.trim()) {
    results.innerHTML = '';
    return;
  }
  const q = query.toLowerCase();
  const matches = ALL_TIMEZONES.filter(c =>
    c.name.toLowerCase().includes(q) || c.tz.toLowerCase().includes(q)
  ).slice(0, 20);

  if (!matches.length) {
    results.innerHTML = '<div class="city-result-item" style="color:var(--text-secondary);font-size:13px;">No results</div>';
    return;
  }

  results.innerHTML = matches.map(c => `
    <div class="city-result-item" data-action="add-city" data-tz="${c.tz}" data-name="${c.name}">
      <span>${c.name}</span>
      <span class="city-tz">${c.tz}</span>
    </div>
  `).join('');
}

// ===== Stopwatch =====
let swState = {
  running: false,
  startTime: 0,
  elapsed: 0,
  laps: [],
  rafId: null,
};

function formatSwTime(ms) {
  const totalCs = Math.floor(ms / 10);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function swDisplay() {
  const el = $('sw-time');
  if (el) el.textContent = formatSwTime(swState.elapsed);
}

function swTick() {
  if (!swState.running) return;
  const now = performance.now();
  swState.elapsed = swState.savedElapsed + (now - swState.startTime);
  swDisplay();
  swState.rafId = requestAnimationFrame(swTick);
}

function swStart() {
  if (swState.running) return;
  swState.running = true;
  swState.startTime = performance.now();
  swState.savedElapsed = swState.elapsed;
  swTick();

  const btn = $('sw-start');
  if (btn) {
    btn.textContent = 'Stop';
    btn.classList.add('running');
  }
  const lap = $('sw-lap');
  if (lap) lap.disabled = false;
}

function swStop() {
  if (!swState.running) return;
  swState.running = false;
  if (swState.rafId) {
    cancelAnimationFrame(swState.rafId);
    swState.rafId = null;
  }

  const btn = $('sw-start');
  if (btn) {
    btn.textContent = 'Start';
    btn.classList.remove('running');
  }
}

function swReset() {
  swStop();
  swState.elapsed = 0;
  swState.savedElapsed = 0;
  swState.laps = [];
  swDisplay();
  renderLaps();

  const lap = $('sw-lap');
  if (lap) lap.disabled = true;
}

function swLap() {
  if (!swState.running) return;
  swState.laps.push(swState.elapsed);
  renderLaps();
}

function renderLaps() {
  const list = $('sw-lap-list');
  if (!list) return;

  if (!swState.laps.length) {
    list.innerHTML = '';
    return;
  }

  const best = Math.min(...swState.laps);
  const worst = Math.max(...swState.laps);
  let prev = 0;

  list.innerHTML = swState.laps.map((lap, i) => {
    const lapTime = lap - prev;
    prev = lap;
    const isBest = lapTime === best;
    const isWorst = lapTime === worst && swState.laps.length > 1;
    const cls = isBest ? 'lap-best' : isWorst ? 'lap-worst' : '';
    return `
      <div class="lap-item">
        <span class="lap-number">Lap ${i + 1}</span>
        <span class="lap-time ${cls}">${formatSwTime(lapTime)}</span>
      </div>
    `;
  }).join('');
}

function handleNightModeClick(e) {
  const target = e.target;
  const action = target.dataset.action;

  if (action === 'add-city') {
    const tz = target.dataset.tz;
    const name = target.dataset.name;
    addWorldCity(tz, name);
    const panel = $('add-city-panel');
    if (panel) panel.style.display = 'none';
    const search = $('city-search');
    if (search) search.value = '';
    return;
  }

  if (action === 'remove-city') {
    const index = parseInt(target.dataset.index);
    if (!isNaN(index)) removeWorldCity(index);
    return;
  }

  if (target.id === 'add-city-btn') {
    const panel = $('add-city-panel');
    if (panel) panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    const search = $('city-search');
    if (search) { search.value = ''; search.focus(); }
    const results = $('city-results');
    if (results) results.innerHTML = '';
    return;
  }
}

function handleSwClick(e) {
  const target = e.target;

  if (target.id === 'sw-start') {
    if (swState.running) swStop();
    else swStart();
    return;
  }

  if (target.id === 'sw-reset') {
    swReset();
    return;
  }

  if (target.id === 'sw-lap') {
    swLap();
    return;
  }

}

document.addEventListener('click', handleClick);
document.addEventListener('click', handleSwClick);
document.addEventListener('click', handleNightModeClick);
document.addEventListener('change', handleChange);

document.addEventListener('DOMContentLoaded', () => {
  applyTheme();
  registerSW();

  if ($('alarms-list')) {
    renderAlarms();
    renderNextRing();
    startClock();
    initSwipe();
  }

  if ($('hour')) {
    setupAddPage();
  }

  if ($('format-24')) {
    loadSettingsPage();
  }

  if ($('world-clock-list')) {
    renderWorldClocks();
    setInterval(updateWorldClocks, 1000);
  }

  if ($('sw-time')) {
    swDisplay();
  }

  if ($('city-search')) {
    $('city-search').addEventListener('input', e => {
      searchTimezones(e.target.value);
    });
  }

  if ('Notification' in window && Notification.permission === 'default') {
    Notification.requestPermission();
  }

  if ($('stat-total')) {
    const stats = computeStats();
    $('stat-total').textContent = stats.total;
    $('stat-created').textContent = settings.totalCreated || 0;
    $('stat-active').textContent = stats.active;
  }

  if ($('reset-data')) {
    $('reset-data').addEventListener('click', () => {
      if (confirm('Reset all alarms and settings?')) {
        localStorage.clear();
        window.location.href = '../index.html';
      }
    });
  }
});
