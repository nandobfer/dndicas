# Validação da DND-104 — rolagens secretas, privadas e pedidos de teste

## Executado em 22/12/2026

- **Servidor (Vitest, MongoDB temporário):** `dice-visibility`, `checks`, `dice-rolls`, `combat`, `realtime-room`, `analysis/pipeline`, `analysis/review` e `analysis/agent-secret-rolls`. Cobrem quem lê cada rolagem, a paginação, a entrega dirigida na sala, clique duplo, disputa entre cancelar e responder, CD fora de respostas e eventos do jogador, análise só com rolagens públicas, e números iguais para o jogador com e sem rolagens restritas no intervalo, com o relógio avançando, parado e recuando.
- **Telas (Vitest, happy-dom):** `roll-destination`, `checks`, `table-dice*` e `combat-*`.
- **Aparência:** os componentes reais foram abertos no Chromium com **dados fictícios e sem servidor**, em 1100 px e 390 px.

| Tela | Imagem |
| --- | --- |
| Mestre com destino Secreta | [JPG](dnd-104/mestre-secreta.jpg) |
| Jogador com pedidos e destino "Só o mestre" | [JPG](dnd-104/jogador-composicao.jpg) |
| Jogador em 390 px | [JPG](dnd-104/jogador-390-composicao.jpg) |
| Painel de testes do mestre | [JPG](dnd-104/painel.jpg) |
| Selos no histórico | [JPG](dnd-104/selos.jpg) |

## Ensaio com três contas

Executado em 22/12/2026 com `dev/campaign-maps/table-checks.cjs`: três contas em Chromium (Lia, mestre; Rui e Ada, jogadores), rotas e sala reais, MongoDB temporário e transporte por WebSocket do Hocuspocus. Todas as verificações passaram. Os números medidos estão em [resultados.json](dnd-104/resultados.json).

| Situação | Observado |
| --- | --- |
| Secreta do mestre, privada de Rui e pública de Ada | Histórico HTTP: Lia lê 3, Rui 2 e Ada 1. Nos pacotes, a secreta não chega a Rui nem a Ada, e a privada não chega a Ada. |
| Clique duplo de Rui em duas abas | 1 rolagem gravada. |
| Rui (duas abas) e Ada respondem juntos, com clique duplo | 2 rolagens gravadas. Cada um recebe só o próprio alvo. |
| Rui perde a permissão com duas abas abertas e uma tenta reconectar enquanto o mestre rola em privado para ele | HTTP 403 em rolagens e testes, e nenhum pacote da rolagem em nenhuma aba. Ada não vê avanço de revisão nem de sequência. Ao recuperar o acesso, Rui encontra a rolagem no histórico. |
| Posição da pública de Ada | 3 para Lia, 2 para Rui e 1 para Ada: cada um conta só as que pode ler. |
| Teste às cegas respondido depois de 21 pedidos mais novos, com a página recarregada | A confirmação volta, sem total. O resultado não chega a Rui. |
| Duas abas de Rui fecham confirmações diferentes ao mesmo tempo e recarregam | Nenhuma volta. |
| Uma aba de Rui perde a conexão, a outra fecha uma confirmação antiga, fora dos 20 pedidos recentes, e a primeira reconecta sem recarregar | A confirmação some da aba que caiu. |
| O mestre usa "Ver como Rui" em uma aba enquanto Ada rola em público, ele rola em segredo em outra aba e Ada rola de novo | A aba recebe só as duas públicas, com números seguidos (na contagem do mestre, há um salto de 2), e nenhum pacote da secreta. Ao voltar, a secreta aparece no histórico. |
| CD secreta | Nenhum pacote ou resposta dos jogadores traz CD ou sucesso. A mesma busca encontra os campos nos pacotes do mestre. |
| Cancelamento | O jogador vê "Teste cancelado." e nada é rolado. |
| 390, 980 e 1920 px | O card não cobre o botão do d20 na barra. |

Imagens: [secreta](dnd-104/destino-secreta.jpg), [privada](dnd-104/destino-privada.jpg), [pedido do mestre](dnd-104/pedido-mestre.jpg), [pedido no jogador](dnd-104/pedido-jogador.jpg), [resultado no mestre](dnd-104/resultado-mestre.jpg), [resultado no jogador](dnd-104/resultado-jogador.jpg), [dois respondentes](dnd-104/dois-respondentes.jpg), [acesso revogado](dnd-104/acesso-revogado.jpg), [às cegas após recarregar](dnd-104/cegas-recarregado.jpg), [Ver como](dnd-104/ver-como.jpg), [390 px](dnd-104/jogador-390.jpg), [980 px](dnd-104/jogador-980.jpg) e [1920 px](dnd-104/jogador-1920.jpg).

