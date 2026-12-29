"use client"

import { useState, type ReactNode } from "react"
import { CheckCircle2, Loader2, MonitorSmartphone, ShieldAlert, XCircle } from "lucide-react"
import { Button } from "@/core/ui/button"
import { GlassCard } from "@/components/ui/glass-card"
import { withBasePath } from "@/lib/base-path"
import { DESKTOP_FLOW_HEADER, desktopAuthPage } from "../login-contract"

interface Props {
    login: { reference: string; code: string } | null
    identity: { name: string; email: string; image: string | null; /** Prende a decisão à conta e à tentativa mostradas. */ confirmation: string } | null
    simulated: boolean
    failure: string | null
}

const FAILURES: Record<string, string> = {
    SignupUnavailable: "O cadastro está indisponível no momento. Peça a um administrador para configurar a integração Perfix.",
    AccessDenied: "Esta conta não pode entrar. Escolha outra conta do Google.",
}
const GENERIC_FAILURE = "Não foi possível entrar com o Google agora. Tente de novo."

function Notice({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
    return (
        <div role="status" className="text-center">
            <div className="flex justify-center">{icon}</div>
            <h1 className="mt-4 text-xl font-bold">{title}</h1>
            <p className="mt-2 text-sm text-white/70">{children}</p>
        </div>
    )
}

async function send<T>(path: string, init: RequestInit): Promise<T> {
    const response = await fetch(withBasePath(path), { ...init, cache: "no-store", credentials: "same-origin" })
    const payload = (await response.json().catch(() => null)) as (T & { error?: string }) | null
    if (!response.ok || !payload) throw new Error(payload?.error ?? GENERIC_FAILURE)
    return payload
}

/** Google com o início marcado como do desktop: o servidor usa cookies isolados e a sessão deste navegador não muda. */
async function chooseGoogleAccount(reference: string) {
    const { csrfToken } = await send<{ csrfToken: string }>("/api/auth/csrf", {})
    const { url } = await send<{ url: string }>("/api/auth/signin/google?prompt=select_account", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", [DESKTOP_FLOW_HEADER]: "1" },
        body: new URLSearchParams({ csrfToken, callbackUrl: withBasePath(desktopAuthPage(reference)), json: "true" }),
    })
    window.location.assign(url)
}

/** Página aberta pelo Dndicas Desktop no navegador padrão: escolher a conta, conferir o código e confirmar. */
export function DesktopAuthorize({ login, identity, simulated, failure }: Props) {
    const [busy, setBusy] = useState(false)
    const [decided, setDecided] = useState<"approve" | "deny" | null>(null)
    const [error, setError] = useState<string | null>(failure && (FAILURES[failure] ?? GENERIC_FAILURE))

    async function run(action: () => Promise<void>) {
        setBusy(true)
        setError(null)
        try {
            await action()
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : GENERIC_FAILURE)
            setBusy(false)
        }
    }
    const decide = (decision: "approve" | "deny") =>
        run(async () => {
            await send("/api/desktop/auth/approve", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reference: login?.reference, decision, confirmation: identity?.confirmation }) })
            setDecided(decision)
        })

    let content: ReactNode
    if (decided === "approve") {
        content = <Notice icon={<CheckCircle2 className="size-10 text-emerald-300" />} title="Login autorizado">Volte ao Dndicas Desktop: ele entra sozinho. Você já pode fechar esta aba.</Notice>
    } else if (decided === "deny") {
        content = <Notice icon={<XCircle className="size-10 text-white/60" />} title="Login recusado">O Dndicas Desktop não entrou na sua conta. Você já pode fechar esta aba.</Notice>
    } else if (!login) {
        content = <Notice icon={<ShieldAlert className="size-10 text-amber-300" />} title="Este pedido não vale mais">Ele venceu, foi cancelado ou já foi usado. Volte ao Dndicas Desktop e escolha Entrar com Google de novo.</Notice>
    } else if (simulated) {
        content = <Notice icon={<ShieldAlert className="size-10 text-amber-300" />} title="Encerre o Visualizar como">A entrada no Dndicas Desktop usa só a sua conta real. Encerre a simulação e recarregue esta página.</Notice>
    } else {
        content = (
            <>
                <MonitorSmartphone className="mx-auto size-10 text-primary" aria-hidden />
                <h1 className="mt-4 text-center text-xl font-bold">Entrar no Dndicas Desktop</h1>
                <p className="mt-3 text-center text-sm text-white/70">O código no aplicativo precisa ser igual a este:</p>
                <p className="mt-2 text-center font-mono text-3xl font-semibold tracking-widest">{login.code}</p>
                {identity && (
                    <div className="mt-5 flex items-center gap-3 rounded-xl border border-white/10 bg-black/20 p-3">
                        {identity.image && (
                            // eslint-disable-next-line @next/next/no-img-element -- avatar externo sem domínio fixo
                            <img src={identity.image} alt="" className="size-10 rounded-full object-cover" referrerPolicy="no-referrer" />
                        )}
                        <div className="min-w-0 text-sm">
                            <p className="truncate font-medium">{identity.name}</p>
                            <p className="truncate text-white/60">{identity.email}</p>
                        </div>
                    </div>
                )}
                <p className="mt-4 text-center text-xs text-white/60">Se você não pediu este login, ou se o código for outro, não continue: quem pediu entraria na sua conta.</p>
                {error && <p role="alert" className="mt-4 rounded-xl border border-red-400/20 bg-red-500/10 p-3 text-center text-sm text-red-100">{error}</p>}
                <div className="mt-6 flex flex-col gap-2">
                    {identity && (
                        <Button type="button" disabled={busy} onClick={() => void decide("approve")}>
                            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
                            O código é igual, entrar
                        </Button>
                    )}
                    <Button type="button" variant={identity ? "outline" : "default"} disabled={busy} onClick={() => void run(() => chooseGoogleAccount(login.reference))}>
                        {identity ? "Usar outra conta do Google" : "Escolher conta do Google"}
                    </Button>
                    {identity && (
                        <Button type="button" variant="ghost" disabled={busy} onClick={() => void decide("deny")}>
                            Recusar
                        </Button>
                    )}
                </div>
            </>
        )
    }
    return (
        <main className="flex min-h-dvh items-center justify-center bg-background p-6 text-white">
            <GlassCard className="w-full max-w-md p-6">{content}</GlassCard>
        </main>
    )
}
