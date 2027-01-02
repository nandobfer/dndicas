# Preparação privada do Maddox (DND-209)

## Confirmação e lobby

`completeScenario` grava cenário, revisão UUID e resultado pendente na mesma operação condicional. `confirmPending` conclui a entrevista e insere a execução uma vez. A campanha já aceita entrevistas de personagem. A ausência de `plan` preserva a compatibilidade com cenários anteriormente confirmados. A mudança de nível inicial ou a resposta a uma preferência cria outra revisão.

O detalhe inclui `preparation` no lobby; apenas o dono vê ações e a pergunta. Os POST `plan/preference` e `plan/retry` sob `/api/maddox/campaigns/[id]` exigem `maddox.play`, vínculo, dono e revisão vigente. Envie `answer` para responder. Em `uncertain`, o dono precisa confirmar `confirmCharge` antes de reenviar. O evento de campanha invalida consultas; o cliente também relê ao voltar à janela e durante a preparação. `startCampaign` exige execução pronta e versão presente e confere a revisão ao trocar de estado. O início é explícito.

## Execução

`server/plan/service.ts` recupera pendências na subida, na consulta do lobby (15 s) e no job interno a cada minuto. `worker.ts` reserva `maddox_plan_runs` com posse renovável, independente da fila dos turnos. O registro `sending` precede o envio. Na recuperação, sem resposta persistida no cache de etapas, a execução para em falha incerta. Uma proposta salva pode seguir para conferência e aplicação sem regenerar as etapas anteriores. Em caso de revisão substituída, a gravação condicional impede sua ativação.

A central de IA herda o Estruturador ou usa `settings.preparation` do Maddox. O Estruturador recebe a consolidação, abertura, acordos, rigor, progressão e catálogo. A geração compartilha a divisão, conferência de referências e cache de Campanhas com escopo `maddox-v1-<campanha>`. A validação verifica o plano e pede ao modelo que confronte o resultado com a entrevista. Correções passam pela política de tentativas. Sem aprovação humana no Maddox.

## Mundo e continuidade

`maddox_plan_versions` guarda `PlanContent`, entrevista de origem, abertura e acordos. `maddox_plan_entities` preserva a identidade, relações e proveniência dos participantes de cada versão. `plan.original` e `plan.current` apontam inicialmente para a mesma revisão imutável. As inserções são idempotentes e precedem a ativação.

Só o narrador do servidor em narração ou continuação recebe `narrative` e pode detalhar o capítulo e participantes por `get_narrative_plan` e `get_planned_world`. O terminal pessoal usa projeção pública. Nunca espalhe o documento de campanha ou `planEvent` em DTO, tarefa, evento ou log. O filtro de saída bloqueia identificadores e estrutura privada; a adequação do texto narrativo também depende do modelo.

`save_npc.plannedId` liga a identidade ao NPC da partida. `update_campaign_state.reached` registra marcos no trabalho em curso; só as narrações persistidas da linha ativa contam. Os capítulos realmente encerrados determinam o capítulo atual. Retratos restauram versão e vínculos; o reinício limpa os vínculos e volta ao original.

E02 pode aprofundar cenas diretamente nos capítulos e relacionar personagens. E06 e E07 devem adaptar as fontes da revisão para materiais e biblioteca, preservando proveniência, isolamento do cache e projeções públicas. Não criar sessões narrativas.

## Medição

`maddox.plan` usa `confirmed`, `applied`, `failed`, `retry`, `recovered`, `wait_ms`, `work_ms` e `total_ms`. São contadores acumulados; os tempos são registrados na aplicação. `structure.run` compartilha diagnóstico técnico e reaproveitamento com Campanhas. O consumo usa `campaign-structure` e chave `maddox:<revisão>:1:<etapa>:…`. `spent` agrega a rodada; ausência de preço não representa custo zero. Consulte os registros centrais para separar tarifa, estimativa e assinatura. Não há séries adicionais por campanha ou modelo.
