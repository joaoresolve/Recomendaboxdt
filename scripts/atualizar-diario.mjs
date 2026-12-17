// Lê o feed público do diário do Letterboxd e junta os filmes em dados/diario.json.
// O feed só traz os registros mais recentes, então o arquivo vai acumulando o histórico.
// Uso: node scripts/atualizar-diario.mjs <usuario> [arquivo-do-feed-para-teste]
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const user = process.argv[2];
if (!user) { console.error('Informe o usuário do Letterboxd.'); process.exit(1); }
const OUT = new URL('../dados/diario.json', import.meta.url);

const decode = (s) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  .trim();
const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? decode(m[1]) : '';
};

async function getFeed() {
  if (process.argv[3]) return readFile(process.argv[3], 'utf8');
  const r = await fetch(`https://letterboxd.com/${encodeURIComponent(user)}/rss/`, {
    headers: { 'user-agent': 'Recomendaboxdt (app pessoal; feed RSS do diário)' },
  });
  if (!r.ok) throw new Error(`O Letterboxd respondeu ${r.status}`);
  return r.text();
}

const xml = await getFeed();
const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
const novos = items
  .map((it) => ({
    tmdb: parseInt(tag(it, 'tmdb:movieId'), 10) || null,
    nome: tag(it, 'letterboxd:filmTitle'),
    ano: parseInt(tag(it, 'letterboxd:filmYear'), 10) || null,
    nota: parseFloat(tag(it, 'letterboxd:memberRating')) || null,
    data: tag(it, 'letterboxd:watchedDate'),
  }))
  .filter((f) => f.nome); // ignora itens que são listas, não filmes

let atual = { usuario: user, atualizado: null, filmes: [] };
try { atual = JSON.parse(await readFile(OUT, 'utf8')); } catch { /* primeira vez */ }

const chave = (f) => (f.tmdb ? 't' + f.tmdb : 'n' + f.nome.toLowerCase() + '|' + f.ano);
const mapa = new Map(atual.filmes.map((f) => [chave(f), f]));
let mudou = atual.usuario !== user;
for (const f of novos) {
  const antigo = mapa.get(chave(f));
  if (!antigo) { mapa.set(chave(f), f); mudou = true; continue; }
  // vale o registro mais recente; se ele não tiver nota, mantém a nota anterior
  if (f.data >= antigo.data) {
    const junto = { ...antigo, ...f, nota: f.nota ?? antigo.nota };
    if (JSON.stringify(junto) !== JSON.stringify(antigo)) { mapa.set(chave(f), junto); mudou = true; }
  }
}

if (!mudou) { console.log(`Nada novo (${novos.length} filmes no feed).`); process.exit(0); }
const filmes = [...mapa.values()].sort((a, b) => String(b.data).localeCompare(String(a.data)));
await mkdir(new URL('../dados/', import.meta.url), { recursive: true });
await writeFile(OUT, JSON.stringify({ usuario: user, atualizado: new Date().toISOString(), filmes }, null, 1) + '\n');
console.log(`Diário salvo: ${filmes.length} filmes.`);
