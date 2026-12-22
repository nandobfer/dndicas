# DND-106 · Mesa em celular, tablet e telas de toque

## O que foi exercitado

Em 22/12/2026, três contextos Chromium independentes abriram a mesma mesa: mestre no desktop com mouse, Rui no celular e Ada no tablet. O toque foi enviado pelo protocolo do navegador (CDP), com um e dois dedos, e percorre o mesmo caminho de eventos de um dedo real no Chromium. O banco e o armazenamento são descartáveis; identidade, Perfix, auditoria e Pusher são simulados. As conexões reais passaram por um Hocuspocus próprio do laboratório em loopback.

A chamada usou um LiveKit de verdade, também próprio e em loopback, com o microfone e a câmera sintéticos do Chromium. A rota, o vínculo com a campanha e a emissão do ingresso são os da aplicação; a sessão do usuário e o endereço do serviço são do laboratório.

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
| Chamada com mídia | 1366×768 + 390×844 | Mestre e jogador recebem som e vídeo um do outro; os dois vídeos andam nas duas telas |
| Segurar o microfone no dock | 390×844 | O mestre só recebe a fala enquanto o dedo está no botão (energia de som 0,8 contra 0,0001 solto) |
| Mover a peça durante a chamada | 390×844 | Move, com **zero** HTTP nos três participantes durante os quadros |
| Rolar Percepção pela ficha | 390×844 | A ficha continua aberta e o total aparece na frente dela |
| Teclado aberto (simulado, 336 px) | 390×844 | Campo da ficha, editor de texto e **Salvar texto** ficam acima do teclado; o texto é gravado e a câmera não se move |
| Áreas seguras de 47/34 px em pé e 47/47/21 px deitado | 390×844 e 844×390 | Nenhum controle da mesa sob o recorte ou a barra do sistema; a janela fica a 8 px do dock |
| Sair por 1 s e voltar | 820×1180 | A sala confirma o acesso; nenhuma reconexão e a seleção continua |
| Esconder e reabrir a página | 390×844 | O gesto termina sem gravar e cada participante aparece uma só vez |
| Mouse e atalhos | 1366×768 e 1920×1080 | Sem dock nem faixa de modo; arraste, menu e atalhos como antes |

Em cada combinação de tela e painel, a auditoria não encontrou controle da mesa menor que 44 px, controle fora da tela nem rolagem da página. [Números completos](dnd-106/resultados.json).

O roteiro do editor da DND-109 (`--editor`) também passou inteiro, com zero HTTP no arraste. Ele precisou de ajustes no próprio roteiro: seletor do canvas do mapa, cabeçalho falso retirado e, na etapa estreita, abrir **Ferramentas** no dock.

| Tela | Capturas |
|---|---|
| Celular em pé | [Mesa](dnd-106/celular-mesa.jpg) · [Seleção](dnd-106/celular-selecao.jpg) · [Menu](dnd-106/celular-toque-longo.jpg) · [Trajetória](dnd-106/celular-trajetoria.jpg) · [Cone](dnd-106/celular-cone.jpg) |
| Painéis | [Ferramentas](dnd-106/celular-ferramentas.jpg) · [Fichas](dnd-106/celular-fichas.jpg) · [Combate](dnd-106/celular-combate.jpg) · [Dados](dnd-106/celular-dados.jpg) · [Chamada](dnd-106/celular-chamada.jpg) · [Chamada com vídeo](dnd-106/celular-chamada-ativa.jpg) · [Segure para falar](dnd-106/celular-segure-para-falar.jpg) · [Rolagem pela ficha](dnd-106/celular-rolagem-ficha.jpg) · [Mais](dnd-106/celular-mais.jpg) |
| Teclado e áreas seguras | [Ficha com teclado](dnd-106/celular-teclado-ficha.jpg) · [Texto com teclado](dnd-106/celular-teclado-texto.jpg) · [Em pé](dnd-106/celular-areas-seguras.jpg) · [Deitado](dnd-106/celular-deitado-areas-seguras.jpg) · [Janela em pé](dnd-106/celular-janela-areas-seguras.jpg) · [Janela deitada](dnd-106/celular-deitado-janela-areas-seguras.jpg) |
| Celular deitado e pequeno | [Deitado](dnd-106/celular-deitado.jpg) · [Pequeno](dnd-106/celular-pequeno-ferramentas.jpg) |
| Tablet | [Em pé](dnd-106/tablet-em-pe.jpg) · [Deitado](dnd-106/tablet-deitado.jpg) |
| Mestre | [Durante o arraste](dnd-106/mestre-durante-arraste.jpg) · [Apontamento](dnd-106/mestre-apontamento.jpg) · [Cone](dnd-106/mestre-cone.jpg) |
| Desktop | [1366](dnd-106/desktop-1366.jpg) · [1920](dnd-106/desktop-1920.jpg) |

## Reprodução

