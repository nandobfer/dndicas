# Campanhas com mestre humano (DND-84)

`/campanhas` lista os vínculos ativos por atualização, com filtros Ativas e Arquivadas. Criar abre `/campanhas/[id]` diretamente. `/campanhas/convite/[token]` preserva o destino no login. Estas páginas não resolvem links antigos do Maddox. O Maddox usa exclusivamente `/campanhas-maddox` para navegação.

## Limites e acesso

`src/features/campaigns` não depende de configuração de IA. `campaign-shared` contém apenas apresentação, usada também pelos adaptadores do Maddox. A nova modalidade termina no lobby. O Agente Opex não tem ferramenta de operação dessas campanhas; uma ferramenta futura exigirá `campaigns.play` no catálogo, na execução e na confirmação, além dos mesmos serviços de acesso.

Páginas, API e canais exigem a identidade efetiva do Perfix e `campaigns.play` (grupo Campanhas). `grant-campaigns-play` copia uma vez a concessão explícita de `maddox.play` e respeita revogações posteriores. Mesmo `*` não dá acesso a campanhas alheias. `requireCampaignMember` exige participação `joined`; `requireCampaignOwner` exige também `ownerId`, papel `owner` e campanha ativa. O registro de auditoria usa o contexto de simulação do Perfix.

## Dados e concorrência

- `campaigns`: D&D (`system: dnd`), nome, descrição, capa, mestre imutável, status `active` ou `archived`, convite, revisão de escrita e `accessVersion` (começa em 1). Arquivar mantém consulta para participantes e bloqueia edições e convites.
- `campaign_members`: índice único `(campaignId, userId)`. Mestre criado atomicamente com a campanha; não pode sair nem ser removido. O jogador sai para `left` e volta por convite vigente com a mesma participação e cor. `removed` é definitivo, inclusive após renovação. Desconectar só muda presença.
- `primaryColor`: `#rrggbb` minúsculo por vínculo, inclusive do mestre. Entrada escolhe uma das cores menos usadas. Cores podem se repetir. Não use a cor como identificador.
- Transações exigem MongoDB com replica set. Aceites escrevem na campanha sob condição de token e estado antes de criar/reativar o vínculo. Conflitos de escrita provocam nova leitura na repetição da transação. Aceite repetido é idempotente, sem segunda auditoria. Publicação só depois do commit.

## API `/api/campaigns`

| Caminho relativo | Operações |
|---|---|
| raiz | GET minhas campanhas, POST `{name, description?}` |
| `[id]` | GET lobby, PATCH nome e/ou descrição |
| `[id]/presence` | GET presença da versão atual ou `null` se indisponível; exige permissão e vínculo ativo |
| `[id]/archive` | POST arquivar |
| `[id]/cover` | GET imagem privada sem cache, POST multipart `file` PNG/JPEG/WebP até 5 MB, DELETE remover |
| `[id]/invite` | GET token vigente ou nulo, POST gerar/renovar imediatamente (somente mestre) |
| `invites/[token]` | GET resumo mínimo, POST aceitar com nova validação |
| `[id]/members/me/color` | PATCH `{primaryColor}` |
| `[id]/leave` | POST sair |
| `[id]/members/[memberId]` | DELETE remover jogador |

Token aleatório de 32 bytes em base64url, `select: false`, índice único parcial. Não incluir em DTOs gerais, eventos, logs ou auditoria. A capa usa prefixo privado `campaigns/` no storage central; troca e exclusão limpam o objeto anterior após commit. Na criação, erro de envio permite tentar novamente em Editar sem criar outra campanha.

## Tempo real

`private-campaigns-u-{userId}` recebe apenas `{campaignId}` nos eventos `campaigns.campaign.changed`, `campaigns.members.changed`, `campaigns.member.color-changed` e `campaigns.access.revoked`. Este último é individual e descarta o cache do lobby. Saída e remoção incrementam `accessVersion` na mesma transação; os demais reconsultam e trocam a assinatura. Não publicar conteúdo no canal de presença.

Cada conta assina somente `presence-campaigns-c-{campaignId}-{accessVersion}-u-{userId}` com vínculo ativo, identidade efetiva e versão atual. Assim uma assinatura antiga ainda aberta não recebe eventos automáticos de entrada ou saída de outras contas. Abas da mesma pessoa ocupam o mesmo canal. A cada 3 segundos o lobby consulta a API, que agrega canais ocupados da versão vigente e revalida o acesso após consultar o Pusher. Presença não altera a campanha. Revalidar o lobby após reconectar e a cada 30 segundos, inclusive sem Pusher. Indisponibilidade não significa offline.

Os links diretos dos lobbies humano e Maddox preservam o destino canônico no `callbackUrl` do login e revalidam a permissão da modalidade ao voltar.

Testes: `tests/backend/campaigns` (replica set isolado, integrações simuladas) e `tests/frontend/campaigns` (happy-dom).
