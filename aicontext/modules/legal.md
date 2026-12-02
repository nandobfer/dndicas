# Módulo: Termos e privacidade (`src/features/legal`)

Termos de uso e política de privacidade do DnDicas (DND-79), sobre o módulo `/termos` da biblioteca
`@nandobfer/integracoes`: a integração **Termos e privacidade** (`termos`, em `/integracoes/termos`) publica versões
imutáveis e tem o **Redator de termos** (IA), que entrevista o administrador e propõe o texto.

> **Acesso:** editar e publicar exige `integrations.termos.*` (concedido só ao administrador, `*`). As páginas públicas
> `/termos` e `/privacidade` e `GET /api/legal/current` são abertas; `GET/POST /api/legal/me` exige login.

## Regras (D5)

- **Cadastro:** com versão publicada, o `/sign-up` mostra o aceite (Checkbox do app) e o `/api/auth/register` recusa
  (400, `LEGAL_ACCEPT_REQUIRED`) quem não aceitou **a versão vigente**; o aceite fica no usuário
  (`termsAcceptedVersion`, `termsAcceptedAt`). **Sem versão publicada, o cadastro segue aberto, sem aceite.**
- **Quem já tem conta não é barrado:** `LegalAcceptanceNotice` (no layout do dashboard) mostra um aviso não bloqueante
  com os links e o botão "Ler e aceitar" (`POST /api/legal/me`, 409 se outra versão foi publicada no meio); "Agora não"
  esconde até a próxima visita.
- O primeiro login com Google não pede aceite (cai no aviso).
- O teste de conexão sem versão publicada fica amarelo (da biblioteca).

## Código

| Arquivo | O que faz |
| --- | --- |
| `server/legal-store.ts` | Modelo `legal_versions` (índice único de `versao`) e o `LegalStore` (aceite no usuário ativo) |
| `server/module.ts` | `TERMOS_MODULE_OPTIONS`: store, nomes de quem publicou, auditoria (`TermosPlataforma`/`Usuario`) e o Redator (`mongooseLegalAiStore`, `termosAiCoreSettings`, contexto do app) |
| `server/service.ts` | Versão vigente, aceite da pessoa logada e a decisão do cadastro (`signupLegalDecision`) |
| `components/LegalDocumentPage.tsx` | Páginas públicas (Markdown do app, sem HTML cru) |
| `components/LegalAcceptanceNotice.tsx` | Aviso não bloqueante |

O Redator aparece como aba no hub "Agentes" (`termosAiAgentTabs`) e entra no teste do hub (`termosAiAgentChecks`).
Configuração em `ai_feature_settings`; sessões em `legal_ai_sessions`.

## Testes

`tests/backend/users/register-route.test.ts` (aceite no cadastro), `tests/backend/auth/account-modules.test.ts`
(store) e `tests/frontend/legal/legal-acceptance-notice.test.tsx` (aviso).
