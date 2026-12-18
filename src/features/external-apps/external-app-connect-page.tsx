"use client"

import * as React from "react"
import { useSearchParams } from "next/navigation"
import { CheckCircle2, Link2, Loader2, ShieldAlert, XCircle } from "lucide-react"
import { SignIn } from "@/features/auth/auth-components"
import { useAuth } from "@/core/hooks/useAuth"
import { Button } from "@/core/ui/button"
import { withBasePath } from "@/lib/base-path"
import type { Channel } from "pusher-js"
import { getPusherBrowserConfig } from "@/core/realtime/pusher-browser-config"
import { PusherBrowserService } from "@/core/realtime/pusher-browser-service"
import { CHANNEL_ID_PATTERN, CLIENT_ID_PATTERN, EXTERNAL_APP_AUTH_COMPLETED_EVENT, EXTERNAL_APP_CONNECT_PATH, EXTERNAL_APP_TEXTS, externalAppAuthChannel, NONCE_PATTERN } from "./constants"

type AppState = { status: "loading" } | { status: "ready"; name: string } | { status: "unauthorized" } | { status: "error" }
type ConnectStatus = "idle" | "publishing" | "awaiting" | "unconfirmed" | "completed" | "cancelled" | "error"

/** Espera pela confirmação da troca antes de oferecer a recuperação. */
export const EXCHANGE_CONFIRMATION_TIMEOUT_MS = 30_000

/** Assina `app-auth-{channelId}` e avisa quando a troca do app confirma (`app-auth-completed` com o mesmo nonce). */
function useExchangeConfirmation(channelId: string, nonce: string, enabled: boolean, onConfirmed: () => void) {
    const onConfirmedRef = React.useRef(onConfirmed)
    onConfirmedRef.current = onConfirmed
    React.useEffect(() => {
        if (!enabled) return
        let cancelled = false
        let subscribed: Channel | null = null
        const channelName = externalAppAuthChannel(channelId)
        const pusher = PusherBrowserService.getInstance()
        const handler = (payload: { nonce?: string; ok?: boolean } | undefined) => {
            if (payload?.nonce === nonce && payload.ok) onConfirmedRef.current()
        }
        void (async () => {
            try {
                const config = await getPusherBrowserConfig()
                if (cancelled || !config) return
                subscribed = pusher.subscribe(config, channelName)
                subscribed.bind(EXTERNAL_APP_AUTH_COMPLETED_EVENT, handler)
            } catch (error) {
                console.error("Falha ao acompanhar a confirmação do app externo", error)
            }
        })()
        return () => {
            cancelled = true
            if (subscribed) {
                subscribed.unbind(EXTERNAL_APP_AUTH_COMPLETED_EVENT, handler)
                pusher.unsubscribe(channelName)
            }
        }
    }, [channelId, enabled, nonce])
}

function buildConnectUrl(app: string, channelId: string, nonce: string) {
    return `${EXTERNAL_APP_CONNECT_PATH}?app=${encodeURIComponent(app)}&channelId=${encodeURIComponent(channelId)}&nonce=${encodeURIComponent(nonce)}`
}

function Screen({ children }: { children: React.ReactNode }) {
    return <div className="flex min-h-dvh items-center justify-center bg-slate-950 p-6 text-white">{children}</div>
}

function Notice({ tone, icon, title, description, children }: { tone: "error" | "success" | "neutral"; icon: React.ReactNode; title: string; description: string; children?: React.ReactNode }) {
    const toneClass = tone === "error" ? "border-red-400/20 bg-red-500/10" : tone === "success" ? "border-emerald-400/20 bg-emerald-500/10" : "border-white/10 bg-white/10"
    return (
        <Screen>
            <div className={`w-full max-w-md rounded-3xl border p-6 text-center ${toneClass}`}>
                {icon}
                <h1 className="mt-4 text-xl font-bold">{title}</h1>
                <p className="mt-2 text-sm text-white/70">{description}</p>
                {children}
            </div>
        </Screen>
    )
}

function useExternalApp(clientId: string, enabled: boolean): AppState {
    const [state, setState] = React.useState<AppState>({ status: "loading" })
    React.useEffect(() => {
        if (!enabled) return
        let cancelled = false
        setState({ status: "loading" })
        void (async () => {
            try {
                const response = await fetch(withBasePath(`/api/external-apps/public/${encodeURIComponent(clientId)}`), { cache: "no-store" })
                const payload = (await response.json().catch(() => null)) as { success?: boolean; data?: { name?: string } } | null
                if (cancelled) return
                if (response.ok && payload?.data?.name) setState({ status: "ready", name: payload.data.name })
                else setState({ status: response.status === 404 ? "unauthorized" : "error" })
            } catch {
                if (!cancelled) setState({ status: "error" })
            }
        })()
        return () => {
            cancelled = true
        }
    }, [clientId, enabled])
    return state
}

