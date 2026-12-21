// Browser smoke test using Chrome's built-in DevTools protocol. No npm packages required.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const candidates = [process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);
const chrome = candidates.find(p => fs.existsSync(p));
if (!chrome) throw new Error('Set CHROME_PATH to a Chrome, Chromium, or Edge executable.');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'angle-lab-test-'));
const desktop = process.argv.includes('--desktop-lock');
const browser = spawn(chrome, [desktop ? '--start-maximized' : '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-extensions', '--disable-sync', '--remote-debugging-pipe',
  ...(process.env.BROWSER_TEST_NO_SANDBOX === '1' ? ['--no-sandbox'] : []),
  `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: !desktop, stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
if (process.env.DEBUG_BROWSER_TEST) browser.stderr.on('data', chunk => process.stderr.write(chunk));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  let id = 0, sessionId, buffer = ''; const pending = new Map();
  browser.stdio[4].setEncoding('utf8');
  browser.stdio[4].on('data', chunk => {
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\0')) !== -1) {
      const message = JSON.parse(buffer.slice(0, end)); buffer = buffer.slice(end + 1);
      const p = pending.get(message.id); if (!p) continue;
      pending.delete(message.id); clearTimeout(p.timer);
      message.error ? p.reject(message.error) : p.resolve(message.result);
    }
  });
  function send(method, params = {}, browserCommand = false) {
    return new Promise((resolve, reject) => {
      const n = ++id;
      const timer = setTimeout(() => { pending.delete(n); reject(new Error(`DevTools timed out: ${method}`)); }, 12000);
      pending.set(n, { resolve, reject, timer });
      browser.stdio[3].write(JSON.stringify({ id: n, method, params, ...(!browserCommand && sessionId ? { sessionId } : {}) }) + '\0');
    });
  }
  const target = await send('Target.createTarget', { url: 'about:blank' }, true);
  sessionId = (await send('Target.attachToTarget', { targetId: target.targetId, flatten: true }, true)).sessionId;
  await send('Target.activateTarget', { targetId: target.targetId }, true);
  async function evaluate(expression) {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  await send('Page.enable');
  await send('Page.bringToFront');
  if (!desktop) await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: pathToFileURL(path.join(root, 'index.html')).href });
  for (let i = 0; i < 100; i++) {
    if (await evaluate("document.readyState === 'complete' && document.querySelector('#edpi')?.textContent === '800'")) break;
    await sleep(50);
  }
  assert.equal(await evaluate("document.querySelector('#edpi').textContent"), '800');
  assert.match(await evaluate("document.querySelector('#cm360').textContent"), /51.95/);
  if (desktop) {
    const activate = spawn(path.join(__dirname, 'BrowserMouse.exe'), [String(browser.pid),'activate'], {windowsHide:true, stdio:'inherit'});
    assert.equal(await new Promise((resolve,reject) => { activate.on('error', reject); activate.on('exit',resolve); }),0);
    for (const id of ['preview-action', 'main-action']) {
      const point = await evaluate(`(() => {
        const b = document.querySelector('#${id}');
        b.scrollIntoView({block:'nearest'});
        const r = b.getBoundingClientRect();
        return {x:r.left+r.width/2, y:r.top+r.height/2};
      })()`);
      for (const type of ['mousePressed','mouseReleased']) {
        await send('Input.dispatchMouseEvent', {type, ...point, button:'left', clickCount:1});
      }
      await sleep(450);
      assert.equal(await evaluate("document.pointerLockElement === document.querySelector('#field')"), true,
        await evaluate("document.querySelector('#notice').textContent"));
      console.log('Mode', id);
      const probe = spawn(path.join(__dirname, 'BrowserMouse.exe'), [String(browser.pid)], {windowsHide:true, stdio:'inherit'});
      const code = await new Promise((resolve, reject) => { probe.on('error',reject); probe.on('exit',resolve); });
      console.log('probe', code, await evaluate("[document.hasFocus(), document.querySelector('#metric-accuracy').textContent, document.querySelector('#turn-angle').textContent]"));
      assert.equal(code, 0);
      assert.equal(await evaluate("document.hasFocus() && document.pointerLockElement === document.querySelector('#field')"), true);
      assert.equal(await evaluate("document.querySelector('#metric-accuracy').textContent"), '0%');
      await evaluate("document.exitPointerLock()");
      await sleep(250);
    }
    return;
  }
  if (process.argv.includes('--screenshots')) {
    await sleep(200);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(root, '.test-preview.png'), Buffer.from(shot.data, 'base64'));
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await sleep(200);
    const mobile = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(root, '.test-preview-mobile.png'), Buffer.from(mobile.data, 'base64'));
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  }
  await evaluate("document.querySelector('#game').value='valorant'; document.querySelector('#game').dispatchEvent(new Event('input', {bubbles:true}));");
  assert.match(await evaluate("document.querySelector('#cm360').textContent"), /16.33/);
  await evaluate("document.querySelector('#game').value='cs2'; document.querySelector('#game').dispatchEvent(new Event('input', {bubbles:true}));");
  await evaluate("document.querySelector('#nav-history').click()");
  assert.match(await evaluate("document.querySelector('#history-list').textContent"), /暂无已结束的训练组/);
  await evaluate("document.querySelector('#nav-work').click(); document.querySelector('#nav-guide').click()");
  assert.equal(await evaluate("document.querySelector('#guide-dialog').open"), true);
  await evaluate("document.querySelector('#close-guide').click()");
  await evaluate(`(() => {
    window.moveTestMouse = (x, y) => {
      const e = new MouseEvent('mousemove', {clientX: 1439, clientY: 500});
      Object.defineProperties(e, {movementX: {value: x}, movementY: {value: y}});
      document.dispatchEvent(e);
    };
    window.aimFirstThree = () => {
      let seed = 731, pitch = 0;
      const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
      for (let i = 0; i < 3; i++) {
        const turn = (random() < .5 ? -1 : 1) * (10 + random() * 20);
        const nextPitch = (random() * 2 - 1) * 8;
        window.moveTestMouse(turn / .022, (pitch - nextPitch) / .022);
        document.dispatchEvent(new MouseEvent('mousedown', {button:0}));
        pitch = nextPitch;
      }
    };
  })()`);
  if (process.argv.includes('--real-lock')) {
    // Keep the synthetic rotation deterministic. The desktop probe separately tests OS mouse events.
    await evaluate("window.ignorePhysicalMotion = e => { if (e.isTrusted && document.pointerLockElement) e.stopImmediatePropagation(); }; window.addEventListener('mousemove', ignorePhysicalMotion, true)");
    for (const id of ['preview-action', 'main-action']) {
      const point = await evaluate(`(() => {
        const r = document.getElementById('${id}').getBoundingClientRect();
        return {x:r.left+r.width/2, y:r.top+r.height/2};
      })()`);
      for (const type of ['mousePressed','mouseReleased']) {
        await send('Input.dispatchMouseEvent', {type, ...point, button:'left', clickCount:1});
      }
      await sleep(250);
      assert.equal(await evaluate("document.pointerLockElement === document.querySelector('#field')"), true,
        await evaluate("document.querySelector('#notice').textContent"));
      // Accumulate three full turns with unchanged absolute cursor coordinates.
      const direction = id === 'preview-action' ? 1 : -1;
      await evaluate(`for (let i = 0; i < 120; i++) window.moveTestMouse(${direction} * 9 / .022, 0)`);
      await sleep(80);
      assert.equal(await evaluate("document.querySelector('#turn-angle').textContent"),
        direction > 0 ? '水平转角 +1080°' : '水平转角 -1080°');
      await evaluate('window.aimFirstThree()');
      assert.equal(await evaluate("document.querySelector('#metric-hits').textContent"), '3');
      await evaluate(id === 'preview-action' ? 'document.exitPointerLock()' : "window.dispatchEvent(new Event('blur'))");
      await sleep(150);
      assert.equal(await evaluate('document.pointerLockElement === null'), true);
      assert.equal(await evaluate("document.querySelector('#main-action').disabled"), false);
      assert.equal(await evaluate("document.querySelector('#metric-round').textContent"), '0');
    }
    await evaluate("window.removeEventListener('mousemove', ignorePhysicalMotion, true)");
  }
  await evaluate(`(() => {
    const field = document.querySelector('#field');
    field.requestPointerLock = () => Promise.reject(new DOMException('Denied', 'NotAllowedError'));
    document.querySelector('#main-action').click();
  })()`);
  assert.match(await evaluate("document.querySelector('#notice').textContent"), /鼠标未锁定/);
  assert.equal(await evaluate("document.querySelector('#main-action').disabled"), false);
  assert.equal(await evaluate("document.querySelector('#metric-round').textContent"), '0');
  await evaluate(`(() => {
    let locked = null, offset = 0; const now = performance.now.bind(performance);
    Object.defineProperty(performance, 'now', { value: () => now() + offset });
    window.advanceTestTime = () => { offset += 31000; };
    Object.defineProperty(document, 'pointerLockElement', { get: () => locked });
    document.querySelector('#field').requestPointerLock = function (options) {
      if (options?.unadjustedMovement) throw new Error('Raw movement bypasses recentering on Windows');
      locked = this; queueMicrotask(() => document.dispatchEvent(new Event('pointerlockchange'))); return Promise.resolve();
    };
    document.exitPointerLock = () => { locked = null; document.dispatchEvent(new Event('pointerlockchange')); };
  })()`);
  for (const dpi of [800,1200]) {
    await evaluate(`document.querySelector('#dpi').value='${dpi}'; document.querySelector('#dpi').dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('#guide-start').click()`);
    assert.match(await evaluate("document.querySelector('#status').textContent"), /训练中/);
    await evaluate('window.aimFirstThree()');
    assert.equal(await evaluate("document.querySelector('#metric-hits').textContent"), '3');
    await evaluate('window.advanceTestTime()'); await sleep(100);
    assert.match(await evaluate("document.querySelector('#status').textContent"), /本轮已记录/);
    assert.equal(await evaluate("document.querySelector('#round-summary').open"), true);
    if (dpi === 800) {
      assert.match(await evaluate("document.querySelector('#summary-data').textContent"), /900 DPI/);
      await evaluate("document.querySelector('#prepare-next').click()");
      assert.equal(await evaluate("document.activeElement.id"), 'dpi');
    } else {
      assert.match(await evaluate("document.querySelector('#summary-data').textContent"), /本组预测值/);
      await evaluate("document.querySelector('#view-results').click()");
    }
  }
  assert.match(await evaluate("document.querySelector('#results-panel').textContent"), /预测适合的 DPI/);
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('angle-lab-v3')).draft.inputMode"), 'system');
  await evaluate("document.querySelector('#end-session').click()");
  assert.equal(await evaluate("JSON.parse(localStorage.getItem('angle-lab-v3')).history.length"), 1);
  await evaluate("document.querySelector('#nav-history').click()");
  assert.equal(await evaluate("document.querySelectorAll('#history-list details').length"), 1);
  console.log('Browser smoke test passed: settings, navigation, manual DPI trials, prediction, history.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  browser.kill(); await sleep(500);
  const resolved = path.resolve(profile), temp = path.resolve(os.tmpdir());
  if (path.dirname(resolved) === temp && path.basename(resolved).startsWith('angle-lab-test-')) {
    try { fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
    catch (_) { console.warn(`Temporary browser profile remains at ${resolved}`); }
  }
});
