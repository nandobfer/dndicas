# Telemetria da Preparação (DND-147)

Na DND-209, `structure.run` inclui a [preparação do Maddox](maddox-plan.md). Para medir a conversão específica use os incrementos `applied / confirmed` de `dndicas_preparation_maddox_plan_total` na mesma janela. Cada entrevista conta uma confirmação e, no máximo, uma primeira aplicação. Preferências, mudanças de nível e retomadas não duplicam esses sinais. As revisões ficam em `maddox_plan_runs` e as tentativas em seus registros de execução. Não some esses indicadores aos totais técnicos.

Mede uso, falha, retomada, custo e tempo da preparação do mestre para o Prognóstico do Opex. Usa a mesma instância, o mesmo exportador, os
mesmos resultados e a mesma chave de ligar da [telemetria de Campanhas](telemetry.md). **Leia as regras de lá antes daqui.**

**Leia ao criar uma fila, um comando ou uma área nova na Preparação.**

| Arquivo | Papel |
|---|---|
| `src/features/campaigns/preparation-telemetry-catalog.ts` | Operações, resultados, faixas, categorias de falha e origens de custo |
| `src/features/campaigns/server/preparation-telemetry.ts` | Medidor do servidor |
| `src/features/campaigns/preparation/telemetry.ts` | `PreparationVisit`: esperas, interação e uso no navegador |
| `src/features/campaigns/hooks/usePreparationTelemetry.ts` | Ligação das telas à visita |

## Decisões do dono (25/12/2026)

| Decisão | O que vale |
|---|---|
| D1 | O limite do SDK foi ampliado (`@nandobfer/integracoes` 0.37.0), em vez de cortar sinais |
| D2 | Quem liga e desliga é Integrações › Telemetria. Não há chave nova nem permissão nova |
| D3 | O tempo da reconciliação vai do pedido até zerar as pendências dos lugares pedidos, e não da campanha inteira |

## Trabalho em segundo plano

`runStarted` quando o worker assume, `runEnded` depois de gravar o estado final. Só conta quem ainda tinha a posse.

- **Pedido.** `countRequest` depois de gravar um trabalho novo, na mesma unidade do desfecho: um lote de cinco conta cinco. `one`, `batch` ou
  `auto`, quando o próprio servidor começa. Continuar o que falhou ou parou **não** é pedido.
- **Início.** Fica no documento (`metered`), então outro processo continua a mesma conta.
- **Retomada.** `resumes_total`, por causa: `interrupted` (a posse venceu sem ser devolvida), `automatic` (a tentativa falhou e outra foi
  marcada) e `master` (o mestre mandou continuar). Só depois de `master` há outro desfecho.
- **Tentativas.** Uma tentativa que ainda vai se repetir não é desfecho. A duração inclui os intervalos entre elas.
- **Falha.** `error` só quando as tentativas acabam. O motivo interno vira uma de seis categorias (`CODES`). Arquivo com senha, espaço cheio
  ou pedido que não cabe são `refused`. **Motivo novo sem linha em `CODES` conta como falha interna.**
- **Parar** é `cancelled`, sem tempo.

