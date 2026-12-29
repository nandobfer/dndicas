import { notifyAuthSessionChanged } from "@/features/auth/auth-session-events"
import { withBasePath } from "@/lib/base-path"
import { stopDesktopLogin } from "./auth"
import { forgetEveryone } from "./map-cache"

/** Navegação completa: encerra conexões e descarta tudo o que a página guardava em memória da conta anterior. */
export const leavePage = (path: string) => window.location.replace(withBasePath(path))

const LEAVE_MS = 1_500

async function stillSignedIn() {
    const response = await fetch(withBasePath("/api/auth/session"), { cache: "no-store", credentials: "same-origin" })
    if (!response.ok) throw new Error("Sessão não conferida")
    return Boolean(((await response.json()) as { user?: unknown } | null)?.user)
}

/**
 * Saída no aplicativo. O Auth.js responde sem erro mesmo quando não conseguiu apagar o cookie, então a sessão é conferida
 * antes de confirmar. Sem confirmação, a pessoa continua conectada e é avisada. Devolve se saiu.
 */
export async function signOutDesktop(signOut: () => Promise<unknown>): Promise<boolean> {
    stopDesktopLogin()
    try {
        await signOut()
        if (await stillSignedIn()) throw new Error("A sessão continua aberta")
    } catch {
        notifyAuthSessionChanged("refresh")
        return false
    }
    // Já saiu: os mapas guardados vão junto, sem prender a pessoa aqui se o disco demorar.
    await Promise.race([forgetEveryone().catch(() => undefined), new Promise((done) => setTimeout(done, LEAVE_MS))])
    leavePage("/sign-in")
    return true
}
