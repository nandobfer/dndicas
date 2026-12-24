"use client"

import { Plus, Trash2 } from "lucide-react"
import { useQueryClient } from "@tanstack/react-query"
import { GlassColorPicker } from "@/components/ui/glass-color-picker"
import { Button } from "@/components/ui/opex/button"
import { useAuth } from "@/core/hooks/useAuth"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { rarityColors } from "@/lib/config/colors"
import { randomId } from "@/lib/random-id"
import { ARC_KIND_LABELS, ARC_KINDS, type ArcKind } from "../../../arcs/constants"
import type { ArcDto } from "../../../arcs/dto"
import { campaignArcsKey } from "../../../hooks/useCampaignArcs"
import type { JournalEntryKind } from "../../../journal/constants"
import { PLAN_LIMITS as L } from "../../../plan/constants"
import type { PlanArc, PlanCommand } from "../../../plan/schema"
import type { PlanNode } from "../../../plan/types"
import { FormDialog, useForm } from "./arc-dialog"
import { EntriesField, Field, OptionalSelect, TextField } from "./arcs-fields"
import { useArcs } from "./arcs-context"

const COLORS = Object.values(rarityColors)
const OWNERS: Partial<Record<ArcKind, { label: string; kinds: readonly JournalEntryKind[] }>> = {
    character: { label: "De qual personagem", kinds: ["character"] },
    npc: { label: "De qual NPC", kinds: ["npc"] },
    faction: { label: "De qual facção", kinds: ["faction"] },
}

/** Grava no plano e refaz a área, mesmo com o tempo real fora do ar. */
export function useSaveArc() {
    const { plan, campaign } = useArcs()
    const { userId } = useAuth()
    const client = useQueryClient()
    return async (commands: PlanCommand[]) => {
        if (!plan || (await plan(commands)) !== "saved") return false
        await client.invalidateQueries({ queryKey: campaignArcsKey(userId, campaign.id) })
        return true
    }
}

