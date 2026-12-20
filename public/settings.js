const el = id => document.getElementById(id);
const buttons = [...document.querySelectorAll('[data-action]')];
const phone = location.pathname === '/phone/settings';
const navigation = [...document.querySelectorAll('nav a')];
function navigate() {
  const active = navigation.find(link => link.hash === location.hash) || navigation[0];
  for (const link of navigation) {
    if (link === active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  for (const panel of document.querySelectorAll('[data-page]')) panel.hidden = panel.dataset.page !== active.hash.slice(1);
  document.title = `${active.textContent} · Device settings · Glancivo`;
  el('page-title').textContent = active.textContent;
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', navigate);
navigate();
let ended = false;
if (phone) {
  el('dashboard-link').hidden = true;
  el('account-hint').textContent = 'Manage signed-in accounts on your paired computer.';
  el('phone-end').hidden = false;
  el('phone-end').onclick = async () => {
    el('phone-end').disabled = true;
    try {
      const r = await fetch('/phone/end', {method:'POST',referrerPolicy:'same-origin', credentials:'same-origin', headers:{'X-Meter-Dashboard':'1'}});
      if (!r.ok && r.status !== 403) throw Error();
      ended = true; layouts.clear(); panels = []; render(); el('phone-end').hidden = true;
      el('link').textContent = 'Disconnected'; el('feedback').textContent = 'Phone access ended. Scan a new code on the display to reconnect.';
    } catch { el('phone-end').disabled = false; el('feedback').hidden = false; el('feedback').textContent = 'Could not end access. Please retry.'; }
  };
}
function expired(r) {
  if (phone && r.status === 403) { ended = true; layouts.clear(); panels = []; render(); location.replace('/phone'); return true; }
  return false;
}
let panels = [], selected = '', edited = false, sending = false;
// Only the editor sees the draft. Other controls use confirmed panel state.
const layouts = new Map(), layoutErrors = new Set();
window.addEventListener('beforeunload', e => {
  if ([...layouts.values()].some(q => q.posting || q.desired !== q.sent)) {
    e.preventDefault(); e.returnValue = true;
  }
});
const current = () => panels.find(d => d.id === selected);
const github = d => d?.github && ['off','username','missing','signin','pending','connected','cached','error','denied','expired','loading'].includes(d.github.state) ? d.github : null;
const connected = d => ['connected','cached'].includes(github(d)?.state);
const githubKeys = 'ahvmnpigtdloxc';
const harnessKeys = 'rbAFBRPSHMCT';
const expanded = d => [5,6,7,8,9].includes(d?.widgets);
const clockKeys = d => [6,7,8,9].includes(d?.widgets) ? 'DWK' : '';
const sourceGroups = [['agents','AI Agents','EIJL'],['grafana','Grafana','GQ'],['trello','Trello','UV'],['azure','Azure','N'],['aws','AWS','O']];
const sourceKeys = 'EIJLGQUVNO';
const widgetKeys = d => expanded(d) ? harnessKeys + (github(d) ? githubKeys : '') + clockKeys(d) + ([7,8,9].includes(d?.widgets) ? sourceKeys.replace('Q', metricKeysFor(d)) : '') + 'z' : github(d) ? 'rbpvi' : 'rb';
const validPages = d => typeof d?.pages === 'string' && d.pages.length > 0 &&
  [...d.pages].every(key => widgetKeys(d).includes(key)) && new Set(d.pages).size === d.pages.length && /[rb]/.test(d.pages);
const tileNames = {r:'Usage rings', b:'Usage bars', s:'Settings', p:'Pull requests', v:'Review requests', i:'Assigned issues',
  a:'Actions', h:'PR health', m:'Merge ready', n:'Notifications', g:'Contribution graph', c:'Coding streak',
  t:'Today activity', o:'Repository stats', l:'Latest release', d:'Dependabot', x:'Code changes',
  A:'Agent status', F:'Quota forecast', B:'Burn rate', R:'Reset countdown', P:'Usage pace', S:'Active sessions',
  H:'Usage history', M:'Multi-account', C:'Provider comparison', T:'Activity heatmap', z:'System monitor'};
Object.assign(tileNames,{E:'Active agents',I:'Waiting for input',J:'Completed tasks',L:'Tool activity',G:'Firing alerts',Q:'Prometheus metric',U:'Due today',V:'Next deadline',N:'Azure monthly cost',O:'AWS monthly cost'});
Object.assign(tileNames,{D:'Today',W:'This week',K:'Daily target'});
const category = key => metricKeys.includes(key) ? 'GRAFANA' : sourceGroups.find(group => group[2].includes(key))?.[1].toUpperCase() || ('DWK'.includes(key) ? 'CLOCKODO' : githubKeys.includes(key) ? 'GITHUB' : key === 'z' || key === 's' ? 'SYSTEM' : 'HARNESS');
// Browse the last confirmed layout locally. Previewing never sends a display command.
let previewLayout = '', previewIndex = 0;
function previewPage(delta) {
  if (!previewLayout) return;
  const count = previewLayout.length;
  previewIndex = (previewIndex + delta + count) % count;
  const key = previewLayout[previewIndex];
  el('preview-frame').dataset.key = key;
  el('preview-frame').dataset.metricTile = String(metricKeys.includes(key));
  el('preview-name').textContent = widgetName(key);
  el('preview-index').textContent = `${previewIndex + 1} / ${count}`;
}
el('preview-prev').onclick = () => previewPage(-1);
el('preview-next').onclick = () => previewPage(1);
const tileNotes = {r:'Quota at a glance', b:'Usage by time window', s:'Always last', p:'Your open pull requests', v:'Waiting for your review', i:'Issues assigned to you',
  a:'Workflow runs and results', h:'Checks and review status', m:'Pull requests ready to merge', n:'Needs notification access',
  g:'Your contribution calendar', c:'Consecutive coding days', t:'Your activity today', o:'Repository overview',
  l:'Most recent release', d:'Needs alert read access', x:'Lines added and removed', A:'Needs agent hooks', F:'Projected quota usage',
  B:'Quota consumption rate', R:'Time until quota resets', P:'Usage against available quota', S:'Needs session hooks',
  H:'Past quota usage', M:'Quota across accounts', C:'Compare connected providers', T:'Activity over time', z:'CPU, memory and disk'};
const glyphs = {
  up:'<path d="M12 20V4m-7 7 7-7 7 7"/>',
  down:'<path d="M12 4v16m-7-7 7 7 7-7"/>',
  grip:'<path d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01" stroke-width="3.5"/>',
  bin:'<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7"/>',
  plus:'<path d="M12 5v14M5 12h14"/>', lock:'<rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>'
};
function node(tag, name, text) {
  const n = document.createElement(tag); n.className = name;
  if (text) n.textContent = text;
  return n;
}
function icon(tag, cls, glyph, label) {
  const n = node(tag, cls); n.title = label; n.setAttribute('aria-label', label);
  if (tag === 'button') n.type = 'button';
  // Only static SVG fragments are inserted; no API or user text.
  n.innerHTML = `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${glyphs[glyph]}</svg>`;
  return n;
}
Object.assign(tileNotes,{E:'Agents currently working',I:'Agents waiting for input',J:'Finished agent tasks',L:'Completed tool calls',G:'Alerts needing attention',Q:'Your configured Prometheus query',U:'Cards due today',V:'Next card due date',N:'Current month · Azure',O:'Current month · AWS'});
Object.assign(tileNotes,{D:'Hours, entries and running timer',W:'Daily totals and average',K:'Actual hours vs. today’s target'});
let tileSignature, drag, dragFrame;
let reorderFocus;
function makeTile(key, index, pages, ready) {
  const fixed = key === 's', hidden = index < 0, name = widgetName(key);
  const card = node('li', 'widget-tile'); card.dataset.key = key;
  if (metricKeys.includes(key)) card.dataset.metricTile = 'true';
  const preview = node('span','tile-preview'); preview.setAttribute('aria-hidden','true');
  const copy = node('span','tile-copy');
  copy.append(node('span','tile-kicker', fixed ? 'SYSTEM' : hidden ? category(key) : `PAGE ${String(index+1).padStart(2,'0')} · ${category(key)}`), node('strong','tile-title',name), node('span','tile-caption',metricKeys.includes(key) ? tileNotes.Q : tileNotes[key]));
  const provider = sourceGroups.find(group => group[2].includes(metricKeys.includes(key) ? 'Q' : key));
  if (provider) copy.firstElementChild.prepend(sourceLogo(provider[0]));
  if ('pvi'.includes(key)) {
    const glyph = el('github-icons').content.querySelector('.github-' + key);
    copy.querySelector('.tile-title').prepend(glyph.cloneNode(true));
  }
  if (!phone && !hidden && metricKeys.includes(key)) {
    const configure = node('button','metric-configure','Configure'); configure.type = 'button';
    configure.disabled = sourceStates?.grafana !== 'connected';
    configure.setAttribute('aria-label',`Configure ${name}`);
    configure.onclick = () => openMetric(key);
    copy.append(configure);
  }
  card.append(preview, copy);
  if (fixed) { card.append(icon('span','tile-lock','lock','Settings is always last')); return card; }
  if (!hidden) {
    const grip = icon('button','tile-grip','grip',`Reorder ${name}`);
    grip.disabled = !ready || pages.length < 2; grip.title = 'Drag to reorder, or use the up and down arrow keys';
    const arrows = node('span','tile-arrows');
    function move(delta, keyboard) {
      const target = index + delta;
      if (!ready || drag || target < 0 || target >= pages.length) return;
      const next = [...pages];
      next.splice(index, 1);
      next.splice(target, 0, key);
      if (keyboard) reorderFocus = {id:current().id, key};
      sendAction('pages-' + next.join(''));
    }
    for (const [direction, delta] of [['up',-1], ['down',1]]) {
      const arrow = icon('button','tile-move',direction,`Move ${name} ${direction}`);
      arrow.disabled = !ready || index + delta < 0 || index + delta >= pages.length;
      arrow.onclick = e => move(delta, e.detail === 0);
      arrows.append(arrow);
    }
    card.onkeydown = e => {
      if (!['ArrowUp','ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      move(e.key === 'ArrowUp' ? -1 : 1, true);
    };
    card.append(grip, arrows);
  }
  const toggle = icon('button','tile-toggle',hidden ? 'plus' : 'bin',`${hidden ? 'Add' : 'Remove'} ${name}`);
  toggle.disabled = (hidden && provider && sourceStates?.[provider[0]] !== 'connected') || !ready || (!hidden && /[rb]/.test(key) && [...pages].filter(k => /[rb]/.test(k)).length === 1);
  if (toggle.disabled && ready) toggle.title = hidden && provider ? `Connect ${provider[1]} under Account first` : 'Keep at least one Harness usage widget visible';
  toggle.onclick = async () => {
    if (hidden && provider && sourceStates?.[provider[0]] !== 'connected') return;
    if (hidden && githubKeys.includes(key) && !connected(current())) return requestWidget(key);
    await sendAction('pages-' + (hidden ? pages + key : pages.replace(key,'')));
    if (document.activeElement === document.body) addWidget.focus({preventScroll:true});
  };
  card.append(toggle); return card;
}
function cancelDrag() {
  if (!drag) return;
  const {card, pid} = drag; drag = null;
  cancelAnimationFrame(dragFrame);
  card.classList.remove('is-dragging'); card.style.removeProperty('transform');
  for (const tile of order.children) tile.classList.remove('drop-before','drop-after');
  if (card.hasPointerCapture(pid)) card.releasePointerCapture(pid);
}
const order = el('widget-order');
order.onpointerdown = e => {
  const card = e.target.closest('.widget-tile'), grip = card?.querySelector('.tile-grip');
  if (drag || !e.isPrimary || e.button !== 0 || !grip || grip.disabled || e.target.closest('.tile-toggle, .tile-arrows, .metric-configure')) return;
  const pages = layouts.get(selected)?.desired ?? current().pages;
  drag = {card,pid:e.pointerId,y:e.clientY,scroll:window.scrollY,pages,index:pages.indexOf(card.dataset.key),target:pages.indexOf(card.dataset.key)};
  card.setPointerCapture(e.pointerId);
};
function scrollDrag() {
  if (!drag) return;
  const y = drag.pointerY, edge = 70;
  const speed = y < edge ? -Math.ceil((edge-y)/5) : y > innerHeight-edge ? Math.ceil((y-innerHeight+edge)/5) : 0;
  if (speed) { window.scrollBy(0, Math.max(-22,Math.min(22,speed))); moveTile({pointerId:drag.pid,clientY:y}); }
  dragFrame = requestAnimationFrame(scrollDrag);
}
function moveTile(e) {
  if (!drag || drag.pid !== e.pointerId) return;
  const {card,y,scroll,index,pages} = drag, dy = e.clientY-y + window.scrollY-scroll;
  if (Math.abs(dy) < 4 && !card.classList.contains('is-dragging')) return;
  if (!card.classList.contains('is-dragging')) dragFrame = requestAnimationFrame(scrollDrag);
  drag.pointerY = e.clientY;
  card.classList.add('is-dragging'); card.style.transform = `translateY(${dy}px)`;
  const others = [...order.children].filter(tile => tile !== card && tile.dataset.key !== 's');
  // Accept exact midpoint drops in either direction, including subpixel rounding.
  drag.target = others.filter(tile => { const r = tile.getBoundingClientRect(); return e.clientY >= (r.top+r.bottom)/2 + (pages.indexOf(tile.dataset.key) < index ? 2 : -2); }).length;
  for (const tile of order.children) tile.classList.remove('drop-before','drop-after');
  if (drag.target !== index) {
    const target = order.querySelector(`[data-key="${pages[drag.target]}"]`);
    target?.classList.add(drag.target < index ? 'drop-before' : 'drop-after');
  }
}
order.onpointermove = moveTile;
order.onpointerup = e => {
  if (!drag || drag.pid !== e.pointerId) return;
  moveTile(e); const {index,target,pages,card} = drag, key = card.dataset.key; cancelDrag();
  if (target !== index) { const next = [...pages]; next.splice(index,1); next.splice(target,0,key); sendAction('pages-' + next.join('')); }
};
order.onlostpointercapture = order.onpointercancel = e => { if (drag?.pid === e.pointerId && e.target === drag.card) cancelDrag(); };
const addWidget = el('widget-add'), library = el('widget-hidden-wrap');
function showLibrary(open) {
  library.hidden = !open; addWidget.setAttribute('aria-expanded', String(open));
}
addWidget.onclick = () => showLibrary(library.hidden);
el('widgets').addEventListener('keydown', e => {
  if (e.key === 'Escape' && !library.hidden) { showLibrary(false); addWidget.focus(); }
});
function renderWidgets(d, ready) {
  const pages = validPages(d) ? d.pages : '', hidden = [...widgetKeys(d)].filter(key => !pages.includes(key));
  const layout = pages ? pages + 's' : '';
  if (layout !== previewLayout) {
    previewLayout = layout;
    previewIndex = 0;
    el('preview').hidden = !layout;
    previewPage(0);
  }
  if (previewLayout) previewPage(0);
  const signature = JSON.stringify([d?.id,d?.widgets,pages,!!ready,github(d)?.state,grafanaMetrics,sourceStates]);
  if (signature !== tileSignature) {
    tileSignature = signature; cancelDrag();
    order.replaceChildren(...(pages ? [...pages,'s'].map((key,i) => makeTile(key,i,pages,ready)) : []));
    if (reorderFocus && (ready || reorderFocus.id !== d?.id || !d?.online)) {
      if (ready && reorderFocus.id === d.id && document.activeElement === document.body) {
        order.querySelector(`[data-key="${reorderFocus.key}"] .tile-grip`)?.focus();
      }
      reorderFocus = null;
    }
    el('widget-hidden').replaceChildren();
    const groups = expanded(d) ? [['GitHub',githubKeys],['Harness',harnessKeys],['System','z']] : [['Harness','rb'],['GitHub','pvi']];
    if ([7,8,9].includes(d?.widgets)) groups.splice(1,0,...sourceGroups.map(([,label,keys]) => [label,label === 'Grafana' ? 'G'+metricKeysFor(d) : keys]));
    if (clockKeys(d)) groups.splice(1,0,['Clockodo',clockKeys(d)]);
    if (pages) for (const [label,keys] of groups) {
      if (label === 'GitHub' && !github(d)) continue;
      const group = node('li','library-group');
      const container = expanded(d) ? node('details','library-category') : group;
      if (expanded(d)) container.open = false;
      const available = hidden.filter(key => keys.includes(key));
      const heading = node(expanded(d) ? 'summary' : 'h4','library-group-title',label + (expanded(d) && label !== 'Grafana' ? ` · ${available.length} available` : ''));
      if (label === 'GitHub') {
        heading.classList.add('github-label');
        heading.prepend(document.querySelector('#github-title .github-mark').cloneNode(true));
      }
      const provider = sourceGroups.find(group => group[1] === label);
      if (provider) heading.prepend(sourceLogo(provider[0]));
      container.append(heading);
      if (label === 'Clockodo') heading.classList.add('clockodo-label');
      const list = node('ul','library-tiles'); list.setAttribute('aria-label',`${label} widgets`);
      list.append(...hidden.filter(key => keys.includes(key) && !metricKeys.includes(key)).map(key => makeTile(key,-1,pages,ready)));
      if (label === 'Grafana') {
        const slots = [...metricKeys].filter(key => widgetKeys(d).includes(key) && !pages.includes(key));
        if (slots.length) {
          const tile = node('li','widget-tile metric-add'); tile.dataset.key='metric';
          tile.append(node('strong','tile-title','Grafana Metric'));
          const saved = slots.filter(key => grafanaMetrics[key]);
          const choice = node('select',''); choice.setAttribute('aria-label','Saved Grafana metric');
          const free = slots.find(key=>!grafanaMetrics[key] && !panels.some(panel=>panel.pages?.includes(key)));
          if (!phone && free) choice.add(new Option('New metric',''));
          for (const key of saved) choice.add(new Option(widgetName(key),key));
          choice.hidden = !saved.length; tile.append(choice);
          const add = node('button','','Add Grafana Metric'); add.type='button';
          add.disabled = !ready || sourceStates?.grafana !== 'connected' || (phone && !saved.length) || (!phone && !free && !saved.length);
          add.onclick = () => {
            if (sourceStates?.grafana !== 'connected') return;
            if (choice.value) void sendAction('pages-'+pages+choice.value);
            else { metricAddTarget=d.id; void openMetric(free); }
          };
          tile.append(add);
          if (phone && !saved.length) tile.append(node('small','','Save a metric on your paired computer first.'));
          list.append(tile);
        }
      }
      if (provider && sourceStates?.[provider[0]] !== 'connected') {
        const help=node('p','source-connect-help',phone ? `Connect ${label} on your paired computer, then return here to add widgets.` : `Connect ${label} under Account before adding widgets.`);
        const link=node('a','','Open Account'); link.href='#account'; help.append(' ',link); container.append(help);
      }
      container.append(list);
      if (!list.children.length) container.append(node('p','library-empty','All widgets added'));

      if (container !== group) group.append(container);
      el('widget-hidden').append(group);
    }
    showLibrary(false); addWidget.disabled = !pages || !ready;
    el('library-hint').textContent = hidden.length ? 'Add a widget to your display.' : 'All available widgets are already on your display.';
    el('widgets-count').textContent = pages ? `Your display · ${pages.length+1} pages` : 'Your display';
  }
  el('widgets-state').textContent = !pages ? 'Page layout unavailable. Connect a compatible display.' :
    !d.online ? 'Display offline · last saved layout' :
    layoutErrors.has(d.id) ? 'Layout not confirmed. Check the displayed order and retry.' :
    layouts.has(d.id) ? 'Waiting for display confirmation… You can keep editing.' :
    d.pending || sending ? 'Waiting for display confirmation…' : 'Layout saved on display';
}
const shortcuts = [el('key-short'), el('key-hold'), el('key-double')];
const keyActions = {
  '0':'No action', f:'Next screen', b:'Previous screen', r:'Show usage rings', u:'Show usage bars',
  n:'Next account', p:'Previous account', t:'Switch light / dark', l:'Toggle night mode',
  d:'Toggle auto-dim', s:'Open settings',
};
const keyValue = () => shortcuts.map(select => select.value).join('');
let keyOwner, keySaved, keyDraft;
function renderKey(d, ready) {
  const saved = d?.bindings;
  const enabled = !!(ready && saved);
  if (keyOwner !== d?.id || keySaved !== saved) {
    keyOwner = d?.id;
    keyDraft = keySaved = saved;
    el('identify-hint').textContent = 'The arrow disappears after 10 seconds.';
  }
  shortcuts.forEach((select, i) => {
    select.disabled = !enabled;
    select.value = keyDraft?.[i] ?? '';
    for (const option of select.options) {
      option.disabled = (option.value === 'r' && !d?.pages?.includes('r')) ||
        (option.value === 'u' && !d?.pages?.includes('b')) || (option.value === 'd' && !(d?.flags & 1));
    }
  });
  el('identify-key').disabled = !enabled;
  el('key-defaults').disabled = !enabled || keyDraft === 'np0';
  el('key-save').disabled = !enabled || keyDraft === saved;
  el('key-hint').textContent = !d ? 'Connect a display to customize its button.' :
    !saved ? 'Update your display firmware to enable button shortcuts.' :
    !d.online ? 'Display offline. Reconnect to save changes.' :
    !ready ? 'Waiting for display confirmation…' :
    keyDraft !== saved ? 'Unsaved changes' : 'Saved on this display';
}
function editKey(map) {
  keyDraft = map;
  const d = current();
  renderKey(d, d?.online && !d.pending && !sending && !layouts.has(d.id));
}
for (const select of shortcuts) {
  for (const [id,label] of Object.entries(keyActions)) select.add(new Option(label,id));
  select.onchange = () => editKey(keyValue());
}
el('key-defaults').onclick = () => editKey('np0');
el('key-save').onclick = () => sendAction('key-' + keyDraft);
el('identify-key').onclick = () => sendAction('identify-key');


// Keep each display's unsaved values independent of polling and other displays.
const automationDrafts = new Map();
const automationFields = {
  schedule:['start','end','cap','zone','offset'], carousel:['seconds'], offline:['minutes','offlineCap']
};
function automationValue(a, kind) {
  return kind === 'schedule' ? [a.enabled,a.start,a.end,a.cap,a.zone] : kind === 'offline' ? [a.minutes,a.offlineCap] : [a.seconds];
}
function automationEditor(d, kind) {
  const key = d.id + ':' + kind;
  if (!automationDrafts.has(key)) automationDrafts.set(key, {dirty:false, waiting:null, message:''});
  return automationDrafts.get(key);
}
const offlineCapable = a => Number.isInteger(a?.minutes) && a.minutes >= 0 && a.minutes <= 1440 && Number.isInteger(a?.offlineCap) && a.offlineCap >= 5 && a.offlineCap <= 100;
const timeText = n => `${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
function renderAutomation(d, ready) {
  const a = d?.automation;
  for (const kind of ['schedule','carousel','offline']) {
    const supported = !!a && (kind !== 'offline' || offlineCapable(a));
    el(kind+'-settings').hidden = !supported;
    if (!supported) continue;
    const q = automationEditor(d,kind), saved = JSON.stringify(automationValue(a,kind));
    if (q.waiting && ready) {
      q.message = saved === q.waiting ? 'Saved on this display.' : 'Not confirmed by the display. Review your values and retry.';
      // Reopen the reported settings when the display rejects a switch-off.
      if (saved === q.waiting || !q.on) q.dirty = false;
      q.waiting = null;
    }
    if (!q.dirty) {
      q.on = kind === 'schedule' ? a.enabled : kind === 'offline' ? a.minutes > 0 : a.seconds > 0;
      q.values = kind === 'schedule' ? {start:timeText(a.start ?? 1320),end:timeText(a.end ?? 420),cap:String(a.cap ?? 10),zone:a.zone ? 'fixed':'berlin',offset:String(a.zone ? a.zone-721:0)} : kind === 'offline' ? {minutes:String(a.minutes || 5),offlineCap:String(a.offlineCap)} : {seconds:String(a.seconds || 15)};
    }
    for (const field of automationFields[kind]) {
      const input = el(kind+'-'+field);
      input.setAttribute('aria-describedby',kind+'-state');
      input.setAttribute('aria-invalid',String(q.invalid === field));
      if (input.value !== q.values[field]) input.value = q.values[field];
      input.disabled = !ready || !!q.waiting || !q.on;
    }
    const toggle = el(kind+'-switch');
    el(kind+'-form').hidden = !q.on;
    toggle.setAttribute('aria-controls',kind+'-form');
    toggle.setAttribute('aria-busy',String(!!q.waiting));
    toggle.setAttribute('aria-checked',String(!!q.on));
    toggle.disabled = !ready || !!q.waiting;
    el(kind+'-save').disabled = !ready || !!q.waiting || !q.dirty;
    el(kind+'-state').textContent = !d.online ? 'Display offline. Reconnect to save.' : d.stale ? 'Settings are stale. Waiting for fresh display readback…' : !ready || q.waiting ? 'Waiting for display confirmation…' : q.message || (q.dirty ? 'Unsaved changes' : 'Saved on this display.');
  }
  if (offlineCapable(a)) el('offline-live').textContent = a.minutes === 0 ? 'Reported by display · Offline dimming off' : `Reported by display · Limit to ${a.offlineCap}% after ${a.minutes} minute${a.minutes === 1 ? '' : 's'} without the companion`;
  if (a) {
    el('schedule-offset-wrap').hidden = el('schedule-zone').value !== 'fixed';
    el('schedule-live').textContent = !a.enabled ? 'Reported by display · Schedule off' : !a.clock ? 'Reported by display · Waiting for clock synchronization' : a.active ? 'Reported by display · Scheduled dimming active' : 'Reported by display · Clock ready; outside scheduled hours';
  }
}
for (const kind of ['schedule','carousel','offline']) {
  const edit = () => {
    const d = current(); if (!d?.automation) return;
    const q = automationEditor(d,kind);
    q.dirty = true; q.message = ''; q.invalid = null;
    for (const field of automationFields[kind]) {
      q.values[field] = el(kind+'-'+field).value;
      el(kind+'-'+field).removeAttribute('aria-invalid');
    }
    render();
  };
  for (const field of automationFields[kind]) el(kind+'-'+field).addEventListener('input',edit);
  el(kind+'-switch').onclick = () => {
    const d = current(); if (!d?.automation) return;
    const q = automationEditor(d,kind);
    q.on = !q.on;
    // Closing an unsaved draft must not send a redundant device command.
    if (!q.on && !automationValue(d.automation,kind)[0]) {
      q.dirty = false; q.invalid = null; q.message = ''; render(); return;
    }
    edit();
    if (!q.on) el(kind+'-form').requestSubmit();
  };
  el(kind+'-form').onsubmit = async event => {
    event.preventDefault();
    const d = current(); if (!d?.automation || !d.online || d.stale || d.pending || sending || layouts.has(d.id)) return;
    const q = automationEditor(d,kind); if (!q.dirty || q.waiting) return;
    const fail = (field,message) => { q.invalid=field; q.message=message; render(); el(kind+'-'+field).focus(); };
    const integer = (field,min,max) => /^-?\d+$/.test(q.values[field]) && Number(q.values[field]) >= min && Number(q.values[field]) <= max;
    if (kind === 'offline' && !offlineCapable(d.automation)) return;
    let action, expected;
    if (kind === 'schedule' && !q.on) {
      // Disabling must work even if an unfinished edit is invalid.
      const {start,end,cap,zone} = d.automation;
      expected = [false,start,end,cap,zone];
      action = `schedule-0-${start}-${end}-${cap}-${zone}`;
    } else if (kind === 'schedule') {
      const minutes = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? Number(value.slice(0,2))*60+Number(value.slice(3)) : NaN;
      const start = minutes(q.values.start), end = minutes(q.values.end);
      if (!Number.isFinite(start)) return fail('start','Choose a valid start time.');
      if (!Number.isFinite(end) || start === end) return fail('end','Choose a different, valid end time.');
      if (!integer('cap',5,100)) return fail('cap','Enter a whole brightness percent from 5 to 100.');
      if (q.values.zone === 'fixed' && !integer('offset',-720,840)) return fail('offset','Enter a whole UTC offset from −720 to +840 minutes.');
      const cap = Number(q.values.cap), zone = q.values.zone === 'fixed' ? Number(q.values.offset)+721 : 0;
      expected = [!!q.on,start,end,cap,zone];
      action = `schedule-${q.on?1:0}-${start}-${end}-${cap}-${zone}`;
    } else if (kind === 'offline') {
      const strictInteger = (field,min,max) => /^(0|[1-9]\d*)$/.test(q.values[field]) && integer(field,min,max);
      if (q.on && !strictInteger('minutes',1,1440)) return fail('minutes','Enter whole minutes from 1 to 1440 without leading zeros.');
      if (q.on && !strictInteger('offlineCap',5,100)) return fail('offlineCap','Enter a whole brightness percent from 5 to 100 without leading zeros.');
      const minutes = q.on ? Number(q.values.minutes) : 0;
      const cap = q.on ? Number(q.values.offlineCap) : d.automation.offlineCap;
      expected = [minutes,cap]; action = `offline-${minutes}-${cap}`;
    } else {
      if (q.on && !integer('seconds',3,3600)) return fail('seconds','Enter a whole interval from 3 to 3600 seconds.');
      if (q.on && (!validPages(d) || d.pages.length < 2)) return fail('seconds','Add at least two active widgets before enabling the carousel.');
      const seconds = q.on ? Number(q.values.seconds) : 0;
      expected = [seconds]; action = `carousel-${seconds}`;
    }
    q.waiting = JSON.stringify(expected); q.message = ''; q.invalid = null;
    await sendAction(action);
    // sendAction refreshes readback, retaining this display's draft on rejection.
  };
}

const dialog = el('github-dialog'), githubCard = el('github-settings'), accountPage = githubCard.parentElement;
const clockDialog = el('clockodo-dialog'), clockCard = el('clockodo-settings');
// Account setup belongs to the companion, even before a display is paired.
// Widget actions still require the selected display's capabilities.
let companionGithub;
function accountSource(d) {
  return companionGithub && !wanted?.key ? {github:companionGithub,online:true,id:selected} : d;
}
const githubMark = githubCard.querySelector('.github-mark');
el('available-github').append(githubMark.cloneNode(true));
el('add-github').prepend(githubMark.cloneNode(true));
function expandAccounts(open) {
  el('add-toggle').setAttribute('aria-expanded',String(open));
  el('provider-list').hidden = !open;
  el('provider-icons').hidden = open;
}
el('add-toggle').onclick = () => expandAccounts(el('provider-list').hidden);
el('add-github').onclick = () => requestWidget(null);
el('add-clockodo').onclick = () => {
  el('clockodo-slot').append(clockCard);
  clockCard.hidden = false;
  clockDialog.showModal();
  el('clockodo-email').focus();
};
function closeClockodo() {
  clockDialog.close();
  el('clockodo-form').reset();
  el('clockodo-feedback').textContent = '';
  accountPage.append(clockCard);
  renderClockodo(current());
}
el('clockodo-back').onclick = closeClockodo;
clockDialog.oncancel = e => { e.preventDefault(); if (!clockBusy) closeClockodo(); };
function renderAccounts(d) {
  const gh = !!github(d) && !connected(d);
  const clock = !phone && clockState === 'off';
  const extra = renderSources();
  el('add-account').hidden = !gh && !clock && !extra;
  el('available-github').hidden = el('add-github').hidden = !gh;
  el('available-clockodo').hidden = el('add-clockodo').hidden = !clock;
  el('add-github').disabled = !d?.online || d.stale || d.pending || sending;
  if (!gh && !clock && !extra) expandAccounts(false);
}
let wanted = null;
function requestWidget(key) {
  wanted = {key, id:selected, started:false};
  el('github-widget-title').textContent = key ? 'Add ' + tileNames[key] : 'Account hinzufügen';
  el('github-slot').append(githubCard);
  render();
  dialog.showModal();
}
function closeWidget() {
  wanted = null;
  dialog.close();
  accountPage.append(githubCard);
}
function cancelWidget() {
  const stop = wanted?.started && !connected(accountSource(current()));
  closeWidget();
  render();
  if (stop) void sendAction('gh-off');
}
dialog.oncancel = event => { event.preventDefault(); cancelWidget(); };
el('github-back').onclick = cancelWidget;
window.addEventListener('hashchange', () => {
  if (wanted) cancelWidget();
  if (clockDialog.open) closeClockodo();
  if (sourceDialog.open) closeSource();
  if (metricDialog.open) closeMetric();
  expandAccounts(false);
});
async function beginGithub(action) {
  if (wanted) wanted.started = true;
  await sendAction(action);
}
el('github-connect').onclick = () => beginGithub('gh-connect');
const githubMessages = {
  off:'Read-only access to your public and authorized private repositories. All displays paired with this computer share this connection.',
  username:'Update the companion on your computer and try again.',
  missing:'GitHub CLI not found. Install it on the computer running the companion, then restart the companion.',
  signin:'GitHub CLI is installed. Sign in to GitHub.com on the computer running the companion.',
  pending:'Enter this code on GitHub, then return here.',
  connected:'Public profile only. Disconnect and reconnect after signing in on the companion computer to include private repositories.',
  cached:'Showing the last saved GitHub data. New data will appear when the display reconnects.',
  error:'Could not read GitHub data. Check your internet connection and account permissions, then try again.',
  denied:'Authorization was declined. You can try connecting again.',
  expired:'The authorization code expired. Start a new connection to try again.',
  loading:'Checking GitHub access…'
};
function renderGithub(d, ready) {
  const gh = github(d);
  if (wanted && (!gh || !d.online || wanted.id !== d.id || (wanted.key && !validPages(d)))) closeWidget();
  githubCard.hidden = !gh || (!wanted && !connected(d));
  if (!gh) return;
  if (wanted && ready && connected(d)) {
    const {key,started} = wanted;
    closeWidget();
    expandAccounts(false);
    if (started && key && !d.pages.includes(key)) {
      // Re-read the acknowledged layout, not the order at dialog open.
      queueMicrotask(() => {
        if (current() === d && connected(d)) void sendAction('pages-' + d.pages + key);
      });
    }
  }
  el('github-status').hidden = !connected(d);
  el('github-status').textContent = gh.state === 'connected' && gh.login ? `Connected · @${gh.login}` : gh.state === 'cached' && gh.login ? `Cached · @${gh.login}` : gh.state[0].toUpperCase()+gh.state.slice(1);
  el('github-info').textContent = gh.authenticated && gh.state === 'connected'
    ? 'Signed in · Read-only. Includes private and organization repositories you have authorized.'
    : wanted?.key && gh.state === 'off' ? `Connect GitHub to add ${tileNames[wanted.key]}. ${githubMessages.off}` : githubMessages[gh.state];
  const pending = gh.state === 'pending';
  el('github-pending').hidden = !pending;
  el('github-code').textContent = typeof gh.code === 'string' && /^[A-Z0-9-]{1,32}$/i.test(gh.code) ? gh.code : 'Waiting for code…';
  const help = gh.state === 'missing' || gh.state === 'signin';
  const busy = pending || gh.state === 'loading';
  el('github-help').hidden = !help;
  el('github-install').hidden = gh.state !== 'missing';
  el('github-connect').textContent = help || gh.state === 'error' ? 'Try again' : 'Connect GitHub';
  el('github-connect').hidden = connected(d) || busy;
  el('github-off').hidden = !!wanted || !(connected(d) || busy || help || gh.state === 'error');
  el('github-off').textContent = connected(d) ? 'Disconnect GitHub' : 'Cancel';
  for (const id of ['github-connect','github-off']) el(id).disabled = !ready;
  el('github-back').disabled = sending;
}

el('github-off').onclick = () => sendAction('gh-off');
let clockState, clockBusy = false;
function renderClockodo(d) {
  const section = el('clockodo-settings');
  const off = clockState === 'off';
  if (clockDialog.open && !off) { closeClockodo(); expandAccounts(false); return; }
  section.hidden = phone ? !clockKeys(d) : !clockState || (off && !clockDialog.open);
  el('clockodo-status').textContent = phone ? 'Read only' : ({off:'Not connected',connected:'Connected',loading:'Ready',error:'Check access'})[clockState] || '';
  el('clockodo-info').textContent = phone ? 'Connect in Account on your computer. Arrange Today, This week and Daily target here under Widgets.' :
    off ? 'Read only. Your key stays on this computer. Glancivo reads your own time entries and never changes them.' :
    clockState === 'error' ? 'Unable to refresh. Check your connection or disconnect to replace the key.' : 'Read only. Add Today, This week and Daily target in the widget library.';
  el('clockodo-form').hidden = phone || !off;
  el('clockodo-off').hidden = phone || off;
}
async function changeClockodo(disconnect) {
  if (phone || clockBusy) return;
  clockBusy = el('clockodo-back').disabled = el('clockodo-connect').disabled = el('clockodo-off').disabled = true;
  const feedback = el('clockodo-feedback');
  feedback.textContent = disconnect ? 'Disconnecting…' : 'Checking read access…';
  const body = JSON.stringify(disconnect ? {disconnect:true} : {email:el('clockodo-email').value.trim(),apiKey:el('clockodo-key').value.trim()});
  el('clockodo-key').value = '';
  try {
    const response = await fetch('/api/clockodo',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-Meter-Dashboard':'1'},body});
    if (!response.ok) throw Error();
    feedback.textContent = '';
    el('clockodo-form').reset();
    await refresh();
  } catch { feedback.textContent = disconnect ? 'Could not disconnect. Try again.' : 'Check the email, API key and network, then try again.'; }
  finally { clockBusy = el('clockodo-back').disabled = el('clockodo-connect').disabled = el('clockodo-off').disabled = false; }
}
el('clockodo-form').onsubmit = e => { e.preventDefault(); changeClockodo(false); };
el('clockodo-off').onclick = () => changeClockodo(true);

// Metric configuration contains no connection credentials and stays in memory only.
const metricKeys = 'QXYZefjkquwy0123456789';
const metricKeysFor = d => d?.widgets === 9 ? metricKeys : d?.widgets === 8 ? 'QXYZ' : 'Q';
let metricAddTarget = '';
let grafanaMetrics = {}, metricKey = '', metricBusy = false, metricSession = 0;
const widgetName = key => metricKeys.includes(key) ? (grafanaMetrics[key]?.name || grafanaMetrics[key]?.label || 'Grafana Metric') : tileNames[key];
const metricDialog = el('metric-dialog'), metricForm = el('metric-form');
const metricPresets = {
  up:['Available targets','sum(up)','nodes'],
  cpu:['CPU utilization','100 * (1 - avg(rate(node_cpu_seconds_total{mode="idle"}[5m])))','%'],
  memory:['Memory utilization','100 * (1 - sum(node_memory_MemAvailable_bytes) / sum(node_memory_MemTotal_bytes))','%'],
  requests:['Request rate','sum(rate(http_requests_total[5m]))','req/s']
};
function renderMetricCards() {
  const host = el('grafana-metrics');
  host.hidden = phone || sourceStates?.grafana !== 'connected';
  host.replaceChildren();
  const free = [...metricKeys].find(key => !grafanaMetrics[key] && !panels.some(d => d.pages?.includes(key)));
  const add = node('button','metric-add','Add Grafana Metric'); add.type='button';
  add.disabled = !free; add.onclick = () => openMetric(free); host.append(add);
  for (const key of metricKeys) {
    if (!grafanaMetrics[key]) continue;
    const card = node('div','metric-card'); card.dataset.metric = key;
    const copy = node('div',''); copy.append(node('strong','',widgetName(key)),node('small','','Saved · Prometheus'));
    const button = node('button','','Configure'); button.type = 'button';
    button.setAttribute('aria-label',`Configure ${widgetName(key)}`);
    button.onclick = () => openMetric(key); card.append(sourceLogo('grafana'),copy,button); host.append(card);
  }
}
for (const [key,[label]] of Object.entries(metricPresets)) el('metric-preset').add(new Option(label,key));
function closeMetric() { if (metricBusy) return; metricSession++; metricDialog.close(); metricForm.reset(); metricKey=''; metricAddTarget=''; }
el('metric-back').onclick = closeMetric;
metricDialog.oncancel = e => { e.preventDefault(); closeMetric(); };
async function metricRequest(action, key, metric) {
  const body = {id:'grafana',action};
  if (key) body.key = key;
  if (metric) body.metric = metric;
  const response = await fetch('/api/sources',{method:'POST',credentials:'same-origin',referrerPolicy:'same-origin',
    headers:{'Content-Type':'application/json','X-Meter-Dashboard':'1'},body:JSON.stringify(body)});
  if (!response.ok) throw Error();
  return action === 'clear' ? {} : response.json();
}
async function openMetric(key) {
  if (phone || !metricKeys.includes(key) || metricBusy || sourceStates?.grafana !== 'connected') return;
  metricKey=key; const session=++metricSession, saved=grafanaMetrics[key];
  metricForm.reset(); el('metric-advanced').open=false; catalogSequence++; metricCatalog=[]; renderCatalog();
  el('metric-choice').value='';
  el('metric-title').textContent=saved ? `Configure ${widgetName(key)}` : 'New Grafana Metric';
  for (const field of ['name','uid','query','unit']) el('metric-'+field).value=saved?.[field] || '';
  describeMetric();
  el('metric-datasource').replaceChildren(new Option('Choose a data source',''));
  el('metric-feedback').textContent='Loading datasources…'; el('metric-value').textContent='—';
  el('metric-clear').disabled=!saved; metricDialog.showModal();
  try {
    const initialUid=el('metric-uid').value;
    const data=await metricRequest('list');
    if (session !== metricSession || el('metric-uid').value!==initialUid) return;
    for (const ds of data.datasources || []) if (typeof ds.uid === 'string' && typeof ds.name === 'string') el('metric-datasource').add(new Option(ds.name,ds.uid));
    el('metric-datasource').value=[...el('metric-datasource').options].some(o=>o.value===el('metric-uid').value) ? el('metric-uid').value : '';
    if (!saved && el('metric-datasource').options.length===2) el('metric-datasource').selectedIndex=1;
    if (el('metric-datasource').options.length===1) throw Error();
    if (el('metric-datasource').value) { el('metric-uid').value=el('metric-datasource').value; await loadCatalog(saved); }
    else el('metric-feedback').textContent='Choose your data source to discover metrics.';
  } catch { if (session===metricSession) { el('metric-feedback').textContent='Could not list datasources. Enter a UID manually in Advanced.'; el('metric-advanced').open=true; } }
}
el('metric-datasource').onchange=()=> {
  el('metric-uid').value=el('metric-datasource').value;
  for (const f of ['name','unit','query','search','preset']) el('metric-'+f).value='';
  el('metric-value').textContent='—'; describeMetric(); loadCatalog();
};
el('metric-uid').oninput=()=> { el('metric-datasource').value=''; catalogSequence++; metricCatalog=[]; renderCatalog(); };
el('metric-preset').onchange=()=> {
  const preset=metricPresets[el('metric-preset').value];
  if (preset) { el('metric-name').value=preset[0]; el('metric-query').value=preset[1]; el('metric-unit').value=preset[2]; }
  el('metric-value').textContent='—';
};
metricForm.addEventListener('input',e=> { if (e.target.id!=='metric-search') el('metric-value').textContent='—'; if (e.target.id==='metric-query') el('metric-preset').value=''; });
let metricCatalog=[], catalogSequence=0, previewSequence=0;
const commonMetrics = [
  ['up','Available targets','nodes','sum'],
  ['node_memory_MemAvailable_bytes','Available memory','bytes','sum'],
  ['http_requests_total','Total requests','requests','sum'],
  ['process_resident_memory_bytes','App memory','bytes','avg'],
  ['prometheus_tsdb_head_series','Active series','series','sum']
];
const metricGroups = [
  ['CPU',/cpu|loadavg/], ['Memory',/memory|memstats|heap|resident|cache/],
  ['Traffic',/request|http|network|traffic|response/], ['Storage',/disk|storage|filesystem|tsdb/],
  ['Health',/^up$|health|error|fail|restart|uptime/]
];
const searchBox=el('metric-search'), results=el('metric-suggestions');
let filter='All', choices=[];
function renderCatalog() {
  searchBox.parentElement.parentElement.hidden=!metricCatalog.length;
  if (!metricCatalog.length) { filter='All'; choices=[]; results.replaceChildren(); return; }
  const words=searchBox.value.toLowerCase().replace(/\bram\b/g,'memory').split(/[\s_:.-]+/).filter(Boolean);
  const matches=choices.filter(c=>(filter==='All'||c.groups.includes(filter)) && words.every(w=>c.search.includes(w)));
  el('metric-count').textContent=matches.length ? `${matches.length} ${matches.length===1?'match':'matches'}${matches.some(c=>c.featured)?' · Suggested first':''}` : 'No matches. Try another word or category.';
  for (const b of el('metric-filters').children) b.setAttribute('aria-pressed',String(b.textContent===filter));
  results.replaceChildren(); results.scrollTop=0;
  if (!matches.length) {
    const reset=node('button','','Clear filters'); reset.type='button';
    reset.onclick=()=>{ filter='All'; searchBox.value=''; renderCatalog(); searchBox.focus(); }; results.append(reset); return;
  }
  function append(start) {
    for (const c of matches.slice(start,start+40)) {
      const b=node('button','metric-option'); b.type='button'; b.dataset.query=c.query;
      b.setAttribute('aria-pressed',String(c.query===el('metric-query').value));
      b.append(node('strong','',c.label),node('small','',c.name));
      b.onclick=()=>{
        el('metric-choice').value=c.preset?'':c.name;
        if (c.preset) { el('metric-preset').value=c.preset; el('metric-preset').onchange(); livePreview(); }
        else chooseMetric(true);
      };
      results.append(b);
    }
    if (matches.length>start+40) {
      const more=node('button','','Show more'); more.type='button';
      more.onclick=()=>{ more.remove(); append(start+40); results.children[start+40].focus(); }; results.append(more);
    }
  }
  append(0);
}
function buildChoices() {
  function add(name,label,query,featured,preset) {
    const search=`${label} ${name}`.toLowerCase();
    const groups=metricGroups.filter(([,re])=>re.test(name.toLowerCase())).map(([g])=>g);
    choices.push({name,label,query,featured,preset,groups,search:search+' '+groups.join(' ').toLowerCase()});
  }
  for (const [key,required] of [['cpu',['node_cpu_seconds_total']],['memory',['node_memory_MemAvailable_bytes','node_memory_MemTotal_bytes']],['requests',['http_requests_total']]]) {
    if (required.every(n=>metricCatalog.includes(n))) add(required[0],metricPresets[key][0],metricPresets[key][1],true,key);
  }
  for (const name of metricCatalog) {
    const known=commonMetrics.find(m=>m[0]===name);
    const label=known?.[1] || name.replace(/[_:]+/g,' ').replace(/^./,s=>s.toUpperCase());
    add(name,label,`${known?.[3]||'avg'}(${name})`,!!known);
  }
  choices.sort((a,b)=>Number(b.featured)-Number(a.featured));
  const filters=el('metric-filters'); filters.replaceChildren();
  for (const group of ['All',...metricGroups.map(([g])=>g)]) {
    if (group!=='All' && !choices.some(c=>c.groups.includes(group))) continue;
    const b=node('button','',group); b.type='button'; b.onclick=()=>{filter=group;renderCatalog();}; filters.append(b);
  }
  renderCatalog();
}
function describeMetric() {
  el('metric-caption').textContent=el('metric-name').value.trim() || 'Live preview';
  const unit=el('metric-unit').value.trim();
  el('metric-suffix').textContent=el('metric-value').textContent==='1' && unit==='nodes' ? 'node' : unit;
  el('metric-aggregation').parentElement.hidden=!el('metric-choice').value;
  for (const button of el('metric-suggestions').children) button.setAttribute('aria-pressed',String(button.dataset.query===el('metric-query').value));
}
async function loadCatalog(saved) {
  const session=metricSession, sequence=++catalogSequence, uid=el('metric-uid').value;
  ++previewSequence; metricCatalog=[]; el('metric-choice').value=''; renderCatalog();
  if (!uid) { el('metric-feedback').textContent='Select a data source first.'; return; }
  el('metric-feedback').textContent='Finding available metrics…';
  try {
    const data=await metricRequest('catalog',null,{uid});
    if (session!==metricSession || sequence!==catalogSequence) return;
    metricCatalog=[...new Set((data.metrics || []).filter(n=>typeof n==='string' && /^[a-zA-Z_:][a-zA-Z0-9_:]*$/.test(n)))].sort();
    buildChoices();
    el('metric-feedback').textContent=metricCatalog.length ? 'Select a metric for a live preview.' : 'No metrics found. You can enter a custom query in Advanced.';
    if (saved && saved.query===el('metric-query').value) {
      const parts=/^(avg|sum|max|min|count)\(([a-zA-Z_:][a-zA-Z0-9_:]*)\)$/.exec(saved.query);
      if (parts && metricCatalog.includes(parts[2])) {
        el('metric-choice').value=parts[2]; el('metric-aggregation').value=parts[1];
      }
      describeMetric();
      el('metric-feedback').textContent='Saved metric. Preview to refresh the value.';
    }
  } catch {
    if (session===metricSession && sequence===catalogSequence) el('metric-feedback').textContent='Metric discovery unavailable. Use Advanced for a custom query.';
  }
}
function chooseMetric(suggested=false) {
  const name=el('metric-choice').value; if (!name) return;
  const common=commonMetrics.find(m=>m[0]===name);
  if (suggested) el('metric-aggregation').value=common?.[3] || 'avg';
  el('metric-name').value=(common?.[1] || name.replace(/_/g,' ')).slice(0,20);
  el('metric-unit').value=common?.[2] || (name.endsWith('_bytes') ? 'bytes' : name.endsWith('_seconds') ? 's' : name.endsWith('_ratio') ? 'ratio' : '');
  el('metric-query').value=el('metric-aggregation').value+'('+name+')';
  el('metric-preset').value=''; livePreview();
}
async function livePreview() {
  describeMetric();
  const session=metricSession, sequence=++previewSequence;
  const metric=Object.fromEntries(['uid','name','query','unit'].map(f=>[f,el('metric-'+f).value.trim()]));
  el('metric-value').textContent='…'; el('metric-feedback').textContent='Loading live preview…';
  try {
    const result=await metricRequest('preview',metricKey,metric);
    if (session!==metricSession || sequence!==previewSequence) return;
    el('metric-value').textContent=typeof result.value==='string' ? result.value : '—';
    describeMetric();
    el('metric-feedback').textContent='Live preview · ready to save';
  } catch { if (session===metricSession && sequence===previewSequence) { el('metric-value').textContent='—'; el('metric-feedback').textContent='Could not preview metric. Try Preview again or check Advanced.'; } }
}
searchBox.oninput=renderCatalog;
searchBox.onkeydown=e=>{
  if (e.key==='Enter'||e.key==='ArrowDown') { e.preventDefault(); const first=results.querySelector('.metric-option'); if (e.key==='Enter') first?.click(); else first?.focus(); }
};
results.onkeydown=e=>{
  if (!['ArrowDown','ArrowUp'].includes(e.key)) return;
  e.preventDefault(); (e.key==='ArrowDown'?e.target.nextElementSibling:e.target.previousElementSibling||searchBox)?.focus();
};
el('metric-aggregation').onchange=()=>chooseMetric();
metricForm.addEventListener('input',e=>{
  if (e.target===searchBox) return;
  ++previewSequence;
  if (['metric-preset','metric-query','metric-uid'].includes(e.target.id)) el('metric-choice').value='';
  describeMetric();
});
async function changeMetric(action) {
  if (phone || metricBusy || !metricKey) return;
  if (action !== 'clear' && !metricForm.reportValidity()) return;
  const key=metricKey, metric=Object.fromEntries(['uid','name','query','unit'].map(field=>[field,el('metric-'+field).value.trim()]));
  if (action!=='clear' && !metric.query && !el('metric-advanced').open) {
    el('metric-feedback').textContent=metric.uid ? 'Choose a metric first.' : 'Choose a data source first.';
    el(metric.uid ? 'metric-search' : 'metric-datasource').focus(); return;
  }
  if (action !== 'clear' && (!/^[ -~]{1,20}$/.test(metric.name) || !metric.uid || !metric.query || metric.unit.length > 10)) {
    el('metric-advanced').open=true; el('metric-feedback').textContent='Choose a metric above, or complete the custom query in Advanced. The name needs 1–20 ASCII characters.'; return;
  }
  ++previewSequence; ++catalogSequence; metricBusy=true;
  const controls=[...metricForm.querySelectorAll('button,input,textarea,select')];
  controls.forEach(n=>n.disabled=true); el('metric-back').disabled=true;
  el('metric-feedback').textContent=action==='preview' ? 'Running query…' : action==='save' ? 'Saving metric…' : 'Clearing metric…';
  ++refreshSequence;
  try {
    const result=await metricRequest(action,key,action==='clear' ? null : metric);
    if (action!=='clear' && typeof result.value!=='string') throw Error();
    if (action==='clear') {
      delete grafanaMetrics[key]; const uid=el('metric-datasource').value;
      metricForm.reset(); el('metric-value').textContent='—';
      el('metric-datasource').value=el('metric-uid').value=uid; el('metric-choice').value=''; filter='All'; renderCatalog(); describeMetric();
    }
    else { el('metric-value').textContent=result.value; describeMetric(); if (action==='save') grafanaMetrics[key]=metric; }
    el('metric-feedback').textContent=action==='save' ? 'Metric saved.' : action==='clear' ? 'Metric cleared.' : 'Live query result';
    tileSignature=null; render();
    if (action==='save' && metricAddTarget && current()?.id===metricAddTarget && sourceStates?.grafana==='connected' && widgetKeys(current()).includes(key)) {
      const pages=layouts.get(metricAddTarget)?.desired ?? current().pages;
      if (!pages.includes(key)) await sendAction('pages-'+pages+key);
      metricAddTarget='';
    }
  } catch { el('metric-feedback').textContent='Could not '+action+' metric. Check Grafana access and query, then retry.'; }
  finally {
    metricBusy=false; controls.forEach(n=>n.disabled=false); el('metric-back').disabled=false;
    el('metric-clear').disabled=!grafanaMetrics[key];
  }
}
metricForm.onsubmit=e=> { e.preventDefault(); changeMetric('save'); };
el('metric-preview').onclick=()=>changeMetric('preview');
el('metric-clear').onclick=()=>changeMetric('clear');

// Only status strings are read back. Configuration never enters cards or storage.
let sourceStates = null, sourceId = '', sourceBusy = false;
const sourceDialog = el('source-dialog'), sourceForm = el('source-form');
const sourceDefinitions = {
  agents:{name:'AI Agents',help:'Read Hermes exporter or agent status endpoints. Enter one URL per line. An access token is optional.',fields:[['url','Endpoint URLs','textarea',true],['token','Access token (optional)','password']]},
  grafana:{name:'Grafana',help:'Connect your Grafana, then choose a metric to show on your display. Your optional access token stays on this computer.',fields:[['url','Grafana URL','url',true],['token','Access token (optional)','password'],['uid','Prometheus datasource UID (optional)','text'],['query','Prometheus query (optional)','textarea'],['unit','Unit (optional)','text']]},
  trello:{name:'Trello',help:'Read due dates from private iCalendar links, one per line. Treat these links like passwords.',fields:[['feed','Private iCalendar links','textarea',true]]},
  azure:{name:'Azure',help:'Uses your Azure CLI login (az login). Leave subscription blank for the current subscription. The bar compares costs with your budget or, without one, the Azure forecast. If neither is available it shows elapsed time this month.',fields:[['subscription','Subscription GUID (optional)','text'],['budget','Monthly budget (optional)','text']]},
  aws:{name:'AWS',help:'Uses an existing AWS profile via aws configure export-credentials, or the companion’s environment. Leave profile blank to use the default.',fields:[['profile','AWS profile (optional)','text'],['budget','Monthly budget (optional)','text']]}
};
function sourceLogo(id) {
  const logo = node('span','source-logo source-'+id);
  logo.setAttribute('aria-hidden','true');
  return logo;
}
for (const [id,def] of Object.entries(sourceDefinitions)) {
  const available = sourceLogo(id); available.id = 'available-'+id; available.title = def.name; available.hidden = true;
  el('provider-icons').append(available);
  const add = node('button','',def.name); add.id = 'add-'+id; add.hidden = true; add.type = 'button'; add.setAttribute('aria-haspopup','dialog');
  add.prepend(sourceLogo(id)); add.onclick = () => openSource(id,false); el('provider-list').append(add);
  const card = node('section','source-card'); card.id = id+'-settings'; card.hidden = true;
  const heading = node('div','source-heading'), title = node('h2','',def.name);
  title.prepend(sourceLogo(id));
  const status = node('span','status'); status.id = id+'-status'; status.setAttribute('role','status');
  heading.append(title,status);
  const info = node('p','',phone ? 'Manage this connection on your paired computer. Arrange its pages under Widgets.' : def.help);
  const manage = node('button','','Disconnect '+def.name); manage.type='button'; manage.hidden=phone;
  manage.onclick=() => openSource(id,true);
  card.append(heading,info,manage);
  if (id==='grafana') {
    if (!phone) info.textContent='Add independent metrics here, then add saved metrics to your display under Widgets.';
    card.insertBefore(el('grafana-metrics'),manage);
  }
  el('sources-settings').append(card);
}
function renderSources() {
  let available = false;
  for (const id of Object.keys(sourceDefinitions)) {
    const state = sourceStates?.[id], supported = ['off','connected','error','loading'].includes(state);
    const add = supported && state === 'off' && !phone;
    el('add-'+id).hidden = el('available-'+id).hidden = !add;
    el(id+'-settings').hidden = !supported || state === 'off';
    el(id+'-status').textContent = ({connected:'Connected',error:'Check access',loading:'Loading…'})[state] || '';
    available ||= add;
  }
  renderMetricCards();
  return available;
}
function closeSource() {
  sourceDialog.close(); sourceForm.reset(); el('source-fields').replaceChildren();
  el('source-feedback').textContent = ''; sourceId = '';
}
function openSource(id,disconnect) {
  if (phone || sourceBusy || !sourceStates) return;
  sourceId = id; sourceForm.reset(); el('source-fields').replaceChildren(); el('source-feedback').textContent='';
  const def = sourceDefinitions[id];
  el('source-title').textContent = (disconnect ? 'Disconnect ' : 'Connect ')+def.name;
  el('source-title').prepend(sourceLogo(id));
  el('source-help').textContent = disconnect ? 'Remove this connection from the companion. Its display pages can be removed under Widgets.' : def.help;
  sourceForm.dataset.disconnect = String(disconnect);
  el('source-save').textContent = disconnect ? 'Disconnect' : 'Connect '+def.name;
  let advanced;
  if (!disconnect && id==='grafana') { advanced=node('details','source-advanced'); advanced.append(node('summary','','Advanced · manual metric (restricted accounts)')); }
  if (!disconnect) for (const [name,text,type,required] of def.fields) {
    const label = node('label','',text), input = node(type === 'textarea' ? 'textarea' : 'input','');
    input.id='source-'+name; input.name=name; input.required=!!required;
    if (type !== 'textarea') input.type=type;
    else input.rows=3;
    input.autocomplete='off'; input.spellcheck=false; input.maxLength=type==='textarea'?8192:2048;
    label.htmlFor=input.id; label.append(input); (advanced && ['uid','query','unit'].includes(name) ? advanced : el('source-fields')).append(label);
  }
  if (advanced) el('source-fields').append(advanced);
  sourceDialog.showModal();
}
el('source-back').onclick=closeSource;
sourceDialog.oncancel=e => { e.preventDefault(); closeSource(); };
sourceDialog.onclose=() => { sourceForm.reset(); el('source-fields').replaceChildren(); sourceId=''; };
sourceForm.onsubmit=async e => {
  e.preventDefault();
  if (phone || sourceBusy || !sourceId) return;
  const id=sourceId, disconnect=sourceForm.dataset.disconnect==='true';
  const config=Object.fromEntries(new FormData(sourceForm));
  if (!disconnect && id==='grafana' && Boolean(config.uid.trim()) !== Boolean(config.query.trim())) {
    el('source-feedback').textContent='Provide both datasource UID and query, or leave both blank.'; return;
  }
  const body=JSON.stringify(disconnect ? {id,disconnect:true} : {id,config});
  sourceForm.reset();
  sourceBusy=true; el('source-save').disabled=true;
  el('source-feedback').textContent=disconnect?'Disconnecting…':'Checking read access…';
  ++refreshSequence;
  try {
    const response=await fetch('/api/sources',{method:'POST',credentials:'same-origin',referrerPolicy:'same-origin',headers:{'Content-Type':'application/json','X-Meter-Dashboard':'1'},body});
    if (response.status !== 200) throw Error();
    if (sourceId===id) { closeSource(); expandAccounts(false); }
    await refresh();
  } catch {
    if (sourceId===id) el('source-feedback').textContent='Could not save this connection. Check your settings and try again.';
  } finally { sourceBusy=false; el('source-save').disabled=false; }
};

function render() {
  const d = current(), draft = layouts.get(d?.id);
  const ready = d?.online && !d.stale && !d.pending && !sending && !draft;
  renderWidgets(draft ? {...d,pages:draft.desired} : d, ready || !!(draft && d.online));
  renderAutomation(d, ready);
  renderKey(d, ready);
  const source = accountSource(d);
  renderGithub(source, source===d ? ready : !sending);
  renderClockodo(d);
  renderAccounts(source);
  el('picker').hidden = panels.length < 2;
  el('link').textContent = d?.online ? 'Connected' : d ? 'Offline' : 'Waiting';
  el('feedback').textContent = !d ? 'No compatible display yet. Pair over Wi-Fi and update both the companion and display. Firmware 1.2.9 cannot report settings.' : !d.online ? 'Last reported settings. Reconnect your display to make changes.' : d.pending ? 'Waiting for the display to acknowledge the request…' : d.result || 'Settings reported by your paired display.';
  if (!edited && d) el('brightness').value = d.brightness;
  el('brightness').disabled = !ready;
  el('level').textContent = d ? `${edited ? el('brightness').value : d.brightness}%` : '—';
  el('address').textContent = d ? d.address.replace(/^::ffff:/,'') : 'No display connected.';
  document.querySelector('[data-action=install]').hidden = !(d?.flags & 8);
  el('account').textContent = d?.count ? `Account ${d.index} of ${d.count}` : 'No account reported.';
  el('ota').textContent = d?.ota || 'No update status reported.';
  el('version').textContent = `Firmware: ${d?.release || '—'}`;
  const theme = d?.flags & 32 ? 'light' : 'dark';
  document.body.dataset.theme = theme;
  el('theme-hint').hidden = !d || !!(d.flags & 64);
  el('link').classList.toggle('online', !!d?.online);
  el('feedback').hidden = !!(d?.online && !d.pending && (!d.result || d.result === 'Display acknowledged'));
  if (draft) {
    el('feedback').hidden = false;
    el('feedback').textContent = 'Saving layout… Keep this page open until saved.';
  }
  const flag = {dim:1,wifi:2,check:4,install:8,reset:16,'theme-light':64,'theme-dark':64};
  for (const b of buttons) {
    const a = b.dataset.action;
    if (a.startsWith('theme-')) b.setAttribute('aria-pressed', String(!!(d?.flags & 64) && a === `theme-${theme}`));
    b.disabled = !ready || (flag[a] && !(d.flags & flag[a])) || (['next','previous'].includes(a) && d.count < 2);
    if (a === 'night' || a === 'dim') {
      const on = d && (a === 'night' ? d.night : d.autoDim);
      b.hidden = !d;
      b.setAttribute('aria-checked', String(!!on));
    }
  }
}
// Personal computer only. The phone serves the same static assets but has no
// access to local service details or the update endpoint.
let checkUntil = 0, checkError = '';
function renderCompanion(c) {
  const card = el('companion'), button = el('companion-check');
  card.hidden = phone || !c;
  if (card.hidden) return;
  const states = {
    current:['In sync','Checks follow the last confirmed display version, not the latest GitHub release.'],
    waiting:['Waiting for display','Keep the display online so it can confirm its firmware version.'],
    ahead:['Companion newer','The companion stays on its current version. Check for display updates below.'],
    updating:['Updating','Installing the signed update. The companion may briefly disconnect.'],
    failed:['Update failed','The last update did not finish. Check your connection. Automatic retries are limited to one every five minutes.'],
    disabled:['Updates off','Run the companion installer to restore automatic updates.'],
    unreported:['Restart needed','Restart the service or computer to enable the new update controls.'],
  };
  const stopped = c.issues?.includes('MANAGED_SERVICE_STOPPED');
  const [label,hint] = !c.managed ? [stopped ? 'Service stopped' : 'Standalone',
    c.registeredRelease || stopped ? 'A separate copy is running instead of your installed service. Open the installer and choose the companion service to repair it.' : 'This copy does not update automatically. Use the companion installer to set up a managed service.'] : states[c.updateState] || states.waiting;
  const warning = !c.managed || ['failed','disabled','unreported'].includes(c.updateState);
  card.dataset.warning = String(warning);
  el('companion-state').textContent = label;
  el('companion-release').textContent = c.release || 'Unknown';
  el('companion-display').textContent = c.displayRelease || 'Not confirmed';
  el('companion-auto').textContent = c.autoUpdate == null ? 'Unknown' : c.autoUpdate ? 'On' : 'Off';
  el('companion-kind').textContent = ({'windows-service':'Windows service',systemd:'Linux user service',launchd:'macOS login service',standalone:'Standalone process'})[c.installation] || 'Managed service';
  el('companion-time').textContent = c.registeredRelease ? `Installed service: ${c.registeredRelease}` : c.lastUpdate ? `Last updated ${new Date(c.lastUpdate).toLocaleString()}` : c.lastCheck ? `Last checked ${new Date(c.lastCheck).toLocaleString()}` : '';
  el('companion-guide').hidden = !warning;
  button.hidden = !c.autoUpdate;
  const checking = Date.now() < checkUntil;
  button.disabled = checking || c.updateState === 'updating';
  button.textContent = c.updateState === 'updating' ? 'Updating…' : checking && !checkError ? 'Check requested' : 'Check for updates';
  el('companion-hint').textContent = (checking && checkError) || hint;
}
el('companion-check').onclick = async () => {
  if (phone || Date.now() < checkUntil) return;
  checkUntil = Date.now() + 10000;
  checkError = '';
  el('companion-check').disabled = true;
  try {
    const r = await fetch('/api/companion/check',{method:'POST',credentials:'same-origin',headers:{'X-Meter-Dashboard':'1'}});
    if (!r.ok) throw Error();
  } catch { checkError = 'Could not start a check. Try again shortly.'; }
  await refresh();
};
let refreshSequence = 0;
async function refresh() {
  const sequence = ++refreshSequence;
  try {
    const r = await fetch('/api/display-settings',{cache:'no-store',credentials:'same-origin'}); if (expired(r)) return; if (!r.ok) throw Error();
    const data = await r.json();
    if (sequence !== refreshSequence || ended) return;
    panels = data.devices;
    clockState = data.clockodo;
    sourceStates = data.sources && typeof data.sources === 'object' ? data.sources : null;
    grafanaMetrics = data.grafanaMetrics && typeof data.grafanaMetrics === 'object' ? data.grafanaMetrics : {};
    companionGithub = !phone && data.github;
    renderCompanion(data.companion);
    reconcileLayouts();
    if (!current()) { selected = (panels.find(d => d.online) || panels[0])?.id || ''; edited = false; }
    el('panel').replaceChildren(...panels.map(d => new Option(`${d.address.replace(/^::ffff:/,'')} · ${d.id.slice(-4)}${d.online?'':' (offline)'}`, d.id, false, d.id === selected)));
    render();
  } catch { if (sequence !== refreshSequence || ended) return; panels = []; sourceStates=null; grafanaMetrics={}; if (sourceDialog.open) closeSource(); companionGithub=null; renderCompanion(null); render(); el('feedback').textContent = phone ? 'Display unavailable. Check your Wi-Fi connection.' : 'Companion unavailable. Check that the local service is running.'; }
}
el('panel').onchange = e => {selected=e.target.value;edited=false;render();};
el('brightness').oninput = () => {edited=true;el('level').textContent=`${el('brightness').value}%`;};
function postAction(id, action) {
  return fetch('/api/display-settings?'+new URLSearchParams({id,action}),{
    method:'POST',referrerPolicy:'same-origin',credentials:'same-origin',headers:{'X-Meter-Dashboard':'1'}
  });
}
async function postLayout(id, q) {
  ++refreshSequence;
  q.sent = q.desired;
  q.posting = true;
  try {
    const r = await postAction(id, 'pages-' + q.sent);
    if (expired(r)) return;
    if (!r.ok) throw Error();
  } catch {
    layouts.delete(id);
    layoutErrors.add(id);
    render();
  }
  q.posting = false;
  await refresh();
  if (selected === id && layoutErrors.has(id)) {
    el('feedback').hidden = false;
    el('feedback').textContent = 'Request not accepted. Check the display connection and retry.';
  }
}
function reconcileLayouts() {
  for (const [id,q] of layouts) {
    if (q.posting) continue;
    const d = panels.find(p => p.id === id);
    if (d?.online && (d.pending === true || d.pending === 'pages-' + q.sent)) continue;
    // Never replay over a rejection, a different writer or a lost connection.
    if (!d?.online || d.pending || d.pages !== q.sent || !validPages({...d,pages:q.desired})) {
      layouts.delete(id);
      layoutErrors.add(id);
    } else if (q.desired === q.sent) layouts.delete(id);
    else void postLayout(id, q);
  }
}
async function sendAction(a) {
  if (companionGithub && !wanted?.key && ['gh-connect','gh-off'].includes(a)) {
    if (sending) return;
    ++refreshSequence; sending=true; render();
    let ok=false;
    try {
      const r=await fetch('/api/github?'+new URLSearchParams({action:a}),{method:'POST',credentials:'same-origin',headers:{'X-Meter-Dashboard':'1'}});
      ok=r.ok;
    } catch { /* Show an inline error after readback. */ }
    sending=false;
    await refresh();
    if (!ok) {
      if (wanted) wanted.started=false;
      el('github-info').textContent='Connection request failed. Please try again.';
    }
    return;
  }
  const d=current(); if (!d?.online) return;
  const draft = layouts.get(d.id);
  if (a.startsWith('pages-')) {
    const pages = a.slice(6);
    if (!validPages({...d,pages}) || (!draft && (d.pending || sending))) return;
    if (draft) draft.desired = pages;
    else {
      layoutErrors.delete(d.id);
      const q = {desired:pages};
      layouts.set(d.id,q);
      void postLayout(d.id,q);
    }
    render();
    return;
  }
  if (draft || d.pending || sending) return;
  if (a==='brightness') a+=`-${el('brightness').value}`;
  if (a==='night') a+=d.night?'-0':'-1';
  if (a==='dim') a+=d.autoDim?'-0':'-1';
  ++refreshSequence; sending=true;render();let failed=false;
  try {const r=await postAction(d.id,a);if(expired(r)) return;failed=!r.ok;} catch {failed=true;}
  sending=false;
  if (!failed && a.startsWith('brightness-')) edited=false;
  await refresh();
  if (failed) {
    if (wanted) { wanted.started = false; el('github-info').textContent = 'Connection failed. Please try again.'; }
    el('feedback').hidden=false;
    el('feedback').textContent='Request not accepted. Check the display connection and retry.';
  }
}
for (const b of buttons) b.onclick = () => sendAction(b.dataset.action);
async function poll(){if(ended)return;await refresh();if(!ended)setTimeout(poll,2500);} poll();
