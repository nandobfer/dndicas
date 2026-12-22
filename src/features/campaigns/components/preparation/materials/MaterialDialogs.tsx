"use client"

import { useId, useState } from "react"
import { Loader2, Scale } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { EmptyState } from "@/components/ui/empty-state"
import { ErrorState } from "@/components/ui/error-state"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Label } from "@/core/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { cn } from "@/core/utils"
import { useMaterialConflicts, useMaterialEstimate, type MaterialActions } from "../../../hooks/useCampaignMaterials"
import { MATERIAL_CATEGORIES, MATERIAL_CATEGORY_LABELS, MATERIAL_LIMITS, MATERIAL_PRIORITIES, MATERIAL_PRIORITY_LABELS, type MaterialCategory } from "../../../materials/constants"
import type { ConflictDto, ConflictSideDto, MaterialDto, MaterialRef } from "../../../materials/types"
import { costText, pendingText } from "./materials-ui"

export function CategorySelect({ value, onChange, className, all }: { value: MaterialCategory | null; onChange: (value: MaterialCategory | null) => void; className?: string; all?: string }) {
    return (
        <Select value={value ?? "all"} onValueChange={(next) => onChange(next === "all" ? null : (next as MaterialCategory))}>
            <SelectTrigger className={className} aria-label="Categoria">
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                {all && <SelectItem value="all">{all}</SelectItem>}
                {MATERIAL_CATEGORIES.map((category) => (
                    <SelectItem key={category} value={category}>
                        {MATERIAL_CATEGORY_LABELS[category]}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}

/** A revisão é a de quando a janela abriu: se outra janela gravou antes, o servidor recusa e o que foi digitado fica aqui. */
export function EditMaterialDialog({ material, actions, onClose }: { material: MaterialDto; actions: MaterialActions; onClose: () => void }) {
    const id = useId()
    const [opened] = useState(material)
    const [title, setTitle] = useState(opened.title)
    const [folder, setFolder] = useState(opened.folder)
    const [category, setCategory] = useState(opened.category)
    const [priority, setPriority] = useState(opened.priority)
    const { isPending, mutate } = actions.patch
    // Só o que mudou: salvar o nome não transforma a categoria sugerida em escolha do mestre.
    const change = {
        ...(title.trim() !== opened.title ? { title: title.trim() } : {}),
        ...(folder.trim() !== opened.folder ? { folder: folder.trim() } : {}),
        ...(category !== opened.category ? { category } : {}),
        ...(priority !== opened.priority ? { priority } : {}),
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && !isPending && onClose()}>
            <GlassModalContent size="md">
                <GlassModalHeader>
                    <GlassModalTitle>Editar material</GlassModalTitle>
                    <GlassModalDescription>A prioridade diz em qual fonte confiar quando duas se contradizem.</GlassModalDescription>
                </GlassModalHeader>
                <form
                    className="mt-4 space-y-4"
                    onSubmit={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        if (!Object.keys(change).length) return onClose()
                        mutate({ id: opened.id, revision: opened.revision, ...change }, { onSuccess: onClose })
                    }}
                >
                    <div className="space-y-1">
                        <Label htmlFor={`${id}-title`}>Nome</Label>
                        <Input id={`${id}-title`} value={title} maxLength={MATERIAL_LIMITS.title} onChange={(event) => setTitle(event.target.value)} />
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor={`${id}-folder`}>Pasta</Label>
                        <Input id={`${id}-folder`} value={folder} maxLength={MATERIAL_LIMITS.folder} placeholder="Livros/Regras" onChange={(event) => setFolder(event.target.value)} />
                    </div>
                    <div className="space-y-1">
                        <Label>Categoria</Label>
                        <CategorySelect value={category} onChange={(next) => next && setCategory(next)} />
                    </div>
                    <div className="space-y-1">
                        <Label id={`${id}-priority`}>Prioridade</Label>
                        <OptionTabs aria-labelledby={`${id}-priority`} options={MATERIAL_PRIORITIES.map((value) => ({ value, label: MATERIAL_PRIORITY_LABELS[value] }))} value={priority} onChange={setPriority} />
                    </div>
                    <div className="flex justify-end gap-2">
                        <Button type="button" variant="ghost" onClick={onClose} disabled={isPending}>
                            Cancelar
                        </Button>
                        <Button type="submit" disabled={isPending || !title.trim()}>
                            {isPending && <Loader2 className="animate-spin" aria-hidden />} Salvar
                        </Button>
                    </div>
                </form>
            </GlassModalContent>
        </GlassModal>
    )
}

export function DeleteMaterialDialog({ material, actions, onDeleted, onClose }: { material: MaterialDto; actions: MaterialActions; onDeleted?: () => void; onClose: () => void }) {
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose()}
            title={`Excluir “${material.title}”?`}
            description={`O arquivo, ${material.versions > 1 ? `as ${material.versions} versões` : "o que foi lido"} e as referências a ele deixam de existir. Não dá para desfazer.`}
            confirmLabel="Excluir"
            variant="destructive"
            pending={actions.remove.isPending}
            onConfirm={() => actions.remove.mutate(material, { onSuccess: () => (onClose(), onDeleted?.()) })}
        />
    )
}

