(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const canvas = $('field'), ctx = canvas.getContext('2d');
  const host = location.search === '?windows=1' && window.chrome?.webview;
  let pinned = false, heartbeat = 0;
  if (host) {
    $('mode-name').textContent = 'Windows 原始输入';
    $('input-info').textContent = 'Windows 会把系统光标固定在准星处，转向使用鼠标原始位移。';
  }
  const games = {
    cs2: { name: 'Counter-Strike 2', yaw: 0.022 },
    valorant: { name: 'VALORANT', yaw: 0.07 },
    apex: { name: 'Apex Legends', yaw: 0.022 },
    custom: { name: '自定义游戏', yaw: null }
  };
  const KEY = 'angle-lab-v3', PREVIOUS_KEY = 'angle-lab-v2', LEGACY_KEY = 'angle-lab-v1';
  const DEFAULTS = { game: 'cs2', dpi: 800, sensitivity: 1, step: 100, customYaw: 0.022 };
  const TARGETS = 12, LIMIT = 30, RAD = Math.PI / 180;
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const fmt = (n, digits = 2) => Number(n).toLocaleString('en-US', { maximumFractionDigits: digits });
  const esc = value => String(value).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  function cleanSettings(s = {}) {
    return {
      game: Object.hasOwn(games, s.game) ? s.game : DEFAULTS.game,
      dpi: Number.isInteger(+s.dpi) && +s.dpi >= 50 && +s.dpi <= 64000 ? +s.dpi : DEFAULTS.dpi,
      sensitivity: +s.sensitivity >= .001 && +s.sensitivity <= 100 ? +s.sensitivity : DEFAULTS.sensitivity,
      step: [50, 100, 200, 400].includes(+s.step) ? +s.step : DEFAULTS.step,
      customYaw: +s.customYaw >= .000001 && +s.customYaw <= 10 ? +s.customYaw : DEFAULTS.customYaw
    };
  }
  function withYaw(s) {
    return { ...s, yaw: games[s.game].yaw || s.customYaw };
  }
  function cleanSession(s) {
    if (!s || !s.settings || !Array.isArray(s.records)) return null;
    const records = s.records.filter(r => r && Number.isInteger(r.dpi) && r.dpi >= 50 && r.dpi <= 64000 &&
      Number.isInteger(r.hits) && r.hits >= 0 && r.hits <= TARGETS &&
      Number.isInteger(r.misses) && r.misses >= 0 &&
      Number.isFinite(r.seconds) && r.seconds > 0 && r.seconds <= LIMIT);
    const inputMode = ['native', 'raw', 'system', 'calibrated'].includes(s.inputMode) ? s.inputMode : 'calibrated';
    const layout = ['free', 'balanced'].includes(s.layout) ? s.layout : 'previous';
    return records.length ? { date: s.date, settings: withYaw(cleanSettings(s.settings)), records, inputMode, layout } : null;
  }
  let saved = { settings: { ...DEFAULTS }, draft: null, history: [] };
  let legacy = [], migratedDraft = false, archivedLayout = false, archivedInput = false;
  try {
    const data = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (data) {
      saved.settings = cleanSettings(data.settings);
      saved.draft = cleanSession(data.draft);
      saved.history = Array.isArray(data.history) ? data.history.map(cleanSession).filter(Boolean).slice(0, 50) : [];
      if (saved.draft && (saved.draft.layout !== 'free' || (!host && saved.draft.inputMode === 'raw'))) {
        archivedInput = saved.draft.layout === 'free';
        saved.history.unshift(saved.draft);
        saved.draft = null; archivedLayout = true;
      }
    } else {
      const previous = JSON.parse(localStorage.getItem(PREVIOUS_KEY) || 'null');
      if (previous) {
        saved.settings = cleanSettings(previous.settings);
        const draft = cleanSession(previous.draft);
        migratedDraft = Boolean(draft);
        saved.history = [
          ...(draft ? [draft] : []),
          ...(Array.isArray(previous.history) ? previous.history.map(cleanSession).filter(Boolean) : [])
        ].slice(0, 50);
      }
    }
    const old = JSON.parse(localStorage.getItem(LEGACY_KEY) || 'null');
    legacy = Array.isArray(old?.history) ? old.history.filter(r => r && Array.isArray(r.trials)).slice(0, 50) : [];
  } catch (_) { /* Local storage may be unavailable. */ }
  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify(saved)); return true; }
    catch (_) { return false; }
  }
  if (migratedDraft || archivedLayout) persist();
  let session = saved.draft;
  if (session) saved.settings = { ...saved.settings, ...session.settings, dpi: saved.settings.dpi };
  let state = session ? 'review' : 'ready';
  let pendingLock = null, live = null, target = null, clutchStart = null;
  const hasLock = () => host ? pinned : document.pointerLockElement === canvas;
  let camera = { yaw: 0, pitch: 0 };
  let width = 1, height = 1, frameId = 0, lastSecond = -1;

  function fillSettings(s) {
    $('game').value = s.game;
    $('dpi').value = s.dpi;
    $('sensitivity').value = s.sensitivity;
    $('dpi-step').value = s.step;
    $('custom-yaw').value = s.customYaw;
  }
  function readSettings() {
    const s = {
      game: $('game').value, dpi: Number($('dpi').value),
      sensitivity: Number($('sensitivity').value), step: Number($('dpi-step').value),
      customYaw: Number($('custom-yaw').value)
    };
    if (!Object.hasOwn(games, s.game) || !Number.isInteger(s.dpi) || s.dpi < 50 || s.dpi > 64000 ||
        !Number.isFinite(s.sensitivity) || s.sensitivity < .001 || s.sensitivity > 100 ||
        ![50, 100, 200, 400].includes(s.step) ||
        (s.game === 'custom' && (!Number.isFinite(s.customYaw) || s.customYaw < .000001 || s.customYaw > 10))) return null;
    return withYaw(s);
  }
  function restState() {
    return session?.records.length ? 'review' : 'ready';
  }
  function note(message) {
    $('notice').textContent = message || '';
    $('notice').hidden = !message;
  }
  function updateDerived() {
    $('custom-yaw-wrap').hidden = $('game').value !== 'custom';
    const s = readSettings();
    $('step-example').textContent = s ? '从 ' + s.dpi + ' DPI 出发，可试 ' +
      [s.dpi - s.step, s.dpi + s.step].filter(d => d >= 50 && d <= 64000).join(' 或 ') + ' DPI。' : '';
    $('edpi').textContent = s ? fmt(s.dpi * s.sensitivity) : '—';
    $('cm360').innerHTML = s ? fmt(914.4 / (s.dpi * s.sensitivity * s.yaw)) + ' <em>cm / 360°</em>' : '—';
  }
  function updateMetrics() {
    const records = session?.records || [];
    const active = state === 'running' || state === 'preview';
    const record = active ? live : records[records.length - 1];
    $('metric-round').textContent = state === 'preview' ? '练习' : state === 'running' ? records.length + 1 : records.length;
    $('metric-hits').textContent = record?.hits || 0;
    const total = record ? record.hits + record.misses : 0;
    $('metric-accuracy').textContent = total ? Math.round(record.hits / total * 100) + '%' : '—';
  }
  function updateUI() {
    const labels = {
      ready: ['准备训练', '开始本轮训练', host ? '开始后光标固定在准星处，按 Esc 退出。' : '多屏用户请双击项目里的「启动训练.cmd」启用系统锁定。'],
      running: ['训练中 · 鼠标已锁定', '训练中', '可连续转身，按 Esc 释放鼠标。'],
      preview: ['练习中 · 鼠标已锁定', '练习中', '可连续转身，按 Esc 释放鼠标。'],
      review: ['本轮已记录', '开始下一轮', '查看成绩后，自行调整或保持 DPI，再填写下一轮档位。']
    };
    const [status, action, help] = labels[state];
    $('status').querySelector('span').textContent = pendingLock ? '等待鼠标锁定' : status;
    $('status').classList.toggle('live', hasLock());
    $('main-action').querySelector('span').textContent = action;
    const busy = Boolean(pendingLock || live);
    $('main-action').disabled = busy;
    $('guide-start').disabled = busy;
    $('guide-start').textContent = busy ? action : '开始第 ' + ((session?.records.length || 0) + 1) + ' 轮训练';
    $('preview-action').hidden = busy;
    $('action-note').textContent = pendingLock ? (host ? '正在固定系统光标…' : '请允许浏览器锁定鼠标。') : help;
    for (const el of document.querySelectorAll('nav button, .result-actions button')) el.disabled = busy;
    const fixed = Boolean(session?.records.length);
    for (const id of ['game', 'sensitivity', 'custom-yaw']) $(id).disabled = busy || fixed;
    $('dpi').disabled = busy; $('dpi-step').disabled = busy;
    $('fixed-help').textContent = fixed ? '本组游戏和灵敏度已固定，结束并保存后可修改。' : '完成首轮后锁定游戏和灵敏度。';
    $('turn-angle').hidden = !live;
    $('clutch-overlay').hidden = clutchStart === null;
    $('arena-hint').textContent = busy ? '移动鼠标，将准星对准目标' : '开始训练后移动鼠标瞄准';
    updateMetrics(); invalidateScene();
  }
  $('settings-form').addEventListener('submit', e => e.preventDefault());
  $('settings-form').addEventListener('input', () => {
    updateDerived();
    const s = readSettings();
    if (s) {
      saved.settings = s;
      if (session) session.settings.step = s.step;
      persist();
    }
    note(''); updateUI();
    if (session) renderCurrent();
  });

  function releaseLock() {
    if (host) {
      clearInterval(heartbeat);
      pinned = false;
      document.body.classList.remove('pinned');
      host.postMessage('release');
      return;
    }
    if (hasLock()) document.exitPointerLock();
  }
  function failLock(request, message) {
    if (pendingLock !== request) return;
    pendingLock = null;
    if (host) releaseLock();
    note(message);
    updateUI();
  }
  async function requestLock(kind) {
    if (pendingLock || live) return;
    const settings = readSettings();
    if (!settings) {
      note('请填写有效的 DPI、灵敏度和旋转系数。');
      $('settings-form').reportValidity();
      return;
    }
    if (!host && !canvas.requestPointerLock) {
      note('此页面无法锁定鼠标。请在桌面浏览器中直接打开训练页。');
      return;
    }
    const request = { kind, settings, mode: host ? 'native' : 'system', legacy: false };
    pendingLock = request;
    note('');
    updateUI();
    canvas.scrollIntoView({ block: 'nearest' });
    if (host) {
      canvas.focus({ preventScroll: true });
      const rect = canvas.getBoundingClientRect();
      const x = Math.round((rect.left + rect.width / 2) / innerWidth * 100000);
      const y = Math.round((rect.top + rect.height / 2) / innerHeight * 100000);
      host.postMessage('lock ' + x + ' ' + y);
      setTimeout(() => failLock(request, 'Windows 没有确认锁定，训练未开始。请重试。'), 2000);
      return;
    }
    try {
      // On Windows, Chromium skips cursor recentering for unadjusted movement.
      canvas.focus({ preventScroll: true });
      const lock = canvas.requestPointerLock();
      request.legacy = !lock?.then;
      if (!request.legacy) await lock;
    } catch (_) {
      failLock(request, '鼠标未锁定，训练未开始。请让页面保持前台，允许锁定鼠标后重试。');
    }
  }
  function stopTraining() {
    if (!live) return;
    const practice = state === 'preview';
    clutchStart = null; live = null; target = null; state = restState();
    releaseLock();
    note(practice ? '已退出练习，成绩未计入预测。' : '鼠标锁定已解除，本轮未计分。点击开始可重试。');
    updateUI();
  }
  document.addEventListener('pointerlockerror', () => {
    if (pendingLock?.legacy) failLock(pendingLock, '浏览器未能锁定鼠标，请允许锁定后重试。');
  });
  function lockChanged() {
    if (!hasLock()) { stopTraining(); return; }
    if (live) return;
    const request = pendingLock;
    if (!request) { releaseLock(); return; }
    pendingLock = null;
    if (request.kind === 'preview') startPreview(request.settings);
    else startTrial(request.settings, request.mode);
    note('');
    updateUI();
  }
  if (host) {
    host.addEventListener('message', ({data}) => {
      if (data === 'locked') {
        if (!pendingLock || document.hidden || !document.hasFocus()) {
          if (pendingLock) failLock(pendingLock, '请将训练窗口切到前台后重试。');
          else releaseLock();
          return;
        }
        pinned = true;
        document.body.classList.add('pinned');
        heartbeat = setInterval(() => host.postMessage('ping'), 300);
        lockChanged();
      } else if (data === 'failed' || data === 'released') {
        if (pendingLock) failLock(pendingLock, 'Windows 未能固定光标。请将训练窗口切到前台后重试。');
        else if (live) stopTraining();
      } else if (pinned && live && (data.startsWith('move ') || data.startsWith('shot '))) {
        const [kind, x, y] = data.split(' ');
        host.postMessage('ack');
        moveAim(Number(x), Number(y));
        if (kind === 'shot') shoot();
      }
    });
    window.addEventListener('pagehide', releaseLock);
    window.addEventListener('resize', stopTraining);
    window.addEventListener('wheel', e => { if (pinned) e.preventDefault(); }, { passive: false });
  } else {
    document.addEventListener('pointerlockchange', lockChanged);
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    if (pendingLock) failLock(pendingLock, '页面已切换，请重新开始。');
    stopTraining();
  });
  function releaseClutch() {
    if (clutchStart === null) return;
    if (live) live.start += Math.max(0, performance.now() - clutchStart);
    clutchStart = null; lastSecond = -1;
    $('clutch-overlay').hidden = true;
  }
  document.addEventListener('keydown', e => {
    if (host && pinned && e.key === 'Escape') { stopTraining(); return; }
    if (e.code !== 'Space' || !live || !hasLock()) return;
    e.preventDefault();
    if (clutchStart !== null || e.repeat) return;
    clutchStart = performance.now();
    $('clutch-overlay').hidden = false;
    $('arena-hint').textContent = '归位暂停 · 松开空格继续';
  });
  document.addEventListener('keyup', e => {
    if (e.code === 'Space' && clutchStart !== null) { e.preventDefault(); releaseClutch(); }
  });
  window.addEventListener('blur', stopTraining);
  $('main-action').addEventListener('click', () => requestLock('trial'));
  $('guide-start').addEventListener('click', () => requestLock('trial'));
  $('preview-action').addEventListener('click', () => requestLock('preview'));
  document.addEventListener('mousemove', e => {
    if (!host && hasLock()) moveAim(e.movementX, e.movementY);
  });
  function moveAim(dx, dy) {
    if (!live || clutchStart !== null) return;
    const degrees = live.settings.sensitivity * live.settings.yaw;
    camera.yaw += dx * degrees;
    camera.pitch = clamp(camera.pitch - dy * degrees, -85, 85);
  }
  document.addEventListener('mousedown', e => {
    if (!hasLock()) return;
    e.preventDefault();
    if (!host && e.button === 0) shoot();
  });
  function shoot() {
    if (!live || clutchStart !== null) return;
    if (state === 'running' && (performance.now() - live.start) / 1000 >= LIMIT) { finishTrial(); return; }
    const p = projectTarget(target);
    if (p && Math.hypot(p.x - width / 2, p.y - height / 2) <= p.radius) {
      live.hits++;
      if (live.hits % TARGETS === 0) {
        if (state === 'running') { finishTrial(); return; }
        live.pattern++;
        live.path = makePath(live.pattern, camera.yaw);
      }
      target = live.path[live.hits % TARGETS];
    } else live.misses++;
    updateMetrics();
  }
  document.addEventListener('contextmenu', e => { if (hasLock()) e.preventDefault(); });

  function makePath(pattern, yaw = 0) {
    let seed = 731 + pattern * 997;
    const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const path = [];
    for (let i = 0; i < TARGETS; i++) {
      // Each turn is relative to the preceding target. Keep a repeatable path across DPI settings.
      yaw += (random() < .5 ? -1 : 1) * (10 + random() * 20);
      path.push({ yaw, pitch: (random() * 2 - 1) * 8 });
    }
    return path;
  }
  function startPreview(s) {
    camera = { yaw: 0, pitch: 0 };
    const path = makePath(0);
    live = { settings: s, hits: 0, misses: 0, start: performance.now(), path, pattern: 0 };
    target = path[0]; lastSecond = -1; state = 'preview';
  }
  function startTrial(s, inputMode) {
    if (!session) session = { date: new Date().toISOString(), settings: { ...s }, records: [] };
    if (!session.records.length) {
      session.settings = { ...s };
      session.inputMode = inputMode;
      session.layout = 'free';
    }
    const repeats = session.records.filter(r => r.dpi === s.dpi).length;
    const path = makePath(repeats);
    camera = { yaw: 0, pitch: 0 };
    live = { settings: s, hits: 0, misses: 0, start: performance.now(), path };
    target = path[0]; lastSecond = -1; state = 'running';
  }
  function finishTrial() {
    if (state !== 'running' || !live) return;
    const seconds = Math.min(LIMIT, Math.max(.1, (performance.now() - live.start) / 1000));
    session.records.push({
      dpi: live.settings.dpi, hits: live.hits, misses: live.misses, seconds, date: new Date().toISOString()
    });
    session.settings.step = live.settings.step;
    saved.settings = { ...live.settings };
    saved.draft = session; const stored = persist();
    clutchStart = null; live = null; target = null; state = 'review'; releaseLock(); updateUI();
    renderCurrent(); note(stored ? '本轮成绩已保存。下一轮可保持或手动调整 DPI。' : '本轮成绩仅保留在当前页面，浏览器无法保存数据。');
    showSummary(stored);
  }

  function nextSetting(current, groups, prediction, step) {
    const measured = groups.find(g => g.dpi === current);
    if (measured.hits < 3) return [current, '该档累计命中不足 3 个，先保持当前 DPI 再测一轮。'];
    if (prediction && prediction.dpi !== current) {
      const delta = prediction.dpi - current;
      return [current + Math.sign(delta) * Math.min(step, Math.abs(delta)), '向当前预测值靠近，每轮最多调整一个步长。'];
    }
    const neighbors = [current + step, current - step].filter(d => d >= 50 && d <= 64000);
    const next = neighbors.find(d => !groups.some(g => g.dpi === d && g.hits >= 3));
    if (next) return [next, prediction ? '补测相邻档位，确认当前高分是否稳定。' : '先比较相邻档位，判断提高或降低 DPI 后的表现。'];
    return [current, '保持当前档位复测，或减小预测精度的步长，进一步比较。'];
  }
  const summary = $('round-summary');
  function showSummary(stored) {
    const records = session.records, step = session.settings.step;
    const round = groupRecords(records.slice(-1))[0];
    const groups = groupRecords(records), prediction = predict(groups, step);
    const [next, reason] = nextSetting(round.dpi, groups, prediction, step);
    const diff = next - round.dpi;
    const adjustment = diff ? (diff > 0 ? '增加 ' : '降低 ') + Math.abs(diff) + ' DPI' : '保持不变';
    const accuracy = round.hits + round.misses ? fmt(round.accuracy * 100, 1) + '%' : '—';
    $('summary-title').textContent = '第 ' + records.length + ' 轮汇总';
    $('summary-data').innerHTML = '<p>' + round.dpi + ' DPI · 用时 ' + fmt(round.seconds, 1) +
      ' 秒 · 得分 ' + fmt(round.score, 3) + '</p><div class="metrics">' +
      '<div><small>命中目标</small><strong>' + round.hits + ' / ' + TARGETS + '</strong></div>' +
      '<div><small>命中率</small><strong>' + accuracy + '</strong></div>' +
      '<div><small>每秒命中</small><strong>' + fmt(round.speed) + '</strong></div></div>' +
      '<div class="result-highlight"><small>下一轮推荐 · ' + adjustment + '</small><strong>' +
      next + ' DPI</strong><small>' + reason + '</small></div>' +
      (prediction ? '<p>本组预测值 <b>' + prediction.dpi + ' DPI</b> · 已比较 ' + prediction.eligible +
        ' 个档位</p>' + (prediction.close ? '<p class="muted">前两档得分接近，建议重复测试。</p>' : '') :
        '<p>还需至少两个不同档位各累计命中 3 个目标，才能预测适合你的 DPI。</p>') +
      '<p class="muted">请先在鼠标驱动中手动设置，再到第 2 步填写实际 DPI。也可以自行选择其他档位。</p>' +
      (stored ? '' : '<p>本轮成绩仅保留在当前页面。</p>');
    summary.showModal();
  }
  $('close-summary').onclick = () => summary.close();
  $('view-results').onclick = () => {
    summary.close();
    $('results-panel').scrollIntoView({block:'start'});
  };
  $('prepare-next').onclick = () => {
    summary.close();
    $('dpi').focus();
    $('dpi').select();
    $('dpi').scrollIntoView({block:'center'});
  };

  function groupRecords(records) {
    const groups = new Map();
    for (const r of records) {
      if (!groups.has(r.dpi)) groups.set(r.dpi, { dpi: r.dpi, rounds: 0, hits: 0, misses: 0, seconds: 0 });
      const g = groups.get(r.dpi);
      g.rounds++; g.hits += r.hits; g.misses += r.misses; g.seconds += r.seconds;
    }
    return [...groups.values()].map(g => {
      const accuracy = g.hits + g.misses ? g.hits / (g.hits + g.misses) : 0;
      const speed = g.seconds ? g.hits / g.seconds : 0;
      return { ...g, accuracy, speed, score: speed * accuracy };
    }).sort((a, b) => a.dpi - b.dpi);
  }

  function predict(groups, step) {
    const eligible = groups.filter(g => g.hits >= 3 && g.seconds > 0);
    if (eligible.length < 2) return null;
    const ranked = [...eligible].sort((a, b) => b.score - a.score || b.hits - a.hits);
    const best = ranked[0], index = eligible.indexOf(best);
    let dpi = best.dpi, estimated = false;
    // Estimate a local peak in log DPI only when the best measured point has neighbors.
    if (index > 0 && index < eligible.length - 1) {
      const left = eligible[index - 1], right = eligible[index + 1];
      const x1 = Math.log(left.dpi / best.dpi), x3 = Math.log(right.dpi / best.dpi);
      const slope1 = (left.score - best.score) / x1, slope3 = (right.score - best.score) / x3;
      const a = (slope3 - slope1) / (x3 - x1), b = slope3 - a * x3;
      const vertex = -b / (2 * a);
      const minGrid = Math.ceil(left.dpi / step) * step, maxGrid = Math.floor(right.dpi / step) * step;
      if (a < 0 && vertex > x1 && vertex < x3 && minGrid <= maxGrid) {
        const candidate = clamp(Math.round(best.dpi * Math.exp(vertex) / step) * step, minGrid, maxGrid);
        const x = Math.log(candidate / best.dpi);
        if (a * x * x + b * x > 0 && candidate !== best.dpi) {
          dpi = candidate; estimated = !groups.some(g => g.dpi === candidate);
        }
      }
    }
    const close = ranked[1].score >= best.score * .95;
    return { dpi, best, estimated, close, eligible: eligible.length,
      edge: index === 0 ? 'low' : index === eligible.length - 1 ? 'high' : null };
  }

  function dateLabel(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '未知日期' : date.toLocaleString('zh-CN');
  }
  function resultMarkup(result, controls) {
    const groups = groupRecords(result.records), prediction = predict(groups, result.settings.step);
    const maxScore = Math.max(0, ...groups.map(g => g.score));
    let headline;
    if (prediction) {
      const details = [
        prediction.estimated ? '根据相邻档位的成绩估算' : '根据已测档位的成绩',
        prediction.close ? '最高分与次高分接近，建议多测几轮' : '',
        prediction.edge === 'low' ? '当前最高分在有效档位范围低端，可自行决定是否继续降低' :
          prediction.edge === 'high' ? '当前最高分在有效档位范围高端，可自行决定是否继续提高' : ''
      ].filter(Boolean).join('。');
      headline = '<div class="result-highlight"><small>预测适合的 DPI</small><strong>' +
        fmt(prediction.dpi, 0) + ' DPI</strong><small>' + esc(details) + '。</small></div>';
    } else {
      headline = '<div class="result-highlight"><small>等待更多数据</small><strong>' +
        (groups.length === 1 ? fmt(groups[0].dpi, 0) + ' DPI' : '暂无预测') +
        '</strong><small>至少两个不同档位各命中 3 个目标后，显示初步预测。</small></div>';
    }
    return '<div class="section-kicker">DPI PREDICTION</div><h2 id="' +
      (controls ? 'results-title' : 'history-result-title') + '">训练数据与 DPI 预测</h2>' +
      '<p class="muted">' + esc(games[result.settings.game].name) + ' · 固定灵敏度 ' +
      fmt(result.settings.sensitivity, 4) + ' · ' + result.records.length + ' 轮</p>' + headline +
      '<h3>各档位表现</h3><div class="score-list">' + groups.map(g => {
        const width = maxScore ? g.score / maxScore * 100 : 0;
        return '<div class="score-row"><div class="score-label"><b>' + fmt(g.dpi, 0) +
          ' DPI</b><span>' + fmt(g.score, 3) + '</span></div><div class="score-track"><i style="width:' +
          width.toFixed(2) + '%"></i></div><small>' + g.rounds + ' 轮 · ' +
          Math.round(g.accuracy * 100) + '% 命中率 · ' + fmt(g.speed) + ' 命中/秒</small></div>';
      }).join('') + '</div><p class="muted">得分 = 每秒命中数 × 命中率。预测只使用本组实际填写的 DPI 和训练成绩。</p>' +
      '<h3>逐轮记录</h3><div class="table-wrap"><table class="result-table"><thead><tr><th>轮次</th><th>DPI</th>' +
      '<th>命中</th><th>命中率</th><th>用时</th></tr></thead><tbody>' +
      [...result.records].map((r, i) => '<tr><td>' + (i + 1) + '</td><td>' + fmt(r.dpi, 0) +
        '</td><td>' + r.hits + ' / ' + TARGETS + '</td><td>' +
        (r.hits + r.misses ? Math.round(r.hits / (r.hits + r.misses) * 100) + '%' : '—') +
        '</td><td>' + fmt(r.seconds, 1) + ' 秒</td></tr>').join('') + '</tbody></table></div>' +
      (controls ? '<div class="result-actions"><button class="secondary" type="button" id="undo-last">撤销上一轮</button>' +
        '<button class="primary" type="button" id="end-session">结束并保存本组</button></div>' : '');
  }
  function renderCurrent() {
    const box = $('results-panel');
    if (!session?.records.length) {
      box.innerHTML = '<div class="section-kicker">DPI PREDICTION</div><h2 id="results-title">训练数据与 DPI 预测</h2>' +
        '<p class="muted">完成训练后，这里会显示每轮成绩、各档位表现和 DPI 预测。请自行选择下一轮档位。</p>';
      return;
    }
    box.innerHTML = resultMarkup(session, true);
    $('undo-last').addEventListener('click', () => {
      session.records.pop();
      if (!session.records.length) session = null;
      saved.draft = session; persist(); state = restState(); updateUI(); renderCurrent();
      note('已撤销上一轮。');
    });
    $('end-session').addEventListener('click', () => {
      saved.history.unshift({ ...session, settings: { ...session.settings }, records: [...session.records] });
      saved.history = saved.history.slice(0, 50); saved.draft = null; session = null;
      persist(); state = restState(); updateUI(); renderCurrent();
      note('本组已保存到历史记录，可以开始新组。');
    });
  }
  function renderHistory() {
    const box = $('history-list'); box.replaceChildren();
    if (!saved.history.length && !legacy.length) {
      const p = document.createElement('p'); p.className = 'muted';
      p.textContent = '暂无已结束的训练组。结束并保存当前组后会显示在这里。'; box.appendChild(p); return;
    }
    for (const result of saved.history) {
      const details = document.createElement('details'), summary = document.createElement('summary');
      summary.className = 'history-entry';
      summary.textContent = dateLabel(result.date) + ' · ' + games[result.settings.game].name + ' · ' + result.records.length +
        ' 轮' + (result.inputMode === 'calibrated' ? ' · 旧版校准训练' : '') +
        (result.inputMode === 'raw' ? ' · 浏览器原始输入' : '') +
        (result.layout !== 'free' ? ' · 旧版靶位' : '');
      const content = document.createElement('div'); content.innerHTML = resultMarkup(result, false);
      details.append(summary, content); box.appendChild(details);
    }
    for (const old of legacy) {
      const details = document.createElement('details'), summary = document.createElement('summary');
      summary.className = 'history-entry';
      summary.textContent = dateLabel(old.date) + ' · 旧版虚拟灵敏度测试 · ' + old.trials.length + ' 轮';
      const body = document.createElement('div'); body.className = 'muted';
      const game = games[old.settings?.game]?.name || '未知游戏';
      const base = Number(old.settings?.dpi);
      body.textContent = game + (Number.isFinite(base) && base > 0 ? ' · 基准 ' + fmt(base, 0) + ' DPI' : '') +
        '。旧记录未记录实际切换的 DPI，不参与预测。';
      for (const t of old.trials) {
        if (!t || ![t.factor, t.hits, t.misses, t.seconds].every(Number.isFinite)) continue;
        const line = document.createElement('p');
        line.textContent = '相对灵敏度 ' + fmt(t.factor * 100, 0) + '% · 命中 ' + fmt(t.hits, 0) +
          ' · 失误 ' + fmt(t.misses, 0) + ' · ' + fmt(t.seconds, 1) + ' 秒';
        body.appendChild(line);
      }
      details.append(summary, body); box.appendChild(details);
    }
  }
  function showView(view) {
    $('work-view').hidden = view !== 'work'; $('history-view').hidden = view !== 'history';
    $('nav-work').classList.toggle('active', view === 'work');
    $('nav-history').classList.toggle('active', view === 'history');
    $('nav-work').removeAttribute('aria-current'); $('nav-history').removeAttribute('aria-current');
    $(view === 'work' ? 'nav-work' : 'nav-history').setAttribute('aria-current', 'page');
    $('crumb-current').textContent = view === 'work' ? '测试工作台' : '历史记录';
    if (view === 'history') renderHistory();
    else resize();
  }
  $('nav-work').addEventListener('click', () => showView('work'));
  $('nav-history').addEventListener('click', () => showView('history'));
  $('nav-guide').addEventListener('click', () => $('guide-dialog').showModal());
  $('close-guide').addEventListener('click', () => $('guide-dialog').close());

  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    width = rect.width; height = rect.height;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); invalidateScene();
  }
  function direction(yaw, pitch) {
    const y = yaw * RAD, p = pitch * RAD;
    return [Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p)];
  }
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  function projectTarget(t) {
    if (!t) return null;
    const y = camera.yaw * RAD, p = camera.pitch * RAD;
    const front = direction(camera.yaw, camera.pitch);
    const right = [Math.cos(y), 0, -Math.sin(y)];
    const up = [-Math.sin(y) * Math.sin(p), Math.cos(p), -Math.cos(y) * Math.sin(p)];
    const v = direction(t.yaw, t.pitch), depth = dot(v, front), f = width / 2;
    if (depth <= .02) return null;
    return { x: width / 2 + f * dot(v, right) / depth, y: height / 2 - f * dot(v, up) / depth,
      radius: Math.max(4, f * Math.tan(2 * RAD) / depth) };
  }
  function circle(x, y, r, stroke, lineWidth = 1) {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke();
  }
  function line(x1, y1, x2, y2, color, lineWidth = 1) {
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.strokeStyle = color; ctx.lineWidth = lineWidth; ctx.stroke();
  }
  function background() {
    const cx = width / 2, cy = height / 2;
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, '#14242b'); grad.addColorStop(.52, '#203a40'); grad.addColorStop(1, '#14252d');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, width, height);
    const glow = ctx.createRadialGradient(cx, cy * .88, 0, cx, cy * .88, width * .52);
    glow.addColorStop(0, '#71b49b32'); glow.addColorStop(1, '#15262d00'); ctx.fillStyle = glow; ctx.fillRect(0, 0, width, height);
    const active = state === 'running' || state === 'preview';
    const horizon = active ? clamp(cy + Math.tan(camera.pitch * RAD) * width / 2, height * .12, height * .9) : height * .49;
    const shift = active ? (camera.yaw % 10) : 0;
    for (let i = -12; i <= 12; i++) {
      const x = active ? cx + Math.tan((i * 5 - shift) * RAD) * cx : cx + i * width / 8;
      line(x, horizon, cx + (x - cx) * 2, height + 2, '#63848c35');
      if (active && i % 2 === 0) line(x, horizon - 6, x, horizon, '#80a4a588');
    }
    for (let i = 1; i <= 11; i++) {
      const y = horizon + (height - horizon) * Math.pow(i / 11, 2);
      line(0, y, width, y, '#63848c38');
    }
    line(0, horizon, width, horizon, '#80a4a54a');
  }
  function drawTarget(x, y, r, bright = true) {
    ctx.save();
    if (bright) { ctx.shadowColor = '#b8f36c'; ctx.shadowBlur = Math.min(28, r * .55); }
    circle(x, y, r, bright ? '#b8f36c' : '#77a49d88', Math.max(1.5, r * .045));
    ctx.shadowBlur = 0;
    circle(x, y, r * .72, bright ? '#b8f36caa' : '#77a49d55', Math.max(1, r * .025));
    circle(x, y, r * .39, bright ? '#b8f36c' : '#77a49d88', Math.max(1, r * .035));
    ctx.beginPath(); ctx.arc(x, y, Math.max(2, r * .12), 0, Math.PI * 2);
    ctx.fillStyle = bright ? '#d3ff9a' : '#77a49d'; ctx.fill(); ctx.restore();
  }
  function idleScene() {
    const cx = width / 2, cy = height * .47, r = Math.min(width, height) * .19;
    circle(cx, cy, r * 1.55, '#8bb5a82e'); circle(cx, cy, r * 1.25, '#8bb5a832');
    ctx.save(); ctx.setLineDash([3, 6]); circle(cx, cy, r * 1.8, '#8bb5a83d'); ctx.restore();
    if (width > 350) {
      drawTarget(width * .18, height * .56, r * .32, false);
      drawTarget(width * .82, height * .34, r * .25, false);
    }
    drawTarget(cx, cy, r);
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4, inner = r * 1.06, outer = r * (i % 2 ? 1.13 : 1.2);
      line(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner, cx + Math.cos(a) * outer, cy + Math.sin(a) * outer, '#b8f36ca0', 1.5);
    }
  }
  function crosshair() {
    const x = width / 2, y = height / 2, color = '#efffcf';
    line(x - 10, y, x - 3, y, color, 1.5); line(x + 3, y, x + 10, y, color, 1.5);
    line(x, y - 10, x, y - 3, color, 1.5); line(x, y + 3, x, y + 10, color, 1.5);
  }
  function offscreenTarget() {
    const dx = ((target.yaw - camera.yaw + 180) % 360 + 360) % 360 - 180;
    const dy = camera.pitch - target.pitch, angle = Math.atan2(dy, dx);
    const ux = Math.cos(angle), uy = Math.sin(angle);
    const distance = Math.min((width / 2 - 25) / Math.max(.001, Math.abs(ux)),
      (height / 2 - 35) / Math.max(.001, Math.abs(uy)));
    ctx.save(); ctx.translate(width / 2 + ux * distance, height / 2 + uy * distance); ctx.rotate(angle);
    ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-6, -7); ctx.lineTo(-3, 0); ctx.lineTo(-6, 7); ctx.closePath();
    ctx.fillStyle = '#b8f36c'; ctx.fill(); ctx.restore();
  }
  function invalidateScene() {
    if (!frameId) frameId = requestAnimationFrame(frame);
  }
  function frame() {
    frameId = 0; background();
    if ((state === 'running' || state === 'preview') && live) {
      if (!hasLock()) { stopTraining(); return; }
      const elapsed = ((clutchStart ?? performance.now()) - live.start) / 1000;
      const angle = Math.round(camera.yaw);
      if (live.angle !== angle) {
        live.angle = angle;
        $('turn-angle').textContent = '水平转角 ' + (angle > 0 ? '+' : '') + angle + '°';
      }
      if (state === 'running' && clutchStart === null && elapsed >= LIMIT) finishTrial();
      else {
        const p = projectTarget(target);
        if (p && p.x + p.radius >= 0 && p.x - p.radius <= width && p.y + p.radius >= 0 && p.y - p.radius <= height) {
          drawTarget(p.x, p.y, p.radius);
        } else offscreenTarget();
        crosshair();
        const progress = state === 'preview' ? live.hits : Math.ceil(LIMIT - elapsed);
        if (clutchStart === null && progress !== lastSecond) {
          lastSecond = progress;
          $('arena-hint').textContent = state === 'preview' ? '自由练习 · Esc 释放鼠标' :
            live.settings.dpi + ' DPI · 剩余 ' + progress + ' 秒 · Esc 退出';
        }
      }
    } else idleScene();
    if (state === 'running' || state === 'preview') invalidateScene();
  }
  fillSettings(saved.settings); updateDerived(); updateUI(); renderCurrent(); resize();
  if (archivedInput) note('原始输入的训练组已保存在历史记录中。新组使用浏览器标准锁定，避免混合不同输入方式的成绩。');
  else if (migratedDraft || archivedLayout) note('旧版未结束的训练组已移至历史记录。新组使用自由转向靶位。');
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(canvas);
  else window.addEventListener('resize', resize);
})();
