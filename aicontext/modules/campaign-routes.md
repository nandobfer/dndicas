# Caminhos de duração (DND-175)

O mestre compara três versões da mesma sessão antes de jogar: **Essencial** (curta), **Planejado** (o roteiro como ele escreveu) e
**Estendido** (com mais cenas). Vale para campanha e para one-shot, uma sessão por vez. Abre em **Caminhos**, no
[roteiro](campaign-sessions.md) (`area=sessoes&roteiro=<id>&caminhos=<essencial|planejado|estendido>`). Só o mestre vê.

**Um caminho é uma camada sobre o roteiro, não outro roteiro.** Só as diferenças são gravadas. NPC, mapa, imagem e trecho continuam sendo os
mesmos registros, e o que o mestre muda no roteiro aparece nos três.

## Dados

| Onde | O que é |
| --- | --- |
| `campaign_session_routes` (`models/session-routes.ts`) | `_id` é o id da sessão. Guarda `routes.essential`, `routes.extended`, `applied`, `added` e `revision` |
| `campaign_session_route_runs` | Andamento do pedido à IA, um por sessão e caminho, à parte para não disputar gravação com o que o mestre ajusta |
| `campaign_session_versions`, motivo `play` | A cópia do roteiro da partida leva em `route` o caminho com que ela começou |

- O **Planejado não é gravado**. Sessão sem documento está nele, e por isso não houve migração.
- `applied` é a **cópia** do caminho no momento da escolha. Ajustar a proposta depois não muda o que já vale: a tela avisa (`stale`) e o mestre
  escolhe de novo.
- `added` são as cenas do plano que nasceram no Estendido. Elas ficam de fora dos outros dois caminhos.
- Cada cena alterada tem estado (mantida, condensada, ampliada ou pulada), minutos, o que muda, a transição, a trava e `print`, a impressão da
  cena quando a linha foi escrita. Se a cena mudar no roteiro, sai um aviso.
- `clues` diz para que cena vai a pista de uma cena que saiu. `extras` são as cenas novas, até 6, que só citam o que já existe na campanha.

## Regras puras (`session-routes/`)

- `effective.ts` é a **única conta** do que um caminho deixa no roteiro (`routeScenes`, `cluePlaces`, `effectiveScript`, `routeTiming`). Roteiro,
  linha do tempo, Conferência, ritmo, improviso, análise e Escudo leem daqui. Não refaça essa conta numa tela.
- Cena já jogada é igual em todos os caminhos. Cena com trecho bloqueado não é pulada nem condensada, mesmo que o bloqueio venha depois da
  proposta. Pista bloqueada não muda de cena, nem à mão, nem pela IA, nem no Escudo: a saída é manter a cena em que ela é descoberta.
- `check.ts` separa o que impede do que avisa. **Impede** só o que o próprio caminho quebrou:
  - pista importante sem nenhuma forma de ser descoberta. Outra sessão só a substitui se usar o mesmo registro do tipo **Pista** do Diário: duas
    pistas sobre o mesmo NPC não dizem a mesma coisa;
  - cena, acontecimento ou marco mantido que depende de algo que saiu;
  - nenhuma cena no caminho.
- **Avisa**: cena obrigatória pulada, pista importante com uma forma só, pista que outra sessão usa, falta de duração, transição ou mapa, tempo
  fora do desejado e cena que mudou. O que já era problema no Planejado nunca impede, e voltar ao Planejado é sempre aceito.
- `alternatives.ts` oferece lugar para a pista perdida sem IA: cenas em que a mesma fonte já aparece, as demais cenas mantidas, ou condensar em vez
  de pular.
- Tempos iniciais, editáveis: metade da duração no Essencial e 25% a mais no Estendido, em passos de 15 min (`routeTarget`).

## Servidor (`server/session-routes/`)

`/api/campaigns/[id]/session-routes/[sessionId]/[[...action]]`: `GET`, `POST estimate`, `start` e `clue-options` (202), `stop`, `edit` e
`choose`. `edit` e `choose` levam `If-Match` com a revisão dos caminhos, zero enquanto nada foi gravado.

**Escolher** (`choose.ts`) é uma transação: confere acesso, revisão, cenas jogadas, pedido em curso e impedimentos.

- Recusa com partida aberta (`PLAY_OPEN`) ou sessão que já aconteceu. Ela também escreve na campanha, para esperar uma partida que esteja
  começando ao mesmo tempo.
- Na primeira escolha do Estendido, guarda cópia do roteiro e cria as cenas novas no plano com o **mesmo id** da proposta, como opcionais. Repetir
  não duplica. A que o mestre excluir do plano depois não volta sozinha.