export function ArcEditor({ arc, nodes, onSaved, onClose }: { arc?: ArcDto; /** Itens do plano, para ligar aos marcos. */ nodes: readonly PlanNode[]; onSaved?: (id: string) => void; onClose: () => void }) {
    const { data, plan } = useArcs()
    const save = useSaveArc()
    const { form, set, dirty } = useForm(() => ({
        id: arc?.id ?? randomId(),
        title: arc?.title ?? "",
        color: arc?.color ?? COLORS[data.arcs.length % COLORS.length]!,
        kind: arc?.kind ?? ("npc" as ArcKind),
        owner: arc?.ownerEntryId ? [arc.ownerEntryId] : ([] as string[]),
        summary: arc?.summary ?? "",
        motivation: arc?.motivation ?? "",
        stakes: arc?.stakes ?? "",
        background: arc?.background ?? "",
        involved: arc?.involved ?? [],
        opportunities: arc?.opportunities ?? [],
        steps: (arc?.steps ?? []).map(({ id, title, conditions, nodeId, entryId }) => ({ id, title, conditions, nodeId, entryId })),
    }))
    const owner = OWNERS[form.kind]
    const step = (id: string, patch: Partial<(typeof form.steps)[number]>) => set({ steps: form.steps.map((row) => (row.id === id ? { ...row, ...patch } : row)) })
    const problem = !form.title.trim() ? "Dê um nome ao arco." : form.steps.some((row) => !row.title.trim()) ? "Dê um nome a cada marco." : !plan ? "Carregando o plano…" : null
    const submit = async () => {
        const { owner: chosen, ...rest } = form
        const next: PlanArc = {
            ...rest,
            title: form.title.trim(),
            ownerEntryId: owner ? (chosen[0] ?? null) : null,
            steps: form.steps.map((row) => ({ ...row, title: row.title.trim() })),
            opportunities: form.opportunities.filter((row) => row.text.trim()).map((row) => ({ ...row, text: row.text.trim() })),
        }
        const saved = await save([{ type: arc ? "arc-update" : "arc-add", arc: next }])
        if (saved) onSaved?.(form.id)
        return saved
    }
    return (
        <FormDialog title={arc ? "Editar arco" : "Novo arco"} description="É a sua intenção, não um fato: só você vê, e nada vai para o diário." dirty={dirty} pending={false} problem={problem} submit={arc ? "Salvar arco" : "Criar arco"} onSubmit={submit} onClose={onClose}>
            <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                    <TextField label="Nome" value={form.title} max={L.title} placeholder="Ex.: A vingança do barão" onChange={(title) => set({ title })} />
                </div>
                <GlassColorPicker value={form.color} onChange={(color) => set({ color })} />
            </div>
            <Field label="Tipo">
                <Select value={form.kind} onValueChange={(kind) => set({ kind: kind as ArcKind, owner: [] })}>
                    <SelectTrigger aria-label="Tipo">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {ARC_KINDS.map((kind) => (
                            <SelectItem key={kind} value={kind}>
                                {ARC_KIND_LABELS[kind]}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </Field>
            {owner && <EntriesField key={form.kind} label={owner.label} kinds={owner.kinds} value={form.owner} onChange={(next) => set({ owner: next })} />}
            <TextField label="Resumo" value={form.summary} max={L.text} rows={2} onChange={(summary) => set({ summary })} />
            <TextField label="O que quer e por quê" value={form.motivation} max={L.text} rows={2} onChange={(motivation) => set({ motivation })} />
            <TextField label="Se ninguém intervier" value={form.stakes} max={L.text} rows={2} placeholder="Ex.: O barão toma o trono antes do inverno." onChange={(stakes) => set({ stakes })} />
            <TextField label="Passado" value={form.background} max={L.text} rows={2} onChange={(background) => set({ background })} />
            <EntriesField label="Envolvidos" max={L.involved} value={form.involved} onChange={(involved) => set({ involved })} />
            <Field label="Como o grupo pode participar">
                <ul className="space-y-2">
                    {form.opportunities.map((row, i) => (
                        <li key={row.id} className="flex items-end gap-2">
                            <div className="min-w-0 flex-1">
                                <TextField label={`Oportunidade ${i + 1}`} value={row.text} max={L.text} rows={2} onChange={(text) => set({ opportunities: form.opportunities.map((item) => (item.id === row.id ? { ...item, text } : item)) })} />
                            </div>
                            <Button type="button" size="icon" variant="ghost" aria-label={`Tirar a oportunidade ${i + 1}`} onClick={() => set({ opportunities: form.opportunities.filter((item) => item.id !== row.id) })}>
                                <Trash2 aria-hidden />
                            </Button>
                        </li>
                    ))}
                </ul>
                {form.opportunities.length < L.opportunities && (
                    <Button type="button" size="sm" variant="outline" onClick={() => set({ opportunities: [...form.opportunities, { id: randomId(), text: "" }] })}>
                        <Plus aria-hidden /> Oportunidade
                    </Button>
                )}
            </Field>
            <Field label="Marcos" hint="Um marco é alcançado quando o item do plano ou a entrada do diário ligada a ele acontece.">
                <ul className="space-y-3">
                    {form.steps.map((row, i) => (
                        <li key={row.id} aria-label={`Marco ${i + 1}`} className="space-y-3 rounded-lg border border-white/10 bg-white/[0.02] p-3">
                            <div className="flex items-end gap-2">
                                <div className="min-w-0 flex-1">
                                    <TextField label={`Marco ${i + 1}`} value={row.title} max={L.title} onChange={(title) => step(row.id, { title })} />
                                </div>
                                <Button type="button" size="icon" variant="ghost" aria-label={`Tirar o marco ${i + 1}`} onClick={() => set({ steps: form.steps.filter((item) => item.id !== row.id) })}>
                                    <Trash2 aria-hidden />
                                </Button>
                            </div>
                            <TextField label="Condições" value={row.conditions} max={L.text} rows={2} onChange={(conditions) => step(row.id, { conditions })} />
                            {nodes.length > 0 && <OptionalSelect label="Item do plano" value={row.nodeId} none="Nenhum" options={nodes} onChange={(nodeId) => step(row.id, { nodeId })} />}
                            <EntriesField label="Entrada do diário" value={row.entryId ? [row.entryId] : []} onChange={([entryId]) => step(row.id, { entryId: entryId ?? null })} />
                        </li>
                    ))}
                </ul>
                {form.steps.length < L.steps && (
                    <Button type="button" size="sm" variant="outline" onClick={() => set({ steps: [...form.steps, { id: randomId(), title: "", conditions: "", nodeId: null, entryId: null }] })}>
                        <Plus aria-hidden /> Marco
                    </Button>
                )}
            </Field>
        </FormDialog>
    )
}
