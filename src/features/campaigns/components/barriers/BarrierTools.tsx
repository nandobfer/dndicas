import { useLayoutEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { discardLines } from "../../barriers/discard"
import { Checkbox } from "@/core/ui/checkbox"
import type { Control } from "../maps/MapViewport"
import { barrierInteraction, type Mode, type Inputs } from "../../barriers/interaction"
import { drawBarriers } from "../../barriers/renderer"
import { graph, type DraftCommand, type Graph, type Portal, type Projection } from "../../barriers/schema"
import { removeElement, validateBarrierGraph } from "../../barriers/graph"
import { doorCandidates } from "../../barriers/doors"
import { doorOperators } from "../../barriers/door-menu"
import { hitTestToken } from "../../tokens/geometry"
import { useTableLayout } from "../../hooks/useTableLayout"
import type { Draft } from "../../table/touch"
import type { Grid } from "../../maps/schema"
import type { View } from "../../tokens/schema"

const panel =
    "absolute left-[var(--toolbar-space,4rem)] top-16 z-20 max-h-[calc(100%-5rem)] w-72 max-w-[calc(100%_-_var(--toolbar-space,4rem)_-_1rem)] space-y-3 overflow-auto rounded-2xl border border-white/15 bg-slate-950/85 p-3 text-sm text-white shadow-xl backdrop-blur-xl"
const modes: Mode[] = ["Selecionar", "Parede", "Porta", "Dividir", "Excluir"]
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
    working = false,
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
    /** Um comando das barreiras aguarda o servidor. */
    working?: boolean
    /** Parede traçada no toque, para a faixa de modo. Passe uma função estável. */
    onDraft?: (draft: Draft | undefined) => void
}) {
    const { touch } = useTableLayout()
    const [mode, change] = useState<Mode>("Selecionar"),
        [id, select] = useState(""),
        [pending, ask] = useState<{ graph: Graph; description: string; stamp: string }>(),
        [candidate, choose] = useState<Portal>(),
        // Pedido explícito de descarte, preso ao carimbo do rascunho. O carimbo vazio (cena sem barreiras gravadas) é
        // válido e nunca pode abrir o diálogo sozinho (DND-117).
        [discarding, discard] = useState<{ stamp: string }>(),
        discardButton = useRef<HTMLButtonElement>(null)
    const g = view.graph,
        d = g?.doors.find((o) => o.id === id),
        stamp = view.stamp
    const confirm = available && pending?.stamp === stamp ? pending : undefined
    const choice = available && candidate && view.doors.find((o) => o.id === candidate.id && o.revision === candidate.revision)
    const save = (next: Graph) => {
        if (disabled) return
        if (!graph.safeParse(next).success || !validateBarrierGraph(next))
            return void toast.error("Confira as conexões e os limites das portas.")
        send({ action: "replace", stamp, graph: next })
    }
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
        control.invalidate()
    })
    useLayoutEffect(() => {
        if (!available) return
        const editor = barrierInteraction(
            () => latest.current,
            () => control.camera().zoom,
            control.invalidate,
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
                )
            })
        control.invalidate()
        return () => {
            editor.reset()
            unregister()
            off()
        }
    }, [control, mode, active, available, stamp, onDraft])
    if (choice)
        return (
            <div className={panel}>
                <p>Qual criatura vai operar a porta?</p>
                {candidates(choice).map((t) => (
                    <Button key={t.id} disabled={disabled} onClick={() => operateAs(choice, t)}>
                        {t.name}
                    </Button>
                ))}
                <Button variant="ghost" onClick={() => choose(undefined)}>
                    Cancelar
                </Button>
            </div>
        )
    if (!active || !g) return null
    return (
        <div className={panel} aria-label="Editor de paredes" data-table-panel-of={draft ? undefined : "options"}>
            <div className="flex items-center justify-between">
                <strong>Paredes e portas</strong>
                <Button size="sm" variant="ghost" onClick={exit}>
                    Sair
                </Button>
            </div>
            <div className="flex flex-wrap gap-1">
                {modes.map((m) => (
                    <Button
                        key={m}
                        disabled={disabled}
                        size="sm"
                        variant={mode === m ? "default" : "ghost"}
                        aria-pressed={mode === m}
                        onClick={() => {
                            change(m)
                            select("")
                            control.focus()
                        }}
                    >
                        {m}
                    </Button>
                ))}
            </div>
            <p className="text-xs text-slate-300">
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
            {!geometryOnly && <label className="flex items-center gap-2">
                <Checkbox disabled={disabled} checked={g.enabled} onCheckedChange={(v) => save({ ...g, enabled: v === true })} />
                Permitir que jogadores abram e fechem portas
            </label>}
            {d && (
                <fieldset disabled={disabled} className="space-y-2 border-t border-white/20 pt-2">
                    <legend>Propriedades da porta</legend>
                    {(["open", "locked", "secret"] as const).map((key) => (
                        <label key={key} className="flex items-center gap-2">
                            <Checkbox
                                disabled={disabled || (key === "open" && d.locked)}
                                checked={d[key]}
                                onCheckedChange={(v) =>
                                    save({
                                        ...g,
                                        doors: g.doors.map((o) =>
                                            o === d
                                                ? {
                                                      ...d,
                                                      [key]: v === true,
                                                      open: key === "locked" && v ? false : key === "open" ? v === true : d.open,
                                                  }
                                                : o,
                                        ),
                                    })
                                }
                            />
                            {{ open: "Aberta", locked: "Trancada", secret: "Secreta" }[key]}
                        </label>
                    ))}
                    <form
                        key={d.id + d.revision}
                        onSubmit={(e) => {
                            e.preventDefault()
                            const form = new FormData(e.currentTarget),
                                start = Number(form.get("start")) / 100
                            save({
                                ...g,
                                doors: g.doors.map((o) => (o === d ? { ...d, start, end: start + Number(form.get("width")) / 100 } : o)),
                            })
                        }}
                        className="flex flex-wrap gap-2"
                    >
                        {[
                            ["start", "Posição (%)", d.start],
                            ["width", "Largura (%)", d.end - d.start],
                        ].map(([key, label, value]) => (
                            <label key={key} className="w-28">
                                {label}
                                <input
                                    name={String(key)}
                                    required
                                    type="number"
                                    min={0}
                                    max={100}
                                    step="any"
                                    defaultValue={+(Number(value) * 100).toFixed(6)}
                                    className="w-full rounded bg-white/10 p-1"
                                />
                            </label>
                        ))}
                        <Button size="sm">Aplicar vão</Button>
                    </form>
                </fieldset>
            )}
            <div className="flex flex-wrap gap-1">
                {(["undo", "redo"] as const).map((action) => (
                    <Button
                        key={action}
                        size="sm"
                        variant="ghost"
                        disabled={disabled || !(action === "undo" ? undo : redo)}
                        onClick={() => history(action)}
                    >
                        {action === "undo" ? "Desfazer" : "Refazer"}
                    </Button>
                ))}
                {id && (
                    <Button size="sm" disabled={disabled} variant="destructive" onClick={() => remove(id)}>
                        Remover
                    </Button>
                )}
            </div>
            {draft && view.battlemap && (
                <div className="space-y-1 border-t border-white/20 pt-2">
                    <p className="text-xs text-slate-300">
                        Este mapa tem paredes e portas aprovadas no battlemap. Elas entram mescladas com os ajustes da cena, como
                        preparação privada.
                    </p>
                    <Button size="sm" disabled={disabled || working} onClick={() => send({ action: "battlemap", stamp })}>
                        {working && <Loader2 className="animate-spin" aria-hidden />}
                        Usar paredes do battlemap
                    </Button>
                </div>
            )}
            {!draft && view.pending && (
                <p role="status" className="rounded-lg bg-amber-500/15 p-2 text-xs text-amber-200">
                    Há preparação privada nesta cena. Os jogadores só a veem depois de <strong>Publicar alterações</strong> em
                    Cenas.
                </p>
            )}
            {draft && (view.conflict || view.pendingMap) && (
                <p>
                    {view.conflict ? "Conflito com a mesa." : "Troca de mapa pendente."}{" "}
                    <Button ref={discardButton} disabled={disabled} onClick={() => discard({ stamp })}>
                        Descartar rascunho
                    </Button>
                </p>
            )}
            {draft && available && discarding?.stamp === stamp && (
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
            {confirm && (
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
        </div>
    )
}
