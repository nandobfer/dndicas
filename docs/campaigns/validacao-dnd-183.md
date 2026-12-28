# DND-183 · Mapa de borda a borda, cabeçalho translúcido e barra única de janelas

O funcionamento está em [Mesa](../../aicontext/modules/campaign-table.md) e em [Janelas glass](../../aicontext/use-componentes-ui.md). Aqui fica o que foi ou não provado.

## O que é simulado e o que falta ver

| Evidência | Origem |
|---|---|
| Abrir e recolher, avisos, barra de janelas, rascunho e câmera | **Simulada.** Vitest com happy-dom, que não mede leiaute, camadas nem o alvo do clique |
| Estilos | `globals.css` compila no Tailwind com as variáveis e classes novas |
| Leiaute, sobreposição, legibilidade e desempenho | **Pendente.** Não há navegador instalado no servidor. Conferir na prévia |

## Critérios de aceite

Caminhos a partir de `tests/frontend/`.

| Critério | Evidência automática | Na prévia |
|---|---|---|
| Mapa até as quatro bordas | `campaigns/table-header.test.tsx`; preenchimento em `backend/campaigns/map-geometry.test.ts` (a partir de `tests/`) | Sem faixa externa nem rolagem |
| Faixa recolhida | `campaigns/table-header-expand.test.tsx`: só voltar, título, participantes e ícone | Uma linha, legível em mapa claro e escuro |
| Expandir sem mover o mapa | O mesmo arquivo: a medida publicada não muda; `campaigns/map-interaction.test.ts`: câmera guardada é respeitada | Um ponto do mapa fica no lugar, com o mesmo zoom |
| Controles sobrepostos | Arraste e eventos de janela não abrem a faixa | O clique num controle não chega ao mapa nem a um token |
| Barra única | `components/minimized-windows.test.tsx`: uma entrada por janela, em três ordens | Ladino e Escudo na mesma linha |
| Restaurar e fechar | O mesmo arquivo: conteúdo preservado; com rascunho, a janela volta e pergunta | Cada janela da mesa |

## Roteiro da prévia

Como mestre e como jogador, em 1920×1080, 1366×768, tablet e celular em pé e deitado:

1. Abrir a mesa com mapa claro e com mapa escuro, título longo e a faixa "Visualizar como" ativa.
2. Marcar um ponto do mapa. Abrir e recolher o cabeçalho, minimizar e restaurar janelas: o ponto não se move.
3. Abrir cada controle conforme o papel: chamada, som, gravação, cursores, Escudo, Preparação, Cenas, Biblioteca, Diário, Fichas, Combate, Testes, Histórico de rolagens e Qualidade.
4. Buscar "ladino", abrir em janela e minimizar. Minimizar o Escudo: as duas entradas ficam lado a lado, sem cobrir os botões flutuantes. Repetir com várias entidades e uma cena de nome longo minimizadas, também com o celular deitado (844×390).
5. Maximizar uma janela com outra minimizada: a barra continua visível.
6. Arrastar um token por baixo da faixa: ela não abre.
7. Repetir com qualidade baixa, que não tem desfoque, e com movimento reduzido: o ícone para.
8. No teclado: Tab até as ações, Esc para recolher.
9. No toque: abrir a faixa, esperar alguns segundos e só então escolher Diário. Ela continua aberta até lá.
10. Como mestre, em "Ver como" e com um pedido de travessia pendente: usar o zoom, voltar à visão do mestre e responder ao pedido. Repetir no celular em pé. No celular deitado (844×390), com dois pedidos de nomes longos: rolar a lista com o dedo e responder ao último sem sair de "Ver como".
11. No celular, com Preparação, Som e Escudo abertos: ir de uma à outra pelo ícone **Mostrar ·** da barra de título, por toque e por teclado. Repetir com Som, Escudo e Gravação, e com Configurações da chamada.
12. Conferir o lobby e outra página com janelas: nada mudou no leiaute.

`node tests/scripts/dnd-183-browser.cjs [chromium|firefox|webkit]` mede os itens 2, 4, 6, 10 e 11 com componentes isolados. Nas telas de toque, a lista de pedidos é rolada por um gesto de toque, que só o Chromium simula; nos outros navegadores o roteiro avisa e usa a roda. **Ainda não foi executado:** ele empacota e monta em happy-dom, mas o servidor não tem os navegadores do Playwright. Fica fora do CI, como o roteiro da DND-163.
