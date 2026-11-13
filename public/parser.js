export const FORMAT_LABELS = {
  auto: 'Auto-detected',
  fixed: 'Whitespace table',
  csv: 'CSV',
  tsv: 'Tab-separated',
  pipe: 'Pipe-separated',
  semicolon: 'Semicolon CSV',
  json: 'JSON',
  keyvalue: 'Key-value pairs',
  text: 'Plain text',
};

export function stripAnsi(value) {
  return value
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1B\][^\x07]*(?:\x07|\x1B\\)/g, '')
    .replace(/\x1B[@-_]/g, '');
}

function cleanSource(source) {
  let text = stripAnsi(String(source).replace(/^﻿/, '').replace(/\r\n?/g, '\n'))
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();

  // Remove the fence when a complete fenced code block has been pasted.
  const fence = text.match(/^```[^\n]*\n([\s\S]*?)\n```$/);
  if (fence) text = fence[1];
  return text;
}

function valueToString(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function makeResult(allRows, format, options, warnings = [], columnNames = null) {
  let cells = allRows.map((row) => row.map(valueToString));
  if (options.trimCells !== false) cells = cells.map((row) => row.map((cell) => cell.trim()));
  if (options.skipEmpty !== false) cells = cells.filter((row) => row.some((cell) => cell !== ''));

  const width = Math.max(0, ...cells.map((row) => row.length));
  if (cells.some((row) => row.length !== width) && width > 1) {
    warnings.push('Some rows had fewer columns. Empty cells were added to keep your data aligned.');
  }
  cells = cells.map((row) => [...row, ...Array(width - row.length).fill('')]);

  let headers;
  if (options.headers === false) {
    headers = Array.from({ length: width }, (_, i) => `Column ${i + 1}`);
  } else if (columnNames) {
    headers = [...columnNames];
  } else {
    headers = cells.shift() || [];
  }

  headers = headers.map((header, index) => header || `Column ${index + 1}`);
  if (width === 1) warnings.push('Only one column found. Try a different input format or delimiter.');
  return { headers, rows: cells, format, warnings };
}

function parseDelimited(text, delimiter) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"' && cell.trim() === '') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

function isSeparatorRow(row) {
  return row.every((cell) => /^:?-{2,}:?$/.test(cell.trim()))
    || (row.length === 1 && /^\s*\+[-+\s]+\+\s*$/.test(row[0]));
}

function trimPipeEdges(rows, delimiter) {
  if (delimiter !== '|') return rows;
  return rows.map((row) => {
    const cells = [...row];
    if (cells[0]?.trim() === '') cells.shift();
    if (cells.at(-1)?.trim() === '') cells.pop();
    return cells;
  });
}

function detectDelimiter(text) {
  const candidates = [
    ['\t', 'tsv'],
    ['|', 'pipe'],
    [',', 'csv'],
    [';', 'semicolon'],
  ];
  let best = null;

  for (const [delimiter, format] of candidates) {
    const rows = trimPipeEdges(parseDelimited(text, delimiter), delimiter).filter((row) => row.some((cell) => cell.trim()))
      .filter((row) => !isSeparatorRow(row));
    const widths = rows.map((row) => row.length);
    const multiColumn = widths.filter((width) => width > 1);
    if (!multiColumn.length) continue;

    const width = Math.max(...widths);
    const matching = widths.filter((value) => value === width).length;
    const usable = rows.length > 1 && matching / rows.length >= 0.6;
    if (!usable) continue;
    const score = matching * 20 + width - (widths.length - matching) * 2;
    if (!best || score > best.score) best = { rows, format, score };
  }
  return best;
}

function looksLikeBorderTable(text) {
  const lines = text.split('\n').filter(Boolean);
  return lines.filter((line) => /^\s*\|.*\|\s*$/.test(line)).length >= 2;
}

function parseFixed(text) {
  const lines = text.split('\n').filter((line) => line.trim());
  return lines.filter((line) => !/^\s*(?:\$|❯)\s+\S/.test(line) || /\s{2,}/.test(line))
    .map((line) => line.trim().split(/\s{2,}|\t/));
}

function parseKeyValue(text, options) {
  const lines = text.split('\n');
  const pairs = [];
  const pattern = /^\s*(?:[-*]\s+)?([^:=\s][^:=]*?)\s*[:=]\s*(.*?)\s*$/;
  for (const line of lines) {
    if (!line.trim()) {
      pairs.push(null);
      continue;
    }
    const match = line.match(pattern);
    if (!match) return null;
    pairs.push([match[1], match[2]]);
  }
  if (pairs.filter(Boolean).length < 2) return null;

  // Repeated groups such as "Name: …\nStatus: …" become one row per resource.
  const firstKey = pairs.find(Boolean)[0];
  const hasRecords = pairs.filter(Boolean).filter(([key]) => key === firstKey).length > 1;
  if (!hasRecords) return makeResult(pairs.filter(Boolean), 'keyvalue', options, [], ['Field', 'Value']);

  const keys = [];
  const records = [];
  let record = {};
  for (const pair of pairs) {
    if (!pair) continue;
    const [key, value] = pair;
    if (Object.hasOwn(record, firstKey) && key === firstKey) {
      records.push(record);
      record = {};
    }
    if (!keys.includes(key)) keys.push(key);
    record[key] = value;
  }
  records.push(record);
  return makeResult([keys, ...records.map((item) => keys.map((key) => item[key] ?? ''))], 'keyvalue', options);
}

function jsonRows(data) {
  if (Array.isArray(data)) {
    if (data.every((item) => Array.isArray(item))) return data;
    if (data.every((item) => item === null || typeof item !== 'object')) return data.map((item) => [item]);
    const keys = [];
    for (const item of data) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        for (const key of Object.keys(item)) if (!keys.includes(key)) keys.push(key);
      }
    }
    if (!keys.length) return [];
    return [keys, ...data.map((item) => keys.map((key) => {
      if (Array.isArray(item)) return '';
      return item && typeof item === 'object' ? item[key] : item;
    }))];
  }
  if (data && typeof data === 'object') {
    const entries = Object.entries(data);
    if (entries.length === 1 && Array.isArray(entries[0][1])) return jsonRows(entries[0][1]);
    return entries;
  }
  return [[data]];
}

