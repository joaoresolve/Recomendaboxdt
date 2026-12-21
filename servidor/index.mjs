// Servidor pessoal do Recomendaboxdt (roda no Railway).
// - Confere a senha e entrega um "crachá" (token) para o aparelho.
// - Guarda os dados do app no banco (um único registro, só do dono).
// - Faz as buscas no TMDB usando a chave que fica só aqui.
//
// Variáveis (configuradas no Railway):
//   SENHA         senha do João para entrar no app
//   TMDB_KEY      chave do TMDB (API Key ou API Read Access Token)
//   DATABASE_URL  endereço do banco Postgres (o Railway preenche)
//   ORIGEM        (opcional) endereços do site, separados por vírgula
//   PORT          (o Railway preenche)
import http from 'node:http';
import crypto from 'node:crypto';
import pg from 'pg';

const SENHA = process.env.SENHA || '';
const TMDB_KEY = (process.env.TMDB_KEY || '').trim();
const TMDB_BASE = process.env.TMDB_BASE || 'https://api.themoviedb.org/3'; // trocado só em testes
const ORIGENS = (process.env.ORIGEM || 'https://joaoresolve.github.io').split(',').map((s) => s.trim()).filter(Boolean);
const PORT = Number(process.env.PORT || 8080);
const MAX_BODY = 8 * 1024 * 1024; // 8 MB
const TOKEN_DAYS = 365;

if (!SENHA || SENHA.length < 6) console.warn('[aviso] Defina SENHA (mínimo de 6 caracteres) nas variáveis do Railway.');
if (!TMDB_KEY) console.warn('[aviso] Defina TMDB_KEY nas variáveis do Railway.');
if (!process.env.DATABASE_URL) console.warn('[aviso] DATABASE_URL não definido: os dados não serão salvos.');

// ---------- banco ----------
const db = process.env.DATABASE_URL
  ? new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: /sslmode=require/.test(process.env.DATABASE_URL) ? { rejectUnauthorized: false } : undefined,
    max: 4,
  })
  : null;

let secret = null; // segredo para assinar os crachás (fica no banco; muda se a senha mudar)
async function setup() {
  if (!db) { secret = crypto.randomBytes(32).toString('hex'); return; }
  await db.query(`create table if not exists rbx_config (chave text primary key, valor text not null)`);
  await db.query(`create table if not exists rbx_dados (id int primary key, conteudo jsonb not null, atualizado timestamptz not null default now())`);
  await db.query(`create table if not exists rbx_filmes (chave text primary key, conteudo jsonb not null, atualizado timestamptz not null default now())`);
  let r = await db.query(`select valor from rbx_config where chave = 'segredo'`);
  if (!r.rows.length) {
    await db.query(`insert into rbx_config (chave, valor) values ('segredo', $1) on conflict do nothing`, [crypto.randomBytes(32).toString('hex')]);
    r = await db.query(`select valor from rbx_config where chave = 'segredo'`);
  }
  secret = r.rows[0].valor;
}

// ---------- crachá (token) ----------
const keyForTokens = () => crypto.createHash('sha256').update(secret + '|' + SENHA).digest();
const b64 = (buf) => Buffer.from(buf).toString('base64url');
function makeToken() {
  const payload = b64(JSON.stringify({ iat: Date.now(), n: crypto.randomBytes(6).toString('hex') }));
  const sig = b64(crypto.createHmac('sha256', keyForTokens()).update(payload).digest());
  return `${payload}.${sig}`;
}
function checkToken(token) {
  if (!token || !secret || !SENHA) return false;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return false;
  const good = b64(crypto.createHmac('sha256', keyForTokens()).update(payload).digest());
  if (good.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(good), Buffer.from(sig))) return false;
  try {
    const { iat } = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return Date.now() - iat < TOKEN_DAYS * 864e5;
  } catch { return false; }
}
const sameText = (a, b) => {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
};

// ---------- proteção contra adivinhar a senha ----------
const fails = new Map(); // ip -> {n, until}
const blocked = (ip) => { const f = fails.get(ip); return f && f.until > Date.now(); };
function failed(ip) {
  const f = fails.get(ip) || { n: 0, until: 0 };
  f.n += 1;
  if (f.n >= 5) { f.until = Date.now() + 15 * 60e3; f.n = 0; } // 5 erros: 15 minutos de bloqueio
  fails.set(ip, f);
}

// ---------- ponte para o TMDB ----------
const ALLOWED = [/^\/search\/movie$/, /^\/movie\/[\w-]+(\/[\w-]+)?$/, /^\/discover\/movie$/, /^\/genre\/movie\/list$/,
  /^\/watch\/providers\/movie$/, /^\/movie\/\d+\/watch\/providers$/, /^\/person\/\d+\/movie_credits$/, /^\/configuration$/, /^\/keyword\/\d+$/];
