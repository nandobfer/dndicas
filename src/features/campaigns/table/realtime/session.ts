import { createContext, useContext, useEffect, useMemo, useReducer, useState } from "react"
import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api"
import { isAxiosError } from "axios"
import type { Campaign } from "../../types"
import type { Board, Command } from "../../tokens/schema"
import type { Drawing } from "../../drawings/schema"
import type { Visual } from "../../tools/schema"
import type { Preview } from "../../server/token-realtime"
import type { DrawingResult } from "../../hooks/useCampaignDrawings"
import { add, type Point } from "../../maps/geometry"
import type { HocuspocusProvider } from "@hocuspocus/provider"
import type { IncomingVisual } from "../../hooks/useToolRealtime"
import type { DiceEvent } from "../../dice/schema"
import type { PlaybackEvent, PlaybackRequest, MapPlaybackView } from "../../maps/playback"
import type { SoundEvent, SoundRequest } from "../../sound/schema"
import { Assembly, mergeMemory, type Fragment } from "../../vision/reconciliation"
import { mergeScene, solidWalls, wallTest, type Glimpse, type SourceMove, type Wall } from "../../vision/scene"
import { Doc, applyUpdate } from "yjs"
import { MOVE_BLOCKED, MoveBlocked, isMoveBlockedResponse } from "../../barriers/blocked"
import type { TableSignals } from "../telemetry"
import { SYNC_RECHECK, syncHeaders } from "../../telemetry-catalog"
import { optedOut } from "@/features/telemetry/opt-out"
import { Unsettled } from "./unsettled"
import { CommandRefused, CONFIRM_WITHIN, UnconfirmedOperation } from "./errors"
import { glideFrames, gliding, type MovePreview } from "./motion"
import { FrameOrder } from "./ordering"

type Sample = Extract<Command, { action: "move" }> | import("../../tokens/schema").Transform | Visual
/** Tempo com a página oculta, em ms, a partir do qual o aparelho de toque renova a conexão ao voltar. */
export const STALE_AFTER = 15000
/** Prazo da sala para confirmar o acesso e a cena na volta. Sem resposta, a conexão é refeita. */
export const REVALIDATE_WITHIN = 5000
export { UnconfirmedOperation }
export { interpolate } from "./motion"

/** O servidor respondeu e a resposta é definitiva. Queda, prazo e 5xx podem não ter passado por ele. */
const answered = (error: unknown) => isAxiosError(error) && !!error.response && error.response.status < 500 && error.response.status !== 408

