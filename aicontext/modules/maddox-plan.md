# Preparação privada do Maddox (DND-209)

## Confirmação e lobby

`completeScenario` encerra a entrevista e grava a síntese e a revisão UUID em `scenarioCommit` na mesma operação condicionada à trava. A edição exige entrevista aberta. `confirmPending` aplica o cenário, insere uma execução por revisão e limpa a pendência. A campanha já aceita entrevistas de personagem. A ausência de `plan` preserva a compatibilidade com cenários anteriormente confirmados. A mudança de nível inicial ou a resposta a uma preferência cria outra revisão.

O detalhe inclui `preparation` no lobby; apenas o dono vê ações e a pergunta. Os POST `plan/preference` e `plan/retry` sob `/api/maddox/campaigns/[id]` exigem `maddox.play`, vínculo, dono e revisão vigente. Envie `answer` para responder. Em `uncertain`, o dono precisa confirmar `confirmCharge` antes de reenviar. O evento de campanha invalida consultas; o cliente também relê ao voltar à janela e durante a preparação. `startCampaign` exige execução pronta e versão presente e confere a revisão ao trocar de estado. O início é explícito.

## Execução

`server/plan/service.ts` recupera pendências na subida, na consulta do lobby (15 s) e no job interno a cada minuto. `worker.ts` reserva `maddox_plan_runs` com posse renovável, independente da fila dos turnos. O registro `sending` precede o envio. Na recuperação, sem resposta persistida no cache de etapas, a execução para em falha incerta. Uma proposta salva pode seguir para conferência e aplicação sem regenerar as etapas anteriores. Em caso de revisão substituída, a gravação condicional impede sua ativação.

A central de IA herda o Estruturador ou usa `settings.preparation` do Maddox. O Estruturador recebe a consolidação, abertura, acordos, rigor, progressão e catálogo. A geração compartilha a divisão, conferência de referências e cache de Campanhas com escopo `maddox-v1-<campanha>`. A validação verifica o plano e pede ao modelo que confronte o resultado com a entrevista. Correções passam pela política de tentativas. Sem aprovação humana no Maddox.

## Mundo e continuidade

Na retomada, `generationSettings` conserva o modelo, os parâmetros e as instruções efetivas de cada rodada junto do orçamento salvo antes do envio. A disponibilidade continua sendo conferida. A ativação e a prontidão são confirmadas na mesma `authorityTransaction` do Perfix: a transação escreve também `planFence` no vínculo ativo do dono para serializar a saída ou remoção do membro.

A revisão isolada de publicação recebe a versão vigente, participantes inclusive de capítulos anteriores, notas de NPCs e memórias privadas consultadas. A narração continua recebendo só o recorte pertinente. Cada fato é comparado com a história pública não descartada; apresentar alguém não revela sua motivação. Uma continuação pode revelar pela primeira vez o que um teste bem-sucedido comprovou: a evidência usa resultado do servidor, motivo e declaração correspondente. Em Narrativo e Flexível a revisão julga a consequência observável da ação na cena com base na fonte privada. Uma alegação do jogador, sozinha, nunca comprova uma descoberta.

As memórias privadas entregues ao OpenCode pelo índice ou por `search_memories` ficam em `maddox_plan_session_sources` por campanha, sessão, versão e conteúdo, antes da entrega. Servem exclusivamente à revisão, inclusive depois de sair do índice ou de a memória mudar. A exclusão confirmada da sessão apaga essas cópias.

`publicationReview` reserva espaço na janela do modelo e divide fontes extensas em fragmentos sobrepostos. Para cada parte privada, a revisão libera, recusa ou enumera os fatos pendentes. O servidor conserva os índices e consulta as páginas públicas, das recentes às antigas, levando à próxima apenas os fatos ainda sem prova. Cada prova exige um índice pendente e uma citação que o servidor localiza literalmente na página correspondente. Toda parte precisa de aprovação; recusa, resposta inválida, erro ou fato sem comprovação bloqueiam a publicação. O custo varia com o volume pesquisado.

Em turnos com declaração sem rolagem, somente a narração pode justificar a primeira descoberta pela ação. Os pedidos de escrita no Diário (`save_memory` salvo quando explicitamente privada, `save_npc`, `update_campaign_state`, `update_character_state`) e de ilustração começam em rascunho no job. Uma memória posterior com a mesma chave do Engramind substitui o pedido anterior, inclusive quando a correção é para Só mestre. Falha da geração descarta os rascunhos. Os vínculos privados dos marcos continuam no `planEvent`.

