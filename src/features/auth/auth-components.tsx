"use client"

import * as React from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { getProviders, signIn } from "next-auth/react"
import { AnimatePresence, motion } from "framer-motion"
import { toast } from "sonner"
import { Check, Copy, KeyRound, Loader2, LogOut, Trash2, User, UserCircle } from "lucide-react"
import { Button } from "@/core/ui/button"
import { Input } from "@/core/ui/input"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/core/ui/card"
import { Checkbox } from "@/core/ui/checkbox"
import { GlassImageUploader } from "@/components/ui/glass-image-uploader"
import { useAuth } from "@/core/hooks/useAuth"
import { DesktopGoogleSignIn } from "@/features/desktop/components/DesktopGoogleSignIn"
import { claimLogin, releaseLogin, useLoginMethod } from "@/features/desktop/login-lock"
import { isDesktop, useDesktop } from "@/features/desktop/runtime"
import { leavePage, signOutDesktop } from "@/features/desktop/session"
import { notifyAuthSessionChanged } from "./auth-session-events"
import { BASE_PATH, withBasePath } from '@/lib/base-path'

// Auth.js recebe a URL pública. O router do Next acrescenta o prefixo por conta própria.
function authDestination(value: string, publicPath: boolean) {
    if (!BASE_PATH && !isDesktop()) return value
    const home = publicPath ? withBasePath('/') : '/'
    try {
        const url = new URL(value, window.location.origin)
        if (url.origin !== window.location.origin) return home
        const prefixed = url.pathname === BASE_PATH || url.pathname.startsWith(`${BASE_PATH}/`)
        const path = (prefixed ? url.pathname.slice(BASE_PATH.length) : url.pathname) || '/'
        if (path.startsWith('//')) return home
        return (publicPath ? withBasePath(path) : path) + url.search + url.hash
    } catch {
        return home
    }
}

export function SignedIn({ children }: { children: React.ReactNode }) {
    const { isSignedIn } = useAuth()
    if (!isSignedIn) return null
    return <>{children}</>
}

export function SignedOut({ children }: { children: React.ReactNode }) {
    const { isSignedIn } = useAuth()
    if (isSignedIn) return null
    return <>{children}</>
}

export function UserButton({ afterSignOutUrl = "/" }: { afterSignOutUrl?: string; appearance?: unknown }) {
    const { fullName, imageUrl, user, signOut: authSignOut } = useAuth()
    const router = useRouter()
    const [isSigningOut, setIsSigningOut] = React.useState(false)
    const name = fullName || user?.username || "Minha conta"

    async function handleSignOut() {
        if (isSigningOut) return
        setIsSigningOut(true)
        try {
            if (isDesktop()) {
                if (!(await signOutDesktop(() => authSignOut(withBasePath('/sign-in'))))) toast.error("Você continua conectado", { description: "Não foi possível sair agora. Confira a sua internet e tente de novo." })
                return
            }
            await authSignOut(authDestination(afterSignOutUrl, true))
            router.replace(authDestination(afterSignOutUrl, false))
            router.refresh()
        } finally {
            setIsSigningOut(false)
        }
    }

    return (
        <div className="flex items-center gap-2">
            <Link href="/profile" className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-full border border-white/10 bg-white/10 text-white/80 hover:bg-white/15">
                {imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={imageUrl} alt={name} className="h-full w-full object-cover" referrerPolicy="no-referrer" />
                ) : (
                    <UserCircle className="h-4 w-4" />
                )}
                <span className="sr-only">{name}</span>
            </Link>
            <button
                type="button"
                onClick={() => void handleSignOut()}
                disabled={isSigningOut}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white/60 hover:bg-white/10 hover:text-white"
                title="Sair"
            >
                <LogOut className="h-4 w-4" />
                <span className="sr-only">Sair</span>
            </button>
        </div>
    )
}

function GoogleIcon() {
    return (
        <svg aria-hidden="true" viewBox="0 0 18 18" className="h-4 w-4">
            <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.91c1.7-1.57 2.69-3.88 2.69-6.62Z" />
            <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.91-2.26c-.8.54-1.84.86-3.05.86-2.34 0-4.33-1.58-5.04-3.71H.96v2.33A9 9 0 0 0 9 18Z" />
            <path fill="#FBBC05" d="M3.96 10.71a5.41 5.41 0 0 1 0-3.42V4.96H.96a9 9 0 0 0 0 8.08l3-2.33Z" />
            <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58A8.65 8.65 0 0 0 9 0 9 9 0 0 0 .96 4.96l3 2.33C4.67 5.16 6.66 3.58 9 3.58Z" />
        </svg>
    )
}

