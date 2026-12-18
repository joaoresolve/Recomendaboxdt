'use strict';
{
  // Endereço do servidor no Railway (senha, dados sincronizados e ponte para o TMDB)
  const SERVIDOR = 'https://recomendaboxdt-production.up.railway.app';
  const IMG = 'https://image.tmdb.org/t/p/';
  const REGION = 'BR';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const DAY = 864e5;

  // ---------- armazenamento no navegador ----------
  // Estes dados vão também para o servidor, para ficarem iguais em todos os aparelhos.
  // (Os caches do TMDB ficam só no aparelho, para deixar o app rápido.)
  const SYNC = ['lb', 'user', 'providers', 'off', 'filter', 'hidden', 'partner', 'duo', 'daily', 'wlavail'];
  let pushT = null;
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('rbx:' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v, quiet) {
      try { localStorage.setItem('rbx:' + k, JSON.stringify(v)); } catch { /* cheio ou bloqueado */ }
      if (!quiet && SYNC.includes(k)) { clearTimeout(pushT); pushT = setTimeout(() => pushData(), 1200); }
    },
  };
  const FILTER0 = { dur: 0, genre: '', mood: '', vote: 0, dec: '', country: '', lang: '' };
  const oldProvider = LS.get('provider', null); // versão 1 guardava um streaming só
  const state = {
    token: LS.get('token', ''), // crachá dado pelo servidor depois da senha
    providers: LS.get('providers', oldProvider ? [oldProvider] : []), // [{id, name, logo}]
    lb: LS.get('lb', null), // {ratings, watched, watchlist, at}
    user: LS.get('user', ''),
    partner: LS.get('partner', null), // {name, lb}
    duo: LS.get('duo', false),
    hidden: LS.get('hidden', {}), // id -> {t, y}
    filter: { ...FILTER0, ...LS.get('filter', {}) },
    off: LS.get('off', false), // modo "fora dos streamings"
    diary: null, // dados/diario.json
  };
  // search: nome|ano -> {id, g}; prov: id -> onde assistir; meta: id -> dados do filme (título em português, gêneros, diretores...)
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
  const roundHalf = (x) => Math.round(x * 2) / 2;
  const stars = (r) => '★'.repeat(Math.floor(r)) + (r % 1 ? '½' : '');
  const msg = (el, text, err) => { el.textContent = text || ''; el.classList.toggle('err', !!err); };
  const listNames = (a) => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' e ' + a[a.length - 1]);
  const keyOf = (name, year) => norm(name) + '|' + (year || '');
  const when = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const fmtDate = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}` : '');
  const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const decLabel = (d) => (d >= 2000 ? `anos ${d}` : `anos ${String(d).slice(2)}`);

  async function pool(items, n, fn) {
    const out = new Array(items.length);
    let i = 0;
    const worker = async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } };
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
    return out;
  }

  // ---------- servidor ----------
  function loggedOut() {
    state.token = '';
    try { localStorage.removeItem('rbx:token'); } catch { /* ignora */ }
    refreshStatus();
    $('#step-key').open = true;
  }
  async function api(path, opts = {}) {
    const headers = { ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(state.token ? { authorization: 'Bearer ' + state.token } : {}) };
    let r;
    try { r = await fetch(SERVIDOR + path, { ...opts, headers }); } catch { throw new Error('Não consegui falar com o seu servidor. Confira sua internet e tente de novo.'); }
    let body = null;
    try { body = await r.json(); } catch { /* sem corpo */ }
    if (r.status === 401 && path !== '/entrar') { loggedOut(); throw new Error('Entre de novo com sua senha (passo 1).'); }
    return { status: r.status, ok: r.ok, body };
  }
  // Junta os dados deste aparelho e manda para o servidor
  let pushing = Promise.resolve();
  function pushData() {
    if (!state.token) return pushing;
    const dados = {};
    for (const k of SYNC) { const v = LS.get(k, undefined); if (v !== undefined) dados[k] = v; }
    pushing = pushing.then(() => api('/dados', { method: 'PUT', body: JSON.stringify({ dados }) })).catch(() => {});
    return pushing;
  }
  // Traz os dados do servidor para este aparelho (o servidor manda)
  function applyRemote(d) {
    for (const k of SYNC) {
      if (k in d) LS.set(k, d[k], true);
      else try { localStorage.removeItem('rbx:' + k); } catch { /* ignora */ }
    }
    state.lb = LS.get('lb', null);
    state.user = LS.get('user', '');
    state.providers = LS.get('providers', []);
    state.off = LS.get('off', false);
    state.filter = { ...FILTER0, ...LS.get('filter', {}) };
    state.hidden = LS.get('hidden', {});
    state.partner = LS.get('partner', null);
    state.duo = LS.get('duo', false);
    invalidate();
  }
  async function pullData() {
    if (!state.token) return;
    const r = await api('/dados');
    if (!r.ok) throw new Error(r.body?.erro || 'Não consegui ler seus dados no servidor.');
    if (r.body.dados) applyRemote(r.body.dados);
    else if (state.lb || state.providers.length) await pushData(); // servidor vazio: leva o que já está neste aparelho
  }

  // ---------- TMDB (pelo servidor, que guarda a chave) ----------
  async function tmdb(path, params = {}) {
    if (!state.token) throw new Error('Entre com sua senha (passo 1).');
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') q.set(k, v);
    const qs = q.toString();
    for (let attempt = 0; attempt < 4; attempt++) {
      let r;
      try { r = await api('/tmdb' + path + (qs ? '?' + qs : '')); } catch (e) { if (!state.token) throw e; await sleep(800); continue; }
      if (r.status === 429) { await sleep(1000 * (attempt + 1)); continue; }
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(r.body?.erro || 'O TMDB está com problema agora. Tente de novo em instantes.');
      return r.body;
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

  // Dados de um filme: título em português, pôster, gêneros, diretores, 5 primeiros atores, ano, duração, nota, país e idioma
  async function metaOf(id) {
    const c = cache.meta[id];
    if (c && 'l' in c) return c;
    const d = await tmdb(`/movie/${id}`, { append_to_response: 'credits', language: 'pt-BR' });
    if (!d) return null;
    const v = {
      t: d.title || d.original_title || '',
      p: d.poster_path || '',
      g: (d.genres || []).map((g) => g.id),
      d: (d.credits?.crew || []).filter((x) => x.job === 'Director').slice(0, 3).map((x) => [x.id, x.name]),
      a: (d.credits?.cast || []).slice(0, 5).map((x) => [x.id, x.name]),
      y: yearOf(d.release_date),
      r: d.runtime || null,
      v: d.vote_average || 0,
      c: d.origin_country?.length ? d.origin_country : (d.production_countries || []).map((x) => x.iso_3166_1),
      l: d.original_language || '',
    };
    cache.meta[id] = v;
    saveCache();
    return v;
  }

  // Onde o filme está disponível no Brasil (guardado por 3 dias)
  async function providersOf(id) {
    const c = cache.prov[id];
    if (c && c.sn && Date.now() - c.t < 3 * DAY) return c;
    const d = await tmdb(`/movie/${id}/watch/providers`);
    const r = d?.results?.[REGION];
    const streams = r ? [...(r.flatrate || []), ...(r.free || []), ...(r.ads || [])] : [];
    // lojas digitais (alugar ou comprar), sem repetir variações do mesmo nome
    const shop = r ? [...new Set([...(r.rent || []), ...(r.buy || [])].map((p) => p.provider_name))] : [];
    const v = { t: Date.now(), ids: [...new Set(streams.map((p) => p.provider_id))], sn: [...new Set(streams.map((p) => p.provider_name))], shop, link: r?.link || '' };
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

  // Texto curto de onde assistir (usado nas listas)
  async function whereLabel(id) {
    const p = await providersOf(id);
    const mine = state.providers.filter((x) => p.ids.includes(x.id));
    if (mine.length) return `Disponível ${mine.length === 1 ? 'no' : 'em'} ${listNames(mine.map((x) => x.name))}`;
    if (p.sn.length) return `Em ${listNames(p.sn.slice(0, 2))}${state.providers.length ? ' (que você não marcou)' : ''}`;
    if (p.shop.length) return `Para alugar ou comprar em ${listNames(p.shop.slice(0, 2))}`;
    return 'Não está em plataformas digitais no Brasil';
  }

  // ---------- filtro do dia ----------
  // Clima -> gêneros do TMDB. any: pelo menos um; all: todos; none: nenhum
  const MOODS = {
    leve: { any: [35, 16, 10751], none: [27, 53, 10752] }, // comédia, animação, família; sem terror, suspense, guerra
    pensar: { any: [99, 878, 9648, 18], none: [35, 10751, 16, 28] }, // documentário, ficção científica, mistério, drama
    chorar: { all: [18], none: [35, 27, 28, 53, 16] }, // drama, sem comédia, terror, ação, suspense, animação
    tensao: { any: [53, 27, 80], none: [35, 10751, 16] }, // suspense, terror, crime
  };
  const f = () => state.filter;
  const filterOn = () => Object.keys(FILTER0).some((k) => f()[k]);
  const genreOk = (ids = []) => {
    if (f().genre && !ids.includes(Number(f().genre))) return false;
    const m = MOODS[f().mood];
    if (m) {
      if (m.any && !m.any.some((g) => ids.includes(g))) return false;
      if (m.all && !m.all.every((g) => ids.includes(g))) return false;
      if (m.none && m.none.some((g) => ids.includes(g))) return false;
    }
    return true;
  };
  const decOk = (y) => {
    if (!f().dec) return true;
    if (!y) return false;
    if (f().dec === 'old') return y < 1950;
    const d = Number(f().dec);
    return y >= d && y < d + 10;
  };
  // Para resultados de busca do TMDB (não têm duração nem país)
  const passesQuick = (m) => genreOk(m.genre_ids) && (!f().vote || (m.vote_average || 0) >= f().vote)
    && decOk(yearOf(m.release_date)) && (!f().lang || m.original_language === f().lang);
  // Para filmes com dados completos
  const passes = (meta) => {
    if (!meta) return !filterOn();
    if (f().dur && !(meta.r && meta.r <= f().dur)) return false;
    if (!genreOk(meta.g)) return false;
    if (f().vote && meta.v < f().vote) return false;
    if (!decOk(meta.y)) return false;
    if (f().country && !meta.c.includes(f().country)) return false;
    if (f().lang && meta.l !== f().lang) return false;
    return true;
  };
  const filterParams = () => {
    const m = MOODS[f().mood];
    let withG = '';
    if (f().genre) withG = [f().genre, ...(m?.all || [])].join(',');
    else if (m) withG = m.all ? m.all.join(',') : m.any.join('|');
    const dec = f().dec;
    return {
      'with_runtime.lte': f().dur || '',
      'with_runtime.gte': f().dur ? 1 : '',
      with_genres: withG,
      without_genres: m?.none?.join(',') || '',
      'vote_average.gte': f().vote || '',
      'vote_count.gte': f().vote ? 100 : '',
      'primary_release_date.gte': dec && dec !== 'old' ? `${dec}-01-01` : '',
      'primary_release_date.lte': dec === 'old' ? '1949-12-31' : dec ? `${Number(dec) + 9}-12-31` : '',
      with_origin_country: f().country || '',
      with_original_language: f().lang || '',
    };
  };
  const withFilter = (t) => (filterOn() ? 'Com esses filtros, ' + t.charAt(0).toLowerCase() + t.slice(1) : t);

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
    for (const file of files) {
      if (/\.zip$/i.test(file.name)) {
        const zip = await JSZip.loadAsync(file);
        for (const want of ['ratings.csv', 'watched.csv', 'watchlist.csv']) {
          // usa o arquivo da raiz do ZIP (ignora pastas como deleted/ e lists/)
          const entry = zip.file(want) || Object.values(zip.files)
            .filter((e) => !e.dir && e.name.split('/').pop() === want)
            .sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0];
          if (entry && !texts[want]) texts[want] = await entry.async('string');
        }
      } else {
        texts[file.name.toLowerCase()] = await file.text();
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
    for (const x of d) {
      if (x.tmdb && !cache.search[keyOf(x.nome, x.ano)]) cache.search[keyOf(x.nome, x.ano)] = { id: x.tmdb, g: [] };
      if (!x.nota) continue;
      const k = keyOf(x.nome, x.ano);
      const old = rmap.get(k);
      if (!old || String(x.data) >= String(old.date)) rmap.set(k, { name: x.nome, year: x.ano, rating: x.nota, date: x.data });
    }
    return {
      ratings: [...rmap.values()],
      watched: [...lb.watched, ...d.map((x) => ({ name: x.nome, year: x.ano, date: x.data }))],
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
    seenIds = new Set(diaryFilms().map((x) => x.tmdb).filter(Boolean));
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
  // O filme já aparece em outro cartão? (para não repetir)
  const CARDS = ['c-daily', 'c-watchlist', 'c-trending', 'c-foryou'];
  const shownElsewhere = (cardId, id) => CARDS.some((c) => c !== cardId && $(`#${c} .film`)?.dataset.id === String(id));

  // ---------- seu gosto (perfil) ----------
  // Cada nota soma (nota - 3): 5★ = +2, 4★ = +1, 3★ = 0, 2★ = -1, ½★ = -2,5
  function buildProfile(rated) {
    const p = { g: {}, d: {}, a: {}, dec: {}, src: { d: {}, a: {} }, st: { g: {}, d: {}, a: {}, dec: {} } };
    const add = (type, k, w, r, name) => {
      p[type][k] = (p[type][k] || 0) + w;
      const s = (p.st[type][k] ||= { sum: 0, n: 0, name, films: [] });
      s.sum += r.rating; s.n += 1; s.films.push(r);
    };
    for (const { r, meta } of rated) {
      const w = r.w ?? (r.rating - 3); // nota comparada com a SUA média
      for (const g of meta.g) add('g', g, w, r);
      if (meta.y) add('dec', Math.floor(meta.y / 10) * 10, w, r);
      for (const [id, name] of meta.d) { add('d', id, w, r, name); (p.src.d[id] ||= { name, films: [] }).films.push(r); }
      for (const [id, name] of meta.a) { add('a', id, w, r, name); (p.src.a[id] ||= { name, films: [] }).films.push(r); }
    }
    // pesos médios por item, com um "freio" para quem aparece em poucos filmes
    const avgW = (type, k0) => { const o = {}; for (const [k, v] of Object.entries(p[type])) o[k] = v / (p.st[type][k].n + k0); return o; };
    p.gN = avgW('g', 3); p.decN = avgW('dec', 3); p.dN = avgW('d', 1); p.aN = avgW('a', 1);
    const maxAbs = (o) => Math.max(0.3, ...Object.values(o).map(Math.abs));
    p.maxG = maxAbs(p.gN);
    p.maxDec = maxAbs(p.decN);
    return p;
  }

  // Pede ao servidor os dados de muitos filmes de uma vez (ele guarda tudo na memória dele)
  async function resolveMany(items, progress) {
    const uniq = new Map();
    for (const it of items) uniq.set(keyOf(it.name, it.year), it);
    const need = [...uniq.entries()].filter(([k]) => {
      const c = cache.search[k];
      return !(c === 0 || (c && cache.meta[c.id] && 'l' in cache.meta[c.id]));
    });
    let done = uniq.size - need.length;
    progress(done, uniq.size);
    const chunks = [];
    for (let i = 0; i < need.length; i += 50) chunks.push(need.slice(i, i + 50));
    await pool(chunks, 2, async (chunk) => {
      const r = await api('/filmes', { method: 'POST', body: JSON.stringify({ itens: chunk.map(([, it]) => ({ name: it.name, year: it.year })) }) });
      if (!r.ok) throw new Error(r.body?.erro || 'Não consegui buscar seus filmes agora. Tente de novo.');
      r.body.resultados.forEach((x, i) => {
        if (!x) return; // não deu agora: fica para a próxima vez
        cache.search[chunk[i][0]] = x.id ? { id: x.id, g: x.g || [] } : 0;
        if (x.meta) cache.meta[x.id] = x.meta;
      });
      done += chunk.length;
      progress(done, uniq.size);
    });
    saveCache();
  }

  const tasteCache = {};
  // Lê TODAS as notas e monta o perfil (cada nota é comparada com a média de quem deu)
  function getTaste(progress = () => {}, opts = {}) {
    const ps = opts.onlyMe ? people().slice(0, 1) : people();
    const sig = JSON.stringify([ps.map((p) => p.who), state.lb?.at, ps.length > 1 && state.partner?.lb?.at, diaryActive() && state.diary.atualizado]);
    if (tasteCache[sig]) return tasteCache[sig];
    const job = (async () => {
      const all = [];
      for (const p of ps) {
        const rs = p.data.ratings;
        if (!rs.length) continue;
        const mean = rs.reduce((s, r) => s + r.rating, 0) / rs.length;
        all.push(...rs.map((r) => ({ ...r, who: p.who, pname: p.name, w: r.rating - mean })));
      }
      if (!all.length) return null;
      const label = ps.length > 1 ? 'o gosto de vocês' : 'seu gosto';
      await resolveMany(all, (d, t) => progress(`Entendendo ${label}: ${d} de ${t} filmes…`));
      const rated = all.map((r) => {
        const m = cache.search[keyOf(r.name, r.year)];
        const meta = m && cache.meta[m.id];
        return meta ? { r, m, meta } : null;
      }).filter(Boolean);
      return { p: buildProfile(rated), rated, mean: all.reduce((s, r) => s + r.rating, 0) / all.length, n: all.length };
    })();
    tasteCache[sig] = job;
    job.catch(() => { delete tasteCache[sig]; });
    return job;
  }

  const clip = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  // Quanto combina com o perfil, a partir de gêneros, década, diretores e atores
  function affinity(p, genres, meta) {
    const gs = meta?.g || genres || [];
    const parts = {
      g: gs.length ? gs.reduce((s, g) => s + (p.gN[g] || 0), 0) / gs.length / p.maxG : 0,
      dec: meta?.y ? (p.decN[Math.floor(meta.y / 10) * 10] || 0) / p.maxDec : 0,
      d: meta ? clip(meta.d.reduce((s, [id]) => s + (p.dN[id] || 0), 0) * 1.2, -2, 2) : 0,
      a: meta ? clip(meta.a.reduce((s, [id]) => s + (p.aN[id] || 0), 0) * 0.8, -1.5, 1.5) : 0,
    };
    return { parts, total: 1.2 * parts.g + 0.6 * parts.dec + 0.9 * parts.d + 0.6 * parts.a };
  }

  // Nota prevista (estimativa): sua média + quanto o filme combina com você + um pouco da nota do público
  let curTaste = null;
  function predict(meta, recScore = 0) {
    if (!curTaste || curTaste.n < 5 || !meta) return null;
    const aff = affinity(curTaste.p, meta.g, meta).total;
    const x = curTaste.mean + 0.4 * aff + 0.15 * Math.min(recScore, 2) + ((meta.v || 6.5) - 6.5) * 0.2;
    return roundHalf(clip(x, 0.5, 5));
  }

  // ---------- as três recomendações ----------
  const rec = {
    watchlist: { all: [], list: [], i: -1, total: 0, sig: '' },
    trending: { list: [], i: -1 },
    foryou: { list: [], ranked: [], i: -1, scanned: 0 },
  };
  const dataSig = () => JSON.stringify([state.off ? 'off' : provIds(), duoOn(), state.lb?.at, state.partner?.lb?.at, diaryActive() && state.diary.atualizado]);

  // Watchlist: descobre quais filmes servem (o filtro do dia é aplicado na hora de mostrar)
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
        if (m && !seenIds.has(m.id) && await fits(m.id)) found.push({ id: m.id, owners: item.owners, meta: await metaOf(m.id) });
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
    all = all.filter((m) => !isSeen(m) && passesQuick(m));
    if (state.off) {
      const ok = await pool(all, 8, (m) => fits(m.id));
      all = all.filter((m, k) => ok[k]);
    }
    rec.trending = { list: all, i: -1 };
  }

  async function buildForYou(progress, taste) {
    if (!taste) { rec.foryou = { list: [], ranked: [], i: -1, scanned: 0, none: true }; return; }
    buildSeen();
    const { p, rated } = taste;
    const cands = new Map();
    const add = (m) => {
      if (!cands.has(m.id)) cands.set(m.id, { m, rec: 0, because: [], avail: false });
      return cands.get(m.id);
    };
    // 1) filmes parecidos com TODOS os que você avaliou: acima da sua média puxam para cima, abaixo empurram para baixo
    const byId = new Map();
    for (const x of rated) if (x.r.w) byId.set(x.m.id, x); // se o mesmo filme aparece duas vezes, vale o último
    const ids = [...byId.keys()];
    let done = 0;
    progress(`Buscando filmes parecidos: 0 de ${ids.length}…`);
    const chunks = [];
    for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
    await pool(chunks, 2, async (chunk) => {
      const r = await api('/parecidos/preparar', { method: 'POST', body: JSON.stringify({ ids: chunk }) });
      if (!r.ok) throw new Error(r.body?.erro || 'Não consegui buscar filmes parecidos agora. Tente de novo.');
      done += chunk.length;
      progress(`Buscando filmes parecidos: ${done} de ${ids.length}…`);
    });
    const seeds = [...byId.values()].map((x) => ({ id: x.m.id, w: Math.round(x.r.w * 100) / 100 }));
    const pr = await api('/parecidos', { method: 'POST', body: JSON.stringify({ seeds }) });
    if (!pr.ok) throw new Error(pr.body?.erro || 'Não consegui buscar filmes parecidos agora. Tente de novo.');
    for (const x of pr.body.candidatos) {
      const c = add(x.m);
      c.rec += x.rec;
      c.because.push(...x.by.map((id) => byId.get(id)?.r).filter(Boolean));
    }
    // 2) bem avaliados nos seus streamings, nos gêneros favoritos (ou nos do filtro)
    const extra = { sort_by: 'vote_average.desc', 'vote_count.gte': 300 };
    if (!f().genre && !f().mood) {
      const top = Object.entries(p.gN).filter(([g, v]) => v > 0 && p.st.g[g].n >= 5).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([g]) => g);
      if (top.length) extra.with_genres = top.join('|');
    }
    const found = await discover(extra, [1, 2, 3]);
    for (const x of found) add(x).avail = !state.off; // no modo normal, a busca já veio dos seus streamings

    // 3) ordenar: primeiro uma nota rápida, depois a completa (com diretores, atores e duração) para os melhores
    const maxRec = Math.max(0.001, ...[...cands.values()].map((c) => c.rec));
    for (const c of cands.values()) c.rec = (c.rec / maxRec) * 3; // o mais indicado vale 3; os outros, proporcional
    const quality = (m) => ((m.vote_average || 6) - 6.5) * 0.3;
    let list = [...cands.values()].filter((c) => !isSeen(c.m) && !matches(listKeys, c.m) && passesQuick(c.m));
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

  // Confere a disponibilidade dos próximos candidatos até ter pelo menos n prontos
  async function fillForYou(n) {
    const fy = rec.foryou;
    while (fy.list.length < n && fy.scanned < (fy.ranked?.length || 0)) {
      const batch = fy.ranked.slice(fy.scanned, fy.scanned + 8);
      fy.scanned += batch.length;
      const ok = await pool(batch, 8, async (c) => c.avail || fits(c.m.id));
      batch.forEach((c, k) => { if (ok[k]) fy.list.push(c); });
    }
  }

  // Próximo candidato que esteja disponível, não tenha sido escondido e não esteja em outro cartão
  async function nextForYou() {
    const fy = rec.foryou;
    for (;;) {
      if (fy.i + 1 >= fy.list.length) await fillForYou(fy.list.length + 1);
      if (fy.i + 1 >= fy.list.length) return null;
      const c = fy.list[++fy.i];
      if (!isHidden(c.m.id) && !shownElsewhere('c-foryou', c.m.id)) return c;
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
    const dir = top(c.meta?.d || [], p.src.d, p.dN);
    if (dir) {
      const fs = best(dir.films.filter((r) => r.rating >= 3.5));
      if (fs.length) options.push({ s: c.aff.parts.d * 0.9, t: `É de ${dir.name}, que dirigiu ${listNames(fs.map((r) => r.name))}, que ${duoOn() ? 'vocês curtiram' : 'você curtiu'}.` });
    }
    const seeds = best(c.because);
    if (seeds.length) options.push({ s: c.rec, t: `Porque ${gaveAll(seeds.sort((a, b) => (a.who > b.who ? 1 : a.who < b.who ? -1 : 0)))}.` });
    const act = top(c.meta?.a || [], p.src.a, p.aN);
    if (act) {
      const fs = best(act.films.filter((r) => r.rating >= 3.5));
      if (fs.length) options.push({ s: c.aff.parts.a * 0.6, t: `Tem ${act.name}, de ${listNames(fs.map((r) => r.name))}, que ${duoOn() ? 'vocês curtiram' : 'você curtiu'}.` });
    }
    if (options.length) return options.sort((a, b) => b.s - a.s)[0].t;
    await loadGenres().catch(() => {});
    const gs = (c.meta?.g || []).filter((g) => (p.gN[g] || 0) > 0).map((g) => genreNames[g]).filter(Boolean).slice(0, 2);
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

  async function renderFilm(cardId, id, why, opts = {}) {
    const box = $(`#${cardId} .film`);
    const [d, w, on, meta] = await Promise.all([
      tmdb(`/movie/${id}`, { language: 'pt-BR', append_to_response: 'videos', include_video_language: 'pt,en,null' }),
      providersOf(id),
      availOn(id),
      metaOf(id),
    ]);
    if (!d) { box.innerHTML = '<p class="empty">Não consegui carregar esse filme. Toque em ver outro.</p>'; return; }
    const y = yearOf(d.release_date);
    const info = [d.runtime ? `${Math.floor(d.runtime / 60)}h${String(d.runtime % 60).padStart(2, '0')}` : '', (d.genres || []).slice(0, 2).map((g) => g.name).join(', ')].filter(Boolean).join(' · ');
    const trailer = pickTrailer(d.videos);
    const pred = predict(meta, opts.rec || 0);
    let whereHtml;
    let whereText;
    if (state.off) {
      whereText = w.shop.length ? `Para alugar ou comprar em ${listNames(w.shop.slice(0, 4))}` : 'Só em mídia física (DVD ou Blu-ray)';
      whereHtml = w.shop.length
        ? `<p class="where"><span>Fora dos streamings. Para alugar ou comprar em: <b>${esc(listNames(w.shop.slice(0, 4)))}</b>.</span></p>`
        : '<p class="where"><span>Não está em streaming nem em loja digital no Brasil. Vale procurar em mídia física (DVD ou Blu-ray).</span></p>';
    } else if (on.length) {
      whereText = `Está ${on.length === 1 ? 'no' : 'em'} ${listNames(on.map((p) => p.name))}`;
      whereHtml = `<p class="where">${on.map((p) => (p.logo ? `<img alt="" src="${IMG}w92${esc(p.logo)}">` : '')).join('')}<span>Disponível ${on.length === 1 ? 'no' : 'em'} <b>${esc(listNames(on.map((p) => p.name)))}</b></span></p>`;
    } else {
      whereText = await whereLabel(id);
      whereHtml = `<p class="where"><span>${esc(whereText)}.</span></p>`;
    }
    box.dataset.id = id;
    box.dataset.title = d.title;
    box.dataset.year = y || '';
    box.dataset.where = whereText;
    box.innerHTML = `
      ${d.poster_path ? `<img class="poster" alt="Pôster de ${esc(d.title)}" src="${IMG}w500${esc(d.poster_path)}">` : '<div class="poster none">Sem pôster</div>'}
      <div>
        <h3>${esc(d.title)}${y ? ` <span class="year">(${y})</span>` : ''}</h3>
        ${d.original_title && d.original_title !== d.title ? `<p class="orig">${esc(d.original_title)}</p>` : ''}
      </div>
      ${info ? `<p class="meta">${esc(info)}</p>` : ''}
      <p class="why">${esc(why)}</p>
      ${pred ? `<p class="pred">${duoOn() ? 'Vocês provavelmente dariam' : 'Você provavelmente daria'} <b>${stars(pred)}</b></p>` : ''}
      ${whereHtml}
      ${trailer ? `<button type="button" class="trailer-btn" data-yt="${esc(trailer)}">▶ Ver trailer</button>` : ''}
      ${d.overview ? `<p class="plot">${esc(d.overview)}</p>` : ''}
      <div class="links">
        ${/^https:\/\//.test(w.link) && (on.length || w.shop.length || w.sn.length) ? `<a href="${esc(w.link)}" target="_blank" rel="noopener">Onde assistir</a>` : ''}
        <a href="https://letterboxd.com/tmdb/${encodeURIComponent(id)}/" target="_blank" rel="noopener">Ver no Letterboxd</a>
        <button type="button" class="share">Compartilhar</button>
      </div>`;
  }

  const wait = (cardId, text) => { const b = $(`#${cardId} .film`); delete b.dataset.id; b.innerHTML = `<p class="wait">${esc(text)}</p>`; };
  const empty = (cardId, text) => { const b = $(`#${cardId} .film`); delete b.dataset.id; b.innerHTML = `<p class="empty">${esc(text)}</p>`; };
  const wlName = () => (duoOn() ? 'das watchlists de vocês' : 'da sua watchlist');

  async function showWatchlist(chosen) {
    const w = rec.watchlist;
    const ok = w.all.filter((x) => !isHidden(x.id) && passes(x.meta) && !shownElsewhere('c-watchlist', x.id));
    let it;
    if (chosen) it = w.all.find((x) => x.id === chosen);
    if (!it) {
      if (!ok.length) {
        if (!w.total) return empty('c-watchlist', duoOn() ? 'As watchlists de vocês estão vazias no .zip.' : 'Sua watchlist está vazia no arquivo do Letterboxd.');
        return empty('c-watchlist', withFilter(state.off
          ? `Todos os filmes ${wlName()} estão em algum streaming agora.`
          : `Nenhum filme ${wlName()} está ${noPrefix()}${pname()} agora.`));
      }
      // sorteia sem repetir até passar por todos
      if (!w.list.length || w.i + 1 >= w.list.length || w.list.some((x) => !ok.includes(x))) {
        const last = w.list[w.i];
        w.list = shuffle([...ok]);
        if (w.list.length > 1 && w.list[0] === last) w.list.push(w.list.shift());
        w.i = -1;
      }
      it = w.list[++w.i];
    }
    const n = Math.max(ok.length, 1);
    let why = n === 1
      ? `É o único filme ${wlName()} que ${isWhere(false)}${filterOn() ? ' com esses filtros' : ''}.`
      : `Sorteado entre ${n} filmes ${wlName()} que ${isWhere(true)}${filterOn() ? ' com esses filtros' : ''}.`;
    if (chosen) why = `Escolhido por você entre os filmes ${wlName()}.`;
    if (duoOn()) why += it.owners.length > 1 ? ' Está na lista dos dois!' : it.owners[0] === 'eu' ? ' Está na sua lista.' : ` Está na lista de ${partnerName()}.`;
    await renderFilm('c-watchlist', it.id, why);
  }

  async function showTrending(chosen) {
    const t = rec.trending;
    const ok = t.list.filter((m) => !isHidden(m.id) && !shownElsewhere('c-trending', m.id));
    let m = chosen ? t.list.find((x) => x.id === chosen) : null;
    if (!m) {
      if (!ok.length) return empty('c-trending', withFilter(`Não achei filme em alta ${inWhere()} que ${duoOn() ? 'vocês ainda não viram' : 'você ainda não viu'}.`));
      const cur = t.list[t.i];
      let k = cur ? ok.indexOf(cur) + 1 : 0;
      if (k >= ok.length || k < 0) k = 0;
      m = ok[k];
    }
    t.i = t.list.indexOf(m);
    const where = state.providers.length === 1 ? `do ${pname()}` : 'entre os seus streamings';
    await renderFilm('c-trending', m.id, state.off
      ? 'Está entre os filmes mais populares agora e não está em nenhum streaming no Brasil.'
      : `É o ${m.rank}º filme mais popular ${where} agora.`);
  }

  async function showForYou(chosen) {
    const fy = rec.foryou;
    if (fy.none) return empty('c-foryou', 'Para essa sugestão eu preciso das notas. Envie a exportação completa do Letterboxd.');
    let c = chosen ? fy.list.find((x) => x.m.id === chosen) : null;
    if (c) fy.i = fy.list.indexOf(c);
    else {
      wait('c-foryou', `Procurando ${inWhere()}…`);
      c = await nextForYou();
      if (!c) {
        const ok = fy.list.filter((x) => !isHidden(x.m.id) && !shownElsewhere('c-foryou', x.m.id));
        if (!ok.length) return empty('c-foryou', withFilter(`Não achei nada ${inWhere()} que combine de verdade com ${duoOn() ? 'o gosto de vocês' : 'o seu gosto'}.`));
        c = ok[0]; fy.i = fy.list.indexOf(c); // acabou a lista: volta ao começo
      }
    }
    await renderFilm('c-foryou', c.m.id, await whyForYou(c), { rec: c.rec });
  }

  const shows = { watchlist: showWatchlist, trending: showTrending, foryou: showForYou };
  const cardOf = { watchlist: 'c-watchlist', trending: 'c-trending', foryou: 'c-foryou' };

  // ---------- lista de mais opções ----------
  async function optionsFor(k) {
    const cardId = cardOf[k];
    const cur = $(`#${cardId} .film`).dataset.id;
    const okId = (id) => !isHidden(id) && String(id) !== cur && !shownElsewhere(cardId, id);
    let items = [];
    if (k === 'watchlist') items = rec.watchlist.all.filter((x) => okId(x.id) && passes(x.meta)).map((x) => ({ id: x.id, rec: 0 }));
    if (k === 'trending') items = rec.trending.list.filter((m) => okId(m.id)).map((m) => ({ id: m.id, rec: 0 }));
    if (k === 'foryou') { await fillForYou(14); items = rec.foryou.list.filter((c) => okId(c.m.id)).map((c) => ({ id: c.m.id, rec: c.rec })); }
    const first = k === 'watchlist' ? items : items.slice(0, 10);
    const out = await pool(first, 6, async (x) => ({ ...x, meta: await metaOf(x.id) }));
    for (const x of out) x.pred = predict(x.meta, x.rec);
    if (k === 'watchlist') out.sort((a, b) => (b.pred || 0) - (a.pred || 0)); // watchlist: as que mais combinam primeiro
    return out.filter((x) => x.meta).slice(0, 10);
  }

  async function toggleOptions(k, btn) {
    const box = $(`#${cardOf[k]} .more`);
    if (!box.hidden) { closeOptions(k); return; }
    box.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    btn.textContent = 'Fechar opções';
    box.innerHTML = '<p class="wait">Carregando opções…</p>';
    try {
      const list = await optionsFor(k);
      box.innerHTML = list.length
        ? list.map((x) => `<button type="button" class="opt" data-k="${k}" data-id="${x.id}">
            ${x.meta.p ? `<img alt="" src="${IMG}w185${esc(x.meta.p)}">` : '<span class="noimg"></span>'}
            <span>${esc(x.meta.t)}</span><small>${x.meta.y || ''}${x.pred ? ' · ' + stars(x.pred) : ''}</small>
          </button>`).join('')
        : '<p class="empty">Não há outras opções agora.</p>';
    } catch (e) { box.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
  }
  function closeOptions(k) {
    const card = $(`#${cardOf[k]}`);
    card.querySelector('.more').hidden = true;
    const b = card.querySelector('.opts');
    b.setAttribute('aria-expanded', 'false');
    b.textContent = 'Ver mais opções';
  }

  // ---------- compartilhar ----------
  async function share(box) {
    const { title, year, where, id } = box.dataset;
    if (!id) return;
    const url = `https://letterboxd.com/tmdb/${id}/`;
    const text = `Bora assistir ${title}${year ? ` (${year})` : ''}? ${where}.`;
    const mobile = matchMedia('(pointer: coarse)').matches;
    if (mobile && navigator.share) {
      try { await navigator.share({ title, text, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text + ' ' + url)}`, '_blank', 'noopener');
  }

  // ---------- filme do dia ----------
  async function pickDaily() {
    const today = todayStr();
    const saved = LS.get('daily', null);
    if (saved && saved.date === today && !seenIds.has(saved.id) && !isHidden(saved.id)) return renderDaily(saved);
    await fillForYou(8);
    const cands = rec.foryou.list.filter((c) => !isHidden(c.m.id) && !shownElsewhere('c-daily', c.m.id)).slice(0, 5);
    if (!cands.length) return;
    const c = cands[hash(today) % cands.length];
    const d = { date: today, id: c.m.id, why: await whyForYou(c), rec: c.rec };
    LS.set('daily', d);
    await renderDaily(d);
  }
  async function renderDaily(d) {
    $('#c-daily').hidden = false;
    try { await renderFilm('c-daily', d.id, d.why, { rec: d.rec }); } catch { $('#c-daily').hidden = true; }
  }

  // ---------- mais descobertas ----------
  const miniRow = (id, m, line) => `<div class="mini">${m.p ? `<img alt="" src="${IMG}w154${esc(m.p)}">` : '<div class="noimg"></div>'}<div>
      <b>${esc(m.t)}</b>${m.y ? ` <span class="muted">(${m.y})</span>` : ''}
      <p>${esc(line)}</p>
      <a href="https://letterboxd.com/tmdb/${encodeURIComponent(id)}/" target="_blank" rel="noopener">Ver no Letterboxd</a>
    </div></div>`;
  const bWait = (id, t) => { $(`#${id} .bbody`).innerHTML = `<p class="wait">${esc(t)}</p>`; };
  const bEmpty = (id, t) => { $(`#${id} .bbody`).innerHTML = `<p class="empty">${esc(t)}</p>`; };
  let discToken = 0;

  function runDiscoveries() {
    const tk = ++discToken;
    $('#disc').hidden = false;
    showDouble(true, tk).catch((e) => bEmpty('b-double', e.message));
    loadFilmo(tk).catch((e) => bEmpty('b-filmo', e.message));
    loadCinema(tk).catch((e) => bEmpty('b-cinema', e.message));
  }

  // Sessão dupla: um filme que combina com você + um que "conversa" com ele
  const dbl = { i: -1, recs: new Map() };
  async function showDouble(reset, tk = discToken, again = false) {
    if (reset) dbl.i = -1;
    bWait('b-double', 'Montando uma sessão dupla…');
    if (rec.foryou.none) return bEmpty('b-double', 'Preciso das suas notas para montar uma dupla.');
    await fillForYou(16);
    const list = rec.foryou.list.filter((c) => !isHidden(c.m.id) && !shownElsewhere('', c.m.id));
    for (let k = dbl.i + 1; k < Math.min(list.length, 16); k++) {
      const A = list[k];
      let rs = dbl.recs.get(A.m.id);
      if (!rs) { rs = (await tmdb(`/movie/${A.m.id}/recommendations`, { language: 'en-US' }))?.results || []; dbl.recs.set(A.m.id, rs); }
      for (const B of rs.slice(0, 12)) {
        if (B.id === A.m.id || isSeen(B) || isHidden(B.id) || matches(listKeys, B) || !passesQuick(B) || shownElsewhere('', B.id)) continue;
        if (!(await fits(B.id))) continue;
        if (tk !== discToken) return;
        dbl.i = k;
        return renderDouble(A.m.id, B.id);
      }
    }
    if (dbl.i > -1 && !again) { dbl.i = -1; return showDouble(false, tk, true); } // volta ao começo
    bEmpty('b-double', withFilter(`Não achei uma boa dupla ${inWhere()} agora.`));
  }
  async function renderDouble(a, b) {
    const [ma, mb, wa, wb] = await Promise.all([metaOf(a), metaOf(b), whereLabel(a), whereLabel(b)]);
    const dir = ma.d.find(([id]) => mb.d.some(([j]) => j === id));
    const act = ma.a.find(([id]) => mb.a.some(([j]) => j === id));
    const why = dir ? `Os dois são de ${dir[1]}.` : act ? `Os dois têm ${act[1]} no elenco.` : 'Quem gosta de um costuma gostar do outro.';
    $('#b-double .bbody').innerHTML = `<p class="why">${esc(why)}</p>${miniRow(a, ma, '1º · ' + wa)}${miniRow(b, mb, '2º · ' + wb)}`;
  }

  // Complete a filmografia dos seus 3 diretores favoritos
  async function loadFilmo(tk) {
    bWait('b-filmo', 'Procurando os filmes dos seus diretores favoritos…');
    const taste = await getTaste(() => {}, { onlyMe: true }).catch(() => null);
    if (!taste) return bEmpty('b-filmo', 'Preciso das suas notas para saber seus diretores favoritos.');
    const p = taste.p;
    const dirs = Object.entries(p.d).filter(([id, w]) => w > 0 && p.st.d[id]).sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (!dirs.length) return bEmpty('b-filmo', 'Ainda não sei quais diretores você mais curte.');
    const today = todayStr();
    const blocks = await pool(dirs, 3, async ([id]) => {
      const st = p.st.d[id];
      const cr = await tmdb(`/person/${id}/movie_credits`, { language: 'en-US' }); // em inglês, para comparar com os nomes do Letterboxd
      const films = [...new Map((cr?.crew || []).filter((x) => x.job === 'Director' && x.release_date && x.release_date <= today).map((x) => [x.id, x])).values()]
        .filter((x) => !isSeen(x) && !isHidden(x.id))
        .sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0)).slice(0, 5);
      const rows = await pool(films, 5, async (x) => {
        const m = await metaOf(x.id);
        return m ? miniRow(x.id, m, await whereLabel(x.id)) : '';
      });
      return `<div class="dir"><h4>${esc(st.name)}</h4><p class="note">Sua média: ${stars(roundHalf(st.sum / st.n))} em ${st.n} ${st.n === 1 ? 'filme' : 'filmes'}</p>
        ${rows.join('') || '<p class="note">Você já viu todos os filmes dirigidos por essa pessoa!</p>'}</div>`;
    });
    if (tk === discToken) $('#b-filmo .bbody').innerHTML = blocks.join('');
  }

  // Estreias no cinema com diretores ou atores que você curte
  async function loadCinema(tk) {
    bWait('b-cinema', 'Procurando estreias…');
    const taste = await getTaste(() => {}, { onlyMe: true }).catch(() => null);
    if (!taste) return bEmpty('b-cinema', 'Preciso das suas notas para saber seus diretores e atores favoritos.');
    const p = taste.p;
    const get = (path) => Promise.all([1, 2].map((page) => tmdb(path, { region: REGION, language: 'en-US', page }))).then((ps) => ps.flatMap((x) => x?.results || []));
    const [now, soon] = await Promise.all([get('/movie/now_playing'), get('/movie/upcoming')]);
    const items = new Map();
    for (const m of soon) items.set(m.id, { m, now: false });
    for (const m of now) items.set(m.id, { m, now: true });
    const today = todayStr();
    const list = [...items.values()].filter((x) => !isSeen(x.m) && !isHidden(x.m.id));
    const liked = (src, id) => (src[id]?.films || []).filter((r) => r.rating >= 3.5).sort((a, b) => b.rating - a.rating)[0];
    const scored = (await pool(list, 6, async (x) => {
      const meta = await metaOf(x.m.id);
      if (!meta) return null;
      const d = meta.d.filter(([id]) => (p.d[id] || 0) > 0 && liked(p.src.d, id)).sort((a, b) => p.d[b[0]] - p.d[a[0]])[0];
      const a = meta.a.filter(([id]) => (p.a[id] || 0) > 0 && liked(p.src.a, id)).sort((a1, b1) => p.a[b1[0]] - p.a[a1[0]])[0];
      if (!d && !a) return null;
      const score = (d ? p.d[d[0]] : 0) + (a ? p.a[a[0]] * 0.6 : 0);
      const reason = d ? `De ${d[1]}, que dirigiu ${liked(p.src.d, d[0]).name}` : `Com ${a[1]}, de ${liked(p.src.a, a[0]).name}`;
      const status = x.now ? 'Em cartaz' : x.m.release_date > today ? `Estreia prevista: ${fmtDate(x.m.release_date)}` : 'Em breve no cinema';
      return { id: x.m.id, meta, score, line: `${status}. ${reason}.` };
    })).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 6);
    if (tk !== discToken) return;
    if (!scored.length) return bEmpty('b-cinema', 'Nada em cartaz ou chegando com os diretores e atores que você mais curte.');
    $('#b-cinema .bbody').innerHTML = scored.map((x) => miniRow(x.id, x.meta, x.line)).join('');
  }

  // ---------- seu perfil ----------
  async function openProfile() {
    const box = $('#perfil .sheet-body');
    $('#perfil').hidden = false;
    $('#perfil-close').focus();
    if (!state.token || !hasData()) { box.innerHTML = '<p>Preciso que você entre com sua senha e envie seus dados do Letterboxd (passos 1 e 2).</p>'; return; }
    box.innerHTML = '<p class="wait">Montando seu perfil…</p>';
    try {
      const t = await getTaste((txt) => { box.innerHTML = `<p class="wait">${esc(txt)}</p>`; }, { onlyMe: true });
      if (!t) { box.innerHTML = '<p>Para montar o perfil eu preciso das suas notas (ratings.csv).</p>'; return; }
      await loadGenres().catch(() => {});
      box.innerHTML = profileHtml(t);
    } catch (e) { box.innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
  }
  function profileHtml(t) {
    const p = t.p;
    const st = p.st;
    const avg = (s) => stars(roundHalf(s.sum / s.n));
    const top = (type, sign, min, k, src = p[type]) => Object.entries(src)
      .filter(([id, w]) => sign * w > 0 && (st[type][id]?.n || 0) >= min)
      .sort((a, b) => sign * (b[1] - a[1])).slice(0, k).map(([id, w]) => ({ id, w, ...st[type][id] }));
    const filmsOf = (s) => listNames([...new Set(s.films.filter((r) => r.rating >= 3.5).sort((a, b) => b.rating - a.rating).map((r) => r.name))].slice(0, 3));
    const who = (list) => (list.length ? `<ul>${list.map((x) => `<li><b>${esc(x.name)}</b> — média ${avg(x)} em ${x.n} ${x.n === 1 ? 'filme' : 'filmes'}${filmsOf(x) ? `: ${esc(filmsOf(x))}` : ''}</li>`).join('')}</ul>` : '<p class="note">Ainda não dá para dizer.</p>');
    let dirs = top('d', 1, 2, 5);
    if (dirs.length < 3) dirs = top('d', 1, 1, 5);
    let acts = top('a', 1, 2, 5);
    if (acts.length < 3) acts = top('a', 1, 1, 5);
    const genres = top('g', 1, 5, 6, p.gN);
    const maxG = Math.max(1, ...genres.map((x) => x.w));
    const decs = Object.keys(p.decN).map(Number).sort((a, b) => a - b).map((d) => ({ d, w: p.decN[d], ...st.dec[d] }));
    const maxD = Math.max(1, ...decs.map((x) => Math.abs(x.w)));
    const badG = top('g', -1, 5, 3, p.gN);
    let badD = top('d', -1, 2, 3);
    if (!badD.length) badD = top('d', -1, 1, 3);
    const bar = (label, w, max, right) => `<div class="bar"><span>${esc(label)}</span><i class="${w < 0 ? 'neg' : ''}" style="width:${Math.max(4, Math.round((Math.abs(w) / max) * 100))}%"></i><span>${esc(right)}</span></div>`;
    return `
      <p>Baseado nas suas <b>${t.n}</b> notas (${t.rated.length} filmes encontrados no TMDB). Sua nota média é <b>${stars(roundHalf(t.mean))}</b>. Cada filme conta como "gostei" ou "não gostei" comparando com essa média.</p>
      <h3>Diretores favoritos</h3>${who(dirs)}
      <h3>Atores e atrizes favoritos</h3>${who(acts)}
      <h3>Gêneros que você mais curte</h3>
      <p class="note">À direita, a sua nota média em cada um.</p>
      <div class="bars">${genres.map((x) => bar(genreNames[x.id] || 'Gênero', x.w, maxG, avg(x))).join('') || '<p class="note">Ainda não dá para dizer.</p>'}</div>
      <h3>Décadas</h3>
      <p class="note">Verde: você costuma dar nota acima da sua média. Vermelho: abaixo.</p>
      <div class="bars">${decs.map((x) => bar(decLabel(x.d), x.w, maxD, avg(x))).join('')}</div>
      <h3>Costuma não curtir</h3>
      ${badG.length || badD.length ? `<ul>${[...badG.map((x) => `<li>${esc(genreNames[x.id] || 'Gênero')} — média ${avg(x)}</li>`), ...badD.map((x) => `<li>Filmes de <b>${esc(x.name)}</b> — média ${avg(x)}</li>`)].join('')}</ul>` : '<p class="note">Nada que se repita.</p>'}`;
  }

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
    if (!state.token) { msg(gm, 'Entre com sua senha (passo 1).', true); $('#step-key').open = true; return; }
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
    for (const k of Object.keys(cardOf)) { closeOptions(k); wait(cardOf[k], 'Carregando…'); }
    buildSeen();
    $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });

    const pTaste = getTaste((t) => wait('c-foryou', t)).then((t) => { curTaste = t; return t; }).catch(() => null);
    const task = async (k, build, after = [], before = null) => {
      const id = cardOf[k];
      try {
        await build((t) => wait(id, t));
        await Promise.allSettled(after); // espera os outros cartões para não repetir filme
        if (before) await before().catch(() => {});
        await shows[k]();
      } catch (e) {
        empty(id, e.message || 'Algo deu errado. Tente de novo.');
      }
      for (const b of $$(`#${id} .actions button`)) b.disabled = false;
    };
    const pT = task('trending', buildTrending, [pTaste]);
    const pW = task('watchlist', buildWatchlist, [pTaste]);
    await Promise.all([pT, pW, task('foryou', async (prog) => buildForYou(prog, await pTaste), [pT, pW], pickDaily)]);
    go.disabled = false;
    go.textContent = 'Recomendar de novo';
    running = false;
    runDiscoveries();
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
      const [m, on] = await Promise.all([metaOf(x.id), availOn(x.id)]);
      return m ? `<li><b>${esc(m.t)}</b> ${m.y ? `(${m.y})` : ''} — ${esc(listNames(on.map((p) => p.name)))}</li>` : '';
    });
    const box = $('#news');
    box.innerHTML = `<h2>Chegou nos seus streamings</h2><ul>${items.join('')}</ul><button type="button" class="link" id="news-ok">Ok, entendi</button>`;
    box.hidden = false;
  }

  // ---------- configuração ----------
  let providers = [];
  async function loadProviders() {
    const pm = $('#prov-msg');
    if (!state.token) { $('#providers').innerHTML = ''; msg(pm, 'Os serviços aparecem aqui depois que você entrar (passo 1).'); return; }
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
    const list = q ? providers.filter((p) => norm(p.name).includes(q)) : providers.slice(0, 18);
    if (!q) for (const p of providers) if (mineIds.includes(p.id) && !list.includes(p)) list.push(p); // os marcados sempre aparecem
    $('#providers').innerHTML = list.map((p) => `
      <button type="button" class="prov" data-id="${p.id}" aria-pressed="${mineIds.includes(p.id)}">
        ${p.logo ? `<img alt="" src="${IMG}w92${esc(p.logo)}">` : ''}<span>${esc(p.name)}</span>
      </button>`).join('');
    msg($('#prov-msg'), q && !list.length ? 'Nenhum serviço com esse nome.' : (!q && providers.length > 18 ? 'Não achou o seu? Use a busca acima.' : ''));
  }

  async function loadGenreSelect() {
    if (!state.token) return;
    try {
      await loadGenres();
      const sel = $('#genre');
      const names = Object.entries(genreNames).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
      sel.innerHTML = '<option value="">Qualquer</option>' + names.map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join('');
      sel.value = f().genre || '';
    } catch { /* sem chave válida ainda */ }
  }

  function drawFilter() {
    for (const b of $$('#seg-dur button')) b.setAttribute('aria-pressed', String(Number(b.dataset.dur) === (f().dur || 0)));
    for (const b of $$('#seg-mood button')) b.setAttribute('aria-pressed', String(b.dataset.mood === (f().mood || '')));
    $('#genre').value = f().genre || '';
    $('#f-vote').value = String(f().vote || 0);
    $('#f-dec').value = f().dec || '';
    $('#f-country').value = f().country || '';
    $('#f-lang').value = f().lang || '';
    const n = ['vote', 'dec', 'country', 'lang'].filter((k) => f()[k]).length;
    $('#mf-count').textContent = n ? String(n) : '';
  }
  function setFilter(patch) {
    Object.assign(state.filter, patch);
    LS.set('filter', state.filter);
    drawFilter();
    rerunIfShown();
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
    $('#ok-key').textContent = state.token ? '✓ conectado' : '';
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
    $('#profile-btn').hidden = !(state.token && lb.ratings.length);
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
    const senha = $('#key').value;
    const km = $('#key-msg');
    if (!senha) { msg(km, 'Digite sua senha.', true); return; }
    msg(km, 'Entrando…');
    try {
      const r = await api('/entrar', { method: 'POST', body: JSON.stringify({ senha }) });
      if (!r.ok) { msg(km, r.body?.erro || 'Não consegui entrar.', true); return; }
      state.token = r.body.token;
      LS.set('token', state.token, true);
      $('#key').value = '';
      msg(km, 'Pronto! Trazendo seus dados…');
      await pullData();
      msg(km, 'Pronto! Você entrou.');
      refreshStatus();
      drawFilter();
      drawHidden();
      setTitles();
      $('#step-key').open = false;
      if (!hasData()) $('#step-lb').open = true;
      else if (!ready()) $('#step-prov').open = true;
      loadProviders();
      loadGenreSelect();
    } catch (err) {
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

  // filtros
  $('#seg-dur').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-dur]');
    if (b) setFilter({ dur: Number(b.dataset.dur) });
  });
  $('#seg-mood').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mood]');
    if (b) setFilter({ mood: b.dataset.mood });
  });
  $('#genre').addEventListener('change', (e) => setFilter({ genre: e.target.value }));
  $('#f-vote').addEventListener('change', (e) => setFilter({ vote: Number(e.target.value) }));
  $('#f-dec').addEventListener('change', (e) => setFilter({ dec: e.target.value }));
  $('#f-country').addEventListener('change', (e) => setFilter({ country: e.target.value }));
  $('#f-lang').addEventListener('change', (e) => setFilter({ lang: e.target.value }));
  $('#f-clear').addEventListener('click', () => setFilter({ ...FILTER0 }));

  $('#go').addEventListener('click', run);
  $('#profile-btn').addEventListener('click', openProfile);

  // cliques nos cartões (inclui o filme do dia)
  $('main').addEventListener('click', async (e) => {
    const t = e.target.closest('.trailer-btn');
    if (t) { openTrailer(t.dataset.yt); return; }
    const sh = e.target.closest('.share');
    if (sh) { share(sh.closest('.film')); return; }
    const op = e.target.closest('.opt');
    if (op) {
      const k = op.dataset.k;
      closeOptions(k);
      try { await shows[k](Number(op.dataset.id)); } catch (err) { empty(cardOf[k], err.message); }
      $(`#${cardOf[k]}`).scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const ob = e.target.closest('.opts');
    if (ob) { toggleOptions(ob.dataset.k, ob); return; }
    const b = e.target.closest('.actions .again, .actions .nope');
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
    closeOptions(k);
    const btns = [...card.querySelectorAll('.actions button')];
    btns.forEach((x) => { x.disabled = true; });
    try { await shows[k](); } catch (err) { empty(cardOf[k], err.message); }
    btns.forEach((x) => { x.disabled = false; });
  });
  $('#double-again').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try { await showDouble(false); } catch (err) { bEmpty('b-double', err.message); }
    b.disabled = false;
  });

  $('#hidden-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-show]');
    if (!b) return;
    delete state.hidden[b.dataset.show];
    LS.set('hidden', state.hidden);
    drawHidden();
  });

  $('#news').addEventListener('click', (e) => { if (e.target.id === 'news-ok') $('#news').hidden = true; });

  // trailer e perfil (janelas por cima)
  function openTrailer(key) {
    if (!/^[\w-]{6,20}$/.test(key)) return;
    $('#trailer .video').innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${key}?autoplay=1&rel=0" title="Trailer" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`;
    $('#trailer').hidden = false;
    $('#trailer-close').focus();
  }
  function closeTrailer() { $('#trailer .video').innerHTML = ''; $('#trailer').hidden = true; }
  const closeProfile = () => { $('#perfil').hidden = true; };
  $('#trailer-close').addEventListener('click', closeTrailer);
  $('#trailer').addEventListener('click', (e) => { if (e.target.id === 'trailer') closeTrailer(); });
  $('#perfil-close').addEventListener('click', closeProfile);
  $('#perfil').addEventListener('click', (e) => { if (e.target.id === 'perfil') closeProfile(); });
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#trailer').hidden) closeTrailer();
    else if (!$('#perfil').hidden) closeProfile();
  });

  const clearDevice = () => { try { for (const k of Object.keys(localStorage)) if (k.startsWith('rbx:')) localStorage.removeItem(k); } catch { /* ignora */ } };
  // Sair deste aparelho: apaga só daqui (seus dados continuam no servidor)
  $('#logout').addEventListener('click', () => { clearDevice(); location.reload(); });
  // Apagar tudo: do servidor e deste aparelho. Pede um segundo toque para confirmar
  let resetArmed = null;
  $('#reset').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    if (!resetArmed) {
      b.textContent = 'Tem certeza? Toque de novo para apagar tudo, também do servidor';
      resetArmed = setTimeout(() => { resetArmed = null; b.textContent = 'Apagar todos os meus dados'; }, 5000);
      return;
    }
    clearTimeout(pushT);
    if (state.token) { try { await api('/dados', { method: 'DELETE' }); } catch { /* segue apagando daqui */ } }
    clearDevice();
    location.reload();
  });

  // ---------- início ----------
  (async () => {
    try { localStorage.removeItem('rbx:key'); } catch { /* a chave agora fica só no servidor */ }
    if (oldProvider && !LS.get('providers', null)) LS.set('providers', state.providers, true);
    await loadDiary();
    if (state.token) { try { await pullData(); } catch (e) { msg($('#key-msg'), e.message, true); } }
    refreshStatus();
    drawFilter();
    drawHidden();
    setTitles();
    $('#step-key').open = !state.token;
    $('#step-lb').open = !!state.token && !hasData();
    $('#step-prov').open = !!state.token && hasData() && !ready();
    const allSet = state.token && hasData() && ready();
    if (allSet) msg($('#go-msg'), state.off ? 'Tudo pronto. Modo: fora dos streamings.' : `Tudo pronto. ${state.providers.length === 1 ? 'Streaming: ' + state.providers[0].name : state.providers.length + ' streamings marcados'}.`);
    loadProviders();
    loadGenreSelect();
    // filme do dia já escolhido hoje: mostra logo de cara
    const daily = LS.get('daily', null);
    if (state.token && daily && daily.date === todayStr() && !isHidden(daily.id)) renderDaily(daily);
    // confere em segundo plano se chegou algo da watchlist
    if (allSet && !duoOn() && !state.off) buildWatchlist().catch(() => {});
  })();
}