A mesma inserção da fala grava a fila `pendingPublications` e as fontes de revisão em campo privado (`select: false`), nunca enviado ao jogador. Tanto na primeira execução quanto na retomada da fala gravada, o servidor confere cada pedido com a narração persistida, sem a declaração como prova. Cada revisão tem prazo e cancelamento do job; a escrita só começa depois de a revisão vencer a corrida contra o prazo. Falha técnica ou prazo vencido mantém a pendência e libera a trava para retomada. Recusa de sigilo descarta o pedido. O servidor retira uma entrada por vez e apaga o campo ao concluir.

O estado usa atribuições absolutas e a memória usa a chave por tipo e título. O NPC grava `lastPublication` (mensagem e posição contada do fim da fila) na própria escrita para reconhecer uma renomeação repetida. A ilustração fica por último, resolve os nomes contra NPCs já públicos e verifica se já existe pedido da ferramenta para a mensagem.

As decisões sobre lembranças ficam em `pendingReminders` (privado), na inserção da fala. Mesmo em campanhas sem plano, o job original grava a progressão antes de resolver as lembranças. Se essa resolução falhar, a retomada usa a fala existente e não repete a progressão. A execução inicial e a retomada aplicam as decisões antes de revisar os registros públicos, ignoram lembranças já resolvidas e limpam o campo. Na fila de publicações, `ENGRAMIND_NOT_CONFIGURED` e `ENGRAMIND_REJECTED` encerram a escrita de memória com aviso na fala só para o dono. Falhas transitórias mantêm a entrada para retomada.

Cada entrada da fila preserva as respostas recebidas por instruções e pedido, inclusive as páginas de histórico, e o veredito final. Antes de enviar, `dispatch` grava uma tentativa única em `sending`. Se o resultado não for recuperado, a mesa aguarda autorização do dono. `POST /api/maddox/campaigns/[id]/game/review-retry` exige `maddox.play`, vínculo ativo, propriedade, `confirmCharge: true` e o identificador da tentativa vigente. A confirmação vale uma vez; uma nova interrupção após envio exige outra confirmação. Os demais jogadores veem apenas o estado de espera. Uma falha anterior ao envio permite retomada automática.

Cada resposta paga fica vinculada à revisão e à rodada de correção, inclusive após mudança de instruções. Depois de persistir o mundo e a versão, o worker revalida vínculo e `maddox.play` antes de ativar. Os segmentos citados guardam `interviewRefs` (entrevista, revisão, código E e trecho confirmado); `provenance` na versão preserva os trechos por item mesmo quando o plano usa apenas o resumo. Conteúdo inventado tem origem `ai` e nenhuma citação.

`maddox_plan_versions` guarda `PlanContent`, entrevista de origem, abertura e acordos. `maddox_plan_entities` preserva a identidade, relações e proveniência dos participantes de cada versão. `plan.original` e `plan.current` apontam inicialmente para a mesma revisão imutável. As inserções são idempotentes e precedem a ativação.

Só o narrador do servidor em narração ou continuação recebe `narrative` e pode detalhar o capítulo e participantes por `get_narrative_plan` e `get_planned_world`. O terminal pessoal usa projeção pública. Nunca espalhe o documento de campanha ou `planEvent` em DTO, tarefa, evento ou log. Além de bloquear identificadores e estrutura privada, `publicationReview` compara a saída com o conhecimento público e o contexto privado em chamadas isoladas ao modelo do narrador antes do stream, gravação da fala e escritas públicas das ferramentas. Essa classificação semântica tem custo e latência e pode errar; falha do provedor ou resposta inválida bloqueia a saída.

`save_npc.plannedId` liga a identidade ao NPC da partida. `update_campaign_state.reached` registra marcos no trabalho em curso; só as narrações persistidas da linha ativa contam. Os capítulos realmente encerrados determinam o capítulo atual. Retratos restauram versão e vínculos; o reinício limpa os vínculos e volta ao original.

E02 pode aprofundar cenas diretamente nos capítulos e relacionar personagens. E06 e E07 devem adaptar as fontes da revisão para materiais e biblioteca, preservando proveniência, isolamento do cache e projeções públicas. Não criar sessões narrativas.

## Medição

`maddox.plan` usa `confirmed`, `applied`, `failed`, `retry`, `recovered`, `wait_ms`, `work_ms` e `total_ms`. São contadores acumulados; os tempos são registrados na aplicação. `structure.run` compartilha diagnóstico técnico e reaproveitamento com Campanhas. O consumo usa `campaign-structure` e chave `maddox:<revisão>:1:<etapa>:…`. `spent` agrega a rodada; ausência de preço não representa custo zero. Consulte os registros centrais para separar tarifa, estimativa e assinatura. Não há séries adicionais por campanha ou modelo.