/** Mensagens em pt-BR para os códigos que o servidor devolve em `?error=` na tela de login. */
function signInErrorMessage(code: string | null): string | null {
    if (code === "SignupUnavailable") {
        return "Cadastro indisponível no momento: nenhum perfil padrão válido está configurado. Peça a um administrador para configurar a integração Perfix."
    }
    if (code === "GoogleSignInFailed") {
        return "Não foi possível entrar com o Google agora. Tente novamente em instantes; se persistir, avise um administrador."
    }
    return null
}

function GoogleButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
    return (
        <Button type="button" variant="outline" className="h-10 w-full border-[#dadce0] bg-white text-sm font-medium text-[#3c4043] shadow-sm hover:bg-[#f8fafd] hover:text-[#202124] disabled:opacity-70" onClick={onClick} disabled={disabled}>
            <GoogleIcon />
            Entrar com Google
        </Button>
    )
}

export function SignIn({ fallbackRedirectUrl, forceRedirectUrl, forgotPasswordAvailable = false }: { routing?: string; fallbackRedirectUrl?: string; forceRedirectUrl?: string; forgotPasswordAvailable?: boolean }) {
    const router = useRouter()
    const searchParams = useSearchParams()
    const [identifier, setIdentifier] = React.useState("")
    const [password, setPassword] = React.useState("")
    const method = useLoginMethod()
    const isSubmitting = method === "password"
    const callbackUrl = forceRedirectUrl || searchParams.get("callbackUrl") || fallbackRedirectUrl || "/"
    const [error, setError] = React.useState<string | null>(() => signInErrorMessage(searchParams.get("error")))

    async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (!claimLogin("password")) return
        setError(null)

        let result: Awaited<ReturnType<typeof signIn>>
        try {
            result = await signIn("credentials", {
                identifier,
                password,
                redirect: false,
                callbackUrl: authDestination(callbackUrl, true),
            })
        } finally {
            releaseLogin()
        }

        if (!result || result.error) {
            setError("Email, usuário ou senha inválidos. Confira seus dados e tente novamente.")
            return
        }

        notifyAuthSessionChanged("signed-in")
        // No aplicativo, a página inteira recomeça: nada da conta anterior fica em memória.
        if (isDesktop()) return leavePage(authDestination(callbackUrl, false))
        router.push(authDestination(result.url || callbackUrl, false))
        router.refresh()
    }

    function handleGoogleSignIn() {
        void signIn("google", { callbackUrl: authDestination(callbackUrl, true) })
    }

    // O login com Google depende da integração "Autenticação" (Integrações).
    const googleEnabled = useGoogleProviderEnabled()
    const inDesktop = useDesktop().status !== "absent"

    return (
        <Card className="w-full max-w-md border-white/10 bg-black/40 text-white shadow-2xl backdrop-blur-xl">
            <CardHeader>
                <CardTitle>Entrar</CardTitle>
                <CardDescription className="text-white/60">Acesse sua conta do Dungeons & Dicas.</CardDescription>
            </CardHeader>
            <CardContent>
                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="space-y-2">
                        <label htmlFor="identifier" className="text-sm font-medium text-white/80">Email ou usuário</label>
                        <Input id="identifier" value={identifier} onChange={(event) => setIdentifier(event.target.value)} autoComplete="username" required />
                    </div>
                    <div className="space-y-2">
                        <label htmlFor="password" className="text-sm font-medium text-white/80">Senha</label>
                        <Input id="password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required />
                        {forgotPasswordAvailable && (
                            <div className="text-right">
                                <Link href="/forgot-password" className="text-sm text-blue-300 hover:text-blue-200">Esqueci minha senha</Link>
                            </div>
                        )}
                    </div>
                    {error && <p className="text-sm text-red-300">{error}</p>}
                    <Button type="submit" className="w-full bg-primary text-primary-foreground hover:bg-primary/90" disabled={method !== null}>{isSubmitting ? "Entrando..." : "Entrar"}</Button>
                    {googleEnabled && (
                        <>
                            <div className="relative py-1">
                                <div className="absolute inset-0 flex items-center" aria-hidden="true">
                                    <span className="w-full border-t border-white/10" />
                                </div>
                                <div className="relative flex justify-center text-xs uppercase">
                                    <span className="bg-black px-2 text-white/40">ou</span>
                                </div>
                            </div>
                            {inDesktop ? <DesktopGoogleSignIn destination={authDestination(callbackUrl, false)} disabled={method !== null} Trigger={GoogleButton} /> : <GoogleButton onClick={handleGoogleSignIn} disabled={isSubmitting} />}
                        </>
                    )}
                    <p className="text-center text-sm text-white/50">
                        Ainda nao tem conta? <Link href="/sign-up" className="text-blue-300 hover:text-blue-200">Criar conta</Link>
                    </p>
                </form>
            </CardContent>
        </Card>
    )
}

