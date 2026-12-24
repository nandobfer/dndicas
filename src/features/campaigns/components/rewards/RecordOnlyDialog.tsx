"use client"

import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"

/** A ficha é do jogador: se ele já gastou ou apagou, o sistema não inventa saldo, e só o registro é corrigido. */
export function RecordOnlyDialog({ name, busy, onClose, onConfirm }: { /** Nulo quando a mudança envolve mais de uma pessoa. */ name: string | null; busy: boolean; onClose: () => void; onConfirm: () => void }) {
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose()}
            title="Corrigir só o registro?"
            description={`${name ? `${name} não tem mais tudo isso na ficha: já gastou, mudou ou apagou.` : "Uma das fichas não tem mais tudo isso ou não está mais na mesa."} Nada foi alterado. Você pode corrigir só com quem o prêmio está, sem mexer em nenhuma ficha.`}
            confirmLabel="Corrigir só o registro"
            pending={busy}
            onConfirm={onConfirm}
        />
    )
}
