# DND-108 · Telemetria para o Prognóstico e revisão integrada de Campanhas

A coleta, os sinais e as consultas estão em [Telemetria](../../aicontext/modules/telemetry.md). Aqui ficam a revisão, as correções e o que foi ou não provado.

## O que é simulado e o que é real

| Evidência | Origem |
|---|---|
| Regras, contagens, privacidade, recuperação e fiação da coleta | **Simulada.** Vitest em um processo, MongoDB em memória, coletor falso. LiveKit, Pusher, armazenamento, Hocuspocus e provedores de IA substituídos |
| Tabela de produção abaixo | **Real**, só leitura no Prometheus que já existia, antes desta entrega |
| Sinais novos em produção | **Nenhum ainda.** Só existem depois da publicação e do cadastro no Opex |

Não houve teste de carga, navegador real, emulador, chamada de IA nem build. O tempo dos testes não é medida de desempenho.

### Produção, 7 dias antes da entrega

| Medida | Valor |
|---|---|
| Leituras de campanha | cerca de 15 mil; p50 41 ms, p95 415 ms |
| Gravações de campanha | cerca de 90; p50 194 ms, p95 2,3 s |
| Leitura da mesa | cerca de 250; p95 917 ms |
| Memória do processo | mediana 373 MB, pico 744 MB |
| Amostras com o alvo respondendo | cerca de 55% |

- São números do processo e das rotas, sem atribuição a uma sala.
- Noventa gravações são poucas para concluir sobre o p95.
- A causa da cobertura parcial não foi investigada. Ela limita qualquer comparação antes e depois.

## Defeitos corrigidos

| Defeito | O que a pessoa via | Correção | Teste |
|---|---|---|---|
| Trocar o mapa em **Editar cena** não redistribuía o elenco | O elenco não procurava lugar no mapa novo | A troca de mapa pede uma nova distribuição | `cast-distribution/server.test.ts` |
| Perder o acesso num comando de combate, ou ao entrar em **Ver como**, fechava a sala | Todos reconectavam | Sai só quem perdeu o acesso | `realtime-room.test.ts` |
| A sala fechava por erro técnico sem registro | Queda sem explicação | Motivo contado e registro sem dados da campanha | `realtime-room.test.ts` |
| Mesa cheia respondia "campanha não encontrada" | Parecia falta de acesso | Diz que a mesa está cheia | `realtime-room.test.ts` |
| Renovar o convite ou trocar a capa fechava a mesa (D3) | Todos reconectavam | A mesa continua. Participante, nome e cor ainda fecham | `campaigns.test.ts` |
| Corrigir a transcrição da segunda gravação não marcava a análise como desatualizada | Análise antiga com aparência de atual | A análise é achada pela partida | `analysis/pipeline.test.ts` |
| O agente do Diário não lia sessões que atingiram o limite de minutos | "Não encontrei" para falas que existem | Lê toda transcrição utilizável | `journal/agent.test.ts` |
| Repetir a sugestão de personagem perdia o registro da cobrança | Custo menor que o real | Cada cobrança tem a própria chave | `transcription/pipeline.test.ts` |
| Repetir **Transcrever sessão** podia dar conflito, ou enfileirar sem registrar o pedido | Erro ao tentar de novo | Pedido e fila gravados juntos | `transcription/pipeline.test.ts` |
| Ilustração sem valor cobrado aparecia com custo desconhecido | Faltava o custo de tabela | Mostra o custo de tabela | `analysis/images.test.ts` |

As quatro suspeitas do plano foram confirmadas e estão na tabela.

## Matriz da revisão

Cada linha traz os testes que a sustentam. **Novo** marca o que esta entrega acrescentou. Caminhos em `tests/backend/campaigns`, salvo indicação.

