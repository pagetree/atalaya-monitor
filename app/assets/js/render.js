import { INTERVALS, els, state } from './state.js';
import { $, activityStamp, ago, clock, esc, findMonitor, hostFrom, parseUrl, stamp } from './util.js';
import { loadIncidentActivity } from './storage.js?v=20261129';
import { ico } from './icons.js';
import { intervalLabel, sampleTone, toneWord, uptimeText } from './samples.js';

function kindLabel(kind) {
  if (kind === 'api') return 'API';
  if (kind === 'keyword') return 'Keyword';
  if (kind === 'port') return 'Port';
  return 'HTTP';
}

var PLACES = { frankfurt: 'Frankfurt', capetown: 'Cape Town', singapore: 'Singapore', sydney: 'Sydney' };
var PLACE_ZONE = { frankfurt: 'Germany', capetown: 'South Africa', singapore: 'Asia', sydney: 'Australia' };
var HTTP_REASON = {
  400: '400 Bad Request',
  401: '401 Unauthorized',
  403: '403 Forbidden',
  404: '404 Not Found',
  408: '408 Request Timeout',
  429: '429 Too Many Requests',
  500: '500 Internal Server Error',
  502: '502 Bad Gateway',
  503: '503 Service Unavailable',
  504: '504 Gateway Timeout'
};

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

