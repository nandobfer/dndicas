# Módulo: IA — provedores, agentes e memórias

Em **Battlemaps**, configure planta e análise visual separadamente, com instruções próprias e sem cota interna. A arte usa o Gerador de imagens com referências. [Contrato, origens e autorização](campaign-battlemaps.md).

Na [biblioteca de campanha](campaign-media.md), as imagens não têm cota interna (DND-156): vale só o limite do provedor. Os antigos `campaignLimit` e `campaignUserLimit`, com qualquer valor, são ignorados na leitura e somem no próximo salvamento. A origem `campaign-image` usa a geração para correlacionar consumo e solicitante, inclusive quando o mestre altera o retrato de outra pessoa.

`src/lib/ai/long-response.ts` (`withLongResponse`) amplia a espera do `fetch` do Node, que corta sozinho uma resposta em silêncio por
300 s. Vale só para as chamadas feitas dentro dele. Use-o em toda chamada cujo prazo passe de 5 minutos; o prazo total continua no `signal`.

> **DND-79:** provedores (fixos e customizados), chaveiro com rodízio, modelos, favoritos, consumo, custos (PTAX e
> models.dev) e as telas "Provedores de IA" (`/integracoes/provedores-ia`) e "Agentes" (`/integracoes/ia`) vêm do módulo
> `/ia` da biblioteca `@nandobfer/integracoes` (ver [Integrações](./integrations.md)). `src/lib/ai/*` reexporta a
> biblioteca; `stream.ts` é uma **fachada fina** sobre o `prepareModel` dela que só acrescenta o que ela não tem: a
> conversa em `messages` e a sessão do OpenCode fixada (`sessionMode: "existing"`, Agente Maddox, #846). O consumo é
> gravado com a chave que respondeu (`apiKeyId`) e o custo do passo vem de `prepared.takeStepCost(...)`: os loops
> próprios do Agente Opex, do Maddox e do Entender com IA somam custo e cobrança (OpenCode Go) com
> `createStepCostMeter` (`src/lib/ai/step-cost.ts`) e gravam `costUsd`, `billing` e `apiKeyId`. As imagens listam os
> modelos com o failover do chaveiro (`fetchWithKeyFailover`) e gravam a chave que gerou. A geração de **imagens** continua no app
> (`image.ts`, `listAiImageModels`, rota `/api/ai/providers/[provider]/image-models`). Os agentes do dndicas são abas
> do hub "Agentes" (`AGENT_TABS` em `src/features/integrations/registry/client.tsx`, com os mesmos `?aba=`) mais o
> Redator de termos; o teste do hub é `src/features/ai/server/agents-hub.ts`. A configuração de cada agente continua
> em `ai_feature_settings` pelo `src/features/ai/server/settings.ts`. Rótulos das origens do consumo:
> `src/features/ai/origins.ts`. As seções abaixo descrevem o comportamento de cada provedor, que a biblioteca manteve.

Camada de IA copiada do Opex (Vercel AI SDK). Substitui o antigo `src/core/ai/genai.ts`
(`@google/genai`), que foi **removido junto com o fallback `GENAI_*`**: não há mais fallback.

## Provedores (`/integracoes/ia`)

Os cards de provedores, consumo, modelos, agentes e memórias usam a família
`GlassCard` existente. Layout e cor primária seguem o padrão compartilhado descrito
em [Integrações — Interface](./integrations.md#interface-dnd-6), sem containers de largura próprios.

| Id | Integração | Uso no DnDicas |
| --- | --- | --- |
| `opencode` | `ai_opencode` | Texto (modelos e agentes das contas do servidor OpenCode 2.x) |
| `opencode-go` | `ai_opencode_go` | Texto e ferramentas pela API da assinatura OpenCode Go, **sem sessão no servidor OpenCode** (ver abaixo) |
| `gemini` | `ai_gemini` | Texto, ferramentas e **imagem** (`*-image*`, Imagen) |
| `anthropic` | `ai_anthropic` | Texto e ferramentas |
| `openai` | `ai_openai` | Texto, ferramentas e **imagem** (`gpt-image-*`, `dall-e-*`) |
| `deepseek` | `ai_deepseek` | Texto e ferramentas |
| `jev` | `ai_jev` | Só configurável (decisão estruturada); nenhum agente usa ainda |

Código: `src/lib/ai/*` (`providers`, `catalog`, `stream` com `generateAiText`/`prepareModel`,
`consumption`, `image.ts` — extensão do DnDicas com `generateAiImage` e a listagem dos modelos de
imagem). Rotas: `/api/ai/providers/**` (inclui `/[provider]/image-models`), consumo e uso do JEV. `opencode-client.ts` (`@opencode/client`, sob demanda) cria, retoma e exclui
sessões do OpenCode para os agentes de sessão longa (Agente Maddox).

`stream.ts`, `image.ts` e `catalog.ts` carregam a SDK `ai` e os módulos de cada provedor sob demanda
(`await import()` no momento do uso), nunca no topo: quem só lê a configuração (ex.: `ai/server/settings`)
não paga as SDKs. Os testes mockam esses módulos pelo caminho (`vi.mock('@/lib/ai/gemini')`), que vale
também para o import dinâmico.

## Provedor customizado: corpo da requisição e usuário final (DND-80)

Desde a biblioteca **0.25.x** (`github:nandobfer/integracoes#v0.25.3`), o provedor customizado (OpenAI compatible,
cadastrado em Integrações › Provedores de IA) tem a seção **"Corpo da requisição"**:

- **Parâmetros extras**: objeto JSON (até 8 KB) mesclado no corpo de toda geração.
- **Identificador do usuário final** (`endUserId: { enabled, field }`, campo padrão `safety_identifier`): ligado, toda
  geração leva `[field]: sha256(id)` em hex. **Quem faz o hash é a biblioteca**; o dndicas só informa o id cru.

Uso principal: o **Kado** (`https://api.kado.so/v1`, modelo `kado`), que recusa chamadas sem um `safety_identifier`
estável por usuário final e conta os limites por ele. Desligado (e sem extras), nada muda; os provedores nativos não
mudam. Os erros desse provedor chegam como "<provedor> recusou a geração (HTTP <status>).", sem corpo, identificador,
extras, texto nem cabeçalhos do provedor (`describeAiError` delega à biblioteca).

**Regra do dndicas: o usuário final é o usuário do app** (diferente do Opex, onde é a instância):

- Ponto único do id cru: `aiEndUser` / `aiEndUserOf` em `src/lib/ai/end-user.ts` (módulo puro). Usuário = `User._id`
  sem espaços e em minúsculas (o mesmo usuário gera sempre o mesmo valor, em qualquer campanha, sessão ou reinício);
  visitante anônimo do Agente Opex = `anon:<id do cookie>` (caixa preservada). Vazio, `system` e ids sintéticos
  `opex:` viram `null`. Nunca crie ids artificiais por agente, feature ou sessão: os Termos do Kado proíbem multiplicar
  a cota.
- Toda geração em nome de um usuário passa `endUser` em `streamAi`/`generateAiText`/`prepareModel`
  (`src/lib/ai/stream.ts` repassa `endUser` e `consumption` ao `prepareModel` da biblioteca). No Maddox, use
  `maddoxEndUser(campaign, actorUserId)` (ver [Maddox](./maddox.md#usuário-final-das-gerações-dnd-80)).
- Importador 5etools pela tela "Gerar com IA" (magias, monstros, raças e talentos): o `AiTranslator` recebe o
  administrador da rota (`new AiTranslator({ endUser })`) e o repete em toda tentativa. Curador e compactação da
  migração do Engramind: o administrador que rodou a etapa; o curador aceita provedores customizados
  (`aiTextProviderIdWith` da biblioteca em `curatorRunSchema`).
- **Gerações sem usuário** (reclassificação no boot, tradutor do script de seed, teste de agentes da biblioteca,
  Entender com IA sem login): ficam sem `endUser` e o gancho `endUserId` de
  `configureIaServer` (`appIaServerHooks` em `src/lib/integrations/ia-hooks.ts`, registrado pelo `runtime.ts`) devolve o
  id fixo **`dndicas:system`** (`AI_SYSTEM_END_USER`). O id de reserva por provedor da biblioteca não é usado.
- O `endUser` e os parâmetros extras nunca entram em log, auditoria, consumo, evento de tempo real nem mensagem de erro.

## OpenCode Go (`opencode-go`, DND-39)

Gateway de inferência da assinatura OpenCode Go do dono. É um provedor direto por API key, separado do `opencode` de
sessão: não abre sessão no `opencode serve` do host e não tem agente.

- **Chave:** `apiKey` (`oc_sk_…`, chave pessoal da assinatura) em Integrações › Provedores de IA › OpenCode Go
  (`/integracoes/ia/opencode-go`). Sem chave: "OpenCode Go sem API key: configure em…".
- **API:** `src/lib/ai/opencode-go.ts`, com `@ai-sdk/openai-compatible` em `https://opencode.ai/inference/go/openai/v1`
  (`POST /chat/completions` em SSE e `GET /models`). A versão da lib fica fixa (`3.0.81`) para usar o mesmo
  `@ai-sdk/provider` da SDK `ai`; com outro, o `LanguageModel` não fecha no tipo. Só o endpoint OpenAI-compatível é usado
  (os endpoints Anthropic/Google do Go estão fora de escopo), e o provedor não gera imagem.
- **Exigência do Command Code** (biblioteca v0.29.4): header `CommandCode-Session-Id` em toda geração (sem ele, `400
  session_id_required`); a biblioteca o preenche com a mesma `sessionKey` ou, sem ela, com um id novo por geração.
- **Exigências do Go:** header `x-opencode-session` em toda geração (sem ele o Go recusa) e `User-Agent: dndicas/<versão>`
  (o `fetch` próprio troca o nome genérico da SDK). O id da sessão vem de `sessionKey` (campo opcional de
  `AiStreamRequest`/`prepareModel`) como `dndicas-<sha256 truncado>`: é estável por conversa (roteamento e cache de prompt)
  e não expõe ids internos. As chaves usadas são `opex:<sessão>` (Agente Opex), `maddox:<campanha>:narrator`,
  `maddox-interview:<entrevista>` e `entity-understanding:<usuário>:<tipo>:<entidade>`. Sem `sessionKey`, cada geração
  recebe um id novo (lotes do Importador, títulos e curador).
- **Modelos:** a lista é a do `GET /models`. Os `*-free` aparecem com o chip "grátis": o Go só garante esses modelos dentro do
  OpenCode e pode recusá-los aqui. Os modelos não têm variantes, porque o suporte ao `reasoning_effort` não está confirmado.
  O raciocínio do DeepSeek (`reasoning_content`) já é lido pela lib.
- **Erros:** a classificação usa o `statusCode` estruturado (`describeAiError(error, { provider, model })`, inclusive dentro
  de `RetryError.lastError`), nunca o texto. 401 = chave recusada. 403 = modelo recusado (grátis fora do OpenCode ou
  DeepSeek sem a região **Global** habilitada em Settings › Privacy). 429 = limite da assinatura (allowance de 5 h, semanal
  ou mensal). A chave nunca entra na mensagem.
- **Consumo:** o `metadataExtractor` lê do corpo e dos chunks (no stream, `usage.cost` e `usage.opencode`) o `cost`
  cobrado e `opencode.{billing_source, allowance, list_cost}`, e devolve `providerMetadata["opencode-go"]`. No plano Go o
  `cost` vem 0 e o gasto sai do `allowance`. Por isso o `costUsd` registrado em `ai_consumption_logs` é **cobrado +
  allowance**. `stepCostUsd` (`src/lib/ai/step-cost.ts`, puro) soma esse custo, ou o `opencode.cost` da sessão, por passo
  no `streamAi` e nos loops próprios (Agente Opex, narrador e entrevistas do Maddox, Entender com IA). O allowance e o
  preço de lista só vão para o log de debug. O provedor tem a aba **Consumo** (`OpencodeUsageCard provider="opencode-go"`,
  `GET /api/ai/providers/opencode-go/usage`, permissão `integrations.ai.view`).
- **Debug:** a listagem de modelos usa `debugFetch` (chave mascarada). A geração não passa por ele, porque o corpo traz o
  conteúdo do usuário.
- **Atenção:** o Go monitora o tráfego e espera uso compatível com agente de código. Gerações em lote (tradução do
  Importador 5etools) contam no allowance e podem chamar atenção.

## Agentes (abas de `/integracoes/ia`)

Cada agente é uma configuração em `ai_feature_settings` (provedor, modelo, instruções…). Sem
configuração ativa, o uso responde **409 em pt-BR** com o motivo e a tela mostra o aviso — nunca cai
num provedor fixo.

| Aba | Feature | Onde é usado |
| --- | --- | --- |
| Gerador de imagens | `image-generator` | Botão "Gerar com IA" do `GlassImageUploader` (`POST /api/core/ai/image`, login obrigatório), imagens da importação do 5etools, avatar do Maddox e as imagens nas cenas das Campanhas Maddox (Maddox 10: `generateAndStoreDndImage` aceita imagens de referência — só nos modelos Gemini `*-image*` e OpenAI `gpt-image-*` —, chave do storage, origem do consumo e sinal de cancelamento). Provedor Gemini/OpenAI, modelo de imagem, instruções e proporção padrão |
| Entender com IA | `entity-understanding` | Chat por entidade (`POST /api/entity-understanding/chat`, SSE) com as ferramentas `searchCatalogEntities`/`getCatalogEntity`; o formato HTML com menções é fixo |
| Importador 5etools | `entity-import` | Tradução das entidades importadas (`AiTranslator`, telas de geração e scripts de seed) |
| Agente Opex | `opex-agent` | Ver `opex-agent.md` |
| Agente Maddox | `maddox` | Mestre das Campanhas Maddox (aceita o OpenCode, com sessões próprias). Ver `maddox.md` |
| Transcrição de sessões | `session-transcription` | Transcrição pt-BR das faixas gravadas das campanhas (`src/lib/ai/transcribe.ts`, modo dedicado ou multimodal, reservas, tempo-limite) e sugestão de personagem nas falas do mestre. Origens `campaign-recording-transcription` e `campaign-recording-attribution`. Ver `campaign-recordings.md` |
| Análise de sessões | `session-analysis` | Resumo, análise, feitos, destaques e propostas para o diário depois da transcrição, sempre como rascunho do mestre. As imagens usam o Gerador de imagens. Origem `campaign-session-analysis`. Ver `campaign-session-analysis.md` |
| Leitor de materiais | `material-reader` | Lê páginas digitalizadas e imagens dos materiais do mestre, sugere a categoria e aponta conflitos. Não aceita o OpenCode (o agente dele tem ferramentas próprias). O áudio usa a Transcrição de sessões. Origens `campaign-material-reading`, `campaign-material-transcription` e `campaign-material-review`. Ver `campaign-materials.md` |
| Estruturador de campanhas | `campaign-structurer` | Propõe história, roteiro e fichas a partir dos materiais e da ideia do mestre, sempre para revisão, e identifica nomes em textos do diário. Não aceita o OpenCode; pede um modelo de contexto longo. Também aprofunda capítulos, sugere sessões e escreve o roteiro delas e as fichas do elenco, reconstrói o histórico de campanhas em andamento sugere os textos do final da história e as saídas de um encontro. Origens `campaign-structure`, `campaign-history`, `campaign-chapters`, `campaign-sessions`, `campaign-cast`, `campaign-cast-placement`, `campaign-conclusion`, `campaign-encounters` e `campaign-entity-linking`. Ver `campaign-structure.md`, `campaign-chapters.md`, `campaign-sessions.md`, `campaign-cast.md`, `campaign-cast-distribution.md`, `campaign-history.md`, `campaign-encounters.md` e `campaign-conclusion.md` |

Servidor: `src/features/ai/server/{settings,image-generator,entity-understanding,entity-import,memory-block}.ts`.
A rota genérica `/api/core/ai` (sem consumidor) foi removida.

### Seletores de provedor de texto (DND-81)

Todo seletor de provedor de texto (Importador 5etools, Curador do Engramind, Entender com IA, Agente Opex principal e
título, Agente Maddox narrador/entrevistador/blocos por rigor e Personagem Opex) monta as opções só com
`textProviderOptions(providers, restrictions?)` (`src/features/ai/provider-options.ts`) sobre `useAiProviderStatuses`:
os fixos que geram texto, na ordem do catálogo da biblioteca, e depois os customizados OpenAI compatible; o JEV nunca
entra (não gera texto). Não crie lista fixa de provedores em tela nem `z.enum` nos schemas: valide com
`aiTextProviderIdWith` da biblioteca. A única restrição por agente é o **OpenCode** no Agente Opex e no Entender com
IA (`OPEX_PROVIDER_RESTRICTIONS`): aparece desabilitado com o motivo e o schema o recusa com a mesma mensagem.

Os cartões renderizam o seletor por `TextProviderTabs` (`src/features/ai/components/agents/`): a lista fica sempre
visível; sem provedor selecionável conectado (ex.: só o OpenCode, no Opex), o aviso aparece junto da lista; um
provedor customizado salvo e já excluído aparece como "Provedor removido" (desabilitado e marcado) com o aviso para
trocar só aquela seleção (a indisponibilidade do agente, quando houver, fica no aviso de disponibilidade da aba). O
grupo continua alcançável pelo teclado: com a opção marcada desabilitada, o `OptionTabs` usa a primeira habilitada
como ponto de entrada do Tab — o mesmo tratamento do `AiProviderTabs` da biblioteca, que não aceita o motivo das restrições por agente.
Paridade, aviso e provedor removido: `tests/frontend/ai/provider-selectors-parity.test.tsx`; geração com o provedor
salvo: `tests/backend/ai/provider-generation.test.ts` (Opex e Entender com IA) e os casos DND-81 de
`tests/backend/maddox/narrator-campaign.test.ts` e `opex-table.test.ts`.

## Memórias

Desde a DND-21 as memórias dos agentes ficam no **Engramind** (ver `engramind.md`). Cada lista antiga de
`agent_memories` virou um canal fixo, e cada consumidor recebe o bloco de contexto pronto do Engramind no fim
das instruções (`memoriesSection(block)`, `src/features/ai/memories-prompt.ts`), pelo token do próprio agente:

| Lista (antiga) | Canal | Aplicada em |
| --- | --- | --- |
| `opex-global` | `dndicas/opex/global` | Todo turno do Agente Opex |
| `opex-admin` | `dndicas/opex/admin` | Só turnos de administradores |
| `opex-user` | `dndicas/opex/user` | Turnos de usuários e visitantes |
| `image-generator` | `dndicas/image-generator` | Toda imagem gerada |
| `entity-understanding` | `dndicas/entity-understanding` | Toda resposta do Entender com IA |
| `entity-import` | `dndicas/entity-import` | Toda tradução do Importador 5etools |
| `maddox` | `dndicas/maddox` | Agente Maddox (narrador e entrevistador) |

Mapa lista → agente/canal: `src/features/ai/agents.ts` (`contextChannelsFor`). O bloco vem de
`memoryBlock(identity, role?)` (`src/features/ai/server/memory-block.ts`, import sob demanda), que nunca lança:
com o Engramind fora do ar o turno usa o último bloco em cache ou segue sem memórias. As abas dos agentes em
`/integracoes/ia` só mostram o link "As memórias deste agente ficam em Memórias" (`/memorias`). O "Resumo de
memórias" (feature `memory-summary`) foi removido; o documento antigo em `ai_feature_settings` e a coleção
`agent_memories` ficam intactos (só o backup da migração lê a coleção).

## Testes

`tests/backend/ai/*` (OpenCode Go: `opencode-go.test.ts`, `opencode-go-tester.test.ts`, `measured-usage.test.ts` e o bloco
do Go em `stream-lazy-providers.test.ts`, `entity-understanding-cost.test.ts`, `opencode-go-usage-route.test.ts`),
`tests/backend/opex-agent/runner-cost.test.ts`, o caso de custo em `tests/backend/maddox/interview-ability-scores.test.ts` e
`narrator-combat-campaign.test.ts`, `tests/frontend/ai/measured-usage-card.test.tsx`, `ai-provider-usage-tab.test.tsx`,
`use-opencode-usage.test.tsx`, `tests/backend/core/ai-image-route.test.ts`,
`tests/scripts/seed-data/translation/ai-translator.test.ts`.
