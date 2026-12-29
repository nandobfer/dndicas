import { signIn } from "next-auth/react"
import { withBasePath } from "@/lib/base-path"
import { DESKTOP_PROVIDER, type LoginStatus, type StartedLogin } from "./login-contract"
import { endExternalAuth, markDesktop, openExternalAuth } from "./runtime"

/** Espera entre as consultas: curta no começo, quando a pessoa costuma terminar, e maior depois. */
const DELAYS = [1_500, 1_500, 2_000, 2_000, 3_000, 3_000, 4_000]
const LAST_DELAY = 5_000

export class LoginStopped extends Error {}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")

async function newProof() {
    const proof = base64url(crypto.getRandomValues(new Uint8Array(32)))
    return { proof, challenge: base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(proof)))) }
}

async function post<T>(action: "start" | "status" | "cancel", body: Record<string, string>, signal?: AbortSignal): Promise<T> {
    const response = await fetch(withBasePath(`/api/desktop/auth/${action}`), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal })
    const payload = (await response.json().catch(() => null)) as { data?: T; error?: string } | null
    if (!response.ok || !payload?.data) throw Object.assign(new Error(payload?.error ?? "Não foi possível falar com o Dungeons & Dicas."), { status: response.status })
    return payload.data
}

function pause(ms: number, signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        const stop = () => {
            clearTimeout(timer)
            reject(new LoginStopped())
        }
        const timer = setTimeout(() => {
            signal.removeEventListener("abort", stop)
            resolve()
        }, ms)
        signal.addEventListener("abort", stop, { once: true })
        if (signal.aborted) stop()
    })
}

const REFUSED: Partial<Record<LoginStatus, string>> = {
    denied: "O login foi recusado no navegador.",
    cancelled: "O login foi cancelado.",
    consumed: "Este pedido de login já foi usado. Tente de novo.",
    expired: "O prazo para confirmar no navegador acabou. Tente de novo.",
}

let active: AbortController | undefined

/** Encerra a tentativa em andamento, se houver. */
export function stopDesktopLogin() {
    active?.abort()
    active = undefined
}

/**
 * Login com Google pelo navegador padrão. A prova existe só nesta chamada: recarregar a página, cancelar ou começar outra
 * tentativa a perde, e uma resposta tardia do navegador não cria sessão. Rejeita com `LoginStopped` quando foi encerrado.
 */
export async function desktopLogin({ onWaiting, onFinishing }: { onWaiting: (login: StartedLogin) => void; onFinishing: () => void }): Promise<void> {
    stopDesktopLogin()
    const controller = (active = new AbortController())
    const { signal } = controller
    let login: StartedLogin | undefined
    let proof = ""
    let failure: "auth-failed-start" | "auth-failed-approval" | "auth-failed-exchange" = "auth-failed-start"
    markDesktop("auth-started")
    try {
        const secret = await newProof()
        proof = secret.proof
        login = await post<StartedLogin>("start", { challenge: secret.challenge }, signal)
        signal.throwIfAborted()
        await openExternalAuth(login.reference)
        signal.throwIfAborted()
        failure = "auth-failed-approval"
        onWaiting(login)

        const deadline = Date.parse(login.expiresAt)
        for (let turn = 0; ; turn++) {
            await pause(DELAYS[turn] ?? LAST_DELAY, signal)
            if (Date.now() >= deadline) throw new Error(REFUSED.expired)
            let status: LoginStatus
            try {
                status = (await post<{ status: LoginStatus }>("status", { reference: login.reference, proof }, signal)).status
            } catch (error) {
                signal.throwIfAborted()
                // Rede instável ou servidor reiniciando: a tentativa continua valendo até o prazo.
                const code = (error as { status?: number }).status
                if (code && code < 500 && code !== 429) throw error
                continue
            }
            signal.throwIfAborted()
            if (status === "approved") break
            if (status !== "pending") throw new Error(REFUSED[status])
        }

        failure = "auth-failed-exchange"
        onFinishing()
        const result = await signIn(DESKTOP_PROVIDER, { reference: login.reference, proof, redirect: false })
        if (!result || result.error) throw new Error("Não foi possível concluir o login. Sua conta pode estar inativa ou o pedido venceu. Tente de novo.")
        markDesktop("auth-completed")
        void endExternalAuth(login.reference, true).catch(() => undefined)
    } catch (error) {
        const stopped = signal.aborted
        markDesktop(stopped ? "auth-cancelled" : failure)
        if (login) {
            void post("cancel", { reference: login.reference, proof }).catch(() => undefined)
            void endExternalAuth(login.reference, false).catch(() => undefined)
        }
        throw stopped ? new LoginStopped() : error
    } finally {
        if (active === controller) active = undefined
    }
}