/** `true` quando o NextAuth expõe o provider do Google (integração configurada). */
function useGoogleProviderEnabled(): boolean {
    const [enabled, setEnabled] = React.useState(false)
    React.useEffect(() => {
        let active = true
        getProviders()
            .then((providers) => {
                if (active) setEnabled(Boolean(providers?.google))
            })
            .catch(() => undefined)
        return () => {
            active = false
        }
    }, [])
    return enabled
}

/** Cadastro. Com versão dos termos publicada (`termsVersion`), a conta só é criada com o aceite dela (DND-79). */
export function SignUp({ termsVersion = null }: { termsVersion?: number | null }) {
    const router = useRouter()
    const [acceptedTerms, setAcceptedTerms] = React.useState(false)
    const [username, setUsername] = React.useState("")
    const [email, setEmail] = React.useState("")
    const [name, setName] = React.useState("")
    const [password, setPassword] = React.useState("")
    const [error, setError] = React.useState<string | null>(null)
    const [isSubmitting, setIsSubmitting] = React.useState(false)

    async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault()
        setError(null)
        if (termsVersion && !acceptedTerms) {
            setError("Para criar a conta, leia e aceite os termos de uso e a política de privacidade.")
            return
        }
        setIsSubmitting(true)

        const response = await fetch(withBasePath('/api/auth/register'), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username, email, name, password, acceptedTermsVersion: termsVersion && acceptedTerms ? termsVersion : null }),
        })

        if (!response.ok) {
            const payload = await response.json().catch(() => null) as { error?: string } | null
            setError(payload?.error || "Não foi possível criar sua conta.")
            setIsSubmitting(false)
            return
        }

        const result = await signIn("credentials", {
            identifier: email,
            password,
            redirect: false,
            callbackUrl: withBasePath('/'),
        })

        setIsSubmitting(false)

        if (!result || result.error) {
            router.push("/sign-in")
            return
        }

        notifyAuthSessionChanged("signed-in")
        router.push(authDestination(result.url || '/', false))
        router.refresh()
    }

    return (
        <Card className="w-full max-w-md border-white/10 bg-black/40 text-white shadow-2xl backdrop-blur-xl">
            <CardHeader>
                <CardTitle>Criar conta</CardTitle>
                <CardDescription className="text-white/60">Crie uma conta local simples para acessar suas fichas.</CardDescription>
            </CardHeader>
            <CardContent>
                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="space-y-2">
                        <label htmlFor="signup-name" className="text-sm font-medium text-white/80">Nome</label>
                        <Input id="signup-name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />
                    </div>
                    <div className="space-y-2">
                        <label htmlFor="signup-username" className="text-sm font-medium text-white/80">Usuário</label>
                        <Input id="signup-username" value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" required />
                    </div>
                    <div className="space-y-2">
                        <label htmlFor="signup-email" className="text-sm font-medium text-white/80">Email</label>
                        <Input id="signup-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required />
                    </div>
                    <div className="space-y-2">
                        <label htmlFor="signup-password" className="text-sm font-medium text-white/80">Senha</label>
                        <Input id="signup-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required />
                    </div>
                    {termsVersion ? (
                        <div className="flex items-start gap-2">
                            <Checkbox id="signup-terms" checked={acceptedTerms} onCheckedChange={(value) => setAcceptedTerms(value === true)} className="mt-0.5" />
                            <label htmlFor="signup-terms" className="text-sm text-white/70">
                                Li e aceito os{" "}
                                <Link href="/termos" target="_blank" className="text-blue-300 hover:text-blue-200">termos de uso</Link>
                                {" "}e a{" "}
                                <Link href="/privacidade" target="_blank" className="text-blue-300 hover:text-blue-200">política de privacidade</Link>.
                            </label>
                        </div>
                    ) : null}
                    {error && <p className="text-sm text-red-300">{error}</p>}
                    <Button type="submit" className="w-full bg-primary text-primary-foreground hover:bg-primary/90" disabled={isSubmitting}>{isSubmitting ? "Criando..." : "Criar conta"}</Button>
                    <p className="text-center text-sm text-white/50">
                        Já tem conta? <Link href="/sign-in" className="text-blue-300 hover:text-blue-200">Entrar</Link>
                    </p>
                </form>
            </CardContent>
        </Card>
    )
}

