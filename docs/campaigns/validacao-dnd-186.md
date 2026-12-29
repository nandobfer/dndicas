# DND-186 · Mesa sem barra de zoom e vídeos em painel único

O funcionamento está em [Mesa](../../aicontext/modules/campaign-table.md#painel-de-vídeos-dnd-186). Aqui fica o que foi ou não provado.

## O que é simulado e o que falta ver

| Evidência | Origem |
|---|---|
| Geometria, encaixe, gestos, ordem, recolhimento e preferências | **Simulada.** Vitest com happy-dom e chamada simulada. As caixas vêm do estilo dos elementos |
| Estilos | `globals.css` compila no Tailwind com as regras e classes novas |
| Leiaute, sobreposição, toque, animações e vídeo real | **Pendente.** Não há navegador instalado no servidor. Conferir na prévia |
| `tests/scripts/dnd-94-browser.cjs` e `dnd-183-browser.cjs` | **Atualizados, não executados**, pelo mesmo motivo |

## Critérios de aceite

Caminhos a partir de `tests/frontend/campaigns/`.

| Critério | Evidência automática | Na prévia |
|---|---|---|
| Sem barra de zoom na mesa; completa nas outras telas | `scene-viewport.test.tsx` | O canto superior direito recebe cliques, roda e pinça do mapa |
| Mapa em vídeo no cabeçalho | `scene-viewport.test.tsx` | Mestre pausa, reinicia e repete; jogador só escolhe a imagem estática |
| Coluna à direita, mover, encaixar e soltar | `call-layout.test.ts`, `call-panel.test.tsx` | O painel acompanha o ponteiro e não cobre a barra de ferramentas nem os botões globais |
| Coluna ou linha, e tamanho pelas bordas | Os mesmos | Todos os vídeos mudam juntos, sem distorção nem travar |
| Reordenar e recolher | `call-panel.test.tsx`, `call-settings.test.tsx` | O vídeo continua tocando depois de mudar de lugar |
| Nada chega ao mapa | `call-panel.test.tsx` (classes e eventos), `call-overlay.test.tsx` | Arrastar, rolar e usar menus não move a câmera nem tokens |
| Entradas, saídas e muita gente | `call-panel.test.tsx`, `call-layout.test.ts` | O último da lista é alcançável nos dois sentidos |
| Área baixa: alça e botões inteiros | `call-layout.test.ts` (468 × 75 px), `call-panel.test.tsx` | Em 568 × 320 px, com "Ver como", mover, virar e recolher funcionam com o dedo |
| Pedido de travessia não cobre a barra | `call-layout.test.ts`, `call-panel.test.tsx`, `floors.test.tsx`, `table-header.test.tsx` | Com um pedido pendente, mover o painel, usar os botões dele e responder ao pedido. No celular deitado, com o painel recolhido no meio da base ou aberto em linha de ponta a ponta, o pedido sai da mesa: o ícone do cabeçalho avisa, e **Pedidos de travessia** nas ações permite responder. Responder ao último pelo teclado deixa o foco em "Ações da mesa" |
| Preferências, inclusive as antigas | `call-preferences.test.ts` | Quem tinha vídeos espalhados abre com o painel à direita e os mesmos volumes |
| Áudio preservado | `call-overlay.test.tsx`, `call-continuity.test.tsx` | Recolher e ocultar não cortam a voz |

## Roteiro da prévia

Como mestre e como jogador, em 1920×1080, 1366×768, tablet e celular em pé e deitado:

1. Abrir a mesa com e sem cena. Confirmar que não há barra de zoom e que roda, pinça, botão central e Espaço + arrastar funcionam no canto superior direito.
2. Entrar na chamada. O painel aparece à direita, no lugar, sem deslizar.
3. Mover pela alça, encaixar em cada borda e num canto, soltar.
4. Redimensionar por todas as bordas e cantos, em coluna e em linha. No último cartão, o menu continua clicável. Com a lista rolando, puxar a base (ou o lado, em linha) para fora amplia os vídeos.
5. Arrastar um cartão. No toque, deslizar rola a lista e segurar pega o cartão. Abrir o menu e mexer no volume não muda a ordem.
6. Recolher uma pessoa, recolher o painel e expandir. Ocultar e mostrar pelo cabeçalho.
7. Pinça no mapa ao lado do painel. Girar o aparelho e redimensionar a janela.
8. Com o painel à direita, abrir "Ver como", um pedido de travessia, os dados e o histórico deles. O pedido abre ao lado do painel, sem cobrir a alça. Os dados e o histórico passam à frente e, ao fechar, o painel volta a ficar livre.
9. Com mapa em vídeo, usar **Mapa em vídeo** no cabeçalho.
10. Recarregar: posição, tamanho, orientação e ordem voltam. **Reorganizar vídeos** restaura o padrão e mantém os volumes.