/** Confirma a leitura paga: quantidade e estimativa, e "custo indisponível" quando não há base para calcular. */
export function ReadDialog({ campaignId, versions, actions, onClose }: { campaignId: string; versions: string[]; actions: MaterialActions; onClose: () => void }) {
    const estimate = useMaterialEstimate(campaignId, versions, true)
    const { data } = estimate
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose()}
            title="Ler com IA?"
            description={
                data
                    ? `${pendingText(data) || "O que falta"}: ${data.usd === null ? "não há como estimar o custo deste modelo antes de ler" : `cerca de ${costText(data.usd)}, pelo preço do modelo configurado`}. O que já foi lido não é cobrado de novo.`
                    : estimate.isError
                      ? "Não foi possível calcular a estimativa. Você ainda pode ler; o gasto real aparece no material."
                      : "Calculando a estimativa…"
            }
            confirmLabel="Ler com IA"
            pending={actions.read.isPending || estimate.isLoading}
            onConfirm={() => actions.read.mutate(versions, { onSuccess: onClose })}
        />
    )
}

function Side({ side, chosen, suggested, onOpen }: { side: ConflictSideDto; chosen: boolean; suggested: boolean; onOpen: (ref: MaterialRef, term: string) => void }) {
    return (
        <button
            type="button"
            onClick={() => onOpen(side.ref, side.quote)}
            className={cn("flex min-w-0 flex-col justify-start gap-1.5 rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", chosen ? "border-primary bg-primary/10" : "border-white/10 bg-black/20 hover:border-white/30")}
        >
            <span className="block break-words text-sm text-white">“{side.quote}”</span>
            <span className="block text-xs text-white/60">
                {side.title} · {side.label} · prioridade {MATERIAL_PRIORITY_LABELS[side.priority].toLowerCase()}
                {suggested && <span className="text-primary"> · sugerida pela prioridade</span>}
            </span>
        </button>
    )
}

function Conflict({ conflict, editable, actions, onOpen }: { conflict: ConflictDto; editable: boolean; actions: MaterialActions; onOpen: (ref: MaterialRef, term: string) => void }) {
    const { id, revision, decision, suggestion } = conflict
    const { isPending, mutate } = actions.decide
    const button = (value: ConflictDto["decision"], label: string) => (
        <Button key={value} size="sm" variant={decision === value ? "default" : "outline"} aria-pressed={decision === value} disabled={isPending} onClick={() => mutate({ id, revision, decision: decision === value ? null : value })}>
            {label}
        </Button>
    )
    return (
        <li className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-3" aria-label={conflict.topic}>
            <p className="font-medium text-white">{conflict.topic}</p>
            <div className="grid gap-2 sm:grid-cols-2">
                <Side side={conflict.a} chosen={decision === "a"} suggested={!decision && suggestion === "a"} onOpen={onOpen} />
                <Side side={conflict.b} chosen={decision === "b"} suggested={!decision && suggestion === "b"} onOpen={onOpen} />
            </div>
            {editable && (
                <div role="group" aria-label="Decisão" className="flex flex-wrap gap-2">
                    {button("a", "Vale a primeira")}
                    {button("b", "Vale a segunda")}
                    {button("none", "Não é conflito")}
                </div>
            )}
        </li>
    )
}

export function ConflictsDialog({ campaignId, editable, actions, onOpen, onClose }: { campaignId: string; editable: boolean; actions: MaterialActions; onOpen: (ref: MaterialRef, term: string) => void; onClose: () => void }) {
    const list = useMaterialConflicts(campaignId, true)
    return (
        <GlassModal open onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="full">
                <GlassModalHeader>
                    <GlassModalTitle>Fontes que se contradizem</GlassModalTitle>
                    <GlassModalDescription>Possíveis conflitos entre os seus materiais; pode haver outros. Toque na citação para abrir a fonte e diga qual vale na campanha.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 max-h-[65vh] overflow-y-auto pr-1">
                    {list.isPending ? (
                        <Loader2 className="mx-auto size-5 animate-spin text-white/50" aria-label="Carregando conflitos" />
                    ) : list.isError ? (
                        <ErrorState card size="sm" title="Não foi possível carregar os conflitos." onRetry={() => void list.refetch()} isRetrying={list.isFetching} />
                    ) : !list.data.length ? (
                        <EmptyState card size="sm" icon={Scale} title="Nenhum conflito encontrado." />
                    ) : (
                        <ul className="space-y-3">
                            {list.data.map((conflict) => (
                                <Conflict key={conflict.id} conflict={conflict} editable={editable} actions={actions} onOpen={onOpen} />
                            ))}
                        </ul>
                    )}
                </div>
            </GlassModalContent>
        </GlassModal>
    )
}
