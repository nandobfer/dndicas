import { useContext, useEffect, useRef, useState, type MouseEvent, type RefObject } from "react"
import { PreparationVisible } from "../table/PreparationWindow"
import type { Camera } from "../../maps/geometry"
import { createPortal } from "react-dom"
import { toast } from "sonner"
import { GlassWindow } from "@/components/ui/glass-window"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { SceneViewport } from "../maps/SceneViewport"
import type { Control } from "../maps/MapViewport"
import type { Preview } from "../../scenes/schema"
import type { Campaign } from "../../types"
import { useCampaignTokens } from "../../hooks/useCampaignTokens"
import { useTokenInteraction } from "../../hooks/useTokenInteraction"
import { origin, references, type Origin, type Command } from "../../tokens/schema"
import { hitTestToken } from "../../tokens/geometry"
import { TokenToolbar, type Panel } from "./TokenToolbar"
import { TableToolbar } from "../tools/TableToolbar"
import { MeasurementOptions } from "../tools/MeasurementOptions"
import { DrawingOptions } from "../tools/DrawingOptions"
import { DrawingInspector } from "../tools/DrawingInspector"
import { AnnotationEditor } from "../tools/AnnotationEditor"
import { useTableTools, useTableToolCanvas } from "../../hooks/useTableTools"
import { useCampaignDrawings } from "../../hooks/useCampaignDrawings"
import { useToolRealtime } from "../../hooks/useToolRealtime"
import { newShape, type DrawKind } from "../../drawings/geometry"
import type { Drawing, Shape } from "../../drawings/schema"
import { TokenLibrary } from "./TokenLibrary"
import { TokenLayers } from "./TokenLayers"
import { TokenInspector } from "./TokenInspector"
const position = { x: 42, y: 0 }
export function TokenWorkspace(props: Omit<Parameters<typeof Session>[0], "camera">) {
    const camera = useRef<Camera | null>(null)
    return <Session key={props.draft ? "draft" : props.publication} {...props} camera={camera} />
}
function Session({
    camera,
    reload,
    campaign,
    map,
    publication = 0,
    draft = false,
    paused,
    saved,
}: {
    campaign: Campaign
    camera: RefObject<Camera | null>
    reload?: () => void
    map: Preview & { id: string }
    publication?: number
    draft?: boolean
    paused: boolean
    saved?: (from: number, to: number) => void
}) {
    const [control, attach] = useState<Control | null>(null),
        [pan, mode] = useState(false),
        [panel, open] = useState<Panel>(),
        [placing, place] = useState<Origin>(),
        [preview, show] = useState<string>(),
        [ids, select] = useState<string[]>([]),
        [confirm, ask] = useState<Command>(),
        [mini, minimize] = useState(false),
        [drawingConfirm, setDrawingConfirm] = useState<
            { kind: "delete"; item: Drawing } | { kind: "clear-own"; revision: number } | { kind: "clear-all"; revision: number } | null
        >(null),
        [editor, setEditor] = useState<{
            kind: "text" | "note"
            at: { x: number; y: number }
            editing?: Drawing
            initial: string
        } | null>(null)
    const visible = useContext(PreparationVisible)
    const {
        data,
        blocked,
        error,
        realtime: tokenRealtime,
        commit,
        outdated,
    } = useCampaignTokens(campaign, map.id, draft, publication, paused || !visible, saved)
    const owner = campaign.me.role === "owner",
        items = data?.items ?? [],
        selected = items.filter((t) => ids.includes(t.id)),
        targets = references(selected),
        t = selected[0]
    const tools = useTableTools(owner, campaign.me.primaryColor),
        sessionPaused = paused || !visible,
        drawings = useCampaignDrawings(campaign, publication ?? 0, draft, sessionPaused),
        realtime = useToolRealtime({
            campaign,
            sceneId: map.id,
            publication: publication ?? 0,
            draft,
            paused: sessionPaused,
            control,
            onDrawingsChanged: drawings.refresh,
            drawingRevision: drawings.revision,
        })
    useTableToolCanvas({
        control,
        campaign,
        map,
        publication: publication ?? 0,
        draft,
        paused: sessionPaused || !!editor || !!drawingConfirm,
        tools,
        drawings,
        realtime,
        onOpenEditor: (kind, at) => setEditor({ kind, at, initial: "" }),
        onFocusFail: () => toast.warning("Não foi possível chamar atenção agora. Tente novamente."),
    })
    useEffect(
        () => () => {
            if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview)
        },
        [preview],
    )
    useEffect(() => {
        if (draft) return
        if (tools.mode !== "select") {
            place(undefined)
            select([])
            open(undefined)
        }
        if (tools.mode === "pan") mode(true)
        else mode(false)
    }, [draft, tools.mode])
    useEffect(() => {
        if (draft || tools.mode !== "edit" || !control || drawings.blocked) return
        const item = drawings.items.find((d) => d.id === tools.selectedDrawingId)
        if (!item || (!owner && item.author !== campaign.me.id)) return
        const element = control.element()
        function removeDrawing(e: KeyboardEvent) {
            if (item && e.key === "Delete" && document.activeElement === element) {
                e.preventDefault()
                setDrawingConfirm({ kind: "delete", item })
            }
        }
        element.addEventListener("keydown", removeDrawing)
        return () => element.removeEventListener("keydown", removeDrawing)
    }, [draft, tools.mode, tools.selectedDrawingId, control, drawings, owner, campaign.me.id])
    useEffect(() => {
        if (!editor && !drawingConfirm) return
        const cancel = (e: KeyboardEvent) => {
            if (e.key === "Escape" && e.target instanceof HTMLTextAreaElement === false) {
                if (drawingConfirm) setDrawingConfirm(null)
            }
        }
        window.addEventListener("keydown", cancel)
        return () => window.removeEventListener("keydown", cancel)
    }, [editor, drawingConfirm])
    function history(action: "undo" | "redo") {
        const operation = data?.[action]
        if (operation) commit({ action, operation })
    }
    function escape() {
        open(undefined)
        select([])
        place(undefined)
        show(undefined)
        minimize(false)
    }
    function remove() {
        ask({ action: "delete", targets })
    }
    function submit(cmd: Command) {
        commit(cmd)
        escape()
    }
    function shortcut(e: KeyboardEvent) {
        if (blocked) return false
        if ((e.metaKey || e.ctrlKey) && e.code === "KeyZ") history(e.shiftKey ? "redo" : "undo")
        else if (owner && t && e.key === "Delete") remove()
        else if (owner && t && (e.metaKey || e.ctrlKey) && e.code === "KeyD") submit({ action: "duplicate", targets })
        else return false
        return true
    }
    useTokenInteraction(
        control,
        {
            owner,
            selected,
            items,
            select,
            pan: pan && (draft || tools.mode === "pan"),
            inactive: !draft && tools.mode !== "select" && tools.mode !== "pan",
            placing,
            preview,
            escape,
            grid: map.grid,
            blocked,
            shortcut,
            commit,
            send: tokenRealtime.send,
        },
        tokenRealtime.frames,
    )
    function world(e: MouseEvent) {
        if (!control) return
        return control.toWorldClient(e.clientX, e.clientY)
    }
    const title =
        panel === "library"
            ? "Adicionar token"
            : panel === "layers"
              ? "Camadas"
              : selected.length > 1
                ? `${selected.length} selecionados`
                : t?.name
    const anchor = t && control?.toScreen(t.position)
    return (
        <div
            className="relative flex min-h-48 min-w-0 flex-1"
            onDragOver={(e) => {
                if (owner) e.preventDefault()
            }}
            onDrop={(e) => {
                e.preventDefault()
                const point = world(e)
                if (!point || !owner) return
                try {
                    const value = origin.parse(JSON.parse(e.dataTransfer.getData("application/x-campaign-token")))
                    submit({
                        action: "create",
                        origin: value,
                        position: point,
                        free: e.shiftKey,
                    })
                } catch {
                    return
                }
            }}
            onContextMenu={(e) => {
                const p = world(e),
                    hit = p && hitTestToken(items, p, map.grid.size)
                if (hit && (owner || hit.canFrame)) {
                    e.preventDefault()
                    select([hit.id])
                    open("inspect")
                }
            }}
        >
            <SceneViewport map={map} onControl={attach} retained={camera} />
            {draft && outdated && (
                <Button className="absolute bottom-8 left-2" onClick={reload}>
                    Cena alterada · Revisar sem perder rascunho
                </Button>
            )}
            {control && draft && (
                <TokenToolbar
                    owner={owner}
                    pan={pan}
                    mode={(v) => {
                        escape()
                        mode(v)
                    }}
                    open={(p) => {
                        escape()
                        open(p)
                    }}
                    disabled={blocked}
                    undo={data?.undo ? () => history("undo") : undefined}
                    redo={data?.redo ? () => history("redo") : undefined}
                />
            )}
            {!draft && control && (
                <>
                    <TableToolbar
                        tools={tools}
                        pan={pan}
                        mode={(v) => {
                            escape()
                            mode(v)
                            tools.setMode(v ? "pan" : "select")
                        }}
                        open={(p) => {
                            escape()
                            tools.setMode("select")
                            open(p)
                        }}
                        disabled={blocked}
                        undo={data?.undo ? () => history("undo") : undefined}
                        redo={data?.redo ? () => history("redo") : undefined}
                    />
                    {tools.mode === "measure" && <MeasurementOptions options={tools.options} grid={map.grid} onChange={tools.setOptions} pinned={tools.pinned} onPin={tools.setPinned} />}
                    {(tools.mode === "draw" || tools.mode === "text" || tools.mode === "note") && (
                        <DrawingOptions
                            mode={tools.mode}
                            drawKind={tools.drawKind}
                            style={tools.style}
                            onKind={(kind: DrawKind) => tools.setDrawKind(kind)}
                            onChange={tools.setStyle}
                        />
                    )}
                    {tools.mode === "edit" && (
                        <DrawingInspector
                            items={drawings.items}
                            selectedId={tools.selectedDrawingId}
                            members={campaign.members}
                            memberId={campaign.me.id}
                            owner={owner}
                            disabled={drawings.blocked || !!drawings.failed}
                            onSelect={tools.setSelectedDrawingId}
                            onEdit={(item: Drawing, shape: Shape) =>
                                drawings.commit({
                                    action: "edit",
                                    id: item.id,
                                    revision: item.revision,
                                    shape,
                                })
                            }
                            onEditText={(item: Drawing) =>
                                setEditor({
                                    kind: item.shape.kind === "note" ? "note" : "text",
                                    at: item.shape.points[0],
                                    editing: item,
                                    initial: item.shape.text,
                                })
                            }
                            onDelete={(item: Drawing) => setDrawingConfirm({ kind: "delete", item })}
                            onClearOwn={() =>
                                setDrawingConfirm({
                                    kind: "clear-own",
                                    revision: drawings.revision,
                                })
                            }
                            onClearAll={() =>
                                setDrawingConfirm({
                                    kind: "clear-all",
                                    revision: drawings.revision,
                                })
                            }
                        />
                    )}
                    {editor && (
                        <AnnotationEditor
                            editor={editor}
                            saving={drawings.blocked}
                            onCancel={() => setEditor(null)}
                            onSave={(text) => {
                                if (editor.editing) {
                                    drawings.commit({
                                        action: "edit",
                                        id: editor.editing.id,
                                        revision: editor.editing.revision,
                                        shape: { ...editor.editing.shape, text },
                                    })
                                } else {
                                    const shape = newShape(editor.kind, [editor.at], tools.style, text)
                                    if (shape) drawings.commit({ action: "create", shape })
                                }
                                setEditor(null)
                            }}
                        />
                    )}
                    {drawings.failed && (
                        <div role="alert" className="absolute bottom-12 left-2 z-30 rounded-lg bg-slate-950 p-2 text-white">
                            Alteração não confirmada.
                            <Button disabled={drawings.blocked} onClick={drawings.retry}>
                                Tentar novamente
                            </Button>
                            <Button onClick={drawings.discard}>Descartar</Button>
                        </div>
                    )}
                    {(realtime.offline || drawings.error) && (
                        <span
                            role="status"
                            className="pointer-events-none absolute bottom-8 right-2 max-w-[min(320px,60%)] rounded bg-black/80 p-2 text-right text-xs text-amber-300"
                        >
                            {realtime.offline
                                ? "Ferramentas em tempo real indisponíveis. Verifique a conexão e tente novamente."
                                : "Desenhos indisponíveis agora. Tente novamente em instantes."}
                        </span>
                    )}
                </>
            )}
            {!draft && drawingConfirm && (
                <ConfirmDialog
                    open
                    onOpenChange={() => setDrawingConfirm(null)}
                    title={
                        drawingConfirm.kind === "delete"
                            ? "Remover este desenho da cena?"
                            : drawingConfirm.kind === "clear-own"
                              ? "Limpar seus desenhos nesta cena?"
                              : "Limpar todos os desenhos desta cena?"
                    }
                    description={
                        drawingConfirm.kind === "delete"
                            ? "O desenho ou anotação será removido para todos os participantes."
                            : drawingConfirm.kind === "clear-own"
                              ? "Seus desenhos e anotações desta cena serão removidos para todos."
                              : "Todos os desenhos e anotações desta cena serão removidos para todos os participantes."
                    }
                    variant="destructive"
                    confirmLabel={drawingConfirm.kind === "delete" ? "Remover" : "Limpar"}
                    onConfirm={() => {
                        if (drawingConfirm.kind === "delete")
                            drawings.commit({
                                action: "delete",
                                id: drawingConfirm.item.id,
                                revision: drawingConfirm.item.revision,
                            })
                        else if (drawingConfirm.kind === "clear-own" || drawingConfirm.kind === "clear-all")
                            drawings.commit({
                                action: "clear",
                                all: drawingConfirm.kind === "clear-all",
                                revision: drawingConfirm.revision,
                            })
                        setDrawingConfirm(null)
                    }}
                />
            )}
            {anchor && !panel && (owner || (selected.length === 1 && t.canFrame)) && (
                <Button
                    className="absolute"
                    style={{
                        left: `clamp(0px,${anchor.x + 22}px,100% - 110px)`,
                        top: `clamp(48px,${anchor.y - 48}px,100% - 40px)`,
                    }}
                    size="sm"
                    onClick={() => open("inspect")}
                >
                    {owner ? "Propriedades" : "Enquadrar"}
                </Button>
            )}
            {placing && (
                <Button className="absolute bottom-8 left-2" onClick={escape}>
                    Posicionar {placing.name} · Cancelar
                </Button>
            )}
            {(error || (tokenRealtime.offline && !realtime.offline)) && (
                <span
                    role="status"
                    className="pointer-events-none absolute bottom-8 right-2 rounded bg-black/80 p-2 text-xs text-amber-300"
                >
                    {error ? "Tokens indisponíveis. Reconectando…" : "Sincronização lenta. Aguardando atualização."}
                </span>
            )}
            {data?.conflicts.length ? (
                <Button
                    variant="destructive"
                    className="absolute bottom-8 left-2"
                    onClick={() =>
                        ask({
                            action: "discard",
                            targets: data.conflicts.map((id) => ({
                                id,
                                revision: items.find((t) => t.id === id)?.revision ?? 0,
                            })),
                        })
                    }
                >
                    Conflito · Manter versão da mesa
                </Button>
            ) : null}
            {panel &&
                title &&
                data &&
                createPortal(
                    <div
                        hidden={!visible || mini}
                        inert={!visible || mini}
                        className="pointer-events-none fixed inset-0 z-[49]"
                        onContextMenu={(e) => e.stopPropagation()}
                    >
                        <GlassWindow
                            id="tokens"
                            title={title}
                            onFocus={() => {}}
                            onClose={escape}
                            onMinimize={() => minimize(true)}
                            zIndex={49}
                            initialPosition={position}
                            initialSize={{
                                width: "min(380px,90vw)",
                                height: "min(560px,70vh)",
                            }}
                            minSize={{ width: 280, height: 220 }}
                        >
                            <fieldset disabled={blocked || mini || !visible} className="h-full overflow-auto p-2 text-sm">
                                {panel === "library" && owner ? (
                                    <TokenLibrary
                                        campaign={campaign}
                                        choose={(o, image) => {
                                            escape()
                                            mode(false)
                                            place(o)
                                            show(image)
                                            control?.focus()
                                        }}
                                    />
                                ) : panel === "layers" ? (
                                    <TokenLayers
                                        items={items}
                                        owner={owner}
                                        select={(id) => {
                                            select([id])
                                            open(undefined)
                                        }}
                                    />
                                ) : (
                                    t && (
                                        <TokenInspector
                                            key={targets.map((a) => a.id + a.revision).join()}
                                            items={selected}
                                            owner={owner}
                                            commit={submit}
                                            remove={remove}
                                        />
                                    )
                                )}
                            </fieldset>
                        </GlassWindow>
                    </div>,
                    document.body,
                )}
            {mini && (
                <Button className="absolute bottom-8 left-2" onClick={() => minimize(false)}>
                    Restaurar · {title}
                </Button>
            )}
            {visible && confirm && (
                <ConfirmDialog
                    open
                    onOpenChange={() => ask(undefined)}
                    title={confirm.action === "delete" ? "Remover seleção da cena?" : "Descartar as alterações conflitantes da preparação?"}
                    variant="destructive"
                    confirmLabel="Confirmar"
                    onConfirm={() => {
                        submit(confirm)
                        ask(undefined)
                    }}
                />
            )}
        </div>
    )
}
