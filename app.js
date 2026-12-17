'use strict';
{
  const API = 'https://api.themoviedb.org/3';
  const IMG = 'https://image.tmdb.org/t/p/';
  const REGION = 'BR';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const DAY = 864e5;

  // ---------- armazenamento no navegador ----------
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('rbx:' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem('rbx:' + k, JSON.stringify(v)); } catch { /* cheio ou bloqueado */ } },
  };
  const oldProvider = LS.get('provider', null); // versão 1 guardava um streaming só
  const state = {
    key: LS.get('key', ''),
    providers: LS.get('providers', oldProvider ? [oldProvider] : []), // [{id, name, logo}]
    lb: LS.get('lb', null), // {ratings, watched, watchlist, at}
    user: LS.get('user', ''),
    partner: LS.get('partner', null), // {name, lb}
    duo: LS.get('duo', false),
    hidden: LS.get('hidden', {}), // id -> {t, y}
    filter: LS.get('filter', { dur: 0, genre: '' }),
    off: LS.get('off', false), // modo "fora dos streamings"
    diary: null, // dados/diario.json
  };
  // search: nome|ano -> {id, g}; prov: id -> onde assistir; meta: id -> gêneros, diretores, elenco, ano, duração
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
  const keyOf = (name, year) => norm(name) + '|' + (year || '');
  const when = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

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
    const k = keyOf(item.name, item.year);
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

  // Gêneros, diretores, 5 primeiros atores, ano e duração de um filme
  async function metaOf(id) {
    const c = cache.meta[id];
    if (c && 'r' in c) return c;
    const d = await tmdb(`/movie/${id}`, { append_to_response: 'credits', language: 'en-US' });
    if (!d) return null;
    const v = {
      g: (d.genres || []).map((g) => g.id),
      d: (d.credits?.crew || []).filter((x) => x.job === 'Director').slice(0, 3).map((x) => [x.id, x.name]),
      a: (d.credits?.cast || []).slice(0, 5).map((x) => [x.id, x.name]),
      y: yearOf(d.release_date),
      r: d.runtime || null,
    };
    cache.meta[id] = v;
    saveCache();
    return v;
  }

  // Onde o filme está disponível no Brasil (guardado por 3 dias)
  async function providersOf(id) {
    const c = cache.prov[id];
    if (c && c.shop && Date.now() - c.t < 3 * DAY) return c;
    const d = await tmdb(`/movie/${id}/watch/providers`);
    const r = d?.results?.[REGION];
    const ids = r ? [...(r.flatrate || []), ...(r.free || []), ...(r.ads || [])].map((p) => p.provider_id) : [];
    // lojas digitais (alugar ou comprar), sem repetir variações do mesmo nome
    const shop = r ? [...new Set([...(r.rent || []), ...(r.buy || [])].map((p) => p.provider_name))] : [];
    const v = { t: Date.now(), ids: [...new Set(ids)], shop, link: r?.link || '' };
    cache.prov[id] = v;
    saveCache();
    return v;
  }
  // Em quais dos SEUS streamings o filme está
  const availOn = async (id) => {
    const p = await providersOf(id);
    return state.providers.filter((x) => p.ids.includes(x.id));
  };
  // Serve para as sugestões? Normal: está num dos seus streamings. Fora dos streamings: não está em nenhum.
  const fits = async (id) => (state.off ? (await providersOf(id)).ids.length === 0 : (await availOn(id)).length > 0);
  const provIds = () => state.providers.map((p) => p.id).join('|');
  const pname = () => (state.providers.length === 1 ? state.providers[0].name : 'seus streamings');
  const noPrefix = () => (state.providers.length === 1 ? 'no ' : 'nos ');
  const inWhere = () => (state.off ? 'fora dos streamings' : noPrefix() + pname());
  const isWhere = (plural) => (state.off ? `não ${plural ? 'estão' : 'está'} em nenhum streaming` : `${plural ? 'estão' : 'está'} ${noPrefix()}${pname()}`);
  const ready = () => state.providers.length > 0 || state.off;

  // ---------- filtro do dia ----------
  const filterOn = () => !!(state.filter.dur || state.filter.genre);
  const passes = (meta) => {
    if (!meta) return !filterOn();
    if (state.filter.dur && !(meta.r && meta.r <= state.filter.dur)) return false;
    if (state.filter.genre && !meta.g.includes(Number(state.filter.genre))) return false;
    return true;
  };
  const filterParams = () => ({
    'with_runtime.lte': state.filter.dur || '',
    'with_runtime.gte': state.filter.dur ? 1 : '',
    with_genres: state.filter.genre || '',
  });
  const withFilter = (t) => (filterOn() ? 'Com esse filtro, ' + t.charAt(0).toLowerCase() + t.slice(1) : t);

  // ---------- importação do Letterboxd ----------
  function rowsFrom(text, withRating) {
    const { data } = Papa.parse(text.replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true });
    return data.filter((r) => r.Name).map((r) => {
      const o = { name: r.Name.trim(), year: parseInt(r.Year, 10) || null, date: r.Date || '' };
      if (withRating) o.rating = parseFloat(r.Rating) || 0;
      return o;
    });
  }

  async function readExport(files, prev = {}) {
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
    return {
      ratings: texts['ratings.csv'] ? rowsFrom(texts['ratings.csv'], true).filter((r) => r.rating > 0) : prev.ratings || [],
      watched: texts['watched.csv'] ? rowsFrom(texts['watched.csv']) : prev.watched || [],
      watchlist: texts['watchlist.csv'] ? rowsFrom(texts['watchlist.csv']) : prev.watchlist || [],
      at: Date.now(),
    };
  }

  // ---------- diário automático (dados/diario.json, atualizado pelo GitHub) ----------
  async function loadDiary() {
    try {
      const r = await fetch('dados/diario.json', { cache: 'no-cache' });
      state.diary = r.ok ? await r.json() : null;
    } catch { state.diary = null; }
  }
  const diaryActive = () => !!(state.diary && state.user && state.diary.usuario?.toLowerCase() === state.user.toLowerCase());
  const diaryFilms = () => (diaryActive() ? state.diary.filmes || [] : []);

  // Seus dados = .zip + filmes novos do diário (a nota mais recente vale)
  function mine() {
    const lb = state.lb || { ratings: [], watched: [], watchlist: [] };
    const d = diaryFilms();
    if (!d.length) return lb;
    const rmap = new Map(lb.ratings.map((r) => [keyOf(r.name, r.year), r]));
    for (const f of d) {
      if (f.tmdb && !cache.search[keyOf(f.nome, f.ano)]) cache.search[keyOf(f.nome, f.ano)] = { id: f.tmdb, g: [] };
      if (!f.nota) continue;
      const k = keyOf(f.nome, f.ano);
      const old = rmap.get(k);
      if (!old || String(f.data) >= String(old.date)) rmap.set(k, { name: f.nome, year: f.ano, rating: f.nota, date: f.data });
    }
    return {
      ratings: [...rmap.values()],
      watched: [...lb.watched, ...d.map((f) => ({ name: f.nome, year: f.ano, date: f.data }))],
      watchlist: lb.watchlist,
    };
  }
  const duoOn = () => !!(state.duo && state.partner?.lb);
  const partnerName = () => state.partner?.name?.trim() || 'a outra pessoa';
  function people() {
    const list = [{ who: 'eu', name: 'você', data: mine() }];
    if (duoOn()) list.push({ who: 'outro', name: partnerName(), data: state.partner.lb });
    return list;
  }
  const hasData = () => !!(state.lb || diaryFilms().length);

  // ---------- filmes já vistos (por qualquer um, no modo com alguém) ----------
  let seenKeys = new Set();
  let seenIds = new Set();
  let listKeys = new Set();
  function buildSeen() {
    const ps = people();
    const seen = ps.flatMap((p) => [...p.data.watched, ...p.data.ratings]);
    seenKeys = new Set(seen.map((r) => keyOf(r.name, r.year)));
    listKeys = new Set(ps.flatMap((p) => p.data.watchlist).map((r) => keyOf(r.name, r.year)));
    seenIds = new Set(diaryFilms().map((f) => f.tmdb).filter(Boolean));
    for (const r of seen) {
      const c = cache.search[keyOf(r.name, r.year)];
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
  const isHidden = (id) => !!state.hidden[id];

  // ---------- as três recomendações ----------
  const rec = {
    watchlist: { all: [], list: [], i: -1, total: 0, sig: '' },
    trending: { list: [], i: -1 },
    foryou: { list: [], ranked: [], i: -1, scanned: 0 },
  };
  const dataSig = () => JSON.stringify([state.off ? 'off' : provIds(), duoOn(), state.lb?.at, state.partner?.lb?.at, diaryActive() && state.diary.atualizado]);

  // Watchlist: descobre quais filmes estão nos seus streamings (o filtro do dia é aplicado na hora de mostrar)
  let wlPromise = null;
  function buildWatchlist(progress = () => {}) {
    const sig = dataSig();
    if (rec.watchlist.sig === sig && Date.now() - rec.watchlist.at < 30 * 60e3) return Promise.resolve();
    if (wlPromise && wlPromise.sig === sig) return wlPromise;
    wlPromise = (async () => {
      buildSeen();
      const seen = new Map();
      for (const p of people()) for (const r of p.data.watchlist) {
        const k = keyOf(r.name, r.year);
        if (!seen.has(k)) seen.set(k, { ...r, owners: [] });
        seen.get(k).owners.push(p.who);
      }
      const wl = [...seen.values()].filter((r) => !seenKeys.has(keyOf(r.name, r.year)));
      const found = [];
      let done = 0;
      await pool(wl, 6, async (item) => {
        const m = await resolve(item);
        if (m && !seenIds.has(m.id)) {
          if (await fits(m.id)) found.push({ id: m.id, owners: item.owners, meta: await metaOf(m.id) });
        }
        progress(`Olhando ${duoOn() ? 'as watchlists' : 'sua watchlist'}: ${++done} de ${wl.length}…`);
      });
      rec.watchlist = { all: found, list: [], i: -1, total: wl.length, sig, at: Date.now() };
      if (!duoOn() && !state.off) await checkNews(found);
    })();
    wlPromise.sig = sig;
    return wlPromise.finally(() => { wlPromise = null; });
  }

  const discover = (extra, pages) => Promise.all(pages.map((page) => tmdb('/discover/movie', {
    ...(state.off ? {} : { with_watch_providers: provIds(), with_watch_monetization_types: 'flatrate|free|ads' }),
    watch_region: REGION,
    include_adult: 'false',
    language: 'en-US',
    page,
    ...filterParams(),
    ...extra,
  }))).then((ps) => ps.flatMap((p) => p?.results || []));

  async function buildTrending() {
    let all = (await discover({ sort_by: 'popularity.desc' }, state.off ? [1, 2, 3, 4, 5] : [1, 2, 3])).map((m, k) => ({ ...m, rank: k + 1 }));
    all = all.filter((m) => !isSeen(m));
    if (state.off) {
      const ok = await pool(all, 8, (m) => fits(m.id));
      all = all.filter((m, k) => ok[k]);
    }
    rec.trending = { list: all, i: -1 };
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
  // Quanto combina com o perfil, a partir de gêneros, década, diretores e atores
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
    const ps = people();
    const per = ps.length === 1 ? { liked: 40, disliked: 25 } : { liked: 25, disliked: 15 };
    const recent = (a, b) => String(b.date).localeCompare(String(a.date));
    const toRead = [];
    for (const p of ps) {
      const rs = p.data.ratings.map((r) => ({ ...r, who: p.who, pname: p.name }));
      toRead.push(...rs.filter((r) => r.rating >= 3.5).sort((a, b) => b.rating - a.rating || recent(a, b)).slice(0, per.liked));
      toRead.push(...rs.filter((r) => r.rating <= 2.5).sort((a, b) => a.rating - b.rating || recent(a, b)).slice(0, per.disliked));
    }
    if (!toRead.length) { rec.foryou = { list: [], ranked: [], i: -1, scanned: 0, none: true }; return; }

    // 1) Entender o gosto
    let done = 0;
    const rated = (await pool(toRead, 6, async (r) => {
      const m = await resolve(r);
      const meta = m && await metaOf(m.id);
      progress(`Entendendo ${ps.length > 1 ? 'o gosto de vocês' : 'seu gosto'}: ${++done} de ${toRead.length}…`);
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
    const seeds = rated.filter((x) => x.r.rating >= 4).slice(0, 30);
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
    // bem avaliados nos seus streamings, nos gêneros favoritos (ou no gênero do filtro)
    const topGenres = state.filter.genre
      ? [state.filter.genre]
      : Object.entries(p.g).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([g]) => g);
    if (topGenres.length) {
      const found = await discover({ with_genres: topGenres.join('|'), sort_by: 'vote_average.desc', 'vote_count.gte': 300 }, [1, 2, 3]);
      for (const x of found) add(x).avail = !state.off; // no modo normal, a busca já veio dos seus streamings
    }

    // 3) Ordenar: primeiro uma nota rápida, depois a completa (com diretores, atores e duração) para os melhores
    const quality = (m) => ((m.vote_average || 6) - 6.5) * 0.3;
    let list = [...cands.values()].filter((c) => !isSeen(c.m) && !matches(listKeys, c.m));
    if (state.filter.genre) list = list.filter((c) => (c.m.genre_ids || []).includes(Number(state.filter.genre)));
    for (const c of list) c.score = c.rec + affinity(p, c.m.genre_ids, null).total + quality(c.m);
    list.sort((a, b) => b.score - a.score);
    list = list.slice(0, 70);
    done = 0;
    await pool(list, 6, async (c) => {
      c.meta = await metaOf(c.m.id);
      c.aff = affinity(p, c.m.genre_ids, c.meta);
      c.fit = c.rec + c.aff.total; // quanto combina com o gosto, sem contar a nota do público
      c.score = c.fit + quality(c.m);
      progress(`Escolhendo o melhor: ${++done} de ${list.length}…`);
    });
    list = list.filter((c) => c.fit > 0.4 && passes(c.meta)).sort((a, b) => b.score - a.score);
    rec.foryou = { ranked: list, list: [], i: -1, scanned: 0, profile: p };
  }

  // Próximo candidato que esteja nos seus streamings e não tenha sido escondido
  async function nextForYou() {
    const f = rec.foryou;
    for (;;) {
      while (f.i + 1 >= f.list.length && f.scanned < f.ranked.length) {
        const batch = f.ranked.slice(f.scanned, f.scanned + 8);
        f.scanned += batch.length;
        const ok = await pool(batch, 8, async (c) => c.avail || fits(c.m.id));
        batch.forEach((c, k) => { if (ok[k]) f.list.push(c); });
      }
      if (f.i + 1 >= f.list.length) return null;
      const c = f.list[++f.i];
      const elsewhere = ['c-watchlist', 'c-trending'].map((id) => $(`#${id} .film`).dataset.id);
      if (!isHidden(c.m.id) && !elsewhere.includes(String(c.m.id))) return c;
    }
  }

  // Uma frase explicando a escolha, a partir do motivo mais forte
  const genreNames = {};
  async function loadGenres() {
    if (Object.keys(genreNames).length) return;
    const d = await tmdb('/genre/movie/list', { language: 'pt-BR' });
    for (const g of d?.genres || []) genreNames[g.id] = g.name;
  }
  // "você deu ★★★★★ para A e ★★★★½ para B" (não repete quem deu a nota)
  const gaveAll = (rs) => listNames(rs.map((r, k) => {
    const who = k > 0 && rs[k - 1].who === r.who ? '' : (r.who === 'outro' ? r.pname + ' deu ' : 'você deu ');
    return `${who}${stars(r.rating)} para ${r.name}`;
  }));
  async function whyForYou(c) {
    const p = rec.foryou.profile;
    const best = (films) => [...new Map(films.map((r) => [r.who + r.name, r])).values()].sort((a, b) => b.rating - a.rating).slice(0, 2);
    const options = [];
    const top = (list, src, w) => list.map(([id]) => src[id] && { s: w[id], ...src[id] }).filter((x) => x && x.s > 0).sort((a, b) => b.s - a.s)[0];
    const dir = top(c.meta?.d || [], p.src.d, p.d);
    if (dir) {
      const fs = best(dir.films.filter((r) => r.rating >= 3.5));
      if (fs.length) options.push({ s: c.aff.parts.d * 0.9, t: `É de ${dir.name}, que dirigiu ${listNames(fs.map((r) => r.name))}, que ${duoOn() ? 'vocês curtiram' : 'você curtiu'}.` });
    }
    const seeds = best(c.because);
    if (seeds.length) options.push({ s: c.rec, t: `Porque ${gaveAll(seeds.sort((a, b) => (a.who > b.who ? 1 : a.who < b.who ? -1 : 0)))}.` });
    const act = top(c.meta?.a || [], p.src.a, p.a);
    if (act) {
      const fs = best(act.films.filter((r) => r.rating >= 3.5));
      if (fs.length) options.push({ s: c.aff.parts.a * 0.6, t: `Tem ${act.name}, de ${listNames(fs.map((r) => r.name))}, que ${duoOn() ? 'vocês curtiram' : 'você curtiu'}.` });
    }
    if (options.length) return options.sort((a, b) => b.s - a.s)[0].t;
    await loadGenres().catch(() => {});
    const gs = (c.meta?.g || []).filter((g) => (p.g[g] || 0) > 0).map((g) => genreNames[g]).filter(Boolean).slice(0, 2);
    return gs.length
      ? `Bem avaliado e do tipo que ${duoOn() ? 'vocês mais curtem' : 'você mais curte'}: ${listNames(gs.map((g) => g.toLowerCase()))}.`
      : `Bem avaliado e parecido com os filmes que ${duoOn() ? 'vocês deram' : 'você deu'} nota alta.`;
  }

  // ---------- desenho dos cartões ----------
  function pickTrailer(videos) {
    const yt = (videos?.results || []).filter((v) => v.site === 'YouTube' && /^[\w-]{6,20}$/.test(v.key));
    const rank = (v) => (v.type === 'Trailer' ? 0 : v.type === 'Teaser' ? 1 : 2) + (v.iso_639_1 === 'pt' ? 0 : 0.5) + (v.official ? 0 : 0.2);
    return yt.sort((a, b) => rank(a) - rank(b))[0]?.key || '';
  }

  async function renderFilm(cardId, id, why) {
    const box = $(`#${cardId} .film`);
    const [d, w, on] = await Promise.all([
      tmdb(`/movie/${id}`, { language: 'pt-BR', append_to_response: 'videos', include_video_language: 'pt,en,null' }),
      providersOf(id),
      availOn(id),
    ]);
    if (!d) { box.innerHTML = '<p class="empty">Não consegui carregar esse filme. Toque em ver outro.</p>'; return; }
    const y = yearOf(d.release_date);
    const meta = [d.runtime ? `${Math.floor(d.runtime / 60)}h${String(d.runtime % 60).padStart(2, '0')}` : '', (d.genres || []).slice(0, 2).map((g) => g.name).join(', ')].filter(Boolean).join(' · ');
    const trailer = pickTrailer(d.videos);
    box.dataset.id = id;
    box.dataset.title = d.title;
    box.dataset.year = y || '';
    box.innerHTML = `
      ${d.poster_path ? `<img class="poster" alt="Pôster de ${esc(d.title)}" src="${IMG}w500${esc(d.poster_path)}">` : '<div class="poster none">Sem pôster</div>'}
      <div>
        <h3>${esc(d.title)}${y ? ` <span class="year">(${y})</span>` : ''}</h3>
        ${d.original_title && d.original_title !== d.title ? `<p class="orig">${esc(d.original_title)}</p>` : ''}
      </div>
      ${meta ? `<p class="meta">${esc(meta)}</p>` : ''}
      <p class="why">${esc(why)}</p>
      ${state.off ? (w.shop.length
        ? `<p class="where"><span>Fora dos streamings. Para alugar ou comprar em: <b>${esc(listNames(w.shop.slice(0, 4)))}</b>.</span></p>`
        : '<p class="where"><span>Não está em streaming nem em loja digital no Brasil. Vale procurar em mídia física (DVD ou Blu-ray).</span></p>')
      : `<p class="where">${on.map((p) => (p.logo ? `<img alt="" src="${IMG}w92${esc(p.logo)}">` : '')).join('')}<span>Disponível ${on.length === 1 ? 'no' : 'em'} <b>${esc(listNames(on.map((p) => p.name)))}</b></span></p>`}
      ${trailer ? `<button type="button" class="trailer-btn" data-yt="${esc(trailer)}">▶ Ver trailer</button>` : ''}
      ${d.overview ? `<p class="plot">${esc(d.overview)}</p>` : ''}
      <div class="links">
        ${/^https:\/\//.test(w.link) && (!state.off || w.shop.length) ? `<a href="${esc(w.link)}" target="_blank" rel="noopener">Onde assistir</a>` : ''}
        <a href="https://letterboxd.com/tmdb/${encodeURIComponent(id)}/" target="_blank" rel="noopener">Ver no Letterboxd</a>
      </div>`;
  }

  const wait = (cardId, text) => { const b = $(`#${cardId} .film`); delete b.dataset.id; b.innerHTML = `<p class="wait">${esc(text)}</p>`; };
  const empty = (cardId, text) => { const b = $(`#${cardId} .film`); delete b.dataset.id; b.innerHTML = `<p class="empty">${esc(text)}</p>`; };

  async function showWatchlist() {
    const w = rec.watchlist;
    const ok = w.all.filter((x) => !isHidden(x.id) && passes(x.meta));
    if (!ok.length) {
      if (!w.total) return empty('c-watchlist', duoOn() ? 'As watchlists de vocês estão vazias no .zip.' : 'Sua watchlist está vazia no arquivo do Letterboxd.');
      return empty('c-watchlist', withFilter(state.off
        ? `Todos os filmes ${duoOn() ? 'das watchlists de vocês' : 'da sua watchlist'} estão em algum streaming agora.`
        : `Nenhum filme ${duoOn() ? 'das watchlists de vocês' : 'da sua watchlist'} está ${noPrefix()}${pname()} agora.`));
    }
    // sorteia sem repetir até passar por todos
    if (!w.list.length || w.i + 1 >= w.list.length || w.list.some((x) => !ok.includes(x))) {
      const last = w.list[w.i];
      w.list = shuffle([...ok]);
      if (w.list.length > 1 && w.list[0] === last) w.list.push(w.list.shift());
      w.i = -1;
    }
    const it = w.list[++w.i];
    const n = ok.length;
    let why = n === 1
      ? `É o único filme ${duoOn() ? 'das watchlists de vocês' : 'da sua watchlist'} que ${isWhere(false)}.`
      : `Sorteado entre ${n} filmes ${duoOn() ? 'das watchlists de vocês' : 'da sua watchlist'} que ${isWhere(true)}.`;
    if (duoOn()) why += it.owners.length > 1 ? ' Está na lista dos dois!' : it.owners[0] === 'eu' ? ' Está na sua lista.' : ` Está na lista de ${partnerName()}.`;
    await renderFilm('c-watchlist', it.id, why);
  }

  async function showTrending() {
    const t = rec.trending;
    const elsewhere = ['c-watchlist', 'c-foryou'].map((id) => $(`#${id} .film`).dataset.id);
    const ok = t.list.filter((m) => !isHidden(m.id) && !elsewhere.includes(String(m.id)));
    if (!ok.length) return empty('c-trending', withFilter(`Não achei filme em alta ${inWhere()} que ${duoOn() ? 'vocês ainda não viram' : 'você ainda não viu'}.`));
    const cur = t.list[t.i];
    let k = cur ? ok.indexOf(cur) + 1 : 0;
    if (k >= ok.length) k = 0;
    const m = ok[k];
    t.i = t.list.indexOf(m);
    const where = state.providers.length === 1 ? `do ${pname()}` : 'entre os seus streamings';
    await renderFilm('c-trending', m.id, state.off
      ? 'Está entre os filmes mais populares agora e não está em nenhum streaming no Brasil.'
      : `É o ${m.rank}º filme mais popular ${where} agora.`);
  }

  async function showForYou() {
    const f = rec.foryou;
    if (f.none) return empty('c-foryou', 'Para essa sugestão eu preciso das notas. Envie a exportação completa do Letterboxd.');
    wait('c-foryou', `Procurando ${inWhere()}…`);
    let c = await nextForYou();
    if (!c) {
      const elsewhere = ['c-watchlist', 'c-trending'].map((id) => $(`#${id} .film`).dataset.id);
      const ok = f.list.filter((x) => !isHidden(x.m.id) && !elsewhere.includes(String(x.m.id)));
      if (!ok.length) return empty('c-foryou', withFilter(`Não achei nada ${inWhere()} que combine de verdade com ${duoOn() ? 'o gosto de vocês' : 'o seu gosto'}.`));
      c = ok[0]; f.i = f.list.indexOf(c); // acabou a lista: volta ao começo
    }
    await renderFilm('c-foryou', c.m.id, await whyForYou(c));
  }

  const shows = { watchlist: showWatchlist, trending: showTrending, foryou: showForYou };
  const cardOf = { watchlist: 'c-watchlist', trending: 'c-trending', foryou: 'c-foryou' };

  function setTitles() {
    const off = state.off ? ', fora dos streamings' : '';
    $('#c-watchlist h2').textContent = (duoOn() ? 'Das watchlists de vocês' : 'Da sua watchlist') + off;
    $('#c-trending h2').textContent = state.off ? 'Em alta, fora dos streamings' : state.providers.length === 1 ? `Em alta no ${state.providers[0].name}` : 'Em alta nos seus streamings';
    $('#c-foryou h2').textContent = (duoOn() ? 'Vocês devem gostar' : 'Você deve gostar') + off;
  }

  let running = false;
  async function run() {
    const go = $('#go');
    const gm = $('#go-msg');
    if (running) return;
    if (!state.key) { msg(gm, 'Falta a chave do TMDB (passo 1).', true); $('#step-key').open = true; return; }
    if (!hasData()) { msg(gm, 'Falta enviar seus dados do Letterboxd (passo 2).', true); $('#step-lb').open = true; return; }
    if (!ready()) { msg(gm, 'Marque pelo menos um streaming ou ligue "Fora dos streamings" (passo 3).', true); $('#step-prov').open = true; return; }
    running = true;
    msg(gm, '');
    go.disabled = true;
    go.textContent = 'Procurando…';
    setTitles();
    $('#results').hidden = false;
    for (const d of $$('#setup details')) d.open = false;
    for (const b of $$('.actions button')) b.disabled = true;
    buildSeen();
    for (const k of Object.keys(cardOf)) wait(cardOf[k], 'Carregando…');
    $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });

    const task = async (k, build, after = []) => {
      const id = cardOf[k];
      try {
        await build((t) => wait(id, t));
        await Promise.allSettled(after); // espera os outros cartões para não repetir filme
        await shows[k]();
      } catch (e) {
        empty(id, e.message || 'Algo deu errado. Tente de novo.');
      }
      for (const b of $$(`#${id} .actions button`)) b.disabled = false;
    };
    const pT = task('trending', buildTrending);
    const pW = task('watchlist', buildWatchlist);
    await Promise.all([pT, pW, task('foryou', buildForYou, [pT, pW])]);
    go.disabled = false;
    go.textContent = 'Recomendar de novo';
    running = false;
  }

  // ---------- aviso: chegou na watchlist ----------
  async function checkNews(found) {
    const sig = state.providers.map((p) => p.id).sort().join('|');
    const prev = LS.get('wlavail', null);
    const ids = found.map((x) => x.id);
    LS.set('wlavail', { sig, ids });
    if (!prev || prev.sig !== sig) return; // primeira vez ou streamings mudaram: só guarda
    const fresh = found.filter((x) => !prev.ids.includes(x.id) && !isHidden(x.id)).slice(0, 6);
    if (!fresh.length) return;
    const items = await pool(fresh, 4, async (x) => {
      const [d, on] = await Promise.all([tmdb(`/movie/${x.id}`, { language: 'pt-BR' }), availOn(x.id)]);
      return d ? `<li><b>${esc(d.title)}</b> ${yearOf(d.release_date) ? `(${yearOf(d.release_date)})` : ''} — ${esc(listNames(on.map((p) => p.name)))}</li>` : '';
    });
    const box = $('#news');
    box.innerHTML = `<h2>Chegou nos seus streamings</h2><ul>${items.join('')}</ul><button type="button" class="link" id="news-ok">Ok, entendi</button>`;
    box.hidden = false;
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
    const mineIds = state.providers.map((p) => p.id);
    let list = q ? providers.filter((p) => norm(p.name).includes(q)) : providers.slice(0, 18);
    if (!q) for (const p of providers) if (mineIds.includes(p.id) && !list.includes(p)) list.push(p); // os marcados sempre aparecem
    $('#providers').innerHTML = list.map((p) => `
      <button type="button" class="prov" data-id="${p.id}" aria-pressed="${mineIds.includes(p.id)}">
        ${p.logo ? `<img alt="" src="${IMG}w92${esc(p.logo)}">` : ''}<span>${esc(p.name)}</span>
      </button>`).join('');
    msg($('#prov-msg'), q && !list.length ? 'Nenhum serviço com esse nome.' : (!q && providers.length > 18 ? 'Não achou o seu? Use a busca acima.' : ''));
  }

  async function loadGenreSelect() {
    if (!state.key) return;
    try {
      await loadGenres();
      const sel = $('#genre');
      const names = Object.entries(genreNames).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
      sel.innerHTML = '<option value="">Qualquer</option>' + names.map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join('');
      sel.value = state.filter.genre || '';
    } catch { /* sem chave válida ainda */ }
  }

  function drawFilter() {
    for (const b of $$('.seg button')) b.setAttribute('aria-pressed', String(Number(b.dataset.dur) === (state.filter.dur || 0)));
    $('#genre').value = state.filter.genre || '';
  }

  function drawHidden() {
    const ids = Object.keys(state.hidden);
    $('#hidden-box').hidden = !ids.length;
    $('#hidden-count').textContent = ids.length ? String(ids.length) : '';
    $('#hidden-list').innerHTML = ids.map((id) => {
      const h = state.hidden[id];
      return `<li><span>${esc(h.t)}${h.y ? ` (${esc(h.y)})` : ''}</span><button type="button" class="link" data-show="${esc(id)}">Mostrar de novo</button></li>`;
    }).join('');
  }

  function refreshStatus() {
    $('#ok-key').textContent = state.key ? '✓ pronta' : '';
    const lb = mine();
    const n = new Set([...lb.watched, ...lb.ratings].map((r) => keyOf(r.name, r.year))).size;
    $('#ok-lb').textContent = hasData() ? `✓ ${n} filmes` : '';
    $('#duo-file-label').textContent = state.partner ? 'Trocar o .zip' : 'Enviar o .zip';
    $('#ok-prov').textContent = state.off ? '✓ fora dos streamings' : state.providers.length ? '✓ ' + (state.providers.length === 1 ? state.providers[0].name : `${state.providers.length} serviços`) : '';
    $('#off').checked = state.off;
    $('#providers').classList.toggle('dim', state.off);
    $('#ok-duo').textContent = state.partner ? (duoOn() ? `✓ ligado com ${partnerName()}` : 'desligado') : '';
    $('#duo-switch').hidden = !state.partner;
    $('#duo-remove').hidden = !state.partner;
    $('#duo-on').checked = duoOn();
    if (state.partner && document.activeElement !== $('#duo-name')) $('#duo-name').value = state.partner.name || '';
    $('#lb-user').value = state.user;
    const um = $('#user-msg');
    if (!state.user) msg(um, 'Com o usuário, os filmes novos do seu diário entram sozinhos, sem exportar de novo.');
    else if (diaryActive()) msg(um, `Atualização automática ligada. Última leitura do diário: ${when(state.diary.atualizado)}.`);
    else msg(um, 'A atualização automática deste projeto está configurada para outra conta. Para você, vale o .zip.');
  }

  function invalidate() { rec.watchlist.sig = ''; }
  const rerunIfShown = () => { if (!$('#results').hidden) run(); };

  // ---------- eventos ----------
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
      if (!hasData()) $('#step-lb').open = true;
      loadProviders();
      loadGenreSelect();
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
      state.lb = await readExport(files, state.lb || {});
      LS.set('lb', state.lb);
      const lb = state.lb;
      msg(lm, `Pronto! ${lb.watched.length} filmes vistos, ${lb.ratings.length} com nota e ${lb.watchlist.length} na watchlist.`);
      invalidate();
      refreshStatus();
      if (!ready()) { $('#step-lb').open = false; $('#step-prov').open = true; }
    } catch (err) {
      msg(lm, err.message || 'Não consegui ler esse arquivo.', true);
    }
    e.target.value = '';
  });

  $('#user-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    state.user = $('#lb-user').value.trim().replace(/^@/, '').replace(/^.*letterboxd\.com\//i, '').replace(/\/.*$/, '');
    LS.set('user', state.user);
    await loadDiary();
    invalidate();
    refreshStatus();
  });

  $('#off').addEventListener('change', (e) => {
    state.off = e.target.checked;
    LS.set('off', state.off);
    invalidate();
    refreshStatus();
    setTitles();
    msg($('#go-msg'), ready() ? 'Pronto! Toque em "Recomendar filmes".' : '');
    rerunIfShown();
  });
  $('#prov-filter').addEventListener('input', drawProviders);
  $('#providers').addEventListener('click', (e) => {
    const b = e.target.closest('.prov');
    if (!b) return;
    const p = providers.find((x) => x.id === Number(b.dataset.id));
    const has = state.providers.some((x) => x.id === p.id);
    state.providers = has ? state.providers.filter((x) => x.id !== p.id) : [...state.providers, { id: p.id, name: p.name, logo: p.logo }];
    LS.set('providers', state.providers);
    if (state.off) { state.off = false; LS.set('off', false); setTitles(); } // marcou um streaming: volta ao modo normal
    invalidate();
    drawProviders();
    refreshStatus();
    msg($('#go-msg'), ready() ? 'Pronto! Toque em "Recomendar filmes".' : '');
  });

  $('#duo-name').addEventListener('change', () => {
    if (!state.partner) return;
    state.partner.name = $('#duo-name').value.trim();
    LS.set('partner', state.partner);
    refreshStatus();
  });
  $('#duo-file').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    if (!files.length) return;
    const dm = $('#duo-msg');
    msg(dm, 'Lendo arquivo…');
    try {
      const lb = await readExport(files);
      state.partner = { name: $('#duo-name').value.trim(), lb };
      state.duo = true;
      LS.set('partner', state.partner);
      LS.set('duo', true);
      msg(dm, `Pronto! ${partnerName()}: ${lb.watched.length} filmes vistos e ${lb.watchlist.length} na watchlist. O modo para dois está ligado.`);
      invalidate();
      refreshStatus();
    } catch (err) {
      msg(dm, err.message || 'Não consegui ler esse arquivo.', true);
    }
    e.target.value = '';
  });
  $('#duo-on').addEventListener('change', (e) => {
    state.duo = e.target.checked;
    LS.set('duo', state.duo);
    invalidate();
    refreshStatus();
    setTitles();
    rerunIfShown();
  });
  $('#duo-remove').addEventListener('click', () => {
    state.partner = null;
    state.duo = false;
    LS.set('partner', null);
    LS.set('duo', false);
    $('#duo-name').value = '';
    msg($('#duo-msg'), 'Dados da outra pessoa apagados deste aparelho.');
    invalidate();
    refreshStatus();
    setTitles();
  });

  $('.seg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-dur]');
    if (!b) return;
    state.filter.dur = Number(b.dataset.dur);
    LS.set('filter', state.filter);
    drawFilter();
    rerunIfShown();
  });
  $('#genre').addEventListener('change', (e) => {
    state.filter.genre = e.target.value;
    LS.set('filter', state.filter);
    rerunIfShown();
  });

  $('#go').addEventListener('click', run);
  $('#results').addEventListener('click', async (e) => {
    const t = e.target.closest('.trailer-btn');
    if (t) { openTrailer(t.dataset.yt); return; }
    const b = e.target.closest('.again, .nope');
    if (!b) return;
    const k = b.dataset.k;
    const card = $(`#${cardOf[k]}`);
    if (b.classList.contains('nope')) {
      const box = card.querySelector('.film');
      if (!box.dataset.id) return;
      state.hidden[box.dataset.id] = { t: box.dataset.title, y: box.dataset.year };
      LS.set('hidden', state.hidden);
      drawHidden();
    }
    const btns = [...card.querySelectorAll('.actions button')];
    btns.forEach((x) => { x.disabled = true; });
    try { await shows[k](); } catch (err) { empty(cardOf[k], err.message); }
    btns.forEach((x) => { x.disabled = false; });
  });

  $('#hidden-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-show]');
    if (!b) return;
    delete state.hidden[b.dataset.show];
    LS.set('hidden', state.hidden);
    drawHidden();
  });

  $('#news').addEventListener('click', (e) => { if (e.target.id === 'news-ok') $('#news').hidden = true; });

  // trailer
  function openTrailer(key) {
    if (!/^[\w-]{6,20}$/.test(key)) return;
    $('#trailer .video').innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${key}?autoplay=1&rel=0" title="Trailer" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`;
    $('#trailer').hidden = false;
    $('#trailer-close').focus();
  }
  function closeTrailer() { $('#trailer .video').innerHTML = ''; $('#trailer').hidden = true; }
  $('#trailer-close').addEventListener('click', closeTrailer);
  $('#trailer').addEventListener('click', (e) => { if (e.target.id === 'trailer') closeTrailer(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#trailer').hidden) closeTrailer(); });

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

  // ---------- início ----------
  (async () => {
    if (oldProvider && !LS.get('providers', null)) LS.set('providers', state.providers);
    await loadDiary();
    refreshStatus();
    drawFilter();
    drawHidden();
    setTitles();
    $('#step-key').open = !state.key;
    $('#step-lb').open = !!state.key && !hasData();
    $('#step-prov').open = !!state.key && hasData() && !ready();
    const allSet = state.key && hasData() && ready();
    if (allSet) msg($('#go-msg'), state.off ? 'Tudo pronto. Modo: fora dos streamings.' : `Tudo pronto. ${state.providers.length === 1 ? 'Streaming: ' + state.providers[0].name : state.providers.length + ' streamings marcados'}.`);
    loadProviders();
    loadGenreSelect();
    // confere em segundo plano se chegou algo da watchlist
    if (allSet && !duoOn() && !state.off) buildWatchlist().catch(() => {});
  })();
}
