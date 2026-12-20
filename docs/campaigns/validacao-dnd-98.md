# DND-98 · Validação da biblioteca de campanhas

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