const tmdbCache = new Map(); // url -> {t, status, body}
async function tmdb(path, search) {
  if (!ALLOWED.some((re) => re.test(path))) return { status: 404, body: '{"erro":"caminho não permitido"}' };
  const url = new URL(TMDB_BASE + path);
  for (const [k, v] of new URLSearchParams(search)) if (k !== 'api_key') url.searchParams.append(k, v);
  const cacheKey = url.toString();
  const c = tmdbCache.get(cacheKey);
  if (c && Date.now() - c.t < 10 * 60e3) return c;
  const headers = { accept: 'application/json' };
  if (TMDB_KEY.startsWith('eyJ')) headers.authorization = 'Bearer ' + TMDB_KEY;
  else url.searchParams.set('api_key', TMDB_KEY);
  const r = await fetch(url, { headers });
  const out = { t: Date.now(), status: r.status, body: await r.text() };
  if (r.status === 401) out.body = '{"erro":"A chave do TMDB configurada no Railway não funcionou."}';
  if (r.ok) {
    tmdbCache.set(cacheKey, out);
    if (tmdbCache.size > 3000) tmdbCache.delete(tmdbCache.keys().next().value);
  }
  return out;
}

// ---------- memória de filmes ----------
// Guarda, para cada filme do Letterboxd, qual é o filme no TMDB e seus dados (gêneros, diretores, elenco...).
// São dados públicos; ficam guardados por 60 dias para que cada aparelho não precise buscar tudo de novo.
const memLocal = new Map(); // usado só quando não há banco (testes)
async function memGet(keys) {
  const out = new Map();
  if (!keys.length) return out;
  if (!db) { for (const k of keys) if (memLocal.has(k)) out.set(k, memLocal.get(k)); return out; }
  const r = await db.query(`select chave, conteudo from rbx_filmes where chave = any($1) and atualizado > now() - interval '60 days'`, [keys]);
  for (const row of r.rows) out.set(row.chave, row.conteudo);
  return out;
}
async function memSet(k, v) {
  if (!db) { memLocal.set(k, v); return; }
  await db.query(`insert into rbx_filmes (chave, conteudo, atualizado) values ($1, $2, now())
    on conflict (chave) do update set conteudo = excluded.conteudo, atualizado = now()`, [k, JSON.stringify(v)]);
}
// mesma regra do app para comparar nomes
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const yearOf = (d) => (d ? parseInt(String(d).slice(0, 4), 10) || null : null);
async function tmdbJson(path, params) {
  const r = await tmdb(path, '?' + new URLSearchParams(params).toString());
  if (r.status === 404) return null;
  if (r.status !== 200) throw new Error('tmdb ' + r.status);
  return JSON.parse(r.body);
}
async function findFilm(item) {
  const tries = item.year ? [{ primary_release_year: item.year }, { year: item.year }, {}] : [{}];
  for (const extra of tries) {
    const d = await tmdbJson('/search/movie', { query: item.name, include_adult: 'false', language: 'en-US', ...extra });
    const res = d?.results || [];
    if (!res.length) continue;
    const n = norm(item.name);
    const best = res.find((m) => norm(m.title) === n || norm(m.original_title) === n) || res[0];
    return { id: best.id, g: best.genre_ids || [] };
  }
  return 0;
}
async function filmData(id) {
  const d = await tmdbJson(`/movie/${id}`, { append_to_response: 'credits,keywords', language: 'pt-BR' });
  if (!d) return null;
  return {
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
    k: (d.keywords?.keywords || []).map((x) => x.id), // palavras-chave (usadas pelos climas)
    n: d.vote_count || 0,
  };
}
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  const worker = async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}
// Recebe até 60 filmes {name, year} e devolve {id, meta} de cada um (ou null se não achar)
async function films(items) {
  const keyB = (it) => 'busca:' + norm(it.name) + '|' + (parseInt(it.year, 10) || '');
  const found = await memGet(items.map(keyB));
  const ids = await pool(items, 8, async (it) => {
    const k = keyB(it);
    if (found.has(k)) return found.get(k);
    let v;
    try { v = await findFilm(it); } catch { return null; } // falhou agora: tenta de novo outra vez
    await memSet(k, v);
    return v;
  });
  const metaKeys = [...new Set(ids.filter(Boolean).map((x) => 'meta:' + x.id))];
  const metas = await memGet(metaKeys);
  for (const [k, v] of metas) if (!v || !('k' in v)) metas.delete(k); // guardados antes das palavras-chave: busca de novo
  await pool(metaKeys.filter((k) => !metas.has(k)), 8, async (k) => {
    try {
      const m = await filmData(k.slice(5));
      if (m) { metas.set(k, m); await memSet(k, m); }
    } catch { /* tenta de novo outra vez */ }
  });
  return ids.map((x) => (x === null ? null : x ? { id: x.id, g: x.g, meta: metas.get('meta:' + x.id) || null } : { id: 0 }));
}

