"use client"

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Eye, Footprints, Loader2, Maximize, TriangleAlert } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { apiErrorMessage } from "@/lib/api"
import { sweepToken } from "../../../barriers/collision"
import { useScenePreview } from "../../../hooks/useScenePreview"
import type { Camera, Point } from "../../../maps/geometry"
import type { LinkedSceneDto, ScenePreviewDto } from "../../../scene-prep/dto"
import type { PreviewInput } from "../../../scene-prep/schema"
import { decodeWalls, solidWalls } from "../../../vision/scene"
import { mountVision } from "../../../vision/renderer"
import { MapViewport, type Control } from "../../maps/MapViewport"

const POINT = "ponto"
/** Referência fixa: o mapa remonta quando estas funções mudam. */
const still = () => undefined
const TOOLS = [
    { value: "eye", label: "Mudar o ponto" },
    { value: "walk", label: "Testar passagem" },
] as const

/**
 * A cena em preparação como um jogador a veria (DND-136). A visão vem calculada do servidor, só com o que ele pode ver; o ponto
 * escolhido serve para testar e não é gravado.
 */
export function ScenePreview({ campaignId, scene, center }: { campaignId: string; scene: LinkedSceneDto; center: { width: number; height: number } }) {
    const [eye, look] = useState<PreviewInput>({ x: Math.round(center.width / 2), y: Math.round(center.height / 2) })
    const query = useScenePreview(campaignId, scene, eye)
    const { data } = query
    if (!data)
        return query.isError ? (
            <ErrorState card size="sm" title="Não foi possível montar a prévia." description={apiErrorMessage(query.error, "Tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
        ) : (
            <div role="status" aria-label="Montando a prévia" className="h-[50dvh] animate-pulse rounded-xl bg-white/5 motion-reduce:animate-none" />
        )
    return (
        <section aria-label="Cena como jogador" data-testid="scene-preview" className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
                <Eye className="size-4 text-primary" aria-hidden />
                <Select value={"memberId" in eye ? eye.memberId : POINT} onValueChange={(value) => look(value === POINT ? { x: Math.round(data.map.width / 2), y: Math.round(data.map.height / 2) } : { memberId: value })}>
                    <SelectTrigger aria-label="Ver como" className="h-9 w-60 max-w-full">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value={POINT}>Ponto de teste</SelectItem>
                        {data.members.map((member) => (
                            <SelectItem key={member.id} value={member.id}>
                                {member.name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                {query.isFetching && <Loader2 className="size-4 animate-spin text-white/50 motion-reduce:animate-none" aria-label="Calculando a visão" />}
            </div>
            {query.isError && (
                <p role="alert" className="text-sm text-amber-200">
                    {apiErrorMessage(query.error, "Não foi possível atualizar a prévia.")}
                </p>
            )}
            <Stage key={`${data.map.image}:${data.revision}`} data={data} eye={eye} look={look} />
            {"memberId" in eye && data.vision.empty && <p className="text-sm text-amber-200">Este jogador não tem um personagem que enxergue nesta cena. Escolha o ponto de teste.</p>}
            <p className="text-xs text-white/60">A luz e a visão são as da mesa. Nada do que você testa aqui é gravado nem aparece para os jogadores.</p>
            {data.exposure !== "players" && (
                <p className="flex items-start gap-2 text-xs text-amber-200">
                    <TriangleAlert className="size-4 shrink-0" aria-hidden /> {data.exposure === "master" ? "Este mapa está marcado como “Só mestre”: ativar a cena pede a sua confirmação." : "Ninguém conferiu se há segredos impressos neste mapa."}
                </p>
            )}
        </section>
    )
}

function Stage({ data, eye, look }: { data: ScenePreviewDto; eye: PreviewInput; look: (eye: PreviewInput) => void }) {
    const { map, items, vision, doors } = data
    const control = useRef<Control | null>(null),
        camera = useRef<Camera | null>(null),
        zoom = useRef<HTMLButtonElement>(null),
        coords = useRef<HTMLSpanElement>(null)
    const [mounted, mount] = useState<Control | null>(null)
    const [tool, setTool] = useState<"eye" | "walk">("eye")
    /** Teste de passagem: de onde saiu, até onde foi pedido e se havia parede. */
    const [walk, setWalk] = useState<{ from: Point; to: Point | null; blocked: boolean } | null>(null)
    const listed = useRef(items)
    useLayoutEffect(() => void (listed.current = items), [items])
    const preview = useMemo(() => ({ ...map, video: undefined }), [map])
    const segments = useMemo(() => decodeWalls(solidWalls(vision)), [vision])

    const { width, height, grid } = map
    const seen = useRef<ReturnType<typeof mountVision> | null>(null)
    useEffect(() => {
        if (!mounted) return
        const mountedVision = mountVision(mounted, undefined, grid, width, height, () => listed.current, null)
        seen.current = mountedVision
        return () => {
            seen.current = null
            mountedVision.destroy()
        }
    }, [mounted, grid, width, height])
    useEffect(() => seen.current?.update(vision), [mounted, vision])

    useLayoutEffect(() => {
        if (!mounted) return
        const cell = grid.size
        const offTokens = mounted.register("tokens", (ctx, frame) => {
            const z = frame.camera.zoom
            ctx.save()
            ctx.lineWidth = 4 / z
            ctx.strokeStyle = "#fde68a"
            for (const door of doors) {
                ctx.setLineDash(door.open ? [8 / z, 6 / z] : [])
                ctx.beginPath()
                ctx.moveTo(door.a.x, door.a.y)
                ctx.lineTo(door.b.x, door.b.y)
                ctx.stroke()
            }
            ctx.setLineDash([])
            ctx.textAlign = "center"
            ctx.font = `600 ${13 / z}px sans-serif`
            for (const token of items) {
                const radius = (Math.min(token.size.width, token.size.height) * cell) / 2
                ctx.beginPath()
                ctx.arc(token.position.x, token.position.y, radius, 0, Math.PI * 2)
                ctx.fillStyle = "#18181bcc"
                ctx.fill()
                ctx.strokeStyle = token.color
                ctx.stroke()
                ctx.fillStyle = "#fff"
                ctx.fillText(token.name, token.position.x, token.position.y + radius + 16 / z)
            }
            ctx.restore()
        })
        const offEye = mounted.register("self", (ctx, frame) => {
            const z = frame.camera.zoom
            ctx.save()
            ctx.lineWidth = 3 / z
            if ("x" in eye) {
                ctx.strokeStyle = "#38bdf8"
                ctx.beginPath()
                ctx.arc(eye.x, eye.y, 9 / z, 0, Math.PI * 2)
                ctx.stroke()
            }
            if (walk) {
                ctx.strokeStyle = ctx.fillStyle = walk.blocked ? "#ef4444" : "#34d399"
                ctx.beginPath()
                ctx.arc(walk.from.x, walk.from.y, cell / 2, 0, Math.PI * 2)
                ctx.stroke()
                if (walk.to) {
                    ctx.beginPath()
                    ctx.moveTo(walk.from.x, walk.from.y)
                    ctx.lineTo(walk.to.x, walk.to.y)
                    ctx.stroke()
                }
            }
            ctx.restore()
        })
        const offTool = mounted.addTool({
            start: (at) => {
                if (at.x < 0 || at.y < 0 || at.x > width || at.y > height) return true
                if (tool === "eye") look({ x: Math.round(at.x), y: Math.round(at.y) })
                else
                    setWalk((now) => {
                        if (!now) return { from: at, to: null, blocked: false }
                        const from = now.to && !now.blocked ? now.to : now.from
                        return { from, to: at, blocked: !!sweepToken({ position: from, size: { width: 1, height: 1 }, rotation: 0, circle: true }, from, at, cell, segments) }
                    })
                return true
            },
            move() {},
            finish() {},
            cancel() {},
        })
        mounted.invalidate()
        return () => {
            offTokens()
            offEye()
            offTool()
        }
    }, [mounted, items, doors, eye, walk, tool, look, segments, grid, width, height])

    return (
        <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
                <OptionTabs
                    aria-label="O que o toque no mapa faz"
                    size="sm"
                    options={TOOLS}
                    value={tool}
                    onChange={(next) => {
                        setTool(next)
                        setWalk(null)
                    }}
                />
                <Button size="sm" variant="ghost" onClick={() => control.current?.fit()}>
                    <Maximize aria-hidden /> Ajustar
                </Button>
                <Button ref={zoom} size="sm" variant="ghost" aria-label="Zoom de 100%" onClick={() => control.current?.zoom(0)} />
                <span ref={coords} className="ml-auto text-xs tabular-nums text-white/50" />
            </div>
            <div className="relative flex h-[50dvh] min-h-64 flex-col overflow-hidden rounded-xl border border-white/10 bg-black">
                <MapViewport map={preview} tool="select" grid={grid} change={still} control={control} camera={camera} zoom={zoom} coords={coords} onControl={mount} ready={still} veiled />
            </div>
            {tool === "walk" && (
                <p role="status" className="flex items-center gap-2 text-sm text-white/75">
                    <Footprints className="size-4 shrink-0" aria-hidden />
                    {!walk ? "Toque onde o personagem está." : !walk.to ? "Agora toque aonde ele quer ir." : walk.blocked ? "Uma parede ou porta fechada bloqueia o caminho." : "Passagem livre para uma criatura média."}
                </p>
            )}
        </div>
    )
}
