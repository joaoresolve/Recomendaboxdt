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
  - Combinado: a chave fica só no servidor do Railway (variável TMDB_KEY). O app nunca vê a chave.
- Guarde meus dados só para mim e deixe um botão para apagar tudo.
  - Combinado: os dados ficam no servidor do Railway, protegidos pela senha do João, e iguais em todos os aparelhos. Botões "Sair deste aparelho" e "Apagar todos os meus dados" (apaga do servidor também; o app só limpa o aparelho depois que o servidor confirmar).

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

- Acesso único pelo Railway (aprovado em 17/12/2026): o João entra com uma senha em cada aparelho e os dados sincronizam. O app é só do João por enquanto.

## Como o app funciona (para quem for mexer no código)
- Servidor: pasta `servidor/` (Node + Postgres), publicado no Railway em https://recomendaboxdt-production.up.railway.app (Root Directory `servidor`, porta 8080). Variáveis no Railway: `SENHA`, `TMDB_KEY`, `DATABASE_URL` (referência do Postgres) e, opcional, `ORIGEM`.
  - `POST /entrar` (senha → crachá válido por 1 ano; 5 erros = 15 min de bloqueio), `GET/PUT/DELETE /dados` (um registro só), `POST /dados/mudar` (recebe só o que mudou e junta com o resto; é o que o app usa; o `PUT` ficou para versões antigas), `GET /tmdb/...` (ponte para o TMDB, só caminhos permitidos, com cache de 10 min).
  - `POST /filmes` (até 60 filmes {name, year} por vez): "memória de filmes" no banco (tabela `rbx_filmes`, 60 dias) com o filme do TMDB e seus dados (título pt-BR, pôster, gêneros, diretores, 5 atores, ano, duração, nota, votos, país, idioma, palavras-chave). Assim os aparelhos não refazem o trabalho.
  - `POST /parecidos/preparar` (até 100 ids, guarda os 20 parecidos de cada filme na memória, 60 dias) e `POST /parecidos` (lista de {id, peso}; devolve até 500 candidatos já somados).
  - `GET /palavras?ids=` (público): nome das palavras-chave do TMDB, para conferir os números usados nos climas.
  - Trocar a `SENHA` no Railway desconecta todos os aparelhos.
