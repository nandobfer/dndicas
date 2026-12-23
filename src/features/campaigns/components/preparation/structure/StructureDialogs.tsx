"use client"

import { useId, useState } from "react"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Label } from "@/components/ui/opex/label"
import { Textarea } from "@/components/ui/opex/textarea"
import { STRUCTURE_KIND_LABELS, STRUCTURE_KINDS, STRUCTURE_LIMITS } from "../../../structure/constants"
import type { StructureItemDto } from "../../../structure/dto"
import { approvalList, previewApproval } from "../../../structure/preview"
import { asItem, titleOf } from "../../../structure/view"
import { plural } from "../materials/materials-ui"
import { useStructure } from "./structure-context"

const LISTED = 8

function Names({ title, items }: { title: string; items: readonly string[] }) {
    if (!items.length) return null
    return (
        <section aria-label={title} className="space-y-1 rounded-lg border border-white/10 p-2">
            <h4 className="text-xs font-semibold text-white/80">{title}</h4>
            <ul className="max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5 text-sm text-white/75">
                {items.map((name, i) => (
                    <li key={i}>{name}</li>
                ))}
            </ul>
        </section>
    )
}

/** Mostra tudo o que entra antes de aplicar. A lista confirmada vai junto: se o servidor chegar a outra, nada muda. */
export function ApproveDialog({ ids, onClose }: { ids: readonly string[]; onClose: () => void }) {
    const { dto, items, actions, drafts } = useStructure()
    const all = dto.items.map(asItem)
    const preview = previewApproval(ids, all)
    const list = approvalList(ids, all)
    const name = (id: string) => {
        const item = items.get(id)
        return item ? `${STRUCTURE_KIND_LABELS[item.kind]}: ${titleOf(item)}` : "Item removido"
    }
    const counts = STRUCTURE_KINDS.flatMap((kind) => {
        const count = list.filter((id) => items.get(id)?.kind === kind).length
        return count ? [`${STRUCTURE_KIND_LABELS[kind]}: ${count}`] : []
    })
    const unsaved = list.filter((id) => drafts.has(id))
    const confirm = async () => {
        if (!list.length) return onClose()
        const result = await actions.approve([...ids], list)
        // Num conflito a proposta é relida e a lista na tela já é a nova: ele confere e confirma de novo.
        if (result === "saved") onClose()
    }
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && !actions.busy && onClose()}
            title={list.length ? `Aprovar ${plural(list.length, ["item", "itens"])}?` : "Falta uma escolha sua"}
            description={list.length ? "As fichas entram no Mundo e o roteiro na Linha do tempo, visíveis só para você. O plano de agora fica guardado nas versões." : "Diga a quem a ficha se refere para poder aprovar."}
            confirmLabel={list.length ? "Aprovar" : "Entendi"}
            pending={actions.busy}
            onConfirm={() => void confirm()}
        >
            <div className="space-y-2">
                {list.length > LISTED ? <p className="text-sm text-white/75">{counts.join(" · ")}</p> : <Names title="Vai entrar" items={list.filter((id) => !preview.added.includes(id)).map(name)} />}
                <Names title="Vai junto, porque os escolhidos dependem" items={preview.added.map(name)} />
                <Names title="Fica de fora até você escolher a quem se refere" items={preview.blocked.map(({ id, by }) => (id === by ? name(id) : `${name(id)} (depende de ${titleOf(items.get(by)!)})`))} />
                {unsaved.length > 0 && (
                    <p role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100">
                        {plural(unsaved.length, ["item tem", "itens têm"])} texto que você não salvou: {unsaved.map(name).join(", ")}. Entra a última versão salva.
                    </p>
                )}
            </div>
        </ConfirmDialog>
    )
}

export function RedoDialog({ item, onClose }: { item: StructureItemDto; onClose: () => void }) {
    const { actions } = useStructure()
    const [guidance, setGuidance] = useState("")
    const id = useId()
    const redo = async () => {
        if ((await actions.redo(item.id, guidance.trim())) !== "failed") onClose()
    }
    return (
        <ConfirmDialog open onOpenChange={(open) => !open && !actions.busy && onClose()} title={`Refazer “${titleOf(item)}”?`} description="Só este item é escrito de novo, com um novo pedido à IA. O que você editou nele é mantido, e a versão nova aparece ao lado." confirmLabel="Refazer" pending={actions.busy} onConfirm={() => void redo()}>
            <div className="space-y-1.5">
                <Label htmlFor={id}>O que deve mudar (opcional)</Label>
                <Textarea id={id} rows={3} maxLength={STRUCTURE_LIMITS.guidance} value={guidance} placeholder="Ex.: mais sombrio, e ligado ao culto do capítulo 2." onChange={(event) => setGuidance(event.target.value)} />
            </div>
        </ConfirmDialog>
    )
}