/**
 * Página `/conectar` (DND-82): o app externo abre esta aba com `app`, `channelId` e `nonce`. Exige login, mostra o
 * app e só publica o token no canal do app depois da confirmação explícita. Mesmo visual da bridge do Owlbear.
 */
export function ExternalAppConnectPage() {
    const searchParams = useSearchParams()
    const { isLoaded, isSignedIn, fullName, email, imageUrl } = useAuth()
    const clientId = searchParams.get("app") ?? ""
    const channelId = searchParams.get("channelId") ?? ""
    const nonce = searchParams.get("nonce") ?? ""
    const validLink = CLIENT_ID_PATTERN.test(clientId) && CHANNEL_ID_PATTERN.test(channelId) && NONCE_PATTERN.test(nonce)
    const app = useExternalApp(clientId, validLink)
    const [status, setStatus] = React.useState<ConnectStatus>("idle")
    const [errorMessage, setErrorMessage] = React.useState<string | null>(null)
    const publishingRef = React.useRef(false)
    // Uma tentativa já começou (só então a confirmação vale) e a confirmação já chegou, mesmo com o POST em trânsito.
    const attemptStartedRef = React.useRef(false)
    const confirmedRef = React.useRef(false)

    // O marco é a troca do app no D&Dicas (`app-auth-completed`, depois que o app recebeu a conta). A assinatura do
    // canal vem antes da publicação, e a confirmação fica retida se chegar antes da resposta do POST.
    useExchangeConfirmation(channelId, nonce, validLink && isSignedIn === true, () => {
        if (!attemptStartedRef.current) return
        confirmedRef.current = true
        setStatus((current) => (current === "awaiting" || current === "unconfirmed" ? "completed" : current))
    })
    React.useEffect(() => {
        if (status !== "awaiting") return
        const timer = setTimeout(() => setStatus((current) => (current === "awaiting" ? "unconfirmed" : current)), EXCHANGE_CONFIRMATION_TIMEOUT_MS)
        return () => clearTimeout(timer)
    }, [status])

    const connect = async () => {
        if (publishingRef.current) return
        publishingRef.current = true
        attemptStartedRef.current = true
        setStatus("publishing")
        setErrorMessage(null)
        const post = async <T,>(path: string, body: Record<string, unknown>): Promise<T> => {
            const response = await fetch(withBasePath(path), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
            const payload = (await response.json().catch(() => null)) as { error?: string; data?: T } | null
            if (!response.ok) throw new Error(payload?.error ?? "Não foi possível conectar sua conta. Tente de novo.")
            return payload?.data as T
        }
        try {
            // Prova de consentimento desta sessão e desta tentativa (CSRF), exigida pela publicação.
            const { consentToken } = await post<{ consentToken: string }>("/api/external-apps/consent", { app: clientId, channelId, nonce })
            await post("/api/external-apps/handoff", { app: clientId, channelId, nonce, consentToken })
            setStatus((current) => (current === "completed" || confirmedRef.current ? "completed" : "awaiting"))
        } catch (error) {
            setStatus("error")
            setErrorMessage(error instanceof Error ? error.message : "Não foi possível conectar sua conta. Tente de novo.")
        } finally {
            publishingRef.current = false
        }
    }

    if (!validLink) {
        return <Notice tone="error" icon={<ShieldAlert className="mx-auto h-10 w-10 text-red-200" />} title={EXTERNAL_APP_TEXTS.invalidLinkTitle} description={EXTERNAL_APP_TEXTS.invalidLinkDescription} />
    }

    if (app.status === "unauthorized") {
        return <Notice tone="error" icon={<ShieldAlert className="mx-auto h-10 w-10 text-red-200" />} title={EXTERNAL_APP_TEXTS.unauthorizedTitle} description={EXTERNAL_APP_TEXTS.unauthorizedDescription} />
    }

    if (app.status === "error") {
        return <Notice tone="error" icon={<ShieldAlert className="mx-auto h-10 w-10 text-red-200" />} title="Não foi possível carregar" description="Recarregue a página ou abra a conexão pelo app novamente." />
    }

    if (!isLoaded || app.status === "loading") {
        return (
            <Screen>
                <div className="rounded-3xl border border-white/10 bg-white/10 p-6 text-center">
                    <Loader2 className="mx-auto h-9 w-9 animate-spin text-violet-200" />
                    <p className="mt-4 text-sm text-white/70">Carregando a conexão...</p>
                </div>
            </Screen>
        )
    }

    const appName = app.name

    if (!isSignedIn) {
        const redirectUrl = buildConnectUrl(clientId, channelId, nonce)
        return (
            <Screen>
                <div className="w-full max-w-md space-y-4">
                    <div className="rounded-3xl border border-white/10 bg-white/10 p-5 text-center">
                        <h1 className="text-xl font-bold">Entrar no Dungeons & Dicas</h1>
                        <p className="mt-2 text-sm text-white/60">Depois do login, você poderá conectar o {appName}.</p>
                    </div>
                    <SignIn fallbackRedirectUrl={redirectUrl} forceRedirectUrl={redirectUrl} />
                </div>
            </Screen>
        )
    }

    if (status === "completed") {
        return <Notice tone="success" icon={<CheckCircle2 className="mx-auto h-10 w-10 text-emerald-200" />} title="Autorização aceita" description={`O Dungeons & Dicas aceitou o pedido do ${appName}. Volte ao ${appName} para concluir a entrada; se ela não acontecer, comece de novo pelo ${appName}.`} />
    }

    if (status === "cancelled") {
        return <Notice tone="neutral" icon={<XCircle className="mx-auto h-10 w-10 text-white/60" />} title="Conexão cancelada" description="Conexão cancelada. Pode fechar esta aba." />
    }

    if (status === "awaiting") {
        return (
            <Notice tone="neutral" icon={<Loader2 className="mx-auto h-10 w-10 animate-spin text-violet-200" />} title="Autorização enviada" description={`Autorização enviada ao ${appName}. Aguardando o ${appName} concluir a entrada...`} />
        )
    }

    if (status === "unconfirmed") {
        return (
            <Notice tone="neutral" icon={<ShieldAlert className="mx-auto h-10 w-10 text-amber-200" />} title="Sem confirmação" description={`O ${appName} ainda não confirmou a entrada. Se a conta já apareceu conectada no ${appName}, pode fechar esta aba; se não, tente de novo ou abra a conexão pelo ${appName} outra vez.`}>
                <Button type="button" className="mt-5 w-full bg-primary text-primary-foreground hover:bg-primary/90" onClick={() => void connect()}>
                    Tentar de novo
                </Button>
            </Notice>
        )
    }

    const publishing = status === "publishing"
    const displayName = fullName || email || "Sua conta"

    return (
        <Screen>
            <div className="w-full max-w-md rounded-3xl border border-white/10 bg-white/10 p-6">
                <Link2 className="mx-auto h-10 w-10 text-violet-200" />
                <h1 className="mt-4 text-center text-xl font-bold">
                    Conectar o {appName} à sua conta do Dungeons & Dicas
                </h1>
                <div className="mt-5 flex items-center gap-3 rounded-2xl border border-white/10 bg-black/20 p-3">
                    {imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element -- avatar externo (Google/S3) sem domínio fixo
                        <img src={imageUrl} alt="" className="h-10 w-10 rounded-full object-cover" />
                    ) : (
                        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-violet-500/30 text-sm font-semibold" aria-hidden>
                            {displayName.slice(0, 1).toUpperCase()}
                        </div>
                    )}
                    <div className="min-w-0 text-sm">
                        <p className="truncate font-medium">{displayName}</p>
                        {email && <p className="truncate text-white/60">{email}</p>}
                    </div>
                </div>
                <p className="mt-4 text-center text-sm text-white/70">O {appName} vai receber seu nome, e-mail e foto.</p>
                {status === "error" && (
                    <p role="alert" className="mt-4 rounded-2xl border border-red-400/20 bg-red-500/10 p-3 text-center text-sm text-red-100">
                        {errorMessage}
                    </p>
                )}
                <div className="mt-6 flex flex-col gap-2 sm:flex-row-reverse">
                    <Button type="button" className="flex-1 bg-primary text-primary-foreground hover:bg-primary/90" disabled={publishing} onClick={() => void connect()}>
                        {publishing && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}
                        {publishing ? "Conectando..." : status === "error" ? "Tentar de novo" : "Conectar"}
                    </Button>
                    <Button type="button" variant="outline" className="flex-1 border-white/20 bg-transparent text-white hover:bg-white/10" disabled={publishing} onClick={() => setStatus("cancelled")}>
                        Cancelar
                    </Button>
                </div>
            </div>
        </Screen>
    )
}
