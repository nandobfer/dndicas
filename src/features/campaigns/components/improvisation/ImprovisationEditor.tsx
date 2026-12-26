"use client"

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react"
import { Library, Loader2, Plus, Save, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { Textarea } from "@/components/ui/opex/textarea"
import { apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../journal/constants"
import type { JournalMentionDto } from "../../journal/types"
import { IMPROVISATION_LIMITS as L } from "../../improvisation/constants"
import { TIME_LIMITS as T, totalOf } from "../../improvisation/time"
import { timeText } from "../../session-prep/timing"
import { draftOf, emptyStock, keepDraft, keptDraft, quantityOf, sameShape, subscribeDrafts, type ImprovisationDraft } from "../../improvisation/edit"
import type { ImprovisationEdit, StockRow } from "../../improvisation/schema"
import type { ImprovisationDto } from "../../improvisation/types"
import { useImprovisationAction } from "../../hooks/useImprovisations"
import { PREP_BLOCK_LABELS } from "../../session-prep/constants"
import { CatalogPicker } from "../journal/CatalogPicker"
import { JournalMarkdownEditor } from "../journal/editor/JournalMarkdownEditor"
import { BlockFields } from "../preparation/sessions/BlockFields"
import { ImprovisationView, knownOf } from "./ImprovisationView"

type EditedRecord = ImprovisationEdit["records"][number]
const group = "space-y-3 rounded-xl border border-white/10 p-3"

/** Os textos do improviso, no próprio cartão. Nada é salvo sozinho; um erro ou uma mudança de fora não apaga o que o mestre escreveu. */
export function ImprovisationEditor({ dto, onClose }: { dto: ImprovisationDto; onClose: () => void }) {
    const [start] = useState(() => draftOf(dto))
    const kept = useSyncExternalStore(
        subscribeDrafts,
        () => keptDraft(dto.id),
        () => null,
    )
    const draft = kept ?? start
    const action = useImprovisationAction(dto.campaignId, dto.id)
    const { edit } = draft
    const conflict = dto.revision > draft.revision && !action.isPending
    const settled = dto.status !== "draft"
    const fits = !settled && sameShape(edit, dto.content)

    const saved = knownOf(dto)
    const known = { ...saved, entries: [...saved.entries, ...draft.picked.filter((entry) => !saved.entries.some((row) => row.id === entry.id))], catalog: { ...saved.catalog, ...draft.names }, fresh: edit.records }
    const put = (change: (now: ImprovisationDraft) => ImprovisationDraft) => keepDraft(dto.id, change(keptDraft(dto.id) ?? start))
    const change = (next: Partial<ImprovisationEdit>) => put((now) => ({ ...now, edit: { ...now.edit, ...next } }))
    const record = (id: string, next: Partial<EditedRecord>) => put((now) => ({ ...now, edit: { ...now.edit, records: now.edit.records.map((row) => (row.id === id ? { ...row, ...next } : row)) } }))
    const mention = (entry: JournalMentionDto) => put((now) => ({ ...now, picked: [...now.picked, entry] }))
    const close = () => {
        keepDraft(dto.id, null)
        onClose()
    }
    // A cópia saiu porque foi salva, mesmo por um envio feito antes de este editor abrir: não há mais o que editar.
    const written = useRef(false)
    useEffect(() => {
        if (written.current && !kept) onClose()
        written.current = Boolean(kept)
    })
    const save = () =>
        action.mutate(
            { type: "edit", revision: conflict ? dto.revision : draft.revision, input: edit },
            {
                // O que ele escreveu durante o envio continua aberto.
                onSuccess: () => {
                    if (!keptDraft(dto.id)) onClose()
                },
            },
        )
    const editor = (id: string, label: string, value: string, max: number, set: (text: string) => void) => (
        <JournalMarkdownEditor campaignId={dto.campaignId} id={`improvisation-${id}`} label={label} value={value} maxLength={max} mentions={known.entries} images={known.images} catalogImages={known.catalogImages} compact identify={false} onChange={set} onMention={mention} />
    )

    return (
        <form
            aria-label="Editar o improviso"
            className="space-y-3"
            onSubmit={(event) => {
                event.preventDefault()
                event.stopPropagation()
                if (!conflict) save()
            }}
        >
            {conflict && (
                <div role="alert" className="space-y-2 rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100">
                    <p>{settled ? `Este improviso foi ${dto.status === "discarded" ? "descartado" : "incorporado"} em outra janela. Copie o que quiser do seu texto e cancele para fechar.` : fits ? "O improviso mudou enquanto você escrevia. Seu texto continua aqui: confira o que está salvo antes de escolher qual fica." : "O improviso foi refeito e já não tem as mesmas partes. Copie o que quiser do seu texto e cancele para ver o novo."}</p>
                    <details>
                        <summary className="cursor-pointer">Ver o que está salvo</summary>
                        <div className="pt-2">
                            <ImprovisationView dto={dto} />
                        </div>
                    </details>
                </div>
            )}
            <Field id={`improvisation-title-${dto.id}`} label="Título do improviso">
                <Input id={`improvisation-title-${dto.id}`} autoFocus required maxLength={L.title} value={edit.title} onChange={(event) => change({ title: event.target.value })} />
            </Field>
            {edit.time && <TimeFields time={edit.time} editor={editor} onChange={(time) => change({ time })} />}
            {edit.records.map((row) => {
                const kind = dto.content.records.find((item) => item.id === row.id)?.kind
                return (
                    <fieldset key={row.id} className={group}>
                        <legend className="px-1 text-xs font-semibold text-white/80">{kind ? JOURNAL_ENTRY_KIND_LABELS[kind] : "Registro"}</legend>
                        <Field id={`improvisation-name-${row.id}`} label="Nome">
                            <Input id={`improvisation-name-${row.id}`} required maxLength={L.title} value={row.title} onChange={(event) => record(row.id, { title: event.target.value })} />
                        </Field>
                        {editor(`text-${row.id}`, "Texto", row.text, L.text, (text) => record(row.id, { text }))}
                        {editor(`secret-${row.id}`, "Segredo (os jogadores nunca leem)", row.secret, L.secret, (secret) => record(row.id, { secret }))}
                        {(kind === "location" || row.stock.length > 0) && (
                            <StockFields rows={row.stock} names={known.catalog} onChange={(stock, name) => put((now) => ({ ...now, names: { ...now.names, ...name }, edit: { ...now.edit, records: now.edit.records.map((item) => (item.id === row.id ? { ...item, stock } : item)) } }))} />
                        )}
                    </fieldset>
                )
            })}
            {edit.blocks.map((block) => (
                <fieldset key={block.id} className={group}>
                    <legend className="px-1 text-xs font-semibold text-white/80">{PREP_BLOCK_LABELS[block.content.kind]}</legend>
                    <BlockFields
                        id={block.id}
                        content={block.content}
                        known={known}
                        images={false}
                        onMention={mention}
                        onChange={(content, learned) =>
                            put((now) => ({
                                ...now,
                                edit: { ...now.edit, blocks: now.edit.blocks.map((item) => (item.id === block.id ? { ...item, content } : item)) },
                                picked: learned?.entry ? [...now.picked, learned.entry] : now.picked,
                                names: learned?.name ? { ...now.names, [learned.name.key]: learned.name.name } : now.names,
                            }))
                        }
                    />
                </fieldset>
            ))}
            {dto.content.difficulty && <p className="text-xs text-white/60">Para mudar quem fica fora do encontro, peça outro ajuste ao Agente Opex.</p>}
            {action.isError && !conflict && (
                <p role="alert" className="rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-sm text-amber-100">
                    {apiErrorMessage(action.error, "Não foi possível salvar. Seu texto continua aqui: tente de novo.")}
                </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" size="sm" variant="ghost" className="pointer-coarse:min-h-11" disabled={action.isPending} onClick={close}>
                    Cancelar
                </Button>
                {(!conflict || fits) && (
                    <Button type={conflict ? "button" : "submit"} size="sm" className="pointer-coarse:min-h-11" disabled={action.isPending} onClick={conflict ? save : undefined}>
                        {action.isPending ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Save aria-hidden />} {conflict ? "Salvar por cima" : "Salvar"}
                    </Button>
                )}
            </div>
        </form>
    )
}

type EditedTime = NonNullable<ImprovisationEdit["time"]>
/** O plano de tempo: a soma acompanha o que o mestre muda. */
function TimeFields({ time, editor, onChange }: { time: EditedTime; editor: (id: string, label: string, value: string, max: number, set: (text: string) => void) => ReactNode; onChange: (time: EditedTime) => void }) {
    const { steps } = time
    const put = (id: string, next: Partial<EditedTime["steps"][number]>) => onChange({ ...time, steps: steps.map((step) => (step.id === id ? { ...step, ...next } : step)) })
    return (
        <fieldset className={group}>
            <legend className="px-1 text-xs font-semibold text-white/80">Plano</legend>
            {editor("transition", "Transição", time.transition, T.transition, (transition) => onChange({ ...time, transition }))}
            <ol aria-label="Passos" className="space-y-2">
                {steps.map((step, i) => (
                    <li key={step.id} className="flex items-start gap-1.5 rounded-xl border border-white/10 p-2">
                        <Textarea aria-label={`Passo ${i + 1}`} required rows={2} maxLength={T.stepText} className="min-w-0 flex-1" value={step.text} onChange={(event) => put(step.id, { text: event.target.value })} />
                        <span className="flex shrink-0 items-center gap-1 text-xs text-white/60">
                            <Input aria-label={`Minutos do passo ${i + 1}`} required type="number" inputMode="numeric" min={T.step.min} max={T.step.max} className="w-20 tabular-nums" value={step.minutes || ""} onChange={(event) => put(step.id, { minutes: Math.trunc(Number(event.target.value)) || 0 })} />
                            min
                        </span>
                        {steps.length > 1 && (
                            <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0 pointer-coarse:size-11" aria-label={`Tirar o passo ${i + 1}`} onClick={() => onChange({ ...time, steps: steps.filter((other) => other.id !== step.id) })}>
                                <X aria-hidden />
                            </Button>
                        )}
                    </li>
                ))}
            </ol>
            <p role="status" className="text-xs tabular-nums text-white/70">
                Total: {timeText(totalOf(steps))}
            </p>
            {editor("consequences", "Consequências", time.consequences, T.consequences, (consequences) => onChange({ ...time, consequences }))}
        </fieldset>
    )
}

/** O que a loja tem. Um item do catálogo mantém a ligação mesmo que o mestre troque o nome. */
function StockFields({ rows, names, onChange }: { rows: readonly StockRow[]; names: Record<string, string>; onChange: (rows: StockRow[], name?: Record<string, string>) => void }) {
    const [picking, setPicking] = useState(false)
    const full = rows.length >= L.stock
    const put = (id: string, change: Partial<StockRow>) => onChange(rows.map((row) => (row.id === id ? { ...row, ...change } : row)))
    return (
        <fieldset className="space-y-2">
            <legend className="text-xs font-semibold text-white/80">Estoque</legend>
            <ul className="space-y-2">
                {rows.map((row, i) => (
                    <li key={row.id} role="group" aria-label={row.name || `Item ${i + 1}`} className="space-y-1.5 rounded-xl border border-white/10 p-2">
                        <div className="flex items-center gap-1">
                            <Input aria-label={`Nome do item ${i + 1}`} placeholder="Item" required maxLength={L.itemName} value={row.name} onChange={(event) => put(row.id, { name: event.target.value })} />
                            <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0 pointer-coarse:size-11" aria-label={`Tirar ${row.name || `o item ${i + 1}`}`} onClick={() => onChange(rows.filter((other) => other.id !== row.id))}>
                                <X aria-hidden />
                            </Button>
                        </div>
                        <div className="flex gap-1.5">
                            <Input aria-label={`Preço de ${row.name || `item ${i + 1}`}`} placeholder="Preço" maxLength={L.price} value={row.price} onChange={(event) => put(row.id, { price: event.target.value })} />
                            <Input aria-label={`Quantidade de ${row.name || `item ${i + 1}`}`} placeholder="À vontade" type="number" inputMode="numeric" min={0} max={L.quantity} className="w-28 shrink-0" value={row.quantity ?? ""} onChange={(event) => put(row.id, { quantity: quantityOf(event.target.value) })} />
                        </div>
                        {row.itemId && <p className="break-words text-[11px] text-white/60">Catálogo: {names[`item:${row.itemId}`] ?? "item removido"}</p>}
                    </li>
                ))}
            </ul>
            {picking && (
                <CatalogPicker
                    kind="item"
                    value={null}
                    onChange={(row) => {
                        setPicking(false)
                        if (row) onChange([...rows, { ...emptyStock(randomId()), name: (row.name ?? "").slice(0, L.itemName), itemId: row.id }], { [`item:${row.id}`]: row.name ?? "" })
                    }}
                />
            )}
            {!full && (
                <div className="flex flex-wrap gap-1.5">
                    <Button type="button" size="sm" variant="outline" onClick={() => onChange([...rows, emptyStock(randomId())])}>
                        <Plus aria-hidden /> Item
                    </Button>
                    <Button type="button" size="sm" variant="ghost" aria-expanded={picking} onClick={() => setPicking(!picking)}>
                        <Library aria-hidden /> {picking ? "Fechar a busca" : "Do catálogo"}
                    </Button>
                </div>
            )}
        </fieldset>
    )
}
