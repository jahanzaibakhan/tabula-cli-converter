import { parseCli, toDelimited, toMarkdown, toHtml, toJson, FORMAT_LABELS } from './parser.js';

const $ = (selector) => document.querySelector(selector);
const source = $('#source');
const table = $('#result-table');
const tableHead = table.querySelector('thead');
const tableBody = table.querySelector('tbody');
const emptyState = $('#empty-state');
const warning = $('#warning');
const search = $('#table-search');
const state = { data: { headers: [], rows: [] }, view: 'table', error: false, warningDismissed: false };

const samples = {
  services: `NAME                       READY   STATUS    RESTARTS   AGE
api-gateway-7f8b9d        1/1     Running   0          12d
auth-service-5c4d8        1/1     Running   0          12d
dashboard-6b7f5c          1/1     Running   2          8d
worker-queue-7d9c4        1/1     Running   0          3d
postgres-0                 1/1     Running   0          24d
redis-cache-58f6b         1/1     Running   0          24d
log-collector-g2k9p       0/1     Pending   0          4m`,
  json: `[
  {
    "name": "Maya Chen",
    "role": "Product designer",
    "location": "Toronto",
    "active": true
  },
  {
    "name": "Jules Martin",
    "role": "Engineering lead",
    "location": "Paris",
    "active": true
  },
  {
    "name": "Sam Rivera",
    "role": "Data analyst",
    "location": "Austin",
    "active": false
  }
]`,
  keyvalue: `Environment: Production
Version: 2.8.1
Region: us-east-1
Deployed at: 2026-11-13 10:30
Instances: 12
Healthy: 12
Average response: 84ms
Status: All systems operational`,
  csv: `Region,Plan,Customers,MRR,Growth
North America,Growth,128,"24,800",12.4%
Europe,Business,86,"18,450",8.2%
Asia Pacific,Growth,64,"12,300",15.7%
North America,Starter,214,"6,420",4.1%
Europe,Enterprise,12,"31,200",18.9%`,
};

function showToast(message) {
  const toast = $('#toast');
  $('#toast-text').textContent = message;
  toast.classList.add('visible');
  clearTimeout(showToast.timeout);
  showToast.timeout = setTimeout(() => toast.classList.remove('visible'), 3300);
}

function showWarning(message, isError = false) {
  warning.hidden = !message;
  warning.classList.toggle('error', isError);
  $('#warning-text').textContent = message || '';
}

function renderTable() {
  const query = search.value.toLocaleLowerCase().trim();
  const visibleRows = state.data.rows.map((cells, index) => ({ cells, index }))
    .filter(({ cells }) => !query || cells.some((cell) => cell.toLocaleLowerCase().includes(query)));

  const headerRow = document.createElement('tr');
  const corner = document.createElement('th');
  corner.className = 'row-number';
  corner.textContent = '#';
  corner.setAttribute('aria-label', 'Row number');
  headerRow.append(corner);
  state.data.headers.forEach((header, index) => {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.dataset.column = index;
    cell.textContent = header;
    cell.title = `${header} — click to edit`;
    cell.contentEditable = 'true';
    cell.spellcheck = false;
    headerRow.append(cell);
  });
  tableHead.replaceChildren(headerRow);

  const fragment = document.createDocumentFragment();
  for (const { cells, index } of visibleRows) {
    const row = document.createElement('tr');
    const number = document.createElement('td');
    number.className = 'row-number';
    number.textContent = index + 1;
    row.append(number);
    cells.forEach((value, column) => {
      const cell = document.createElement('td');
      cell.dataset.row = index;
      cell.dataset.column = column;
      cell.contentEditable = 'true';
      cell.spellcheck = false;
      cell.title = value;
      const normalized = value.toLowerCase();
      const status = /^(running|ready|active|true|healthy|online|success|succeeded|completed|ok)$/.test(normalized) ? 'good'
        : /^(pending|warning|degraded|unknown|restarting|progress)$/.test(normalized) ? 'warn'
        : /^(failed|false|offline|error|unhealthy|crashloopbackoff)$/.test(normalized) ? 'bad' : '';
      if (status) {
        const badge = document.createElement('span');
        badge.className = `status-value ${status}`;
        badge.textContent = value;
        cell.append(badge);
      } else {
        cell.textContent = value;
        if (!value) cell.classList.add('table-placeholder');
      }
      row.append(cell);
    });
    fragment.append(row);
  }
  tableBody.replaceChildren(fragment);

  const columnCount = state.data.headers.length;
  const hasNoResults = columnCount > 0 && visibleRows.length === 0;
  emptyState.hidden = columnCount > 0 && !hasNoResults;
  if (!columnCount) {
    emptyState.querySelector('h3').innerHTML = 'A little less raw.<br>A little more ready.';
    emptyState.querySelector('p').textContent = state.error ? 'Check your input and try another format.' : 'Paste some output to see your table here.';
  } else if (query && hasNoResults) {
    emptyState.querySelector('h3').textContent = 'No matches here.';
    emptyState.querySelector('p').textContent = 'Try another search, or clear the filter to see everything.';
  } else if (hasNoResults) {
    emptyState.querySelector('h3').textContent = 'Headers, but no data.';
    emptyState.querySelector('p').textContent = 'Add a data row, or turn off “First row is header.”';
  }

  const rowCount = `${visibleRows.length === state.data.rows.length ? state.data.rows.length : `${visibleRows.length} of ${state.data.rows.length}`} row${state.data.rows.length === 1 ? '' : 's'}`;
  $('#table-summary').replaceChildren();
  const summaryIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  summaryIcon.classList.add('icon', 'small');
  summaryIcon.innerHTML = '<use href="#i-table"/>';
  $('#table-summary').append(summaryIcon, document.createTextNode(`${rowCount} `));
  const times = document.createElement('span');
  times.textContent = '×';
  $('#table-summary').append(times, document.createTextNode(` ${columnCount} column${columnCount === 1 ? '' : 's'}`));
  $('.copy-button').disabled = !columnCount || state.error;
  $('#download').disabled = !columnCount || state.error;
  $('#download-format').disabled = !columnCount || state.error;
}

