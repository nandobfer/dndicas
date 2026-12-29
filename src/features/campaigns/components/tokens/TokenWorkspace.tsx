import { AnimatePresence } from "framer-motion"
import { focusMap, useTableEditor } from "../../hooks/useTableEditor"
import { BrickWall } from "lucide-react"
import { useLayoutEffect } from "react"
import { useRoom } from "../../table/realtime/session"
import { mountVision, type MountedVision } from "../../vision/renderer"
import { presets } from "../../vision/presets"
import { classicWalls, segmentsOf } from "../../engine/collision"
import { stage } from "../../engine/frame-profiler"
import { useMeasureEngine } from "../../hooks/useTableEngine"
import { VisionTools } from "../vision/VisionTools"
import { FogTools } from "../vision/FogTools"
import { BarrierTools } from "../barriers/BarrierTools"
import { doorActions, doorAt, touchDoor } from "../../barriers/door-menu"
import { usePendingPreparation, useCampaignBarriers, type BarrierSaved } from "../../hooks/useCampaignBarriers"
import { guarded, isMenuKey } from "../../table/editor/commands"
import { tokenRef } from "../../table/editor/selection"
import { useActingToken } from "../../hooks/useActingToken"
import { TableContextMenu } from "../tools/TableContextMenu"
import { useContext, useEffect, useId, useMemo, useRef, useState, type MouseEvent, type RefObject } from "react"
import { PreparationVisible } from "../table/PreparationWindow"
import { reveal } from "../table/window-layer"
import type { Camera, Point } from "../../maps/geometry"
import { fixed } from "../../maps/invalidation"
import { createPortal } from "react-dom"
import { toast } from "sonner"
import { GlassWindow } from "@/components/ui/glass-window"
import { WINDOW_OPEN_TOP } from "@/components/ui/glass-window-bounds"
import { Button } from "@/components/ui/opex/button"
import { useMinimizedWindow } from "@/core/context/minimized-windows"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { SceneViewport } from "../maps/SceneViewport"
import { ReturnToMaster } from "../table/ReturnToMaster"
import { DiceProvider, TableDiceOverlay } from "../dice/TableDiceOverlay"
import { CombatProvider } from "../combat/CombatProvider"
import { HpQuickAdjust } from "../combat/HpQuickAdjust"
import { CheckProvider } from "../checks/CheckPrompt"
import { CheckRequestDialog } from "../checks/CheckRequestDialog"
import { CheckResults } from "../checks/CheckResults"
import type { Control } from "../maps/MapViewport"
import type { PublishedMap } from "@/features/desktop/map-cache"
import type { Preview } from "../../scenes/schema"
import type { Campaign } from "../../types"
import { useCampaignTokens } from "../../hooks/useCampaignTokens"
import { useTokenInteraction } from "../../hooks/useTokenInteraction"
import { origin, references, type Origin, type Command } from "../../tokens/schema"
import { hitTestToken } from "../../tokens/geometry"
import { TokenToolbar, type Panel } from "./TokenToolbar"
import { useTableLayout } from "../../hooks/useTableLayout"
import { useLocalPlayback, useMapPlayback } from "../../hooks/useMapPlayback"
import { MapVideoControls, TableMapVideo } from "../maps/MapVideoControls"
import { levelOf, useQuality } from "../../table/quality"
import { closeDock, isWindow, useDock } from "../../table/dock"
import { TableModeBar } from "../table/TableModeBar"
import { TableToolbar } from "../tools/TableToolbar"
import { MeasurementOptions } from "../tools/MeasurementOptions"
import { DrawingOptions } from "../tools/DrawingOptions"
import { DrawingInspector } from "../tools/DrawingInspector"
import { AnnotationEditor } from "../tools/AnnotationEditor"
import { useTableTools, useTableToolCanvas, type ToolMemory } from "../../hooks/useTableTools"
import { useCampaignDrawings } from "../../hooks/useCampaignDrawings"
import { useToolRealtime } from "../../hooks/useToolRealtime"
import { newShape, type DrawKind } from "../../drawings/geometry"
import type { Drawing, Shape } from "../../drawings/schema"
import { TokenLibrary } from "./TokenLibrary"
import { TokenLayers } from "./TokenLayers"
import { TokenInspector } from "./TokenInspector"
import { PassageBar } from "../floors/PassageBar"
import { drawAreas, useShownAreas } from "../../encounters/areas"
import { drawPassage } from "../../floors/view"
import type { CampaignFloors } from "../../hooks/useCampaignFloors"
import { useProvideOpexFocus } from "@/features/opex-agent/hooks/useOpexFocus"
function clearPlacement(ref: RefObject<Point | undefined>) {
    ref.current = undefined
}
const position = { x: 42, y: WINDOW_OPEN_TOP }
/** Numa seleção grande, só os primeiros vão com a mensagem ao Agente Opex. */
const FOCUSED_TOKENS = 6
export function TokenWorkspace(props: Omit<Parameters<typeof Session>[0], "camera">) {
    const camera = useRef<Camera | null>(null)
    const session = (
        <Session
            key={
                props.draft
                    ? "draft"
                    : [
                          props.campaign.id,
                          props.campaign.me.id,
                          props.campaign.accessVersion,
                          props.map.id,
                          props.publication,
                          props.paused,
                      ].join(":")
            }
            {...props}
            camera={camera}
        />
    )
    if (props.draft) return session
    // A câmera sobrevive à republicação da mesma imagem. A pendência sobrevive apenas à pausa da conexão.
    const { campaign, publication } = props
    return (
        <DiceProvider key={`${campaign.id}:${campaign.me.id}:${campaign.accessVersion}:${publication}`} campaign={campaign}>
            <CheckProvider campaign={campaign}>
                <CombatProvider campaign={campaign}>{session}</CombatProvider>
            </CheckProvider>
        </DiceProvider>
    )
}
function Session({
    camera,
    reload,
    campaign,
    map,
    publication = 0,
    draft = false,
    live,
    paused,
    saved,
    floors,
    observe,
    usable,
    toolMemory,
    published,
}: {
    campaign: Campaign
    camera: RefObject<Camera | null>
    reload?: () => void
    map: Preview & { id: string }
    publication?: number
    draft?: boolean
    /** Ver `MapViewport`. */
    published?: PublishedMap
    /** No editor de Cenas, a versão da mesa quando a cena está nela: o que for salvo vale na hora (DND-159). */
    live?: number
    paused: boolean
    saved?: BarrierSaved
    floors?: CampaignFloors
    /** "Ver como" que também alcança quem está em outro andar. */
    observe?: (member: string) => void
    /** A cena aceita a primeira ação (medição, DND-108). */
    usable?: () => void
    /** Ferramenta escolhida na mesa, preservada entre cenas e reconexões. */
    toolMemory?: RefObject<ToolMemory | null>
}) {
    const [control, attach] = useState<Control | null>(null),
        /** Mover câmera da preparação. Na mesa, Mover é `tools.mode`. */
        [pan, mode] = useState(false),
        [panel, open] = useState<Panel>(),
        [placing, place] = useState<Origin>(),
        [preview, show] = useState<string>(),
        [confirm, ask] = useState<Command>(),
        [mini, minimize] = useState(false),
        [fieldsDirty, onDirty] = useState(false),
        [framingDirty, onFraming] = useState(false),
        /** O que segue depois de descartar as alterações de Propriedades. */
        [leaving, setLeaving] = useState<() => void>(),
        // Raiz do palco: recebe `--toolbar-space` da barra, então é onde os painéis dela abrem.
        [panels, hostPanels] = useState<HTMLDivElement | null>(null),
        [lighting, light] = useState<"vision" | "fog">(),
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
    const { compact, large } = useTableLayout(),
        docked = useDock().panel,
        { effects } = useQuality()
    useEffect(() => control?.density?.(effects.density), [control, effects.density])
    // Fichas e Combate ocupam o mesmo lugar do painel do token em tela pequena: abrir um tira o outro da frente.
    useEffect(() => {
        if (panel) closeDock("sheets", "fight")
    }, [panel])
    const covered = compact && isWindow(docked)
    const unsaved = panel === "inspect" && (fieldsDirty || framingDirty)
    const [editingWalls, setWalls] = useState(false)
    const barriers = useCampaignBarriers(campaign, map.id, draft, publication, saved, live)
    const {
        data,
        board,
        blocked: tokenBlocked,
        saving: tokenSaving,
        moving,
        error,
        realtime: tokenRealtime,
        commit,
        outdated,
    } = useCampaignTokens(campaign, map.id, draft, publication, paused || !visible, saved, live)
    const connected = useRoom(),
        room = draft ? null : connected,
        watch = room?.observing
    const owner = campaign.me.role === "owner" && !watch,
        items = data?.items ?? [],
        tools = useTableTools(owner, campaign.me.primaryColor, draft ? "select" : "pan", draft ? undefined : toolMemory),
        select = (ids: string[]) => tools.select(items.filter((t) => ids.includes(t.id)).map(tokenRef)),
        selected = items.filter((t) => tools.selection.some((r) => r.type === "token" && r.id === t.id)),
        targets = references(selected),
        t = selected[0]
    const tablePlayback = useMapPlayback({ campaignId: campaign.id, sceneId: map.id, video: draft ? undefined : map.video, control, room, paused }),
        playback = useLocalPlayback(control, map.video, draft ? undefined : tablePlayback)
    const preparation = usePendingPreparation(campaign, map.id, owner && !draft && editingWalls)
    // A autoria das ações segue o token selecionado; cada pedido congela o valor do seu início.
    useActingToken(room, tools.selection, tools.mode)
    useProvideOpexFocus(draft ? null : campaign.id, selected.slice(0, FOCUSED_TOKENS).map((token) => ({ kind: "token", id: token.id, label: token.name || "Token" })))
    const sessionPaused = paused || !visible || !!watch,
        drawings = useCampaignDrawings(campaign, map.id, publication ?? 0, draft, sessionPaused, () => focusMap(control)),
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
    const saving = barriers.isPending || tokenBlocked || (!draft && (drawings.blocked || !!drawings.failed)),
        busy = saving || moving,
        /** Por que uma remoção de desenho não pode ser enviada agora. */
        drawingHold = drawings.unavailable
            ? "A mesa não está pronta para gravar. Aguarde a reconexão."
            : drawings.failed
              ? "Um desenho não foi salvo. Volte e escolha Tentar novamente ou Descartar."
              : drawings.blocked
                ? "Aguarde os desenhos terminarem de salvar."
                : undefined
    const table = useTableEditor(campaign, publication, map.grid, control, tools, items, drawings, busy, {
        draft,
        concealed: !visible,
        stamp: data?.barriers?.stamp,
        undo: data?.undo ? () => history("undo") : undefined,
        redo: data?.redo ? () => history("redo") : undefined,
        library: () => open("library"),
        inspect: () => {
            minimize(false)
            open("inspect")
        },
        leave,
        token: commit,
        text: (item) =>
            setEditor({
                kind: item.shape.kind === "note" ? "note" : "text",
                at: item.shape.points[0],
                editing: item,
                initial: item.shape.text,
            }),
        ping: (at) => {
            realtime.begin({ kind: "pointer", at })
            realtime.end({ kind: "ping", at })
        },
        focus: (at) => void realtime.sendFocus(at),
        floors: floors?.state?.floors.filter((f) => f.id !== map.id),
        transfer: (tokens, to) => floors?.send({ action: "transfer", to, tokens }),
        doors:
            data?.barriers && !draft
                ? {
                      at: (p, zoom, touch) =>
                          touch
                              ? touchDoor(data.barriers!.doors, p, zoom, (at) => !!hitTestToken(items, at, map.grid.size))
                              : doorAt(data.barriers!.doors, p, zoom),
                      options: (id) => {
                          const view = data.barriers!,
                              door = view.doors.find((d) => d.id === id)
                          return door
                              ? doorActions({
                                    door,
                                    view,
                                    items,
                                    selection: selected,
                                    size: map.grid.size,
                                    owner,
                                    observing: !!watch,
                                    send: barriers.mutate,
                                })
                              : undefined
                      },
                  }
                : undefined,
    })
    const blocked = saving || table.working || !!watch,
        snap = { value: tools.snap, change: tools.setSnap, enabled: map.grid.enabled }
    const vision = useRef<MountedVision | null>(null)
    useTableToolCanvas({
        vision,
        control,
        campaign,
        map,
        publication: publication ?? 0,
        draft,
        paused: sessionPaused || editingWalls || !!editor || !!drawingConfirm,
        placing: !!placing,
        working: tokenSaving || moving || table.working,
        tools,
        drawings: {
            ...drawings,
            unavailable: drawings.unavailable || (tokenBlocked && !tokenSaving),
            items: table.preview.length ? drawings.items.map((d) => table.preview.find((x) => x.id === d.id) ?? d) : drawings.items,
        },
        realtime,
        onOpenEditor: (kind, at) => setEditor({ kind, at, initial: "" }),
        onClear: () => {
            escape()
            // Fora de Mover e Selecionar, a seleção vazia mantém o token ativo; o Esc desiste dele.
            room?.setActing()
        },
        onFocusFail: () => toast.warning("Não foi possível chamar atenção agora. Tente novamente."),
    })
    useEffect(
        () => () => {
            if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview)
        },
        [preview],
    )
    const [previousMode, rememberMode] = useState(tools.mode)
    const [presentation, setPresentation] = useState(room?.presentation)
    if (presentation !== room?.presentation) {
        setPresentation(room?.presentation)
        if (!room || room.resumed !== room.presentation) tools.select([])
        setDrawingConfirm(null)
        setEditor(null)
        open(undefined)
        place(undefined)
        show(undefined)
        ask(undefined)
        setLeaving(undefined)
    }
    if (!draft && previousMode !== tools.mode) {
        rememberMode(tools.mode)
        place(undefined)
        if (tools.mode !== "select" && tools.mode !== "pan") {
            if (tools.mode !== "edit") select([])
            open(undefined)
        }
    }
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
    /** Fecha o painel e segue. Com alterações não aplicadas em Propriedades, confirma o descarte antes. */
    function leave(run: () => void) {
        const go = () => {
            open(undefined)
            run()
        }
        if (unsaved) setLeaving(() => go)
        else go()
    }
    function history(action: "undo" | "redo") {
        if (editingWalls && draft && live === undefined) {
            const b = data?.barriers
            if (b?.[action] && !busy) barriers.mutate({ action, operation: b[action], stamp: b.stamp })
            return
        }
        const operation = data?.[action]
        if (!busy && !table.working && operation) commit({ action, operation })
    }
    function escape() {
        setWalls(false)
        clearPlacement(table.placeAt)
        open(undefined)
        select([])
        place(undefined)
        show(undefined)
        minimize(false)
    }
    /** Posicionar vale sobre qualquer ferramenta, que volta a agir ao concluir ou cancelar. */
    function startPlacing(origin: Origin, image?: string) {
        control?.cancel()
        control?.discard?.()
        escape()
        mode(false)
        place(origin)
        show(image)
        control?.focus()
    }
    useLayoutEffect(()=>{
        if(!owner||draft||paused||blocked||!visible)return
        const start = (event: Event) => {
            const { id, origin, image } = (event as CustomEvent).detail
            if (id !== campaign.id || room?.observing) return
            startPlacing(origin, image)
            event.preventDefault()
        }
        window.addEventListener('campaign-place',start);return()=>window.removeEventListener('campaign-place',start)
    })
    function remove() {
        submit({ action: "delete", targets })
    }
    function submit(cmd: Command) {
        commit(cmd)
        escape()
    }
    function shortcut(e: KeyboardEvent) {
        if (blocked) return false
        if (isMenuKey(e) && !editingWalls && !placing && !table.menu) {
            if (panel !== "inspect") open(undefined)
            return table.openActions()
        }
        if (!draft) return table.shortcut(e)
        if (table.menu) return false
        if ((e.metaKey || e.ctrlKey) && e.code === "KeyZ") history(e.shiftKey ? "redo" : "undo")
        else if (owner && t && e.key === "Delete") remove()
        else if (owner && t && (e.metaKey || e.ctrlKey) && e.code === "KeyD") submit({ action: "duplicate", targets })
        else return false
        return true
    }
    const segments = data?.vision?.walls,
        voids = data?.vision?.voids,
        engine = useMeasureEngine(),
        walls = useMemo(
            () => (owner || !segments ? undefined : engine ? engine.collision.walls(segments, voids) : classicWalls(segmentsOf(segments, voids))),
            [owner, segments, voids, engine],
        )
    // Outra campanha, publicação, andar, pessoa, perspectiva, acesso ou conexão é outra cena para o motor: nada da anterior sobra.
    const movementScope = [campaign.id, publication, map.id, campaign.me.id, watch, campaign.accessVersion, room?.admission, room?.presentation, draft].join(":"),
        movement = useMemo(() => engine?.movement.view(movementScope), [engine, movementScope])
    useLayoutEffect(() => () => movement?.discard(), [movement])
    // O motor acompanha o quadro oficial mesmo de quem só observa, sem as posições que ainda esperam confirmação.
    const settled = room && (room.switching || !room.ready) ? undefined : board
    useLayoutEffect(() => {
        if (settled) movement?.confirm(settled)
    }, [movement, settled])
    const positions = useTokenInteraction(
        control,
        {
            owner,
            selected,
            affected: table.affected,
            stamp: data?.barriers?.stamp,
            walls,
            movement,
            draft,
            privateTool: draft || editingWalls,
            warnPath: () => toast.warning("Movimento longo demais. Faça o percurso em etapas."),
            editor: draft ? undefined : table.editor,
            items: draft ? items : table.tokenItems,
            select,
            pan: draft && pan,
            hand: !draft && tools.mode === "pan",
            inactive: editingWalls || (!draft && !placing && tools.mode !== "select" && tools.mode !== "pan"),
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
        vision,
    )
    const graph = data?.barriers?.graph,
        // Parede, porta e ambiente novos entram na luz já montada.
        master = !!graph,
        view = data?.vision,
        hasVision = !!view
    // Só quantidades, do que esta pessoa vê, e a qualidade em vigor: o que separa as amostras.
    const crowd = items.length,
        obstacles = graph ? graph.walls.length + graph.doors.length : (segments?.length ?? 0),
        quality = levelOf(useQuality().effects)
    useEffect(() => engine?.profiler.holds({ tokens: crowd, walls: obstacles, quality }), [engine, crowd, obstacles, quality])
    const admission = room?.admission
    const switching = room?.switching || room?.ready === false
    useLayoutEffect(() => {
        if (!hasVision || !control || switching) return
        const current = (vision.current = mountVision(
            control,
            graph,
            map.grid,
            map.width,
            map.height,
            () => positions?.current?.() ?? [],
            room,
            engine?.light,
            { sight: engine?.sight, fog: engine?.fog, gesturing: () => !!positions?.current?.gesturing?.() },
        ))
        return () => {
            current.destroy()
            vision.current = null
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- `graph` novo entra por `update`, sem remontar.
    }, [master, control, map.id, map.grid, map.width, map.height, positions, hasVision, room, watch, admission, switching, engine])
    useLayoutEffect(() => {
        vision.current?.update(view, graph)
    }, [view, graph, control, map.id, map.grid, map.width, map.height, positions, hasVision, room, watch, admission, switching, engine])
    const passages = data?.passages
    // Áreas do encontro (DND-137): só no mapa do mestre, nesta tela.
    const shownAreas = useShownAreas()
    const encounterAreas = owner && !draft && shownAreas?.campaignId === campaign.id && shownAreas.sceneId === map.id ? shownAreas.areas : null
    useLayoutEffect(() => {
        if (!control || !encounterAreas) return
        const off = control.register("objects", (ctx, frame) => stage("drawings", () => drawAreas(ctx, frame.camera.zoom, encounterAreas)), fixed)
        control.invalidate()
        return () => {
            off()
            control.invalidate()
        }
    }, [control, encounterAreas])
    useEffect(() => {
        if (!control || !passages?.length || switching) return
        const reached = (id: string) => !!passages.find((p) => p.id === id)?.reach.length
        // Abaixo das criaturas: quem está sobre a passagem continua visível.
        const off = control.register("objects", (ctx, f) =>
            stage("drawings", () => {
                for (const p of passages) drawPassage(ctx, p, f, !owner && reached(p.id))
            }), fixed)
        control.invalidate()
        return () => {
            off()
            control.invalidate()
        }
    }, [control, passages, switching, owner])
    // Depois dos efeitos que entregam tokens e visão ao Canvas: daqui em diante ele pinta este quadro.
    useLayoutEffect(() => room?.rendered(board), [room, board])
    const interactive = !!control && !!room && !switching && !!data && !paused
    useEffect(() => {
        if (interactive) usable?.()
    }, [interactive, usable])
    useEffect(() => (room ? control?.onDraw?.((ms) => room.signals?.drawn(ms)) : undefined), [control, room])
    // Toque longo: o mesmo caminho do botão direito, só em Selecionar e Mover.
    const hold = useRef<(client: Point) => boolean>(() => false)
    useLayoutEffect(() => {
        hold.current = (client) => {
            if (placing || !control) return false
            if (editingWalls) return !draft && table.openMenu(client, "doors", true)
            return (draft || ["select", "pan"].includes(tools.mode)) && table.openMenu(client, undefined, true)
        }
    })
    useLayoutEffect(() => control?.onHold?.((client) => hold.current(client)), [control])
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
    const showing = !!panel && !!title && !!data
    const tokenWindow = useRef<HTMLDivElement>(null),
        restore = () => reveal(tokenWindow.current, () => minimize(false))
    useMinimizedWindow({
        id: useId(),
        title: title ?? "",
        minimized: mini && showing,
        hidden: !visible,
        restore,
        // As Propriedades com alterações por aplicar voltam à tela antes da confirmação.
        close: () => {
            if (unsaved) restore()
            leave(escape)
        },
    })
    const showLighting = (which: "vision" | "fog") => (open: boolean) =>
        light((now) => (open ? which : now === which ? undefined : now))
    const wallButton = owner && data?.barriers?.graph && (
        <>
            {room && control && <FogTools mode={tools.mode} available={!editingWalls} host={panels} open={lighting === "fog"} show={showLighting("fog")} room={room} control={control} map={map} board={data} onDraft={tools.setTouchDraft} fog={engine?.fog} />}
            <VisionTools
                host={panels}
                open={lighting === "vision"}
                show={showLighting("vision")}
                board={data}
                campaign={campaign}
                save={(ambient) => barriers.mutateAsync({ action: "ambient", stamp: data.barriers!.stamp, ambient })}
                inspect={(id) => {
                    select([id])
                    open("inspect")
                }}
                observe={
                    room
                        ? (id) => {
                              escape()
                              if (observe) observe(id)
                              else room.observe(id)
                          }
                        : undefined
                }
                add={() => {
                    const position = control
                        ? {
                              x: (control.element().clientWidth / 2 - control.camera().x) / control.camera().zoom,
                              y: (control.element().clientHeight / 2 - control.camera().y) / control.camera().zoom,
                          }
                        : { x: map.width / 2, y: map.height / 2 }
                    submit({
                        action: "create",
                        origin: { kind: "pseudo", name: "Luz invisível", light: presets(map.grid.unit).Tocha },
                        free: true,
                        position,
                    })
                }}
            />
            <Button
                size="sm"
                title="Paredes e portas"
                aria-label="Paredes e portas"
                variant={editingWalls ? "default" : "ghost"}
                aria-pressed={editingWalls}
                disabled={blocked || moving}
                onClick={() => {
                    control?.cancel()
                    escape()
                    mode(false)
                    setWalls(!editingWalls)
                    control?.focus()
                }}
            >
                <BrickWall />
            </Button>
        </>
    )
    const top = draft && editingWalls && live === undefined ? data?.barriers : data
    const notices: string[] = []
    if (!draft && control && !watch && (realtime.offline || drawings.error))
        notices.push(
            realtime.offline
                ? "Ferramentas em tempo real indisponíveis. Verifique a conexão e tente novamente."
                : "Desenhos indisponíveis agora. Tente novamente em instantes.",
        )
    if (error || (tokenRealtime.offline && !realtime.offline))
        notices.push(error ? "Tokens indisponíveis. Reconectando…" : "Sincronização lenta. Aguardando atualização.")
    return (
        <div
            ref={hostPanels}
            className="relative flex min-h-48 min-w-0 flex-1"
            onClick={(e) => {
                // Só com mouse ou toque (`detail` conta os cliques): pelo teclado, o foco continua no painel.
                if (!draft && e.detail && e.target instanceof Element && e.target.closest("[data-returns-focus] button")) table.focus()
            }}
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
                if (editingWalls) {
                    e.preventDefault()
                    // Na mesa publicada, o botão direito sobre uma porta abre as ações dela também com o editor aberto.
                    if (!draft) table.context(e, "doors")
                    return
                }
                if (e.target === control?.element()) {
                    place(undefined)
                    // As Propriedades continuam abertas sobre a mesma seleção: o rascunho delas é local.
                    if (panel !== "inspect") open(undefined)
                    table.context(e)
                }
            }}
        >
            {!draft && control && (
                <HpQuickAdjust control={control} size={map.grid.size} items={items} drawn={() => positions?.current?.()} />
            )}
            {table.menu && (
                <TableContextMenu
                    key={table.menu.turn ?? 0}
                    point={table.menu.point}
                    title={table.title}
                    actions={table.menu.door ? table.options : guarded(table.options, leave, unsaved)}
                    common={guarded(
                        table.common.filter(
                            (a) =>
                                ((table.editor.refs.length && !table.menu?.door) || ["Colar aqui", "Desfazer", "Refazer"].includes(a.label)) &&
                                !(draft && ["Copiar", "Colar aqui"].includes(a.label)),
                        ),
                        leave,
                        unsaved,
                    )}
                    close={table.close}
                    focus={table.focus}
                    highlight={table.highlight}
                />
            )}
            {!draft && table.confirm && (
                <ConfirmDialog
                    open
                    title="Remover seleção da cena?"
                    variant="destructive"
                    confirmLabel="Confirmar"
                    onOpenChange={() => table.ask(undefined)}
                    onConfirm={() => {
                        if (table.confirm && !busy) table.editor.commit(table.confirm)
                        table.ask(undefined)
                    }}
                />
            )}
            <SceneViewport
                map={map}
                veiled={!owner && !draft}
                cover={!draft}
                retain={draft ? undefined : `${campaign.id}:${map.id}`}
                published={draft ? undefined : published}
                onControl={attach}
                retained={camera}
                extra={draft && map.video && <MapVideoControls playback={playback} commands />}
                dice={
                    !draft && (
                        <>
                            <TableDiceOverlay control={control} />
                            <CheckResults />
                        </>
                    )
                }
            />
            {!draft && map.video && <TableMapVideo playback={playback} commands={owner} />}
            {/* Sem conexão com a página, a mesa mostra a própria reconexão: o diálogo sai da frente e volta depois. */}
            {!draft && !paused && <CheckRequestDialog campaignId={campaign.id} control={control} />}
            {!draft && (paused || (room && (!room.ready || room.switching || (!owner && !view?.scene)))) && (
                <div className="absolute inset-0 z-20 bg-black" />
            )}
            {watch && (
                <ReturnToMaster name={campaign.members.find((m) => m.id === watch)?.name} onReturn={() => room?.observe()} />
            )}
            {data?.vision?.empty && (
                <p className="pointer-events-none absolute bottom-[calc(var(--table-bottom,0px)_+_5rem)] left-1/2 -translate-x-1/2 rounded-xl bg-black/80 p-3 text-white">
                    {Object.keys(data.vision.memory?.parts ?? {}).length
                        ? "Sem visão atual. Você vê apenas as áreas lembradas."
                        : "Sem visão. Peça ao mestre para configurar uma criatura para você."}
                </p>
            )}
            {control && data?.barriers && (
                <BarrierTools
                    key={map.id}
                    control={control}
                    grid={map.grid}
                    view={preparation ? { ...data.barriers, pending: preparation.pending } : data.barriers}
                    active={editingWalls}
                    exit={() => setWalls(false)}
                    disabled={blocked || moving}
                    draft={draft}
                    live={live !== undefined}
                    working={barriers.isPending}
                    available={!sessionPaused && !placing && (draft ? !pan : editingWalls || tools.mode === "select" || tools.mode === "pan")}
                    send={barriers.mutate}
                    history={history}
                    undo={top?.undo}
                    redo={top?.redo}
                    items={items}
                    selection={selected}
                    review={owner ? { campaign, sceneId: map.id, saved: draft ? saved : undefined } : undefined}
                    onDraft={tools.setTouchDraft}
                />
            )}
            {draft && outdated && (
                <Button className="absolute bottom-[calc(var(--table-bottom,0px)_+_var(--table-mode,0px)_+_2rem)] left-[var(--toolbar-space,4rem)]" onClick={reload}>
                    Cena alterada · Revisar sem perder rascunho
                </Button>
            )}
            {control && draft && (
                <TokenToolbar
                    extra={wallButton}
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
                    undo={top?.undo ? () => history("undo") : undefined}
                    redo={top?.redo ? () => history("redo") : undefined}
                />
            )}
            {!draft && control && !watch && (
                <>
                    <TableToolbar
                        onTool={() => {
                            setWalls(false)
                            light((now) => (now === "fog" ? undefined : now))
                            place(undefined)
                            show(undefined)
                        }}
                        extra={wallButton}
                        tools={tools}
                        focus={table.focus}
                        open={(p) => {
                            escape()
                            open(p)
                        }}
                        disabled={blocked || moving}
                        undo={table.common[4].run}
                        redo={table.common[5].run}
                    />
                    <AnimatePresence>
                        {tools.mode === "measure" && (
                            <MeasurementOptions
                                key="measure"
                                snap={snap}
                                options={tools.options}
                                grid={map.grid}
                                onChange={tools.setOptions}
                                pinned={tools.pinned}
                                onPin={tools.setPinned}
                            />
                        )}
                        {(tools.mode === "draw" || tools.mode === "text" || tools.mode === "note") && (
                            <DrawingOptions
                                key="draw"
                                snap={snap}
                                mode={tools.mode}
                                drawKind={tools.drawKind}
                                style={tools.style}
                                onKind={(kind: DrawKind) => tools.setDrawKind(kind)}
                                onChange={tools.setStyle}
                            />
                        )}
                        {tools.mode === "edit" && (
                            <DrawingInspector
                                key="edit"
                                items={drawings.items}
                                selectedId={tools.selectedDrawingId}
                                members={campaign.members}
                                memberId={campaign.me.id}
                                owner={owner}
                                disabled={blocked || moving}
                                unit={map.grid.unit}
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
                    </AnimatePresence>
                    <AnimatePresence>
                        {editor && (
                            <AnnotationEditor
                                key={`${editor.kind}:${editor.at.x}:${editor.at.y}`}
                                editor={editor}
                                saving={editor.editing ? drawings.blocked || !!drawings.failed : drawings.unavailable}
                                onCancel={() => {
                                    setEditor(null)
                                    table.focus()
                                }}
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
                    </AnimatePresence>
                    {drawings.failed && (
                        <div role="alert" className="absolute bottom-[calc(var(--table-bottom,0px)_+_var(--table-mode,0px)_+_3rem)] left-[calc(var(--table-left,0px)_+_0.5rem)] z-30 rounded-lg bg-slate-950 p-2 text-white">
                            Alteração não confirmada.
                            <Button disabled={drawings.blocked} onClick={drawings.retry}>
                                Tentar novamente
                            </Button>
                            <Button onClick={drawings.discard}>Descartar</Button>
                        </div>
                    )}
                </>
            )}
            {(compact || large) && control && !watch && (
                <TableModeBar
                    // Na preparação, mover a câmera é um estado próprio, fora das ferramentas da mesa.
                    tools={draft && pan ? { ...tools, mode: "pan" } : tools}
                    walls={editingWalls}
                    compact={compact}
                    draft={draft}
                    grid={map.grid.enabled}
                    selected={tools.selection.length}
                    disabled={blocked || moving}
                    actions={table.openActions}
                />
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
                    confirmDisabled={!!drawingHold}
                    onConfirm={() => {
                        if (drawingHold) return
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
                >
                    {drawingHold && (
                        <p role="status" className="text-sm text-muted-foreground">
                            {drawingHold}
                        </p>
                    )}
                </ConfirmDialog>
            )}
            {floors && control && !watch && !placing && !editingWalls && !switching && (
                <PassageBar
                    passages={passages}
                    items={items}
                    selection={tools.selection.flatMap((r) => (r.type === "token" ? [r.id] : []))}
                    owner={owner}
                    memberId={campaign.me.id}
                    disabled={blocked || moving || paused}
                    floors={floors}
                />
            )}
            {placing && (
                <Button className="absolute bottom-[calc(var(--table-bottom,0px)_+_var(--table-mode,0px)_+_2rem)] left-[var(--toolbar-space,4rem)]" onClick={escape}>
                    Posicionar {placing.name} · Cancelar
                </Button>
            )}
            {!!notices.length && (
                <div className="pointer-events-none absolute left-[calc(var(--table-left,0px)_+_4rem)] right-[calc(var(--table-right,0px)_+_4rem)] bottom-[calc(var(--table-bottom,0px)_+_var(--table-mode,0px)_+_0.5rem)] z-10 flex flex-col items-center gap-1 text-center text-xs text-amber-300">
                    {notices.map((notice) => (
                        <span key={notice} role="status" className="max-w-80 rounded-lg bg-black/80 px-3 py-1.5">
                            {notice}
                        </span>
                    ))}
                </div>
            )}
            {data?.conflicts.length ? (
                <Button
                    variant="destructive"
                    className="absolute bottom-[calc(var(--table-bottom,0px)_+_var(--table-mode,0px)_+_2rem)] left-[var(--toolbar-space,4rem)]"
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
                        ref={tokenWindow}
                        data-touch-targets
                        hidden={!visible || mini || covered}
                        inert={!visible || mini || covered}
                        className="safe-window-layer pointer-events-none fixed inset-0 z-[48]"
                        onContextMenu={(e) => e.stopPropagation()}
                    >
                        <GlassWindow
                            id="tokens"
                            docked={compact}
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
                                            const at = table.placeAt.current
                                            if (at) {
                                                escape()
                                                commit({ action: "create", origin: o, position: at, free: false })
                                                table.focus()
                                                return
                                            }
                                            startPlacing(o, image)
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
                                            campaign={campaign}
                                            preview={{ control, graph, scale: map.grid.size / map.grid.distance }}
                                            unit={map.grid.unit}
                                            responsible={campaign.members.find((m) => m.id === t.responsible)?.name}
                                            key={targets.map((a) => a.id + a.revision).join()}
                                            items={selected}
                                            scene={items}
                                            owner={owner}
                                            onDirty={onDirty}
                                            onFraming={onFraming}
                                            commit={(cmd) => {
                                                if (!draft && cmd.action === "duplicate") {
                                                    open(undefined)
                                                    table.common[2].run?.()
                                                    table.focus()
                                                } else submit(cmd)
                                            }}
                                            remove={() => {
                                                if (draft) return remove()
                                                open(undefined)
                                                table.common[3].run?.()
                                                table.focus()
                                            }}
                                        />
                                    )
                                )}
                            </fieldset>
                        </GlassWindow>
                    </div>,
                    document.body,
                )}
            {visible && leaving && (
                <ConfirmDialog
                    open
                    onOpenChange={() => setLeaving(undefined)}
                    title="Descartar as alterações não aplicadas?"
                    description="As Propriedades do token têm alterações que ainda não foram salvas."
                    variant="destructive"
                    confirmLabel="Descartar e continuar"
                    onConfirm={() => {
                        setLeaving(undefined)
                        leaving()
                    }}
                />
            )}
            {visible && confirm && (
                <ConfirmDialog
                    open
                    onOpenChange={() => ask(undefined)}
                    title="Descartar as alterações conflitantes da preparação?"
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
