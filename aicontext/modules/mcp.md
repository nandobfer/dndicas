# Módulo: MCP

## Objetivo

Servidor Model Context Protocol HTTP/SSE em `/api/mcp`, runtime Node.js, para consulta
pública de entidades ativas do catálogo. Não expõe fichas, NPCs pessoais ou dados privados.

## Ferramentas disponíveis

- `list_catalog_entity_types`: tipos suportados.
- `search_catalog_entities`: busca unificada server-side de entidades públicas.
- `get_catalog_entity`: detalhe público de entidade ativa.

As ferramentas de catálogo não exigem token e não permitem mutações.
O antigo conjunto operacional de feedback foi removido na v4: a central agora é externa
(ver `opex-feedback.md`). Não há registro de ferramentas de feedback no servidor MCP.

## Token permanente no perfil

Usuários autenticados podem gerar um token em `/profile`. A infraestrutura de token permanece
disponível, independentemente da remoção das ferramentas operacionais antigas.

- Formato `dndicas_mcp_<segredo>`; valor completo apenas no POST de geração e uma única exibição.
- MongoDB guarda só SHA-256 e metadados mascarados (`mcpTokenPrefix`, `mcpTokenSuffix`,
  `mcpTokenCreatedAt`, `mcpTokenLastUsedAt`). GET do perfil nunca retorna hash ou segredo.
- DELETE revoga removendo hash/metadados. Geração/rotação e revogação registram auditoria.
- Resolução de Bearer usa usuário local ativo e ID canônico `User._id.toString()`; não cria
  cookie Auth.js nem aceita token por query string.

## MCP das campanhas Maddox (`/api/mcp/maddox`, DND-28)

Terceiro servidor MCP (`dndicas-campanhas`), Streamable HTTP sem sessão, para jogar uma campanha Maddox
**singleplayer** inteira pelo terminal com qualquer harness (OpenCode, Claude Code…). A IA do harness é **só o
mestre**; o Maddox do servidor segue como entrevistador, Personagens Opex, NPCs Opex, JEV, vereditos síncronos e
imagens. Guia de uso: [`maddox-terminal.md`](./maddox-terminal.md). Arquitetura do motor: `maddox.md` (seção DND-28).

- **Autenticação** antes do transporte (`authenticateCampaignMcp`): só `Authorization: Bearer dndicas_mcp_*`. Sem
  token ou inválido/revogado = 401 (JSON-RPC, pt-BR, aponta para `/profile`); sem `maddox.play` = 403. `maddox.opex`
  continua exigida para `add_opex_character`. Não há chave Perfix nova.
- **Singleplayer (D0)**: toda ferramenta com `campaignId` passa por `assertSingleplayerOwner`: não membro = 404,
  membro que não é dono = 403 `MCP_OWNER_ONLY`, campanha com outro humano `joined` = 409 `HARNESS_SINGLEPLAYER`
  (Opex não contam). `list_campaigns`/`get_started` mostram só as elegíveis.
- **Wrapper** (`registerCampaignTool`, `maddox-campaign/context.ts`): roda a ferramenta em `runInMcpCall` (uma geração
  disparada dentro dela nunca espera o harness) e em `withAuditOrigin` (o `recordAudit` acrescenta `via: "mcp"` e o
  token mascarado `dndicas_mcp_…abcd` em `depois`); marca a presença pelo terminal e renova `masterSeat.lastSeenAt`.
  Erros viram `{ isError: true, structuredContent: { error: { code, message, status? } } }` em pt-BR.
- **Grupos de ferramentas** (`src/features/mcp/server/maddox-campaign/`): campanha e assento (`campaign-tools.ts`),
  personagem (`character-tools.ts`), entrevistas pelo Maddox do servidor com o resultado inteiro, sem NDJSON
  (`interview-tools.ts` + `server/interview-sync.ts`), Personagens Opex (`opex-tools.ts`), mesa do jogador com
  `waitSeconds` (`game-tools.ts`, visão enxuta em `game-view.ts`), combate tático (`combat-tools.ts`), descanso
  (`rest-tools.ts`), Diário na visão de jogador (`journal-tools.ts`: `list_known_npcs`/`get_known_npc` para não colidir
  com as do mestre), memórias globais do Maddox (`memory-tools.ts`, canal `dndicas/maddox`, sem exclusão, qualquer
  usuário autenticado) e tarefas do mestre (`task-tools.ts`). Prompts `maddox_player_guide`/`maddox_master` e resources
  `maddox://campaign/{id}/state|rules` usam o mesmo conteúdo.
- **Tarefas do mestre**: `get_master_task` (lease de 2 min no `taskId`, `waitSeconds` ≤ 60 s), `submit_narration`,
  `answer_question`, `submit_task_result` e **todas** as ferramentas do narrador e do catálogo com `campaignId` +
  `taskId` obrigatórios (sem compatibilidade). Ferramenta fora das flags da tarefa = 409 `TOOL_NOT_AVAILABLE`.
- **Códigos**: `MCP_TOKEN_REQUIRED`, `MCP_FORBIDDEN`, `MCP_OWNER_ONLY`, `HARNESS_SINGLEPLAYER`,
  `MASTER_ENGINE_SERVER`, `MASTER_TASK_TAKEN`, `NO_MASTER_TASK`, `TASK_EXPIRED`, `WRONG_TASK_KIND`, `INVALID_RESULT`,
  `TOOL_NOT_AVAILABLE`, `MEMORIES_UNAVAILABLE`, além dos códigos dos serviços da web.
- **Não existe**: convite, entrar, sair, remover humano, `set_character_draft`, "Visualizar como" (ignorado),
  voltar turno e reiniciar campanha (só na web).

## Estrutura e testes

`src/features/mcp/server/server.ts`, `catalog-tools.ts`, `catalog-entity-service.ts`,
`catalog-schemas.ts`, `mcp-token-service.ts`, `mcp-auth-service.ts`;
`src/app/api/auth/profile/mcp-token/route.ts` protege geração/revogação com Auth.js.
Testes focados em `tests/backend/mcp/`: busca, detalhe, inputs e autenticação por token. MCP das campanhas:
`maddox-mcp-campaign.test.ts` (401/403/404/`MCP_OWNER_ONLY`/`HARNESS_SINGLEPLAYER`, criação, convite recusado, auditoria,
presença), `maddox-mcp-master.test.ts` (lease, ferramentas, envio, reversão, órfã, TTL, `maddoxGenerate`) e
`maddox-mcp-tools.test.ts` (entrevista, memórias globais, Opex, espera); helpers em `maddox-mcp-helpers.ts`.