function renderCode() {
  const isMarkdown = state.view === 'markdown';
  $('#code-language').textContent = isMarkdown ? 'MARKDOWN' : 'JSON';
  $('.code-top span:last-child').textContent = isMarkdown ? 'Ready to paste into your docs' : 'Structured, portable, ready to use';
  $('#code-output').textContent = isMarkdown ? toMarkdown(state.data) : toJson(state.data);
}

function convert() {
  $('#character-count').textContent = `${source.value.length.toLocaleString()} character${source.value.length === 1 ? '' : 's'}`;
  const format = $('#input-format').value;
  const hasDelimiter = ['csv', 'tsv'].includes(format);
  $('#delimiter-field').hidden = !hasDelimiter;
  $('#delimiter').disabled = !hasDelimiter;
  state.error = false;

  try {
    const result = parseCli(source.value, {
      format,
      delimiter: $('#delimiter').value,
      headers: $('#use-headers').checked,
    });
    state.data = result;
    $('#detected-format').textContent = FORMAT_LABELS[result.format].toUpperCase();
    $('#ready-state').classList.remove('has-error');
    $('#ready-state').innerHTML = '<span class="green-dot"></span> Ready';
    showWarning(result.warnings.join(' '));
  } catch (error) {
    state.error = true;
    state.data = { headers: [], rows: [] };
    state.warningDismissed = false;
    $('#detected-format').textContent = 'CHECK INPUT';
    $('#ready-state').classList.add('has-error');
    $('#ready-state').innerHTML = '<span class="green-dot"></span> Needs attention';
    showWarning(error.message, true);
  }
  renderTable();
  renderCode();
}

let convertTimeout;
function scheduleConvert() {
  state.warningDismissed = false;
  clearTimeout(convertTimeout);
  convertTimeout = setTimeout(convert, 100);
}

function switchView(view, focus = false) {
  state.view = view;
  const tabs = [...document.querySelectorAll('.view-tab')];
  tabs.forEach((tab) => {
    const selected = tab.dataset.view === view;
    tab.classList.toggle('active', selected);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (selected && focus) tab.focus();
  });
  const isTable = view === 'table';
  $('#table-view').hidden = !isTable;
  $('#code-view').hidden = isTable;
  $('#code-view').setAttribute('aria-labelledby', `tab-${view}`);
  $('#search-wrap').hidden = !isTable;
  $('.copy-button span').textContent = isTable ? 'Copy for Sheets' : view === 'markdown' ? 'Copy Markdown' : 'Copy JSON';
  if (isTable) renderTable();
  else renderCode();
}

async function copyText(value) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(value);
  const helper = document.createElement('textarea');
  helper.value = value;
  helper.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.append(helper);
  helper.select();
  const successful = document.execCommand('copy');
  helper.remove();
  if (!successful) throw new Error('Clipboard unavailable');
}

