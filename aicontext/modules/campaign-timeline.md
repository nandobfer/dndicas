# Módulo: Linha do tempo da campanha (DND-126, DND-149)

Área "Linha do tempo" da [central de preparação](campaign-preparation.md): o roteiro que o mestre planeja, com capítulos, sessões,
cenas, acontecimentos e marcos, num mapa com zoom semântico, numa linha com ramificações e numa lista equivalente. Só o mestre vê. A geração por IA é da
[estruturação](campaign-structure.md) (DND-128) e da [preparação de capítulos](campaign-chapters.md) (DND-129); a comparação entre plano e história é das
[divergências](campaign-divergences.md) (DND-133), e a revisão dos ajustes, em [ajustes da preparação](campaign-reconcile.md) (DND-134).

## Dados

- `campaign_plans`: **um documento por campanha** (`nodes`, `paths`, `arcs`, `story`, `currentNodeId`, `revision`), para que mover ou reunir
  caminhos valha inteiro ou não valha nada. `campaign_plan_versions`: cópias do conteúdo.
- NPC, local, pista e acontecimento do mundo **nunca são copiados**: entram pelo `_id` da entrada do [diário](campaign-journal.md)
  (`involved`, `entryIds` das cláusulas do marco, `entryId`). Cena da mesa e imagem da biblioteca entram por `sceneId` e `imageId`.
- O `id` de um item (UUID do cliente) é permanente: sobrevive a mover, renomear e restaurar.
- `story` (DND-128): sinopse, premissa, contexto, tom, conflito e desfechos, com menções do diário, editada por `set-story`. O capítulo tem
  `levels` (faixa de níveis). Plano e versão de antes não têm os campos: são completados na leitura (`contentOf`), sem migração.
- `brief` no capítulo e `session` na sessão (DND-129): o capítulo aprofundado e o tempo previsto, com o que a sessão cobre. Também são
  completados na leitura. `pacing` (duração e ritmo preferidos) fica no documento, fora do conteúdo versionado, assim como `houseRules`.
- `arcs`: além de nome, cor e resumo, cada arco pode guardar a intenção dele (DND-141). `arc-update` mescla os campos. Ver [arcos, tempo e relógios](campaign-arcs.md).
- O que está escrito em cada cena fica na [preparação de sessões](campaign-sessions.md) (DND-130) e segue a cena pelo id. `storePlan` junta os
  roteiros quando duas sessões são unidas.
- Hierarquia em `PLAN_PARENTS`, limites em `PLAN_LIMITS` (`plan/constants.ts`).

## Uma regra só para a tela e o servidor

`plan/` é puro, sem React nem banco. `applyPlan(conteúdo, comandos)` (`plan/commands.ts`) é a única forma de mudar o plano: a tela a
usa para mostrar o resultado na hora e o servidor, para gravar. Regra nova de edição entra ali, nunca só num dos lados. A edição do mestre
passa por `applyEdit`, que aplica o lote e recusa o que põe uma situação antes daquilo de que ela depende
([capítulo aprofundado](campaign-chapters.md)).

- `If-Match` leva a revisão que o mestre viu; no arraste, a do **começo do gesto**. 409 recarrega o plano, mantém o texto digitado (também o de um item
  cuja exclusão foi recusada) e não reenvia nada sozinho.
- A resposta de uma edição traz `savedRevision`, a revisão que ela gravou. A edição seguinte da fila parte dela, não de `revision`: o
  plano lido já pode trazer a gravação de outra aba, que o mestre não viu e que precisa virar conflito.
- `X-Operation` identifica a gravação: repetir a última depois de uma falha de rede não a aplica duas vezes.
- Título, resumo e cláusulas esperam o Salvar. Mover, ligar, "Agora" e "Aconteceu" valem na hora.

## Passado, agora e futuro

| Estado | De onde vem |
|---|---|
| Aconteceu | `entryId` aponta para uma entrada do diário marcada "Já aconteceu na história" (`happened`, DND-153). Calculado na leitura (`stageOf`), nunca gravado |
| Agora | `currentNodeId`, escolhido pelo mestre |
| Preparado / Sugerido | `status`, a intenção do mestre |

