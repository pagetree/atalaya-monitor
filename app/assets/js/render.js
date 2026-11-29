import { INTERVALS, els, state } from './state.js';
import { $, ago, clock, esc, findMonitor, hostFrom, parseUrl, stamp } from './util.js';
import { ico } from './icons.js';
import { intervalLabel, sampleTone, toneWord, uptimeText } from './samples.js';

function kindLabel(kind) {
  if (kind === 'api') return 'API';
  if (kind === 'keyword') return 'Keyword';
  if (kind === 'port') return 'Port';
  return 'HTTP';
}

var PLACES = { frankfurt: 'Frankfurt', capetown: 'Cape Town', singapore: 'Singapore', sydney: 'Sydney' };

function detailText(item) {
  if (!item) return '';
  var bits = [];
  if (item.code != null) bits.push(String(item.code));
  if (item.ms != null) bits.push(item.ms + ' ms');
  if (item.region && PLACES[item.region]) bits.push(PLACES[item.region]);
  if (item.note) bits.push(item.note);
  return bits.join(', ');
}

function statusText(m) {
  if (m.paused && m.last) return toneWord(sampleTone(m.last)) + ', paused';
  if (m.paused) return 'paused';
  if (!m.last) return 'waiting';
  return toneWord(sampleTone(m.last));
}

function pipClass(m) {
  if (m.paused || !m.last) return 'is-wait';
  var tone = sampleTone(m.last);
  if (tone === 'up') return 'is-up';
  if (tone === 'down') return 'is-down';
  if (tone === 'slow') return 'is-slow';
  return 'is-wait';
}

function durationPhrase(ms) {
  var min = Math.floor(ms / 60000);
  if (min < 1) return 'under 1 min';
  var days = Math.floor(min / 1440);
  var hours = Math.floor((min % 1440) / 60);
  var mins = min % 60;
  var parts = [];
  if (days) parts.push(days + (days === 1 ? ' day' : ' days'));
  if (hours) parts.push(hours + ' hr');
  if (mins && parts.length < 2) parts.push(mins + ' min');
  if (!parts.length) parts.push('under 1 min');
  return parts.join(', ');
}

function streakText(m) {
  if (m.paused) return 'Paused';
  if (!m.last) return 'Waiting';
  var tone = sampleTone(m.last);
  var word = tone === 'up' ? 'Up' : tone === 'down' ? 'Down' : tone === 'slow' ? 'Slow' : 'Waiting';
  if (word === 'Waiting') return word;
  var start = m.last.at;
  var samples = m.samples || [];
  var i;
  for (i = samples.length - 1; i >= 0; i -= 1) {
    if (sampleTone(samples[i]) !== tone) break;
    start = samples[i].at;
  }
  var span = Date.now() - start;
  if (span < 0) span = 0;
  return word + ' ' + durationPhrase(span);
}

function monitorLifetimeUpText(m) {
  var start = Number(m && m.createdAt);
  if (!isFinite(start) || start <= 0) {
    var samples = m && Array.isArray(m.samples) ? m.samples : [];
    if (samples.length) start = samples[0].at;
    else if (m && m.last && m.last.at) start = m.last.at;
  }
  if (!isFinite(start) || start <= 0) return 'Up under 1 hour';
  var span = Date.now() - start;
  if (span < 0) span = 0;
  var hoursTotal = Math.floor(span / 3600000);
  var days = Math.floor(hoursTotal / 24);
  var hours = hoursTotal % 24;
  if (days < 1 && hours < 1) return 'Up under 1 hour';
  var parts = [];
  if (days) parts.push(days + (days === 1 ? ' day' : ' days'));
  if (hours || !days) parts.push(hours + (hours === 1 ? ' hour' : ' hours'));
  return 'Up ' + parts.join(' ');
}

function barsHtml(m) {
  var samples = (m.samples || []).slice(-32);
  var html = '';
  var pad = 32 - samples.length;
  var i;
  for (i = 0; i < pad; i += 1) html += '<span class="is-empty"></span>';
  for (i = 0; i < samples.length; i += 1) {
    var tone = sampleTone(samples[i]);
    var cls = tone === 'up' || tone === 'slow' || tone === 'down' ? tone : 'empty';
    html += '<span class="is-' + cls + '"></span>';
  }
  return '<span class="monitor-bars" aria-hidden="true">' + html + '</span>';
}

