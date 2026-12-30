import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { AnimatePresence } from "framer-motion"
import { toast } from "sonner"
import { BrickWall, DoorOpen, Eraser, Eye, Loader2, Map as MapIcon, MousePointer2, PersonStanding, Redo2, Scissors, Shield, Trash2, Undo2, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { discardLines } from "../../barriers/discard"
import type { Control } from "../maps/MapViewport"
import { barrierInteraction, type Mode, type Inputs } from "../../barriers/interaction"
import { everywhere } from "../../maps/invalidation"
import { drawBarriers } from "../../barriers/renderer"
import { graph, type Door, type DraftCommand, type Graph, type Portal, type Projection } from "../../barriers/schema"
import { contoursOf, removeElement, validateBarrierGraph } from "../../barriers/graph"
import { wallKind } from "../../barriers/geometry"
import { KIND_LABELS, retype, type EditableKind } from "../../barriers/review"
import { doorCandidates } from "../../barriers/doors"
import { doorOperators } from "../../barriers/door-menu"
import { hitTestToken } from "../../tokens/geometry"
import { useTableLayout } from "../../hooks/useTableLayout"
import type { Draft } from "../../table/touch"
import type { Grid } from "../../maps/schema"
import type { View } from "../../tokens/schema"
import { IconOptions, SwitchRow, ToolPanel, UnitField, WindowFooter, WindowSection } from "../window"
import { WallReview, type ReviewTarget } from "./WallReview"

const modes: { value: Mode; label: string; Icon: LucideIcon }[] = [
    { value: "Selecionar", label: "Selecionar", Icon: MousePointer2 },
    { value: "Parede", label: "Parede", Icon: BrickWall },
    { value: "Porta", label: "Porta", Icon: DoorOpen },
    { value: "Dividir", label: "Dividir", Icon: Scissors },
    { value: "Excluir", label: "Excluir", Icon: Eraser },
]
const kinds: { value: EditableKind; label: string; Icon: LucideIcon }[] = [
    { value: "solid", label: KIND_LABELS.solid, Icon: BrickWall },
    { value: "clear", label: KIND_LABELS.clear, Icon: Eye },
]
const KIND_HINTS = {
    solid: "Impede a passagem e tapa a visão e a luz.",
    clear: "Impede a passagem, mas não tapa a visão nem a luz. Boa para telhados.",
    edge: "Beirada de vazio: impede a passagem, mas não tapa a visão nem a luz.",
}
export function BarrierTools({
    control,
    view,
    grid,
    active,
    exit,
    disabled,
    send,
    items,
    selection,
    history,
    undo,
    redo,
    available,
    geometryOnly = false,
    draft = false,
    live = false,
    working = false,
    review,
    onDraft,
}: {
    control: Control
    view: Projection
    grid: Grid
    active: boolean
    exit: () => void
    disabled: boolean
    send: (cmd: DraftCommand) => void
    items: View[]
    selection: View[]
    history: Inputs["history"]
    undo?: string
    redo?: string
    available: boolean
    geometryOnly?: boolean
    /** Preparação privada: só nela existe rascunho a descartar ou geometria do battlemap a mesclar. */
    draft?: boolean
    /** A cena do editor está na mesa: o que for salvo vale na hora. */
    live?: boolean
    /** Um comando das barreiras aguarda o servidor. */
    working?: boolean
    /** A cena que pode ter as paredes revisadas por IA. Ausente na revisão do battlemap. */
    review?: ReviewTarget
    /** Parede traçada no toque, para a faixa de modo. Passe uma função estável. */
    onDraft?: (draft: Draft | undefined) => void
}) {
    const { touch } = useTableLayout()
    const [mode, change] = useState<Mode>("Selecionar"),
        [id, select] = useState(""),
        [pending, ask] = useState<{ graph: Graph; description: string; stamp: string }>(),
        [candidate, choose] = useState<Portal>(),
        [drawing, draw] = useState<EditableKind>("solid"),
        [marked, mark] = useState<ReadonlySet<string>>(),
        // Pedido explícito de descarte, preso ao carimbo do rascunho. O carimbo vazio (cena sem barreiras gravadas) é
        // válido e nunca pode abrir o diálogo sozinho (DND-117).
        [discarding, discard] = useState<{ stamp: string }>(),
        discardButton = useRef<HTMLButtonElement>(null)
    // Abrir ou fechar o editor recomeça do zero, sem remontar: é o que permite ao painel sair com transição.
    const [shown, turn] = useState(active)
    if (shown !== active) {
        turn(active)
        change("Selecionar")
        draw("solid")
        select("")
        ask(undefined)
        choose(undefined)
        discard(undefined)
    }
    const g = view.graph,
        d = g?.doors.find((o) => o.id === id),
        wall = g?.walls.find((w) => w.id === id),
        kind = wall && wallKind(wall),
        stamp = view.stamp
    /** O contorno da parede selecionada, quando ainda há trecho nele com outro tipo. */
    const contour = useMemo(() => {
        const ids = g && wall ? contoursOf(g).find((row) => row.includes(wall.id)) : undefined
        return ids && g!.walls.some((w) => ids.includes(w.id) && wallKind(w) !== wallKind(wall!)) ? ids : undefined
    }, [g, wall])
    const confirm = available && pending?.stamp === stamp ? pending : undefined
    const choice = available && candidate && view.doors.find((o) => o.id === candidate.id && o.revision === candidate.revision)
    const save = (next: Graph) => {
        if (disabled) return
        if (!graph.safeParse(next).success || !validateBarrierGraph(next))
            return void toast.error("Confira as conexões e os limites das portas.")
        send({ action: "replace", stamp, graph: next })
    }
    const setKind = (ids: readonly string[], to: EditableKind) => g && save(retype(g, new Map(ids.map((wall) => [wall, to]))))
    const remove = (target: string) => {
        if (!g || disabled) return
        const copy = structuredClone(g)
        removeElement(copy, target)
        ask({
            stamp,
            graph: copy,
            description: `Serão removidos: ${g.walls.length - copy.walls.length} segmento(s) e ${g.doors.length - copy.doors.length} porta(s).`,
        })
    }
    const candidates = (door: Portal) => doorOperators(items, view.enabled, door, grid.size, selection)
    const operateAs = (door: Portal, t: View) => {
        choose(undefined)
        send({
            action: "operate",
            stamp,
            door: door.id,
            revision: door.revision,
            token: { id: t.id, revision: t.revision },
            open: !door.open,
        })
    }
    const operate = (door: Portal) => {
        if (disabled) return
        if (g) {
            const copy = structuredClone(g),
                target = copy.doors.find((o) => o.id === door.id)!
            if (target.locked) return void toast.info("Destranque a porta para abrir.")
            target.open = !door.open
            save(copy)
            return
        }
        const { tokens, distant } = doorCandidates(items, view.enabled, door, grid.size)
        if (distant) return
        if (!tokens.length) return void toast.info("Porta indisponível. Confira a distância e as permissões.")
        if (tokens.length === 1) operateAs(door, tokens[0])
        else choose(door)
    }
    const inputs: Inputs = {
        view,
        mode: active ? mode : undefined,
        disabled,
        grid,
        selected: id,
        kind: drawing,
        select,
        save,
        remove,
        operate,
        history,
        exit: () => {
            if (mode === "Selecionar") exit()
            else change("Selecionar")
        },
        error: (message) => toast.error(message),
        occupied: (p) => !!hitTestToken(items, p, grid.size),
    }
    const latest = useRef(inputs)
    useLayoutEffect(() => {
        latest.current = inputs
        control.invalidate("described")
    })
    const highlight = useRef(marked)
    useLayoutEffect(() => {
        highlight.current = marked
        control.invalidate("described")
    }, [marked, control])
    useLayoutEffect(() => {
        if (!available) return
        const editor = barrierInteraction(
            () => latest.current,
            () => control.camera().zoom,
            () => control.invalidate("described"),
            onDraft,
        )
        const unregister = control.addTool({ ...editor.tool, priority: true }),
            off = control.register("selection", (ctx, f) => {
                const state = editor.state(),
                    current = latest.current
                drawBarriers(
                    ctx,
                    f.camera.zoom,
                    current.view,
                    active ? (state.preview ?? current.view.graph) : undefined,
                    current.selected,
                    state.points,
                    active ? highlight.current : undefined,
                )
            }, () => {
                const { preview, points } = editor.state(),
                    { view, selected } = latest.current
                // Um traço só para tudo: mudar uma parede refaz a frente, e o resto do tempo ela é aproveitada.
                return { traces: [{ id: "barriers", parts: [view, preview, selected, active && highlight.current, ...points.flatMap(({ x, y }) => [x, y])], box: everywhere }] }
            })
        control.invalidate()
        return () => {
            editor.reset()
            unregister()
            off()
        }
    }, [control, mode, active, available, stamp, onDraft])
    // Na revisão do battlemap, o topo do mapa é da barra dela.
    const place = geometryOnly ? "top-16 max-h-[calc(100%-5rem)]" : undefined
    const changeDoor = (patch: Partial<Door>) => g && save({ ...g, doors: g.doors.map((o) => (o === d ? { ...o, ...patch } : o)) })
    return (
        <>
            {/* Perder o acesso ao grafo troca a `key`: o painel do mestre some na hora, sem esperar a transição. */}
            <AnimatePresence key={g ? "owner" : "player"}>
                {choice ? (
                    <ToolPanel key="door" title="Operar porta" Icon={DoorOpen} dock="none" className={place}>
                        <WindowSection title="Qual criatura vai operar a porta?" Icon={PersonStanding}>
                            <div className="grid gap-2">
                                {candidates(choice).map((t) => (
                                    <Button key={t.id} size="sm" variant="secondary" disabled={disabled} onClick={() => operateAs(choice, t)}>
                                        {t.name}
                                    </Button>
                                ))}
                                <Button size="sm" variant="ghost" onClick={() => choose(undefined)}>
                                    Cancelar
                                </Button>
                            </div>
                        </WindowSection>
                    </ToolPanel>
                ) : (
                    active &&
                    g && (
                        <ToolPanel
                            key="walls"
                            title="Paredes e portas"
                            label="Editor de paredes"
                            Icon={BrickWall}
                            dock={draft ? "none" : "options"}
                            className={place}
                            close={exit}
                            closeLabel="Sair do editor de paredes"
                            footer={
                                <WindowFooter
                                    start={
                                        <span className="flex gap-1">
                                            {(["undo", "redo"] as const).map((action) => (
                                                <Button
                                                    key={action}
                                                    size="sm"
                                                    variant="ghost"
                                                    disabled={disabled || !(action === "undo" ? undo : redo)}
                                                    onClick={() => history(action)}
                                                >
                                                    {action === "undo" ? <Undo2 aria-hidden /> : <Redo2 aria-hidden />}
                                                    {action === "undo" ? "Desfazer" : "Refazer"}
                                                </Button>
                                            ))}
                                        </span>
                                    }
                                >
                                    {id && (
                                        <Button size="sm" disabled={disabled} variant="destructive" onClick={() => remove(id)}>
                                            <Trash2 aria-hidden />
                                            Remover
                                        </Button>
                                    )}
                                </WindowFooter>
                            }
                        >
                            {!draft && view.pending && (
                                <p role="status" className="rounded-xl border border-amber-400/30 bg-amber-500/15 p-3 text-xs text-amber-200">
                                    Esta cena guarda alterações que os jogadores não veem. Confira <strong>Alterações fora da mesa</strong> em Cenas.
                                </p>
                            )}
                            {draft && (view.conflict || view.pendingMap) && (
                                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-500/15 p-3 text-xs text-amber-200">
                                    <span className="mr-auto">{view.conflict ? "Conflito com a mesa." : "Troca de mapa pendente."}</span>
                                    <Button ref={discardButton} size="sm" variant="secondary" disabled={disabled} onClick={() => discard({ stamp })}>
                                        Descartar rascunho
                                    </Button>
                                </div>
                            )}
                            <WindowSection title="Ferramenta" Icon={BrickWall}>
                                <IconOptions<Mode>
                                    label="Ferramenta de paredes"
                                    value={mode}
                                    disabled={disabled}
                                    options={modes}
                                    onChange={(m) => {
                                        change(m)
                                        select("")
                                        control.focus()
                                    }}
                                />
                                <p className="text-xs text-muted-foreground">
                                    {mode === "Parede"
                                        ? touch
                                            ? "Toque para traçar e use Concluir na faixa de modo. Livre suspende o encaixe. Dois dedos movem o mapa."
                                            : "Clique para traçar. Enter conclui, Backspace volta um ponto e Esc cancela. Shift libera o encaixe."
                                        : mode === "Porta"
                                          ? "Arraste sobre uma parede para definir o vão."
                                          : mode === "Selecionar"
                                            ? touch
                                                ? "Arraste segmentos e vértices. Toque no ícone para operar a porta. Para apagar, use Excluir."
                                                : "Arraste segmentos e vértices. Clique no ícone para operar a porta ou dê dois cliques para excluir."
                                            : `${touch ? "Toque" : "Clique"} na parede para ${mode.toLowerCase()}.`}
                                </p>
                                {mode === "Parede" && (
                                    <>
                                        <IconOptions<EditableKind> label="Tipo da parede nova" value={drawing} disabled={disabled} options={kinds} onChange={draw} />
                                        <p className="text-xs text-muted-foreground">{KIND_HINTS[drawing]}</p>
                                    </>
                                )}
                            </WindowSection>
                            {wall && kind && (
                                <WindowSection title="Tipo da parede" Icon={BrickWall}>
                                    {kind !== "edge" && (
                                        <IconOptions<EditableKind>
                                            label="Tipo da parede selecionada"
                                            value={kind}
                                            disabled={disabled}
                                            options={kinds}
                                            onChange={(to) => to !== kind && setKind([wall.id], to)}
                                        />
                                    )}
                                    <p className="text-xs text-muted-foreground">{KIND_HINTS[kind]}</p>
                                    {kind !== "edge" && contour && (
                                        <Button size="sm" variant="secondary" className="w-full" disabled={disabled} onClick={() => setKind(contour, kind)}>
                                            Aplicar ao contorno inteiro
                                        </Button>
                                    )}
                                </WindowSection>
                            )}
                            {d && (
                                <WindowSection title="Propriedades da porta" Icon={DoorOpen}>
                                    <SwitchRow
                                        label="Aberta"
                                        hint={d.locked ? "Destranque a porta para abrir." : undefined}
                                        value={d.open}
                                        disabled={disabled || d.locked}
                                        set={(open) => changeDoor({ open })}
                                    />
                                    <SwitchRow
                                        label="Trancada"
                                        value={d.locked}
                                        disabled={disabled}
                                        set={(locked) => changeDoor({ locked, open: locked ? false : d.open })}
                                    />
                                    <SwitchRow
                                        label="Secreta"
                                        hint="Os jogadores não a veem."
                                        value={d.secret}
                                        disabled={disabled}
                                        set={(secret) => changeDoor({ secret })}
                                    />
                                    <DoorGap key={d.id} door={d} disabled={disabled} save={(start, end) => changeDoor({ start, end })} />
                                </WindowSection>
                            )}
                            {!geometryOnly && (
                                <WindowSection title="Permissões" Icon={Shield}>
                                    <SwitchRow
                                        label="Jogadores operam portas"
                                        hint="Permitir que jogadores abram e fechem portas."
                                        value={g.enabled}
                                        disabled={disabled}
                                        set={(enabled) => save({ ...g, enabled })}
                                    />
                                </WindowSection>
                            )}
                            {review && <WallReview target={review} stamp={stamp} disabled={disabled} mark={mark} />}
                            {draft && view.battlemap && (
                                <WindowSection title="Battlemap" Icon={MapIcon}>
                                    <p className="text-xs text-muted-foreground">
                                        Este mapa tem paredes e portas aprovadas no battlemap. Elas entram mescladas com os ajustes da cena,{" "}
                                        {live ? "e valem na mesa na hora." : "como preparação privada."}
                                    </p>
                                    <Button size="sm" className="w-full" disabled={disabled || working} onClick={() => send({ action: "battlemap", stamp })}>
                                        {working && <Loader2 className="animate-spin" aria-hidden />}
                                        Usar paredes do battlemap
                                    </Button>
                                </WindowSection>
                            )}
                        </ToolPanel>
                    )
                )}
            </AnimatePresence>
            {draft && active && available && discarding?.stamp === stamp && (
                <ConfirmDialog
                    open
                    title="Descartar o rascunho?"
                    description={
                        <span className="block space-y-1" data-testid="discard-summary">
                            {discardLines(view.discard).map((line) => (
                                <span key={line} className="block">
                                    {line}
                                </span>
                            ))}
                        </span>
                    }
                    variant="destructive"
                    confirmLabel="Confirmar descarte"
                    onOpenChange={() => {
                        discard(undefined)
                        // Diálogo controlado, sem Trigger do Radix: o foco volta ao botão que o abriu.
                        setTimeout(() => discardButton.current?.focus(), 0)
                    }}
                    onConfirm={() => {
                        discard(undefined)
                        send({ action: "discard", stamp })
                    }}
                />
            )}
            {active && confirm && (
                <ConfirmDialog
                    open
                    title="Remover da cena?"
                    description={confirm.description}
                    variant="destructive"
                    confirmLabel="Remover"
                    onOpenChange={() => ask(undefined)}
                    onConfirm={() => {
                        save(confirm.graph)
                        ask(undefined)
                        select("")
                    }}
                />
            )}
        </>
    )
}

/** Vão da porta em rascunho: uma mudança vinda da mesa não apaga o que está sendo digitado. */
function DoorGap({ door, disabled, save }: { door: Door; disabled: boolean; save: (start: number, end: number) => void }) {
    const [draft, update] = useState<{ start?: number; width?: number }>({})
    const start = draft.start ?? +(door.start * 100).toFixed(6),
        width = draft.width ?? +((door.end - door.start) * 100).toFixed(6)
    const refuse = (v: number) => (v >= 0 && v <= 100 ? undefined : "De 0 a 100.")
    const overflow = start + width > 100.000001 ? "O vão passa do fim da parede." : undefined
    const invalid = !!(refuse(start) || refuse(width) || overflow),
        dirty = draft.start !== undefined || draft.width !== undefined
    return (
        <form
            className="space-y-3"
            onSubmit={(e) => {
                e.preventDefault()
                if (invalid || !dirty) return
                save(start / 100, Math.min(1, (start + width) / 100))
                update({})
            }}
        >
            <div className="grid grid-cols-2 gap-3">
                <UnitField
                    label="Posição do vão"
                    unit="%"
                    disabled={disabled}
                    value={start}
                    error={refuse(start)}
                    set={(start) => update((now) => ({ ...now, start }))}
                />
                <UnitField
                    label="Largura do vão"
                    unit="%"
                    disabled={disabled}
                    value={width}
                    error={refuse(width) ?? overflow}
                    set={(width) => update((now) => ({ ...now, width }))}
                />
            </div>
            <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="ghost" disabled={!dirty} onClick={() => update({})}>
                    Descartar
                </Button>
                <Button size="sm" disabled={disabled || !dirty || invalid}>
                    Aplicar vão
                </Button>
            </div>
        </form>
    )
}
