# Validação · DND-159 · Ativar cenas e atualizar a mesa sem publicar

O contrato está em [Cenas na mesa](../../aicontext/modules/campaign-scenes.md).

## Coberto por testes

- Servidor (`tests/backend/campaigns/`): ativação, repetição, versão antiga e pedidos simultâneos; partida e mesa juntas ou nenhuma; mapa "Só mestre" com e sem confirmação; edição da cena em jogo por tokens, paredes, luz, nome e mapa; preparação antiga que só vale quando o mestre aplica; cópia e descarte; reservas de encontro; o que o jogador recebe.
- Sala (`realtime-room.test.ts`): a parede que muda pelo editor passa a valer sem derrubar a conexão, com um arraste em curso.
- Interface (`tests/frontend/campaigns/`): selos e motivos, toque único, diálogo só com mapa restrito, falha, conexão perdida, divergência entre partida e mesa e painel de alterações guardadas.

## Pendente: conferência no navegador

**Ainda não foi feita.** O Chromium usado pelo laboratório (`dev/campaign-maps`) não estava instalado na máquina. O laboratório foi ajustado ao fluxo novo, mas só a sintaxe foi conferida. Os testes usam um DOM simulado, que não comprova aparência nem fluidez.

Use duas janelas, uma do mestre e uma de um jogador.

| Passo | Esperado |
|---|---|
| Campanha sem cena ativa | O mestre vê "Nenhuma cena ativa"; o jogador, a espera |
| Cenas: **Ativar** numa cena pronta | Vai para a mesa num toque, sem pergunta; o selo passa a **Ativa** |
| Escudo: **Pôr em jogo** praça, escada e praça de novo | Partida e mapa trocam juntos; sempre há uma cena ativa |
| Escudo: consultar outra cena sem pôr em jogo | O mapa do jogador não muda |
| Cena com mapa "Só mestre" | Pergunta antes; cancelar não muda nada |
| Cena do roteiro sem mapa ligado | Entra em jogo; a mesa fica como estava e o Escudo diz isso |
| Editar parede, luz e token da cena ativa em Cenas | O jogador vê na hora, sem reconectar |
| O mesmo, com o jogador arrastando o personagem | O arraste continua, ou para na parede nova |
| Trocar o mapa da cena ativa | Todos recebem o mapa novo; a câmera se ajusta |
| Editar uma cena fora da mesa | O jogador não vê nada |
| Editor aberto numa cena, ativada por outra janela | O aviso aparece ao salvar e o texto digitado continua |
| Cena da mesa com preparação antiga | O painel **Alterações fora da mesa** aparece; nada muda até escolher |
| Desligar a rede do mestre e pôr em jogo | O mapa não troca; **Conduzir sem trocar o mapa** funciona |
| Cair a rede logo depois de **Pôr em jogo** | O Escudo diz que não sabe se trocou; ao voltar, **Conferir a mesa** mostra o resultado certo |
| O mesmo, voltando a **Todas as cenas** e abrindo outra cena | O aviso continua, e nenhuma cena entra em jogo antes de conferir |
| Mesma tela do Escudo em duas janelas; religar o mapa numa e pôr em jogo na outra | A segunda recusa e pede para conferir o mapa; nada muda |
| Celular em pé | Botões de 44 px ou mais, sem corte nem rolagem lateral |
| Leitor de tela no Escudo | A troca é anunciada, e o foco vai à situação do mapa |

## Limitações

- Aplicar alterações guardadas não é possível quando a mesa mudou no mesmo ponto: guarde como nova cena ou descarte.
- Descartar não pode ser desfeito.
- O Prometheus não separa a ativação feita pelo Escudo. Veja [produção](../../aicontext/modules/deployment.md#ativação-e-edição-da-cena-da-mesa-dnd-159).

## Reversão

Não há migração de dados. Voltar a versão mantém cenas e preparações legíveis; o que já entrou na mesa continua nela.
