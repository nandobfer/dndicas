# Módulo: Agente Opex

Assistente por chat do DnDicas, copiado do Agente Opex do Opex (com as ferramentas de documentação
do Ciliar). Na interface o nome é **"Agente Opex"**; no código, o namespace é `opex-agent`.

## Quem usa

Os cards de configuração do agente em `/integracoes/ia` e de Jobs em `/integracoes/crons`
reutilizam `GlassCard`; os controles herdam a primária global azul. Ver
[Integrações — Interface](./integrations.md#interface-dnd-6) para as causas e regras visuais da DND-6.

Está disponível para **todos**, inclusive visitantes sem login: botão flutuante redondo "Agente Opex"
no canto inferior direito, no grupo reordenável com Dados e Busca (`OpexFab`, atalho **Ctrl+Shift+O**,
ponto pulsante com sessão respondendo ou aguardando confirmação; some para o visitante quando o agente não
está liberado para visitantes, regra em `useOpexFabEnabled`). Abre o chat num popover ancorado acima do botão,
com opção de maximizar (abaixo de 768px, em tela cheia), com abas de sessões, envio de arquivos, confirmações
e resposta ao vivo.

| Papel | O que o agente pode fazer |
| --- | --- |
| Visitante | Catálogo (busca e leitura), documentação pública, contexto |
| Usuário logado | + as **próprias** fichas e NPCs (ler, criar, editar ficha), arquivos do chat, jobs agendados |
| Administrador | Tudo: + documentação técnica e guias `use-*.md`, integrações e rotinas, agentes de IA, memórias, ativar/inativar entidades do catálogo |

O papel vem sempre do servidor: a cada turno, a cada ferramenta e na confirmação o usuário é
revalidado no banco (`loadActor`). Cada ferramenta declara `minRole` (ou herda do grupo em
`OPEX_GROUP_MIN_ROLE`) e só entra no turno de quem tem o papel.

## Identidade e sessões

- Usuário logado: sessões com `userId`; canal `private-opex-u-{userId}`.
- Visitante: id aleatório num cookie httpOnly assinado (HMAC com `AUTH_SECRET`,
  `dndicas_opex_anon`), criado em `GET /api/opex/status`; canal `private-opex-a-{id}`.
  Sessões com `anonymousId` e `expiresAt` (TTL configurável, padrão **7 dias** desde a última
  mensagem); a rotina `opex-files-cleanup` apaga as vencidas. Visitantes não enviam arquivos nem
  agendam jobs.
- Limite de mensagens dos visitantes por hora, por visitante, por IP e um teto somando todos os visitantes (configuráveis; 429 em pt-BR). O IP é o `x-real-ip` do proxy ou o último item do `x-forwarded-for` (o primeiro é forjável); sem IP, os pedidos dividem um balde único.
  Contadores em memória do processo (`server/rate-limit.ts`): o DnDicas roda numa única instância.
- O hub dos turnos ao vivo fica em `globalThis` pelo mesmo motivo (`server/hub.ts`).
- Usuário final das gerações (DND-80, provedor customizado com o identificador ligado): o turno e o subagente de
  título (`refreshSessionTitle(..., endUser)`) enviam o id do usuário logado ou, para o visitante, `anon:<id do cookie>`
  (`turnEndUser` em `server/runner.ts`, sobre `aiEndUser`). Ver [IA](./ai.md#provedor-customizado-corpo-da-requisição-e-usuário-final-dnd-80).

- Campanha aberta (DND-102): no lobby, na mesa e nas demais telas de `/campanhas/[id]`, o chat envia `campaignId` com cada
  mensagem. `withCampaignContext` confere permissão e vínculo no servidor e põe `campaign` no escopo **daquele turno**; sem
  acesso, a conversa segue comum. As conversas são as mesmas dentro e fora da campanha. Ver
  [Diário da campanha](./campaign-journal.md#consulta-pelo-agente-opex).
- Foco da tela (DND-144): a mensagem leva também o que está aberto ou selecionado (`focus.ts`), só com tipo e id, e o servidor confere cada um.
  `compose.ts` deixa outra parte da tela abrir o chat já com um pedido. Ver [improviso](./campaign-improvisation.md#foco-da-tela).
- Pedido de tempo (DND-176): a mensagem pode levar `time`. O foco e o pedido ficam em `request`, na mensagem, para a nova tentativa ser igual, e saem
  da resposta quando a mensagem é redigida. O consumo tem origem própria, `opex-agent-campaign-time`.

### Isolamento entre campanhas (DND-144)

- Cada mensagem e cada ação pendente guarda a campanha em que nasceu. Com outra campanha aberta, ou fora de qualquer uma, essas mensagens e o
  resumo da conversa vão ao modelo como um aviso neutro (`omitOtherCampaigns` em `history.ts`). **Na tela a conversa continua inteira.**
- Uma ação de campanha só é confirmada com a mesma campanha aberta: em outra tela responde 409 e continua pendente. Cancelar funciona em
  qualquer lugar.
- `decideAction` refaz o escopo antes de executar: identidade real, permissões, vínculo e propriedade. Mudou, a ação é recusada.
- `describeAction` devolve a frase **e a entrada com as escolhas já decididas**: é essa entrada que fica guardada e executa. A confirmação vale
  pelo que a pessoa leu, mesmo que os dados mudem até o clique.
- Título e resumo guardam as campanhas de onde saíram (`summaryCampaigns`), inclusive o título de reserva, feito da pergunta quando a geração falha.
  Os antigos, sem esse campo, ficam fora do prompt até serem refeitos (menos na conversa de visitante). O texto do título manual nunca vai ao modelo.
- Anexo guarda a campanha aberta ao anexar; se o servidor não consegue conferi-la, a reserva é recusada (`OPEX_FILE_CAMPAIGN_DENIED`). Em outra, ele não é listado, lido nem enviado (`OPEX_FILE_OTHER_CAMPAIGN`). Anexo antigo segue a
  origem da mensagem dele; sem origem conhecida, só passa numa conversa que nunca esteve em campanha.
- Pedido de `requestOpexCompose` e texto devolvido por um envio recusado levam a campanha de origem. O campo guarda um texto por campanha
  e um para fora delas (`compose.ts`), inclusive o digitado: em outro lugar, o texto espera e o campo segue livre, com um aviso. "Tentar de novo" também só aparece na campanha da pergunta.
- A auditoria da confirmação de uma ação de campanha não leva o resumo, que poderia trazer títulos privados.

## Ferramentas (`server/tools/*`)

| Grupo | Ferramentas |
| --- | --- |
| Contexto | `get_app_overview` (data/hora, versão, papel, contagem do catálogo) |
| Documentação | `list_app_docs`, `read_app_doc`, `search_app_docs` — lidas do disco (`aicontext/`) a cada chamada; público por arquivo em `APP_DOC_AUDIENCE` (fora do mapa = admin). O Dockerfile copia `aicontext/` para a imagem |
| Catálogo | `search_catalog`, `get_entity`, `list_catalog_entity_types` (mesmo serviço do servidor MCP) |
| Fichas e NPCs | `list_my_sheets`, `get_my_sheet`, `create_sheet`, `update_sheet`, `list_my_npcs`, `get_my_npc` |
| Catálogo (administração) | `set_catalog_entity_status` |
| Arquivos do chat | `list_chat_files`, `read_chat_file` |
| Jobs | `list_jobs`, `schedule_job`, `update_job`, `cancel_job` |
| Memórias | `search_memories`, `get_memory`, `create_memory` (da lib `@engramind/client/ai`), `list_memory_categories`, `create_memory_category`: token do agente `dndicas/opex`; alcança `dndicas/opex/*` e os outros canais fixos em `manage` (citando o canal). Permissões `memories.view`/`memories.edit` |
| Integrações e rotinas | `list/get/update/test_integration`, `list_routines`, `run_routine` (segredos nunca são lidos) |
| Agentes de IA | `get/update_ai_feature_settings` (Gerador de imagens, Entender com IA, Importador 5etools) |
| Diário da campanha | `search_campaign_journal`, `get_campaign_journal_entry`, `list_campaign_journal`, `get_campaign_state`, `search_campaign_transcripts` — só com uma campanha aberta na tela e `campaigns.journal.agent` |
| Improviso da campanha | `get_campaign_play_context`, `get_campaign_script_scene`, `assess_campaign_encounter`, `prepare_campaign_improvisation`, `update_campaign_improvisation`, `incorporate_campaign_improvisation` (sempre confirmada, não dá para desligar) — sob demanda e só para o **mestre** da campanha aberta. Ver [improviso](./campaign-improvisation.md) |

### Ferramentas sob demanda

Padrão da OPE-267 do Opex e da ZC-91 do Zaturno CRM, sobre `ai/dynamic-tools` da `@nandobfer/integracoes`:

- Vão direto ao modelo os grupos do núcleo (`OPEX_CORE_GROUPS`: contexto, documentação, catálogo, arquivos e, com uma campanha
  aberta, o diário) mais `ferramentas_buscar` e `ferramenta_executar`. As demais permitidas ficam no catálogo por domínio no
  prompt: a busca devolve o esquema e a proxy executa pelo nome (`server/dynamic-tools.ts`).
- O conjunto já chega filtrado por papel, permissões, ferramentas desligadas e campanha. Nome desconhecido ou proibido recebe
  sempre `TOOL_UNAVAILABLE`; entrada inválida volta com os campos e o esquema.
- A proxy usa o mesmo caminho da chamada direta (`tool-runtime.ts`): autorização, confirmação, auditoria e `redact` são os da
  ferramenta real, que também é a que aparece no card.
- Sem nada fora do núcleo (visitantes), vai tudo direto, sem as meta-ferramentas.
- Integrações › Agentes › Agente Opex: `toolLoading` = "Sob demanda" (padrão) ou "Todas". Ferramenta nova fora do núcleo não
  exige nada além do registro; descrição e rótulo claros são o que a busca usa.

As entidades citadas usam a menção `<span data-type="mention" ...>` e aparecem como badges
(`MentionContent`). Destrutivas e marcadas com `confirmByDefault` pedem Confirmar/Cancelar no chat.

## Configuração (aba "Agente Opex" de `/integracoes/ia`)

Geral (ativo, agente principal e subagente de título — a **lista completa** de provedores de texto, igual à dos
demais agentes (`textProviderOptions`, DND-81): fixos e customizados OpenAI compatible. A única restrição é o
**OpenCode**, que aparece desabilitado com o motivo e é recusado pelo schema (`OPEX_PROVIDER_RESTRICTIONS` em
`constants.ts`): a sessão do OpenCode não executa as ferramentas do app. Arquivos do chat só vão como conteúdo
binário no Gemini, na Anthropic e na OpenAI; nos demais provedores vão como texto ou referência),
instruções, arquivos e **Visitantes sem login**: atender, mensagens/hora por visitante e por IP,
validade das sessões), Ferramentas (seleção e confirmação por ferramenta, com quem pode usar) e
Memórias (`opex-global`, `opex-admin`, `opex-user`). Salva em `ai_feature_settings`
(`opex-agent`).

## APIs (`/api/opex/**`)

| Rota | Descrição |
| --- | --- |
| `GET /api/opex/status` | Público: disponibilidade, papel, dono das sessões, limites de arquivo; cria o cookie do visitante |
| `GET/POST /api/opex/sessions` | Sessões de quem está vendo / cria (com a 1ª mensagem) |
| `GET/PATCH/DELETE /api/opex/sessions/[id]` | Detalhe, renomear/arquivar, excluir (só o dono) |
| `POST /api/opex/sessions/[id]/messages` | Envia mensagem (409 ocupada/indisponível, 429 visitante) |
| `GET /api/opex/sessions/[id]/stream` | NDJSON ao vivo |
| `POST /api/opex/sessions/[id]/interrupt` | Para a resposta |
| `POST /api/opex/sessions/[id]/files`, `/api/opex/files/[id]/**` | Arquivos (login obrigatório) |
| `POST /api/opex/actions/[id]` | Confirma/cancela ação pendente |
| `/api/opex/jobs/**` | Jobs (login; admin vê os de todos em Integrações › Crons › Jobs) |

## Persistência

`opex_sessions`, `opex_messages`, `opex_pending_actions`, `opex_files` (binário no Storage S3),
`opex_jobs` (TTL de `purgeAt` depois de terminar). Arquivos do chat: o tipo declarado é normalizado (HTML/SVG/XML/JS viram `application/octet-stream`), conferido na confirmação e servido só pela rota autenticada, com `nosniff`. Ações pendentes com segredo exigem `INTEGRATIONS_ENCRYPTION_KEY` (sem ela, a confirmação é recusada). Índices pela migração `ensure-opex-indexes`.

## Testes

`tests/backend/opex-agent/*` (cookie anônimo, limite de visitantes, documentação por papel,
ferramentas por papel) e `tests/backend/integrations/channel-auth.test.ts`.
