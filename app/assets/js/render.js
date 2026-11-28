import { INTERVALS, els, state } from './state.js';
import { $, clock, esc, hostFrom, parseUrl, stamp } from './util.js';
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
    if (q && (m.name + ' ' + m.url).toLowerCase().indexOf(q) === -1) continue;
    rows.push({ m: m, index: i });
  }
  rows.sort(function (a, b) {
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
  els.count.textContent = 'Monitors (' + state.monitors.length + ')';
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
    for (i = 0; i < rows.length; i += 1) {
      var m = rows[i].m;
      var removeLabel = state.pendingRemove === m.id ? 'Confirm remove' : 'Remove';
      var pauseLabel = m.paused ? 'Resume' : 'Pause';
      var editing = state.editId === m.id;
      var open = state.moreId === m.id;
      var custom = m.name && m.name !== hostFrom(m.url);
      var title = custom ? m.name : m.url;
      var uptime = uptimeText(m);
      var cardTone = '';
      if (!m.paused && m.last) {
        var live = sampleTone(m.last);
        if (live === 'down' || live === 'slow') cardTone = ' is-' + live;
      }
      html += '<article class="monitor-card' + cardTone + (editing ? ' is-editing' : '') + '">';
      html += '<span class="monitor-pip ' + pipClass(m) + '" aria-hidden="true"></span>';
      html += '<div class="monitor-id">';
      html += '<a class="monitor-title" id="monitor-' + esc(m.id) + '" href="' + esc(m.url) + '" target="_blank" rel="noopener noreferrer">' + esc(title) + '</a>';
      html += '<p class="monitor-meta">';
      if (custom) html += '<span class="monitor-host">' + esc(m.url) + '</span>';
      html += '<span class="monitor-kind">' + kindLabel(m.kind) + '</span>';
      html += '<span class="monitor-streak">' + esc(streakText(m)) + '</span>';
      html += '</p></div>';
      html += '<div class="monitor-side">';
      if (editing) {
        html += '<label class="monitor-name">Name<input id="edit-name-' + esc(m.id) + '" value="' + esc(m.name) + '" maxlength="80"></label>';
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
  if (focusId && (focusId.indexOf('edit-name-') === 0 || focusId.indexOf('check-') === 0 || focusId.indexOf('pause-') === 0 || focusId.indexOf('remove-') === 0 || focusId.indexOf('more-') === 0)) {
    var again = $(focusId);
    if (again) again.focus();
  }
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

export function render() {
  renderSummary();
  renderRows();
  renderRecent();
  renderAlerts();
  renderStatus();
  renderLog();
}
