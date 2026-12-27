# Biblioteca de aventuras e reutilização entre campanhas (DND-146, DND-179, DND-182)

O mestre guarda a preparação de uma campanha como **aventura** e a usa para começar outras, ou leva só alguns capítulos, cenas, encontros
e registros a uma campanha que já existe. Vai **só a preparação**: nada do que um grupo viveu passa a outro. Depois da cópia não há
sincronização; cada lado segue sozinho.

## Aventura

- É uma `Campaign` com `kind: "adventure"`. Ausente vale `campaign`: não houve migração de dados.
- Tem só o vínculo do mestre e é editada na mesma [Preparação](campaign-preparation.md). Em `/campanhas`, fica em **Aventuras**.
- **Não é jogada.** `requirePlayable` (`server/adventures/playable.ts`) recusa com `409 ADVENTURE_ONLY` convite, mesa, publicação de cena,
  partida, combate, encontro, entrega, dados, chamada, gravação, personagem de jogador e reconstrução do histórico.
  **Entrada de jogo nova chama `requirePlayable`, não `requireActiveCampaign`,** e entra em `playable.test.ts`.

**Arcos e tempo (DND-141).** A intenção do arco vai com o plano: dono e envolvidos só quando vão junto, e o marco perde a entrada em que foi
alcançado. Calendário, datas, relógios, tempo passado e decisões não são copiados.

- Guarda o `format`, o previsto (`defaults`) e o grupo esperado (`expectedParty`, com a dificuldade) da campanha. Uma aventura salva antes da DND-179 não diz o formato: a tela pede a escolha.
  Nada é deduzido do número de sessões. `knownFormat` (`server/defaults.ts`) é a leitura única: nulo quando ela não o diz.
- Tem a aba **Personagens**, só com os preparados. Lá não há "Disponível para os jogadores" nem criação com IA: isso é de cada campanha.

## Aventura one-shot (DND-182)

A aventura que veio de uma one-shot **é mostrada como one-shot, mas não é jogada**. São duas perguntas, com um predicado para cada (`oneshot/rules.ts`):

| Predicado | Decide | Na aventura one-shot |
| --- | --- | --- |
| `looksOneShot` | abas, selos e textos | sim |
| `isOneShot` e `requireOneShot` | preparar com a IA e jogar | não |

**Nunca use `looksOneShot` para liberar uma ação.** As recusas de `requirePlayable` não mudam com o formato.

- O DTO da campanha leva `format` e, ao dono, `defaults` também na aventura, com o grupo esperado já no lugar de jogadores e nível (`withParty`): é o que a
  próxima mesa herda. A correção é na leitura, então as aventuras já guardadas aparecem certas sem nova cópia nem migração.