function rank(m) {
  if (m.favorite) return -1;
  if (m.last && m.last.state === 'down' && !m.paused) return 0;
  if (!m.last && !m.paused) return 2;
  if (m.paused) return 4;
  return 3;
}

function displayList() {
  var q = state.filter.trim().toLowerCase();
  var rows = [];
  var i;
  for (i = 0; i < state.monitors.length; i += 1) {
    var m = state.monitors[i];
    var groupName = (m.group && m.group.name) ? m.group.name : '';
    if (q && (m.name + ' ' + m.url + ' ' + groupName).toLowerCase().indexOf(q) === -1) continue;
    rows.push({ m: m, index: i });
  }
  rows.sort(function (a, b) {
    var ga = (a.m.group && a.m.group.name ? a.m.group.name : '').toLowerCase();
    var gb = (b.m.group && b.m.group.name ? b.m.group.name : '').toLowerCase();
    if (ga !== gb) {
      if (!ga) return 1;
      if (!gb) return -1;
      return ga < gb ? -1 : 1;
    }
    return rank(a.m) - rank(b.m) || a.index - b.index;
  });
  return rows;
}

function optionsHtml(selected) {
  var html = '';
  var i;
  for (i = 0; i < INTERVALS.length; i += 1) {
    var value = INTERVALS[i][0];
    html += '<option value="' + value + '"' + (value === selected ? ' selected' : '') + '>' + INTERVALS[i][1] + '</option>';
  }
  return html;
}

function pillFor(monitor) {
  if (monitor.paused) return { tone: 'wait', word: 'Paused' };
  if (!monitor.last) return { tone: 'wait', word: 'Waiting' };
  var tone = sampleTone(monitor.last);
  if (tone === 'up') return { tone: 'up', word: 'Up' };
  if (tone === 'slow') return { tone: 'slow', word: 'Warning' };
  if (tone === 'down') return { tone: 'down', word: 'Down' };
  return { tone: 'wait', word: 'Waiting' };
}

export function renderSummary() {
  if (els.logStatus) els.logStatus.hidden = true;
  var limit = Number(state.monitorsLimit);
  if (!isFinite(limit) || limit <= 0) limit = 50;
  els.count.textContent = 'Monitors (' + state.monitors.length + ' / ' + Math.floor(limit) + ')';
}

