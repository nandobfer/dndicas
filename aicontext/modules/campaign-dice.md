# Dados da mesa publicada · DND-91

`sheet-roll` leva uma escolha mecânica e a revisão da instância. `resolveRoll` lê a origem oficial e exige ao menos uma representação pública. `commitRoll` salva a iniciativa pendente e o lançamento juntos. O histórico guarda o tipo e o nome do token público em `label`, sem chave da ficha. Veja [combate](campaign-combat.md).

## Preparação e apresentação

`src/features/campaigns/components/dice/` contém a barra, o palco e o histórico. Em `?mesa=1`, a barra substitui o FAB geral de dados. O rascunho de `useCampaignDice` é local. Clique nas miniaturas para somar até 20 dados lógicos; o X remove uma unidade. Cada uma das 12 parcelas aceita nome de até 60 caracteres e inteiro não nulo de −100 a +100. Nomes vazios recebem numeração. Apenas 1d20 admite vantagem ou desvantagem; alterar o bônus preserva o modo. Adicionar outro dado volta a Normal.

A composição usa os desenhos do registro de assets. O palco transparente ocupa a área visível independentemente da câmera. Cada resultado ao vivo chama `surface.roll` uma vez com a cor histórica. O motor da T07 separa dezenas e unidades do d100. `settled` libera a conta e inicia a retirada individual após 5 s. Falhas de WebGL liberam a apresentação numérica. O histórico abre sem pausar o palco e cada total usa `DiceResultTooltip`.

## Autorização e gravação

`server/realtime/room.ts` revalida sessão, Perfix (`campaigns.play`), identidade efetiva e vínculo antes da operação e para cada destinatário. O pacote stateless `dice-roll` leva `operation` (UUID), `terms`, `mode` e `modifierParts`. Os schemas estritos em `dice/schema.ts` e `server/realtime/gestures.ts` impedem atribuir autor, forçar resultados ou selecionar destinatários.

`server/dice-rolls.ts` verifica vínculo, campanha ativa, publicação e versão de acesso na transação. Reutiliza a revisão crescente da campanha como sequência, com possíveis intervalos entre lançamentos. Só sorteia após disputar a escrita. Guarda o sorteio entre tentativas do driver. `campaign_dice_rolls` tem unicidade por campanha + operação, por campanha + sequência e por `rollId`, sem expiração. Nome e cor são históricos. `sessionId` fica ausente até existir sessão de partida. A auditoria `RolagemCampanha` ocorre na criação. A entrega pública passa por `server/dice-dto.ts`.

Uma nova operação produz `dice-result` para a sala e `dice-ack` para o autor. Repetição compatível devolve só `dice-ack`; conflito resulta em `dice-refused`. O editor, o Pusher e o documento colaborativo não recebem a operação.

## Histórico e reconexão

- `GET /api/campaigns/[id]/table/rolls`: até 30 lançamentos, `before` exclusivo em ordem decrescente ou `after` exclusivo em ordem crescente. A resposta contém `items` e `more`.
- `GET /api/campaigns/[id]/table/rolls/[operationId]`: `entry` ou `null`, com filtro de autor efetivo, identidade real e vínculo. As duas rotas exigem permissão e participação e usam `private, no-store`.

`useCampaignDiceHistory` mescla páginas, recuperação incremental após admissão e eventos ao vivo por `rollId`. Somente o evento de resultado dispara o 3D. Na perda de confirmação, consultar o UUID antes de reenviar. A falha de leitura mantém a pendência e oferece nova tentativa. A troca de versão ou vínculo desmonta o controlador. A confirmação só limpa o rascunho original.

O primeiro `roster` de cada conexão informa `diceSince`, a revisão da campanha no ingresso pela fila da sala. Só animar `dice-result` com sequência superior a esse corte, uma vez por `rollId`. A consulta HTTP pode incluir o mesmo lançamento antes da entrega ao vivo e nunca marca animações como executadas. Sem cena publicada, mestre e jogadores podem abrir **Histórico de dados** na mesa vazia, sem conectar o palco.

Na mesa sem cena, se a consulta inicial ou a paginação receber HTTP 401, 403 ou 404, o painel permanece aberto com “Acesso ao histórico indisponível” e **Fechar**. O hook oculta os registros em cache e o painel esconde a paginação.

Veja [validação e reprodução](../../docs/campaigns/validacao-dnd-91.md).
