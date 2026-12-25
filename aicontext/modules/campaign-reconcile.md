# Módulo: Ajustes da preparação (DND-134)

Quando a história muda de rumo, propõe ajustes no que já está preparado e ainda não foi jogado. O mestre confere, aplica e desfaz. Parte da
[comparação com a história](campaign-divergences.md): é ela que diz o que mudou, com que evidência e o que isso alcança. A outra entrada são os
[pedidos do mestre](#pedidos-do-mestre-dnd-143).

**Nunca mudam aqui:** a história vivida, o diário, o plano original e a cena publicada. Nada vai para o jogador.

## O que pode mudar (`reconcile/scope.ts`, puro)

Um item só recebe proposta se está preparado, não foi jogado e é alcançado por uma divergência que vale.

| Situação | O que acontece |
|---|---|
| Sessão ou capítulo só sugerido | Nunca recebe proposta. Lê o diário atualizado quando for preparado |
| Marco do capítulo previsto numa sessão sugerida | Pode mudar, porque é texto do capítulo. A sessão não muda |
| Cena jogada, pista encontrada, texto geral de sessão já começada | `played`: não muda |
| Cena na mesa, em qualquer andar | `live`: não muda enquanto estiver lá |
| Encontro já iniciado | `fighting`: não muda |
| Travado ou protegido pelo mestre | `locked`, `protected`: só o aviso, sem texto proposto |
| Escrito ou editado pelo mestre (`mine`) | Recebe proposta, mas fica fora do aceite em lote |
| Afetado, mas fora do escopo escolhido | Aviso com atalho para ampliar |

O escopo é feito de sessões, capítulos ou cenas (`inScope`). O inicial é a próxima sessão preparada e o capítulo dela; vindo de uma cena, só a cena.
Em "Só uma cena", escolher outra troca a de antes, sem mexer no que foi escolhido em outros lugares (`toggleScene`).
Pedido à IA, lista, lote e aplicação valem só para o escopo: o que foi aceito fora dele espera.

## Itens e decisões

- Item (`Target`): nó do plano, parte do capítulo (`brief`) ou trecho do roteiro (`script`).
- Causa: `mark` = `key` da divergência + `stamp` do fato. O que foi tratado vale para aquela `mark`: se o fato mudar, o item volta a pedir revisão.
- Ação da proposta: `adapt` (só os campos necessários; mapa, imagem, fichas e plano do encontro continuam), `keep` (nada a mudar, com o motivo) ou
  `archive`.
- Decisão do mestre: aceitar (com ou sem editar), pedir outra, manter o original, rejeitar ou proteger. Aceitar **não grava** na preparação: só a
  aplicação grava. Rejeitar deixa o item pendente; manter o original encerra a pendência para aquela causa.
- Todo item vai com um `stamp` do que o mestre viu. Se algo mudou, o servidor recusa. Se o texto mudou depois da proposta, `clashes` faz a tela mostrar
  antes, proposta e agora, e o mestre escolhe.
- O rascunho separa o que o mestre digitou (`fields`) do que a proposta trouxe (`proposed`). O que ele não tocou acompanha o item: se o campo mudou
  em outra janela, fica o texto de agora, e o proposto só entra se ele escrever.
- Aceitar um arquivamento guarda o resumo do que sai junto (`takesOf`: itens, trechos e ligações cortadas). Se isso mudar, o aceite deixa de valer
  (`reopened`) e o mestre confere de novo.

## Pedidos do mestre (DND-143)

A [coerência e a simulação](campaign-coherence.md) encaminham ajustes para cá. Cada um é um documento em `campaign_reconcile_requests`, com o texto que o
mestre confirmou, os itens e a base (`basis`) que o justificava.

- `withRequests` (`server/reconcile/requests.ts`) os soma às causas das divergências, com `CauseInfo.request`. Daí em diante valem as mesmas travas,
  conflitos, aplicação e desfazer.
- **Um pedido não é um acontecimento.** `facts` e `sources` ficam vazios, e a IA o recebe em `<pedidos-do-mestre>`, separado de `<acontecimentos>`. Sem pedidos,
  o texto enviado à IA é o de antes, e as respostas já pagas continuam valendo.
- A `mark` leva o `stamp` da base: se ela muda, a proposta fica desatualizada. O texto dos próprios itens fica fora da base, para a aplicação não reabrir
  o pedido. Um pedido atendido não volta sozinho; quem conta o que há de novo é a verificação.
- **Só um pedido troca ligações.** `reconcile/patch.ts` trata como campos `link:` a fonte e a cena de uma forma de descobrir, o NPC do trecho, quem participa, a
  recompensa e os envolvidos, com as mesmas travas, conflitos e desfazer do texto. A IA as recebe por código, em `<ligacoes>`
  (`server/reconcile/choices.ts`), e um código fora da lista derruba a proposta inteira do item, porque o texto diria uma coisa, e a ligação, outra; quem morreu ou sumiu não é oferecido. No editor, elas são seletores por nome.
  Por acontecimento, a proposta continua mudando só o texto, e uma ligação que muda não refaz a leitura paga.
- Ao desfazer, uma ligação com registro já excluído fica como está; o resto volta.
- `holdRequests` segura a base durante a aplicação, como `holdFacts` faz com os fatos.

## Aplicar, desfazer e reaproveitar (`server/reconcile/`)

- `apply.ts`: uma transação para o plano e para os roteiros de todas as sessões. Confere tudo de novo e grava tudo ou nada.
  Os fatos são lidos na mesma transação que a preparação, e `holdFacts` marca os documentos deles: uma correção no diário ao mesmo tempo faz a
  aplicação recomeçar com o fato novo. As decisões e leituras da comparação podem nem ter documento ainda: quem as grava e quem aplica disputam o da
  campanha (`holdDivergences`).
- A auditoria de aplicar, desfazer e reaproveitar é gravada na mesma transação: sem ela, nada muda.
- `write.ts`: `Writer` guarda uma cópia do plano e de cada roteiro antes de gravar, com o tipo `reconcile`, que a limpeza das versões automáticas não
  apaga. Qualquer gravação nova de ajustes passa por ele. Avisos e redistribuição do elenco só depois do commit (`wrote`).
- `undo.ts`: volta **campo a campo**. O que ainda está como a aplicação deixou volta sozinho; o que foi editado depois só volta se o mestre marcar; o que já
  foi jogado fica. Restaurar a versão inteira apagaria edições posteriores, por isso não é usada aqui.
  O `stamp` da confirmação leva os ids reais do que a tela resume em texto (`raw`): dois itens de mesmo nome não se confundem.
- Arquivar tira a cena do plano e guarda tudo em `campaign_reconcile_shelf`: nós, trechos, plano do encontro e as ligações cortadas
  (`reconcile/archive.ts`). As dependências cortadas são registradas como ficaram depois da aplicação **inteira**, e as cenas dela voltam juntas. Uma
  dependência que o mestre mudou depois aparece no desfazer como escolha. A cena da mesa, o mapa e as imagens não são apagados.
- `reuse.ts`: copia uma cena ou um encontro guardado ou não jogado para uma **sessão já preparada**, com ids novos e os mesmos recursos. Resultado e estado de combate não vão.
- `X-Operation` é o id da aplicação. Repetir, ou pedir duas vezes ao mesmo tempo, não grava de novo.

## IA

- Só roda quando o mestre pede. Agente **Estruturador de campanhas**, origem de consumo `campaign-reconcile`, com um pedido por sessão ou capítulo.
- Responde por códigos curtos. Item, campo ou citação fora do que foi enviado é descartado. Pedido idêntico já respondido não é pago de novo.
  Uma alternativa ("Pedir outra") e o fim da rodada são gravados juntos: a retomada não pede outra.
- Os itens protegidos vão no pedido como fixos: a IA adapta o resto em volta deles.
- Fila, posse e falha ficam em `campaign_reconcile_runs`. `recoverReconcile` retoma na subida do servidor, na leitura da tela (a cada 15 s, no máximo) e
  na rotina `campaign-reconcile-recovery`.

## Dados (`models/reconcile.ts`)

`campaign_reconcile_runs` (rodada), `_items` (proposta e decisão por item), `_applications` (histórico, com antes e depois por campo), `_guards` (protegido e
já tratado), `_shelf` (guardados) e `_requests` (pedidos do mestre).

`cycle` e `metered` na rodada servem só à [coleta](preparation-telemetry.md#séries-do-servidor): desligada, não são lidos nem gravados.

## API (`/api/campaigns/[id]/reconcile/[[...path]]`)

`GET /`, `POST propose`, `another`, `decide`, `apply`, `undo/[aplicação]` e `reuse`. Toda escrita leva `X-Operation` e devolve a tela refeita. `propose` e `another`
levam também `If-Match` com a revisão da rodada.

Sem chave nova no [Perfix](perfix.md): `campaigns.play`, vínculo ativo e propriedade da campanha. O curinga e a simulação não dão acesso. Campanha
arquivada só consulta. `campaigns.reconcile.changed` vai só ao mestre, com `{ campaignId }`. Auditoria e logs não levam textos.

## Tela (`components/preparation/timeline/reconcile/`)

- Abre dentro da linha do tempo com `ajustes=sim`, ou `ajustes=<item>` para ir direto a ele. Entradas: a barra da comparação e "Ajustar" no painel de cada
  divergência.
- Regras de botões, limites e textos em `reconcile/view.ts`; os componentes só desenham.
- Recusado pelo servidor, o texto em edição continua na tela. Sem resposta, o mesmo pedido repetido leva o mesmo `X-Operation`.
- Depois de aplicar, só os itens mudados se destacam na linha do tempo. Com movimento reduzido, sem animação.
- Na comparação, item tratado ou protegido vem com `handled` e sai da contagem de revisão (`withHandled`, em `source.ts`).

## Testes

`tests/backend/campaigns/reconcile/` (`rules` e `server`, com a IA simulada em `mocks.ts`) e `tests/frontend/campaigns/reconcile/`. Roteiro manual:
[validação da DND-134](../../docs/campaigns/validacao-dnd-134.md).
