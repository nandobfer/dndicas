# Módulo: Divergências entre plano e história (DND-133)

Compara o que a mesa jogou com o que estava planejado, dentro da [linha do tempo](campaign-timeline.md). Mostra a causa, a fonte, o efeito e o
que ainda precisa de revisão. Só o mestre vê. **Nada aqui muda o plano, o diário ou as partidas**: quem ajusta a preparação são os
[ajustes](campaign-reconcile.md) (DND-134). O item já ajustado, conferido ou protegido vem com `handled` e sai da contagem de revisão.

## Duas camadas

- **Regras** (`divergence/`, puro): refeitas a cada leitura, sem IA. Se um fato muda, o resultado muda na hora. Nenhuma divergência é gravada.
- **IA**: só o que as regras não enxergam, que é ligar um improviso a um item do plano e notar que um fato contradiz o que um item supõe. Ela nunca
  passa de "Provável", e o que ela ligou não conta como vivido (`likely`, em `story.ts`).

## De onde vem a história

`server/divergence/source.ts` é a única porta de leitura:

- Resultados do roteiro que o mestre **aprovou** na [revisão](campaign-session-analysis.md). Proposta pendente não conta. Se a entrada do diário que
  conta o fato foi excluída ou deixou de estar marcada como acontecida, o fato também não conta.
- Acontecimentos aprovados no [histórico](campaign-history.md) (DND-145), pela partida de cada um. O não confirmado não conta, nem o que a revisão daquela
  sessão já conta. A noite reconstruída leva `when`: mostre a data dela com `playDate`.
