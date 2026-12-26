# Módulo: Histórico da campanha (DND-145)

Área "Histórico" da [central de preparação](campaign-preparation.md), para a campanha que já estava em andamento antes de usar a Preparação. A IA lê o
que o mestre tem espalhado e propõe o que já aconteceu: sessões em ordem, acontecimentos, quem é quem, onde o grupo está e o que preparar a seguir.
Só o mestre vê. **Nada entra no diário, nas partidas ou no plano antes da aprovação dele.**

Usa a fila, os pedidos, os custos e o agente da [estruturação](campaign-structure.md), e as regras de acréscimo e retirada da
[análise das sessões](campaign-session-analysis.md). Fora daqui: cópias reutilizáveis de campanha, campanhas Maddox e mudar o futuro
planejado por conta própria.

## Dados (`models/history.ts`)

| Coleção | O que é |
|---|---|
| `campaign_histories` | **Uma por campanha**: fontes escolhidas, com a versão de cada material, estado, `revision`, `generation`, `round`, posse e lacunas |
| `campaign_history_items` | Cada item da proposta: `machine` (o da IA), `edit` (o do mestre), `update` (novidade depois de aprovado), decisão e `applied` |

- Tipos: `session`, `event`, `entity`, `contradiction`, `point` (um só) e `next`.
- `applied` guarda **só o que a aprovação acrescentou**, com a revisão deixada em cada registro. É dele que a retirada parte. `applied.batch` é o
  `X-Operation` da aprovação e identifica a importação.
- As respostas da IA ficam em `campaign_structure_stages`: pedido igual nunca é pago duas vezes.

## De onde lê (`server/history/sources.ts`)

| Fonte | Papel |
|---|---|
| Materiais Histórico, Notas e Contexto | contam o que foi jogado |
| Outras categorias (livro) | só servem de comparação: não provam nada que a mesa jogou |
| Diário | só entradas marcadas "Já aconteceu" |
| Partidas | resumo do mestre e fatos do Escudo; da análise, só o que ele aprovou |
| Gravações sem partida | só o que ele aprovou na análise |
| Notas | uma a uma, só as dele ou as compartilhadas com ele, conferidas de novo a cada leitura |

- Resumo antigo que não está em lugar nenhum entra colado como material da categoria Histórico.
- **O que a reconstrução escreveu não é fonte dela mesma** (`imported.ts`): numa nova rodada ela só lê o que o mestre acrescentou. Sem isso, a
  proposta passaria a se confirmar sozinha.
- **Nota que deixou de ser compartilhada depois da proposta** (`history/notes.ts`, `goneNotes`): conferida em toda leitura da tela e em toda gravação. O que
  veio dela aparece sem título, texto nem citação (aviso `hidden`) e não pode ser aprovado nem editado (`SOURCE_HIDDEN`) até uma nova leitura das fontes,
  que esquece o que só ela contava. O que já foi aprovado fica, sem a citação.
  - Cada item guarda em `machine.notes` as notas de onde saiu, **mesmo quando a citação não foi encontrada nelas**. Só o servidor usa: não vai no DTO.
    Numa sessão, conta também a nota que só disse a data.
  - `machine.sessionNotes`: notas que ligaram um acontecimento a uma **partida que já existia** (pela data, por exemplo), quando nada mais aponta para ela.
    Sem a nota some só essa ligação: a partida e o texto do acontecimento ficam à vista, e ele espera uma nova leitura (`hidden`), a menos que o próprio
    mestre tenha escolhido a sessão. Vale também para a atualização de um item aprovado: ela só some se o texto novo ou a sessão que valeria depois da
    escolha do mestre dependem da nota.
  - Se outra fonte ainda conta o item, sai o texto que o mestre escreveu em cima da nota e ficam as outras escolhas dele: sessão, quem participa, item do
    plano, tipo, data e ordem. Da data fica só a parte entendida (`bareWhen`), sem o texto que ele tenha escrito em volta.
- Fonte que sumiu ou deixou de ser acessível fica de fora e é contada (`missing`); página não lida aparece em `gaps`.

## Regras puras (`history/`)

