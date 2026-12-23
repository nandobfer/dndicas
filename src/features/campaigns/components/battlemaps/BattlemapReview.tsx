import { useCallback, useEffect, useState, useLayoutEffect, useRef } from "react"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { Checkbox } from "@/core/ui/checkbox"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Slider } from "@/components/ui/opex/slider"
import { ChevronDown, Layers } from "lucide-react"
import { confirmations } from "./battlemap-confirmations"
import type { Ask } from "./BattlemapConfirm"
import { withBasePath } from "@/lib/base-path"
import { SceneViewport } from "../maps/SceneViewport"
import type { Control } from "../maps/MapViewport"
import { BarrierTools } from "../barriers/BarrierTools"
import { gridToWorld, type Point, type Camera } from "../../maps/geometry"
import { at, diff, length, resolveBlockingSegments } from "../../barriers/geometry"
import { drawBarriers } from "../../barriers/renderer"
import { sweepToken } from "../../barriers/collision"
import { decide, matchDoors } from "../../battlemaps/alignment"
import { portals } from "../../battlemaps/reconciliation"
import type { Draft, Content } from "../../battlemaps/schema"
import type { Workspace } from "../../hooks/useCampaignBattlemaps"

const layers = { art: "Arte", grid: "Grade", walls: "Paredes", suggestions: "Sugestões", issues: "Divergências", lights: "Luzes" }
export type CandidateState = "visible" | "hidden" | "loading"
export function BattlemapReview({
    campaignId,
    d,
    w,
    dirty,
    reference,
    ask,
    imageRevision = d.revision,
    acceptedRevision = d.revision,
    placeholder,
    shown,
    candidate,
}: {
    campaignId: string
    d: Draft
    w: Workspace
    dirty: (value: boolean) => void
    reference: boolean
    ask: Ask
    /** Revisão em que o conteúdo mudou pela última vez: reservas que só mudam o job não recarregam a prévia. */
    imageRevision?: number
    /** Revisão em que a versão aceita mudou pela última vez, usada em "Ver aceita". */
    acceptedRevision?: number
    /**
     * Informa se a candidata atual (arte, ou a planta quando ainda não há arte) está visível na prévia:
     * `visible`, `hidden` (carregada, mas com a camada Arte oculta) ou `loading` (ainda não está na tela).
     */
    candidate?: (state: CandidateState) => void
    /** Última prévia já exibida, mantida até a próxima decodificar (DND-115). */
    placeholder?: string
    shown?: (image: string) => void
}) {
    const [ctrl, set] = useState<Control | null>(null),
        camera = useRef<Camera | null>(null)
    const [visible, toggle] = useState({ art: true, grid: true, walls: true, suggestions: true, issues: true, lights: true }),
        [opacity, fade] = useState(0.9),
        [original, solo] = useState(false),
        [accepted, compare] = useState(false),
        [panel, show] = useState(true)
    const [stack, store] = useState<Content[]>([d.current]),
        [index, go] = useState(0),
        [issue, focus] = useState(0),
        [edit, tool] = useState(false),
        [test, play] = useState(false),
        [size, resize] = useState(1),
        [token, place] = useState<Point>(),
        [blocked, block] = useState(false),
        [open, doors] = useState<string[]>([])
    const current = stack[index],
        c = accepted && d.accepted ? d.accepted : current,
        g = c.graph,
        items = c.issues.filter((i) => !c.resolved.includes(i.key)),
        selected = items[issue % items.length]
    // Salas, caminhos, obstáculos e elementos da planta, para localizar no mapa.
    const middle = (r: { name: string; x: number; y: number; w: number; h: number }) => ({ name: r.name, at: { x: r.x + r.w / 2, y: r.y + r.h / 2 } })
    const spots = c.plan
        ? [
              ...c.plan.rooms.map(middle),
              ...(c.plan.paths ?? []).map((r) => ({ name: r.name, at: r.points[Math.floor(r.points.length / 2)] })),
              ...[...(c.plan.solids ?? []), ...(c.plan.features ?? [])].map(middle),
          ]
        : []
    const preview = test ? { ...g, doors: g.doors.map((o) => (open.includes(o.id) ? { ...o, locked: false, open: !o.open } : o)) } : g
    const image = withBasePath(
        `/api/campaigns/${campaignId}/battlemaps/${d.id}/versions/${accepted ? acceptedRevision : imageRevision}/${accepted ? "accepted" : (reference && !d.upload) || !c.asset ? "reference" : "image"}`,
    )
    // Falha de leitura guardada por imagem: trocar de imagem não herda a falha anterior.
    const [broken, fail] = useState<string>(),
        failed = broken === image,
        loaded = useCallback((ok: boolean) => fail(ok ? undefined : image), [image])
    useEffect(() => {
        if (ctrl) shown?.(image)
    }, [ctrl, image, shown])
    // A candidata só conta como vista com a imagem pronta e a camada exibida ("Arte" ligada ou "Só imagem").
    const ready = !!ctrl && !failed && !accepted && (!d.current.asset || d.upload || !reference),
        showing: CandidateState = !ready ? "loading" : visible.art || original ? "visible" : "hidden"
    useEffect(() => {
        candidate?.(showing)
        return () => candidate?.("loading")
    }, [candidate, showing])
    function move(n: number) {
        go(n)
        dirty(n !== 0)
    }
    function change(next: Content) {
        if (accepted || w.busy) return
        const history = [...stack.slice(1, index + 1), next].slice(-50)
        store([stack[0], ...history])
        move(history.length)
    }
    function center(n: number) {
        const k = (n + items.length) % items.length
        focus(k)
        ctrl?.centerOn(at(items[k], 0.5))
    }
    const editing = edit && !test && !original && !accepted && visible.walls
    useLayoutEffect(() => {
        if (!ctrl) return
        const off = ctrl.register("terrain", (ctx) => {
            if (!visible.art && !original) {
                ctx.fillStyle = "#19202e"
                ctx.fillRect(0, 0, d.width, d.height)
            }
        })
        const overlay = ctrl.register("tools", (ctx, f) => {
            if (original) return
            const z = f.camera.zoom
            ctx.save()
            ctx.globalAlpha = opacity
            if (visible.walls && !editing) drawBarriers(ctx, z, { stamp: "", enabled: false, doors: [], graph: preview }, preview, "", [])
            for (const i of items) {
                const p = at(i, 0.5)
                ctx.strokeStyle = i === selected ? "#ffba40" : "#fa83c0"
                ctx.lineWidth = 4 / z
                if (visible.suggestions && i.doors) {
                    ctx.setLineDash([7 / z, 5 / z])
                    ctx.beginPath()
                    ctx.moveTo(i.a.x, i.a.y)
                    ctx.lineTo(i.b.x, i.b.y)
                    ctx.stroke()
                    ctx.setLineDash([])
                    for (const [start, end] of i.doors) {
                        const a = at(i, start),
                            b = at(i, end)
                        ctx.beginPath()
                        ctx.moveTo(a.x, a.y)
                        ctx.lineTo(b.x, b.y)
                        ctx.lineWidth = 7 / z
                        ctx.strokeStyle = "#fde68a"
                        ctx.stroke()
                    }
                }
                if (visible.issues) {
                    ctx.beginPath()
                    ctx.arc(p.x, p.y, (i === selected ? 15 : 9) / z, 0, Math.PI * 2)
                    ctx.stroke()
                    ctx.fillStyle = "white"
                    ctx.font = `bold ${15 / z}px sans-serif`
                    ctx.fillText("!", p.x - 2 / z, p.y + 5 / z)
                }
            }
            if (visible.lights)
                for (const l of c.lights) {
                    ctx.fillStyle = "#ffe376"
                    ctx.beginPath()
                    ctx.arc(l.x, l.y, 6 / z, 0, Math.PI * 2)
                    ctx.fill()
                    ctx.strokeStyle = "#ffe37688"
                    ctx.beginPath()
                    ctx.arc(l.x, l.y, l.range * d.grid.size, 0, Math.PI * 2)
                    ctx.stroke()
                }
            if (test && token) {
                ctx.fillStyle = blocked ? "#ef4444" : "#34d399"
                ctx.beginPath()
                ctx.arc(token.x, token.y, (size * d.grid.size) / 2, 0, Math.PI * 2)
                ctx.fill()
            }
            ctx.restore()
        })
        const remove = test
            ? ctrl.addTool({
                  start: (p) => {
                      const r = (size * d.grid.size) / 2
                      const hit =
                          p.x < r ||
                          p.y < r ||
                          p.x > d.width - r ||
                          p.y > d.height - r ||
                          (!!token &&
                              sweepToken(
                                  { position: token, size: { width: size, height: size }, rotation: 0, circle: true },
                                  token,
                                  p,
                                  d.grid.size,
                                  resolveBlockingSegments(preview),
                              ))
                      block(hit)
                      if (!hit) place(p)
                      return true
                  },
                  move() {},
                  finish() {},
                  cancel() {},
              })
            : undefined
        return () => {
            off()
            overlay()
            remove?.()
        }
    })
    return (
        <>
            <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Ferramentas do mapa">
                <div className="flex flex-wrap gap-1 rounded-xl border bg-muted/20 p-1" role="group" aria-label="Visão">
                <Button size="sm" variant="ghost" aria-expanded={panel} onClick={() => show(!panel)}>
                    <Layers className="h-3.5 w-3.5" aria-hidden /> Camadas
                    <ChevronDown className={`h-3 w-3 transition-transform ${panel ? "rotate-180" : ""}`} aria-hidden />
                </Button>
                <Button size="sm" variant="ghost" onClick={() => solo(!original)}>
                    {original ? "Ver sobreposição" : "Só imagem"}
                </Button>
                {d.accepted && (
                    <Button size="sm" variant="ghost" onClick={() => compare(!accepted)}>
                        {accepted ? "Ver candidata" : "Ver aceita"}
                    </Button>
                )}
                </div>
                <div className="flex flex-wrap gap-1 rounded-xl border bg-muted/20 p-1" role="group" aria-label="Edição">
                <Button size="sm" disabled={accepted || test || original || !visible.walls} onClick={() => tool(!edit)}>
                    {edit ? "Fechar ferramentas" : "Editar paredes"}
                </Button>
                <Button
                    size="sm"
                    onClick={() => {
                        play(!test)
                        place(undefined)
                        doors([])
                    }}
                >
                    {test ? "Encerrar teste" : "Testar passagem"}
                </Button>
                <Button size="sm" disabled={!index || accepted} onClick={() => move(index - 1)}>
                    Desfazer
                </Button>
                <Button size="sm" disabled={index + 1 === stack.length || accepted} onClick={() => move(index + 1)}>
                    Refazer
                </Button>
                {!!index && (
                    <Button
                        disabled={w.busy || accepted}
                        onClick={() => w.edit(d, { graph: g, lights: c.lights, resolved: c.resolved }, () => dirty(false))}
                    >
                        Guardar ajustes
                    </Button>
                )}
                </div>
            </div>
            <div className="flex min-h-80 flex-1 flex-col gap-2 md:flex-row">
                <div className="relative flex min-h-64 min-w-0 flex-1">
                    <SceneViewport
                        retained={camera}
                        map={{ width: d.width, height: d.height, image, grid: { ...d.grid, enabled: visible.grid && !original } }}
                        onControl={set}
                        onReady={loaded}
                    />
                    {/* Na falha de leitura, a camada sai para o aviso e o "Tentar novamente" da viewport ficarem visíveis. */}
                    {!ctrl &&
                        !failed &&
                        (placeholder && placeholder !== image ? (
                            <img
                                src={placeholder}
                                alt="Prévia anterior"
                                data-testid="battlemap-previous-preview"
                                className="pointer-events-none absolute inset-0 size-full rounded-xl bg-slate-950 object-contain"
                            />
                        ) : (
                            <Skeleton className="pointer-events-none absolute inset-0 rounded-xl" data-testid="battlemap-preview-loading" />
                        ))}
                    {ctrl && (
                        <BarrierTools
                            geometryOnly
                            control={ctrl}
                            view={{
                                stamp: `${index}:${g.walls.length}:${g.doors.length}`,
                                enabled: g.enabled,
                                doors: portals(g),
                                graph: g,
                            }}
                            grid={d.grid}
                            active={editing}
                            available={editing}
                            disabled={w.busy}
                            exit={() => tool(false)}
                            items={[]}
                            selection={[]}
                            send={(cmd) => {
                                if (cmd.action === "replace") change({ ...c, graph: cmd.graph })
                            }}
                            undo={index ? "yes" : undefined}
                            redo={index + 1 < stack.length ? "yes" : undefined}
                            history={(op) => move(Math.max(0, Math.min(stack.length - 1, index + (op === "undo" ? -1 : 1))))}
                        />
                    )}
                </div>
                {panel && (
                    <aside aria-label="Camadas e pendências" className="max-h-72 space-y-3 overflow-auto rounded-xl border bg-muted/20 p-3 text-sm md:max-h-none md:w-72">
                        <p>
                            {d.grid.size} px · {d.grid.distance} {d.grid.unit}/célula · {g.walls.length} paredes · {g.doors.length} portas
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                            {(Object.keys(layers) as (keyof typeof layers)[]).map((k) => (
                                <label key={k} className="flex items-center gap-1">
                                    <Checkbox checked={visible[k]} onCheckedChange={() => toggle({ ...visible, [k]: !visible[k] })} />
                                    {layers[k]}
                                </label>
                            ))}
                        </div>
                        <div className="space-y-1">
                            <span id="battlemap-opacity">Opacidade da sobreposição · {Math.round(opacity * 100)}%</span>
                            <Slider
                                aria-labelledby="battlemap-opacity"
                                min={0}
                                max={1}
                                step={0.05}
                                value={opacity}
                                onChange={fade}
                                formatValue={(v) => `${Math.round(v * 100)}%`}
                            />
                        </div>
                        <p>Contínua: parede · Pontilhada: sugestão · Faixa amarela: vão sugerido · !: revisar.</p>
                        {test && (
                            <section className="space-y-2">
                                <p>Clique para posicionar e depois para mover. {blocked ? "Passagem bloqueada." : ""}</p>
                                <label>
                                    Tamanho em células
                                    <Input
                                        type="number"
                                        min={1}
                                        max={10}
                                        value={size}
                                        onChange={(e) => {
                                            resize(Math.max(1, Math.min(10, +e.target.value)))
                                            place(undefined)
                                        }}
                                    />
                                </label>
                                <Button size="sm" onClick={() => place(undefined)}>
                                    Reposicionar
                                </Button>
                                {preview.doors.map((o, n) => (
                                    <Button
                                        size="sm"
                                        key={o.id}
                                        onClick={() => doors(open.includes(o.id) ? open.filter((k) => k !== o.id) : [...open, o.id])}
                                    >
                                        {o.open ? "Fechar" : "Abrir"} porta {n + 1}
                                    </Button>
                                ))}
                            </section>
                        )}
                        {selected && (
                            <section className="space-y-2">
                                <strong>{items.length} pendente(s)</strong>
                                <p>
                                    {selected.message} ·{" "}
                                    {((length(diff(selected.a, selected.b)) / d.grid.size) * d.grid.distance).toFixed(1)} {d.grid.unit}
                                </p>
                                <Button size="sm" onClick={() => center(issue - 1)}>
                                    Anterior
                                </Button>
                                <Button size="sm" onClick={() => center(issue)}>
                                    Localizar
                                </Button>
                                <Button size="sm" onClick={() => center(issue + 1)}>
                                    Próxima
                                </Button>
                                {!accepted && (
                                    <>
                                        {selected.doors && (
                                            <Button
                                                size="sm"
                                                onClick={() => {
                                                    const next = decide(c, selected, true)
                                                    if (!selected.target) return change(next)
                                                    ask(confirmations.replaceWall(matchDoors(c, selected).removed), (o) => {
                                                        change(next)
                                                        o.onSuccess()
                                                    })
                                                }}
                                            >
                                                Aceitar sugestão
                                            </Button>
                                        )}
                                        <Button size="sm" onClick={() => change(decide(c, selected, false))}>
                                            Manter e marcar revisada
                                        </Button>
                                    </>
                                )}
                            </section>
                        )}
                        {spots.map((r, n) => (
                            <Button key={n} variant="ghost" size="sm" onClick={() => ctrl?.centerOn(gridToWorld(d.grid, r.at))}>
                                {r.name}
                            </Button>
                        ))}
                        {c.lights.map((l, n) => (
                            <div key={n}>
                                <Button variant="ghost" onClick={() => ctrl?.centerOn(l)}>
                                    {l.description}
                                </Button>
                                <label>
                                    Finalidade e intensidade
                                    <Input
                                        maxLength={120}
                                        value={l.description}
                                        onChange={(e) =>
                                            change({
                                                ...c,
                                                lights: c.lights.map((o) => (o === l ? { ...o, description: e.target.value } : o)),
                                            })
                                        }
                                    />
                                </label>
                                <div className="grid grid-cols-2 gap-2">
                                    {(["x", "y"] as const).map((axis) => (
                                        <label key={axis}>
                                            {axis.toUpperCase()} (px)
                                            <Input
                                                type="number"
                                                value={l[axis]}
                                                onChange={(e) =>
                                                    change({
                                                        ...c,
                                                        lights: c.lights.map((o) => (o === l ? { ...o, [axis]: +e.target.value } : o)),
                                                    })
                                                }
                                            />
                                        </label>
                                    ))}
                                </div>
                                <label>
                                    Alcance em células
                                    <Input
                                        type="number"
                                        value={l.range}
                                        onChange={(e) =>
                                            change({ ...c, lights: c.lights.map((o) => (o === l ? { ...o, range: +e.target.value } : o)) })
                                        }
                                    />
                                </label>
                                <Button variant="ghost" onClick={() => change({ ...c, lights: c.lights.filter((o) => o !== l) })}>
                                    Descartar luz
                                </Button>
                            </div>
                        ))}
                    </aside>
                )}
            </div>
        </>
    )
}
