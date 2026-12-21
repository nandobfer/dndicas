# DND-98 · Validação da biblioteca de campanhas

## Rodada 2 · prévia integrada local (20/12/2026)

Executamos `node dev/campaign-maps/table.cjs --media --no-video` com as dependências do laboratório de mapas e `LAB_HOCUS_FILE` apontando para o provisionamento privado da prévia. O [roteiro](../../dev/campaign-maps/table-media.cjs) abre três contextos Chromium. Usa `CampaignPage`, lobby, mesa, Canvas, rotas de personagens e mídia, controlador da sala, serviço Hocuspocus no namespace de prévia e replica set MongoDB descartável. O laboratório fornece as identidades e permissões, substitui o Pusher por SSE e o S3 por S3rver. O gerador simulado muda a cor da referência após o despacho e entrega o resultado à rotina de gravação. Nenhuma cobrança real.

1. Com **Medir** ativo, o mestre abriu a biblioteca do cabeçalho, enviou `Corvo.png`, selecionou o arquivo como referência e gerou uma peça. O roteiro exigiu uma referência no despacho e conferiu a origem `ai` e o nome da nova arte em `/table/tokens` após o clique. [Geração](dnd-98/integrada-token-gerado.jpg) · [Clique](dnd-98/integrada-posicao.jpg) · [Canvas](dnd-98/integrada-canvas.jpg).
2. A gerou um retrato com a imagem atual, ajustou a escala e cancelou. URL, revisão e bytes do retrato vigente permaneceram iguais. A segunda geração foi confirmada com escala 1,05: a variante passou de 160 para 152 px de largura e a revisão avançou uma unidade. [Comparação](dnd-98/integrada-comparacao.jpg) · [Cancelamento](dnd-98/integrada-cancelamento.jpg) · [Recorte](dnd-98/integrada-recorte.jpg).
3. O limite de teste era de três imagens por campanha. Com a [cota esgotada](dnd-98/integrada-cota.jpg), o botão ficou desabilitado e o quarto POST direto recebeu 429. O roteiro comparou as três chaves de despacho com os três trabalhos concluídos e contabilizados, confirmou saldo zero e conferiu novamente URL, revisão e bytes da variante. A abriu o [retrato no lobby](dnd-98/integrada-lobby.jpg) e [reutilizou a primeira tentativa](dnd-98/integrada-reuso.jpg) sem nova geração.
4. O mestre enviou um PDF de duas páginas e escolheu apenas Rui (A). A sala abriu uma janela em A, que avançou à segunda página. B viu a lista vazia e recebeu 404 ao consultar diretamente o arquivo. [Mestre](dnd-98/integrada-mestre.jpg) · [A](dnd-98/integrada-exclusiva-a.jpg) · [B](dnd-98/integrada-sem-acesso-b.jpg).
5. O mestre alterou a concessão para **Todos os jogadores**. B recebeu 200 e [abriu a segunda página](dnd-98/integrada-todos-b.jpg) pela biblioteca. Revogar com o PDF aberto nos dois navegadores fechou ambos os visualizadores. B voltou a receber 404. Após reentrada, A viu a lista vazia e recebeu 404. [Revogação](dnd-98/integrada-revogada.jpg) · [Reentrada](dnd-98/integrada-reentrada.jpg).

Em `tests/backend/campaigns/media-library.test.ts`, o POST com proporção 3:2 percorreu o gerador central real com padrão configurado 1:1. O SDK simulado recebeu `1536x1024` uma vez. O teste exigiu estado `done`, imagem vinculada e um registro de consumo com a chave da geração.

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
