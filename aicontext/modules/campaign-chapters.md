# Módulo: Preparação de capítulos (DND-129)

Aprofunda um capítulo da [linha do tempo](campaign-timeline.md): a IA propõe situação inicial, objetivos, conflitos, situações, elenco,
descobertas com as formas de chegar a elas, marcos e a divisão em sessões. O mestre revisa e aplica. Só o mestre vê. Usa a fila, as
referências, as origens e o agente da [estruturação](campaign-structure.md) (DND-128).

**Cada capítulo tem a própria preparação.** Vários podem começar juntos (até 10), mas andam, falham, param e são aplicados sozinhos.
**Aplicar um capítulo nunca muda outro**: quem pode ser afetado só aparece em "Impactos".

## Dados

| Onde | O que é |
|---|---|
| `campaign_chapter_preps` (`models/chapters.ts`) | Uma por capítulo (`_id` = id do capítulo): escolhas, estado, `revision`, `generation`, posse, lote, contexto congelado, divisões em sessões e impactos |
| `campaign_chapter_parts` | Cada parte da proposta: `machine`, `edit`, `update`, decisão, bloqueio e `last` (como ela ficou no plano da última vez) |
| `campaign_structure_stages` | Respostas da IA, as mesmas da estruturação: pedido igual não é pago duas vezes. `rounds` liga a resposta às rodadas de capítulo que já contam com ela |
| `PlanNode.brief` (capítulo) | O capítulo aplicado: trechos `{ id, section, title, text, entryId, ways, requires }`, com até 100 mil caracteres ao todo. A quantidade não limita o mestre: uma rodada propõe até 60 (30 só do elenco) e a trava técnica é 150 |
| `PlanNode.session` (sessão) | `{ minutes, size, covers }`: tempo ou tamanho, e as situações e marcos previstos |
| `campaign_plans.pacing` | Duração e ritmo escolhidos da última vez. Fica **fora do conteúdo versionado**. Sem ele, vale a duração prevista na [campanha](campaigns.md#formato-e-previsto-para-o-jogo-dnd-167) (`pacingOf`), que `ChaptersDto.planned` traz à parte |

- Todo id é definitivo desde a proposta. Plano e versão antigos não têm `brief` nem `session`: são completados na leitura (`contentOf`).
- Existir `brief` é o que marca um capítulo como **Aprofundado**. "Preparado" continua sendo a intenção do mestre.
- Personagem, local, facção, item, missão, pista, segredo e encontro novos viram entradas do [diário](campaign-journal.md) "Só mestre".
  Registro que já existe **não é reescrito**: só o papel dele no capítulo é novo. Encontro tem participantes e descrição, sem criaturas nem
  balanceamento.
- `details.scope` da missão (principal ou secundária) nasce privado, como os demais detalhes.

## Regras puras (`chapters/`)

- `sessions.ts`: `suggest` propõe até duas divisões, na ordem da história; `mergeSessions` mantém o id da primeira, `splitSession` cria um e `moveSession` recusa
  ordem que quebre dependência. As versões para o plano aplicado (`mergeCommands`, `splitCommands`, `moveCommands`) devolvem comandos do
  `applyPlan`. Sessão vivida ou do "Agora" não se une, divide nem muda de lugar.
- A dependência entre situações vai para o plano (`requires` do trecho), então a ordem também é conferida depois de aplicar, em **toda** edição
  do mestre (`applyEdit`): organizar as sessões, o menu e o arraste da linha do tempo, dentro do capítulo ou para outro. Unir não descarta
  nada: grupos de dependências equivalentes viram um, e o que passar do limite do plano é recusado com o motivo.
- A IA estima minutos por situação e marco; **o servidor soma e divide**. Sem duração informada, a divisão segue os pontos de parada e a
  tela mostra curta, média ou longa, nunca horas.
- `preview.ts`: o que aplicar muda. **A tela e o servidor usam a mesma função**; `changedOutside` acha o que mudaria fora do capítulo.
  Trocar só a ordem das sessões é mudança. `tied` lista as sessões que sairiam do plano e a que outro capítulo está ligado: nesse caso não se
  aplica, porque tirar a sessão mudaria a dependência, a escolha ou o caminho do outro. Sessão que já tem [roteiro](campaign-sessions.md)
  também não sai.
- `impacts.ts`: capítulos que compartilham pessoas ou lugares, dependem deste ou foram apontados pela IA. Já preparado: "pode precisar de
  revisão". Só estruturado: "vai usar isto quando for preparado".
- `merge.ts` e `adopt.ts`: nova rodada. Parte não mexida acompanha a versão nova; a que o mestre mudou, na proposta **ou no plano**, fica e
  a novidade aparece como sugestão; recusada, bloqueada ou retirada do plano não volta sozinha.

## Geração (`server/chapters/`)

- Etapas: `scope` (lê só as páginas do capítulo) → `situations` → `cast` → `routes` → `sessions` → `check` (só no modo Fiel).
- O trecho das fontes vem das páginas que o capítulo cita, ampliadas para a seção do livro. O mestre corrige antes de gastar. Do resto dos
  materiais entram os fatos já pagos na estruturação que tenham a ver com o capítulo.
- **Nada é cortado por tamanho** ([regras comuns](campaign-structure.md#tamanho-dos-pedidos-dnd-161)). O trecho e o contexto são congelados inteiros e só
  são resumidos ao montar o pedido (`fit.ts`), quando não cabem. O que o grupo sabe e o que só o mestre sabe são resumidos **em pedidos separados**.
  Acima de 4 MB, o contexto é guardado em pedaços em `campaign_structure_stages` (`frozen.ts`), porque o banco aceita até 16 MB por documento.
- Lista no máximo do pedido é continuada, e o bloco longo demais segue em outro, também ao refazer uma parte só (`redoPart`). Refazer leva inteiros os fatos
  de onde o texto saiu e, do resto do trecho, o resumo.
- O contexto (`context.ts`) é **congelado no começo da rodada**, em blocos separados: o que aconteceu (entradas marcadas "Já aconteceu"; as só do mestre
  levam "(os jogadores não sabem)"), a situação de agora, o rascunho
  da situação à parte, o que ele escreveu ou bloqueou, o plano, o grupo e as fontes (nome dos materiais, páginas lidas, fatos já pagos e
  divergências decididas). Renomear um material no meio não paga a leitura de novo. A retomada repete os mesmos pedidos. O plano só é comparado de novo ao
  gravar a proposta, e nesse momento o acesso do mestre e a campanha ativa são conferidos de novo, mesmo com todas as respostas já guardadas.
- Mudar as instruções do agente no meio da rodada só vale para as etapas que faltam: a concluída é achada pela rodada, etapa e pedido
  (`StageJob.round`), sem as instruções na chave. Preparar de novo ou refazer uma parte abre outra rodada, já com as instruções novas.
  O mesmo vale para uma mudança no texto dos pedidos: aqui não é preciso o `earlier` da estruturação.
- As fichas usam a mesma forma e a mesma leitura da estruturação, inclusive a exceção de `steps` e `reward` (`QUEST_TEXTS`).
- Toda falha conta como tentativa, espera e, no fim, para com motivo, inclusive a de ler a configuração do agente.
- Descoberta precisa de duas formas que não dependam da mesma pista. Com uma só, há um pedido complementar; se não bastar, fica o aviso
  "Só um caminho leva a esta descoberta".
- No lote, um capítulo espera pelos anteriores de que depende. Se um deles falha ou é parado, este segue com o que o plano já tem e avisa
  (`alone`).
- Rotina `campaign-chapters-recovery` (1 min), subida do servidor e leitura da tela retomam as paradas.
- Consumo: origem `campaign-chapters`, com o mesmo agente `campaign-structurer`.

## One-shot (DND-169)

- O capítulo recebe as sessões que os outros não ocupam, divididas entre os que ainda não foram preparados (`shotOf`, em `chapters/timing.ts`).
  O **essencial** dos outros só reduz isso quando passa das sessões deles; o "Se der tempo" deles, nunca. Sessão com uma parte essencial
  sem estimativa conta o que se sabe e, no mínimo, uma noite: o desconhecido não vira tempo livre. Fica fixo em `config.oneShot` no início. Regras da conta e da folga: [estruturação](campaign-structure.md#one-shot-dnd-169).
- Seções a mais no plano: `together` (por que agir juntos), `spotlight` (chance para cada personagem) e `partial` (sucesso parcial). Sem fichas,
  o grupo previsto (`players`, `level`, `experience`) entra no contexto, sem inventar personagem.
- **Voltar o app para uma versão anterior à DND-169:** um plano que já recebeu essas seções, um desfecho com `outcome` ou uma sessão com `required` em `covers`, pode ser recusado por ela.
  Só acontece com one-shots em que o mestre aplicou um capítulo ou aprovou um desfecho. Não há migração: todos os campos são opcionais.
- Situação e marco têm `required` e `beat`. O tempo de um marco que só fecha uma situação já está nela.
- Aplicar leva à sessão os minutos e a prioridade de cada parte (`session.covers[].minutes` e `.required`), e o roteiro parte deles. O que ninguém
  estimou vai sem minutos.
- `suggest` traz primeiro a divisão na **quantidade prevista** e, ao lado, a que o tempo do essencial pede, se for outra. O clímax e o que vem depois
  ficam **sempre** juntos, na última sessão. Quando não dá para chegar ao previsto (limite de sessões, poucas partes ou clímax cedo demais), saem
  menos sessões e a tela diz por quê (`plannedSplit`). O mestre ainda pode repartir do jeito dele.
- `pacing` aceita `sessions` e refaz a conta sem a IA. `minutes` e `sessions` são opcionais: só o que o mestre mudou vira o previsto da campanha.
  Trocar só o ritmo não regrava o tempo da preparação, que pode ser anterior ao das Configurações. Na aba Sessões, o painel "Duração do capítulo" fica acima do quadro.
- Os pedidos seguem a mesma regra da estruturação (`server/chapters/one-shot.ts`): os da campanha convencional não mudam.

## Aplicação (`apply.ts`)

Uma transação: fichas, plano, proposta e auditoria. Confere a revisão da preparação, a do plano e a lista de mudanças que o mestre viu
(`expected`); se algo mudou, 409 e nada é gravado. `assertOnlyChapter` recusa se algo fora do capítulo mudaria. O plano de antes vira cópia
automática. Homônimo sem escolha impede aplicar. Até 30 fichas novas por vez.

Capítulo que já aconteceu (entrada ligada **e** marcada) não é preparado; desmarcar no diário o libera. No capítulo do "Agora", só o que ainda não aconteceu entra na proposta.

## API (`/api/campaigns/[id]/chapters/[[...path]]` → `server/chapters/route.ts`)

`GET /`, `GET :id`, `POST estimate`, `POST start`, `POST :id/retry`, `:id/cancel`, `:id/commands`, `:id/parts/:parte/redo` e `:id/apply`. `If-Match` leva
a revisão da preparação, menos em `estimate`, `start` (vai uma por capítulo, no corpo) e `cancel`. O trabalho corre em segundo plano.

## Acesso e sigilo

Sem chave nova no [Perfix](perfix.md): `campaigns.play`, vínculo ativo e propriedade da campanha em toda chamada. O curinga não dá acesso,
simulação de usuário recebe 404 e campanha arquivada é só consulta. `campaigns.chapters.changed` vai só ao canal do mestre, com
`{ campaignId }`. Auditoria (`PreparacaoCapitulo`) e logs levam ação, contagens e códigos, nunca textos.

## Tela (`components/preparation/chapters/`)

- "Preparar capítulos" na barra da linha do tempo abre a escolha em lote nos três modos; no menu e no painel do capítulo, prepara um só.
- `preparo=<id>` abre a revisão: Situações, Elenco e pistas, Sessões, Impactos (`aba`). O painel da parte usa os campos da estruturação
  (`structure/proposal-fields.tsx`).
- Depois de aplicar, o capítulo cresce na linha do tempo e abre no painel (`ChapterBrief`), onde se lê, edita e organiza as sessões. O texto
  espera o Salvar do painel; unir, dividir e mover valem na hora.
- Se a história mudar depois, as partes do capítulo recebem propostas nos [ajustes](campaign-reconcile.md) (DND-134).

## Testes

`tests/backend/campaigns/chapters/` (sessões, partes, vista, servidor, one-shot, os pedidos convencionais em `conventional.test.ts` e o trecho grande em `all-facts.test.ts`, com a IA simulada em `mocks.ts`) e
`tests/frontend/campaigns/chapters/`. Conferência no navegador em `docs/campaigns/validacao-dnd-129.md`.
