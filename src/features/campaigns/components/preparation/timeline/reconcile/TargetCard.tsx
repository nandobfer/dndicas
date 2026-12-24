"use client"

import { useEffect, useId, useRef, useState } from "react"
import { Archive, Check, Eye, Lock, PencilLine, RotateCcw, Save, Shield, ShieldOff, Sparkles, TriangleAlert, Undo2, X, type LucideIcon } from "lucide-react"
import { motion } from "framer-motion"
import { fadeUp } from "@/components/motion/presets"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { Textarea } from "@/components/ui/opex/textarea"
import { Checkbox } from "@/core/ui/checkbox"
import { cn } from "@/lib/utils"
import { HOLD_LABELS, RECONCILE_LIMITS as L } from "../../../../reconcile/constants"
import type { ReconcileTargetDto } from "../../../../reconcile/dto"
import { changed, isLink, sameFields, untouched } from "../../../../reconcile/patch"
import { CARD_STATE_LABELS, canSelect, cardState, fieldLimit, isShort, RESOURCE_LABELS, type CardState } from "../../../../reconcile/view"
import type { PickedEntry } from "../../../journal/EntryPicker"
import { JournalMarkdownEditor } from "../../../journal/editor/JournalMarkdownEditor"
import { Sources } from "../compare/DivergencePanel"
import { Section } from "../timeline-ui"
import { FieldsDiff } from "./FieldText"
import { LinkField } from "./LinkField"
import { useReconcile } from "./reconcile-context"

const notice = "flex items-start gap-1.5 rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100"
const chip = "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium"
const TONES: Record<CardState, string> = {
    held: "border-white/20 text-white/70",
    missing: "border-dashed border-white/25 text-white/60",
    outdated: "border-amber-400/40 bg-amber-500/10 text-amber-100",
    conflict: "border-amber-400/40 bg-amber-500/10 text-amber-100",
    accepted: "border-emerald-400/35 bg-emerald-500/10 text-emerald-100",
    rejected: "border-white/15 text-white/50",
    none: "border-white/20 text-white/60",
    keep: "border-sky-300/40 bg-sky-500/10 text-sky-100",
    ready: "border-primary/50 bg-primary/15 text-white",
}
const CHANGED = "Isto mudou enquanto você escrevia. O que você digitou continua aqui, e o resto ficou como está agora: confira e salve de novo."