- `chronology.ts`: lê datas em português ("12/03/2024", "verão de 2024") e ordena. O instante calculado **só serve para ordenar**.
- `identity.ts`: um nome só é ligado sozinho a um registro com o mesmo nome e sem rival. Apelido afirmado pela IA vira opção para o mestre.
- `compose.ts`: do que a IA leu à proposta. Quem decide a partida de um fato, a data e a certeza é o servidor. A sessão de um
  acontecimento é a dos trechos que ele cita; se a IA disse outra, fica o aviso `session` e ele não entra em conjunto. Se os trechos são de sessões
  diferentes, ele fica sem sessão e só é aprovado (`SESSION_UNDECIDED`) depois que o mestre escolher uma ou disser que não tem.
- `merge.ts`: nova rodada sobre a mesma proposta (tabela abaixo).
- `view.ts`: o que pede resposta, o que pode ir em conjunto e o que entra junto. **A tela e o servidor usam as mesmas funções.**

| Certeza | Quando |
|---|---|
| Confirmado | Uma fonte diz, ou o mestre aprovou |
| Inferido | Há fonte, mas a data, a identidade ou a ordem foi deduzida |
| Desconhecido | Nenhuma fonte diz: nunca entra em aprovação em conjunto |

A citação é conferida no texto da fonte. Uma data só vale se estiver escrita no trecho.

| Item | Nova rodada |
|---|---|
| Aberto | Acompanha a proposta nova; o que o mestre escreveu ou escolheu fica por cima. Se a sessão que ele escolheu saiu da proposta, fica o aviso `lost-session` e ele só é aprovado depois de nova escolha, mesmo que as fontes sugiram outra |
| Aberto que saiu das fontes | Some, a menos que o mestre tenha mexido nele ou ainda deva a escolha de sessão pedida por `lost-session` (aviso `gone`) |
| Aprovado | Ganha `update` só se cita outro trecho. A mesma fonte com outras palavras não é novidade |
| Rejeitado, ponto atual aprovado | Não muda |

O item é o mesmo quando cita os mesmos trechos ou fala do mesmo registro. Toda mudança que a rodada faz num item avança a revisão dele, inclusive tirar um
vínculo de quem ela só mantém: uma confirmação aberta antes recebe `REVISION_CONFLICT`.

## Data incerta (`play/when.ts`)

- `play.when` (`day`, `approximate` ou `unknown`, com o texto da fonte) só existe em partida reconstruída. **Sem o campo, a data é exata**: partidas
  antigas não precisam de migração. `startedAt` continua preenchido para dar a ordem.
- **Toda tela que mostra a data de uma partida usa `playDate` ou `playOf`**, nunca `startedAt` direto. O jogador recebe `publicWhen`: sabe que a data é
  incerta, sem ler o texto da fonte.
- Havendo gravação, a hora é a dela e `when` não vale.

## Geração (`server/history/`)

- Etapas: `read` → `sessions` (sessões, depois acontecimentos em partes) → `identities` → `relate` (plano e livro). `future` é uma rodada à parte.
- Fila no Mongo com posse de 60 s, no molde da estruturação. A gravação é uma só, no fim. `recovery.ts` retoma na subida, na leitura da tela e na rotina
  `campaign-history-recovery`.
- Partida que já existe é reconhecida pela data, pelos fatos dela ou pela IA, e aparece como "Já registrado".

## Aprovação (`apply.ts`, `apply-plan.ts`)

Cada item tem a **própria transação**. Se algo mudou desde que o mestre viu (entrada, plano, situação ou item), só aquele item para, com o motivo em
`left`; o resto entra. Repetir o pedido com o mesmo `X-Operation` não grava de novo.

| Item | O que grava |
|---|---|
| Sessão | Partida encerrada com `origin: "import"`, `when` e o resumo. **Não vai para a análise sozinha** |
| Acontecimento | Entrada do diário marcada como acontecida, no lugar certo da cronologia, ligada à partida, aos citados e ao item do plano |
| Quem é quem | Entrada nova ou acréscimo na que existe. Apelido novo nasce secreto |
| Contradição | Nada: decide o que acontece com os dois lados |
| Ponto atual | O "Agora" do plano e a situação no **rascunho** do mestre |
| Próxima preparação | Até três capítulos em linhas gerais e uma sessão, "Sugerido" |