- Desmarcar ou excluir a entrada devolve o item à intenção dele. Quem vê a entrada não importa: mostrar um lugar ao grupo não o torna
  acontecido, e um acontecimento "Só mestre" conta. O texto do fato é o que os jogadores leem; se ninguém lê, é o do mestre e vem com
  `masterOnly`: não o use em nada que se leia ao grupo.
- **A ligação sozinha não diz nada**: toda regra de "já aconteceu" (bloqueios de capítulo, sessão e cena, prévia, impactos, estruturação) usa
  `hasHappened(node, lived)` (`plan/view.ts`), com `livedEntries` no servidor e os fatos do plano na tela. Nunca teste só `entryId`.
- A [revisão da partida](campaign-session-analysis.md) faz essa ligação ao aprovar "Aconteceu" e a desfaz ao retirar, se o item ainda aponta
  para a mesma entrada (DND-132).
- Item ligado a uma entrada não marcada oferece "Marcar como aconteceu" no painel (`POST entries/:id/happened`).
- Entradas marcadas e sem lugar no plano aparecem em "Vivido fora do plano" (até 300).
- Sem datas, vale a ordem da história: a do plano (`planTree(...).sequence`) e, nos fatos, a da cronologia do diário.

## Caminhos e dependências

- **Caminho** (`paths` e alternativas de marco com destino) é escolha da mesa: rotas paralelas e voltas são sempre válidas. Sem
  caminho desenhado, a ordem dos irmãos vale como sequência; uma volta não a substitui (`forwardSources`).
- **Rota que não volta** (DND-149): quando duas ou mais rotas da mesma bifurcação se reúnem num ponto, a que ficou de fora termina no
  próprio destino (`siblingSources`). Vale no mapa, na linha e ao ligar ou ramificar caminhos. Nada muda no que está gravado.
- **Dependência** (`requires`, grupos "todas" ou "qualquer uma") é exigência. `applyPlan` recusa com 400 a edição que **cria** um item
  impossível, com a volta em nomes. O resto só avisa (`planIssues`): exigência que vem depois na história, duas alternativas do
  mesmo ponto, ou o que sobrou de uma exclusão. Excluir e restaurar nunca são bloqueados.

## Versões

- `original`: definido pelo mestre ou guardado sozinho antes do primeiro "Agora" ou "Aconteceu". Depois não muda mais.
- `play` ("Usado em jogo"): guardada quando uma partida começa, passa a usar o roteiro atual ou é registrada. Nunca é apagada.
- `import` ("Antes da reconstrução"): guardada antes de o [histórico](campaign-history.md) mudar o plano, uma por rodada. Nunca é apagada (DND-145).
- `manual`: com nome. `auto`: antes de excluir e quando a edição volta depois de 10 minutos parada. `restore`: antes de restaurar. As
  duas últimas guardam as 50 mais recentes; o original e as com nome nunca são apagadas.
- Restaurar troca a intenção, não a história (`restoredContent`): "Aconteceu" e "Agora" ficam nos itens que continuam existindo.
  Versão sem `story` mantém a história de hoje.
- Abrir uma versão lê os fatos pelos vínculos **dela**, não pelos do plano de hoje.

## Acesso

Sem chave nova no [Perfix](perfix.md): `campaigns.play`, vínculo ativo e propriedade da campanha, conferidos no servidor em toda
chamada. O curinga não dá poder de mestre e simulação de usuário recebe 404. Campanha arquivada é só consulta. Todo id citado precisa
ser da mesma campanha; o que foi removido depois não impede salvar outra alteração. `campaigns.plan.changed` vai só ao canal do
mestre, com `{ campaignId }`. A auditoria (`PlanoCampanha`) leva ação, contagens e revisão, nunca textos do plano.

## API (`/api/campaigns/[id]/plan/[[...path]]` → `server/plan/route.ts`)

`GET /`, `POST commands`, `GET versions`, `GET versions/:n`, `POST versions`, `POST versions/:n/restore`. Respostas `private, no-store`;
toda escrita devolve o plano inteiro.

## Tela (`components/preparation/timeline/`)

