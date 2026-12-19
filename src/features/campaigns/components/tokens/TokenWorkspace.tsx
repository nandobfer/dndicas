import { useContext, useEffect, useRef, useState, type MouseEvent, type RefObject } from "react"
import { PreparationVisible } from "../table/PreparationWindow"
import type { Camera } from "../../maps/geometry"
import { createPortal } from "react-dom"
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
        [mini, minimize] = useState(false)
    const visible = useContext(PreparationVisible)
    const { data, blocked, error, realtime, commit, outdated } = useCampaignTokens(
        campaign,
        map.id,
        draft,
        publication,
        paused || !visible,
        saved,
    )
    const owner = campaign.me.role === "owner",
        items = data?.items ?? [],
        selected = items.filter((t) => ids.includes(t.id)),
        targets = references(selected),
        t = selected[0]
    useEffect(
        () => () => {
            if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview)
        },
        [preview],
    )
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
        { owner, selected, items, select, pan, placing, preview, escape, grid: map.grid, blocked, shortcut, commit, send: realtime.send },
        realtime.frames,
    )
    function world(e: MouseEvent) {
        const canvas = e.currentTarget.querySelector("canvas")
        if (!canvas || !control) return
        const b = canvas.getBoundingClientRect()
        return control.toWorld({
            x: ((e.clientX - b.left) * canvas.clientWidth) / b.width,
            y: ((e.clientY - b.top) * canvas.clientHeight) / b.height,
        })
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
                    submit({ action: "create", origin: value, position: point, free: e.shiftKey })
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
            {control && (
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
            {anchor && !panel && (owner || (selected.length === 1 && t.canFrame)) && (
                <Button
                    className="absolute"
                    style={{ left: `clamp(0px,${anchor.x + 22}px,100% - 110px)`, top: `clamp(48px,${anchor.y - 48}px,100% - 40px)` }}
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
            {(error || realtime.offline) && (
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
                            targets: data.conflicts.map((id) => ({ id, revision: items.find((t) => t.id === id)?.revision ?? 0 })),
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
                            initialSize={{ width: "min(380px,90vw)", height: "min(560px,70vh)" }}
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