type McpTokenState =
    | { exists: false }
    | {
          exists: true
          prefix: string
          suffix: string
          createdAt: string
          lastUsedAt: string | null
      }

type ProfileResponse = {
    id: string
    name: string
    username: string
    email: string
    avatarUrl: string
    role: "admin" | "user"
    mcpToken: McpTokenState
}

type GenerateMcpTokenResponse = {
    token: string
    mcpToken: McpTokenState
}

function formatTokenDate(value: string | null) {
    if (!value) return "Nunca usado"
    return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value))
}

function maskMcpToken(token: McpTokenState) {
    if (!token.exists) return ""
    return `${token.prefix}...${token.suffix}`
}

const tokenStateMotion = {
    initial: { opacity: 0, y: 8, height: 0 },
    animate: { opacity: 1, y: 0, height: "auto" },
    exit: { opacity: 0, y: -8, height: 0 },
    transition: { duration: 0.18 },
}

export function UserProfile({ path = "/profile" }: { path?: string }) {
    const { user, isLoaded } = useAuth()
    const [name, setName] = React.useState("")
    const [username, setUsername] = React.useState("")
    const [avatarUrl, setAvatarUrl] = React.useState("")
    const [mcpToken, setMcpToken] = React.useState<McpTokenState>({ exists: false })
    const [generatedMcpToken, setGeneratedMcpToken] = React.useState<string | null>(null)
    const [message, setMessage] = React.useState<string | null>(null)
    const [error, setError] = React.useState<string | null>(null)
    const [mcpMessage, setMcpMessage] = React.useState<string | null>(null)
    const [mcpError, setMcpError] = React.useState<string | null>(null)
    const [copiedToken, setCopiedToken] = React.useState(false)
    const [isSubmitting, setIsSubmitting] = React.useState(false)
    const [isProfileLoading, setIsProfileLoading] = React.useState(true)
    const [isGeneratingToken, setIsGeneratingToken] = React.useState(false)
    const [isDeletingToken, setIsDeletingToken] = React.useState(false)

    React.useEffect(() => {
        if (!user) return

        const controller = new AbortController()
        let cancelled = false

        async function loadProfile() {
            await Promise.resolve()
            if (cancelled) return
            setIsProfileLoading(true)
            setMcpError(null)

            try {
                const response = await fetch(withBasePath('/api/auth/profile'), { cache: "no-store", credentials: "same-origin", signal: controller.signal })
                if (!response.ok) throw new Error("Não foi possível carregar seu perfil.")
                const profile = await response.json() as ProfileResponse
                if (cancelled) return
                setName(profile.name || "")
                setUsername(profile.username)
                setAvatarUrl(profile.avatarUrl || "")
                setMcpToken(profile.mcpToken)
                setGeneratedMcpToken(null)
            } catch (loadError) {
                if (loadError instanceof DOMException && loadError.name === "AbortError") return
                if (!cancelled) setMcpError(loadError instanceof Error ? loadError.message : "Não foi possível carregar seu token MCP.")
            } finally {
                if (!cancelled) setIsProfileLoading(false)
            }
        }

        void loadProfile()

        return () => {
            cancelled = true
            controller.abort()
        }
    }, [user])

    async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
        event.preventDefault()
        setMessage(null)
        setError(null)
        setIsSubmitting(true)

        const response = await fetch(withBasePath('/api/auth/profile'), {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, username, avatarUrl }),
        })

        setIsSubmitting(false)

        if (!response.ok) {
            const payload = await response.json().catch(() => null) as { error?: string } | null
            setError(payload?.error || "Não foi possível atualizar seu perfil.")
            return
        }

        setMessage("Perfil atualizado com sucesso.")
        notifyAuthSessionChanged("signed-in")
    }

    async function handleGenerateMcpToken() {
        if (isGeneratingToken) return
        setMcpMessage(null)
        setMcpError(null)
        setCopiedToken(false)
        setIsGeneratingToken(true)

        const response = await fetch(withBasePath('/api/auth/profile/mcp-token'), {
            method: "POST",
            credentials: "same-origin",
        })

        setIsGeneratingToken(false)

        if (!response.ok) {
            const payload = await response.json().catch(() => null) as { error?: string } | null
            setMcpError(payload?.error || "Não foi possível gerar o token MCP.")
            return
        }

        const payload = await response.json() as GenerateMcpTokenResponse
        setMcpToken(payload.mcpToken)
        setGeneratedMcpToken(payload.token)
        setMcpMessage("Token MCP gerado. Copie agora, ele não será exibido novamente.")
    }

    async function handleDeleteMcpToken() {
        if (isDeletingToken) return
        if (!window.confirm("Excluir o token MCP? Clientes configurados com este token deixarão de funcionar.")) return

        setMcpMessage(null)
        setMcpError(null)
        setCopiedToken(false)
        setIsDeletingToken(true)

        const response = await fetch(withBasePath('/api/auth/profile/mcp-token'), {
            method: "DELETE",
            credentials: "same-origin",
        })

        setIsDeletingToken(false)

        if (!response.ok) {
            const payload = await response.json().catch(() => null) as { error?: string } | null
            setMcpError(payload?.error || "Não foi possível excluir o token MCP.")
            return
        }

        setMcpToken({ exists: false })
        setGeneratedMcpToken(null)
        setMcpMessage("Token MCP excluído com sucesso.")
    }

    async function handleCopyMcpToken() {
        if (!generatedMcpToken) return
        try {
            await navigator.clipboard.writeText(generatedMcpToken)
            setCopiedToken(true)
            setMcpMessage("Token MCP copiado.")
            window.setTimeout(() => setCopiedToken(false), 2500)
        } catch {
            setMcpError("Não foi possível copiar o token. Copie manualmente.")
        }
    }

    if (!isLoaded) return <p className="text-white/60">Carregando perfil...</p>
    if (!user) {
        return (
            <div className="flex flex-col items-center gap-4 text-white/70">
                <User className="h-10 w-10" />
                <p>Entre para ver seu perfil.</p>
                <Button asChild className="bg-primary text-primary-foreground hover:bg-primary/90"><Link href={`/sign-in?callbackUrl=${encodeURIComponent(path)}`}>Entrar</Link></Button>
            </div>
        )
    }

    return (
        <Card className="w-full max-w-xl border-white/10 bg-black/40 text-white shadow-2xl backdrop-blur-xl">
            <CardHeader>
                <CardTitle>Meu perfil</CardTitle>
                <CardDescription className="text-white/60">Edite os dados básicos da sua conta local.</CardDescription>
            </CardHeader>
            <CardContent>
                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="space-y-2">
                        <label htmlFor="profile-name" className="text-sm font-medium text-white/80">Nome</label>
                        <Input id="profile-name" value={name} onChange={(event) => setName(event.target.value)} />
                    </div>
                    <div className="space-y-2">
                        <label htmlFor="profile-username" className="text-sm font-medium text-white/80">Usuário</label>
                        <Input id="profile-username" value={username} onChange={(event) => setUsername(event.target.value)} required />
                    </div>
                    <GlassImageUploader
                        value={avatarUrl}
                        onChange={setAvatarUrl}
                        onRemove={() => setAvatarUrl("")}
                        disabled={isSubmitting}
                        label="Avatar"
                        aspectRatio="square"
                        enableAI={false}
                    />
                    <p className="text-sm"><span className="text-white/50">Email:</span> {user.email || "Não informado"}</p>
                    {message && <p className="text-sm text-emerald-300">{message}</p>}
                    {error && <p className="text-sm text-red-300">{error}</p>}
                    <Button type="submit" className="w-full bg-primary text-primary-foreground hover:bg-primary/90" disabled={isSubmitting}>{isSubmitting ? "Salvando..." : "Salvar perfil"}</Button>
                </form>
                <div className="mt-8 border-t border-white/10 pt-6">
                    <div className="mb-4 flex items-start gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-blue-300/20 bg-blue-500/10 text-blue-200">
                            <KeyRound className="h-5 w-5" />
                        </div>
                        <div>
                            <h2 className="text-lg font-semibold text-white">Token MCP</h2>
                            <p className="text-sm text-white/60">Use este token nas configurações do seu cliente MCP quando uma ferramenta exigir autenticação.</p>
                        </div>
                    </div>

                    <AnimatePresence mode="wait" initial={false}>
                        {isProfileLoading ? (
                            <motion.div key="mcp-loading" {...tokenStateMotion} className="overflow-hidden rounded-xl border border-white/10 bg-white/5 p-4">
                                <div className="flex items-center gap-3 text-sm text-white/70">
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                    Carregando token MCP...
                                </div>
                            </motion.div>
                        ) : generatedMcpToken ? (
                            <motion.div key="mcp-generated" {...tokenStateMotion} className="overflow-hidden rounded-xl border border-emerald-300/20 bg-emerald-500/10 p-4">
                                <p className="text-sm font-medium text-emerald-100">Copie agora. Depois este token não será exibido novamente.</p>
                                <code className="mt-3 block break-all rounded-lg border border-white/10 bg-black/30 p-3 text-xs text-emerald-50">{generatedMcpToken}</code>
                                <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                                    <Button type="button" size="sm" className="bg-emerald-500 text-white hover:bg-emerald-600" onClick={() => void handleCopyMcpToken()}>
                                        {copiedToken ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                                        {copiedToken ? "Copiado" : "Copiar token"}
                                    </Button>
                                    <Button type="button" size="sm" variant="outline" className="border-white/15 bg-white/5 text-white hover:bg-white/10 hover:text-white" onClick={() => void handleGenerateMcpToken()} disabled={isGeneratingToken}>
                                        {isGeneratingToken ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                                        Gerar outro
                                    </Button>
                                </div>
                            </motion.div>
                        ) : mcpToken.exists ? (
                            <motion.div key="mcp-existing" {...tokenStateMotion} className="overflow-hidden rounded-xl border border-white/10 bg-white/5 p-4">
                                <div className="rounded-lg border border-white/10 bg-black/20 p-3 font-mono text-sm text-white/85">{maskMcpToken(mcpToken)}</div>
                                <div className="mt-3 space-y-1 text-xs text-white/55">
                                    <p>Criado em {formatTokenDate(mcpToken.createdAt)}</p>
                                    <p>Último uso: {formatTokenDate(mcpToken.lastUsedAt)}</p>
                                    <p>Por segurança, o token completo só aparece ao gerar. Se perdeu o token, exclua e gere outro.</p>
                                </div>
                                <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                                    <Button type="button" size="sm" variant="outline" className="border-white/15 bg-white/5 text-white hover:bg-white/10 hover:text-white" onClick={() => void handleGenerateMcpToken()} disabled={isGeneratingToken || isDeletingToken}>
                                        {isGeneratingToken ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                                        Gerar novo token
                                    </Button>
                                    <Button type="button" size="sm" variant="destructive" onClick={() => void handleDeleteMcpToken()} disabled={isDeletingToken || isGeneratingToken}>
                                        {isDeletingToken ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                                        Excluir
                                    </Button>
                                </div>
                            </motion.div>
                        ) : (
                            <motion.div key="mcp-empty" {...tokenStateMotion} className="overflow-hidden rounded-xl border border-dashed border-white/15 bg-white/[0.03] p-4">
                                <p className="text-sm text-white/70">Você ainda não tem um token MCP. Gere um token permanente para configurar clientes MCP autorizados.</p>
                                <Button type="button" className="mt-4 bg-primary text-primary-foreground hover:bg-primary/90" onClick={() => void handleGenerateMcpToken()} disabled={isGeneratingToken}>
                                    {isGeneratingToken ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                                    {isGeneratingToken ? "Gerando..." : "Gerar token"}
                                </Button>
                            </motion.div>
                        )}
                    </AnimatePresence>
                    {mcpMessage && <p className="mt-3 text-sm text-emerald-300">{mcpMessage}</p>}
                    {mcpError && <p className="mt-3 text-sm text-red-300">{mcpError}</p>}
                </div>
            </CardContent>
        </Card>
    )
}
