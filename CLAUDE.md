# Instruções do projeto Recomendaboxdt

## Sobre mim
- Sou o João. Não sou programador. Escreva em português simples, sem jargão técnico, e com respostas curtas.

## O produto
- Um webapp pessoal que lê meus dados do Letterboxd e recomenda 3 filmes disponíveis no streaming que eu escolher (Netflix, Prime Video, Max, Disney+, Globoplay etc.), na região Brasil:
  1. Da minha watchlist: um filme sorteado entre os que estão no streaming escolhido.
  2. Em alta: um filme popular agora nesse streaming, que eu ainda não vi.
  3. Para mim: um filme que eu provavelmente vou gostar, com base nos filmes que já vi e nas notas que dei (dê mais peso às notas altas e evite o perfil das notas baixas: gêneros, diretores, atores, décadas). Explique em uma frase por que ele foi escolhido.
- Nunca recomende um filme que eu já vi. Se nada combinar, diga isso em vez de inventar.
- Cada cartão mostra pôster, título, ano, onde assistir e um botão para sortear de novo.

## Dados
- Letterboxd: eu subo o ZIP ou os CSVs da exportação (watched, ratings, watchlist). Não faça scraping do site.
- Streaming e filmes: use a API do TMDB (watch providers, região BR). A chave fica num lugar seguro e não aparece no código.
  - Combinado: a chave é colada no próprio app e fica salva só no navegador do aparelho. Nunca vai para o GitHub.
- Guarde meus dados só para mim e deixe um botão para apagar tudo.
  - Combinado: os dados ficam só no navegador de cada aparelho (celular e computador são separados).

## Como trabalhar comigo
- Antes de mudar algo, me mostre um plano curto: o que será adicionado, removido e modificado. Só comece depois do meu OK.
- Nada fora do plano pode ser removido ou alterado sem um novo OK meu.
- "É intuitivo?": eu tenho que conseguir usar sozinho, sem ler manual. Aponte onde eu travaria.
- Teste toda tela no celular e no desktop, nos temas claro e escuro.
- Na dúvida, pergunte em vez de supor. O que eu disser que fica para depois vai para a lista de ideias abaixo, e você não sugere de novo até eu pedir.
- Ao terminar uma mudança, diga o que preciso configurar (chaves, contas). Se não precisar de nada, diga isso.

## Como o app funciona (para quem for mexer no código)
- Site estático no GitHub Pages: `index.html`, `style.css`, `app.js`. Sem servidor e sem etapa de build.
- Bibliotecas por CDN: JSZip (ler o .zip) e PapaParse (ler os CSVs).
- Tudo fica no `localStorage` com prefixo `rbx:` (chave, dados do Letterboxd, streaming escolhido e caches do TMDB).
- "Já visto" = watched.csv + ratings.csv, comparando nome + ano (±1) e o id do TMDB quando já foi encontrado.

## Lista de ideias para depois
(vazia)
