# DND-98 · Validação da biblioteca de campanhas

## Rodada 1 · prévia integrada local (20/12/2026)

Executamos `node dev/campaign-maps/table.cjs --media --no-video` com as dependências do laboratório de mapas e `LAB_HOCUS_FILE` apontando para o provisionamento privado da prévia. O [roteiro](../../dev/campaign-maps/table-media.cjs) abre três contextos Chromium. Usa `CampaignPage`, lobby, mesa, Canvas, rotas de personagens e mídia, controlador da sala, serviço Hocuspocus no namespace de prévia e replica set MongoDB descartável. O laboratório fornece as identidades e permissões, substitui o Pusher por SSE e o S3 por S3rver. O gerador simulado muda a cor da referência após o despacho e entrega o resultado à rotina de gravação. Nenhuma cobrança real.

1. O mestre ativou **Medir**, abriu a biblioteca do cabeçalho e posicionou `Corvo.png` com um clique. O roteiro confirmou a peça na leitura oficial de `/table/tokens`. [Clique](dnd-98/integrada-posicao.jpg) · [Canvas após a atualização](dnd-98/integrada-canvas.jpg).
2. A gerou o retrato de Lia de Ferro usando o anterior, comparou e confirmou na mesa. O roteiro conferiu a nova URL carregada no lobby, selecionou a mesma arte na biblioteca e confirmou o incremento da revisão. [Comparação](dnd-98/integrada-comparacao.jpg) · [Lobby](dnd-98/integrada-lobby.jpg) · [Reuso](dnd-98/integrada-reuso.jpg).
3. O mestre enviou um PDF de duas páginas e escolheu apenas Rui (A). A sala abriu uma janela em A, que avançou à segunda página. B viu a lista vazia e recebeu 404 ao consultar diretamente o arquivo. [Mestre](dnd-98/integrada-mestre.jpg) · [A](dnd-98/integrada-exclusiva-a.jpg) · [B](dnd-98/integrada-sem-acesso-b.jpg).
4. O mestre revogou com a página 2 aberta. O visualizador fechou. Após nova entrada na mesa, a lista de A permaneceu vazia e o arquivo retornou 404. [Revogação](dnd-98/integrada-revogada.jpg) · [Reentrada](dnd-98/integrada-reentrada.jpg).

## Ensaio anterior · componentes isolados

Em 20/12/2026, a validação usou três contextos independentes do Chromium 161 via Playwright, com as bibliotecas locais do laboratório de campanhas. Mestre e jogador A: 1280 × 900. Jogador B: 390 × 900. O Vite serviu os componentes reais `MediaWindow`, biblioteca, seletor, visualizador e inspetor em uma página temporária local. O Playwright simulou as respostas HTTP, a apresentação da sala e o aviso de revogação. O documento de duas páginas foi produzido pelo Chromium e aberto pelo PDF.js. O vitral e o ícone vêm dos arquivos públicos do projeto; a geração foi simulada.

| Cenário | Observado | Evidências |
|---|---|---|
| A · retrato | Galeria, conclusão, comparação e controle de escala disponíveis. Confirmação e conflito verificados na API isolada. | [Jogador](dnd-98/jogador.jpg) · [Comparação](dnd-98/retrato.jpg) |
| B · token | O inspetor emitiu a troca ao confirmar e a prévia mudou. O laboratório aplicou o comando ao estado local. O histórico de preparação e publicação foi exercitado separadamente no MongoDB de teste. | [Antes](dnd-98/token-antes.jpg) · [Depois](dnd-98/token-depois.jpg) |
| C · acesso exclusivo | Seleção de A, abertura e navegação do PDF até a segunda página. A lista de B permaneceu vazia. Ao revogar, o canvas foi desmontado. | [Mestre](dnd-98/mestre.jpg) · [Destinatários](dnd-98/exclusivo.jpg) · [A](dnd-98/carta-a.jpg) · [B](dnd-98/jogador-b.jpg) · [Revogação](dnd-98/revogada.jpg) |
| D · falhas | Cota esgotada bloqueou geração. Com gerador indisponível, o envio e a biblioteca continuaram acessíveis. | [Cota](dnd-98/limit.jpg) · [Indisponibilidade](dnd-98/off.jpg) · [Verificações](dnd-98/verificacoes.md) |
| E · tamanhos | Na revisão das capturas, aumentamos as letras dos filtros e permitimos quebra de linha dos seletores. Conferimos a seleção pela cor primária no desktop e em largura estreita. | [Tela estreita](dnd-98/jogador-b.jpg) |

## Limites

As capturas mostram o laboratório de componentes. A sessão completa com Canvas, chamada, combate, troca de cena e reconexão simultâneos permanece sem validação visual integrada. Os testes de servidor usam replica set descartável, autorização simulada e mocks das integrações; a entrega dirigida é exercitada no controlador do projeto. Não houve cobrança real, publicação de prévia ou alteração de infraestrutura.
