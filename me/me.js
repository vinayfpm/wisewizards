/* Private page. This file is only the front door: it signs the visitor in with their
   portal account, then asks the database for the page. The database hands it over to
   one account only, so nothing private is stored in this repository. */
(function () {
  'use strict';
  var cfg = window.PORTAL_CONFIG, sb = window.supabase.createClient(cfg.url, cfg.key);
  var main = document.getElementById('me'), who = document.getElementById('me-who'), current;

  function el(tag, props) {
    var e = document.createElement(tag), i;
    Object.keys(props || {}).forEach(function (k) { if (k === 'text') e.textContent = props[k]; else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), props[k]); else e.setAttribute(k, props[k]); });
    for (i = 2; i < arguments.length; i++) if (arguments[i]) e.append(arguments[i]);
    return e;
  }
  function signOutBtn() { return el('button', { type: 'button', class: 'me-btn me-quiet', text: 'Sign out', onclick: function () { sb.auth.signOut(); } }); }

  // ---------- day and night ----------
  var root = document.documentElement, themeBtn = document.getElementById('me-theme');
  function paint() { var day = root.dataset.theme === 'day'; themeBtn.textContent = day ? 'Night theme' : 'Day theme'; document.querySelector('meta[name=theme-color]').content = day ? '#FAFAFB' : '#17171B'; }
  themeBtn.addEventListener('click', function () { root.dataset.theme = root.dataset.theme === 'day' ? 'night' : 'day'; try { localStorage.setItem('sky_theme', root.dataset.theme); } catch (e) { /* not remembered */ } paint(); });
  paint();

  function login() {
    who.replaceChildren();
    var email = el('input', { type: 'email', autocomplete: 'username', required: '' });
    var pass = el('input', { type: 'password', autocomplete: 'current-password', required: '' });
    var btn = el('button', { type: 'submit', class: 'me-btn', text: 'Sign in' }), err = el('p', { class: 'me-err', role: 'alert' });
    main.replaceChildren(el('form', { class: 'me-form', onsubmit: async function (ev) {
      ev.preventDefault(); btn.disabled = true; err.textContent = '';
      try { var r = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value }); if (r.error) err.textContent = r.error.message; }
      catch (e) { err.textContent = 'The sign-in service did not answer. Try again in a minute.'; }
      btn.disabled = false;
    } }, el('h1', { text: 'Sign in' }), el('p', { text: 'This page is private. Use your portal account.' }),
    el('label', {}, 'Email', email), el('label', {}, 'Password', pass), btn, err, el('p', {}, el('a', { href: '/portal/#/login', text: 'Forgot your password?' }))));
  }
  function note(text) { main.replaceChildren(el('p', { class: 'me-note', text: text })); }
  function script(src) { return new Promise(function (ok, no) { document.head.append(el('script', { src: src, onload: ok, onerror: no })); }); }

  async function file(name) { var r = await fetch(name); if (!r.ok) throw new Error(name); return r.text(); }

  async function open(session) {
    note('Loading…'); who.replaceChildren(el('span', { text: session.user.email }), signOutBtn());
    try {
      var r = await Promise.all([sb.from('sky_files').select('name,body'), sb.from('sky_rows').select('kind,id,data'), sb.from('sky_snapshots').select('name,data,refreshed_at')]);
      if (r[0].error || r[1].error || r[2].error) throw r[0].error || r[1].error || r[2].error;
      var key = r[0].data.filter(function (x) { return x.name === 'private.json'; })[0];
      if (!key) return note('This account does not have access to this page.');
      // The files beside this one carry @@n@@ in place of private words; the words come from the database.
      var words = JSON.parse(key.body);
      var fill = function (t) { return t.replace(/@@\d+@@/g, function (m) { return m in words ? words[m] : ''; }); };
      var f = await Promise.all(['app.css', 'app.html', 'app.js', 'quotes.json'].map(file).concat(window.d3 ? [] : script('vendor/d3.min.js')));
      document.head.append(el('style', { text: fill(f[0]) }));
      main.innerHTML = fill(f[1]);
      window.SKY = { sb: sb, rows: r[1].data, snaps: r[2].data, quotes: JSON.parse(f[3]) };
      document.body.append(el('script', { text: fill(f[2]) }));
    } catch (e) { note('The page did not load. Check your connection and reload.'); }
  }
  sb.auth.onAuthStateChange(function (event, s) {
    var id = s ? s.user.id : null;
    if (id === current) return;
    if (current) { location.reload(); return; } // a clean page for the next person
    current = id;
    setTimeout(function () { if (s) open(s); else login(); }, 0);
  });
})();
