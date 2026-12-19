"use client"
import { useEffect, useState } from "react"
import { api } from "@/lib/api"
import { Button } from "@/core/ui/button"
import { isAxiosError } from "axios"
import { DiagnosticError, messages, type DiagnosticCode } from "./diagnostics"

function failure(error: unknown): DiagnosticCode {
    if (error instanceof DiagnosticError) return error.code
    const code = isAxiosError(error) && error.response?.data?.code
    return typeof code === "string" && Object.hasOwn(messages, code) ? (code as DiagnosticCode) : "PUBLIC"
}
export function HocuspocusCard() {
    const [label, setLabel] = useState(""),
        [message, set] = useState(""),
        [busy, run] = useState(false)
    useEffect(() => {
        void api
            .get("/integrations/hocuspocus/environment")
            .then((r) => setLabel(r.data.data))
            .catch(() => setLabel("Ambiente indisponível"))
    }, [])
    async function test() {
        run(true)
        set("Verificando controlador e navegador…")
        try {
            const [{ Doc }, { HocuspocusProvider }] = await Promise.all([import("yjs"), import("@hocuspocus/provider")])
            const doc = new Doc()
            try {
                const { data: g } = await api.post("/integrations/hocuspocus/diagnostic", { clientId: doc.clientID })
                await new Promise<void>((resolve, reject) => {
                    let finished = false
                    const finish = (code?: DiagnosticCode) => {
                        if (finished) return
                        finished = true
                        clearTimeout(timeout)
                        provider.destroy()
                        if (code) reject(new DiagnosticError(code))
                        else resolve()
                    }
                    const timeout = setTimeout(() => finish("TIMEOUT"), 8000)
                    const provider = new HocuspocusProvider({
                        document: doc,
                        url: g.url,
                        name: g.name,
                        token: g.token,
                        onSynced: () => provider.sendStateless("ping"),
                        onStateless: ({ payload }) => finish(payload === '"pong"' ? undefined : "PROTOCOL"),
                        onAuthenticationFailed: ({ reason }) => finish(reason === "origin-rejected" ? "ORIGIN" : "AUTH"),
                        onClose: () => finish("PUBLIC"),
                    })
                })
                set("Controlador e navegador conectados. Mensagem recebida.")
            } finally {
                doc.destroy()
            }
        } catch (error) {
            let code = failure(error)
            if (error instanceof DiagnosticError && (code === "PUBLIC" || code === "TIMEOUT" || code === "AUTH")) {
                const result = await api.post("/integrations/hocuspocus/diagnostic", { probe: true }).then(() => undefined, failure)
                if (result === "ORIGIN" || (code !== "AUTH" && (result === "TLS" || result === "PROXY"))) code = result
            }
            set(messages[code])
        } finally {
            run(false)
        }
    }
    return (
        <section className="space-y-2">
            <p>Ambiente: {label}</p>
            <Button disabled={busy} onClick={test}>
                Testar conexão pública
            </Button>
            <p role="status">{message}</p>
        </section>
    )
}
