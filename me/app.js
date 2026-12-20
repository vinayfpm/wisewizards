/* Sky runtime: feeds the dashboard from the private tables. */
(function () {
  const { sb, rows, snaps, quotes } = window.SKY;
  const calcs = {}, draws = new Map(), cache = {};
  const S = { done: [], conferences: [], journals: [], engagements: [], asks: [], calendar: [], inbox: [] };
  const at = {};
  function loadRows(list) { for (const k of ['done', 'conferences', 'journals', 'engagements', 'asks']) S[k] = []; list.forEach((r) => { if (S[r.kind]) S[r.kind].push({ ...r.data, id: r.id }); }); }
  function loadSnaps(list) { list.forEach((s) => { at[s.name] = s.refreshed_at; if (s.name === 'brief') S.brief = s.data; else if (s.name === 'calendar') S.calendar = s.data.map(([id, title, start, end, series]) => ({ id, title, start, end, allDay: start.length === 10, series: series || '', busy: true })); else if (s.name === 'inbox') S.inbox = s.data.map(([subject, sender, recipients, me, messages], i) => ({ thread: String(i), subject, sender, recipients, toMe: me === 'to', ccMe: me === 'cc', messages })); }); }
  loadRows(rows); loadSnaps(snaps);
  const clear = () => Object.keys(cache).forEach((k) => delete cache[k]);
  function data(id) {
    if (id in cache) return cache[id];
    let out;
    try { const v = calcs[id] ? calcs[id].fn(...calcs[id].inputs.map((k) => data(k).data)) : S[id]; out = v ? { status: 'ok', data: v } : { status: 'missing', data: null }; }
    catch (e) { console.error('calc ' + id, e); out = { status: 'error', data: null }; }
    return (cache[id] = out);
  }
  const each = (n, fn) => document.querySelectorAll(`[data-draw="${n}"]`).forEach((el) => { if (el.closest('[hidden]')) return; try { fn(el); } catch (e) { console.error('draw ' + n, e); el.textContent = 'This part could not be drawn.'; } });
  let queued = false;
  function all() { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; draws.forEach((fn, n) => each(n, fn)); }); }
  window.dash = {
    params: () => ({}), setParams() {}, loader() {}, onData(fn) { fn(); },
    setLink(id) { try { history.replaceState(null, '', '#' + id); } catch { /* fine */ } all(); },
    calc(id, c) { calcs[id] = c; },
    draw(n, fn) { if (fn) draws.set(n, fn); else if (draws.has(n)) each(n, draws.get(n)); },
    data, at: (n) => at[n],
    async refresh() { const [a, b] = await Promise.all([sb.from('sky_rows').select('kind,id,data'), sb.from('sky_snapshots').select('name,data,refreshed_at')]); if (a.error || b.error) throw a.error || b.error; loadRows(a.data); loadSnaps(b.data); clear(); all(); },
    all,
  };
  const parse = (p) => { const s = p.split('/'); const i = s.indexOf('tracker'); return { kind: s[i + 1], id: s.slice(i + 2).join('/') }; };
  const put = async (kind, id, row) => { const r = await sb.from('sky_rows').upsert({ kind, id, data: row }, { onConflict: 'kind,id' }); if (r.error) throw r.error; const l = S[kind], i = l.findIndex((x) => x.id === id), v = { ...row, id }; if (i < 0) l.push(v); else l[i] = v; clear(); all(); };
  const db = {
    doc: (p) => { const { kind, id } = parse(p); return { set: (row) => put(kind, id, row), delete: async () => { const r = await sb.from('sky_rows').delete().eq('kind', kind).eq('id', id); if (r.error) throw r.error; S[kind] = S[kind].filter((x) => x.id !== id); clear(); all(); } }; },
    collection: (p) => ({ add: (row) => put(parse(p).kind, crypto.randomUUID(), row) }),
  };
  window.claude = { use: async (n) => (n === 'db' ? db : { id: async () => 'me' }) };
  window.SKY.quotes = quotes;
  let w = innerWidth; addEventListener('resize', () => { if (innerWidth !== w) { w = innerWidth; clearTimeout(window.SKY.rt); window.SKY.rt = setTimeout(all, 150); } });
})();
(function () {
  // ---------- shared helpers (no DOM writes outside drawings) ----------
  const TZ = 'Asia/Kolkata';
  const keyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  const key = (d) => keyFmt.format(d);
  const ms = (k) => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10));
  const diff = (a, b) => Math.round((ms(b) - ms(a)) / 864e5);
  const addDays = (k, n) => new Date(ms(k) + n * 864e5).toISOString().slice(0, 10);
  const uf = (f) => { const g = d3.utcFormat(f); return (k) => g(new Date(ms(k))); };
  const dayLabel = uf('%a %-d %b'), shortLabel = uf('%-d %b'), wkday = uf('%a'), longDay = uf('%A, %-d %B %Y'), dnum = uf('%-d'), mon = uf('%b');
  const today = () => key(new Date());
  const mondayOf = (k) => addDays(k, -((new Date(ms(k)).getUTCDay() + 6) % 7));
  const CATS = ['@@22@@', '@@13@@', 'Research', 'Personal', 'Interests'];
  const col = (c) => `var(--c-${String(c).toLowerCase()})`;
  const deep = (c) => `var(--d-${String(c).toLowerCase()})`;
  const C = (i) => col(CATS[i % 5]);
  const hf = (h) => (Math.round(h * 10) / 10).toString();
  const clean = (t) => String(t || '').replace(/^(DEADLINE|TARGET|AGENDA|TODAY|LEAVE|@@22@@|@@13@@|Research|Personal|Interests?)\s*:\s*/i, '');
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined && text !== null) e.textContent = text; return e; };
  const left = (n) => (n < 0 ? `${-n} day${n === -1 ? '' : 's'} late` : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`);
  const urg = (n) => (n <= 3 ? 'vk-urg-bad' : n <= 10 ? 'vk-urg-warn' : 'vk-urg-ok');

  function tooltip(el) {
    const t = mk('div', 'vk-tip'); t.hidden = true; el.appendChild(t);
    return {
      show(ev, title, meta) {
        t.replaceChildren(mk('div', 'vk-tip-t', title), ...(meta || []).filter(Boolean).map((m) => mk('div', 'vk-tip-m', m)));
        t.hidden = false;
        const r = el.getBoundingClientRect();
        let x = ev.clientX - r.left + 14, y = ev.clientY - r.top + 14;
        if (x + t.offsetWidth > el.clientWidth) x = Math.max(0, ev.clientX - r.left - t.offsetWidth - 14);
        if (y + t.offsetHeight > el.clientHeight + 40) y = Math.max(0, ev.clientY - r.top - t.offsetHeight - 14);
        t.style.left = x + 'px'; t.style.top = y + 'px';
      },
      hide() { t.hidden = true; },
    };
  }
  const tipOn = (node, tip, title, meta) => {
    node.addEventListener('pointermove', (ev) => tip.show(ev, title, meta));
    node.addEventListener('pointerleave', () => tip.hide());
  };
  const msg = (el, text) => el.replaceChildren(mk('p', 'vk-empty', text));
  function gate(el, ids) {
    const st = ids.map((id) => dash.data(id));
    const loading = st.some((s) => s.status === 'loading');
    el.classList.toggle('dash-skeleton', loading);
    if (loading) { el.replaceChildren(); return false; }
    if (st.some((s) => s.status === 'error' || s.status === 'missing')) { msg(el, 'This part didn’t load. Open Sources to see why, or refresh.'); return false; }
    if (st.some((s) => s.status !== 'ok')) { msg(el, '—'); return false; }
    return true;
  }
  const textDraw = (name, src, fn) => dash.draw(name, (el) => {
    const k = dash.data(src);
    el.classList.toggle('dash-skeleton', k.status === 'loading');
    if (k.status !== 'ok' || !k.data || !k.data[0]) { el.textContent = '—'; return; }
    const v = fn(k.data[0]);
    el.textContent = v === null || v === undefined || v === '' ? '—' : String(v);
  });

  // ---------- tabs ----------
  const tabs = () => [...document.querySelectorAll('.vk-tab')];
  function openTab(id, focus) {
    if (!tabs().some((t) => t.dataset.tab === id)) return;
    tabs().forEach((t) => { const on = t.dataset.tab === id; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; if (on && focus) t.focus(); });
    document.querySelectorAll('.vk-page').forEach((p) => { p.hidden = p.id !== id; });
    dash.setLink(id);
  }
  tabs().forEach((t) => {
    t.addEventListener('click', () => openTab(t.dataset.tab));
    t.addEventListener('keydown', (ev) => {
      if (!['ArrowRight', 'ArrowLeft'].includes(ev.key)) return;
      const all = tabs(), i = all.indexOf(t) + (ev.key === 'ArrowRight' ? 1 : -1);
      openTab(all[(i + all.length) % all.length].dataset.tab, true);
    });
  });
  const wanted = decodeURIComponent(String(location.hash || '').slice(1));
  if (tabs().some((t) => t.dataset.tab === wanted)) openTab(wanted);
  let before = null;
  window.addEventListener('beforeprint', () => { if (before) return; before = [...document.querySelectorAll('.vk-page')].map((p) => [p, p.hidden]); before.forEach(([p]) => { p.hidden = false; }); });
  window.addEventListener('afterprint', () => { if (!before) return; before.forEach(([p, h]) => { p.hidden = h; }); before = null; });

  // ---------- filters: calendar window = 30 days back to 90 days ahead ----------
  const p = dash.params();
  const wantStart = addDays(today(), -30), wantEnd = addDays(today(), 90);
  if (p.start !== wantStart || p.end !== wantEnd) dash.setParams({ start: wantStart, end: wantEnd });

  // ---------- calcs ----------
  dash.calc('events', {
    title: 'Calendar items by category',
    description: 'Each calendar item with its category (from its title), whether it is a deadline, its day in India time and its booked hours.',
    inputs: ['calendar'],
    fn: (calendar) => {
      const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
      const tfmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
      const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      const mins = (d) => { const [h, m] = hm.format(d).split(':'); return +h * 60 + +m; };
      const prevDay = (k) => new Date(Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)) - 864e5).toISOString().slice(0, 10);
      const catOf = (t) => {
        const pre = /^(@@22@@|@@13@@|Research|Personal|Interests?)\s*:/i.exec(t);
        if (pre) return { @@23@@: '@@22@@', @@14@@: '@@13@@', research: 'Research', personal: 'Personal' }[pre[1].toLowerCase()] || 'Interests';
        if (@@12@@.test(t)) return 'Personal';
        if (@@4@@.test(t)) return '@@13@@';
        if (@@10@@.test(t)) return '@@22@@';
        if (@@1@@.test(t)) return 'Research';
        if (@@3@@.test(t)) return 'Personal';
        if (@@0@@.test(t)) return '@@22@@';
        return 'Interests';
      };
      return calendar.map((e) => {
        const t = e.title || '';
        const allDay = e.allDay === true || e.allDay === 'true';
        const a = new Date(e.start), b = new Date(e.end);
        const day = allDay ? e.start.slice(0, 10) : fmt.format(a);
        const lastDay = allDay ? prevDay(e.end.slice(0, 10)) : day;
        const hours = allDay ? 0 : Math.round(((b - a) / 36e5) * 100) / 100;
        const from = allDay ? 0 : mins(a);
        return {
          id: e.id, title: t, name: t.replace(/^(DEADLINE|TARGET|AGENDA|TODAY|LEAVE|@@22@@|@@13@@|Research|Personal|Interests?)\s*:\s*/i, ''),
          cat: catOf(t), deadline: /DEADLINE|TARGET/i.test(t), leave: @@12@@.test(t), day, lastDay, allDay, hours,
          from, to: allDay ? 0 : Math.min(1440, from + hours * 60),
          time: allDay ? '' : tfmt.format(a), timeEnd: allDay ? '' : tfmt.format(b), series: e.series,
        };
      });
    },
  });

  dash.calc('board', {
    title: 'All engagements',
    description: 'Each engagement you track with its next date: the nearest matching calendar item or milestone from today on.',
    inputs: ['engagements', 'events'],
    fn: (engagements, events) => {
      const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      return engagements.map((g) => {
        const words = String(g.match || '').toLowerCase().split('|').map((s) => s.trim()).filter(Boolean);
        const hits = events.filter((e) => words.some((w) => e.title.toLowerCase().includes(w)));
        const steps = String(g.steps || '').split(';').map((s) => s.split('|')).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test((s[0] || '').trim())).map((s) => ({ day: s[0].trim(), name: (s[1] || '').trim() }));
        const next = [...hits.filter((e) => e.lastDay >= now).map((e) => ({ day: e.day < now ? now : e.day, name: e.name })), ...steps.filter((s) => s.day >= now)].sort((a, b) => a.day.localeCompare(b.day))[0];
        return { id: g.id, title: g.title, cat: g.cat, status: g.status, next: g.next || '', withWhom: g.withWhom || '', day: next ? next.day : '', dayName: next ? next.name : '', dates: hits.length + steps.length };
      });
    },
  });

  dash.calc('milestones', {
    title: 'Milestones not on the calendar',
    description: 'Dated steps saved with an engagement, one row each.',
    inputs: ['engagements'],
    fn: (engagements) => engagements.filter((g) => g.status !== 'Done').flatMap((g) => String(g.steps || '').split(';').map((s) => s.split('|'))
      .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test((s[0] || '').trim()))
      .map((s) => ({ engagement: g.title, cat: g.cat, day: s[0].trim(), name: (s[1] || '').trim() }))),
  });

  dash.calc('kpis', {
    title: 'Headline numbers',
    description: 'Next deadline, deadlines in the next 14 days, hours booked in the next 7 days, and open engagements.',
    inputs: ['events', 'done', 'board'],
    fn: (events, done, board) => {
      const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const d = (a, b) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 864e5);
      const ticked = new Set(done.map((r) => r.id));
      const open = events.filter((e) => e.deadline && e.day >= now && !ticked.has(e.id)).sort((a, b) => a.day.localeCompare(b.day));
      const week = events.filter((e) => !e.leave && e.day >= now && d(now, e.day) < 7);
      return [{
        nextDeadline: open[0] ? open[0].name : '', nextDeadlineDay: open[0] ? open[0].day : '', nextDeadlineIn: open[0] ? d(now, open[0].day) : null,
        deadlines14: open.filter((e) => d(now, e.day) <= 14).length,
        hours7: Math.round(week.reduce((s, e) => s + e.hours, 0) * 10) / 10,
        items7: week.length, left7: week.filter((e) => !ticked.has(e.id)).length,
        engagements: board.filter((b) => b.status !== 'Done').length,
      }];
    },
  });

  dash.calc('byCategory', {
    title: 'Engagements and hours by category',
    description: 'Per category: open engagements, calendar items and booked hours in the next 30 days, and the next dated item.',
    inputs: ['board', 'events', 'milestones'],
    fn: (board, events, milestones) => {
      const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const end = new Date(Date.UTC(+now.slice(0, 4), +now.slice(5, 7) - 1, +now.slice(8, 10)) + 30 * 864e5).toISOString().slice(0, 10);
      return ['@@22@@', '@@13@@', 'Research', 'Personal', 'Interests'].map((cat) => {
        const ev = events.filter((e) => e.cat === cat && !e.leave && e.day >= now);
        const next = [...ev.map((e) => ({ day: e.day, name: e.name })), ...milestones.filter((m) => m.cat === cat && m.day >= now)].sort((a, b) => a.day.localeCompare(b.day))[0];
        const soon = ev.filter((e) => e.day < end);
        return { category: cat, engagements: board.filter((b) => b.cat === cat && b.status !== 'Done').length, items30: soon.length, hours30: Math.round(soon.reduce((s, e) => s + e.hours, 0) * 10) / 10, nextName: next ? next.name : '', nextDay: next ? next.day : '' };
      });
    },
  });

  dash.calc('weekly', {
    title: 'Booked hours per week by category',
    description: 'Hours of timed calendar items per week (Monday start), this week and the next nine.',
    inputs: ['events'],
    fn: (events) => {
      const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const toMs = (k) => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10));
      const monday = toMs(now) - ((new Date(toMs(now)).getUTCDay() + 6) % 7) * 864e5;
      const weeks = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => ({ week: new Date(monday + i * 7 * 864e5).toISOString().slice(0, 10), @@22@@: 0, @@13@@: 0, Research: 0, Personal: 0, Interests: 0, total: 0 }));
      events.forEach((e) => {
        const i = Math.floor((toMs(e.day) - monday) / (7 * 864e5));
        if (e.allDay || i < 0 || i > 9) return;
        weeks[i][e.cat] += e.hours; weeks[i].total += e.hours;
      });
      return weeks;
    },
  });

  dash.calc('hoursBy', {
    title: 'Booked hours by engagement, next 60 days',
    description: 'Timed calendar items in the next 60 days, added up by the engagement they match, or by title where none matches.',
    inputs: ['events', 'engagements'],
    fn: (events, engagements) => {
      const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const end = new Date(Date.UTC(+now.slice(0, 4), +now.slice(5, 7) - 1, +now.slice(8, 10)) + 60 * 864e5).toISOString().slice(0, 10);
      const out = {};
      events.filter((e) => !e.allDay && e.day >= now && e.day < end && e.hours > 0).forEach((e) => {
        const g = engagements.find((x) => x.cat === e.cat && String(x.match || '').toLowerCase().split('|').filter(Boolean).some((w) => e.title.toLowerCase().includes(w.trim())));
        const name = g ? g.title : e.name;
        const k = `${e.cat}|${name}`;
        out[k] = out[k] || { name, cat: e.cat, hours: 0, sessions: 0 };
        out[k].hours = Math.round((out[k].hours + e.hours) * 10) / 10; out[k].sessions += 1;
      });
      return Object.values(out).sort((a, b) => b.hours - a.hours);
    },
  });

  dash.calc('@@24@@', {
    title: '@@20@@ teaching progress',
    description: 'Per @@20@@ module: sessions on the calendar, sessions before today and hours.',
    inputs: ['events'],
    fn: (events) => {
      const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const mods = [
        { module: '@@7@@', test: /@@11@@/i },
        { module: '@@6@@', test: /@@9@@/i },
      ];
      return mods.map((m) => {
        const s = events.filter((e) => /^@@20@@/i.test(e.title) && m.test.test(e.title)).sort((a, b) => (a.day < b.day ? -1 : 1));
        const doneS = s.filter((e) => e.day < now);
        const hours = s.reduce((t, e) => t + e.hours, 0);
        const nextS = s.find((e) => e.day >= now);
        return {
          module: m.module,
          sessions: s.length,
          delivered: doneS.length,
          remaining: s.length - doneS.length,
          hours: Math.round(hours * 10) / 10,
          nextSession: nextS ? nextS.day : '',
          lastSession: s.length ? s[s.length - 1].day : '',
        };
      });
    },
  });

  dash.calc('mailmix', {
    title: 'Inbox threads by sender group',
    description: 'Last 7 days of inbox threads grouped by who sent them.',
    inputs: ['inbox'],
    fn: (inbox) => {
      const groups = ['Placement & mass forwards', '@@21@@ / @@22@@ colleagues', 'Journals & research', 'External partners', 'Newsletters & alerts'];
      const groupOf = (r) => {
        const s = r.sender;
        if (/substack|business-standard|researchgate|noreply|no-reply|newsletter|notification|bitly|smartpls|ecell|info@/.test(s)) return 'Newsletters & alerts';
        if (/editorialmanager|mdpi|elsevier|wiley|springer|tandf|emerald|sage|journal|scholarone/.test(s)) return 'Journals & research';
        if (@@5@@.test(s)) return Number(r.recipients) >= 10 ? 'Placement & mass forwards' : '@@21@@ / @@22@@ colleagues';
        return 'External partners';
      };
      const counts = Object.fromEntries(groups.map((g) => [g, 0]));
      inbox.forEach((r) => { counts[groupOf(r)] += 1; });
      return groups.map((g) => ({ group: g, threads: counts[g] }));
    },
  });

  dash.calc('needsyou', {
    title: 'Inbox threads from people',
    description: 'Last 7 days: threads from colleagues, journals and outside partners that went to fewer than 10 people.',
    inputs: ['inbox'],
    fn: (inbox) => inbox
      .filter((r) => Number(r.recipients) < 10)
      .filter((r) => !/substack|business-standard|researchgate|noreply|no-reply|newsletter|notification|bitly|smartpls|ecell|info@/.test(r.sender))
      .slice(0, 8)
      .map((r) => ({ thread: r.thread, subject: r.subject, sender: r.sender, addressed: r.toMe ? 'To you' : r.ccMe ? 'Cc' : 'Bcc / list' })),
  });

  dash.calc('journalKpi', {
    title: 'Journal items due',
    description: 'Papers and reviews with a due date in the next 14 days (or already past), and how many are not yet published.',
    inputs: ['journals'],
    fn: (journals) => {
      const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const limit = new Date(Date.UTC(+now.slice(0, 4), +now.slice(5, 7) - 1, +now.slice(8, 10)) + 14 * 864e5).toISOString().slice(0, 10);
      const due = journals.filter((r) => r.due && r.due <= limit && ['Revision due', 'Review to write'].includes(r.stage)).sort((a, b) => a.due.localeCompare(b.due));
      return [{
        dueSoon: due.length,
        active: journals.filter((r) => !['Published', 'Accepted', 'Review submitted'].includes(r.stage)).length,
        nextTitle: due[0] ? `${due[0].ref || due[0].title}, ${due[0].due}` : 'nothing dated',
      }];
    },
  });
  dash.calc('journalStages', {
    title: 'Papers and reviews by stage',
    description: 'How many rows of the journal list are at each stage.',
    inputs: ['journals'],
    fn: (journals) => ['Revision due', 'Review to write', 'New data needed', 'In preparation', 'Under review', 'Accepted', 'Published', 'Review submitted']
      .map((stage) => ({ stage, papers: journals.filter((r) => r.stage === stage).length })).filter((r) => r.papers > 0),
  });

  // ---------- header and headline numbers ----------
  dash.draw('asof', (el) => { el.textContent = longDay(today()); });
  let refreshedAt = null, busy = false;
  const stamp = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  dash.draw('refreshed', (el) => {
    const s = ['calendar', 'inbox'].map((id) => dash.data(id));
    if (s.some((x) => x.status === 'loading' || x.refreshing)) { busy = true; el.textContent = refreshedAt ? `${stamp.format(refreshedAt)} (refreshing…)` : 'refreshing…'; return; }
    if (s.some((x) => x.status !== 'ok')) { busy = false; el.textContent = refreshedAt ? `${stamp.format(refreshedAt)} (latest refresh incomplete)` : 'not complete; open Sources to see why'; return; }
    if (busy || !refreshedAt) { refreshedAt = new Date(); busy = false; }
    el.textContent = `${stamp.format(refreshedAt)} IST`;
  });
  textDraw('nextTitle', 'kpis', (r) => r.nextDeadline || 'nothing open');
  textDraw('nextWhen', 'kpis', (r) => (r.nextDeadlineDay ? `${dayLabel(r.nextDeadlineDay)}, ${left(r.nextDeadlineIn)}` : 'no date'));
  textDraw('dl14', 'kpis', (r) => r.deadlines14);
  textDraw('hours7', 'kpis', (r) => hf(r.hours7));
  textDraw('items7', 'kpis', (r) => r.items7);
  textDraw('engagements', 'kpis', (r) => r.engagements);
  textDraw('papersActive', 'journalKpi', (r) => r.active);
  textDraw('papersDue', 'journalKpi', (r) => r.dueSoon);

  // ---------- category tiles ----------
  const TAB_OF = { @@22@@: '@@23@@', @@13@@: '@@14@@', Research: 'research', Personal: 'personal', Interests: 'personal' };
  dash.draw('tiles', (el) => {
    if (!gate(el, ['byCategory'])) return;
    el.replaceChildren(...dash.data('byCategory').data.map((r, i) => {
      const b = mk('button', 'vk-tile'); b.type = 'button'; b.style.background = deep(r.category);
      const n = mk('span', 'vk-tile-n', r.engagements); n.dataset.source = 'byCategory'; n.dataset.field = 'engagements'; n.dataset.row = String(i);
      const top = mk('span', 'vk-tile-h', r.category);
      const nx = mk('span', 'vk-tile-s', r.nextDay ? `Next: ${r.nextName}` : 'Nothing dated yet');
      b.append(top, n, mk('span', 'vk-tile-u', 'open engagements'), nx);
      if (r.nextDay) b.append(mk('span', 'vk-tile-d', dayLabel(r.nextDay)));
      b.addEventListener('click', () => openTab(TAB_OF[r.category]));
      return b;
    }));
  });

  // ---------- donut ----------
  dash.draw('donut', (el) => {
    if (!gate(el, ['byCategory'])) return;
    const rows = dash.data('byCategory').data.filter((r) => r.engagements > 0);
    if (!rows.length) { msg(el, 'No engagements yet. Add one in the All engagements tab.'); return; }
    const total = d3.sum(rows, (r) => r.engagements);
    const W = Math.min(340, Math.max(220, el.clientWidth)), R = W / 2;
    el.replaceChildren(); const tip = tooltip(el);
    const svg = d3.create('svg').attr('width', W).attr('height', W).attr('viewBox', [-R, -R, W, W]).attr('role', 'img')
      .attr('aria-label', 'Open engagements by category: ' + rows.map((r) => `${r.category} ${r.engagements}`).join(', ')).style('margin', '0 auto');
    const arc = d3.arc().innerRadius(R * 0.56).outerRadius(R - 4).cornerRadius(5).padAngle(0.02);
    const pie = d3.pie().sort(null).value((r) => r.engagements)(rows);
    svg.selectAll('path').data(pie).join('path').attr('d', arc).style('fill', (d) => col(d.data.category))
      .on('pointermove', (ev, d) => tip.show(ev, d.data.category, [`${d.data.engagements} of ${total} open engagements`, `${hf(d.data.hours30)}h booked in the next 30 days`])).on('pointerleave', () => tip.hide());
    svg.selectAll('text.n').data(pie).join('text').attr('class', 'vk-on').attr('transform', (d) => `translate(${arc.centroid(d)})`).attr('dy', '0.35em').attr('text-anchor', 'middle').text((d) => d.data.engagements);
    svg.append('text').attr('class', 'vk-big').attr('text-anchor', 'middle').attr('y', 6).text(total);
    svg.append('text').attr('text-anchor', 'middle').attr('y', 30).text('open engagements');
    el.prepend(svg.node());
  });

  // ---------- weekly stacked columns ----------
  dash.draw('load', (el) => {
    if (!gate(el, ['weekly'])) return;
    const rows = dash.data('weekly').data;
    const W = Math.max(300, el.clientWidth), H = 320, m = { t: 26, r: 6, b: 34, l: 42 };
    const x = d3.scaleBand().domain(rows.map((r) => r.week)).range([m.l, W - m.r]).padding(0.22);
    const y = d3.scaleLinear().domain([0, Math.max(4, d3.max(rows, (r) => r.total) || 0) * 1.12]).nice().range([H - m.b, m.t]);
    el.replaceChildren(); const tip = tooltip(el);
    const svg = d3.create('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Booked hours per week for ten weeks, stacked by category: ' + rows.map((r) => `${shortLabel(r.week)} ${hf(r.total)}h`).join(', '));
    const yt = y.ticks(4);
    svg.append('g').selectAll('line').data(yt).join('line').attr('class', 'vk-gridline').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y).attr('y2', y);
    svg.append('g').selectAll('text').data(yt).join('text').attr('x', m.l - 8).attr('y', (d) => y(d) + 5).attr('text-anchor', 'end').text((d) => `${d}h`);
    const step = Math.ceil(58 / x.step());
    svg.append('g').selectAll('text').data(rows.filter((r, i) => i % step === 0)).join('text').attr('x', (r) => x(r.week) + x.bandwidth() / 2).attr('y', H - 10).attr('text-anchor', 'middle').text((r) => shortLabel(r.week));
    svg.append('g').selectAll('g').data(d3.stack().keys(CATS)(rows)).join('g').style('fill', (s) => col(s.key))
      .selectAll('rect').data((s) => s.map((d) => ({ a: d[0], b: d[1], r: d.data, key: s.key })).filter((d) => d.b > d.a)).join('rect')
      .attr('x', (d) => x(d.r.week)).attr('width', x.bandwidth()).attr('rx', 3).attr('y', (d) => y(d.b) + 1).attr('height', (d) => Math.max(1, y(d.a) - y(d.b) - 2))
      .on('pointermove', (ev, d) => tip.show(ev, `Week of ${dayLabel(d.r.week)}`, [`${d.key}: ${hf(d.r[d.key])}h`, `All: ${hf(d.r.total)}h`])).on('pointerleave', () => tip.hide());
    svg.append('g').selectAll('text').data(rows.filter((r) => r.total > 0)).join('text').attr('class', 'vk-strong').attr('x', (r) => x(r.week) + x.bandwidth() / 2).attr('y', (r) => y(r.total) - 7).attr('text-anchor', 'middle').text((r) => hf(r.total));
    el.prepend(svg.node());
  });

  // ---------- deadline lollipops ----------
  dash.draw('runway', (el) => {
    if (!gate(el, ['events', 'done', 'milestones'])) return;
    const now = today(), ticked = new Set(dash.data('done').data.map((r) => r.id));
    const rows = [
      ...dash.data('events').data.filter((e) => e.deadline && !ticked.has(e.id)).map((e) => ({ name: e.name, cat: e.cat, day: e.day, from: 'Calendar deadline' })),
      ...dash.data('milestones').data.map((r) => ({ name: r.name, cat: r.cat, day: r.day, from: r.engagement })),
    ].filter((r) => r.day >= now && diff(now, r.day) <= 35).sort((a, b) => a.day.localeCompare(b.day)).slice(0, 14).map((r) => ({ ...r, n: diff(now, r.day) }));
    if (!rows.length) { msg(el, 'No deadlines in the next five weeks.'); return; }
    const W = Math.max(300, el.clientWidth), rowH = 36, lw = Math.min(340, W * 0.44), m = { t: 28, r: 74, l: lw };
    const H = m.t + rows.length * rowH + 6;
    const x = d3.scaleLinear().domain([0, Math.max(14, d3.max(rows, (r) => r.n))]).range([m.l, W - m.r]);
    el.replaceChildren(); const tip = tooltip(el);
    const svg = d3.create('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Days left: ' + rows.map((r) => `${r.name} ${r.n}`).join('; '));
    el.prepend(svg.node());
    const ticks = x.ticks(Math.max(2, Math.floor((W - m.l - m.r) / 90)));
    svg.append('g').selectAll('line').data(ticks).join('line').attr('class', 'vk-gridline').attr('x1', x).attr('x2', x).attr('y1', m.t - 6).attr('y2', H);
    svg.append('g').selectAll('text').data(ticks).join('text').attr('x', x).attr('y', 14).attr('text-anchor', (d) => (d === 0 ? 'start' : 'middle')).text((d) => (d === 0 ? 'today' : `${d} days`));
    const fit = (txt, w) => { const pr = svg.append('text').attr('class', 'vk-strong').attr('visibility', 'hidden').text(txt); let s = txt; while (s.length > 4 && pr.node().getComputedTextLength() > w) { s = s.slice(0, -2); pr.text(s.trimEnd() + '…'); } const o = pr.text(); pr.remove(); return o; };
    const g = svg.append('g').selectAll('g').data(rows).join('g').attr('transform', (d, i) => `translate(0,${m.t + i * rowH + rowH / 2})`);
    g.append('rect').attr('x', 0).attr('y', -rowH / 2).attr('width', W).attr('height', rowH).style('fill', 'transparent');
    g.append('circle').attr('cx', 7).attr('r', 6).style('fill', (d) => col(d.cat));
    g.append('text').attr('class', 'vk-strong').attr('x', 20).attr('dy', '0.35em').text((d) => fit(d.name, m.l - 34));
    g.append('line').attr('x1', x(0)).attr('x2', (d) => x(d.n)).style('stroke', (d) => col(d.cat)).style('stroke-width', 4).style('stroke-linecap', 'round');
    g.append('circle').attr('cx', (d) => x(d.n)).attr('r', 9).style('fill', (d) => col(d.cat)).style('stroke', 'var(--color-panel)').style('stroke-width', 2);
    g.append('text').attr('class', 'vk-strong').attr('x', (d) => x(d.n) + 15).attr('dy', '0.35em').text((d) => shortLabel(d.day));
    g.on('pointermove', (ev, d) => tip.show(ev, d.name, [`${dayLabel(d.day)}, ${left(d.n)}`, `${d.cat} · ${d.from}`])).on('pointerleave', () => tip.hide());
  });

  // ---------- treemap of hours ----------
  dash.draw('treemap', (el) => {
    if (!gate(el, ['hoursBy'])) return;
    const rows = dash.data('hoursBy').data;
    if (!rows.length) { msg(el, 'No booked hours in the next 60 days.'); return; }
    const W = Math.max(280, el.clientWidth), H = 320;
    const root = d3.treemap().size([W, H]).paddingInner(3).round(true)(d3.hierarchy({ children: CATS.map((c) => ({ children: rows.filter((r) => r.cat === c) })).filter((c) => c.children.length) }).sum((d) => d.hours || 0).sort((a, b) => b.value - a.value));
    const box = mk('div', 'vk-tree'); box.style.height = H + 'px'; box.setAttribute('role', 'img'); box.setAttribute('aria-label', 'Booked hours in the next 60 days: ' + rows.map((r) => `${r.name} ${hf(r.hours)}h`).join('; '));
    el.replaceChildren(box); const tip = tooltip(el);
    root.leaves().forEach((l) => {
      const w = l.x1 - l.x0, h = l.y1 - l.y0, r = l.data;
      const d = mk('div', 'vk-leaf'); Object.assign(d.style, { left: l.x0 + 'px', top: l.y0 + 'px', width: w + 'px', height: h + 'px', background: deep(r.cat) });
      if (w > 58 && h > 34) d.append(mk('b', '', `${hf(r.hours)}h`));
      if (w > 74 && h > 62) d.append(mk('span', '', r.name));
      tipOn(d, tip, r.name, [`${hf(r.hours)}h in ${r.sessions} session${r.sessions > 1 ? 's' : ''}`, r.cat]);
      box.appendChild(d);
    });
  });

  // ---------- busy-day heatmap ----------
  dash.draw('heat', (el) => {
    if (!gate(el, ['events'])) return;
    const now = today(), ev = dash.data('events').data, start = mondayOf(now), nW = 12;
    const days = d3.range(nW * 7).map((i) => { const k = addDays(start, i); const its = ev.filter((e) => e.day <= k && e.lastDay >= k); return { k, w: Math.floor(i / 7), d: i % 7, hours: d3.sum(its, (e) => (e.day === k ? e.hours : 0)), dl: its.filter((e) => e.deadline).length, leave: its.some((e) => e.leave), names: its.filter((e) => !e.leave).map((e) => e.name) }; });
    const W = Math.max(280, el.clientWidth), ml = 44, gap = 4, cell = Math.max(14, Math.min(40, Math.floor((W - ml) / nW) - gap)), H = 26 + 7 * (cell + gap);
    el.replaceChildren(); const tip = tooltip(el);
    const svg = d3.create('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Booked hours per day for twelve weeks');
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach((t, i) => svg.append('text').attr('x', 0).attr('y', 26 + i * (cell + gap) + cell / 2 + 5).text(t));
    d3.range(nW).filter((w) => w % Math.ceil(56 / (cell + gap)) === 0).forEach((w) => svg.append('text').attr('x', ml + w * (cell + gap)).attr('y', 16).text(shortLabel(addDays(start, w * 7))));
    const op = d3.scaleLinear().domain([0, Math.max(4, d3.max(days, (d) => d.hours))]).range([0.25, 1]);
    const g = svg.append('g').selectAll('g').data(days).join('g').attr('transform', (d) => `translate(${ml + d.w * (cell + gap)},${26 + d.d * (cell + gap)})`);
    g.append('rect').attr('width', cell).attr('height', cell).attr('rx', 5).style('fill', (d) => (d.leave ? 'var(--cds-chart-muted)' : d.hours > 0 ? 'var(--c-research)' : 'var(--cds-chart-grid)')).style('opacity', (d) => (d.leave ? 0.5 : d.hours > 0 ? op(d.hours) : d.k < now ? 0.5 : 1)).style('stroke', (d) => (d.k === now ? 'var(--color-fg)' : 'none')).style('stroke-width', 2.5);
    g.filter((d) => d.dl > 0).append('circle').attr('cx', cell - 7).attr('cy', 7).attr('r', 5).style('fill', 'var(--color-bad)').style('stroke', 'var(--color-panel)').style('stroke-width', 1.5);
    g.style('cursor', 'pointer').on('pointermove', (evt, d) => tip.show(evt, dayLabel(d.k), [d.leave ? 'On leave' : `${hf(d.hours)}h booked`, d.dl ? `${d.dl} deadline${d.dl > 1 ? 's' : ''}` : '', ...d.names.slice(0, 4)])).on('pointerleave', () => tip.hide())
      .on('click', (evt, d) => { calDay = d.k; setView('day'); openTab('calendar'); });
    el.prepend(svg.node());
  });

  // ---------- papers as dots ----------
  dash.draw('paperdots', (el) => {
    if (!gate(el, ['journals'])) return;
    const rows = dash.data('journals').data, now = today();
    const order = ['Revision due', 'Review to write', 'New data needed', 'In preparation', 'Under review', 'Accepted', 'Published', 'Review submitted'];
    const list = mk('div', 'vk-dots'); el.replaceChildren(list); const tip = tooltip(el);
    order.map((s) => [s, rows.filter((r) => r.stage === s)]).filter((s) => s[1].length).forEach(([stage, rs]) => {
      const row = mk('div', 'vk-dotrow'); row.append(mk('span', 'vk-dotlab', stage));
      const box = mk('span', 'vk-dotbox'); box.setAttribute('role', 'img'); box.setAttribute('aria-label', `${stage}: ${rs.length}`);
      rs.slice().sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9'))).forEach((r) => {
        const soon = r.due && diff(now, r.due) <= 14;
        const d = mk('i', 'vk-dot' + (soon ? ' vk-dot-soon' : '')); d.style.background = ['Accepted', 'Published', 'Review submitted'].includes(stage) ? 'var(--c-personal)' : stage === 'Under review' ? 'var(--cds-chart-muted)' : 'var(--c-research)';
        tipOn(d, tip, r.title, [r.journal, r.due ? `Due ${dayLabel(r.due)}` : '', r.latest]); box.append(d);
      });
      row.append(box, mk('b', '', rs.length)); list.append(row);
    });
  });

  // ---------- teaching rings ----------
  dash.draw('@@24@@', (el) => {
    if (!gate(el, ['@@24@@'])) return;
    const rows = dash.data('@@24@@').data.filter((r) => r.sessions > 0);
    if (!rows.length) { msg(el, 'No @@20@@ sessions on the calendar in this window.'); return; }
    el.replaceChildren(...rows.map((r) => {
      const S = 168, R = S / 2, seg = (2 * Math.PI) / r.sessions;
      const box = mk('div', 'vk-ring');
      const arc = d3.arc().innerRadius(R - 24).outerRadius(R - 4).cornerRadius(4).padAngle(0.05);
      const svg = d3.create('svg').attr('width', S).attr('height', S).attr('viewBox', [-R, -R, S, S]).attr('role', 'img').attr('aria-label', `${r.module}: ${r.delivered} of ${r.sessions} sessions delivered`);
      d3.range(r.sessions).forEach((k) => svg.append('path').attr('d', arc({ startAngle: k * seg, endAngle: (k + 1) * seg })).style('fill', k < r.delivered ? 'var(--c-@@14@@)' : 'var(--cds-chart-grid)'));
      svg.append('text').attr('class', 'vk-mid').attr('text-anchor', 'middle').attr('y', 4).text(`${r.delivered}/${r.sessions}`);
      svg.append('text').attr('text-anchor', 'middle').attr('y', 26).text('sessions');
      const t = mk('div', 'vk-ring-t'); t.append(mk('b', '', r.module), mk('span', 'vk-m', r.nextSession ? `Next class ${dayLabel(r.nextSession)}` : 'All delivered'), mk('span', 'vk-m', `Ends ${dayLabel(r.lastSession)}`));
      box.append(svg.node(), t); return box;
    }));
  });

  // ---------- ticks ----------
  async function me() {
    const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
    if (!db || !user) throw new Error('unavailable');
    return { db, id: await user.id() };
  }
  async function setDone(eventId, on) {
    let ok = true;
    try {
      const { db, id } = await me();
      const ref = db.doc(`data/users/${id}/tracker/done/${eventId}`);
      if (on) await ref.set({ at: new Date().toISOString() }); else await ref.delete();
    } catch { ok = false; }
    document.querySelectorAll('.vk-unsaved-tick').forEach((x) => { x.hidden = ok; });
  }
  function tickRow(e, ticked, withDay) {
    const row = mk('label', 'vk-item' + (ticked.has(e.id) ? ' vk-done' : '')); row.style.setProperty('--k', col(e.cat));
    const cb = mk('input'); cb.type = 'checkbox'; cb.checked = ticked.has(e.id); cb.setAttribute('aria-label', 'Done: ' + e.name);
    cb.addEventListener('change', () => { row.classList.toggle('vk-done', cb.checked); setDone(e.id, cb.checked); });
    const body = mk('span', 'vk-item-b'); body.append(mk('span', 'vk-t', e.name));
    const meta = mk('span', 'vk-m'); meta.append(mk('span', 'vk-cat', e.cat)); if (e.deadline) meta.append(mk('span', 'vk-flag', 'Deadline')); body.append(meta);
    const w = mk('span', 'vk-when'); if (withDay) w.append(mk('b', '', dayLabel(e.day))); w.append(mk('span', '', e.allDay ? 'All day' : `${e.time} – ${e.timeEnd}`));
    row.append(cb, body, w); return row;
  }
  const byTime = (a, b) => a.day.localeCompare(b.day) || (a.allDay === b.allDay ? a.from - b.from : a.allDay ? -1 : 1);
  dash.draw('today', (el) => {
    if (!gate(el, ['events', 'done'])) return;
    const now = today(), ticked = new Set(dash.data('done').data.map((r) => r.id));
    const frag = [0, 1].map((n) => {
      const k = addDays(now, n), box = mk('div', 'vk-day');
      box.append(mk('p', 'vk-day-h', `${n ? 'Tomorrow' : 'Today'}, ${dayLabel(k)}`));
      const its = dash.data('events').data.filter((e) => !e.leave && e.day <= k && e.lastDay >= k).sort(byTime);
      if (!its.length) box.append(mk('p', 'vk-empty', 'Nothing booked.'));
      its.forEach((e) => box.append(tickRow(e, ticked))); return box;
    });
    el.replaceChildren(...frag);
  });
  dash.draw('upcoming', (el) => {
    if (!gate(el, ['events', 'done'])) return;
    const now = today(), cats = String(el.dataset.cat || '').split(','), ticked = new Set(dash.data('done').data.map((r) => r.id));
    const its = dash.data('events').data.filter((e) => cats.includes(e.cat) && !e.leave && e.lastDay >= now).sort(byTime).slice(0, 10);
    if (!its.length) { msg(el, 'Nothing on the calendar in the next 90 days.'); return; }
    el.replaceChildren(...its.map((e) => tickRow(e, ticked, true)));
  });

  // ---------- calendar: week and day ----------
  let calDay = today(), calView = 'week';
  const hidden = new Set();
  function setView(v) {
    calView = v;
    document.querySelectorAll('.vk-view').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === v)));
    dash.draw('cal'); dash.draw('calTitle');
  }
  const move = (n) => { calDay = n === 0 ? today() : addDays(calDay, n * (calView === 'week' ? 7 : 1)); dash.draw('cal'); dash.draw('calTitle'); };
  document.querySelectorAll('.vk-view').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  document.querySelectorAll('.vk-move').forEach((b) => b.addEventListener('click', () => move(Number(b.dataset.move))));
  document.querySelectorAll('.vk-filter').forEach((b) => b.addEventListener('click', () => {
    const c = b.dataset.cat; if (hidden.has(c)) hidden.delete(c); else hidden.add(c);
    document.querySelectorAll('.vk-filter').forEach((x) => { if (x.dataset.cat === c) x.setAttribute('aria-pressed', String(!hidden.has(c))); });
    dash.draw('cal'); dash.draw('gantt'); dash.draw('board');
  }));
  dash.draw('calTitle', (el) => {
    if (calView === 'day') { el.textContent = longDay(calDay); return; }
    const a = calDay, b = addDays(a, 6); el.textContent = `${shortLabel(a)} – ${uf('%-d %b %Y')(b)}`;
  });
  function lanes(list) {
    const out = []; let group = [], end = -1;
    const flush = () => { const cols = []; group.forEach((e) => { let i = cols.findIndex((t) => t <= e.from); if (i < 0) { i = cols.length; cols.push(0); } cols[i] = Math.max(e.to, e.from + 30); out.push({ e, i, g: group }); }); group.forEach((e) => { out.filter((o) => o.g === group).forEach((o) => { o.n = cols.length; }); }); group = []; };
    list.slice().sort((x, y) => x.from - y.from).forEach((e) => { if (group.length && e.from >= end) { flush(); end = -1; } group.push(e); end = Math.max(end, e.to, e.from + 30); });
    if (group.length) flush();
    return out;
  }
  const hourName = (h) => (h === 12 ? '12 PM' : h === 24 || h === 0 ? '12 AM' : h > 12 ? `${h - 12} PM` : `${h} AM`);
  dash.draw('cal', (el) => {
    if (!gate(el, ['events', 'done', 'milestones'])) return;
    const now = today(), ticked = new Set(dash.data('done').data.map((r) => r.id));
    const ev = dash.data('events').data.filter((e) => !hidden.has(e.cat));
    const ms2 = dash.data('milestones').data.filter((r) => !hidden.has(r.cat));
    const lo = addDays(now, -30), hi = addDays(now, 89);
    const nowMin = (() => { const t = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date()).split(':'); return +t[0] * 60 + +t[1]; })();
    const on = (k) => ev.filter((e) => e.day <= k && e.lastDay >= k);
    const steps = (k) => ms2.filter((r) => r.day === k);
    const chip = (e, k) => { const c = mk('button', 'vk-chipday' + (e.deadline ? ' vk-dl' : '') + (ticked.has(e.id) ? ' vk-done' : '')); c.type = 'button'; c.style.background = deep(e.cat); c.append(mk('span', '', (e.deadline ? '⚑ ' : '') + (e.leave ? 'Leave: ' : '') + e.name)); c.addEventListener('click', () => { calDay = k; setView('day'); }); return c; };
    const stepChip = (r) => { const c = mk('span', 'vk-chipday vk-step'); c.append(mk('span', '', `◆ ${r.name}`)); c.style.borderColor = col(r.cat); return c; };
    const out = [];
    if (calDay < lo || calDay > hi) out.push(mk('p', 'vk-empty', 'The calendar is loaded from 30 days back to 90 days ahead, so this date is outside it.'));
    const W = el.clientWidth;

    if (calView === 'week' && W < 680) {
      const a = calDay;
      for (let i = 0; i < 7; i++) {
        const k = addDays(a, i), its = on(k).sort(byTime), box = mk('div', 'vk-day');
        const h = mk('p', 'vk-day-h' + (k === now ? ' vk-now' : ''), dayLabel(k)); box.append(h);
        if (!its.length && !steps(k).length) box.append(mk('p', 'vk-empty', 'Free'));
        its.forEach((e) => box.append(tickRow(e, ticked))); steps(k).forEach((r) => box.append(stepChip(r))); out.push(box);
      }
      el.replaceChildren(...out); return;
    }
    const keys = calView === 'week' ? d3.range(7).map((i) => addDays(calDay, i)) : [calDay];
    const timed = keys.map((k) => on(k).filter((e) => !e.allDay));
    const flat = timed.flat();
    const h0 = Math.floor(Math.min(9 * 60, ...flat.map((e) => e.from)) / 60), h1 = Math.ceil(Math.max(21 * 60, ...flat.map((e) => Math.max(e.to, e.from + 30))) / 60);
    const px = calView === 'week' ? 46 : 58;
    const grid = mk('div', 'vk-cal'); grid.style.gridTemplateColumns = `64px repeat(${keys.length}, minmax(0, 1fr))`;
    if (calView === 'week') {
      grid.append(mk('div', 'vk-cal-corner'));
      keys.forEach((k) => {
        const b = mk('button', 'vk-cal-head' + (k === now ? ' vk-now' : '')); b.type = 'button'; b.setAttribute('aria-label', 'Open ' + longDay(k));
        b.append(mk('span', '', wkday(k)), mk('b', '', dnum(k)), mk('small', '', mon(k)));
        b.addEventListener('click', () => { calDay = k; setView('day'); }); grid.append(b);
      });
    }
    grid.append(mk('div', 'vk-cal-side', 'All day'));
    keys.forEach((k) => {
      const c = mk('div', 'vk-cal-all' + (k === now ? ' vk-col-now' : '')); const its = on(k).filter((e) => e.allDay);
      if (calView === 'day') { its.forEach((e) => c.append(tickRow(e, ticked))); if (!its.length && !steps(k).length) c.append(mk('span', 'vk-empty', 'No deadlines or all-day items.')); } else its.forEach((e) => c.append(chip(e, k)));
      steps(k).forEach((r) => c.append(stepChip(r))); grid.append(c);
    });
    const side = mk('div', 'vk-cal-hours'); side.style.height = (h1 - h0) * px + 'px';
    for (let h = h0; h < h1; h++) { const s = mk('span', '', hourName(h)); s.style.top = (h - h0) * px + 'px'; side.append(s); }
    grid.append(side);
    const tips = [];
    keys.forEach((k, i) => {
      const c = mk('div', 'vk-cal-col' + (k === now ? ' vk-col-now' : '')); c.style.height = (h1 - h0) * px + 'px'; c.style.backgroundSize = `100% ${px}px`;
      lanes(timed[i]).forEach(({ e, i: li, n }) => {
        const b = mk(calView === 'week' ? 'button' : 'div', 'vk-ev' + (ticked.has(e.id) ? ' vk-done' : '')); if (b.type !== undefined) b.type = 'button';
        const hgt = Math.max(28, ((e.to - e.from) / 60) * px - 3);
        Object.assign(b.style, { top: ((e.from / 60) - h0) * px + 1 + 'px', height: hgt + 'px', left: `calc(${(100 * li) / n}% + 2px)`, width: `calc(${100 / n}% - 4px)`, background: deep(e.cat) });
        if (calView === 'day') { b.append(mk('b', '', e.name), mk('span', '', `${e.time} – ${e.timeEnd} · ${hf(e.hours)}h · ${e.cat}`)); } else { if (hgt > 44) b.append(mk('span', 'vk-ev-t', e.time)); const t = mk('b', '', e.name); t.style.webkitLineClamp = String(Math.max(1, Math.floor((hgt - (hgt > 44 ? 24 : 6)) / 17))); b.append(t); b.addEventListener('click', () => { calDay = k; setView('day'); }); }
        tips.push([b, e]); c.append(b);
      });
      if (k === now && nowMin >= h0 * 60 && nowMin <= h1 * 60) { const l = mk('i', 'vk-nowline'); l.style.top = ((nowMin / 60) - h0) * px + 'px'; c.append(l); }
      grid.append(c);
    });
    const total = d3.sum(flat, (e) => e.hours);
    out.push(grid, mk('p', 'vk-sub', `${hf(total)}h booked ${calView === 'week' ? 'in these 7 days' : 'this day'}${calView === 'week' ? '. Select a day or an item to open that day.' : '.'}`));
    el.replaceChildren(...out); const tip = tooltip(el);
    tips.forEach(([b, e]) => tipOn(b, tip, e.name, [`${dayLabel(e.day)}, ${e.time} – ${e.timeEnd} (${hf(e.hours)}h)`, e.cat]));
  });

  // ---------- canvas: timeline of every engagement ----------
  dash.draw('gantt', (el) => {
    if (!gate(el, ['engagements', 'events', 'milestones'])) return;
    const now = today(), start = mondayOf(now), days = 91, end = addDays(start, days), used = new Set();
    const ev = dash.data('events').data.filter((e) => e.lastDay >= start && e.day < end);
    const rows = [];
    CATS.filter((c) => !hidden.has(c)).forEach((c) => {
      dash.data('engagements').data.filter((g) => g.cat === c && g.status !== 'Done').forEach((g) => {
        const words = String(g.match || '').toLowerCase().split('|').map((s) => s.trim()).filter(Boolean);
        const hit = ev.filter((e) => !used.has(e.id) && words.some((w) => e.title.toLowerCase().includes(w))); hit.forEach((e) => used.add(e.id));
        const st = dash.data('milestones').data.filter((r) => r.engagement === g.title && r.cat === c && r.day >= start && r.day < end);
        if (hit.length || st.length) rows.push({ name: g.title, cat: c, hit, st });
      });
      const rest = ev.filter((e) => !used.has(e.id) && e.cat === c); rest.forEach((e) => used.add(e.id));
      if (rest.length) rows.push({ name: `Other ${c === '@@22@@' ? '@@22@@' : c.toLowerCase()} items`, cat: c, hit: rest, st: [] });
    });
    if (!rows.length) { msg(el, 'Nothing dated in the next 13 weeks for the categories shown.'); return; }
    const W = Math.max(320, el.clientWidth), lw = Math.min(300, W * 0.36), rowH = 34, mt = 34, H = mt + rows.length * rowH + 4;
    const x = (k) => lw + ((W - lw - 12) * diff(start, k)) / days, dw = (W - lw - 12) / days;
    el.replaceChildren(); const tip = tooltip(el);
    const svg = d3.create('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Thirteen-week timeline of every dated engagement'); el.prepend(svg.node());
    const fit = (txt, w) => { const pr = svg.append('text').attr('class', 'vk-strong').attr('visibility', 'hidden').text(txt); let s = txt; while (s.length > 4 && pr.node().getComputedTextLength() > w) { s = s.slice(0, -2); pr.text(s.trimEnd() + '…'); } const o = pr.text(); pr.remove(); return o; };
    rows.forEach((r, i) => {
      const y = mt + i * rowH;
      svg.append('rect').attr('x', 0).attr('y', y + 1).attr('width', W).attr('height', rowH - 2).attr('rx', 6).style('fill', col(r.cat)).style('opacity', 0.11);
      svg.append('rect').attr('x', 0).attr('y', y + 1).attr('width', 6).attr('height', rowH - 2).attr('rx', 3).style('fill', col(r.cat));
      svg.append('text').attr('class', 'vk-strong').attr('x', 14).attr('y', y + rowH / 2 + 5).text(fit(r.name, lw - 24));
    });
    const step = W < 700 ? 4 : 2;
    d3.range(0, 14).forEach((w) => { const k = addDays(start, w * 7); if (w < 14) svg.append('line').attr('class', 'vk-gridline').attr('x1', x(k)).attr('x2', x(k)).attr('y1', mt - 6).attr('y2', H); if (w < 13 && w % step === 0) svg.append('text').attr('x', x(k) + 3).attr('y', 18).text(shortLabel(k)); });
    rows.forEach((r, i) => {
      const cy = mt + i * rowH + rowH / 2;
      r.hit.forEach((e) => {
        const a = e.day < start ? start : e.day, b = e.lastDay >= end ? addDays(end, -1) : e.lastDay, w = Math.max(9, (diff(a, b) + 1) * dw);
        const s = e.deadline ? svg.append('path').attr('d', `M${x(a) + dw / 2},${cy - 10}l10,10l-10,10l-10,-10Z`) : svg.append('rect').attr('x', x(a)).attr('y', cy - 9).attr('width', w).attr('height', 18).attr('rx', 4);
        s.style('fill', col(r.cat)).style('stroke', 'var(--color-panel)').style('stroke-width', 1.5).style('opacity', e.lastDay < now ? 0.45 : 1)
          .on('pointermove', (v) => tip.show(v, e.name, [dayLabel(e.day) + (e.lastDay !== e.day ? ` – ${dayLabel(e.lastDay)}` : e.allDay ? '' : `, ${e.time}`), e.deadline ? 'Deadline' : r.cat])).on('pointerleave', () => tip.hide());
      });
      r.st.forEach((s) => svg.append('circle').attr('cx', x(s.day) + dw / 2).attr('cy', cy).attr('r', 7).style('fill', 'var(--color-panel)').style('stroke', col(r.cat)).style('stroke-width', 3.5)
        .on('pointermove', (v) => tip.show(v, s.name, [dayLabel(s.day), r.name])).on('pointerleave', () => tip.hide()));
    });
    const tx = x(now) + dw / 2;
    svg.append('line').attr('x1', tx).attr('x2', tx).attr('y1', 24).attr('y2', H).style('stroke', 'var(--color-bad)').style('stroke-width', 2).style('pointer-events', 'none');
  });

  // ---------- canvas: cards ----------
  async function saveEng(docId, row) {
    let ok = true;
    try {
      const { db, id } = await me(); const path = `data/users/${id}/tracker/engagements`;
      if (docId) await db.doc(`${path}/${docId}`).set(row); else await db.collection(path).add(row);
    } catch { ok = false; }
    document.querySelectorAll('.vk-unsaved-eng').forEach((x) => { x.hidden = ok; });
    return ok;
  }
  const E_FIELDS = ['title', 'cat', 'status', 'next', 'withWhom', 'match', 'steps', 'source'];
  const ePlain = (r) => Object.fromEntries(E_FIELDS.map((k) => [k, r[k] == null ? '' : String(r[k])]));
  const ST = ['Active', 'Waiting', 'Planning', 'Check status', 'Done'];
  function card(b, raw) {
    const c = mk('article', 'vk-eng'); c.style.setProperty('--k', col(b.cat)); c.dataset.key = b.id;
    const top = mk('div', 'vk-eng-top'); top.append(mk('b', 'vk-t', b.title));
    c.append(top);
    if (b.next) c.append(mk('p', 'vk-eng-n', b.next));
    if (b.day) { const n = diff(today(), b.day), d = mk('p', 'vk-eng-d'); d.append(mk('span', 'vk-chip ' + urg(n), `${dayLabel(b.day)}, ${left(n)}`), mk('span', '', b.dayName)); c.append(d); }
    const foot = mk('div', 'vk-eng-f');
    const sel = mk('select', 'dash-select'); sel.setAttribute('aria-label', 'Status of ' + b.title); ST.forEach((s) => sel.appendChild(new Option(s, s))); sel.value = b.status;
    sel.addEventListener('change', () => { if (raw) saveEng(b.id, { ...ePlain(raw), status: sel.value }); });
    foot.append(sel); if (b.withWhom) foot.append(mk('span', 'vk-m', b.withWhom)); c.append(foot); return c;
  }
  const rank = { Active: 0, Waiting: 1, Planning: 2, 'Check status': 3, Done: 4 };
  dash.draw('board', (el) => {
    if (!gate(el, ['board', 'engagements', 'journals'])) return;
    const all = !el.dataset.cat, cats = all ? CATS.filter((c) => !hidden.has(c)) : el.dataset.cat.split(',');
    const raw = new Map(dash.data('engagements').data.map((r) => [r.id, r]));
    const bands = cats.map((c) => {
      const rows = dash.data('board').data.filter((b) => b.cat === c).sort((a, b) => rank[a.status] - rank[b.status] || (a.day || '9').localeCompare(b.day || '9') || a.title.localeCompare(b.title));
      const open = rows.filter((r) => r.status !== 'Done'), done = rows.filter((r) => r.status === 'Done');
      const sec = mk('section', 'vk-band'); sec.style.setProperty('--k', col(c));
      const h = mk('header', 'vk-band-h'); h.style.background = deep(c); h.append(mk('b', '', c), mk('span', '', `${open.length} open`)); sec.append(h);
      const g = mk('div', 'vk-cards'); open.forEach((b) => g.append(card(b, raw.get(b.id)))); if (!open.length) g.append(mk('p', 'vk-empty', 'Nothing here yet.')); sec.append(g);
      if (c === 'Research' && all) {
        const ps = dash.data('journals').data.filter((r) => !['Published', 'Accepted', 'Review submitted'].includes(r.stage)).sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9')) || a.stage.localeCompare(b.stage));
        const w = mk('div', 'vk-papers'); w.append(mk('p', 'vk-day-h', `Papers and reviews in progress (${ps.length})`));
        ps.forEach((r) => { const l = mk('div', 'vk-paper'); l.append(mk('span', 'vk-chip', r.stage), mk('span', 'vk-t', r.title), mk('span', 'vk-m', r.due ? `due ${shortLabel(r.due)}` : '')); w.append(l); }); sec.append(w);
      }
      if (done.length) { const d = mk('p', 'vk-sub', 'Done: ' + done.map((r) => r.title).join(', ')); sec.append(d); }
      return sec;
    });
    el.replaceChildren(...bands);
  });
  document.querySelectorAll('#eng-form').forEach((form) => form.addEventListener('submit', async (evt) => {
    evt.preventDefault(); const f = new FormData(form), v = (k) => String(f.get(k) || '').trim(); if (!v('title')) return;
    const old = (dash.data('engagements').data || []).find((r) => String(r.title).toLowerCase() === v('title').toLowerCase());
    const row = old ? ePlain(old) : ePlain({ match: v('title'), source: 'Added on this page' });
    row.title = old ? old.title : v('title'); row.cat = v('cat'); row.status = v('status'); if (v('next')) row.next = v('next'); if (v('withWhom')) row.withWhom = v('withWhom');
    if (/^\d{4}-\d{2}-\d{2}$/.test(v('due'))) row.steps = [row.steps, `${v('due')}|${(v('next') || 'Due').replace(/[|;]/g, ',')}`].filter(Boolean).join(';');
    if (await saveEng(old && old.id, row)) form.querySelectorAll('input').forEach((i) => { i.value = ''; });
  }));

  // ---------- inbox mix ----------
  dash.draw('mailmix', (el) => {
    if (!gate(el, ['mailmix'])) return;
    const rows = dash.data('mailmix').data;
    const total = d3.sum(rows, (r) => r.threads);
    if (!total) { msg(el, 'No inbox threads in the last 7 days.'); return; }
    const W = Math.max(260, el.clientWidth);
    const labelW = Math.min(235, W * 0.5), rowH = 38, m = { t: 4, r: 84, b: 4, l: labelW };
    const H = m.t + rows.length * rowH + m.b;
    const x = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.threads) || 1]).range([m.l, W - m.r]);
    const cols = [C(1), C(0), C(2), C(3), C(4)];
    el.replaceChildren();
    const tip = tooltip(el);
    const svg = d3.create('svg').attr('width', W).attr('height', H).attr('role', 'img').attr('aria-label', 'Inbox threads by sender group');
    const g = svg.append('g').selectAll('g').data(rows).join('g').attr('transform', (d, i) => `translate(0,${m.t + i * rowH})`);
    g.append('text').attr('x', m.l - 8).attr('y', rowH / 2 + 4).attr('text-anchor', 'end').attr('class', 'vk-strong').text((d) => d.group);
    g.append('rect').attr('x', m.l).attr('y', 6).attr('height', rowH - 12).attr('rx', 6).attr('width', (d) => Math.max(d.threads ? 3 : 0, x(d.threads) - m.l)).style('fill', (d, i) => cols[i]);
    g.append('text').attr('x', (d) => x(d.threads) + 6).attr('y', rowH / 2 + 4).attr('class', 'vk-strong').text((d) => `${d.threads} · ${Math.round((d.threads / total) * 100)}%`);
    g.on('pointermove', (evt, d) => tip.show(evt, d.group, [`${d.threads} of ${total} threads`])).on('pointerleave', () => tip.hide());
    el.prepend(svg.node());
  });

  dash.draw('needsyou', (el) => {
    if (!gate(el, ['needsyou'])) return;
    const rows = dash.data('needsyou').data;
    if (!rows.length) { const li = document.createElement('li'); li.className = 'vk-m'; li.textContent = 'Nothing from colleagues or partners in the last 7 days.'; el.replaceChildren(li); return; }
    el.replaceChildren(...rows.map((r, i) => {
      const li = document.createElement('li');
      const t = document.createElement('span'); t.className = 'vk-t'; t.textContent = r.subject; t.dataset.source = 'needsyou'; t.dataset.field = 'subject'; t.dataset.row = String(i);
      const mm = document.createElement('span'); mm.className = 'vk-m'; mm.textContent = `${r.sender} · ${r.addressed}`;
      li.append(t, mm); return li;
    }));
  });

  // ---------- journals ----------
  const STAGES = ['In preparation', 'Under review', 'Revision due', 'New data needed', 'Accepted', 'Published', 'Review to write', 'Review submitted'];
  const J_GROUPS = [
    ['Needs your action', (r) => ['Revision due', 'New data needed'].includes(r.stage) && r.kind !== 'helping'],
    ['Reviews you owe', (r) => r.stage === 'Review to write'],
    ['With the journal', (r) => r.stage === 'Under review' && r.kind !== 'helping'],
    ['In preparation', (r) => r.stage === 'In preparation' && r.kind !== 'helping'],
    ['Co-authors submit; your authorship not confirmed in the mail', (r) => r.kind === 'helping' && !['Accepted', 'Published', 'Review submitted'].includes(r.stage)],
    ['Finished: accepted, published and reviews sent', (r) => ['Accepted', 'Published', 'Review submitted'].includes(r.stage)],
  ];
  const J_FIELDS = ['title', 'journal', 'ref', 'stage', 'due', 'needed', 'withWhom', 'latest', 'kind', 'checked'];
  const plain = (r) => Object.fromEntries(J_FIELDS.map((k) => [k, r[k] == null ? '' : String(r[k])]));
  async function saveJournal(docId, row) {
    let ok = true;
    try {
      const { db, id } = await me();
      const path = `data/users/${id}/tracker/journals`;
      if (docId) await db.doc(`${path}/${docId}`).set(row); else await db.collection(path).add(row);
    } catch { ok = false; }
    document.querySelectorAll('#journal-unsaved').forEach((p) => { p.hidden = ok; });
    return ok;
  }
  const jText = (name, field) => dash.draw(name, (el) => {
    const k = dash.data('journalKpi');
    el.textContent = k.status === 'ok' && k.data && k.data[0] ? String(k.data[0][field]) : '—';
  });
  jText('kJr', 'dueSoon'); jText('kJrActive', 'active'); jText('kJrNext', 'nextTitle');
  dash.draw('journalChecked', (el) => {
    const s = dash.data('journals');
    const c = s.status === 'ok' ? s.data.map((r) => r.checked || '').sort().pop() : '';
    el.textContent = c ? c : '—';
  });
  dash.draw('jstages', (el) => {
    const s = dash.data('journalStages');
    if (s.status !== 'ok') { el.replaceChildren(); return; }
    el.replaceChildren(...s.data.map((r, i) => {
      const li = document.createElement('li'); const b = document.createElement('b'); b.textContent = r.papers;
      b.dataset.source = 'journalStages'; b.dataset.field = 'papers'; b.dataset.row = String(i);
      li.append(b, r.stage); return li;
    }));
  });
  dash.draw('journals', (el) => {
    const s = dash.data('journals');
    if (s.status === 'loading') { el.replaceChildren(); return; }
    if (s.status !== 'ok' || !s.data.length) {
      const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 5; td.className = 'vk-m';
      td.textContent = s.status === 'ok' ? 'No papers yet. Add the first one below.' : 'The journal list didn’t load. Refresh to try again.';
      tr.appendChild(td); el.replaceChildren(tr); return;
    }
    const now = today();
    const out = [];
    const used = new Set();
    J_GROUPS.forEach(([label, test]) => {
      const rows = s.data.filter((r) => !used.has(r.id) && test(r)).sort((x, y) => String(x.due || '9999').localeCompare(String(y.due || '9999')) || String(x.title).localeCompare(String(y.title)));
      if (!rows.length) return;
      const g = document.createElement('tr'); g.className = 'vk-grp';
      const th = document.createElement('th'); th.colSpan = 5; th.scope = 'rowgroup'; th.textContent = label; g.appendChild(th); out.push(g);
      rows.forEach((r) => {
        used.add(r.id);
        const tr = document.createElement('tr'); tr.dataset.key = r.id;
        const cell = (v) => { const td = document.createElement('td'); td.textContent = v || '—'; return td; };
        const tdT = cell(r.title); tdT.append(mk('div', 'vk-m', [r.journal, r.ref].filter(Boolean).join(' · ')));
        const tdW = cell(r.withWhom); tdW.append(mk('div', 'vk-m', r.latest));
        const tdS = document.createElement('td');
        const sel = document.createElement('select'); sel.className = 'dash-select'; sel.setAttribute('aria-label', 'Stage of ' + r.title);
        STAGES.forEach((x) => sel.appendChild(new Option(x, x))); sel.value = r.stage;
        sel.addEventListener('change', () => {
          const dated = ['Revision due', 'Review to write'];
          const row = { ...plain(r), stage: sel.value, latest: `${shortLabel(now)}: you set this to ${sel.value}` };
          if (dated.includes(r.stage) && !dated.includes(sel.value)) { row.due = ''; row.needed = ''; }
          saveJournal(r.id, row);
        });
        tdS.appendChild(sel);
        const tdD = document.createElement('td');
        if (/^\d{4}-\d{2}-\d{2}$/.test(r.due || '')) {
          const left = diff(now, r.due);
          const d = document.createElement('div'); d.textContent = dayLabel(r.due);
          const chip = document.createElement('span'); chip.className = 'vk-chip ' + (left <= 7 ? 'vk-urg-bad' : left <= 21 ? 'vk-urg-warn' : 'vk-urg-ok');
          chip.textContent = left < 0 ? `${-left} days late` : left === 0 ? 'today' : left === 1 ? 'tomorrow' : `${left} days`;
          tdD.append(d, chip);
        } else tdD.textContent = ['Revision due', 'Review to write'].includes(r.stage) ? 'No date in the mail' : '—';
        tr.append(tdT, tdS, tdD, cell(r.needed), tdW);
        out.push(tr);
      });
    });
    el.replaceChildren(...out);
  });
  document.querySelectorAll('#journal-form').forEach((form) => form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = new FormData(form); const v = (k) => String(f.get(k) || '').trim();
    if (!v('title')) return;
    const old = (dash.data('journals').data || []).find((r) => String(r.title).toLowerCase() === v('title').toLowerCase());
    const row = old ? plain(old) : plain({ kind: v('stage') === 'Review to write' ? 'review' : 'author' });
    ['title', 'journal', 'ref', 'needed', 'withWhom'].forEach((k) => { if (v(k)) row[k] = v(k); });
    row.stage = v('stage'); row.due = /^\d{4}-\d{2}-\d{2}$/.test(v('due')) ? v('due') : '';
    row.latest = `${shortLabel(today())}: ${old ? 'updated' : 'added'} by you`;
    if (await saveJournal(old && old.id, row)) form.querySelectorAll('input').forEach((i) => { i.value = ''; });
  }));

  // ---------- conferences ----------
  dash.draw('conf', (el) => {
    const s = dash.data('conferences');
    if (s.status === 'loading') { el.replaceChildren(); return; }
    const rows = (s.status === 'ok' ? s.data : []).slice().sort((a, b) => String(a.due || '9999').localeCompare(String(b.due || '9999')));
    if (!rows.length) {
      const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 6; td.className = 'vk-m';
      td.textContent = 'No conferences yet. Add the first one with the form below.'; tr.appendChild(td); el.replaceChildren(tr); return;
    }
    const now = today();
    el.replaceChildren(...rows.map((r) => {
      const tr = document.createElement('tr'); tr.dataset.key = r.id;
      const cell = (v) => { const td = document.createElement('td'); td.textContent = v || '—'; return td; };
      const left = r.due && /^\d{4}-\d{2}-\d{2}$/.test(r.due) ? diff(now, r.due) : null;
      const tdL = document.createElement('td');
      if (left === null) tdL.textContent = '—';
      else { const chip = document.createElement('span'); chip.className = 'vk-chip ' + (left < 0 ? '' : left <= 7 ? 'vk-urg-bad' : left <= 21 ? 'vk-urg-warn' : 'vk-urg-ok'); chip.textContent = left < 0 ? 'passed' : left === 0 ? 'today' : left === 1 ? 'tomorrow' : `${left} days`; tdL.appendChild(chip); }
      const tdX = document.createElement('td');
      const bx = document.createElement('button'); bx.type = 'button'; bx.className = 'vk-btn vk-btn-ghost'; bx.textContent = 'Remove';
      bx.setAttribute('aria-label', 'Remove ' + (r.name || 'row'));
      bx.addEventListener('click', async () => {
        let ok = true;
        try { const { db, id } = await me(); await db.doc(`data/users/${id}/tracker/conferences/${r.id}`).delete(); } catch { ok = false; }
        document.querySelectorAll('#conf-unsaved').forEach((p) => { p.hidden = ok; });
      });
      tdX.appendChild(bx);
      tr.append(cell(r.name), cell(r.role), cell(r.next), cell(r.due ? dayLabel(r.due) : ''), tdL, tdX);
      return tr;
    }));
  });

  document.querySelectorAll('#conf-form').forEach((form) => {
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = new FormData(form);
      const name = String(f.get('name') || '').trim();
      if (!name) return;
      const due = String(f.get('due') || '');
      const row = { name, role: String(f.get('role') || '').trim(), next: String(f.get('next') || '').trim(), due: /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : '' };
      const existing = (dash.data('conferences').data || []).find((r) => String(r.name).toLowerCase() === name.toLowerCase());
      let ok = true;
      try {
        const { db, id } = await me();
        if (existing) await db.doc(`data/users/${id}/tracker/conferences/${existing.id}`).set(row);
        else await db.collection(`data/users/${id}/tracker/conferences`).add(row);
      } catch { ok = false; }
      document.querySelectorAll('#conf-unsaved').forEach((p) => { p.hidden = ok; });
      if (ok) form.querySelectorAll('input').forEach((i) => { i.value = ''; });
    });
  });

  // =====================================================================
  // Sky: the briefing, the day dial, the quotes and the command bar
  // =====================================================================
  const hm24 = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const stamp2 = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const nowMins = () => { const [h, m] = hm24.format(new Date()).split(':'); return +h * 60 + +m; };
  const clock = (m) => { const h = Math.floor(m / 60) % 24, r = m % 60; return `${h % 12 || 12}${r ? ':' + String(r).padStart(2, '0') : ''} ${h < 12 ? 'am' : 'pm'}`; };
  const evs = () => dash.data('events').data || [];
  const onDay = (k) => evs().filter((e) => !e.leave && e.day <= k && e.lastDay >= k);
  const tickedSet = () => new Set(dash.data('done').data.map((r) => r.id));

  // Two sets a day: from 6 am and from 5 pm, India time.
  function slot() { const m = nowMins(), k = today(), d = Math.round(ms(k) / 864e5); if (m < 360) return { n: (d - 1) * 2 + 1, eve: true }; return m >= 1020 ? { n: d * 2 + 1, eve: true } : { n: d * 2, eve: false }; }
  const pick = (kind) => { const l = SKY.quotes[kind]; return l[slot().n % l.length]; };
  dash.draw('skyDate', (el) => { el.textContent = longDay(today()); });
  dash.draw('quoteMorning', (el) => { const q = pick('morning'); el.replaceChildren(mk('span', 'sky-label', slot().eve ? 'Evening quote' : 'Morning quote'), mk('blockquote', '', q.q), mk('cite', '', q.by)); });
  dash.draw('quoteStrategy', (el) => { const q = pick('strategy'), p = mk('p', 'sky-do'); p.append(mk('b', '', 'Put it to work: '), q.do); el.replaceChildren(mk('span', 'sky-label', 'Deep strategy'), mk('blockquote', '', q.q), mk('cite', '', q.by), p); });
  dash.draw('quoteLead', (el) => { const q = pick('leadership'); el.replaceChildren(mk('span', 'sky-label', 'Leadership'), mk('blockquote', '', q.q), mk('cite', '', q.by)); });

  // ---------- the day dial ----------
  dash.draw('dial', (el) => {
    const W = 320, R = W / 2, now = nowMins(), k = today();
    const its = onDay(k).filter((e) => !e.allDay), dl = onDay(k).filter((e) => e.allDay);
    const a = (m) => (m / 1440) * 2 * Math.PI;
    const svg = d3.create('svg').attr('viewBox', [-R, -R, W, W]).attr('role', 'img').attr('aria-label', `Your day as a 24-hour dial. ${its.length ? its.map((e) => `${e.name}, ${e.time} to ${e.timeEnd}`).join('; ') : 'No timed items today.'}`);
    svg.append('circle').attr('r', R - 34).attr('class', 'sky-track');
    d3.range(96).forEach((i) => { const big = i % 12 === 0, t = a(i * 15), r1 = R - 14, r0 = r1 - (big ? 10 : i % 4 === 0 ? 6 : 3); svg.append('line').attr('x1', Math.sin(t) * r0).attr('y1', -Math.cos(t) * r0).attr('x2', Math.sin(t) * r1).attr('y2', -Math.cos(t) * r1).attr('class', i * 15 <= now ? 'sky-tick sky-past' : 'sky-tick'); });
    [0, 6, 12, 18].forEach((h) => { const t = a(h * 60), r = R - 70; svg.append('text').attr('x', Math.sin(t) * r).attr('y', -Math.cos(t) * r + 5).attr('text-anchor', 'middle').attr('class', 'sky-hour').text(h === 0 ? '12 am' : h === 12 ? '12 pm' : h < 12 ? `${h} am` : `${h - 12} pm`); });
    const arc = d3.arc().innerRadius(R - 52).outerRadius(R - 30).cornerRadius(4);
    its.forEach((e) => svg.append('path').attr('d', arc({ startAngle: a(e.from), endAngle: a(Math.max(e.to, e.from + 12)) })).style('fill', col(e.cat)).style('opacity', e.to < now ? 0.45 : 1).append('title').text(`${e.name}, ${e.time} – ${e.timeEnd}`));
    const t = a(now); svg.append('line').attr('x1', Math.sin(t) * (R - 60)).attr('y1', -Math.cos(t) * (R - 60)).attr('x2', Math.sin(t) * (R - 10)).attr('y2', -Math.cos(t) * (R - 10)).attr('class', 'sky-hand');
    svg.append('text').attr('class', 'sky-clock').attr('text-anchor', 'middle').attr('y', 2).text(clock(now));
    const cur = its.find((e) => e.from <= now && e.to > now), nx = its.filter((e) => e.from > now).sort((x, y) => x.from - y.from)[0];
    svg.append('text').attr('class', 'sky-mid').attr('text-anchor', 'middle').attr('y', 28).text(cur ? `busy until ${clock(Math.round(cur.to))}` : nx ? `free until ${clock(nx.from)}` : its.length ? 'nothing more today' : 'no timed items');
    if (dl.length) svg.append('text').attr('class', 'sky-mid').attr('text-anchor', 'middle').attr('y', 48).text(`${dl.length} all-day item${dl.length > 1 ? 's' : ''}`);
    el.replaceChildren(svg.node());
  });
  setInterval(() => { dash.draw('dial'); }, 60000);

  // ---------- briefing ----------
  function ruleBrief() {
    const now = today(), tk = tickedSet();
    const due = [...evs().filter((e) => e.deadline && e.day >= now && !tk.has(e.id)).map((e) => ({ what: e.name, day: e.day, why: 'A deadline on your calendar.' })),
      ...dash.data('milestones').data.filter((r) => r.day >= now).map((r) => ({ what: r.name, day: r.day, why: r.engagement }))].sort((a, b) => a.day.localeCompare(b.day)).slice(0, 3);
    return { headline: due.length ? `${due[0].what} comes first, ${left(diff(now, due[0].day))}.` : 'Nothing is due. A good day for deep work.', first: due.map((d) => ({ what: d.what, why: d.why, when: `${dayLabel(d.day)}, ${left(diff(now, d.day))}` })), watch: [], replies: [] };
  }
  const aged = () => { const t = dash.at('brief'); return t ? (Date.now() - new Date(t)) / 36e5 : 1e9; };
  const brief = () => { const b = dash.data('brief').data; return b && aged() < 26 ? b : ruleBrief(); };
  dash.draw('brief', (el) => {
    const b = brief(), written = dash.data('brief').data && aged() < 26;
    const out = [mk('p', 'sky-head', b.headline)];
    const ol = mk('ol', 'sky-first'); (b.first || []).forEach((f) => { const li = mk('li'), d = mk('div'); d.append(mk('b', '', f.what), mk('span', '', f.why)); li.append(d, mk('em', '', f.when)); ol.append(li); });
    if (ol.children.length) out.push(mk('h3', 'sky-label', 'Do these first'), ol);
    const two = mk('div', 'sky-cols');
    [['Watch out', (b.watch || []).map((w) => [w, ''])], ['Waiting for your reply', (b.replies || []).map((r) => [r.who, r.what])]].forEach(([h, l]) => { if (!l.length) return; const d = mk('div'), u = mk('ul', 'sky-ul'); l.forEach(([x, y]) => { const li = mk('li'); if (y) li.append(mk('b', '', x + ': '), y); else li.textContent = x; u.append(li); }); d.append(mk('h3', 'sky-label', h), u); two.append(d); });
    if (two.children.length) out.push(two);
    out.push(mk('p', 'vk-sub', written ? `Written by Sky on ${stamp2.format(new Date(dash.at('brief')))} IST, from your calendar, @@21@@ inbox and lists.` : 'Sky’s last written briefing is over a day old, so this one comes straight from your deadlines.'));
    el.replaceChildren(...out);
  });
  const spoken = () => { const b = brief(), q = pick('morning'); return [`Welcome, Professor. It is ${clock(nowMins())}.`, b.headline, ...(b.first || []).map((f, i) => `${['First', 'Second', 'Third', 'Then'][Math.min(i, 3)]}: ${f.what}. ${f.when}. ${f.why}`), (b.watch || []).length ? 'Watch out. ' + b.watch.join(' ') : '', (b.replies || []).length ? `${b.replies.length} people are waiting for your reply: ${b.replies.map((r) => r.who).join(', ')}.` : '', `A thought for now. ${q.q}`].filter(Boolean); };
  const synth = window.speechSynthesis;
  const sayBtn = document.getElementById('sky-say');
  function stopTalk() { if (synth) synth.cancel(); sayBtn.textContent = 'Read it to me'; sayBtn.setAttribute('aria-pressed', 'false'); }
  function talk(lines) { if (!synth) return; synth.cancel(); const v = synth.getVoices(), voice = v.find((x) => /en-IN/i.test(x.lang)) || v.find((x) => /^en/i.test(x.lang)); sayBtn.textContent = 'Stop'; sayBtn.setAttribute('aria-pressed', 'true'); lines.forEach((t, i) => { const u = new SpeechSynthesisUtterance(t); if (voice) { u.voice = voice; u.lang = voice.lang; } if (i === lines.length - 1) u.onend = stopTalk; synth.speak(u); }); }
  if (!synth) sayBtn.hidden = true;
  sayBtn.addEventListener('click', () => (sayBtn.getAttribute('aria-pressed') === 'true' ? stopTalk() : talk(spoken())));

  // ---------- command bar ----------
  const ans = document.getElementById('sky-answer'), ask = document.getElementById('sky-input');
  const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'], MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  function dayIn(q) {
    const now = today(); if (/\btoday|tonight\b/.test(q)) return now; if (/\btomorrow\b/.test(q)) return addDays(now, 1);
    const w = DAYS.findIndex((d) => new RegExp(`\\b${d}\\b`).test(q)); if (w >= 0) return addDays(now, (w - new Date(ms(now)).getUTCDay() + 7) % 7);
    const m = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/.exec(q) || (/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})\b/.exec(q) || []).slice(0, 3);
    if (m && m.length === 3) { const num = /\d/.test(m[1]) ? +m[1] : +m[2], mo = MON.indexOf(/\d/.test(m[1]) ? m[2] : m[1]) + 1; let y = +now.slice(0, 4); const f = (yy) => `${yy}-${String(mo).padStart(2, '0')}-${String(num).padStart(2, '0')}`; if (num < 1 || num > 31) return null; return f(y) < addDays(now, -30) ? f(y + 1) : f(y); }
    return null;
  }
  const line = (a, b) => [a, b];
  const evLine = (e, withDay) => line(e.name, [withDay ? dayLabel(e.day) : '', e.allDay ? (e.deadline ? 'deadline' : 'all day') : `${e.time} – ${e.timeEnd}`, e.cat].filter(Boolean).join(' · '));
  function free(k) { const from = k === today() ? Math.max(570, Math.ceil(nowMins() / 30) * 30) : 570, end = 1080, b = onDay(k).filter((e) => !e.allDay).sort((x, y) => x.from - y.from); let t = from; const out = []; b.forEach((e) => { if (e.from - t >= 45 && t < end) out.push([t, Math.min(e.from, end)]); t = Math.max(t, e.to); }); if (end - t >= 45) out.push([t, end]); return out; }
  const dues = (n) => { const now = today(), tk = tickedSet(); return [...evs().filter((e) => e.deadline && !tk.has(e.id)).map((e) => ({ name: e.name, day: e.day, cat: e.cat })), ...dash.data('milestones').data.map((r) => ({ name: r.name, day: r.day, cat: r.cat }))].filter((r) => r.day >= now && diff(now, r.day) <= n).sort((a, b) => a.day.localeCompare(b.day)); };
  const TABS = [['calendar', /calendar/], ['canvas', /canvas|all engagements|timeline/], ['@@23@@', /\b@@23@@\b/], ['@@14@@', /@@14@@|\b@@24@@\b|\b@@19@@\b|@@15@@/], ['research', /research|papers|journals/], ['personal', /personal|interests/], ['overview', /overview|charts/], ['today', /briefing|home/]];
  function answer(raw) {
    const q = raw.toLowerCase().trim(), k = dayIn(q);
    if (/^(open|show|go to)\b/.test(q) && !k) { const t = TABS.find((x) => x[1].test(q)); if (t) { openTab(t[0]); return { t: `Opened ${document.getElementById('tab-' + t[0]).textContent}.`, l: [] }; } }
    const dn = /^(?:mark |tick )?(?:done|finished|completed?)[: ]+(.+)$/.exec(q) || /^(?:mark|tick) (.+?) (?:as )?(?:done|off)$/.exec(q);
    if (dn) { const hit = evs().filter((e) => e.title.toLowerCase().includes(dn[1]) && Math.abs(diff(today(), e.day)) <= 14 && !tickedSet().has(e.id)); if (hit.length === 1) { setDone(hit[0].id, true); return { t: `Ticked off: ${hit[0].name}.`, l: [] }; } return { t: hit.length ? 'More than one item matches. Say a little more of the title.' : 'No open calendar item within two weeks has those words.', l: hit.slice(0, 6).map((e) => evLine(e, true)) }; }
    if (/\bbrief/.test(q)) { talk(spoken()); return { t: brief().headline, l: (brief().first || []).map((f) => line(f.what, f.when)) }; }
    if (/\bfree\b|\bgaps?\b|\bopen slots?\b/.test(q)) { const ks = k ? [k] : [0, 1, 2, 3].map((n) => addDays(today(), n)); return { t: 'Free stretches of 45 minutes or more, between 9:30 am and 6 pm. Your classes count only once they are on the calendar.', l: ks.map((d) => line(dayLabel(d), free(d).map(([a, b]) => `${clock(a)} – ${clock(b)}`).join(', ') || 'none')) }; }
    if (/\bpapers?\b|\bjournals?\b|\brevisions?\b|\breviews?\b/.test(q)) { const r = dash.data('journals').data.filter((j) => ['Revision due', 'Review to write', 'New data needed'].includes(j.stage)).sort((a, b) => String(a.due || '9').localeCompare(String(b.due || '9'))); return { t: `${r.length} papers and reviews need you.`, l: r.map((j) => line(j.title, [j.stage, j.due ? `${dayLabel(j.due)}, ${left(diff(today(), j.due))}` : 'no date given', j.needed].filter(Boolean).join(' · '))) }; }
    if (/\bdue\b|deadline/.test(q) && !k) { const n = /month/.test(q) ? 30 : /fortnight|two weeks/.test(q) ? 14 : 7, r = dues(n); return { t: r.length ? `${r.length} due in the next ${n} days.` : `Nothing is due in the next ${n} days.`, l: r.map((d) => line(d.name, `${dayLabel(d.day)}, ${left(diff(today(), d.day))} · ${d.cat}`)) }; }
    if (/\bnext\b|\bnow\b/.test(q) && !k) { const m = nowMins(), n = today(), tk = tickedSet(), r = evs().filter((e) => !e.leave && !tk.has(e.id) && (e.day > n || (e.day === n && (e.allDay || e.to > m)))).sort(byTime).slice(0, 4); return { t: r.length ? `Next: ${r[0].name}.` : 'Nothing ahead on your calendar.', l: r.map((e) => evLine(e, true)) }; }
    if (/\bweek\b/.test(q) && !k) { const n = today(), r = evs().filter((e) => !e.leave && e.day >= n && diff(n, e.day) < 7).sort(byTime); return { t: `${r.length} items in the next 7 days.`, l: r.map((e) => evLine(e, true)) }; }
    if (k) { const r = onDay(k).sort(byTime), s = dash.data('milestones').data.filter((x) => x.day === k); return { t: `${dayLabel(k)}: ${r.length + s.length || 'nothing'} on your plan.`, l: [...r.map((e) => evLine(e)), ...s.map((x) => line(x.name, `milestone · ${x.engagement}`))] }; }
    const stop = new Set('what when where who is are the a an my of for about show find tell me with on in to do i have any and how'.split(' ')), words = q.replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter((w) => w.length > 1 && !stop.has(w));
    const has = (...f) => words.length && words.every((w) => f.join(' ').toLowerCase().includes(w));
    const l = [...dash.data('engagements').data.filter((g) => has(g.title, g.next, g.withWhom, g.match)).map((g) => line(g.title, [g.status, g.next, g.withWhom].filter(Boolean).join(' · '))),
      ...dash.data('journals').data.filter((j) => has(j.title, j.journal, j.ref, j.withWhom, j.latest)).map((j) => line(j.title, [j.stage, j.due ? 'due ' + dayLabel(j.due) : '', j.latest].filter(Boolean).join(' · '))),
      ...evs().filter((e) => has(e.title) && e.lastDay >= today()).sort(byTime).slice(0, 6).map((e) => evLine(e, true)),
      ...dash.data('inbox').data.filter((m) => has(m.subject, m.sender)).slice(0, 4).map((m) => line(m.subject, 'mail from ' + m.sender))];
    return { t: l.length ? `Found ${l.length} match${l.length > 1 ? 'es' : ''}.` : 'Nothing saved here answers that yet.', l: l.slice(0, 14), leave: raw };
  }
  function run(raw) {
    if (!raw.trim()) return;
    const r = answer(raw), out = [mk('p', 'sky-ans', r.t)];
    if (r.l.length) { const u = mk('ul', 'sky-res'); r.l.forEach(([a, b]) => { const li = mk('li'); li.append(mk('b', '', a), mk('span', '', b)); u.append(li); }); out.push(u); }
    if (r.leave) { const b = mk('button', 'sky-btn sky-ghost', 'Leave this for Sky to look into'); b.type = 'button'; b.addEventListener('click', async () => { b.disabled = true; try { const { db } = await me(); await db.collection('data/users/me/tracker/asks').add({ question: raw.trim().slice(0, 500), at: new Date().toISOString() }); b.replaceWith(mk('p', 'vk-sub', 'Saved. Sky answers at the next refresh, around 6:15 am or 5:15 pm.')); } catch { b.disabled = false; b.textContent = 'Not saved. Try again'; } }); out.push(b); }
    ans.replaceChildren(...out); ans.hidden = false;
  }
  document.getElementById('sky-form').addEventListener('submit', (ev) => { ev.preventDefault(); run(ask.value); });
  document.querySelectorAll('.sky-chip').forEach((b) => b.addEventListener('click', () => { ask.value = b.textContent; run(b.textContent); }));
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition, mic = document.getElementById('sky-mic');
  if (!SR) mic.hidden = true; else mic.addEventListener('click', () => { const r = new SR(); r.lang = 'en-IN'; mic.textContent = 'Listening…'; r.onresult = (e) => { ask.value = e.results[0][0].transcript; run(ask.value); }; r.onerror = () => { ans.replaceChildren(mk('p', 'sky-ans', 'I could not hear that. Check that this page may use the microphone.')); ans.hidden = false; }; r.onend = () => { mic.textContent = 'Speak'; }; r.start(); });
  dash.draw('asks', (el) => {
    const l = dash.data('asks').data.slice().sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 5); el.closest('section').classList.toggle('sky-none', !l.length);
    el.replaceChildren(...l.map((a) => { const li = mk('li'), x = mk('button', 'sky-x', 'Remove'); x.type = 'button'; x.setAttribute('aria-label', 'Remove question: ' + a.question); x.addEventListener('click', async () => { try { const { db } = await me(); await db.doc('data/users/me/tracker/asks/' + a.id).delete(); } catch { x.textContent = 'Try again'; } }); li.append(mk('b', '', a.question), mk('span', '', a.answer || 'Waiting for the next refresh.'), x); return li; }));
  });

  // ---------- refresh ----------
  dash.draw('refreshed', (el) => { const t = [dash.at('calendar'), dash.at('inbox')].filter(Boolean).sort()[0]; el.textContent = t ? `${stamp2.format(new Date(t))} IST` : 'not yet'; });
  document.querySelectorAll('#refresh-now').forEach((b) => b.addEventListener('click', async () => { b.disabled = true; try { await dash.refresh(); b.textContent = 'Up to date'; } catch { b.textContent = 'Could not load. Try again'; } b.disabled = false; setTimeout(() => { b.textContent = 'Load latest'; }, 4000); }));
  let seen = slot().n; document.addEventListener('visibilitychange', () => { if (!document.hidden) { dash.refresh().catch(() => {}); if (slot().n !== seen) { seen = slot().n; dash.all(); } } });
  dash.all();
})();
