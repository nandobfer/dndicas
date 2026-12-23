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
import type { Point } from "../../maps/geometry"
import type { HocuspocusProvider } from "@hocuspocus/provider"
import type { IncomingVisual } from "../../hooks/useToolRealtime"
import type { DiceEvent } from "../../dice/schema"
import type { PlaybackEvent, PlaybackRequest, MapPlaybackView } from "../../maps/playback"
import type { SoundEvent, SoundRequest } from "../../sound/schema"
import { Assembly, mergeMemory, type Fragment } from "../../vision/reconciliation"
import { mergeScene } from "../../vision/scene"
import { TerrainFrame } from "../../vision/terrain-frame"
import { decodeMask, type LightMask } from "../../vision/light-mask"
import { Doc, applyUpdate } from "yjs"
import { MOVE_BLOCKED, MoveBlocked, isMoveBlockedResponse } from "../../barriers/blocked"

type Sample = Extract<Command, { action: "move" }> | import("../../tokens/schema").Transform | Visual
/** Tempo com a página oculta, em ms, a partir do qual o aparelho de toque renova a conexão ao voltar. */
export const STALE_AFTER = 15000
/** Prazo da sala para confirmar o acesso e a cena na volta. Sem resposta, a conexão é refeita. */
export const REVALIDATE_WITHIN = 5000
export class UnconfirmedOperation extends Error {}

