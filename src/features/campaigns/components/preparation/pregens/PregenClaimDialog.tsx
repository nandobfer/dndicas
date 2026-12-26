"use client"
import { useRef, useState } from "react"
import { randomId } from "@/lib/random-id"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import type { CharacterSheet } from "@/features/character-sheets/types/character-sheet.types"
import { isClaimRefused, type Claim, type Pregen } from "../../../hooks/usePregens"

type Failure = Error & { status?: number; code?: string }

/**
 * Confirma a escolha ou a troca. O pedido é montado uma vez, ao abrir: tentar de novo depois de uma falha repete o mesmo pedido, e o
 * servidor nunca cria duas fichas.
 */
export function PregenClaimDialog({
    pregen,
    current,
    blocked,
    pending,
    claim,
    claimed,
    refused,
    cancel,
}: {
    pregen: Pregen
    /** Personagem preparado que a pessoa devolve na troca. */
    current?: CharacterSheet
    /** Por que a escolha deixou de valer com a janela aberta. */
    blocked?: string
    pending: boolean
    claim: (claim: Claim) => Promise<CharacterSheet>
    claimed: (sheet: CharacterSheet) => void
    refused: (message: string) => void
    cancel: () => void
}) {
    const [replaced] = useState(current),
        [request] = useState<Claim>(() => ({ operation: randomId(), pregenId: pregen._id, ...(current ? { replaces: current._id } : {}) }))
    const [failure, fail] = useState(""),
        answered = useRef(false)
    async function confirm() {
        fail("")
        try {
            const sheet = await claim(request)
            answered.current = true
            claimed(sheet)
        } catch (error) {
            const reason = error as Failure
            if (isClaimRefused(reason)) {
                answered.current = true
                refused(reason.message)
            } else fail("Não foi possível confirmar a escolha. Confira a conexão e tente de novo: você não corre o risco de escolher duas vezes.")
        }
    }
    const { name } = pregen
    // Depois de uma falha, a vaga pode já ser desta pessoa: tentar de novo só busca a resposta que se perdeu.
    const unavailable = !pending && !failure ? blocked : undefined
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && cancel()}
            title={replaced ? `Trocar ${replaced.name} por ${name}?` : `Escolher ${name}?`}
            description={
                pregen.resumes
                    ? `Você já jogou com ${name}: retoma a sua ficha, com a evolução que ficou guardada.`
                    : "Você recebe uma ficha só sua, pronta para a mesa. Ninguém mais pode escolher este personagem enquanto ele estiver com você."
            }
            confirmLabel={failure ? "Tentar de novo" : replaced ? "Trocar" : "Escolher"}
            pending={pending}
            confirmDisabled={!!unavailable}
            onConfirm={() => void confirm()}
            onCloseAutoFocus={(event) => {
                // Quem conduz o foco daqui em diante é a ficha aberta ou a lista.
                if (answered.current) event.preventDefault()
            }}
        >
            {replaced && (
                <p className="text-sm text-muted-foreground">
                    {replaced.name} só é liberado se a troca der certo. A sua ficha fica guardada com a evolução e os itens recebidos, e volta se você
                    escolher {replaced.name} de novo. Se {replaced.name} estiver em combate ou na mesa, sai de lá.
                </p>
            )}
            {(failure || unavailable) && (
                <p role="alert" className="rounded-lg border border-red-500/30 bg-red-950 p-3 text-sm text-white">
                    {failure || unavailable}
                </p>
            )}
        </ConfirmDialog>
    )
}
