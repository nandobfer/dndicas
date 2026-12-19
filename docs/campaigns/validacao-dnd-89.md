# DND-89 · Validação das ferramentas da mesa

## Como reproduzir

Com os pré-requisitos do laboratório de mapas (Playwright/Chromium e FFmpeg, esbuild, s3rver e MongoDB de teste), execute `node dev/campaign-maps/table.cjs --tools`. O laboratório usa três contextos independentes, autenticação e transporte de eventos simulados, handlers da aplicação e banco isolado. A pasta [dnd-89](dnd-89/) reúne as capturas e os resultados sanitizados. Os índices 0, 1 e 2 identificam mestre, jogador A e jogador B.

## Laboratório

| Perspectiva | Janela | Zoom | Régua | Apontadores | Câmera |
|---|---|---:|---|---|---|
| Mestre | 1366 × 768 | 100% | [3 m](dnd-89/regua-0.jpg) | [Lia](dnd-89/apontadores-0.jpg) | [origem](dnd-89/foco-0.jpg) |
| Jogador A | 1920 × 1080 | 75% | [3 m](dnd-89/regua-1.jpg) | [Rui](dnd-89/apontadores-1.jpg) | [destino A](dnd-89/foco-1.jpg) |
| Jogador B | 980 × 720 | 150% | [3 m](dnd-89/regua-2.jpg) | [Ada](dnd-89/apontadores-2.jpg) | [destino B](dnd-89/foco-2.jpg) |

O roteiro segura os dois apontadores por 2,2 s, acima da expiração de 1,5 s. A régua percorre duas células de 1,5 m. As áreas do jogador B estão em [cone](dnd-89/area-Cone.jpg), [raio](dnd-89/area-Raio.jpg), [linha](dnd-89/area-Linha.jpg) e [quadrado](dnd-89/area-Quadrado.jpg). O cancelamento por Esc deixa a coleção vazia; o texto `P R D T N E C` chega ao jogador e a tentativa de exclusão por outro autor recebe 403.

Para a câmera, a referência é a inversa da transformação desenhada pelo Canvas do mestre no instante do clique. Comparar com o centro inicial da imagem gerou uma diferença de 11 px no eixo Y quando o leiaute mudou após a entrada. O roteiro compara os centros resultantes com o clique real e verifica o zoom individual e a independência após pan.

Os jogadores centralizaram em (850, 551), com erro abaixo de 0,001 unidade do mapa. O mestre permaneceu em (800, 500). A [trajetória em pés](dnd-89/trajetoria.jpg) mostrou 5 ft e 10 ft nos trechos e 15 ft no total nos três contextos. O [cancelamento sobre um token](dnd-89/cancelado.jpg) preservou o estado do token. A [seleção alheia](dnd-89/negada.jpg) permitiu consulta e bloqueou alterações.

O roteiro simulou [reconexão](dnd-89/reconexao.jpg), verificou cliques livres com escala CSS de 80%, 100%, 125% e 150% e abriu a régua em [390 × 844](dnd-89/estreita.jpg). A cena duplicada recebeu um desenho com ID novo e o retorno recuperou o original. A remoção do jogador B bloqueou a consulta com 404. A troca rápida de publicação também produziu 404 em leituras da imagem anterior.

### Quadros observados

[Vídeo do jogador B](dnd-89/mesa.webm) · [Resultados](dnd-89/resultados.json). Durante 60 movimentos simultâneos de cada jogador (~11,1 s), com as páginas visíveis e DPR 1, o roteiro contou `drawImage` do mapa em um Canvas por contexto e `requestAnimationFrame` da página separadamente.

| Contexto | Canvas (quadros/s) | Página (quadros/s) |
|---|---:|---:|
| Mestre | 8,0 | 23,4 |
| A | 8,5 | 22,0 |
| B | 9,3 | 23,3 |

A taxa observada foi baixa. A amostra inclui gravação e execução paralela de checagens. Faltam as variantes de controle sem Canvas, sem animações de topo e com movimento reduzido para investigar a causa.

## Verificações automatizadas

- `pnpm exec vitest run tests/backend/campaigns tests/frontend/campaigns tests/backend/integrations/channel-auth.test.ts --maxWorkers=2 --testTimeout=30000`
- `pnpm exec tsc --noEmit`
- A cobertura de API das ferramentas está junto de `drawings.test.ts`, usando o mesmo replica set isolado. Os testes de câmera usam também `map-interaction.test.ts`.
- Prova por mutação: retirar deslocamento e escala CSS, zerar a continuidade das diagonais, liberar escrita alheia e desativar eventos do editor causou sete falhas em três arquivos. As quatro alterações foram revertidas.

Passaram 241 testes em 38 arquivos e a verificação TypeScript. Após ajustes nas alças e no contorno das formas, passaram novamente os 12 testes diretamente afetados e o TypeScript.

## Limites da validação

A prévia integrada com contas e Pusher/Soketi reais permanece pendente. O laboratório headless não comprova desempenho em GPU física, zoom nativo do navegador ou estabilidade sob perda real de rede. A grade rotacionada foi verificada por testes de geometria. A remoção ocorreu depois da medição; falta repetir com o ponteiro ainda pressionado no navegador.
