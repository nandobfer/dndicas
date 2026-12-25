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

## Revisão adversarial, rodada 1

Os dez achados procediam e foram corrigidos.

| Achado | Correção | Teste |
|---|---|---|
| F1. Falhar ao gravar o horário de início prendia a faixa por até 60 s | A falha é registrada e o trabalho segue. Vale também para a análise | `transcription/pipeline.test.ts`, `analysis/pipeline.test.ts` |
| F2. Duas chamadas simultâneas com a mesma chave somavam o custo duas vezes | Só conta a chamada que criou a linha | `tests/backend/ai/campaign-consumption.test.ts` |
| F3. Um pedido cancelado contava dois desfechos, e desistir da exposição não contava | Um desfecho por pedido, e `scene.expose` à parte | `scene-table.test.ts`, `scenes.test.tsx`, `shield.test.tsx` |
| F4. HTTP por tamanho, por queda da sala e pendentes ficavam juntos | Transporte e desfecho do pendente separados | `drawings.test.ts`, `realtime-session.test.ts` |
| F5. Fila, nova tentativa, reprocessamento, parcial e tokens de IA não eram medidos | Operações próprias, resultado `partial` e série de tokens | `transcription/pipeline.test.ts`, `analysis/pipeline.test.ts` |
| F6. Entrada **Só mestre** contava como publicação, e a sessão publicada não contava | `journal.save`, `journal.publish` e `analysis.publish` | `journal/journal.test.ts`, `analysis/review.test.ts` |
| F7. A abertura que falhava antes da mesa não era medida | A medição começa na página e sobrevive à remontagem dela | `tests/frontend/telemetry/opening.test.tsx` |
| F8. **Transcrever sessão** podia valer sobre uma revisão antiga | Revisão e estado conferidos na mesma transação da fila | `transcription/pipeline.test.ts` |
| F9. A gravação contava como pronta com áudio ainda por recuperar | Conta na passada que não deixa áudio pendente | `recordings/lifecycle.test.ts` |
| F10. O contrato do Opex não era testado, nem os vínculos documentados | Cadastro em [`opex.json`](dnd-108/opex.json), conferido com a amostra publicada | `tests/backend/telemetry/opex-contract.test.ts` |

Execução da rodada 1:

- **Testes afetados:** 261 arquivos. 4.224 testes passaram, 1 foi pulado (já era antes) e 4 falharam: esperavam chamadas sem o cabeçalho novo
  da F4. Eles foram atualizados. Depois dos últimos ajustes, os arquivos alterados e os testes ligados a eles rodaram de novo e passaram.
- **Tipos:** `tsc --noEmit` sem erros.
- **Prova por mutação:** 26 trechos desfeitos um por vez, numa cópia. Na primeira passada, 3 não derrubaram nenhum teste. Dois ganharam teste
  (F6 e F9), e o terceiro era uma contagem sem uso, removida (F4). Depois disso, todos derrubam.

## Revisão adversarial, rodada 2

Os quatro achados procediam e foram corrigidos.

| Achado | Correção | Teste |
|---|---|---|
| F3. Um reinício fazia o mesmo pedido de ativação contar dois desfechos | O cancelamento gravado vale pela recusa que chega depois. Na ordem inversa, uma marca no banco decide | `scene-table.test.ts`, com o servidor recarregado entre os pedidos |
| F4. Comando recusado ou com falha antes do reenvio não tinha desfecho | A consulta e as três rotas de comando contam desde a conferência de acesso. Sem rede, a contagem sai quando a sala volta | `drawings.test.ts`, da queda da sala até a série publicada |
| F10. O teste do cadastro aceitava entregas trocadas | Cada operação publicada é comparada com nome, entrega, issue e épico escritos à mão | `tests/backend/telemetry/opex-contract.test.ts` |
| F11. Reenviar a desistência da exposição contava de novo | Cada pergunta tem um identificador, contado uma vez | `scene-table.test.ts`, `scenes.test.tsx` |

Execução da rodada 2:

- **Testes afetados:** 258 arquivos. 4.230 testes passaram e 1 foi pulado (já era antes). Depois disso, só `drawings.test.ts` mudou, e rodou de
  novo.
- **Tipos:** `tsc --noEmit` sem erros.
- **Prova por mutação:** 22 trechos desfeitos um por vez, numa cópia: 19 no código e 3 trocas no cadastro (entregas, issues e épico). Na primeira
  passada, 2 não derrubaram nenhum teste: as rotas de tokens e de comandos. O caso da saída entre a consulta e o reenvio passou a cobrir as
  três rotas, e então todos derrubam.

## Revisão adversarial, rodada 3

Os quatro achados procediam e foram corrigidos.

