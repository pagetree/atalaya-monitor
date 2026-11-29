import { els, state } from './state.js';
import { cleanInterval, cleanPeriod } from './util.js';
import { normalizeLog, normalizeMonitor } from './samples.js';

var VIEW_KEY = 'atalaya.view';

export function setBanner(message) {
  els.banner.textContent = message || '';
  els.banner.hidden = !message;
}

export function setFormError(message) {
  els.formError.textContent = message || '';
  els.formError.hidden = !message;
}

export function loadPrefs() {
  var raw;
  try {
    raw = localStorage.getItem(VIEW_KEY);
  } catch (e) {
    return;
  }
  if (!raw) return;
  try {
    var data = JSON.parse(raw);
    if (!data) return;
    state.settings.interval = cleanInterval(Number(data.interval));
    state.settings.period = cleanPeriod(data.period);
  } catch (e) {}
}

export function savePrefs() {
  try {
    localStorage.setItem(VIEW_KEY, JSON.stringify({
      interval: state.settings.interval,
      period: state.settings.period
    }));
  } catch (e) {}
}

function goToSignIn(response) {
  if (response.status !== 401) return false;
  window.location.replace(new URL('../auth/', window.location.href).href);
  return true;
}

function applyBoard(data) {
  var monitors = [];
  var groups = [];
  var log = [];
  var i;
  if (data && Array.isArray(data.monitors)) {
    for (i = 0; i < data.monitors.length; i += 1) {
      var monitor = normalizeMonitor(data.monitors[i]);
      if (monitor) monitors.push(monitor);
    }
  }
  if (data && Array.isArray(data.groups)) {
    for (i = 0; i < data.groups.length; i += 1) {
      var group = data.groups[i];
      if (!group || typeof group.id !== 'string' || !group.id) continue;
      var name = typeof group.name === 'string' ? group.name.trim().slice(0, 60) : '';
      if (!name) continue;
      groups.push({ id: group.id, name: name });
    }
  }
  if (data && Array.isArray(data.log)) {
    for (i = 0; i < data.log.length && log.length < 200; i += 1) {
      var entry = normalizeLog(data.log[i]);
      if (entry) log.push(entry);
    }
  }
  state.monitors = monitors;
  state.groups = groups;
  state.log = log;
  state.statusPublic = !!(data && data.statusPublic);
  var limit = Number(data && data.monitorsLimit);
  state.monitorsLimit = isFinite(limit) && limit > 0 ? Math.floor(limit) : 50;
  state.pulse = normalizePulse(data && data.pulse);
  state.incidents = normalizeIncidents(data && data.incidents);
  state.boardReady = true;
}

function normalizeIncidents(list) {
  if (!Array.isArray(list)) return [];
  var out = [];
  var i;
  for (i = 0; i < list.length; i += 1) {
    var row = list[i];
    if (!row || typeof row.id !== 'string' || !row.id) continue;
    var started = Number(row.started);
    if (!isFinite(started)) continue;
    var resolved = row.resolved == null ? null : Number(row.resolved);
    if (resolved != null && !isFinite(resolved)) resolved = null;
    var regions = [];
    if (Array.isArray(row.regions)) {
      var r;
      for (r = 0; r < row.regions.length; r += 1) {
        if (typeof row.regions[r] === 'string' && row.regions[r]) regions.push(row.regions[r]);
      }
    }
    out.push({
      id: row.id,
      name: typeof row.name === 'string' ? row.name : '',
      url: typeof row.url === 'string' ? row.url : '',
      kind: typeof row.kind === 'string' ? row.kind : '',
      regions: regions,
      started: started,
      resolved: resolved,
      cause: typeof row.cause === 'string' && row.cause ? row.cause : 'Service down',
      tone: 'down'
    });
  }
  return out;
}

function normalizePulse(raw) {
  if (!raw || typeof raw !== 'object') return null;
  function num(value) {
    var n = Number(value);
    return isFinite(n) ? n : 0;
  }
  function series(list) {
    if (!Array.isArray(list)) return [];
    var out = [];
    var i;
    for (i = 0; i < list.length; i += 1) {
      var row = list[i];
      if (!row) continue;
      var at = Number(row.at);
      if (!isFinite(at)) continue;
      out.push({
        at: at,
        total: num(row.total),
        down: num(row.down),
        incidents: num(row.incidents)
      });
    }
    return out;
  }
  var mtbf = Number(raw.mtbfHours);
  var lastDown = raw.lastDownMs == null ? null : num(raw.lastDownMs);
  var firstCheck = raw.firstCheckMs == null ? null : num(raw.firstCheckMs);
  return {
    dayTotal: num(raw.dayTotal),
    dayDown: num(raw.dayDown),
    dayIncidents: num(raw.dayIncidents),
    monthTotal: num(raw.monthTotal),
    monthDown: num(raw.monthDown),
    monthIncidents: num(raw.monthIncidents),
    openedToday: num(raw.openedToday),
    lastDownMs: lastDown > 0 ? lastDown : null,
    firstCheckMs: firstCheck > 0 ? firstCheck : null,
    mtbfHours: isFinite(mtbf) ? mtbf : null,
    uptimeDays: series(raw.uptimeDays),
    incidentDays: series(raw.incidentDays)
  };
}

