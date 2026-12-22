"use client"

import { useState, type ReactNode } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { randomId } from "@/lib/random-id"
import { connectCommands, splitCommands } from "../../../plan/commands"
import { PLAN_LIMITS, PLAN_PARENTS } from "../../../plan/constants"
import type { PlanCommand } from "../../../plan/schema"
import type { PlanNode } from "../../../plan/types"
import { useTimeline, useTimelineActions } from "./timeline-context"
import { countsText, PlanItemSelect } from "./timeline-ui"

interface DialogProps {
    title: string
    description: string
    confirm: string
    disabled?: boolean
    commands: () => PlanCommand[]
    onClose: () => void
    /** Item a abrir depois de salvar. */
    then?: string
    children: ReactNode
}

function PlanDialog({ title, description, confirm, disabled = false, commands, onClose, then, children }: DialogProps) {
    const { run, open } = useTimelineActions()
    const [saving, setSaving] = useState(false)
    const save = async () => {
        setSaving(true)
        const result = await run(commands())
        setSaving(false)
        // Num conflito o plano já é outro, e a escolha precisa ser refeita olhando para ele.
        if (result === "failed") return
        onClose()
        if (result === "saved" && then) open(then)
    }
    return (
        <GlassModal open onOpenChange={(next) => !next && !saving && onClose()}>
            <GlassModalContent size="md">
                <form
                    className="space-y-4"
                    onSubmit={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        if (!disabled && !saving) void save()
                    }}
                >
                    <GlassModalHeader>
                        <GlassModalTitle>{title}</GlassModalTitle>
                        <GlassModalDescription>{description}</GlassModalDescription>
                    </GlassModalHeader>
                    {children}
                    <GlassModalFooter>
                        <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
                            Voltar
                        </Button>
                        <Button type="submit" disabled={disabled || saving}>
                            {saving && <Loader2 className="animate-spin" aria-hidden />} {confirm}
                        </Button>
                    </GlassModalFooter>
                </form>
            </GlassModalContent>
        </GlassModal>
    )
}

const LAST = "fim"

export function MoveDialog({ node, onClose }: { node: PlanNode; onClose: () => void }) {
    const { tree } = useTimeline()
    const atRoot = PLAN_PARENTS[node.kind].includes(null)
    const [parentId, setParent] = useState<string | null>(node.parentId)
    const siblings = tree.childrenOf(parentId).filter((sibling) => sibling.id !== node.id)
    const [before, setBefore] = useState(() => tree.childrenOf(node.parentId)[node.order + 1]?.id ?? LAST)
    const position = siblings.some((sibling) => sibling.id === before) ? before : LAST
    const index = position === LAST ? siblings.length : siblings.findIndex((sibling) => sibling.id === position)
    return (
        <PlanDialog title={`Mover “${node.title}”`} description="O que há dentro dele, os caminhos e as dependências vão junto." confirm="Mover" disabled={parentId === node.parentId && index === node.order} onClose={onClose} commands={() => [{ type: "move", id: node.id, parentId, index }]}>
            {!atRoot && (
                <div className="space-y-1.5">
                    <p className="text-xs font-semibold">Para dentro de</p>
                    <PlanItemSelect value={parentId} accepts={(item) => PLAN_PARENTS[node.kind].includes(item.kind)} label="Para dentro de" onChange={setParent} />
                </div>
            )}
            <div className="space-y-1.5">
                <p className="text-xs font-semibold">Posição</p>
                <Select value={position} onValueChange={setBefore}>
                    <SelectTrigger aria-label="Posição">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {siblings.map((sibling) => (
                            <SelectItem key={sibling.id} value={sibling.id}>
                                Antes de “{sibling.title}”
                            </SelectItem>
                        ))}
                        <SelectItem value={LAST}>No fim</SelectItem>
                    </SelectContent>
                </Select>
            </div>
        </PlanDialog>
    )
}

