# DND-105 · Validação do som da mesa

Em 22/12/2026, três contextos Chromium (mestre e jogadores A e B) abriram a mesma campanha sintética. O servidor usou MongoMemoryReplSet, S3rver com os 27 MP3 do acervo e um Hocuspocus descartável em loopback. Identidade, Perfix, auditoria e Pusher foram simulados. O nível de áudio foi medido na saída de cada `AudioContext`.

## Critérios conferidos

1. Busca "ruinas" sem acento, música e ambiente tocando juntos nos três navegadores.
2. B, sem gesto na página, teve o áudio bloqueado pelo navegador e ouviu depois de **Ativar som**.
3. Pausar, retomar e mudar o volume da música não interrompeu o ambiente.
4. Filtrar e fechar a janela não interrompeu o som.
5. A silenciou os canais só para si; B continuou ouvindo. O ajuste voltou após recarregar.
6. A faixa enviada pelo mestre tocou para os jogadores sem revelar o nome. O efeito disparou uma vez em cada navegador e não repetiu após 2,5 s sem rede nem após recarregar.
7. Trocar a cena manteve o som, e o comando seguinte funcionou na sala nova.
8. Duas abas do mesmo jogador: uma toca, a outra assume com **Ouvir nesta aba** e devolve ao fechar.
9. O lobby ficou em silêncio e a volta à mesa abriu a janela em 390×844.

| Medida | Valor |
|---|---:|
| Entrada: diferença musica (ms) | 237 |
| Entrada: diferença ambiente (ms) | 229 |
| Retomada: diferença musica (ms) | 244 |
| Recarga: diferença musica (ms) | 313 |
| Reconexão: diferença musica (ms) | 128 |
| Reconexão: diferença ambiente (ms) | 287 |
| Mensagens de som em 5 s tocando | 0 |
| Maior mensagem da sala (caracteres) | 629 |

As diferenças são entre os três navegadores na mesma máquina, com margem de medição das consultas do Playwright. O limite do roteiro é 1.500 ms.

| Tela | Captura |
|---|---|
| Mestre | [canais](dnd-105/mestre.jpg) · [busca](dnd-105/acervo-busca.jpg) · [lista rolada](dnd-105/acervo-rolado.jpg) · [campanha](dnd-105/campanha.jpg) · [efeitos](dnd-105/efeitos.jpg) |
| Jogador | [janela](dnd-105/jogador.jpg) · [bloqueado](dnd-105/bloqueado.jpg) · [outra aba](dnd-105/outra-aba.jpg) · [celular](dnd-105/celular.jpg) |

## Importação

`pnpm sound:import` em simulação leu os 27 arquivos, conferiu os SHA-256 e consultou o storage configurado no `.env`: 27 ausentes, nada gravado. O envio com `--apply` depende de autorização.

## Reprodução

```sh
LAB_SOUND_DIR=<pasta com os MP3> LAB_HOCUS_FILE=<arquivo privado> node dev/campaign-maps/table.cjs --sound --no-video
```

Requer `ffprobe` no PATH, além das dependências do [laboratório de mapas](benchmark-dnd-86.md). `LAB_HOCUS_PORT` aponta para um Hocuspocus próprio.

## Limites

- Nenhuma gravação real foi feita com LiveKit. A separação entre música e faixas de voz decorre do código: o motor não publica no LiveKit.
- A redução por fala foi coberta por teste automatizado, sem chamada real.
- O corte de rede do Playwright pode não derrubar um WebSocket já aberto. A retomada comprovada no navegador é a da recarga.
- Safari, iOS, Firefox e aparelhos físicos não foram testados. O celular é um Chromium em tela estreita.
- A emenda da repetição em MP3 não foi avaliada de ouvido.
- Storage, Pusher e proxy de produção não foram exercitados.
