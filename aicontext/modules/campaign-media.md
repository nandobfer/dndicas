# Biblioteca privada de campanhas · DND-98

## Fronteira de acesso

`/api/campaigns/[id]/media/[[...path]]` delega a `server/media/route.ts`. Exige `campaigns.play`, identidade própria e vínculo ativo, mesmo para administradores. A campanha arquivada só permite leitura. O papel de mestre exige propriedade e membro `owner`. Controlar NPC permite o upload manual já existente; gerar ou reutilizar para NPC exige propriedade da campanha.

`campaign_media_assets` guarda o original e, para imagens, miniatura. O jogador administra seus próprios retratos; o mestre administra os materiais da campanha. Leitura de um compartilhamento usa título público, sem destinatários para jogadores. `asset(...,read=true)` é exclusivo da entrega autenticada, com segunda conferência após abrir o arquivo. Nunca use esse modo para referências ou gravações. `file` e `thumbnail` retornam `private, no-store` e `nosniff`. O prefixo `campaigns/` é privado no proxy.

## Fluxos

- Envio binário com `Content-Type` e `?name=`. PNG, JPEG e WebP até 10 MiB, GIF com limites de `decodeToken`, PDF até 20 MiB, TXT UTF-8 até 1 MiB. Retratos e referências: imagens estáticas de até 5 MiB. O PDF é renderizado em canvas por página, sem formulários ou scripts. Texto é um nó de texto React.
- `GET /generator`, `POST /generations` com `X-Operation` UUID, `GET /generations[/id]`. A reserva em `campaign_image_generations` serializa as duas cotas pela revisão da campanha. A transação não chama o provedor. A execução condicional limita a duas tarefas simultâneas por processo. A consulta de histórico retoma a fila e resolve trabalhos interrompidos, sem repetir envio ao provedor. Falha após o despacho conserva a cota. O registro liga o autor, `campaign-image:<id>`, o assunto `campanha/geração` e, quando disponível, o identificador da resposta. Excluir o material não altera o consumo.
- Confirmar um retrato envia `{assetId,framing}` à rota de retrato. A imagem aplicada é uma variante independente; a troca posterior pode apagá-la sem destruir o original. A rota continua aceitando formulário. Para peça avulsa, `POST /[assetId]/token-asset` prepara uma referência; o comando `replaceImage` preserva as propriedades da peça.
- `POST /[assetId]/shares` materializa os jogadores atuais, inclusive ausentes. `PATCH` ou `DELETE /shares/[shareId]` altera o acesso com revisão. `POST /shares/[shareId]/present` reapresenta. O evento privado invalida; só a sala abre a janela por `presentationId`. O cliente reconsulta `GET /shares/[shareId]`, interrompe requisições, desmonta PDF e libera URLs locais na revogação. Com a janela aberta, confere o acesso a cada 20 s e ao retornar ao aplicativo.

## Verificação

Consulte [validação](../../docs/campaigns/validacao-dnd-98.md). Os testes `media-library.test.*` usam réplica isolada e integrações simuladas. `tokens.test.ts` e `realtime-room.test.ts` exercitam o histórico e a audiência da entrega.
