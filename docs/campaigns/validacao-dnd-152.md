# Validação · DND-152 · Luz e visão no navegador do jogador

## O que mudou

- O navegador do jogador calcula luz, sombra, visão e cobertura a cada quadro. A sala não gera nem envia mais máscaras.
- A visão acompanha o token durante o arraste. O terreno explorado só é gravado ao soltar.
- Paredes, portas secretas e luzes ocultas vão ao navegador do jogador. O dono aceitou essa exposição em 23/12/2026, e a proteção fica para outra tarefa. Tokens, desenhos, portas acionáveis e notas continuam filtrados no servidor.

O contrato está em [Iluminação e visão](../../aicontext/modules/campaign-vision.md).

## Custo do cálculo

Medido em 23/12/2026 no Node, com a máquina em uso, sem o tempo de desenho no Canvas. Área de 1920 × 1080 pixels do mapa, 60 posições seguidas de um token com luz e visão. Tempos em milissegundos, mediana e p95.

| Cena | Geometria | Um ponto a cada 2 px | Um ponto a cada 4 px |
|---|---|---|---|
| 20 paredes, 2 luzes, 1 observador | 0,1 / 0,4 | 30 / 45 | 7 / 17 |
| 200 paredes, 8 luzes, 1 observador | 0,2 / 2,8 | 48 / 201 | 15 / 103 |
| 600 paredes, 16 luzes, 4 observadores | 0,3 / 0,7 | 72 / 95 | 29 / 49 |

É o pior caso, com a tela inteira refeita a cada quadro. Na mesa, só os blocos alcançados pela fonte em movimento são refeitos. Quando um quadro passa de 8 ms, o seguinte calcula menos pontos, até um a cada 16 px. Em cenas pesadas, a sombra fica menos nítida durante o arraste e volta ao normal ao parar.

Estes números não medem fluidez. Ela só se confirma no navegador, com o roteiro abaixo.

## Roteiro no navegador

**Pendente.** Exige mestre e jogador em navegadores separados.

1. Arraste o próprio token com tocha. Luz, visão e cobertura acompanham o cursor sem atraso.
2. Repita com a rede lenta. Luz e visão continuam junto do token; só os tokens revelados podem demorar.
3. Leve o cursor através de uma parede. Token e visão param nela e seguem ao contorná-la.
4. Entre numa área com um NPC e volte sem soltar. O NPC aparece e some, e a área não fica explorada.
5. Peça a outra pessoa para arrastar uma tocha. Token e luz se movem juntos, sem saltos.
6. Abra uma porta durante o arraste. A mesa não pisca, e o que já aparecia continua visível.
7. Arraste um grupo com uma tocha oculta. A luz acompanha o grupo, sem mostrar o token.
8. Solte e arraste de novo em seguida. Nada volta à posição antiga.
9. Repita os passos 1 e 3 num mapa em vídeo e num celular.

Para medir a fluidez, conte os quadros desenhados pelo Canvas da mesa, e não o `requestAnimationFrame` da página. Anote mediana e p95 do intervalo, o tamanho do mapa e o número de paredes, luzes e observadores.