export function renderRows() {
  var focusId = document.activeElement && document.activeElement.id;
  var rows = displayList();
  var html = '';

  if (!state.monitors.length) {
    html = '<p class="monitor-empty"><span class="empty">' + ico('empty') + 'No monitors yet.</span></p>';
  } else if (!rows.length) {
    html = '<p class="monitor-empty"><span class="empty">No monitors match that search.</span></p>';
  } else {
    var i;
    var lastGroup = '';
    for (i = 0; i < rows.length; i += 1) {
      var m = rows[i].m;
      var groupName = (m.group && m.group.name) ? m.group.name : '';
      if (groupName !== lastGroup) {
        html += '<p class="monitor-group-title">' + esc(groupName || 'Ungrouped') + '</p>';
        lastGroup = groupName;
      }
      var removeLabel = state.pendingRemove === m.id ? 'Confirm remove' : 'Remove';
      var pauseLabel = m.paused ? 'Resume' : 'Pause';
      var editing = state.editId === m.id;
      var open = state.moreId === m.id;
      var custom = m.name && m.name !== hostFrom(m.url);
      var title = custom ? m.name : m.url;
      var star = '<button type="button" class="monitor-fav-btn' + (m.favorite ? ' is-on' : '') + '" data-action="favorite" data-id="' + esc(m.id) + '" aria-label="' + (m.favorite ? 'Remove favorite' : 'Add to favorites') + '" title="' + (m.favorite ? 'Favorite' : 'Not favorite') + '">' + ico('star') + '</button>';
      var uptime = uptimeText(m);
      var cardTone = '';
      if (!m.paused && m.last) {
        var live = sampleTone(m.last);
        if (live === 'down' || live === 'slow') cardTone = ' is-' + live;
      }
      var checked = state.selected[m.id] ? ' checked' : '';
      html += '<article class="monitor-card' + cardTone + (editing ? ' is-editing' : '') + '" data-href="#monitor/' + encodeURIComponent(m.id) + '">';
      html += '<span class="monitor-lead">';
      html += '<input type="checkbox" class="monitor-check" id="check-' + esc(m.id) + '" data-id="' + esc(m.id) + '" aria-label="Select ' + esc(title) + '"' + checked + '>';
      html += '<span class="monitor-pip ' + pipClass(m) + '" aria-hidden="true"></span>';
      html += '</span>';
      html += '<div class="monitor-id">';
      html += '<a class="monitor-title" id="monitor-' + esc(m.id) + '" href="#monitor/' + encodeURIComponent(m.id) + '">' + star + esc(title) + '</a>';
      html += '<p class="monitor-meta">';
      html += '<span class="monitor-type-badge">' + kindLabel(m.kind) + '</span>';
      if (custom) html += '<a class="monitor-host" href="' + esc(m.url) + '" target="_blank" rel="noopener noreferrer">' + esc(m.url) + '</a>';
      html += '<span class="monitor-streak">' + esc(monitorLifetimeUpText(m)) + '</span>';
      html += '</p></div>';
      html += '<div class="monitor-side">';
      if (editing) {
        html += '<label class="monitor-name">Name<input id="edit-name-' + esc(m.id) + '" value="' + esc(m.name) + '" maxlength="80"></label>';
        html += '<label class="monitor-name">Group<input id="edit-group-' + esc(m.id) + '" value="' + esc(groupName) + '" maxlength="60" list="group-options" placeholder="Optional"></label>';
        html += '<select id="edit-every-' + esc(m.id) + '" aria-label="Interval for ' + esc(m.name) + '">' + optionsHtml(m.interval) + '</select>';
        html += '<button type="button" class="act" data-action="edit-save" data-id="' + esc(m.id) + '">' + ico('save') + 'Save</button>';
        html += '<button type="button" class="act" data-action="edit-cancel" data-id="' + esc(m.id) + '">' + ico('x') + 'Cancel</button>';
      } else {
        html += '<span class="monitor-every">' + ico('clock') + esc(intervalLabel(m.interval)) + '</span>';
        html += barsHtml(m);
        html += '<span class="monitor-pct">' + esc(uptime) + '</span>';
        html += '<span class="monitor-menu-wrap">';
        html += '<button type="button" class="monitor-more" data-action="more" data-id="' + esc(m.id) + '" id="more-' + esc(m.id) + '" aria-label="More actions" aria-haspopup="menu" aria-expanded="' + (open ? 'true' : 'false') + '">' + ico('more') + '</button>';
        if (open) {
          html += '<span class="monitor-menu" role="menu">';
          html += '<a class="act" role="menuitem" href="' + esc(m.url) + '" target="_blank" rel="noopener noreferrer">' + ico('view') + 'View</a>';
          html += '<button type="button" class="act" role="menuitem" data-action="edit" data-id="' + esc(m.id) + '">' + ico('edit') + 'Edit</button>';
          html += '<button type="button" class="act" role="menuitem" data-action="pause" data-id="' + esc(m.id) + '" id="pause-' + esc(m.id) + '">' + ico(m.paused ? 'play' : 'pause') + pauseLabel + '</button>';
          html += '<button type="button" class="act" role="menuitem" data-action="remove" data-id="' + esc(m.id) + '" id="remove-' + esc(m.id) + '">' + ico('trash') + removeLabel + '</button>';
          html += '</span>';
        }
        html += '</span>';
      }
      html += '</div></article>';
    }
  }

  els.rows.innerHTML = html;
  syncSelectAll();
  if (focusId && (focusId.indexOf('edit-name-') === 0 || focusId.indexOf('check-') === 0 || focusId.indexOf('pause-') === 0 || focusId.indexOf('remove-') === 0 || focusId.indexOf('more-') === 0)) {
    var again = $(focusId);
    if (again) again.focus();
  }
}

export function syncSelectAll() {
  var box = $('check-all');
  if (!box) return;
  var rows = displayList();
  var total = rows.length;
  var n = 0;
  var i;
  for (i = 0; i < rows.length; i += 1) {
    if (state.selected[rows[i].m.id]) n += 1;
  }
  box.checked = total > 0 && n === total;
  box.indeterminate = n > 0 && n < total;
  box.disabled = total === 0;
  syncBulkActions();
}

