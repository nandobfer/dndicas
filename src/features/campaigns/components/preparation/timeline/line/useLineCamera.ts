"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { useReducedMotion } from "framer-motion"
import type { CampaignLine } from "../../../../plan/line"
import { clampLine, fitLine, followLine, frameLine, lineExtent, linePlace, resizeLine, revealLine, tweenLine, zoomLine, type LineFrame, type LineViewport } from "../../../../plan/line-camera"

const FOCUS_MS = 300
const REVEAL_MS = 160
/** Folga da borda para um item aberto: só o que está mesmo coberto ou fora da tela faz a câmera andar. */
const COVERED = 24
const NOW_SCALE = 16

/** O trecho que estava na tela, com o desenho e o espaço de então: é o que se lembra ao trocar de modo. */
export interface LineCamera {
    view: LineViewport
    line: CampaignLine
    frame: LineFrame
    /** Último item aberto: um item criado agora ainda não tem lugar anterior para a câmera seguir. */
    focus: string | null
    /** Onde o mestre deixou a linha antes de abrir o painel, com a tela de então: fechar volta aqui. Navegar o troca. */
    home: { view: LineViewport; frame: LineFrame } | null
}
type Change = (camera: LineCamera) => LineViewport

const same = (a: LineViewport, b: LineViewport, room = 1) => Math.abs(a.x - b.x) < room && Math.abs(a.y - b.y) < room && a.scale === b.scale
/** Um arraste lento anda menos de um pixel por vez, e ainda é o mestre navegando. */
const STILL = 1e-3
const resized = (before: LineFrame, after: LineFrame) => before.width !== after.width || before.height !== after.height

function adjust(camera: LineCamera, line: CampaignLine, frame: LineFrame, selected: string | null, cursor: string | null): LineCamera {
    const { frame: old } = camera
    let { view } = camera
    let home = camera.home ?? (selected ? { view, frame: old } : null)
    if (camera.line !== line) {
        const focus = [selected, camera.focus, cursor]
        view = followLine(view, camera.line, line, old, focus)
        home = home && { ...home, view: followLine(home.view, camera.line, line, home.frame, focus) }
    }
    if (resized(old, frame)) view = resizeLine(view, old, frame, lineExtent(line))
    return { view, line, frame, focus: selected ?? camera.focus, home }
}

/**
 * A câmera da Linha. Explorar e editar não a movem: abrir um item só desloca o necessário para ele não ficar sob o painel, e
 * fechar desfaz isso, a menos que o mestre tenha navegado no meio-tempo.
 */
