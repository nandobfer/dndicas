# Telemetria (DND-108)

Mede uso, falha e tempo das operações do app para o Prognóstico do Opex. Usa a telemetria de `@nandobfer/integracoes`. O dndicas só
coleta: quem consulta o Prometheus e mostra os números é o Opex.

**Leia ao criar uma operação medida, um ponto de escrita novo na mesa ou outra área com sinais próprios.** A preparação do mestre tem o
próprio catálogo: [Telemetria da Preparação](preparation-telemetry.md).

## Onde fica

| Arquivo | Papel |
|---|---|
| `src/features/telemetry/catalog.ts` | Catálogo único do SDK. Outra área acrescenta a própria lista aqui |
| `src/features/telemetry/budget.ts` | Limites de séries e de amostras, e a cota de cada área |
| `src/features/telemetry/server/telemetry.ts` | Instância única do processo |
| `src/features/telemetry/server/settings.ts` | Aplica Integrações › Telemetria, no boot e a cada 30 s |
| `src/features/telemetry/components/AppTelemetry.tsx` | Coleta no navegador |
| `src/app/api/telemetry/route.ts` | Recebe os lotes do navegador |
| `src/features/campaigns/telemetry-catalog.ts` | Operações, resultados e motivos de Campanhas |
| `src/features/campaigns/server/telemetry.ts` | Medidor do servidor (`measureCampaign`, `countCampaign`) |
| `src/features/campaigns/table/telemetry.ts` | Esperas da mesa no navegador (`TableSignals`) |

