/* Activity tracker.
   Static page: relative URLs, no build, works from file:// and from GitHub Pages
   under /activity-tracker/. Logs stay in localStorage on this device.
   The appearance key matches the tiny script in index.html. */
(function () {
  'use strict';

  var STORAGE_KEY = 'activity-tracker.v1';
  var APPEARANCE_KEY = 'activity-tracker.appearance';
  var WINDOW = { day: 7, week: 12, month: 12, year: 5 };
  var PERIOD_NAME = { day: '7 days', week: '12 weeks', month: '12 months', year: '5 years' };
  var COLORS = [
    ['#FF3B30', 'Red'],
    ['#FF9500', 'Orange'],
    ['#FFCC00', 'Yellow'],
    ['#34C759', 'Green'],
    ['#00C7BE', 'Mint'],
    ['#30B0C7', 'Teal'],
    ['#32ADE6', 'Cyan'],
    ['#007AFF', 'Blue'],
    ['#5856D6', 'Indigo'],
    ['#AF52DE', 'Purple'],
    ['#FF2D55', 'Pink'],
    ['#A2845E', 'Brown']
  ];
  var EMOJIS = ['💧','🏃','📖','🧘','💪','🚶','🚴','🏊','🍎','😴','✍️','🎯','💊','☕','🧠','🎸','🧹','🐶','🌿','💰','🙏','🔥','📚','🥤','🥗','🎧','💻','🪴','🏀','⚽','🎮','📝','☀️','🌙','❤️','🏋️','🎨','🚭','🦷','🛏️','✨','📌','🧪','🧗','🧵','🎻'];

  var state = { activities: [], entries: [] };
  var ui = { range: 'day', anchor: null, selectedStart: null, detailId: null, showAll: false, pulseId: null };
  var session = null;
  var pendingBackup = null;
  var lastFocus = null;
  var locked = false;
  var lockedY = 0;
  var undoFn = null;
  var toastTimer = 0;
  var weekStartCache = null;

  function assert(cond, msg) {
    if (!cond) throw new Error(msg || 'Assertion failed');
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function uid() {
    try {
      if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    } catch (e) {}
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function safeColor(hex) {
    return /^#[0-9a-fA-F]{6}$/.test(String(hex || '')) ? String(hex) : '#007AFF';
  }

  function inkFor(hex) {
    var h = safeColor(hex).slice(1);
    var r = parseInt(h.slice(0, 2), 16) / 255;
    var g = parseInt(h.slice(2, 4), 16) / 255;
    var b = parseInt(h.slice(4, 6), 16) / 255;
    function lin(c) { return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
    var L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    return L > 0.62 ? '#1c1c1e' : '#ffffff';
  }

  function normalizeEmoji(input) {
    var s = String(input || '').trim();
    if (!s) return '✨';
    return Array.from(s).slice(0, 4).join('') || '✨';
  }

  function safeId(id) {
    var s = String(id || '').trim();
    return /^[A-Za-z0-9_-]{1,80}$/.test(s) ? s : '';
  }

  function validISO(value) {
    var d = new Date(value);
    if (!Number.isFinite(d.getTime())) return '';
    var year = d.getFullYear();
    if (year < 1990 || year > 2100) return '';
    return d.toISOString();
  }

  function round4(n) {
    return Math.round(n * 10000) / 10000;
  }

  function parseAmount(raw) {
    var s = String(raw == null ? '' : raw).trim().replace(',', '.');
    if (!s || s === '.' || s === '-') return null;
    var n = Number(s);
    if (!Number.isFinite(n)) return null;
    return round4(n);
  }

  function formatNum(n) {
    if (!Number.isFinite(n)) return '—';
    var rounded = Math.round(n * 100) / 100;
    var hasFrac = Math.abs(rounded - Math.round(rounded)) > 1e-9;
    return new Intl.NumberFormat(undefined, {
      maximumFractionDigits: hasFrac ? 2 : 0,
      minimumFractionDigits: 0
    }).format(rounded);
  }

  function csvEscape(value) {
    var s = String(value == null ? '' : value);
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function startOfDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function addDays(date, n) {
    var x = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    x.setDate(x.getDate() + n);
    return x;
  }

  function startOfMonth(date) {
    return new Date(date.getFullYear(), date.getMonth(), 1);
  }

  function dateKey(date) {
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }

  function parseDateKey(key) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || '');
    if (!m) return startOfDay(new Date());
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (!Number.isFinite(d.getTime())) return startOfDay(new Date());
    return d;
  }

  function timeKey(date) {
    return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
  }

  function defaultWeekStart() {
    if (weekStartCache != null) return weekStartCache;
    weekStartCache = 1;
    try {
      var lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
      var locale = new Intl.Locale(lang);
      if (locale.weekInfo && locale.weekInfo.firstDay) {
        weekStartCache = locale.weekInfo.firstDay === 7 ? 0 : locale.weekInfo.firstDay;
        return weekStartCache;
      }
      var region = String(locale.region || (lang.split('-')[1] || '')).toUpperCase();
      var sunday = { US: 1, CA: 1, JP: 1, IL: 1, AU: 1, NZ: 1, PH: 1, TW: 1, HK: 1, MO: 1, KR: 1, SA: 1, BR: 1, MX: 1 };
      if (sunday[region]) weekStartCache = 0;
    } catch (e) {}
    return weekStartCache;
  }

  function startOfWeek(date, weekStartsOn) {
    var x = startOfDay(date);
    var diff = (x.getDay() - weekStartsOn + 7) % 7;
    return addDays(x, -diff);
  }

  function sumEntries(entries, start, end) {
    var s = start.getTime();
    var e = end.getTime();
    var total = 0;
    for (var i = 0; i < entries.length; i++) {
      var at = new Date(entries[i].at).getTime();
      if (at >= s && at < e) total += entries[i].amount;
    }
    return round4(total);
  }

  function buildBuckets(range, anchor, entries, weekStartsOn) {
    anchor = startOfDay(anchor);
    var buckets = [];
    var i;
    if (range === 'day') {
      var start = addDays(anchor, -(WINDOW.day - 1));
      for (i = 0; i < WINDOW.day; i++) {
        var day = addDays(start, i);
        buckets.push({ start: day, end: addDays(day, 1) });
      }
    } else if (range === 'week') {
      var last = startOfWeek(anchor, weekStartsOn);
      var first = addDays(last, -7 * (WINDOW.week - 1));
      for (i = 0; i < WINDOW.week; i++) {
        var ws = addDays(first, i * 7);
        buckets.push({ start: ws, end: addDays(ws, 7) });
      }
    } else if (range === 'month') {
      var lastMonth = startOfMonth(anchor);
      for (i = WINDOW.month - 1; i >= 0; i--) {
        var ms = new Date(lastMonth.getFullYear(), lastMonth.getMonth() - i, 1);
        buckets.push({ start: ms, end: new Date(ms.getFullYear(), ms.getMonth() + 1, 1) });
      }
    } else {
      var endYear = anchor.getFullYear();
      for (i = WINDOW.year - 1; i >= 0; i--) {
        var y = endYear - i;
        buckets.push({ start: new Date(y, 0, 1), end: new Date(y + 1, 0, 1) });
      }
    }
    for (i = 0; i < buckets.length; i++) buckets[i].total = sumEntries(entries, buckets[i].start, buckets[i].end);
    return buckets;
  }

  function elapsedDays(buckets, now) {
    var tomorrow = addDays(startOfDay(now), 1).getTime();
    var n = 0;
    for (var i = 0; i < buckets.length; i++) {
      var d = buckets[i].start;
      while (d < buckets[i].end) {
        if (d.getTime() < tomorrow) n++;
        d = addDays(d, 1);
      }
    }
    return n;
  }

  function sumOnDay(entries, day) {
    var s = startOfDay(day);
    return sumEntries(entries, s, addDays(s, 1));
  }

  function computeStreak(entries, now) {
    var days = {};
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].amount > 0) days[dateKey(new Date(entries[i].at))] = 1;
    }
    var cursor = startOfDay(now);
    if (!days[dateKey(cursor)]) cursor = addDays(cursor, -1);
    var n = 0;
    while (days[dateKey(cursor)]) {
      n++;
      cursor = addDays(cursor, -1);
      if (n > 20000) break;
    }
    return n;
  }

  function formatDelta(current, previous) {
    if (!previous && !current) return { text: '0%', dir: 'flat', label: 'No change from the previous period' };
    if (!previous) return { text: 'New', dir: 'up', label: 'No data in the previous period' };
    var pct = Math.round(((current - previous) / previous) * 100);
    if (!pct) return { text: '0%', dir: 'flat', label: 'Same as the previous period' };
    if (pct > 0) return { text: '+' + pct + '%', dir: 'up', label: pct + ' percent higher than the previous period' };
    return { text: pct + '%', dir: 'down', label: Math.abs(pct) + ' percent lower than the previous period' };
  }

  function canGoNext(range, anchor, now, weekStartsOn) {
    var today = startOfDay(now);
    anchor = startOfDay(anchor);
    if (range === 'day') return anchor < today;
    if (range === 'week') return startOfWeek(anchor, weekStartsOn) < startOfWeek(today, weekStartsOn);
    if (range === 'month') return startOfMonth(anchor) < startOfMonth(today);
    return anchor.getFullYear() < today.getFullYear();
  }

  function shiftAnchor(range, anchor, dir, now, weekStartsOn) {
    var today = startOfDay(now);
    var next;
    if (range === 'day') next = addDays(anchor, dir);
    else if (range === 'week') next = addDays(anchor, 7 * dir);
    else if (range === 'month') next = new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1);
    else next = new Date(anchor.getFullYear() + dir, 0, 1);
    next = startOfDay(next);
    if (next.getFullYear() < 1990) return startOfDay(anchor);
    if (next > today) return today;
    return next;
  }

  function windowIncludesToday(buckets, now) {
    var t = startOfDay(now).getTime();
    for (var i = 0; i < buckets.length; i++) {
      if (buckets[i].start.getTime() <= t && t < buckets[i].end.getTime()) return true;
    }
    return false;
  }

  function pickBucket(buckets, selectedStart, now) {
    var i;
    if (selectedStart != null) {
      for (i = 0; i < buckets.length; i++) {
        if (buckets[i].start.getTime() === selectedStart) return buckets[i];
      }
    }
    var t = startOfDay(now).getTime();
    for (i = 0; i < buckets.length; i++) {
      if (buckets[i].start.getTime() <= t && t < buckets[i].end.getTime()) return buckets[i];
    }
    return buckets[buckets.length - 1];
  }

  function sanitize(data) {
    var activitiesIn = data && Array.isArray(data.activities) ? data.activities : [];
    var entriesIn = data && Array.isArray(data.entries) ? data.entries : [];
    var activities = [];
    var ids = {};
    var i;
    for (i = 0; i < activitiesIn.length; i++) {
      var a = activitiesIn[i];
      if (!a || typeof a !== 'object') continue;
      var name = String(a.name || '').trim().slice(0, 40);
      if (!name) continue;
      var id = safeId(a.id);
      if (!id || ids[id]) id = uid();
      ids[id] = 1;
      activities.push({
        id: id,
        name: name,
        unit: String(a.unit || '').trim().slice(0, 24),
        emoji: normalizeEmoji(a.emoji),
        color: safeColor(a.color),
        archived: Boolean(a.archived),
        createdAt: validISO(a.createdAt) || new Date().toISOString()
      });
    }
    var known = {};
    for (i = 0; i < activities.length; i++) known[activities[i].id] = 1;
    var entries = [];
    var eids = {};
    for (i = 0; i < entriesIn.length; i++) {
      var e = entriesIn[i];
      if (!e || typeof e !== 'object') continue;
      var activityId = safeId(e.activityId);
      if (!known[activityId]) continue;
      var amount = Number(e.amount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > 1e9) continue;
      var at = validISO(e.at);
      if (!at) continue;
      var eid = safeId(e.id);
      if (!eid || eids[eid]) eid = uid();
      eids[eid] = 1;
      entries.push({
        id: eid,
        activityId: activityId,
        amount: round4(amount),
        at: at,
        note: String(e.note || '').slice(0, 280)
      });
    }
    return { activities: activities, entries: entries };
  }

  function runSelfTests() {
    assert(esc(`<&"'`) === '&lt;&amp;&quot;&#39;', 'esc');
    assert(dateKey(startOfWeek(new Date(2026, 11, 2), 1)) === '2026-11-30', 'monday week');
    assert(dateKey(startOfWeek(new Date(2026, 11, 2), 0)) === '2026-11-29', 'sunday week');
    var now = new Date(2026, 11, 2, 15, 0, 0);
    var entries = [
      { amount: 2, at: new Date(2026, 11, 2, 9, 0).toISOString() },
      { amount: 1, at: new Date(2026, 11, 2, 23, 30).toISOString() },
      { amount: 5, at: new Date(2026, 10, 25, 9, 0).toISOString() }
    ];
    var days = buildBuckets('day', new Date(2026, 11, 2), entries, 1);
    assert(days.length === 7, '7 days');
    assert(days[6].total === 3, 'dec 2 total ' + days[6].total);
    assert(days[5].total === 0, 'dec 1 empty');
    var priorAnchor = addDays(days[0].start, -1);
    var prior = buildBuckets('day', priorAnchor, entries, 1);
    assert(prior[prior.length - 1].total === 5, 'prior window got nov 25');
    assert(canGoNext('day', new Date(2026, 11, 2), now, 1) === false, 'cannot leave today');
    assert(canGoNext('day', new Date(2026, 11, 1), now, 1) === true, 'can return to today');
    assert(dateKey(shiftAnchor('day', new Date(2026, 11, 2), 1, now, 1)) === '2026-12-02', 'clamp forward');
    assert(dateKey(shiftAnchor('day', new Date(2026, 11, 2), -1, now, 1)) === '2026-12-01', 'step back a day');
    var weeks = buildBuckets('week', new Date(2026, 11, 2), [
      { amount: 3, at: new Date(2026, 10, 30, 8).toISOString() },
      { amount: 4, at: new Date(2026, 10, 29, 8).toISOString() }
    ], 1);
    assert(weeks.length === 12, '12 weeks');
    assert(dateKey(weeks[11].start) === '2026-11-30', 'last week starts monday ' + dateKey(weeks[11].start));
    assert(weeks[11].total === 3 && weeks[10].total === 4, 'week totals');
    var months = buildBuckets('month', new Date(2026, 11, 2), [
      { amount: 1, at: new Date(2026, 11, 2, 8).toISOString() },
      { amount: 4, at: new Date(2026, 0, 15, 8).toISOString() }
    ], 1);
    assert(months.length === 12 && months[0].total === 4 && months[11].total === 1, 'months');
    var years = buildBuckets('year', new Date(2026, 11, 2), [
      { amount: 3, at: new Date(2024, 5, 1, 8).toISOString() },
      { amount: 1, at: new Date(2026, 1, 1, 8).toISOString() }
    ], 1);
    assert(years.length === 5 && years[0].start.getFullYear() === 2022 && years[2].total === 3 && years[4].total === 1, 'years');
    var lastWeek = weeks[weeks.length - 1];
    assert(elapsedDays([lastWeek], now) === 3, 'elapsed days in current week ' + elapsedDays([lastWeek], now));
    assert(computeStreak([
      { amount: 1, at: new Date(2026, 11, 2, 9).toISOString() },
      { amount: 1, at: new Date(2026, 11, 1, 9).toISOString() }
    ], now) === 2, 'streak 2');
    assert(computeStreak([{ amount: 1, at: new Date(2026, 11, 1, 9).toISOString() }], now) === 1, 'streak through yesterday');
    assert(computeStreak([{ amount: 1, at: new Date(2026, 10, 30, 9).toISOString() }], now) === 0, 'streak broken');
    assert(formatDelta(10, 8).text === '+25%', 'delta up');
    assert(formatDelta(8, 10).text === '-20%', 'delta down');
    assert(formatDelta(5, 0).text === 'New', 'delta new');
    assert(inkFor('#FFCC00') === '#1c1c1e', 'yellow ink');
    assert(inkFor('#007AFF') === '#ffffff', 'blue ink');
    var cleaned = sanitize({
      activities: [
        { id: 'act_1', name: '  Water ', unit: 'glasses', emoji: '💧', color: '#007AFF', createdAt: '2026-01-01T00:00:00.000Z' },
        { name: '   ' },
        { id: 'bad id', name: 'Read', color: 'red' }
      ],
      entries: [
        { id: 'e1', activityId: 'act_1', amount: 1.5, at: '2026-12-02T15:00:00.000Z', note: 'ok' },
        { id: 'e2', activityId: 'missing', amount: 1, at: '2026-12-02T15:00:00.000Z' },
        { id: 'e3', activityId: 'act_1', amount: -2, at: '2026-12-02T15:00:00.000Z' },
        { id: 'e4', activityId: 'act_1', amount: 0, at: '2026-12-02T15:00:00.000Z' }
      ]
    });
    assert(cleaned.activities.length === 2, 'kept named activities');
    assert(cleaned.activities[0].name === 'Water' && cleaned.activities[0].color === '#007AFF', 'trimmed activity');
    assert(cleaned.activities[1].color === '#007AFF', 'bad color replaced');
    assert(cleaned.entries.length === 1 && cleaned.entries[0].amount === 1.5, 'one valid entry');
    assert(csvEscape('a"b') === '"a""b"', 'csv');
    assert(normalizeEmoji('') === '✨', 'default emoji');
    assert(Array.from(normalizeEmoji('💧abc'))[0] === '💧', 'emoji grapheme');
  }

  function icon(name) {
    var paths = {
      plus: '<path d="M12 5v14M5 12h14"/>',
      back: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
      chev: '<path d="M9.5 5.5 16 12l-6.5 6.5"/>',
      gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
      pencil: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
      trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/>'
    };
    return '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + (paths[name] || '') + '</svg>';
  }

  function appearanceMode() {
    try {
      var v = localStorage.getItem(APPEARANCE_KEY);
      if (v === 'light' || v === 'dark' || v === 'system') return v;
    } catch (e) {}
    return 'system';
  }

  function applyAppearance() {
    var mode = appearanceMode();
    var dark = mode === 'dark' || (mode !== 'light' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    document.documentElement.setAttribute('data-mode', mode);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#000000' : '#f2f2f7');
    var scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.setAttribute('content', mode === 'system' ? 'light dark' : mode);
  }

  function loadState() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { activities: [], entries: [] };
      return sanitize(JSON.parse(raw));
    } catch (e) {
      return { activities: [], entries: [] };
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ activities: state.activities, entries: state.entries }));
      return true;
    } catch (e) {
      showToast('Could not save. Storage may be full — export a backup.');
      return false;
    }
  }

  function activityById(id) {
    for (var i = 0; i < state.activities.length; i++) {
      if (state.activities[i].id === id) return state.activities[i];
    }
    return null;
  }

  function entriesFor(id) {
    return state.entries.filter(function (e) { return e.activityId === id; });
  }

  function sortedActivities(archived) {
    return state.activities.filter(function (a) { return Boolean(a.archived) === archived; }).slice().sort(function (a, b) {
      var d = new Date(b.createdAt) - new Date(a.createdAt);
      if (d) return d;
      return a.name.localeCompare(b.name);
    });
  }

  function parseRoute() {
    var h = String(location.hash || '').replace(/^#/, '');
    var m = /^\/activity\/([A-Za-z0-9_-]+)$/.exec(h);
    if (m) return { name: 'detail', id: m[1] };
    return { name: 'home' };
  }

  function accentStyle(color) {
    var c = safeColor(color);
    return '--accent:' + c + ';--accent-ink:' + inkFor(c);
  }

  function withUnit(n, unit) {
    var num = '<span class="num">' + esc(formatNum(n)) + '</span>';
    return unit ? num + ' <span class="unit">' + esc(unit) + '</span>' : num;
  }

  function sparkHTML(entries, now) {
    var buckets = buildBuckets('day', startOfDay(now), entries, defaultWeekStart());
    var max = 0;
    var i;
    for (i = 0; i < buckets.length; i++) if (buckets[i].total > max) max = buckets[i].total;
    var html = '<span class="spark" aria-hidden="true">';
    for (i = 0; i < buckets.length; i++) {
      var zero = buckets[i].total <= 0;
      var h = !zero && max > 0 ? Math.max(12, (buckets[i].total / max) * 100) : 8;
      var cls = (zero ? 'is-zero' : '') + (i === buckets.length - 1 ? ' is-today' : '');
      html += '<i class="' + cls + '" style="--h:' + (zero ? 8 : h) + '%"></i>';
    }
    return html + '</span>';
  }

  function bucketTitle(range, bucket) {
    if (range === 'day') return new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' }).format(bucket.start);
    if (range === 'week') {
      var fmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
      return fmt.format(bucket.start) + ' – ' + fmt.format(addDays(bucket.end, -1));
    }
    if (range === 'month') return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(bucket.start);
    return String(bucket.start.getFullYear());
  }

  function rangeLabel(range, buckets) {
    var a = buckets[0].start;
    var b = addDays(buckets[buckets.length - 1].end, -1);
    if (range === 'year') {
      return a.getFullYear() === b.getFullYear() ? String(a.getFullYear()) : a.getFullYear() + ' – ' + b.getFullYear();
    }
    if (range === 'month') {
      var mf = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' });
      return mf.format(a) + ' – ' + mf.format(b);
    }
    var md = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
    if (a.getFullYear() === b.getFullYear()) return md.format(a) + ' – ' + md.format(b) + ', ' + b.getFullYear();
    var full = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    return full.format(a) + ' – ' + full.format(b);
  }

  function barText(range, bucket) {
    if (range === 'day') return new Intl.DateTimeFormat(undefined, { weekday: 'narrow' }).format(bucket.start);
    if (range === 'month') return new Intl.DateTimeFormat(undefined, { month: 'short' }).format(bucket.start);
    if (range === 'year') return String(bucket.start.getFullYear());
    return '';
  }

  function renderHome(now, pulseId) {
    var active = sortedActivities(false);
    var archived = sortedActivities(true);
    var logged = 0;
    var i;
    for (i = 0; i < active.length; i++) if (sumOnDay(entriesFor(active[i].id), now) > 0) logged++;
    var cards = active.map(function (a) {
      var today = sumOnDay(entriesFor(a.id), now);
      var unitLabel = a.unit ? 'Add 1 ' + a.unit + ' to ' + a.name : 'Add 1 to ' + a.name;
      return '<article class="card" style="' + accentStyle(a.color) + '">' +
        '<a class="card-main" href="#/activity/' + esc(a.id) + '">' +
          '<div class="card-top"><span class="emoji-plate" aria-hidden="true">' + esc(a.emoji) + '</span><h2 class="card-name">' + esc(a.name) + '</h2></div>' +
          '<p class="card-value">' + withUnit(today, a.unit).replace('class="num"', 'class="num' + (pulseId === a.id ? ' pop' : '') + '"') + '</p>' +
          '<p class="card-sub">Today</p>' +
          sparkHTML(entriesFor(a.id), now) +
        '</a>' +
        '<button type="button" class="card-add" data-add="' + esc(a.id) + '" aria-label="' + esc(unitLabel) + '">' + icon('plus') + '</button>' +
      '</article>';
    }).join('');
    var archivedHTML = '';
    if (archived.length) {
      archivedHTML = '<section class="archive-block"><h2 class="section-title">Archived</h2><div class="group-card">' +
        archived.map(function (a) {
          return '<a class="archive-row" href="#/activity/' + esc(a.id) + '" style="' + accentStyle(a.color) + '">' +
            '<span class="emoji-plate" aria-hidden="true">' + esc(a.emoji) + '</span>' +
            '<span class="archive-name">' + esc(a.name) + '</span>' + icon('chev') +
          '</a>';
        }).join('') +
      '</div></section>';
    }
    var body;
    if (!active.length) {
      body = '<div class="empty"><img class="empty-icon" src="apple-touch-icon.png" alt="" width="88" height="88">' +
        '<h2>' + (archived.length ? 'No active activities' : 'Track anything') + '</h2>' +
        '<p>' + (archived.length
          ? 'Archived activities stay below, with their history. Restore one or start fresh.'
          : 'Create an activity for water, reading, workouts — whatever you want to keep. Trends build by day, week, month, and year.') +
        '</p><button type="button" class="btn-fill block" data-new style="--accent:#007AFF;--accent-ink:#fff">New Activity</button></div>';
    } else {
      body = '<div class="grid">' + cards + '</div>';
    }
    var lede = active.length ? '<p class="lede">' + logged + ' of ' + active.length + ' logged today</p>' : '';
    return '<header class="topbar"><div class="topbar-inner">' +
        '<div class="topbar-left"></div>' +
        '<div class="compact-title" aria-hidden="true">Activity</div>' +
        '<div class="topbar-right">' +
          '<button type="button" class="icon-btn" data-settings aria-label="Settings and backup">' + icon('gear') + '</button>' +
          '<button type="button" class="nav-add" data-new aria-label="New activity"><span>' + icon('plus') + '</span></button>' +
        '</div></div></header>' +
      '<main class="content" id="content"><div class="wrap">' +
        '<p class="eyebrow">' + esc(new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(now)) + '</p>' +
        '<h1 class="large-title">Activity</h1>' + lede + body + archivedHTML +
        '<p class="footnote">Logs stay in this browser. <button type="button" class="linkish" data-settings>Settings &amp; backup</button></p>' +
      '</div></main>';
  }

  function renderDetail(activity, now, pulseId) {
    if (!activity) {
      return '<header class="topbar"><div class="topbar-inner"><div class="topbar-left"><a class="back" href="#/">' + icon('back') + '<span class="back-label">Summary</span></a></div><div class="compact-title">Activity</div><div class="topbar-right"></div></div></header>' +
        '<main class="content" id="content"><div class="empty"><h2>Activity not found</h2><p>It may have been deleted on this device.</p><a class="btn-fill block" href="#/" style="--accent:#007AFF;--accent-ink:#fff">Back to Summary</a></div></main>';
    }
    if (ui.detailId !== activity.id) {
      ui.detailId = activity.id;
      ui.anchor = dateKey(now);
      ui.selectedStart = null;
      ui.showAll = false;
    }
    var anchor = parseDateKey(ui.anchor || dateKey(now));
    if (startOfDay(anchor) > startOfDay(now)) anchor = startOfDay(now);
    ui.anchor = dateKey(anchor);
    var entries = entriesFor(activity.id);
    var weekStart = defaultWeekStart();
    var buckets = buildBuckets(ui.range, anchor, entries, weekStart);
    var selected = pickBucket(buckets, ui.selectedStart, now);
    var total = round4(buckets.reduce(function (s, b) { return s + b.total; }, 0));
    var days = elapsedDays(buckets, now);
    var avg = days > 0 ? total / days : null;
    var priorBuckets = buildBuckets(ui.range, addDays(buckets[0].start, -1), entries, weekStart);
    var priorTotal = round4(priorBuckets.reduce(function (s, b) { return s + b.total; }, 0));
    var delta = formatDelta(total, priorTotal);
    var streak = computeStreak(entries, now);
    var todayHas = sumOnDay(entries, now) > 0;
    var streakFoot = streak === 0 ? 'Log today to start' : (streak === 1 ? 'day' : 'days') + (todayHas ? ', including today' : ', through yesterday');
    var max = 0;
    var i;
    for (i = 0; i < buckets.length; i++) if (buckets[i].total > max) max = buckets[i].total;
    var bars = buckets.map(function (b, index) {
      var zero = b.total <= 0;
      var pct = !zero && max > 0 ? Math.max(4, (b.total / max) * 100) : 0;
      var on = b.start.getTime() === selected.start.getTime();
      var label = barText(ui.range, b);
      var aria = bucketTitle(ui.range, b) + ': ' + formatNum(b.total) + (activity.unit ? ' ' + activity.unit : '');
      return '<button type="button" class="bar-col' + (on ? ' is-selected' : '') + (zero ? ' is-zero' : '') + '" data-bucket="' + b.start.getTime() + '" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + esc(aria) + '">' +
        '<span class="bar-track"><span class="bar" style="--h:' + pct + '%;animation-delay:' + (index * 16) + 'ms"></span></span>' +
        (label ? '<span class="bar-label">' + esc(label) + '</span>' : '') +
      '</button>';
    }).join('');
    var axis = '';
    if (ui.range === 'week') {
      var fmt = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
      var mid = buckets[Math.floor((buckets.length - 1) / 2)].start;
      axis = '<div class="axis"><span>' + esc(fmt.format(buckets[0].start)) + '</span><span>' + esc(fmt.format(mid)) + '</span><span>' + esc(fmt.format(addDays(buckets[buckets.length - 1].end, -1))) + '</span></div>';
    }
    var ranges = ['day', 'week', 'month', 'year'].map(function (key) {
      var name = key.charAt(0).toUpperCase() + key.slice(1);
      return '<button type="button" role="tab" aria-selected="' + (ui.range === key ? 'true' : 'false') + '" data-range="' + key + '">' + name + '</button>';
    }).join('');
    var nextOk = canGoNext(ui.range, anchor, now, weekStart);
    var todayBtn = windowIncludesToday(buckets, now) ? '' : '<button type="button" class="today-jump" data-today>Today</button>';
    var unitPhrase = activity.unit ? ' ' + activity.unit : '';
    var avgFoot = activity.unit ? activity.unit + ' per day' : 'per day';
    var totalFoot = activity.unit || 'logged';
    var sorted = entries.slice().sort(function (a, b) { return new Date(b.at) - new Date(a.at); });
    var shown = ui.showAll ? sorted : sorted.slice(0, 80);
    var history = '<h2 class="section-title">History</h2>';
    if (!sorted.length) {
      history += '<p class="hint">No entries yet. Use Add 1, or log any past day to fill the chart.</p>';
    } else {
      var groups = [];
      for (i = 0; i < shown.length; i++) {
        var key = dateKey(new Date(shown[i].at));
        var last = groups[groups.length - 1];
        if (!last || last.key !== key) {
          last = { key: key, items: [] };
          groups.push(last);
        }
        last.items.push(shown[i]);
      }
      history += groups.map(function (g) {
        var label = friendlyDay(g.key, now);
        var rows = g.items.map(function (e) {
          var when = formatTime(e.at);
          var amountLabel = formatNum(e.amount) + unitPhrase;
          return '<div class="entry"><div class="entry-time">' + esc(when) + '</div><div class="entry-main"><div class="entry-amount">' + esc(amountLabel) + '</div>' +
            (e.note ? '<div class="entry-note">' + esc(e.note.replace(/\s+/g, ' ').trim()) + '</div>' : '') +
            '</div><div class="entry-actions">' +
            '<button type="button" class="icon-btn" data-edit-entry="' + esc(e.id) + '" aria-label="' + esc('Edit ' + when + ', ' + amountLabel) + '">' + icon('pencil') + '</button>' +
            '<button type="button" class="icon-btn danger" data-delete-entry="' + esc(e.id) + '" aria-label="' + esc('Delete ' + when + ', ' + amountLabel) + '">' + icon('trash') + '</button>' +
            '</div></div>';
        }).join('');
        return '<section class="day-card"><h3 class="day-label">' + esc(label) + '</h3><div class="group-card">' + rows + '</div></section>';
      }).join('');
      if (!ui.showAll && sorted.length > shown.length) {
        history += '<button type="button" class="show-all" data-show-all>Show all ' + sorted.length + ' entries</button>';
      }
    }
    var notice = activity.archived
      ? '<div class="notice"><span>Archived</span><button type="button" data-unarchive="' + esc(activity.id) + '">Unarchive</button></div>'
      : '';
    var addLabel = activity.unit ? 'Add 1 ' + activity.unit : 'Add 1';
    var summary = 'Showing ' + PERIOD_NAME[ui.range] + '. ' + bucketTitle(ui.range, selected) + ', ' + formatNum(selected.total) + unitPhrase + '. Total ' + formatNum(total) + '.';
    return '<header class="topbar"><div class="topbar-inner">' +
        '<div class="topbar-left"><a class="back" href="#/">' + icon('back') + '<span class="back-label">Summary</span></a></div>' +
        '<div class="compact-title" aria-hidden="true">' + esc(activity.name) + '</div>' +
        '<div class="topbar-right"><button type="button" class="text-btn" data-edit-activity="' + esc(activity.id) + '">Edit</button></div>' +
      '</div></header>' +
      '<main class="content" id="content"><div class="detail-wrap" style="' + accentStyle(activity.color) + '">' +
        '<div class="hero"><div class="emoji-plate xl" aria-hidden="true">' + esc(activity.emoji) + '</div>' +
          '<h1 class="large-title">' + esc(activity.name) + '</h1>' +
          '<p class="hero-kicker">Today</p>' +
          '<p class="hero-value">' + withUnit(sumOnDay(entries, now), activity.unit).replace('class="num"', 'class="num' + (pulseId === activity.id ? ' pop' : '') + '"') + '</p></div>' +
        notice +
        '<section class="chart-card" style="' + accentStyle(activity.color) + '">' +
          '<div class="segmented" role="tablist" aria-label="Trend range">' + ranges + '</div>' +
          '<div class="period">' +
            '<button type="button" class="icon-btn" data-shift="-1" aria-label="Earlier">' + icon('back') + '</button>' +
            '<div><p class="period-value">' + withUnit(selected.total, activity.unit) + '</p>' +
              '<p class="period-date">' + esc(bucketTitle(ui.range, selected)) + '</p>' +
              '<p class="period-range">' + esc(rangeLabel(ui.range, buckets)) + '</p>' + todayBtn + '</div>' +
            '<button type="button" class="icon-btn" data-shift="1" aria-label="Later"' + (nextOk ? '' : ' disabled') + '>' + icon('chev') + '</button>' +
          '</div>' +
          '<div class="bars" role="group" aria-label="' + esc(summary) + '">' + bars + '</div>' + axis +
          '<p class="sr-only">' + esc(summary) + '</p>' +
        '</section>' +
        '<section class="stats" aria-label="Summary">' +
          '<article class="stat"><h3>Total</h3><p class="stat-value num">' + esc(formatNum(total)) + '</p><p class="stat-foot">' + esc(totalFoot) + '</p></article>' +
          '<article class="stat"><h3>Daily avg</h3><p class="stat-value num">' + (avg == null ? '—' : esc(formatNum(avg))) + '</p><p class="stat-foot">' + esc(avgFoot) + '</p></article>' +
          '<article class="stat"><h3>Streak</h3><p class="stat-value num">' + streak + '</p><p class="stat-foot">' + esc(streakFoot) + '</p></article>' +
          '<article class="stat"><h3>Change</h3><p class="stat-value delta-' + delta.dir + '" aria-label="' + esc(delta.label) + '">' + esc(delta.text) + '</p><p class="stat-foot">vs prior ' + esc(PERIOD_NAME[ui.range]) + '</p></article>' +
        '</section>' +
        history +
        '<p class="footnote"><button type="button" class="linkish" data-settings>Settings &amp; backup</button></p>' +
      '</div></main>' +
      '<div class="actionbar"><div class="actionbar-inner" style="' + accentStyle(activity.color) + '">' +
        '<button type="button" class="btn-fill" data-add="' + esc(activity.id) + '" aria-label="' + esc(addLabel) + '">' + icon('plus') + '<span>' + esc(addLabel) + '</span></button>' +
        '<button type="button" class="btn-soft" data-log="' + esc(activity.id) + '">Log</button>' +
      '</div></div>';
  }

  function friendlyDay(key, now) {
    if (key === dateKey(now)) return 'Today';
    if (key === dateKey(addDays(now, -1))) return 'Yesterday';
    var dt = parseDateKey(key);
    var opts = { weekday: 'long', month: 'short', day: 'numeric' };
    if (dt.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
    return new Intl.DateTimeFormat(undefined, opts).format(dt);
  }

  function formatTime(iso) {
    return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  }

  function renderMain(opts) {
    opts = opts || {};
    var pulseId = ui.pulseId;
    ui.pulseId = null;
    var reset = Boolean(opts.resetScroll);
    var y = reset ? 0 : (window.scrollY || 0);
    var focusedBucket = '';
    if (!reset && document.activeElement && document.activeElement.getAttribute) {
      focusedBucket = document.activeElement.getAttribute('data-bucket') || '';
    }
    var now = new Date();
    var route = parseRoute();
    var html = route.name === 'detail' ? renderDetail(activityById(route.id), now, pulseId) : renderHome(now, pulseId);
    if (route.name === 'home') document.title = 'Activity';
    else {
      var current = activityById(route.id);
      document.title = current ? current.name + ' · Activity' : 'Activity';
    }
    document.body.classList.toggle('has-actionbar', route.name === 'detail' && Boolean(activityById(route.id)));
    document.getElementById('app').innerHTML = html;
    window.scrollTo(0, y);
    var bar = document.querySelector('.topbar');
    if (bar) bar.classList.toggle('is-scrolled', window.scrollY > 36);
    if (focusedBucket && /^[0-9]+$/.test(focusedBucket)) {
      var again = document.querySelector('[data-bucket="' + focusedBucket + '"]');
      if (again) {
        try { again.focus({ preventScroll: true }); } catch (e) { again.focus(); }
      }
    }
  }

  function lockScroll() {
    if (locked) return;
    locked = true;
    lockedY = window.scrollY || document.documentElement.scrollTop || 0;
    document.body.style.position = 'fixed';
    document.body.style.top = '-' + lockedY + 'px';
    document.body.style.left = '0';
    document.body.style.right = '0';
    document.body.style.width = '100%';
  }

  function unlockScroll() {
    if (!locked) return;
    var y = lockedY;
    locked = false;
    document.body.style.position = '';
    document.body.style.top = '';
    document.body.style.left = '';
    document.body.style.right = '';
    document.body.style.width = '';
    window.scrollTo(0, y);
  }

  function closeSheet() {
    var root = document.getElementById('sheet-root');
    session = null;
    unlockScroll();
    if (root) root.innerHTML = '';
    var app = document.getElementById('app');
    if (app) app.removeAttribute('inert');
    document.body.classList.remove('sheet-open');
    if (lastFocus && document.contains(lastFocus)) {
      try { lastFocus.focus({ preventScroll: true }); } catch (e) {}
    }
    lastFocus = null;
  }

  function mount(html, focusId) {
    var root = document.getElementById('sheet-root');
    var wasOpen = root.childElementCount > 0;
    if (!wasOpen) {
      var active = document.activeElement;
      var app = document.getElementById('app');
      if (active && app && app.contains(active)) lastFocus = active;
      lockScroll();
      app.setAttribute('inert', '');
      document.body.classList.add('sheet-open');
    }
    root.innerHTML = html;
    if (focusId) {
      var el = document.getElementById(focusId);
      if (el) {
        el.focus();
        if (focusId === 'entry-amount' && el.select) el.select();
      }
    }
  }

  function requestClose() {
    if (session && session.onCancel) {
      var fn = session.onCancel;
      session.onCancel = null;
      fn();
      return;
    }
    closeSheet();
  }

  function showFormError(message) {
    var el = document.getElementById('sheet-error');
    if (!el) return;
    if (!message) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.hidden = false;
    el.textContent = message;
  }

  function sheetFrame(title, rightLabel, formId, body, rightDisabled) {
    var right = rightLabel
      ? '<button type="submit" class="text-btn strong right" form="' + formId + '"' + (rightDisabled ? ' disabled' : '') + '>' + esc(rightLabel) + '</button>'
      : '<span class="right"></span>';
    return '<div class="backdrop"></div><div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">' +
      '<div class="grabber" aria-hidden="true"></div>' +
      '<div class="sheet-head"><button type="button" class="text-btn left" data-close>Cancel</button><h2 id="sheet-title">' + esc(title) + '</h2>' + right + '</div>' +
      '<div class="sheet-body">' + body + '</div></div>';
  }

  function openActivitySheet(activity) {
    session = { type: 'activity', activityId: activity ? activity.id : null, color: activity ? safeColor(activity.color) : '#007AFF', onCancel: null, onConfirm: null };
    var emoji = activity ? activity.emoji : '✨';
    var name = activity ? activity.name : '';
    var unit = activity ? activity.unit : '';
    var swatches = COLORS.map(function (pair) {
      return '<button type="button" class="swatch" data-color="' + pair[0] + '" style="--swatch:' + pair[0] + '" aria-label="' + pair[1] + '" aria-pressed="' + (pair[0].toLowerCase() === session.color.toLowerCase() ? 'true' : 'false') + '"></button>';
    }).join('');
    var grid = EMOJIS.map(function (item) {
      return '<button type="button" class="emoji-opt" data-emoji="' + item + '" aria-label="' + item + '" aria-pressed="' + (item === emoji ? 'true' : 'false') + '">' + item + '</button>';
    }).join('');
    var extra = '';
    if (activity) {
      extra = '<div class="group" style="margin-top:16px"><button type="button" class="row-btn" data-archive="' + esc(activity.id) + '">' +
        (activity.archived ? 'Unarchive' : 'Archive') + '</button>' +
        '<button type="button" class="row-btn danger" data-delete-activity="' + esc(activity.id) + '">Delete Activity</button></div>' +
        '<p class="hint">Deleting removes the activity and every entry for it on this device.</p>';
    }
    var body = '<form id="activity-form" novalidate>' +
      '<div class="preview-emoji" id="emoji-preview" style="' + accentStyle(session.color) + '" aria-hidden="true">' + esc(emoji) + '</div>' +
      '<p class="form-error" id="sheet-error" hidden></p>' +
      '<div class="group"><label class="field"><span class="field-label">Name</span><input id="act-name" type="text" maxlength="40" required autocomplete="off" autocapitalize="words" value="' + esc(name) + '"></label>' +
      '<label class="field"><span class="field-label">Unit, optional</span><input id="act-unit" type="text" maxlength="24" autocomplete="off" placeholder="glasses, minutes, pages" value="' + esc(unit) + '"></label>' +
      '<label class="field"><span class="field-label">Or type an icon</span><input id="act-emoji" type="text" maxlength="8" autocomplete="off" autocapitalize="off" spellcheck="false" value="' + esc(emoji) + '"></label></div>' +
      '<p class="group-label">Icon</p><div class="emoji-grid" role="group" aria-label="Icons">' + grid + '</div>' +
      '<p class="group-label">Color</p><div class="swatches" role="group" aria-label="Color">' + swatches + '</div>' +
      extra + '</form>';
    mount(sheetFrame(activity ? 'Edit Activity' : 'New Activity', 'Save', 'activity-form', body, !name), 'act-name');
    var form = document.getElementById('activity-form');
    var nameInput = document.getElementById('act-name');
    var emojiInput = document.getElementById('act-emoji');
    var saveBtn = document.querySelector('#sheet-root button[type="submit"]');
    nameInput.addEventListener('input', function () {
      if (saveBtn) saveBtn.disabled = !nameInput.value.trim();
    });
    emojiInput.addEventListener('input', paintActivityPreview);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      saveActivityFromForm();
    });
  }

  function paintActivityPreview() {
    var preview = document.getElementById('emoji-preview');
    var emojiInput = document.getElementById('act-emoji');
    if (!preview || !emojiInput || !session) return;
    preview.textContent = normalizeEmoji(emojiInput.value);
    preview.setAttribute('style', accentStyle(session.color));
    var buttons = document.querySelectorAll('#sheet-root [data-color]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].setAttribute('aria-pressed', buttons[i].getAttribute('data-color').toLowerCase() === session.color.toLowerCase() ? 'true' : 'false');
    }
    var emojis = document.querySelectorAll('#sheet-root [data-emoji]');
    for (var j = 0; j < emojis.length; j++) {
      emojis[j].setAttribute('aria-pressed', emojis[j].getAttribute('data-emoji') === emojiInput.value ? 'true' : 'false');
    }
  }

  function saveActivityFromForm() {
    var name = document.getElementById('act-name').value.trim().slice(0, 40);
    if (!name) {
      showFormError('Give the activity a name.');
      document.getElementById('act-name').focus();
      return;
    }
    var fields = {
      name: name,
      unit: document.getElementById('act-unit').value.trim().slice(0, 24),
      emoji: normalizeEmoji(document.getElementById('act-emoji').value),
      color: safeColor(session.color)
    };
    var id = session.activityId;
    if (id) {
      var existing = activityById(id);
      if (!existing) { closeSheet(); return; }
      existing.name = fields.name;
      existing.unit = fields.unit;
      existing.emoji = fields.emoji;
      existing.color = fields.color;
    } else {
      state.activities.unshift({
        id: uid(),
        name: fields.name,
        unit: fields.unit,
        emoji: fields.emoji,
        color: fields.color,
        archived: false,
        createdAt: new Date().toISOString()
      });
    }
    if (!saveState()) return;
    closeSheet();
    renderMain();
  }

  function openEntrySheet(activity, entry) {
    session = { type: 'entry', activityId: activity.id, entryId: entry ? entry.id : null, onCancel: null, onConfirm: null };
    var when = entry ? new Date(entry.at) : new Date();
    var amount = entry ? String(entry.amount) : '1';
    var chips = [0.5, 1, 2, 5, 10].map(function (n) {
      return '<button type="button" class="chip" data-amt="' + n + '" aria-pressed="' + (Number(amount) === n ? 'true' : 'false') + '">' + formatNum(n) + '</button>';
    }).join('');
    var extra = entry
      ? '<div class="group" style="margin-top:16px"><button type="button" class="row-btn danger" data-delete-entry="' + esc(entry.id) + '">Delete Entry</button></div>'
      : '';
    var body = '<form id="entry-form" novalidate style="' + accentStyle(activity.color) + '">' +
      '<p class="form-error" id="sheet-error" hidden></p>' +
      '<div class="stepper"><button type="button" class="step" data-step="-1" aria-label="Decrease amount">−</button>' +
      '<input id="entry-amount" inputmode="decimal" autocomplete="off" enterkeyhint="done" aria-label="Amount" value="' + esc(amount) + '">' +
      '<button type="button" class="step" data-step="1" aria-label="Increase amount">+</button></div>' +
      '<div class="chips" role="group" aria-label="Amounts">' + chips + '</div>' +
      '<div class="date-row" style="margin-top:14px"><label class="field solo"><span class="field-label">Date</span><input id="entry-date" type="date" required max="' + dateKey(new Date()) + '" value="' + dateKey(when) + '"></label>' +
      '<label class="field solo"><span class="field-label">Time</span><input id="entry-time" type="time" required value="' + timeKey(when) + '"></label></div>' +
      '<label class="field solo" style="display:block;margin-top:14px"><span class="field-label">Note, optional</span><textarea id="entry-note" maxlength="280" rows="3" placeholder="Optional">' + esc(entry ? entry.note : '') + '</textarea></label>' +
      extra + '</form>';
    mount(sheetFrame(entry ? 'Edit Entry' : 'Log ' + activity.name, entry ? 'Save' : 'Add', 'entry-form', body, false), 'entry-amount');
    var form = document.getElementById('entry-form');
    var amountInput = document.getElementById('entry-amount');
    amountInput.addEventListener('input', paintChips);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      saveEntryFromForm();
    });
  }

  function paintChips() {
    var input = document.getElementById('entry-amount');
    if (!input) return;
    var n = parseAmount(input.value);
    var chips = document.querySelectorAll('#sheet-root [data-amt]');
    for (var i = 0; i < chips.length; i++) {
      chips[i].setAttribute('aria-pressed', n != null && Number(chips[i].getAttribute('data-amt')) === n ? 'true' : 'false');
    }
  }

  function setAmount(n) {
    var input = document.getElementById('entry-amount');
    if (!input) return;
    input.value = String(round4(Math.max(0, n)));
    paintChips();
  }

  function combineDateTime(dateStr, timeStr) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return null;
    if (!/^\d{2}:\d{2}$/.test(timeStr || '')) return null;
    var dateParts = dateStr.split('-');
    var timeParts = timeStr.split(':');
    var y = Number(dateParts[0]);
    var m = Number(dateParts[1]);
    var d = Number(dateParts[2]);
    var hh = Number(timeParts[0]);
    var mm = Number(timeParts[1]);
    var dt = new Date(y, m - 1, d, hh, mm, 0, 0);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
    return dt;
  }

  function saveEntryFromForm() {
    if (!session || session.type !== 'entry') return;
    var amount = parseAmount(document.getElementById('entry-amount').value);
    if (amount == null || amount <= 0 || amount > 1e9) {
      showFormError('Enter an amount greater than 0.');
      document.getElementById('entry-amount').focus();
      return;
    }
    var dt = combineDateTime(document.getElementById('entry-date').value, document.getElementById('entry-time').value);
    if (!dt) {
      showFormError('Choose a date and time.');
      return;
    }
    if (dt.getTime() > Date.now() + 60 * 1000) {
      showFormError('That time is in the future.');
      return;
    }
    var note = document.getElementById('entry-note').value.slice(0, 280);
    var activityId = session.activityId;
    if (!activityById(activityId)) { closeSheet(); return; }
    if (session.entryId) {
      var existing = null;
      for (var i = 0; i < state.entries.length; i++) if (state.entries[i].id === session.entryId) existing = state.entries[i];
      if (!existing) { closeSheet(); return; }
      existing.amount = amount;
      existing.at = dt.toISOString();
      existing.note = note;
    } else {
      state.entries.push({ id: uid(), activityId: activityId, amount: amount, at: dt.toISOString(), note: note });
    }
    if (!saveState()) return;
    ui.pulseId = activityId;
    closeSheet();
    renderMain();
  }

  function openSettings() {
    session = { type: 'settings', onCancel: null, onConfirm: null };
    var mode = appearanceMode();
    function radio(value, label) {
      return '<button type="button" role="radio" aria-checked="' + (mode === value ? 'true' : 'false') + '" data-appearance="' + value + '">' + label + '</button>';
    }
    var body = '<p class="group-label">Appearance</p><div class="segmented" role="radiogroup" aria-label="Appearance">' +
      radio('system', 'System') + radio('light', 'Light') + radio('dark', 'Dark') + '</div>' +
      '<p class="hint">System follows this device. Light and Dark stay put until you change them.</p>' +
      '<p class="group-label">Backup</p><div class="group">' +
      '<button type="button" class="row-btn" data-export="json">Share or download JSON <span class="chev">›</span></button>' +
      '<button type="button" class="row-btn" data-export="copy">Copy JSON</button>' +
      '<button type="button" class="row-btn" data-export="csv">Share or download CSV <span class="chev">›</span></button>' +
      '<button type="button" class="row-btn" data-export="import">Import JSON <span class="chev">›</span></button></div>' +
      '<p class="hint">' + state.activities.length + ' activities · ' + state.entries.length + ' entries on this device. Browser storage is per device — export a backup before you clear website data or switch phones.</p>';
    mount(sheetFrame('Settings', '', '', body, false).replace('>Cancel<', '>Done<'), null);
  }

  function openImport() {
    session = { type: 'import', onCancel: null, onConfirm: null };
    var body = '<p class="hint" style="margin-top:0">Choose a backup file, or paste JSON you copied earlier.</p>' +
      '<div class="group" style="margin-top:12px"><button type="button" class="row-btn" data-pick>Choose JSON file <span class="chev">›</span></button></div>' +
      '<input id="file-import" type="file" accept="application/json,.json" hidden>' +
      '<label class="field solo" style="display:block;margin-top:14px"><span class="field-label">Paste JSON</span><textarea id="import-text" rows="6" placeholder="{ &quot;activities&quot;: [], &quot;entries&quot;: [] }"></textarea></label>' +
      '<p class="form-error" id="sheet-error" hidden></p>' +
      '<button type="button" class="btn-fill block" data-review style="margin-top:14px;--accent:#007AFF;--accent-ink:#fff">Review import</button>';
    mount(sheetFrame('Import', '', '', body, false), null);
    var input = document.getElementById('file-import');
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () { reviewImport(String(reader.result || '')); };
      reader.onerror = function () { showFormError('Could not read that file.'); };
      reader.readAsText(file);
    });
  }

  function parseBackup(text) {
    if (text.length > 5000000) throw new Error('That file is too large.');
    var data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('That is not valid JSON.'); }
    if (!data || typeof data !== 'object' || !Array.isArray(data.activities) || !Array.isArray(data.entries)) {
      throw new Error('This file is not an Activity backup.');
    }
    if (data.activities.length > 2000 || data.entries.length > 100000) throw new Error('That backup is too large to import here.');
    return sanitize(data);
  }

  function reviewImport(text) {
    try {
      var data = parseBackup(text);
      if (!data.activities.length && !data.entries.length) {
        showFormError('Nothing in that backup could be imported.');
        return;
      }
      pendingBackup = data;
      showImportPreview(data);
    } catch (err) {
      showFormError(err.message || 'Could not import that file.');
    }
  }

  function showImportPreview(data) {
    session = { type: 'import-preview', onCancel: null, onConfirm: null };
    var body = '<div class="import-stats"><div><strong class="num">' + data.activities.length + '</strong><span>activities</span></div><div><strong class="num">' + data.entries.length + '</strong><span>entries</span></div></div>' +
      '<button type="button" class="btn-fill block" data-merge style="--accent:#007AFF;--accent-ink:#fff">Merge with this device</button>' +
      '<button type="button" class="btn-soft block" data-replace style="margin-top:10px;color:var(--red)">Replace everything</button>' +
      '<p class="hint">Merge keeps current logs and adds the backup, matching items by id. Replace removes what is on this device first. Rows that are not usable are skipped.</p>';
    mount(sheetFrame('Import backup', '', '', body, false), null);
  }

  function showAlert(opts) {
    if (!session) session = {};
    session.type = 'alert';
    session.onCancel = opts.onCancel || null;
    session.onConfirm = opts.onConfirm || null;
    mount('<div class="backdrop alert-host"><div class="alert" role="alertdialog" aria-modal="true" aria-labelledby="alert-title" aria-describedby="alert-desc">' +
      '<h2 id="alert-title">' + esc(opts.title) + '</h2><p id="alert-desc">' + esc(opts.message) + '</p>' +
      '<div class="alert-actions"><button type="button" data-close>Cancel</button><button type="button" class="' + (opts.danger ? 'danger' : '') + '" data-alert-confirm>' + esc(opts.confirmLabel) + '</button></div>' +
      '</div></div>', null);
  }

  function backupObject() {
    return { version: 1, exportedAt: new Date().toISOString(), activities: state.activities, entries: state.entries };
  }

  function download(filename, text, mime) {
    var blob = new Blob([text], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  function shareOrDownload(filename, text, mime) {
    try {
      var file = new File([text], filename, { type: mime });
      if (navigator.canShare && navigator.canShare({ files: [file] }) && navigator.share) {
        navigator.share({ files: [file], title: filename }).catch(function (err) {
          if (err && err.name === 'AbortError') return;
          download(filename, text, mime);
        });
        return;
      }
    } catch (e) {}
    download(filename, text, mime);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        showToast('Copied JSON backup');
      }).catch(function () { fallbackCopy(text); });
      return;
    }
    fallbackCopy(text);
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) {}
    ta.remove();
    showToast(ok ? 'Copied JSON backup' : 'Could not copy. Try download instead.');
  }

  function toCSV() {
    var byId = {};
    state.activities.forEach(function (a) { byId[a.id] = a; });
    var rows = state.entries.slice().sort(function (a, b) { return new Date(a.at) - new Date(b.at); }).map(function (e) {
      var a = byId[e.activityId];
      var d = new Date(e.at);
      return [dateKey(d), timeKey(d), a ? a.name : '', a ? a.unit : '', String(e.amount), e.note || ''];
    });
    var header = ['date', 'time', 'activity', 'unit', 'amount', 'note'];
    return '\uFEFF' + [header].concat(rows).map(function (row) {
      return row.map(csvEscape).join(',');
    }).join('\r\n');
  }

  function mergeIntoState(data) {
    var map = {};
    state.activities.forEach(function (a) { map[a.id] = a; });
    data.activities.forEach(function (src) {
      var copy = {
        id: src.id, name: src.name, unit: src.unit, emoji: src.emoji, color: src.color,
        archived: src.archived, createdAt: src.createdAt
      };
      if (map[copy.id]) {
        map[copy.id].name = copy.name;
        map[copy.id].unit = copy.unit;
        map[copy.id].emoji = copy.emoji;
        map[copy.id].color = copy.color;
        map[copy.id].archived = copy.archived;
        map[copy.id].createdAt = copy.createdAt;
      } else {
        state.activities.push(copy);
        map[copy.id] = copy;
      }
    });
    var known = {};
    state.activities.forEach(function (a) { known[a.id] = 1; });
    var emap = {};
    state.entries.forEach(function (e) { emap[e.id] = e; });
    data.entries.forEach(function (src) {
      if (!known[src.activityId]) return;
      if (emap[src.id]) {
        emap[src.id].activityId = src.activityId;
        emap[src.id].amount = src.amount;
        emap[src.id].at = src.at;
        emap[src.id].note = src.note;
      } else {
        var copy = { id: src.id, activityId: src.activityId, amount: src.amount, at: src.at, note: src.note };
        state.entries.push(copy);
        emap[copy.id] = copy;
      }
    });
  }

  function applyImport(data, mode) {
    var prev = JSON.stringify(state);
    if (mode === 'replace') {
      state = {
        activities: data.activities.map(function (a) { return Object.assign({}, a); }),
        entries: data.entries.map(function (e) { return Object.assign({}, e); })
      };
    } else {
      mergeIntoState(data);
    }
    if (!saveState()) {
      state = JSON.parse(prev);
      return;
    }
    pendingBackup = null;
    closeSheet();
    var route = parseRoute();
    if (route.name === 'detail' && !activityById(route.id)) location.hash = '#/';
    else renderMain();
    showToast(mode === 'replace' ? 'Backup restored' : 'Backup merged');
  }

  function clearUndo() {
    undoFn = null;
    if (toastTimer) clearTimeout(toastTimer);
    var root = document.getElementById('toast-root');
    if (root) root.innerHTML = '';
  }

  function showToast(message, onUndo) {
    undoFn = onUndo || null;
    var root = document.getElementById('toast-root');
    if (!root) return;
    root.innerHTML = '<div class="toast"><span>' + esc(message) + '</span>' + (onUndo ? '<button type="button" data-undo>Undo</button>' : '') + '</div>';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      undoFn = null;
      root.innerHTML = '';
    }, 4200);
  }

  function quickAdd(id) {
    var activity = activityById(id);
    if (!activity) return;
    var entry = { id: uid(), activityId: id, amount: 1, at: new Date().toISOString(), note: '' };
    state.entries.push(entry);
    if (!saveState()) {
      state.entries.pop();
      return;
    }
    ui.pulseId = id;
    renderMain();
    var label = activity.unit ? 'Added 1 ' + activity.unit : 'Added 1 to ' + activity.name;
    showToast(label, function () {
      state.entries = state.entries.filter(function (e) { return e.id !== entry.id; });
      saveState();
      renderMain();
    });
  }

  function deleteEntry(id) {
    var entry = null;
    for (var i = 0; i < state.entries.length; i++) if (state.entries[i].id === id) entry = state.entries[i];
    if (!entry) return;
    state.entries = state.entries.filter(function (e) { return e.id !== id; });
    if (!saveState()) {
      state.entries.push(entry);
      return;
    }
    if (session && session.entryId === id) closeSheet();
    renderMain();
    showToast('Entry deleted', function () {
      state.entries.push(entry);
      saveState();
      renderMain();
    });
  }

  function setArchived(id, archived) {
    var activity = activityById(id);
    if (!activity) return;
    activity.archived = archived;
    if (!saveState()) {
      activity.archived = !archived;
      return;
    }
    closeSheet();
    renderMain();
    showToast(archived ? 'Archived ' + activity.name : 'Restored ' + activity.name, function () {
      activity.archived = !archived;
      saveState();
      renderMain();
    });
  }

  function deleteActivity(id) {
    var activity = activityById(id);
    if (!activity) return;
    clearUndo();
    state.activities = state.activities.filter(function (a) { return a.id !== id; });
    state.entries = state.entries.filter(function (e) { return e.activityId !== id; });
    saveState();
    closeSheet();
    if (parseRoute().name === 'detail' && parseRoute().id === id) location.hash = '#/';
    else renderMain();
    showToast('Deleted ' + activity.name);
  }

  function onSheetClick(e) {
    if (e.target.closest('[data-alert-confirm]')) {
      var confirmFn = session && session.onConfirm;
      if (confirmFn) confirmFn();
      return;
    }
    if (e.target.closest('[data-close]')) {
      requestClose();
      return;
    }
    if (e.target.classList && e.target.classList.contains('backdrop')) {
      requestClose();
      return;
    }
    var emojiBtn = e.target.closest('[data-emoji]');
    if (emojiBtn) {
      var input = document.getElementById('act-emoji');
      if (input) input.value = emojiBtn.getAttribute('data-emoji');
      paintActivityPreview();
      return;
    }
    var colorBtn = e.target.closest('[data-color]');
    if (colorBtn && session) {
      session.color = safeColor(colorBtn.getAttribute('data-color'));
      paintActivityPreview();
      return;
    }
    var amt = e.target.closest('[data-amt]');
    if (amt) { setAmount(Number(amt.getAttribute('data-amt'))); return; }
    var step = e.target.closest('[data-step]');
    if (step) {
      var current = parseAmount(document.getElementById('entry-amount').value);
      if (current == null) current = 0;
      setAmount(current + Number(step.getAttribute('data-step')));
      return;
    }
    var appearance = e.target.closest('button[data-appearance]');
    if (appearance) {
      var mode = appearance.getAttribute('data-appearance');
      try { localStorage.setItem(APPEARANCE_KEY, mode); } catch (err) {}
      applyAppearance();
      var radios = document.querySelectorAll('#sheet-root [data-appearance]');
      for (var i = 0; i < radios.length; i++) {
        radios[i].setAttribute('aria-checked', radios[i].getAttribute('data-appearance') === mode ? 'true' : 'false');
      }
      return;
    }
    var exp = e.target.closest('[data-export]');
    if (exp) {
      var kind = exp.getAttribute('data-export');
      var stamp = dateKey(new Date());
      if (kind === 'json') shareOrDownload('activity-tracker-' + stamp + '.json', JSON.stringify(backupObject(), null, 2), 'application/json');
      else if (kind === 'copy') copyText(JSON.stringify(backupObject(), null, 2));
      else if (kind === 'csv') shareOrDownload('activity-tracker-' + stamp + '.csv', toCSV(), 'text/csv');
      else if (kind === 'import') openImport();
      return;
    }
    if (e.target.closest('[data-pick]')) {
      var file = document.getElementById('file-import');
      if (file) file.click();
      return;
    }
    if (e.target.closest('[data-review]')) {
      reviewImport(document.getElementById('import-text').value || '');
      return;
    }
    if (e.target.closest('[data-merge]') && pendingBackup) {
      applyImport(pendingBackup, 'merge');
      return;
    }
    if (e.target.closest('[data-replace]') && pendingBackup) {
      var data = pendingBackup;
      showAlert({
        title: 'Replace everything?',
        message: 'This removes the activities and entries on this device and uses the backup instead.',
        confirmLabel: 'Replace',
        danger: true,
        onConfirm: function () { applyImport(data, 'replace'); },
        onCancel: function () { showImportPreview(data); }
      });
      return;
    }
    var archiveBtn = e.target.closest('[data-archive]');
    if (archiveBtn) {
      var archivedActivity = activityById(archiveBtn.getAttribute('data-archive'));
      if (archivedActivity) setArchived(archivedActivity.id, !archivedActivity.archived);
      return;
    }
    var delAct = e.target.closest('[data-delete-activity]');
    if (delAct) {
      var victim = activityById(delAct.getAttribute('data-delete-activity'));
      if (!victim) return;
      var count = entriesFor(victim.id).length;
      showAlert({
        title: 'Delete ' + victim.name + '?',
        message: 'This permanently removes the activity and ' + count + (count === 1 ? ' entry' : ' entries') + ' from this device.',
        confirmLabel: 'Delete',
        danger: true,
        onConfirm: function () { deleteActivity(victim.id); },
        onCancel: function () { openActivitySheet(activityById(victim.id) || victim); }
      });
      return;
    }
    var delEntry = e.target.closest('[data-delete-entry]');
    if (delEntry && session) {
      deleteEntry(delEntry.getAttribute('data-delete-entry'));
    }
  }

  function onAppClick(e) {
    var add = e.target.closest('[data-add]');
    if (add) { quickAdd(add.getAttribute('data-add')); return; }
    if (e.target.closest('[data-new]')) { openActivitySheet(null); return; }
    if (e.target.closest('[data-settings]')) { openSettings(); return; }
    var editA = e.target.closest('[data-edit-activity]');
    if (editA) { openActivitySheet(activityById(editA.getAttribute('data-edit-activity'))); return; }
    var log = e.target.closest('[data-log]');
    if (log) {
      var act = activityById(log.getAttribute('data-log'));
      if (act) openEntrySheet(act, null);
      return;
    }
    var editE = e.target.closest('[data-edit-entry]');
    if (editE) {
      var entry = null;
      var eid = editE.getAttribute('data-edit-entry');
      for (var i = 0; i < state.entries.length; i++) if (state.entries[i].id === eid) entry = state.entries[i];
      var owner = entry && activityById(entry.activityId);
      if (entry && owner) openEntrySheet(owner, entry);
      return;
    }
    var del = e.target.closest('[data-delete-entry]');
    if (del) { deleteEntry(del.getAttribute('data-delete-entry')); return; }
    var un = e.target.closest('[data-unarchive]');
    if (un) { setArchived(un.getAttribute('data-unarchive'), false); return; }
    var range = e.target.closest('[data-range]');
    if (range && WINDOW[range.getAttribute('data-range')]) {
      ui.range = range.getAttribute('data-range');
      ui.selectedStart = null;
      renderMain();
      return;
    }
    var shift = e.target.closest('[data-shift]');
    if (shift) {
      var dir = Number(shift.getAttribute('data-shift'));
      if (dir !== -1 && dir !== 1) return;
      var now = new Date();
      var weekStart = defaultWeekStart();
      var anchor = parseDateKey(ui.anchor || dateKey(now));
      if (dir === 1 && !canGoNext(ui.range, anchor, now, weekStart)) return;
      ui.anchor = dateKey(shiftAnchor(ui.range, anchor, dir, now, weekStart));
      ui.selectedStart = null;
      renderMain();
      return;
    }
    if (e.target.closest('[data-today]')) {
      ui.anchor = dateKey(new Date());
      ui.selectedStart = null;
      renderMain();
      return;
    }
    var bucket = e.target.closest('[data-bucket]');
    if (bucket) {
      ui.selectedStart = Number(bucket.getAttribute('data-bucket'));
      renderMain();
      return;
    }
    if (e.target.closest('[data-show-all]')) {
      ui.showAll = true;
      renderMain();
    }
  }

  function onClick(e) {
    if (e.target.closest('[data-undo]')) {
      var fn = undoFn;
      clearUndo();
      if (fn) fn();
      return;
    }
    if (e.target.closest('#sheet-root')) {
      onSheetClick(e);
      return;
    }
    onAppClick(e);
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      var root = document.getElementById('sheet-root');
      if (root && root.childElementCount) {
        e.preventDefault();
        requestClose();
      }
    }
  }

  function onScroll() {
    var bar = document.querySelector('.topbar');
    if (bar) bar.classList.toggle('is-scrolled', window.scrollY > 36);
  }

  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(function () {});
  }

  function init() {
    applyAppearance();
    state = loadState();
    window.addEventListener('hashchange', function () {
      closeSheet();
      renderMain({ resetScroll: true });
    });
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, { passive: true });
    try {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
        if (appearanceMode() === 'system') applyAppearance();
      });
    } catch (e) {}
    window.addEventListener('storage', function (event) {
      if (event.key === STORAGE_KEY) {
        state = loadState();
        renderMain();
      }
      if (event.key === APPEARANCE_KEY) applyAppearance();
    });
    renderMain({ resetScroll: true });
    registerSW();
  }

  if (typeof document === 'undefined') {
    runSelfTests();
  } else {
    try { runSelfTests(); } catch (err) { console.error(err); }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})();