- Cartão e detalhe mostram **Aventura**, **One-shot** e o previsto. Na aventura convencional, ou sem formato, eles ficam como eram (`showsPlanning`).
- A Preparação tem as abas da [one-shot](campaign-oneshot.md#na-biblioteca-dnd-182). "Reaproveitar a preparação" fica no alto da Visão geral, com **Criar one-shot**.
- O formato não é editável na aventura (`ADVENTURE_FORMAT`): outro se escolhe ao criar a mesa.

## Jogar novamente com outro grupo (DND-179)

O mesmo motor, com `replay: true` e sempre para uma campanha nova. O botão (`ReplayButton`) aparece só para o dono, na campanha com a história
concluída (cartão, página e final) e na aventura que veio de uma campanha já jogada ou já deu origem a outra (`adventure.played`). Nela, ele
substitui "Criar campanha" e "Criar one-shot", porque só ele revisa os textos do primeiro grupo; na aventura one-shot, diz ao lado que cria uma
one-shot nova. Três passos: **Versão**, **O que vai junto** e **Nova campanha** (ou **Nova one-shot**), com nome, formato e previsto da origem.

- **Versão.** A tela compara a original e a revisada (`compareVersions`). A aventura guarda uma versão só: a tela diz qual (`origin`) e deixa
  partir da campanha de origem.
- **Textos para revisar** (`review.ts`). Lista o que mudou depois que o jogo começou e o que cita um personagem do primeiro grupo, em todo texto
  que vai. O mestre leva como está, usa o de antes do jogo ou deixa de fora, e precisa confirmar que conferiu. A passada que lista é a que aplica:
  **um texto novo do mestre numa coleção copiada precisa entrar em `eachText`**, e o nome do campo, em `FIELDS`.
  - A decisão leva a impressão do texto e do de antes do jogo que a tela ofereceu (`print`). Se um deles mudou na origem antes da cópia, ou se há um texto sem decisão, a cópia para com
    `review` **antes de gravar qualquer coisa**. O andamento mostra só esses (`GET copies/:id/texts`, lidos na hora: nenhum trecho fica
    guardado), e a decisão entra em `retry` (`review`), somada às que já valiam, no mesmo destino. O omitido continua de fora mesmo se mudar,
    e a troca pelo de antes também para a cópia se o texto deixar de ser apontado.
  - **O caminho pela biblioteca não perde a marca.** A aventura não recebe as fichas nem as partidas, então toda cópia grava em
    `campaign_copy_groups`, com os ids do destino, os nomes ainda citados e os textos que mudaram com o jogo. `readSource` soma isso ao que a
    própria campanha diz. Guardar uma aventura continua sem pedir revisão. A coleção é só do servidor.
  - **Cópia de antes da DND-179** (sem `traced` em `campaign_copies`): não guardou as marcas. `past.ts` as lê na campanha de onde ela saiu, que
    precisa ser do mesmo mestre, refaz os ids pela própria cópia e segue a cadeia se houver outra antes. Um texto que não bate com a origem, ou
    cuja origem não abre, é apontado como `unknown` e pede revisão. O que foi jogado só depois da cópia não conta. Nada é gravado na aventura.
    - Um texto anterior da origem só prova que o da aventura é limpo se foi **gravado antes da primeira partida** (`dated`). Vale
      também o roteiro guardado no instante em que ela começou.
    - Uma sessão reconstruída com data aproximada ou desconhecida não serve de marco: todos os textos que vieram da origem pedem revisão.
    - Se uma sessão importada foi retirada da origem, a data do primeiro jogo se perdeu: a primeira partida de hoje pode ter sido a segunda. Aí
      nada da origem prova que um texto é limpo, e todos os que vieram dela pedem revisão. O sinal é a auditoria da retirada
      (`sessionWithdrawn`), que entra na mesma transação que apaga a partida: **não a apague nem mude o formato dela sem trocar essa consulta**.
      Ela usa o índice parcial `campaign_session_withdrawn`, criado por `historyIndexes()` na migração `ensure-campaign-indexes`.
  - A busca por nome não é uma garantia, e a tela diz isso. A campanha nova nasce só para o mestre.
- **Referência.** `copiedVersion` guarda a versão, a revisão do plano da origem e quando ela foi lida, só para comparar depois. Não há
  sincronização.

## Arquivo que não existe mais (DND-179)

Vale para toda cópia, não só ao jogar novamente.

- `POST files` confere os arquivos do pedido **antes** de copiar, à parte da prévia. Só "não existe" conta como ausente (`missing.ts`). Sem resposta
  do armazenamento, a tela avisa, oferece repetir e não prende o mestre.
- Se algum sumir durante a cópia, os outros continuam, e a cópia para com `missing` e a lista do que falta. **Tentar de novo** confere outra vez;
  **Continuar sem estes** separa de novo com o mesmo destino e aproveita os arquivos que chegaram.
- O aceite (`accepted`) leva os ids dos arquivos que o mestre viu e vale **só para eles**, no passo 2 e na retomada. Outro que falte para a
  cópia de novo, com a perda nova na lista. O id é um resumo da chave, que não sai do servidor.
- A tela só deixa continuar e criar com a conferência terminada, e com o aceite do que falta.
- O que sai junto está em `MISSING_FILES`. Miniatura, vídeo, retrato e capa são acessórios: o item vai sem eles. Sem a imagem do mapa, ele não vai, e
  as cenas que o usavam ficam por preparar.
- **Arquivo novo na montagem passa por `file(chave, tipo, nome)`**: é o que permite dizer ao mestre o que faltou.

## Coleção nova nas campanhas

`adventures/registry.ts` diz o que a cópia faz com cada coleção `campaign_*`: `copy` (vai, limpa), `reset` (começa do zero) ou `never` (é do
grupo, de uma pessoa ou de uma execução). **Um teste falha se surgir uma coleção sem decisão.** Uma coleção `copy` também precisa entrar na
leitura (`read.ts`), no grafo (`graph.ts`), na limpeza (`clean/`) e na montagem (`assemble.ts`). Se ela tem arquivo, a chave dele também é
trocada ali. Os relógios (DND-141) entram por este caminho.

## O que volta ao começo

| Conteúdo | No destino |
| --- | --- |
| Plano | sem cena atual, sem cenas cumpridas nem vínculo com o que foi jogado |
| Diário | tudo "Só mestre", sem publicação, versões, situação da partida nem "com quem está" que veio de uma entrega; `[!revelado]` volta a `[!revelar]` e as tarefas marcadas ficam por fazer |
| Fichas de NPC | vida cheia, sem condições, controlador ou permissões |
| Encontros e elenco | por iniciar, sem o grupo nem desfecho; posições preparadas |
| Cenas | fora da mesa, sem névoa explorada nem desenhos; na cena que já foi à mesa, todas as portas voltam fechadas |
| Tokens | só na preparação, como estavam antes da primeira mudança ao vivo (`tokenBefore`). Se o histórico não guarda mais, o token fica fora e conta em `lost`. Personagem de jogador nunca vai |
| Atlas | lugares e marcas só para o mestre, sem jornadas |
| [Caminhos de duração](campaign-routes.md) | Essencial e Estendido com transições, pistas, cenas extras e travas, e a escolha de volta ao Previsto. A impressão de cada cena é refeita com os ids novos, senão tudo apareceria como "o roteiro mudou". Cena do Estendido que entrou no plano e foi tirada dele não volta como proposta |
| [Personagens preparados](campaign-pregens-ai.md) | ficha, guia e retrato, com a vaga livre e ocultos dos jogadores. Quem ocupou, a cópia jogada, os rascunhos e os que estão em revisão nunca vão. Sem a imagem de onde o retrato saiu, ele também não vai: não há como saber se era "Só mestre" |

A descrição da campanha não passa de uma campanha para outra, porque o grupo a lê.

**Texto livre não tem detecção segura.** Se o mestre escreveu à mão o que o grupo fez, a tela só aponta os registros que citam personagens
dos jogadores. Ao jogar novamente, cada texto encontrado pede uma decisão.

## Versão

- **Preparação revisada** (padrão): o texto de agora. O que a revisão da sessão mudou aparece em "Mudou com o jogo", com o texto anterior
  escolhido.
- **Versão original**: o plano original, o roteiro de quando a partida começou e, em cada registro, o último texto de antes da primeira
  partida. O Diário guarda até 50 versões: sem a de antes, vai o texto atual, com aviso. Sem plano original, a opção fica desativada.
- `current` traz os registros em que o mestre preferiu o texto de agora. O que nasceu no jogo vem desmarcado. Regras em `baseline.ts`, puro.

## Ids e vínculos

- Todo id do destino vem de `derive(cópia, id da origem)`: refazer uma etapa grava os mesmos documentos.
- `adventures/refs.ts` troca os ids em campos, links (`#diario:`) e chaves compostas com **um mapa só**. O que não está no mapa, como o
  catálogo, fica como está. Vários `_id` são o id do item do plano: copiar sem trocar sobrescreveria a origem.
- Antes de gravar, qualquer id da origem que tenha sobrado interrompe a cópia (`DanglingError`).
- Item citado e fora da escolha vira texto, sem link. A prévia mostra antes: Vai junto, Recomendado e Ficará como texto.
- `campaign_copy_origins` guarda a identidade de cada item e **atravessa a aventura**: trazer o capítulo 1 e depois o 2 reaproveita o mesmo
  NPC, como o mestre o deixou no destino. Nome igual sem a mesma identidade só gera aviso; nunca junta.
- Trechos do roteiro também têm identidade, e a do encontro é a do trecho dele: trazer o encontro e depois o capítulo não o repete nem
  desfaz o que mudou no destino.
- Capítulo ou sessão que só vem para dar lugar a um item escolhido fica marcado `partial` em `campaign_copy_origins`. Uma cópia posterior
  dele inteiro o completa uma vez ("Vai ser completado"): entra o que falta, e o que o mestre escreveu lá fica.
  `requires`, na mesma marca, guarda os pré-requisitos que ele já trouxe: os que ficaram de fora voltam ao grupo de origem, e os que o mestre
  tirou no destino não voltam.
- O plano que resulta da junção segue a regra da edição (`newImpossible`, como `applyPlan`): se o que chega torna um item impossível, a cópia
  para com `cycle`, nada é gravado e a mensagem diz quais itens formam a volta. O que já era impossível no destino não impede,
  nem o que já era no **plano inteiro** da origem (`plan.impossible`, calculado antes de separar o que foi escolhido) e veio com o motivo.
  Deixar de fora a única saída de um "qualquer um destes" é um motivo novo, e a cópia para.
- Um vínculo só vale se o outro lado entra **de verdade** ou já está no destino (`assemble` repete a montagem até sobrar só isso). Cena da
  mesa sem o mapa não vai, e a prévia diz: "Não vai sem o mapa" e "Fica por preparar".

## Tokens antes do jogo

`tokenBefore` (`clean/board.ts`) não olha a revisão: publicar a cena de novo dá outra ao token, com o lugar em que o grupo o deixou. Cada
campo mudado na mesa volta ao valor de antes da **primeira** mudança dele, lida das operações da mesa (atuais e de antes da T19) e das
trocas de andar; o que o mestre mudou depois na preparação continua. Sem o lugar de antes no histórico, o token fica de fora com aviso.

`stepsInOrder` segue o token de andar em andar: em cada cena, pelo contador da mesa, até a troca que o leva à próxima. Id e hora dos registros
não servem: o de uma troca nasce com o pedido, e processos diferentes não os geram em ordem. A troca guarda esse contador (`departure`, e
`returnDeparture` na volta). Nas antigas, a revisão do token faz esse papel na ida; numa volta antiga, só vale o que veio antes de ele deixar
a primeira cena. Se falta uma troca no histórico, o token fica de fora com aviso.

## Fila (`server/adventures/worker.ts`)

`campaign_copies` tem o pedido, a etapa, a posse e o prazo; `campaign_copy_docs`, os documentos e arquivos separados.

1. **Separar** (`read`): lê a origem num instante só, limpa, troca os ids e confere os limites.
2. **Arquivos** (`files`): cada arquivo é **copiado para uma chave do destino**. Apagar de um lado não afeta o outro.
3. **Leitura dos materiais** (`heavy`): as partes já lidas, sem pagar de novo.
4. **Concluir** (`finish`): numa campanha nova, a campanha e o vínculo do mestre entram por último, então nada abre antes. Numa existente,
   tudo entra numa transação, que confere de novo dono, situação, espaço e plano. Se o destino mudou, a cópia volta a separar.
   Também volta se foi separada por uma versão anterior do servidor, sem `plan.impossible`; os arquivos que já chegaram são aproveitados.
   Separar de novo apaga do destino as páginas e as marcas da separação anterior; as dos materiais que continuam são gravadas outra vez.
   Cada versão sai numa transação que também grava a posse (`dropReading`): quem a perdeu não apaga o que a retomada gravou com os mesmos ids.
   Na limpeza de uma campanha nova, cada lote de documentos, o plano e as marcas de origem saem do mesmo jeito.

**A posse no banco vale para toda gravação que outra passada possa repetir.** O sinal em memória (`alive`) não basta: quem ficou parado volta
depois de outro concluir e de o mestre editar. Ao concluir uma campanha nova, cada lote grava a posse na mesma transação, e o plano entra na que
publica a campanha. A lista de `campaign_copy_docs` também só muda assim.

**Arquivos não entram na transação**, então uma chave mandada apagar nunca é reutilizada. Antes de apagar, a transação da posse marca os
arquivos (`dropped`) e sobe `fileRound`, que entra no nome das chaves seguintes (`-r<n>`). Os que não foram marcados mantêm a chave e não são
copiados outra vez. Por isso, use sempre a chave gravada no documento, nunca uma montada a partir do id.

- Dono da origem **e** do destino, conferido ao abrir, em cada etapa e na conclusão.
- `X-Operation` é única por pessoa: repetir o pedido devolve a mesma cópia.
- Parar ou falhar apaga só os arquivos e documentos daquela cópia. Falha do armazenamento, arquivo que não existe mais e qualquer falha ao jogar
  novamente guardam o que já foi feito por 24 h, para "Tentar de novo"; as outras de `FINAL_COPY_FAILURES` limpam na hora, e tentar de novo
  separa outra vez.
- A limpeza nunca corre com um arquivo em trânsito: a primeira falha não começa outros e espera os que já iam, e "Parar" não tira a posse de
  quem está copiando.
- Retomada na subida do servidor, na leitura da tela (a cada 15 s, no máximo) e na rotina `campaign-copies-recovery` (1 min).
- Limites (`room.ts`): espaço e quantidade de materiais, plano e lugares do atlas do destino, e 4.000 documentos numa campanha existente
  (`COPY_LIMITS`). Conferidos ao separar e, valendo, dentro da transação que conclui.

## Segundo grupo

- `expectedParty` (quantidade, nível e dificuldade) vale para a conta dos [encontros](campaign-encounters.md) enquanto não há fichas de
  jogadores; com elas, valem elas. Nos encontros aparece como "Grupo previsto". Sem ele, valem jogadores e nível previstos na
  [campanha](campaigns.md#formato-e-previsto-para-o-jogo-dnd-167).
- O pedido leva `format` e `defaults` (DND-167). A duração vem preenchida com a da origem, e a confirmada substitui a do ritmo copiado e a dos
  roteiros que só a herdaram (`config.manual`), também quando é "Não sei". Um roteiro preparado fica com a duração dele, mesmo se for igual à
  da origem.
- **O formato e o previsto vêm da origem, campo a campo (DND-182).** O assistente guarda o que o mestre escolheu e em que campos mexeu
  (`FormatChoice`), e aplica isso sobre a origem (`applyChoice`). O padrão "Campanha" do formulário não conta como escolha. O que foi escolhido em
  "Começar do zero" conta; trocar a origem recalcula só o resto. Origem sem formato impede criar até o mestre escolher.
- Ao concluir, o que o pedido diz vence, e o que ele não diz vem da origem (`newPlanning` em `finish.ts`).
  O cartão, o assistente e a conclusão usam a mesma regra (`inheritedDefaults`): na origem one-shot, a duração prevista,
  que é a que o cartão mostra, vence a do ritmo do plano; nas outras, vale o ritmo do plano e, sem ele, a prevista.
  O ritmo da mesa nova acompanha. Uma cópia sem esses campos, pedida antes, conclui com o formato, o previsto e a duração da origem.
- Jogadores e nível são opcionais na cópia; o nível da origem é só uma sugestão. `expectedParty` só é gravado com quantidade, nível e
  dificuldade escolhidos.
- Ao criar a campanha com um nível, os dos capítulos são deslocados pela diferença, de 1 a 20 (`adventures/levels.ts`). Sem ele, ficam como na
  origem.
- "Ajustar para este grupo" mostra cada encontro com a sugestão de `encounters/difficulty.ts`. Só muda com o clique do mestre, sem IA.
  Aceitar é um comando só (`adjust`): dificuldade e criaturas mudam juntas ou não mudam.

## API e acesso

`/api/campaigns/adventures/[[...path]]`: `GET sources`, `GET sources/:id?version=`, `POST preview`, `POST files`, `GET|POST copies`, `GET copies/:id`,
`GET copies/:id/texts`, `POST copies/:id/{cancel,retry}`, `GET|PUT party/:campaignId`. Sem chave nova no [Perfix](perfix.md): `campaigns.play` e propriedade.
Jogador e simulação de usuário recebem recusa sem nome nem contagem. `campaigns.copies.changed` vai só ao mestre, com o id da cópia.
Auditoria (`CopiaPreparacao`) e logs levam ids, contagens, versão e código do erro, nunca texto nem nome de arquivo.
A comparação entre execuções (`timing/:id`) está em [duração real](campaign-timing.md) (DND-180) e depende da origem que a cópia grava em `campaign_copy_origins`.
Coleta: `adventure.run`, `adventure.save`, `adventure.start` e `adventure.replay`, em [telemetria da preparação](preparation-telemetry.md).

## Telas (`components/adventures/`)

`CopyWizard` (origem e versão, conteúdo, dependências, confirmação) abre em "Nova campanha" e na Visão geral (`ReuseBlock`). `CopiesPanel`
mostra o andamento em `/campanhas` e na Preparação, com o que foi sem arquivo, o que ficou por preparar e o que falta conferir. `ReviewList` e
`MissingFiles` são os textos e os arquivos do passo 2; `PendingReview` é a mesma lista quando a cópia para por textos sem conferir. `PartyDialog` é o "Ajustar para este grupo".

## Testes

`tests/backend/campaigns/adventures/` e `tests/frontend/campaigns/adventures.test.tsx`. O armazenamento é sempre simulado: desenvolvimento e
produção usam o mesmo bucket.
