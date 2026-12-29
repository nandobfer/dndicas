"use client"

import { useEffect, useRef, useState, type ComponentType } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/core/ui/button"
import { notifyAuthSessionChanged } from "@/features/auth/auth-session-events"
import { desktopLogin, LoginStopped, stopDesktopLogin } from "../auth"
import { claimLogin, releaseLogin } from "../login-lock"
import type { StartedLogin } from "../login-contract"
import { hasCapability, openExternalAuth, useDesktop } from "../runtime"
import { leavePage } from "../session"

type Step = { name: "idle"; error?: string } | { name: "starting" } | { name: "waiting"; login: StartedLogin; error?: string } | { name: "finishing" }

/** Entrar com Google no aplicativo: a conta é escolhida no navegador padrão. `Trigger` é o botão da tela de login. */
export function DesktopGoogleSignIn({ destination, disabled, Trigger }: { destination: string; disabled: boolean; Trigger: ComponentType<{ onClick: () => void; disabled: boolean }> }) {
    const desktop = useDesktop()
    const [step, setStep] = useState<Step>({ name: "idle" })
    const mounted = useRef(false)
    useEffect(() => {
        mounted.current = true
        return () => {
            mounted.current = false
            stopDesktopLogin()
        }
    }, [])

    if (desktop.status !== "loading" && !hasCapability("desktop.externalAuth", desktop)) {
        return <p className="text-center text-sm text-white/60">Para entrar com o Google, atualize o Dndicas Desktop. Com e-mail e senha, a entrada continua disponível.</p>
    }

    async function start() {
        if (!claimLogin("google")) return
        setStep({ name: "starting" })
        try {
            await desktopLogin({ onWaiting: (login) => setStep({ name: "waiting", login }), onFinishing: () => setStep({ name: "finishing" }) })
            // A página recomeça: o login segue ocupado até lá.
            if (mounted.current) return leavePage(destination)
            releaseLogin()
            notifyAuthSessionChanged("signed-in")
        } catch (error) {
            releaseLogin()
            if (!mounted.current) return
            setStep({ name: "idle", error: error instanceof LoginStopped ? undefined : error instanceof Error ? error.message : "Não foi possível abrir o navegador. Tente de novo." })
        }
    }

    if (step.name === "waiting") {
        const { login } = step
        return (
            <div role="group" aria-label="Entrar com Google pelo navegador" className="space-y-3 rounded-xl border border-white/10 bg-white/5 p-4 text-center">
                <p className="text-sm text-white/80" role="status">Continue no navegador e confirme que o código é este:</p>
                <p className="font-mono text-2xl font-semibold tracking-widest">{login.code}</p>
                <p className="text-xs text-white/60">Depois de confirmar lá, esta janela entra sozinha. Para usar e-mail e senha, cancele antes.</p>
                {step.error && <p role="alert" className="text-sm text-red-300">{step.error}</p>}
                <div className="flex gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        className="flex-1 border-white/20 bg-transparent text-white hover:bg-white/10"
                        onClick={() =>
                            void openExternalAuth(login.reference).catch(() =>
                                setStep((now) => (now.name === "waiting" ? { ...now, error: "O navegador não abriu. Cancele e comece de novo." } : now)),
                            )
                        }
                    >
                        Abrir de novo
                    </Button>
                    <Button type="button" variant="outline" className="flex-1 border-white/20 bg-transparent text-white hover:bg-white/10" onClick={stopDesktopLogin}>
                        Cancelar
                    </Button>
                </div>
            </div>
        )
    }
    if (step.name === "finishing") {
        return (
            <p role="status" className="flex items-center justify-center gap-2 text-sm text-white/80">
                <Loader2 className="size-4 animate-spin" aria-hidden />
                Entrando na sua conta...
            </p>
        )
    }
    return (
        <div className="space-y-2">
            <Trigger onClick={() => void start()} disabled={disabled || step.name === "starting" || desktop.status === "loading"} />
            {step.name === "idle" && step.error && <p role="alert" className="text-sm text-red-300">{step.error}</p>}
        </div>
    )
}