| Área | Coberto por | Novo |
|---|---|---|
| Convite, entrada, saída e remoção | `campaigns.test.ts` | Contagem de entrada, saída e recusa; voltar pelo convite não é outra entrada |
| Fichas, NPCs e pets | `preparation.test.ts`, `acting.test.ts` | — |
| Cenas e Escudo | `scenes.test.ts`, `plays/`, `scene-table.test.ts` | Ativação contada uma vez |
| Tokens, paredes e andares | `tokens.test.ts`, `barrier-*.test.ts`, `floors.test.ts` | Motivo da troca de cena. A contagem usa o mesmo ponto dos desenhos, testado lá |
| Seleção, atalhos e histórico (#386) | `table-history.test.ts`, `table-selection.test.ts`, `drawings.test.ts` | Contagem única nos desenhos |
| Mesa híbrida (#387) | `realtime-room.test.ts`, `realtime-gestures.test.ts`, `tests/frontend/campaigns/realtime-session.test.ts` | Arraste de 30 quadros só pela sala, sem HTTP |
| Vida da sala | `realtime-room.test.ts` | O mestre sai e o jogador continua; sem ninguém, fecha depois de 35 s; motivo contado uma vez |
| Luz, visão e exploração | `vision-*.test.ts`, `exploration*.test.ts` | — |
| Dados, testes e combate | `dice-*.test.ts`, `checks.test.ts`, `combat*.test.ts`, `encounters/` | Repetir o pedido não conta de novo |
| Chamada | `call-*.test.ts`, `tests/backend/livekit`, `tests/frontend/campaigns/call-continuity.test.tsx` | Conflito, falta de acesso e LiveKit fora do ar separados |
| Gravação, transcrição e análise | `recordings/`, `analysis/` | Um fim por tentativa, com espera e trabalho separados |
| Diário e agente | `journal/` | Consulta contada na borda |
| LiveKit e armazenamento fora do ar | `campaigns.test.ts`, `call-access.test.ts`, `map-video.test.ts`, `maps.test.ts` | Lobby, convite e remoção continuam |

### Segredos

Cada segredo tem o próprio caso, já existente antes desta entrega, menos o da coleta:

| Segredo | Teste |
|---|---|
| Token oculto, inclusive em grupo e durante o arraste | `token-visibility.test.ts`, `token-groups.test.ts` |
| Porta secreta e preparação privada | `barrier-projection.test.ts`, `barrier-access.test.ts` |
| Rolagem privada, secreta ou às cegas, e a dificuldade | `dice-visibility.test.ts`, `checks.test.ts` |
| Emboscada, reforço e notas do encontro | `encounters/server.test.ts` |
| Entrada **Só mestre**, apelido secreto e nota privada | `journal/journal.test.ts`, `journal/knowledge.test.ts` |
| Rolagem secreta fora da análise e do agente | `analysis/pipeline.test.ts`, `analysis/review.test.ts` |
| Rascunho da análise e link de gravação privada | `analysis/pipeline.test.ts`, `analysis/review.test.ts` |
| Coleta sem id, nome, texto ou coordenada | `tests/backend/telemetry/budget.test.ts` |

## Execução

- **Testes afetados:** 295 arquivos, 4.529 testes passaram e 1 foi pulado (já era antes). Depois de ajustes finais no navegador, os testes de
  `tests/frontend/campaigns`, da telemetria e do agente do Diário rodaram de novo e passaram.
- **Tipos:** `tsc --noEmit` sem erros. A suíte completa fica no CI.
- **Prova por mutação:** 21 trechos desfeitos um por vez, numa cópia. Todos fazem um teste falhar.
  - Fiação da tela: aviso de mesa pronta, sinais da sala, botão de entrar na chamada e queda da chamada.
  - Correções: cada linha da tabela de defeitos, menos **Transcrever sessão**, que tem teste mas não passou por mutação.
  - Contagem única: dados, testes, combate e comandos da mesa.
  - O caso do limite de minutos não tinha teste. A mutação mostrou a falta, e o teste foi escrito.
- **Entregas do épico:** as issues VTT 01 a 24 estão fechadas. A base é `b8965046`.

## Limites

- **Sinais em produção.** A leitura pelo Opex foi conferida pelo formato e pelos nomes que ele usa, não por uma coleta real.
- **Custo estimado.** A série existe, mas fica em zero: o dndicas ainda não grava preço de tabela ao gerar.
- **Preparação (DND-123).** Sem branch no remoto até esta entrega. Ela deve usar este adaptador e este exportador.
- **Horários das etapas.** Gravações e análises anteriores ficam sem tempo de espera e de trabalho.
- **Áudio, WebRTC, GPU e toque reais** não foram exercitados.

## Depois da publicação

1. Cadastrar o grupo no Opex, conforme [Cadastro no Opex](../../aicontext/modules/telemetry.md#cadastro-no-opex).
2. Conferir que `telemetry_series_limited_total` está em zero.
3. Investigar por que o alvo só respondeu em cerca de 55% das amostras, antes de comparar versões.
