"use client"
import { useRef, useState } from "react"
import { randomId } from "@/lib/random-id"
import { Button } from "@/components/ui/opex/button"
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
    refresh,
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
    /** Presente enquanto a lista não atualiza: sem ela em dia, não dá para saber se a vaga ainda está livre. */
    refresh?: { retry: () => void; retrying: boolean }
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
    const settled = !pending && !failure,
        stale = settled ? refresh : undefined,
        unavailable = settled ? (blocked ?? (refresh && "Não foi possível atualizar a disponibilidade. A escolha espera a lista ficar em dia.")) : undefined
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
                <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-500/30 bg-red-950 p-3 text-sm text-white">
                    <span className="min-w-0 flex-1">{failure || unavailable}</span>
                    {stale && (
                        <Button size="sm" variant="outline" disabled={stale.retrying} onClick={stale.retry}>
                            Atualizar lista
                        </Button>
                    )}
                </div>
            )}
        </ConfirmDialog>
    )
}