export function loadBoard() {
  return fetch('actions/monitors.php', {
    credentials: 'same-origin',
    headers: { Accept: 'application/json' }
  }).then(function (response) {
    if (goToSignIn(response)) return new Promise(function () {});
    return response.json().then(function (data) {
      return { ok: response.ok, data: data };
    }, function () {
      return { ok: false, data: null };
    });
  }).then(function (res) {
    if (!res.ok || !res.data || !Array.isArray(res.data.monitors)) {
      state.boardReady = true;
      setBanner((res.data && res.data.error) || 'The board could not be loaded.');
      return false;
    }
    setBanner('');
    applyBoard(res.data);
    return true;
  }, function () {
    state.boardReady = true;
    setBanner('The board could not be loaded.');
    return false;
  });
}

export function loadIncidentActivity(id, started, resolved) {
  return fetch('actions/monitors.php', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ action: 'activity', id: id, started: started, resolved: resolved })
  }).then(function (response) {
    if (goToSignIn(response)) return new Promise(function () {});
    return response.json().then(function (data) {
      if (!data || typeof data !== 'object') return { ok: false, error: 'The activity log could not be loaded.' };
      if (!response.ok) data.ok = false;
      return data;
    }, function () {
      return { ok: false, error: 'The activity log could not be loaded.' };
    });
  }, function () {
    return { ok: false, error: 'The activity log could not be loaded.' };
  });
}

export function postMonitor(action, body) {
  return fetch('actions/monitors.php', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(Object.assign({ action: action }, body || {}))
  }).then(function (response) {
    if (goToSignIn(response)) return new Promise(function () {});
    return response.json().then(function (data) {
      if (!data || typeof data !== 'object') return { ok: false, error: 'Could not save that change.' };
      if (!response.ok) data.ok = false;
      return data;
    }, function () {
      return { ok: false, error: 'Could not save that change.' };
    });
  }, function () {
    return { ok: false, error: 'Could not save that change.' };
  });
}

function readLocalMonitors() {
  var raw = null;
  try {
    raw = localStorage.getItem('atalaya.v1') || localStorage.getItem('watchtower.v1');
  } catch (e) {
    return [];
  }
  if (!raw) return [];
  try {
    var data = JSON.parse(raw);
    return data && Array.isArray(data.monitors) ? data.monitors : [];
  } catch (e) {
    return [];
  }
}

function writeLocalMonitors(list) {
  try {
    if (!list.length) {
      localStorage.removeItem('atalaya.v1');
      localStorage.removeItem('watchtower.v1');
      return;
    }
    localStorage.setItem('atalaya.v1', JSON.stringify({ monitors: list, log: [], settings: {} }));
    localStorage.removeItem('watchtower.v1');
  } catch (e) {}
}

export function importLocal() {
  var list = readLocalMonitors();
  if (!list.length) {
    writeLocalMonitors([]);
    return Promise.resolve();
  }
  var index = 0;
  function next() {
    if (index >= list.length) {
      writeLocalMonitors([]);
      return loadBoard();
    }
    var monitor = list[index];
    return postMonitor('create', {
      name: monitor && monitor.name,
      group: monitor && monitor.group && monitor.group.name,
      favorite: !!(monitor && monitor.favorite),
      url: monitor && monitor.url,
      kind: monitor && monitor.kind,
      phrase: monitor && monitor.phrase,
      exclude: monitor && monitor.exclude,
      success: monitor && monitor.success,
      port: monitor && monitor.port,
      interval: monitor && monitor.interval,
      regions: monitor && monitor.regions
    }).then(function (data) {
      if (!data || !data.ok) {
        setBanner((data && data.error) || 'A monitor on this browser could not be saved to your account.');
        return;
      }
      index += 1;
      writeLocalMonitors(list.slice(index));
      return next();
    });
  }
  return next();
}
