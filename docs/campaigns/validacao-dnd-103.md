# Validação da DND-103 — análise, feitos, ilustrações e diário após a sessão

Roteiro manual numa implantação com LiveKit, storage, transcrição e um provedor de IA configurados.

## Preparação

1. Em Integrações › Agentes, ligue **Transcrição de sessões** e **Análise de sessões** (provedor e modelo de texto). Para as
   ilustrações, configure o **Gerador de imagens**.
2. Numa campanha com mestre e dois jogadores, cadastre um NPC com retrato e uma entrada de diário para ele, com um apelido
   marcado como secreto.
3. Grave alguns minutos: o mestre narra um acontecimento, um jogador anuncia um plano que não se realiza, alguém fala de algo
   fora do jogo, há rolagens de d20 e um combate com dano, queda a 0 PV e cura. Faça uma pausa com uma rolagem no meio.

## Roteiro

| # | Ação | Esperado |
| --- | --- | --- |
| 1 | Encerre a sessão e espere a transcrição. | A análise começa sozinha; a página da sessão mostra as etapas ao mestre. O jogador não vê andamento nem rascunho. |
| 2 | Abra a análise como mestre. | O resumo conta só o que ocorreu; o plano aparece como "Plano ou intenção"; a conversa fora do jogo não aparece. As evidências abrem a gravação no instante certo. |
| 3 | Confira os feitos. | Valores iguais aos da mesa, sem a rolagem feita na pausa. Os narrativos têm "Sugerido pela IA". |
| 4 | Abra a Galeria. | Até 3 ilustrações, com o retrato do NPC como referência. Gere outra versão: a atual continua até a nova ficar pronta. |
| 5 | Em Revisão, compare a proposta do NPC com o diário e aprove. | O texto entra no rascunho da entrada, sem apagar o anterior e sem criar outro NPC. O jogador ainda não vê. |
| 6 | Edite a entrada em outra aba e aprove uma proposta aberta antes. | Aprovação recusada, com pedido para conferir de novo. |
| 7 | Aprove o resumo para o grupo e um item para um só jogador. Publique. | Cada jogador vê só o que lhe cabe, na página da análise e na aba "Sessões" do diário. |
| 8 | Torne a gravação privada. | A análise publicada continua legível: o instante das evidências aparece, sem links para o áudio. |
| 9 | Com a campanha aberta, pergunte ao Agente Opex (botão flutuante) "o que aconteceu na última sessão?". | O agente responde com o publicado e cita a página da análise. |
| 10 | Corrija o resumo, publique outra versão e abra a anterior em Revisão › Histórico de versões. Depois, despublique. | A resposta do passo 9 fica indisponível já na nova versão. O histórico mostra as duas ao mestre. A confirmação diz quantos itens saem do ar, e o jogador deixa de ver a análise. Com a campanha arquivada, o mestre ainda abre as versões. |
| 11 | Corrija uma fala e clique em reprocessar. | Aviso de análise desatualizada antes; depois, o que foi editado, aprovado ou rejeitado permanece. |
| 12 | Use uma chave inválida e analise outra sessão. | "Pronta com falhas", com o código só para o mestre; os feitos objetivos aparecem. Com a chave corrigida, "Tentar de novo" refaz o que falhou e o que depende dele. |

## Limites

- Sessões gravadas antes desta entrega não têm fatos de combate: ficam sem dano sofrido, quedas e retornos.
- A mesa não registra o atacante, então não há "mais dano causado".
- A qualidade depende da transcrição e da atribuição das falas do mestre. Sem a sugestão de personagem, toda fala dele conta
  como narração.
- Se o processo cair entre a resposta do provedor e a gravação, aquela chamada pode ser cobrada duas vezes.
- Trocar quem vê um item já publicado só vale na próxima publicação.