let copiedTimeout;
async function copyOutput() {
  const copyButton = $('#copy');
  if (copyButton.disabled) return;
  const formats = {
    table: { text: () => toDelimited(state.data, '\t'), message: 'Copied! Paste it straight into Sheets or Excel.' },
    markdown: { text: () => toMarkdown(state.data), message: 'Markdown copied. Your docs will thank you.' },
    json: { text: () => toJson(state.data), message: 'JSON copied. Clean, structured, ready to go.' },
  };
  const format = formats[state.view];
  try {
    await copyText(format.text());
    showToast(format.message);
    copyButton.classList.add('copied');
    const label = copyButton.querySelector('span');
    label.textContent = 'Copied to clipboard';
    copyButton.querySelector('.icon').innerHTML = '<use href="#i-check"/>';
    clearTimeout(copiedTimeout);
    copiedTimeout = setTimeout(() => {
      copyButton.classList.remove('copied');
      copyButton.querySelector('.icon').innerHTML = '<use href="#i-copy"/>';
      label.textContent = { table: 'Copy for Sheets', markdown: 'Copy Markdown', json: 'Copy JSON' }[state.view];
    }, 2300);
  } catch {
    showToast('Clipboard access is blocked. Allow access, or download instead.');
  }
}

function download() {
  const { data } = state;
  if (!data.headers.length || state.error) return;
  const format = $('#download-format').value;
  const formats = {
    csv: { extension: 'csv', type: 'text/csv;charset=utf-8', text: () => `﻿${toDelimited(data, ',')}` },
    tsv: { extension: 'tsv', type: 'text/tab-separated-values;charset=utf-8', text: () => toDelimited(data, '\t') },
    markdown: { extension: 'md', type: 'text/markdown;charset=utf-8', text: () => toMarkdown(data) },
    html: { extension: 'html', type: 'text/html;charset=utf-8', text: () => toHtml(data, $('#document-name').value) },
    json: { extension: 'json', type: 'application/json;charset=utf-8', text: () => toJson(data) },
  };
  const output = formats[format];
  const fileName = ($('#document-name').value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cli-data') + `.${output.extension}`;
  const blob = new Blob([output.text()], { type: output.type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`${fileName} downloaded. Ready for its next chapter.`);
}

function closeExamples() {
  $('#examples-menu').hidden = true;
  $('#examples-button').setAttribute('aria-expanded', 'false');
}

function loadExample(name) {
  source.value = samples[name];
  $('#input-format').value = 'auto';
  $('#delimiter').value = 'auto';
  $('#use-headers').checked = true;
  search.value = '';
  state.warningDismissed = false;
  closeExamples();
  convert();
}

source.addEventListener('input', scheduleConvert);
source.addEventListener('keydown', (event) => {
  if (event.key === 'Tab') {
    event.preventDefault();
    source.setRangeText('  ', source.selectionStart, source.selectionEnd, 'end');
    source.dispatchEvent(new Event('input'));
  }
});
$('#input-format').addEventListener('change', convert);
$('#delimiter').addEventListener('change', convert);
$('#use-headers').addEventListener('change', convert);
$('#reset').addEventListener('click', () => {
  source.value = '';
  $('#document-name').value = 'Untitled conversion';
  $('#input-format').value = 'auto';
  $('#delimiter').value = 'auto';
  $('#use-headers').checked = true;
  search.value = '';
  search.classList.add('sr-only');
  $('#search-wrap').classList.remove('active');
  state.warningDismissed = false;
  switchView('table');
  convert();
  source.focus();
});
$('#paste').addEventListener('click', async () => {
  try {
    if (!navigator.clipboard?.readText) throw new Error('Clipboard read unavailable');
    const text = await navigator.clipboard.readText();
    if (!text) return showToast('Your clipboard is empty. Copy some terminal output first.');
    source.value = text;
    state.warningDismissed = false;
    convert();
    source.focus();
  } catch {
    source.focus();
    showToast('Use your paste shortcut instead: ⌘V on Mac, Ctrl+V elsewhere.');
  }
});
$('#examples-button').addEventListener('click', () => {
  const menu = $('#examples-menu');
  menu.hidden = !menu.hidden;
  $('#examples-button').setAttribute('aria-expanded', String(!menu.hidden));
});
document.querySelectorAll('[data-example]').forEach((button) => button.addEventListener('click', () => loadExample(button.dataset.example)));
document.addEventListener('click', (event) => {
  if (!event.target.closest('.examples-wrap')) closeExamples();
});
$('#copy').addEventListener('click', copyOutput);
$('#download').addEventListener('click', download);
$('#dismiss-warning').addEventListener('click', () => {
  state.warningDismissed = true;
  showWarning('');
});

document.querySelector('.view-tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('.view-tab');
  if (tab) switchView(tab.dataset.view);
});
document.querySelector('.view-tabs').addEventListener('keydown', (event) => {
  if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const tabs = [...document.querySelectorAll('.view-tab')];
  const current = tabs.findIndex((tab) => tab.dataset.view === state.view);
  let next = (current + (event.key === 'ArrowLeft' ? -1 : 1)) % tabs.length;
  if (event.key === 'Home') next = 0;
  if (event.key === 'End') next = tabs.length - 1;
  switchView(tabs[next].dataset.view, true);
});
$('#search-wrap').addEventListener('click', () => {
  $('#search-wrap').classList.add('active');
  search.classList.remove('sr-only');
  search.focus();
});
$('#search-wrap').addEventListener('keydown', (event) => {
  if (event.target === search) return;
  if (event.key === 'Enter' || event.key === ' ') $('#search-wrap').click();
});
search.addEventListener('focus', () => {
  $('#search-wrap').classList.add('active');
  search.classList.remove('sr-only');
});
search.addEventListener('input', renderTable);
search.addEventListener('blur', () => {
  if (!search.value) {
    search.classList.add('sr-only');
    $('#search-wrap').classList.remove('active');
  }
});
search.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    search.value = '';
    renderTable();
    search.blur();
  }
});