export function syncBulkActions() {
  var wrap = $('monitor-bulk');
  var btn = $('bulk-more');
  var menu = $('bulk-menu');
  if (!wrap || !btn || !menu) return;
  var n = 0;
  var id;
  for (id in state.selected) {
    if (Object.prototype.hasOwnProperty.call(state.selected, id) && state.selected[id]) n += 1;
  }
  if (n < 1) {
    wrap.hidden = true;
    state.bulkOpen = false;
    state.pendingBulkRemove = false;
    menu.hidden = true;
    menu.style.display = '';
    menu.innerHTML = '';
    btn.setAttribute('aria-expanded', 'false');
    return;
  }
  wrap.hidden = false;
  btn.setAttribute('aria-expanded', state.bulkOpen ? 'true' : 'false');
  if (!state.bulkOpen) {
    menu.hidden = true;
    menu.style.display = '';
    menu.innerHTML = '';
    return;
  }
  var removeLabel = state.pendingBulkRemove ? 'Confirm remove' : 'Remove';
  menu.innerHTML =
    '<button type="button" class="act" role="menuitem" data-action="bulk-pause">' + ico('pause') + 'Pause</button>' +
    '<button type="button" class="act" role="menuitem" data-action="bulk-resume">' + ico('play') + 'Resume</button>' +
    '<button type="button" class="act" role="menuitem" data-action="bulk-remove" id="bulk-remove">' + ico('trash') + removeLabel + '</button>';
  menu.hidden = false;
  menu.style.display = 'flex';
}

export function renderRecent() {
  if (!state.log.length) {
    els.recent.innerHTML = '<li><span class="event-name empty">' + ico('empty') + 'No checks yet.</span></li>';
    return;
  }
  var html = '';
  var i;
  var max = Math.min(6, state.log.length);
  for (i = 0; i < max; i += 1) {
    var entry = state.log[i];
    var tone = sampleTone(entry);
    var older = null;
    var j;
    for (j = i + 1; j < state.log.length; j += 1) {
      if (state.log[j].url === entry.url) {
        older = state.log[j];
        break;
      }
    }
    var verb = 'was checked';
    if (tone === 'down') verb = 'is down';
    else if (tone === 'slow') verb = 'is slow';
    else if (tone === 'up' && older && sampleTone(older) === 'down') verb = 'is back online';
    else if (tone === 'up') verb = 'is healthy';
    var dot = tone === 'up' || tone === 'slow' || tone === 'down' ? tone : 'wait';
    html += '<li><span class="event-name"><span class="dot tone-' + dot + '" aria-hidden="true"></span>' + esc(entry.name) + ' ' + verb + '</span>';
    html += '<span class="event-time">' + esc(clock(entry.at)) + '</span></li>';
  }
  els.recent.innerHTML = html;
}

export function renderAlerts() {
  var html = '';
  var n = 0;
  var i;
  for (i = 0; i < state.log.length; i += 1) {
    var entry = state.log[i];
    var tone = sampleTone(entry);
    if (tone !== 'down' && tone !== 'slow') continue;
    var verb = tone === 'down' ? 'is down' : 'is slow';
    html += '<li><span class="event-name"><span class="dot tone-' + tone + '" aria-hidden="true"></span>' + esc(entry.name) + ' ' + verb + '</span>';
    html += '<span class="event-time">' + esc(clock(entry.at)) + '</span></li>';
    n += 1;
    if (n === 40) break;
  }
  els.alerts.innerHTML = html || '<li><span class="event-name empty">' + ico('empty') + 'No alerts.</span></li>';
}

