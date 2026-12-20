"use client"
import { useRef, useEffect, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
export function LiveKitCard() {
    const active = useRef<AbortController | null>(null)
    const [confirm, show] = useState(false),
        [busy, set] = useState(false),
        [message, report] = useState("")
    useEffect(() => () => active.current?.abort(), [])
    async function run(mode: "media" | "relay" | "capture") {
        if (active.current) return
        show(false)
        set(true)
        const ac = (active.current = new AbortController())
        report(mode === "capture" ? "Captura de teste com dois tons sintéticos em andamento…" : "Verificando áudio nos dois sentidos…")
        try {
            const result = await (await import("./client/diagnostic")).diagnose(mode, ac.signal)
            if (!ac.signal.aborted) report(result)
        } catch {
            report("Diagnóstico indisponível. Tente novamente.")
        } finally {
            active.current = null
            set(false)
        }
    }
    return (
        <section className="space-y-3 rounded-xl border bg-white/5 p-4">
            <h3 className="font-semibold">Diagnóstico de mídia</h3>
            <p className="text-sm text-muted-foreground">
                Dois participantes de teste trocam tons sintéticos em uma sala temporária, sem usar câmera ou microfone.
            </p>
            <div className="flex flex-wrap gap-2">
                <Button disabled={busy} onClick={() => void run("media")}>
                    Testar mídia
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => void run("relay")}>
                    Forçar relay
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => show(true)}>
                    Testar captura de áudio
                </Button>
            </div>
            <p role="status">{message}</p>
            {confirm && (
                <ConfirmDialog
                    open
                    onOpenChange={show}
                    title="Capturar dois tons de teste?"
                    description="O Egress gravará duas faixas sintéticas no storage privado e removerá os arquivos após a verificação. Nenhuma conversa será gravada."
                    confirmLabel="Iniciar captura"
                    onConfirm={() => void run("capture")}
                />
            )}
        </section>
    )
}
