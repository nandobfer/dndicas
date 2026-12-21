# DND-117 · Validação de visão e colisão em mapas do battlemap e do editor de paredes na mesa

Use a prévia com dois clientes ao mesmo tempo: o mestre (dono da campanha) e um jogador com personagem na cena.

## Preparação

1. Em **Campanhas → Preparação → Mapas**, gere (ou abra) um mapa pelo battlemap com duas salas ligadas por uma porta, aprove a revisão e **Salvar mapa**.
2. Não use **Aplicar à cena**. Em **Cenas**, crie uma cena nova escolhendo esse mapa na biblioteca.

## Aceite

| # | Passos | Esperado |
| --- | --- | --- |
| 1 | Mestre: abra **Preparar** na cena nova e ligue **Paredes e portas**. | As paredes e a porta do battlemap aparecem no rascunho. Nenhum diálogo "Descartar o rascunho?" abre sozinho. |
| 2 | Mestre: ative a cena. Jogador: com o token na primeira sala, arraste-o rápido em direção à segunda sala, com e sem Shift. | O token para antes da parede, sem aviso de erro. A segunda sala fica escura para o jogador. |
| 3 | Mestre ou jogador: abra a porta e repita o arraste. Feche e tranque; depois marque a porta como secreta. | Com a porta aberta, o token passa e a segunda sala é revelada. Fechada, trancada ou secreta, bloqueia passagem e visão. O jogador não vê a porta secreta. |
| 4 | Mestre: na mesa publicada, ligue e desligue **Paredes e portas** várias vezes, selecione e edite uma parede, sem recarregar. | Nenhum diálogo de descarte aparece, os cliques continuam funcionando e as edições valem na hora. |

## Casos complementares

- Cena criada antes da correção (mapa do battlemap sem paredes): em **Preparar → Paredes e portas**, use **Usar paredes do battlemap**. As paredes entram mescladas com os ajustes existentes; Ctrl/Cmd+Z desfaz. Se cruzarem uma parede da cena, a ação é recusada com orientação para revisar no battlemap. Uma cena que já tem as paredes mas não a porta aprovada também mostra o botão, e a porta entra na parede existente.
- Salve duas revisões do mesmo mapa (a segunda com uma porta corrigida), volte à primeira e guarde um ajuste sem **Salvar mapa**: uma cena nova pela biblioteca recebe a porta da segunda revisão.
- Com a cena ativa e preparação privada não publicada, o editor de paredes da mesa mostra ao mestre o aviso "Há preparação privada nesta cena…". O jogador não vê o aviso.
- Na preparação com troca de mapa pendente, **Descartar rascunho** abre a confirmação; **Voltar** fecha sem enviar e devolve o foco; **Confirmar descarte** envia uma vez. A confirmação diz qual mapa e versão voltam, quantas paredes e portas do rascunho se perdem, quantas entradas do histórico privado são apagadas, quais ajustes de iluminação e da permissão de jogadores abrirem portas voltam ao valor publicado e o que continua publicado.
- Com a mesa aberta e **Paredes e portas** ligado, salve ou descarte a preparação da cena ativa em outra aba: o aviso aparece ou some sem recarregar a mesa.

## Ensaios automatizados

- `tests/frontend/campaigns/barrier-workspace.test.tsx`: carimbo vazio não abre o descarte, mesa publicada sem descarte e com aviso, confirmação única, botão do battlemap.
- `tests/backend/campaigns/battlemaps.test.ts`: cena nova recebe a geometria e a ativação publica; versão sem geometria; comando `battlemap` com mesclagem, carimbo, permissão, conflito e desfazer.
- `tests/backend/campaigns/barrier-access.test.ts`: `pending` só para o mestre; o jogador não recebe grafo, flags nem portas secretas.
- `tests/backend/campaigns/battlemaps.test.ts` (rodada 1 da revisão): último Salvar mapa da versão vence a edição posterior de um rascunho antigo, inclusive em rascunhos legados; porta ausente liga e recupera; porta editada conserva o estado; vão sobreposto é conflito; resumo do descarte.
- `tests/backend/campaigns/battlemap-table.test.ts`: biblioteca e **Aplicar à cena** até a ativação; a projeção que a sala recebe do `commitTable` ao vivo (callback de captura, como em `realtime/room.ts`) entrega ao jogador comum projeção sem grafo e sem a segunda sala com a porta fechada; o movimento é recusado com `MOVE_BLOCKED`; depois de abrir a porta a sala mostra a segunda sala e o token passa.
- `tests/backend/campaigns/battlemaps.test.ts` (rodada 5): sem auditoria, o primeiro Salvar mapa com corpo não vazio vale por ter criado `lastSaved`.
- `tests/backend/campaigns/battlemaps.test.ts` (rodada 4): salvar A de novo depois de B, normalizando uma aprovação anterior à DND-115, volta a valer A; descartar com JSON não vazio num A já salvo mantém B; sem auditoria, só a assinatura do `save` prova o salvamento.
- `tests/backend/campaigns/battlemaps.test.ts` (rodada 3): salvar A de novo com corpo `{}`, sem corpo ou com corpo qualquer volta a valer A; descartes com ou sem corpo não contam. `tests/backend/campaigns/discard-summary.test.ts`: intensidade 0,004 → 0 aparece como 0,4% → 0%.
- `tests/backend/campaigns/battlemaps.test.ts` (rodada 2): salvar A → B → A de novo com conteúdo idêntico em rascunhos legados volta a valer A; descarte com iluminação e permissão de portas ajustadas lista e reverte esses valores.
- `tests/frontend/campaigns/pending-preparation.test.tsx`: o aviso da mesa conectada aparece e some pelo evento privado de cenas.
- `tests/backend/campaigns/battlemap-parity.test.ts`: grafo de `compilePlan` e o mesmo grafo traçado à mão têm os mesmos segmentos sólidos e a mesma colisão (arraste rápido, ponto bruto além da parede) e visão (porta aberta, fechada, trancada e secreta).

## Pendências

A conferência visual na prévia (itens 1 a 4) depende de navegador e fica aberta até ser feita com os dois clientes.