export function renderStatus() {
  if (els.statusOffer) els.statusOffer.hidden = state.statusPublic !== false;
  if (els.statusLive) els.statusLive.hidden = state.statusPublic !== true;
  if (state.statusPublic !== true) return;
  if (!els.statusBanner || !els.statusList) return;
  var total = state.monitors.length;
  var down = 0;
  var slow = 0;
  var up = 0;
  var i;
  for (i = 0; i < state.monitors.length; i += 1) {
    var item = state.monitors[i];
    if (item.paused || !item.last) continue;
    var tone = sampleTone(item.last);
    if (tone === 'down') down += 1;
    else if (tone === 'slow') slow += 1;
    else if (tone === 'up') up += 1;
  }
  var word = 'No services yet';
  if (total && down) word = 'A service is down';
  else if (total && slow) word = 'A service is slow';
  else if (total && up) word = 'All systems operational';
  else if (total) word = 'Waiting for a check';
  els.statusBanner.textContent = word;

  if (!total) {
    els.statusList.innerHTML = '<li class="status-empty">No services on this page yet.</li>';
    return;
  }
  var html = '';
  for (i = 0; i < state.monitors.length; i += 1) {
    var monitor = state.monitors[i];
    var pill = pillFor(monitor);
    var uptime = uptimeText(monitor);
    html += '<li>';
    html += '<span class="status-name">' + esc(monitor.name) + '</span>';
    html += '<span class="status-meta">' + (uptime === 'no data' ? '' : esc(uptime)) + '</span>';
    html += '<span class="pill pill-' + pill.tone + '"><span class="dot" aria-hidden="true"></span>' + pill.word + '</span>';
    html += '</li>';
  }
  els.statusList.innerHTML = html;
}

export function renderLog() {
  if (!state.log.length) {
    els.logRows.innerHTML = '<tr class="is-empty"><td colspan="4"><span class="empty">' + ico('empty') + 'No checks yet. They show up here after the first check finishes.</span></td></tr>';
    return;
  }
  var html = '';
  var i;
  for (i = 0; i < state.log.length; i += 1) {
    var entry = state.log[i];
    var logTone = sampleTone(entry);
    var pip = logTone === 'up' ? 'pip-up' : logTone === 'down' ? 'pip-down' : logTone === 'slow' ? 'pip-slow' : 'pip-muted';
    var href = parseUrl(entry.url);
    var name = href
      ? '<a class="name" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(entry.name) + '</a>'
      : '<span class="name">' + esc(entry.name) + '</span>';
    html += '<tr class="' + (entry.state === 'down' ? 'is-down' : '') + '">';
    html += '<td class="when" data-label="When">' + esc(stamp(entry.at)) + '</td>';
    html += '<td data-label="Monitor">' + name + (entry.url ? '<span class="url">' + esc(entry.url) + '</span>' : '') + '</td>';
    html += '<td class="status" data-label="Result"><span class="pip ' + pip + '" aria-hidden="true"></span>' + esc(toneWord(logTone) || entry.state) + '</td>';
    html += '<td class="detail" data-label="Detail">' + esc(detailText(entry)) + '</td>';
    html += '</tr>';
  }
  els.logRows.innerHTML = html;
}

function statusWord(m) {
  if (m.paused) return { word: 'Paused', tone: 'is-wait' };
  if (!m.last) return { word: 'Waiting', tone: 'is-wait' };
  var tone = sampleTone(m.last);
  if (tone === 'up') return { word: 'Up', tone: 'is-up' };
  if (tone === 'down') return { word: 'Down', tone: 'is-down' };
  if (tone === 'slow') return { word: 'Slow', tone: 'is-slow' };
  return { word: 'Waiting', tone: 'is-wait' };
}

function pctText(pct) {
  if (pct == null) return 'No checks';
  var n = Math.round(pct * 10) / 10;
  return (n % 1 === 0 ? String(n) : n.toFixed(1)) + '%';
}

function hourCount(n) {
  if (!n) return '0 hours down';
  return n === 1 ? '1 hour down' : n + ' hours down';
}

function samplesSince(monitor, ms) {
  var start = Date.now() - ms;
  var kept = [];
  var samples = monitor.samples || [];
  var i;
  for (i = 0; i < samples.length; i += 1) {
    if (samples[i].at >= start) kept.push(samples[i]);
  }
  return kept;
}

function windowStats(samples) {
  var down = 0;
  var known = 0;
  var times = [];
  var i;
  for (i = 0; i < samples.length; i += 1) {
    var tone = sampleTone(samples[i]);
    if (tone === 'down') down += 1;
    if (tone === 'up' || tone === 'slow' || tone === 'down') known += 1;
    if (samples[i].ms != null) times.push({ at: samples[i].at, ms: samples[i].ms });
  }
  return {
    down: down,
    pct: known ? ((known - down) / known) * 100 : null,
    times: times
  };
}

