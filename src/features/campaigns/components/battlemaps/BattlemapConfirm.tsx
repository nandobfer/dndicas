import { useId, useRef, useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { fadeUp } from "@/components/motion/presets"
import { Checkbox } from "@/core/ui/checkbox"
import type { RunOptions } from "../../hooks/useCampaignBattlemaps"
import type { Confirmation } from "./battlemap-confirmations"

/** Executa a ação confirmada; mutações chamam `onSuccess`/`onError`, ações locais chamam `onSuccess` na hora. `accepted`: a opção do diálogo ficou marcada. */
export type Confirmed = (done: Required<Pick<RunOptions, "onError">> & { onSuccess: () => void; accepted: boolean }) => void
export type Ask = (c: Confirmation, run: Confirmed) => void

/**
 * Diálogo de confirmação do fluxo (DND-115): cancelar fecha sem efeito; confirmar fica em `pending` até a mutação
 * responder; no erro, a mensagem aparece dentro do diálogo e o trabalho é mantido.
 */
export function useBattlemapConfirm() {
    const [open, setOpen] = useState<{ c: Confirmation; run: Confirmed } | null>(null),
        [pending, setPending] = useState(false),
        [error, setError] = useState(""),
        [accepted, accept] = useState(true),
        option = useId(),
        trigger = useRef<HTMLElement | null>(null),
        asking = useRef(false)
    // O diálogo é controlado (sem Trigger do Radix): o foco volta à ação que o abriu.
    const dismiss = () => {
        setOpen(null)
        asking.current = false
        const el = trigger.current
        setTimeout(() => el?.isConnected && el.focus(), 0)
    }
    const ask: Ask = (c, run) => {
        // Uma pergunta que leva a outra devolve o foco à ação que abriu a primeira.
        if (!asking.current) trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        asking.current = true
        setError("")
        setPending(false)
        accept(true)
        setOpen({ c, run })
    }
    const dialog = (
        <ConfirmDialog
            open={!!open}
            onOpenChange={(next) => !next && dismiss()}
            title={open?.c.title ?? ""}
            description={open?.c.description}
            items={open?.c.items}
            confirmLabel={open?.c.confirmLabel ?? ""}
            variant={open?.c.variant}
            pending={pending}
            onConfirm={() => {
                if (!open) return
                setPending(true)
                setError("")
                open.run({
                    accepted,
                    onSuccess: () => {
                        setPending(false)
                        dismiss()
                    },
                    onError: (message) => {
                        setPending(false)
                        setError(message)
                    },
                })
            }}
        >
            {open?.c.option && (
                <div className="flex min-h-8 items-start gap-2 text-sm pointer-coarse:min-h-11">
                    <Checkbox id={option} className="mt-0.5" checked={accepted} disabled={pending} onCheckedChange={(on) => accept(!!on)} />
                    <label htmlFor={option} className="cursor-pointer">
                        {open.c.option}
                    </label>
                </div>
            )}
            <AnimatePresence initial={false}>
                {error && (
                    <motion.p key="error" role="alert" variants={fadeUp} initial="hidden" animate="visible" exit="exit" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                        {error}
                    </motion.p>
                )}
            </AnimatePresence>
        </ConfirmDialog>
    )
    return { ask, dialog }
}
