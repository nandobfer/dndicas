"use client"
import { useEffect, useState } from "react"
import { api } from "@/lib/api"
import { Button } from "@/core/ui/button"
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
                    const finish = (ok: boolean) => {
                        clearTimeout(timeout)
                        provider.destroy()
                        ok ? resolve() : reject()
                    }
                    const timeout = setTimeout(() => finish(false), 8000)
                    const provider = new HocuspocusProvider({
                        document: doc,
                        url: g.url,
                        name: g.name,
                        token: g.token,
                        onSynced: () => provider.sendStateless("ping"),
                        onStateless: ({ payload }) => finish(payload === '"pong"'),
                        onAuthenticationFailed: () => finish(false),
                    })
                })
                set("Controlador e navegador conectados. Mensagem recebida.")
            } finally {
                doc.destroy()
            }
        } catch {
            set("Falha na conexão. Verifique o teste interno, TLS, origem e upgrade do proxy /ws.")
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
