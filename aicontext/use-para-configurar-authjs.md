# Configuração do Auth.js

Use este guia sempre que trabalhar em autenticação no Dungeons & Dicas.

## Decisão Vigente

Em publicação com `NEXT_PUBLIC_BASE_PATH=/app`, configure `NEXTAUTH_URL` com a URL completa do endpoint (`https://dominio/app/api/auth`) e ajuste a URL de retorno do Google para esse prefixo. O `SessionProvider` e os `fetch` de autenticação usam `/app/api/auth`. Passe ao Auth.js o caminho público de retorno e ao router do Next o caminho interno, sem repetir `/app`. O teste `tests/frontend/auth/auth-base-path.test.tsx` usa o cliente real com HTTP simulado.

O projeto usa **next-auth v4** (`NextAuthOptions`, `getServerSession`) com credenciais locais, login Google e MongoDB
como fonte autoritativa de usuários. Desde a DND-79, a configuração da autenticação é a integração **Autenticação**
(`auth`, módulo `/auth` da biblioteca `@nandobfer/integracoes`, em `/integracoes/auth`; era a "Autenticação Google",
`google_auth`): o next-auth continua no app e lê a integração por requisição.

- O ID canônico de usuário é `User._id.toString()`.
- Perfis (`User.roles`) e status ficam no MongoDB local. Permissões vêm do Perfix, nunca do JWT; o campo `role` foi removido (ver `modules/perfix.md`).
- Login usa email ou username + senha.
- Login Google usa o provider oficial `next-auth/providers/google` e vincula/cria usuário local por email.
- Sessões devem ser persistentes e não devem expirar por inatividade no fluxo normal. A duração vem da integração
  (`sessionMaxAgeDays`/`sessionUpdateAgeDays`, migradas com 7300/30 dias, o comportamento de antes). Na estratégia JWT o
  next-auth v4 reemite o cookie a cada leitura e ignora o `updateAge`: o prazo real fica no token (`sessionRenewedAt`,
  `renewSessionWindow`), renovado no máximo uma vez por intervalo; a sessão expira `maxAge` depois da última renovação.
  Só `/api/auth/session` devolve o cookie renovado (`getServerSession` nas rotas não grava cookie): `useSessionRenewal`
  (`src/features/auth/session-refresh.ts`, montado no `AuthSessionProvider`) consulta o endpoint a cada
  `SESSION_REFETCH_INTERVAL_SECONDS` (30 min) e ao voltar a ficar online. Não use o `refetchInterval` do next-auth v4:
  uma falha de rede grava sessão `null` e o polling dele para de vez.
- Login em múltiplos dispositivos deve ser permitido sem revogar sessões anteriores.
- Logout manual encerra a sessão atual.
- **`sessionVersion` (D7):** o usuário tem `sessionVersion` (padrão 0). O login grava a versão no JWT; o callback `jwt`
  confere a cada leitura e, se a versão mudou, devolve um token vazio (a sessão vira visitante). Trocar a senha pela
  recuperação ou pelo convite sobe a versão (encerra as outras sessões). Token sem versão (de antes da DND-79) vale
  como 0; banco fora do ar não derruba as sessões.

## Métodos de entrada, recuperação e convite (DND-79)

- `buildAuthOptions()` (rota `/api/auth/[...nextauth]`) aplica `effectiveSignInMethods` da biblioteca: Google só com
  `googleEnabled` e credenciais; e-mail e senha nunca somem sem um método alternativo. Central indisponível = o
  comportamento de antes (e-mail e senha, sessão persistente).
- "Esqueci minha senha" (`/forgot-password`, `/reset-password?token=`), convite (`/accept-invite?token=`) e confirmação
  de cadastro vêm do módulo, com as peças Glass do app (`src/features/auth/components/password-reset-slots.tsx`) e as
  rotas públicas `/api/integrations/auth/*`. A conta é o usuário do dndicas: `src/features/auth/server/password-reset-module.ts`
  (bcrypt em `passwordHash`, `passwordSetupRequired: false`, `$inc sessionVersion`) e `account-emails-module.ts`.
  O convite só define a **primeira** senha (`setInitialPassword`, filtro atômico `passwordSetupRequired: true`): um
  convite antigo não substitui a senha que a pessoa já definiu pela recuperação.
  Os links usam `NEXT_PUBLIC_APP_URL`; em produção sem ela, os três ficam indisponíveis (log avisa).
- O link "Esqueci minha senha" no `/sign-in` só aparece com a recuperação disponível.
- Conta criada em `/users` nasce com `passwordSetupRequired` e recebe o convite por e-mail; a tela mostra o motivo
  quando o envio falha e oferece "Reenviar convite" (`POST /api/users/[id]/invite`, `users.create`).
