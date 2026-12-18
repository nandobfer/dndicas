"use client"

import { useState } from "react"
import { Check, Copy, KeyRound } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/opex/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/opex/dialog"

export interface RevealedSecret {
    appName: string
    clientId: string
    secret: string
    /** Motivo da exibição: cadastro, regeneração ou revelação. */
    reason: "created" | "regenerated" | "revealed"
}

const TITLES: Record<RevealedSecret["reason"], string> = {
    created: "App cadastrado",
    regenerated: "Credencial regenerada",
    revealed: "Credencial do app",
}

/**
 * Mostra a credencial do app com o botão Copiar. O segredo vive só nas props: ao fechar, quem abriu descarta o
 * objeto e ele some do DOM.
 */
export function SecretRevealDialog({ revealed, onClose }: { revealed: RevealedSecret | null; onClose: () => void }) {
    const [copied, setCopied] = useState(false)

    const copy = async () => {
        if (!revealed) return
        try {
            await navigator.clipboard.writeText(revealed.secret)
            setCopied(true)
            toast.success("Credencial copiada")
        } catch {
            toast.error("Não foi possível copiar. Selecione o texto e copie manualmente.")
        }
    }

    return (
        <Dialog
            open={revealed !== null}
            onOpenChange={(open) => {
                if (!open) {
                    setCopied(false)
                    onClose()
                }
            }}
        >
            <DialogContent>
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <KeyRound className="h-5 w-5 text-primary" aria-hidden /> {revealed ? TITLES[revealed.reason] : ""}
                    </DialogTitle>
                    <DialogDescription>
                        {revealed ? `Credencial de ${revealed.appName} (${revealed.clientId}). Configure-a no servidor do app, nunca no navegador.` : ""}
                    </DialogDescription>
                </DialogHeader>
                {revealed && (
                    <div className="space-y-3">
                        <code data-testid="external-app-secret" className="block break-all rounded-md border border-white/10 bg-black/40 p-3 font-mono text-sm">
                            {revealed.secret}
                        </code>
                        {revealed.reason === "regenerated" && <p className="text-sm text-amber-200">A credencial anterior deixou de valer. Atualize o servidor do app.</p>}
                    </div>
                )}
                <DialogFooter>
                    <Button type="button" onClick={() => void copy()}>
                        {copied ? <Check className="mr-1.5 h-4 w-4" aria-hidden /> : <Copy className="mr-1.5 h-4 w-4" aria-hidden />} Copiar
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
