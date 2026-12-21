# Biblioteca privada de campanhas · DND-98

[Battlemaps](campaign-battlemaps.md) compartilha `Jobs`, `schedule` e a cota de imagens. `analysis: true` separa o saldo das análises e `battlemap` exclui essas operações do histórico de mídia. As artes usam o armazenamento privado de mapas.

## Fronteira de acesso

`/api/campaigns/[id]/media/[[...path]]` delega a `server/media/route.ts`. Exige `campaigns.play`, identidade própria e vínculo ativo, mesmo para administradores. A campanha arquivada só permite leitura. O papel de mestre exige propriedade e membro `owner`. Controlar NPC permite o upload manual já existente; gerar ou reutilizar para NPC exige propriedade da campanha.

`campaign_media_assets` guarda o original e, para imagens, miniatura. O jogador administra seus próprios retratos; o mestre administra os materiais da campanha. Leitura de um compartilhamento usa título público, sem destinatários para jogadores. `asset(...,read=true)` é exclusivo da entrega autenticada, com segunda conferência após abrir o arquivo. Nunca use esse modo para referências ou gravações. `file` e `thumbnail` retornam `private, no-store` e `nosniff`. O prefixo `campaigns/` é privado no proxy.

## Fluxos

- Cada abertura de **Criar NPC** gera um `draftId` local. Fechar só o seletor permite retomar a tentativa. Ao encerrar o rascunho ou desmontar a tela, `useNpcDraftImageCleanup` remove a tentativa da memória da aba. Respostas tardias do POST só atualizam a tentativa original se ela ainda existir. A geração e o histórico no servidor permanecem intactos. O identificador fica fora do POST; `target` continua reservado ao NPC já cadastrado.

- `useCampaignImageGeneration` mantém a tentativa na memória da aba por campanha, usuário, vínculo e destino, inclusive durante o POST. Reabrir o seletor restaura os campos e consulta o mesmo trabalho. Falha de GET mantém o bloqueio; falha de POST permite repetir o mesmo pedido com o mesmo UUID. A conclusão ou falha confirmada libera uma nova operação. Após recarregar a página, os resultados continuam disponíveis em Gerações.

- Uma falha de consulta mantém a geração bloqueada até `done` ou `failed`. A nova consulta usa o mesmo ID. A fila revalida conta ativa e `campaigns.play` antes de ler referências, autorizar o despacho e publicar o material na transação.
- `campaignImageRatios` define `GET /generator.ratios`, validação e execução: GPT Image aceita 1:1, 3:2 e 2:3; DALL-E usa 1:1; Gemini mantém as cinco proporções originais. Retratos continuam quadrados.
- Desvincular o personagem remove `portraitAsset` na mesma transação. Posicionar pelo cabeçalho cancela o gesto em andamento e ativa Selecionar antes do clique no Canvas.

- Envio binário com `Content-Type` e `?name=`. PNG, JPEG e WebP até 10 MiB, GIF com limites de `decodeToken`, PDF até 20 MiB, TXT UTF-8 até 1 MiB. Retratos e referências: imagens estáticas de até 5 MiB. O PDF é renderizado em canvas por página, sem formulários ou scripts. Texto é um nó de texto React.
- `GET /generator`, `POST /generations` com `X-Operation` UUID, `GET /generations[/id]`. A reserva em `campaign_image_generations` serializa as duas cotas pela revisão da campanha. A transação não chama o provedor. A execução condicional limita a duas tarefas simultâneas por processo. A consulta de histórico retoma a fila e resolve trabalhos interrompidos, sem repetir envio ao provedor. Falha após o despacho conserva a cota. O registro liga o autor, `campaign-image:<id>`, o assunto `campanha/geração` e, quando disponível, o identificador da resposta. Excluir o material não altera o consumo.
- Confirmar um retrato envia `{assetId,framing}` à rota de retrato. A imagem aplicada é uma variante independente; a troca posterior pode apagá-la sem destruir o original. A rota continua aceitando formulário. Para peça avulsa, `POST /[assetId]/token-asset` prepara uma referência; o comando `replaceImage` preserva as propriedades da peça.
- `POST /[assetId]/shares` materializa os jogadores atuais, inclusive ausentes. `PATCH` ou `DELETE /shares/[shareId]` altera o acesso com revisão. `POST /shares/[shareId]/present` reapresenta. O evento privado invalida; só a sala abre a janela por `presentationId`. O cliente reconsulta `GET /shares/[shareId]`, interrompe requisições, desmonta PDF e libera URLs locais na revogação. Com a janela aberta, confere o acesso a cada 20 s e ao retornar ao aplicativo.
- Interface (DND-116): barra com "Enviar imagem/arquivo" como ação principal e "Gerar com IA" como secundária; skeleton da grade e da lista de Gerações; estados vazio por seção, sem resultado com "Limpar filtros" (zera busca, tipo e origem) e erro com nova tentativa. Renomear abre um `GlassModal` e Excluir um `ConfirmDialog` (nunca `window.prompt`/`window.confirm`); "Processando…" é status inline. Os erros de Renomear e Excluir aparecem dentro do próprio diálogo, que continua aberto com o nome digitado. A grade anima entrada e saída de cada card. `useMedia` só devolve a última resposta válida (`stale`) enquanto a URL nova carrega quando recebe `keep` e o escopo é o mesmo: a listagem usa `seção:modo de seleção`, então trocar de seção mostra o skeleton. Consultas por ID (progresso de geração) não passam `keep` e nunca herdam a resposta de outro trabalho. A revogação (`reload(true)`) descarta inclusive essa cópia. Com `active: false` (aba oculta), o timer de polling é cancelado e a leitura é refeita ao voltar. `ImageSourceDialog` abre o seletor de imagem a partir de um item de menu sem gatilho próprio.

## Verificação

Consulte [validação](../../docs/campaigns/validacao-dnd-98.md). Os testes `media-library.test.*` usam réplica isolada e integrações simuladas. `tokens.test.ts` e `realtime-room.test.ts` exercitam o histórico e a audiência da entrega.
