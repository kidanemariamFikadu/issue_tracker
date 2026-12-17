/**
 * FR-12.4 - the hosted reporting module.
 *
 * One page, served by the tracker, loaded by a Lersha app in an iframe (web) or
 * a WebView (mobile). It holds no credentials of its own: the host app pushes a
 * short-lived identity token in, which the page keeps in a closure and sends on
 * each API call. The server restricts who may frame it via `frame-ancestors`,
 * set per app from its allowed-origin list.
 *
 * Written as one self-contained document on purpose: it is embedded in someone
 * else's page, so it must not reach out for scripts, styles or fonts.
 */
import { ETHIOPIC_PAGE_SCRIPT } from '../../domain/ethiopic.js';
import { escapeHtml, jsonForScript } from '../../lib/script-json.js';
import { CONTEXT_LIMITS, PLATFORMS } from './client-context.js';

export function renderModulePage(options: {
  publicKey: string;
  apiBase: string;
  /** FR-12.12 - the language resolved for the first render. */
  language: string;
  /** Every offerable language's strings, English-filled so nothing is blank. */
  strings: Record<string, Record<string, string>>;
  meta: Record<string, { name: string; nativeName: string; reviewed: boolean; rtl: boolean }>;
  /** Q17 - month names per language, only where Ethiopian dates are cleared. */
  ethiopic: Record<string, string[]>;
  /** Translated Gregorian month names, only for languages cleared to use them. */
  gregorian: Record<string, string[]>;
}): string {
  const { publicKey, apiBase, language, strings, meta, ethiopic, gregorian } = options;

  return `<!doctype html>
<html lang="${escapeHtml(language)}" dir="${meta[language]?.rtl ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(strings[language]?.reportProblem || 'Report a problem')}</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #ffffff; --surface: #f8fafc; --border: #e2e8f0;
    --ink: #0f172a; --ink-soft: #475569; --ink-faint: #64748b;
    --accent: #2563eb; --accent-ink: #ffffff;
    --good: #047857; --good-bg: #ecfdf5;
    --warn: #b45309; --warn-bg: #fffbeb;
    --bad: #b91c1c; --bad-bg: #fef2f2;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0f172a; --surface: #1e293b; --border: #334155;
      --ink: #f1f5f9; --ink-soft: #cbd5e1; --ink-faint: #94a3b8;
      --accent: #3b82f6; --accent-ink: #ffffff;
      --good: #6ee7b7; --good-bg: #064e3b;
      --warn: #fcd34d; --warn-bg: #451a03;
      --bad: #fca5a5; --bad-bg: #450a0a;
    }
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    background: var(--bg); color: var(--ink);
    font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    -webkit-text-size-adjust: 100%;
  }
  .wrap { max-width: 640px; margin: 0 auto; padding: 16px; }
  h1 { font-size: 1.25rem; margin: 0 0 4px; }
  h2 { font-size: 1rem; margin: 0 0 8px; }
  p { margin: 0 0 12px; }
  .muted { color: var(--ink-faint); font-size: 0.875rem; }
  .card {
    background: var(--surface); border: 1px solid var(--border);
    border-radius: 12px; padding: 16px; margin-bottom: 12px;
  }
  button {
    font: inherit; min-height: 44px; padding: 10px 16px;
    border-radius: 10px; border: 1px solid var(--border);
    background: var(--bg); color: var(--ink); cursor: pointer;
  }
  button.primary { background: var(--accent); color: var(--accent-ink); border-color: transparent; }
  button.link {
    min-height: 0; padding: 4px 0; border: 0; background: none;
    color: var(--accent); text-decoration: underline;
  }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  button:focus-visible, a:focus-visible, input:focus-visible, textarea:focus-visible {
    outline: 3px solid var(--accent); outline-offset: 2px;
  }
  label { display: block; font-weight: 600; margin: 12px 0 4px; }
  input[type=text], textarea {
    width: 100%; font: inherit; padding: 10px; min-height: 44px;
    border: 1px solid var(--border); border-radius: 10px;
    background: var(--bg); color: var(--ink);
  }
  textarea { min-height: 110px; resize: vertical; }
  ul { list-style: none; margin: 0; padding: 0; }
  .row {
    display: block; width: 100%; text-align: left; padding: 12px;
    border: 1px solid var(--border); border-radius: 10px;
    background: var(--bg); margin-bottom: 8px;
  }
  .row strong { display: block; margin-bottom: 2px; }
  .pill {
    display: inline-block; padding: 2px 8px; border-radius: 999px;
    font-size: 0.75rem; font-weight: 600;
  }
  .pill.open { background: var(--warn-bg); color: var(--warn); }
  .pill.in_progress { background: var(--warn-bg); color: var(--warn); }
  .pill.resolved { background: var(--good-bg); color: var(--good); }
  .pill.closed { background: var(--surface); color: var(--ink-faint); }
  .pill.news { background: var(--accent); color: var(--accent-ink); }
  .note { padding: 10px 12px; border-radius: 10px; margin-bottom: 12px; font-size: 0.9375rem; }
  .note.bad { background: var(--bad-bg); color: var(--bad); }
  .note.good { background: var(--good-bg); color: var(--good); }
  .msg { padding: 10px 12px; border-radius: 10px; margin-bottom: 8px; background: var(--bg); border: 1px solid var(--border); }
  .msg.mine { background: var(--surface); }
  .msg .who { font-size: 0.8125rem; color: var(--ink-faint); margin-bottom: 4px; }
  .files { margin-top: 8px; }
  .files li { font-size: 0.875rem; color: var(--ink-soft); padding: 2px 0; }
  .thumb { max-width: 100%; border-radius: 8px; margin-top: 6px; display: block; }
  .file-actions { display: inline-flex; gap: 6px; margin-inline-start: 8px; }
  .file-actions button {
    font: inherit; font-size: 0.8125rem; padding: 2px 10px; border-radius: 999px;
    border: 1px solid var(--line, #e3e8eb); background: #fff; color: inherit; cursor: pointer;
  }
  .picked { list-style: none; margin: 8px 0 0; padding: 0; }
  .picked-file {
    display: flex; align-items: center; gap: 10px; padding: 6px 0;
    border-top: 1px solid var(--border); font-size: 0.875rem;
  }
  .picked-thumb {
    width: 44px; height: 44px; flex: none; border-radius: 8px; object-fit: cover;
    background: var(--surface); display: flex; align-items: center; justify-content: center;
    font-size: 0.6875rem; font-weight: 700; color: var(--ink-soft); overflow: hidden;
  }
  .picked-info { flex: 1; min-width: 0; }
  .picked-info strong { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .picked-log {
    display: block; margin: 2px 0 0; font-family: monospace; font-size: 0.6875rem;
    color: var(--ink-soft); white-space: pre; overflow: hidden; text-overflow: ellipsis;
  }
  .picked-file button {
    font: inherit; font-size: 0.8125rem; padding: 2px 10px; border-radius: 999px;
    border: 1px solid var(--line, #e3e8eb); background: #fff; color: inherit; cursor: pointer;
  }
  .viewer-count { color: #fff; font-size: 0.8125rem; }
  .viewer-text { display: flex; flex-direction: column; gap: 8px; width: 100%; height: 100%; }
  .viewer-text pre { flex: 1; min-height: 0; height: auto; }
  .viewer {
    position: fixed; inset: 0; z-index: 50; display: flex; flex-direction: column;
    background: rgba(17, 17, 17, 0.88);
  }
  .viewer-bar {
    display: flex; align-items: center; gap: 8px; padding: 10px 12px; color: #fff;
    flex-wrap: wrap;
  }
  .viewer-bar strong { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .viewer-bar button, .viewer-bar a {
    font: inherit; font-size: 0.875rem; padding: 6px 14px; border-radius: 999px; border: 0;
    background: #fff; color: #171717; cursor: pointer; text-decoration: none;
  }
  .viewer-body { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; padding: 0 12px 12px; }
  .viewer-body img, .viewer-body video { max-width: 100%; max-height: 100%; object-fit: contain; background: #fff; }
  .viewer-body iframe { width: 100%; height: 100%; border: 0; background: #fff; border-radius: 8px; }
  .viewer-body pre {
    width: 100%; height: 100%; margin: 0; overflow: auto; padding: 12px; border-radius: 8px;
    background: #fff; color: #171717; font-size: 0.8125rem; white-space: pre-wrap; word-break: break-word;
  }
  .viewer-note { color: #fff; font-size: 0.875rem; padding: 0 12px 10px; }
  .hidden { display: none !important; }
  .spinner {
    width: 20px; height: 20px; border-radius: 50%;
    border: 2px solid var(--border); border-top-color: var(--accent);
    animation: spin 0.8s linear infinite; margin: 24px auto;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    .spinner { animation: none; }
    * { transition: none !important; }
  }
</style>
</head>
<body>
<div class="wrap">
  <div id="status" role="status" aria-live="polite"></div>
  <div id="screen"></div>
</div>

<script>
(function () {
  'use strict';

  var API = ${jsonForScript(apiBase)};
  var APP_KEY = ${jsonForScript(publicKey)};

  /* --- FR-12.12 language ------------------------------------------------ */

  var STRINGS = ${jsonForScript(strings)};
  var LANG_META = ${jsonForScript(meta)};
  var lang = ${jsonForScript(language)};

  /** Untranslated keys already fell back to English on the server. */
  function t(key, values) {
    var table = STRINGS[lang] || STRINGS.en || {};
    var text = table[key];
    if (text == null) text = (STRINGS.en || {})[key];
    if (text == null) return key;
    if (!values) return text;
    return text.replace(/\\{(\\w+)\\}/g, function (whole, name) {
      return Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : whole;
    });
  }

  /**
   * FR-12.12 - "language tags are matched on their main part", so am-ET and
   * amh both mean Amharic. Only languages the server actually shipped are
   * offerable: an unreviewed draft is absent from STRINGS in production.
   */
  var THREE_TO_TWO = { amh: 'am', orm: 'om', tir: 'ti', som: 'so', eng: 'en', sid: 'sid' };

  function matchLang(tag) {
    if (!tag) return null;
    var primary = String(tag).trim().toLowerCase().split(/[-_]/)[0];
    if (!primary) return null;
    if (STRINGS[primary]) return primary;
    var mapped = THREE_TO_TWO[primary];
    return mapped && STRINGS[mapped] ? mapped : null;
  }

  function setLang(tag) {
    var matched = matchLang(tag);
    if (!matched || matched === lang) return false;
    lang = matched;
    document.documentElement.lang = lang;
    document.documentElement.dir = LANG_META[lang] && LANG_META[lang].rtl ? 'rtl' : 'ltr';
    return true;
  }

  /** Dates in the chosen language where the device supports it (FR-12.12). */
  function localeFor() {
    return lang === 'sid' ? 'en' : lang;
  }

  /* --- Q17 Ethiopian dates ---------------------------------------------- */

  var ETHIOPIC = ${jsonForScript(ethiopic)};
  var GREGORIAN = ${jsonForScript(gregorian)};

${ETHIOPIC_PAGE_SCRIPT.split('\n')
  .map((line) => `  ${line}`)
  .join('\n')}

  /**
   * Q17 - Amharic and Tigrinya show Ethiopian dates, but only once both the
   * interface text and the month names have been reviewed. The server puts a
   * language in ETHIOPIC only when both were true, so an absent entry here
   * means "keep Gregorian" without this needing to know why.
   */
  function ethiopicDate(iso) {
    var months = ETHIOPIC[lang];
    if (!months) return null;
    try {
      var e = toEthiopic(new Date(iso));
      var name = months[e.month - 1];
      return name ? name + ' ' + e.day + ', ' + e.year : null;
    } catch (err) {
      return null;
    }
  }

  /**
   * FR-12.12 - server messages are mapped to translated text by type, so an end
   * user never reads an untranslated technical string. The server's own
   * message is deliberately discarded.
   */
  function messageForError(status, code) {
    if (status === 429 || code === 'rate_limited') return t('rateLimited');
    if (status === 401 || code === 'unauthenticated') return t('errorSession');
    if (status === 404 || code === 'not_found') return t('errorNotFound');
    if (status === 403) return t('errorSession');
    if (status === 422 || status === 400) return t('errorRejected');
    return t('errorGeneric');
  }

  /**
   * FR-12.4 - the identity token lives here and nowhere else: not in storage,
   * not in the URL, not on an element. Anything that can read this closure can
   * already run script in this frame.
   */
  var identityToken = null;
  var screenEl = document.getElementById('screen');
  var statusEl = document.getElementById('status');

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function say(message, tone) {
    statusEl.innerHTML = message
      ? '<div class="note ' + (tone === 'good' ? 'good' : 'bad') + '">' + esc(message) + '</div>'
      : '';
  }

  function statusWord(status) {
    if (status === 'open') return t('statusOpen');
    if (status === 'in_progress') return t('statusInProgress');
    if (status === 'resolved') return t('statusResolved');
    if (status === 'closed') return t('statusClosed');
    return status;
  }

  /**
   * A Gregorian date written with the language's own month names, when the
   * server cleared them (reviewed). Absent means leave it to the device.
   */
  function gregorianNamedDate(iso) {
    var names = GREGORIAN[lang];
    if (!names) return null;
    try {
      var d = new Date(iso);
      var name = names[d.getMonth()];
      return name ? name + ' ' + d.getDate() + ', ' + d.getFullYear() : null;
    } catch (err) {
      return null;
    }
  }

  function when(iso) {
    // FR-12.12 - in the chosen language where the device supports it; the
    // catch covers a runtime that does not know the tag.
    // Q17 - an Ethiopian date when the language is cleared for one.
    var ethiopian = ethiopicDate(iso);
    if (ethiopian) return ethiopian;
    var named = gregorianNamedDate(iso);
    if (named) return named;

    try { return new Date(iso).toLocaleDateString(localeFor()); } catch (e) {
      try { return new Date(iso).toLocaleDateString(); } catch (e2) { return ''; }
    }
  }

  /**
   * Only shown when there is a real choice. Each option is written in its own
   * language: someone looking for Amharic is looking for "አማርኛ", not for the
   * word "Amharic" in a language they may not read.
   */
  function languagePicker() {
    var codes = Object.keys(STRINGS);
    if (codes.length < 2) return '';

    var options = codes
      .map(function (code) {
        var label = (LANG_META[code] && LANG_META[code].nativeName) || code;
        return (
          '<option value="' + esc(code) + '"' + (code === lang ? ' selected' : '') + '>' +
          esc(label) + '</option>'
        );
      })
      .join('');

    /**
     * No visible label. Every option names its own language in its own script,
     * so the control explains itself — and a hard-coded English "Language"
     * sitting beside Amharic text is exactly the kind of seam this feature is
     * meant to remove. Screen readers still get a name.
     */
    return (
      '<div style="display:flex;justify-content:flex-end;margin-bottom:8px">' +
      '<select id="lang" aria-label="Language"' +
      ' style="font:inherit;padding:6px 8px;min-height:44px;border-radius:8px;' +
      'border:1px solid var(--border);background:var(--bg);color:var(--ink)">' +
      options +
      '</select></div>'
    );
  }

  function wireLanguagePicker(redraw) {
    var picker = document.getElementById('lang');
    if (!picker) return;
    picker.onchange = function () {
      if (setLang(picker.value)) redraw();
    };
  }

  /* --- the API ---------------------------------------------------------- */

  function call(path, options) {
    options = options || {};
    var headers = { 'x-app-key': APP_KEY };
    if (identityToken) headers.authorization = 'Bearer ' + identityToken;
    return fetch(API + path, {
      method: options.method || 'GET',
      headers: headers,
      body: options.body
    }).catch(function () {
      // FR-12.12 - a network failure is a raw browser error; never show its text.
      throw new Error(t('errorNetwork'));
    }).then(function (response) {
      return response.text().then(function (text) {
        var parsed = null;
        try { parsed = text ? JSON.parse(text) : null; } catch (e) { parsed = null; }
        if (!response.ok) {
          var code = parsed && parsed.error && parsed.error.code;
          throw new Error(messageForError(response.status, code));
        }
        return parsed;
      });
    });
  }

  /* --- FR-12.10 unread -------------------------------------------------- */

  /**
   * What this device has opened: issue number to the time of the latest news
   * seen. Kept here only; the tracker records nothing about what a reporter
   * reads. Nothing in it identifies a person. Storage may be unavailable (a
   * blocked third-party frame), and then it lasts as long as the page.
   */
  var SEEN_KEY = 'issue-tracker:seen:' + APP_KEY;
  var seen = {};

  function loadSeen() {
    try {
      var stored = JSON.parse(window.localStorage.getItem(SEEN_KEY) || '{}');
      if (stored && typeof stored === 'object') {
        Object.keys(stored).forEach(function (number) { markSeen(number, stored[number], true); });
      }
    } catch (e) { /* keep what is in memory */ }
  }

  function isUnseen(item) {
    var at = seen[item.issueNumber];
    return !at || Date.parse(item.activityAt) > Date.parse(at);
  }

  function markSeen(number, at, loadingStored) {
    if (!at || !isUnseen({ issueNumber: number, activityAt: at })) return;
    seen[number] = at;
    if (loadingStored) return;
    try { window.localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch (e) { /* memory only */ }
  }

  /* --- FR-12.6 app context ---------------------------------------------- */

  var CONTEXT_LIMITS = ${jsonForScript(CONTEXT_LIMITS)};
  var PLATFORMS = ${jsonForScript(PLATFORMS)};
  var hostContext = null;

  /**
   * What goes with a report: what the host app told us, and otherwise only what
   * this page can know. Unknown keys and unusable values are dropped and long
   * ones cut, so a mistake in the host never blocks someone's report. "web" is
   * assumed only in a frame; a WebView that gives no platform sends none.
   */
  function buildContext(host, page) {
    var given = host && typeof host === 'object' ? host : {};
    var out = {};
    Object.keys(CONTEXT_LIMITS).forEach(function (key) {
      var value = typeof given[key] === 'number' ? String(given[key]) : given[key];
      if (typeof value === 'string' && value.trim()) out[key] = value.trim().slice(0, CONTEXT_LIMITS[key]);
    });
    var platform = typeof given.platform === 'string' ? given.platform.trim().toLowerCase() : '';
    if (PLATFORMS.indexOf(platform) > -1) out.platform = platform;
    else if (page.framed) out.platform = 'web';
    if (!out.language && page.language) out.language = String(page.language).slice(0, CONTEXT_LIMITS.language);
    if (!out.screen && page.referrer) out.screen = String(page.referrer).slice(0, CONTEXT_LIMITS.screen);
    return out;
  }

  /* --- attachments ------------------------------------------------------ */

  var LIMITS = [
    { test: /^image\\/(png|jpeg|webp|gif)$/, mb: 10 },
    { test: /^video\\/(mp4|webm|quicktime)$/, mb: 50 },
    { test: /^application\\/pdf$/, mb: 10 }
  ];

  function fileProblem(file) {
    var limit = null;
    for (var i = 0; i < LIMITS.length; i++) {
      if (LIMITS[i].test.test(file.type)) { limit = LIMITS[i].mb; break; }
    }
    if (limit === null && /\\.(txt|log)$/i.test(file.name)) limit = 10;
    if (limit === null) {
      return t('fileTypeRejected', { name: file.name });
    }
    if (file.size > limit * 1024 * 1024) {
      return t('fileTooLarge', { name: file.name, mb: limit });
    }
    return null;
  }

  /**
   * FR-1.2 - the files chosen so far, listed with a preview (an image or the
   * first frame of a video; for a PDF its name and size; for a log its first
   * lines) and a Remove button each. The native input only adds to the list.
   */
  function pickedKind(file) {
    var type = file.type || '';
    if (type.indexOf('image/') === 0) return 'image';
    if (type.indexOf('video/') === 0) return 'video';
    if (type === 'application/pdf') return 'pdf';
    if (type === 'text/plain' || /[.](txt|log)$/i.test(file.name)) return 'text';
    return 'other';
  }

  function sizeText(bytes) {
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + ' MB';
    return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }

  function previewFor(file, urls) {
    var kind = pickedKind(file);
    var thumb;
    if (kind === 'image' || kind === 'video') {
      var url = URL.createObjectURL(file);
      urls.push(url);
      if (kind === 'image') {
        thumb = document.createElement('img');
        thumb.alt = '';
        thumb.src = url;
      } else {
        // Only the metadata is loaded, so the browser shows the first frame.
        thumb = document.createElement('video');
        thumb.muted = true;
        thumb.preload = 'metadata';
        thumb.setAttribute('playsinline', '');
        thumb.src = url + '#t=0.1';
      }
    } else {
      thumb = document.createElement('span');
      thumb.textContent = kind === 'pdf' ? 'PDF' : kind === 'text' ? 'LOG' : '?';
    }
    thumb.className = 'picked-thumb';
    return thumb;
  }

  function wirePicker(id, initial) {
    var input = document.getElementById(id);
    var list = document.getElementById(id + '-list');
    var picker = { files: (initial || []).slice() };
    var urls = [];

    function draw() {
      urls.forEach(function (u) { URL.revokeObjectURL(u); });
      urls = [];
      list.innerHTML = '';
      picker.files.forEach(function (file, index) {
        var li = document.createElement('li');
        li.className = 'picked-file';
        li.appendChild(previewFor(file, urls));
        var info = document.createElement('span');
        info.className = 'picked-info';
        var name = document.createElement('strong');
        name.textContent = file.name;
        var size = document.createElement('span');
        size.className = 'muted';
        size.textContent = sizeText(file.size);
        info.appendChild(name);
        info.appendChild(size);
        var problem = fileProblem(file);
        if (problem) {
          var bad = document.createElement('span');
          bad.className = 'picked-log';
          bad.style.color = 'var(--bad)';
          bad.style.whiteSpace = 'normal';
          bad.textContent = problem;
          info.appendChild(bad);
        } else if (pickedKind(file) === 'text') {
          var head = document.createElement('span');
          head.className = 'picked-log';
          info.appendChild(head);
          // Read only the head of the file, and show it as text, never as markup.
          file.slice(0, 2048).text().then(function (text) {
            head.textContent = text.split(/\\r?\\n/).filter(function (l) { return l.trim(); }).slice(0, 3).join('\\n');
          }).catch(function () { /* a missing preview is not worth an error */ });
        }
        li.appendChild(info);
        var remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = t('removeFile');
        remove.onclick = function () { picker.files.splice(index, 1); draw(); };
        li.appendChild(remove);
        list.appendChild(li);
      });
    }

    input.onchange = function () {
      var incoming = Array.prototype.slice.call(input.files || []);
      input.value = '';
      incoming.forEach(function (file) {
        var same = picker.files.some(function (f) { return f.name === file.name && f.size === file.size; });
        if (same) return;
        if (picker.files.length >= 10) { say(t('tooManyFiles')); return; }
        picker.files.push(file);
      });
      draw();
    };
    draw();
    return picker;
  }

  function appendFiles(form, picker) {
    var files = picker && picker.files ? picker.files : [];
    if (files.length > 10) throw new Error(t('tooManyFiles'));
    for (var i = 0; i < files.length; i++) {
      var problem = fileProblem(files[i]);
      if (problem) throw new Error(problem);
      form.append('attachments', files[i]);
    }
  }

  /** An <img src> cannot carry headers, so the bytes are fetched and wrapped. */
  function showImage(id, into) {
    fetch(API + '/attachments/' + id, {
      headers: { 'x-app-key': APP_KEY, authorization: 'Bearer ' + identityToken }
    }).then(function (r) { return r.ok ? r.blob() : null; })
      .then(function (blob) {
        if (!blob) return;
        var img = document.createElement('img');
        img.className = 'thumb';
        img.alt = '';
        img.src = URL.createObjectURL(blob);
        into.appendChild(img);
      })
      .catch(function () { /* a missing preview is not worth an error */ });
  }

  /** FR-1.7 - every viewable file of the open report, in order, for Previous and Next. */
  var fileGroup = [];

  function renderAttachments(list, into) {
    if (!list || !list.length) return;
    var ul = document.createElement('ul');
    ul.className = 'files';
    list.forEach(function (file) {
      var li = document.createElement('li');
      li.textContent = file.purgedAt
        ? t('fileRemoved', { name: file.originalName })
        : file.originalName;
      ul.appendChild(li);
      if (!file.purgedAt && /^image\\//.test(file.mimeType)) showImage(file.id, li);
      if (!file.purgedAt) {
        var actions = document.createElement('span');
        actions.className = 'file-actions';
        var view = document.createElement('button');
        view.type = 'button';
        view.textContent = t('viewFile');
        view.onclick = function () { openViewer(file); };
        var save = document.createElement('button');
        save.type = 'button';
        save.textContent = t('downloadFile');
        save.onclick = function () { saveFile(file); };
        actions.appendChild(view);
        actions.appendChild(save);
        li.appendChild(actions);
      }
    });
    into.appendChild(ul);
  }

  /**
   * Viewing and saving a file. The request needs the app key and the identity
   * token, which a plain link cannot send, so the bytes are fetched and shown
   * from a blob inside the page (an overlay, because a WebView often blocks a
   * new tab). The server only serves a PDF or a text log inline when asked.
   */
  function fetchFile(file, view) {
    return fetch(API + '/attachments/' + file.id + (view ? '?view=1' : ''), {
      headers: { 'x-app-key': APP_KEY, authorization: 'Bearer ' + identityToken }
    }).catch(function () {
      throw new Error(t('errorNetwork'));
    }).then(function (r) {
      if (!r.ok) throw new Error(t('fileUnavailable'));
      return r.blob();
    });
  }

  function saveFile(file) {
    fetchFile(file, false).then(function (blob) {
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = file.originalName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
    }).catch(function (error) { say(error.message); });
  }

  function openViewer(first) {
    var group = fileGroup.some(function (f) { return f.id === first.id; }) ? fileGroup : [first];
    var index = group.findIndex(function (f) { return f.id === first.id; });
    var opener = document.activeElement;
    var overlay = document.createElement('div');
    overlay.className = 'viewer';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');

    var bar = document.createElement('div');
    bar.className = 'viewer-bar';
    var title = document.createElement('strong');
    var count = document.createElement('span');
    count.className = 'viewer-count';
    count.setAttribute('aria-live', 'polite');
    var prev = document.createElement('button');
    prev.type = 'button';
    prev.textContent = t('previousFile');
    var next = document.createElement('button');
    next.type = 'button';
    next.textContent = t('nextFile');
    var save = document.createElement('button');
    save.type = 'button';
    save.textContent = t('downloadFile');
    var close = document.createElement('button');
    close.type = 'button';
    close.textContent = t('closeViewer');
    bar.appendChild(title);
    if (group.length > 1) {
      bar.appendChild(count);
      bar.appendChild(prev);
      bar.appendChild(next);
    }
    bar.appendChild(save);
    bar.appendChild(close);

    var body = document.createElement('div');
    body.className = 'viewer-body';
    overlay.appendChild(bar);
    overlay.appendChild(body);
    document.body.appendChild(overlay);

    var objectUrl = null;
    var turn = 0;
    function show(i) {
      var file = group[i];
      var mine = ++turn;
      if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
      overlay.setAttribute('aria-label', file.originalName);
      title.textContent = file.originalName;
      count.textContent = t('fileCount', { n: i + 1, total: group.length });
      save.onclick = function () { saveFile(file); };
      body.innerHTML = '';
      var spin = document.createElement('div');
      spin.className = 'spinner';
      body.appendChild(spin);

      fetchFile(file, true).then(function (blob) {
        if (mine !== turn) return;
        body.innerHTML = '';
        var type = blob.type || file.mimeType || '';
        var node;
        if (type.indexOf('image/') === 0) {
          objectUrl = URL.createObjectURL(blob);
          node = document.createElement('img');
          node.alt = file.originalName;
          node.src = objectUrl;
        } else if (type.indexOf('video/') === 0) {
          objectUrl = URL.createObjectURL(blob);
          node = document.createElement('video');
          node.controls = true;
          node.src = objectUrl;
        } else if (type === 'application/pdf') {
          objectUrl = URL.createObjectURL(blob);
          node = document.createElement('iframe');
          node.title = file.originalName;
          node.src = objectUrl;
        } else {
          // A text log. Shown as text, never as markup, because it is untrusted.
          // FR-1.7 - only the first 1 MB is shown, and the reader is told.
          node = document.createElement('div');
          node.className = 'viewer-text';
          var pre = document.createElement('pre');
          pre.textContent = t('loading');
          node.appendChild(pre);
          blob.slice(0, 1048576).text().then(function (text) { pre.textContent = text; });
          if (blob.size > 1048576) {
            var cut = document.createElement('p');
            cut.className = 'viewer-note';
            cut.textContent = t('fileCut');
            node.appendChild(cut);
          }
        }
        body.appendChild(node);
      }).catch(function (error) {
        if (mine !== turn) return;
        body.innerHTML = '';
        var note = document.createElement('p');
        note.className = 'viewer-note';
        note.textContent = error.message;
        body.appendChild(note);
      });
    }
    function step(delta) {
      if (group.length < 2) return;
      index = (index + delta + group.length) % group.length;
      show(index);
    }
    function shut() {
      document.removeEventListener('keydown', onKey);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      overlay.remove();
      if (opener && opener.focus) opener.focus();
    }
    function onKey(event) {
      if (event.key === 'Escape') shut();
      else if (event.key === 'ArrowLeft') step(-1);
      else if (event.key === 'ArrowRight') step(1);
    }
    prev.onclick = function () { step(-1); };
    next.onclick = function () { step(1); };
    close.onclick = shut;
    document.addEventListener('keydown', onKey);
    close.focus();
    show(index);
  }

  /* --- screens ---------------------------------------------------------- */

  function loading() {
    screenEl.innerHTML = '<div class="spinner" aria-label="' + esc(t('loading')) + '"></div>';
  }

  function listScreen() {
    say('');
    loading();
    Promise.all([
      call('/issues?page=1&perPage=20'),
      // The badge is extra: the list still opens if this call fails.
      call('/unread').catch(function () { return { activity: [] }; })
    ]).then(function (results) {
      var result = results[0];
      loadSeen();
      var news = {};
      var unread = (results[1].activity || []).filter(isUnseen);
      unread.forEach(function (item) { news[item.issueNumber] = true; });
      // An older report with news is brought to the top, so it can be opened.
      var listed = {};
      result.data.forEach(function (issue) { listed[issue.issueNumber] = true; });
      var rows = unread.filter(function (item) { return !listed[item.issueNumber]; }).concat(result.data);

      var html = languagePicker();
      html += '<h1>' + esc(t('listTitle')) + '</h1>';
      html += '<p class="muted">' + esc(t('listIntro')) + '</p>';
      if (unread.length) {
        html += '<p><span class="pill news">' + esc(t('unreadCount', { count: unread.length })) + '</span></p>';
      }
      html += '<button class="primary" id="new" type="button">' + esc(t('reportProblem')) + '</button>';

      if (!rows.length) {
        html += '<div class="card" style="margin-top:12px"><p class="muted">' +
          esc(t('noReports')) + '</p></div>';
      } else {
        html += '<ul style="margin-top:12px">';
        rows.forEach(function (issue) {
          html += '<li><button class="row" type="button" data-number="' + esc(issue.issueNumber) + '">' +
            '<strong>' + esc(issue.issue) + '</strong>' +
            '<span class="pill ' + esc(issue.status) + '">' + esc(statusWord(issue.status)) + '</span> ' +
            (news[issue.issueNumber] ? '<span class="pill news">' + esc(t('newUpdate')) + '</span> ' : '') +
            '<span class="muted">' + esc(when(issue.createdAt)) + '</span>' +
            '</button></li>';
        });
        html += '</ul>';
      }
      screenEl.innerHTML = html;

      wireLanguagePicker(listScreen);
      document.getElementById('new').onclick = createScreen;
      Array.prototype.forEach.call(screenEl.querySelectorAll('[data-number]'), function (button) {
        button.onclick = function () { detailScreen(button.getAttribute('data-number')); };
      });
    }).catch(function (error) { say(error.message); });
  }

  function createScreen(draft) {
    say('');
    screenEl.innerHTML =
      // The picker belongs on every screen: someone who only realises they
      // need it once they are typing should not have to go back for it.
      languagePicker() +
      '<h1>' + esc(t('reportProblem')) + '</h1>' +
      '<p class="muted">' + esc(t('createIntro')) + '</p>' +
      '<div class="card">' +
      '<label for="title">' + esc(t('fieldTitle')) + '</label>' +
      '<input id="title" type="text" maxlength="255" placeholder="' + esc(t('fieldTitleHint')) + '">' +
      '<label for="detail">' + esc(t('fieldDetail')) + '</label>' +
      '<textarea id="detail" placeholder="' + esc(t('fieldDetailHint')) + '"></textarea>' +
      '<label for="files">' + esc(t('fieldFiles')) + '</label>' +
      '<input id="files" type="file" multiple>' +
      '<ul class="picked" id="files-list"></ul>' +
      '</div>' +
      '<button class="primary" id="send" type="button">' + esc(t('sendReport')) + '</button> ' +
      '<button id="back" type="button">' + esc(t('cancel')) + '</button>';

    // Changing language re-renders the form, so carry what was typed across.
    // Losing a half-written report to a language switch would be its own bug.
    if (draft) {
      document.getElementById('title').value = draft.title || '';
      document.getElementById('detail').value = draft.detail || '';
    }
    var picker = wirePicker('files', draft && draft.files);

    wireLanguagePicker(function () {
      createScreen({
        title: document.getElementById('title').value,
        detail: document.getElementById('detail').value,
        files: picker.files,
      });
    });
    document.getElementById('back').onclick = listScreen;
    document.getElementById('send').onclick = function () {
      var title = document.getElementById('title').value.trim();
      var detail = document.getElementById('detail').value.trim();
      if (title.length < 3) return say(t('needTitle'));
      if (detail.length < 3) return say(t('needDetail'));

      var form = new FormData();
      form.append('issue', title);
      form.append('description', detail);

      // FR-12.6 - sent without asking the user.
      var context = buildContext(hostContext, {
        framed: window.parent !== window,
        language: navigator.language,
        referrer: document.referrer
      });
      form.append('clientContext', JSON.stringify(context));

      try {
        appendFiles(form, picker);
      } catch (error) { return say(error.message); }

      this.disabled = true;
      say('');
      call('/issues', { method: 'POST', body: form })
        .then(function () {
          listScreen();
          say(t('thanks'), 'good');
        })
        .catch(function (error) {
          say(error.message);
          var button = document.getElementById('send');
          if (button) button.disabled = false;
        });
    };
  }

  function detailScreen(number) {
    say('');
    loading();
    call('/issues/' + encodeURIComponent(number)).then(function (issue) {
      loadSeen();
      markSeen(issue.issueNumber, issue.activityAt);
      screenEl.innerHTML = '';

      var head = document.createElement('div');
      head.innerHTML =
        languagePicker() +
        '<button class="link" id="back" type="button">&larr; ' + esc(t('backToList')) + '</button>' +
        '<h1>' + esc(issue.issue) + '</h1>' +
        '<p><span class="pill ' + esc(issue.status) + '">' +
        esc(statusWord(issue.status)) + '</span> ' +
        '<span class="muted">' + esc(t('reportedOn', { date: when(issue.createdAt) })) + '</span></p>';
      screenEl.appendChild(head);

      var card = document.createElement('div');
      card.className = 'card';
      var what = document.createElement('p');
      what.textContent = issue.description;
      card.appendChild(what);
      fileGroup = (issue.attachments || []).slice();
      (issue.comments || []).forEach(function (c) { fileGroup = fileGroup.concat(c.attachments || []); });
      fileGroup = fileGroup.filter(function (f) { return !f.purgedAt; });
      renderAttachments(issue.attachments, card);
      screenEl.appendChild(card);

      if (issue.comments && issue.comments.length) {
        var thread = document.createElement('div');
        thread.innerHTML = '<h2>' + esc(t('messages')) + '</h2>';
        issue.comments.forEach(function (comment) {
          var box = document.createElement('div');
          box.className = 'msg' + (comment.mine ? ' mine' : '');
          var who = document.createElement('div');
          who.className = 'who';
          who.textContent = (comment.mine ? t('you') : comment.authorName) + ' · ' + when(comment.createdAt);
          var body = document.createElement('div');
          body.textContent = comment.comment;
          box.appendChild(who);
          box.appendChild(body);
          renderAttachments(comment.attachments, box);
          thread.appendChild(box);
        });
        screenEl.appendChild(thread);
      }

      var reply = document.createElement('div');
      reply.className = 'card';
      reply.innerHTML =
        '<label for="reply">' + esc(t('addMessage')) + '</label>' +
        '<textarea id="reply" placeholder="' + esc(t('addMessageHint')) + '"></textarea>' +
        '<label for="replyfiles">' + esc(t('addPhoto')) + '</label>' +
        '<input id="replyfiles" type="file" multiple>' +
        '<ul class="picked" id="replyfiles-list"></ul>';
      screenEl.appendChild(reply);
      var replyPicker = wirePicker('replyfiles');

      var actions = document.createElement('p');
      actions.innerHTML = '<button class="primary" id="send" type="button">' + esc(t('sendMessage')) + '</button>';
      // FR-12.9 - the reopen window is 14 days from being fixed.
      if (issue.canReopen) {
        actions.innerHTML += ' <button id="reopen" type="button">' + esc(t('stillHappening')) + '</button>';
      }
      screenEl.appendChild(actions);

      if (issue.status === 'resolved' && !issue.canReopen) {
        var over = document.createElement('p');
        over.className = 'muted';
        over.textContent = t('reopenExpired');
        screenEl.appendChild(over);
      }

      wireLanguagePicker(function () { detailScreen(number); });
      document.getElementById('back').onclick = listScreen;

      document.getElementById('send').onclick = function () {
        var text = document.getElementById('reply').value.trim();
        if (text.length < 3) return say(t('needMore'));
        var form = new FormData();
        form.append('comment', text);
        try {
          appendFiles(form, replyPicker);
        } catch (error) { return say(error.message); }

        this.disabled = true;
        say('');
        call('/issues/' + encodeURIComponent(number) + '/comments', { method: 'POST', body: form })
          .then(function () {
            detailScreen(number);
            say(t('messageSent'), 'good');
          })
          .catch(function (error) {
            say(error.message);
            var button = document.getElementById('send');
            if (button) button.disabled = false;
          });
      };

      var reopenButton = document.getElementById('reopen');
      if (reopenButton) {
        reopenButton.onclick = function () {
          this.disabled = true;
          call('/issues/' + encodeURIComponent(number) + '/reopen', { method: 'POST' })
            .then(function () {
              detailScreen(number);
              say(t('reopened'), 'good');
            })
            .catch(function (error) {
              say(error.message);
              var button = document.getElementById('reopen');
              if (button) button.disabled = false;
            });
        };
      }
    }).catch(function (error) { say(error.message); });
  }

  /* --- identity (FR-12.4) ----------------------------------------------- */

  var started = false;

  /**
   * FR-12.12 - the language the host app passes with the identity token wins
   * over everything the server could work out at render time, so it is applied
   * before the first screen is drawn. The host may send it as a second
   * argument, or as a "language" claim inside the token.
   */
  function languageFromToken(token, explicit) {
    if (explicit) return explicit;
    try {
      var payload = JSON.parse(
        decodeURIComponent(
          atob(String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))
            .split('')
            .map(function (c) {
              return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
            })
            .join(''),
        ),
      );
      return payload.language || payload.lang || null;
    } catch (e) {
      // The token is the server's to validate, not ours. An unreadable one is
      // simply no language hint.
      return null;
    }
  }

  /**
   * FR-12.6 - the host may also pass what it knows about itself: appVersion,
   * platform, osVersion, deviceModel, screen and language.
   */
  function start(token, language, context) {
    if (started || typeof token !== 'string' || !token) return;
    started = true;
    identityToken = token;
    hostContext = context && typeof context === 'object' ? context : null;
    // The language the app names is also its context, unless it says otherwise.
    if (language && !(hostContext && hostContext.language)) {
      hostContext = Object.assign({}, hostContext, { language: language });
    }
    setLang(languageFromToken(token, language));
    window.clearTimeout(giveUp);
    listScreen();
  }

  /**
   * Only the parent frame may hand us a token. The server already limits who
   * can frame this page via frame-ancestors, so the origin is checked there;
   * what matters here is that a nested or sibling frame cannot inject one.
   */
  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type !== 'issue-tracker:identity') return;
    start(data.token, data.language, data.context);
  });

  /** Mobile apps push the token in through the WebView bridge instead. */
  window.issueTrackerSetIdentity = start;

  var giveUp = window.setTimeout(function () {
    if (started) return;
    screenEl.innerHTML =
      '<div class="card"><p>' + esc(t('cannotStart')) + '</p></div>';
  }, 10000);

  screenEl.innerHTML = '<div class="spinner" aria-label="' + esc(t('connecting')) + '"></div>';

  if (window.parent !== window) {
    // The host is listening for this and replies with the identity token.
    window.parent.postMessage({ type: 'issue-tracker:ready' }, '*');
  }
})();
</script>
</body>
</html>`;
}

/**
 * FR-12.12 - the page for an app key that is unknown, disabled or inactive.
 *
 * It is rendered before any language is known from the app, so the caller picks
 * one from the request through `selectLanguage` (which keeps the review gate) and
 * passes the strings; a key with no translation falls back to English. It names
 * nothing about why the form is unavailable, so a key cannot be probed through it.
 */
export function renderUnavailablePage(options: {
  language: string;
  strings: Record<string, Record<string, string>>;
  meta: Record<string, { rtl: boolean }>;
}): string {
  const table = options.strings[options.language] ?? {};
  const english = options.strings.en ?? {};
  const say = (key: string, fallback: string) => table[key] ?? english[key] ?? fallback;
  const rtl = options.meta[options.language]?.rtl === true;
  return (
    `<!doctype html><html lang="${escapeHtml(options.language)}" dir="${rtl ? 'rtl' : 'ltr'}">` +
    '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>' +
    '<body style="font-family:system-ui,sans-serif;padding:16px;line-height:1.5">' +
    `<p>${escapeHtml(say('unavailable', 'This reporting form is not available.'))}</p>` +
    `<p>${escapeHtml(say('unavailableHint', 'Please try again in a little while.'))}</p>` +
    '</body></html>'
  );
}
