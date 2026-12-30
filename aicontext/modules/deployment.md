# Produção: GitHub Actions e Docker Hub

Em `.github/workflows/ci-cd.yml`, somente o push na `main` publica. `Build image` roda em paralelo
com os quatro shards do Vitest, o TypeScript e o motor em Rust e envia `nandoburgos/dndicas:<sha do commit>` ao
Docker Hub; essa tag não é usada pelo servidor. `Deploy production` espera os shards, o TypeScript,
o motor e o build verdes, recebe o digest do build, recusa revisões superadas da `main` e usa o grupo
`deploy-production` para serializar a troca do container.

O job **Motor da mesa (Rust)** testa o núcleo nativo, compila o WASM e confere o binário real; o artefato `meridiano-wasm` fica 7 dias
no workflow. A imagem compila o próprio binário, no estágio `engine` do `Dockerfile`, e o estágio final não leva Rust
([motor da mesa](vtt-engine.md)). A proteção da `main` deve exigir esse check.

O job TypeScript roda `next typegen` antes do `tsc --noEmit`: sem os tipos gerados em `.next/types`, o `tsc` não confere os
handlers contra o caminho da rota, e o PR passa verde com um erro que só derruba o `next build` da `main`. Para reproduzir
localmente, rode os dois na mesma ordem. Rota com `[[...path]]` declara o parâmetro: `withRoute<{ path?: string[] }>`.

O build de produção usa Turbopack (`next build`), o mesmo compilador do `next dev`, e **exige Next 16.5 ou mais novo**: no
16.4.5 a compilação passava de 13 GB e o runner do GitHub (16 GB) matava o processo (`Killed`, `cannot allocate memory`).
Medição de 23/12/2026 no runner, com a memória da máquina inteira: 16.5.3 com Turbopack, ~9,1 GB e 181 s; 16.5.3 com
Webpack, ~9,0 GB e 245 s. A memória do Turbopack é nativa e não respeita `NODE_OPTIONS=--max-old-space-size`; se o build
voltar a ser morto, meça antes de trocar e use `next build --webpack` como alternativa. Para ela continuar funcionando:

- `src/instrumentation.ts` mantém os `import()` dentro de `if (process.env.NEXT_RUNTIME === "nodejs") { … }`;
- módulo importado por componente de cliente não pode alcançar `node:*` (ex.: `campaign-memory-tags.ts` existe por isso);
- o pdf.js do navegador é aberto por `loadPdfjs` (`campaigns/components/media/pdfjs.ts`), que configura o worker.

A versão do `next` é exata no `package.json`, igual à do `eslint-config-next`. O Dependabot (`.github/dependabot.yml`) abre um
Pull Request quando sai uma estável nova; o merge é manual. O CI de Pull Request não builda a imagem: o build com a versão
nova acontece no push da `main`, antes do deploy.

O `Dockerfile` apaga `.next/cache` no mesmo `RUN` do build: é o cache do build (~2,8 GB), que o
`next start` não usa e que, copiado com o `.next`, ocupava o disco do servidor a cada deploy. No
servidor, `~/linux-scripts/cleanup.sh --images` (cron de hora em hora) mantém as 2 imagens mais novas
e a que estiver em uso; uma revisão mais antiga volta com `docker pull` pelo digest.

O deploy roda num **runner self-hosted no próprio servidor** (`runs-on: [self-hosted, deploy-srv]`),
sem SSH de entrada: o runner abre a conexão de saída para o GitHub e executa o script localmente
(os timeouts de SSH dos runners hospedados deixaram de existir). O runner é o serviço `dndicas` do
ambiente **GitHub Runner** do Opex (compose gerenciado, imagem `myoung34/github-runner` fixada por
digest, efêmero, rede do host, socket do Docker rootless e `/home/dndicas` montados no mesmo caminho;
token em `/home/burgos/github-runner/runner.env`, 600). Runner fora do ar = o job fica na fila até
ele voltar (Levantar/Redeploy no Opex). O job `Promote latest` roda depois num runner do GitHub,
para as credenciais do Docker Hub não irem ao servidor.

O job entra em `DEPLOY_PATH` (`/home/dndicas`) e chama `scripts/deploy-production.sh` do checkout com
o digest e o caminho absoluto de `$GITHUB_WORKSPACE/deploy/docker-compose.production.yaml`. O script
confere a leitura dos dois arquivos e define `COMPOSE_FILE` para `config`, `up` e `ps`: primeiro
`$DEPLOY_PATH/docker-compose.yaml` (base, `.env` e caminhos relativos do servidor), depois o overlay
da revisão publicada. Falha de leitura ou de configuração interrompe o deploy antes do pull. O script baixa por
digest, aponta o alias local `nandoburgos/dndicas:latest` usado pelo Compose para a imagem baixada,
recria `dndicas` sem build nem outro pull e confere o ID da imagem do container. Exige HTTP 200
em `http://127.0.0.1:4005/` (30 tentativas, até 5 s por requisição, intervalo de 3 s).
Só então o job `Promote latest` promove o mesmo digest a `latest` no Docker Hub. Se o healthcheck falhar,
o job falha sem rollback automático: confira o container e seus logs antes de intervir.

## Ambiente de teste de épico

O Compose base usa os nomes de imagem e container gerados por projeto. O overlay de produção
reserva `nandoburgos/dndicas:latest` e o container `dndicas` para o deploy por digest.
O arquivo `.env` é lido em runtime e fica fora do contexto do build.

