"use client"

import { useEffect } from "react"
import { useSession } from "next-auth/react"
import { withBasePath } from "@/lib/base-path"

/**
 * Intervalo da revalidação da sessão pela tela aberta (DND-79). Na estratégia JWT, a renovação da sessão
 * (`sessionRenewedAt`) só chega ao navegador pelo `Set-Cookie` de `/api/auth/session`: as rotas da API leem a sessão com
 * `getServerSession`, que não devolve cookies. A tela consulta o endpoint neste intervalo, e quem segue usando a mesma
 * tela tem a renovação gravada antes de o prazo vencer (o intervalo é bem menor que o de renovação).
 */
export const SESSION_REFETCH_INTERVAL_SECONDS = 30 * 60

/** Consulta `/api/auth/session` (o navegador grava o cookie renovado). Falha de rede é tolerada: a próxima tenta de novo. */
export async function renewSessionCookie(fetcher: typeof fetch = fetch): Promise<boolean> {
    try {
        const response = await fetcher(withBasePath("/api/auth/session"), { credentials: "same-origin", cache: "no-store" })
        return response.ok
    } catch {
        return false
    }
}

/**
 * Revalidação periódica da sessão enquanto há alguém logado na tela. Não usa o `refetchInterval` do next-auth v4: lá,
 * uma consulta que falha por rede grava sessão `null` e o polling para de vez (ele só repete com sessão). Aqui cada
 * ciclo é independente, e voltar a ficar online dispara uma consulta na hora.
 */
export function useSessionRenewal(intervalSeconds: number = SESSION_REFETCH_INTERVAL_SECONDS): void {
    const { status } = useSession()
    useEffect(() => {
        if (status !== "authenticated") return
        const renew = () => void renewSessionCookie()
        const timer = window.setInterval(renew, intervalSeconds * 1000)
        window.addEventListener("online", renew)
        return () => {
            window.clearInterval(timer)
            window.removeEventListener("online", renew)
        }
    }, [status, intervalSeconds])
}