- **Posição é calculada, nunca gravada** (`plan/layout.ts`), e é a mesma em todos os níveis de zoom. O nível (`planLevel`, com margem
  para não piscar no limite) muda só o que aparece. O texto é dividido por `--plan-scale` para ser lido em qualquer nível.
- Os nós do React Flow são reaproveitados quando iguais (`useReused`); seleção, nível e arraste vão por contexto, fora de `data`.
- A câmera (`plan/camera.ts`, `useTimelineCamera.ts`) só anda por ação do mestre. Salvar nunca reenquadra: se o layout desloca o item
  aberto, ela o acompanha. Com movimento reduzido, a mudança é instantânea.
- Mapa, linha ou lista: a lista é o padrão quando o **contêiner** é estreito (a janela da mesa é estreita mesmo em tela grande). Tudo o que se
  faz arrastando existe no menu do item. No toque, arrastar só move a câmera.
- O menu prende o foco enquanto está aberto: ação que leva o foco a outro lugar passa por `later` em `PlanItemMenu`.
- URL: `item`, `entidade`, `visao`, `comparar` e `desvio` (`world/links.ts`). O texto por salvar segura o fechamento da janela (`PreparationCloseGuard`).
- Com uma sessão ou uma cena dela aberta, o painel mostra os [caminhos de duração](campaign-routes.md) e marca as cenas nas três visões (`RouteMarks.tsx`, DND-175).
- "Preparar capítulos" liga a escolha em lote no mapa, na linha e na lista; o selo do capítulo mostra o andamento e "Aprofundado" (DND-129).
- "Próxima sessão" na visão geral vem de `nextSession` (`plan/view.ts`).

### Linha (`timeline/line/`)

Uma linha só, que se abre em rotas e volta a ser uma nos reencontros. É só leitura: não grava nada; as edições saem do menu e do painel.

- Sem React Flow: o zoom age **só na horizontal**; senão, enquadrar uma campanha longa juntaria as rotas. As faixas só se aproximam
  quando, de longe, todas não cabem na altura, e voltam à distância normal ao aproximar (`fitLine`). Três módulos puros: `plan/line.ts` (posições, faixas e ligações), `plan/line-view.ts` (o que cabe neste zoom:
  pontos, grupos, rótulos, traçado, prévia) e `plan/line-camera.ts`.
- Capítulo é um trecho com título; só vira ponto quando está vazio. Cada item fica depois de tudo o que leva até ele e aparece uma vez.
- Alternativas da mesma escolha não se ligam entre si, mesmo em capítulos diferentes: a ordem dos capítulos não vira caminho entre elas.
- O traçado está sempre completo; o zoom muda pontos e rótulos. Pontos próximos viram um grupo (28 px no mouse, 44 px no toque), e as
  rotas curtas de uma escolha se recolhem juntas ("3 rotas"). O Agora e o item aberto nunca somem.
- Verde contínuo é o caminho percorrido (`livedLinks`). Se não dá para saber por qual rota se passou, nenhuma fica verde.
- Prévia (`LinePreview`): passar o mouse abre e sair fecha; clicar, tocar ou Enter fixa. Mostra três filhos ligados na ordem e "Ver mais", ou as rotas
  de uma escolha. Fica dentro da superfície, sem portal, para não disputar camada nem Esc com a janela da mesa.
- Câmera: a primeira abertura mostra a campanha inteira; trocar de modo e voltar devolve o mesmo trecho; editar não reenquadra.
  O trecho de antes do painel fica guardado com a tela de então (`home` em `useLineCamera`), porque em tela estreita o painel muda a
  altura da linha; navegar o descarta.
- O Tab entra sempre por um ponto do trecho à vista, sem mover a câmera.
- Teclado: ← → ponto, ↑ ↓ rota vizinha, Enter fixa a prévia, Esc fecha, M ou Shift+F10 menu, + − 0 câmera.
- A revisão da [estruturação](campaign-structure.md) só tem mapa e lista: ali, `visao=linha` vale como o padrão.

## Testes

`tests/backend/campaigns/plan/` (comandos, dependências, layout, visão, linha e servidor) e `tests/frontend/campaigns/plan/` (`timeline` e `timeline-line`)
(a API falsa aplica os comandos com o `applyPlan` de verdade; o React Flow é o de `tests/helpers/xyflow.tsx`).
