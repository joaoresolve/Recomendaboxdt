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
  const SYNC = ['lb', 'providers', 'off', 'filter', 'hidden', 'partner', 'duo', 'daily', 'wlavail', 'hoje', 'chegou', 'surpresas', 'ordens'];
  let pushT = null;
  // O que mudou neste aparelho e ainda não chegou ao servidor (fica guardado mesmo se o app fechar).
  // k: chave -> número da mudança; h: id do filme escondido (ou mostrado de novo) -> número da mudança
  let rev = Date.now();
  const readPend = () => { const p = LS.get('pend', null); return { k: p?.k || {}, h: p?.h || {} }; };
  const hasPend = () => { const p = readPend(); return Object.keys(p.k).length + Object.keys(p.h).length > 0; };
  function markPend(k, before, after) {
    const p = readPend();
    rev += 1;
    if (k === 'hidden') { // cada filme escondido conta sozinho, para um aparelho não desfazer o que o outro escondeu
      const a = before || {};
      const b = after || {};
      for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) if ((id in a) !== (id in b)) p.h[id] = rev;
    } else p.k[k] = rev;
    LS.set('pend', p, true);
  }
  const pushSoon = (ms = 800) => { clearTimeout(pushT); pushT = setTimeout(() => { pushT = null; pushData(); }, ms); };
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('rbx:' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v, quiet) {
      const sync = !quiet && SYNC.includes(k);
      const before = sync && k === 'hidden' ? LS.get(k, {}) : null;
      try { localStorage.setItem('rbx:' + k, JSON.stringify(v)); } catch { /* cheio ou bloqueado */ }
      if (sync) { markPend(k, before, v); pushSoon(); }
    },
  };
  const FILTER0 = { dur: 0, genre: '', moods: [], vote: 0, dec: '', country: '', lang: '' };
  const MOOD_IDS = ['sorrir', 'aconch', 'romance', 'chorar', 'pensar', 'misterio', 'tensao', 'medo', 'acao', 'real', 'familia', 'anim', 'classico', 'joia', 'mundo', 'brasil'];
  // filtro guardado (aceita o formato antigo, que tinha um clima só)
  const fixFilter = (o) => {
    const x = { ...FILTER0, ...(o || {}) };
    delete x.mood;
    x.moods = (Array.isArray(x.moods) ? x.moods : []).filter((id) => MOOD_IDS.includes(id)).slice(0, 2);
    return x;
  };
  const oldProvider = LS.get('provider', null); // versão 1 guardava um streaming só
  const state = {
    token: LS.get('token', ''), // crachá dado pelo servidor depois da senha
    providers: LS.get('providers', oldProvider ? [oldProvider] : []), // [{id, name, logo}]
    lb: LS.get('lb', null), // {ratings, watched, watchlist, at}
    user: 'pikolinobr', // fixo: o app é só do João (o diário automático lê esta conta)
    partner: LS.get('partner', null), // {name, lb}
    duo: LS.get('duo', false),
    hidden: LS.get('hidden', {}), // id -> {t, y}
    filter: fixFilter(LS.get('filter', {})),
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
    showOnboarding();
  }
  async function api(path, opts = {}) {
    const headers = { ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(state.token ? { authorization: 'Bearer ' + state.token } : {}) };
    let r;
    try { r = await fetch(SERVIDOR + path, { ...opts, headers }); } catch { throw new Error('Não consegui falar com o seu servidor. Confira sua internet e tente de novo.'); }
    let body = null;
    try { body = await r.json(); } catch { /* sem corpo */ }
    if (r.status === 401 && path !== '/entrar') { loggedOut(); throw new Error('Entre de novo com sua senha.'); }
    return { status: r.status, ok: r.ok, body };
  }
  // Manda para o servidor só o que mudou neste aparelho. Se não der, fica guardado e tenta de novo depois.
  // Devolve true quando não sobrou nada para enviar.
  let pushing = Promise.resolve(true);
  let wiping = false; // apagando tudo: não envia mais nada
  function pushData(keep) {
    pushing = pushing.then(() => sendPend(keep));
    return pushing;
  }
  async function sendPend(keep) {
    if (!hasPend()) return true;
    if (!state.token || wiping) return false;
    const p = readPend();
    const hidden = LS.get('hidden', {}) || {};
    const dados = {};
    const escondidos = {};
    for (const k of Object.keys(p.k)) dados[k] = LS.get(k, null);
    for (const id of Object.keys(p.h)) escondidos[id] = hidden[id] || null;
    const body = JSON.stringify({ dados, escondidos });
    let ok = false;
    try { ok = (await api('/dados/mudar', { method: 'POST', body, keepalive: !!keep && body.length < 20000 })).ok; } catch { /* sem internet */ }
    if (!ok) { if (!pushT && state.token) pushSoon(30e3); return false; }
    const now = readPend(); // o que mudou de novo durante o envio continua na fila
    for (const [k, n] of Object.entries(p.k)) if (now.k[k] === n) delete now.k[k];
    for (const [id, n] of Object.entries(p.h)) if (now.h[id] === n) delete now.h[id];
    LS.set('pend', now, true);
    return !hasPend();
  }
  // Traz os dados do servidor para este aparelho. O servidor manda, menos no que ainda não foi enviado daqui.
  // Devolve as chaves que mudaram.
  function applyRemote(d) {
    const p = readPend();
    const changed = [];
    for (const k of SYNC) {
      if (k in p.k) continue;
      const before = LS.get(k, null);
      let v = k in d ? d[k] : null;
      if (k === 'hidden') {
        v = { ...(v || {}) };
        for (const id of Object.keys(p.h)) { if (before?.[id]) v[id] = before[id]; else delete v[id]; }
      }
      if (stable(before) === stable(v)) continue;
      changed.push(k);
      if (v === null) try { localStorage.removeItem('rbx:' + k); } catch { /* ignora */ }
      else LS.set(k, v, true);
    }
    if (!changed.length) return changed;
    state.lb = LS.get('lb', null);
    state.providers = LS.get('providers', null) || [];
    state.off = LS.get('off', false);
    state.filter = fixFilter(LS.get('filter', {}));
    state.hidden = LS.get('hidden', null) || {};
    state.partner = LS.get('partner', null);
    state.duo = LS.get('duo', false);
    if (changed.some((k) => ['lb', 'providers', 'off', 'partner', 'duo', 'filter'].includes(k))) invalidate();
    return changed;
  }
  // texto igual para dados iguais, mesmo que o banco devolva os campos em outra ordem
  const stable = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) || 'null';
  async function pullData(okToApply = () => true) {
    if (!state.token) return [];
    for (let i = 0; ; i++) {
      await pushData();
      const at = rev;
      const r = await api('/dados');
      if (!r.ok) throw new Error(r.body?.erro || 'Não consegui ler seus dados no servidor.');
      if (at !== rev && i < 3) continue; // algo mudou aqui enquanto a resposta vinha: lê de novo
      if (at !== rev || !okToApply()) return [];
      if (r.body.dados) return applyRemote(r.body.dados);
      if (!started && (state.lb || state.providers.length)) { // servidor vazio: leva o que já está neste aparelho
        for (const k of SYNC) { const v = LS.get(k, null); if (v !== null) markPend(k, {}, v); }
        await pushData();
      }
      return [];
    }
  }

  // ---------- TMDB (pelo servidor, que guarda a chave) ----------
  async function tmdb(path, params = {}) {
    if (!state.token) throw new Error('Entre com sua senha.');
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
    if (c && 'k' in c) return c;
    const d = await tmdb(`/movie/${id}`, { append_to_response: 'credits,keywords', language: 'pt-BR' });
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
      k: (d.keywords?.keywords || []).map((x) => x.id),
      n: d.vote_count || 0,
    };
    cache.meta[id] = v;
    saveCache();
    return v;
  }

  // Onde o filme está disponível no Brasil (guardado por 3 dias)
  async function providersOf(id, maxAge = 3 * DAY) {
    const c = cache.prov[id];
    if (c && c.v === 2 && Date.now() - c.t < maxAge) return c; // v2: as antigas vieram vazias por erro do servidor
    const d = await tmdb(`/movie/${id}/watch/providers`);
    const r = d?.results?.[REGION];
    const streams = r ? [...(r.flatrate || []), ...(r.free || []), ...(r.ads || [])] : [];
    // lojas digitais (alugar ou comprar), sem repetir variações do mesmo nome
    const shop = r ? [...new Set([...(r.rent || []), ...(r.buy || [])].map((p) => p.provider_name))] : [];
    const v = { v: 2, t: Date.now(), ids: [...new Set(streams.map((p) => p.provider_id))], sn: [...new Set(streams.map((p) => p.provider_name))], shop, link: r?.link || '' };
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
  // Um filme guardado ainda vale? (não foi visto nem escondido, e continua onde assistir; confere de novo a cada 12 horas)
  async function stillOk(id) {
    if (isHidden(id) || seenIds.has(id)) return false;
    await providersOf(id, DAY / 2);
    return fits(id);
  }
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

  // ---------- climas e filtro do dia ----------
  // any: pelo menos um desses gêneros; all: todos; none: nenhum; kw: palavras-chave do TMDB que só dão bônus;
  // needKw: precisa ter uma dessas palavras-chave; vote/cnt: nota e número de votos mínimos; maxCnt: votos máximos;
  // maxY: lançado até esse ano; maxDur: duração máxima; langs: idiomas originais; country: país de origem
  const MOODS = [
    { id: 'sorrir', n: 'Pra sair sorrindo', d: 'Leve, engraçado, faz bem', tone: '#e0a21a', grp: 0, any: [35, 10751, 16, 10402], none: [27, 53, 80, 10752], kw: [334465, 6054, 319357, 383896], vote: 6.5, cnt: 200 },
    { id: 'aconch', n: 'Aconchegante', d: 'Calmo, caloroso, sem sustos', tone: '#c27a3a', grp: 0, any: [35, 18, 10749, 10751], none: [27, 53, 80, 10752, 28], kw: [326774, 1415, 10683, 9914], maxDur: 125, vote: 6.8 },
    { id: 'romance', n: 'Romântico', d: 'Histórias de amor', tone: '#e8453c', grp: 0, all: [10749], none: [27, 53, 10752], kw: [215295, 13072, 9799], vote: 6.5, cnt: 200 },
    { id: 'chorar', n: 'Pra chorar', d: 'Drama que emociona', tone: '#3a7ac2', grp: 0, all: [18], none: [35, 27, 28, 53, 16], kw: [156924, 9872, 697, 6564], vote: 7, cnt: 300 },
    { id: 'pensar', n: 'Pra pensar', d: 'Ideias que ficam na cabeça', tone: '#8a5ac2', grp: 0, any: [878, 18, 9648, 99], none: [35, 10751, 16, 28], kw: [4379, 212737, 181324, 4565], vote: 7.2, cnt: 300 },
    { id: 'misterio', n: 'Mistério e reviravolta', d: 'Quem foi? E aquele final?', tone: '#5a6b8a', grp: 0, any: [9648, 53, 80], none: [10751, 16], kw: [275311, 703, 326438, 12570], vote: 6.8, cnt: 200 },
    { id: 'tensao', n: 'Tensão', d: 'Na ponta da cadeira', tone: '#c24a3a', grp: 0, any: [53, 80], none: [35, 10751, 16], kw: [288394, 10051, 12565, 15076], vote: 6.5, cnt: 200 },
    { id: 'medo', n: 'Medo de verdade', d: 'Terror bem avaliado', tone: '#6b6b6b', grp: 0, all: [27], none: [35, 10751], kw: [162846, 12377, 6152, 12339], vote: 6.5, cnt: 300 },
    { id: 'acao', n: 'Ação e aventura', d: 'Ritmo, perseguição, viagem', tone: '#d9792a', grp: 1, any: [28, 12], none: [99, 16], kw: [10349, 10051, 9715], vote: 6.5, cnt: 500 },
    { id: 'real', n: 'História real', d: 'Baseado em fatos', tone: '#3a8a6b', grp: 1, none: [99], needKw: [9672, 5565], vote: 6.5, cnt: 100 },
    { id: 'familia', n: 'Pra ver em família', d: 'Para todas as idades', tone: '#2a9ab0', grp: 1, all: [10751], none: [27, 53, 80, 10752], vote: 6.5 },
    { id: 'anim', n: 'Animação pra adulto', d: 'Desenho que não é infantil', tone: '#b04aa0', grp: 1, all: [16], none: [10751], kw: [210024], vote: 7, cnt: 100 },
    { id: 'classico', n: 'Clássico', d: 'Até 1979, aclamado', tone: '#8a6b3a', grp: 2, maxY: 1979, vote: 7.5, cnt: 500 },
    { id: 'joia', n: 'Joia escondida', d: 'Ótimo e pouco conhecido', tone: '#1d9a7a', grp: 2, vote: 7.2, cnt: 50, maxCnt: 1000 },
    { id: 'mundo', n: 'Cinema do mundo', d: 'Fora do inglês', tone: '#2a6bb0', grp: 2, langs: ['fr', 'es', 'it', 'de', 'ja', 'ko', 'zh', 'cn', 'sv', 'da', 'no', 'fa', 'hi', 'tr', 'pl', 'ro', 'ar', 'th'], vote: 7, cnt: 100 },
    { id: 'brasil', n: 'Cinema brasileiro', d: 'Feito no Brasil', tone: '#1d8a4a', grp: 2, country: 'BR', vote: 6.5, cnt: 30 },
  ];
  const MOOD = Object.fromEntries(MOODS.map((m) => [m.id, m]));
  const GROUPS = ['Como quer se sentir', 'Tipo de filme', 'De onde e de quando'];
  const CLASH = [['sorrir', 'medo'], ['sorrir', 'chorar'], ['familia', 'medo'], ['familia', 'tensao'], ['aconch', 'medo'], ['aconch', 'tensao'], ['familia', 'anim'], ['classico', 'joia']];
  const clash = (a, b) => CLASH.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const f = () => state.filter;
  const moodsOn = () => f().moods.map((id) => MOOD[id]).filter(Boolean);
  const filterOn = () => !!(f().dur || f().genre || f().vote || f().dec || f().country || f().lang || f().moods.length);
  // x: {g, y, v, n, l, c, r, k} — c, r e k podem faltar (resultados de busca)
  const moodOk = (m, x) => {
    if (m.any && !m.any.some((g) => x.g.includes(g))) return false;
    if (m.all && !m.all.every((g) => x.g.includes(g))) return false;
    if (m.none && m.none.some((g) => x.g.includes(g))) return false;
    if (m.vote && (x.v || 0) < m.vote) return false;
    if (m.cnt && x.n != null && x.n < m.cnt) return false;
    if (m.maxCnt && x.n != null && x.n > m.maxCnt) return false;
    if (m.maxY && !(x.y && x.y <= m.maxY)) return false;
    if (m.langs && !m.langs.includes(x.l)) return false;
    if (m.country && x.c && !x.c.includes(m.country)) return false;
    if (m.maxDur && x.r && x.r > m.maxDur) return false;
    if (m.needKw && x.k && !m.needKw.some((k) => x.k.includes(k))) return false;
    return true;
  };
  // bônus para quem tem as palavras-chave do clima (não tira ninguém)
  const kwBonus = (meta) => {
    const ms = moodsOn();
    if (!ms.length || !meta?.k) return 0;
    const hits = ms.reduce((s, m) => s + (m.kw || []).filter((k) => meta.k.includes(k)).length, 0);
    return Math.min(hits, 2) * 0.4;
  };
  const decOk = (y) => {
    if (!f().dec) return true;
    if (!y) return false;
    if (f().dec === 'old') return y < 1970;
    const d = Number(f().dec);
    return y >= d && y < d + 10;
  };
  // Para resultados de busca do TMDB (não têm duração, país nem palavras-chave)
  const passesQuick = (m) => {
    const x = { g: m.genre_ids || [], y: yearOf(m.release_date), v: m.vote_average || 0, n: m.vote_count ?? null, l: m.original_language };
    return (!f().genre || x.g.includes(Number(f().genre))) && (!f().vote || x.v >= f().vote) && decOk(x.y)
      && (!f().lang || x.l === f().lang) && moodsOn().every((md) => moodOk(md, x));
  };
  // Para filmes com dados completos
  const passes = (meta) => {
    if (!meta) return !filterOn();
    if (f().dur && !(meta.r && meta.r <= f().dur)) return false;
    if (f().genre && !meta.g.includes(Number(f().genre))) return false;
    if (f().vote && meta.v < f().vote) return false;
    if (!decOk(meta.y)) return false;
    if (f().country && !(meta.c || []).includes(f().country)) return false;
    if (f().lang && meta.l !== f().lang) return false;
    return moodsOn().every((md) => moodOk(md, { ...meta, n: meta.n ?? null }));
  };
  // A busca no TMDB usa o clima mais restrito; o app confere o outro depois
  const strict = (m) => (m.needKw ? 4 : 0) + (m.all ? 3 : 0) + (m.country || m.langs || m.maxY ? 2 : 0) + (m.any ? 1 : 0);
  const filterParams = () => {
    const ms = [...moodsOn()].sort((a, b) => strict(b) - strict(a));
    const main = ms[0];
    const all = [...new Set([...ms.flatMap((m) => m.all || []), ...(f().genre ? [Number(f().genre)] : [])])];
    const withG = all.length ? all.join(',') : main?.any ? main.any.join('|') : '';
    const none = [...new Set(ms.flatMap((m) => m.none || []))];
    const top = (k) => Math.max(0, ...ms.map((m) => m[k] || 0));
    const low = (k) => Math.min(Infinity, ...ms.map((m) => m[k] || Infinity));
    const vote = Math.max(f().vote || 0, top('vote'));
    const cnt = Math.max(f().vote ? 100 : 0, top('cnt'));
    const maxCnt = low('maxCnt');
    const maxY = low('maxY');
    const dec = f().dec;
    let lte = dec === 'old' ? '1969-12-31' : dec ? `${Number(dec) + 9}-12-31` : '';
    if (maxY < Infinity && (!lte || Number(lte.slice(0, 4)) > maxY)) lte = `${maxY}-12-31`;
    const langs = ms.find((m) => m.langs)?.langs;
    const needKw = ms.find((m) => m.needKw)?.needKw;
    const dur = Math.min(f().dur || Infinity, low('maxDur'));
    return {
      'with_runtime.lte': dur < Infinity ? dur : '',
      'with_runtime.gte': dur < Infinity ? 1 : '',
      with_genres: withG,
      without_genres: none.join(','),
      'vote_average.gte': vote || '',
      'vote_count.gte': cnt || '',
      'vote_count.lte': maxCnt < Infinity ? maxCnt : '',
      'primary_release_date.gte': dec && dec !== 'old' ? `${dec}-01-01` : '',
      'primary_release_date.lte': lte,
      with_origin_country: f().country || ms.find((m) => m.country)?.country || '',
      with_original_language: f().lang || (langs ? langs.join('|') : ''),
      with_keywords: needKw ? needKw.join('|') : '',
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
  // Acha no TMDB todos os filmes já vistos (com ou sem nota), porque o nome às vezes muda entre os sites
  async function ensureSeen(progress = () => {}) {
    await resolveMany(people().flatMap((p) => [...p.data.watched, ...p.data.ratings]), (d, t) => { if (d < t) progress(`Conferindo o que ${duoOn() ? 'vocês já viram' : 'você já viu'}: ${d} de ${t} filmes…`); });
    buildSeen();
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
      return !(c === 0 || (c && cache.meta[c.id] && 'k' in cache.meta[c.id]));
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
    watchlist: { all: [], list: [], i: -1, total: 0, sig: '', seen: new Set() },
    trending: { list: [], i: -1 },
    foryou: { list: [], ranked: [], i: -1, scanned: 0 },
  };
  const avoid = new Set(); // filmes que não devem voltar agora (os que estavam nos cartões)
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
      const known = []; // todos os filmes da watchlist que deu para conferir
      const unsure = []; // achados, mas sem saber onde passam agora
      let failed = 0;
      let done = 0;
      await pool(wl, 6, async (item) => {
        let m = null;
        try {
          m = await resolve(item);
          if (m && !seenIds.has(m.id)) {
            const ok = await fits(m.id);
            const meta = ok ? await metaOf(m.id) : null;
            known.push(m.id);
            if (ok) found.push({ id: m.id, owners: item.owners, meta });
          }
        } catch (e) { // falhou só este filme: pula e segue com os outros
          failed += 1;
          if (m) unsure.push(m.id);
          if (!state.token || (failed >= 8 && failed * 2 > done)) throw e; // está tudo fora do ar
        }
        progress(`Olhando ${duoOn() ? 'as watchlists' : 'sua watchlist'}: ${++done} de ${wl.length}…`);
      });
      rec.watchlist = { all: found, list: [], i: -1, total: wl.length, failed, sig, at: failed ? 0 : Date.now(), seen: new Set() };
      if (!duoOn() && !state.off) await checkNews(found, known, unsure);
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
    if (!f().genre && !f().moods.length) {
      const top = Object.entries(p.gN).filter(([g, v]) => v > 0 && p.st.g[g].n >= 5).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([g]) => g); // todos os gêneros que você curte (até 6)
      if (top.length) extra.with_genres = top.join('|');
    }
    const found = await discover(extra, [1, 2, 3, 4, 5]);
    for (const x of found) add(x).avail = !state.off; // no modo normal, a busca já veio dos seus streamings

    // 3) ordenar: primeiro uma nota rápida, depois a completa (com diretores, atores e duração) para os melhores
    const maxRec = Math.max(0.001, ...[...cands.values()].map((c) => c.rec));
    for (const c of cands.values()) c.rec = (c.rec / maxRec) * 3; // o mais indicado vale 3; os outros, proporcional
    const quality = (m) => ((m.vote_average || 6) - 6.5) * 0.3;
    let list = [...cands.values()].filter((c) => !isSeen(c.m) && !matches(listKeys, c.m) && passesQuick(c.m));
    for (const c of list) c.score = c.rec + affinity(p, c.m.genre_ids, null).total + quality(c.m);
    list.sort((a, b) => b.score - a.score);
    // confere onde passam os 300 que mais combinam (antes eram só 70, e com poucos streamings podia não sobrar nenhum)
    list = list.slice(0, 300);
    done = 0;
    const avail = await pool(list, 8, async (c) => {
      const ok = c.avail || await fits(c.m.id).catch(() => false);
      progress(`Conferindo onde passam: ${++done} de ${list.length}…`);
      return ok;
    });
    list = list.filter((c, k) => avail[k]);
    for (const c of list) c.avail = true;
    list = list.slice(0, 70);
    done = 0;
    await pool(list, 6, async (c) => {
      c.meta = await metaOf(c.m.id);
      c.aff = affinity(p, c.m.genre_ids, c.meta);
      c.fit = c.rec + c.aff.total; // quanto combina com o gosto, sem contar a nota do público
      c.score = c.fit + quality(c.m) + kwBonus(c.meta);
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
      if (!isHidden(c.m.id) && !shownElsewhere('c-foryou', c.m.id) && !avoid.has(c.m.id)) return c;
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

  // =====================================================================
  // Telas (versão "com cara de app")
  // =====================================================================
  const ic = (id) => `<svg class="i"><use href="#${id}"/></svg>`;
  const fmtDur = (r) => (r ? `${Math.floor(r / 60)}h${String(r % 60).padStart(2, '0')}` : '');
  const TONES = ['#7d2b3b', '#2b4a6b', '#3a7a5a', '#8a6b3a', '#5a6b2b', '#2b6b6b', '#8a2b2b', '#5a2b6b'];
  const tone = (id) => TONES[hash(String(id)) % TONES.length];
  const ini = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;
  const posterHtml = (path, title, size = 'w342') => (path
    ? `<img class="poster" loading="lazy" alt="Pôster de ${esc(title)}" src="${IMG}${size}${esc(path)}">`
    : `<div class="noposter">${esc(title)}</div>`);
  const cardOf = { watchlist: 'c-watchlist', trending: 'c-trending', foryou: 'c-foryou' };
  const filmBox = (cardId) => $(`#${cardId} .film`);
  const setActs = (cardId, on) => { for (const b of $$(`#${cardId} .acts button`)) b.disabled = !on; };
  const slim = (m) => ({ title: m.title, original_title: m.original_title, release_date: m.release_date });
  const cur = {}; // o que está em cada cartão agora: {id, why, rec, m}

  // ---------- "Sugestões de hoje": ficam iguais até o João atualizar ----------
  const todaySig = () => JSON.stringify(['v2', state.filter, state.off ? 'off' : state.providers.map((p) => p.id).sort((a, b) => a - b), duoOn(), state.lb?.at || 0, duoOn() ? state.partner?.lb?.at || 0 : 0]);
  function saveToday(k, pick) {
    const h = LS.get('hoje', null);
    if (!h || h.sig !== todaySig()) return;
    h.cards[k] = pick;
    LS.set('hoje', h);
  }

  function pickTrailer(videos) {
    const yt = (videos?.results || []).filter((v) => v.site === 'YouTube' && /^[\w-]{6,20}$/.test(v.key));
    const rank = (v) => (v.type === 'Trailer' ? 0 : v.type === 'Teaser' ? 1 : 2) + (v.iso_639_1 === 'pt' ? 0 : 0.5) + (v.official ? 0 : 0.2);
    return yt.sort((a, b) => rank(a) - rank(b))[0]?.key || '';
  }

  // Tudo o que um cartão precisa de um filme
  async function filmData(id) {
    const [d, w, on, meta] = await Promise.all([
      tmdb(`/movie/${id}`, { language: 'pt-BR', append_to_response: 'videos', include_video_language: 'pt,en,null' }),
      providersOf(id),
      availOn(id),
      metaOf(id),
    ]);
    if (!d) return null;
    const logo = (p) => (p.logo ? `<img alt="" src="${IMG}w92${esc(p.logo)}">` : '');
    let whereText;
    let pills;
    if (state.off) {
      whereText = w.shop.length ? `Para alugar ou comprar em ${listNames(w.shop.slice(0, 3))}` : 'Só em mídia física (DVD ou Blu-ray)';
      pills = `<span class="pill">${ic('i-store')}${esc(w.shop.length ? 'Alugar ou comprar: ' + listNames(w.shop.slice(0, 2)) : 'Mídia física (DVD ou Blu-ray)')}</span>`;
    } else if (on.length) {
      whereText = `Está ${on.length === 1 ? 'no' : 'em'} ${listNames(on.map((p) => p.name))}`;
      pills = on.map((p) => `<span class="pill">${logo(p)}${esc(p.name)}</span>`).join('');
    } else {
      whereText = await whereLabel(id);
      pills = `<span class="pill">${esc(whereText)}</span>`;
    }
    return { d, w, on, meta, y: yearOf(d.release_date), whereText, pills, trailer: pickTrailer(d.videos) };
  }
  const setData = (box, id, x) => { box.dataset.id = id; box.dataset.title = x.d.title; box.dataset.year = x.y || ''; box.dataset.where = x.whereText; };
  function quickHtml(id, x, compact) {
    const link = /^https:\/\//.test(x.w.link) && (x.on.length || x.w.shop.length || x.w.sn.length) ? x.w.link : '';
    return `<div class="quick">
      ${x.trailer ? `<button type="button" class="press" data-yt="${esc(x.trailer)}">${ic('i-play')}Trailer</button>` : ''}
      ${link ? `<a class="press" href="${esc(link)}" target="_blank" rel="noopener">${ic(state.off ? 'i-store' : 'i-tv')}Assistir</a>` : ''}
      ${compact ? '' : `<a class="press" href="https://letterboxd.com/tmdb/${encodeURIComponent(id)}/" target="_blank" rel="noopener">${ic('i-lb')}Letterboxd</a>`}
      <button type="button" class="press share">${ic('i-share')}Enviar</button></div>`;
  }
  const predHtml = (meta, r) => {
    const p = predict(meta, r);
    return p ? `<span class="pill pred">${duoOn() ? 'Vocês dariam' : 'Você daria'} <span class="stars">${stars(p)}</span></span>` : '';
  };

  async function renderFilm(cardId, id, why, opts = {}) {
    const box = filmBox(cardId);
    const x = await filmData(id);
    if (!x) { emptyCard(cardId, 'Não consegui carregar esse filme. Toque em "Sortear outro".'); return; }
    const { d, meta, y } = x;
    const info = [y, fmtDur(d.runtime), (d.genres || []).slice(0, 2).map((g) => g.name).join(', ')].filter(Boolean).join(' · ');
    setData(box, id, x);
    box.innerHTML = `<div class="top">${posterHtml(d.poster_path, d.title)}<div>
        <h3>${esc(d.title)}</h3>
        ${d.original_title && d.original_title !== d.title ? `<p class="orig">${esc(d.original_title)}</p>` : ''}
        <div class="meta">${esc(info)}</div>
        <div class="pills">${x.pills}${predHtml(meta, opts.rec || 0)}</div></div></div>
      <div class="why">${ic(cardId === 'c-foryou' ? 'i-spark' : cardId === 'c-trending' ? 'i-fire' : 'i-lb')}<span>${esc(why)}</span></div>
      ${d.overview ? `<details><summary>Sinopse</summary><p>${esc(d.overview)}</p></details>` : ''}
      ${quickHtml(id, x)}`;
  }
  async function put(k, pick) {
    filmBox(cardOf[k]).dataset.id = pick.id; // reserva já, para outro cartão não pegar o mesmo filme
    await renderFilm(cardOf[k], pick.id, pick.why, { rec: pick.rec });
    cur[k] = pick;
    saveToday(k, pick);
  }

  const SK = `<div class="top"><div class="sk" style="aspect-ratio:2/3;border-radius:12px"></div><div><div class="sk" style="height:22px;width:85%"></div><div class="sk sk-line" style="width:60%"></div><div class="sk sk-line" style="width:45%;height:24px;border-radius:999px"></div></div></div><div style="padding:12px 14px 0"><div class="sk" style="height:56px;border-radius:12px"></div></div>`;
  function wait(cardId, text) {
    const b = filmBox(cardId);
    const s = b.querySelector('.loading-note span');
    if (s && !b.dataset.id) { s.textContent = text; return; }
    delete b.dataset.id;
    b.innerHTML = `<div class="loading"><p class="loading-note"><span>${esc(text)}</span></p></div>${SK}`;
  }
  function emptyExtra() {
    const ms = moodsOn();
    if (ms.length === 2) return `<div class="opts">${ms.map((m) => `<button type="button" class="btn ghost press" data-only-mood="${m.id}">Só ${esc(m.n)}</button>`).join('')}</div>`;
    return filterOn() ? '<button type="button" class="btn ghost press" data-clear-all>Tirar os filtros</button>' : '';
  }
  function emptyCard(cardId, text, extra = '') {
    const b = filmBox(cardId);
    delete b.dataset.id;
    b.innerHTML = `<div class="empty"><p>${esc(text)}</p>${extra}</div>`;
  }
  function putEmpty(k, text) {
    emptyCard(cardOf[k], text, emptyExtra());
    delete cur[k];
    saveToday(k, { empty: text });
  }
  const wlName = () => (duoOn() ? 'das watchlists de vocês' : 'da sua watchlist');

  // ---------- os três cartões ----------
  async function showWatchlist(chosen) {
    const w = rec.watchlist;
    w.seen ||= new Set();
    const ok = w.all.filter((x) => !isHidden(x.id) && passes(x.meta) && !shownElsewhere('c-watchlist', x.id));
    let it = chosen ? w.all.find((x) => x.id === chosen) : null;
    if (!it) {
      if (!ok.length) {
        if (!w.total) return putEmpty('watchlist', duoOn() ? 'As watchlists de vocês estão vazias no .zip.' : 'Sua watchlist está vazia no arquivo do Letterboxd.');
        if (w.failed) throw new Error(`Não consegui conferir ${plural(w.failed, 'filme', 'filmes')} ${wlName()} agora. Toque em atualizar para tentar de novo.`);
        return putEmpty('watchlist', withFilter(state.off
          ? `Todos os filmes ${wlName()} estão em algum streaming agora.`
          : `Nenhum filme ${wlName()} está ${noPrefix()}${pname()} agora.`));
      }
      // sorteia sem repetir até passar por todos
      let pool1 = ok.filter((x) => !avoid.has(x.id));
      if (!pool1.length) pool1 = ok;
      let fresh = pool1.filter((x) => !w.seen.has(x.id));
      if (!fresh.length) { w.seen.clear(); fresh = pool1; }
      it = fresh[Math.floor(Math.random() * fresh.length)];
      w.seen.add(it.id);
    }
    const n = Math.max(ok.length, 1);
    let why = n === 1
      ? `É o único filme ${wlName()} que ${isWhere(false)}${filterOn() ? ' com esses filtros' : ''}.`
      : `Sorteado entre ${n} filmes ${wlName()} que ${isWhere(true)}${filterOn() ? ' com esses filtros' : ''}.`;
    if (chosen) why = `Escolhido por você entre os filmes ${wlName()}.`;
    if (duoOn()) why += it.owners.length > 1 ? ' Está na lista dos dois!' : it.owners[0] === 'eu' ? ' Está na sua lista.' : ` Está na lista de ${partnerName()}.`;
    await put('watchlist', { id: it.id, why });
  }

  async function showTrending(chosen) {
    const t = rec.trending;
    const ok = t.list.filter((m) => !isHidden(m.id) && !shownElsewhere('c-trending', m.id));
    let m = chosen ? t.list.find((x) => x.id === chosen) : null;
    if (!m) {
      if (!ok.length) return putEmpty('trending', withFilter(`Não achei filme em alta ${inWhere()} que ${duoOn() ? 'vocês ainda não viram' : 'você ainda não viu'}.`));
      const cand = ok.filter((x) => !avoid.has(x.id));
      const use = cand.length ? cand : ok;
      const order = [...use.filter((x) => t.list.indexOf(x) > t.i), ...use.filter((x) => t.list.indexOf(x) <= t.i)];
      for (const x of order.slice(0, 20)) if (await fits(x.id).catch(() => false)) { m = x; break; } // confere onde passa antes de mostrar
      m ||= order[0];
    }
    t.i = t.list.indexOf(m);
    const where = state.providers.length === 1 ? `do ${pname()}` : 'entre os seus streamings';
    await put('trending', {
      id: m.id,
      m: slim(m),
      why: state.off
        ? 'Está entre os filmes mais populares agora e não está em nenhum streaming no Brasil.'
        : `É o ${m.rank}º filme mais popular ${where} agora${moodsOn().length ? ' com esse clima' : ''}.`,
    });
  }

  async function showForYou(chosen) {
    const fy = rec.foryou;
    if (fy.none) return putEmpty('foryou', 'Para essa sugestão eu preciso das notas. Envie a exportação completa do Letterboxd.');
    if (fy.failed) return putEmpty('foryou', 'Não consegui montar essa sugestão agora. Toque em atualizar para tentar de novo.');
    let c = chosen ? fy.list.find((x) => x.m.id === chosen) : null;
    if (c) fy.i = fy.list.indexOf(c);
    else {
      wait('c-foryou', `Procurando ${inWhere()}…`);
      c = await nextForYou();
      if (!c) {
        const ok = fy.list.filter((x) => !isHidden(x.m.id) && !shownElsewhere('c-foryou', x.m.id));
        if (!ok.length) return putEmpty('foryou', withFilter(`Não achei nada ${inWhere()} que combine de verdade com ${duoOn() ? 'o gosto de vocês' : 'o seu gosto'}.`));
        c = ok[0]; fy.i = fy.list.indexOf(c); // acabou a lista: volta ao começo
      }
    }
    await put('foryou', { id: c.m.id, m: slim(c.m), why: await whyForYou(c), rec: c.rec });
  }
  const shows = { watchlist: showWatchlist, trending: showTrending, foryou: showForYou };

  function setTitles() {
    const off = state.off ? ', fora dos streamings' : '';
    $('#c-watchlist .kind span').textContent = (duoOn() ? 'Das watchlists de vocês' : 'Da sua watchlist') + off;
    $('#c-trending .kind span').textContent = state.off ? 'Em alta, fora dos streamings' : state.providers.length === 1 ? `Em alta no ${state.providers[0].name}` : 'Em alta nos seus streamings';
    $('#c-foryou .kind span').textContent = (duoOn() ? 'Vocês devem gostar' : 'Você deve gostar') + off;
    const ps = state.providers.map((p) => p.name);
    $('#where-sub').textContent = state.off ? 'Fora dos streamings' : ps.length > 3 ? `${ps.length} streamings` : listNames(ps);
  }
  function drawWho() {
    const b = $('#who-btn');
    b.hidden = !state.partner?.lb;
    if (b.hidden) return;
    b.classList.toggle('on', duoOn());
    b.innerHTML = `<span class="av">J</span>${duoOn() ? `<span class="av">${esc(ini(partnerName()))}</span>` : ''}<span>${duoOn() ? 'Com ' + esc(partnerName()) : 'Só eu'}</span>${ic('i-down')}`;
    b.setAttribute('aria-label', duoOn() ? `Sugestões para você e ${partnerName()}. Toque para ver só as suas.` : `Sugestões só para você. Toque para incluir ${partnerName()}.`);
  }

  // ---------- montar as sugestões ----------
  let running = false;
  let runAgain = false;
  let listsSig = '';
  let listsP = null;
  function ensureLists() {
    const sig = todaySig();
    if (listsSig === sig && listsP) return listsP;
    listsSig = sig;
    listsP = (async () => {
      await ensureSeen();
      const taste = await getTaste().then((t) => { curTaste = t; if (t) moodOrderFrom(t.p); return t; }).catch(() => null);
      rec.trending = { list: [], i: -1 };
      await Promise.all([
        buildWatchlist().catch(() => {}),
        buildTrending().catch(() => {}),
        buildForYou(() => {}, taste).catch(() => { rec.foryou = { list: [], ranked: [], i: -1, scanned: 0, failed: true }; }),
      ]);
    })();
    listsP.catch(() => { if (listsSig === sig) listsSig = ''; }); // não deu: tenta de novo na próxima vez
    return listsP;
  }

  // Conta o que está mexendo nos cartões agora, para a sincronização esperar
  let busy = 0;
  const busyWith = (fn) => async (...a) => { busy += 1; try { return await fn(...a); } finally { busy -= 1; } };
  const run = busyWith(runNow);
  const restoreOrRun = busyWith(restoreNow);
  const cardAction = busyWith(cardActionNow);

  async function runNow() {
    if (running) { runAgain = true; return; }
    if (onbStep()) { showOnboarding(); return; }
    running = true;
    const rb = $('#refresh');
    rb.disabled = true;
    rb.classList.add('spin');
    avoid.clear();
    for (const k of Object.keys(cardOf)) { const id = filmBox(cardOf[k]).dataset.id; if (id) avoid.add(Number(id)); }
    setTitles();
    drawWho();
    const sig = todaySig();
    LS.set('hoje', { sig, cards: {}, at: Date.now() });
    for (const k of Object.keys(cardOf)) { wait(cardOf[k], 'Carregando…'); setActs(cardOf[k], false); delete cur[k]; }
    buildSeen();
    rec.trending = { list: [], i: -1 };
    rec.foryou = { list: [], ranked: [], i: -1, scanned: 0, failed: true };
    const pSeen = ensureSeen((t) => { for (const k of Object.keys(cardOf)) wait(cardOf[k], t); }); // antes de sugerir qualquer filme
    const pTaste = pSeen.then(() => getTaste((t) => wait('c-foryou', t))).then((t) => { curTaste = t; if (t) moodOrderFrom(t.p); return t; }).catch(() => null);
    const bW = pSeen.then(() => buildWatchlist((t) => wait('c-watchlist', t)));
    const bT = pSeen.then(buildTrending);
    const bF = Promise.all([pTaste, pSeen]).then(([t]) => buildForYou((x) => wait('c-foryou', x), t));
    listsSig = sig;
    listsP = Promise.allSettled([bW, bT, bF]);
    pSeen.catch(() => { if (listsSig === sig) listsSig = ''; });
    const show = async (k, build, after = [], before = null) => {
      const id = cardOf[k];
      try {
        await build;
        await Promise.allSettled([pTaste, ...after]); // espera os outros cartões para não repetir filme
        if (before) await before().catch(() => {});
        await shows[k]();
      } catch (e) {
        emptyCard(id, e.message || 'Algo deu errado. Toque em atualizar para tentar de novo.');
      }
      setActs(id, true);
    };
    const sW = show('watchlist', bW);
    const sT = show('trending', bT, [sW]); // um cartão de cada vez, para não repetir filme
    await Promise.all([sW, sT, show('foryou', bF, [sW, sT])]);
    await pickDaily().catch(() => {}); // depois dos cartões: o filme do dia não tira o único filme de "Pra você"
    avoid.clear();
    rb.disabled = false;
    rb.classList.remove('spin');
    running = false;
    drawNews();
    discSig = '';
    if (!$('#s-descobrir').hidden) runDiscoveries();
    if (runAgain) { runAgain = false; refreshIfChanged(); }
  }

  // Abre o app: mostra as sugestões guardadas; só troca o cartão cujo filme foi visto ou escondido
  async function restoreNow() {
    const h = LS.get('hoje', null);
    if (!h || h.sig !== todaySig()) return run();
    setTitles();
    drawWho();
    for (const k of Object.keys(cardOf)) { wait(cardOf[k], 'Carregando…'); setActs(cardOf[k], false); }
    buildSeen();
    await ensureSeen((x) => { for (const k of Object.keys(cardOf)) wait(cardOf[k], x); }).catch(() => {});
    const t = await getTaste((x) => wait('c-foryou', x)).catch(() => null);
    curTaste = t;
    if (t) moodOrderFrom(t.p);
    buildSeen();
    const daily = LS.get('daily', null);
    const dailyOk = daily && daily.date === todayStr() && await stillOk(daily.id).catch(() => true);
    if (dailyOk) renderDaily(daily);
    const bad = [];
    const gone = [];
    await Promise.all(Object.keys(cardOf).map(async (k) => {
      const c = h.cards[k];
      const id = cardOf[k];
      if (!c) { bad.push(k); return; }
      if (c.empty) { bad.push(k); return; } // cartão vazio: tenta de novo ao abrir
      if (isHidden(c.id) || seenIds.has(c.id) || (c.m && isSeen({ id: c.id, ...c.m }))) { bad.push(k); return; }
      if (!(await stillOk(c.id).catch(() => true))) { gone.push(c.id); bad.push(k); return; } // saiu do streaming
      try { await renderFilm(id, c.id, c.why, { rec: c.rec }); cur[k] = c; } catch { bad.push(k); return; }
      setActs(id, true);
    }));
    drawNews();
    if (!bad.length && dailyOk) { ensureLists().catch(() => {}); return; } // prepara o "Sortear outro" em segundo plano
    for (const k of bad) wait(cardOf[k], 'Trocando por outro…');
    for (const id of gone) avoid.add(id);
    await ensureLists().catch(() => {});
    for (const k of bad) {
      try { await shows[k](); } catch (e) { emptyCard(cardOf[k], e.message); }
      setActs(cardOf[k], true);
    }
    if (!dailyOk) await pickDaily().catch(() => {});
    for (const id of gone) avoid.delete(id);
  }

  function refreshIfChanged() {
    if (!started || onbStep()) return;
    setTitles();
    drawWho();
    drawSettings();
    drawFilterBar();
    const h = LS.get('hoje', null);
    if (!h || h.sig !== todaySig()) run();
  }

  // Ao voltar para o app: envia o que ficou guardado e busca o que mudou nos outros aparelhos
  let syncAt = 0;
  let syncT = null;
  let syncing = false;
  const canApply = () => !busy && !surprising && !$('#sheet-root').innerHTML;
  async function resync() {
    if (!started || !state.token || onbStep() || wiping || syncing || Date.now() - syncAt < 10e3) return;
    clearTimeout(syncT);
    if (!canApply()) { syncT = setTimeout(resync, 3000); return; } // no meio de alguma coisa: espera
    syncing = true;
    let changed = [];
    let late = false;
    try {
      changed = await pullData(() => { late = !canApply(); return !late; });
      if (!late) syncAt = Date.now();
    } catch { /* sem internet: tenta na próxima volta */ }
    syncing = false;
    if (late) { syncT = setTimeout(resync, 3000); return; }
    if (!changed.length || !state.token) return;
    if (onbStep()) { showOnboarding(); return; }
    drawMoods();
    drawFilterBar();
    drawSettings();
    setTitles();
    drawWho();
    if (changed.includes('chegou')) drawNews();
    if (changed.some((k) => k !== 'ordens' && k !== 'surpresas' && k !== 'wlavail' && k !== 'chegou')) restoreOrRun();
  }

  // "Sortear outro" e "Não quero ver"
  async function cardActionNow(k, hide) {
    const id = cardOf[k];
    const box = filmBox(id);
    const prevId = box.dataset.id ? Number(box.dataset.id) : null;
    if (hide) {
      if (!prevId) return;
      const prev = cur[k];
      state.hidden[prevId] = { t: box.dataset.title, y: box.dataset.year };
      LS.set('hidden', state.hidden);
      toast(`"${box.dataset.title}" não vai mais aparecer.`, async () => {
        delete state.hidden[prevId];
        LS.set('hidden', state.hidden);
        drawSettings();
        if (prev) { setActs(id, false); wait(id, 'Voltando…'); try { await put(k, prev); } catch (e) { emptyCard(id, e.message); } setActs(id, true); }
      });
      drawSettings();
    }
    setActs(id, false);
    if (prevId) avoid.add(prevId);
    wait(id, 'Procurando outro…');
    try { await ensureLists(); await shows[k](); } catch (e) { emptyCard(id, e.message); }
    if (prevId) avoid.delete(prevId);
    setActs(id, true);
  }

  // ---------- mais opções ----------
  async function optionsFor(k) {
    const cardId = cardOf[k];
    const curId = filmBox(cardId).dataset.id;
    const okId = (id) => !isHidden(id) && String(id) !== curId && !shownElsewhere(cardId, id);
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

  // ---------- compartilhar ----------
  async function share(box) {
    const { title, year, where, id } = box?.dataset || {};
    if (!id) return;
    const url = `https://letterboxd.com/tmdb/${id}/`;
    const text = `Bora assistir ${title}${year ? ` (${year})` : ''}? ${where}.`;
    const mobile = matchMedia('(pointer: coarse)').matches;
    if (mobile && navigator.share) {
      try { await navigator.share({ title, text, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text + ' ' + url)}`, '_blank', 'noopener');
  }

  // ---------- filme do dia (versão compacta, no topo) ----------
  async function pickDaily() {
    const today = todayStr();
    const saved = LS.get('daily', null);
    if (saved && saved.date === today && await stillOk(saved.id).catch(() => true)) return renderDaily(saved);
    if (rec.foryou.none || rec.foryou.failed) return;
    await fillForYou(8);
    const cands = rec.foryou.list.filter((c) => !isHidden(c.m.id) && !shownElsewhere('c-daily', c.m.id)).slice(0, 5);
    if (!cands.length) return;
    const c = cands[hash(today) % cands.length];
    const d = { date: today, id: c.m.id, why: await whyForYou(c), rec: c.rec };
    LS.set('daily', d);
    await renderDaily(d);
  }
  async function renderDaily(dd) {
    const box = filmBox('c-daily');
    try {
      const x = await filmData(dd.id);
      if (!x) { $('#c-daily').hidden = true; return; }
      const { d, meta, y } = x;
      const dir = meta?.d?.[0]?.[1];
      setData(box, dd.id, x);
      box.innerHTML = `${posterHtml(d.poster_path, d.title, 'w185')}<div>
        <div class="label">Filme do dia</div><h3>${esc(d.title)}</h3>
        <div class="muted small">${esc([y, fmtDur(d.runtime), dir].filter(Boolean).join(' · '))}</div>
        <p class="why">${esc(dd.why)}</p>
        <div class="row wide">${x.pills}${predHtml(meta, dd.rec || 0)}</div>
        ${quickHtml(dd.id, x, true)}</div>`;
      $('#c-daily').hidden = false;
    } catch { $('#c-daily').hidden = true; }
  }

  // ---------- aviso: chegou da sua watchlist ----------
  async function checkNews(found, known, unsure) {
    const sig = state.providers.map((p) => p.id).sort().join('|');
    const prev = LS.get('wlavail', null);
    const same = !!prev && prev.sig === sig && prev.v === 3;
    // o que não deu para conferir agora continua como estava
    const keep = (list) => (same ? unsure.filter((id) => list.includes(id)) : []);
    LS.set('wlavail', { v: 3, sig, ids: [...found.map((x) => x.id), ...keep(prev?.ids || [])], all: [...known, ...keep(prev?.all || [])] });
    if (!same) return; // primeira vez ou streamings mudaram: só guarda
    // só é novidade se o filme já estava na watchlist antes e ainda não estava nos streamings
    const fresh = found.filter((x) => prev.all.includes(x.id) && !prev.ids.includes(x.id) && !isHidden(x.id)).map((x) => x.id);
    if (!fresh.length) return;
    const ch = LS.get('chegou', { items: [] });
    const now = Date.now();
    ch.items = [...fresh.map((id) => ({ id, at: now })), ...(ch.items || []).filter((x) => !fresh.includes(x.id))].slice(0, 12);
    ch.seen = false;
    LS.set('chegou', ch);
    drawNews();
  }
  const newsItems = () => (LS.get('chegou', null)?.items || []).filter((x) => !isHidden(x.id) && !seenIds.has(x.id) && Date.now() - x.at < 21 * DAY);
  async function drawNews() {
    const ch = LS.get('chegou', null);
    const box = $('#news');
    const items = newsItems();
    if (!ch || ch.seen || !items.length || state.off || duoOn()) { box.hidden = true; return; }
    const batch = items.filter((x) => x.at === items[0].at).slice(0, 3);
    const names = await pool(batch, 3, async (x) => {
      const [m, on] = await Promise.all([metaOf(x.id), availOn(x.id)]);
      return m ? `${m.t}${on.length ? ` (${on[0].name})` : ''}` : null;
    });
    const list = names.filter(Boolean);
    if (!list.length) { box.hidden = true; return; }
    box.innerHTML = `<span class="dot">${ic('i-bell')}</span><p><b>Chegou da sua watchlist:</b> ${esc(listNames(list))}.</p><button type="button" class="icon-btn press" id="news-x" aria-label="Fechar aviso">${ic('i-x')}</button>`;
    box.hidden = false;
  }

  // =====================================================================
  // Descobrir
  // =====================================================================
  const miniBtn = (id, m, line) => `<button type="button" class="mini press" data-film="${id}" data-line="${esc(line)}">${posterHtml(m.p, m.t, 'w185')}<b>${esc(m.t)}</b><small>${esc(line)}</small></button>`;
  const bWait = (id, t) => { $('#' + id).innerHTML = `<p class="bwait">${esc(t)}</p>`; };
  const bEmpty = (id, t) => { $('#' + id).innerHTML = `<p class="rail-empty">${esc(t)}</p>`; };
  let discTk = 0;
  let discSig = '';

  function runDiscoveries() {
    if (onbStep()) return;
    const sig = todaySig();
    if (discSig === sig) return;
    discSig = sig;
    const tk = ++discTk;
    bWait('b-double', 'Montando uma sessão dupla…');
    bWait('b-filmo', 'Procurando os filmes dos seus diretores favoritos…');
    bWait('b-cinema', 'Procurando estreias…');
    drawNewsRail();
    ensureLists().then(() => showDouble(true, tk)).catch((e) => bEmpty('b-double', e.message));
    loadFilmo(tk).catch((e) => bEmpty('b-filmo', e.message));
    loadCinema(tk).catch((e) => bEmpty('b-cinema', e.message));
  }

  async function drawNewsRail() {
    const items = state.off ? [] : newsItems();
    if (!items.length) return bEmpty('b-news', state.off ? 'Esta parte só vale para quem marca streamings.' : 'Nada novo da sua watchlist nos últimos dias. Quando algo chegar, aparece aqui.');
    const rows = await pool(items.slice(0, 8), 4, async (x) => {
      const [m, on] = await Promise.all([metaOf(x.id), availOn(x.id)]);
      return m && on.length ? miniBtn(x.id, m, `Chegou ${on.length === 1 ? 'no' : 'em'} ${listNames(on.map((p) => p.name))}`) : '';
    });
    const html = rows.join('');
    if (!html) return bEmpty('b-news', 'Nada novo da sua watchlist nos últimos dias.');
    $('#b-news').innerHTML = `<div class="rail">${html}</div>`;
  }

  // Sessão dupla: um filme que combina com você + um que "conversa" com ele
  const dbl = { i: -1, recs: new Map() };
  async function showDouble(reset, tk = discTk, again = false) {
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
        if (tk !== discTk) return;
        dbl.i = k;
        return renderDouble(A.m.id, B.id);
      }
    }
    if (dbl.i > -1 && !again) { dbl.i = -1; return showDouble(false, tk, true); } // volta ao começo
    bEmpty('b-double', withFilter(`Não achei uma boa dupla ${inWhere()} agora.`));
    $('#dbl-again').hidden = true;
  }
  async function renderDouble(a, b) {
    const [ma, mb, wa, wb] = await Promise.all([metaOf(a), metaOf(b), whereLabel(a), whereLabel(b)]);
    const dir = ma.d.find(([id]) => mb.d.some(([j]) => j === id));
    const act = ma.a.find(([id]) => mb.a.some(([j]) => j === id));
    const why = dir ? `Os dois são de ${dir[1]}.` : act ? `Os dois têm ${act[1]} no elenco.` : 'Quem gosta de um costuma gostar do outro.';
    $('#dbl-again').hidden = false;
    $('#b-double').innerHTML = `<article class="panel duo">${miniBtn(a, ma, '1º · ' + wa)}<span class="plus">+</span>${miniBtn(b, mb, '2º · ' + wb)}<div class="duo-foot"><p><b>${esc(why)}</b></p></div></article>`;
  }

  // Diretores e atores de todos os filmes que você viu (com ou sem nota)
  let peopleJob = null;
  let peopleSig = '';
  function seenPeople(progress = () => {}) {
    const sig = JSON.stringify([state.lb?.at, diaryActive() && state.diary.atualizado]);
    if (peopleJob && peopleSig === sig) return peopleJob;
    peopleSig = sig;
    peopleJob = (async () => {
      const lb = mine();
      const items = [...new Map([...lb.watched, ...lb.ratings].map((r) => [keyOf(r.name, r.year), r])).values()];
      await resolveMany(items, progress);
      const dirs = new Map();
      const acts = new Map();
      const add = (map, id, name, fid) => { if (!map.has(id)) map.set(id, { id, name, films: new Set() }); map.get(id).films.add(fid); };
      for (const r of items) {
        const m = cache.search[keyOf(r.name, r.year)];
        const meta = m && cache.meta[m.id];
        if (!meta) continue;
        for (const [id, name] of meta.d) add(dirs, id, name, m.id);
        for (const [id, name] of meta.a) add(acts, id, name, m.id);
      }
      return { dirs, acts, n: items.length };
    })();
    peopleJob.catch(() => { peopleJob = null; });
    return peopleJob;
  }
  // Quem você viu 2+ vezes: primeiro os mais vistos; empate, quem você mais curte
  const byCount = (a, b) => b.n - a.n || b.w - a.w;
  const byLike = (a, b) => b.w - a.w || b.n - a.n;
  // Ordem escolhida em cada lista (fica guardada e sincroniza)
  const ORD_LBL = { vistos: 'Mais vistos', curtidos: 'Mais curtidos', completar: 'Mais perto de completar' };
  const ordOf = (k) => LS.get('ordens', {})[k] || 'vistos';
  const sortBy = (v) => (v === 'curtidos' ? byLike : byCount);
  const ordChips = (k, opts) => `<div class="opts sort-chips" role="group" aria-label="Ordem">${opts.map((v) => `<button type="button" class="chip press" data-ord="${k}" data-v="${v}" aria-pressed="${ordOf(k) === v}">${ORD_LBL[v]}</button>`).join('')}</div>`;
  // Filmes já lançados que a pessoa dirigiu (guardado por 7 dias neste aparelho)
  const credCache = LS.get('cred', {});
  let credT;
  async function directedBy(id) {
    const c = credCache[id];
    if (c && Date.now() - c.t < 7 * DAY) return c.f;
    const cr = await tmdb(`/person/${id}/movie_credits`, { language: 'en-US' }); // em inglês, para comparar com os nomes do Letterboxd
    if (!cr) return null;
    const today = todayStr();
    const f = [...new Map((cr.crew || []).filter((x) => x.job === 'Director' && x.release_date && x.release_date <= today)
      .map((x) => [x.id, [x.id, x.title, x.original_title, x.release_date, x.vote_count || 0]])).values()];
    credCache[id] = { t: Date.now(), f };
    clearTimeout(credT);
    credT = setTimeout(() => LS.set('cred', credCache), 500);
    return f;
  }
  const missingOf = (x, f) => f.filter(([id, title, original_title, release_date]) => !x.films.has(id) && !isSeen({ id, title, original_title, release_date }));
  const rankPeople = (map, wN = {}, st = {}) => [...map.values()].filter((x) => x.films.size >= 2)
    .map((x) => ({ ...x, n: x.films.size, w: wN[x.id] || 0, st: st[x.id] }))
    .sort(byCount);
  // Filmes que representam a pessoa: os de nota alta, senão quaisquer vistos
  const titlesOf = (x, k = 2) => {
    const rated = [...new Set((x.st?.films || []).filter((r) => r.rating >= 3.5).sort((a, b) => b.rating - a.rating).map((r) => r.name))];
    const any = [...x.films].map((id) => cache.meta[id]?.t).filter(Boolean);
    return [...new Set([...rated, ...any])].slice(0, k);
  };

  // Complete a filmografia: diretores com 2 ou mais filmes vistos (com ou sem nota),
  // do que você mais curte para o que menos curte; 5 por vez, com "Mais 5 diretores"
  let filmoList = [];
  let filmoShown = 0;
  async function loadFilmo(tk) {
    if (!state.lb) return bEmpty('b-filmo', 'Envie seus dados do Letterboxd para ver seus diretores.');
    const taste = await getTaste(() => {}, { onlyMe: true }).catch(() => null);
    const ppl = await seenPeople((d, t) => { if (tk === discTk && d < t) bWait('b-filmo', `Lendo os filmes que você viu: ${d} de ${t}…`); });
    if (tk !== discTk) return;
    filmoList = rankPeople(ppl.dirs, taste?.p.dN, taste?.p.st.d);
    filmoShown = 0;
    if (!filmoList.length) return bEmpty('b-filmo', 'Ainda não há diretor com 2 filmes vistos por você.');
    await renderFilmo(tk);
  }
  async function renderFilmo(tk) {
    const mode = ordOf('filmo');
    $('#b-filmo').innerHTML = ordChips('filmo', ['vistos', 'curtidos', 'completar']) + '<div id="filmo-list"></div>';
    const box = $('#filmo-list');
    if (mode === 'completar') {
      let done = 0;
      box.innerHTML = `<p class="bwait">Calculando quanto falta de cada um… 0 de ${filmoList.length}</p>`;
      await pool(filmoList, 6, async (x) => {
        let f = null;
        try { f = await directedBy(x.id); } catch { f = null; }
        x.left = f && f.length ? missingOf(x, f).length : 1e9;
        const w = box.querySelector('.bwait');
        if (w) w.textContent = `Calculando quanto falta de cada um… ${++done} de ${filmoList.length}`;
      });
      if (tk !== discTk) return;
      filmoList.sort((a, b) => (a.left === 0) - (b.left === 0) || a.left - b.left || byCount(a, b));
    } else filmoList.sort(sortBy(mode));
    box.innerHTML = '';
    filmoShown = 0;
    await moreFilmo(tk);
  }
  async function dirBlock(x) {
    let f = null;
    try { f = await directedBy(x.id); } catch { f = null; }
    const miss = f && f.length ? missingOf(x, f) : null;
    const avgTxt = x.st ? ` · sua média ${stars(roundHalf(x.st.sum / x.st.n))}` : '';
    const leftTxt = miss ? (miss.length ? ` · faltam ${miss.length}` : ' · completo') : '';
    const head = `<div class="dir-h"><span class="avatar" style="background:${tone(x.id)}">${esc(ini(x.name))}</span><div><b>${esc(x.name)}</b><small>Você viu ${x.n} filmes${leftTxt}${avgTxt}</small></div></div>`;
    if (!miss) return `${head}<p class="rail-empty">Não consegui ver os filmes dessa pessoa agora.</p>`;
    if (!miss.length) return `${head}<p class="rail-empty">Completo! Você já viu todos os filmes dirigidos por essa pessoa.</p>`;
    const show = miss.filter((c) => !isHidden(c[0])).sort((a, b) => b[4] - a[4]).slice(0, 6);
    if (!show.length) return `${head}<p class="rail-empty">Os filmes que faltam estão entre os que você escondeu.</p>`;
    const rows = await pool(show, 5, async ([id]) => {
      const m = await metaOf(id);
      return m ? miniBtn(id, m, [m.y, await whereLabel(id)].filter(Boolean).join(' · ')) : '';
    });
    return `${head}<div class="rail">${rows.join('')}</div>`;
  }
  async function moreFilmo(tk) {
    const batch = filmoList.slice(filmoShown, filmoShown + 5);
    filmoShown += batch.length;
    const blocks = await pool(batch, 3, dirBlock);
    if (tk !== discTk) return;
    $('#b-filmo .filmo-more')?.remove();
    $('#filmo-list')?.insertAdjacentHTML('beforeend', blocks.join('')
      + (filmoShown < filmoList.length ? `<button type="button" class="btn ghost block press filmo-more" data-filmo-more>Mais 5 diretores (faltam ${filmoList.length - filmoShown})</button>` : ''));
  }

  // Estreias no cinema: filmes em cartaz e em breve no Brasil com diretores ou atores que você viu 2+ vezes,
  // de quem você mais curte para quem menos curte; 10 por vez, com "Mais estreias"
  let cineList = [];
  let cineShown = 0;
  async function loadCinema(tk) {
    if (!state.lb) return bEmpty('b-cinema', 'Envie seus dados do Letterboxd para ver as estreias.');
    const taste = await getTaste(() => {}, { onlyMe: true }).catch(() => null);
    const ppl = await seenPeople();
    buildSeen();
    const dN = taste?.p.dN || {};
    const aN = taste?.p.aN || {};
    const stD = taste?.p.st.d || {};
    const stA = taste?.p.st.a || {};
    const get = (path) => Promise.all([1, 2, 3, 4, 5].map((page) => tmdb(path, { region: REGION, language: 'en-US', page }).catch(() => null))).then((ps) => ps.flatMap((x) => x?.results || []));
    const [now, soon] = await Promise.all([get('/movie/now_playing'), get('/movie/upcoming')]);
    const items = new Map();
    for (const m of soon) items.set(m.id, { m, now: false });
    for (const m of now) items.set(m.id, { m, now: true });
    const today = todayStr();
    const list = [...items.values()].filter((x) => !isSeen(x.m) && !isHidden(x.m.id));
    const who = (map, id, wN, st) => { const x = map.get(id); return x && x.films.size >= 2 ? { ...x, n: x.films.size, w: wN[id] || 0, st: st[id] } : null; };
    const scored = (await pool(list, 6, async (x) => {
      const meta = await metaOf(x.m.id);
      if (!meta) return null;
      const d = meta.d.map(([id]) => who(ppl.dirs, id, dN, stD)).filter(Boolean).sort(byCount)[0];
      const a = meta.a.map(([id]) => who(ppl.acts, id, aN, stA)).filter(Boolean).sort(byCount)[0];
      if (!d && !a) return null;
      const top = [d, a].filter(Boolean).sort(byCount)[0]; // vale a pessoa mais vista
      const score = { n: top.n, w: top.w };
      const reason = top === d ? `de ${d.name}${titlesOf(d, 1).length ? `, que dirigiu ${titlesOf(d, 1)[0]}` : ''}` : `com ${a.name}${titlesOf(a, 1).length ? `, de ${titlesOf(a, 1)[0]}` : ''}`;
      const status = x.now ? 'Em cartaz' : x.m.release_date > today ? `Estreia ${fmtDate(x.m.release_date)}` : 'Em breve';
      return { id: x.m.id, meta, score, line: `${status} · ${reason}` };
    })).filter(Boolean).sort((a, b) => byCount(a.score, b.score));
    if (tk !== discTk) return;
    cineList = scored;
    cineShown = 0;
    if (!scored.length) return bEmpty('b-cinema', 'Nada em cartaz ou chegando com diretores e atores que você já viu.');
    $('#b-cinema').innerHTML = '<div class="rail" id="cine-rail"></div>';
    moreCinema();
  }
  function moreCinema() {
    const batch = cineList.slice(cineShown, cineShown + 10);
    cineShown += batch.length;
    $('#cine-rail').insertAdjacentHTML('beforeend', batch.map((x) => miniBtn(x.id, x.meta, x.line)).join(''));
    $('#b-cinema .cine-more')?.remove();
    if (cineShown < cineList.length) $('#b-cinema').insertAdjacentHTML('beforeend', `<button type="button" class="btn ghost block press cine-more" data-cine-more>Mais estreias (faltam ${cineList.length - cineShown})</button>`);
  }

  // =====================================================================
  // Perfil
  // =====================================================================
  async function openProfile() {
    const box = $('#perfil-body');
    if (!state.lb) { box.innerHTML = '<p class="perfil-wait">Envie seus dados do Letterboxd para ver seu perfil.</p>'; return; }
    box.innerHTML = '<p class="perfil-wait">Montando seu perfil…</p>';
    try {
      const t = await getTaste((txt) => { box.innerHTML = `<p class="perfil-wait">${esc(txt)}</p>`; }, { onlyMe: true });
      if (!t) { box.innerHTML = '<p class="perfil-wait">Para montar o perfil eu preciso das suas notas (envie o .zip completo do Letterboxd).</p>'; return; }
      await loadGenres().catch(() => {});
      const ppl = await seenPeople((d, n) => { if (d < n) box.innerHTML = `<p class="perfil-wait">Lendo os filmes que você viu: ${d} de ${n}…</p>`; });
      profLists = { d: rankPeople(ppl.dirs, t.p.dN, t.p.st.d), a: rankPeople(ppl.acts, t.p.aN, t.p.st.a) };
      profShown = { d: 0, a: 0 };
      box.innerHTML = profileHtml(t);
      drawPeople('d');
      drawPeople('a');
    } catch (e) { box.innerHTML = `<p class="perfil-wait">${esc(e.message)}</p>`; }
  }
  let profLists = { d: [], a: [] };
  let profShown = { d: 0, a: 0 };
  const personRow = (x) => {
    const ts = titlesOf(x);
    return `<div class="person"><span class="avatar" style="background:${tone(x.id)}">${esc(ini(x.name))}</span><div class="txt"><b>${esc(x.name)}</b><small>Você viu ${x.n} filmes${ts.length ? ' · ' + esc(listNames(ts)) : ''}</small></div>${x.st ? `<span class="stars small">${stars(roundHalf(x.st.sum / x.st.n))}</span>` : ''}</div>`;
  };
  function drawPeople(k) {
    const box = $(`#p-${k}`);
    if (!box) return;
    profLists[k].sort(sortBy(ordOf(k)));
    profShown[k] = 0;
    box.innerHTML = profLists[k].length ? ordChips(k, ['vistos', 'curtidos']) : '';
    morePeople(k);
  }
  function morePeople(k) {
    const box = $(`#p-${k}`);
    if (!box) return;
    const list = profLists[k];
    box.querySelector('.people-more')?.remove();
    if (!list.length) { box.innerHTML = '<p class="muted small">Ainda não há ninguém com 2 filmes vistos por você.</p>'; return; }
    const batch = list.slice(profShown[k], profShown[k] + 5);
    profShown[k] += batch.length;
    box.insertAdjacentHTML('beforeend', batch.map(personRow).join('')
      + (profShown[k] < list.length ? `<button type="button" class="btn ghost block press people-more" data-more-people="${k}">Mais 5 (faltam ${list.length - profShown[k]})</button>` : ''));
  }
  function profileHtml(t) {
    const p = t.p;
    const st = p.st;
    const avg = (s) => stars(roundHalf(s.sum / s.n));
    const top = (type, sign, min, k, src = p[type]) => Object.entries(src)
      .filter(([id, w]) => sign * w > 0 && (st[type][id]?.n || 0) >= min)
      .sort((a, b) => sign * (b[1] - a[1])).slice(0, k).map(([id, w]) => ({ id, w, ...st[type][id] }));
    const genres = Object.entries(p.gN).filter(([id]) => (st.g[id]?.n || 0) >= 5).sort((a, b) => b[1] - a[1]).map(([id, w]) => ({ id, w, ...st.g[id] }));
    const gShow = [...genres.slice(0, 6), ...genres.slice(6).filter((x) => x.w < 0).slice(-2)];
    const maxG = Math.max(0.01, ...gShow.map((x) => Math.abs(x.w)));
    const decs = Object.keys(p.decN).map(Number).sort((a, b) => b - a).map((d) => ({ d, w: p.decN[d], ...st.dec[d] }));
    const maxD = Math.max(0.01, ...decs.map((x) => Math.abs(x.w)));
    const badG = top('g', -1, 5, 3, p.gN);
    let badD = top('d', -1, 2, 3);
    if (!badD.length) badD = top('d', -1, 1, 3);
    const bar = (label, w, max, right) => `<div class="bar"><span>${esc(label)}</span><span class="track"><i class="${w < 0 ? 'neg' : ''}" style="width:${Math.max(4, Math.round((Math.abs(w) / max) * 100))}%"></i></span><span><b class="dir ${w < 0 ? 'neg' : ''}" title="${w < 0 ? 'Abaixo' : 'Acima'} da sua média">${w < 0 ? '▼' : '▲'}</b> <span class="stars">${right}</span></span></div>`;
    const lb = mine();
    const seenN = new Set([...lb.watched, ...lb.ratings].map((r) => keyOf(r.name, r.year))).size;
    const bad = [...badG.map((x) => `<div class="person"><div class="txt"><b>${esc(genreNames[x.id] || 'Gênero')}</b><small>${plural(x.n, 'filme', 'filmes')}</small></div><span class="stars small">${avg(x)}</span></div>`),
      ...badD.map((x) => `<div class="person"><div class="txt"><b>Filmes de ${esc(x.name)}</b><small>${plural(x.n, 'filme', 'filmes')}</small></div><span class="stars small">${avg(x)}</span></div>`)];
    return `
      <div class="stats">
        <div class="panel stat"><b>${seenN.toLocaleString('pt-BR')}</b><span>filmes vistos</span></div>
        <div class="panel stat"><b>${t.n.toLocaleString('pt-BR')}</b><span>com nota</span></div>
        <div class="panel stat"><b class="stars" style="font-size:20px;line-height:36px">${stars(roundHalf(t.mean))}</b><span>sua média</span></div>
      </div>
      <p class="muted small">Cada filme conta como "gostei" ou "não gostei" comparando com a sua média.</p>
      <div class="prof-grid">
        <section><div class="sec-h"><h2>Diretores favoritos</h2><span class="muted small">Quem você viu 2+ vezes</span></div><div class="panel people" id="p-d"></div></section>
        <section><div class="sec-h"><h2>Atores e atrizes</h2></div><div class="panel people" id="p-a"></div></section>
        <section><div class="sec-h"><h2>Gêneros</h2><span class="muted small">▲ acima · ▼ abaixo da sua média</span></div><div class="panel bars">${gShow.map((x) => bar(genreNames[x.id] || 'Gênero', x.w, maxG, avg(x))).join('') || '<p class="muted small">Ainda não dá para dizer.</p>'}</div></section>
        <section><div class="sec-h"><h2>Décadas</h2><span class="muted small">▲ acima · ▼ abaixo da sua média</span></div><div class="panel bars">${decs.map((x) => bar(decLabel(x.d).replace(/^a/, 'A'), x.w, maxD, avg(x))).join('')}</div></section>
      </div>
      <div class="sec-h"><h2>Costuma não curtir</h2></div>
      <div class="panel people">${bad.join('') || '<p class="muted small">Nada que se repita.</p>'}</div>`;
  }

  // =====================================================================
  // Climas, duração e filtros
  // =====================================================================
  const DEFAULT_ORDER = ['sorrir', 'pensar', 'chorar', 'misterio', 'tensao', 'aconch', 'mundo', 'real'];
  let moodOrder = DEFAULT_ORDER;
  function moodScore(m, p) {
    if (!p) return 0;
    const gs = [...(m.all || []), ...(m.any || [])];
    let s = gs.length ? gs.reduce((a, g) => a + (p.gN[g] || 0), 0) / gs.length / p.maxG : 0;
    s -= ((m.none || []).reduce((a, g) => a + Math.max(0, p.gN[g] || 0), 0) / p.maxG) * 0.3;
    if (m.maxY) s += Object.entries(p.decN).filter(([d]) => Number(d) < 1980).reduce((a, [, w]) => a + w, 0) / p.maxDec / 3;
    return s;
  }
  function moodOrderFrom(p) {
    const ord = [...MOODS].sort((a, b) => moodScore(b, p) - moodScore(a, p)).map((m) => m.id).slice(0, 8);
    if (ord.join() !== moodOrder.join()) { moodOrder = ord; drawMoods(); }
  }
  function moodBtn(m, wide) {
    const sel = f().moods;
    const on = sel.includes(m.id);
    const blocked = !on && sel.some((x) => clash(x, m.id));
    return `<button type="button" class="mood press" style="--tone:${m.tone}" data-mood="${m.id}" aria-pressed="${on}" ${blocked ? 'disabled title="Não combina com o clima escolhido"' : ''}>${ic('m-' + m.id)}<span>${esc(m.n)}${wide ? `<small style="display:block">${blocked ? 'Não combina com o clima escolhido' : esc(m.d)}</small>` : ''}</span></button>`;
  }
  function moodListHtml() {
    let out = '';
    let g = -1;
    for (const m of MOODS) { if (m.grp !== g) { g = m.grp; out += `<h3>${GROUPS[g]}</h3>`; } out += moodBtn(m, true); }
    return out;
  }
  function drawMoods() {
    const sel = f().moods;
    const list = [...new Set([...sel, ...moodOrder])].slice(0, Math.max(8, sel.length));
    $('#moods').innerHTML = `<button type="button" class="mood surprise press" data-surprise>${ic('i-dice')}<span>Me surpreenda</span></button>`
      + list.map((id) => moodBtn(MOOD[id])).join('')
      + `<button type="button" class="mood all press" data-sheet="climas">${ic('i-grid')}<span>Ver todos os 16</span></button>`;
    const s = $('#mood-sum');
    if (!sel.length) s.textContent = '';
    else s.innerHTML = `Clima: <b>${esc(sel.map((id) => MOOD[id].n).join(' + '))}</b> <button type="button" data-clear-mood>Limpar</button>${sel.length === 1 ? '<span>· dá para somar mais um</span>' : ''}`;
    const ml = $('#mood-list');
    if (ml) ml.innerHTML = moodListHtml();
  }
  function toggleMood(id) {
    let ms = [...f().moods];
    if (ms.includes(id)) ms = ms.filter((x) => x !== id);
    else {
      if (ms.some((x) => clash(x, id))) return;
      ms.push(id);
      if (ms.length > 2) ms.shift();
    }
    state.filter.moods = ms;
    LS.set('filter', state.filter);
    drawMoods();
  }
  // Me surpreenda: puxa para o seu gosto; mais ou menos 1 vez em 5 sai da zona de conforto
  let surprising = false;
  async function surprise() {
    if (surprising) return;
    surprising = true;
    try {
      const p = curTaste?.p;
      const last = LS.get('surpresas', []);
      const ranked = MOODS.filter((m) => !last.includes(m.id)).sort((a, b) => moodScore(b, p) - moodScore(a, p));
      const comfort = shuffle(ranked.slice(0, 6));
      const other = shuffle(ranked.slice(6));
      const order = Math.random() < 0.2 && other.length ? [...other, ...comfort] : [...comfort, ...other];
      toast('Escolhendo um clima…');
      buildSeen();
      const keep = state.filter.moods;
      let pick = null;
      for (const m of order.slice(0, 6)) {
        state.filter.moods = [m.id];
        let ok = false;
        try { ok = (await discover({ sort_by: 'popularity.desc' }, [1])).filter((x) => !isSeen(x) && passesQuick(x)).length >= 3; } catch { ok = false; }
        if (ok) { pick = m; break; }
      }
      state.filter.moods = keep;
      if (!pick) { toast('Não achei um clima com filmes agora. Tente de novo.'); return; }
      state.filter.moods = [pick.id];
      LS.set('filter', state.filter);
      LS.set('surpresas', [pick.id, ...last].slice(0, 3));
      drawMoods();
      closeSheet(true);
      go('hoje');
      toast(`Clima de hoje: ${pick.n}`);
      refreshIfChanged();
    } finally { surprising = false; }
  }

  function drawFilterBar() {
    for (const b of $$('[data-dur]')) b.setAttribute('aria-pressed', String(Number(b.dataset.dur) === (f().dur || 0)));
    const n = ['genre', 'vote', 'dec', 'country', 'lang'].filter((k) => f()[k]).length + (state.off ? 1 : 0);
    const badge = $('#f-badge');
    badge.hidden = !n;
    badge.textContent = n ? String(n) : '';
  }
  function setFilter(patch) {
    Object.assign(state.filter, patch);
    LS.set('filter', state.filter);
    drawFilterBar();
    drawMoods();
    refreshIfChanged();
  }

  let draft = null;
  const COUNTRIES = [['', 'Qualquer'], ['BR', 'Brasil'], ['US', 'EUA'], ['GB', 'Reino Unido'], ['FR', 'França'], ['IT', 'Itália'], ['ES', 'Espanha'], ['DE', 'Alemanha'], ['AR', 'Argentina'], ['MX', 'México'], ['KR', 'Coreia do Sul'], ['JP', 'Japão']];
  const LANGS = [['', 'Qualquer'], ['pt', 'Português'], ['en', 'Inglês'], ['es', 'Espanhol'], ['fr', 'Francês'], ['it', 'Italiano'], ['de', 'Alemão'], ['ko', 'Coreano'], ['ja', 'Japonês']];
  const DECS = [['', 'Qualquer'], ['2020', 'Anos 2020'], ['2010', 'Anos 2010'], ['2000', 'Anos 2000'], ['1990', 'Anos 90'], ['1980', 'Anos 80'], ['1970', 'Anos 70'], ['old', 'Antes de 1970']];
  function filtrosBody() {
    const chips = (key, opts) => opts.map(([v, l]) => `<button type="button" class="chip press" data-fk="${key}" data-fv="${esc(String(v))}" aria-pressed="${String(draft[key] ?? '') === String(v)}">${esc(l)}</button>`).join('');
    const byMood = (test) => (moodsOn().some(test) ? ' <span class="set-by">· o clima também define</span>' : '');
    const gs = [['', 'Qualquer'], ...Object.entries(genreNames).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))];
    return `
      <div class="field"><span>Onde assistir</span><div class="opts">${chips('off', [[false, 'Nos meus streamings'], [true, 'Fora dos streamings']])}</div>
        <small class="muted">"Fora dos streamings": só filmes que não estão em nenhum streaming no Brasil (para alugar, comprar ou achar em DVD).</small></div>
      <div class="field"><span>Gênero${byMood((m) => m.all || m.any)}</span><div class="opts">${gs.length > 1 ? chips('genre', gs) : '<span class="muted small">Carregando…</span>'}</div></div>
      <div class="field"><span>Nota do público (TMDB)${byMood((m) => m.vote)}</span><div class="opts">${chips('vote', [[0, 'Qualquer'], [6, '6 ou mais'], [7, '7 ou mais'], [8, '8 ou mais']])}</div></div>
      <div class="field"><span>Década${byMood((m) => m.maxY)}</span><div class="opts">${chips('dec', DECS)}</div></div>
      <div class="field"><span>País de origem${byMood((m) => m.country)}</span><div class="opts">${chips('country', COUNTRIES)}</div></div>
      <div class="field"><span>Idioma original${byMood((m) => m.langs)}</span><div class="opts">${chips('lang', LANGS)}</div></div>`;
  }

  // =====================================================================
  // Streamings
  // =====================================================================
  let providers = [];
  let provP = null;
  function loadProviders() {
    if (!state.token) return Promise.resolve();
    if (providers.length) return Promise.resolve();
    provP ||= tmdb('/watch/providers/movie', { watch_region: REGION, language: 'pt-BR' }).then((d) => {
      providers = (d?.results || [])
        .map((p) => ({ id: p.provider_id, name: p.provider_name, logo: p.logo_path, pr: p.display_priorities?.[REGION] ?? p.display_priority ?? 999 }))
        .sort((a, b) => a.pr - b.pr);
    }).finally(() => { provP = null; });
    return provP;
  }
  function provGridHtml(q) {
    if (!providers.length) return '<p class="muted small">Carregando serviços…</p>';
    const qq = norm(q);
    const mineIds = state.providers.map((p) => p.id);
    const list = qq ? providers.filter((p) => norm(p.name).includes(qq)) : providers.slice(0, 18);
    if (!qq) for (const p of providers) if (mineIds.includes(p.id) && !list.includes(p)) list.push(p); // os marcados sempre aparecem
    if (!list.length) return '<p class="muted small">Nenhum serviço com esse nome.</p>';
    return list.map((p) => `<button type="button" class="prov press" data-prov="${p.id}" aria-pressed="${mineIds.includes(p.id)}">${p.logo ? `<img alt="" src="${IMG}w92${esc(p.logo)}">` : ''}<span>${esc(p.name)}</span></button>`).join('');
  }
  function toggleProvider(id) {
    const p = providers.find((x) => x.id === id);
    if (!p) return;
    const has = state.providers.some((x) => x.id === id);
    state.providers = has ? state.providers.filter((x) => x.id !== id) : [...state.providers, { id: p.id, name: p.name, logo: p.logo }];
    LS.set('providers', state.providers);
    if (state.off && state.providers.length) { state.off = false; LS.set('off', false); } // marcou um streaming: volta ao modo normal
    invalidate();
    const og = $('#onb-prov');
    if (og && !$('#onb').hidden) og.innerHTML = provGridHtml($('#onb-prov-q').value);
    const sg = $('#sh-prov');
    if (sg) sg.innerHTML = provGridHtml($('#sh-prov-q').value);
    $('#onb-done').disabled = !state.providers.length;
    drawSettings();
  }

  // =====================================================================
  // Ajustes
  // =====================================================================
  function drawSettings() {
    const ps = state.providers.map((p) => p.name);
    $('#a-prov').textContent = state.off ? 'Fora dos streamings' : ps.length ? (ps.length > 3 ? `${ps.slice(0, 3).join(', ')} e mais ${ps.length - 3}` : listNames(ps)) : 'Nenhum marcado';
    $('#a-logos').innerHTML = state.off ? '' : state.providers.slice(0, 3).map((p) => (p.logo ? `<img alt="" src="${IMG}w92${esc(p.logo)}">` : '')).join('');
    $('#a-duo').textContent = state.partner?.lb ? `${partnerName()} · ${duoOn() ? 'ligado' : 'desligado'}` : 'Ninguém adicionado';
    const nh = Object.keys(state.hidden).length;
    $('#a-hid').textContent = nh ? plural(nh, 'filme', 'filmes') : 'Nenhum';
    const lb = mine();
    const n = new Set([...lb.watched, ...lb.ratings].map((r) => keyOf(r.name, r.year))).size;
    $('#a-lb').textContent = state.lb ? `${n.toLocaleString('pt-BR')} filmes${diaryActive() ? ' · atualização automática ligada' : ''}` : 'Falta enviar o .zip';
    const th = LS.get('tema', 'auto');
    for (const b of $$('#theme-ctl button')) b.setAttribute('aria-pressed', String(b.dataset.th === th));
  }

  // Tema: cada aparelho escolhe o seu (não vai para o servidor)
  function applyTheme() {
    const t = LS.get('tema', 'auto');
    if (t === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
    const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    for (const m of $$('meta[name="theme-color"]')) { m.removeAttribute('media'); m.setAttribute('content', dark ? '#140c0f' : '#fbf6f1'); }
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);

  async function readFiles(input, msgEl) {
    const files = [...input.files];
    input.value = '';
    if (!files.length) return null;
    msg(msgEl, 'Lendo arquivo…');
    try { return await readExport(files); } catch (err) { msg(msgEl, err.message || 'Não consegui ler esse arquivo.', true); return null; }
  }

  // =====================================================================
  // Janelas que sobem de baixo
  // =====================================================================
  const KTITLE = { watchlist: 'Mais da sua watchlist', trending: 'Mais em alta', foryou: 'Mais para você' };
  const SHEETS = {
    filtros: () => {
      draft = { ...state.filter, off: state.off };
      return {
        t: 'Filtros',
        b: filtrosBody(),
        f: '<button type="button" class="btn ghost press" data-clear-filters>Limpar</button><button type="button" class="btn primary press" data-apply>Mostrar filmes</button>',
        after: async (sb, alive) => { if (!Object.keys(genreNames).length) { await loadGenres(); if (alive()) sb.innerHTML = filtrosBody(); } },
      };
    },
    climas: () => ({
      t: 'Qual é o clima?',
      b: `<p class="muted small" style="margin:0 0 6px">Escolha até 2. Os que não combinam entre si ficam apagados.</p><div class="mood-list" id="mood-list">${moodListHtml()}</div>`,
      f: `<button type="button" class="btn ghost press" data-surprise>${ic('i-dice')}Me surpreenda</button><button type="button" class="btn primary press" data-close>Pronto</button>`,
    }),
    opcoes: (k) => ({
      t: KTITLE[k],
      b: '<p class="muted small">Carregando opções…</p>',
      after: async (sb, alive) => {
        await ensureLists();
        const list = await optionsFor(k);
        if (!alive()) return;
        sb.innerHTML = list.length
          ? `<p class="muted small" style="margin:0 0 12px">${k === 'watchlist' ? 'Os que mais combinam com você primeiro. ' : ''}Toque em um para trocar o cartão.</p><div class="optgrid">${list.map((x) => `<button type="button" class="mini press" style="width:auto" data-pick="${k}" data-id="${x.id}">${posterHtml(x.meta.p, x.meta.t, 'w185')}<b>${esc(x.meta.t)}</b><small>${x.meta.y || ''}${x.pred ? ` · <span class="stars">${stars(x.pred)}</span>` : ''}</small></button>`).join('')}</div>`
          : '<p class="muted">Não há outras opções agora.</p>';
      },
    }),
    trailer: (key) => ({
      t: 'Trailer',
      b: /^[\w-]{6,20}$/.test(key) ? `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${key}?autoplay=1&rel=0" title="Trailer" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>` : '<p>Trailer indisponível.</p>',
    }),
    filme: ({ id, line }) => ({
      t: 'Filme',
      b: '<p class="muted small">Carregando…</p>',
      after: async (sb, alive) => {
        const x = await filmData(id);
        if (!alive()) return;
        if (!x) { sb.innerHTML = '<p>Não consegui carregar esse filme.</p>'; return; }
        const { d, meta, y } = x;
        const info = [y, fmtDur(d.runtime), (d.genres || []).slice(0, 2).map((g) => g.name).join(', ')].filter(Boolean).join(' · ');
        sb.innerHTML = `<div class="film-sheet"><div class="top">${posterHtml(d.poster_path, d.title)}<div>
            <h3>${esc(d.title)}</h3><div class="meta">${esc(info)}</div><div class="pills">${x.pills}${predHtml(meta, 0)}</div></div></div>
          ${line ? `<p class="why">${esc(line)}</p>` : ''}
          ${d.overview ? `<p class="muted">${esc(d.overview)}</p>` : ''}
          ${quickHtml(id, x)}</div>`;
        setData(sb.querySelector('.film-sheet'), id, x);
      },
    }),
    streamings: () => ({
      t: 'Meus streamings',
      b: `<input class="search" id="sh-prov-q" type="search" placeholder="Buscar serviço (ex.: Globoplay)" aria-label="Buscar serviço"><div class="provgrid" id="sh-prov">${provGridHtml('')}</div>
        <p class="muted small">Não assina nenhum? Em Filtros dá para escolher "Fora dos streamings".</p>`,
      f: '<button type="button" class="btn primary press" data-close>Pronto</button>',
      after: async (sb, alive) => { await loadProviders(); if (alive()) $('#sh-prov').innerHTML = provGridHtml($('#sh-prov-q').value); },
    }),
    duo: () => ({ t: 'Assistir com alguém', b: duoBody() }),
    escondidos: () => {
      const ids = Object.keys(state.hidden);
      return {
        t: 'Filmes que você escondeu',
        b: ids.length
          ? `<div class="people" style="padding:0">${ids.map((id) => { const h = state.hidden[id]; return `<div class="person" style="padding-left:0"><div class="txt"><b>${esc(h.t)}${h.y ? ` (${esc(h.y)})` : ''}</b><small>Escondido com "Não quero ver"</small></div><button type="button" class="btn ghost press" data-unhide="${esc(id)}">Mostrar de novo</button></div>`; }).join('')}</div>`
          : '<p class="muted">Nenhum filme escondido. Quando você tocar no olho riscado de um cartão, o filme aparece aqui.</p>',
      };
    },
    letterboxd: () => {
      const lb = state.lb;
      return {
        t: 'Letterboxd',
        b: `${diaryActive()
          ? `<div class="okline">${ic('i-check')}<span><b>Atualização automática ligada.</b> Os filmes novos do seu diário entram sozinhos (última leitura: ${esc(when(state.diary.atualizado))}).</span></div>`
          : '<p class="muted">A leitura automática do diário ainda não rodou. Por enquanto, vale o .zip.</p>'}
          <p>A watchlist só muda quando você envia um .zip novo.${lb ? ` Último envio: <b>${esc(fmtDate(new Date(lb.at).toISOString().slice(0, 10)))}</b> · ${lb.watched.length} vistos · ${lb.ratings.length} com nota · ${lb.watchlist.length} na watchlist.` : ''}</p>
          <label class="btn primary block press">${ic('i-upload')}Enviar um .zip novo<input class="vh" id="lb-file" type="file" accept=".zip,.csv" multiple></label>
          <p class="msg" id="lb-msg" role="status"></p>
          <details style="margin-top:8px"><summary style="min-height:44px;cursor:pointer;font-weight:600;display:flex;align-items:center">Como exportar do Letterboxd</summary>
            <ol class="howto" style="padding-left:20px"><li>Abra o Letterboxd no navegador (não no aplicativo) e entre na sua conta.</li><li>Vá em Settings → Import &amp; Export → Export your data.</li><li>Envie aqui o .zip baixado.</li></ol></details>`,
      };
    },
    instalar: () => ({
      t: 'Colocar na tela inicial',
      b: '<ol class="howto" style="padding-left:20px"><li><b>iPhone (Safari):</b> toque em Compartilhar e depois em "Adicionar à Tela de Início".</li><li><b>Android (Chrome):</b> toque nos três pontinhos e depois em "Adicionar à tela inicial".</li></ol><p class="muted small">Depois disso, o app abre em tela cheia, como os outros apps do celular.</p>',
    }),
    sobre: () => ({
      t: 'Sobre e créditos',
      b: `<p>O Recomendaboxdt usa seus filmes do Letterboxd para sugerir três filmes por dia nos streamings que você assina, no Brasil. Ele nunca sugere filme que você já viu.</p>
        <p>As sugestões ficam iguais até você tocar em atualizar (<svg class="i" style="width:16px;height:16px;vertical-align:-3px"><use href="#i-refresh"/></svg>) ou mudar o clima, a duração ou os filtros.</p>
        <p>Seus dados ficam guardados no seu servidor, protegidos pela sua senha, e aparecem iguais no celular e no computador. A nota prevista é só uma estimativa.</p>
        <p class="muted small">Dados de filmes e de onde assistir: TMDB e JustWatch. Este app usa a API do TMDB, mas não é endossado nem certificado pelo TMDB.</p>`,
    }),
    sair: () => ({
      t: 'Sair deste aparelho?',
      b: '<p>Seus dados continuam guardados. Para voltar, é só digitar a senha de novo.</p>',
      f: '<button type="button" class="btn ghost press" data-close>Cancelar</button><button type="button" class="btn dark press" data-logout>Sair</button>',
    }),
    apagar: () => ({
      t: 'Apagar todos os seus dados?',
      b: `<p>Isso apaga seus filmes, streamings, filmes escondidos${state.partner ? ` e os dados de ${esc(partnerName())}` : ''}, <b>neste aparelho e no servidor</b>. Não dá para desfazer.</p><p class="muted small">Seu Letterboxd não é afetado.</p>`,
      f: '<button type="button" class="btn ghost press" data-close>Cancelar</button><button type="button" class="btn primary press" data-reset>Apagar tudo</button>',
    }),
  };
  function duoBody() {
    const p = state.partner;
    if (!p?.lb) {
      return `<p>Envie o .zip do Letterboxd da outra pessoa. As sugestões passam a misturar o gosto de vocês e nunca trazem filme que um dos dois já viu.</p>
        <label class="field"><span>Nome dela ou dele</span><input type="text" id="duo-name" placeholder="Ex.: Ana" value="${esc(p?.name || '')}"></label>
        <label class="btn primary block press">${ic('i-upload')}Enviar o .zip<input class="vh" id="duo-file" type="file" accept=".zip,.csv" multiple></label>
        <p class="msg" id="duo-msg" role="status"></p>`;
    }
    return `<div class="switch-row" style="border-top:0"><span class="txt"><b>Recomendar para nós dois</b><small>Mistura o gosto de vocês e nunca traz filme que um dos dois já viu.</small></span><button type="button" class="toggle" role="switch" aria-checked="${duoOn()}" data-duo-toggle aria-label="Recomendar para nós dois"></button></div>
      <div class="switch-row"><span class="avatar" style="background:var(--accent)">${esc(ini(partnerName()))}</span><span class="txt"><b>${esc(partnerName())}</b><small>${p.lb.watched.length} vistos · ${p.lb.watchlist.length} na watchlist · enviado em ${esc(fmtDate(new Date(p.lb.at).toISOString().slice(0, 10)))}</small></span></div>
      <label class="field"><span>Nome</span><input type="text" id="duo-name" value="${esc(p.name || '')}" placeholder="Ex.: Ana"></label>
      <div class="opts" style="margin-top:8px"><label class="btn ghost press">${ic('i-upload')}Trocar o .zip<input class="vh" id="duo-file" type="file" accept=".zip,.csv" multiple></label><button type="button" class="btn ghost danger press" data-duo-remove>Tirar ${esc(partnerName())}</button></div>
      <p class="msg" id="duo-msg" role="status"></p>
      <p class="muted small">Dica: dá para ligar e desligar rápido pelo botão no topo da tela Hoje.</p>`;
  }

  let lastFocus = null;
  let sheetTk = 0;
  async function openSheet(name, arg) {
    const s = SHEETS[name](arg);
    if (!$('#sheet-root').innerHTML) lastFocus = document.activeElement;
    const tk = ++sheetTk;
    $('#sheet-root').innerHTML = `<div class="scrim" data-scrim><div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(s.t)}" data-name="${name}"><div class="grab"></div>
      <div class="sh"><h2>${esc(s.t)}</h2><button type="button" class="icon-btn press" data-close aria-label="Fechar">${ic('i-x')}</button></div>
      <div class="sb">${s.b}</div>${s.f ? `<div class="sf">${s.f}</div>` : ''}</div></div>`;
    document.body.style.overflow = 'hidden';
    $('#sheet-root [data-close]').focus({ preventScroll: true });
    if (s.after) {
      const sb = $('#sheet-root .sb');
      try { await s.after(sb, () => tk === sheetTk); } catch (e) { if (tk === sheetTk) sb.innerHTML = `<p class="msg err">${esc(e.message)}</p>`; }
    }
  }
  function closeSheet(quiet) {
    if (!$('#sheet-root').innerHTML) return;
    $('#sheet-root').innerHTML = '';
    ++sheetTk;
    document.body.style.overflow = '';
    lastFocus?.focus?.({ preventScroll: true });
    if (!quiet) refreshIfChanged();
  }
  const sheetOpen = (name) => $(`#sheet-root .sheet[data-name="${name}"]`);

  // Mostra um erro dentro da janela aberta
  function sheetError(text) {
    const sb = $('#sheet-root .sb');
    if (!sb) return;
    let el = sb.querySelector('.msg.err');
    if (!el) { el = document.createElement('p'); el.className = 'msg err'; el.setAttribute('role', 'alert'); sb.append(el); }
    el.textContent = text;
  }

  let toastT;
  let undoFn = null;
  function toast(text, undo) {
    undoFn = undo || null;
    $('#toast-root').innerHTML = `<div class="toast" role="status">${esc(text)}${undo ? '<button type="button" data-undo>Desfazer</button>' : ''}</div>`;
    clearTimeout(toastT);
    toastT = setTimeout(() => { $('#toast-root').innerHTML = ''; undoFn = null; }, undo ? 6000 : 3500);
  }

  // =====================================================================
  // Navegação e boas-vindas
  // =====================================================================
  function go(screen) {
    for (const s of $$('[data-screen]')) s.hidden = s.id !== 's-' + screen;
    for (const t of $$('.tab')) t.setAttribute('aria-current', t.dataset.go === screen ? 'page' : 'false');
    scrollTo(0, 0);
    if (screen === 'descobrir') runDiscoveries();
    if (screen === 'perfil') openProfile();
    if (screen === 'ajustes') drawSettings();
  }

  const onbStep = () => (!state.token ? 1 : !state.lb ? 2 : !ready() ? 3 : 0);
  function showOnboarding() {
    const s = onbStep();
    $('#onb').hidden = !s;
    for (const el of $$('#onb .onb-in')) el.hidden = Number(el.dataset.step) !== s;
    if (s === 3) {
      $('#onb-done').disabled = !state.providers.length;
      $('#onb-prov').innerHTML = provGridHtml('');
      loadProviders().then(() => { $('#onb-prov').innerHTML = provGridHtml($('#onb-prov-q').value); }).catch((e) => { $('#onb-prov').innerHTML = `<p class="msg err">${esc(e.message)}</p>`; });
    }
    if (s === 2) $('#onb-next2').disabled = !state.lb;
    return s;
  }

  let started = false;
  function start() {
    if (showOnboarding()) return;
    started = true;
    drawMoods();
    drawFilterBar();
    drawSettings();
    setTitles();
    drawWho();
    restoreOrRun();
  }
  function invalidate() { rec.watchlist.sig = ''; listsSig = ''; }

  // =====================================================================
  // Eventos
  // =====================================================================
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const senha = $('#senha').value;
    const lm = $('#login-msg');
    if (!senha) { msg(lm, 'Digite sua senha.', true); return; }
    msg(lm, 'Entrando…');
    try {
      const r = await api('/entrar', { method: 'POST', body: JSON.stringify({ senha }) });
      if (!r.ok) { msg(lm, r.body?.erro || 'Não consegui entrar.', true); return; }
      state.token = r.body.token;
      LS.set('token', state.token, true);
      $('#senha').value = '';
      msg(lm, 'Pronto! Trazendo seus dados…');
      await pullData();
      msg(lm, '');
      start();
    } catch (err) { msg(lm, err.message, true); }
  });

  document.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.id === 'onb-file') {
      const lb = await readFiles(t, $('#onb-file-msg'));
      if (!lb) return;
      state.lb = lb;
      LS.set('lb', lb);
      invalidate();
      msg($('#onb-file-msg'), `Pronto! ${lb.watched.length} filmes vistos, ${lb.ratings.length} com nota e ${lb.watchlist.length} na watchlist.`);
      $('#onb-next2').disabled = false;
    }
    if (t.id === 'lb-file') {
      const lb = await readFiles(t, $('#lb-msg'));
      if (!lb) return;
      state.lb = lb;
      LS.set('lb', lb);
      invalidate();
      msg($('#lb-msg'), `Pronto! ${lb.watched.length} filmes vistos, ${lb.ratings.length} com nota e ${lb.watchlist.length} na watchlist. As sugestões vão ser refeitas.`);
      drawSettings();
    }
    if (t.id === 'duo-file') {
      const lb = await readFiles(t, $('#duo-msg'));
      if (!lb) return;
      state.partner = { name: ($('#duo-name')?.value || state.partner?.name || '').trim(), lb };
      state.duo = true;
      LS.set('partner', state.partner);
      LS.set('duo', true);
      invalidate();
      if (sheetOpen('duo')) $('#sheet-root .sb').innerHTML = duoBody();
      msg($('#duo-msg'), `Pronto! ${partnerName()}: ${lb.watched.length} filmes vistos e ${lb.watchlist.length} na watchlist. O modo para dois está ligado.`);
      drawWho();
      drawSettings();
    }
    if (t.id === 'duo-name' && state.partner) {
      state.partner.name = t.value.trim();
      LS.set('partner', state.partner);
      drawWho();
      drawSettings();
    }
  });
  document.addEventListener('input', (e) => {
    if (e.target.id === 'onb-prov-q') $('#onb-prov').innerHTML = provGridHtml(e.target.value);
    if (e.target.id === 'sh-prov-q') $('#sh-prov').innerHTML = provGridHtml(e.target.value);
  });

  document.addEventListener('click', async (e) => {
    const t = e.target;
    const c = (s) => t.closest(s);
    let b;
    if (c('[data-scrim]') && !c('.sheet')) return closeSheet();
    if (c('[data-close]')) return closeSheet();
    if ((b = c('[data-undo]'))) { const fn = undoFn; undoFn = null; $('#toast-root').innerHTML = ''; if (fn) fn(); return; }
    if ((b = c('[data-go]'))) { closeSheet(true); return go(b.dataset.go); }
    if ((b = c('.acts .opts'))) return openSheet('opcoes', b.dataset.k);
    if ((b = c('.acts .again'))) return cardAction(b.dataset.k, false);
    if ((b = c('.acts .nope'))) return cardAction(b.dataset.k, true);
    if ((b = c('[data-sheet]'))) return openSheet(b.dataset.sheet);
    if ((b = c('[data-yt]'))) return openSheet('trailer', b.dataset.yt);
    if ((b = c('.share'))) return share(b.closest('[data-id]'));
    if ((b = c('[data-film]'))) return openSheet('filme', { id: Number(b.dataset.film), line: b.dataset.line });
    if ((b = c('[data-pick]'))) {
      const k = b.dataset.pick;
      closeSheet(true);
      const id = cardOf[k];
      setActs(id, false);
      wait(id, 'Carregando…');
      try { await shows[k](Number(b.dataset.id)); } catch (err) { emptyCard(id, err.message); }
      setActs(id, true);
      return $(`#${id}`).scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'start' });
    }
    if ((b = c('[data-mood]'))) {
      toggleMood(b.dataset.mood);
      if (!c('.sheet')) refreshIfChanged(); // na lista de climas, atualiza ao fechar
      return;
    }
    if (c('[data-surprise]')) return surprise();
    if (c('[data-clear-mood]')) { state.filter.moods = []; LS.set('filter', state.filter); drawMoods(); return refreshIfChanged(); }
    if ((b = c('[data-only-mood]'))) { state.filter.moods = [b.dataset.onlyMood]; LS.set('filter', state.filter); drawMoods(); return refreshIfChanged(); }
    if (c('[data-clear-all]')) { closeSheet(true); return setFilter({ ...FILTER0, moods: [] }); }
    if ((b = c('[data-dur]'))) return setFilter({ dur: Number(b.dataset.dur) });
    if ((b = c('[data-fk]'))) {
      const k = b.dataset.fk;
      const v = b.dataset.fv;
      draft[k] = k === 'off' ? v === 'true' : k === 'vote' ? Number(v) : v;
      for (const x of $$(`[data-fk="${k}"]`)) x.setAttribute('aria-pressed', String(x === b));
      return;
    }
    if (c('[data-clear-filters]')) {
      Object.assign(draft, { genre: '', vote: 0, dec: '', country: '', lang: '', off: false });
      $('#sheet-root .sb').innerHTML = filtrosBody();
      return;
    }
    if (c('[data-apply]')) {
      const { off, ...rest } = draft;
      if (off !== state.off) {
        if (!off && !state.providers.length) { toast('Marque pelo menos um streaming em Ajustes.'); return; }
        state.off = off;
        LS.set('off', off);
        invalidate();
      }
      state.filter = { ...state.filter, ...rest };
      LS.set('filter', state.filter);
      closeSheet();
      return;
    }
    if ((b = c('[data-prov]'))) return toggleProvider(Number(b.dataset.prov));
    if ((b = c('[data-unhide]'))) {
      delete state.hidden[b.dataset.unhide];
      LS.set('hidden', state.hidden);
      drawSettings();
      $('#sheet-root .sb').innerHTML = SHEETS.escondidos().b;
      return;
    }
    if (c('[data-duo-toggle]') || c('#who-btn')) {
      if (!state.partner?.lb) return;
      state.duo = !duoOn();
      LS.set('duo', state.duo);
      invalidate();
      drawWho();
      drawSettings();
      const tg = $('[data-duo-toggle]');
      if (tg) { tg.setAttribute('aria-checked', String(duoOn())); return; } // na janela: atualiza ao fechar
      toast(duoOn() ? `Sugestões para você e ${partnerName()}` : 'Sugestões só para você');
      return refreshIfChanged();
    }
    if (c('[data-duo-remove]')) {
      const name = partnerName();
      state.partner = null;
      state.duo = false;
      LS.set('partner', null);
      LS.set('duo', false);
      invalidate();
      $('#sheet-root .sb').innerHTML = duoBody();
      toast(`Os dados de ${name} foram apagados deste aparelho e do servidor.`);
      drawWho();
      drawSettings();
      return;
    }
    if (c('#news-x')) { const ch = LS.get('chegou', null); if (ch) { ch.seen = true; LS.set('chegou', ch); } $('#news').hidden = true; return; }
    if ((b = c('[data-th]'))) { LS.set('tema', b.dataset.th, true); applyTheme(); return drawSettings(); }
    if (c('#refresh')) { LS.set('hoje', null); return run(); }
    if ((b = c('.seg3 button'))) {
      const d = $('#deck');
      const w = d.firstElementChild.getBoundingClientRect().width;
      d.scrollTo({ left: Number(b.dataset.k) * (w + 12), behavior: 'smooth' });
      return;
    }
    if ((b = c('[data-filmo-more]'))) { b.disabled = true; b.textContent = 'Carregando…'; try { await moreFilmo(discTk); } catch (err) { b.disabled = false; b.textContent = 'Tentar de novo'; } return; }
    if ((b = c('[data-cine-more]'))) { moreCinema(); return; }
    if ((b = c('[data-ord]'))) {
      const k = b.dataset.ord;
      const o = LS.get('ordens', {});
      o[k] = b.dataset.v;
      LS.set('ordens', o);
      if (k === 'filmo') renderFilmo(discTk); else drawPeople(k);
      return;
    }
    if ((b = c('[data-more-people]'))) { morePeople(b.dataset.morePeople); return; }
    if (c('#dbl-again')) { const x = c('#dbl-again'); x.disabled = true; try { await ensureLists(); await showDouble(false); } catch (err) { bEmpty('b-double', err.message); } x.disabled = false; return; }
    if (c('#onb-next2')) { if (!showOnboarding()) start(); return; }
    if (c('#onb-done')) { if (state.providers.length) start(); return; }
    if (c('#onb-off')) { state.off = true; LS.set('off', true); start(); return; }
    if ((b = c('[data-logout]'))) {
      b.disabled = true;
      if (!(await pushData())) { sheetError('Há mudanças que ainda não foram salvas no servidor. Confira sua internet e tente de novo.'); b.disabled = false; return; }
      clearDevice();
      location.reload();
      return;
    }
    if ((b = c('[data-reset]'))) {
      b.disabled = true;
      b.textContent = 'Apagando…';
      wiping = true;
      clearTimeout(pushT);
      pushT = null;
      await pushing; // um envio que já saiu termina antes, para não recriar os dados depois
      let ok = false;
      try { ok = (await api('/dados', { method: 'DELETE' })).ok; } catch { /* sem internet */ }
      if (!ok) { // só apaga daqui depois que o servidor confirmar
        wiping = false;
        b.disabled = false;
        b.textContent = 'Tentar de novo';
        sheetError('Não consegui apagar: seus dados continuam guardados. Confira sua internet e tente de novo.');
        return;
      }
      clearDevice();
      location.reload();
    }
  });

  // deslizar os cartões no celular: acompanha as abas e as bolinhas
  function syncDeck() {
    const d = $('#deck');
    const w = d.firstElementChild?.getBoundingClientRect().width || 1;
    const k = Math.round(d.scrollLeft / (w + 12));
    $$('.seg3 button').forEach((x, i) => x.setAttribute('aria-selected', String(i === k)));
    $$('#dots i').forEach((x, i) => x.classList.toggle('on', i === k));
  }
  $('#deck').addEventListener('scroll', () => requestAnimationFrame(syncDeck), { passive: true });

  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

  // Ao fechar ou esconder a aba, manda já para o servidor o que estiver pendente
  const flush = () => { if (hasPend()) { clearTimeout(pushT); pushT = null; pushData(true); } };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); else resync(); });
  addEventListener('focus', () => resync());
  addEventListener('online', () => { pushData(); });
  addEventListener('pagehide', flush);

  const clearDevice = () => { try { for (const k of Object.keys(localStorage)) if (k.startsWith('rbx:')) localStorage.removeItem(k); } catch { /* ignora */ } };

  // ---------- início ----------
  (async () => {
    applyTheme();
    try { localStorage.removeItem('rbx:key'); localStorage.removeItem('rbx:user'); } catch { /* a chave agora fica só no servidor */ }
    if (oldProvider && !LS.get('providers', null)) LS.set('providers', state.providers, true);
    drawMoods();
    drawFilterBar();
    if (state.token) for (const k of Object.keys(cardOf)) { wait(cardOf[k], 'Carregando…'); setActs(cardOf[k], false); }
    await loadDiary();
    if (state.token) { try { await pullData(); } catch (e) { toast(e.message); } }
    start();
  })();
}