// ---------- filmes parecidos (memória) ----------
// Para cada filme, guarda os 20 "parecidos" que o TMDB recomenda (dados públicos, 60 dias).
const slim = (m) => ({ id: m.id, title: m.title, original_title: m.original_title, release_date: m.release_date,
  genre_ids: m.genre_ids || [], vote_average: m.vote_average || 0, original_language: m.original_language || '' });
async function similarOf(ids) {
  const keys = ids.map((id) => 'recs:' + id);
  const got = await memGet(keys);
  await pool(keys.filter((k) => !got.has(k)), 8, async (k) => {
    try {
      const d = await tmdbJson(`/movie/${k.slice(5)}/recommendations`, { language: 'en-US', page: 1 });
      const v = (d?.results || []).slice(0, 20).map(slim);
      got.set(k, v);
      await memSet(k, v);
    } catch { /* tenta de novo outra vez */ }
  });
  return got;
}

// ---------- http ----------
function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && ORIGENS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
}
const send = (res, status, obj) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(typeof obj === 'string' ? obj : JSON.stringify(obj));
};
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('grande demais'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
const ipOf = (req) => (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '?';

const server = http.createServer(async (req, res) => {
  cors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  const url = new URL(req.url, 'http://x');
  const path = url.pathname;
  try {
    if (path === '/' || path === '/saude') return send(res, 200, { ok: true, servico: 'Recomendaboxdt' });

    // Nomes das palavras-chave do TMDB (informação pública), para conferir os climas
    if (path === '/palavras' && req.method === 'GET') {
      const ids = (url.searchParams.get('ids') || '').split(',').map((x) => parseInt(x, 10)).filter(Boolean).slice(0, 40);
      const out = await pool(ids, 8, async (id) => {
        try { const d = await tmdbJson(`/keyword/${id}`, {}); return [id, d?.name || null]; } catch { return [id, null]; }
      });
      return send(res, 200, Object.fromEntries(out));
    }

    if (path === '/entrar' && req.method === 'POST') {
      const ip = ipOf(req);
      if (blocked(ip)) return send(res, 429, { erro: 'Muitas tentativas erradas. Espere 15 minutos e tente de novo.' });
      let senha = '';
      try { senha = JSON.parse(await readBody(req)).senha || ''; } catch { /* corpo inválido */ }
      if (!SENHA) return send(res, 500, { erro: 'A senha ainda não foi configurada no Railway.' });
      if (!sameText(senha, SENHA)) { failed(ip); return send(res, 401, { erro: 'Senha incorreta.' }); }
      fails.delete(ip);
      return send(res, 200, { token: makeToken() });
    }

    // daqui para baixo, só com crachá válido
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!checkToken(token)) return send(res, 401, { erro: 'Entre de novo com sua senha.' });

    if (path === '/dados') {
      if (!db) return send(res, 503, { erro: 'O banco de dados não está configurado no Railway.' });
      if (req.method === 'GET') {
        const r = await db.query('select conteudo, atualizado from rbx_dados where id = 1');
        return send(res, 200, r.rows.length ? { dados: r.rows[0].conteudo, atualizado: r.rows[0].atualizado } : { dados: null, atualizado: null });
      }
      if (req.method === 'PUT') {
        let body;
        try { body = JSON.parse(await readBody(req)); } catch (e) { return send(res, e.status || 400, { erro: e.status === 413 ? 'Dados grandes demais.' : 'Dados inválidos.' }); }
        if (!body || typeof body.dados !== 'object') return send(res, 400, { erro: 'Dados inválidos.' });
        const r = await db.query(
          `insert into rbx_dados (id, conteudo, atualizado) values (1, $1, now())
           on conflict (id) do update set conteudo = excluded.conteudo, atualizado = now() returning atualizado`,
          [JSON.stringify(body.dados)],
        );
        return send(res, 200, { atualizado: r.rows[0].atualizado });
      }
      if (req.method === 'DELETE') {
        await db.query('delete from rbx_dados where id = 1');
        return send(res, 200, { ok: true });
      }
      return send(res, 405, { erro: 'Método não permitido.' });
    }

    // Recebe só o que mudou num aparelho e junta com o que já está guardado, sem mexer no resto.
    // dados: {chave: valor novo}; escondidos: {id do filme: dados, ou null para mostrar de novo}
    if (path === '/dados/mudar' && req.method === 'POST') {
      if (!db) return send(res, 503, { erro: 'O banco de dados não está configurado no Railway.' });
      const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
      let body;
      try { body = JSON.parse(await readBody(req)); } catch (e) { return send(res, e.status || 400, { erro: e.status === 413 ? 'Dados grandes demais.' : 'Dados inválidos.' }); }
      const dados = body?.dados ?? {};
      const esc = body?.escondidos ?? {};
      if (!isObj(dados) || !isObj(esc)) return send(res, 400, { erro: 'Dados inválidos.' });
      const c = await db.connect();
      try {
        await c.query('begin');
        await c.query(`insert into rbx_dados (id, conteudo) values (1, '{}') on conflict (id) do nothing`);
        const r = await c.query('select conteudo from rbx_dados where id = 1 for update'); // um aparelho de cada vez
        const novo = { ...(r.rows[0]?.conteudo || {}), ...dados };
        if (Object.keys(esc).length) {
          const h = new Map(Object.entries(novo.hidden || {}));
          for (const [id, x] of Object.entries(esc)) { if (x) h.set(id, x); else h.delete(id); }
          novo.hidden = Object.fromEntries(h);
        }
        const u = await c.query('update rbx_dados set conteudo = $1, atualizado = now() where id = 1 returning atualizado', [JSON.stringify(novo)]);
        await c.query('commit');
        return send(res, 200, { atualizado: u.rows[0]?.atualizado });
      } catch (e) {
        await c.query('rollback').catch(() => {});
        throw e;
      } finally { c.release(); }
    }

    if (path === '/filmes' && req.method === 'POST') {
      if (!TMDB_KEY) return send(res, 500, { erro: 'A chave do TMDB ainda não foi configurada no Railway.' });
      let itens;
      try { itens = JSON.parse(await readBody(req)).itens; } catch { itens = null; }
      if (!Array.isArray(itens) || itens.length > 60) return send(res, 400, { erro: 'Lista de filmes inválida.' });
      const clean = itens.map((x) => ({ name: String(x?.name || '').slice(0, 300), year: parseInt(x?.year, 10) || null }));
      return send(res, 200, { resultados: await films(clean) });
    }

    // Prepara (busca e guarda) os parecidos de até 100 filmes; serve para mostrar o andamento
    if (path === '/parecidos/preparar' && req.method === 'POST') {
      let ids;
      try { ids = JSON.parse(await readBody(req)).ids; } catch { ids = null; }
      if (!Array.isArray(ids) || ids.length > 100) return send(res, 400, { erro: 'Lista inválida.' });
      const got = await similarOf(ids.map((x) => parseInt(x, 10)).filter(Boolean));
      return send(res, 200, { ok: true, n: got.size });
    }
    // Junta os parecidos de todos os filmes avaliados: cada filme soma (ou subtrai) o seu peso nos parecidos dele
    if (path === '/parecidos' && req.method === 'POST') {
      let seeds;
      try { seeds = JSON.parse(await readBody(req)).seeds; } catch { seeds = null; }
      if (!Array.isArray(seeds) || seeds.length > 3000) return send(res, 400, { erro: 'Lista inválida.' });
      seeds = seeds.map((x) => ({ id: parseInt(x?.id, 10), w: Number(x?.w) || 0 })).filter((x) => x.id && x.w);
      const got = await similarOf([...new Set(seeds.map((x) => x.id))]);
      const own = new Set(seeds.map((x) => x.id));
      const cands = new Map();
      for (const { id, w } of seeds) {
        (got.get('recs:' + id) || []).forEach((m, rank) => {
          if (own.has(m.id)) return; // filme que você já avaliou
          const c = cands.get(m.id) || { m, rec: 0, by: [] };
          const part = w * (1 - rank / 40);
          c.rec += part;
          if (part > 0) c.by.push([id, part]);
          cands.set(m.id, c);
        });
      }
      const out = [...cands.values()].filter((c) => c.rec > 0).sort((a, b) => b.rec - a.rec).slice(0, 500)
        .map((c) => ({ m: c.m, rec: Math.round(c.rec * 1000) / 1000, by: c.by.sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]) }));
      return send(res, 200, { candidatos: out });
    }

    if (path.startsWith('/tmdb/') && req.method === 'GET') {
      if (!TMDB_KEY) return send(res, 500, { erro: 'A chave do TMDB ainda não foi configurada no Railway.' });
      const r = await tmdb(path.slice(5), url.search);
      res.writeHead(r.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=600' });
      res.end(r.body);
      return;
    }

    return send(res, 404, { erro: 'Não encontrado.' });
  } catch (e) {
    console.error(e);
    return send(res, 500, { erro: 'Erro no servidor. Tente de novo em instantes.' });
  }
});

setup()
  .then(() => server.listen(PORT, () => console.log(`Recomendaboxdt no ar na porta ${PORT}`)))
  .catch((e) => { console.error('Não consegui preparar o banco:', e); process.exit(1); });
