'use strict';
{
  const API = 'https://api.themoviedb.org/3';
  const IMG = 'https://image.tmdb.org/t/p/';
  const REGION = 'BR';
  const $ = (s) => document.querySelector(s);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const DAY = 864e5;

  // ---------- armazenamento no navegador ----------
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('rbx:' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem('rbx:' + k, JSON.stringify(v)); } catch { /* cheio ou bloqueado */ } },
  };
  const state = {
    key: LS.get('key', ''),
    provider: LS.get('provider', null), // {id, name, logo}
    lb: LS.get('lb', null), // {ratings, watched, watchlist, at}
  };
  // search: nome|ano -> {id, g}; prov: id -> onde assistir; meta: id -> gêneros, diretores, elenco, ano
  const cache = { search: LS.get('search', {}), prov: LS.get('prov', {}), meta: LS.get('meta', {}) };
  let saveT;
  const saveCache = () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => { LS.set('search', cache.search); LS.set('prov', cache.prov); LS.set('meta', cache.meta); }, 400);
  };

  // ---------- utilidades ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  const yearOf = (d) => (d ? parseInt(String(d).slice(0, 4), 10) || null : null);
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const stars = (r) => '★'.repeat(Math.floor(r)) + (r % 1 ? '½' : '');
  const msg = (el, text, err) => { el.textContent = text || ''; el.classList.toggle('err', !!err); };
  const listNames = (a) => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' e ' + a[a.length - 1]);

  async function pool(items, n, fn) {
    const out = new Array(items.length);
    let i = 0;
    const worker = async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } };
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
    return out;
  }

  // ---------- TMDB ----------
  async function tmdb(path, params = {}) {
    const url = new URL(API + path);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
    const headers = { accept: 'application/json' };
    const key = state.key.trim();
    if (!key) throw new Error('Falta a chave do TMDB (passo 1).');
    if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;
    else url.searchParams.set('api_key', key);
    for (let attempt = 0; attempt < 4; attempt++) {
      let r;
      try { r = await fetch(url, { headers }); } catch { await sleep(800); continue; }
      if (r.status === 429) { await sleep(1000 * (attempt + 1)); continue; }
      if (r.status === 401) throw new Error('O TMDB não aceitou a chave. Confira o passo 1.');
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('O TMDB está com problema agora. Tente de novo em instantes.');
      return r.json();
    }
    throw new Error('Não consegui falar com o TMDB. Confira sua internet e tente de novo.');
  }

  // Filme do Letterboxd (nome + ano) -> filme do TMDB
  async function resolve(item) {
    const k = norm(item.name) + '|' + (item.year || '');
    if (k in cache.search) return cache.search[k];
    const tries = item.year ? [{ primary_release_year: item.year }, { year: item.year }, {}] : [{}];
    let found = null;
    for (const extra of tries) {
      const d = await tmdb('/search/movie', { query: item.name, include_adult: 'false', language: 'en-US', ...extra });
      const res = d?.results || [];
      if (!res.length) continue;
      const n = norm(item.name);
      const best = res.find((m) => norm(m.title) === n || norm(m.original_title) === n) || res[0];
      found = { id: best.id, g: best.genre_ids || [] };
      break;
    }
    cache.search[k] = found || 0;
    saveCache();
    return found;
  }

  // Gêneros, diretores, 5 primeiros atores e ano de um filme
  async function metaOf(id) {
    if (cache.meta[id]) return cache.meta[id];
    const d = await tmdb(`/movie/${id}`, { append_to_response: 'credits', language: 'en-US' });
    if (!d) return null;
    const v = {
      g: (d.genres || []).map((g) => g.id),
      d: (d.credits?.crew || []).filter((c) => c.job === 'Director').slice(0, 3).map((c) => [c.id, c.name]),
      a: (d.credits?.cast || []).slice(0, 5).map((c) => [c.id, c.name]),
      y: yearOf(d.release_date),
    };
    cache.meta[id] = v;
    saveCache();
    return v;
  }

  // Onde o filme está disponível no Brasil (guardado por 3 dias)
  async function providersOf(id) {
    const c = cache.prov[id];
    if (c && Date.now() - c.t < 3 * DAY) return c;
    const d = await tmdb(`/movie/${id}/watch/providers`);
    const r = d?.results?.[REGION];
    const ids = r ? [...(r.flatrate || []), ...(r.free || []), ...(r.ads || [])].map((p) => p.provider_id) : [];
    const v = { t: Date.now(), ids: [...new Set(ids)], link: r?.link || '' };
    cache.prov[id] = v;
    saveCache();
    return v;
  }
  const isOnProvider = async (id) => (await providersOf(id)).ids.includes(state.provider.id);

  // ---------- importação do Letterboxd ----------
  function rowsFrom(text, withRating) {
    const { data } = Papa.parse(text.replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true });
    return data.filter((r) => r.Name).map((r) => {
      const o = { name: r.Name.trim(), year: parseInt(r.Year, 10) || null, date: r.Date || '' };
      if (withRating) o.rating = parseFloat(r.Rating) || 0;
      return o;
    });
  }

  async function importFiles(files) {
    const texts = {};
    for (const f of files) {
      if (/\.zip$/i.test(f.name)) {
        const zip = await JSZip.loadAsync(f);
        for (const want of ['ratings.csv', 'watched.csv', 'watchlist.csv']) {
          // usa o arquivo da raiz do ZIP (ignora pastas como deleted/ e lists/)
          const entry = zip.file(want) || Object.values(zip.files)
            .filter((e) => !e.dir && e.name.split('/').pop() === want)
            .sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0];
          if (entry && !texts[want]) texts[want] = await entry.async('string');
        }
      } else {
        texts[f.name.toLowerCase()] = await f.text();
      }
    }
    if (!texts['ratings.csv'] && !texts['watched.csv'] && !texts['watchlist.csv']) {
      throw new Error('Esse arquivo não parece ser a exportação do Letterboxd. Envie o .zip que o Letterboxd gera.');
    }
    const prev = state.lb || {};
    const lb = {
      ratings: texts['ratings.csv'] ? rowsFrom(texts['ratings.csv'], true).filter((r) => r.rating > 0) : prev.ratings || [],
      watched: texts['watched.csv'] ? rowsFrom(texts['watched.csv']) : prev.watched || [],
      watchlist: texts['watchlist.csv'] ? rowsFrom(texts['watchlist.csv']) : prev.watchlist || [],
      at: Date.now(),
    };
    state.lb = lb;
    LS.set('lb', lb);
  }

  // ---------- filmes já vistos ----------
  let seenKeys = new Set();
  let seenIds = new Set();
  let listKeys = new Set();
  function buildSeen() {
    const seen = [...(state.lb?.watched || []), ...(state.lb?.ratings || [])];
    seenKeys = new Set(seen.map((r) => norm(r.name) + '|' + r.year));
    listKeys = new Set((state.lb?.watchlist || []).map((r) => norm(r.name) + '|' + r.year));
    seenIds = new Set();
    for (const r of seen) {
      const c = cache.search[norm(r.name) + '|' + (r.year || '')];
      if (c) seenIds.add(c.id);
    }
  }
  // compara nome + ano (aceita 1 ano de diferença, que às vezes muda entre sites)
  const matches = (set, m) => {
    const y = yearOf(m.release_date);
    for (const t of [m.title, m.original_title]) {
      const n = norm(t);
      for (const yy of [y, y - 1, y + 1]) if (set.has(n + '|' + yy)) return true;
    }
    return false;
  };
  const isSeen = (m) => seenIds.has(m.id) || matches(seenKeys, m);

  // ---------- as três recomendações ----------
  const rec = {
    watchlist: { list: [], i: -1, total: 0 },
    trending: { list: [], i: -1 },
    foryou: { list: [], ranked: [], i: -1, scanned: 0 },
  };

  async function buildWatchlist(progress) {
    const wl = state.lb?.watchlist || [];
    const found = [];
    let done = 0;
    await pool(wl, 6, async (item) => {
      const m = await resolve(item);
      if (m && !seenIds.has(m.id) && await isOnProvider(m.id)) found.push({ id: m.id });
      progress(`Olhando sua watchlist: ${++done} de ${wl.length}…`);
    });
    rec.watchlist = { list: shuffle(found), i: -1, total: wl.length };
  }

  const discover = (extra, pages) => Promise.all(pages.map((page) => tmdb('/discover/movie', {
    with_watch_providers: state.provider.id,
    watch_region: REGION,
    with_watch_monetization_types: 'flatrate|free|ads',
    include_adult: 'false',
    language: 'en-US',
    page,
    ...extra,
  }))).then((ps) => ps.flatMap((p) => p?.results || []));

  async function buildTrending() {
    const all = await discover({ sort_by: 'popularity.desc' }, [1, 2, 3]);
    rec.trending = { list: all.map((m, k) => ({ ...m, rank: k + 1 })).filter((m) => !isSeen(m)), i: -1 };
  }

  // Perfil de gosto: cada nota soma (nota - 3). 5★ = +2, 4★ = +1, 3★ = 0, 2★ = -1, ½★ = -2,5
  function buildProfile(rated) {
    const p = { g: {}, d: {}, a: {}, dec: {}, src: { d: {}, a: {} } };
    const add = (obj, k, w) => { obj[k] = (obj[k] || 0) + w; };
    for (const { r, meta } of rated) {
      const w = r.rating - 3;
      if (!w) continue;
      for (const g of meta.g) add(p.g, g, w);
      if (meta.y) add(p.dec, Math.floor(meta.y / 10) * 10, w);
      for (const [id, name] of meta.d) { add(p.d, id, w); (p.src.d[id] ||= { name, films: [] }).films.push(r); }
      for (const [id, name] of meta.a) { add(p.a, id, w); (p.src.a[id] ||= { name, films: [] }).films.push(r); }
    }
    const maxAbs = (o) => Math.max(1, ...Object.values(o).map(Math.abs));
    p.maxG = maxAbs(p.g);
    p.maxDec = maxAbs(p.dec);
    return p;
  }

  const clip = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  // Nota de "combina com você" a partir de gêneros, década, diretores e atores
  function affinity(p, genres, meta) {
    const gs = meta?.g || genres || [];
    const parts = {
      g: gs.length ? gs.reduce((s, g) => s + (p.g[g] || 0), 0) / gs.length / p.maxG : 0,
      dec: meta?.y ? (p.dec[Math.floor(meta.y / 10) * 10] || 0) / p.maxDec : 0,
      d: meta ? clip(meta.d.reduce((s, [id]) => s + (p.d[id] || 0), 0) / 2, -2, 2) : 0,
      a: meta ? clip(meta.a.reduce((s, [id]) => s + (p.a[id] || 0), 0) / 4, -1.5, 1.5) : 0,
    };
    return { parts, total: 1.2 * parts.g + 0.6 * parts.dec + 0.9 * parts.d + 0.6 * parts.a };
  }

  async function buildForYou(progress) {
    const ratings = state.lb?.ratings || [];
    if (!ratings.length) { rec.foryou = { list: [], ranked: [], i: -1, scanned: 0 }; return; }
    const recent = (a, b) => String(b.date).localeCompare(String(a.date));
    const liked = ratings.filter((r) => r.rating >= 3.5).sort((a, b) => b.rating - a.rating || recent(a, b)).slice(0, 40);
    const disliked = ratings.filter((r) => r.rating <= 2.5).sort((a, b) => a.rating - b.rating || recent(a, b)).slice(0, 25);

    // 1) Entender seu gosto
    let done = 0;
    const toRead = [...liked, ...disliked];
    const rated = (await pool(toRead, 6, async (r) => {
      const m = await resolve(r);
      const meta = m && await metaOf(m.id);
      progress(`Entendendo seu gosto: ${++done} de ${toRead.length}…`);
      return meta ? { r, m, meta } : null;
    })).filter(Boolean);
    buildSeen();
    const p = buildProfile(rated);

    // 2) Juntar candidatos
    const cands = new Map();
    const add = (m) => {
      if (!cands.has(m.id)) cands.set(m.id, { m, rec: 0, because: [], avail: false });
      return cands.get(m.id);
    };
    const seeds = rated.filter((x) => x.r.rating >= 4).slice(0, 25);
    done = 0;
    await pool(seeds, 5, async ({ r, m }) => {
      const d = await tmdb(`/movie/${m.id}/recommendations`, { language: 'en-US', page: 1 });
      (d?.results || []).forEach((x, rank) => {
        const c = add(x);
        c.rec += (r.rating - 3) * (1 - rank / 40);
        c.because.push(r);
      });
      progress(`Buscando filmes parecidos: ${++done} de ${seeds.length}…`);
    });
    // bem avaliados no streaming escolhido, nos seus gêneros favoritos
    const topGenres = Object.entries(p.g).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([g]) => g);
    if (topGenres.length) {
      const found = await discover({ with_genres: topGenres.join('|'), sort_by: 'vote_average.desc', 'vote_count.gte': 400 }, [1, 2]);
      for (const x of found) add(x).avail = true;
    }

    // 3) Ordenar: primeiro uma nota rápida, depois a nota completa (com diretores e atores) para os melhores
    const quality = (m) => ((m.vote_average || 6) - 6.5) * 0.3;
    let list = [...cands.values()].filter((c) => !isSeen(c.m) && !matches(listKeys, c.m));
    for (const c of list) c.score = c.rec + affinity(p, c.m.genre_ids, null).total + quality(c.m);
    list.sort((a, b) => b.score - a.score);
    list = list.slice(0, 60);
    done = 0;
    await pool(list, 6, async (c) => {
      c.meta = await metaOf(c.m.id);
      c.aff = affinity(p, c.m.genre_ids, c.meta);
      c.fit = c.rec + c.aff.total; // quanto combina com você, sem contar a nota do público
      c.score = c.fit + quality(c.m);
      progress(`Escolhendo o melhor para você: ${++done} de ${list.length}…`);
    });
    list = list.filter((c) => c.fit > 0.4).sort((a, b) => b.score - a.score);
    rec.foryou = { ranked: list, list: [], i: -1, scanned: 0, profile: p };
  }

  // Próximo candidato "para você" que esteja no streaming escolhido
  async function nextForYou() {
    const f = rec.foryou;
    while (f.i + 1 >= f.list.length && f.scanned < f.ranked.length) {
      const batch = f.ranked.slice(f.scanned, f.scanned + 8);
      f.scanned += batch.length;
      const ok = await pool(batch, 8, async (c) => c.avail || await isOnProvider(c.m.id));
      batch.forEach((c, k) => { if (ok[k]) f.list.push(c); });
    }
    if (f.i + 1 >= f.list.length) return null;
    return f.list[++f.i];
  }

  // Uma frase explicando a escolha, a partir do motivo mais forte
  const genreNames = {};
  async function whyForYou(c) {
    const p = rec.foryou.profile;
    const best = (films) => [...new Map(films.map((r) => [r.name, r])).values()].sort((a, b) => b.rating - a.rating).slice(0, 2);
    const options = [];
    const dir = (c.meta?.d || []).map(([id]) => p.src.d[id] && { s: p.d[id], ...p.src.d[id] }).filter((x) => x && x.s > 0).sort((a, b) => b.s - a.s)[0];
    if (dir) {
      const fs = best(dir.films.filter((r) => r.rating >= 3.5));
      if (fs.length) options.push({ s: c.aff.parts.d * 0.9, t: `É de ${dir.name}, que dirigiu ${listNames(fs.map((r) => `${r.name} (${stars(r.rating)})`))}.` });
    }
    const seeds = best(c.because);
    if (seeds.length) options.push({ s: c.rec, t: `Porque você deu ${listNames(seeds.map((r) => `${stars(r.rating)} para ${r.name}`))}.` });
    const act = (c.meta?.a || []).map(([id]) => p.src.a[id] && { s: p.a[id], ...p.src.a[id] }).filter((x) => x && x.s > 0).sort((a, b) => b.s - a.s)[0];
    if (act) {
      const fs = best(act.films.filter((r) => r.rating >= 3.5));
      if (fs.length) options.push({ s: c.aff.parts.a * 0.6, t: `Tem ${act.name}, de ${listNames(fs.map((r) => r.name))}, que você curtiu.` });
    }
    if (options.length) return options.sort((a, b) => b.s - a.s)[0].t;
    if (!Object.keys(genreNames).length) {
      const d = await tmdb('/genre/movie/list', { language: 'pt-BR' }).catch(() => null);
      for (const g of d?.genres || []) genreNames[g.id] = g.name;
    }
    const gs = (c.meta?.g || []).filter((g) => (p.g[g] || 0) > 0).map((g) => genreNames[g]).filter(Boolean).slice(0, 2);
    return gs.length
      ? `Bem avaliado e do tipo que você mais curte: ${listNames(gs.map((g) => g.toLowerCase()))}.`
      : 'Bem avaliado e parecido com os filmes que você deu nota alta.';
  }

  // ---------- desenho dos cartões ----------
  async function renderFilm(cardId, id, why) {
    const box = $(`#${cardId} .film`);
    const [d, w] = await Promise.all([tmdb(`/movie/${id}`, { language: 'pt-BR' }), providersOf(id)]);
    if (!d) { box.innerHTML = '<p class="empty">Não consegui carregar esse filme. Toque em sortear de novo.</p>'; return; }
    const y = yearOf(d.release_date);
    const meta = [d.runtime ? `${d.runtime} min` : '', (d.genres || []).slice(0, 2).map((g) => g.name).join(', ')].filter(Boolean).join(' · ');
    const prov = state.provider;
    box.innerHTML = `
      ${d.poster_path ? `<img class="poster" alt="Pôster de ${esc(d.title)}" src="${IMG}w500${esc(d.poster_path)}">` : '<div class="poster none">Sem pôster</div>'}
      <div>
        <h3>${esc(d.title)}${y ? ` <span class="year">(${y})</span>` : ''}</h3>
        ${d.original_title && d.original_title !== d.title ? `<p class="orig">${esc(d.original_title)}</p>` : ''}
      </div>
      <p class="meta">${esc(meta)}</p>
      <p class="why">${esc(why)}</p>
      <p class="where">${prov.logo ? `<img alt="" src="${IMG}w92${esc(prov.logo)}">` : ''}<span>Disponível no <b>${esc(prov.name)}</b></span></p>
      ${d.overview ? `<p class="plot">${esc(d.overview)}</p>` : ''}
      <div class="links">
        ${/^https:\/\//.test(w.link) ? `<a href="${esc(w.link)}" target="_blank" rel="noopener">Onde assistir</a>` : ''}
        <a href="https://letterboxd.com/tmdb/${encodeURIComponent(id)}/" target="_blank" rel="noopener">Ver no Letterboxd</a>
      </div>`;
  }

  const wait = (cardId, text) => { $(`#${cardId} .film`).innerHTML = `<p class="wait">${esc(text)}</p>`; };
  const empty = (cardId, text) => { $(`#${cardId} .film`).innerHTML = `<p class="empty">${esc(text)}</p>`; };
  const pname = () => state.provider.name;

  async function showWatchlist() {
    const w = rec.watchlist;
    if (!w.list.length) {
      return empty('c-watchlist', w.total
        ? `Nenhum filme da sua watchlist está no ${pname()} agora.`
        : 'Sua watchlist está vazia no arquivo do Letterboxd.');
    }
    w.i = (w.i + 1) % w.list.length;
    if (w.i === 0 && w.list.length > 1) shuffle(w.list);
    const n = w.list.length;
    await renderFilm('c-watchlist', w.list[w.i].id, n === 1
      ? `É o único filme da sua watchlist que está no ${pname()}.`
      : `Sorteado entre ${n} filmes da sua watchlist que estão no ${pname()}.`);
  }

  async function showTrending() {
    const t = rec.trending;
    if (!t.list.length) return empty('c-trending', `Não achei filme em alta no ${pname()} que você ainda não tenha visto.`);
    t.i = (t.i + 1) % t.list.length;
    const m = t.list[t.i];
    await renderFilm('c-trending', m.id, `É o ${m.rank}º filme mais popular do ${pname()} agora.`);
  }

  async function showForYou() {
    if (!(state.lb?.ratings || []).length) return empty('c-foryou', 'Para essa sugestão eu preciso das suas notas. Envie a exportação completa do Letterboxd.');
    wait('c-foryou', `Procurando no ${pname()}…`);
    let c = await nextForYou();
    const f = rec.foryou;
    if (!c) {
      if (!f.list.length) return empty('c-foryou', `Não achei nada no ${pname()} que combine de verdade com o seu gosto. Tente outro streaming.`);
      f.i = 0; c = f.list[0]; // acabou a lista: volta ao começo
    }
    await renderFilm('c-foryou', c.m.id, await whyForYou(c));
  }

  const shows = { watchlist: showWatchlist, trending: showTrending, foryou: showForYou };
  const cardOf = { watchlist: 'c-watchlist', trending: 'c-trending', foryou: 'c-foryou' };

  async function run() {
    const go = $('#go');
    const gm = $('#go-msg');
    if (!state.key) { msg(gm, 'Falta a chave do TMDB (passo 1).', true); $('#step-key').open = true; return; }
    if (!state.lb) { msg(gm, 'Falta enviar seus dados do Letterboxd (passo 2).', true); $('#step-lb').open = true; return; }
    if (!state.provider) { msg(gm, 'Escolha um streaming (passo 3).', true); $('#step-prov').open = true; return; }
    msg(gm, '');
    go.disabled = true;
    go.textContent = 'Procurando…';
    $('#results').hidden = false;
    for (const d of document.querySelectorAll('#setup details')) d.open = false;
    for (const b of document.querySelectorAll('.again')) b.disabled = true;
    buildSeen();
    for (const k of Object.keys(cardOf)) wait(cardOf[k], 'Carregando…');
    $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });

    const task = async (k, build) => {
      const id = cardOf[k];
      try {
        await build((t) => wait(id, t));
        await shows[k]();
      } catch (e) {
        empty(id, e.message || 'Algo deu errado. Tente de novo.');
      }
      $(`#${id} .again`).disabled = false;
    };
    await Promise.all([task('trending', buildTrending), task('foryou', buildForYou), task('watchlist', buildWatchlist)]);
    go.disabled = false;
    go.textContent = 'Recomendar de novo';
  }

  // ---------- configuração ----------
  let providers = [];
  async function loadProviders() {
    const pm = $('#prov-msg');
    if (!state.key) { $('#providers').innerHTML = ''; msg(pm, 'Os serviços aparecem aqui depois do passo 1.'); return; }
    msg(pm, 'Carregando serviços…');
    try {
      const d = await tmdb('/watch/providers/movie', { watch_region: REGION, language: 'pt-BR' });
      providers = (d?.results || [])
        .map((p) => ({ id: p.provider_id, name: p.provider_name, logo: p.logo_path, pr: p.display_priorities?.[REGION] ?? p.display_priority ?? 999 }))
        .sort((a, b) => a.pr - b.pr);
      msg(pm, '');
      drawProviders();
    } catch (e) { msg(pm, e.message, true); }
  }

  function drawProviders() {
    const q = norm($('#prov-filter').value);
    const list = q ? providers.filter((p) => norm(p.name).includes(q)) : providers.slice(0, 18);
    $('#providers').innerHTML = list.map((p) => `
      <button type="button" class="prov" data-id="${p.id}" aria-pressed="${state.provider?.id === p.id}">
        ${p.logo ? `<img alt="" src="${IMG}w92${esc(p.logo)}">` : ''}<span>${esc(p.name)}</span>
      </button>`).join('');
    msg($('#prov-msg'), q && !list.length ? 'Nenhum serviço com esse nome.' : (!q && providers.length > 18 ? 'Não achou o seu? Use a busca acima.' : ''));
  }

  function refreshStatus() {
    $('#ok-key').textContent = state.key ? '✓ pronta' : '';
    const lb = state.lb;
    $('#ok-lb').textContent = lb ? `✓ ${lb.watched.length || lb.ratings.length} filmes` : '';
    $('#ok-prov').textContent = state.provider ? '✓ ' + state.provider.name : '';
  }

  $('#key-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = $('#key').value.trim();
    const km = $('#key-msg');
    if (!v) { msg(km, 'Cole a chave no campo acima.', true); return; }
    const old = state.key;
    state.key = v;
    msg(km, 'Testando a chave…');
    try {
      await tmdb('/configuration');
      LS.set('key', v);
      $('#key').value = '';
      msg(km, 'Chave funcionando!');
      refreshStatus();
      $('#step-key').open = false;
      if (!state.lb) $('#step-lb').open = true;
      loadProviders();
    } catch (err) {
      state.key = old;
      msg(km, err.message, true);
    }
  });

  $('#lb-file').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    if (!files.length) return;
    const lm = $('#lb-msg');
    msg(lm, 'Lendo arquivo…');
    try {
      await importFiles(files);
      const lb = state.lb;
      msg(lm, `Pronto! ${lb.watched.length} filmes vistos, ${lb.ratings.length} com nota e ${lb.watchlist.length} na watchlist.`);
      refreshStatus();
      $('#step-lb').open = false;
      if (!state.provider) $('#step-prov').open = true;
    } catch (err) {
      msg(lm, err.message || 'Não consegui ler esse arquivo.', true);
    }
    e.target.value = '';
  });

  $('#prov-filter').addEventListener('input', drawProviders);
  $('#providers').addEventListener('click', (e) => {
    const b = e.target.closest('.prov');
    if (!b) return;
    const p = providers.find((x) => x.id === Number(b.dataset.id));
    state.provider = { id: p.id, name: p.name, logo: p.logo };
    LS.set('provider', state.provider);
    drawProviders();
    refreshStatus();
    msg($('#go-msg'), `Pronto! Toque em "Recomendar filmes".`);
  });

  $('#go').addEventListener('click', run);
  $('#results').addEventListener('click', async (e) => {
    const b = e.target.closest('.again');
    if (!b) return;
    b.disabled = true;
    try { await shows[b.dataset.k](); } catch (err) { empty(cardOf[b.dataset.k], err.message); }
    b.disabled = false;
  });

  // Apagar tudo: pede um segundo toque para confirmar
  let resetArmed = null;
  $('#reset').addEventListener('click', (e) => {
    const b = e.currentTarget;
    if (!resetArmed) {
      b.textContent = 'Tem certeza? Toque de novo para apagar tudo';
      resetArmed = setTimeout(() => { resetArmed = null; b.textContent = 'Apagar meus dados deste aparelho'; }, 5000);
      return;
    }
    try { for (const k of Object.keys(localStorage)) if (k.startsWith('rbx:')) localStorage.removeItem(k); } catch { /* ignora */ }
    location.reload();
  });

  // abre o primeiro passo que falta
  refreshStatus();
  $('#step-key').open = !state.key;
  $('#step-lb').open = !!state.key && !state.lb;
  $('#step-prov').open = !!state.key && !!state.lb && !state.provider;
  if (state.key && state.lb && state.provider) msg($('#go-msg'), `Tudo pronto. Streaming: ${state.provider.name}.`);
  loadProviders();
}
