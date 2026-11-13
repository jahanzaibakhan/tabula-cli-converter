// Dependency-free browser smoke test using Chrome's DevTools protocol (Node 22+).
// Start the app on :3000 and Chrome with:
// --headless=new --remote-debugging-port=9333 --user-data-dir=/tmp/tabula-browser-check
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const artifacts = `/tmp/tabula-browser-artifacts-${process.pid}`;
await mkdir(artifacts);
const targets = await fetch('http://127.0.0.1:9333/json').then((response) => response.json());
const target = targets.find((item) => item.type === 'page');
if (!target) throw new Error('No Chrome page found. Start Chrome on remote-debugging-port 9333.');

const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});
const pending = new Map();
const errors = [];
const downloads = [];
let id = 0;
socket.addEventListener('message', ({ data }) => {
  const message = JSON.parse(data);
  if (message.id) {
    const call = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) call.reject(new Error(JSON.stringify(message.error)));
    else call.resolve(message.result);
  }
  if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails);
  if (message.method === 'Page.downloadWillBegin') downloads.push(message.params);
});
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const callId = ++id;
    pending.set(callId, { resolve, reject });
    socket.send(JSON.stringify({ id: callId, method, params }));
  });
}
async function evaluate(expression, wait = false) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: wait, returnByValue: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || 'Evaluation failed');
  return result.result.value;
}
async function waitFor(expression) {
  const started = Date.now();
  while (Date.now() - started < 5000) {
    if (await evaluate(`Boolean(${expression})`)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out: ${expression}. State: ${JSON.stringify(await evaluate(`({ source: document.querySelector('#source').value, toast: document.querySelector('#toast-text').textContent, focused: document.hasFocus() })`))}`);
}
async function fill(value) {
  await evaluate(`document.querySelector('#source').value = ${JSON.stringify(value)}; document.querySelector('#source').dispatchEvent(new Event('input', {bubbles: true}));`);
  await new Promise((resolve) => setTimeout(resolve, 150));
}
async function screenshot(name) {
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  await writeFile(`${artifacts}/${name}.png`, Buffer.from(result.data, 'base64'));
}
const passed = [];
async function check(name, callback) {
  await callback();
  passed.push(name);
  console.log(`✓ ${name}`);
}

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setFocusEmulationEnabled', { enabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1050, deviceScaleFactor: 1, mobile: false });
await send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], origin: 'http://127.0.0.1:3000' });
await send('Page.navigate', { url: 'http://127.0.0.1:3000/' });
await waitFor(`document.querySelectorAll('#result-table tbody tr').length === 7`);

await check('Initial CLI example renders seven rows and five columns', async () => {
  assert.equal(await evaluate(`document.querySelectorAll('#result-table thead th').length`), 6);
  assert.equal(await evaluate(`document.body.scrollWidth <= innerWidth`), true);
});
await check('JSON example opens and converts', async () => {
  await evaluate(`document.querySelector('#examples-button').click(); document.querySelector('[data-example="json"]').click()`);
  assert.equal(await evaluate(`document.querySelectorAll('#result-table tbody tr').length`), 3);
  assert.equal(await evaluate(`document.querySelector('#detected-format').textContent`), 'JSON');
});
await check('Manual semicolon delimiter works', async () => {
  await fill('Name;Status\nAPI;Running\nWorker;Stopped');
  await evaluate(`document.querySelector('#input-format').value = 'csv'; document.querySelector('#input-format').dispatchEvent(new Event('change')); document.querySelector('#delimiter').value = 'semicolon'; document.querySelector('#delimiter').dispatchEvent(new Event('change'));`);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('#result-table tbody td[contenteditable]')).map(cell => cell.textContent)`), ['API', 'Running', 'Worker', 'Stopped']);
});
await check('Invalid JSON shows an error and disables export', async () => {
  await fill('[{"bad": }]');
  await evaluate(`document.querySelector('#input-format').value = 'json'; document.querySelector('#input-format').dispatchEvent(new Event('change'));`);
  assert.equal(await evaluate(`document.querySelector('#copy').disabled`), true);
  assert.match(await evaluate(`document.querySelector('#warning-text').textContent`), /Invalid JSON/);
});
await check('Header toggle preserves the first row as data', async () => {
  await fill('A  B\n1  2');
  await evaluate(`document.querySelector('#input-format').value = 'auto'; document.querySelector('#use-headers').checked = false; document.querySelector('#use-headers').dispatchEvent(new Event('change'));`);
  assert.equal(await evaluate(`document.querySelectorAll('#result-table tbody tr').length`), 2);
  assert.equal(await evaluate(`document.querySelector('#result-table tbody td[contenteditable]').textContent`), 'A');
});
await check('Cell edits flow into the Markdown preview', async () => {
  await fill('Name  Status\nAPI  Running');
  await evaluate(`document.querySelector('#use-headers').checked = true; document.querySelector('#use-headers').dispatchEvent(new Event('change')); const cell = document.querySelector('td[data-column="1"]'); cell.textContent = 'Stopped'; cell.dispatchEvent(new Event('input', {bubbles: true})); document.querySelector('[data-view="markdown"]').click();`);
  assert.match(await evaluate(`document.querySelector('#code-output').textContent`), /\| API\s+\| Stopped\s+\|/);
});
await check('Table search shows a useful no-results state', async () => {
  await evaluate(`document.querySelector('[data-view="table"]').click(); document.querySelector('#search-wrap').click(); document.querySelector('#table-search').value = 'not-present'; document.querySelector('#table-search').dispatchEvent(new Event('input'));`);
  assert.equal(await evaluate(`document.querySelector('#empty-state h3').textContent`), 'No matches here.');
  await evaluate(`document.querySelector('#table-search').value = ''; document.querySelector('#table-search').dispatchEvent(new Event('input')); document.querySelector('#table-search').blur();`);
});
await check('Markdown download contains the edited table', async () => {
  await send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: artifacts });
  await evaluate(`document.querySelector('#download-format').value = 'markdown'; document.querySelector('#download').click()`);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(downloads.length, 1);
  const file = await readFile(`${artifacts}/${downloads[0].suggestedFilename}`, 'utf8');
  assert.match(file, /\| API\s+\| Stopped\s+\|/);
});
await check('Clipboard paste and TSV copy work', async () => {
  await send('Page.bringToFront');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await evaluate(`navigator.clipboard.writeText('Name  Status\\nWorker  Running')`, true);
  const point = await evaluate(`const rect = document.querySelector('#paste').getBoundingClientRect(); document.querySelector('#paste').focus(); ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 })`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  await waitFor(`document.querySelector('#source').value === ${JSON.stringify('Name  Status\nWorker  Running')}`);
  await evaluate(`document.querySelector('#copy').click()`);
  await waitFor(`document.querySelector('#copy span').textContent === 'Copied to clipboard'`);
  assert.equal(await evaluate('navigator.clipboard.readText()', true), 'Name\tStatus\r\nWorker\tRunning');
});
await check('Plain-text file drop loads its data and filename', async () => {
  await evaluate(`const transfer = new DataTransfer(); transfer.items.add(new File(['A  B\\n1  2'], 'dropped.txt', {type: 'text/plain'})); document.querySelector('#drop-zone').dispatchEvent(new DragEvent('drop', {bubbles: true, cancelable: true, dataTransfer: transfer}));`);
  await waitFor(`document.querySelector('#document-name').value === 'dropped'`);
  assert.equal(await evaluate(`document.querySelector('#result-table tbody tr').textContent.includes('1') && document.querySelector('#result-table tbody tr').textContent.includes('2')`), true);
});
await check('Reset restores an empty table', async () => {
  await evaluate(`document.querySelector('#reset').click()`);
  assert.equal(await evaluate(`document.querySelectorAll('#result-table tbody tr').length`), 0);
  assert.equal(await evaluate(`document.querySelector('#copy').disabled`), true);
});
await check('Educational content is present below the workspace', async () => {
  assert.equal(await evaluate(`document.querySelectorAll('.steps li').length`), 3);
});
await evaluate(`document.querySelector('#examples-button').click(); document.querySelector('[data-example="services"]').click(); document.querySelector('#document-name').value = 'Services overview';`);
await screenshot('desktop');
await check('Mobile layout fits the viewport', async () => {
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  assert.equal(await evaluate(`document.body.scrollWidth <= innerWidth`), true);
  await screenshot('mobile');
});

assert.deepEqual(errors, [], 'Browser should have no JavaScript exceptions');
console.log(`\n${passed.length} browser checks passed. Screenshots: ${artifacts}\n`);
socket.close();
