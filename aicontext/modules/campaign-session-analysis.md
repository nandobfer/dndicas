# Módulo: Análise e revisão das sessões (DND-103, DND-132)

Depois da [transcrição](campaign-recordings.md) ou do [encerramento da partida](campaign-shield.md#encerrar-e-registrar-dnd-132), a IA resume a sessão, analisa personagens e combates, sugere feitos,
ilustra destaques e propõe mudanças no [diário](campaign-journal.md). Tudo nasce **rascunho e "Só mestre"**: nada chega aos
jogadores sem aprovação e publicação. Página: `/campanhas/[id]/sessoes/[recordingId]/analise`.

## Uma análise por partida (DND-132)

- `server/analysis/source.ts` é a única porta de leitura: uma partida, com nenhuma ou várias gravações, ou uma gravação solta. Não leia
  `campaign_recording_sessions` direto nas etapas. Onde o código e a rota dizem `recordingId`/`rid`, leia "id da análise".
- O id é o da análise que uma gravação da partida já tinha; senão, o da primeira gravação; senão, o da partida. Fixado em
  `play.analysisId`, não muda. `canonicalId` leva as outras gravações da partida à mesma revisão.
- A partida entra na fila (`queuePlayAnalysis`) ao ser encerrada e quando nenhuma gravação dela espera transcrição. Até lá a pendência fica
  em `play.analyze` e `recoverAnalyses` a retoma. Sem fala nem texto do mestre, a análise fica `disabled`: a revisão abre e aceita fatos à mão.
- Partida reconstruída do [histórico](campaign-history.md) (`origin: "import"`) **só entra na fila quando o mestre pede** "Analisar esta sessão"
  (`awaitsRequest`), nem corrigir o resumo a coloca lá. A data dela pode ser incerta: mostre-a com `playDate`/`playOf` (`play/when.ts`).

### O que comprova e o que só dá contexto

| Fonte | Comprova um fato? | Onde é lida |
|---|---|---|
| Narração do mestre e fatos da mesa | sim | todas as etapas |
| Fala de jogador | não: vira intenção ou hipótese | todas as etapas |
| Resumo do mestre e fatos do Escudo | sim | `digest:w<n>`, e dali em todas as etapas |
| Anotação do Escudo ou nota do diário escolhida | **não** | `digest:n<n>` e só `wiki:*`, com o alerta `private` |
| Roteiro e marcos do plano | **não** | só `plan` |

`loadWritten` devolve `proven` e `context` separados para que a anotação privada nunca chegue a resumo, análise, feitos ou ilustrações.
A nota compartilhada por um jogador é conferida de novo a cada leitura: se ele deixou de compartilhar ou saiu, não é usada. Roteiro
e contexto nunca entram em texto que pode ser publicado. Evidência leva `from` e `ref`, que só o mestre recebe.

## Acesso

- Sem chave nova no Perfix: `campaigns.play` + vínculo ativo, por `authorizeCall`. Revisar, reprocessar, ilustrar e
  publicar exigem o dono validado no servidor; o curinga `*` não dá poder de mestre.
- O jogador lê só a versão publicada, item a item (`party` ou `members` com o seu id). Vale mesmo com a gravação privada:
  nesse caso as evidências saem só com o instante, sem link para o áudio nem id da fala. Sem nada para ele, numa gravação privada, a resposta é 404.
- Etapas, códigos de falha, custos, alertas, propostas e textos da máquina só existem no DTO do mestre (`server/analysis/dto.ts`,
  campo a campo). O jogador nunca recebe o andamento nem o motivo de uma falha.
- Sair ou ser removido da campanha tira o membro da visibilidade dos itens e das versões, como no diário.

## Dados

- `models/combat-facts.ts` (`campaign_combat_facts`): início, fim, rodadas e PV antes/depois, gravados na transação de quem
  muda a vida (combate, personagem e NPC). A luta é zerada ao encerrar, então este é o único histórico. O atacante não é
  registrado: existe dano **sofrido**, nunca causado. Sessões anteriores a esta entrega não têm esses fatos.
- `models/session-analysis.ts`: `campaign_session_analyses` (`_id` = gravação; `status`, `revision`, `generation`, `stale`,
  `incomplete`, `published`), `…_analysis_stages` (`<sessão>:<etapa>`, com tentativas, `inputHash`, saída, modelo e consumo),
  `…_analysis_items` (`machine` nunca reescrito pelo mestre, `edit`, `evidence`, `visibility`, `fingerprint` único por
  sessão e grupo) e `…_analysis_versions` (snapshot por publicação, única fonte dos jogadores e do agente).

## Worker (`server/analysis/worker.ts`)

- Gatilho: a transcrição encerrada grava a pendência `analyze` na mesma escrita, e `queueAnalysis` a consome numa transação.
  `recoverAnalyses` retoma na subida e no cron. Com o início automático desligado, a análise fica `disabled` até o mestre
  clicar.
- Etapas: `facts` (sem IA), `digest:<n>` (janelas de 24 mil caracteres), `recap`, `points`, `analysis`, `feats`, `highlights`,
  `wiki:<grupo>`, `plan`, `state` e `image:<destaque>`. `wiki:findings` propõe pistas e segredos revelados. Posse da sessão de 60 s renovada a cada 15 s; resultado, itens e conclusão da etapa
  saem na mesma transação condicionada à posse.
- Falha de uma etapa não derruba as outras: a análise termina `partial`, e "Tentar de novo" refaz o que falhou e reabre o que
  usa o resultado (o resumo reabre `highlights` e `wiki:story`; entrada igual não volta à IA). Sem
  transcrição, os dados da mesa e os feitos objetivos ainda saem. O mestre vê só códigos fixos (`analysisFailures`).
- Etapa com o mesmo `inputHash` não chama a IA de novo. Corrigir uma fala depois da análise marca `stale`; só o mestre
  decide reprocessar, e apenas as janelas alteradas e o que depende delas voltam à IA.
- `saveItems` nunca reescreve nem apaga o que o mestre editou, aprovou, rejeitou ou ilustrou.
- Queda entre a resposta do provedor e a gravação pode repetir (e cobrar) aquela chamada uma vez; nada fica duplicado.

## Fidelidade

- A transcrição entra como dado, uma linha por registro, sem ferramentas, `masterNotes` nem fichas. A etapa `wiki` recebe
  também o texto atual das entradas do diário que a sessão citou, inclusive as que só ele vê: a resposta só vira proposta do mestre.
- Relação proposta leva a natureza em `type` (DND-139), opcional: ausente, nula ou desconhecida vira "Sem natureza definida" e nunca
  invalida a etapa. Veja a [rede](campaign-network.md).
- O papel de quem fala vem da atribuição (`roleOf`). Todo item tem natureza: `ocorreu`, `intencao`, `hipotese` ou `fora`. O
  servidor só mantém `ocorreu` quando **todas** as citações são narração do mestre ou fato da mesa: um item que junta a
  narração com a fala de um jogador é rebaixado inteiro. Por isso a leitura pede uma afirmação por item.
- O resumo (`recap`) recebe só o que `ocorreu`, e cada parágrafo cita os seus fatos: sem citação, ou com código que não
  existe, ele sai; sem nenhum, a resposta é recusada. Se algum saiu, o título do modelo também sai e vira "Sessão de
  <data e hora>". Título e resumo viram o capítulo proposto ao diário.
  Planos, hipóteses e demais pontos saem de `points`, cada um com a sua natureza.
- O modelo cita códigos curtos (`L12`), que o servidor converte em fala e instante; código inexistente é descartado e item sem
  evidência leva o alerta. Do NPC, a vida nunca sai em números.
- Feitos objetivos (`analysis/feats.ts`, puro): só jogadores, só dentro dos intervalos gravados, empates compartilhados e
  mínimo para concorrer. Os narrativos levam o selo "Sugerido pela IA".

## Ilustrações

- Tipo `scene` na fila de imagens da campanha (`server/media/generations.ts`), só do mestre, com o consumo dela e sem cota interna (DND-156). A
  operação `analysis:<sessão>:<destaque>:<geração>` é fixa: retomar encontra o mesmo job.
- Falha antes do envio ao provedor repete sozinha; depois do envio, só com clique (pode ter sido cobrada). A
  recusa por limite do provedor tem mensagem própria. Nenhuma falha de imagem segura a revisão.
- Referências: retratos ativos e imagens de Locais, pelo nome exato; nome repetido fica de fora. O jogador só abre o arquivo
  de um destaque publicado que ele vê.

## Propostas para o diário

- O modelo escolhe um registro existente ou "novo"; o servidor (`analysis/matching.ts`) só aceita a escolha se o nome a
  sustenta e não há outro tão provável. Na dúvida, `ambiguous`: o mestre escolhe.
- A comparação usa o diário de agora: `divergent` (contradição), `changed` (a entrada mudou depois da proposta). Aprovar com
  a entrada em outra revisão responde 409.
- Aprovar grava a entrada (acréscimo por padrão) pelas mesmas funções do diário (`createEntryIn`, `updateEntryIn`), e
  [salvar já vale](campaign-journal.md#salvar-já-vale-dnd-153) para quem a vê: se não for "Só mestre", a tela confirma antes, dizendo quem vê. O
  resultado fica na operação (`events.entry`), e repeti-la o devolve sem gravar de novo. `publish` e `warning` só existem nas de antes da DND-153.
- Capítulo, acontecimento e item com cronologia aprovados nascem marcados "Já aconteceu na história".
- Apelidos: o secreto existe só no texto do mestre; na cópia dos jogadores, sai da lista, da busca e do texto (`[oculto]`).

## Revisão e publicação

- `server/analysis/review.ts`: editar, restaurar, aprovar, rejeitar, reabrir, retirar e definir quem vê, com a revisão de cada item e
  UUID de operação idempotente.
- A aba **Revisão** reúne tudo em cinco grupos (`analysis/review-groups.ts`): História, Roteiro, Mundo, Situação atual e Fora da história.
  "Isto aconteceu" leva um item de fora para a história, e `fact` cria um fato que nenhuma fonte trouxe.
- **Em conjunto** (`apply-batch.ts`): uma transação e uma operação por item, o diário antes do roteiro. Uma falha não desfaz as outras e
  repetir o pedido só refaz o que ficou. Ficam de fora, com o motivo: itens com alerta de `BLOCKING_ALERTS`, situação atual e
  fora da história. A tela mostra o que muda e quem passa a ler antes de gravar.
- **Roteiro** (`apply-plan.ts`): "Aconteceu" liga o item do plano a uma entrada marcada como acontecida, nova ou existente. Adiada, pulada e
  improviso ficam só na partida. Item previsto sem evidência aparece como "Sem registro", nunca como "não aconteceu". A sessão
  planejada só é dada como vivida se o mestre disse que ela terminou.
- **Situação atual** (`apply-state.ts`): um item por campo, aprovado à parte, vale na hora para o grupo todo e não publica o rascunho dos outros campos.

- Aprovar, rejeitar, reabrir ou retirar refaz a [comparação com o plano](campaign-divergences.md) (DND-133), e o fim da revisão mostra o resumo dela.

### Corrigir e retirar

- Aprovar guarda a **contribuição** (`analysis/contribution.ts`): o trecho exato e o antes/depois de cada campo. "Corrigir" troca só esse trecho,
  sem repetir o texto, mesmo que a proposta tenha substituído o corpo: o que o mestre escreveu em volta fica. "Isto não aconteceu" retira só
  o que o item acrescentou.
- A entrada que nasceu do item só é excluída se o mestre nunca mexeu nela (nem no título, nas etiquetas ou na ficha) e nenhum outro item a
  sustenta. `applied.revision` acompanha as gravações da própria revisão (`saveFields`), que não contam como mudança do mestre.
- Trecho que o mestre mudou no diário: 409, e a tela pergunta se mantém o texto dele ou acrescenta a correção.
- Aprovar uma sessão antiga depois de uma nova não desfaz situação, posse, local, relação nem cronologia que a nova deixou (`later.ts`).
- Proposta que cita alguém ainda sem entrada guarda a ligação em `waiting`; `links.ts` a completa quando a entrada nasce.
- O trecho só é reconhecido se aparece uma única vez e num parágrafo inteiro, como a aprovação o grava (`placeOf`). Além disso, tem de ser
  assim em todas as versões salvas desde a aprovação, e no mesmo lugar (`keptPlace`, usado em `legacy.ts`): se já houve uma cópia, se ele
  sumiu e voltou, se foi para outra seção (o título dela ou o de uma seção que a contém mudou; os títulos são lidos com `parseMarkdown`, então um `#` dentro de código ou citação não conta), se um desses títulos apareceu ou sumiu em outro ponto, se um parágrafo ou título trocou de lado (repetir abaixo o que continua acima, na mesma ordem, não conta), se o parágrafo logo acima mudou, saiu ou se repete no texto ou se falta histórico, o que está lá pode
  ser do mestre. O que a própria revisão gravou em volta não conta: a versão guarda `byReview`. Nada é cortado,
  nem nas épocas: 409 `TEXT_UNKNOWN`, e o mestre decide. Se o trecho não está mais no texto: 409 `TEXT_CHANGED`.
- Itens aprovados antes da DND-132 não têm a contribuição registrada, e a aprovação antiga não mudava o corpo quando o texto já estava lá.
  `legacy.ts` só atribui o trecho ao item quando a entrada nasceu dele ou quando ele faltava na revisão imediatamente anterior à que a
  aprovação gravou (`entry.revision` no evento), e se cada gravação desde então guardou versão. Proximidade no tempo e fonte em comum não bastam. Sem essa prova, o texto pode ser do mestre: 409 `TEXT_UNKNOWN`, e só sai do diário se ele mesmo apagar.
- Toda gravação da revisão passa por `saveFields`, que também atualiza a [época da entrada](campaign-journal.md#na-época--hoje-dnd-132).
  Só a aprovação da proposta comparada com a entrada (`release`) mostra aos jogadores o que estava pendente nela. Ligações completadas,
  roteiro e retirada seguem a DND-153: levam só a própria mudança, e a entrada continua pendente.
- Trocar o roteiro ou dizer se a sessão terminou tira a posse da passada em andamento: ela leu a partida de antes, e o que gravasse seria do outro roteiro.
- O mestre registra um fato mesmo sem nenhum item, sem IA ou com a análise parada: o botão também fica no estado vazio.
  O formulário (`FactDialog`) fica na página, fora das abas e do estado vazio, para a chegada de um resultado não apagar o que ele digita.
- `unpublished` e `secret` avisam que o texto cita um NPC que os jogadores ainda não veem ou um apelido secreto. É aviso, não bloqueio.
- Publicar grava outra versão com o aprovado; editar depois não muda o que está no ar. Trocar quem vê também só vale na
  próxima publicação. Para tirar do ar na hora, use Despublicar.
- Histórico: o mestre abre qualquer versão publicada (`readVersion`), inclusive as retiradas do ar e com a campanha
  arquivada. O jogador só lê a que está no ar. `items` conta o que foi publicado; `seen`, na versão no ar, o que algum
  jogador ainda vê (vínculo, conta ativa e `campaigns.play` de agora), e é o número da confirmação de despublicar.
- Links do diário colados num item saem como texto puro na versão publicada.

## API e avisos

`/api/campaigns/[id]/analysis/[[...path]]`: a raiz lista as sessões publicadas (aba "Sessões" do diário); `[rid]` lê
(`?view=published` mostra ao mestre a versão no ar; `?version=<n>`, uma do histórico); `POST [rid]/{start,retry,reprocess,review,batch,fact,publish,unpublish,image}`;
`GET [rid]/references` e `GET [rid]/images/[item]/[asset]`. Pusher: `CAMPAIGN_EVENTS.analysis` só com ids; o andamento vai
só ao mestre. Na publicação, o jogador que via ou passa a ver algum item recebe só o id da campanha: a gravação pode ser
privada. Auditoria só com ids e o tipo da operação.

## Agente do diário

`list_campaign_sessions` e `get_campaign_session_analysis` (em `server/journal/agent-tools.ts`, sob
`campaigns.journal.agent`) leem só o publicado, inclusive para o mestre, e nunca o que foi aprovado como "Só mestre". Cada
item usado entra em `journalRefs.analyses` como `<sessão>/<item>/<hash do conteúdo>`: despublicar, restringir ou
publicar o item com outro texto redige as respostas que dependiam dele.

## Configuração

Integrações › Agentes › **Análise de sessões** (`session-analysis`, `src/features/ai/session-analysis.ts`). Padrões: início
automático, 3 ilustrações sem clique por sessão, 3 tentativas, 2 análises em paralelo e 180 s por chamada. Origem do consumo:
`campaign-session-analysis`, com `endUser` do dono. As imagens usam o "Gerador de imagens".

## Testes

- `tests/backend/campaigns/analysis/{pipeline,evidence,feats,images,review}.test.ts`, com Mongo em memória (`fixture.ts`) e
  IA, storage e Pusher simulados. `review.test.ts` cobre também as ferramentas do agente. Use `holdAnalysisWorker(true)` e
  chame `sweepAnalyses({ schedule: false })`.
- `tests/backend/campaigns/closing/`: `closing` (fontes, fila e privacidade), `apply` (roteiro, situação, conjunto, correção e retirada) e
  `moments` (épocas).
- `tests/backend/campaigns/combat-facts.test.ts`, `tests/backend/ai/session-analysis.test.ts` e
  `tests/frontend/campaigns/analysis/*.test.tsx`.
- Roteiro manual: [validação da DND-103](../../docs/campaigns/validacao-dnd-103.md) e [da DND-132](../../docs/campaigns/validacao-dnd-132.md).

## Rolagens restritas (DND-104)

`server/analysis/facts.ts` lê `campaign_dice_rolls` com `publicRolls` (`server/dice-access.ts`). Rolagens secretas e privadas e testes às cegas não entram em feitos, resumo, prompts nem propostas ao Diário, nem na versão do mestre: o texto publicado parte do mesmo rascunho. O que for dito em voz alta continua na transcrição.