function hourBars(monitor) {
  var start = Date.now() - (24 * 3600000);
  var cells = [];
  var rank = { empty: 0, up: 1, slow: 2, down: 3 };
  var i;
  for (i = 0; i < 24; i += 1) cells.push({ tone: 'empty', ms: null, at: start + (i * 3600000) });
  var samples = monitor.samples || [];
  for (i = 0; i < samples.length; i += 1) {
    var sample = samples[i];
    if (sample.at < start) continue;
    var idx = Math.floor((sample.at - start) / 3600000);
    if (idx < 0 || idx > 23) continue;
    var tone = sampleTone(sample);
    if (tone !== 'up' && tone !== 'slow' && tone !== 'down') tone = 'empty';
    if (rank[tone] > rank[cells[idx].tone]) {
      cells[idx].tone = tone;
      cells[idx].ms = sample.ms;
      cells[idx].at = sample.at;
    }
  }
  return cells;
}

function hourTip(cell) {
  var word = cell.tone === 'up' ? 'Up' : cell.tone === 'down' ? 'Down' : cell.tone === 'slow' ? 'Slow' : 'No check';
  var lines = '<strong>' + word + '</strong><span>' + esc(stamp(cell.at)) + '</span>';
  if (cell.ms != null) lines += '<span>' + esc(String(cell.ms)) + ' ms</span>';
  return lines;
}

function incidentCount(monitor, ms) {
  var start = Date.now() - ms;
  var n = 0;
  var i;
  for (i = 0; i < state.log.length; i += 1) {
    var entry = state.log[i];
    if (entry.url !== monitor.url || entry.at < start) continue;
    if (sampleTone(entry) === 'down') n += 1;
  }
  return n;
}

function replyChart(times) {
  if (!times.length) return '';
  var w = 720;
  var h = 168;
  var padL = 44;
  var padR = 12;
  var padT = 16;
  var padB = 28;
  var max = 1;
  var i;
  for (i = 0; i < times.length; i += 1) {
    if (times[i].ms > max) max = times[i].ms;
  }
  var minAt = times[0].at;
  var maxAt = times[times.length - 1].at;
  var span = maxAt - minAt || 1;
  var coords = [];
  for (i = 0; i < times.length; i += 1) {
    var x = padL + ((times[i].at - minAt) / span) * (w - padL - padR);
    var y = padT + (1 - (times[i].ms / max)) * (h - padT - padB);
    coords.push(x.toFixed(1) + ',' + y.toFixed(1));
  }
  var line = coords.join(' ');
  var area = padL + ',' + (h - padB) + ' ' + line + ' ' + (w - padR) + ',' + (h - padB);
  var mark = '';
  if (times.length === 1) {
    var pair = coords[0].split(',');
    mark = '<circle cx="' + pair[0] + '" cy="' + pair[1] + '" r="4" />';
  }
  var mid = Math.round(max / 2);
  function yOf(ms) {
    return padT + (1 - (ms / max)) * (h - padT - padB);
  }
  return '<svg class="detail-svg ' + (arguments[1] || '') + '" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="Reply time for the last 24 hours">' +
    '<line x1="' + padL + '" y1="' + yOf(max).toFixed(1) + '" x2="' + (w - padR) + '" y2="' + yOf(max).toFixed(1) + '" />' +
    '<line x1="' + padL + '" y1="' + yOf(mid).toFixed(1) + '" x2="' + (w - padR) + '" y2="' + yOf(mid).toFixed(1) + '" />' +
    '<line x1="' + padL + '" y1="' + (h - padB) + '" x2="' + (w - padR) + '" y2="' + (h - padB) + '" />' +
    '<text x="0" y="' + (yOf(max) + 4).toFixed(1) + '">' + max + ' ms</text>' +
    '<text x="0" y="' + (h - padB + 4) + '">0</text>' +
    '<polygon points="' + area + '" />' +
    '<polyline points="' + line + '" />' +
    mark +
    '<text class="axis" x="' + padL + '" y="' + (h - 8) + '">' + esc(stamp(minAt)) + '</text>' +
    '<text class="axis end" x="' + (w - padR) + '" y="' + (h - 8) + '">' + esc(stamp(maxAt)) + '</text>' +
    '</svg>';
}

