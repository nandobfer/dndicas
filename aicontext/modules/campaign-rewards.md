# Recompensas e documentos da sessão (DND-138)

O mestre planeja prêmios e documentos no [roteiro](campaign-sessions.md) e os entrega ou revela pela aba **Entregas** do
[Escudo](campaign-shield.md). Nada chega a um jogador sem um clique ali, com ou sem partida aberta.

## O que se promete × o que foi entregue

| Dado | Onde |
| --- | --- |
| Moedas, itens, tipo de cada linha | bloco `reward` do roteiro (`coins` e `items[].type`, opcionais: roteiro antigo vale como tesouro) |
| Para quem é, com quem está | `campaign_rewards`, um por bloco (`_id` é o id do bloco), com `revision` |
| Cada entrega, transferência e desfeito | `campaign_reward_moves`: **nunca é apagado nem alterado**, só marcado com `undoneBy` |
| Texto de um documento | entrada do [diário](campaign-journal.md) do tipo `document` |

- Tipos (`rewards/constants.ts`): `treasure`, `special`, `narrative` e `document`. As moedas do bloco são a linha `coins`. Documento
  não é entregue: é revelado.
- Com partida aberta, vale a versão do roteiro que ela usa. Linha que saiu do roteiro depois de entregue continua na tela, sem total.
- `narrative` fica registrada por pessoa e não muda a ficha.
- Mudar de item para `narrative` (ou o contrário) uma linha já entregue abre **outra** linha (`lineKey`, `<id>:<natureza>`). A antiga guarda
  tipo e posse, e ainda pode ser transferida ou desfeita na ficha. Enquanto alguém tem o prêmio, o registro do diário ligado a ele não muda.
- Cada linha `document` tem o **seu** documento, criado e ligado pelo id da linha. Nome igual nunca aproveita outro: só a escolha do mestre
  no roteiro liga um que já existe.

## Entregar, transferir e desfazer (`server/rewards/commands.ts`)

- **Uma transação só**: ficha, posse, "Com quem está" do diário, fato da partida e lançamento. Falhou uma parte, nada fica.
- `X-Operation` tem índice único por campanha: repetir, em sequência ou em paralelo, devolve o estado sem entregar de novo. Outro pedido
  sem saldo recebe 409 `REWARD_TAKEN`, com o nome de quem já está com o item.
- A posse guarda o id da linha criada na ficha (`holdings[].rowId`). Transferir e desfazer mexem **exatamente nessa linha**, nunca em
  outra de mesmo nome.
- **A ficha é do jogador.** Se ele gastou as moedas ou apagou o item, o servidor responde `SHEET_SHORT` e não altera nada. A tela oferece
  **Corrigir só o registro** (`recordOnly`), que muda a posse e deixa as fichas como estão. Nunca crie saldo nem deixe moeda negativa.
- Só recebe quem tem **vínculo ativo** (`receiversOf`, na transação, e a mesma regra na lista `party`). Sair da campanha não desativa a
  ficha, então a ficha ativa não basta. O que a pessoa já tinha ainda pode ser passado a outra ou desfeito.
- `receiversOf` **escreve** no vínculo (`hold`, em `server/hold.ts`) para colidir com quem sai ao mesmo tempo. Só ler deixaria a entrega
  confirmar com um vínculo que já acabou.
- **Desfazer não é uma entrega nova**: o prêmio volta para a ficha de antes, mesmo que a pessoa já tenha saído. A tela avisa (`fromLeft`), e
  dali o mestre ainda pode transferi-lo. Se essa ficha não está mais na mesa, a resposta é `SHEET_SHORT`, com **Corrigir só o registro**.
- Moedas não são trocadas entre si. A divisão igual mostra a sobra antes de confirmar, e ela continua por entregar.
- Item ligado a um registro do diário atualiza o "Com quem está" dele (`followHolder`), sem mudar quem lê a entrada. Com mais de um dono,
  o campo fica vazio. Desfazer tudo devolve o que o mestre tinha posto, ou o que ele pôs depois.
- Com a partida **desta sessão** aberta, a entrega cria um fato no Registro dela; prêmio de outra sessão não entra. Desfazer o retira e, se a revisão já o leu, a análise volta à fila.

## Revelar e recolher (`server/journal/reveal.ts`)

- Os dois passam por `nextPublication`, como qualquer salvamento do diário. **Não crie outro caminho para o texto chegar ao jogador.**
- Revelar só **soma** leitores; recolher só tira e pede confirmação. Recolher não libera texto que ainda esperava.
- `readers` diz quem consegue abrir **agora**: há texto publicado, vínculo ativo, conta ativa e permissão para jogar. A confirmação de
  recolher conta por ele quem perde e quem mantém o acesso. "Quem vê" (`visibility`) é outra coisa: só diz a quem foi liberado.
- `GET …/reveal` monta a cópia com a mesma rotina, sem gravar: o que o mestre confere é o que eles recebem. Imagem "Só mestre" bloqueia,
  e `blocked` diz por quê.
- Recolher tira texto e arquivos, e a janela aberta do jogador se fecha. O que já foi lido ou baixado não volta, e a tela diz isso. A mesma
  imagem compartilhada pela Biblioteca é outro acesso: aparece em `shares` e é revogada lá.
- **Abrir na tela** envia `document-present` pela sala, só com identificadores, e a sala confere cada destinatário. O cliente
  (`DocumentPresenter`) busca o texto no diário, ignora aviso repetido e confere o acesso a cada 20 s.

## API

- `/api/campaigns/[id]/rewards/[[...path]]?session=`: `GET /`, `POST :bloco/recipients`, `:bloco/deliver`, `:bloco/transfer` e
  `:bloco/undo/:lançamento`, com `If-Match` e `X-Operation`.
- `/api/campaigns/[id]/journal/entries/:id/`: `GET reveal`, `POST reveal`, `withdraw` e `present`, com `If-Match`.

## Acesso e sigilo

Sem chave nova no [Perfix](perfix.md): `campaigns.play`, vínculo ativo e propriedade da campanha. Simulação recebe 404 e campanha
arquivada só consulta. `campaigns.rewards.changed` vai só ao mestre. `campaigns.rewards.received` vai só a quem recebeu e vira o aviso
"Você recebeu algo novo na ficha", sem nome nem valor. Auditoria leva ids e contagens.

## Limites atuais

- Só o mestre transfere. Experiência não é prêmio daqui.

## Testes

`tests/backend/campaigns/rewards/`, `tests/backend/campaigns/journal/reveal.test.ts` e
`tests/frontend/campaigns/shield/handouts.test.tsx`.
