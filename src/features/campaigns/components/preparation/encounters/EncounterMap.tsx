"use client"

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { MapPinned, Maximize, Trash2, Wand2, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { EmptyState } from "@/components/ui/empty-state"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { randomId } from "@/lib/random-id"
import { cn } from "@/lib/utils"
import { areaBetween, drawAreas } from "../../../encounters/areas"
import { AREA_COLORS, AREA_KINDS, AREA_LABELS, ENCOUNTER_LIMITS, type AreaKind } from "../../../encounters/constants"
import type { EncounterSceneDto } from "../../../encounters/dto"
import { centerOf, isProblem, spread } from "../../../encounters/placement"
import type { Area } from "../../../encounters/schema"
import type { Camera, Point } from "../../../maps/geometry"
import { snapTokenPosition } from "../../../tokens/geometry"
import { MapViewport, type Control } from "../../maps/MapViewport"
import { IssueList, Panel, SavedText, type PanelProps } from "./encounter-ui"

type Mode = "place" | AreaKind
const MODES: readonly { value: Mode; label: string }[] = [{ value: "place", label: "Posicionar" }, ...AREA_KINDS.map((value) => ({ value, label: AREA_LABELS[value] }))]
const NONE = "nenhuma"
/** Referência fixa: o mapa remonta quando estas funções mudam. */
const still = () => undefined

interface Marker {
    key: string
    name: string
    size: number
    hero: boolean
    waveId: string | null
    hidden: boolean
    position: Point | null
}

export function EncounterMap({ dto, actions, editable, running }: PanelProps & { running: boolean }) {
    const { scene, scenes, waves, areas, issues } = dto
    const markers = useMemo<Marker[]>(
        () => [
            ...dto.heroes.filter((hero) => !hero.out).map((hero) => ({ key: hero.characterId, name: hero.name, size: hero.size, hero: true, waveId: null, hidden: false, position: hero.position })),
            ...dto.units.filter((unit) => unit.listed && !unit.out).map((unit) => ({ key: unit.key, name: dto.units.some((other) => other.castId === unit.castId && other.key !== unit.key) ? `${unit.name} ${unit.slot}` : unit.name, size: unit.size, hero: false, waveId: unit.waveId, hidden: unit.hidden, position: unit.position })),
        ],
        [dto.heroes, dto.units],
    )
    const problems = useMemo(() => new Set(issues.filter(isProblem).map(({ key }) => key)), [issues])
    const picker = (
        <Select value={scene?.id ?? NONE} disabled={!editable || running} onValueChange={(value) => void actions.edit({ type: "scene", sceneId: value === NONE ? null : value })}>
            <SelectTrigger aria-label="Cena do encontro" className="w-64 max-w-full">
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value={NONE}>Nenhuma cena</SelectItem>
                {scenes.map((row) => (
                    <SelectItem key={row.id} value={row.id}>
                        {[row.name, row.open && "na mesa", row.linked && "desta cena do roteiro"].filter(Boolean).join(" · ")}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
    return (
        <div className="space-y-4">
            <Panel title="Cena do encontro" aside={picker}>
                {dto.lost && <p className="text-sm text-amber-200">A cena escolhida foi excluída. Escolha outra: as posições continuam guardadas.</p>}
                {running && <p className="text-sm text-white/70">O encontro está em jogo. O que você mudar aqui vale para quem ainda não entrou; quem já está na mesa se move por lá.</p>}
                {scene?.stale && (
                    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-sm text-amber-100">
                        <span className="mr-auto min-w-0">O mapa mudou depois que as posições foram marcadas. Confira se elas ainda fazem sentido.</span>
                        <Button size="sm" variant="outline" disabled={!editable} onClick={() => void actions.edit({ type: "checked" })}>
                            Já conferi
                        </Button>
                    </div>
                )}
                {!scene && !scenes.length && <EmptyState size="sm" icon={MapPinned} title="Nenhuma cena com mapa" description="Prepare uma cena da mesa para posicionar o encontro." />}
            </Panel>
            {scene && (
                <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
                    <Stage key={`${scene.id}:${scene.image}`} scene={scene} markers={markers} areas={areas} entries={new Map(waves.map((wave) => [wave.id, wave.entryId]))} actions={actions} editable={editable} problems={problems} />
                    <div className="min-w-0 space-y-4">
                        <Panel title="Conferência">
                            {issues.length ? <IssueList issues={issues} label="Conferência das posições" /> : <p className="text-sm text-white/60">{markers.some(({ position }) => position) ? "Nenhum problema encontrado nas posições." : "Posicione alguém para conferir."}</p>}
                        </Panel>
                        <Panel title="Áreas">
                            {areas.length ? (
                                <ul className="space-y-3">
                                    {areas.map((area) => (
                                        <AreaRow key={area.id} area={area} actions={actions} editable={editable} used={waves.find((wave) => wave.entryId === area.id)?.name} />
                                    ))}
                                </ul>
                            ) : (
                                <p className="text-sm text-white/60">Escolha um tipo de área acima do mapa e arraste para marcar.</p>
                            )}
                            <p className="text-xs text-white/60">Só você vê as áreas. Elas não mudam o movimento nem a visão na mesa.</p>
                        </Panel>
                    </div>
                </div>
            )}
        </div>
    )
}

function AreaRow({ area, actions, editable, used }: { area: Area; actions: PanelProps["actions"]; editable: boolean; used?: string }) {
    const name = area.name || AREA_LABELS[area.kind]
    return (
        <li className="space-y-2 rounded-xl border border-white/10 p-3">
            <div className="flex items-center gap-2 text-xs text-white/70">
                <span className="size-3 shrink-0 rounded-sm" style={{ backgroundColor: AREA_COLORS[area.kind] }} aria-hidden />
                <span className="mr-auto min-w-0 break-words">
                    {AREA_LABELS[area.kind]}
                    {used && `, usada por “${used}”`}
                </span>
                <Button size="icon" className="size-8" variant="ghost" aria-label={`Remover a área ${name}`} disabled={!editable} onClick={() => void actions.edit({ type: "area-remove", id: area.id })}>
                    <Trash2 aria-hidden />
                </Button>
            </div>
            <SavedText label="Nome" value={area.name} max={ENCOUNTER_LIMITS.name} disabled={!editable} onSave={(text) => actions.edit({ type: "area", area: { ...area, name: text } })} />
            <SavedText label="Anotação" multiline value={area.note} max={ENCOUNTER_LIMITS.text} disabled={!editable} onSave={(note) => actions.edit({ type: "area", area: { ...area, note } })} />
        </li>
    )
}

function Stage({ scene, markers, areas, entries, actions, editable, problems }: { scene: EncounterSceneDto; /** Entrada de cada reforço. */ entries: ReadonlyMap<string, string | null>; markers: readonly Marker[]; areas: readonly Area[]; actions: PanelProps["actions"]; editable: boolean; problems: ReadonlySet<string> }) {
    const control = useRef<Control | null>(null),
        camera = useRef<Camera | null>(null),
        zoom = useRef<HTMLButtonElement>(null),
        coords = useRef<HTMLSpanElement>(null)
    const [mounted, mount] = useState<Control | null>(null)
    const [mode, setMode] = useState<Mode>("place")
    const [picked, pick] = useState<string | null>(null)
    /** Posições soltas no mapa que o servidor ainda não devolveu. */
    const [moved, move] = useState<Readonly<Record<string, Point | null>>>({})
    /** O gesto em curso, desenhado sem passar pelo React. */
    const gesture = useRef<{ key: string; position: Point } | { from: Point; to: Point } | null>(null)
    const { grid, width, height, image } = scene
    const preview = useMemo(() => ({ width, height, image, grid }), [width, height, image, grid])
    const rows = useMemo(() => markers.map((row) => (row.key in moved ? { ...row, position: moved[row.key]! } : row)), [markers, moved])
    const missing = rows.filter((row) => !row.position)
    const chosen = rows.find((row) => row.key === picked)

    const place = async (items: { key: string; position: Point | null }[]) => {
        move((now) => ({ ...now, ...Object.fromEntries(items.map(({ key, position }) => [key, position])) }))
        await actions.edit({ type: "positions", items })
        // Com sucesso o servidor já trouxe a posição; com erro, volta a de antes.
        move((now) => Object.fromEntries(Object.entries(now).filter(([key, value]) => items.every((item) => item.key !== key || item.position !== value))))
    }
    const latest = useRef({ place, rows, picked })
    useLayoutEffect(() => void (latest.current = { place, rows, picked }))
    const { edit } = actions
    const editArea = useRef(edit)
    useLayoutEffect(() => void (editArea.current = edit), [edit])

    useLayoutEffect(() => {
        if (!mounted) return
        const offAreas = mounted.register("objects", (ctx, frame) => {
            const now = gesture.current
            drawAreas(ctx, frame.camera.zoom, areas)
            if (now && "from" in now && mode !== "place") drawAreas(ctx, frame.camera.zoom, [{ kind: mode, name: "", ...areaBetween(now.from, now.to, { width, height }) }])
        })
        const offMarkers = mounted.register("tokens", (ctx, frame) => {
            const z = frame.camera.zoom
            const now = gesture.current
            ctx.save()
            ctx.textAlign = "center"
            ctx.font = `600 ${13 / z}px sans-serif`
            for (const row of rows) {
                const at = now && "key" in now && now.key === row.key ? now.position : row.position
                if (!at) continue
                const radius = (row.size * grid.size) / 2
                ctx.globalAlpha = row.hidden ? 0.6 : 1
                ctx.beginPath()
                ctx.arc(at.x, at.y, radius, 0, Math.PI * 2)
                ctx.fillStyle = row.hero ? "#0c4a6ecc" : row.waveId ? "#4c1d95cc" : "#7f1d1dcc"
                ctx.fill()
                ctx.lineWidth = (row.key === picked ? 5 : 2.5) / z
                ctx.strokeStyle = problems.has(row.key) ? "#ef4444" : row.key === picked ? "#fde68a" : "#fff"
                ctx.setLineDash(row.hidden ? [6 / z, 4 / z] : [])
                ctx.stroke()
                ctx.setLineDash([])
                ctx.globalAlpha = 1
                ctx.fillStyle = "#fff"
                ctx.fillText(row.name, at.x, at.y + radius + 15 / z)
            }
            ctx.restore()
        })
        mounted.invalidate()
        return () => {
            offAreas()
            offMarkers()
        }
    }, [mounted, areas, rows, picked, problems, mode, grid, width, height])

    useEffect(() => {
        if (!mounted || !editable) return
        const clear = () => {
            gesture.current = null
            mounted.invalidate()
        }
        const inside = (p: Point) => p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height
        const drop = (p: Point, size: number, free: boolean) => snapTokenPosition(grid, p, { width: size, height: size }, free)
        let offset: Point = { x: 0, y: 0 }
        return mounted.addTool({
            start(p) {
                if (mode !== "place") {
                    if (!inside(p)) return false
                    gesture.current = { from: p, to: p }
                    return true
                }
                const { rows: now, picked: key, place: send } = latest.current
                const hit = [...now].reverse().find(({ position, size }) => position && Math.hypot(position.x - p.x, position.y - p.y) <= (size * grid.size) / 2)
                if (hit) {
                    pick(hit.key)
                    offset = { x: hit.position!.x - p.x, y: hit.position!.y - p.y }
                    gesture.current = { key: hit.key, position: hit.position! }
                    return true
                }
                const waiting = now.find((row) => row.key === key && !row.position)
                if (!waiting || !inside(p)) return false
                void send([{ key: waiting.key, position: drop(p, waiting.size, false) }])
                pick(now.find((row) => !row.position && row.key !== waiting.key)?.key ?? null)
                return true
            },
            move(p) {
                const now = gesture.current
                if (!now) return
                gesture.current = "key" in now ? { ...now, position: { x: p.x + offset.x, y: p.y + offset.y } } : { ...now, to: p }
                mounted.invalidate()
            },
            finish(p, event) {
                const now = gesture.current
                clear()
                if (!now) return
                if ("key" in now) {
                    const row = latest.current.rows.find(({ key }) => key === now.key)
                    // Só um toque: escolhe sem mover.
                    if (!row?.position || (row.position.x === now.position.x && row.position.y === now.position.y)) return
                    const position = drop(now.position, row.size, event.shiftKey)
                    if (position.x !== row.position.x || position.y !== row.position.y) void latest.current.place([{ key: row.key, position }])
                    return
                }
                const box = areaBetween(now.from, p, { width, height })
                if (mode === "place" || box.width < grid.size / 4 || box.height < grid.size / 4) return
                void editArea.current({ type: "area", area: { id: randomId(), kind: mode, name: "", note: "", ...box } })
                setMode("place")
            },
            cancel: clear,
        })
    }, [mounted, editable, mode, grid, width, height])

    /** Cada um junto de quem entra com ele: o grupo na entrada marcada, o reforço na dele e os demais no centro. */
    const arrange = () => {
        const party = areas.find((area) => area.kind === "party")
        const groups = new Map<Area | undefined, Marker[]>()
        for (const row of missing) {
            const entry = row.hero ? party : areas.find((area) => area.id === entries.get(row.waveId ?? ""))
            groups.set(entry, [...(groups.get(entry) ?? []), row])
        }
        const items = [...groups].flatMap(([area, group]) => {
            const places = spread(group.map(({ size }) => size), scene, area ? centerOf(area) : { x: width / 2, y: height / 2 })
            return group.map(({ key }, i) => ({ key, position: places[i]! }))
        })
        void place(items)
    }
    return (
        <section aria-label="Mapa do encontro" className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
                {editable && <OptionTabs<Mode> aria-label="O que o arraste no mapa faz" size="sm" className="flex-wrap" options={MODES} value={mode} onChange={setMode} />}
                <Button size="sm" variant="ghost" onClick={() => control.current?.fit()}>
                    <Maximize aria-hidden /> Ajustar
                </Button>
                <Button ref={zoom} size="sm" variant="ghost" aria-label="Zoom de 100%" onClick={() => control.current?.zoom(0)} />
                <span ref={coords} className="ml-auto text-xs tabular-nums text-white/50" />
            </div>
            <div className="relative flex h-[60dvh] min-h-72 flex-col overflow-hidden rounded-xl border border-white/10 bg-black">
                <MapViewport map={preview} tool="select" grid={grid} change={still} control={control} camera={camera} zoom={zoom} coords={coords} onControl={mount} ready={still} />
            </div>
            {missing.length > 0 && (
                <div className="space-y-2 rounded-xl border border-white/10 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                        <p className="mr-auto text-sm text-white/75">Sem posição. Escolha um nome e toque no mapa.</p>
                        <Button size="sm" variant="outline" disabled={!editable || actions.busy} onClick={arrange}>
                            <Wand2 aria-hidden /> Distribuir todos
                        </Button>
                    </div>
                    <ul className="flex flex-wrap gap-1.5">
                        {missing.map((row) => (
                            <li key={row.key}>
                                <button type="button" aria-pressed={row.key === picked} disabled={!editable} onClick={() => { setMode("place"); pick(row.key === picked ? null : row.key) }} className={cn("rounded-full border px-2.5 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring", row.key === picked ? "border-primary bg-primary text-primary-foreground" : "border-white/20 text-white/80 hover:border-white/40")}>
                                    {row.name}
                                </button>
                            </li>
                        ))}
                    </ul>
                    <p className="text-xs text-white/60">Quem ficar sem posição entra junto à entrada do grupo ou do reforço, ou no meio do mapa. O lugar é conferido antes de confirmar.</p>
                </div>
            )}
            {chosen?.position && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="mr-auto">Escolhido: {chosen.name}. Arraste para mover; com Shift, fora da grade.</span>
                    <Button size="sm" variant="ghost" disabled={!editable} onClick={() => void place([{ key: chosen.key, position: null }])}>
                        <X aria-hidden /> Tirar do mapa
                    </Button>
                </div>
            )}
        </section>
    )
}
