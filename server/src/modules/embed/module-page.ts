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
export function renderModulePage(options: { publicKey: string; apiBase: string }): string {
  const { publicKey, apiBase } = options;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<title>Report a problem</title>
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
  .note { padding: 10px 12px; border-radius: 10px; margin-bottom: 12px; font-size: 0.9375rem; }
  .note.bad { background: var(--bad-bg); color: var(--bad); }
  .note.good { background: var(--good-bg); color: var(--good); }
  .msg { padding: 10px 12px; border-radius: 10px; margin-bottom: 8px; background: var(--bg); border: 1px solid var(--border); }
  .msg.mine { background: var(--surface); }
  .msg .who { font-size: 0.8125rem; color: var(--ink-faint); margin-bottom: 4px; }
  .files { margin-top: 8px; }
  .files li { font-size: 0.875rem; color: var(--ink-soft); padding: 2px 0; }
  .thumb { max-width: 100%; border-radius: 8px; margin-top: 6px; display: block; }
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

  var API = ${JSON.stringify(apiBase)};
  var APP_KEY = ${JSON.stringify(publicKey)};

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

  var STATUS_WORDS = {
    open: 'Open',
    in_progress: 'Being looked at',
    resolved: 'Fixed',
    closed: 'Closed'
  };

  function when(iso) {
    try { return new Date(iso).toLocaleDateString(); } catch (e) { return ''; }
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
    }).then(function (response) {
      return response.text().then(function (text) {
        var parsed = null;
        try { parsed = text ? JSON.parse(text) : null; } catch (e) { parsed = null; }
        if (!response.ok) {
          var message = parsed && parsed.error && parsed.error.message;
          if (response.status === 429) {
            message = 'You have sent a lot of reports recently. Please try again later.';
          }
          throw new Error(message || 'Something went wrong. Please try again.');
        }
        return parsed;
      });
    });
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
      return file.name + ' is not a kind of file we can accept. Photos, videos, PDFs and text files work.';
    }
    if (file.size > limit * 1024 * 1024) {
      return file.name + ' is too large. The limit is ' + limit + ' MB.';
    }
    return null;
  }

  function appendFiles(form, input) {
    var files = input && input.files ? input.files : [];
    if (files.length > 10) throw new Error('Please attach no more than 10 files.');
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

  function renderAttachments(list, into) {
    if (!list || !list.length) return;
    var ul = document.createElement('ul');
    ul.className = 'files';
    list.forEach(function (file) {
      var li = document.createElement('li');
      li.textContent = file.purgedAt ? file.originalName + ' (no longer kept)' : file.originalName;
      ul.appendChild(li);
      if (!file.purgedAt && /^image\\//.test(file.mimeType)) showImage(file.id, li);
    });
    into.appendChild(ul);
  }

  /* --- screens ---------------------------------------------------------- */

  function loading() {
    screenEl.innerHTML = '<div class="spinner" aria-label="Loading"></div>';
  }

  function listScreen() {
    say('');
    loading();
    call('/issues?page=1&perPage=20').then(function (result) {
      var html = '<h1>Your reports</h1>';
      html += '<p class="muted">Problems you have told us about from this app.</p>';
      html += '<button class="primary" id="new" type="button">Report a problem</button>';

      if (!result.data.length) {
        html += '<div class="card" style="margin-top:12px"><p class="muted">' +
          'You have not reported anything yet.</p></div>';
      } else {
        html += '<ul style="margin-top:12px">';
        result.data.forEach(function (issue) {
          html += '<li><button class="row" type="button" data-number="' + esc(issue.issueNumber) + '">' +
            '<strong>' + esc(issue.issue) + '</strong>' +
            '<span class="pill ' + esc(issue.status) + '">' + esc(STATUS_WORDS[issue.status] || issue.status) + '</span> ' +
            '<span class="muted">' + esc(when(issue.createdAt)) + '</span>' +
            '</button></li>';
        });
        html += '</ul>';
      }
      screenEl.innerHTML = html;

      document.getElementById('new').onclick = createScreen;
      Array.prototype.forEach.call(screenEl.querySelectorAll('[data-number]'), function (button) {
        button.onclick = function () { detailScreen(button.getAttribute('data-number')); };
      });
    }).catch(function (error) { say(error.message); });
  }

  function createScreen() {
    say('');
    screenEl.innerHTML =
      '<h1>Report a problem</h1>' +
      '<p class="muted">Tell us what happened and we will look into it.</p>' +
      '<div class="card">' +
      '<label for="title">What went wrong?</label>' +
      '<input id="title" type="text" maxlength="255" placeholder="A short summary">' +
      '<label for="detail">What were you doing when it happened?</label>' +
      '<textarea id="detail" placeholder="As much as you can remember helps."></textarea>' +
      '<label for="files">Add a photo or screenshot (optional)</label>' +
      '<input id="files" type="file" multiple>' +
      '</div>' +
      '<button class="primary" id="send" type="button">Send report</button> ' +
      '<button id="back" type="button">Cancel</button>';

    document.getElementById('back').onclick = listScreen;
    document.getElementById('send').onclick = function () {
      var title = document.getElementById('title').value.trim();
      var detail = document.getElementById('detail').value.trim();
      if (title.length < 3) return say('Please give your report a short title.');
      if (detail.length < 3) return say('Please tell us what happened.');

      var form = new FormData();
      form.append('issue', title);
      form.append('description', detail);

      // FR-12.6 - what this page can know without asking the user.
      var context = { platform: 'web' };
      if (navigator.language) context.language = navigator.language;
      if (document.referrer) context.screen = document.referrer;
      form.append('clientContext', JSON.stringify(context));

      try {
        appendFiles(form, document.getElementById('files'));
      } catch (error) { return say(error.message); }

      this.disabled = true;
      say('');
      call('/issues', { method: 'POST', body: form })
        .then(function () {
          listScreen();
          say('Thank you. We have your report and will be in touch here.', 'good');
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
      screenEl.innerHTML = '';

      var head = document.createElement('div');
      head.innerHTML =
        '<button class="link" id="back" type="button">&larr; All your reports</button>' +
        '<h1>' + esc(issue.issue) + '</h1>' +
        '<p><span class="pill ' + esc(issue.status) + '">' +
        esc(STATUS_WORDS[issue.status] || issue.status) + '</span> ' +
        '<span class="muted">Reported ' + esc(when(issue.createdAt)) + '</span></p>';
      screenEl.appendChild(head);

      var card = document.createElement('div');
      card.className = 'card';
      var what = document.createElement('p');
      what.textContent = issue.description;
      card.appendChild(what);
      renderAttachments(issue.attachments, card);
      screenEl.appendChild(card);

      if (issue.comments && issue.comments.length) {
        var thread = document.createElement('div');
        thread.innerHTML = '<h2>Messages</h2>';
        issue.comments.forEach(function (comment) {
          var box = document.createElement('div');
          box.className = 'msg' + (comment.mine ? ' mine' : '');
          var who = document.createElement('div');
          who.className = 'who';
          who.textContent = (comment.mine ? 'You' : comment.authorName) + ' · ' + when(comment.createdAt);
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
        '<label for="reply">Add a message</label>' +
        '<textarea id="reply" placeholder="Anything else that might help"></textarea>' +
        '<label for="replyfiles">Add a photo (optional)</label>' +
        '<input id="replyfiles" type="file" multiple>';
      screenEl.appendChild(reply);

      var actions = document.createElement('p');
      actions.innerHTML = '<button class="primary" id="send" type="button">Send message</button>';
      // FR-12.9 - the reopen window is 14 days from being fixed.
      if (issue.canReopen) {
        actions.innerHTML += ' <button id="reopen" type="button">It is still happening</button>';
      }
      screenEl.appendChild(actions);

      if (issue.status === 'resolved' && !issue.canReopen) {
        var over = document.createElement('p');
        over.className = 'muted';
        over.textContent =
          'This was marked fixed more than 14 days ago. If it is still happening, please send a new report.';
        screenEl.appendChild(over);
      }

      document.getElementById('back').onclick = listScreen;

      document.getElementById('send').onclick = function () {
        var text = document.getElementById('reply').value.trim();
        if (text.length < 3) return say('Please write a little more.');
        var form = new FormData();
        form.append('comment', text);
        try {
          appendFiles(form, document.getElementById('replyfiles'));
        } catch (error) { return say(error.message); }

        this.disabled = true;
        say('');
        call('/issues/' + encodeURIComponent(number) + '/comments', { method: 'POST', body: form })
          .then(function () {
            detailScreen(number);
            say('Message sent.', 'good');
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
              say('We have opened it again and will take another look.', 'good');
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

  function start(token) {
    if (started || typeof token !== 'string' || !token) return;
    started = true;
    identityToken = token;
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
    start(data.token);
  });

  /** Mobile apps push the token in through the WebView bridge instead. */
  window.issueTrackerSetIdentity = start;

  var giveUp = window.setTimeout(function () {
    if (started) return;
    screenEl.innerHTML =
      '<div class="card"><p>This reporting form could not start. ' +
      'Please close it and open it again from the app.</p></div>';
  }, 10000);

  screenEl.innerHTML = '<div class="spinner" aria-label="Connecting"></div>';

  if (window.parent !== window) {
    // The host is listening for this and replies with the identity token.
    window.parent.postMessage({ type: 'issue-tracker:ready' }, '*');
  }
})();
</script>
</body>
</html>`;
}