/** Um item afetado: por que pede revisão, o que se propõe e o que o mestre decide. Nada entra na preparação daqui; só ao aplicar. */
export function TargetCard({ row, selected, onSelect, focus }: { row: ReconcileTargetDto; selected: boolean; onSelect: (on: boolean) => void; /** O mestre veio direto a este item. */ focus: boolean }) {
    const { dto, actions, editable, running, causes, targets, drafts, setDraft } = useReconcile()
    const [redoing, setRedoing] = useState(false)
    const heading = useRef<HTMLHeadingElement>(null)
    const id = `ajuste-${row.id}`
    useEffect(() => {
        if (!focus) return
        heading.current?.focus({ preventScroll: true })
        heading.current?.scrollIntoView({ block: "center" })
    }, [focus])
    const { item } = row
    const state = cardState(row)
    const draft = editable ? drafts.get(row.id) : undefined
    const seen = { id: row.id, stamp: row.stamp }
    const decide = (action: "accept" | "reject" | "reopen" | "keep" | "protect" | "unprotect") => void actions.run({ path: "decide", body: { action, items: [seen] } })
    const edit = () => setDraft(row.id, { base: row.now, fields: {}, proposed: Object.fromEntries(Object.entries(item?.fields ?? {}).filter(([key]) => !item!.clashes.includes(key))) })
    const why = row.causes.flatMap((cause) => ({ ...cause, info: causes.get(cause.mark), cited: Boolean(item?.evidence.includes(cause.mark)) }))
    const linked = row.links.flatMap((other) => targets.get(other)?.title || [])
    const proposed = item && !["missing", "none", "keep"].includes(state)
    const act = (Icon: LucideIcon, text: string, run: () => void, variant: "default" | "outline" | "ghost" = "ghost") => (
        <Button key={text} size="sm" variant={variant} disabled={actions.pending} onClick={run}>
            <Icon aria-hidden /> {text}
        </Button>
    )
    const another = !running && dto.run.available && act(Sparkles, item ? "Pedir outra" : "Propor", () => setRedoing(true))
    return (
        <motion.li variants={fadeUp} initial="hidden" animate="visible" exit="exit" id={id} data-testid="adjust-card" data-state={state} aria-labelledby={`${id}-nome`} className={cn("min-w-0 space-y-3 rounded-2xl border bg-white/[0.03] p-3 text-sm text-white", state === "accepted" ? "border-emerald-400/35" : selected ? "border-primary/60" : "border-white/10")}>
            <header className="flex items-start gap-2">
                {editable && canSelect(row) && <Checkbox className="mt-1" checked={selected} onCheckedChange={onSelect} aria-label={`Selecionar ${row.title}`} />}
                <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-xs text-white/50">{[row.label, row.scene && row.scene !== row.title && `em “${row.scene}”`].filter(Boolean).join(" ")}</p>
                    <h5 ref={heading} id={`${id}-nome`} tabIndex={-1} className="scroll-mt-28 break-words font-semibold outline-none">
                        {row.title || row.label}
                    </h5>
                    <p className="flex flex-wrap gap-1">
                        <span className={cn(chip, TONES[state])}>
                            {row.hold && <Lock className="size-3" aria-hidden />} {row.hold ? HOLD_LABELS[row.hold] : CARD_STATE_LABELS[state]}
                        </span>
                        {row.mine && !row.hold && <span className={cn(chip, "border-violet-300/40 bg-violet-500/10 text-violet-100")}>Escrito por você</span>}
                        {proposed && item.action === "archive" && (
                            <span className={cn(chip, "border-white/25 text-white/80")}>
                                <Archive className="size-3" aria-hidden /> Arquivar
                            </span>
                        )}
                        {item?.edited && <span className={cn(chip, "border-white/25 text-white/80")}>Com o seu texto</span>}
                    </p>
                </div>
            </header>
            <Section title="Por que revisar">
                <ul className="space-y-2">
                    {why.map(({ key, how, info, cited }) => (
                        <li key={key} className={cn("space-y-1 border-l-2 pl-3", cited ? "border-primary/70" : "border-white/15")}>
                            <p className="break-words font-medium">{info?.title ?? "Algo mudou na história"}</p>
                            {how && <p className="break-words text-xs text-white/70">{how}</p>}
                            {info?.request && (
                                <>
                                    <p className="whitespace-pre-line break-words text-white/80">{info.request.text}</p>
                                    <p className="text-xs text-white/60">{info.request.from === "check" ? "Você pediu na verificação de coerência." : "Você pediu a partir de uma simulação. A hipótese não aconteceu e não faz parte do pedido."}</p>
                                    {info.request.aged && <p className="text-xs text-amber-100">O que justificava este pedido mudou depois. Confira se ele ainda faz sentido.</p>}
                                </>
                            )}
                            {info?.facts.map((fact) => (
                                <p key={`${fact.night}:${fact.title}`} className="break-words text-xs text-white/60">
                                    {fact.night}: {fact.title}
                                    {fact.text && `. ${fact.text}`}
                                </p>
                            ))}
                            {info && <Sources sources={info.sources} />}
                        </li>
                    ))}
                </ul>
            </Section>
            {row.hold && <p className={notice}>{row.hold === "protected" ? "Nenhuma proposta é feita para este item. A IA adapta o resto em volta dele, sem contar que o grupo chegue até aqui." : row.hold === "locked" ? "Este trecho continua como está. Para receber uma proposta, destrave-o na preparação." : "O que já está em jogo não muda por aqui."}</p>}
            {state === "outdated" && (
                <p role="status" className={notice}>
                    <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> O motivo da revisão mudou depois desta proposta. Peça outra, ou edite o texto você mesmo.
                </p>
            )}
            {state === "conflict" && (
                <p role="status" className={notice}>
                    <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> O texto mudou depois desta proposta. Escolha qual fica.
                </p>
            )}
            {item?.reopened && (
                <p role="status" className={notice}>
                    <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> O que sai junto mudou depois de você aceitar. Confira o que acontece e aceite de novo.
                </p>
            )}
            {item?.reason && (
                <Section title={state === "keep" ? "Por que manter" : "Por que mudar assim"}>
                    <p className="break-words text-white/80">{item.reason}</p>
                </Section>
            )}
            {draft ? (
                <Editor row={row} />
            ) : (
                proposed && (
                    <Section title={item.action === "archive" ? "O que acontece" : "Proposta"}>
                        {item.action === "archive" ? (
                            <Archiving row={row} />
                        ) : (
                            <FieldsDiff keys={Object.keys(item.fields)} labels={row.labels} {...(item.clashes.length ? { sides: [item.base, item.fields, row.now], names: ["Antes", "Proposta", "Agora"] } : { sides: [row.now, item.fields], names: ["Antes", "Proposta"] })} />
                        )}
                    </Section>
                )
            )}
            {row.resources.length > 0 && !row.hold && item?.action !== "archive" && <p className="text-xs text-white/60">Continuam ligados, sem mudar: {row.resources.map((kind) => RESOURCE_LABELS[kind].toLowerCase()).join(", ")}.</p>}
            {linked.length > 0 && <p className="break-words text-xs text-white/60">Ligado a: {linked.slice(0, 6).join(", ")}{linked.length > 6 && ` e mais ${linked.length - 6}`}.</p>}
            {editable && !draft && (
                <footer className="flex flex-wrap items-center gap-1.5 border-t border-white/10 pt-3 empty:hidden">
                    {row.hold === "protected" && act(ShieldOff, "Tirar a proteção", () => decide("unprotect"), "outline")}
                    {!row.hold && (
                        <>
                            {state === "ready" && act(Check, "Aceitar", () => decide("accept"), "default")}
                            {state === "conflict" && item?.action === "adapt" && act(Check, "Usar a proposta", () => void actions.run({ path: "decide", body: { action: "accept", items: [seen], fields: changed(row.now, item.fields) } }), "default")}
                            {(state === "accepted" || state === "rejected") && act(RotateCcw, state === "accepted" ? "Voltar atrás" : "Reconsiderar", () => decide("reopen"), "outline")}
                            {act(PencilLine, item?.action === "adapt" ? "Editar" : "Escrever o meu", edit, "outline")}
                            {another}
                            {state !== "accepted" && act(Eye, state === "conflict" ? "Ficar com o de agora" : "Manter original", () => decide("keep"), state === "keep" ? "default" : "ghost")}
                            {(state === "ready" || state === "conflict" || state === "outdated") && act(X, "Rejeitar", () => decide("reject"))}
                            {act(Shield, "Proteger", () => decide("protect"))}
                        </>
                    )}
                </footer>
            )}
            {redoing && <AnotherDialog row={row} onClose={() => setRedoing(false)} />}
        </motion.li>
    )
}

