# Módulo: Estruturação da campanha (DND-128)

O [Maddox](maddox-plan.md) usa `Job.adapter` para fornecer fatos, posse, autorização e gravação próprias em `generate`. Sem adaptador, mantenha os materiais, chaves `structure:`, notificações e aprovação manual do mestre. `planWith` é a transformação compartilhada; a aplicação em Campanhas continua exclusiva do mestre humano.

Área "Estruturar" da [central de preparação](campaign-preparation.md): a partir dos [materiais](campaign-materials.md) já lidos, de uma
ideia escrita ou dos dois, a IA propõe história, arcos, capítulos, marcos e fichas preliminares. O mestre revisa, vê de onde veio cada
trecho e aprova o que quiser. Só o mestre vê. Também cuida de "Identificar nomes" no editor do [diário](campaign-journal.md).

**Tudo é proposta até a aprovação.** Nada entra no plano nem no mundo antes dela, e o que entra continua invisível para os jogadores.
Aprofundar cada capítulo e dividi-lo em sessões é a [preparação de capítulos](campaign-chapters.md) (DND-129), que reaproveita a leitura
(`reading.ts`), a criação de fichas (`sheets.ts`), a fila (`job.ts`), os pedidos (`ai.ts`) e os custos (`costs.ts`) daqui. As cenas são da
[preparação de sessões](campaign-sessions.md) (DND-130). O que já foi jogado é do [histórico](campaign-history.md) (DND-145), que também usa a fila, os pedidos e os custos daqui. Fichas de combate e arte são etapas seguintes.

## Dados (`models/structure.ts`)

| Coleção | O que é |
|---|---|
| `campaign_structures` | **Uma por campanha**: escolhas do mestre com a versão de cada material, estado, `revision`, `generation`, posse e contradições |
| `campaign_structure_stages` | Resposta da IA por pedido. O `_id` é o hash do pedido: **pedido igual nunca é pago duas vezes**. Sai após 30 dias sem uso |
| `campaign_structure_items` | Cada item da proposta: `machine` (o da IA), `edit` (o do mestre), `update` (novidade depois de aprovado), decisão e bloqueio |
| `campaign_identifications` | Texto enviado para achar nomes. Some depois de um dia (TTL) |

- O id do item é definitivo desde que ele nasce: ObjectId para fichas, UUID para o que é do plano. A aprovação cria a entrada ou o
  item do plano com **esse mesmo id**, então os links da proposta já são os finais e repetir não duplica.
- `revision` avança a cada decisão do mestre e a cada rodada concluída, e vai no `If-Match`. `generation` avança a cada início, parada
  ou retomada: a resposta de uma geração anterior nunca é gravada. `round` só avança quando o mestre começa, atualiza ou refaz um item.
- As regras da casa ficam no plano (`campaign_plans.houseRules`) e valem para as três preparações.
- História e níveis ficam no plano: `PlanContent.story` e `levels` do capítulo ([linha do tempo](campaign-timeline.md)).

## Regras puras (`structure/`)

- `refs.ts`: a IA nunca vê nem escreve um id. Recebe códigos curtos (`N1`, `K3`) e responde `[[N1]]` ou `[[N1|o duque]]`. Código que não
  existe vira texto com alerta, e link interno escrito por ela é descartado. **Um código só vale na lista do pedido em que foi dado**:
  cada resposta é lida com o `RefBook` do próprio pedido, e o que segue para o próximo vai só com nomes (`plainRefs`).
- `provenance.ts`: a origem é decidida pelo servidor. Sem citação encontrada na fonte, o fato é descartado e o trecho é `ai`.
  Ideia, regras da casa, materiais da categoria Notas e tudo o que o mestre reescreve são `master`; as notas mantêm o link.
  O servidor garante que a citação existe na fonte. Que o trecho diga mesmo o que ela diz só é conferido no modo Fiel.
