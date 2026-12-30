# Módulo: Integrações (`/integracoes`)

## Umami

O layout raiz usa uma única instância de `analytics_umami` com o script e o Website ID da central.
Desativar a integração ou deixar a configuração incompleta impede o carregamento. A coleta exige a
[identidade de produção](deployment.md#prometheus-em-produção) e a origem `https://dndicas.com.br` no navegador.
O script respeita Do Not Track e roda com rastreamento automático desligado, sem identificação ou replay.
`src/lib/observability/Analytics.tsx` acompanha a navegação após o carregamento. `umami.ts` envia objetos
completos só com website, hostname, URL de um conjunto fechado e, nas ações, o nome fixo. Não envie
título, referência, texto da página, IDs de entidades, parâmetros, fragmentos ou propriedades adicionais.

O conjunto inclui início, catálogo, fichas, NPCs, páginas legais e campanhas humanas e Maddox. Convites,
detalhes e sessões perdem tokens, slugs e IDs. `?mesa=1` serve apenas para trocar `/campanhas/lobby` por
`/campanhas/mesa`. Rotas fora do conjunto, inclusive autenticação e administração, não geram visualização.
As ações `campanha_criada`, `convite_aceito`, `cena_publicada` e `mesa_rolagem_confirmada` dependem de
sucesso. As 14 ações `preparacao_*` contam o uso das telas do mestre, uma vez por visita: veja
[Telemetria da Preparação](preparation-telemetry.md#uso-no-umami). `cena_publicada` manteve o nome e conta a cena que entrou na mesa, por Cenas ou pelo Escudo. Só o autor da rolagem emite o evento diante da confirmação ou recuperação, sem resultado, dados
dos participantes ou destino. A indisponibilidade do tracker não bloqueia o jogo.

## Central

LiveKit: `recordingRetentionDays` determina o prazo das próximas [sessões encerradas](campaign-recordings.md) (1–365 dias, padrão 30). Alterar só esse campo preserva a versão de conexão.

O [Hocuspocus](hocuspocus.md) tem armazenamento por ambiente em `scopedPersistence`. O teste interno é agendável; o card adicional testa o navegador com ingresso descartável. A chave permite substituição e tem revelação desativada.

[LiveKit](livekit.md) e Hocuspocus compartilham `deployment` e `scopedService` em `src/lib/integrations/` para separar configurações, saúde e logs. O LiveKit usa o editor padrão e o cofre para os dois campos privados, sem revelação ou atualização pelo Agente Opex. Apenas o teste interno pode ser agendado. O diagnóstico extra aceita ações explícitas do navegador.

Central administrativa das integrações do DnDicas. Desde a **DND-79**, ela é a biblioteca
**`@nandobfer/integracoes` v0.37.1** (`github:nandobfer/integracoes#v0.37.1`), a mesma do Opex e do Zaturno CRM: o
núcleo (catálogo, resolvedor, cofre, store, debug, logs, teste de conexão em NDJSON, explorador OpenAPI, agendador,
health-check e a UI da lista e do detalhe) vem da biblioteca; o app só compõe o registro, injeta os serviços e
mantém as fachadas de sempre. Toda configuração que antes vivia no `.env` é lida e gravada no MongoDB.

> **Acesso:** `integrations.access` na navegação do header (**Administração › Integrações**) e na lista; cada ação numa
> integração exige a chave dela, `integrations.<id>.{view,edit,test,logs,explore}` (sem `view`, o detalhe responde
> **404**). Revelar um segredo exige `edit` (auditado como `REVELAR_SEGREDO`, sem o valor); rodar uma rotina agora exige
> `admin.access`. Os hubs de IA (Provedores de IA, Agentes), os provedores novos (Command Code, Vercel AI Gateway), os
> customizados e as fontes de custo usam `integrations.ai.*`; os provedores que já existiam (`LEGACY_AI_PROVIDER_IDS`:
> OpenCode, OpenCode Go, Gemini, Anthropic, OpenAI, DeepSeek, JEV) mantêm as chaves próprias
> (`integrations.ai_<provedor>.*`), para uma concessão restrita a um provedor não abrir os outros nem os agentes. As
> ferramentas do Agente Opex usam o mesmo resolvedor (`permissionFor`). As rotas do chaveiro
> (`/api/ai/providers/<provedor>/keys...`), que a biblioteca pendura no hub, são autorizadas pela definição do provedor:
> o catch-all `/api/ai` (`src/lib/integrations/ai-handlers.ts`) resolve o provedor pelos mesmos segmentos decodificados
> que o roteador usa e o registra para a `authorize`; provedor inválido responde 404 e operação do chaveiro sem dono
> resolvido é recusada (nunca vale a permissão do hub). O curinga `*` satisfaz tudo. Consulte [Perfix](./perfix.md).

## Composição (DND-79)

| Peça | Arquivo | O que faz |
| --- | --- | --- |
| Catálogo/registro (puro) | `src/lib/integrations/catalog.ts` | `createIntegrationRegistry` com as definições da biblioteca (comuns e módulos) e as próprias; `configureIa` (nome do app, rótulos das origens do consumo, `User-Agent`) |
| Runtime de servidor | `src/lib/integrations/runtime.ts` | `createIntegrationsServer<IntegrationConfigMap>` com `dbConnect`, `secretBox`, `recordAudit`, Pino, Pusher, `authorize` pelo Perfix, `afterResponse: after`, ambiente legado. Criado **uma vez** no primeiro import (`instrumentation.ts` e as fachadas) |
| Autorização | `src/lib/integrations/authorize.ts` | `authorizeIntegrationRequest` (401/403/404) e `integrationPermissions` (lista filtrada e `capabilities`) |
| Adaptadores de servidor | `src/features/integrations/registry/server.ts` | Módulos da lib com as injeções do app, testes das integrações próprias (`testers/app-testers.ts`), rotas próprias (`registry/routes.ts`) e executores das rotinas internas |
| Adaptadores de cliente | `src/features/integrations/registry/client.tsx` | `AppIntegrationsProvider` (axios do app, Pusher do app, `slots` com o Markdown e o vazio do app) e as peças do app: abas dos agentes, card do servidor MCP, aba "Jobs do Agente Opex" em Crons e o editor do Engramind |
| Fachadas | `src/lib/integrations/{config,store,debug,managed-secrets,scheduler}.ts`, `src/lib/crypto/secretBox.ts`, `src/lib/db/models/{Integration,Ai,AiConsumption}.ts` | Mesmas assinaturas de antes sobre a biblioteca; nenhum consumidor nem o `src/core` mudou |

### Rotas e página (catch-all)

- API: `src/app/api/integrations/[[...path]]`, `src/app/api/ai/[...path]`, `src/app/api/opencode/[...path]` e
  `src/app/api/command-code/[...path]` (`integrations.nextHandlers(<ponto de montagem>)`).
- Página: `src/app/(dashboard)/integracoes/[[...slug]]/page.tsx` (`registry.match` com redirecionamento dos caminhos
  antigos). O layout `integracoes/layout.tsx` confere `integrations.access` e monta o `AppIntegrationsProvider`.
- **Regra:** nenhuma rota estática pode sombrear o despacho. Só sobram, fora do catch-all, as rotas do app que a
  biblioteca não serve: `api/ai/features/**` e `api/ai/providers/[provider]/image-models` (Gerador de imagens), e a
  página `integracoes/perfix/perfis/**` (editor de perfis do dndicas).
- Caminhos antigos: `/integracoes/google_auth` → `/integracoes/auth`; `/integracoes/ia/<provedor>` →
  `/integracoes/provedores-ia/<provedor>`; `/integracoes/ia/provedores` → `/integracoes/provedores-ia`. O hub
  `/integracoes/ia` é o "Agentes" (os `?aba=` dos agentes continuam os mesmos).

### Debug sempre ativo

O switch de ambiente/debug saiu das telas: a central da biblioteca grava o debug sempre (console, `integration_logs`
com TTL de 48 h e o canal privado da integração). Os campos `environment`/`debugMode` continuam nos documentos
(gravados com `LEGACY_DOC_DEFAULTS`), mas não são lidos.

## Bootstrap: o que continua no `.env`

| Variável | Uso |
| --- | --- |
| `MONGODB_URI` | Conexão com o MongoDB |
| `AUTH_SECRET` / `NEXTAUTH_SECRET` | Sessão do next-auth e assinatura do cookie anônimo do Agente Opex |
| `AUTH_URL` / `NEXTAUTH_URL` | URL pública usada pelo next-auth |
| `NEXT_PUBLIC_APP_URL` | URL pública do app (links dos e-mails da Autenticação; sem ela, em produção, recuperação, convite e confirmação ficam indisponíveis) |
| `INTEGRATIONS_ENCRYPTION_KEY` | Chave AES-256-GCM dos segredos. O cofre da biblioteca usa a mesma derivação de antes: as caixas `{v,iv,tag,ct}` gravadas e o `deriveSubkey` (tokens HMAC do Maddox, cookie do Agente Opex) continuam valendo |

## Precedência

Leitura: **banco → `.env` legado → padrão do código**, pelo resolvedor da biblioteca, com o ambiente legado do
dndicas (`legacyEnv()` em `src/lib/integrations/legacy-env.ts`, que deriva o formato antigo do Pusher). Segredo limpo
(`null`) não volta do `.env`. Provedores de IA por API key usam o **chaveiro** (principal e chaves em uso). Cache de
30 s por processo (`INTEGRATION_CACHE_TTL_MS`), zerado nos testes.

## Catálogo

| Id | Nome | Origem | Observações |
| --- | --- | --- | --- |
| `auth` | Autenticação | lib `/auth` | Google, métodos de entrada, duração da sessão, "Esqueci minha senha", convite e confirmação de cadastro (ver `use-para-configurar-authjs.md`). Era `google_auth` |
| `perfix` | Perfix | lib `/perfix` | Geral (versão, perfil padrão), Perfis (link para `/integracoes/perfix/perfis`) e Escopos (vazio) |
| `opex` | Tarefas Opex | app | URL pública, URL interna e `clientToken` (ver `opex-feedback.md`) |
| `pusher`, `smtp`, `storage_s3` | — | lib | Mesmas chaves de campo e variáveis legadas de antes |
| `internal_api` | API dndicas | lib `/internal-api` | Documentação OpenAPI do app, explorador; o teste acrescenta o servidor MCP e o card "Servidor MCP" (`GET /api/integrations/internal_api/mcp`) |
| `crons` | Crons | lib `/crons` | Agendador, rotinas e `cronSecret`; aba "Jobs do Agente Opex" |
| `ai_providers` + `ai` | Provedores de IA + Agentes | lib `/ia` | Provedores fixos (`ai_opencode`, `ai_opencode_go`, `ai_gemini`, `ai_anthropic`, `ai_openai`, `ai_deepseek`, `ai_command_code`, `ai_jev`, `ai_vercel_gateway`), customizados, chaveiro, modelos, consumo; `fx_ptax` e `models_dev` (custos). Ver `ai.md` |
| `analytics_umami` | Analytics (Umami) | app | Script do layout raiz |
| `telemetria` | Telemetria | definição da lib, campos reduzidos | Coleta por ambiente, amostragem do navegador e **Enviar diagnóstico detalhado da mesa em produção**, desligada por padrão. O destino e a credencial dele ficam só no `.env`; **Testar** diz o que falta e a última confirmação, sem enviar nada. Sem Prometheus nem Umami: quem os lê é o Opex. Ver `telemetry.md` |
| `translation` | Tradução | app | Tradutor padrão dos scripts de seed, LibreTranslate e Google Cloud Translation |
| `engramind` | Engramind | definição da lib, servidor e editor do app | Mesmas chaves (inclusive os 7 `agentToken*`); configuração automática, pendências, webhook, Migração e Visualização seguem em `src/features/engramind` e `/api/engramind/*` (ver `engramind.md`) |
| `termos` | Termos e privacidade | lib `/termos` | Versões publicadas, aceite e o Redator de termos (IA). Ver `legal.md` |
| `apps_externos` | Apps externos | app (DND-82) | Sem campos; editor próprio com os apps autorizados a usar o login com o Dungeons & Dicas (coleção `external_apps`, credencial em hash + cifrada, revelar exige `edit`). Ver `external-apps.md` |

**Fora do escopo da DND-79 (pendência documentada):** Tema (o dndicas é escuro fixo, Glass), Exa (sem uso), Landing,
Planos, Guias, Pagamentos, GitHub e Gotenberg (o app não tem esses recursos).

## Migrações de dados (`src/lib/db/migrations/registry.ts`)

Nenhum segredo é decifrado: as caixas são copiadas como estão.

| Migração | Execução | O que faz |
| --- | --- | --- |
| `google-auth-to-auth` | uma vez (marca) | Copia `clientId` e a caixa do `clientSecret` de `google_auth` para `auth` (só campos ausentes) e grava `emailPasswordEnabled`/`googleEnabled` = `true` e a sessão de antes (7300/30 dias). `google_auth` fica no banco |
| `seed-integrations-from-env` | todo boot | `$setOnInsert` dos valores do `.env` legado (ids novos inclusos), com `LEGACY_DOC_DEFAULTS` |
| `ai-api-key-to-key-ring` | idempotente (todo boot) | `secretValues.apiKey` → "Chave principal" do chaveiro (`apiKeys`, `activeApiKeyId`); o legado fica. Sem chave no banco, o Gemini importa o `GOOGLE_API_KEY` do `.env` legado (cifrado); sem `INTEGRATIONS_ENCRYPTION_KEY` não grava e avisa no log, e a chave do `.env` segue valendo em memória (`src/lib/integrations/legacy-ai-keys.ts`: a leitura das configurações acrescenta uma chave sintética que o cofre do app resolve pelo ambiente; nada é gravado; o editor do Gemini mostra o aviso "chave do `.env`, somente leitura" pela rota `GET /api/integrations/ai_gemini/legacy-env-key` (se está em uso, o nome da variável e se o cofre permite cadastrar uma chave nova; sem cofre, o aviso diz o pré-requisito em vez de orientar o cadastro), e a lista do chaveiro mostra essa chave como principal em uso só quando a leitura do chaveiro não traz chave gravada (nunca duas principais), sem controles na tela e com as ações recusadas em 409 no servidor, com a mensagem conforme o cofre); segredo limpo (`null`) e chaveiro já configurado são respeitados |
| `perfix-integration-permissions` | uma vez (marca, auditada) | `integrations.google_auth.*` → `integrations.auth.*`, só acrescentando. Nada de IA é concedido (os provedores antigos mantêm as chaves próprias) |
| `repair-integration-indexes` | todo boot | Índices pelos modelos da biblioteca, mais `api_tokens`, `auth_password_resets`, `auth_invites` e `legal_versions` |

## Rotinas (Crons)

| Rotina | Intervalo | O que faz |
| --- | --- | --- |
| `integrations-health-check` | 5 min | Da biblioteca: testa as integrações configuradas e grava o status |
| `opex-files-cleanup` | 60 min | Arquivos pendentes e sessões de visitantes expiradas do Agente Opex |
| `engramind-campaign-memories-sync` | 15 min | Canais e fila das memórias das campanhas Maddox (some com o Engramind desativado) |
| `maddox-opencode-sessions-cleanup` | 60 min | Exclusões pendentes das sessões do OpenCode do Maddox |
| `maddox-combat-prep-recovery` | 1 min | Retoma as preparações de combate presas |
| `campaign-materials-recovery` | 1 min | Retoma a leitura dos materiais das campanhas e apaga envios abandonados há 24 h |
| `campaign-structure-recovery` | 1 min | Retoma as estruturações de campanha paradas e termina as aprovações interrompidas |
| `campaign-history-recovery` | 1 min | Retoma as reconstruções de histórico de campanha paradas |
| `campaign-conclusion-recovery` | 1 min | Retoma as sugestões do final da história que pararam |
| `campaign-chapters-recovery` | 1 min | Retoma as preparações de capítulo paradas |
| `campaign-sessions-recovery` | 1 min | Retoma as preparações de sessão paradas |
| `campaign-cast-recovery` | 1 min | Retoma o preparo do elenco das sessões que parou |
| `campaign-distribution-recovery` | 1 min | Retoma a distribuição do elenco nas cenas que parou |
| `campaign-scene-prep-recovery` | 1 min | Retoma as preparações de lugar paradas e apaga os envios delas abandonados há mais de um dia |
| `campaign-ready-recovery` | 1 min | Retoma o "Preparar tudo para jogar" das sessões que parou |
| `campaign-oneshot-recovery` | 1 min | Retoma o "Preparar one-shot" das campanhas que parou |
| `campaign-copies-recovery` | 1 min | Retoma as cópias de preparação paradas e apaga o que sobrou das que não concluíram |

O agendador é o da biblioteca (`src/lib/integrations/scheduler.ts`, iniciado em `src/instrumentation.ts`). Os jobs do
Agente Opex rodam a cada tick como gancho do agendador **e também com ele desligado**. `/api/routines/scheduler-tick`
executa o mesmo motor (Bearer do `cronSecret` ou do `CRON_SECRET` legado).

## Persistência

| Coleção | Conteúdo |
| --- | --- |
| `integration_configs` | Um documento por integração (`publicValues`, `secretValues`, chaveiro `apiKeys`/`activeApiKeyId`) |
| `integration_statuses` | Último teste |
| `integration_logs` | Logs de debug — TTL de **48 h** |
| `integration_cron_jobs` | Estado das rotinas |
| `api_tokens`, `auth_password_resets`, `auth_invites`, `legal_versions`, `legal_ai_sessions` | Módulos da biblioteca (DND-79) |
| `external_apps`, `external_app_handoff_uses` | Apps externos e tokens de handoff já trocados (TTL), DND-82 |

## Tempo real

- `private-integration-{id}`: status e logs ao vivo; autoriza quem tem a chave `logs` da integração
  (`integrations.ai.logs` na área de IA, inclusive `ai_custom_*`), em `src/lib/pusher/channel-auth.ts`.
- `private-app`: eventos administrativos (configuração dos agentes, chaves, consumo, provedores customizados).

## Agente Opex

As ferramentas `list_integrations`, `get_integration`, `update_integration`, `test_integration`, `list_routines` e
`run_routine` (`src/features/opex-agent/server/tools/integrations.ts`) usam o serviço e o schema da biblioteca. Sem
ambiente/debug; o chaveiro dos provedores de IA e os segredos gerenciados ficam fora de `update_integration`.

## Testes

`tests/backend/integrations/*`: catálogo (ids, redirecionamentos, chaves dos campos, todo id com teste), autorização,
precedência, cofre, `.env` legado, canais e as migrações da DND-79 (`library-migrations.test.ts`).
