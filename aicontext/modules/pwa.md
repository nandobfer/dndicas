# Aplicativo instalável — DND-112

O app usa a instalação do navegador. A raiz é pública e a sessão é a mesma implementada pelo Auth.js. O armazenamento do aplicativo no iOS pode ser separado do Safari. Permissões Perfix e vínculos de campanhas continuam validados no servidor. Não há inscrição de push nova.

## Identidade

`src/app/manifest.ts` é o único manifesto web; os manifestos do Owlbear pertencem à extensão. `buildManifest` usa a raiz com `BASE_PATH` em id, escopo e início. O layout define `generateMetadata`, o ícone Apple, `viewport-fit=cover` e a cor escura `#09090B`. Deixe a orientação livre. O Next inclui o link do manifesto automaticamente.

Para reproduzir os quatro PNGs, com Node 22.6+ e dependências instaladas, rode `pnpm pwa:icons` na raiz e inclua `public/pwa/` no commit. O Sharp redimensiona `public/dndicas-logo.webp` proporcionalmente. A largura do maskable é 70% do lado para que a diagonal da marca caiba no círculo seguro de 80%. Se a proporção da marca mudar, revalide a máscara. `iconUrl` calcula a versão a partir dos bytes publicados. Os WebP antigos estão em `public/` para manifestos antigos e e-mails da autenticação.

## Registro, escopos e atualização

- `src/features/pwa/registrations.ts`: produção, contexto seguro, documento principal, `updateViaCache: none`, `update()` ao voltar à aba. Use origens distintas para desenvolvimento, produção e prévias. O prefixo `NEXT_PUBLIC_BASE_PATH` é configurado no build. Não reutilize a origem de produção em uma prévia.
- A URL `/sw.js` permanece estável. `workerResponse` lê `.next/BUILD_ID` por requisição e inclui o código e o HTML no cálculo da versão. Ambas as rotas de script são dinâmicas, sem cache HTTP prolongado. O deploy precisa entregar `.next` e `public`, como no Dockerfile atual.
- `install` busca `/offline.html?v=…` sem credenciais nem redirecionamento e confere o hash do HTML público antes de armazená-lo. Só então chama `skipWaiting`. `activate` limpa versões anteriores do prefixo `dndicas-offline:<raiz codificada>:` e chama `clients.claim()`. O registro confirma prontidão por `MessageChannel` e recompõe o aviso se o navegador descartou o cache. A atualização não recarrega documentos. `ChunkLoadRecovery` mantém seu tratamento de erros de chunks.
- O endereço legado `/campanhas/mesa-offline.js` compartilha o gerador, com aviso embutido e sem manipular os caches da raiz. O registrador só remove o escopo antigo exato após confirmação do worker global ativo. A confirmação distingue o PWA do antigo script de push no mesmo endereço. Preserve a rota enquanto houver instalações antigas.

No [Dndicas Desktop](desktop.md), `registerPwa` não registra o worker e remove o que existir: a recuperação de rede é da janela do aplicativo.

## Navegação

Somente GET de documento principal elegível usa o fallback. A rede é consultada primeiro. Respostas HTTP seguem intactas, exceto 5xx na [mesa humana](campaign-table.md). Não armazenar respostas de navegação, API, sessão, RSC, arquivos, convites ou dados de jogo. O único item do Cache Storage é o aviso público autossuficiente. Se o cache sumir ou ficar inacessível, o worker ativo serve a mesma página embutida. Antes da primeira ativação, a tela depende do navegador.

O aviso geral inicia sondagens HEAD na abertura com rede e no evento `online`, com espera crescente de até 15 s. Na mesa, o HEAD continua a cada 3 s. Após uma recarga frustrada, a mesa também confirma por GET. O intervalo entre GETs cresce com o número de recargas frustradas até 30 s e reinicia a cada confirmação, inclusive em 5xx ou erro de rede.

Nos dois avisos, `history.state` conta as cinco primeiras recargas automáticas da entrada. As esperas são de 3, 6, 12, 24 e 30 s na mesa e de 0,5, 3, 6, 12 e 15 s no aviso geral. Depois disso, com HEAD disponível, o aviso consulta o worker a cada 30 s na mesa ou 15 s no aviso geral. O worker repete um clone do GET original em modo `navigate`. Uma falha de rede mantém a espera. Na mesa, respostas 5xx também mantêm a espera. Na navegação comum, qualquer resposta HTTP confirma a conexão e permite recarregar a URL original, inclusive para exibir um erro da origem. **Tentar novamente** continua imediato.

O worker mantém a requisição apenas em memória por 90 s de inatividade, vinculada ao `resultingClientId`. A mensagem não recebe URL e só consulta a entrada do próprio remetente. O worker descarta o corpo da resposta. Se o registro em memória sumir (reinício, aba suspensa ou navegador sem identificador), quatro consultas consecutivas sem confirmação permitem uma nova navegação para recuperar a requisição.

## Interface

`globals.css` define `--safe-*` e utilitários compartilhados. Os portais da preparação e das camadas usam `safe-window-layer` para deslocar a origem da janela pelos recuos laterais. O dashboard desconta as bordas da região útil; as alturas das campanhas usam `--safe-height`, já descontados topo e base. Evite descontar de novo na barra de dados. Os toasts recebem `mobileOffset` no layout. Preserve `overflow-clip` e o histórico atual das telas.

[Roteiro e evidências](../../docs/pwa/validacao-dnd-112.md). Testes: `pnpm exec vitest run tests/backend/pwa tests/frontend/pwa tests/frontend/campaigns/mesa-offline.test.ts`.
