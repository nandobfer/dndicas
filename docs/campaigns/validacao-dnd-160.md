# Validação · DND-160 · Mostrar e ocultar tokens pelo menu de contexto

O contrato está em [Tokens](../../aicontext/modules/campaign-tokens.md#menu-de-contexto-e-visibilidade-dnd-160).

## Coberto por testes

- Servidor (`tests/backend/campaigns/token-visibility.test.ts`): seleção mista, grupo com luz privada, desfazer e refazer, conflitos de grupo e de revisão, exclusão da luz que abriu o menu, recusas, separação entre preparação e mesa, visão do jogador, arraste em curso e registro das tentativas.
- Interface (`token-visibility.test.tsx`, `token-menu.test.ts`, `token-groups.test.ts`, `token-workspace.test.tsx`, `combat-batch.test.tsx`, em `tests/frontend/campaigns/`): menu na mesa e na preparação, contagens, exclusões, sobreposição, toque longo, teclado, destaque, falha com releitura do quadro, nova admissão na sala quando a releitura falha, "Ver como" aberto antes da recusa, alterações não aplicadas em Propriedades, âncora fora da janela e menu do jogador.

## Pendente: conferência no navegador

**Ainda não foi feita.** O Chromium usado pelo laboratório (`dev/campaign-maps`) não estava instalado na máquina. Os testes usam um DOM simulado, que não comprova posição, legibilidade nem aparência.

| Passo | Esperado |
|---|---|
| Botão direito num NPC oculto, na mesa | O estado aparece no topo e **Mostrar aos jogadores** é a primeira ação |
| Mostrar com um jogador em outra janela | O token aparece para ele se estiver na área visível |
| Ocultar enquanto o jogador arrasta o token | O arraste termina e o token some da tela dele |
| Três tokens selecionados, dois ocultos | Os dois destinos aparecem com (3), e desfazer devolve cada um ao próprio estado |
| Grupo com uma luz privada | Passar por **Mostrar grupo** contorna só as criaturas |
| Destaque com zoom mínimo e máximo, sobre mapa claro e escuro | O contorno continua legível |
| Menu junto às quatro bordas do mapa | Fica inteiro na tela, com rolagem se precisar |
| Celular em pé e deitado, com toque longo e **Ações** | Visibilidade visível sem rolar; submenus dentro da tela |
| Preparação: abrir, agir, Esc e minimizar | O menu fica acima da janela; Esc fecha só o menu; minimizar também o fecha |
| Preparação com a janela arrastada para a direita e para baixo, no botão direito e no toque longo | O menu abre junto ao token, inclusive perto das bordas da tela |
| Propriedades com o nome alterado e não aplicado: botão direito no mesmo token e Esc; depois **Ocultar dos jogadores** | O nome digitado continua no campo; a ação pede confirmação antes de descartar |
| Teclado: Shift+F10, setas, Enter e Esc | Todas as ações são alcançáveis e o foco volta ao mapa |

## Limitações

- O jogador não é avisado quando um token aparece ou some.
- O limite é de 100 tokens por ação.
- A medição de uso depende dos logs. Veja [produção](../../aicontext/modules/deployment.md#uso-de-mostrar-e-ocultar-tokens-dnd-160).
