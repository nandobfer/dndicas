# DND-107 · Mapas animados, elevação e transições entre andares

## O que foi exercitado

Em 22 e 23/12/2026, três contextos Chromium independentes abriram a mesma campanha: o mestre (1366×768), Rui e Ada. Banco e armazenamento são descartáveis; identidade, Perfix, auditoria e Pusher são simulados. As conexões passaram por um Hocuspocus próprio do laboratório, em loopback. O vídeo foi tratado pelo `ffmpeg` da imagem de produção.

| Cenário | Resultado |
|---|---|
| Enviar um WebM pela tela, com o instante da imagem estática | Mapa pronto e calibrado sobre o vídeo em movimento |
| Enviar um MP4 com áudio pela API | O arquivo guardado só tem a faixa de vídeo |
| Montar o lugar com dois andares e uma escada | Pontas marcadas no mapa e gravadas onde o mestre clicou |
| Publicar | Os dois andares abrem; cada participante vê o seu |
| Rui sobe com a personagem e o lobo | Mesmos registros de token; PV, condições, controle e iniciativa iguais; nada fica duplicado no térreo |
| Ada continua no térreo | Nenhuma mensagem que chega a ela traz o nome ou o identificador do andar de cima; os arquivos dele são recusados |
| Vídeo no andar de cima | Toca sob a luz do jogador, sincronizado com o do mestre |
| Pausar e recarregar | Volta no mesmo quadro e no mesmo andar |
| Desligar a repetição | Para no fim; **Repetir** volta a andar |
| Preferir a imagem estática | Vale só naquele aparelho; o do mestre segue tocando |
| Descer por uma passagem que pede aprovação | O mestre vê o pedido estando em outro andar e libera; o lobo fica em cima e Rui alterna entre os dois |
| **Trazer de volta** seguido de queda da sala | A personagem volta, e Rui reconecta no andar certo |
| Celular com “reduzir movimento” | Imagem estática, sem vídeo |
| MP4 em uma cena sem lugar | Funciona como antes, sem seletor de andar |

[Números completos](dnd-107/medidas.json). A sincronia entre as telas ficou abaixo de 150 ms, limite que o próprio roteiro confere; em pausa, 0 ms.

| Etapa | Capturas |
|---|---|
| Preparação | [Envio](dnd-107/envio.jpg) · [Calibração](dnd-107/calibracao.jpg) · [Andares](dnd-107/lugar-andares.jpg) · [Passagem](dnd-107/passagem.jpg) · [Cenas](dnd-107/preparacao-cenas.jpg) |
| Travessia | [Quem vai junto](dnd-107/quem-vai.jpg) · [Chegada](dnd-107/mirante-jogador.jpg) · [Alternar andares](dnd-107/alternar-jogador.jpg) |
| Pedido | [Jogador](dnd-107/pedido-jogador.jpg) · [Mestre](dnd-107/pedido-mestre.jpg) · [Trazer de volta](dnd-107/trazer-de-volta.jpg) |
| Vídeo | [Controles](dnd-107/controles.jpg) · [Imagem estática](dnd-107/mirante-estatico.jpg) · [MP4](dnd-107/cena-mp4.jpg) · [Celular](dnd-107/celular.jpg) |

## Luz no navegador

O roteiro de visão (`--vision`) rodou quatro vezes em cada versão, alternando a base (`aa5e03e5`) e esta branch. A máquina estava ocupada por outros trabalhos (carga de 23 a 34 em 8 núcleos) e o Chromium não usa placa de vídeo, então os quadros por segundo variam muito entre rodadas.

| Medida do jogador | Base | DND-107 |
|---|---|---|
| Quadros por segundo no arraste, média (menor a maior) | 21,6 (16,7 a 25,5) | 36,2 (19,0 a 53,1) |
| Quadros por segundo com dois arrastes simultâneos | 17,5 (16,3 a 20,2) | 21,8 (14,0 a 31,3) |
| Recebido pela conexão, mediana | 677 KB | 705 KB |
| Maior mensagem | 10 KB | 10 KB |

No laboratório, a luz é calculada no próprio processo do servidor, sem os workers, nas duas versões.

A leitura segura é “sem piora”. **O tráfego da conexão não caiu:** ficou cerca de 4% maior, porque a máscara pesa quase o mesmo que um recorte de um mapa simples. O tamanho dela não depende do detalhe da imagem, então a comparação deve favorecer a máscara em mapas mais detalhados, mas isso não foi medido. O download inicial passou a ser o arquivo inteiro.

A primeira medição mostrou queda nos arrastes simultâneos: a prévia de luz iluminava o mesmo trecho a cada quadro desenhado. Com mapa parado, `mountVision` agora guarda o resultado até a próxima prévia.

As capturas de luz e do “Ver como” foram comparadas a olho com as do registro anterior, sem diferença visível. Os testes comparam a máscara com valores do recorte antigo.

## Reprodução

Use as dependências do [laboratório de mapas](benchmark-dnd-86.md) e um Hocuspocus com namespace de prévia, como na [DND-110](validacao-dnd-110.md). É preciso ter `ffmpeg` e `ffprobe` no `PATH`. `LAB_VIDEO_DIR` aponta para uma pasta com `torre.webm` e `torre.mp4`, de 8 segundos, 1280×800 e com áudio.

```sh
LAB_VIDEO_DIR=/caminho/dos/videos node dev/campaign-maps/table.cjs --floors --no-video
node dev/campaign-maps/table.cjs --vision --no-video
```

## Limites

- Não houve teste em Safari, em aparelho real nem em rede móvel. A resposta ao codec sem suporte foi testada só com o navegador simulado.
- Os vídeos do laboratório têm cerca de 2 MB. Arquivos perto de 100 MB, 4.096 px e 5 minutos não foram exercitados de ponta a ponta.
- O S3rver do laboratório não aceita o envio em blocos com soma no fim, que o MinIO aceita; o roteiro desliga essa soma. O envio direto pelo navegador precisa ser conferido uma vez na prévia, com o armazenamento real.
- A máquina de desenvolvimento não tem `ffmpeg`. Fora da imagem de produção, instale-o para enviar vídeos.
- O mapa inteiro chega ao jogador, por decisão do dono. Quem abrir o arquivo fora da mesa vê áreas ainda não exploradas.
