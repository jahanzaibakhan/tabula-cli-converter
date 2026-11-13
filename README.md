# Tabula

**CLI in. Table out.** A small, local Node app for turning pasted terminal output into data you can use in spreadsheets and documents.

## Run it

```sh
node server.js
```

Open **http://localhost:3000**. No `npm install`, API keys, build step, database, or internet connection is required for the converter.

Use Node 18 or newer. Optional commands:

```sh
npm start           # Same as node server.js
npm run dev         # Restart the server when its files change
npm test            # Run parser and export tests
PORT=8080 npm start # Listen on port 8080 instead
node server.js --port 8080
```

The server listens only on `127.0.0.1`, not your local network.

## Use it

1. Paste output from a terminal, click **Paste**, or drop a `.txt`, `.log`, `.csv`, or `.json` file onto the input panel.
2. Leave **Auto-detect** selected, or choose a specific input format.
3. Toggle **First row is header** if the first line is data rather than column names.
4. Select any table cell or header to edit it. Search using the magnifying glass.
5. **Copy for Sheets** copies tab-separated data, including headers. Paste directly into Google Sheets, Excel, or most spreadsheet apps.
6. Switch to **Markdown** to copy a table for GitHub, Notion, and other Markdown-compatible docs.
7. Download CSV, TSV, Markdown, a standalone HTML document, or JSON.

Press **Cmd+Shift+C** on macOS or **Ctrl+Shift+C** elsewhere to copy in the current view. **Escape** closes menus or clears an active table search.

## Supported input

- **Whitespace-aligned tables:** columns separated by two or more spaces or tabs, such as many `kubectl`, `docker`, `aws`, and `gcloud` commands. For most reliable results, use CLI output formats designed for machines, such as `kubectl -o json` or AWS `--output json`.
- **CSV:** quoted delimiters, escaped quotes, and quoted newlines.
- **TSV, pipe-separated values, and semicolon-delimited data.**
- **ASCII/Markdown pipe tables:** separator and border rows are removed.
- **JSON:** arrays of objects, arrays of arrays, primitive arrays, and objects of key-value pairs. One top-level array property is unwrapped. Nested objects/arrays are serialized into their cells.
- **Key-value pairs:** `Name: API` or `Name=API` lines. Repeated groups (for example, several resource descriptions each starting with `Name`) become records.
- **ANSI escape sequences, Windows line endings, code fences, and UTF-8 BOMs** are cleaned before parsing.

You can export values verbatim. If you open CSV exports in spreadsheet software, follow your usual precautions for untrusted formulas/macros; Tabula does not execute data.

## Privacy and limits

All conversion happens in your browser using JavaScript. There is **no parse endpoint**, no telemetry, no account, no persistent storage, and no server upload. The server only serves the app's static files. Clearing the page clears your data. Dropped files are limited to 1 MB; pasted text is limited by available browser resources.

Whitespace tables need at least two spaces between columns; single-space-delimited prose is not a table. Automatic detection is a convenience, not a guess you should trust blindly: review the preview, and choose the input format manually if needed. Table cells are editable for small corrections, not bulk spreadsheet editing.

## Deploy as a static website

The production website is just the `public/` folder. Upload its **contents** directly into your host's document root; `index.html` must sit at the top level, not inside a nested `public/` folder.

For the configured Cloudways app:

1. Open the app's file manager and go to `/home/master/applications/REDACTED/public_html`.
2. Upload and extract `tabula-upload.zip` in that directory. The ZIP's files are already at the root level. Do not create an extra `tabula/` folder.
3. Open **https://REDACTED**.

No database, Node process, `.htaccess`, environment variables, or server configuration changes are needed on the production host. All pasted data stays in the visitor's browser. The optional Google Fonts request loads the interface fonts; the app itself has no external service dependency.

## Browser smoke test

The optional `test/browser-check.mjs` script checks the actual app in Chrome, including input, parsing, editing, search, clipboard behavior, downloads, file drop, reset, and mobile layout. It uses only the DevTools protocol, not a test package.

With the app running on port 3000, start an isolated Chrome instance on macOS:

```sh
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --headless=new --remote-debugging-port=9333 --remote-allow-origins='*' \
  --user-data-dir=/tmp/tabula-browser-check about:blank
```

Then, in another terminal, run `node test/browser-check.mjs` using Node 22+. Screenshots and test downloads are saved in `/tmp/tabula-browser-artifacts-*`.

## Files

```text
server.js             Dependency-free local static server
public/index.html     App interface
public/styles.css     Responsive layout and styling
public/app.js         Browser interactions, clipboard, and downloads
public/parser.js      Shared parser and export functions (no DOM access)
test/parser.test.js   Node test suite
```

Tests use Node's built-in test runner. The parser can also be reused in other Node ES modules with `import { parseCli } from './public/parser.js'`.
