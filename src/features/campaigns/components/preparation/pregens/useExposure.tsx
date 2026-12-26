"use client"
import { useState } from "react"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"

export const isMasterOnly = (error: unknown) => (error as { code?: string } | null)?.code === "MASTER_ONLY"

/** Repete a gravação com a confirmação do mestre quando o servidor avisa que a imagem é “Só mestre”. Desistir devolve o mesmo código de erro. */
export function useExposure() {
    const [question, ask] = useState<{ message: string; answer: (yes: boolean) => void }>()
    async function guard<T>(run: (confirmed: boolean) => Promise<T>): Promise<T> {
        try {
            return await run(false)
        } catch (error) {
            if (!isMasterOnly(error)) throw error
            const yes = await new Promise<boolean>((answer) => ask({ message: (error as Error).message, answer }))
            ask(undefined)
            if (!yes) throw Object.assign(new Error("A imagem continua só com você. Nada mudou."), { code: "MASTER_ONLY" })
            return run(true)
        }
    }
    const dialog = (
        <ConfirmDialog
            open={!!question}
            onOpenChange={(open) => !open && question?.answer(false)}
            title="Mostrar esta imagem aos jogadores?"
            description={question?.message}
            confirmLabel="Mostrar aos jogadores"
            onConfirm={() => question?.answer(true)}
        />
    )
    return { guard, dialog }
}
