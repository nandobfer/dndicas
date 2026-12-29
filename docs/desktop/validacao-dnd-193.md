# DND-193 — validação do Dndicas Desktop

## O que já foi verificado (29/12/2026, servidor Linux)

- Políticas em Rust: navegação, contrato, login, janela e diagnóstico, com `cargo test --locked --test <arquivo>`.
- Vitest: arquivos de `tests/backend/desktop`, `tests/frontend/desktop` e `tests/scripts/desktop-workflow.test.ts`, um a um. Google, Tauri e LiveKit são simulados; o Auth.js e o MongoDB em memória são reais.

**`platform/windows.rs` ainda não foi compilado.** Ele depende do Windows, e a primeira compilação ocorre no workflow **Dndicas Desktop (Windows)**. Nenhum resultado acima é evidência de aparelho real.

## O que o GitHub Actions confere

Compilação para Windows x64, testes nativos, instalação silenciosa, arquitetura, versão, identidade, desinstalação e checksum. A suíte Vitest completa, o TypeScript e o motor ficam no workflow de CI. O workflow não abre o aplicativo.

## Roteiro no Windows

Pré-requisito: site com as rotas `/api/desktop/auth/*` e Google ligado na integração Autenticação.

| # | Passo | Esperado | Resultado |
|---|---|---|---|
| 1 | Instalar e abrir | Tela inicial e depois o site | Pendente |
| 2 | Entrar com e-mail e senha, fechar e abrir | Continua conectado; janela no mesmo lugar | Pendente |
| 3 | Entrar com Google, cancelar e repetir | Cancelar volta ao login; a segunda tentativa entra | Pendente |
| 4 | Repetir com outra conta aberta no navegador | A conta do navegador não muda | Pendente |
| 5 | Abrir uma campanha com web e PWA | Fichas e rolagens iguais nos três | Pendente |
| 6 | Medir com Clássico e Rust | Mesmos valores | Pendente |
| 7 | Câmera, microfone, áudio e dados 3D | Funcionam como na web | Pendente |
| 8 | Negar câmera e microfone; tentar de novo | A chamada segue e a pergunta reaparece | Pendente |
| 9 | Desligar a rede na mesa e religar | A mesa reconecta sem duplicar comandos | Pendente |
| 10 | Desligar a rede e recarregar | Tela local; **Tentar novamente** volta à mesma página | Pendente |
| 11 | Abrir link externo e segunda cópia do aplicativo | Link no navegador; a janela existente ganha foco | Pendente |
| 12 | Diagnóstico | Versão, capacidades e memória | Pendente |
| 13 | Sair, também sem rede | Volta ao login; sem rede, avisa que continua conectado | Pendente |
| 14 | Desinstalar | Aplicativo removido | Pendente |
| 15 | Na mesa, **Revisar** no Escudo e baixar um arquivo | A revisão abre na mesma janela, sem novo login; o download não mostra a tela de falha | Pendente |