| Operação | O que é uma rodada | Particularidades | Entregas |
|---|---|---|---|
| `material.import` | Um arquivo ou versão, da leitura local ao fim | À espera do mestre não é fim. `partial`: parte ilegível, com o motivo dela. Envio recusado ou perdido na confirmação termina ali mesmo, sem tempo. O ZIP conta um, e cada arquivo de dentro conta outro. Sem espera na fila | DND-127 |
| `structure.run`, `structure.redo` | A estruturação; refazer um item | — | DND-128 |
| `chapter.run`, `chapter.redo` | Cada capítulo; refazer um item | — | DND-129 |
| `session.run`, `session.redo` | Cada sessão; refazer um bloco | — | DND-130 |
| `cast.run` | Cada ficha e retrato | `partial`: ficha pronta e retrato com falha | DND-135 |
| `pregen.compose` | O grupo de um pedido: quem são e como se ligam à aventura | — | DND-170 |
| `pregen.generate` | Cada personagem preparado | `partial`: ficha pronta e outra parte com falha. Refazer uma parte é outra medição | DND-170 |
| `placement.run` | Um pedido de posicionar, com todas as cenas | `partial`: alguma cena com falha técnica. A duração soma as cenas | DND-157 |
| `scene.prepare` | O lugar de uma cena, a conferência dele com a IA, ou a descrição | Cada novo pedido é outra medição. Ao preparar com conferência, ela só vira pedido quando há imagem para conferir | DND-136 |
| `battlemap.run` | Cada etapa de um battlemap | Não há como parar | DND-136, DND-158 |
| `atlas.build` | A montagem com IA | — | DND-140, DND-155 |
| `presentation.suggest` | A sugestão de sinopse e estilo | Sem retomada: servidor que cai é `error` | DND-171 |
| `arcs.run` | A análise dos arcos | Não há como parar | DND-141 |
| `coherence.run`, `simulation.run` | A verificação; a hipótese "E se…" | O texto da hipótese nunca chega à coleta | DND-143 |
| `divergence.run` | A análise depois que a história muda | Os 120 s de espera programada ficam fora. Rodada sem nada a analisar não conta | DND-133 |
| `reconcile.run` | A geração de ajustes | — | DND-134 |
| `history.run` | A reconstrução do histórico | — | DND-145 |
| `story.propose` | As sugestões do [final da história](campaign-conclusion.md) | — | DND-173 |
| `encounter.run` | As [saídas de um encontro](campaign-encounters.md#duração-e-saídas-dnd-177) | Uma chamada por pedido. Os outros sinais dela são de Campanhas | DND-177 |
| `route.run` | Uma proposta de [caminho de duração](campaign-routes.md), ou as saídas para uma pista | Uma chamada por pedido, sem retomada | DND-175 |
| `adventure.run` | A cópia de uma aventura ou campanha | — | DND-146 |
| `ready.run` | **Preparar tudo para jogar** | Sem duração: passa por outras filas e pela espera do mestre. O resultado sai das etapas, porque a rodada termina mesmo com falha nelas | DND-138 |
| `oneshot.prepare` | **Preparar one-shot** | Sem duração própria: o tempo até a mesa é `oneshot_ready_seconds`. Termina em parte quando a Conferência ainda mostra alguma pendência, inclusive uma decisão (desde a DND-181; a revisão opcional não conta, e a série tem um degrau nessa data), ou quando um recurso falhou ou ficou de fora. **Continuar** é a mesma operação: cada resultado conta uma vez por ela, e cada tentativa que falha entra em `failures_total` | DND-174 |

## Comandos do mestre

`measurePreparation` mede do início do comando ao commit, ou à recusa. Repetir o mesmo pedido não conta.

| Operação | O que conta | Entregas |
|---|---|---|
| `material.open` | Abrir o arquivo de um material. Os pedaços seguintes do mesmo arquivo não contam | DND-127 |
| `structure.approve` | Aprovar itens, um pedido por vez | DND-128 |
| `chapter.apply` | Aplicar o capítulo ao plano | DND-129 |
| `cast.approve` | Aprovar fichas e retratos | DND-135 |
| `pregen.approve` | Aprovar personagens preparados, um pedido por vez. `refused`: nenhum passou | DND-170 |
| `divergence.review` | Decidir sobre uma divergência | DND-133 |
| `reconcile.decide` | Aceitar, ajustar ou recusar propostas | DND-134 |
| `reconcile.apply_all`, `reconcile.apply_part` | Aplicar tudo o que podia ser aplicado ali, ou só parte. A recusa sai sempre em `apply_part` | DND-134 |
| `reconcile.undo` | Desfazer ajustes | DND-134 |
| `plan.restore` | Restaurar uma versão do plano | DND-126 |
| `history.apply`, `history.withdraw` | Aplicar e retirar o histórico reconstruído | DND-145 |
| `adventure.save`, `adventure.start` | Guardar uma aventura; começar por uma. Trazer trechos para outra campanha conta só em `adventure.run` | DND-146 |
| `adventure.replay` | **Jogar novamente**: um desfecho por operação, com o tempo da confirmação até a campanha pronta. `partial`: concluiu sem algum arquivo ou token. Parada por falha, só conta quando o mestre a retoma e conclui, ou a descarta: vencido o prazo de 24 h, ela ainda pode ser retomada. As tentativas ficam em `adventure.run`, e os pedidos aceitos, em `adventure.start` | DND-179 |
| `adventure.timing` | Abrir a [comparação de durações](campaign-timing.md), uma vez por abertura e resultado, com o tempo da conta no servidor. `partial`: há cena jogada sem medição. O resumo, a releitura automática e voltar à janela não contam | DND-180 |
| `improvise.incorporate` | Incorporar um improviso ao plano | DND-144 |
| `presentation.publish` | A apresentação chegou ao convite e ao lobby. Publicar sem mudança não conta. A pergunta sobre nomes ocultos conta como `conflict` | DND-171 |
| `route.choose` | Escolher o caminho de uma sessão. Escolher o que já está em uso não conta | DND-175 |

## Séries do servidor

Prefixo `dndicas_preparation_`. Tempo em segundos, sem amostragem. O denominador de uma operação é a soma dos resultados dela.

| Série | O que mede |
|---|---|
| `operations_total{operation,result}` | Desfechos |
| `operation_duration_seconds{operation}` | Execução, de 0,25 s a 4 h, sem a fila |
| `wait_seconds{operation}` | Espera na fila, antes da primeira passada |
| `requests_total{operation,scope}` | Trabalhos novos: `one`, `batch` ou `auto`. Cada arquivo, também o de dentro de um ZIP, é um |
| `resumes_total{operation,cause}` | Retomadas: `interrupted`, `automatic` ou `master` |
| `failures_total{operation,code}` | Motivo do que não terminou ou terminou em parte: `provider`, `timeout`, `limit`, `invalid`, `access`, `internal`. Inclui as recusas |
| `items_total{area,kind}` | `created`, `reused`, `deduplicated` (repetição evitada), `preserved` (travado ou protegido), `new` (divergência inédita), `kept` (ficou ao desfazer ou retirar). Na área `replay`, `taken` e `left`: o que foi e o que ficou da versão escolhida; o reaproveitamento é `taken` ÷ a soma. Na área `timing`, `measured` e `unmeasured`: cenas jogadas com duração comparável e sem medição; a cobertura é `measured` ÷ a soma. Na área `ready`, uma vez por rodada de "Preparar tudo": `resolved` (feito ou reaproveitado, e pronto; correção sem efeito não entra), `skipped` (sem resultado ou de fora) e `remaining` (o que a sessão ainda pede, sem os bloqueados) (DND-181) |
| `suggestions_total{area,decision}` | Sugestão da IA `accepted`, `adjusted` ou `discarded`. A que ficou parada não conta. Na área `timing` a sugestão é da conta, e não da IA, e a decisão só vale quando o mestre aplica: `discarded` é a que ele desmarcou nessa hora |
| `timing_outcomes_total{result}` | Cena com duração revista e jogada depois até o fim: a estimativa nova ficou `closer`, `same` ou `farther` do real do que a antiga. Uma vez por cena revista, ao encerrar a partida, e só se era essa a estimativa em uso (DND-180) |
| `duration_fit_total{area,fit}` | One-shot preparada, por como coube no tempo previsto: `fits`, `over`, `spare`, `incomplete`, `unknown`. Áreas `structure` e `chapters`. Uma vez por rodada concluída: refazer um item, editar ou mudar o tempo não conta (DND-169) |
| `route_choices_total{path}` | Caminhos escolhidos: `essential`, `planned` ou `extended` (DND-175) |
| `route_issues_total{kind}` | O que cada proposta da IA deixou em aberto, uma vez por tipo e proposta. O ajuste à mão não conta (DND-175) |
| `materials_total{type,size}` | Materiais recebidos, por tipo e faixa (`1mb`, `10mb`, `50mb`, `200mb`) |
| `material_extraction_total{type,result}` | Extração do conteúdo, por tipo |
| `material_classification_total{type,result}` | Classificação pela IA, por tipo. A que falha não derruba a leitura |
| `reconcile_cycle_seconds` | Da D3, de 1 minuto a 30 dias |
| `oneshot_ready_seconds` | De **Preparar one-shot** até a Conferência aparecer sem pendência em todas as sessões, com a espera do mestre. Uma vez por rodada, também quando ela falhou e o mestre resolveu o resto à mão; sem isso, não conta. Mesmas faixas da reconciliação |
| `oneshot_pauses_total{step}` | Paradas à espera do mestre, por etapa. Uma por espera |
| `oneshot_cost_usd_total{kind}` | Custo de IA por one-shot: `charged` e `estimated`. **Já está nas áreas**: não some os dois |
| `oneshot_unknown_cost_total` | Respostas dessas one-shots sem custo cobrado |
| `ai_cost_usd_total{area,kind}` | Custo de IA, em dólares: `charged` e `estimated` |
| `ai_tokens_total{area,kind}` | Tokens de entrada e de saída |
| `ai_unknown_cost_total{area}` | Respostas sem custo informado. **Nunca viram zero**: o custo cobrado é um piso |
| `ai_answers_total{area,kind}` | Respostas novas (`new`) e já pagas que serviram de novo (`reused`) |

**Custo de IA.** Conta por resposta gravada em `ai_consumption_logs`, não por rodada. Os retratos do elenco usam a origem `campaign-image`, que já
é somada em Campanhas: **não estão em `cast`**. Origem de IA nova entra em `PREPARATION_AI_ORIGINS`.

**Ciclo da reconciliação.** Abre no primeiro pedido de ajustes (`cycle`, em `campaign_reconcile_runs`). Um novo pedido soma os lugares e mantém o
início. Fecha quando nada mais espera nesses lugares; item travado, protegido ou já jogado não segura. Só a decisão ou
aplicação que tira a última pendência o encerra com tempo. Se zerou por outro caminho, por exemplo a edição do item depois de uma decisão parcial,
a leitura seguinte o fecha sem tempo.

**Nada do ciclo entra na transação do mestre** (`reconcile/cycle.ts`): lá, uma falha ou demora da coleta cancelaria a decisão. Quem diz se zerou é a
leitura que já monta a resposta, depois do commit. O tempo só sai se a decisão comprovadamente tirou a última pendência: nada do que ela deixou
esperava, ou foi resolvido por outra decisão ao mesmo tempo (`cycle.solved`), e aí vale a hora
da última que contribuiu. Decidir fora dos lugares pedidos, ou sobre um item já resolvido, não muda essa hora. Na dúvida, fecha sem tempo: a edição que zera entre a decisão e a
resposta, ou a aplicação que só libera outro item por tirar a ligação com ele. Até a resposta, `cycle.acting` avisa as outras janelas para não fechar o ciclo; a marca de uma decisão
que caiu vale 5 minutos. Cada acesso tem 1 segundo de prazo, e o que falhar só perde a medida.

**Divergência inédita.** Compara fato e item do plano com a análise anterior. Mudar só o texto do efeito não conta.

## Operações do navegador

Séries do SDK, com `feature="preparation"`. Só a página do mestre conta. A **visita** vai da entrada na Preparação, ou na mesa, até sair das
duas, e mora em `CampaignScope`: a remontagem da página não a reinicia. O tempo com a página oculta não conta.

| Operação | Início → fim | Não conta | Entregas |
|---|---|---|---|
| `preparation.timeline.open` | Pedido de abrir a área → plano à vista | Segunda abertura na mesma visita. Sair durante a espera não gasta a primeira | DND-126 |
| `preparation.network.open` | → rede à vista | Dados antigos mantidos durante uma troca | DND-139 |
| `preparation.atlas.open` | → atlas à vista, com a imagem do mapa desenhada | — | DND-140 |
| `preparation.calendar.open` | → calendário à vista | A outra aba dessa área | DND-141 |
| `preparation.scene.return` | Pedido de voltar, vindo de outra área → a mesma cena à vista | Ir a outra cena | DND-124, DND-131 |
| `preparation.route.compare` | Pedido de abrir os caminhos de uma sessão → comparação à vista | Trocar de caminho dentro dela; sair durante a espera | DND-175 |
| `preparation.<área>.interact_<faixa>` | Clique, tecla ou roda → quadro seguinte. Só a mais lenta de cada minuto e área | Arrastar; gesto com a página oculta | a mesma da área |

- **Escolhas por comparação** é `route.choose` sobre `preparation.route.compare`. A segunda é amostrada: corrija pela fração de amostragem.
- Passados 60 s à vista, a abertura vira `error` com `timeout`. **Sair antes não é falha nem abandono**: não gera desfecho.
- Faixas de elementos carregados: `small` até 50, `medium` até 200, `large` acima. O número exato fica no navegador.
- A interação mede o pior caso: serve para comparar versões e faixas, não como média.
- O **minuto** da interação começa no primeiro gesto da área e corre no relógio comum. Trocar de área, ocultar a aba ou sair da Preparação não o
  encerra: a amostra sai no fim dele, ou antes se a página for fechada.
- **Medição que só fica pronta na saída** vai por `recordLast` (`src/features/telemetry/exit.ts`), que a envia na hora com `keepalive`. O cliente da
  aba envia ao ocultar, antes do `pagehide`: o que entra na fila dele depois disso pode nunca sair.
- **Tela nova com tempo próprio:** acrescente a `PREPARATION_VIEWS` e chame `usePreparationView`. `ready` só com o conteúdo atual à vista.

## Uso, no Umami

Eventos fixos, no máximo um de cada por visita, sem texto, título nem id. Nada sai de quem liga Do Not Track ou Global Privacy Control. Continuam valendo as regras do [Umami](integrations.md#umami).

| Evento | Quando | Entregas |
|---|---|---|
| `preparacao_mapa_usado`, `preparacao_linha_usada`, `preparacao_lista_usada` | Cada modo da linha do tempo à vista | DND-126 |
| `preparacao_item_expandido` | Um item do plano aberto | DND-126 |
| `preparacao_busca_feita`, `preparacao_busca_vazia` | Busca respondida no Mundo ou nos materiais; sem resultado | DND-124, DND-127 |
| `preparacao_entidade_aberta` | Registro aberto no Mundo ou no atlas | DND-124, DND-140 |
| `preparacao_mencao_aberta` | Menção aberta com a central à vista | DND-125 |
| `preparacao_rede_aberta` | A área respondeu | DND-139 |
| `preparacao_atlas_aberto` | A área respondeu | DND-140 |
| `preparacao_calendario_aberto` | A área respondeu | DND-141 |
| `preparacao_escudo_aberto` | Na mesa | DND-131 |
| `preparacao_improviso_iniciado` | Na mesa | DND-144 |
| `preparacao_cena_retomada` | Junto com `preparation.scene.return` | DND-124, DND-131 |

A unidade é a visita: divida `preparacao_busca_vazia` por `preparacao_busca_feita`. São 18 ações no total, e o Opex mostra 20.

## Limites

O Prometheus recusa a coleta inteira acima de 5.000 amostras, e as métricas HTTP somem junto. `tests/backend/telemetry/budget.test.ts` publica tudo de uma vez
e falha acima de 4.500. Uma operação com tempo custa 12 amostras; um par de rótulos, uma. **Rótulo novo multiplica: some antes de criar.**

## Consultas

```promql
# Uso em 7 dias
sum by (operation) (increase(dndicas_preparation_operations_total{result="ok"}[7d]))

# Falha técnica sobre todas as tentativas
sum by (operation) (increase(dndicas_preparation_operations_total{result=~"error|partial"}[7d]))
  / sum by (operation) (increase(dndicas_preparation_operations_total[7d]))

# Desistência explícita
sum by (operation) (increase(dndicas_preparation_operations_total{result="cancelled"}[7d]))
  / sum by (operation) (increase(dndicas_preparation_operations_total[7d]))

# p50 e p95: troque o quantil. Na espera, use dndicas_preparation_wait_seconds_bucket
histogram_quantile(0.95, sum by (operation, le) (rate(dndicas_preparation_operation_duration_seconds_bucket[7d])))

# p95 até a linha do tempo utilizável
histogram_quantile(0.95, sum by (le) (rate(app_operation_duration_seconds_bucket{operation="preparation.timeline.open",outcome="ok"}[7d])))

# Sugestões aproveitadas, por área
sum by (area) (increase(dndicas_preparation_suggestions_total{decision=~"accepted|adjusted"}[7d]))
  / sum by (area) (increase(dndicas_preparation_suggestions_total[7d]))

# One-shots cujo essencial não coube, entre as que dava para comparar
sum by (area) (increase(dndicas_preparation_duration_fit_total{fit="over"}[30d]))
  / sum by (area) (increase(dndicas_preparation_duration_fit_total{fit=~"fits|over|spare"}[30d]))

# Custo cobrado por área e quantas respostas ficaram sem custo
sum by (area) (increase(dndicas_preparation_ai_cost_usd_total{kind="charged"}[30d]))
sum by (area) (increase(dndicas_preparation_ai_unknown_cost_total[30d]))
```

### Como ler

| Situação | Como reconhecer |
|---|---|
| Sem uso | A série existe em zero e o alvo respondeu no período (`up == 1`) |
| Amostra insuficiente | Há contagem, mas poucas dezenas: não conclua sobre p95 nem taxa |
| Coleta indisponível | Sem a série, `up == 0` ou `telemetry_series_limited_total` acima de zero |

**Abandono.** Só `cancelled` é desistência medida. Uma rodada sem desfecho pode estar rodando, ter caído ou ter começado antes de a coleta
ligar. Para estimar, some `requests_total` e `resumes_total{cause="master"}`, tire os desfechos da mesma operação, em janelas longas, e diga que é
estimativa.

### Cadastro no Opex

Segue o [passo a passo de Campanhas](telemetry.md#cadastro-no-opex). Os valores estão em [`opex.json`](../../docs/campaigns/dnd-147/opex.json),
e `tests/backend/telemetry/preparation-opex.test.ts` os confere com o que o dndicas publica.

| Parte do arquivo | O que fazer |
|---|---|
| `group`, `names`, `sdkNames` | O grupo principal e os nomes do navegador |
| `complementaryGroups` | Mais três grupos: extração, classificação e ciclo da reconciliação. O do ciclo só pode ser gravado depois do primeiro ciclo encerrado, porque o Opex recusa métrica ainda sem amostra |
| `deliveries`, `tasks` | Vínculo de cada operação com a entrega, a issue e o épico |
| `series` | Onde ler cada série complementar: `opex`, com grupo próprio, ou `prometheus`, pelas consultas acima. `by` diz qual rótulo leva à entrega: `operation` (`deliveries`) ou `area` (`areas`) |
| `events` | Entrega de cada evento de uso. O Opex mostra os eventos no comportamento do projeto e não os vincula a tarefas: a ligação é esta tabela |

Pedidos, retomadas, falhas, espera, itens, sugestões, duração da one-shot e custo ficam em `prometheus`: não são desfechos, e o Opex os somaria como se fossem.

## Limitações

- Queda logo depois do commit pode perder um sinal. Rodada em andamento quando a coleta foi ligada sai sem duração.
- `scene.prepare` conta uma descrição que caiu como falha `internal`, mesmo que ela já não tivesse mais serventia.
- O aparelho encerrar a aba sem avisar a página (`pagehide`) perde a interação do minuto em aberto. O envio de saída é uma tentativa só:
  se o servidor recusar ou a rede falhar, a amostra se perde.
- Envio de arquivo abandonado antes do fim conta o pedido e não tem desfecho.
- Sem dimensão por campanha, sessão ou pessoa.

Revisão integrada, evidências e lacunas: [validação da DND-147](../../docs/campaigns/validacao-dnd-147.md).

### Duração da preparação do Maddox

O `work_ms` do Maddox inclui o tempo processado nas revisões substituídas da mesma entrevista. Para uma revisão interrompida durante a execução, o intervalo ativo termina no início da próxima revisão ou no vencimento da posse, o que ocorrer primeiro. `wait_ms` é o restante do tempo até a primeira aplicação.

Ao recuperar uma posse vencida, a mesma escrita que instala a próxima acumula em `elapsed` o intervalo até o último progresso ou pulso persistido, limitado ao vencimento. O tempo sem trabalho confirmado depois desse marco conta como espera.