export function useLineCamera({ line, size, right, selected, cursor, memory, memoryKey }: { line: CampaignLine; /** Nulo até a tela ter tamanho. */ size: { width: number; height: number } | null; right: number; selected: string | null; cursor: string | null; memory: Map<string, LineCamera>; memoryKey: string }) {
    const still = useReducedMotion()
    const [camera, setCamera] = useState<LineCamera | null>(null)
    let now = camera
    if (size) {
        const current = now && now.line === line && now.frame.width === size.width && now.frame.height === size.height && now.frame.right === right && (!selected || (now.focus === selected && now.home))
        if (!current) {
            const frame = { ...size, right }
            const before = now ?? memory.get(memoryKey)
            now = before ? adjust(before, line, frame, selected, cursor) : { view: fitLine(lineExtent(line), frame), line, frame, focus: selected, home: null }
            setCamera(now)
        }
    }
    const live = useRef(now)
    useLayoutEffect(() => {
        live.current = now
        if (now) memory.set(memoryKey, now)
    }, [now, memory, memoryKey])

    const running = useRef(0)
    const stop = useCallback(() => cancelAnimationFrame(running.current), [])
    useEffect(() => stop, [stop, line, size])
    /** O item aberto que a câmera mantém à vista, até o mestre navegar. */
    const holding = useRef<string | null>(null)
    /** `own`: a câmera se ajusta sozinha. Senão é o mestre navegando, e o trecho de antes do painel deixa de valer. */
    const move = useCallback(
        (change: Change, duration = 0, own = false) => {
            stop()
            const start = live.current
            if (!start) return
            const [from, to] = [start.view, change(start)]
            if (!own && !same(from, to, STILL)) holding.current = null
            const put = (before: LineCamera, view: LineViewport): LineCamera => ({ ...before, view, home: own || same(before.view, view, STILL) ? before.home : null })
            if (!duration || still) return setCamera((before) => before && put(before, change(before)))
            let began: number | null = null
            const step = (time: number) => {
                began ??= time
                const progress = (time - began) / duration
                setCamera((before) => before && put(before, tweenLine(from, to, progress)))
                if (progress < 1) running.current = requestAnimationFrame(step)
            }
            running.current = requestAnimationFrame(step)
        },
        [still, stop],
    )

    const pan = useCallback((dx: number, dy: number) => move(({ view, line, frame }) => clampLine({ ...view, x: view.x + dx, y: view.y + dy }, lineExtent(line), frame)), [move])
    /** Sem `at`, em pixels da tela, aproxima pelo meio do espaço livre. */
    const zoom = useCallback((factor: number, at?: { x: number; y: number } | null, animated = false) => move(({ view, line, frame }) => zoomLine(view, factor, at ?? { x: (frame.width - frame.right) / 2, y: frame.height / 2 }, lineExtent(line), frame), animated ? REVEAL_MS : 0), [move])
    const fit = useCallback((animated = true) => move(({ line, frame }) => fitLine(lineExtent(line), frame), animated ? FOCUS_MS : 0), [move])
    const reveal = useCallback((id: string) => move(({ view, line, frame }) => {
        const place = linePlace(line, id)
        return place ? revealLine(view, place, lineExtent(line), frame) : view
    }, REVEAL_MS), [move])
    const center = useCallback((id: string) => move(({ view, line, frame }) => {
        const place = linePlace(line, id)
        return place ? frameLine(place.x, place.x, place.lane, lineExtent(line), frame, Math.max(view.scale, NOW_SCALE)) : view
    }, FOCUS_MS), [move])
    const frameItems = useCallback((ids: readonly string[]) => move(({ view, line, frame }) => {
        const places = ids.flatMap((id) => linePlace(line, id) ?? [])
        if (!places.length) return view
        const [columns, rows] = [places.map((place) => place.x), places.map((place) => place.lane)]
        return frameLine(Math.min(...columns), Math.max(...columns), (Math.min(...rows) + Math.max(...rows)) / 2, lineExtent(line), frame)
    }, FOCUS_MS), [move])

    const settle = useCallback(
        (id: string | null) => {
            const at = live.current
            if (!at) return
            const extent = lineExtent(at.line)
            const place = linePlace(at.line, id)
            let to = at.view
            if (place) to = revealLine(at.view, place, extent, at.frame, COVERED)
            else if (!id) {
                // Sem o painel as margens são outras: a linha volta a elas mesmo que não haja o que desfazer.
                const { view, frame } = at.home ?? at
                to = clampLine(resized(frame, at.frame) ? resizeLine(view, frame, at.frame, extent) : view, extent, at.frame)
            }
            if (!same(to, at.view)) move(() => to, REVEAL_MS, true)
        },
        [move],
    )
    const ready = now !== null
    useEffect(() => {
        holding.current = selected
        if (ready) settle(selected)
    }, [ready, selected, right, settle])
    // Em tela estreita o painel muda a altura da linha, e a medida nova só chega depois de ele abrir ou fechar.
    useEffect(() => {
        if (!selected || holding.current === selected) settle(selected)
    }, [size, selected, settle])
    // Uma resposta do servidor interrompe a volta ao trecho: ela recomeça no plano novo.
    useEffect(() => {
        if (!selected) settle(null)
    }, [line, selected, settle])

    return { camera: now, pan, zoom, fit, reveal, center, frameItems, stop }
}
