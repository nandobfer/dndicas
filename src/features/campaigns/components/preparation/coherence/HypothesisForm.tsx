"use client"

import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { COHERENCE_LIMITS as L, HYPOTHESIS_KINDS, HYPOTHESIS_LABELS, type HypothesisKind } from "../../../coherence/constants"
import type { SimulationOptions } from "../../../coherence/dto"
import type { Hypothesis } from "../../../coherence/types"
import { DialogActions } from "../../closing/ClosingDialog"
import { DurationField, Field, OptionalSelect, TextField } from "../arcs/arcs-fields"

type Status = "alive" | "dead" | "missing"
/** Tudo o que já foi preenchido, mesmo do que não está à vista: trocar o tipo não perde o que estava escrito. */
export interface HypothesisDraft {
    type: HypothesisKind
    being: string | null
    status: Status
    item: string | null
    holder: string | null
    scene: string | null
    outcome: "happened" | "skipped"
    from: string | null
    to: string | null
    bond: string | null
    hours: number | null
    context: string
}
const START: HypothesisDraft = { type: "being", being: null, status: "dead", item: null, holder: null, scene: null, outcome: "skipped", from: null, to: null, bond: null, hours: null, context: "" }
const bondId = ({ entryId, relation }: { entryId: string; relation: string }) => `${entryId}:${relation}`

/** De onde a simulação foi aberta: um registro do diário, uma cena ou uma sessão. */
export function draftFor(subject: string, { beings, items, scenes }: SimulationOptions): HypothesisDraft {
    const being = beings.find((row) => row.id === subject)
    if (being) return { ...START, being: being.id, status: being.status === "alive" ? "dead" : "alive" }
    const item = items.find((row) => row.id === subject)
    if (item) return { ...START, type: "item", item: item.id }
    return scenes.some((row) => row.id === subject) ? { ...START, type: "scene", scene: subject } : START
}
export function draftOf(row: Hypothesis, context: string): HypothesisDraft {
    const base = { ...START, type: row.type, context }
    if (row.type === "being") return { ...base, being: row.entryId, status: row.status }
    if (row.type === "item") return { ...base, item: row.entryId, holder: row.holderId }
    if (row.type === "scene") return { ...base, scene: row.nodeId, outcome: row.outcome }
    if (row.type === "path") return { ...base, from: row.from, to: row.to }
    if (row.type === "bond") return { ...base, bond: bondId(row) }
    return { ...base, hours: row.hours }
}
/** Nulo: ainda falta escolher. */
export function hypothesisOf(draft: HypothesisDraft, { items, bonds }: SimulationOptions): Hypothesis | null {
    if (draft.type === "being") return draft.being ? { type: "being", entryId: draft.being, status: draft.status } : null
    if (draft.type === "item") return draft.item && items.find((row) => row.id === draft.item)?.holderId !== draft.holder ? { type: "item", entryId: draft.item, holderId: draft.holder } : null
    if (draft.type === "scene") return draft.scene ? { type: "scene", nodeId: draft.scene, outcome: draft.outcome } : null
    if (draft.type === "path") return draft.from && draft.to ? { type: "path", from: draft.from, to: draft.to } : null
    if (draft.type === "time") return draft.hours ? { type: "time", hours: draft.hours } : null
    const bond = bonds.find((row) => bondId(row) === draft.bond)
    return bond ? { type: "bond", entryId: bond.entryId, relation: bond.relation } : null
}

const STATUS_LABELS: Record<Status, string> = { dead: "Morre", missing: "Desaparece", alive: "Volta" }
const EMPTY: Partial<Record<HypothesisKind, string>> = {
    being: "Não há personagens nem NPCs no diário.",
    item: "Não há itens no diário.",
    scene: "Não há cenas nem sessões por jogar no plano.",
    path: "Não há caminhos alternativos por jogar no plano.",
    bond: "Não há vínculos em vigor no diário.",
}