- O `/api/auth/register` exige o aceite dos termos só com versão publicada (D5, ver `modules/legal.md`) e envia a
  confirmação de cadastro; falha do e-mail não desfaz a conta.
- Auditoria: `SOLICITAR_REDEFINICAO_SENHA`, `REDEFINIR_SENHA`, `ENVIAR_CONVITE`, `ACEITAR_CONVITE`,
  `ENVIAR_CONFIRMACAO_CADASTRO` (entidade `Usuario`).

## Login do Dndicas Desktop (DND-193)

O Google do aplicativo é feito no navegador padrão. `withDesktopFlow` (`src/features/desktop/server/oauth.ts`) ajusta as opções do Auth.js só nessas requisições: cookies `dndicas-desktop.*` para o Google e o provider interno `desktop`, disponível com o Google ligado, para trocar a autorização de uso único pela sessão comum. Mudança em callbacks, cookies ou providers precisa preservar esse fluxo. Regras em [modules/desktop.md](modules/desktop.md).

## Arquivos Principais

- `src/features/auth/auth-options.ts`: configuração Auth.js e provider credentials.
- `src/features/auth/auth-options.ts`: configuração Auth.js, provider credentials e provider Google.
- `src/app/api/auth/[...nextauth]/route.ts`: rota Auth.js.
- `src/app/api/auth/register/route.ts`: cadastro local simples.
- `src/features/auth/auth-components.tsx`: UI própria de login, cadastro, perfil e menu.
- `src/features/auth/auth-session-provider.tsx`: provider client.
- `src/core/auth/server.ts`: compatibilidade server-side para `auth()` e `currentUser()` internos.
- `src/core/auth/helpers.ts`: helpers de autorização usados por APIs.
- `src/core/hooks/useAuth.ts`: hook client-side do projeto.
- `src/features/users/models/user.ts`: usuário local, senha, IDs de perfis, versão de acesso, status e `legacyClerkId` temporário.

## Variáveis De Ambiente

Obrigatórias:

```env
AUTH_SECRET=
AUTH_URL=http://localhost:3000
MONGODB_URI=
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

As credenciais do Google ficam na integração Autenticação; `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` só valem como
`.env` legado (lidos uma vez pelo seed).

Se alguma versão do NextAuth/Auth.js exigir nomes legados, também configurar:

```env
NEXTAUTH_SECRET=
NEXTAUTH_URL=http://localhost:3000
```

Não reintroduza variáveis `NEXT_PUBLIC_CLERK_*`, `CLERK_SECRET_KEY` ou `CLERK_WEBHOOK_SECRET`.

No Google Cloud Console, configure o redirect URI do ambiente local como `http://localhost:3000/api/auth/callback/google` e o de produção como `https://SEU_DOMINIO/api/auth/callback/google`.

## Regras De Desenvolvimento

- Não importe `@clerk/*`.
- Para Google OAuth, use apenas `next-auth/providers/google`; não adicione biblioteca externa.
- Não use `clerkId` como ownership novo.
- Use `auth()` de `@/core/auth/server` em rotas que precisam apenas do `userId`.
- Use `currentUser()` e `user.can("permissao")` ou `requireAccess(...keys)` de `@/features/perfix/server/access` para autorização. `useAuth()` expõe `can`, `canAny`, perfis e estado de impersonação. `isAdmin` deriva de `admin.access`.
- Cadastro local/primeiro login Google recebem o padrão configurado na integração Perfix e falham fechados se indisponível. Auth.js executa migrações antes de persistir usuários; não reintroduza `role` em sessão/JWT.
- Durante “Visualizar como usuário”, `auth()` e `currentUser()` representam o alvo; auditoria precisa preservar o administrador real. Não use claims brutos de Auth.js para ownership.
- Use `requireAuth()` e helpers de `@/core/auth/helpers` para rotas críticas.
- Use `useAuth()` de `@/core/hooks/useAuth` no client.
- Não dependa de cookie Auth.js dentro de iframe cross-origin do Owlbear. Para actions Owlbear, use o handoff via Pusher: a action abre `/owlbear/auth/bridge`, a página top-level publica `owlbear-auth-ready` via `/api/owlbear/auth/pusher-handoff`, e `/api/owlbear/session` troca o `handoffToken` por uma `OwlbearSession`.
- Todas as mensagens de login/cadastro/perfil devem estar em pt-BR.
- Operações administrativas de usuário devem gravar auditoria.

## Migração

O plano completo está em `docs/authjs-migration.md`.

Scripts:

```bash
pnpm auth:migrate:dry-run
pnpm auth:migrate:apply
```

Nunca execute `apply` sem backup confirmado do MongoDB.