function Archiving({ row }: { row: ReconcileTargetDto }) {
    const kept = row.resources.map((kind) => RESOURCE_LABELS[kind].toLowerCase())
    return (
        <div className="space-y-2 text-white/80">
            <p>{row.kind === "node" ? "Sai do plano e vai inteira para Guardados, com os trechos dela. Você pode reaproveitá-la depois." : "Sai do roteiro. Desfazer a aplicação traz de volta."}</p>
            {kept.length > 0 && <p className="text-xs text-white/60">Vão junto, sem ser apagados: {kept.join(", ")}.</p>}
            {row.item!.effects.length > 0 && (
                <ul className="list-disc space-y-1 pl-4 text-xs text-amber-100">
                    {row.item!.effects.map((effect) => (
                        <li key={effect}>{effect}</li>
                    ))}
                </ul>
            )}
        </div>
    )
}

function Editor({ row }: { row: ReconcileTargetDto }) {
    const { dto, actions, causes, drafts, setDraft } = useReconcile()
    const [error, setError] = useState<string | null>(null)
    const id = useId()
    const draft = drafts.get(row.id)!
    const proposed = untouched(draft.proposed, draft.base, row.now)
    const without = (key: string) => proposed[key] ?? row.now[key] ?? ""
    const shown = (key: string) => draft.fields[key] ?? without(key)
    const moved = !sameFields(draft.base, row.now)
    // O que a proposta trazia para um campo que mudou depois: só entra se ele escrever.
    const aside = row.item ? Object.fromEntries(Object.entries(row.item.fields).filter(([key]) => row.item!.clashes.includes(key) && !(key in draft.fields))) : {}
    const save = async () => {
        // A primeira vez só avisa; salvar de novo é escolha dele, já com o texto de agora à vista.
        if (moved) {
            setDraft(row.id, { ...draft, base: row.now, proposed })
            return setError(CHANGED)
        }
        const fields = changed(row.now, { ...proposed, ...draft.fields })
        if (!Object.keys(fields).length) return setError("O texto está igual ao de agora. Para isso, use Manter original.")
        if ("title" in fields && !fields.title!.trim()) return setError("Dê um nome a isto.")
        setError(null)
        if (await actions.run({ path: "decide", body: { action: "accept", items: [{ id: row.id, stamp: row.stamp }], fields } })) setDraft(row.id, null)
    }
    const put = (key: string, value: string, picked?: PickedEntry) => {
        const rest = { ...draft.fields }
        delete rest[key]
        // Voltar ao que o campo já teria sem ele é o mesmo que não ter editado.
        setDraft(row.id, { ...draft, ...(picked ? { names: { ...draft.names, [picked.id]: picked } } : {}), fields: value === without(key) ? rest : { ...rest, [key]: value } })
    }
    // Os campos vazios que a proposta não preenche só ocupariam a tela.
    // As ligações só mudam por um pedido do mestre, ou quando a proposta já as muda.
    const asked = row.causes.some((cause) => causes.get(cause.mark)?.request)
    const keys = Object.keys(row.now).filter((key) => isLink(key) ? asked || row.item?.fields[key] !== undefined : row.now[key] || shown(key) || row.item?.fields[key] || key === "title" || key === "summary" || key === "text")
    return (
        <Section title="Seu texto" hint="Vale o que você escrever aqui. Entra na preparação quando você aplicar.">
            <div className="space-y-3" inert={actions.pending}>
                {keys.map((key) => {
                    const label = row.labels[key] ?? "Texto"
                    if (isLink(key)) return <LinkField key={key} id={`${id}-${key}`} field={key} label={label} value={shown(key)} placeId={row.placeId} names={draft.names ?? {}} onChange={(value, picked) => put(key, value, picked)} />
                    const max = fieldLimit(row.kind, key)
                    return isShort(key) ? (
                        <div key={key} className="space-y-1.5">
                            <Label htmlFor={`${id}-${key}`}>{label}</Label>
                            <Input id={`${id}-${key}`} value={shown(key)} maxLength={max} onChange={(event) => put(key, event.target.value)} />
                        </div>
                    ) : (
                        <JournalMarkdownEditor key={key} campaignId={dto.campaignId} id={`${id}-${key}`} label={label} value={shown(key)} maxLength={max} mentions={dto.cited.entries} images={dto.cited.images} catalogImages={dto.cited.catalogImages} compact identify={false} onChange={(value) => put(key, value)} />
                    )
                })}
                {moved && <FieldsDiff keys={Object.keys(changed(draft.base, row.now))} labels={row.labels} sides={[draft.base, row.now]} names={["Quando você começou", "Agora"]} />}
                {!moved && Object.keys(aside).length > 0 && <FieldsDiff keys={Object.keys(aside)} labels={row.labels} sides={[aside, row.now]} names={["Proposta, fora do seu texto", "Agora"]} />}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
                <p role={error ? "alert" : "status"} className={cn("mr-auto text-xs", error ? "text-red-300" : "text-amber-200")}>
                    {error ?? "Alterações não salvas"}
                </p>
                <Button size="sm" variant="ghost" disabled={actions.pending} onClick={() => setDraft(row.id, null)}>
                    <Undo2 aria-hidden /> Descartar
                </Button>
                <Button size="sm" disabled={actions.pending} onClick={() => void save()}>
                    <Save aria-hidden /> Aceitar com o meu texto
                </Button>
            </div>
        </Section>
    )
}

function AnotherDialog({ row, onClose }: { row: ReconcileTargetDto; onClose: () => void }) {
    const { actions } = useReconcile()
    const [guidance, setGuidance] = useState("")
    const [seen] = useState({ id: row.id, stamp: row.stamp })
    const id = useId()
    const confirm = async () => {
        if (await actions.run({ path: "another", body: { item: seen, guidance: guidance.trim() } })) onClose()
    }
    return (
        <ConfirmDialog open onOpenChange={(open) => !open && onClose()} title={row.item ? `Pedir outra proposta para “${row.title}”?` : `Pedir uma proposta para “${row.title}”?`} description={`Só este item é lido, com um novo pedido à IA.${row.item?.edited ? " O texto que você escreveu para ele é trocado pela proposta nova." : ""}`} confirmLabel="Pedir" pending={actions.pending} onConfirm={() => void confirm()}>
            <div className="space-y-1.5">
                <Label htmlFor={id}>O que deve mudar (opcional)</Label>
                <Textarea id={id} rows={3} maxLength={L.guidance} value={guidance} placeholder="Ex.: mantenha a emboscada, mas com outro líder." onChange={(event) => setGuidance(event.target.value)} />
            </div>
        </ConfirmDialog>
    )
}