// Cell edits update the model directly, without re-rendering under the caret.
table.addEventListener('input', (event) => {
  const cell = event.target.closest('[contenteditable]');
  if (!cell) return;
  const column = Number(cell.dataset.column);
  if (cell.tagName === 'TH') {
    state.data.headers[column] = cell.textContent.trim() || `Column ${column + 1}`;
  } else {
    const row = Number(cell.dataset.row);
    if (state.data.rows[row]) state.data.rows[row][column] = cell.textContent;
  }
  cell.title = cell.textContent;
  renderCode();
});
table.addEventListener('focusout', (event) => {
  const cell = event.target.closest('[contenteditable]');
  if (cell && cell.tagName === 'TD') cell.textContent = cell.textContent;
});
table.addEventListener('paste', (event) => {
  const cell = event.target.closest('[contenteditable]');
  if (!cell) return;
  event.preventDefault();
  const text = event.clipboardData.getData('text/plain').replace(/\r?\n/g, ' ');
  const selection = window.getSelection();
  if (!selection.rangeCount) return;
  selection.deleteFromDocument();
  const range = selection.getRangeAt(0);
  range.insertNode(document.createTextNode(text));
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
  cell.dispatchEvent(new Event('input', { bubbles: true }));
});

let dragDepth = 0;
const dropZone = $('#drop-zone');
dropZone.addEventListener('dragenter', (event) => {
  event.preventDefault();
  dragDepth++;
  $('#drop-overlay').hidden = false;
});
dropZone.addEventListener('dragover', (event) => {
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
});
dropZone.addEventListener('dragleave', () => {
  dragDepth--;
  if (dragDepth <= 0) {
    dragDepth = 0;
    $('#drop-overlay').hidden = true;
  }
});
dropZone.addEventListener('drop', async (event) => {
  event.preventDefault();
  dragDepth = 0;
  $('#drop-overlay').hidden = true;
  const file = event.dataTransfer.files[0];
  if (!file) return;
  if (file.size > 1024 * 1024) return showToast('Please choose a text file smaller than 1 MB.');
  try {
    source.value = await file.text();
    $('#document-name').value = file.name.replace(/\.[^.]+$/, '') || 'Untitled conversion';
    $('#input-format').value = 'auto';
    state.warningDismissed = false;
    convert();
    showToast(`${file.name} loaded. Looking good already.`);
  } catch {
    showToast('That file could not be read. Try a plain-text, CSV, JSON, or log file.');
  }
});

document.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.code === 'KeyC') {
    event.preventDefault();
    copyOutput();
  }
  if (event.key === 'Escape') closeExamples();
});

if (!/Mac|iPhone|iPad/.test(navigator.platform)) $('.copy-button kbd').textContent = '⌃ ⇧ C';
source.value = samples.services;
convert();
