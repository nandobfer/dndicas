# Validação DND-114: autoria pelo personagem, bloqueio de parede silencioso e token sem botão flutuante

Mesa publicada: `/campanhas/[id]?mesa=1`, com o mestre e um jogador em navegadores separados.

## Situação

- Testes automatizados: verdes (lista abaixo).
- Prévia: **pendente**. Nesta etapa não foi feito build nem subida da prévia. O roteiro abaixo deve ser executado e as evidências anexadas aqui.

## Roteiro na prévia

### Autoria

| # | Quem age | Seleção no início da ação | Ação | Esperado (para o mestre e para o jogador) |
|---|---|---|---|---|
| 1 | Mestre | nenhuma | rolar 1d20 pela barra | cartão ao vivo e histórico com `mestre` |
| 2 | Mestre | NPC público "Lobo" | rolar, Apontar, desenhar, mover o cursor | `Lobo` no cartão, no histórico, no marcador, no inspetor do desenho e no cursor |
| 3 | Mestre | NPC oculto ou na camada do mestre | rolar | `mestre` |
| 4 | Mestre | dois tokens | rolar | `mestre` |
| 5 | Jogador | nenhuma | rolar, Apontar, medir | nome do token do próprio personagem |
| 6 | Jogador | NPC sem controle | rolar | nome do próprio personagem |
| 7 | Jogador | NPC delegado (com mover), mesmo travado | rolar, Apontar | nome do NPC |
| 8 | Jogador sem personagem | nenhuma | rolar | nome da conta |
| 9 | Qualquer | token selecionado, depois limpar a seleção (clique no vazio) antes de rolar | rolar | volta ao padrão (`mestre` ou o personagem) |
| 10 | Qualquer | token selecionado e troca para Apontar (P) | Apontar | sai pelo token selecionado |
| 11 | Qualquer | rolagem pela ficha da criatura | rolar | nome da criatura da ficha |
| 12 | Qualquer | — | recarregar a página | histórico mantém os nomes gravados |

### Movimento bloqueado

1. Arrastar o personagem contra uma parede e soltar além dela: volta à posição oficial **sem toast**.
2. Repetir com a seleção mista (token + desenho): sem toast.
3. Desconectar a rede e mover: o aviso de conexão continua.
4. Mestre altera paredes enquanto o jogador arrasta: o aviso de paredes alteradas continua.

### Botões do token

1. Clicar num token como mestre e como jogador: não aparece botão flutuante "Propriedades" nem "Enquadrar".
2. Botão direito no token: o menu de contexto mantém "Propriedades" (mestre) e "Enquadrar".
3. Em tablet/celular: toque longo no token deve abrir o menu de contexto (o navegador dispara `contextmenu`). Se não abrir, o jogador em toque perde o "Enquadrar" e isso precisa ser sinalizado.

## Testes automatizados

- `tests/backend/campaigns/acting.test.ts`: as quatro linhas da tabela, token oculto/camada do mestre/pseudo, NPC sem controle, NPC delegado travado, vários personagens, sem personagem.
- `tests/backend/campaigns/dice-rolls.test.ts`: `mestre`, nome do token, repetição com o nome original, jogador sem controle, auditoria com `as`, histórico.
- `tests/backend/campaigns/drawings.test.ts` e `tokens.test.ts`: `authorName` na criação, preservado na edição do mestre e no desfazer.
- `tests/backend/campaigns/realtime-room.test.ts`: nome em `reserved`, `frame`, `finishing` e `cursor`.
- `tests/frontend/campaigns/barrier-realtime.test.ts`: `refused` com `MOVE_BLOCKED` vira `MoveBlocked`; recusa genérica mantém a mensagem; a fila recebe o motivo.
- `tests/frontend/campaigns/table-acting.test.ts`: regra do token ativo e congelamento no gesto e no cursor.
- `tests/frontend/campaigns/token-workspace.test.tsx`: sem botão flutuante; inspetor pelo botão direito.