function parseJson(text, options) {
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error(`Invalid JSON: ${error.message}`);
  }
  const rows = jsonRows(data);
  if (Array.isArray(data) && rows[0] && rows.every((row) => row.length === 1)) {
    return makeResult([['Value'], ...rows], 'json', options);
  }
  if (!Array.isArray(data)) {
    const isWrappedArray = data && typeof data === 'object'
      && Object.keys(data).length === 1 && Array.isArray(Object.values(data)[0]);
    if (!isWrappedArray) return makeResult([['Field', 'Value'], ...rows], 'json', options);
  }
  return makeResult(rows, 'json', options);
}

export function parseCli(source, options = {}) {
  const text = cleanSource(source);
  const format = options.format || 'auto';
  if (!text) return { headers: [], rows: [], format, warnings: [] };

  if (format === 'json') return parseJson(text, options);
  if (format === 'keyvalue') {
    const result = parseKeyValue(text, options);
    if (!result) throw new Error('Use one “key: value” or “key=value” pair per line.');
    return result;
  }
  if (format === 'csv' || format === 'tsv') {
    const delimiters = { auto: format === 'tsv' ? '\t' : ',', comma: ',', tab: '\t', pipe: '|', semicolon: ';' };
    const delimiter = delimiters[options.delimiter || 'auto'] || ',';
    const rows = parseDelimited(text, delimiter).filter((row) => !isSeparatorRow(row));
    return makeResult(rows, format === 'tsv' || delimiter === '\t' ? 'tsv' : delimiter === '|' ? 'pipe' : 'csv', options);
  }
  if (format === 'fixed') return makeResult(parseFixed(text), 'fixed', options);
  if (format === 'text') return makeResult(text.split('\n').map((line) => [line]), 'text', options);

  let jsonError;
  if (/^[[{]/.test(text.trim())) {
    try {
      return parseJson(text, options);
    } catch (error) {
      jsonError = error.message;
    }
  }

  if (looksLikeBorderTable(text)) {
    return makeResult(trimPipeEdges(parseDelimited(text, '|'), '|').filter((row) => !isSeparatorRow(row)), 'pipe', options);
  }

  const delimited = detectDelimiter(text);
  if (delimited) return makeResult(delimited.rows, delimited.format, options);

  const keyValue = parseKeyValue(text, options);
  if (keyValue) return keyValue;

  const result = makeResult(parseFixed(text), 'fixed', options);
  if (jsonError) result.warnings.unshift(jsonError);
  return result;
}

export function toDelimited(table, delimiter = ',') {
  if (!table.headers.length) return '';
  const escape = (value) => {
    const text = valueToString(value);
    return /["\r\n]/.test(text) || text.includes(delimiter) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [table.headers, ...table.rows].map((row) => row.map(escape).join(delimiter)).join('\r\n');
}

function escapeMarkdown(value) {
  return valueToString(value).replaceAll('\\', '\\\\').replaceAll('|', '\\|').replace(/\r?\n/g, '<br>');
}

export function toMarkdown(table) {
  if (!table.headers.length) return '';
  const rows = [table.headers, table.headers.map(() => '---'), ...table.rows];
  return rows.map((row) => `| ${row.map(escapeMarkdown).join(' | ')} |`).join('\n');
}

export function toHtml(table, title = 'CLI data') {
  const escape = (value) => valueToString(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const render = (row, tag) => `<tr>${row.map((cell) => `<${tag}>${escape(cell)}</${tag}>`).join('')}</tr>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${escape(title)}</title>
<style>body{font:15px system-ui,sans-serif;margin:40px;color:#20241f}table{border-collapse:collapse;width:100%}th,td{padding:11px 16px;border-bottom:1px solid #ddd;text-align:left;vertical-align:top}th{background:#f2f3ee}caption{font-size:22px;font-weight:bold;text-align:left;margin-bottom:20px}</style>
</head><body><table><caption>${escape(title)}</caption><thead>${render(table.headers, 'th')}</thead><tbody>${table.rows.map((row) => render(row, 'td')).join('\n')}</tbody></table></body></html>`;
}

export function toJson(table) {
  const seen = new Map();
  const keys = table.headers.map((header, index) => {
    const base = header.trim() || `column_${index + 1}`;
    const count = seen.get(base) || 0;
    seen.set(base, count + 1);
    return count ? `${base}_${count + 1}` : base;
  });
  return JSON.stringify(table.rows.map((row) => Object.fromEntries(keys.map((key, i) => [key, row[i] ?? '']))), null, 2);
}
