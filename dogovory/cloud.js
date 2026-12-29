/* База и файлы страницы в Supabase. Даёт странице тот же интерфейс window.claude.use(...), что и в Claude.
   Таблица uchet(col, id, data, v), закрытое хранилище uchet. Доступ только у пользователей из uchet_members. */
(() => {
  const { url: BASE, key: KEY } = window.UCHET;
  const SS = 'uchet_session', COLS = ['contracts', 'payments', 'files', 'expenses', 'personal'];
  const $ = id => document.getElementById(id);
  // Вход хранится только в этой вкладке: сайт «Склад» живёт на том же адресе и не должен его видеть
  let ses = null; try { ses = JSON.parse(sessionStorage.getItem(SS)); } catch {}
  const keep = s => { ses = s; s ? sessionStorage.setItem(SS, JSON.stringify(s)) : sessionStorage.removeItem(SS); };
  const say = (code, message) => Object.assign(new Error(message), { code });

  // ---------- вход
  async function token(kind, body) {
    let r;
    try { r = await fetch(`${BASE}/auth/v1/token?grant_type=${kind}`, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
    catch { throw say('net', 'Нет связи с базой. Проверь интернет.'); }
    const j = await r.json().catch(() => ({}));
    if (r.status === 429) throw say('limit', 'Слишком много попыток, подожди несколько минут.');
    if (r.status >= 500) throw say('net', 'База сейчас не отвечает, попробуй ещё раз.');
    if (!r.ok) throw say('auth', 'Почта или пароль не подошли.');
    keep({ a: j.access_token, r: j.refresh_token, t: Date.now() + (j.expires_in - 60) * 1000 });
  }
  let fresh = null;
  const refresh = () => fresh ??= token('refresh_token', { refresh_token: ses.r }).finally(() => fresh = null);
  function gate(msg) {
    const d = $('gate');
    if (msg) $('gateMsg').textContent = msg;
    if (!d.open) d.showModal();
    return new Promise(done => {
      $('gateForm').onsubmit = async e => {
        e.preventDefault();
        const b = $('gateBtn'); b.disabled = true; $('gateMsg').textContent = 'Вхожу…';
        try {
          await token('password', { email: $('gateMail').value.trim(), password: $('gatePass').value });
          $('gatePass').value = ''; $('gateMsg').textContent = ''; d.close(); done();
        } catch (x) { $('gateMsg').textContent = x.message; }
        b.disabled = false;
      };
    });
  }
  let asking = null;
  const login = msg => asking ??= gate(msg).finally(() => asking = null);

  async function call(path, opt = {}, again) {
    if (!ses) await login();
    if (Date.now() > ses.t) try { await refresh(); } catch (e) { if (e.code !== 'auth') throw e; keep(null); await login('Вход устарел, войди ещё раз.'); }
    let r;
    try { r = await fetch(BASE + path, { ...opt, headers: { apikey: KEY, Authorization: 'Bearer ' + ses.a, ...opt.headers } }); }
    catch { throw say('net', 'Нет связи с базой. Проверь интернет.'); }
    if (r.status === 401 && !again) { ses.t = 0; return call(path, opt, true); }
    if (!r.ok) { const j = await r.json().catch(() => ({})); if (/^(PGRST205|42P01)$/.test(j.code)) throw say(j.code, 'База ещё не настроена: запусти настройку в Supabase.'); if (j.code === '42501' || /row-level/.test(j.message || '')) throw say(j.code, 'У этой почты нет доступа к данным.'); throw say(j.code || r.status, 'База ответила ошибкой: ' + (j.message || j.error || r.status)); }
    return r;
  }
  const json = async (path, method, body, prefer) => {
    const r = await call(path, { method, headers: { 'Content-Type': 'application/json', ...(prefer && { Prefer: prefer }) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await r.text(); return t ? JSON.parse(t) : null;
  };

  // ---------- записи
  const T = '/rest/v1/uchet', mem = {}, subs = {};
  for (const c of COLS) { mem[c] = new Map(); subs[c] = []; }
  const at = (c, id) => `${T}?col=eq.${encodeURIComponent(c)}&id=eq.${encodeURIComponent(id)}`;
  const snap = c => ({ docs: [...mem[c]].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([id, x]) => ({ id, exists: true, data: () => structuredClone(x.data) })) });
  const fire = c => subs[c].forEach(f => f(snap(c)));
  let line = Promise.resolve();                       // записи и чтение идут по очереди и не перебивают друг друга
  const turn = f => { const p = line.then(f); line = p.catch(() => {}); return p; };
  const one = async (c, id) => (await json(at(c, id) + '&select=data,v', 'GET'))[0] || null;
  const put = (c, id, row) => { row ? mem[c].set(id, row) : mem[c].delete(id); };

  function doc(path) {
    const [c, id] = path.split('/');
    return {
      set: data => turn(async () => {
        const [row] = await json(T + '?on_conflict=col,id&select=data,v', 'POST', [{ col: c, id, data }], 'resolution=merge-duplicates,return=representation');
        put(c, id, row); await links(); fire(c);
      }),
      // меняем только если запись с тех пор никто не поменял, иначе берём свежую и повторяем
      update: part => turn(async () => {
        let cur = mem[c].get(id) || await one(c, id);
        for (let n = 0; n < 4; n++) {
          if (!cur) throw say('gone', 'Этой записи уже нет, обнови страницу.');
          const [row] = await json(`${at(c, id)}&v=eq.${cur.v}&select=data,v`, 'PATCH', { data: { ...cur.data, ...part } }, 'return=representation');
          if (row) { put(c, id, row); await links(); fire(c); return; }
          cur = await one(c, id);
        }
        throw say('busy', 'Запись меняют в другом окне, попробуй ещё раз.');
      }),
      delete: () => turn(async () => { await json(at(c, id), 'DELETE'); put(c, id, null); fire(c); }),
    };
  }
  async function rows(select, extra = '') {
    const out = [];
    for (;;) { const p = await json(`${T}?select=${select}${extra}&order=col,id&limit=500&offset=${out.length}`, 'GET'); out.push(...p); if (p.length < 500) return out; }
  }
  let loaded = false;
  const pull = () => turn(async () => {
    const list = await rows(loaded ? 'col,id,v' : 'col,id,v,data'), seen = new Set(), hit = new Set();
    for (const x of list) {
      if (!mem[x.col]) continue; seen.add(x.col + '/' + x.id);
      if (mem[x.col].get(x.id)?.v === x.v) continue;
      const row = x.data ? x : await one(x.col, x.id); if (row) { put(x.col, x.id, { data: row.data, v: row.v }); hit.add(x.col); }
    }
    for (const c of COLS) for (const id of [...mem[c].keys()]) if (!seen.has(c + '/' + id)) { mem[c].delete(id); hit.add(c); }
    if (await links()) COLS.forEach(c => hit.add(c));
    const first = !loaded; loaded = true; for (const c of COLS) if (first || hit.has(c)) fire(c);
  });

  // ---------- файлы: хранилище закрытое, странице даём временные ссылки
  const B = '/storage/v1/object', url = {}; let signed = 0; const LIFE = 12 * 3600;
  window.siteFile = id => url[id] || '';
  async function links() {
    const ids = new Set(); for (const { data: d } of mem.files.values()) d.asset && ids.add(d.asset);
    for (const { data: d } of mem.contracts.values()) { d.logo && ids.add(d.logo); d.planSrc?.asset && ids.add(d.planSrc.asset); }
    const old = Date.now() - signed > LIFE * 500, need = [...ids].filter(i => old || !(i in url)); if (!need.length) return false;
    const got = await json(`${B}/sign/uchet`, 'POST', { expiresIn: LIFE, paths: need });
    for (const x of got) url[x.path] = x.signedURL ? `${BASE}/storage/v1${x.signedURL}` : '';
    if (old) signed = Date.now(); return true;
  }
  const upload = (id, blob) => call(`${B}/uchet/${id}`, { method: 'POST', headers: { 'Content-Type': blob.type || 'application/octet-stream', 'x-upsert': 'true' }, body: blob });
  const assets = {
    async upload(blob) { const id = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join(''); await upload(id, blob); return { id }; },
    async delete(id) { await call(`${B}/uchet/${id}`, { method: 'DELETE' }); delete url[id]; },
  };
  const save = (filename, blob) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); };

  // ---------- копия всех данных одним файлом
  const b64 = async blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1] || ''); r.onerror = no; r.readAsDataURL(blob); });
  async function backup(say) {
    await pull(); const docs = {}; for (const c of COLS) docs[c] = Object.fromEntries([...mem[c]].map(([id, x]) => [id, x.data]));
    const ids = Object.keys(url), files = []; let n = 0;
    for (const id of ids) { say(`Собираю файлы: ${++n} из ${ids.length}`); const r = await fetch(url[id]).catch(() => null); if (!r?.ok) throw say2(`Файл ${n} не скачался, копия не создана. Попробуй ещё раз.`); const b = await r.blob(); files.push({ id, type: b.type, b64: await b64(b) }); }
    save(`Договоры_копия_${new Date().toLocaleDateString('sv')}.json`, new Blob([JSON.stringify({ uchet: 1, docs, files })], { type: 'application/json' }));
    return `Копия скачана: файлов ${files.length}`;
  }
  const say2 = m => say('copy', m);
  async function restore(file, say) {
    let j; try { j = JSON.parse(await file.text()); } catch {} if (j?.uchet !== 1) throw say2('Это не файл копии.');
    await pull(); const add = [];
    for (const c of COLS) for (const [id, data] of Object.entries(j.docs[c] || {})) if (!mem[c].has(id)) add.push({ col: c, id, data });
    if (!add.length) return 'Всё из этой копии уже есть в базе, ничего не добавлено.';
    const text = JSON.stringify(add), fs = j.files.filter(f => /^[\w.-]+$/.test(f.id) && text.includes(f.id)); let n = 0;
    for (const f of fs) { say(`Загружаю файлы: ${++n} из ${fs.length}`); await upload(f.id, await (await fetch(`data:${f.type};base64,${f.b64}`)).blob()); }
    say('Записываю данные…'); await json(T, 'POST', add, 'return=minimal'); await pull();
    return `Перенесено записей: ${add.length}, файлов: ${fs.length}`;
  }

  // ---------- низ страницы
  addEventListener('DOMContentLoaded', () => {
    const msg = t => $('siteMsg').textContent = t, busy = f => async (...a) => { const L = document.querySelectorAll('#site button'); L.forEach(b => b.disabled = true); try { msg(await f(...a) || ''); } catch (e) { msg(e.message); } L.forEach(b => b.disabled = false); };
    $('bCopy').onclick = busy(() => backup(msg));
    $('bBack').onclick = () => $('fBack').click();
    $('fBack').onchange = busy(async e => { const f = e.target.files[0]; e.target.value = ''; return f ? restore(f, msg) : ''; });
    $('bOut').onclick = async () => { try { await call('/auth/v1/logout?scope=local', { method: 'POST' }); } catch {} keep(null); location.reload(); };
    $('gate').addEventListener('cancel', e => e.preventDefault());
  });

  let started = null;
  const start = () => started ??= (async () => {
    if (!ses) await login();
    const poll = () => document.hidden || pull().catch(e => console.warn(e.message));
    setInterval(poll, 20000); addEventListener('visibilitychange', poll); addEventListener('focus', poll);
    return { doc, collection: c => ({ onSnapshot: (f, bad) => { subs[c].push(f); if (loaded) f(snap(c)); else first ??= pull().catch(e => { $('siteMsg').textContent = e.message; bad?.(e); }); } }) };
  })();
  let first = null;
  const caps = { db: start, assets: async () => assets, downloads: async () => ({ save: async ({ filename, data }) => { save(filename, data); return { status: 'saved' }; } }), sample: async () => null };
  window.claude = { use: n => caps[n]?.() ?? Promise.resolve(null) };
})();