Quando o Opex anuncia o endereço HTTP da porta reservada e há um proxy HTTPS na frente,
configure `DNDICAS_PREVIEW_ORIGIN`, `AUTH_URL` e `NEXT_PUBLIC_APP_URL` com a mesma origem
HTTPS de teste. O Compose usa essa origem em `OPEX_PREVIEW_URL` no container, sem mudar a
porta de verificação do Opex. Sem a substituição, vale o marcador original. O banco e as chaves
devem ser exclusivos do teste. A coleta exige habilitação na publicação e em Integrações →
Telemetria no Dndicas ([contrato](../../docs/campaigns/dnd-207/contrato-agregados.md)).

## Diagnóstico da mesa em produção

O deploy passa `DNDICAS_RELEASE_COMMIT` (`github.sha`) e `DNDICAS_RELEASE_DEPLOYMENT` (`github.run_id`-`github.run_attempt`) ao script,
que confere o formato e os entrega ao container pelo overlay. Vale sempre o do job, nunca o do `.env`. Sem eles, o deploy segue e só o
diagnóstico detalhado fica sem envio. O mesmo commit publicado de novo é outra implantação para as páginas abertas.

A credencial `OPEX_PRODUCTION_TELEMETRY_*` fica no `.env` do servidor. Publicar não liga nada: a coleta depende da opção em
Integrações → Telemetria ([configuração e condições](../../docs/campaigns/dnd-208/contrato-producao.md#antes-de-ligar)).

## Prometheus em produção

O deploy da `main` aplica o overlay automaticamente, sem copiar arquivos para o host. O serviço
`dndicas` mantém as redes da base e entra também na rede externa `prometheus-network`. A única porta
publicada continua sendo a da aplicação. O alvo interno é `http://dndicas:9464/metrics`. As prévias
continuam usando apenas a base. Uma recriação manual por fora do workflow precisa indicar os dois
arquivos na mesma ordem para manter essa rede.

O estágio final do Dockerfile não herda `NEXT_PUBLIC_APP_URL` do build. O overlay repassa ao processo
`COMPOSE_PROJECT_NAME` e `NEXT_PUBLIC_APP_URL` (valor do ambiente ou `.env`; se vazio ou ausente, usa
`https://dndicas.com.br`). A verificação lê o ambiente do processo em runtime. Uma origem explícita
divergente desliga a telemetria.

`instrumentation.ts` inicia o servidor no processo Node apenas com a identidade de produção confirmada
(`NODE_ENV=production`, projeto Compose `dndicas`, `NEXT_PUBLIC_APP_URL` com origem `https://dndicas.com.br`,
sem as variáveis de prévia preenchidas), a mesma verificação usada pelo [Umami](integrations.md#umami).
O HTTP de métricas é independente do Next e aceita `GET /metrics` apenas do socket `192.168.176.10`
(também IPv4 mapeado em IPv6). Cabeçalhos de proxy não concedem acesso. Se o IP do Prometheus mudar,
atualize a verificação em `src/lib/observability/prometheus.ts`. Não há recurso de usuário ou permissão Perfix nova.

`http.server.request.start` do Node observa as requisições HTTP do processo, exceto a porta de métricas.
`dndicas_http_requests_total` classifica o resultado no fechamento (`success` inclui redirecionamentos,
`client_error`, `server_error`, `aborted`). `dndicas_http_request_duration_seconds` é um histograma por
operação e `dndicas_http_requests_in_flight` conta as abertas. Operações são grupos fixos (ex.: criação
e ingresso em campanhas, publicação de cena, leituras e escritas na mesa, histórico de rolagens, busca).
Não há URLs, IDs ou detalhes de erro nas séries. Mensagens WebSocket não entram nas contagens HTTP.
O mesmo endereço entrega as [operações de Campanhas](telemetry.md) (DND-108), que incluem o que passa pelo WebSocket.
Uptime, CPU acumulada, RSS e heap vêm do próprio processo a cada coleta. As séries reiniciam com o processo.

## Uso de mostrar e ocultar tokens (DND-160)

Os comandos da mesa chegam pelo WebSocket e não aparecem nas contagens HTTP acima. Cada tentativa de mostrar ou ocultar
pelo menu gera um `logger.info` com `operation: "tokens/visibilidade"`, `scope` (`single`, `selection`, `group`), `result`
(`success`, `conflict`, `refused`, `error`), `ms`, `environment` e `version`. Não há nomes, ids, coordenadas nem quantidades.
A repetição da mesma operação não conta, e uma falha ao registrar não afeta o comando.

Limites da medição:

- A visibilidade não tem série própria: na [telemetria](telemetry.md), entra em `table.edit`. O detalhe é pelos logs do container.
- `APP_VERSION` não sobe a cada deploy, então `version` nem sempre separa duas publicações.
- Mudanças de visibilidade feitas em **Propriedades** não entram na contagem.

## Ativação e edição da cena da mesa (DND-159)

Mesmo formato e mesmos limites da seção acima, com `module: "campaign-scenes"`:

- `cenas/ativar`: cada tentativa de ativar, por Cenas ou pelo Escudo.
- `cenas/atualizar-ativa`: preparação que muda a cena em jogo (mapa, nome, paredes, luz, elenco e diferenças aplicadas). Mover token e abrir
  porta não contam.

Lacunas:

- `scene_publish`, no Prometheus, conta só a rota de Cenas. Use `scene.activate`, da [telemetria](telemetry.md), que cobre também o Escudo.
- Desistir no diálogo do mapa "Só mestre" não é contado.
- Não há painel nem alerta novo.
