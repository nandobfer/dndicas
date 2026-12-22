# Validação da DND-104 — rolagens secretas, privadas e pedidos de teste

## Executado em 22/12/2026

- **Servidor (Vitest, MongoDB temporário):** `dice-visibility`, `checks`, `dice-rolls`, `combat`, `realtime-room` e `analysis/pipeline`. Cobrem quem lê cada rolagem, a paginação, a entrega dirigida na sala, clique duplo, disputa entre cancelar e responder, CD fora de respostas e eventos do jogador, e análise só com rolagens públicas.
- **Telas (Vitest, happy-dom):** `roll-destination`, `checks`, `table-dice*` e `combat-*`.
- **Aparência:** os componentes reais foram abertos no Chromium com **dados fictícios e sem servidor**, em 1100 px e 390 px.

| Tela | Imagem |
| --- | --- |
| Mestre com destino Secreta | [JPG](dnd-104/mestre-secreta.jpg) |
| Jogador com pedidos e destino "Só o mestre" | [JPG](dnd-104/jogador-composicao.jpg) |
| Jogador em 390 px | [JPG](dnd-104/jogador-390-composicao.jpg) |
| Painel de testes do mestre | [JPG](dnd-104/painel.jpg) |
| Selos no histórico | [JPG](dnd-104/selos.jpg) |

## Pendente

O ensaio com três contas em navegadores reais, pela rede do Hocuspocus, **ainda não foi executado**. O roteiro está em `dev/campaign-maps/table-checks.cjs` e também nunca rodou: pode precisar de ajustes na primeira vez. Ele exige o arquivo privado do namespace de prévia, conforme o [laboratório da DND-110](validacao-dnd-110.md):

```sh
LAB_HOCUS_FILE=… NODE_PATH=…/s3rver/node_modules node dev/campaign-maps/table.cjs --checks --no-video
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
