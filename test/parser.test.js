import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCli, stripAnsi, toDelimited, toMarkdown, toHtml, toJson } from '../public/parser.js';

test('parses space-aligned CLI output and removes ANSI sequences', () => {
  const input = 'NAME       STATUS                 AGE\nnginx      \x1b[32mRunning\x1b[0m                5d\nworker     CrashLoopBackOff       2m';
  const table = parseCli(input);
  assert.equal(table.format, 'fixed');
  assert.deepEqual(table.headers, ['NAME', 'STATUS', 'AGE']);
  assert.deepEqual(table.rows, [['nginx', 'Running', '5d'], ['worker', 'CrashLoopBackOff', '2m']]);
});

test('can retain the first row as data', () => {
  const table = parseCli('one  two\nthree  four', { headers: false });
  assert.deepEqual(table.headers, ['Column 1', 'Column 2']);
  assert.deepEqual(table.rows, [['one', 'two'], ['three', 'four']]);
});

test('parses a JSON array of objects and unions keys across entries', () => {
  const table = parseCli('[{"name":"Ada","active":true},{"name":"Grace","role":"Admiral"}]');
  assert.equal(table.format, 'json');
  assert.deepEqual(table.headers, ['name', 'active', 'role']);
  assert.deepEqual(table.rows, [['Ada', 'true', ''], ['Grace', '', 'Admiral']]);
});

test('serializes nested JSON values rather than displaying [object Object]', () => {
  const table = parseCli('[{"name":"web","tags":["prod","fast"],"port":8080}]');
  assert.deepEqual(table.headers, ['name', 'tags', 'port']);
  assert.deepEqual(table.rows, [['web', '["prod","fast"]', '8080']]);
});

test('handles a JSON array wrapped in one top-level object', () => {
  const table = parseCli('{"items":[{"id":1},{"id":2}]}');
  assert.deepEqual(table.headers, ['id']);
  assert.deepEqual(table.rows, [['1'], ['2']]);
});

test('makes a useful table from a simple JSON object', () => {
  const table = parseCli('{"name":"production","healthy":true}');
  assert.deepEqual(table.headers, ['Field', 'Value']);
  assert.deepEqual(table.rows, [['name', 'production'], ['healthy', 'true']]);
});

test('parses primitive JSON arrays as a Value column', () => {
  const table = parseCli('["alpha","beta"]');
  assert.deepEqual(table.headers, ['Value']);
  assert.deepEqual(table.rows, [['alpha'], ['beta']]);
});

test('detects both colon and equals separated key-value pairs', () => {
  const table = parseCli('Environment: production\nStatus=healthy\nVersion: 2.1.0');
  assert.equal(table.format, 'keyvalue');
  assert.deepEqual(table.headers, ['Field', 'Value']);
  assert.deepEqual(table.rows, [['Environment', 'production'], ['Status', 'healthy'], ['Version', '2.1.0']]);
});

test('converts repeated key-value blocks into columns and records', () => {
  const input = 'Name: api\nRegion: us-east-1\nStatus: Running\n\nName: worker\nRegion: eu-west-1\nStatus: Running';
  const table = parseCli(input);
  assert.deepEqual(table.headers, ['Name', 'Region', 'Status']);
  assert.deepEqual(table.rows, [['api', 'us-east-1', 'Running'], ['worker', 'eu-west-1', 'Running']]);
});

test('reads CSV quotes, embedded delimiters, and escaped quotes', () => {
  const input = 'Name,Revenue,Note\nAcme,"24,800","Says ""hello"""\nNorth,100,ok';
  const table = parseCli(input);
  assert.equal(table.format, 'csv');
  assert.deepEqual(table.rows[0], ['Acme', '24,800', 'Says "hello"']);
  assert.equal(toDelimited(table).split('\r\n')[1], 'Acme,"24,800","Says ""hello"""');
});

test('preserves quoted newlines in CSV cells', () => {
  const table = parseCli('Name,Description\n"API service","First line\nSecond line"');
  assert.deepEqual(table.rows, [['API service', 'First line\nSecond line']]);
});

test('auto-detects tab-separated output', () => {
  const table = parseCli('ID\tName\tLocation\n1\tAPI\tToronto\n2\tWeb\tParis');
  assert.equal(table.format, 'tsv');
  assert.equal(table.rows.length, 2);
});

test('supports manual pipe and semicolon delimiters', () => {
  assert.deepEqual(parseCli('A|B\n1|2', { format: 'csv', delimiter: 'pipe' }).rows, [['1', '2']]);
  assert.deepEqual(parseCli('A;B\n1;2', { format: 'csv', delimiter: 'semicolon' }).rows, [['1', '2']]);
});

test('parses piped ASCII and Markdown tables and ignores separators', () => {
  const input = '+------+---------+\n| NAME | STATUS  |\n+------+---------+\n| API  | Running |\n+------+---------+';
  const table = parseCli(input);
  assert.deepEqual(table.headers, ['NAME', 'STATUS']);
  assert.deepEqual(table.rows, [['API', 'Running']]);
  assert.deepEqual(parseCli('| A | B |\n| --- | --- |\n| 1 | 2 |').rows, [['1', '2']]);
});

test('pads ragged rows and surfaces a warning', () => {
  const table = parseCli('A   B   C\n1   2   3\n4   5');
  assert.deepEqual(table.rows[1], ['4', '5', '']);
  assert.equal(table.warnings.length, 1);
});

test('empty input returns an empty table without throwing', () => {
  assert.deepEqual(parseCli(' \n '), { headers: [], rows: [], format: 'auto', warnings: [] });
});

test('force-selected JSON shows an actionable parse error', () => {
  assert.throws(() => parseCli('[{"bad": }]', { format: 'json' }), /Invalid JSON/);
});

test('removes terminal codes and ignored control characters', () => {
  assert.equal(stripAnsi('\x1b[1;31merror\x1b[0m'), 'error');
  assert.deepEqual(parseCli('Value\nabc\x07').rows, [['abc']]);
});

test('escapes Markdown and HTML cell content', () => {
  const table = { headers: ['Name', 'Value'], rows: [['<script>', 'a | b']] };
  assert.match(toMarkdown(table), /a \\\| b/);
  const html = toHtml(table);
  assert.ok(!html.includes('<script>'));
  assert.match(html, /&lt;script&gt;/);
});

test('duplicate headers do not lose values in JSON exports', () => {
  const table = { headers: ['Name', 'Name', ''], rows: [['a', 'b', 'c']] };
  assert.deepEqual(JSON.parse(toJson(table)), [{ Name: 'a', Name_2: 'b', column_3: 'c' }]);
});

test('CSV and TSV exports round-trip embedded delimiters and newlines', () => {
  const original = { headers: ['Name', 'Description'], rows: [['API, Europe', 'Line 1\nLine 2']] };
  for (const [delimiter, format] of [[',', 'csv'], ['\t', 'tsv']]) {
    const result = parseCli(toDelimited(original, delimiter), { format });
    assert.deepEqual(result.rows, original.rows);
  }
});