- `merge.ts`: o que acontece quando a estruturação é refeita (tabela abaixo).
- `preview.ts`: o que entra junto numa aprovação e o que fica bloqueado, também para o que uma atualização traz de novo. **A tela e o servidor usam a mesma função.**
- `coverage.ts`: quem os materiais citam pelo nome e a proposta não usou (veja [Cobertura](#cobertura)).
- `calls.ts`: quantos pedidos a rodada faz, para a estimativa.
- `identify.ts`: citações em palavra inteira, fora de links, código e marcadores, e onde cada uma está depois que o texto muda.

| Item | Nova rodada |
|---|---|
| Pendente sem edição | Acompanha a versão nova; se sumiu das fontes, sai |
| Pendente editado | Mantém o texto do mestre e mostra a novidade ao lado; se sumiu, fica com aviso |
| Aprovado | Ganha `update` só com os campos que mudaram. Dispensada, a mesma sugestão não volta |
| Rejeitado ou bloqueado | Não muda |

## Geração (`server/structure/`)

- Etapas: `read` (blocos de 24 mil caracteres) → `survey` e `unify` (só quando os fatos não cabem num pedido) → `foundation` → `cast` (até
  10 fichas por pedido) → `outline` → `milestones` (3 capítulos por pedido, em série) → `cover` (só se faltar alguém) → `check`. Só com a
  ideia, começa em `foundation`. A gravação é uma só, no fim da rodada, sobre os itens como estão
  naquele momento.
- Precedência: ideia e regras da casa → contradição ou conflito já decidido → prioridade do material → notas antes dos demais no
  empate. As contradições achadas aparecem com os dois lados; trocar de lado vale na próxima rodada. A lista não promete ser completa.
- Liberdade: **Fiel** só aceita o que tem fonte, e o servidor descarta o resto. **Equilibrada** é o padrão. **Livre** inventa à vontade,
  sempre marcado. Fiel exige material.
- No modo Fiel, citar um fato que existe não basta. Depois de cada resposta, outro pedido (etapa `check`, até 40 trechos) compara os
  trechos com o **texto da própria fonte** em volta da citação; o que ele não confirmar sai, antes de alimentar a etapa seguinte. É outra
  leitura da IA, não uma prova. Os dois lados de uma contradição passam por ela antes de aparecer, e os que o mestre já trocou são
  conferidos de novo antes de orientar a rodada (`standing`), com o texto do lugar que o link deles abre (`passageAt`), também
  depois de o material ser juntado a outro: o fato lido também pode não dizer o que a citação dele diz. Custa mais chamadas, e a estimativa já conta com elas. Títulos e nomes não passam por essa conferência.
- Um marco só pode exigir marcos anteriores. Página não lida vira aviso, sem parar o resto.
- Fila no Mongo com posse de 60 s (`worker.ts`). Toda gravação passa por `commit`, condicionada à posse e à geração. Antes de cada
  chamada paga o servidor reconfere vínculo, campanha ativa e agente ligado. A espera entre tentativas cresce, e só falhas
  **seguidas** param a rodada.
- Retomada (`recovery.ts`): na subida, na leitura da tela (15 s) e na rotina `campaign-structure-recovery`. Ela também termina de ligar
  as fichas de uma aprovação interrompida.
- O material entra delimitado como dado, sem ferramentas, e a resposta passa por Zod. O agente é o "Estruturador de campanhas"
  (Integrações › Agentes), que não aceita o OpenCode.
- Todo texto da IA é uma lista de trechos, **menos `steps` e `reward` das missões**, que são texto simples. O pedido diz isso com exemplo
  (`QUEST_TEXTS`, comum aos capítulos), mas a leitura aceita também trecho ou lista (`sheetShape`): `sheetContent` junta os pedaços, respeita
  os limites e, no modo Fiel, tira o que vier marcado como inventado. Esses campos não têm origem nem passam pela etapa `check`.
- **Mudar o texto de um pedido muda a chave das respostas guardadas** (`stageId`) e faria pagar tudo de novo. Guarde as instruções
  anteriores, letra por letra, em `StageRequest.earlier` (como `castInstructionsBefore`), com o hash fixo no teste. Um texto comum como
  `SEGMENTS` afeta todas as etapas: prefira mudar só o da etapa. Se a forma da resposta mudar, o esquema novo precisa ler a antiga.

## Tamanho dos pedidos (DND-161)

**O limite vale por pedido, nunca para o total.** O que não cabe vira mais pedidos; nenhum fato sai por falta de espaço. Vale também para
os [capítulos](campaign-chapters.md) e as [sessões](campaign-sessions.md). O [histórico](campaign-history.md) ainda usa o corte antigo
(`fitFacts`).

- `capacity.ts`: o orçamento sai da janela do modelo (`structurerWindow`; sem essa informação, 64 mil tokens), menos a reserva da resposta. Há um teto:
  120 mil caracteres e 250 fatos por pedido grande, 45 mil num menor. Ele fica gravado na rodada (`budget`) para a retomada dividir igual, e só é refeito
  se o provedor, o modelo ou o limite de resposta mudar. `payStage` não envia pedido maior que o orçamento: se ele é `divisible`,
  vai para a divisão; senão, a rodada para com `size`. Vale também para o bloco de leitura.
- `split.ts`: `partition` agrupa na ordem das fontes. `condense` devolve os fatos intactos quando cabem; senão, cada grupo vira linhas com os códigos `E…` de
  origem, e o servidor confere se todos voltaram. O que faltar é pedido de novo e, se persistir, segue inteiro. `complete` continua a lista que veio
  no máximo do pedido, contando também os itens repetidos da resposta. `divide` refaz em metades o que não coube na ida ou na volta. `inSlices` faz isso
  com uma resposta de várias listas: primeiro por campos, num campo só por fatos e, com um fato só, por partes da lista (`Portion`): poucos
  itens por pedido e, se nem um item couber, um item em pedaços, juntados pelo servidor. Um texto que veio em pedaços junta todos, cada um com
  a origem dele. Só acaba quando um pedido não traz nada novo; não há teto de pedidos enquanto houver novidade. O que já foi escrito vai no pedido
  seguinte só até onde couber (`recent`): das entradas antigas fica o começo ou a contagem, e a última diz de onde continuar.
  Se a IA repetir algo que ficou fora do pedido, isso **não** encerra a lista: a entrada passa a aparecer inteira (`recall`) e o pedido é refeito. Só a
  resposta vazia, ou com o que ela já via, quer dizer que acabou. Repetir é ser igual pela mesma regra da continuação, não ter o mesmo nome. Se as repetições não couberem todas, a rodada para com `size`.
- Continuação só descarta o que é igual em nome **e em fatos** (`sameMember`). Homônimo com outros fatos vai para a união.
- Resposta cortada pelo provedor (`finishReason: "length"`) nunca é aproveitada. Ela, ou o segundo tempo esgotado no mesmo pedido, marca o pedido
  como recusado em `campaign_structure_stages`: a retomada vai direto às metades.
- `survey.ts`: cada parte lista as entidades, um resumo e as contradições; depois os nomes repetidos são unidos. Certeza une e guarda os outros nomes
  como apelidos. **Na dúvida, ficam as duas fichas**, mesmo que um terceiro nome combine com ambas, e o mestre responde em Decisões; a resposta vale nas próximas rodadas.
  A lista que não cabe num pedido é comparada por pares de grupos, e `planCalls` usa a mesma conta.
- Ao refazer um item, os fatos de onde o texto saiu vão inteiros (`behind`, pela citação guardada), mesmo que não digam o nome dele.
- Trecho acima de 3 mil caracteres vira dois com as mesmas origens, e a ficha longa demais continua em outra, ligada à primeira.
- **`readInstructions`, `readPrompt`, `BLOCK` e `PASSAGE` não podem mudar**: um teste fixa o hash. A leitura que veio com 80 fatos ou mais recebe só um
  complemento, com chave própria (`paid.ts`). A resposta é guardada bruta, então o que a IA mandou além do pedido é recuperado sem custo.
  Na continuação, só é repetido o mesmo fato citado no mesmo lugar da fonte: outra citação dele é outra origem, e fica.
- **Lista ou texto do esquema não corta em silêncio.** Ao criar um máximo novo, diga o que acontece com o excedente: continuação, outro item ou outro campo.

### Cobertura

- NPC, facção, local, item e missão citados pelo nome precisam ter ficha ou aparecer no texto de outra. A resposta declara o que incorporou
  (`holds`), mas **declarar não basta**, nem citar o código do fato: o trecho precisa dizer o nome. A conta final é feita sobre os itens já
  mesclados (`settle`, dentro da transação), então texto novo que não entrou num item bloqueado não conta.
- O que falta é pedido até duas vezes (`cover`). O que persistir aparece em Decisões, com o que foi lido e a fonte: **Incluir na proposta** cria a ficha com os
  fatos, sem chamar a IA; **Dispensar** é lembrado nas próximas rodadas. No modo Fiel, o fato lido passa pela conferência antes de virar
  ficha; o que ela recusa fica em `unchecked`, à vista e fora da ficha. Item rejeitado conta como decidido.
- `trimmed` só existe em propostas de antes da DND-161; as novas gravam zero.

## One-shot (DND-169)

A aventura é proposta para o tempo do grupo. **A IA só estima minutos; quem soma, compara e sugere saídas é `format/budget.ts`**, igual no
servidor e na tela.

| Regra | Como |
|---|---|
| Folga | 10% de cada sessão, em passos de 5 min. Em 4 h: 25 min de folga e 3 h 35 de conteúdo |
| O que conta | Só o **essencial** pode passar do tempo. O "Se der tempo" aparece à parte. Item rejeitado ou reservado não ocupa tempo |
| Situação | `over` passa, `spare` usa menos de 75%, `incomplete` falta estimar algo, `unknown` falta a duração ou o número de sessões, `fits` cabe |
| "Não sei" | Nunca vira horas. A tela mostra curta, média ou longa e diz que não dá para saber se cabe |
| Não cabe | `timeOptions`: mais sessões, sessão mais longa ou escolher o que reservar. **É aviso: não impede aprovar** e nada muda sem o clique |

- O tempo é fixado em `config.oneShot` quando a rodada começa, lido da campanha no servidor. Continuar depois de uma falha repete os mesmos
  pedidos. Mudar o tempo depois grava `time`, que vale para a conta e para refazer um item, sem nova rodada.
- **A leitura dos materiais é inteira e não sabe do tempo.** Ele entra no primeiro pedido que junta a ideia e os fatos.
- Os pedidos são os convencionais com um acréscimo no fim (`server/structure/one-shot.ts`) e `<mesa>` na frente. As formas de resposta são à parte
  (`ONE_SHOT_SHAPES`). **Uma campanha convencional envia os mesmos pedidos de antes, letra por letra**: `conventional.test.ts` compara o hash.
- Marco: `time` (`minutes`, `required`, `beat`). Abertura, clímax e conclusão são sempre essenciais, e aquilo de que o essencial depende também
  (`promoted`). Desfecho: `outcome` (vitória, sucesso parcial, derrota). Campos ausentes na convencional e nas propostas antigas.
- `cuts`: o que a fonte tem e não entrou inteiro. `condensed` e `reserved` vêm da IA, com motivo, e só valem se apontarem um fato lido. Dois cortes com
  o mesmo nome só se juntam quando citam um fato em comum; senão, cada um guarda a sua fonte. `unused` é
  do servidor: acontecimentos e missões que a proposta não cita nem explica.
- Modo Fiel: traz todo o indispensável, mesmo que passe do tempo, e não inventa clímax nem desfecho. A tela diz "A fonte não traz".
- Nova rodada: mudar só minutos ou prioridade não vira "atualização sugerida".
- Comandos sem IA: `estimate`, `reserve`, `restore` e `retime`. `restore` de um trecho cortado cria um marco pendente antes do clímax.

## Homônimos

Um único registro com o mesmo nome e do mesmo tipo vincula sozinho (NPC também combina com personagem). Havendo mais de um, ou duas
pessoas com o mesmo nome na proposta, `target` fica `null` e o mestre escolhe. `settleItem` refaz a conta em toda leitura e na
aprovação: um registro criado no meio do caminho também pede decisão, inclusive quando a ficha já tinha um vínculo automático. Só a
escolha do mestre (`picked`) resiste a um homônimo novo. Só o que depende da ficha indefinida fica bloqueado.

## Aprovação (`approve.ts`)

1. Confere a revisão e se a lista calculada é **exatamente** a que o mestre viu; senão, 409. Ensaia a aprovação inteira sem gravar
   (`rehearse`): texto que não cabe é recusado aqui, com tudo ainda editável.
2. Cria as fichas em lotes de 10, como entradas do diário "Só mestre" e ainda não acontecidas. Links e relações entram numa segunda passada,
   quando todas existem.
3. Muda o plano por `applyPlan` numa transação só, com cópia automática antes. Capítulos e marcos entram como "Preparado"; se o mestre
   trocar depois, uma atualização não desfaz.

- Entre as etapas, cada item precisa continuar como estava na confirmação (`requireConfirmed`). Se outra janela mexeu num que ainda não
  entrou, é 409: o que já entrou fica, e a versão nova pede outra confirmação.
- Ficha já criada que deixa de caber (o mestre escreveu nela no meio) volta a pendente, sem segurar as outras. O plano da mesma
  aprovação espera por ela.
- Quem já estava aprovado ganha link para o que entrou depois (`applied.relink`, e a história no plano). Esse link é **opcional**: se não
  couber, o nome continua em texto e nada muda no que já estava aprovado.
- Cada lote grava a sua auditoria **na mesma transação**, com o id da operação: uma aprovação parcial também deixa rastro.
- Ficha que já existia só **recebe acréscimo**: texto no fim e campos vazios preenchidos. Numa entrada que os jogadores
  veem, a aprovação vale na hora para eles, pela mesma limpeza de segredos (`review: true`, DND-153); se ela já estava pendente, só o trecho
  aprovado chega a eles e o resto espera o mestre salvar. Motivação que não cabe no campo vai para o texto como bloco `[!segredo]`, a menos
  que o mestre tenha compartilhado o campo.
  Apelido vindo da proposta nasce secreto.
- Item já vivido, ou o do "Agora", não muda por sugestão (409 `PLAN_LIVED`), nem quando o destino de uma alternativa dele é aprovado
  depois.
- Interrompida, basta aprovar de novo: o que entrou não se repete.
- "Concluir revisão" guarda o plano original, se ainda não houver um, mesmo que ele só tenha a história.
- Restaurar uma versão desfaz o plano, **não** as fichas: excluí-las do mundo é manual.

## Identificar nomes

Botão no editor do diário, só para o mestre, e oferta depois de colar um texto longo. Os nomes conhecidos saem na hora, sem IA; o agente acha o resto em segundo plano
(origem de consumo própria, `campaign-entity-linking`, fora do gasto da proposta). Nada muda até o mestre escolher, link existente não é
tocado e só entra o trecho que continua igual no texto de agora. Com mais de um registro possível, **cada citação é uma decisão**, mostrada
com o que vem antes e depois dela; se o texto mudou e já não dá para saber qual é, ela fica como texto. A vizinhança só
serve para achá-la de novo se for única agora e também no texto inteiro de quando a análise foi pedida (`locatePlace`). Na ficha da própria pessoa, o nome dela não é ligado sozinho a um homônimo.

## Acesso e sigilo

- Sem chave nova no Perfix: `campaigns.play` + vínculo ativo + propriedade, em toda chamada. O curinga `*` não dá acesso, simulação
  recebe 404 e campanha arquivada é só consulta.
- `campaigns.structure.changed` vai só ao mestre e leva só o `campaignId`. Logs e a auditoria (`EstruturaCampanha`) têm ação e
  contagens, nunca ideia, textos ou nomes. Falhas usam os motivos fixos de `STRUCTURE_FAILURES`.
- O gasto aparece em três contas: campanha, rodada atual e cada etapa da rodada. A rodada e a etapa vão na chave do registro de consumo
  (`structure:<campanha>:<rodada>:<etapa>:…`), que `costOf` lê de volta: **não mude um lado sem o outro**.
- A estimativa conta os pedidos extras do tamanho dos materiais (`estimate.ts`): usa os fatos já lidos e, em bloco não lido, a média de 35.
  O elenco sai dos nomes já lidos, contados em cada parte em que aparecem; a proporção de uma ficha a cada oito fatos vale só para o que falta ler.
- Cada rodada concluída deixa um registro no `logger`, só com contagens: fatos, partes, fichas, pendências, duração, chamadas e custo.
- Sem base de preço, a estimativa e o gasto são `null` e a tela diz que não há como calcular. **Nunca zero.**

## API (`/api/campaigns/[id]/structure/[[...path]]` → `server/structure/route.ts`)

`GET /` e `GET identify/:id`. `POST estimate`, `start`, `retry`, `cancel`, `commands` (editar, reverter, rejeitar, reabrir, bloquear,
escolher registro, dispensar atualização, trocar contradição, incluir ou dispensar o que faltou, dizer se duas fichas são a mesma e, na one-shot, `estimate`, `reserve`, `restore` e `retime`), `items/:id/redo`, `approve`, `finish` e `identify`. As escritas levam
`If-Match` (0 quando ainda não há proposta), menos `estimate`, `cancel` e `identify`.

## Tela (`components/preparation/structure/`)

- Configurar → andamento → revisão nas abas História, Linha do tempo, Elenco e Decisões. O mapa e a lista são os da linha do tempo, sem as
  ações de edição (`structure/view.ts` converte a proposta).
- Numa one-shot, a primeira configuração vem com 1 capítulo e o nível previsto na
  [campanha](campaigns.md#formato-e-previsto-para-o-jogo-dnd-167). Nada é enviado sem o mestre pedir. O tempo de jogo fica à vista, fora de
  "Mais opções", e na revisão o painel "Duração da aventura" (`preparation/budget/`) abre a aba Linha do tempo. A soma se refaz na tela a cada mudança.
- URL: `aba` e `proposta` (`world/links.ts`). Um material aberto pela origem leva `volta=proposta`, e o botão de voltar cai no mesmo item.
- Texto não salvo segura o fechamento (`PreparationCloseGuard`). Se o item mudou em outra janela, o primeiro salvar é recusado com aviso.

## Testes

`tests/backend/campaigns/structure/` (`rules.test.ts`, `server.test.ts`, `one-shot.test.ts`, `conventional.test.ts` e `all-facts.test.ts`, com o livro grande de `big.ts`; a IA simulada em `mocks.ts` lê os códigos do próprio pedido),
`tests/backend/ai/campaign-structurer.test.ts`, `tests/frontend/campaigns/structure/` e `tests/frontend/campaigns/journal/editor.test.tsx`.
Roteiro manual em [validação da DND-128](../../docs/campaigns/validacao-dnd-128.md).