| Achado | Correção | Teste |
|---|---|---|
| F12. Quem nunca participou da campanha somava descartes e gravava marcas, sem limite | A sala entrega uma prova assinada a quem admite, e só com ela o desfecho conta. Até 60 por pessoa e por minuto | `drawings.test.ts`: estranho, prova alheia, forjada, vencida e de outra campanha não contam; quem foi removido conta |
| F13. Com a coleta desligada, as marcas continuavam sendo lidas e gravadas | A contagem para antes do banco. A sala não entrega a prova, e o navegador não guarda comandos | `scene-table.test.ts`, `drawings.test.ts`, `realtime-room.test.ts` |
| F14. Se a sala voltava antes de a consulta falhar, o comando ficava sem desfecho | Entrar na fila com a sala no ar agenda a conferência | `drawings.test.ts`, com a consulta retida até a sala voltar |
| F15. A fila de conferência não tinha limite e consultava tudo ao mesmo tempo | 20 comandos, 10 minutos, 3 tentativas, um por vez, 5 s entre passadas. O excesso é só somado (desde a rodada 4, em série própria) | `realtime-session.test.ts`, `realtime-room.test.ts` |

Execução da rodada 3:

- **Testes afetados:** 255 arquivos. 4.177 testes passaram e 1 foi pulado (já era antes). Depois disso, só `drawings.test.ts` mudou, e rodou de
  novo.
- **Tipos:** `tsc --noEmit` sem erros. **Lint:** um erro em `useTableCommands.ts`, em linha anterior a esta entrega.
- **Prova por mutação:** 24 trechos desfeitos um por vez, numa cópia, e todos derrubam algum teste. Antes disso, 4 passaram: 2 ganharam teste e
  2 eram conferências repetidas da coleta desligada, retiradas do código.

## Revisão adversarial, rodada 4

Os três achados procediam e foram corrigidos.

| Achado | Correção | Teste |
|---|---|---|
| F16. O mesmo comando podia contar como confirmado e perdido | A desistência saiu dos desfechos e virou `dndicas_campaign_sync_unsettled_total`, só de diagnóstico | `drawings.test.ts`: o servidor confirma e todas as respostas se perdem; `realtime-room.test.ts` |
| F17. A fila de conferência ignorava Do Not Track e Global Privacy Control | A preferência é uma função só, usada pelo coletor e pela sala. Com ela, não há prova, fila, conferência nem aviso | `realtime-session.test.ts`: as duas preferências, antes e depois de enfileirar, com a consulta e o reenvio do jogo iguais |
| F18. Desligar a coleta não parava o que já estava na fila | A lista sem prova esvazia a fila, a soma e o agendamento. A rota encerra a conferência antes de ler o comando | `drawings.test.ts`, `realtime-session.test.ts` |

Execução da rodada 4:

- **Testes afetados:** 253 arquivos. 4.179 testes passaram e 1 foi pulado (já era antes).
- **Tipos e lint** dos arquivos alterados: sem erros.
- **Prova por mutação:** 14 trechos desfeitos um por vez, numa cópia, e todos derrubam algum teste. Na primeira passada, 6 do F18
  sobreviveram: os testes não faziam a sala cair e voltar depois de desligar. Foram reforçados.

## Revisão adversarial, rodada 5

O achado procedia e foi corrigido.

| Achado | Correção | Teste |
|---|---|---|
| F19. Se a passada marcada vencia com Do Not Track ou Global Privacy Control ligados, desligar a preferência sem a sala cair deixava a fila parada | O agendamento vencido se apaga antes de conferir | `realtime-session.test.ts`: as duas preferências, na mesma conexão, com um comando novo sem resposta. Os dois casos falham sem a correção |

Execução da rodada 5:

- **Testes afetados:** 48 arquivos. 711 testes passaram e 1 foi pulado (já era antes).
- **Tipos e lint** dos arquivos alterados: sem erros.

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

Da entrega original. A rodada 1 está na seção dela.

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

- **Sinais em produção.** O teste do cadastro usa o contrato do Opex transcrito, não uma coleta real. Se o contrato mudar lá, o teste daqui não avisa.
- **Desfecho único.** Com o banco fora do ar, não há como conferir se o pedido já foi contado: ele conta de novo, para não esconder a falha.
- **Comando sem resposta.** Se a rede não volta antes de a pessoa fechar a página, ou se a sessão dela expirou, o servidor não fica sabendo.
- **Prova de admissão.** Vale 24 h e é renovada quando alguém entra ou sai. Numa mesa aberta por mais tempo sem isso, ou aberta antes de ligar a
  coleta, os desfechos dos comandos sem resposta não contam. O limite por minuto fica na memória do processo.
- **Custo estimado.** A série existe, mas fica em zero: o dndicas ainda não grava preço de tabela ao gerar.
- **Preparação (DND-123).** Sem branch no remoto até esta entrega. Ela deve usar este adaptador e este exportador.
- **Horários das etapas.** Gravações e análises anteriores ficam sem tempo de espera e de trabalho.
- **Áudio, WebRTC, GPU e toque reais** não foram exercitados.

## Depois da publicação

1. Cadastrar grupo, resultados, nomes e vínculos no Opex com os valores de [`opex.json`](dnd-108/opex.json), conforme [Cadastro no Opex](../../aicontext/modules/telemetry.md#cadastro-no-opex).
2. Conferir que `telemetry_series_limited_total` está em zero.
3. Investigar por que o alvo só respondeu em cerca de 55% das amostras, antes de comparar versões.
