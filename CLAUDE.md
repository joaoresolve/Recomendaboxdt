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

## Decisões tomadas
- Atualização automática pelo feed (RSS) do diário do Letterboxd, lida por uma tarefa do GitHub (opção A). O arquivo `dados/diario.json` fica público no repositório: o João aprovou, porque o diário já é público no Letterboxd.
- Não fazer scraping, nem por serviço de terceiros. A watchlist continua vindo só do .zip.
- O aviso de "chegou na watchlist" aparece só dentro do app (não há notificação no celular, porque isso exigiria servidor).
- Pacote 3 (aprovado em 17/12/2026): filtros extras (nota, década, país, idioma) dentro de "Mais filtros", botões de clima, nota prevista nos cartões, "Ver mais opções" (até 10), compartilhar, filme do dia, seção "Mais descobertas" (sessão dupla, complete a filmografia, estreias no cinema) e tela "Seu perfil de cinéfilo".
- "Qual streaming vale a pena" ficou de fora (o João não quis).
- Modo "Fora dos streamings" (passo 3): só filmes que não estão em NENHUM streaming no Brasil. O cartão diz onde alugar/comprar ou, se não houver loja digital, sugere procurar em mídia física. Sem botão de busca de mídia física (o João não quis).

## Como o app funciona (para quem for mexer no código)
- Versão dos arquivos: `index.html` carrega `style.css?v=N` e `app.js?v=N`. A cada publicação que mude esses arquivos, aumente o N, senão o navegador do João continua com a versão antiga.
- Site estático no GitHub Pages: `index.html`, `style.css`, `app.js`, `manifest.webmanifest`, `icones/`. Sem servidor e sem etapa de build.
- Bibliotecas por CDN: JSZip (ler o .zip) e PapaParse (ler os CSVs).
- Tudo do usuário fica no `localStorage` com prefixo `rbx:` (chave, .zip, usuário, streamings, filtro, filmes escondidos, pessoa do modo "com alguém" e caches do TMDB).
- Diário automático: `.github/workflows/atualizar-diario.yml` roda `scripts/atualizar-diario.mjs pikolinobr` a cada 6 horas e acumula os filmes em `dados/diario.json`. O app só usa esse arquivo se o usuário digitado no passo 2 for o mesmo do arquivo.
- "Já visto" = watched.csv + ratings.csv + diário, comparando nome + ano (±1) e o id do TMDB.
- "Você deve gostar": perfil de gêneros, diretores, atores e décadas, com peso (nota − 3); junta recomendações do TMDB a partir dos filmes com 4★ ou mais e os bem avaliados nos gêneros favoritos; só mostra se combinar de verdade.
- Filtro do dia (duração e gênero) vale para os três cartões. O mesmo filme não aparece em dois cartões.
- Clima = conjuntos de gêneros do TMDB (tabela `MOODS` em app.js). Nota mínima usa a média do público no TMDB (0 a 10).
- Nota prevista = média das suas notas + afinidade com o perfil + um pouco da nota do público, arredondada para meia estrela. Só aparece com 5 notas ou mais. É uma estimativa.
- Filme do dia: escolhido entre os 5 melhores de "Você deve gostar" na primeira recomendação do dia e guardado até o fim do dia (`rbx:daily`).
- Mais descobertas: sessão dupla usa as recomendações do TMDB do 1º filme; filmografia usa os 3 diretores com maior peso no perfil; estreias usa "em cartaz" e "em breve" no Brasil e só mostra filmes de diretores/atores que o João curte.
- Seu perfil: lê até 80 filmes bem avaliados e 40 mal avaliados (só do João, mesmo no modo "com alguém").
- Fora dos streamings: a disponibilidade vem do TMDB (flatrate/free/ads = streaming; rent/buy = lojas). O TMDB não informa preços. Nesse modo o aviso de "chegou na watchlist" não roda.

## Lista de ideias para depois
(vazia)