export function ConnectDialog({ node, onClose }: { node: PlanNode; onClose: () => void }) {
    const { content } = useTimeline()
    const [to, setTo] = useState<string | null>(null)
    const [label, setLabel] = useState("")
    const linked = new Set(content.paths.filter((path) => path.from === node.id).map((path) => path.to))
    return (
        <PlanDialog title={`Reunir “${node.title}” em…`} description="Cria um caminho até outro item. Vários caminhos podem chegar ao mesmo lugar." confirm="Criar caminho" disabled={!to} onClose={onClose} commands={() => connectCommands(content, { from: node.id, to: to!, label: label.trim() }, randomId)}>
            <div className="space-y-1.5">
                <p className="text-xs font-semibold">Destino</p>
                <PlanItemSelect value={to} accepts={(item) => item.id !== node.id && !linked.has(item.id)} label="Destino" onChange={setTo} />
            </div>
            <Field id="plan-path-label" label="Quando o grupo segue este caminho (opcional)">
                <Input id="plan-path-label" value={label} maxLength={PLAN_LIMITS.label} placeholder="Se pouparem o barão…" onChange={(event) => setLabel(event.target.value)} />
            </Field>
        </PlanDialog>
    )
}

export function SplitChapterDialog({ node, onClose }: { node: PlanNode; onClose: () => void }) {
    const { tree, content } = useTimeline()
    const [added] = useState(randomId)
    const children = tree.childrenOf(node.id)
    const [from, setFrom] = useState(children[Math.ceil(children.length / 2)]?.id ?? "")
    const [title, setTitle] = useState(`${node.title} — parte 2`.slice(0, PLAN_LIMITS.title))
    return (
        <PlanDialog title={`Dividir “${node.title}”`} description="Do item escolhido em diante, tudo vai para o capítulo novo, com os mesmos arcos e os caminhos de saída." confirm="Dividir" disabled={!title.trim() || !from} then={added} onClose={onClose} commands={() => splitCommands(content, node.id, from, { id: added, title: title.trim() })}>
            <div className="space-y-1.5">
                <p className="text-xs font-semibold">O capítulo novo começa em</p>
                <Select value={from} onValueChange={setFrom}>
                    <SelectTrigger aria-label="O capítulo novo começa em">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {children.slice(1).map((child) => (
                            <SelectItem key={child.id} value={child.id}>
                                {child.title}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
            <Field id="plan-split-title" label="Título do capítulo novo">
                <Input id="plan-split-title" value={title} maxLength={PLAN_LIMITS.title} onChange={(event) => setTitle(event.target.value)} />
            </Field>
        </PlanDialog>
    )
}

export function RemoveDialog({ node, onClose }: { node: PlanNode; onClose: () => void }) {
    const { summaries } = useTimeline()
    const { run } = useTimelineActions()
    const [saving, setSaving] = useState(false)
    const inside = countsText(summaries.get(node.id)?.counts ?? {})
    return (
        <ConfirmDialog
            open
            onOpenChange={(next) => !next && onClose()}
            title={`Excluir “${node.title}”?`}
            description="Os caminhos e as dependências que passam por aqui também saem. Uma cópia do plano de agora fica nas versões, e nada muda no diário."
            items={inside ? [`Também será excluído: ${inside}`] : undefined}
            confirmLabel="Excluir"
            variant="destructive"
            pending={saving}
            onConfirm={() => {
                setSaving(true)
                void run([{ type: "remove", id: node.id }]).then(onClose)
            }}
        />
    )
}

export function FactDialog({ entryId, onClose }: { entryId: string; onClose: () => void }) {
    const { facts } = useTimeline()
    const [id, setId] = useState<string | null>(null)
    const fact = facts.get(entryId)
    if (!fact) return null
    return (
        <PlanDialog title={`Ligar “${fact.title}”`} description="Escolha o item do plano em que isto aconteceu. A intenção original do item continua guardada." confirm="Ligar" disabled={!id} then={id ?? undefined} onClose={onClose} commands={() => [{ type: "update", id: id!, changes: { entryId } }]}>
            <PlanItemSelect value={id} accepts={(node) => !node.entryId} label="Item do plano" onChange={setId} />
        </PlanDialog>
    )
}