export async function postWithRecovery(kind: string, send: () => Promise<DrawingResult>, lookup: () => Promise<DrawingResult | undefined>) {
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            return await send()
        } catch (error) {
            if (isMoveBlockedResponse(error)) throw new MoveBlocked()
            if (isAxiosError(error) && error.response && error.response.status < 500 && error.response.status !== 408) throw error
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
type MovePreview = Preview & { session: string }
type Message = {
    chunk: string
    count: number
    delta: Point
    diceSince?: number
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
    sequence: number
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
export function interpolate(a: Point, b: Point, elapsed: number) {
    const t = Math.max(0, Math.min(1, elapsed / 65))
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}
export class TableSession {
    readonly terrain = new TerrainFrame()
    private presented = false
    private confirming = new Map<string, MovePreview>()
    private assembly = new Assembly()
    private tiles: Record<string, string> = {}
    private memory?: import("../../exploration/schema").Manifest
    /** Paredes, luzes e observadores já recebidos: a sala só reenvia o que muda. */
    private scenery: ReturnType<typeof mergeScene> = {}
    private visibleDrawings: Drawing[] = []
    /** Prévia de luz: retângulos do mapa com a máscara reduzida, esticada no desenho (sem máscara = escuro). */
    terrainPreview?: { at: number; parts: { x: number; y: number; w: number; h: number; mask?: LightMask }[] }
    private nextTerrain?: TableSession["terrainPreview"]
    private terrainEpoch = 0
    private terrainData = ""
    private clearNextTerrain() {
        this.terrainEpoch++
        this.terrainData = ""
        this.nextTerrain = undefined
    }
    private clearTerrain() {
        this.clearNextTerrain()
        this.terrainPreview = undefined
        this.paint?.()
    }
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
        this.moves.clear()
        this.confirming.clear()
        this.terrain.reset()
        this.clearTerrain()
        this.observing = member
        this.presentation++
        this.memory = undefined
        this.scenery = {}
        this.tiles = {}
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
    bindCanvas(paint?: TableSession["paint"], movement?: TableSession["movement"]) {
        this.paint = paint
        this.movement = movement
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
        if (this.terrainPreview && now - this.terrainPreview.at > 1500 && !this.confirming.size) this.clearTerrain()
    }
    frames() {
        // projected escolhe pela revisão que o Canvas já consegue desenhar.
        return [...this.confirming.values(), ...Array.from(this.moves.values(), ({ frame }) => frame)]
    }
    // O cache é atualizado antes de o React entregar a nova posição ao Canvas.
    private publishedRevision?: number
    renderedTokens(revision: number) {
        if (revision !== this.publishedRevision) return
        this.publishedRevision = undefined
        if (!this.confirming.size) return this.clearTerrain()
        this.confirming.clear()
        this.terrainPreview = this.nextTerrain
        this.nextTerrain = undefined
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
    receive(m: Message | DiceEvent | SoundEvent | PlaybackEvent | import('../../media/schema').Presentation | { type: "roster"; members: Message["members"]; diceSince: number }) {
        if(m.type==='media-present'){if(this.ready&&!this.observing&&'presentationId' in m)this.media?.(m);return}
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
        if (m.type === "terrain-preview") {
            const { first, last } = m as Message & { first: boolean; last: boolean }
            this.terrainData = (first ? "" : this.terrainData) + m.chunk
            if (!last) return
            const tiles = Object.values(JSON.parse(this.terrainData) as Record<string, { r: [number, number, number, number]; d: string }>)
            this.terrainData = ""
            // A sala pode limpar a luz do novo gesto antes de enviar seu cancelamento.
            if (!tiles.length) return this.confirming.size ? this.clearNextTerrain() : this.clearTerrain()
            const epoch = ++this.terrainEpoch
            void Promise.all(
                tiles.map(async ({ r: [x, y, w, h], d }) => {
                    if (!d) return { x, y, w, h }
                    return { x, y, w, h, mask: await decodeMask(d) }
                }),
            )
                .then((parts) => {
                    if (epoch !== this.terrainEpoch) return
                    const preview = { parts, at: Date.now() }
                    if (this.confirming.size) this.nextTerrain = preview
                    else this.terrainPreview = preview
                    this.paint?.()
                })
                .catch(() => {
                    if (epoch === this.terrainEpoch) this.clearTerrain()
                })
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
            this.moves.clear()
            this.confirming.clear()
            this.cursors.clear()
            this.terrain.reset()
            this.clearTerrain()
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
                this.tiles = {}
                this.occupants.clear()
                this.visibleDrawings = []
            }
            this.memory = mergeMemory(batch.replace ? undefined : this.memory, board.vision?.memory)
            if (board.vision && this.memory) board.vision.memory = this.memory
            this.scenery = mergeScene(batch.replace ? undefined : this.scenery, board.vision)
            if (board.vision) Object.assign(board.vision, this.scenery)
            const tiles =
                batch.removed.length || Object.keys(board.vision?.tiles ?? {}).length
                    ? { ...this.tiles, ...board.vision?.tiles }
                    : this.tiles
            for (const key of batch.removed) delete tiles[key]
            this.tiles = tiles
            for (const id of batch.revoked ?? []) this.occupants.delete(id)
            for (const item of board.items) this.occupants.set(item.id, item)
            if (batch.order) board.items = batch.order.flatMap((id) => this.occupants.get(id) ?? [])
            if (board.vision) board.vision.tiles = tiles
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
            const protectedChange = !this.presented || previous?.barriers?.stamp !== board.barriers?.stamp
            // O próximo arraste pode chegar antes da pintura desta revisão.
            // Guarde em separado o gesto ainda visível no quadro anterior.
            this.publishedRevision = undefined
            this.nextTerrain = undefined
            const confirming = new Map<string, MovePreview>()
            for (const frame of this.frames()) {
                if (protectedChange || board.vision?.empty || !frame.items.length || confirming.has(frame.memberId)) continue
                if (frame.items.every((ref) => board.items.some((t) => t.id === ref.id && t.revision > ref.revision)))
                    confirming.set(frame.memberId, frame)
            }
            this.confirming = confirming
            this.moves.clear()
            this.cursors.clear()
            if (!this.confirming.size || batch.revoked?.length || batch.removed.length) this.clearTerrain()
            else this.terrainEpoch++
            this.visual?.()
            this.drawingOperation = operation
            if (operation) this.confirmDrawing(operation, revision)
            const publish = () => {
                for (const queryKey of [this.key, this.drawingKey]) void this.client.cancelQueries({ queryKey }, { revert: false })
                this.client.setQueryData(this.drawingKey, { items, revision, sequence: board.sequence, version: this.version })
                this.client.setQueryData(this.key, board)
                this.publishedRevision = board.revision
                if (!this.paint || !this.confirming.size) this.renderedTokens(board.revision)
                this.presented = true
                this.switching = false
                this.changed()
                this.paint?.()
            }
            if (!board.vision || board.barriers?.graph) return publish()
            if (protectedChange) {
                this.switching = true
                this.changed()
            }
            this.terrain.prepare(tiles, publish, () => {
                this.switching = true
                this.changed()
                this.provider?.configuration.websocketProvider.disconnect()
            })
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
            this.confirming.clear()
            this.moves.clear()
            this.client.setQueryData(this.key, { ...m.board, items: [...this.boardParts, ...m.board.items] })
            this.boardParts = []
        }
        if (m.type === "roster") {
            const previous = new Set(this.members.values())
            this.members = new Map(m.members.map((i) => [i.id, i.member]))
            for (const member of this.members.values()) previous.delete(member)
            for (const member of previous) {
                if (this.confirming.delete(member)) this.clearTerrain()
                this.moves.delete(member)
                this.visual?.(undefined, member)
            }
            if (!this.ready) {
                this.admission++
                this.diceSince = m.diceSince ?? 0
            }
            this.ready = true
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
                memberId = m.member
            if (m.items?.length) {
                this.moves.set(memberId, {
                    frame: {
                        session: m.session,
                        items: m.items,
                        at,
                        memberId,
                        kind: "move",
                        sequence: m.sequence,
                        campaignId: this.campaign.id,
                        sceneId: this.sceneId,
                        version: this.version,
                    },
                })
            } else {
                const held = this.confirming.get(memberId)
                const active = this.moves.get(memberId)
                if (held && held.session === m.session) {
                    this.confirming.delete(memberId)
                    this.clearTerrain()
                }
                if (active && active.frame.session === m.session) {
                    this.moves.delete(memberId)
                    if (held) this.clearNextTerrain()
                }
            }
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
            if (this.confirming.delete(m.member)) this.clearTerrain()
            this.moves.delete(m.member)
            this.client.setQueryData<Board>(this.key, (b) =>
                !b || b.revision >= m.revision
                    ? b
                    : {
                          ...b,
                          revision: m.revision,

                          items: b.items.map((t) => ({ ...t, ...m.items.find((i) => i.id === t.id) })),
                      },
            )
            this.paint?.()
        }
        if (m.type === "ack" || m.type === "refused")
            this.pending.get(m.operation)?.(m.type === "ack" ? m.result : m.code === MOVE_BLOCKED ? false : null)
    }
    async command(
        kind: "tokens" | "drawings" | "group" | "barriers" | "vision" | "exploration",
        cmd: unknown,
        operation: string,
        finish?: { session: string; sequence: number },
    ) {
        if (!this.ready || this.switching || this.observing) throw Error("Aguarde a reconexão ou volte à visão do mestre.")
        const data = { type: "command", kind, cmd, operation, finish }
        const lookup = async () => {
            const found = (await api.get(`${this.base}/operations/${operation}${kind === "drawings" ? "?editor=1" : ""}`)).data.data.result
            return found?.kind === kind ? ({ ...found, synced: true } as DrawingResult) : undefined
        }
        if (this.ready && new TextEncoder().encode(JSON.stringify(data)).length < 65000) {
            const result = await new Promise<DrawingResult | false | null | undefined>((resolve) => {
                const timer = setTimeout(() => this.pending.get(operation)?.(undefined), 9000)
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
            if (result === null) throw Error("A seleção mudou ou você não tem permissão. Confira a mesa e tente novamente.")
            const found = await lookup().catch(() => {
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
                            },
                        },
                    )
                ).data.data as DrawingResult,
            lookup,
        )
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
        this.memory = undefined
        this.scenery = {}
        this.confirming.clear()
        this.terrain.reset()
        this.presented = false
        this.clearTerrain()
        this.occupants.clear()
        this.assembly = new Assembly()
        this.tiles = {}
        this.visibleDrawings = []
        this.observing = undefined
        this.switching = false
        this.indicators.clear()
        this.ready = false
        this.provider = undefined
        this.members.clear()
        this.boardParts = []
        this.boardData = ""
        this.cursors.clear()
        this.moves.clear()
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
