# Módulo: Estruturação da campanha (DND-128)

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
- `identify.ts`: citações em palavra inteira, fora de links, código e marcadores, e onde cada uma está depois que o texto muda.

| Item | Nova rodada |
|---|---|
| Pendente sem edição | Acompanha a versão nova; se sumiu das fontes, sai |
| Pendente editado | Mantém o texto do mestre e mostra a novidade ao lado; se sumiu, fica com aviso |
| Aprovado | Ganha `update` só com os campos que mudaram. Dispensada, a mesma sugestão não volta |
| Rejeitado ou bloqueado | Não muda |

## Geração (`server/structure/`)

- Etapas: `read` (blocos de 24 mil caracteres) → `foundation` → `cast` (10 fichas por pedido) → `outline` → `milestones` (3 capítulos por
  pedido, em série) → `check`. Só com a ideia, começa em `foundation`. A gravação é uma só, no fim da rodada, sobre os itens como estão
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
- Um marco só pode exigir marcos anteriores. Página não lida e fato que não coube viram aviso, sem parar o resto.
- Fila no Mongo com posse de 60 s (`worker.ts`). Toda gravação passa por `commit`, condicionada à posse e à geração. Antes de cada
  chamada paga o servidor reconfere vínculo, campanha ativa e agente ligado. A espera entre tentativas cresce, e só falhas
  **seguidas** param a rodada.
- Retomada (`recovery.ts`): na subida, na leitura da tela (15 s) e na rotina `campaign-structure-recovery`. Ela também termina de ligar
  as fichas de uma aprovação interrompida.
- O material entra delimitado como dado, sem ferramentas, e a resposta passa por Zod. O agente é o "Estruturador de campanhas"
  (Integrações › Agentes), que não aceita o OpenCode.
- Todo texto da IA é uma lista de trechos, **menos `steps` e `reward` das missões**, que são texto simples. O pedido diz isso com exemplo
  (`QUEST_TEXTS`, comum aos capítulos), mas a leitura aceita também trecho ou lista (`sheetShape`): `sheetContent` junta os pedaços, corta
  nos limites e, no modo Fiel, tira o que vier marcado como inventado. Esses campos não têm origem nem passam pela etapa `check`.
- **Mudar o texto de um pedido muda a chave das respostas guardadas** (`stageId`) e faria pagar tudo de novo. Guarde as instruções
  anteriores, letra por letra, em `StageRequest.earlier` (como `castInstructionsBefore`), com o hash fixo no teste. Um texto comum como
  `SEGMENTS` afeta todas as etapas: prefira mudar só o da etapa. Se a forma da resposta mudar, o esquema novo precisa ler a antiga.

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
- Sem base de preço, a estimativa e o gasto são `null` e a tela diz que não há como calcular. **Nunca zero.**

## API (`/api/campaigns/[id]/structure/[[...path]]` → `server/structure/route.ts`)

`GET /` e `GET identify/:id`. `POST estimate`, `start`, `retry`, `cancel`, `commands` (editar, reverter, rejeitar, reabrir, bloquear,
escolher registro, dispensar atualização, trocar contradição), `items/:id/redo`, `approve`, `finish` e `identify`. As escritas levam
`If-Match` (0 quando ainda não há proposta), menos `estimate`, `cancel` e `identify`.

## Tela (`components/preparation/structure/`)

- Configurar → andamento → revisão nas abas História, Linha do tempo, Elenco e Decisões. O mapa e a lista são os da linha do tempo, sem as
  ações de edição (`structure/view.ts` converte a proposta).
- URL: `aba` e `proposta` (`world/links.ts`). Um material aberto pela origem leva `volta=proposta`, e o botão de voltar cai no mesmo item.
- Texto não salvo segura o fechamento (`PreparationCloseGuard`). Se o item mudou em outra janela, o primeiro salvar é recusado com aviso.

## Testes

`tests/backend/campaigns/structure/` (`rules.test.ts`, `server.test.ts`; a IA simulada em `mocks.ts` lê os códigos do próprio pedido),
`tests/backend/ai/campaign-structurer.test.ts`, `tests/frontend/campaigns/structure/` e `tests/frontend/campaigns/journal/editor.test.tsx`.
Roteiro manual em [validação da DND-128](../../docs/campaigns/validacao-dnd-128.md).