function metric(label, value) {
  return '<div><p class="detail-metric">' + esc(value) + '</p><p class="detail-kicker">' + esc(label) + '</p></div>';
}

function periodCard(label, pct, note, incidents) {
  var tone = '';
  if (pct != null) {
    var shown = Math.round(pct * 10) / 10;
    if (shown >= 100) tone = ' is-up';
    else if (incidents > 0) tone = ' is-down';
  }
  return '<article class="detail-card"><p class="detail-kicker">' + esc(label) + '</p><p class="detail-figure' + tone + '">' + esc(pctText(pct)) + '</p><p class="detail-note">' + esc(note) + '</p></article>';
}

function regionsCard(monitor) {
  var byRegion = {};
  var spots = monitor.spots || [];
  var i;
  for (i = 0; i < spots.length; i += 1) byRegion[spots[i].region] = spots[i];
  var html = '<article class="detail-card detail-regions"><p class="detail-kicker">Regions</p><ul>';
  var regions = monitor.regions || [];
  for (i = 0; i < regions.length; i += 1) {
    var id = regions[i];
    var spot = byRegion[id];
    var word = 'Waiting';
    var tone = 'is-wait';
    var meta = 'No check yet';
    if (spot) {
      var toneName = sampleTone(spot);
      if (toneName === 'up') { word = 'Up'; tone = 'is-up'; }
      else if (toneName === 'down') { word = 'Down'; tone = 'is-down'; }
      else if (toneName === 'slow') { word = 'Slow'; tone = 'is-slow'; }
      meta = spot.ms != null ? spot.ms + ' ms' : ago(spot.at);
    }
    html += '<li><span class="detail-region">' + esc(PLACES[id] || id) + '</span>';
    html += '<span class="detail-region-state ' + tone + '">' + word + '</span>';
    html += '<span class="detail-region-ms">' + esc(meta) + '</span></li>';
  }
  html += '</ul></article>';
  return html;
}

function incidentsCard(monitor) {
  var html = '<article class="detail-card detail-incidents"><p class="detail-kicker">Latest incidents</p>';
  var items = '';
  var n = 0;
  var i;
  for (i = 0; i < state.log.length; i += 1) {
    var entry = state.log[i];
    if (entry.url !== monitor.url || sampleTone(entry) !== 'down') continue;
    var where = entry.region && PLACES[entry.region] ? PLACES[entry.region] : '';
    items += '<li><span>' + esc(stamp(entry.at)) + (where ? ', ' + esc(where) : '') + '</span><span>' + esc(detailText(entry) || 'Down') + '</span></li>';
    n += 1;
    if (n === 8) break;
  }
  if (!items) {
    html += '<div class="detail-clear"><p class="detail-clear-title">No incidents</p><p>Nothing has been down in the recent checks.</p></div>';
  } else {
    html += '<ul class="detail-downs">' + items + '</ul>';
  }
  html += '</article>';
  return html;
}

function setMonitorHead(name, lede, tone) {
  var titleEl = $('dash-title');
  var ledeEl = $('dash-title-lede');
  var pip = $('dash-pip');
  if (titleEl) titleEl.textContent = name;
  if (ledeEl) ledeEl.textContent = lede;
  document.title = name + ' · atalaya';
  if (!pip) return;
  pip.hidden = !tone;
  pip.className = 'monitor-pip' + (tone ? ' ' + tone : '');
}