- O roteiro continua mudando depois da escolha. `blocked`, na leitura, diz por que o caminho em uso não serve mais, e começar a partida confere de
  novo na transação (`requireUsableRoute`, erro `ROUTE_BLOCKED`). O mestre ajusta e usa de novo, ou volta ao Planejado.
- Trocar de caminho não apaga nada: as cenas de fora continuam no roteiro.

**IA** (`draft.ts`): uma chamada por caminho ou por pista, só quando o mestre pede, com a estimativa de custo antes. Usa o agente da
[estruturação](campaign-structure.md), com a origem `campaign-routes`.

- Sem fila, sem retomada e sem nova tentativa sozinha. Repetir a mesma `operation` não paga outra. Se o servidor cair, vira falha
  (`expireRoutes`, na leitura e na rotina de 1 minuto).
- A resposta usa códigos do que já existe. Código desconhecido é descartado, e os minutos são somados no servidor.
- A IA **não pula cena obrigatória**; o mestre pode. O que ele travou e o destino que deu às pistas ficam.
- Se o roteiro não couber no pedido, todos os textos vão abreviados por igual, e a tela avisa (`shortened`).
- Enquanto a proposta do caminho está em curso, ele não aceita mudança. O outro aceita. Sem IA, tudo pode ser montado à mão.

## Onde o caminho escolhido vale

| Tela | O que muda |
| --- | --- |
| [Conferência](campaign-ready.md) | O que só aparece em cenas de fora vai para "Fora do caminho": não é pendência, e "Preparar tudo" só o prepara se o mestre pedir por ele |
| [Ritmo da partida](campaign-shield.md#ritmo-da-partida-dnd-172) | Duração, minutos e cenas do caminho |
| [Escudo](campaign-shield.md) | Nome e tempo no cabeçalho, instruções na cena e as demais em "Fora deste caminho", todas ainda consultáveis. Muda só ao adaptar o restante |
| [Linha do tempo](campaign-timeline.md) | Seletor e o que falta preparar no painel, e marcas nas três visões, sem mover a câmera nem mudar o plano. Somem ao comparar com a história |
| [Improviso](campaign-improvisation.md) e [análise](campaign-session-analysis.md) | A cena de fora chega marcada, e a análise não a dá por prevista |

A partida usa o caminho com que começou. Durante o jogo, o mestre pode [adaptar o restante](campaign-shield.md#adaptar-o-restante-dnd-178) (DND-178):

- O caminho da partida mantém a `key` e ganha `adapted: true`. Um Planejado adaptado também tem diferenças (`plan`), e `check.ts` o trata como os outros: o
  que ele quebrou impede. Não teste `key === "planned"` para saber se há diferenças.
- A adaptação fica só na partida. O caminho em uso na preparação, as propostas e o texto das cenas não mudam.

## Acesso e sigilo

Sem chave nova no [Perfix](perfix.md): `campaigns.play`, vínculo ativo e propriedade da campanha em toda chamada. Simulação de outro usuário
recebe 404, e campanha arquivada é só consulta. Nada vai para jogador, diário ou evento: reaproveita `campaigns.session-prep.changed` e o aviso do
plano, só com a campanha. Auditoria leva ação, caminho e contagens. Na [biblioteca de aventuras](campaign-adventures.md), os caminhos vão
com as cenas, e a escolha volta ao Previsto: ela era daquele grupo. As propostas da IA em andamento não vão.

## Tela (`components/preparation/routes/`)

- Em tela larga, os três caminhos lado a lado, alinhados por cena. Em **contêiner** estreito, um por vez, mantendo a cena selecionada.
- **Só diferenças** e as setas de diferença anterior e próxima servem para percorrer o que muda. Impedimentos ficam no topo e levam à cena.
- A cena aberta de cada sessão e o último caminho em que ela esteve à vista ficam em `SessionsView`: voltar ao roteiro e reabrir a comparação traz
  os dois. Sem cena aberta, ou se ela saiu de todos os caminhos, a comparação abre no caminho em uso.
- O estado da cena vale na hora. Texto e minutos esperam Salvar e ficam em `sessionStorage` (`useRouteDrafts`): erro, conflito, troca de caminho e
  recarregar a página não os apagam.

## Medição

`preparation.route.compare`, `route.run`, `route.choose` e as séries `route_choices_total` e `route_issues_total`: ver
[telemetria da Preparação](preparation-telemetry.md).

## Limites atuais

- Um caminho não reordena cenas: ele encurta, amplia, pula e acrescenta.
- A dependência conferida é a do plano (`requires`) e a das pistas. O que só está escrito no texto livre não é detectado.

## Testes

`tests/backend/campaigns/session-routes/`, `tests/frontend/campaigns/routes/` e os casos marcados com DND-175 na linha do tempo, na Conferência, no
Escudo, no ritmo e na telemetria.
