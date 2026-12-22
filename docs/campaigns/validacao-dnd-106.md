# DND-106 · Mesa em celular, tablet e telas de toque

## O que foi exercitado

Em 22/12/2026, três contextos Chromium independentes abriram a mesma mesa: mestre no desktop com mouse, Rui no celular e Ada no tablet. O toque foi enviado pelo protocolo do navegador (CDP), com um e dois dedos, e percorre o mesmo caminho de eventos de um dedo real no Chromium. O banco e o armazenamento são descartáveis; identidade, Perfix, auditoria e Pusher são simulados. As conexões reais passaram por um Hocuspocus próprio do laboratório em loopback.

| Cenário | Tela | Resultado |
|---|---|---|
| Pinça com Selecionar ativa | 390×844 | Zoom de 0,22 para 0,52, sem mexer na seleção nem na peça |
| Arrastar item não selecionado | 390×844 | A câmera anda; a peça fica |
| Tocar e arrastar a peça do jogador | 390×844 | Move; o mestre acompanha ao vivo com **zero** HTTP nos três participantes durante os quadros |
| Segundo dedo no meio do arraste | 390×844 | A peça volta e nada é gravado |
| Segurar 500 ms | 390×844 | Abre o menu de contexto; a soltura não aciona nenhum item |
| Apontar | 390×844 | O marcador com o nome chega ao mestre, sem cursor permanente |
| Trajetória ponto a ponto | 390×844 | 15 m + 6 m = 21 m, fechada por **Concluir** |
| Cone de 60° | 390×844 | O mestre vê “12.09 m · 60°” ao vivo, com zero HTTP; soltar não grava |
| Qualidade Automática → Baixa | 390×844 | Densidade do canvas de 3 para 1; câmera idêntica (mesmo zoom, x e y) |
| Celular pequeno e deitado | 360×640 e 844×390 | Dock embaixo ou na lateral, sem rolagem da página |
| Girar com seleção ativa | 820×1180 → 1180×820 | Seleção e zoom mantidos, mapa recentrado; o arraste seguinte cai na casa certa |
| Esconder e reabrir a página | 390×844 | O gesto termina sem gravar e cada participante aparece uma só vez |
| Mouse e atalhos | 1366×768 e 1920×1080 | Sem dock nem faixa de modo; arraste, menu e atalhos como antes |

Em 14 combinações de tela e painel, a auditoria não encontrou controle da mesa menor que 44 px, controle fora da tela nem rolagem da página. [Números completos](dnd-106/resultados.json).

O roteiro do editor da DND-109 (`--editor`) também passou inteiro, com zero HTTP no arraste. Ele precisou de ajustes no próprio roteiro: seletor do canvas do mapa, cabeçalho falso retirado e, na etapa estreita, abrir **Ferramentas** no dock.

| Tela | Capturas |
|---|---|
| Celular em pé | [Mesa](dnd-106/celular-mesa.jpg) · [Seleção](dnd-106/celular-selecao.jpg) · [Menu](dnd-106/celular-toque-longo.jpg) · [Trajetória](dnd-106/celular-trajetoria.jpg) · [Cone](dnd-106/celular-cone.jpg) |
| Painéis | [Ferramentas](dnd-106/celular-ferramentas.jpg) · [Fichas](dnd-106/celular-fichas.jpg) · [Combate](dnd-106/celular-combate.jpg) · [Dados](dnd-106/celular-dados.jpg) · [Chamada](dnd-106/celular-chamada.jpg) · [Mais](dnd-106/celular-mais.jpg) |
| Celular deitado e pequeno | [Deitado](dnd-106/celular-deitado.jpg) · [Pequeno](dnd-106/celular-pequeno-ferramentas.jpg) |
| Tablet | [Em pé](dnd-106/tablet-em-pe.jpg) · [Deitado](dnd-106/tablet-deitado.jpg) |
| Mestre | [Durante o arraste](dnd-106/mestre-durante-arraste.jpg) · [Apontamento](dnd-106/mestre-apontamento.jpg) · [Cone](dnd-106/mestre-cone.jpg) |
| Desktop | [1366](dnd-106/desktop-1366.jpg) · [1920](dnd-106/desktop-1920.jpg) |

## Reprodução

Use as dependências de navegador e S3rver do [laboratório de mapas](benchmark-dnd-86.md) e um Hocuspocus com namespace de prévia, como na [DND-110](validacao-dnd-110.md). `LAB_HOCUS_FILE` aponta para o arquivo privado com a chave e `LAB_HOCUS_PORT` escolhe a porta (3011 se ausente).

```sh
node dev/campaign-maps/table.cjs --touch --no-video
node dev/campaign-maps/table.cjs --editor --no-video
```

## Limites

A emulação usa o motor do Chromium. Ela **não** comprova Safari no iOS, teclado virtual real, áreas seguras de um aparelho com recorte, sensação do toque nem desempenho. Teclado e áreas seguras têm só testes de unidade. A suspensão foi simulada pelos eventos de visibilidade, sem o congelamento real do sistema. Áudio, vídeo e microfone da chamada também ficaram fora.

O menu abre se o dedo andar menos de 8 px em 500 ms. Com a CPU da página limitada em 6×, um arraste que começa muito devagar (1,5 px por passo) abriu o menu no lugar de mover; um começo de arraste de 13 px moveu a peça normalmente. Confira a sensação em um aparelho modesto antes de mudar `HOLD_MS`.

## Roteiro em aparelhos (pendente)

Faça em um iPhone com Safari e em um Android com Chrome, com o mestre no desktop.

1. Abra a mesa em pé e deitada. O dock e o cabeçalho não podem ficar sob o recorte nem sob a barra do sistema.
2. Faça pinça com Selecionar, Medir e Desenhar ativas. Nada pode ser selecionado, medido ou desenhado, e a página não pode ampliar.
3. Selecione e arraste a sua peça. Repita e apoie o segundo dedo antes de soltar: a peça volta.
4. Segure sobre a peça e, depois, arraste-a bem devagar. Ao segurar, o menu abre sem seleção de texto nem menu do sistema; no arraste, ele não pode atrapalhar.
5. Use **Texto**. O campo e os botões ficam acima do teclado, e fechar o teclado não move o mapa.
6. Gire o aparelho com um item selecionado e no meio de um arraste. A seleção fica; o arraste é descartado.
7. Bloqueie a tela por 30 s durante uma medida. Ao voltar, a mesa atualiza, a medida não reaparece e o mestre vê um só participante.
8. Entre na chamada, segure o botão do microfone no dock e role um dado ao mesmo tempo.
9. Troque a qualidade para Baixa e confira que a posição do mapa não muda.