export async function postWithRecovery(kind: string, send: () => Promise<DrawingResult>, lookup: () => Promise<DrawingResult | undefined>) {
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            return await send()
        } catch (error) {
            if (isMoveBlockedResponse(error)) throw new MoveBlocked()
            if (answered(error)) throw error
            try {
                const confirmed = await lookup()
                if (confirmed) return confirmed
            } catch {
                break
            }
        }
    }
    throw new UnconfirmedOperation(`Confirmação pendente: ${kind}`)
}
/** Tempo máximo, em ms, com o quadro anterior retido à espera do Canvas. */
const HOLD = 1500
type Message = {
    chunk: string
    count: number
    delta: Point
    diceSince?: number
    proof?: string
    cursor: import("../editor/schema").Cursor
    type: string
    members: { id: string; member: string }[]
    member: string
    requestId: string
    session: string
    operation: string
    code?: string
    name?: string
    result: DrawingResult
    board: Board
    part: Board["items"]
    revision: number
    items: Preview["items"]
    gone?: string[]
    sources?: SourceMove[]
    first: boolean
    last: boolean
    sequence: number
    delivery?: number
    generation?: number
    visual: Visual
}
type Gesture = {
    answered: number
    truncated?: boolean
    requestId: string
    order: number
    seq: number
    session?: string
    value: Sample
    last: number
    dirty: boolean
    requested: number
    attempts: number
    as?: string
    /** Pontos do caminho já confirmados pela sala: os quadros seguintes levam só o restante. */
    acked?: number
    /** Recusas aplicadas: a sala descarta os quadros enviados antes de cada corte. */
    cuts?: number
}
/** Quadro com o caminho incremental: só os pontos a partir do último confirmado pela sala. */
export function framePayload(value: Sample, acked = 0, cut = 0) {
    if (!("path" in value) || !value.path) return { value }
    if (!acked || acked > value.path.length) return { cut, value }
    return { from: acked, cut, value: { ...value, path: value.path.slice(acked) } }
}
export class TableSession {
    private presented = false
    /** Lote entregue ao React e ainda não aplicado pelo Canvas. Até lá, vale tudo o que está na tela. */
    private awaiting?: { board: Board; since: number }
    /** Arrastes que estavam na tela quando o lote chegou. */
    private held: MovePreview[] = []
    /** Tokens e desenhos que só aparecem durante um arraste: vão direto ao Canvas, fora do quadro em cache. */
    glimpse?: Glimpse
    private nextGlimpse?: Glimpse
    private glimpseData = ""
    private clearMotion() {
        this.moves.clear()
        this.held = []
        this.awaiting = undefined
        this.glimpse = undefined
        this.nextGlimpse = undefined
        this.glimpseData = ""
    }
    private assembly = new Assembly()
    /** Ordem dos gestos alheios: um quadro atrasado não regride a posição nem ressuscita um gesto encerrado. */
    private readonly arrivals = new FrameOrder()
    private memory?: import("../../exploration/schema").Manifest
    /** Paredes, luzes e observadores já recebidos: a sala só reenvia o que muda. */
    private scenery: ReturnType<typeof mergeScene> = {}
    private visibleDrawings: Drawing[] = []
    private occupants = new Map<string, Board["items"][number]>()
    observing?: string
    switching = false
    presentation = 0
    observe(member?: string) {
        if (!this.ready || this.campaign.me.role !== "owner") return
        this.end()
        this.cancelCapture?.()
        this.switching = true
        this.presented = false
        this.clearMotion()
        this.observing = member
        this.presentation++
        this.memory = undefined
        this.scenery = {}
        this.occupants.clear()
        this.visibleDrawings = []
        this.indicators.clear()
        this.changed()
        this.send({ type: "observe", member })
    }
    private boardData = ""
    movement?: (delta?: Point, count?: number, obstructed?: boolean) => void
    dice?: (event: DiceEvent) => void
    combat?: (event: import("../../combat/schema").CombatEvent) => void
    checks?: (event: import("../../checks/schema").CheckEvent) => void
    indicators = new Map<string, import("../../combat/schema").ActorView>()
    admission = 0
    diceSince = 0
    provider?: HocuspocusProvider
    /** Medição da mesa. Nada do jogo depende dela. */
    signals?: TableSignals
    private onDropped?: () => void
    ready = false
    hidden = false
    members = new Map<string, string>()
    cursors = new Map<string, { point: Point; at: number; from: Point; name?: string }>()
    /** Token em nome do qual este participante age: um único token selecionado, congelado em cada pedido. */
    acting?: string
    setActing(id?: string | null) {
        this.acting = id ?? undefined
    }
    /** Autoria do último marcador local, ligada ao pedido que o criou e não à seleção atual. */
    private localAuthor?: { requestId: string; name?: string }
    /** Nome do marcador local; `…` enquanto a sala não confirma, nunca o nome da conta. */
    actingName() {
        return this.localAuthor ? (this.localAuthor.name ?? "…") : undefined
    }
    moves = new Map<string, { frame: MovePreview }>()
    visual?: (v?: IncomingVisual, member?: string) => void
    paint?: () => void
    /** Teste de parede do motor da mesa. Sem ele, vale o clássico. */
    private crossing?: (walls: Wall[] | undefined, voids: Wall[] | undefined, a: Point, b: Point) => boolean
    /** Posições dos arrastes alheios pelo motor da mesa. Sem ele, vale o clássico. */
    private glide: (frames: MovePreview[], now: number) => MovePreview[] = glideFrames
    bindCanvas(paint?: TableSession["paint"], movement?: TableSession["movement"], crossing?: TableSession["crossing"], glide = glideFrames) {
        this.paint = paint
        this.movement = movement
        this.crossing = crossing
        this.glide = glide
        this.drawn = undefined
        // Sem Canvas não há o que reter.
        if (!paint) this.settle()
    }
    bindSignals(signals?: TableSignals, onDropped?: () => void) {
        this.signals = signals
        this.onDropped = onDropped
    }
    updateDisplay(campaign: Campaign, hidden: boolean) {
        this.campaign = campaign
        this.hidden = hidden
        this.paint?.()
    }
    cancelCapture?: () => void
    finishVisual?: (operation: string, entry?: IncomingVisual) => void
    readonly confirmedDrawings = new Map<string, number>()
    private renderedRevision = 0
    confirmDrawing(operation: string, revision: number) {
        this.confirmedDrawings.set(operation, revision)
        if (revision <= this.renderedRevision) this.finishVisual?.(operation)
        // Guarde confirmações recentes para uma finalização entregue fora de ordem.
        if (this.confirmedDrawings.size > 512) this.confirmedDrawings.delete(this.confirmedDrawings.keys().next().value!)
    }
    drawingsRendered(revision: number) {
        const previous = this.renderedRevision
        this.renderedRevision = revision
        for (const [operation, confirmed] of this.confirmedDrawings)
            if (confirmed > previous && confirmed <= revision) this.finishVisual?.(operation)
    }
    /** `false`: recusa por colisão com parede; `null`: recusa comum; `undefined`: sem resposta. */
    pending = new Map<string, (result: DrawingResult | false | null | undefined) => void>()
    gesture?: Gesture
    order = 0
    lastCursor = 0
    drawingOperation?: string
    private boardParts: Board["items"] = []
    readonly base: string
    readonly key: unknown[]
    readonly drawingKey: unknown[]
    constructor(
        public campaign: Campaign,
        readonly sceneId: string,
        readonly version: number,
        readonly client: QueryClient,
        readonly changed: () => void,
    ) {
        const prefix = ["campaigns", campaign.me.userId, campaign.id]
        this.base = `/campaigns/${campaign.id}/table`
        this.key = [...prefix, "tokens", "table", sceneId, version]
        this.drawingKey = [...prefix, "drawings", "table", sceneId, version]
    }
    send(data: unknown) {
        this.provider?.sendStateless(JSON.stringify(data))
    }
    begin(value: Sample) {
        if (!this.ready) return
        this.end()
        const requestId = crypto.randomUUID(),
            order = ++this.order
        const as = this.acting
        this.gesture = { requestId, order, value, seq: 0, answered: 0, last: 0, dirty: true, requested: Date.now(), attempts: 1, as }
        // Toda reserva nova começa pendente: o nome vem só do `reserved` deste mesmo pedido.
        this.localAuthor = { requestId }
        this.send({ type: "reserve", requestId, order, ...(as ? { as } : {}) })
    }
    update(value: Sample) {
        if (!this.gesture) this.begin(value)
        else Object.assign(this.gesture, { value, dirty: true, truncated: false })
    }
    end() {
        const g = this.gesture
        this.gesture = undefined
        if (!g?.session) return
        const cancel = { type: "cancel", session: g.session, sequence: ++g.seq }
        if (this.dropping) this.dropping.cancel = cancel
        else this.send(cancel)
    }
    private dropping?: { cancel?: object }
    /**
     * A soltura da seleção mista grava por uma mutação, que só envia o comando depois de o gesto terminar.
     * A sala mantém o quadro até a gravação apenas se receber o comando antes do encerramento.
     */
    drop() {
        this.dropping ??= {}
        setTimeout(() => this.releaseDrop())
    }
    private releaseDrop() {
        const cancel = this.dropping?.cancel
        this.dropping = undefined
        if (cancel) this.send(cancel)
    }
    tick() {
        const g = this.gesture,
            now = Date.now()
        if (g && !g.session && now - g.requested >= 400 && g.attempts < 3) {
            this.send({ type: "reserve", requestId: g.requestId, order: g.order, ...(g.as ? { as: g.as } : {}) })
            g.attempts++
            g.requested = now
        }
        if (g?.session && !g.truncated && now - g.last >= (g.dirty ? 50 : 500)) {
            this.send({ type: "frame", session: g.session, sequence: ++g.seq, ...framePayload(g.value, g.acked, g.cuts) })
            g.last = now
            g.dirty = false
            if ("kind" in g.value && ["ping", "focus"].includes(g.value.kind)) this.gesture = undefined
        }
        for (const [id, m] of this.moves)
            if (now - m.frame.at > 1500) {
                this.moves.delete(id)
                this.paint?.()
            }
        for (const [id, c] of this.cursors)
            if (now - c.at > 3000) {
                this.cursors.delete(id)
                this.paint?.()
            }
        if (this.awaiting && now - this.awaiting.since > HOLD) this.settle()
    }
    frames() {
        // projected escolhe pela revisão que o Canvas já consegue desenhar.
        return [...this.held, ...Array.from(this.moves.values(), ({ frame }) => frame)]
    }
    /** Instante do quadro do Canvas em desenho: token e luz usam o mesmo. */
    private drawnAt = 0
    /** Chame no início de cada quadro. `true`: algum arraste alheio ainda não alcançou a posição recebida. */
    beginFrame(now = Date.now()) {
        this.drawnAt = now
        return this.frames().some((f) => gliding(f, now))
    }
    /** Última resposta de `motion`: as camadas do mesmo quadro usam a mesma lista. */
    private drawn?: { now: number; frames: MovePreview[]; motion: MovePreview[] }
    /** Arrastes alheios na posição em que aparecem, sem saltar de um quadro recebido ao outro. */
    motion(now = this.drawnAt) {
        const frames = this.frames(),
            last = this.drawn
        const kept = last && last.frames.length === frames.length && frames.every((f, i) => f === last.frames[i])
        // Todos já chegaram: o instante não muda mais nada.
        if (kept && (last.now === now || !frames.some((f) => gliding(f, now) || gliding(f, last.now)))) return last.motion
        const motion = this.glide(frames, now)
        this.drawn = { now, frames, motion }
        return motion
    }
    /** Posição das fontes anônimas em movimento, por `key`. */
    movedSources() {
        const moved = new Map<string, Point>()
        for (const { sources } of this.motion()) for (const s of sources ?? []) if (!moved.has(s.key)) moved.set(s.key, s.position)
        return moved
    }
    private barriers?: { walls?: Wall[]; voids?: Wall[]; crosses: ReturnType<typeof wallTest> }
    private crosses(a: Point, b: Point) {
        const { walls, voids } = this.scenery
        if (!walls?.length && !voids?.length) return false
        if (this.crossing) return this.crossing(walls, voids, a, b)
        if (!this.barriers || this.barriers.walls !== walls || this.barriers.voids !== voids) this.barriers = { walls, voids, crosses: wallTest(solidWalls({ walls, voids })) }
        return this.barriers.crosses(a, b)
    }
    /**
     * De onde cada item parte: o ponto em que está na tela agora ou, no início do gesto, a posição confirmada.
     * A sala desloca o quadro inteiro de uma vez, então todos partem com o mesmo atraso: a tocha oculta não se separa de quem a conduz.
     */
    private origins(items: Preview["items"], sources: SourceMove[] = [], now: number) {
        const from = new Map<string, Point>()
        // Pelas alças, posição e tamanho mudam juntos: suavizar só um deles deslocaria o canto oposto.
        if (items.some((i) => i.size)) return from
        const motion = this.motion(now),
            confirmed = this.client.getQueryData<Board>(this.key)?.items ?? [],
            revealed = this.glimpse?.items ?? [],
            lamps = this.scenery.scene?.sources ?? []
        const token = (id?: string) => (id ? motion.flatMap((f) => f.items).find((t) => t.id === id)?.position : undefined),
            lamp = (key?: string) => (key ? motion.flatMap((f) => f.sources ?? []).find((s) => s.key === key)?.position : undefined),
            gone = new Set(motion.flatMap((f) => f.gone ?? [])),
            still = (list: Board["items"], id: string) => (gone.has(id) ? undefined : list.find((t) => t.id === id)?.position)
        // `at`, por prioridade: em movimento na tela, confirmada e, por último, a do revelado, que a sala já envia na posição nova.
        // Ao sair da visão, o token passa a andar só como fonte anônima; ao voltar, retoma como token. A posição é uma só.
        const tokens = items.map(({ id, position: to }) => ({
            id,
            to,
            at: [token(id) ?? lamp(lamps.find((s) => s.id === id)?.key), still(confirmed, id), still(revealed, id)],
            led: false,
        }))
        const lights = sources.map(({ key, position: to }) => {
            const known = lamps.find((s) => s.key === key)
            return { id: key, to, at: [lamp(key) ?? token(known?.id), known?.position], led: items.some((i) => i.id === known?.lead?.id) }
        })
        const all = [...tokens, ...lights],
            [lag] = [0, 1, 2].flatMap((rank) => all.flatMap(({ at, to }) => (at[rank] ? [add(at[rank], to, -1)] : [])))
        if (!lag) return from
        const starts = all.map((i) => ({ ...i, at: add(i.to, lag) }))
        // A sala validou o caminho, não a reta entre dois quadros: se ela cruza uma parede, o conjunto vai direto ao destino.
        // A luz conduzida não conta: quem só acompanha o grupo atravessa paredes, e ela segue o token.
        if ((lag.x || lag.y) && !starts.some((i) => !i.led && this.crosses(i.at, i.to))) for (const { id, at } of starts) from.set(id, at)
        return from
    }
    /** O Canvas passou a desenhar `board`: o quadro anterior e o que estava revelado nele podem sair juntos. */
    rendered(board?: Board) {
        if (this.awaiting?.board === board) this.settle()
    }
    private settle() {
        if (!this.awaiting) return
        this.awaiting = undefined
        this.held = []
        this.glimpse = this.nextGlimpse
        this.nextGlimpse = undefined
        this.paint?.()
    }
    cursor(point: Point | null) {
        if (point && Date.now() - this.lastCursor < 50) return
        this.lastCursor = Date.now()
        this.send({ type: "cursor", point, ...(this.acting ? { as: this.acting } : {}) })
    }
    /** Som da mesa: chega mesmo antes da perspectiva e durante o "Ver como", porque não depende do mapa. */
    sound?: (event: Extract<SoundEvent, { type: "sound-state" | "sound-effect" }>) => void
    private soundPending = new Map<string, (reply?: Extract<SoundEvent, { operation: string }>) => void>()
    /** Sem resposta (`undefined`), quem chamou repete o mesmo UUID por HTTP. */
    soundCommand(request: SoundRequest) {
        return new Promise<Extract<SoundEvent, { operation: string }> | undefined>((resolve) => {
            if (!this.ready) return resolve(undefined)
            const timer = setTimeout(() => finish(), 5000)
            const finish = (reply?: Extract<SoundEvent, { operation: string }>) => {
                clearTimeout(timer)
                this.soundPending.delete(request.operation)
                resolve(reply)
            }
            this.soundPending.set(request.operation, finish)
            this.send({ type: "sound", ...request })
        })
    }
    /** Reprodução do mapa em vídeo deste andar. O último estado fica guardado para quem monta depois. */
    playback?: (state: MapPlaybackView) => void
    playbackState?: { state: MapPlaybackView; at: number }
    private playbackPending = new Map<string, (reply?: Extract<PlaybackEvent, { operation: string }>) => void>()
    /** Sem resposta (`undefined`), quem chamou repete o mesmo UUID por HTTP. */
    playbackCommand(request: PlaybackRequest) {
        return new Promise<Extract<PlaybackEvent, { operation: string }> | undefined>((resolve) => {
            if (!this.ready) return resolve(undefined)
            const timer = setTimeout(() => finish(), 5000)
            const finish = (reply?: Extract<PlaybackEvent, { operation: string }>) => {
                clearTimeout(timer)
                this.playbackPending.delete(request.operation)
                resolve(reply)
            }
            this.playbackPending.set(request.operation, finish)
            this.send({ type: "playback", ...request })
        })
    }
    media?: (event:import('../../media/schema').Presentation)=>void
    document?: (event:import('../../media/schema').DocumentPresentation)=>void
    receive(m: Message | DiceEvent | SoundEvent | PlaybackEvent | import('../../media/schema').Presentation | import('../../media/schema').DocumentPresentation | { type: "roster"; members: Message["members"]; diceSince: number; proof?: string }) {
        if(m.type==='media-present'){if(this.ready&&!this.observing&&'presentationId' in m)this.media?.(m);return}
        if(m.type==='document-present'){if(this.ready&&!this.observing&&'entryId' in m)this.document?.(m);return}
        if (m.type.startsWith("sound-")) {
            const event = m as SoundEvent
            if (event.type === "sound-state" || event.type === "sound-effect") this.sound?.(event)
            else this.soundPending.get(event.operation)?.(event)
            return
        }
        if (m.type.startsWith("playback-")) {
            const event = m as PlaybackEvent
            if (event.type !== "playback-state") return this.playbackPending.get(event.operation)?.(event)
            this.playbackState = { state: event.state, at: Date.now() }
            this.playback?.(event.state)
            return
        }
        if (m.type.startsWith("combat-")) {
            if (m.type === "combat-state" && "requestId" in m && m.requestId && m.requestId === this.checking?.requestId) this.checking.stop()
            if (this.ready) this.combat?.(m as unknown as import("../../combat/schema").CombatEvent)
            return
        }
        if (m.type.startsWith("check-")) {
            if (this.ready) this.checks?.(m as unknown as import("../../checks/schema").CheckEvent)
            return
        }
        if (m.type === "dice-result" || m.type === "dice-ack" || m.type === "dice-refused") {
            if (this.ready) this.dice?.(m as DiceEvent)
            return
        }
        this.receiveTable(m as Message)
    }
    private receiveTable(m: Message) {
        if (m.type === "glimpse") {
            this.glimpseData = (m.first ? "" : this.glimpseData) + m.chunk
            if (!m.last) return
            const glimpse = JSON.parse(this.glimpseData) as Glimpse
            this.glimpseData = ""
            if (this.awaiting) this.nextGlimpse = glimpse
            else this.glimpse = glimpse
            this.paint?.()
            return
        }
        if (m.type === "cursor") {
            const { id, point, name } = m as unknown as { id: string; point: Point | null; name?: string }
            if (point) this.cursors.set(id, { point, from: this.cursors.get(id)?.point ?? point, at: Date.now(), name })
            else this.cursors.delete(id)
            this.paint?.()
            return
        }
        if (m.type === "cover") {
            this.presentation++
            this.switching = true
            this.presented = false
            this.clearMotion()
            this.cursors.clear()
            this.indicators.clear()
            this.cancelCapture?.()
            this.changed()
            this.paint?.()
            return
        }
        if (m.type === "perspective") {
            const part = m as unknown as Fragment
            if (part.generation > this.assembly.generation) {
                if (this.assembly.incomplete || part.generation !== this.assembly.generation + 1) {
                    this.provider?.configuration.websocketProvider.disconnect()
                    return
                }
                if (part.total > 1 && !this.presented) {
                    this.switching = true
                    this.changed()
                }
            }
            const batch = this.assembly.append(part)
            if (!batch) return
            const { board, document, operation, revision } = batch
            if (board.vision?.as !== this.observing) return
            if (batch.replace) {
                this.occupants.clear()
                this.visibleDrawings = []
            }
            this.memory = mergeMemory(batch.replace ? undefined : this.memory, board.vision?.memory)
            if (board.vision && this.memory) board.vision.memory = this.memory
            this.scenery = mergeScene(batch.replace ? undefined : this.scenery, board.vision)
            if (board.vision) Object.assign(board.vision, this.scenery, { live: true })
            for (const id of batch.revoked ?? []) this.occupants.delete(id)
            for (const item of board.items) this.occupants.set(item.id, item)
            if (batch.order) board.items = batch.order.flatMap((id) => this.occupants.get(id) ?? [])
            if (document !== undefined) {
                const doc = new Doc()
                try {
                    applyUpdate(
                        doc,
                        Uint8Array.from(atob(document), (c) => c.charCodeAt(0)),
                    )
                    this.visibleDrawings = [...doc.getMap<Drawing>("drawings").values()]
                } finally {
                    doc.destroy()
                }
            }
            const items = this.visibleDrawings
            const previous = this.client.getQueryData<Board>(this.key)
            // Quadro, arrastes, luzes e revelados trocam juntos, quando o Canvas aplicar este lote.
            if (!this.awaiting) this.held = this.presented && this.paint ? this.frames() : []
            this.nextGlimpse = batch.glimpse
            const current = [...board.items, ...(batch.glimpse?.items ?? [])]
            for (const session of batch.ended ?? []) this.arrivals.end(session)
            for (const [member, { frame }] of this.moves)
                if (
                    batch.ended?.includes(frame.session) ||
                    (frame.items.length && !frame.items.some((ref) => current.some((t) => t.id === ref.id && t.revision <= ref.revision)))
                )
                    this.moves.delete(member)
            this.cursors.clear()
            this.visual?.()
            this.drawingOperation = operation
            if (operation) this.confirmDrawing(operation, revision)
            for (const queryKey of [this.key, this.drawingKey]) void this.client.cancelQueries({ queryKey }, { revert: false })
            this.client.setQueryData(this.drawingKey, { items, revision, sequence: board.sequence, version: this.version })
            this.client.setQueryData(this.key, board)
            const stored = this.client.getQueryData<Board>(this.key)!
            this.awaiting = { board: stored, since: Date.now() }
            // Sem Canvas, sem quadro anterior ou com o lote recusado pelo cache, nada será pintado: não espere.
            if (!this.paint || !this.presented || stored === previous) this.settle()
            this.presented = true
            this.switching = false
            this.changed()
            this.paint?.()
            return
        }
        if (m.type === "finishing") {
            const confirmed = this.confirmedDrawings.get(m.operation)
            this.finishVisual?.(m.operation, {
                id: `operation:${m.operation}`,
                memberId: m.member,
                session: m.session,
                sequence: m.sequence,
                at: Date.now(),
                expires: Infinity,
                visual: m.visual,
                name: m.name,
            })
            if (confirmed !== undefined && confirmed <= this.renderedRevision) this.finishVisual?.(m.operation)
        }
        if (m.type === "discard") this.finishVisual?.(m.operation)
        if (m.type === "boardPart") this.boardParts.push(...m.part)
        if (m.type === "boardData") this.boardData += m.chunk
        if (m.type === "allowed" || m.type === "obstructed") {
            const g = this.gesture
            if (
                !g?.session ||
                g.session !== m.session ||
                !Number.isSafeInteger(m.sequence) ||
                m.sequence <= g.answered ||
                m.sequence > g.seq
            )
                return
            const blocked = m.type === "obstructed"
            // O corte do caminho invalida todos os quadros enviados antes dele,
            // mesmo os de sequência maior que ainda estão em trânsito.
            g.answered = blocked ? g.seq : m.sequence
            g.truncated = blocked
            if (blocked) g.cuts = (g.cuts ?? 0) + 1
            if (Number.isSafeInteger(m.count) && m.count >= 0) g.acked = m.count
            this.movement?.(m.delta, m.count, blocked)
        }
        if (m.type === "board") {
            if (this.boardData) m.board.barriers = JSON.parse(this.boardData)
            this.boardData = ""
            this.clearMotion()
            this.client.setQueryData(this.key, { ...m.board, items: [...this.boardParts, ...m.board.items] })
            this.boardParts = []
        }
        if (m.type === "roster") {
            const previous = new Set(this.members.values())
            this.members = new Map(m.members.map((i) => [i.id, i.member]))
            for (const member of this.members.values()) previous.delete(member)
            for (const member of previous) {
                this.moves.delete(member)
                this.visual?.(undefined, member)
            }
            this.admitted = m.proof
            if (!this.proof) this.unsettled.clear()
            const entered = !this.ready
            if (entered) {
                this.admission++
                this.recovering = false
                this.diceSince = m.diceSince ?? 0
            }
            this.ready = true
            if (entered) void this.unsettled.settle()
            this.changed()
            for (const id of this.cursors.keys()) if (!this.members.has(id)) this.cursors.delete(id)
            this.paint?.()
        }
        if (m.type === "reserved" && this.gesture?.requestId === m.requestId && this.gesture && !this.gesture.session) {
            this.gesture.session = m.session
            if (m.name && this.localAuthor?.requestId === m.requestId) this.localAuthor.name = m.name
            this.tick()
            this.paint?.()
        }
        if (m.type === "frame") {
            const at = Date.now(),
                memberId = m.member,
                moving = m.items?.length || m.gone?.length || m.sources?.length
            // Lista vazia é um gesto que saiu da visão e ainda pode voltar.
            if (!this.arrivals.accept(m, this.assembly.generation, !moving && !m.visual && !m.items)) return
            if (moving) {
                const items = m.items ?? []
                this.moves.set(memberId, {
                    frame: {
                        session: m.session,
                        items,
                        gone: m.gone,
                        sources: m.sources,
                        from: this.origins(items, m.sources, at),
                        at,
                        memberId,
                        kind: "move",
                        sequence: m.sequence,
                        campaignId: this.campaign.id,
                        sceneId: this.sceneId,
                        version: this.version,
                    },
                })
            } else if (this.moves.get(memberId)?.frame.session === m.session) this.moves.delete(memberId)
            if (!m.items)
                this.visual?.(
                    m.visual
                        ? {
                              memberId,
                              id: memberId,
                              session: m.session,
                              visual: m.visual,
                              at,
                              expires: at + 1500,
                              sequence: m.sequence,
                              name: m.name,
                          }
                        : undefined,
                    memberId,
                )
            this.paint?.()
        }
        if (m.type === "history")
            this.client.setQueryData<Board>(this.key, (b) =>
                !b || (b.sequence ?? 0) > m.cursor.sequence
                    ? b
                    : { ...b, sequence: m.cursor.sequence, undo: m.cursor.undo, redo: m.cursor.redo },
            )
        if (m.type === "move") {
            const board = this.client.getQueryData<Board>(this.key)
            // Uma revisão antiga não mexe no quadro nem na prévia de um arraste mais novo.
            if (!board || board.revision >= m.revision) return
            this.moves.delete(m.member)
            this.client.setQueryData<Board>(this.key, {
                ...board,
                revision: m.revision,
                items: board.items.map((t) => ({ ...t, ...m.items.find((i) => i.id === t.id) })),
            })
            this.paint?.()
        }
        if (m.type === "ack" || m.type === "refused")
            this.pending.get(m.operation)?.(m.type === "ack" ? m.result : m.code === MOVE_BLOCKED ? false : null)
    }
    private admitted?: string
    /**
     * Prova de que a sala admitiu esta pessoa: vai com a consulta e o reenvio, só para a medição. Sem ela, a coleta está desligada, no
     * servidor ou neste navegador.
     */
    get proof() {
        return optedOut() ? undefined : this.admitted
    }
    /** O servidor confere o que houve com cada comando e registra. A tela não muda. */
    private readonly unsettled = new Unsettled({
        ready: () => this.ready && !!this.proof,
        ask: (operation) =>
            api.get(`${this.base}/operations/${operation}`, { headers: syncHeaders(SYNC_RECHECK, this.proof), timeout: 10_000 }).then(() => true, answered),
        lose: (count) => this.send({ type: "lost", count: Math.min(count, 100) }),
    })
    private unsettle(operation: string) {
        if (this.proof) this.unsettled.add(operation)
    }
    async command(...args: Parameters<TableSession["execute"]>) {
        if (!this.ready || this.switching || this.observing) throw Error("Aguarde a reconexão ou volte à visão do mestre.")
        const done = this.signals?.command()
        try {
            const result = await this.execute(...args)
            done?.()
            return result
        } catch (error) {
            done?.(error)
            throw error
        }
    }
    private async execute(
        kind: "tokens" | "drawings" | "group" | "barriers" | "vision" | "exploration",
        cmd: unknown,
        operation: string,
        finish?: { session: string; sequence: number },
    ) {
        const data = { type: "command", kind, cmd, operation, finish }
        // Declara ao servidor por que o comando não foi pela sala.
        let reason: "oversize" | "fallback" = "oversize"
        const lookup = async () => {
            const url = `${this.base}/operations/${operation}${kind === "drawings" ? "?editor=1" : ""}`
            const found = (await api.get(url, reason === "fallback" ? { headers: syncHeaders(reason, this.proof) } : undefined)).data.data.result
            return found?.kind === kind ? ({ ...found, synced: true } as DrawingResult) : undefined
        }
        if (this.ready && new TextEncoder().encode(JSON.stringify(data)).length < 65000) {
            const result = await new Promise<DrawingResult | false | null | undefined>((resolve) => {
                const timer = setTimeout(() => this.pending.get(operation)?.(undefined), CONFIRM_WITHIN)
                this.pending.set(operation, (r) => {
                    clearTimeout(timer)
                    this.pending.delete(operation)
                    resolve(r)
                })
                this.send(data)
                if (kind === "group") this.releaseDrop()
            })
            if (result) return result
            if (result === false) throw new MoveBlocked()
            if (result === null) throw new CommandRefused("A seleção mudou ou você não tem permissão. Confira a mesa e tente novamente.")
            reason = "fallback"
            const found = await lookup().catch((error) => {
                if (!answered(error)) this.unsettle(operation)
                throw new UnconfirmedOperation()
            })
            if (found) {
                await Promise.all([this.key, this.drawingKey].map((queryKey) => this.client.invalidateQueries({ queryKey })))
                return { ...found, synced: true } as DrawingResult
            }
        }
        const result = await postWithRecovery(
            kind,
            async () =>
                (
                    await api.post(
                        kind === "group" || kind === "barriers" || kind === "vision" || kind === "exploration"
                            ? `${this.base}/commands`
                            : `${this.base}/${kind}/commands`,
                        kind === "group" || kind === "barriers" || kind === "vision" || kind === "exploration" ? { kind, cmd } : cmd,
                        {
                            headers: {
                                "X-Operation": operation,
                                "If-Match": this.version,
                                "X-Access-Version": this.campaign.accessVersion,
                                "X-Scene": this.sceneId,
                                ...syncHeaders(reason, reason === "fallback" ? this.proof : undefined),
                            },
                        },
                    )
                ).data.data as DrawingResult,
            lookup,
        ).catch((error) => {
            if (reason === "fallback" && error instanceof UnconfirmedOperation) this.unsettle(operation)
            throw error
        })
        await Promise.all([this.key, this.drawingKey].map((queryKey) => this.client.invalidateQueries({ queryKey })))
        return result
    }
    finalizePreview() {
        const g = this.gesture
        if (!g || !("kind" in g.value) || !["preview", "measure"].includes(g.value.kind)) return
        this.gesture = undefined
        if (g.session) return { session: g.session, sequence: ++g.seq }
    }
    disconnect() {
        this.presentation++
        if (this.recovering) this.resumed = this.presentation
        this.memory = undefined
        this.scenery = {}
        this.clearMotion()
        this.presented = false
        this.occupants.clear()
        this.assembly = new Assembly()
        this.arrivals.clear()
        this.drawn = undefined
        this.visibleDrawings = []
        this.observing = undefined
        this.switching = false
        this.indicators.clear()
        this.ready = false
        this.unsettled.pause()
        this.provider = undefined
        this.members.clear()
        this.boardParts = []
        this.boardData = ""
        this.cursors.clear()
        this.confirmedDrawings.clear()
        this.gesture = undefined
        this.cancelCapture?.()
        this.visual?.()
        this.paint?.()
        for (const fn of this.pending.values()) fn(undefined)
        for (const fn of [...this.soundPending.values(), ...this.playbackPending.values()]) fn()
        this.playbackState = undefined
    }
    /** Página oculta: o gesto termina sem gravar, o cursor sai da tela dos outros e nada antigo fica para a volta. */
    private suspend() {
        this.cancelCapture?.()
        this.end()
        if (this.ready) this.send({ type: "cursor", point: null })
        this.cursors.clear()
        this.visual?.()
        this.paint?.()
    }
    /**
     * Refaz a admissão na sala, que sempre começa por um quadro completo. A sessão deixa de estar pronta na hora, sem
     * esperar o soquete fechar: nada pode ser enviado com o quadro atual.
     */
    resync = () => {}
    /** Entre `resync` e a admissão seguinte. Cada tentativa que falha também desconecta e abre outra apresentação. */
    private recovering = false
    /** Apresentação aberta na recuperação: a pessoa continua na mesma visão, então a seleção vale. */
    resumed?: number
    private checking?: { requestId: string; stop: () => void }
    /**
     * Confirma com a sala, e não só com o soquete, que esta conexão ainda vale. `combat-watch` já existe no protocolo:
     * a sala confere o acesso e a cena antes de responder, e responde sempre a quem pediu. Só a resposta com o
     * `requestId` desta checagem vale: uma atualização de combate pendente desde antes da volta não confirma nada.
     */
    private revalidate(renew: () => void) {
        this.checking?.stop()
        const requestId = crypto.randomUUID()
        const timer = setTimeout(() => {
            this.checking = undefined
            renew()
        }, REVALIDATE_WITHIN)
        this.checking = {
            requestId,
            stop: () => {
                clearTimeout(timer)
                this.checking = undefined
            },
        }
        this.send({ type: "combat-watch", requestId })
    }
    connect(cursor: boolean) {
        let stopped = false,
            // Entre uma queda e a próxima tentativa.
            waiting = false,
            hiddenAt: number | undefined,
            attempt = 0,
            dispose = () => {},
            timer: ReturnType<typeof setTimeout>
        const open = async () => {
            waiting = false
            const abort = new AbortController()
            let done = false,
                cleanup = () => {}
            const close = () => {
                if (done) return
                done = true
                abort.abort()
                clearTimeout(timer)
                this.checking?.stop()
                cleanup()
                if (this.ready && !stopped) {
                    this.signals?.dropped()
                    this.onDropped?.()
                    // Uma revogação pode chegar sem aviso Pusher. Confira o acesso
                    // antes de conservar uma projeção durante a reconexão.
                    void this.client.invalidateQueries({ queryKey: this.key })
                    void this.client.invalidateQueries({ queryKey: this.drawingKey })
                    // A sala também encerra quem mudou de andar: a mesa informa a cena atual.
                    void this.client.invalidateQueries({ queryKey: ["campaigns", this.campaign.me.userId, this.campaign.id, "table"] })
                    void this.client.invalidateQueries({ queryKey: ["campaigns", this.campaign.me.userId, this.campaign.id, "rolls"] })
                }
                this.disconnect()
                if (!stopped) {
                    this.changed()
                    waiting = true
                    timer = setTimeout(open, Math.min(30000, 1000 * 2 ** attempt++))
                }
            }
            dispose = close
            timer = setTimeout(close, 15000)
            try {
                const [{ Doc }, { HocuspocusProvider }] = await Promise.all([import("yjs"), import("@hocuspocus/provider")])
                if (done) return
                const doc = new Doc()
                cleanup = () => doc.destroy()
                const { data: g } = (
                    await api.post(
                        this.base + "/realtime/access",
                        {
                            sceneId: this.sceneId,
                            version: this.version,
                            accessVersion: this.campaign.accessVersion,
                            clientId: doc.clientID,
                            cursor,
                        },
                        { signal: abort.signal },
                    )
                ).data
                if (done) return
                const provider = (this.provider = new HocuspocusProvider({
                    document: doc,
                    url: g.url,
                    name: g.name,
                    token: g.token,
                    onClose: close,
                    onAuthenticationFailed: close,
                    onStateless: ({ payload }) => {
                        if (done) return
                        this.receive(JSON.parse(payload))
                        if (this.ready) {
                            attempt = 0
                            clearTimeout(timer)
                        }
                    },
                    onAwarenessChange: ({ states }) => {
                        for (const state of states) {
                            const { id, cursor: point } = state as unknown as { id: string; cursor: Point | null }
                            if (!id) continue
                            if (!point) this.cursors.delete(id)
                            else if (this.cursors.get(id)?.point !== point)
                                this.cursors.set(id, { point, from: this.cursors.get(id)?.point ?? point, at: Date.now() })
                        }
                        this.paint?.()
                    },
                }))
                cleanup = () => {
                    provider.destroy()
                    doc.destroy()
                }
            } catch {
                close()
            }
        }
        const leave = () => {
            if (hiddenAt !== undefined) return
            hiddenAt = Date.now()
            this.checking?.stop()
            this.suspend()
        }
        const resume = () => {
            if (!waiting) return
            clearTimeout(timer)
            attempt = 0
            void open()
        }
        const back = () => {
            if (hiddenAt === undefined) return
            const away = Date.now() - hiddenAt
            hiddenAt = undefined
            this.tick()
            // Celular e tablet congelam a página e a conexão pode cair sem aviso. No computador ela segue viva em
            // segundo plano, e renovar à toa limparia a seleção e o texto em edição.
            if (away >= STALE_AFTER && window.matchMedia?.("(pointer: coarse)").matches) dispose()
            if (!waiting) {
                // Em qualquer aparelho e por qualquer tempo fora. Se a sala confirma, seleção e câmera ficam; sem resposta, nova admissão.
                if (this.ready) {
                    const renew = dispose
                    this.revalidate(() => {
                        renew()
                        resume()
                    })
                }
                return
            }
            resume()
        }
        this.resync = () => {
            this.recovering = true
            dispose()
            resume()
        }
        const abort = new AbortController(),
            { signal } = abort
        if (typeof document !== "undefined") {
            document.addEventListener("visibilitychange", () => (document.hidden ? leave() : back()), { signal })
            window.addEventListener("pagehide", leave, { signal })
            window.addEventListener("pageshow", back, { signal })
        }
        const tick = setInterval(() => this.tick(), 25)
        void open()
        return () => {
            stopped = true
            abort.abort()
            clearTimeout(timer)
            clearInterval(tick)
            dispose()
        }
    }
}
export const TableContext = createContext<TableSession | null>(null)
export const useRoom = () => useContext(TableContext)
export function useTableSession(c: Campaign, id?: string, version?: number) {
    const client = useQueryClient(),
        [, changed] = useReducer((n) => n + 1, 0)
    const [publish, toggle] = useState(c.me.role !== "owner"),
        [hidden, hide] = useState(false)
    const room = useMemo(
        () => (id && version ? new TableSession(c, id, version, client, changed) : null),
        [id, version, c.id, c.me.id, c.accessVersion, client],
    )
    useEffect(() => room?.connect(publish), [room, publish])
    useEffect(() => room?.updateDisplay(c, hidden), [room, c, hidden])
    return { room, publish, toggle, hidden, hide }
}