- Pistas entregues no [Escudo](campaign-shield.md), depois que a partida é encerrada.
- [Épocas do diário](campaign-journal.md#na-época--hoje-dnd-132): situação, local, posse, vínculo e relações no começo e no fim de cada sessão.
- A versão do plano que cada partida usou: `versions[].plan`, guardada por `keepPlayed` com o motivo `play` ("Usado em jogo") e nunca apagada. Partida
  antiga ou registrada depois de jogada usa a versão mais próxima e vem com `approximate`. Se o roteiro mudou durante o jogo, `earlier` guarda até
  quando cada versão valeu; trocar o vínculo depois de encerrar não conta.

**Dois planos, duas perguntas.** O que cada fato foi (antecipação, substituição, convergência) se decide pelo plano que valia naquele instante
(`graphAt`, em `story.ts`). O que ele ainda alcança se calcula sobre o plano de hoje. Um item vivido pode não existir mais no plano atual: nunca
assuma que `graph.units` o tem; use `unitOf`, que cai na versão daquela noite. Para a hierarquia, use `graphOf`: item e lugares saem sempre da mesma versão. Uma correspondência do mestre com um item que saiu do plano continua
valendo, só sem impacto nas preparações. `former` traz as situações e os trechos que já saíram.

## Tipos

| Tipo | Quando |
|---|---|
| Antecipação | Vivido antes da sessão ou do capítulo previsto no plano usado |
| Adiamento, Omissão | O mestre confirmou "Adiada" ou "Pulada" |
| Substituição | Outra saída da mesma escolha foi vivida, ou um improviso ocupou o lugar do item |
| Invalidação | Uma exigência não pode mais ser cumprida, ou a IA viu uma contradição |
| Ramificação | Trecho vivido que não estava no plano |
| Mudança do mundo, Mudança de relação | Um campo da ficha terminou a sessão diferente de como começou |
| Convergência | O marco previsto foi alcançado por outro caminho, ou antes de uma exigência dele. O que aconteceu depois não a desfaz |

- **"Sem registro" nunca vira omissão.** Não jogado, adiado, pulado e sem registro são situações diferentes (`UNIT_STATES`).
- Exigência "qualquer uma" só quebra quando nenhuma opção resta. O que foi substituído não quebra a exigência de ninguém.
- **Relevância** (peso na história) e **impacto** (o que a preparação precisa) são separados. Só o que já está preparado "pode precisar de revisão"; o
  que é só sugestão "receberá o contexto ao ser preparado".
- `impact.ts` segue dependências e sessões que preveem o item, guardando a cadeia. Quem cita uma ficha que mudou entra por um salto só, e
  dele a cadeia segue apenas para quem depende expressamente: a ficha em comum nunca leva adiante, ou um NPC frequente marcaria a campanha inteira.
  Quem vem logo depois e o que a IA apontou param no primeiro salto. Um ciclo para no primeiro item repetido.

## Dados (`models/divergences.ts`)

| Coleção | O que guarda |
|---|---|
| `campaign_divergence_runs` | Um por campanha: fila, posse, geração, falha e se a IA lê sozinha |
| `campaign_divergence_readings` | O que a IA leu, com o `stamp` do fato e o `target` do item (`targetStamp`): título, texto, nome dos lugares e, nos efeitos, título e resumo do capítulo. Se algo disso muda, a leitura cai. O que entrar no pedido precisa entrar ali |
| `campaign_divergence_decisions` | O que o mestre decidiu, por fato ou por divergência |

A `key` de uma divergência é estável (tipo e do que ela fala): é por ela que a decisão sobrevive ao recálculo. Se o fato mudar depois, a decisão
fica, com `changed`. Gravação nova de decisão ou de leitura precisa chamar `holdDivergences` na transação: é o que impede a [reconciliação](campaign-reconcile.md)
de aplicar com base numa divergência descartada no mesmo instante. Mudar o formato da `key` ou o id de um fato solta as decisões já gravadas.

## Análise da IA (`server/divergence/`)

- Agente **Estruturador de campanhas**, origem de consumo `campaign-divergences`. Etapas `match` (improvisos × itens próximos) e `effects` (um pedido por
  capítulo que ainda vem). A IA cita códigos curtos; o que não existe é descartado.
- `factsChanged` (`queue.ts`) é chamado por tudo o que muda um fato: revisão, partida encerrada e, por `entryFactChanged`, a exclusão ou a marca "Já
  aconteceu" de uma entrada que conta um fato. Espera 2 minutos sem novidade e lê uma vez. Caminho novo que mude fatos precisa chamá-lo.
- Mudar só o plano não chama a IA: a tela oferece "Analisar de novo". Pedido idêntico já respondido não é pago de novo (`payStage`).
- Cada etapa grava ao terminar. Se a segunda falha, a primeira vale.
- `run.round` e `run.cost` trazem o consumo por etapa, da análise atual e da campanha toda, a partir das respostas pagas. O aproveitado não soma.
- `recoverDivergences` retoma na subida do servidor, na leitura da tela (a cada 15 s, no máximo) e na rotina `campaign-divergences-recovery`.

## API (`/api/campaigns/[id]/divergences/[[...path]]`)

`GET /`, `POST analyze`, `POST auto`, `POST matches` e `POST verdicts`. Toda escrita leva `If-Match` e devolve a comparação refeita; decisões levam
também `X-Operation`.

Sem chave nova no [Perfix](perfix.md): `campaigns.play`, vínculo ativo e propriedade da campanha. O curinga e a simulação não dão acesso. Campanha
arquivada só consulta e não chama a IA. `campaigns.divergences.changed` vai só ao mestre, com `{ campaignId }`. Auditoria e logs não levam textos.

## Tela (`components/preparation/timeline/compare/`)

- `compareTimelines` (`divergence/compare.ts`) monta **um roteiro só**, que Mapa, Linha e Lista desenham como qualquer outro. O que não é do plano
  atual entra como `ghosts`, só para leitura. As edições partem sempre do plano puro (`plain`).
  - `improvised`: improviso. `removed`: vivido e depois tirado do plano; volta com os lugares onde ficava naquela noite (`LivedStep.gone`).
  - `original`: como o plano original era. Item com o mesmo nome, lugar e ordem é um só; o renomeado ou movido ganha uma cópia (`originalCopyId`).
- Sem a camada Atual, a base é o próprio plano original salvo, e a tela não edita. Rótulo de rota que mudou só aparece assim: com as duas camadas
  ligadas, a rota comum mostra o rótulo atual.
- A situação de cada item segue a correção do mestre com ou sem "Comparar", no desenho e no painel. O painel lê o que está na tela: sem a camada
  Atual, o item como era no original, só para leitura.
- Plano atual vazio não esconde a história: se há o que mostrar, as visões continuam, com um aviso para criar um capítulo.
- Sem comparar, a tela mostra o passado vivido, com os improvisos, e o futuro de hoje. "Comparar" liga as camadas Original, Vivido e Atual, os
  filtros, a lista e a reprodução.
- Cada camada tem o próprio traço, além da cor (`LINE_STROKES`). O caminho novo se desenha uma vez. Com movimento reduzido, já aparece inteiro.
- A reprodução nunca começa sozinha. O que só o Vivido trouxe (`livedOnly`), com os lugares onde estava, fica escondido até a sessão em que aconteceu.
  O selo, o "Agora" e a seção "Na história" do painel seguem o quadro (`frame.lived`), que usa `livedIn` para incluir o que não é passo do caminho.
- URL: `comparar=sim` e `desvio=<divergência ou improviso>`.
- `DivergenceSummary` mostra o resumo na visão geral e no fim da revisão da sessão.

## Testes

`tests/backend/campaigns/divergence/` (`detect`, `compare` e `server`) e `tests/frontend/campaigns/plan/timeline-compare.test.tsx`. Tela que monta a linha do
tempo precisa simular a rota: use `tests/frontend/campaigns/plan/divergences.ts`. Roteiro manual:
[validação da DND-133](../../docs/campaigns/validacao-dnd-133.md).