export function HypothesisForm({ draft, options, pending, onChange, onSubmit, onCancel }: { draft: HypothesisDraft; options: SimulationOptions; pending: boolean; onChange: (draft: HypothesisDraft) => void; onSubmit: (hypothesis: Hypothesis) => void; onCancel: () => void }) {
    const set = (change: Partial<HypothesisDraft>) => onChange({ ...draft, ...change })
    const hypothesis = hypothesisOf(draft, options)
    const being = options.beings.find((row) => row.id === draft.being)
    const statuses = (["dead", "missing", "alive"] as const).filter((status) => status !== (being?.status ?? "alive"))
    const fork = options.forks.find((row) => row.id === draft.from)
    const count: Record<HypothesisKind, number> = { being: options.beings.length, item: options.items.length, scene: options.scenes.length, path: options.forks.length, bond: options.bonds.length, time: 1 }
    const named = (rows: readonly { id: string; name: string }[]) => rows.map(({ id, name }) => ({ id, title: name }))
    return (
        <form
            className="space-y-4 text-sm"
            onSubmit={(event) => {
                event.preventDefault()
                event.stopPropagation()
                if (hypothesis && !pending) onSubmit(hypothesis)
            }}
        >
            <OptionalSelect label="E se…" value={draft.type} none="Escolha" options={HYPOTHESIS_KINDS.map((id) => ({ id, title: HYPOTHESIS_LABELS[id] }))} onChange={(id) => set({ type: HYPOTHESIS_KINDS.find((kind) => kind === id) ?? draft.type })} />
            {!count[draft.type] ? (
                <p className="text-white/60">{EMPTY[draft.type]}</p>
            ) : draft.type === "being" ? (
                <>
                    <OptionalSelect
                        label="Quem"
                        value={draft.being}
                        none="Escolha"
                        options={named(options.beings)}
                        onChange={(id) => {
                            const status = options.beings.find((row) => row.id === id)?.status ?? "alive"
                            set({ being: id, status: draft.status === status ? (status === "alive" ? "dead" : "alive") : draft.status })
                        }}
                    />
                    <Field label="O que acontece">
                        <OptionTabs aria-label="O que acontece" options={statuses.map((value) => ({ value, label: STATUS_LABELS[value] }))} value={draft.status} onChange={(status) => set({ status })} />
                    </Field>
                </>
            ) : draft.type === "item" ? (
                <>
                    <OptionalSelect label="Item" value={draft.item} none="Escolha" options={named(options.items)} onChange={(item) => set({ item })} />
                    <OptionalSelect label="Fica com" value={draft.holder} none="Ninguém" options={named(options.holders)} onChange={(holder) => set({ holder })} />
                </>
            ) : draft.type === "scene" ? (
                <>
                    <OptionalSelect label="Cena ou sessão" value={draft.scene} none="Escolha" options={options.scenes.map(({ id, title, place }) => ({ id, title: [title, place].filter(Boolean).join(" · ") }))} onChange={(scene) => set({ scene })} />
                    <Field label="O que acontece">
                        <OptionTabs
                            aria-label="O que acontece"
                            options={[
                                { value: "skipped", label: "É pulada" },
                                { value: "happened", label: "Acontece" },
                            ]}
                            value={draft.outcome}
                            onChange={(outcome) => set({ outcome })}
                        />
                    </Field>
                </>
            ) : draft.type === "path" ? (
                <>
                    <OptionalSelect label="Onde a história se divide" value={draft.from} none="Escolha" options={options.forks} onChange={(from) => set({ from, to: null })} />
                    {fork && <OptionalSelect label="O grupo segue por" value={draft.to} none="Escolha" options={fork.to} onChange={(to) => set({ to })} />}
                </>
            ) : draft.type === "bond" ? (
                <OptionalSelect label="Vínculo que termina" value={draft.bond} none="Escolha" options={options.bonds.map((row) => ({ id: bondId(row), title: row.text }))} onChange={(bond) => set({ bond })} />
            ) : (
                <DurationField label="Quanto tempo passa" value={draft.hours} onChange={(hours) => set({ hours })} />
            )}
            <TextField label="Contexto (opcional)" value={draft.context} rows={2} max={L.context} placeholder="Ex.: o culto descobre quem a matou." hint="Só a análise por IA lê este texto." onChange={(context) => set({ context })} />
            <DialogActions>
                {!hypothesis && <p className="mr-auto self-center text-xs text-white/60">Escolha o que mudaria.</p>}
                <Button type="button" variant="ghost" disabled={pending} onClick={onCancel}>
                    Cancelar
                </Button>
                <Button type="submit" disabled={pending || !hypothesis}>
                    {pending && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} Ver consequências
                </Button>
            </DialogActions>
        </form>
    )
}
