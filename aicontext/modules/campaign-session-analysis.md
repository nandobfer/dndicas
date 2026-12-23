# Módulo: Análise das sessões gravadas (DND-103)

Depois da [transcrição](campaign-recordings.md), a IA resume a sessão, analisa personagens e combates, sugere feitos,
ilustra destaques e propõe mudanças no [diário](campaign-journal.md). Tudo nasce **rascunho e "Só mestre"**: nada chega aos
jogadores sem aprovação e publicação. Página: `/campanhas/[id]/sessoes/[recordingId]/analise`.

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
  `wiki:<grupo>` e `image:<destaque>`. Posse da sessão de 60 s renovada a cada 15 s; resultado, itens e conclusão da etapa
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

- Tipo `scene` na fila de imagens da campanha (`server/media/generations.ts`), só do mestre, com a cota e o consumo dela. A
  operação `analysis:<sessão>:<destaque>:<geração>` é fixa: retomar encontra o mesmo job.
- Falha antes do envio ao provedor repete sozinha; depois do envio, só com clique (pode ter sido cobrada). Sem cota, a
  imagem aguarda e não segura a revisão.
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

- `server/analysis/review.ts`: editar, restaurar, aprovar, rejeitar, reabrir e definir quem vê, com a revisão de cada item e
  UUID de operação idempotente. Vários itens de uma vez, exceto as propostas, aprovadas uma a uma.
- `unpublished` e `secret` avisam que o texto cita um NPC que os jogadores ainda não veem ou um apelido secreto. É aviso, não bloqueio.
- Publicar grava outra versão com o aprovado; editar depois não muda o que está no ar. Trocar quem vê também só vale na
  próxima publicação. Para tirar do ar na hora, use Despublicar.
- Histórico: o mestre abre qualquer versão publicada (`readVersion`), inclusive as retiradas do ar e com a campanha
  arquivada. O jogador só lê a que está no ar. `items` conta o que foi publicado; `seen`, na versão no ar, o que algum
  jogador ainda vê (vínculo, conta ativa e `campaigns.play` de agora), e é o número da confirmação de despublicar.
- Links do diário colados num item saem como texto puro na versão publicada.

## API e avisos

`/api/campaigns/[id]/analysis/[[...path]]`: a raiz lista as sessões publicadas (aba "Sessões" do diário); `[rid]` lê
(`?view=published` mostra ao mestre a versão no ar; `?version=<n>`, uma do histórico); `POST [rid]/{start,retry,reprocess,review,publish,unpublish,image}`;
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
- `tests/backend/campaigns/combat-facts.test.ts`, `tests/backend/ai/session-analysis.test.ts` e
  `tests/frontend/campaigns/analysis/*.test.tsx`.
- Roteiro manual: [validação da DND-103](../../docs/campaigns/validacao-dnd-103.md).

## Rolagens restritas (DND-104)

`server/analysis/facts.ts` lê `campaign_dice_rolls` com `publicRolls` (`server/dice-access.ts`). Rolagens secretas e privadas e testes às cegas não entram em feitos, resumo, prompts nem propostas ao Diário, nem na versão do mestre: o texto publicado parte do mesmo rascunho. O que for dito em voz alta continua na transcrição.