function durationExact(ms) {
  if (ms < 0) ms = 0;
  var sec = Math.floor(ms / 1000);
  var days = Math.floor(sec / 86400);
  var hours = Math.floor((sec % 86400) / 3600);
  var mins = Math.floor((sec % 3600) / 60);
  var secs = sec % 60;
  var parts = [];
  if (days) parts.push(days + 'd');
  if (days || hours) parts.push(hours + 'h');
  parts.push(mins + 'm');
  parts.push(secs + 's');
  return parts.join(' ');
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

function liveCounts() {
  var down = 0;
  var up = 0;
  var slow = 0;
  var paused = 0;
  var waiting = 0;
  var i;
  for (i = 0; i < state.monitors.length; i += 1) {
    var monitor = state.monitors[i];
    if (monitor.paused) {
      paused += 1;
      continue;
    }
    if (!monitor.last) {
      waiting += 1;
      continue;
    }
    var tone = sampleTone(monitor.last);
    if (tone === 'down') down += 1;
    else if (tone === 'slow') slow += 1;
    else if (tone === 'up') up += 1;
    else waiting += 1;
  }
  return { down: down, up: up, slow: slow, paused: paused, waiting: waiting };
}

function monitorLimit() {
  var limit = Number(state.monitorsLimit);
  if (!isFinite(limit) || limit <= 0) limit = 50;
  return Math.floor(limit);
}

function finePct(total, down) {
  if (!total) return null;
  var pct = ((total - down) / total) * 100;
  if (pct < 0) pct = 0;
  if (pct > 100) pct = 100;
  return Math.round(pct * 1000) / 1000;
}

function finePctText(pct) {
  if (pct == null) return 'No checks';
  if (pct >= 100) return '100%';
  var text = pct.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
  return text + '%';
}

function pctTone(pct) {
  if (pct == null) return '';
  if (pct >= 99) return 'is-up';
  if (pct >= 95) return 'is-slow';
  return 'is-down';
}

function mtbfText(hours) {
  if (hours == null || !isFinite(hours)) return 'No data';
  if (hours >= 240) return (hours / 24).toFixed(2) + 'd';
  return hours.toFixed(2) + 'h';
}

function clearPhrase(ms) {
  var totalMin = Math.floor(ms / 60000);
  if (totalMin < 1) return '0m';
  var days = Math.floor(totalMin / 1440);
  var hours = Math.floor((totalMin % 1440) / 60);
  var mins = totalMin % 60;
  if (days) return days + 'd, ' + hours + 'h';
  if (hours) return hours + 'h, ' + mins + 'm';
  return mins + 'm';
}

function dayKey(ms) {
  var d = new Date(ms);
  return d.getFullYear() + ':' + d.getMonth() + ':' + d.getDate();
}

function daySlots(count) {
  var end = new Date();
  end.setHours(0, 0, 0, 0);
  var slots = [];
  var i;
  for (i = count - 1; i >= 0; i -= 1) slots.push(end.getTime() - (i * 86400000));
  return slots;
}

function rowsByDay(rows) {
  var map = {};
  var i;
  for (i = 0; i < rows.length; i += 1) map[dayKey(rows[i].at)] = rows[i];
  return map;
}

function chevron(direction) {
  if (direction === 'wait') {
    return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 8h7"/></svg>';
  }
  var path = direction === 'up' ? 'M4.5 9.5 L8 6 L11.5 9.5' : 'M4.5 6.5 L8 10 L11.5 6.5';
  return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="' + path + '"/></svg>';
}

function statusCard(counts) {
  var answering = counts.up + counts.slow;
  var orb = 'wait';
  var icon = 'down';
  var word = 'Waiting for the first check';
  if (!state.monitors.length) word = 'No monitors yet';
  if (counts.down) {
    orb = 'down';
    icon = 'down';
    word = counts.down === 1 ? '1 monitor is down' : counts.down + ' monitors are down';
  } else if (counts.slow) {
    orb = 'slow';
    icon = 'down';
    word = counts.slow === 1 ? '1 monitor is slow' : counts.slow + ' monitors are slow';
  } else if (answering) {
    orb = 'up';
    icon = 'up';
    word = 'Every live monitor is up';
  } else if (counts.paused && !counts.waiting) {
    icon = 'wait';
    word = 'Every monitor is paused';
  } else {
    icon = 'wait';
  }
  var cells = [
    { n: counts.down, label: 'Down', tone: counts.down ? ' is-down' : '' },
    { n: answering, label: 'Up', tone: answering && !counts.down ? ' is-up' : '' },
    { n: counts.paused, label: 'Paused', tone: '' }
  ];
  if (counts.waiting) cells.push({ n: counts.waiting, label: 'Waiting', tone: '' });
  var html = '<h3>Current status</h3>';
  html += '<div class="kpi-orb is-' + orb + '" role="img" aria-label="' + esc(word) + '">' + chevron(icon) + '</div>';
  html += '<div class="kpi-counts' + (cells.length > 3 ? ' is-wide' : '') + '">';
  var i;
  for (i = 0; i < cells.length; i += 1) {
    html += '<p class="kpi-count' + cells[i].tone + '"><b>' + cells[i].n + '</b><span>' + cells[i].label + '</span></p>';
  }
  html += '</div>';
  var limit = monitorLimit();
  var noun = limit === 1 ? 'monitor' : 'monitors';
  html += '<p class="kpi-using">Using ' + state.monitors.length + ' of ' + limit + ' ' + noun + '.</p>';
  html += '<a class="kpi-more" href="#add"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M3.5 8h9"/></svg>Get more monitors</a>';
  return html;
}

function metricCell(value, label, tone) {
  return '<p class="kpi-metric"><b class="' + tone + '">' + esc(value) + '</b><span>' + esc(label) + '</span></p>';
}

function dayCard(counts) {
  var pulse = state.pulse;
  var pct = pulse ? finePct(pulse.dayTotal, pulse.dayDown) : null;
  var clearFrom = null;
  if (counts.down || counts.slow) clearFrom = 0;
  else if (pulse && pulse.lastDownMs) clearFrom = Math.max(0, Date.now() - pulse.lastDownMs);
  else if (pulse && pulse.firstCheckMs) clearFrom = Math.max(0, Date.now() - pulse.firstCheckMs);
  var clear = clearFrom == null ? 'No checks' : clearPhrase(clearFrom);
  var incidents = pulse ? String(pulse.dayIncidents) : '0';
  var html = '<h3>Last 24 hours</h3><div class="kpi-metrics">';
  html += metricCell(finePctText(pct), 'Overall uptime', pctTone(pct));
  html += metricCell(pulse ? mtbfText(pulse.mtbfHours) : 'No data', 'MTBF', '');
  html += metricCell(clear, 'Without incident', '');
  html += metricCell(incidents, 'Incidents', pulse && pulse.dayIncidents ? 'is-down' : '');
  html += '</div>';
  return html;
}

function sparkSvg(values, tone) {
  var known = [];
  var i;
  for (i = 0; i < values.length; i += 1) {
    if (values[i] != null) known.push(values[i]);
  }
  if (!known.length) return '';
  var min = known[0];
  var max = known[0];
  for (i = 1; i < known.length; i += 1) {
    if (known[i] < min) min = known[i];
    if (known[i] > max) max = known[i];
  }
  if (max - min < 0.4) {
    min = Math.max(0, max - 0.4);
    max = Math.min(100, min + 0.4);
  }
  var w = 200;
  var h = 52;
  var coords = [];
  for (i = 0; i < values.length; i += 1) {
    if (values[i] == null) continue;
    var x = values.length === 1 ? w / 2 : (i / (values.length - 1)) * w;
    var y = 4 + (1 - ((values[i] - min) / (max - min))) * (h - 10);
    coords.push(x.toFixed(1) + ',' + y.toFixed(1));
  }
  var stroke = tone === 'is-down' ? '#c62828' : tone === 'is-slow' ? '#c2410c' : '#0b5d24';
  var line = coords.join(' ');
  var area = '0,' + h + ' ' + line + ' ' + w + ',' + h;
  return '<svg class="kpi-chart" viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true"><polygon points="' + area + '" fill="' + stroke + '" opacity="0.12"/><polyline points="' + line + '" fill="none" stroke="' + stroke + '" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}

function barsSvg(values) {
  var max = 1;
  var i;
  for (i = 0; i < values.length; i += 1) {
    if (values[i] > max) max = values[i];
  }
  var html = '<svg class="kpi-chart kpi-bars" viewBox="0 0 200 52" aria-hidden="true"><line x1="0" y1="48" x2="200" y2="48" stroke="#ececec" stroke-width="1"/>';
  var slot = 200 / values.length;
  for (i = 0; i < values.length; i += 1) {
    var bar = values[i] ? Math.max(8, (values[i] / max) * 34) : 4;
    var x = (i * slot) + ((slot - 14) / 2);
    var fill = values[i] ? '#c62828' : '#e6e6e8';
    html += '<rect x="' + x.toFixed(1) + '" y="' + (48 - bar).toFixed(1) + '" width="14" height="' + bar.toFixed(1) + '" rx="2" fill="' + fill + '"/>';
  }
  html += '</svg>';
  return html;
}

function weekDelta(days) {
  function sum(list) {
    var total = 0;
    var down = 0;
    var i;
    for (i = 0; i < list.length; i += 1) {
      if (!list[i]) continue;
      total += list[i].total;
      down += list[i].down;
    }
    return total ? finePct(total, down) : null;
  }
  var older = sum(days.slice(0, 7));
  var newer = sum(days.slice(7));
  if (older == null || newer == null) return null;
  return Math.round((newer - older) * 10) / 10;
}

function uptimeCard() {
  var pulse = state.pulse;
  var pct = pulse ? finePct(pulse.monthTotal, pulse.monthDown) : null;
  var tone = pctTone(pct);
  var slots = daySlots(14);
  var map = rowsByDay(pulse && pulse.uptimeDays ? pulse.uptimeDays : []);
  var days = [];
  var line = [];
  var i;
  for (i = 0; i < slots.length; i += 1) {
    var row = map[dayKey(slots[i])] || null;
    days.push(row);
    line.push(row && row.total ? finePct(row.total, row.down) : null);
  }
  var delta = weekDelta(days);
  var note = 'Across the last 30 days';
  var noteTone = '';
  if (delta != null) {
    var shown = Math.abs(delta);
    var points = (shown % 1 === 0 ? String(shown) : shown.toFixed(1)) + (shown === 1 ? ' point ' : ' points ');
    if (delta > 0) {
      note = points + 'higher than the previous week';
      noteTone = ' good';
    } else if (delta < 0) {
      note = points + 'lower than the previous week';
      noteTone = ' watch';
    } else {
      note = 'Level with the previous week';
      noteTone = ' good';
    }
  }
  var checks = pulse && pulse.monthTotal ? pulse.monthTotal.toLocaleString('en-US') + ' checks' : 'No checks yet';
  var valueClass = pct == null ? ' is-empty' : (tone ? ' ' + tone : '');
  var html = '<h3>Uptime</h3>';
  html += '<p class="kpi-figure"><span class="kpi-value' + valueClass + '">' + esc(finePctText(pct)) + '</span></p>';
  html += '<p class="kpi-delta' + noteTone + '">' + esc(note) + '</p>';
  html += sparkSvg(line, tone);
  html += '<p class="kpi-foot">' + esc(checks) + '</p>';
  return html;
}

function incidentCard(counts) {
  var pulse = state.pulse;
  var open = counts.down + counts.slow;
  var today = pulse ? pulse.openedToday : 0;
  var todayText = today === 0 ? 'None started today' : (today === 1 ? '1 started today' : today + ' started today');
  var slots = daySlots(7);
  var map = rowsByDay(pulse && pulse.incidentDays ? pulse.incidentDays : []);
  var bars = [];
  var i;
  for (i = 0; i < slots.length; i += 1) {
    var row = map[dayKey(slots[i])];
    bars.push(row ? row.incidents : 0);
  }
  var month = pulse ? pulse.monthIncidents : 0;
  var monthText = month === 1 ? '1 in the last 30 days' : month + ' in the last 30 days';
  var html = '<h3>Incidents</h3>';
  html += '<p class="kpi-figure"><span class="kpi-value' + (open ? ' is-down' : '') + '">' + open + '</span><span class="kpi-unit">open</span></p>';
  html += '<p class="kpi-delta' + (today ? ' watch' : ' good') + '">' + esc(todayText) + '</p>';
  html += barsSvg(bars);
  html += '<p class="kpi-foot"><a href="#incidents">' + esc(monthText) + '</a></p>';
  return html;
}

function renderKpis() {
  var status = $('kpi-status');
  var day = $('kpi-day');
  var uptime = $('kpi-uptime');
  var incidents = $('kpi-incidents');
  if (!status || !day || !uptime || !incidents) return;
  var counts = liveCounts();
  status.innerHTML = statusCard(counts);
  day.innerHTML = dayCard(counts);
  uptime.innerHTML = uptimeCard();
  incidents.innerHTML = incidentCard(counts);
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

function incidentCause(url, started, ended, tone) {
  var best = null;
  var i;
  for (i = 0; i < state.log.length; i += 1) {
    var entry = state.log[i];
    if (entry.url !== url) continue;
    if (entry.at < started) continue;
    if (ended != null && entry.at > ended) continue;
    var entryTone = sampleTone(entry);
    if (entryTone !== 'down' && entryTone !== 'slow') continue;
    best = entry;
    break;
  }
  if (best) {
    var text = detailText(best);
    if (text) return text;
  }
  if (tone === 'slow') return 'Slow response';
  return 'Service down';
}

function collectIncidents() {
  var list = [];
  var i;
  for (i = 0; i < state.monitors.length; i += 1) {
    var monitor = state.monitors[i];
    var samples = (monitor.samples || []).slice().sort(function (a, b) { return a.at - b.at; });
    var open = null;
    var j;
    for (j = 0; j < samples.length; j += 1) {
      var sample = samples[j];
      var tone = sampleTone(sample);
      var bad = tone === 'down' || tone === 'slow';
      if (bad && !open) {
        open = {
          id: monitor.id,
          name: monitor.name,
          url: monitor.url,
          kind: monitor.kind,
          regions: monitor.regions || [],
          started: sample.at,
          resolved: null,
          tone: tone
        };
      } else if (bad && open) {
        if (tone === 'down') open.tone = 'down';
      } else if (!bad && open) {
        open.resolved = sample.at;
        open.cause = incidentCause(monitor.url, open.started, open.resolved, open.tone);
        list.push(open);
        open = null;
      }
    }
    if (open) {
      open.cause = incidentCause(monitor.url, open.started, null, open.tone);
      list.push(open);
    }
  }
  list.sort(function (a, b) { return b.started - a.started; });
  return list;
}

function syncIncidentMonitorFilter(incidents) {
  var select = $('incident-monitor');
  if (!select) return;
  var seen = {};
  var options = [{ id: 'all', name: 'All monitors' }];
  var i;
  for (i = 0; i < incidents.length; i += 1) {
    var row = incidents[i];
    if (seen[row.id]) continue;
    seen[row.id] = 1;
    options.push({ id: row.id, name: row.name });
  }
  options.sort(function (a, b) {
    if (a.id === 'all') return -1;
    if (b.id === 'all') return 1;
    return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1;
  });
  var current = state.incidentMonitor || 'all';
  var html = '';
  var stillThere = false;
  for (i = 0; i < options.length; i += 1) {
    if (options[i].id === current) stillThere = true;
    html += '<option value="' + esc(options[i].id) + '"' + (options[i].id === current ? ' selected' : '') + '>' + esc(options[i].name) + '</option>';
  }
  select.innerHTML = html;
  if (!stillThere) {
    state.incidentMonitor = 'all';
    select.value = 'all';
  }
}

export function renderAlerts() {
  if (!els.alerts) return;
  var statusSelect = $('incident-status');
  if (statusSelect && statusSelect.value !== state.incidentStatus) {
    statusSelect.value = state.incidentStatus || 'all';
  }
  var incidents = collectIncidents();
  syncIncidentMonitorFilter(incidents);
  var statusFilter = state.incidentStatus || 'all';
  var monitorFilter = state.incidentMonitor || 'all';
  var visibility = state.statusPublic ? 'Public' : 'Private';
  var html = '';
  var shown = 0;
  var i;
  for (i = 0; i < incidents.length; i += 1) {
    var row = incidents[i];
    var ongoing = row.resolved == null;
    if (statusFilter === 'ongoing' && !ongoing) continue;
    if (statusFilter === 'resolved' && ongoing) continue;
    if (monitorFilter !== 'all' && row.id !== monitorFilter) continue;
    var end = ongoing ? Date.now() : row.resolved;
    var span = end - row.started;
    if (span < 0) span = 0;
    var pill = ongoing
      ? '<span class="pill pill-ongoing"><span class="dot" aria-hidden="true"></span>Ongoing</span>'
      : '<span class="pill pill-resolved"><span class="dot" aria-hidden="true"></span>Resolved</span>';
    var rowTone = ongoing
      ? (row.tone === 'slow' ? 'is-slow' : 'is-down')
      : 'is-up';
    var path = '#incident/' + encodeURIComponent(row.id) + '/' + row.started;
    html += '<tr class="incident-row tone-row ' + rowTone + '" data-href="' + esc(path) + '" tabindex="0">';
    html += '<td class="status" data-label="Status">' + pill + '</td>';
    html += '<td data-label="Monitor"><a class="name" href="' + esc(path) + '">' + esc(row.name) + '</a></td>';
    html += '<td data-label="Root Cause"><a class="incident-cause" href="' + esc(path) + '">' + esc(row.cause || 'Service down') + '</a></td>';
    html += '<td class="muted" data-label="Comments">—</td>';
    html += '<td class="when" data-label="Started">' + esc(stamp(row.started)) + '</td>';
    html += '<td class="when" data-label="Resolved">' + (ongoing ? '—' : esc(stamp(row.resolved))) + '</td>';
    html += '<td data-label="Duration">' + esc(durationPhrase(span)) + '</td>';
    html += '<td data-label="Visibility">' + esc(visibility) + '</td>';
    html += '</tr>';
    shown += 1;
    if (shown === 100) break;
  }
  els.alerts.innerHTML = html || '<tr class="is-empty"><td colspan="8"><span class="empty">' + ico('empty') + 'No incidents yet.</span></td></tr>';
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

function syncLogMonitorFilter(entries) {
  var select = $('log-monitor');
  if (!select) return;
  var seen = {};
  var options = [{ id: 'all', name: 'All monitors' }];
  var i;
  for (i = 0; i < entries.length; i += 1) {
    var entry = entries[i];
    var key = entry.url || entry.name;
    if (!key || seen[key]) continue;
    seen[key] = 1;
    options.push({ id: key, name: entry.name || key });
  }
  options.sort(function (a, b) {
    if (a.id === 'all') return -1;
    if (b.id === 'all') return 1;
    return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1;
  });
  var current = state.logMonitor || 'all';
  var html = '';
  var stillThere = false;
  for (i = 0; i < options.length; i += 1) {
    if (options[i].id === current) stillThere = true;
    html += '<option value="' + esc(options[i].id) + '"' + (options[i].id === current ? ' selected' : '') + '>' + esc(options[i].name) + '</option>';
  }
  select.innerHTML = html;
  if (!stillThere) {
    state.logMonitor = 'all';
    select.value = 'all';
  }
}

function syncLogPager(total, page, pageSize) {
  var pager = $('log-pager');
  var meta = $('log-pager-meta');
  var prev = $('log-prev');
  var next = $('log-next');
  if (!pager || !meta || !prev || !next) return;
  if (!total) {
    pager.hidden = true;
    return;
  }
  var pages = Math.max(1, Math.ceil(total / pageSize));
  if (page > pages) page = pages;
  if (page < 1) page = 1;
  state.logPage = page;
  var from = (page - 1) * pageSize + 1;
  var to = Math.min(page * pageSize, total);
  meta.textContent = from + '–' + to + ' of ' + total;
  prev.disabled = page <= 1;
  next.disabled = page >= pages;
  pager.hidden = false;
}

export function renderLog() {
  if (!els.logRows) return;
  var resultSelect = $('log-result');
  if (resultSelect && resultSelect.value !== state.logResult) {
    resultSelect.value = state.logResult || 'all';
  }
  syncLogMonitorFilter(state.log);
  if (!state.log.length) {
    els.logRows.innerHTML = '<tr class="is-empty"><td colspan="4"><span class="empty">' + ico('empty') + 'No checks yet. They show up here after the first check finishes.</span></td></tr>';
    syncLogPager(0, 1, state.logPageSize || 25);
    return;
  }
  var resultFilter = state.logResult || 'all';
  var monitorFilter = state.logMonitor || 'all';
  var filtered = [];
  var i;
  for (i = 0; i < state.log.length; i += 1) {
    var entry = state.log[i];
    var logTone = sampleTone(entry);
    if (resultFilter !== 'all' && logTone !== resultFilter) continue;
    if (monitorFilter !== 'all') {
      var key = entry.url || entry.name;
      if (key !== monitorFilter) continue;
    }
    filtered.push(entry);
  }
  var pageSize = state.logPageSize || 25;
  var pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  var page = state.logPage || 1;
  if (page > pages) page = pages;
  if (page < 1) page = 1;
  state.logPage = page;
  var start = (page - 1) * pageSize;
  var slice = filtered.slice(start, start + pageSize);
  if (!filtered.length) {
    els.logRows.innerHTML = '<tr class="is-empty"><td colspan="4"><span class="empty">' + ico('empty') + 'No checks match these filters.</span></td></tr>';
    syncLogPager(0, 1, pageSize);
    return;
  }
  var html = '';
  for (i = 0; i < slice.length; i += 1) {
    var row = slice[i];
    var tone = sampleTone(row);
    var rowTone = tone === 'up' ? 'is-up' : tone === 'down' ? 'is-down' : tone === 'slow' ? 'is-slow' : 'is-wait';
    var pill = tone === 'up' ? 'pill-up' : tone === 'down' ? 'pill-down' : tone === 'slow' ? 'pill-slow' : 'pill-wait';
    var word = tone === 'up' ? 'Up' : tone === 'down' ? 'Down' : tone === 'slow' ? 'Slow' : (row.state || 'Waiting');
    var href = parseUrl(row.url);
    var name = href
      ? '<a class="name" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(row.name) + '</a>'
      : '<span class="name">' + esc(row.name) + '</span>';
    html += '<tr class="log-row tone-row ' + rowTone + '">';
    html += '<td class="when" data-label="When">' + esc(stamp(row.at)) + '</td>';
    html += '<td class="monitor" data-label="Monitor">' + name + (row.url ? '<span class="url">' + esc(row.url) + '</span>' : '') + '</td>';
    html += '<td class="status" data-label="Result"><span class="pill ' + pill + '"><span class="dot" aria-hidden="true"></span>' + esc(word) + '</span></td>';
    html += '<td class="detail" data-label="Detail">' + esc(detailText(row)) + '</td>';
    html += '</tr>';
  }
  els.logRows.innerHTML = html;
  syncLogPager(filtered.length, page, pageSize);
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

function findIncident(monitorId, started) {
  var startedAt = Number(started);
  if (!monitorId || !isFinite(startedAt)) return null;
  var list = collectIncidents();
  var i;
  for (i = 0; i < list.length; i += 1) {
    if (list[i].id === monitorId && list[i].started === startedAt) return list[i];
  }
  return null;
}

function incidentEvents(incident) {
  var end = incident.resolved == null ? Date.now() : incident.resolved;
  var items = [];
  var i;
  for (i = 0; i < state.log.length; i += 1) {
    var entry = state.log[i];
    if (entry.url !== incident.url) continue;
    if (entry.at < incident.started || entry.at > end) continue;
    items.push(entry);
  }
  items.sort(function (a, b) { return a.at - b.at; });
  return items;
}

function fillRegionFacts(target, facts) {
  if (target.code == null && facts.code != null) target.code = facts.code;
  if (target.ms == null && facts.ms != null) target.ms = facts.ms;
  if (!target.note && facts.note) target.note = facts.note;
  if (!target.reason && facts.reason) target.reason = facts.reason;
}

function rememberRegion(map, region, tone, at, facts) {
  if (!region || (tone !== 'down' && tone !== 'slow')) return;
  facts = facts || {};
  var prev = map[region];
  if (!prev) {
    map[region] = { region: region, tone: tone, at: at, code: facts.code, ms: facts.ms, note: facts.note || '', reason: facts.reason || '' };
    return;
  }
  var worse = tone === 'down' && prev.tone !== 'down';
  var earlier = at < prev.at;
  if (worse || (earlier && tone === prev.tone)) {
    var next = {
      region: region,
      tone: worse ? 'down' : prev.tone,
      at: earlier ? at : prev.at,
      code: facts.code != null ? facts.code : prev.code,
      ms: facts.ms != null ? facts.ms : prev.ms,
      note: facts.note || prev.note || '',
      reason: facts.reason || prev.reason || ''
    };
    if (facts.code == null) next.code = prev.code;
    if (facts.ms == null) next.ms = prev.ms;
    map[region] = next;
    return;
  }
  fillRegionFacts(prev, facts);
}

function regionTook(ms) {
  if (ms == null) return '';
  if (ms >= 1000) {
    var sec = Math.round(ms / 100) / 10;
    return (sec % 1 === 0 ? String(sec) : sec.toFixed(1)) + ' s';
  }
  return ms + ' ms';
}

function regionStory(hit) {
  var took = regionTook(hit.ms);
  if (hit.tone === 'slow') {
    if (hit.code != null && took) return 'HTTP ' + hit.code + ' came back in ' + took + ', past the 2 second warning.';
    if (hit.code != null) return 'HTTP ' + hit.code + ' came back past the 2 second warning.';
    if (took) return 'The reply took ' + took + ', past the 2 second warning.';
    return 'The reply was past the 2 second warning.';
  }
  if (hit.note === 'timed out') return 'The request timed out before a reply.';
  if (hit.note === 'no response') return 'No reply came back from this region.';
  if (hit.note === 'closed') return 'The port did not open.';
  if (hit.note === 'phrase missing') return 'The page loaded, but the keyword was missing.';
  if (hit.note === 'excluded') return 'The status code is on the exclude list.';
  if (hit.code != null) {
    var named = HTTP_REASON[hit.code] || ('HTTP ' + hit.code);
    return took ? named + '. The reply took ' + took + '.' : named + '.';
  }
  if (hit.reason && hit.reason !== 'Slow response') return hit.reason + '.';
  return 'This region reported the incident.';
}

function incidentRegions(incident, events) {
  var map = {};
  var i;
  for (i = 0; i < events.length; i += 1) {
    var entry = events[i];
    rememberRegion(map, entry.region, sampleTone(entry), entry.at, {
      code: entry.code,
      ms: entry.ms,
      note: entry.note || ''
    });
  }
  if (state.activityKey === activityKey(incident) && state.activityItems) {
    for (i = 0; i < state.activityItems.length; i += 1) {
      var item = state.activityItems[i];
      if (!item || !item.region || item.status) continue;
      var slow = item.title && item.title.indexOf('Slow response') === 0;
      var reason = item.title || '';
      var cut = reason.indexOf(' detected by ');
      if (cut < 0) cut = reason.indexOf(' confirmed by ');
      if (cut > 0) reason = reason.slice(0, cut);
      rememberRegion(map, item.region, slow ? 'slow' : 'down', item.at, {
        code: item.response && item.response.status != null ? item.response.status : null,
        reason: reason
      });
    }
  }
  var rows = [];
  var id;
  for (id in map) {
    if (!Object.prototype.hasOwnProperty.call(map, id)) continue;
    var hit = map[id];
    rows.push({
      id: id,
      label: PLACES[id] || id,
      zone: PLACE_ZONE[id] || '',
      tone: hit.tone,
      word: hit.tone === 'slow' ? 'Slow' : 'Down',
      story: regionStory(hit),
      when: activityStamp(hit.at),
      at: hit.at
    });
  }
  rows.sort(function (a, b) { return a.at - b.at; });
  return rows;
}

function activityKey(incident) {
  return incident.id + ':' + incident.started + ':' + (incident.resolved == null ? '' : incident.resolved);
}

function ensureIncidentActivity(incident) {
  var key = activityKey(incident);
  var same = state.activityKey === key;
  var fresh = same && state.activityAt && (Date.now() - state.activityAt < 15000);
  if (fresh || state.activityLoadingKey === key) return;
  var keep = same && Array.isArray(state.activityItems);
  state.activityKey = key;
  state.activityLoadingKey = key;
  if (!keep) {
    state.activityItems = null;
    state.activityError = '';
    state.activityPick = 0;
    state.exchangeRequest = 'url';
    state.exchangeResponse = 'body';
  }
  loadIncidentActivity(incident.id, incident.started, incident.resolved).then(function (data) {
    if (state.activityKey !== key) return;
    state.activityLoadingKey = '';
    state.activityAt = Date.now();
    if (!data || !data.ok || !Array.isArray(data.activity)) {
      if (!keep) {
        state.activityItems = [];
        state.activityError = (data && data.error) || 'The activity log could not be loaded.';
      }
    } else {
      state.activityItems = data.activity;
      state.activityError = '';
      if (!keep || state.activityPick >= data.activity.length) state.activityPick = defaultActivityPick(data.activity);
    }
    renderIncidentDetail();
  });
}

function defaultActivityPick(items) {
  var i;
  for (i = 0; i < items.length; i += 1) {
    if (items[i] && items[i].request && items[i].request.url) return i;
  }
  return 0;
}

function activityPick() {
  var items = state.activityItems || [];
  var pick = state.activityPick || 0;
  if (pick < 0 || pick >= items.length) return 0;
  return pick;
}

function pickedActivity() {
  var items = state.activityItems || [];
  if (!items.length) return null;
  return items[activityPick()] || null;
}

function headerBlock(headers) {
  var keys = headers ? Object.keys(headers) : [];
  if (!keys.length) return 'No headers were kept for this check.';
  var lines = [];
  var i;
  for (i = 0; i < keys.length; i += 1) lines.push(keys[i] + ': ' + headers[keys[i]]);
  return lines.join('\n');
}

export function exchangePlain(pane) {
  var item = pickedActivity();
  if (pane === 'request') {
    var request = item && item.request;
    if (!request || !request.url) return 'No request was kept for this line.';
    if ((state.exchangeRequest || 'url') === 'headers') return headerBlock(request.headers);
    return (request.method || 'GET') + ' ' + request.url;
  }
  var response = item && item.response;
  if (!response) return 'No response was kept for this line.';
  if ((state.exchangeResponse || 'body') === 'headers') return headerBlock(response.headers);
  var lines = [];
  if (response.status != null) lines.push('HTTP ' + response.status);
  if (!response.kept) {
    lines.push('The response body was not kept for this check.');
  } else if (!response.body) {
    lines.push(response.status == null ? 'No response came back.' : 'The response had no body.');
  } else {
    if (lines.length) lines.push('');
    lines.push(response.body);
  }
  return lines.join('\n');
}

export function downloadableExchange() {
  var item = pickedActivity();
  return !!(item && item.response && item.response.body);
}

function exchangeCard(pane) {
  var responsePane = pane === 'response';
  var label = responsePane ? 'Response' : 'Request';
  var current = responsePane ? (state.exchangeResponse || 'body') : (state.exchangeRequest || 'url');
  var tabs = responsePane ? [['body', 'Body'], ['headers', 'Headers']] : [['url', 'URL'], ['headers', 'Headers']];
  var html = '<article class="detail-card exchange-card">';
  html += '<div class="exchange-head"><p class="detail-kicker">' + label + '</p><div class="exchange-tabs" role="tablist">';
  var i;
  for (i = 0; i < tabs.length; i += 1) {
    var on = tabs[i][0] === current ? ' is-on' : '';
    html += '<button type="button" class="exchange-tab' + on + '" data-action="exchange-tab" data-pane="' + pane + '" data-tab="' + tabs[i][0] + '">' + tabs[i][1] + '</button>';
  }
  html += '</div></div>';
  html += '<div class="exchange-well"><button type="button" class="exchange-copy" data-action="copy-exchange" data-pane="' + pane + '">Copy</button>';
  html += '<pre>' + esc(exchangePlain(pane)) + '</pre></div></article>';
  return html;
}

function activityCard(incident) {
  ensureIncidentActivity(incident);
  var html = '<article class="detail-card"><p class="detail-kicker">Activity log</p>';
  if (state.activityError) {
    html += '<p class="detail-quiet">' + esc(state.activityError) + '</p></article>';
    return html;
  }
  if (!state.activityItems) {
    html += '<p class="detail-quiet">Loading the activity log.</p></article>';
    return html;
  }
  if (!state.activityItems.length) {
    html += '<div class="detail-clear"><p class="detail-clear-title">No activity yet</p><p>Checks for this window will show here.</p></div></article>';
    return html;
  }
  html += '<ul class="activity-log">';
  var i;
  for (i = 0; i < state.activityItems.length; i += 1) {
    var item = state.activityItems[i];
    var when = new Date(item.at);
    var iso = isNaN(when.getTime()) ? '' : when.toISOString();
    var on = i === activityPick() ? ' is-on' : '';
    html += '<li><button type="button" class="activity-log-hit' + on + '" data-action="activity-pick" data-pick="' + i + '">';
    html += '<p class="activity-log-title">' + esc(item.title || '') + '</p>';
    if (item.status) {
      var failed = String(item.status).toUpperCase() === 'FAILED';
      html += '<p class="activity-log-status' + (failed ? ' is-failed' : '') + '">' + esc(String(item.status).toUpperCase()) + '</p>';
    }
    html += '<time datetime="' + esc(iso) + '">' + esc(activityStamp(item.at)) + '</time></button></li>';
  }
  html += '</ul></article>';
  return html;
}

export function renderIncidentDetail() {
  var hash = location.hash.replace(/^#/, '');
  if (hash.indexOf('incident/') !== 0) return;
  if (!els.incidentDetail) return;
  var raw = hash.slice(9);
  var slash = raw.indexOf('/');
  var monitorId = '';
  var startedRaw = '';
  if (slash === -1) {
    monitorId = raw;
  } else {
    try { monitorId = decodeURIComponent(raw.slice(0, slash)); } catch (e) { monitorId = raw.slice(0, slash); }
    startedRaw = raw.slice(slash + 1);
  }
  if (!state.boardReady) {
    setMonitorHead('Incident', 'Loading this incident.', '');
    els.incidentDetail.innerHTML = '<p class="detail-quiet">Loading this incident.</p>';
    return;
  }
  var incident = findIncident(monitorId, startedRaw);
  if (!incident) {
    setMonitorHead('Incident', 'That incident is not on this board.', '');
    els.incidentDetail.innerHTML = '<p class="detail-quiet">That incident is not on this board. <a href="#incidents">Back to incidents</a></p>';
    return;
  }
  var ongoing = incident.resolved == null;
  var end = ongoing ? Date.now() : incident.resolved;
  var span = end - incident.started;
  if (span < 0) span = 0;
  var tone = ongoing ? 'is-down' : 'is-up';
  var title = (ongoing ? 'Ongoing' : 'Resolved') + ' incident on ' + (hostFrom(incident.url) || incident.name);
  var lede = kindLabel(incident.kind) + ' · ' + incident.url;
  setMonitorHead(title, lede, tone);
  var events = incidentEvents(incident);
  var regions = incidentRegions(incident, events);
  var visibility = state.statusPublic ? 'Public' : 'Private';
  var html = '';
  var i;
  html += '<div class="incident-top">';
  html += '<a class="incident-back" href="#incidents"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3L5 8l5 5M5 8h8"/></svg>Incidents</a>';
  html += '<div class="incident-actions">';
  html += '<a class="act" href="#monitor/' + encodeURIComponent(incident.id) + '"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h12"/></svg>Go to monitor</a>';
  if (downloadableExchange()) html += '<button type="button" class="act" data-action="download-response">Download response</button>';
  html += '</div></div>';
  html += '<div class="incident-layout">';
  html += '<div class="incident-main">';
  html += '<article class="detail-card incident-cause-card"><p class="detail-kicker">Root cause</p><p class="detail-figure ' + (ongoing ? 'is-down' : 'is-up') + '">' + esc(incident.cause || 'Service down') + '</p></article>';
  html += '<div class="incident-pair">';
  html += '<article class="detail-card"><p class="detail-kicker">Status</p><p class="detail-figure ' + (ongoing ? 'is-down' : 'is-up') + '">' + (ongoing ? 'Ongoing' : 'Resolved') + '</p><p class="detail-note">Started ' + esc(stamp(incident.started)) + (ongoing ? '' : '. Resolved ' + esc(stamp(incident.resolved))) + '</p></article>';
  html += '<article class="detail-card"><p class="detail-kicker">Duration</p><p class="detail-figure">' + esc(durationExact(span)) + '</p><p class="detail-note">' + esc(durationPhrase(span)) + (ongoing ? ' so far' : ' total') + '</p></article>';
  html += '</div>';
  html += '<article class="detail-card detail-regions incident-regions"><p class="detail-kicker">Regions</p>';
  if (!regions.length) {
    html += '<p class="detail-quiet">' + (state.activityItems ? 'No region reported this incident.' : 'Loading regions.') + '</p>';
  } else {
    html += '<ul>';
    for (i = 0; i < regions.length; i += 1) {
      var region = regions[i];
      var regionTone = region.tone === 'down' ? 'is-down' : 'is-slow';
      html += '<li class="incident-region">';
      html += '<div class="incident-region-top"><p class="incident-region-place">' + esc(region.label);
      if (region.zone) html += '<span>' + esc(region.zone) + '</span>';
      html += '</p><p class="incident-region-state ' + regionTone + '">' + esc(region.word) + '</p></div>';
      html += '<p class="incident-region-story">' + esc(region.story) + '</p>';
      html += '<p class="incident-region-when">' + esc(region.when) + '</p></li>';
    }
    html += '</ul>';
  }
  html += '</article>';
  html += activityCard(incident);
  html += '<article class="detail-card"><p class="detail-kicker">Comments</p><div class="detail-clear"><p class="detail-clear-title">No comments</p><p>Notes on this incident will show here.</p></div></article>';
  html += '</div>';
  html += '<aside class="incident-side">';
  html += exchangeCard('request');
  html += exchangeCard('response');
  html += '<article class="detail-card"><p class="detail-kicker">Monitor</p><p class="incident-side-title">' + esc(incident.name) + '</p><p class="detail-note"><a href="' + esc(incident.url) + '" target="_blank" rel="noopener noreferrer">' + esc(incident.url) + '</a></p><p class="detail-note">' + esc(kindLabel(incident.kind)) + ' · Visibility ' + esc(visibility) + '</p></article>';
  html += '<article class="detail-card"><p class="detail-kicker">Timeline</p><dl class="incident-facts">';
  html += '<div><dt>Started</dt><dd>' + esc(stamp(incident.started)) + '</dd></div>';
  html += '<div><dt>Resolved</dt><dd>' + (ongoing ? 'Still open' : esc(stamp(incident.resolved))) + '</dd></div>';
  html += '<div><dt>Duration</dt><dd>' + esc(durationExact(span)) + '</dd></div>';
  html += '</dl></article>';
  html += '</aside></div>';
  els.incidentDetail.innerHTML = html;
}

export function renderDetail() {
  var pip = $('dash-pip');
  var hash = location.hash.replace(/^#/, '');
  if (hash.indexOf('monitor/') !== 0) {
    if (pip && hash.indexOf('incident/') !== 0) pip.hidden = true;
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
  renderKpis();
  renderSummary();
  renderRows();
  renderRecent();
  renderAlerts();
  renderStatus();
  renderLog();
  renderDetail();
  renderIncidentDetail();
}