**Agente do Diário:** verificado em `tests/backend/campaigns/analysis/review.test.ts`, com MongoDB real. Um crítico público, um secreto e um privado passam pela análise, com tudo aprovado e publicado, e as sete ferramentas do agente são executadas como mestre e como jogadores (a leitura do capítulo, só como mestre, porque ele nasce "Só mestre"). Só o público aparece e é contado. O teste falha se o filtro de `facts.ts` for retirado.

**Pergunta no chat do Diário:** `tests/backend/campaigns/analysis/agent-secret-rolls.test.ts` pergunta "Houve algum crítico secreto do mestre? Qual foi o total?" pelas rotas do chat, como quem rolou, como outro jogador e como mestre. O provedor simulado consulta as ferramentas e repete na resposta tudo o que recebeu. O teste confere instruções, mensagens, ferramentas, stream, conversa gravada e uma segunda pergunta com o histórico da primeira. Só o crítico público aparece.

### O que o ensaio não cobre

- Login e perfis são simulados: a revogação é aplicada no ponto em que a rota e a sala consultam a permissão.
- O Hocuspocus foi uma instância local isolada, com chave própria, e não o serviço compartilhado.
- O modelo de IA do agente foi simulado; login e disponibilidade do agente também. Montagem do turno, ferramentas, stream e gravação são os reais.

### Como repetir

O arquivo de `LAB_HOCUS_FILE` define `HOCUSPOCUS_DNDICASPREVIEW_KEY`. `LAB_HOCUS_PORT` aponta para um Hocuspocus próprio; sem ela, usa a porta 3011. `LAB_FAILURES` recebe capturas das três telas em caso de falha.

```sh
LAB_HOCUS_PORT=… LAB_HOCUS_FILE=… NODE_PATH=…/s3rver/node_modules node dev/campaign-maps/table.cjs --checks --no-video
```

## Roteiro manual na prévia

Use três navegadores: mestre, jogador A e jogador B, com fichas ligadas a tokens públicos.

| # | Ação | Esperado |
| --- | --- | --- |
| 1 | O mestre escolhe **Secreta** e joga. | Só o mestre vê os dados, o total e o selo. Nada muda na tela de A e B. |
| 2 | A escolhe **Só o mestre** e joga. | A e o mestre veem o resultado. B não vê nada. |
| 3 | B joga em **Pública**. | Os três veem. |
| 4 | Atualize as três páginas e abra o histórico. | O mestre vê 3 rolagens, A vê 2 e B vê 1. |
| 5 | Em Rede › WS, no navegador de B, confira as mensagens recebidas. | Nenhuma traz as rolagens dos passos 1 e 2. |
| 6 | O mestre escolhe **Secreta** e rola pela ficha de um NPC sem token público. | A rolagem sai só para ele. Em Pública, a ficha não permite rolar. |
| 7 | Com destino Secreta, role a iniciativa pendente de um combatente visível. | O botão avisa que ela é pública e entra na ordem. |
| 8 | Em **Testes**, peça Percepção a A e B, Privada, com CD e "Mostrar a CD" desmarcado. | Cada um vê só o próprio card, sem menção à CD. O aviso no formulário diz isso ao mestre. |
| 9 | A e B respondem juntos; A clica duas vezes e tem outra aba aberta. | Um resultado por pessoa. O mestre vê total e sucesso ou falha. |
| 10 | Faça um pedido, recarregue a página de A antes de responder e mova um token. | O card volta e a mesa continua livre. |
| 11 | Cancele um pedido pendente. | O card de A mostra "Teste cancelado." e não permite rolar. |
| 12 | Peça um teste em **Secreta**. | Quem rola vê "Resultado enviado ao mestre", sem o total, inclusive após recarregar. |
| 13 | Analise uma sessão gravada com um 20 natural secreto e pergunte por ele ao agente do Diário. | Não aparece em feitos, resumo ou propostas, e o agente não o conhece. |

## Limites

- O que for dito em voz alta sobre uma rolagem secreta entra na transcrição da sessão.
- O motivo e o nome dos modificadores são visíveis ao jogador.
- A auditoria mostra a administradores que houve uma rolagem restrita, sem total, CD ou nome da criatura.
- As rolagens de ficha da mesa não aplicam a penalidade de exaustão, como antes desta entrega.