- "Aprovar como não confirmado" grava o texto começando por "Não confirmado:", não marca como acontecido e não toca no plano. Contradição respondida com
  "Não sei" obriga isso nos dois lados. O lado que perdeu não volta nem é aprovado (`CONTRADICTION`) enquanto a resposta não mudar.
- Entrada que já tem o máximo de fontes não perde nenhuma: o item espera, com o motivo (`SOURCES_FULL`).
- Sessão ou acontecimento com item do plano só entra se o plano ainda é o que o mestre viu e o item existe (`PLAN_ITEM_MISSING`). A sessão
  soma em `linked` do plano, na mesma transação, só para colidir com uma edição simultânea: sem essa gravação, ler o plano não bastaria.
- Entrada nova nasce "Só mestre". Texto acrescentado a uma que os jogadores leem entra como bloco `[!segredo]`, a menos que o id dela venha em `share`.
- O plano nunca é reescrito: entra só o vínculo, e item ligado a outro acontecimento não é trocado. Antes da primeira mudança de cada rodada fica uma
  versão `import` ("Antes da reconstrução"), que nunca é apagada.
- Os acontecimentos importados contam nas [divergências](campaign-divergences.md), menos os não confirmados.
- "Sugerir a próxima preparação" exige o ponto atual aprovado. Se o plano já tem uma sessão pela frente, só aponta para ela.

## Retirada (`withdraw.ts`)

"Retirar" desfaz um item; "Desfazer importação", tudo o que entrou junto. Sai só o que a importação acrescentou, e **nada volta a uma cópia antiga**: o
que mudou depois fica e é listado em `kept`. A situação e o "Agora" voltam ao que eram antes só se ninguém os mudou. Partida analisada, com gravação, com
anotação ou editada não sai.

- Cada item confere, na própria transação, se a revisão e a importação ainda são as que o mestre viu. O que foi aprovado de novo enquanto isso fica.
- Capítulo ou sessão sugeridos só saem do plano se estão como a aprovação os deixou e nada aponta para eles: caminho, exigência, escolha de marco,
  preparação, rodada de "Preparar tudo para jogar", partida ou o "Agora".

## Acesso e sigilo

- Sem chave nova no [Perfix](perfix.md): `campaigns.play`, vínculo ativo e propriedade, em toda chamada. O curinga `*` não dá acesso, simulação recebe 404 e
  campanha arquivada é só consulta.
- `campaigns.history.changed` vai só ao mestre, com o `campaignId`. Logs e auditoria (`HistoricoCampanha`) têm ação e contagens, nunca textos ou nomes.
- As entradas publicadas pelo [final da história](campaign-conclusion.md) (DND-173) não são fonte: são texto escrito a partir do que já foi lido.
- Consumo na origem `campaign-history`, com o agente "Estruturador de campanhas".

## API (`/api/campaigns/[id]/history/[[...path]]` → `server/history/route.ts`)

`GET /` e `GET sources`. `POST estimate`, `start`, `future`, `retry`, `cancel`, `commands` (editar, voltar ao proposto, mudar a situação, escolher registro,
responder contradição, mover sessão, dispensar atualização), `approve` (com `X-Operation`) e `withdraw`. `If-Match` leva a revisão da rodada em `start`,
`future` e `retry`; os itens levam a própria revisão no corpo.

A análise de uma sessão reconstruída é pedida em `POST /api/campaigns/[id]/plays/:id/analyze` ("Analisar esta sessão").

## Tela (`components/preparation/history/`)

- Escolher as fontes, com a estimativa de custo → andamento → revisão nas abas Decisões, Sessões, Quem é quem e Ponto atual.
- URL: `area=historico`, `aba` e `proposta` (`world/links.ts`). Fonte aberta a partir de um item leva `volta=historico`.

## Testes

`tests/backend/campaigns/history/` (`rules.test.ts` e `server.test.ts`; a IA simulada em `mocks.ts` lê os códigos do próprio pedido) e
`tests/frontend/campaigns/history/`. A análise a pedido está em `tests/backend/campaigns/closing/closing.test.ts`. Roteiro manual em
[validação da DND-145](../../docs/campaigns/validacao-dnd-145.md).