Use as dependências de navegador e S3rver do [laboratório de mapas](benchmark-dnd-86.md) e um Hocuspocus com namespace de prévia, como na [DND-110](validacao-dnd-110.md). `LAB_HOCUS_FILE` aponta para o arquivo privado com a chave e `LAB_HOCUS_PORT` escolhe a porta (3011 se ausente). `LAB_LIVEKIT` aponta para o binário `livekit-server`, que o roteiro inicia e encerra nas portas 7980 a 7982; sem ele, a parte da chamada, da ficha e do teclado é pulada.

```sh
LAB_LIVEKIT=/caminho/livekit-server node dev/campaign-maps/table.cjs --touch --no-video
node dev/campaign-maps/table.cjs --editor --no-video
```

## Limites

A emulação usa o motor do Chromium. Ela **não** comprova Safari no iOS, sensação do toque nem desempenho. O teclado foi simulado encolhendo a área visível (`visualViewport`), e as áreas seguras vieram do protocolo do navegador: falta ver o teclado e o recorte de um aparelho. **O teclado virtual de um sistema real não foi validado.** A suspensão foi simulada pelos eventos de visibilidade, sem o congelamento real do sistema. Na chamada, faltam microfone, câmera e rede móvel reais, e a troca de aplicativo durante a fala.

O menu abre se o dedo andar menos de 8 px em 500 ms. Com a CPU da página limitada em 6×, um arraste que começa muito devagar (1,5 px por passo) abriu o menu no lugar de mover; um começo de arraste de 13 px moveu a peça normalmente. Confira a sensação em um aparelho modesto antes de mudar `HOLD_MS`.

### Tentativa em Android emulado

Também em 22/12/2026, a mesa foi aberta em um **emulador**, não em um aparelho: Android 14 (imagem `sdk_gphone64_x86_64`), Chromium 162 e Gboard, com área de página de 411×732. Os toques foram enviados pelo sistema (`adb shell input`). O servidor não tem `/dev/kvm`, então o emulador rodou sem aceleração, e a mesa levou cerca de um minuto para abrir. O Chrome 113 da imagem fechava sozinho até em página vazia e foi trocado por um Chromium oficial mais novo.

| Etapa | Observado |
|---|---|
| Abrir a mesa | Cabeçalho em uma linha, mapa, faixa de modo e dock visíveis, sem sobreposição com as barras do navegador ([captura](dnd-106/android-emulado-mesa.jpg)) |
| Tocar na peça | O toque chegou como `touch` e selecionou a peça |
| **Ações** → **Abrir ficha** | A ficha abriu, mas ainda aparecia translúcida minutos depois ([captura](dnd-106/android-emulado-ficha.jpg)) |
| Tocar no campo de PV | **Não concluído.** O campo ficou fora da área visível e o roteiro parou por tempo |
| Teclado, **Texto**, **Salvar texto** e posição da câmera | **Não exercitados.** O teclado não chegou a abrir |

A causa da ficha translúcida e do campo fora da área não foi apurada: pode ser só a lentidão do emulador ou do roteiro. Confira as duas coisas no aparelho. Os dados 3D ficaram indisponíveis nesse navegador, e a mesa mostrou o aviso previsto.

## Roteiro em aparelhos (pendente)

Faça em um iPhone com Safari e em um Android com Chrome, com o mestre no desktop.

1. Abra a mesa em pé e deitada. O dock e o cabeçalho não podem ficar sob o recorte nem sob a barra do sistema.
2. Faça pinça com Selecionar, Medir e Desenhar ativas. Nada pode ser selecionado, medido ou desenhado, e a página não pode ampliar.
3. Selecione e arraste a sua peça. Repita e apoie o segundo dedo antes de soltar: a peça volta.
4. Segure sobre a peça e, depois, arraste-a bem devagar. Ao segurar, o menu abre sem seleção de texto nem menu do sistema; no arraste, ele não pode atrapalhar.
5. Teclado do aparelho. Antes de cada item, anote o zoom e a posição de uma peça na tela; guarde uma captura antes, com o teclado aberto e depois de fechá-lo.
   - Abra a ficha pela peça: ela precisa ficar opaca. Role até **PV atuais**, toque e digite. O campo fica acima do teclado e o valor é salvo.
   - Use **Texto** e digite. O campo e **Salvar texto** ficam acima do teclado.
   - Feche só o teclado, reabra-o tocando no campo e toque em **Salvar texto** com ele aberto. O texto é gravado no primeiro toque.
   - Nos dois casos, zoom e posição do mapa são os mesmos antes, durante e depois.
6. Gire o aparelho com um item selecionado e no meio de um arraste. A seleção fica; o arraste é descartado.
7. Bloqueie a tela por 30 s durante uma medida. Ao voltar, a mesa atualiza, a medida não reaparece e o mestre vê um só participante.
8. Entre na chamada, segure o botão do microfone no dock e role um dado ao mesmo tempo.
9. Troque a qualidade para Baixa e confira que a posição do mapa não muda.