export function renderDetail() {
  var pip = $('dash-pip');
  var hash = location.hash.replace(/^#/, '');
  if (hash.indexOf('monitor/') !== 0) {
    if (pip) pip.hidden = true;
    return;
  }
  if (!els.detail) return;
  var id = '';
  try { id = decodeURIComponent(hash.slice(8)); } catch (e) { id = hash.slice(8); }
  if (!state.boardReady) {
    setMonitorHead('Monitor', 'Loading this monitor.', '');
    els.detail.innerHTML = '<p class="detail-quiet">Loading this monitor.</p>';
    return;
  }
  var monitor = findMonitor(id);
  if (!monitor) {
    setMonitorHead('Monitor', 'That monitor is not on your account.', '');
    els.detail.innerHTML = '<p class="detail-quiet">That monitor is not on your account. <a href="#monitors">Back to monitors</a></p>';
    return;
  }
  var live = statusWord(monitor);
  setMonitorHead(monitor.name, kindLabel(monitor.kind) + ' monitor', live.tone);
  var day = windowStats(samplesSince(monitor, 24 * 3600000));
  var week = windowStats(samplesSince(monitor, 7 * 86400000));
  var monthSamples = windowStats(samplesSince(monitor, 30 * 86400000));
  var monthPct = monthSamples.pct;
  var monthNote = monthPct == null ? 'No checks in this window' : hourCount(monthSamples.down);
  if (monitor.checks && monitor.checks.total) {
    var ok = monitor.checks.total - monitor.checks.down;
    if (ok < 0) ok = 0;
    monthPct = (ok / monitor.checks.total) * 100;
    monthNote = monitor.checks.down === 1 ? '1 check down' : monitor.checks.down + ' checks down';
  }
  var bars = hourBars(monitor);
  var barHtml = '';
  var i;
  for (i = 0; i < bars.length; i += 1) {
    var edge = i < 3 ? ' is-start' : (i > 20 ? ' is-end' : '');
    barHtml += '<span class="detail-bar is-' + bars[i].tone + edge + '" tabindex="0">';
    barHtml += '<span class="detail-tip">' + hourTip(bars[i]) + '</span></span>';
  }
  var lastFigure = monitor.last ? ago(monitor.last.at) : 'No check yet';
  var lastNote = 'Checked every ' + intervalLabel(monitor.interval);
  if (monitor.last && monitor.last.ms != null) lastNote += ', reply ' + monitor.last.ms + ' ms';
  var times = day.times;
  var avg = 0;
  var min = 0;
  var max = 0;
  if (times.length) {
    min = times[0].ms;
    max = times[0].ms;
    for (i = 0; i < times.length; i += 1) {
      avg += times[i].ms;
      if (times[i].ms < min) min = times[i].ms;
      if (times[i].ms > max) max = times[i].ms;
    }
    avg = Math.round(avg / times.length);
  }
  var html = '';
  html += '<p class="detail-address"><a href="' + esc(monitor.url) + '" target="_blank" rel="noopener noreferrer">' + esc(monitor.url) + '</a></p>';
  html += '<div class="detail-grid">';
  html += '<article class="detail-card"><p class="detail-kicker">Current status</p><p class="detail-figure ' + live.tone + '">' + esc(live.word) + '</p><p class="detail-note">' + esc(streakText(monitor)) + '</p></article>';
  html += '<article class="detail-card"><p class="detail-kicker">Last check</p><p class="detail-figure">' + esc(lastFigure) + '</p><p class="detail-note">' + esc(lastNote) + '</p></article>';
  html += '<article class="detail-card"><p class="detail-kicker">Last 24 hours</p><div class="detail-bar-row"><span class="detail-bars">' + barHtml + '</span><strong class="' + (day.pct == null ? '' : (day.down ? 'is-down' : 'is-up')) + '">' + esc(pctText(day.pct)) + '</strong></div><p class="detail-note">' + esc(day.pct == null ? 'No checks in this window' : hourCount(day.down)) + '</p></article>';
  html += '</div>';
  html += '<div class="detail-periods">';
  html += periodCard('Last 7 days', week.pct, week.pct == null ? 'No checks in this window' : hourCount(week.down), incidentCount(monitor, 7 * 86400000));
  html += periodCard('Last 30 days', monthPct, monthNote, incidentCount(monitor, 30 * 86400000));
  html += '</div>';
  html += regionsCard(monitor);
  html += '<article class="detail-card detail-chart"><p class="detail-kicker">Reply time, last 24 hours</p>';
  if (times.length) {
    html += replyChart(times, live.tone);
    html += '<div class="detail-metrics">';
    html += metric('Average', avg + ' ms');
    html += metric('Minimum', min + ' ms');
    html += metric('Maximum', max + ' ms');
    html += '</div>';
  } else {
    html += '<p class="detail-quiet">No reply times in the last 24 hours.</p>';
  }
  html += '</article>';
  html += incidentsCard(monitor);
  els.detail.innerHTML = html;
}

export function render() {
  renderSummary();
  renderRows();
  renderRecent();
  renderAlerts();
  renderStatus();
  renderLog();
  renderDetail();
}