- No app, a constante `SERVIDOR` em app.js aponta para o Railway. As chaves em `SYNC` vão para o servidor a cada mudança, só as que mudaram (filmes escondidos vão um a um). O que não foi enviado fica em `rbx:pend` e é reenviado depois. Ao voltar para o app, ele busca o que mudou nos outros aparelhos; os caches do TMDB ficam só no aparelho.
- Versão dos arquivos: `index.html` carrega `style.css?v=N` e `app.js?v=N`. A cada publicação que mude esses arquivos, aumente o N, senão o navegador do João continua com a versão antiga.
- Site estático no GitHub Pages: `index.html`, `style.css`, `app.js`, `manifest.webmanifest`, `icones/`. Sem servidor e sem etapa de build.
- Bibliotecas por CDN: JSZip (ler o .zip) e PapaParse (ler os CSVs).
- No aparelho, tudo fica no `localStorage` com prefixo `rbx:` (crachá, cópia dos dados sincronizados e caches do TMDB).
- Diário automático: `.github/workflows/atualizar-diario.yml` roda `scripts/atualizar-diario.mjs pikolinobr` a cada 6 horas e acumula os filmes em `dados/diario.json`. O app só usa esse arquivo se o usuário digitado no passo 2 for o mesmo do arquivo.
- "Já visto" = watched.csv + ratings.csv + diário, comparando nome + ano (±1) e o id do TMDB. Antes de sugerir, o app acha no TMDB todos os vistos, com ou sem nota (`ensureSeen`).
- "Você deve gostar": perfil com TODAS as notas (aprovado em 17/12/2026). Cada nota é comparada com a média de quem deu (nota − média); gêneros, décadas, diretores e atores usam o peso médio por filme, com um "freio" para quem aparece pouco. Filmes parecidos vêm de TODO o histórico (aprovado em 17/12/2026): cada filme avaliado soma o seu peso (nota − média) nos parecidos dele — acima da média puxa para cima, abaixo empurra para baixo. Também entram os bem avaliados nos gêneros favoritos. Só mostra se combinar de verdade.
- Tela em abas: Hoje, Descobrir, Perfil e Ajustes (embaixo no celular, na lateral no computador). Boas-vindas em 3 telas (senha, .zip, streamings) só quando falta algo. Usuário do Letterboxd fixo: `pikolinobr`.
- Hoje carrega sozinho. As sugestões ficam guardadas (`rbx:hoje`, sincronizado) e só mudam quando o João toca em atualizar ou muda clima, duração, filtros, streamings ou "com alguém". Se um filme guardado foi visto, escondido ou saiu dos streamings, só aquele cartão é trocado (ao abrir o app).
- Filtros (duração, gênero, nota, década, país, idioma, fora dos streamings) valem para os três cartões. O mesmo filme não aparece em dois cartões. "Não quero ver" tem "Desfazer".
- Climas: 16 (tabela `MOODS` em app.js), em 3 grupos; dá para combinar 2 (os que não combinam ficam apagados). Usam gêneros, nota e votos do TMDB; as palavras-chave só dão bônus, menos em "História real", que exige "baseado em fatos"/"biografia". "Me surpreenda" puxa para o gosto do João e às vezes sai da zona de conforto. O carrossel mostra os 8 climas que mais combinam com o perfil.
- Tema Auto/Claro/Escuro em Ajustes, escolhido por aparelho (`rbx:tema`, não sincroniza).
- Nota prevista = média das suas notas + afinidade com o perfil + um pouco da nota do público, arredondada para meia estrela. Só aparece com 5 notas ou mais. É uma estimativa.
- Filme do dia (versão compacta, no topo de Hoje): escolhido entre os 5 melhores de "Você deve gostar" e guardado até o fim do dia (`rbx:daily`).
- Chegou da watchlist: aviso compacto em Hoje e lista em Descobrir (`rbx:chegou`, sincronizado). Só avisa de filme que já estava na watchlist antes de entrar no streaming.
- Mais descobertas: sessão dupla usa as recomendações do TMDB do 1º filme; filmografia (ordem escolhida: Mais vistos, Mais curtidos ou Mais perto de completar; guardada em `rbx:ordens`) mostra 5 diretores por vez (botão "Mais 5 diretores", sem limite), só os que o João viu 2+ filmes (com ou sem nota), dos mais vistos para os menos vistos (empate: quem ele mais curte); estreias usa "em cartaz" e "em breve" no Brasil (5 páginas de cada), mostra filmes com diretores/atores que o João viu 2+ vezes (com ou sem nota), ordenados pela pessoa mais vista, 10 por vez com "Mais estreias".
- Seu perfil: usa todas as notas do João (mesmo no modo "com alguém"). Diretores e atores (ordem escolhida: Mais vistos ou Mais curtidos): todos que ele viu 2+ vezes (com ou sem nota), dos mais vistos para os menos vistos (empate: quem ele mais curte), 5 por vez com "Mais 5". Verde/vermelho = acima/abaixo da média dele.
- Fora dos streamings: a disponibilidade vem do TMDB (flatrate/free/ads = streaming; rent/buy = lojas). O TMDB não informa preços. Nesse modo o aviso de "chegou na watchlist" não roda.

## Agentes do projeto (pasta .claude/agents)
- `testes`: testa todas as telas (celular/computador, claro/escuro) antes de cada publicação.
- `qualidade-recomendacoes`: esconde parte das notas e mede se o app acerta o gosto e a nota prevista.
- `dados-letterboxd-tmdb`: acha filmes não encontrados ou ligados ao filme errado no TMDB.
- `seguranca`: revisa senha, servidor, dados e o que fica público.
- `guardiao-regras`: confere cada plano contra estas regras antes de ir para o João.
- `vigia`: confere site, servidor e diário; roda sozinho uma vez por dia (tarefa agendada) e avisa o João se algo parar.
- Agentes só analisam e propõem; mudanças continuam precisando do OK do João.

## Lista de ideias para depois
- Permitir que outras pessoas usem o app (cada uma com seu acesso), usando a chave do TMDB do servidor.