As séries saem no [endpoint privado que já existia](deployment.md#prometheus-em-produção), depois das de HTTP. Não crie outro exportador
nem outra instância: a chave do SDK é uma só por processo.

## Regras

- **Um lado por sinal.** O servidor mede resultado, regra e processamento. O navegador mede só a espera percebida.
- **Conte depois do commit e fora do callback da transação**, que o Mongo pode repetir.
- **Repetição do mesmo pedido não é uso.** Passe `skip` a `measureCampaign`. Se o pedido pode ser recusado e cancelado, passe também `ignore` com `firstOutcome`.
  Quem decide é o banco (`campaign_counted_outcomes`), nunca a memória do processo.
- **A coleta nunca interrompe o jogo.** As funções do medidor não lançam e não mudam o retorno nem o erro.
- **Nenhum dado de alguém vira dimensão**: ids, nomes, URLs, textos, coordenadas, mensagens de erro. Só valores fechados do catálogo.
- **Nome publicado não muda.** Renomear quebra o histórico do Opex.
- **Ponto de escrita novo** (comando da mesa, forma de rolar, de publicar) passa pelo ponto único da tabela abaixo ou ganha a própria medição.

## Limites

- **1.637 séries por processo** (`TELEMETRY_SERIES_LIMIT`, passado ao SDK em `maxSeries`). A série nova acima disso é descartada e aparece em
  `telemetry_series_limited_total`. Até a DND-147 eram 500, o padrão do SDK.
- **5.000 amostras por coleta**, no Prometheus. Acima disso a coleta inteira falha, inclusive as métricas de HTTP. **É o limite que decide:** uma
  série de tempo vale uma amostra por faixa, mais três. O teste falha acima de 4.500.
- Uma operação de navegador custa 32 séries, ou 8 se declarar `outcomes: ["ok"]` no catálogo. Declare só os resultados que a medição pode dar. Cada par operação e resultado do servidor custa uma, e cada operação com tempo, mais uma.
- Cotas: Campanhas, 554 séries, com as do próprio SDK; Preparação, 1.083. A DND-209 acrescentou 8 contadores do Maddox e mediu 4.485 amostras com transporte. A DND-165 passou 16 da Preparação para Campanhas, a DND-167, 12, e a DND-172, 5.
  A DND-168 pediu 29 novas (escolha de personagem preparado, com conflito e falha separados): as amostras tinham folga, então o limite subiu.
  A DND-173 tirou de `campaigns.table.command` e `campaigns.table.render` os resultados que nunca saem, e o espaço foi para as séries do final da
  história, com 16 devolvidas à Preparação. Junto com a DND-172 faltaram 3, e o limite subiu de 1.329 para 1.332.
  A DND-171 pediu 47 (19 em Campanhas, 28 na Preparação), e o limite subiu para 1.379.
  A DND-177 (duração e saídas do encontro) pediu 38 (15 em Campanhas, 23 na Preparação), e o limite subiu para 1.417, com as amostras ainda em folga.
  A DND-170 pediu 50 na Preparação (personagens criados com IA), e o limite subiu para 1.467, com as amostras ainda em folga.
  A DND-169 (encaixe da one-shot no tempo) acrescentou 10 séries na Preparação, e o limite subiu para 1.477.
  A DND-176 (improvisar no tempo) pediu 13 em Campanhas, e o limite subiu para 1.490.
  A DND-175 (caminhos de duração) pediu 66 na Preparação, e o limite subiu para 1.556, com 4.330 das 4.500 amostras no teste.
  A DND-174 (preparar a one-shot) pediu 26 na Preparação, e o limite subiu para 1.582.
  A DND-178 (adaptar o restante) pediu 23 em Campanhas, e o limite subiu para 1.605, com 4.428 das 4.500 amostras no teste.
  A DND-179 (jogar novamente) pediu 8 na Preparação, e o limite subiu para 1.613, com 4.447 das 4.500 amostras no teste.
  A DND-180 (duração real das execuções) pediu 13 na Preparação, e o limite subiu para 1.626, com 4.471 das 4.500 amostras no teste.
  A DND-181 (o que a rodada resolveu e o que falta) pediu 3 na Preparação, e o limite subiu para 1.629, com 4.474 das 4.500 amostras no teste. **A folga é pequena.**
  A DND-190, a DND-191 e a DND-194 (motor da mesa) não publicaram nada: com um lote do navegador, as séries do SDK completam as 1.629. A contagem fica no [Diagnóstico](vtt-engine.md). A DND-195 (luz do mestre) também: `engine.light` é só local, e o Prognóstico ainda não tem agregados dela; `campaigns.table.render`, `table.edit` e `table.move` seguem valendo. A DND-192 (mapas grandes) seguiu o mesmo caminho: `engine.map` é só local. A DND-199 (visão do jogador) também: `engine.sight` fica no Diagnóstico. A DND-201 (névoa) também: `engine.fog` fica no Diagnóstico, e a ação do mestre segue em `table.explore`, em que a recusa agora conta uma vez por operação, mesmo reenviada; se o banco não confirma que é a primeira, a amostra é perdida. A DND-200 (memória da mesa) também: `engine.memory` fica no Diagnóstico. A DND-203 (composição) também: `engine.compose` fica no Diagnóstico, e `campaigns.table.render` continua sendo o quadro mais lento de cada minuto, sem os quadros só de vídeo, agora com o planejamento incluído. A DND-205 (dados 3D) também: `engine.dice` fica no Diagnóstico, e `dice.roll` continua sendo a gravação oficial no servidor. `campaigns.table.open` e `campaigns.table.scene` continuam valendo com o mapa utilizável, agora possível já com a miniatura; o refinamento não gera outra abertura.
  A DND-207 (custo por etapa da mesa) também não publicou série nem operação: o SDK leva operações, e não distribuições. Os agregados vão ao Opex por outro caminho: `engine/diagnostic-*.ts` na página, `POST /api/campaigns/[id]/table/diagnostics` e `telemetry/server/epic-diagnostics.ts` no servidor ([contrato](../../docs/campaigns/dnd-207/contrato-agregados.md)). Seguem a opção de telemetria do ambiente, a amostragem, DNT e GPC. A DND-208 abriu o envio em produção, que continua sem publicar série: ver [Diagnóstico detalhado em produção](#diagnóstico-detalhado-em-produção).
  A DND-193 (Dndicas Desktop), a DND-196 (`desktop.update`), a DND-197 (`desktop.audio`), a DND-198 (`desktop.windows`) e a DND-202 (`desktop.cache`) também não publicaram nada, pelo mesmo motivo. Os indicadores ficam no computador ([desktop.md](desktop.md)).

`tests/backend/telemetry/budget.test.ts` trava os limites. Se faltar espaço, reduza operações de navegador antes de pedir aumento no SDK.

## Diagnóstico detalhado em produção

DND-208. Os agregados da mesa vão ao Opex pelo [contrato da OPE-294](../../docs/campaigns/dnd-208/contrato-producao.md); o [roteiro](../../docs/campaigns/validacao-dnd-208.md) diz como comparar os motores em uma partida real.

- **Liga com** `productionDetailEnabled` (desligada por padrão), **Coletar em produção**, amostragem acima de zero, as três variáveis `OPEX_PRODUCTION_TELEMETRY_*` e a versão informada pelo deploy. `diagnostic-target.ts` escolhe o destino: teste e produção nunca se misturam.
- **Desligar é uma pausa:** a mesa aberta não mede para envio, pergunta uma vez por minuto e volta sozinha, com o mesmo sorteio. Cada volta abre outro período (`observe()` do emissor, chamado a cada mudança da configuração), e lote de período anterior é recusado. Se a taxa do sorteio não é mais aceita, o painel pede para recarregar. DNT, GPC, outra implantação ou a telemetria geral desligada encerram.
- **Sem soma dupla:** a rota guarda os recibos em memória (5.000, por 25 minutos) e nunca esquece um válido. Cada lote leva a geração do processo; a de outro processo é recusada como desfecho desconhecido.
- **Perda e desfecho desconhecido são contas separadas.** Só é perda o que com certeza não entrou.
- **Página de outra implantação** não altera nenhum total da atual.
- **Privacidade:** pessoa e campanha só autorizam. Nem elas nem a geração seguem para o Opex, e nada é gravado no banco ou no navegador.

## Resultados do servidor

| `result` | Quando | No Opex |
|---|---|---|
| `ok` | Concluída | `ok` |
| `partial` | Terminou, mas uma falha técnica deixou parte de fora | `failure` |
| `refused` | Regra do jogo, dado inválido, parede no caminho, mesa cheia, limite | `client` |
| `denied` | Sem acesso (401, 403, 404) | `client` |
| `conflict` | O estado mudou antes (409) | `client` |
| `error` | Falha técnica | `server` |
| `cancelled` | Desistência | `cancelled` |

**Só `error` e `partial` são defeito.** `campaignFailure` classifica os erros. Um resultado fora da lista da operação conta como `refused`.

## Operações do servidor

Séries `dndicas_campaign_operations_total{operation,result}` e `dndicas_campaign_operation_duration_seconds{operation}`, sem amostragem.
O tempo vai do início do comando ao commit, ou à recusa, em segundos. O denominador é a soma de todos os resultados da operação.

| Operação | Nome para o Opex | O que conta | Ponto único | Entregas |
|---|---|---|---|---|
| `format.save` | Salvar formato da campanha | Toda criação do zero, e a edição que traz formato ou o previsto para o jogo. Mudar só nome, descrição ou capa não conta, nem reenviar o que já está salvo | `campaigns.ts` | DND-167 |
| `invite.accept` | Aceitar convite | Entrada nova. Voltar pelo convite estando dentro não conta | `invites.ts` | DND-84 |
| `lobby.ready` | Ficar pronto para a partida | "Estou pronto" confirmado. Repetir não conta, nem voltar atrás | `readiness.ts` | DND-171 |
| `member.leave` | Sair da campanha | Saída voluntária | `members.ts` | DND-84 |
| `member.remove` | Remover participante | Remoção pelo mestre. É revogação esperada, não falta de acesso | `members.ts` | DND-84 |
| `sheet.link` | Vincular ficha | Criar ou vincular ficha de jogador, inclusive a escolha de um personagem preparado. Repetir um pedido já atendido não conta, nem quando a ficha saiu depois e a resposta é 409 | `preparation.ts` | DND-85 |
| `npc.save` | Salvar NPC ou pet | Criar, editar, excluir e delegar o controle | `preparation.ts` | DND-85 |
| `pregen.release` | Liberar personagem preparado | Vaga solta por devolução, troca, liberação do mestre, saída ou remoção. Sem tempo | `preparation.ts`, `members.ts` | DND-168 |
| `table.join` | Entrar na mesa | Sala entregue à pessoa. Reconectar conta de novo | `realtime/room.ts` | DND-87, DND-107, DND-110 |
| `table.move` | Mover tokens | Soltura confirmada ou recusada. Quadros do arraste não contam, e a mesma recusa por parede reenviada conta uma vez | `table-commands.ts` | DND-88, DND-95, DND-191 |
| `table.draw` | Desenhar na mesa | Mudança em desenhos | `table-commands.ts` | DND-89, DND-110 |
| `table.edit` | Editar a mesa | Demais mudanças: token, parede, porta, luz | `table-commands.ts` | DND-88, DND-95, DND-96 |
| `table.history` | Desfazer e refazer | Os dois comandos | `table-commands.ts` | DND-109 |
| `table.explore` | Editar a névoa | Ferramentas de exploração do mestre | `table-commands.ts` | DND-97 |
| `scene.activate` | Ativar cena | Por Cenas ou pelo Escudo, um desfecho por pedido. `cancelled`: resposta perdida que não chegou a valer | `scenes.ts`, `plays/commands.ts` | DND-87, DND-131, DND-159 |
| `scene.expose` | Confirmar mapa Só mestre na mesa | Resposta à pergunta de exposição. `ok`: confirmou e a cena foi ativada; `cancelled`: desistiu, uma vez por pergunta | `scenes.ts` | DND-87, DND-159 |
| `dice.roll` | Rolar dados | Rolagem gravada, de qualquer origem | `dice-rolls.ts` | DND-90, DND-91, DND-104 |
| `dice.check` | Pedir teste | Pedir e cancelar | `checks.ts` | DND-104 |
| `combat.command` | Comandar o combate | Comando, encontro iniciado, reforço e desfecho que encerra a luta | `combat.ts`, `encounters/` | DND-92, DND-137 |
| `encounter.alternative` | Usar uma saída do encontro | Reforço ou desfecho confirmado a partir de uma saída. Repetir o mesmo pedido não conta. A luta mexida também conta em `combat.command` | `encounters/commands.ts`, `encounters/start.ts` | DND-177 |
| `call.admit` | Autorizar entrada na chamada | Cada emissão de acesso, inclusive renovação | `call/access/route.ts` | DND-93, DND-94 |
| `recording.command` | Comandar a gravação | Iniciar, pausar, retomar e encerrar | `recordings/commands.ts` | DND-100 |
| `recording.finish` | Finalizar a gravação | Não resta áudio a recuperar. Com lacuna = `partial`; sem áudio = `error`; áudio excluído antes = `cancelled` | `recordings/recovery.ts` | DND-100 |
| `transcript.queue` | Transcrição automática na fila | Entrou na fila sozinha: fim da gravação ou faixa atrasada | `recordings/transcription/worker.ts` | DND-101 |
| `transcript.start` | Transcrever a pedido | Pedido do mestre | `recordings/transcription/commands.ts` | DND-101 |
| `transcript.retry` | Tentar a transcrição de novo | Pedido do mestre | `recordings/transcription/commands.ts` | DND-101 |
| `transcript.finish` | Terminar a transcrição | Fim da tentativa. Trecho perdido = `partial`; limite de minutos ou áudio vencido = `refused` | `recordings/transcription/worker.ts` | DND-101 |
| `analysis.queue` | Análise automática na fila | Entrou na fila sozinha, depois da transcrição ou da partida | `analysis/worker.ts` | DND-103 |
| `analysis.start` | Analisar a pedido | Pedido do mestre | `analysis/commands.ts` | DND-103 |
| `analysis.retry` | Tentar a análise de novo | Pedido do mestre, da análise ou de uma etapa | `analysis/commands.ts` | DND-103 |
| `analysis.reprocess` | Refazer a análise | Pedido do mestre | `analysis/commands.ts` | DND-103 |
| `analysis.finish` | Terminar a análise | Fim da tentativa. Etapa com falha = `partial`; nada aproveitável = `error`; agente sem configuração = `refused` | `analysis/worker.ts` | DND-103 |
| `analysis.review` | Revisar a análise | Lote de decisões do mestre | `analysis/review.ts` | DND-103 |
| `analysis.publish` | Publicar o resumo da sessão | Resumo, análise e destaques liberados aos jogadores. Despublicar não conta | `analysis/publish.ts` | DND-103 |
| `journal.save` | Gravar no Diário (Só mestre) | Criar ou editar sem mudar o que os jogadores leem | `journal/entries.ts` | DND-102 |
| `journal.publish` | Publicar no Diário | Mudou o que algum jogador lê, por qualquer caminho: tela, revelação no Escudo, análise | `journal/entries.ts`, `journal/realtime.ts` | DND-102 |
| `journal.consult` | Consultar o Diário | Busca na tela e cada ferramenta do agente | `journal/route.ts`, `agent-tools.ts` | DND-102 |
| `story.close` | Decidir o rumo da história | Continuar, concluir ou virar campanha. Encerrar uma partida não conta. Sem `campaigns.play`, em simulação ou quem não é o mestre = `denied`; repetir o pedido não conta | `conclusion/commands.ts` | DND-173 |
| `story.publish` | Publicar o final da história | Um pedido, com quantos textos levar. As recusas de acesso contam como em `story.close`. Cada entrada criada também conta em `journal.publish` | `conclusion/publish.ts` | DND-173 |
| `pacing.use` | Acompanhar o ritmo da partida | Uma vez, ao encerrar uma partida com o ritmo ligado. Só `ok` | `plays/commands.ts` | DND-172 |
| `pacing.adapt` | Adaptar o restante da partida | Mudança aplicada ou desfeita no caminho da partida. Sugestão vencida = `conflict`; regra que impede = `refused`. Repetir o mesmo pedido não conta. Abrir o painel também não | `plays/adapt.ts` | DND-178 |
| `pacing.improvise` | Improvisar no tempo com o Agente Opex | Do envio até guardar as opções. Agente indisponível ou resposta sem opções = `refused`; falha = `error`; interrompido ou cancelado na confirmação = `cancelled`. Cada resultado conta uma vez por pedido, mesmo com novas tentativas, e só se o banco confirmar que é o primeiro; as tentativas aparecem no consumo de IA. Com confirmação, conta na decisão, desde o envio. Reaproveitar o rascunho não conta. Incorporar conta em `improvise.incorporate` | `improvisation/time-tool.ts`, `opex-agent/server/time-outcome.ts` | DND-176 |

`CAMPAIGN_UNTIMED` lista as operações sem tempo: pôr na fila e acompanhar o ritmo não têm espera a medir, e o fim das etapas passa do que cabe no
SDK e está nas etapas longas.

**Automático e manual.** `queue` é o que o app fez sozinho; `start`, `retry` e `reprocess`, o que o mestre pediu. O fim não repete a origem.

**Diário.** A tentativa recusada conta pela visibilidade pedida; a concluída, pelo que mudou para os jogadores. Fechar parte da entrada não é
publicação. Só `createEntry` e `updateEntry` medem recusa e tempo; os outros caminhos contam em `notifyJournal`, depois do commit.

### Séries complementares

| Série | O que mede |
|---|---|
| `dndicas_campaign_format_saves_total{format,change}` | Adoção de cada formato. `created`: campanha nova, do zero ou ao concluir a cópia da biblioteca. `changed`: trocou de formato. `kept`: mudou só o previsto para o jogo |
| `dndicas_campaign_ready_seconds` | Da entrada na campanha até a primeira prontidão, uma vez por participação. Faixas de 1 minuto a 14 dias |
| `dndicas_campaign_readiness_ended_total{reason}` | Quem deixou de estar pronto. `player`: voltou atrás. `character`: a ficha saiu da mesa. `left`: saiu ou foi removido. O fim da partida não conta |
| `dndicas_campaign_left_before_ready_total{character}` | Saiu por conta própria sem nunca ter ficado pronto naquela participação. Ser removido não conta, nem quem rolou dados na mesa: esse jogou. `none`: não teve ficha nem controlava NPC ao sair; é o abandono na etapa do personagem. `had`: teve, e o desfecho é **indeterminado**, porque não há registro de quem compareceu a cada sessão. **Não some `had` às desistências.** A leitura é feita depois da saída, e a resposta não espera por ela; se falhar, a amostra se perde (`countLeaving`, em `server/readiness.ts`) |
| `dndicas_campaign_story_choices_total{choice}` | Escolhas do mestre: `continue`, `conclude` ou `campaign` (one-shot que virou campanha) |
| `dndicas_campaign_story_review_seconds` | Do fim das sugestões do final até a primeira publicação de uma delas, em segundos. Texto escrito à mão não entra. O Opex mostra em milissegundos |
| `dndicas_campaign_pacing_difference_minutes{direction}` | Minutos entre o término combinado e o real, ao encerrar a partida. `early`: acabou antes. `late`: passou. Sem término combinado, não conta |
| `dndicas_campaign_pacing_recoveries_total{outcome}` | Troca de cena, pausa ou ajuste que esperou 5 s ou mais pela conexão. `saved`: valeu. `refused`: recusado, e o mestre decide |
| `dndicas_campaign_pacing_proposals_total{outcome}` | Destino das opções de tempo. `incorporated`: usada. `discarded`: descartada pelo mestre; as que saem junto com a escolhida não contam. `stale`: tentou usar um rascunho vencido, uma vez por revisão, se o banco confirmar |
| `dndicas_campaign_pacing_adaptations_total{decision,change}` | Decisões sobre adaptar o restante, uma vez por tipo de mudança em cada decisão. `applied`: aplicada. `ignored`: o mestre ignorou a sugestão, com os tipos à vista quando ele decidiu, enviados com a dispensa (ela pode esperar a conexão). `undone`: desfeita, só o que voltou. `change`: `condense`, `skip`, `restore`, `expand`, `extra` `clue` (pista levada a outra cena) ou, só em `ignored`, `none` (ignorou sem ajustes à vista, como pela faixa). Dispensa sem essa informação não conta. Repetir o pedido não conta. Fechar o painel sem decidir não é ignorar. Recusa e falha ficam em `pacing.adapt` |
| `dndicas_campaign_encounter_difference_minutes{direction}` | Minutos entre a duração real da luta, sem as pausas, e o meio da faixa estimada no início. `shorter`: acabou antes. `longer`: passou. Sai uma vez por luta, quando o combate termina de verdade: registrar o desfecho com a luta aberta não conta. Também não conta sem estimativa, em outra partida ou com dois encontros na mesma luta (`encounters/measure.ts`) |
| `dndicas_campaign_sync_commands_total{transport,kind}` | Comandos confirmados, `new` ou `repeated`. `ws`: pela sala. `oversize`: HTTP porque não cabe nela. `fallback`: HTTP porque ela não respondeu. `http`: os demais |
| `dndicas_campaign_sync_recoveries_total{outcome}` | Comandos sem resposta da sala. `confirmed`: já tinha valido. `resent`: valeu no reenvio. `discarded`: recusado, na consulta ou no reenvio. `failed`: a consulta ou o reenvio falhou |
| `dndicas_campaign_sync_unsettled_total` | Comandos que o navegador desistiu de conferir. É diagnóstico: o servidor pode ter contado o desfecho e só a resposta ter se perdido. **Não some com os desfechos** |
| `dndicas_campaign_sync_bytes_total{direction}` | Volume das mensagens entre a sala e o Hocuspocus. Não inclui o `Y.Doc` nem a compressão da rede |
| `dndicas_campaign_rooms_opened_total` | Salas abertas |
| `dndicas_campaign_rooms_closed_total{reason}` | Salas encerradas. Só `failure` é defeito |
| `dndicas_campaign_stage_seconds{stage,phase}` | Espera (`wait`) e processamento (`work`) de gravação, transcrição e análise, pelos horários do banco |
| `dndicas_campaign_ai_cost_usd_total{area,kind}` | Custo de IA das sessões, em dólares |
| `dndicas_campaign_ai_tokens_total{area,kind}` | Tokens de entrada (`input`) e de saída (`output`), com ou sem custo conhecido |
| `dndicas_campaign_ai_unknown_cost_total{area}` | Gerações sem custo informado |

**Sincronização.** O navegador declara o motivo do HTTP em `X-Sync-Reason`. Cada comando tem um desfecho, contado
uma vez; só `failed` pode vir antes de outro, porque a tentativa seguinte ainda pode valer. As rotas contam desde a conferência de acesso
(`measureResend`): quem saiu da campanha é `discarded`, mesmo que o reenvio nunca aconteça.

Só conta quem a sala já admitiu. Ela entrega uma prova assinada com o `AUTH_SECRET` (`server/admission-proof.ts`), que vale 24 h para aquela
pessoa e aquela campanha, e é renovada a cada entrada ou saída. O navegador a devolve em `X-Sync-Proof`. Como não depende do vínculo atual,
quem foi removido ainda conta o descarte; quem nunca entrou na mesa não conta nem grava. A prova não dá acesso a nada. Cada pessoa soma no
máximo 60 desfechos por minuto; o resto não conta, e a resposta não muda.

Se nem a consulta teve resposta, o servidor não sabe dela. Com a sala no ar, o navegador consulta de novo com o motivo `recheck`, e o
desfecho sai como `confirmed`, `discarded` ou `failed`. Isso só mede: não reenvia nem muda a tela. A fila (`table/realtime/unsettled.ts`)
guarda até 20 comandos por 10 minutos, confere um por vez e tenta 3 vezes, com 5 s entre as passadas. O que passa disso vira só um número, que
a sala soma em `dndicas_campaign_sync_unsettled_total`.

Motivos de encerramento: `empty` (35 s sem ninguém), `scene` (troca de cena ou andar), `administration` (participante, nome, cor, perfil),
`config` (configuração trocada ou processo parando), `limit` (volume da sala) e `failure`.

**Etapas longas.** Os horários (`queuedAt`, `startedAt`, `finishedAt`) valem para a tentativa atual. Registros anteriores à DND-108 não têm
horário e ficam sem tempo. A gravação só tem `work`: do pedido de encerrar até não restar áudio a recuperar (`finishedAt`). `finalizedAt` é da
primeira passada e pode vir antes.

**Custo de IA.** A fonte é `ai_consumption_logs`. Só conta a chamada que criou a linha: a biblioteca avisa pelo evento de consumo, e
`src/lib/ai/consumption-insert.ts` o liga à chamada. Funciona com chamadas simultâneas.

- `charged` é o custo informado pelo provedor. No OpenCode Go, inclui o que foi descontado da cota da assinatura.
- `estimated` está pronto para quando o registro trouxer preço de tabela. **Hoje o dndicas não grava esse valor ao gerar, e a série fica em zero.**
- Transcrição por áudio e imagens não informam custo: contam em `unknown_cost`. **Desconhecido nunca é zero**, então o custo cobrado é um piso.
- `journal` é o Agente Opex com uma campanha aberta, com origem própria (`opex-agent-campaign`) no painel de consumo desde esta entrega.
  O consumo anterior continua em `opex-agent`.
- `pacing` é o Agente Opex atendendo um pedido de tempo feito no Escudo (`opex-agent-campaign-time`, DND-176). O digitado direto no chat fica em `journal`.

## Operações do navegador

Séries do SDK: `app_operation_duration_seconds{feature="campaigns",operation,side="browser",outcome,error_type}`, em segundos. **Some todos os
`error_type`**: o SDK publica uma série por tipo. A pessoa precisa estar com a sessão aberta.

| Operação | Início → fim | Não conta |
|---|---|---|
| `campaigns.table.open` | Página da mesa aberta → cena aceita a primeira ação. Campanha que não carrega = `error`; sair antes = `cancelled` | Campanha sem cena ativa, arquivada ou aventura |
| `campaigns.table.scene` | Aviso da cena nova → cena aceita a primeira ação | Quem saiu antes = `cancelled` |
| `campaigns.table.reconnect` | Mesa parada → aceita ação de novo | Troca de cena; compartilhar ou ocultar o cursor |
| `campaigns.table.command` | Envio → confirmação | No máximo uma a cada 10 s por aba. O total vem do servidor |
| `campaigns.table.render` | Quadro completo mais lento do minuto | Fundo em vídeo desenhado sozinho; minuto sem desenho |
| `campaigns.call.join` | "Entrar" → conectado | Revalidação de acesso, que reabre a conexão |
| `campaigns.call.reconnect` | Queda → recuperação | Sair de propósito; remoção pelo mestre |
| `campaigns.pregen.claim` | Primeira confirmação → ficha aberta. Uma medição por operação: **Tentar de novo** continua a mesma espera, e a falha técnica só conta se a pessoa desistir. `conflict` = outra pessoa escolheu antes; `validation` = as demais recusas 409; `network` = sem resposta | Fechar a página antes da resposta |
| `campaigns.lobby.update` | Aviso de prontidão recebido → estado novo no lobby. Vários avisos seguidos contam como um | Sair antes; mudança vista só pela consulta periódica |
| `campaigns.sheet.fit` | Ficha aberta na mesa → primeira escala válida. A contagem é o total de aberturas | Celular (`isPhone`: tela pequena em que o dedo é o ponteiro principal); sair antes |
| `campaigns.sheet.zoom` | Primeira escala → primeiro zoom manual | Celular; usos seguintes na mesma abertura |
| `campaigns.encounter.consult` | Botão das saídas no Escudo → lista na tela | Reabrir a lista na mesma visita e na mesma luta |

- A abertura nasce em `CampaignScope`, acima da página: a página remonta quando a campanha chega. **Tentar novamente** é outra abertura.
- O tempo com a página oculta não conta. Passados 60 s à vista, a espera da mesa vira `error` com `timeout`.
- `error_type` `validation`, `conflict` e `unauthorized` são respostas esperadas. Defeito é o resto.
- `campaigns.sheet.zoom` ÷ `campaigns.sheet.fit` é a parcela das aberturas em que a escala automática não bastou. No celular a pinça é o uso normal, por isso ele
  fica de fora. Os sinais não separam jogador de mestre nem tipo de aparelho.
- `campaigns.table.render` mede o pior quadro, não a média: use para comparar versões, não como taxa de quadros.
- A amostragem de Integrações › Telemetria vale só aqui. O SDK publica a fração em `telemetry_sample_ratio`.
- Não se perde a coleta do servidor quando o navegador bloqueia a do navegador.

## Fora do SDK

- [Umami](integrations.md#umami): as quatro ações de Campanhas e o uso das telas da Preparação. Não as repita aqui.
- HTTP (`dndicas_http_*`): camada `request`. `table_rolls` e `table_combat` contam só leitura e recuperação. **Não some com as operações.**
- Preparação do mestre: Campanhas termina ao chamar `factsChanged`. Da fila de divergências em diante, vale a
  [Telemetria da Preparação](preparation-telemetry.md).

## Consultas

```promql
# Uso em 7 dias, por operação
sum by (operation) (increase(dndicas_campaign_operations_total{result="ok"}[7d]))

# Falha técnica sobre todas as tentativas
sum by (operation) (increase(dndicas_campaign_operations_total{result=~"error|partial"}[7d]))
  / sum by (operation) (increase(dndicas_campaign_operations_total[7d]))

# p95 no servidor
histogram_quantile(0.95, sum by (operation, le) (rate(dndicas_campaign_operation_duration_seconds_bucket[7d])))

# p95 da espera para abrir a mesa
histogram_quantile(0.95, sum by (le) (rate(app_operation_duration_seconds_bucket{operation="campaigns.table.open",outcome="ok"}[7d])))

# Comandos que a sala não respondeu, por desfecho
sum by (outcome) (increase(dndicas_campaign_sync_recoveries_total[7d]))

# Salas que caíram por defeito
sum(increase(dndicas_campaign_rooms_closed_total{reason="failure"}[7d]))
```

As contagens reiniciam com o processo; `increase` e `rate` já tratam isso. Sem amostra no período não quer dizer zero falha.

### Cadastro no Opex

Fica fora deste repositório. Os valores exatos estão em [`opex.json`](../../docs/campaigns/dnd-108/opex.json), e
`tests/backend/telemetry/opex-contract.test.ts` os confere com o que o dndicas publica. **Mudou uma operação? Atualize o arquivo, a tabela
escrita à mão no teste e o Opex.**

1. **Projeto** `dndicas`: ambiente `dndicas-prod` e repositório `nandobfer/dndicas`. É por eles que o Opex liga os números ao deploy.
2. **Grupo** (`group`): camada `operation`, rótulo `operation`, total `dndicas_campaign_operations_total`, resultado `result` e histograma
   `dndicas_campaign_operation_duration_seconds`.
3. **Resultados** (`outcomes`): cadastre os sete. Um valor de fora vira erro não identificado no Opex.
4. **Nomes** (`names` e `sdkNames`): todos na área **Campanhas**. As operações do navegador aparecem sozinhas; só falta o nome.
5. **Vínculos** (`deliveries`): confirme cada operação nas entregas listadas. No Opex, o identificador é o `id` do grupo, um ponto e o valor.

O caminho completo é operação → entrega (`deliveries`) → épico e issue (`tasks`) → deploy que levou os commits. O dndicas não mantém histórico
de deploys, e páginas de uma versão anterior aparecem como `other`. As séries complementares não entram no cadastro: consulte no Prometheus.

## Ligar, desligar e privacidade

- **Integrações › Telemetria** liga por ambiente e define a amostragem do navegador. Padrão: ligada só em produção.
- A mudança chega ao servidor em até 30 s. Páginas abertas param no próximo envio, pela resposta da rota.
- A prévia e o desenvolvimento não têm o endpoint do Prometheus: ligar ali serve só para testar a coleta.
- Do Not Track e Global Privacy Control (`features/telemetry/opt-out.ts`) desligam a coleta naquele navegador: as operações medidas, a prova da
  sala, a fila de conferência e o aviso de desistência. A consulta e o reenvio do jogo continuam, sem a prova, e por isso sem desfecho.
- A rota exige sessão, mesma origem, tamanho, frequência e catálogo. A pessoa serve só ao limite por minuto, em memória, e não é gravada.
- `campaign_counted_outcomes` guarda por 7 dias o identificador do pedido e o da campanha, só para não contar duas vezes. Nada disso vai à coleta.
- Desligada, a contagem não lê nem grava essas marcas, a sala não entrega a prova e o navegador não guarda comandos para conferir.
  O que já estava na fila é descartado na próxima lista de participantes sem prova, e a rota responde à conferência sem ler o comando.
- Sem conseguir ler a configuração, vale a última conhecida. No boot, desligada.
- Permissões: `integrations.telemetria.{view,edit,test,logs,explore}`, sem concessão retroativa. Veja [Perfix](perfix.md).

## Limitações

- Uma queda do processo logo após o commit pode perder um sinal. O jogo não depende da coleta.
- Uma geração de IA interrompida por prazo pode ter sido cobrada sem aparecer no consumo.
- Sem dimensão por campanha: não dá para atribuir uma lentidão a uma sala.
