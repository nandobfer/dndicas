import { edit } from "../../table/editor/schema"
import { tileCache, type PreviewRaster, type VisionMetrics } from "../vision-assets"
import { loggerFor } from "@/lib/logger"
import { visibleVisual, visibleShape, type Perspective } from "../vision-projection"
import { fragments, memoryDelta } from "../../vision/reconciliation"
import { sceneDelta } from "../../vision/scene"
import { encodeDrawings } from "./vision-drawings"
import { performance } from "node:perf_hooks"
import { readBarrierGeometry } from "../barrier-scenes"
import { spatialIndex, validPrefix } from "../../barriers/collision"
import { commitTable } from "../table-commands"
import { controller } from "@/features/hocuspocus/server/controller"
import { resolveAccess, requirePermissions } from "@/features/perfix/server/access"
import { currentSessionVersion } from "@/features/auth/auth-options"
import { requireActiveCampaign, requireCampaignMember, missing } from "../access"
import { requireFloor, sequenceOf } from "../floors/access"
import { departures, shareTable, tableListeners, type TableNotice } from "../floors/hub"
import { tokenService } from "../tokens"
import { drawingService } from "../drawings"
import { Gestures, advance, cutTrail, packet, staleCut } from "./gestures"
import type { Board, View } from "../../tokens/schema"
import type { Drawing } from "../../drawings/schema"
import { command } from "../../drawings/schema"
import { followers, leaders } from "../../tokens/groups"
import { add, type Point } from "../../maps/geometry"
import { DomainError } from "@/lib/api/route"
import { ZodError } from "zod"
import { MOVE_BLOCKED } from "../../barriers/blocked"
import { commitRoll, rollPosition } from "../dice-rolls"
import { canReadRoll } from "../dice-access"
import { cancelCheck, checkViews, dismissCheck, openCheck, type CheckChange } from "../checks"
import { resolveActing } from "../acting"
import { listeners } from "../combat-refresh"
import { presentations } from '../media/realtime'
import { commitSound, readSound } from "../sound/state"
import { commitPlayback, playbackListeners, readPlayback, type PlaybackNotice } from "../map-playback"
import type { MapPlaybackView, PlaybackEvent } from "../../maps/playback"
import { soundListeners, type SoundNotice } from "../sound/realtime"
import { roomProjection } from "../combat-dto"
import { commitCombat } from "../combat"
import type { RoomScene } from "./vision-scene"
import type { SoundEvent, SoundView } from "../../sound/schema"

type Identity = { id: string; realUserId: string; viewAs: string; expires: number; sessionVersion: unknown }
type Scope = { id: string; sceneId: string; version: number; accessVersion: number }
/** Intervalo mínimo para um gesto oculto renovar um recorte idêntico: acima da cadência de um gesto parado (500 ms) e abaixo da validade no cliente (1500 ms). */
const LIGHT_RENEWAL = 800
type Peer = {
    gesturesSeen?: Map<string, string>
    dragging?: Map<string, { connection: string; session: string; moved: (Position & { lead?: Lead })[]; hidden: boolean }>
    rendering?: boolean
    pendingLight?: () => Promise<void>
    lightEpoch?: number
    /** O último recorte provisório enviado, que mudou algum pixel e ainda precisa ser desfeito. */
    lit?: { signature: string; text: string; at: number }
    /** Um gesto que o destinatário acompanha pediu a prévia: ela sai mesmo idêntica, para não expirar no cliente. */
    renewLight?: boolean
    map?: { mapId: string; mapVersionId: string }
    visibleDrawings?: Drawing[]
    perspective?: Perspective
    as?: string
    /** Nomes de autoria por token selecionado (`""` sem token), refeitos a cada reconstrução. */
    names?: Map<string, { value?: string; settled?: boolean; promise: Promise<string | undefined> }>
    cursorSequence?: number
    generation: number
    cursor: boolean
    tiles?: Record<string, string>
    actor: Identity
    member: string
    owner: boolean
    active: boolean
    until: number
    board: Board
    /** Quadro já calculado da reconstrução em curso, antes dos recortes: os quadros de movimento validam e filtram por ele. */
    spatial?: Board
    /**
     * Quadro e perspectiva autorizados para repassar gestos enquanto uma reconstrução está em curso:
     * os anteriores até o acesso atual do destinatário ser revalidado, os novos depois disso.
     */
    shown?: { board: Board; perspective?: Perspective }
    /** Revalidação do acesso em curso numa reconstrução: nenhum gesto é repassado a este destinatário até ela terminar. */
    revalidating?: boolean
    /** Encerramentos de gestos já exibidos que chegaram durante a revalidação, entregues ao aprová-la. */
    heldEnds?: Map<string, { session: string; sequence: number }>
    checked: number
    /** Já recebeu o estado do som: os avisos seguintes chegam por esta conexão. */
    hearing?: boolean
    /** Ordem da última rolagem legível na entrada: as anteriores não são animadas. */
    diceSince: number
}
type Lead = { id: string; position: Point }
type Position = Pick<View, "id" | "position" | "revision"> & Partial<Pick<View, "size" | "rotation">>
function metrics(): VisionMetrics {
    return { rasterMs: 0, encodeMs: 0, queueMs: 0, tiles: 0, rendered: 0, cached: 0, pixels: 0, step: 1, mode: "process" }
}
const round = (ms: number) => Math.round(ms * 100) / 100
/** Medição de uma atualização de luz ou reconstrução: só tempos e contagens, nunca o conteúdo do mapa. */
function measurement(m: VisionMetrics & Record<string, number | string | undefined>) {
    return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, typeof v === "number" && k.endsWith("Ms") ? round(v) : v]))
}
async function check(s: Scope, a: Identity) {
    if (a.expires <= Date.now() || (await currentSessionVersion(a.realUserId)) !== (a.sessionVersion ?? 0)) throw missing()
    const access = await resolveAccess(a.realUserId, a.viewAs)
    requirePermissions(access, "campaigns.play")
    const { campaign, member } = await requireCampaignMember(s.id, a.id)
    requireActiveCampaign(campaign.status)
    if (
        access.userId !== a.id ||
        campaign.table?.version !== s.version ||
        campaign.accessVersion !== s.accessVersion
    )
        throw missing()
    // Quem mudou de andar perde a conexão do antigo na conferência seguinte e não entra de novo nele.
    const floor = await requireFloor(campaign, member, s.sceneId)
    return {
        campaignId: String(campaign._id),
        member: String(member._id),
        owner: campaign.ownerId === a.id && member.role === "owner",
        revision: sequenceOf(campaign, s.sceneId),
        size: floor.grid?.size,
    }
}
async function execute(
    s: Scope,
    a: Identity,
    kind: "tokens" | "drawings" | "group" | "barriers" | "vision" | "exploration",
    operation?: string,
    cmd?: unknown,
    observe?: Parameters<typeof tokenService>[5],
    capture?: (scene: RoomScene) => void,
) {
    const params = { id: s.id, path: operation ? ["commands"] : [] }
    const req = {
        url: "",
        method: operation ? "POST" : "GET",
        json: async () => cmd,
        headers: new Headers({
            "If-Match": String(s.version),
            "X-Access-Version": String(s.accessVersion),
            "X-Scene": s.sceneId,
            ...(operation ? { "X-Operation": operation } : {}),
        }),
    }
    const response = await (operation
        ? commitTable(s.id, req.headers, a, edit.parse({ kind, cmd }), true, capture)
        : kind === "tokens"
          ? tokenService(false, params, req, a, true, observe)
          : drawingService(params, req, a, true))
    return (await response.json()).data
}
export function allowedPositions(board: Board, items: Position[]) {
    return items.filter((i) => board.items.some((t) => t.id === i.id))
}
async function open(s: Scope, first: Identity, remove: () => void) {
    let scale = 0,
        stamp = "",
        solid = spatialIndex([])
    async function syncGeometry(board: Board) {
        const next = board.barriers?.stamp ?? ""
        if (stamp === next) return
        const row = await readBarrierGeometry({ campaignId: s.id, sceneId: s.sceneId })
        if (row.stamp !== next) throw missing()
        solid = spatialIndex(row.segments)
        stamp = next
    }
    const peers = new Map<string, Peer>(),
        gestures = new Gestures()
    /** Código de cada fonte de luz ou visão nesta sala: o id de um token oculto não sai do servidor. */
    const sourceKeys = new Map<string, string>()
    function sourceKey(id: string) {
        let key = sourceKeys.get(id)
        if (!key) sourceKeys.set(id, (key = crypto.randomUUID()))
        return key
    }
    const watching = new Map<string, string>()
    async function distribute(only?: string, scene?: RoomScene, requestId?: string) {
        let project: Awaited<ReturnType<typeof roomProjection>> | undefined
        for (const [id, last] of watching) {
            const q = peers.get(id)
            if (!q || !valid(q) || (only && only !== id)) continue
            try {
                project ??= await roomProjection(s, q.actor.id, scene)
                await verify(q)
            } catch (error) {
                if (!(error instanceof DomainError)) throw error
                drop(id)
                continue
            }
            const view = project(q.as ?? q.member, q.owner && !q.as)
            if (closed || peers.get(id) !== q || !valid(q)) continue
            const signature = JSON.stringify({ ...view, sequence: 0 })
            if (last === signature && !only) continue
            watching.set(id, signature)
            let size = 0,
                batch: typeof view.actors = []
            for (const a of view.actors) {
                const bytes = Buffer.byteLength(JSON.stringify(a))
                if (size + bytes > 24000 && batch.length) {
                    link.send(id, { type: "combat-part", actors: batch })
                    batch = []
                    size = 0
                }
                batch.push(a)
                size += bytes
            }
            link.send(id, { type: "combat-state", snapshot: { ...view, actors: batch }, ...(requestId ? { requestId } : {}) })
        }
    }
    function refresh(id: string) {
        if (!closed && s.id === id) chain = chain.then(() => distribute()).catch(() => link.close())
    }
    /** Outros andares da mesma campanha: a luta é uma só, e cada sala a projeta para quem está nela. */
    function refreshElsewhere() {
        for (const listener of listeners) if (listener !== refresh) listener(s.id)
    }
    /** Rolagem ou teste gravado em outro andar. */
    const relayed = (notice: TableNotice) => {
        if (closed || notice.campaignId !== s.id) return
        chain = chain
            .then(() => (notice.kind === "roll" ? announce("", notice.saved) : informCheck(notice.change, "")))
            .catch((err: unknown) => log.warn({ err }, "campaign.floors.relay-failed"))
    }
    const present: Parameters<typeof presentations.add>[0]=(campaignId,message)=>{
      if(closed||campaignId!==s.id)return
      chain=chain.then(async()=>{
        const {Shares}=await import('../../models/media')
        for(const [id,q] of peers){
          if(!valid(q)||q.as||q.owner||q.actor.realUserId!==q.actor.id)continue
          try{await verify(q)
          const allowed=await Shares.exists({_id:message.shareId,campaignId,revision:message.revision,presentationId:message.presentationId,revokedAt:null,recipients:q.member})
          if(allowed&&!closed&&peers.get(id)===q&&valid(q)&&!q.as)link.send(id,message)
          }catch{continue}
        }
      }).catch(()=>undefined)
    }
    /**
     * O som tem fila própria: não espera a reconstrução de luz e visão nem a atrasa. Ele não leva nada do mapa, então
     * também segue para quem está trocando de perspectiva e para o mestre em "Ver como".
     */
    let soundChain = Promise.resolve()
    const audible = (id: string, q: Peer) => !closed && peers.get(id) === q && q.actor.expires > Date.now()
    const sendSound = (id: string, event: SoundEvent | PlaybackEvent) => link.send(id, event)
    function queueSound(run: () => Promise<void>) {
        soundChain = soundChain.then(run).catch((err: unknown) => log.warn({ err }, "campaign.sound.failed"))
    }
    function greetSound(id: string, p: Peer) {
        queueSound(async () => {
            if (!audible(id, p)) return
            await verify(p)
            // Entra na distribuição antes da leitura: uma mudança no intervalo chega repetida, nunca perdida.
            p.hearing = true
            const view = await readSound(s.id)
            if (audible(id, p)) sendSound(id, { type: "sound-state", state: view(p.owner) })
            const { campaign } = await requireCampaignMember(s.id, p.actor.id)
            const state = await readPlayback(campaign, s.sceneId)
            if (state && audible(id, p)) sendSound(id, { type: "playback-state", state })
        })
    }
    /** O vídeo do mapa usa a fila do som: o estado não leva nada além da reprodução deste andar. */
    const play = ({ campaignId, state }: PlaybackNotice) => {
        if (closed || campaignId !== s.id || state.sceneId !== s.sceneId) return
        queueSound(async () => {
            await Promise.all(
                [...peers].map(async ([id, q]) => {
                    if (!q.hearing || !audible(id, q)) return
                    try {
                        await verify(q)
                    } catch {
                        return
                    }
                    if (audible(id, q)) sendSound(id, { type: "playback-state", state })
                }),
            )
        })
    }
    async function commandPlayback(id: string, { type: _, ...input }: Extract<ReturnType<typeof packet.parse>, { type: "playback" }>) {
        const p = peers.get(id)
        if (!p || !audible(id, p)) return
        const { operation } = input
        try {
            await verify(p)
            if (input.sceneId !== s.sceneId) throw missing()
            const { state } = await commitPlayback(s.id, { userId: p.actor.id, realUserId: p.actor.realUserId }, input)
            if (audible(id, p)) sendSound(id, { type: "playback-ack", operation, state })
        } catch (error) {
            if (!audible(id, p)) return
            if (!(error instanceof DomainError)) log.warn({ err: error }, "campaign.playback.command-failed")
            const { message, details } = error instanceof DomainError ? error : {}
            const state = (details as { state?: MapPlaybackView } | undefined)?.state
            sendSound(id, { type: "playback-refused", operation, error: message, state })
        }
    }
    const hear = ({ campaignId, view, effect }: SoundNotice) => {
        if (closed || campaignId !== s.id) return
        const targets = [...peers].filter(([id, q]) => q.hearing && audible(id, q))
        queueSound(async () => {
            await Promise.all(
                targets.map(async ([id, q]) => {
                    try {
                        await verify(q)
                    } catch {
                        return
                    }
                    if (!audible(id, q)) return
                    if (!effect) return sendSound(id, { type: "sound-state", state: view(q.owner) })
                    const { title, ...event } = effect
                    sendSound(id, { type: "sound-effect", effect: q.owner ? { ...event, title } : event })
                }),
            )
        })
    }
    async function commandSound(id: string, { type: _, ...input }: Extract<ReturnType<typeof packet.parse>, { type: "sound" }>) {
        const p = peers.get(id)
        if (!p || !audible(id, p)) return
        const { operation } = input
        try {
            await verify(p)
            const reply = await commitSound(s.id, { userId: p.actor.id, realUserId: p.actor.realUserId }, input)
            if (audible(id, p)) sendSound(id, { type: "sound-ack", operation, ...reply })
        } catch (error) {
            if (!audible(id, p)) return
            if (!(error instanceof DomainError)) log.warn({ err: error }, "campaign.sound.command-failed")
            const { message, code, details } = error instanceof DomainError ? error : {}
            const state = (details as { state?: SoundView } | undefined)?.state
            sendSound(id, { type: "sound-refused", operation, error: message, code, state })
        }
    }
    const lifetime: { timer?: ReturnType<typeof setInterval> } = {}
    const committing = new Set<string>()
    let closed = false,
        idle = Date.now(),
        pending = 0,
        spatialWrites = 0,
        // Comandos e trocas de perspectiva cujo estado espacial ainda não foi aplicado. Diferente de `spatialWrites`,
        // não espera os recortes: os quadros de movimento só aguardam o estado de colisão confirmado.
        settling = 0,
        chain = Promise.resolve(),
        bytes = 0
    const tiles = tileCache(s.id)
    const waiting: [{ type: string; id: string }, ReturnType<typeof packet.parse>][] = []
    function releaseFrames() {
        for (const [event, message] of waiting.splice(0)) {
            pending--
            if (!closed) void handle(event, message).catch(() => link.close())
        }
    }
    const link = await controller(
        `${s.id}:${s.sceneId}`,
        (event) => {
            if (closed) return
            if (pending > 256) {
                link.revoke(event.id)
                return
            }
            // A fila de gravações pode demorar mais que a validade da prévia.
            // Valide e encerre o gesto na chegada, mantendo o commit serial.
            let message: ReturnType<typeof packet.parse> | undefined
            if (event.type === "message") {
                const p = peers.get(event.id)
                if (!p || (!valid(p) && !(p.owner && p.generation && fresh(p))) || Buffer.byteLength(event.payload) > 65536) return
                if (!gestures.allowed(p.member)) return drop(event.id)
                try {
                    message = packet.parse(JSON.parse(event.payload))
                } catch {
                    return drop(event.id)
                }
                // A soltura envia comando e logo em seguida encerra o mesmo gesto.
                // Só esse encerramento aguarda a publicação (ou recusa) do comando.
                // Os quadros validam pelo estado de colisão confirmado: não esperam a reconstrução de quem entra
                // nem os recortes. Com comando ou troca de perspectiva ainda sem estado espacial aplicado, o
                // contexto pode mudar e o quadro espera só essa aplicação (`settling`), não a fila inteira.
                if (message.type === "sound") {
                    const request = message
                    queueSound(() => commandSound(event.id, request))
                    return
                }
                if (message.type === "playback") {
                    const request = message
                    queueSound(() => commandPlayback(event.id, request))
                    return
                }
                if (message.type === "cancel" && !committing.has(message.session)) {
                    void handle(event, message).catch(() => link.close())
                    return
                }
                if (message.type === "frame") {
                    if (!settling) void handle(event, message).catch(() => link.close())
                    else {
                        pending++
                        waiting.push([event, message])
                    }
                    return
                }
            }
            const deferred = spatialWrites > 0
            const sender = peers.get(event.id)
            const gesture = sender && gestures.current.get(sender.member)
            const finishing =
                message?.type === "command" &&
                (message.kind === "tokens" || message.kind === "group") &&
                ["move", "edit"].includes((message.cmd as { action?: string } | null)?.action ?? "") &&
                gesture?.connection === event.id
                    ? gesture.session
                    : undefined
            if (finishing) committing.add(finishing)
            const discard = !deferred && message?.type === "command" && message.finish ? prepareFinish(event.id, message) : undefined
            const spatial = message?.type === "command" || message?.type === "observe"
            let settled = true
            const settle = () => {
                if (settled) return
                settled = true
                if (--settling === 0) releaseFrames()
            }
            if (spatial) spatialWrites++
            pending++
            chain = chain
                .then(() => {
                    // Só o comando em execução segura os quadros, e só até aplicar o estado espacial:
                    // os que ainda esperam na fila não mudaram nada.
                    if (spatial) {
                        settled = false
                        settling++
                    }
                    return handle(
                        event,
                        message,
                        deferred && message?.type === "command" && message.finish ? prepareFinish(event.id, message) : discard,
                        settle,
                    )
                })
                .catch(() => link.close())
                .finally(() => {
                    if (finishing) committing.delete(finishing)
                    settle()
                    pending--
                    if (spatial && --spatialWrites === 0 && !closed) {
                        for (const [peer, q] of peers) if (q.pendingLight && valid(q)) drainLights(peer, q)
                    }
                })
        },
        () => {
            closed = true
            listeners.delete(refresh)
            presentations.delete(present)
            soundListeners.delete(hear)
            playbackListeners.delete(play)
            tableListeners.delete(relayed)
            departures.delete(depart)
            clearInterval(lifetime.timer)
            tiles.dispose()
            remove()
        },
    )
    const log = loggerFor({ module: "campaign-vision", campaignId: s.id })
    function clearLight(p: Peer) {
        p.lightEpoch = (p.lightEpoch ?? 0) + 1
        p.pendingLight = undefined
        const hadPreview = !!p.lit
        p.lit = undefined
        p.renewLight = false
        p.dragging?.clear()
        return hadPreview
    }
    /** Só desfaz um recorte já enviado: um vazio avulso denunciaria o movimento de uma luz oculta sem efeito na tela. */
    function endLight(id: string, p: Peer) {
        if (!p.lit) return
        p.lit = undefined
        link.send(id, { type: "terrain-preview", chunk: "{}", last: true, first: true })
    }
    function pruneLights(id: string, p: Peer) {
        if (!p.dragging?.size) return false
        let removed = false
        for (const [member, drag] of p.dragging) {
            const gesture = gestures.current.get(member)
            const sender = peers.get(drag.connection)
            if (
                sender &&
                valid(sender) &&
                !sender.as &&
                gesture?.connection === drag.connection &&
                gesture.session === drag.session &&
                !gesture.cancelled &&
                gesture.until > Date.now()
            )
                continue
            p.dragging.delete(member)
            removed = true
        }
        if (removed) renderLights(id, p)
        return removed
    }
    function previewLight(
        id: string,
        p: Peer,
        member: string,
        connection: string,
        session: string,
        moved?: Position[],
        leads?: Map<string, Lead>,
    ) {
        const view = p.perspective
        if (!view) return
        pruneLights(id, p)
        if (!moved?.length) return
        const active = (p.dragging ??= new Map())
        const visible = moved
            .map((move) => ({ ...move, lead: leads?.get(move.id) }))
            .filter((move) => view.movingLight({ ...move, sender: member }))
        if (visible.length) {
            const hidden = !visible.some((move) => view.followed({ ...move, sender: member }))
            active.set(member, { connection, session, moved: visible, hidden })
            if (!hidden) p.renewLight = true
        } else if (!active.delete(member)) return
        renderLights(id, p, !visible.length)
    }
    function renderLights(id: string, p: Peer, invalidate = true) {
        const view = p.perspective,
            active = p.dragging
        if (!view || !active) return
        if (invalidate) p.lightEpoch = (p.lightEpoch ?? 0) + 1
        if (!active.size) {
            p.pendingLight = undefined
            return endLight(id, p)
        }
        const epoch = p.lightEpoch,
            queued = performance.now()
        p.pendingLight = async () => {
            if (pruneLights(id, p)) return
            const measured = metrics()
            measured.queueMs = performance.now() - queued
            const drags = [...active]
            const compose = (list: typeof drags) =>
                view.preview(list.flatMap(([sender, drag]) => drag.moved.map((move) => ({ ...move, sender })))) ?? view.lights
            // Só o recorte da composição candidata fica na memória, ainda sem compressão, para ser reaproveitado no envio.
            let raster: PreviewRaster | undefined
            const crop = (list: typeof drags, frame?: Perspective["lights"][]) =>
                tiles.raster(view, compose(list), Object.keys(p.tiles ?? {}), measured, frame, raster)
            const halted = () => {
                if (closed || !valid(p) || peers.get(id) !== p || p.perspective !== view || p.lightEpoch !== epoch) return true
                // Um comando pode começar durante o recorte. Recalcule quando a fila liberar a entrega.
                if (spatialWrites) {
                    renderLights(id, p, false)
                    return true
                }
                return pruneLights(id, p)
            }
            // Repetir o mesmo recorte a cada quadro de um gesto oculto denunciaria o movimento.
            const recent = () => !p.renewLight && !!p.lit && Date.now() - p.lit.at < LIGHT_RENEWAL
            let effective = drags,
                text: string
            // Um gesto oculto que não muda a composição dos demais fica fora: a caixa dele mudaria a grade do recorte.
            // Compare com e sem ele, e não o gesto sozinho: duas luzes sobrepostas só escurecem a área se ambas saírem.
            // Função própria: no corpo do laço, o recorte descartado ficaria retido durante os próximos `await`.
            const weigh = async (drag: (typeof drags)[number]) => {
                const rest = effective.filter((other) => other !== drag)
                const frame = [compose(effective), compose(rest)]
                raster = await crop(effective, frame)
                const without = await crop(rest, frame)
                if (raster.signature !== without.signature) return
                effective = rest
                raster = without
            }
            try {
                if (drags.length > 1) for (const drag of drags.filter(([, d]) => d.hidden)) await weigh(drag)
                raster = await crop(effective)
                if (halted()) return
                // Pixels iguais aos do último envio: nada a comprimir, só a renovar se for a hora.
                const same = p.lit?.signature === raster.signature ? p.lit : undefined
                if (same && recent()) return
                text = same?.text ?? JSON.stringify(await tiles.encode(raster, measured))
            } catch (error) {
                // A prévia é descartável: sem ela, o gesto segue e a reconstrução ao soltar entrega a luz.
                log.warn({ err: error }, "campaign.vision.light-failed")
                return
            }
            if (halted()) return
            // A compressão pode igualar pixels quase idênticos.
            if (p.lit?.text === text && recent()) return
            const sending = performance.now(),
                count = Object.keys(raster.parts).length
            p.renewLight = false
            if (!count) endLight(id, p)
            else {
                p.lit = { signature: raster.signature, text, at: Date.now() }
                for (let i = 0; i < text.length; i += 32000)
                    link.send(id, { type: "terrain-preview", first: i === 0, last: i + 32000 >= text.length, chunk: text.slice(i, i + 32000) })
            }
            log.info(
                measurement({
                    ...measured,
                    tiles: count,
                    sendMs: performance.now() - sending,
                    bytes: Buffer.byteLength(text),
                }),
                "campaign.vision.light",
            )
        }
        drainLights(id, p)
    }
    function drainLights(id: string, p: Peer) {
        if (p.rendering || spatialWrites) return
        p.rendering = true
        void (async () => {
            try {
                while (p.pendingLight && !spatialWrites && !closed && peers.get(id) === p) {
                    const run = p.pendingLight
                    p.pendingLight = undefined
                    await run()
                }
            } finally {
                p.rendering = false
            }
        })().catch(() => link.close())
    }
    const drawings = new Map<string, Drawing>(),
        meta = link.doc.getMap("metadata")
    link.doc.on("update", (update: Uint8Array) => {
        bytes += update.length
        if (bytes > 12 * 1024 * 1024) link.close()
    })
    const fresh = (p: Peer) => Date.now() < Math.min(p.actor.expires, p.checked + 10000)
    const valid = (p: Peer) => p.active && fresh(p) && ((p.owner && !p.as) || !!p.perspective)
    function roster() {
        const members = Array.from(peers)
            .filter(([, p]) => valid(p))
            .map(([id, p]) => ({ id, member: p.member }))
        for (const { id } of members) link.send(id, { type: "roster", members, diceSince: peers.get(id)!.diceSince })
    }
    function drop(id: string) {
        watching.delete(id)
        peers.delete(id)
        for (const [peer, q] of peers) pruneLights(peer, q)
        gestures.orders.delete(id)
        link.revoke(id)
        roster()
    }
    /** Fora da fila: um cursor ou gesto que chegue depois da troca de andar já não encontra a conexão. */
    function depart(campaignId: string, memberId: string, sceneId: string) {
        if (closed || campaignId !== s.id || sceneId === s.sceneId) return
        for (const [id, q] of [...peers]) if (q.member === memberId) drop(id)
    }
    function releaseEnds(id: string, p: Peer) {
        const ends = p.heldEnds
        p.heldEnds = undefined
        for (const [member, end] of ends ?? []) {
            if (p.gesturesSeen?.get(member) !== end.session) continue
            p.gesturesSeen.delete(member)
            link.send(id, { type: "frame", member, session: end.session, sequence: end.sequence })
        }
    }
    async function verify(p: Peer) {
        const current = await check(s, p.actor)
        if (current.member !== p.member || current.owner !== p.owner) throw missing()
        p.checked = Date.now()
        return current
    }
    function prepareFinish(id: string, m: Extract<ReturnType<typeof packet.parse>, { type: "command" }>) {
        const p = peers.get(id)
        if (!p || !valid(p) || p.as || m.kind !== "drawings" || !m.finish) return
        const cmd = command.safeParse(m.cmd).data
        if (cmd?.action !== "create" || cmd.shape.text) return
        const { session, sequence } = m.finish
        const name = gestures.current.get(p.member)?.name
        if (!gestures.accept(p.member, id, session, sequence, true)) return
        const { shape } = cmd
        const visual =
            shape.kind === "measure"
                ? {
                      kind: "measure",
                      points: shape.points,
                      options: shape.options,
                      style: { color: shape.color, opacity: shape.opacity, stroke: shape.stroke },
                  }
                : { kind: "preview", shape }
        if (p.perspective && !visibleShape(p.perspective, shape)) return
        const recipients = [...peers].filter(
            ([, q]) => valid(q) && q.member !== p.member && (!q.perspective || visibleShape(q.perspective, shape)),
        )
        for (const [peer] of recipients)
            link.send(peer, { type: "finishing", member: p.member, operation: m.operation, session, sequence, visual, ...(name ? { name } : {}) })
        return () => {
            for (const [peer, q] of recipients)
                if (!closed && peers.get(peer) === q && valid(q))
                    link.send(peer, { type: "discard", member: p.member, operation: m.operation, session })
        }
    }
    function acting(p: Peer, token?: string) {
        const key = token ?? "",
            names = (p.names ??= new Map())
        let entry = names.get(key)
        if (!entry) {
            const created: { value?: string; settled?: boolean; promise: Promise<string | undefined> } = {
                promise: resolveActing(
                    { campaignId: s.id, sceneId: s.sceneId },
                    { memberId: p.member, userId: p.actor.id, owner: p.owner },
                    token,
                ).then(
                    (value) => {
                        created.settled = true
                        return (created.value = value)
                    },
                    () => {
                        created.settled = true
                        if (p.names?.get(key) === created) p.names.delete(key)
                        return undefined
                    },
                ),
            }
            entry = created
            names.set(key, entry)
        }
        return entry
    }
    /** `ready`: chamado quando o quadro autoritativo do destinatário está calculado, antes de esperar os recortes. */
    async function rebuild(id: string, p: Peer, operation?: string, scene?: RoomScene, drawingSequence?: number, ready?: () => void) {
        p.names?.clear()
        const hadPreview = clearLight(p)
        const previous = p.generation ? p.board : undefined
        const started = performance.now()
        const oldView = p.perspective
        // Até a revalidação abaixo, gestos são repassados pela última perspectiva autorizada.
        p.shown ??= { board: p.board, perspective: oldView }
        const shared = scene?.(p.as ?? p.member, p.owner && !p.as, p.as)
        if (shared) p.perspective = p.owner && !p.as ? undefined : shared.perspective
        const board: Board = shared
            ? { ...shared.board, undo: p.board.undo, redo: p.board.redo }
            : drawingSequence !== undefined
              ? { ...p.board, sequence: drawingSequence }
              : await execute(s, p.actor, "tokens", undefined, undefined, {
                    member: p.as,
                    receive(view, source) {
                        p.perspective = p.owner && !p.as ? undefined : view
                        p.map = { mapId: source.mapId, mapVersionId: source.mapVersionId }
                    },
                })
        await syncGeometry(board)
        // A colisão dos quadros já pode usar o quadro novo; a entrega de gestos a este destinatário fica suspensa
        // até o acesso atual dele ser revalidado (fora da transação): os quadros já trazem posições e revisões novas.
        p.spatial = board
        p.revalidating = true
        ready?.()
        // Se falhar, o destinatário deixa de receber gestos de vez, mesmo com a checagem anterior ainda em cache.
        const current = await verify(p).catch((error) => {
            p.active = false
            p.heldEnds = undefined
            throw error
        })
        if (
            closed ||
            peers.get(id) !== p ||
            !fresh(p) ||
            ((!p.owner || p.as) && !p.perspective) ||
            (board.sequence !== undefined && current.revision !== board.sequence)
        ) {
            p.active = false
            p.heldEnds = undefined
            if (p.spatial === board) p.spatial = undefined
            throw missing()
        }
        p.shown = { board, perspective: p.perspective }
        p.revalidating = false
        releaseEnds(id, p)
        const ambient = p.perspective?.ambient
        if (board.vision && p.map && (ambient?.persistent || ambient?.manualFog) && drawingSequence === undefined) {
            const { memoryFor } = await import("../exploration")
            const scope = { campaignId: s.id, sceneId: s.sceneId }
            board.vision.memory = (await memoryFor(scope, p.map, ambient, p.as ?? p.member, s.version, s.accessVersion)).manifest
        }
        if (board.vision?.ambient && (board.vision.ambient.manualFog || board.vision.ambient.persistent))
            board.vision = { ...board.vision, fogRevision: board.sequence }
        if (board.vision && p.perspective && drawingSequence === undefined)
            Object.assign(board.vision, { scene: p.perspective.scene(sourceKey), walls: p.perspective.walls() })
        const sameScope = previous && previous.vision?.as === board.vision?.as && oldView?.scopeKey === p.perspective?.scopeKey
        const measured = metrics()
        const next = sameScope && p.tiles ? p.tiles : p.perspective && p.map ? await tiles(p.perspective, p.map, measured) : {}
        const { revision: sequence } = await verify(p)
        if (
            closed ||
            peers.get(id) !== p ||
            !fresh(p) ||
            ((!p.owner || p.as) && !p.perspective) ||
            (board.sequence !== undefined && sequence !== board.sequence)
        ) {
            if (p.spatial === board) p.spatial = undefined
            throw missing()
        }
        p.board = board
        if (p.spatial === board) p.spatial = undefined
        p.shown = undefined
        if (!board.vision) {
            if (hadPreview) link.send(id, { type: "terrain-preview", chunk: "{}", last: true, first: true })
            return deliver(id, p)
        }
        const removed = Object.keys(p.tiles ?? {}).filter((k) => !next[k])
        const diff = Object.fromEntries(Object.entries(next).filter(([k, v]) => p.tiles?.[k] !== v))
        p.tiles = next
        const visible =
            sameScope && !operation && p.visibleDrawings
                ? p.visibleDrawings
                : [...drawings.values()].filter((d) => !p.perspective || visibleShape(p.perspective, d.shape))
        const changed =
            !previous ||
            previous.vision?.as !== board.vision.as ||
            visible.length !== p.visibleDrawings?.length ||
            visible.some((d, i) => p.visibleDrawings?.[i] !== d)
        const lostDrawing = changed && p.visibleDrawings?.some((old) => !visible.some((d) => d.id === old.id))
        p.visibleDrawings = visible
        const document = changed ? encodeDrawings(visible) : undefined
        const byId = new Map(previous?.items.map((t) => [t.id, t]))
        const replace = previous?.vision?.as !== board.vision.as
        const items = replace ? board.items : board.items.filter((t) => JSON.stringify(byId.get(t.id)) !== JSON.stringify(t))
        const order = board.items.map((t) => t.id)
        const revoked = previous?.items.filter((t) => !order.includes(t.id)).map((t) => t.id) ?? []
        if (
            previous &&
            !changed &&
            !items.length &&
            !revoked.length &&
            !removed.length &&
            !Object.keys(diff).length &&
            JSON.stringify(previous.barriers) === JSON.stringify(board.barriers) &&
            JSON.stringify(previous.vision) === JSON.stringify(board.vision) &&
            JSON.stringify(previous.passages) === JSON.stringify(board.passages) &&
            !operation
        ) {
            // Sem nova perspectiva, a prévia precisa de uma limpeza explícita.
            if (hadPreview) link.send(id, { type: "terrain-preview", chunk: "{}", last: true, first: true })
            return
        }
        const generation = ++p.generation
        p.gesturesSeen?.clear()
        const batch = {
            replace,
            board: {
                ...board,
                items,
                vision: {
                    ...board.vision,
                    memory: memoryDelta(replace ? undefined : previous?.vision?.memory, board.vision.memory),
                    ...sceneDelta(replace ? undefined : previous?.vision, board.vision),
                    tiles: replace ? next : diff,
                },
            },
            removed,
            order,
            revoked,
            document,
            operation,
            revision: Number(meta.get("revision")),
        }
        const sentTiles = batch.board.vision.tiles
        const chunks = fragments(batch, generation)
        if (
            previous &&
            p.perspective &&
            (previous.barriers?.stamp !== board.barriers?.stamp ||
                previous.vision?.memory?.scope !== board.vision.memory?.scope ||
                oldView?.observerIds !== p.perspective.observerIds ||
                lostDrawing ||
                // A saída isolada de um ocupante é aplicada no lote, sem invalidar o terreno.
                (revoked.length && (removed.length || Object.keys(diff).length)) ||
                previous.vision?.empty !== board.vision.empty)
        )
            link.send(id, { type: "cover" })
        const sending = performance.now()
        for (const part of chunks) link.send(id, part)
        const sendMs = performance.now() - sending
        log.info(
            measurement({
                ...measured,
                tiles: Object.keys(sentTiles).length,
                totalMs: performance.now() - started,
                perspectiveMs: p.perspective?.calculationMs,
                objects: p.perspective?.objects,
                sendMs,
                bytes: chunks.reduce((n, c) => n + Buffer.byteLength(JSON.stringify(c)), 0),
            }),
            "campaign.vision.rebuild",
        )
    }
    function deliver(id: string, p: Peer) {
        // O quadro completo pode ultrapassar o limite stateless. A fila da sala
        // mantém os lotes contíguos até a entrega da última parte.
        const { items, barriers, ...header } = p.board
        if (barriers) {
            const text = JSON.stringify(barriers)
            for (let i = 0; i < text.length; i += 18000) link.send(id, { type: "boardData", chunk: text.slice(i, i + 18000) })
        }
        let batch: View[] = [],
            size = 0
        for (const item of items) {
            const length = Buffer.byteLength(JSON.stringify(item))
            if (size + length > 24000 && batch.length) {
                link.send(id, { type: "boardPart", part: batch })
                batch = []
                size = 0
            }
            batch.push(item)
            size += length
        }
        link.send(id, { type: "board", board: { ...header, items: batch } })
    }
    /** Executa a entrega em cada conexão indicada depois de revalidar o acesso dela. */
    async function deliverTo(wanted: (q: Peer, id: string) => boolean, send: (id: string, q: Peer) => void) {
        await Promise.all(
            [...peers].map(async ([peer, q]) => {
                if (!valid(q) || !wanted(q, peer)) return
                try {
                    await verify(q)
                } catch {
                    return drop(peer)
                }
                if (!closed && peers.get(peer) === q && valid(q) && wanted(q, peer)) send(peer, q)
            }),
        )
    }
    /** Rolagem recém-gravada: só as conexões que podem lê-la recebem algo. Durante o "Ver como", o mestre vê só as públicas. */
    async function announce(id: string, saved: Awaited<ReturnType<typeof commitRoll>>, operation?: string) {
        const { repeated } = saved
        const readerOf = (q: Peer) => ({ memberId: q.member, owner: q.owner && !q.as })
        // Duas abas do mestre podem ter leituras diferentes: uma na própria visão e outra em "Ver como".
        const keyOf = (q: Peer) => JSON.stringify(readerOf(q))
        const reads = (q: Peer) => canReadRoll(saved, readerOf(q))
        // O mesmo leitor escolhe e numera a rolagem: outro escopo na posição contaria as que ele não recebe.
        const positions = new Map<string, number>()
        await Promise.all(
            [...new Map([...peers].filter(([peer, q]) => reads(q) && (!repeated || peer === id)).map(([, q]) => [keyOf(q), readerOf(q)]))].map(
                async ([key, reader]) => positions.set(key, await rollPosition(s.id, reader, saved.order)),
            ),
        )
        await deliverTo(
            (q, peer) => (peer === id && !!operation) || (!repeated && reads(q)),
            (peer, q) => {
                const sequence = positions.get(keyOf(q))
                const allowed = reads(q) && sequence !== undefined
                const entry = { sequence, ...saved.entry }
                if (!repeated && allowed) link.send(peer, { type: "dice-result", entry, ...(q.as ? { as: q.as } : {}) })
                if (peer === id && operation) link.send(peer, { type: "dice-ack", operation, ...(allowed ? { entry } : {}) })
            },
        )
    }
    /** Estado do pedido para o mestre e os jogadores afetados. Cada um recebe a própria visão. */
    async function informCheck({ campaignId, check, members }: CheckChange, id: string) {
        const view = await checkViews(campaignId, { _id: check })
        await deliverTo(
            (q, peer) => !q.as && (peer === id || q.owner || members.includes(q.member)),
            (peer, q) => {
                for (const row of view({ memberId: q.member, owner: q.owner })) link.send(peer, { type: "check-state", check: row })
            },
        )
    }
    async function handle(
        { type, id }: { type: string; id: string },
        m?: ReturnType<typeof packet.parse>,
        discard?: () => void,
        settle?: () => void,
    ) {
        const p = peers.get(id)
        if (!p) return discard?.()
        if (type === "leave") return drop(id)
        if (type === "join") {
            try {
                // A entrada e os lançamentos passam pela mesma fila. Congele o corte no join, não na emissão do token.
                const { campaignId } = await verify(p)
                p.diceSince = await rollPosition(campaignId, { memberId: p.member, owner: p.owner })
                await rebuild(id, p)
                p.active = true
                roster()
                greetSound(id, p)
            } catch {
                drop(id)
            }
            return
        }
        if (!m || m.type === "sound" || m.type === "playback" || !valid(p)) return discard?.()
        if (m.type === "observe") {
            if (!p.owner) return drop(id)
            p.active = false
            p.perspective = undefined
            // Cursores à espera do nome não podem sair depois da troca de perspectiva.
            p.cursorSequence = (p.cursorSequence ?? 0) + 1
            p.as = m.member
            await rebuild(id, p)
            p.active = true
            await distribute(id)
            return
        }
        if (p.as && m.type !== "combat-watch") {
            if (m.type === "combat") link.send(id, { type: "combat-refused", operation: m.operation })
            if (m.type === "dice-roll" || m.type === "sheet-roll") link.send(id, { type: "dice-refused", operation: m.operation })
            if (m.type === "check-open" || m.type === "check-cancel" || m.type === "check-roll" || m.type === "check-dismiss")
                link.send(id, { type: "check-refused", operation: m.operation })
            if (m.type === "command") link.send(id, { type: "refused", operation: m.operation })
            return discard?.()
        }
        if (m.type === "cursor") {
            if (!p.cursor) return
            // O nome acompanha a seleção do próprio pacote: sem ele em cache, o pacote espera a resolução e só
            // o mais recente é entregue, sem reaproveitar o nome do token anterior.
            const known = acting(p, m.as),
                sequence = (p.cursorSequence = (p.cursorSequence ?? 0) + 1),
                point = m.point
            const relay = (name?: string) => {
                if (closed || peers.get(id) !== p || p.cursorSequence !== sequence || !valid(p) || p.as || !p.cursor) return
                for (const [peer, q] of peers)
                    if (valid(q) && q.member !== p.member)
                        link.send(peer, {
                            type: "cursor",
                            id,
                            point: point && q.perspective && !q.perspective.sees(point) ? null : point,
                            ...(name ? { name } : {}),
                        })
            }
            if (known.settled) relay(known.value)
            else void known.promise.then(relay)
            return
        }
        if (m.type === "combat-watch") {
            await verify(p)
            watching.set(id, "")
            await distribute(id, undefined, m.requestId)
            return
        }
        if (m.type === "combat") {
            await verify(p)
            if (closed || !valid(p) || peers.get(id) !== p) return
            const { operation, cmd, revision } = m
            let confirmed: number
            try {
                confirmed = await commitCombat(s, p.actor, { operation, cmd, revision })
            } catch (error) {
                if (error instanceof DomainError || error instanceof ZodError) link.send(id, { type: "combat-refused", operation })
                else link.close()
                return
            }
            await distribute()
            refreshElsewhere()
            await verify(p)
            if (!closed && valid(p)) link.send(id, { type: "combat-ack", operation, revision: confirmed })
            return
        }
        if (m.type === "dice-roll" || m.type === "sheet-roll") {
            const { type: kind, ...input } = m
            const { operation } = input
            let saved
            try {
                await verify(p)
                if (closed || !valid(p) || peers.get(id) !== p) return
                saved = await commitRoll(s, p.actor, input)
            } catch (error) {
                if (error instanceof DomainError || error instanceof ZodError) link.send(id, { type: "dice-refused", operation })
                else link.close()
                return
            }
            // Fora da pública nada mudou para os demais: nenhum aviso acompanha a rolagem.
            if (kind === "sheet-roll" && (saved.visibility ?? "public") === "public") {
                await distribute()
                refreshElsewhere()
            }
            await announce(id, saved, operation)
            if (!saved.repeated) shareTable({ campaignId: s.id, kind: "roll", saved }, relayed)
            return
        }
        if (m.type === "check-open" || m.type === "check-cancel" || m.type === "check-roll" || m.type === "check-dismiss") {
            const { type: kind, ...input } = m
            const { operation } = input
            let change: CheckChange | undefined, saved: Awaited<ReturnType<typeof commitRoll>> | undefined
            try {
                await verify(p)
                if (closed || !valid(p) || peers.get(id) !== p) return
                if (kind === "check-roll") saved = await commitRoll(s, p.actor, input)
                else change = await { "check-open": openCheck, "check-cancel": cancelCheck, "check-dismiss": dismissCheck }[kind](s, p.actor, input)
            } catch (error) {
                if (error instanceof DomainError || error instanceof ZodError) link.send(id, { type: "check-refused", operation })
                else link.close()
                return
            }
            const informed = change ?? { campaignId: s.id, check: (m as { check: string }).check, members: [p.member] }
            if (saved) await announce(id, saved)
            await informCheck(informed, id)
            if (saved && !saved.repeated) shareTable({ campaignId: s.id, kind: "roll", saved }, relayed)
            shareTable({ campaignId: s.id, kind: "check", change: informed }, relayed)
            if (!closed && peers.get(id) === p && valid(p)) link.send(id, { type: "check-ack", operation })
            return
        }
        if (m.type === "command") {
            const { operation, kind } = m
            let committed = false
            try {
                await verify(p)
                if (closed || !valid(p) || peers.get(id) !== p) return discard?.()
                let scene: RoomScene | undefined
                const result = await execute(s, p.actor, kind, operation, m.cmd, undefined, (value) => {
                    scene = value
                })
                committed = true
                if (closed) return
                if (result.repeated) {
                    discard?.()
                    link.send(id, { type: "ack", operation, result: { revision: result.revision, created: result.created, synced: true } })
                    return
                }
                if (result.cursor)
                    for (const [peer, q] of peers)
                        if (valid(q) && q.member === p.member && !q.as && q.actor.realUserId === p.actor.realUserId) {
                            q.board.undo = result.cursor.undo
                            q.board.redo = result.cursor.redo
                            link.send(peer, { type: "history", cursor: result.cursor })
                        }
                if (result.updates?.length) {
                    if (result.drawingRevision !== Number(meta.get("revision")) + 1) return link.close()
                    for (const { id, after } of result.updates)
                        if (after) drawings.set(id, after)
                        else drawings.delete(id)
                    meta.set("revision", result.drawingRevision)
                }
                if (result.refreshTokens || result.refreshBarriers || result.moved?.length || result.updates?.length) {
                    const spatial = result.refreshTokens || result.refreshBarriers || result.moved?.length
                    if (scene && scene.stamp !== stamp) {
                        solid = spatialIndex(scene.segments)
                        stamp = scene.stamp
                    }
                    // Preencha o cache antes de o mestre consultar as fontes ausentes e o combate consumir as mesmas vistas.
                    if (scene)
                        for (const q of peers.values()) if (valid(q) && q.perspective) scene.previous.set(q.as ?? q.member, q.perspective)
                    // Os quadros de movimento seguem assim que todo destinatário tem o quadro novo, sem esperar os recortes.
                    const readies: Promise<void>[] = []
                    const staged = (run: (ready: () => void) => Promise<void>) => {
                        const ready = Promise.withResolvers<void>()
                        readies.push(ready.promise)
                        return run(ready.resolve).finally(ready.resolve)
                    }
                    const rebuilds = [
                        spatial ? distribute(undefined, scene) : undefined,
                        ...[...peers].map(([peer, q]) => {
                            if (!valid(q)) return
                            if (
                                !spatial &&
                                q.perspective &&
                                q.member !== p.member &&
                                !result.updates.some(
                                    ({ id, after }: { id: string; after?: Drawing }) =>
                                        q.visibleDrawings?.some((d) => d.id === id) || (after && visibleShape(q.perspective!, after.shape)),
                                )
                            )
                                return
                            return staged((ready) =>
                                rebuild(
                                    peer,
                                    q,
                                    result.updates?.length ? operation : undefined,
                                    scene,
                                    spatial ? undefined : result.cursor?.sequence,
                                    ready,
                                ),
                            )
                        }),
                    ]
                    void Promise.all(readies).then(() => settle?.())
                    await Promise.all(rebuilds)
                    if (result.refreshTokens) refreshElsewhere()
                }
                link.send(id, {
                    type: "ack",
                    operation,
                    result: { revision: result.revision, created: result.created, item: result.item, synced: true },
                })
            } catch (error) {
                discard?.()
                // Em falhas de infraestrutura o commit pode já ter ocorrido.
                // A reconexão consulta o UUID antes de tentar novamente.
                if (!committed && (error instanceof DomainError || error instanceof ZodError))
                    link.send(id, {
                        type: "refused",
                        operation,
                        // Só a colisão tem motivo próprio. Os demais códigos não saem da sala.
                        ...(error instanceof DomainError && error.code === MOVE_BLOCKED ? { code: MOVE_BLOCKED } : {}),
                    })
                else link.close()
            }
            return
        }
        if (m.type === "reserve") {
            try {
                await verify(p)
            } catch {
                return drop(id)
            }
            if (closed || peers.get(id) !== p) return
            const name = await acting(p, m.as).promise
            if (closed || peers.get(id) !== p) return
            const session = gestures.reserve(p.member, id, m.requestId, m.order, Date.now(), name)
            if (session) for (const [peer, q] of peers) pruneLights(peer, q)
            if (session) link.send(id, { type: "reserved", requestId: m.requestId, session, ...(name ? { name } : {}) })
            return
        }
        const pulse = m.type === "frame" && "kind" in m.value && ["focus", "ping"].includes(m.value.kind)
        if (!gestures.accept(p.member, id, m.session, m.sequence, m.type === "cancel" || pulse)) return
        const value = m.type === "frame" ? m.value : null
        let moved: Position[] | undefined
        // Quem conduz cada acompanhante fica fora de `moved`, cujos itens são enviados aos observadores.
        const leads = new Map<string, Lead>()
        if (value && "action" in value && value.action === "transform") {
            // Alças de tamanho e rotação: só o mestre, sobre a revisão atual; luz e colisão esperam a soltura.
            if (!p.owner || p.as) return
            const t = (p.spatial ?? p.board).items.find((i) => i.id === value.target.id && i.canMove && i.revision === value.target.revision)
            if (!t) return
            moved = [{ id: t.id, revision: t.revision, position: value.position, size: value.size, rotation: value.rotation }]
        } else if (value && "action" in value) {
            const { items } = p.spatial ?? p.board
            const targets = value.targets.flatMap(
                (ref) => items.find((i) => i.id === ref.id && i.canMove && i.revision === ref.revision) ?? [],
            )
            if (targets.length !== value.targets.length) return
            const group = leaders(targets)
            const delta = add(value.position, group[0].position, -1)
            const gesture = gestures.current.get(p.member)!,
                frame = m.type === "frame" ? m : undefined
            if (!p.owner && staleCut(gesture, frame?.cut)) return
            if (!p.owner && ((value.stamp ?? "") !== stamp || (stamp && !scale))) {
                cutTrail(gesture)
                link.send(id, { type: "obstructed", session: m.session, sequence: m.sequence })
                return
            }
            if (!p.owner && stamp) {
                const context = JSON.stringify([stamp, scale, value.targets.map((r) => [r.id, r.revision])])
                const verdict = advance(
                    gesture,
                    { from: frame?.from ?? 0, sent: value.path ?? [], delta, context, cut: frame?.cut },
                    (path, start) => validPrefix(group, path, scale, solid, start),
                )
                if (!verdict) return
                if (verdict.blocked) {
                    const { count, tip } = gesture.trail!
                    link.send(id, { type: "obstructed", session: m.session, sequence: m.sequence, count, delta: count ? tip : undefined })
                    return
                }
                link.send(id, { type: "allowed", session: m.session, sequence: m.sequence, delta, count: gesture.trail!.count })
            }
            const place = (t: Position) => ({ id: t.id, revision: t.revision, position: add(t.position, delta) })
            moved = group.map(place)
            // O quadro do jogador não traz os membros ocultos: eles vêm da perspectiva, que só existe no servidor.
            for (const lead of group)
                for (const t of p.perspective ? p.perspective.carried([lead]) : followers(items, [lead])) {
                    leads.set(t.id, place(lead))
                    moved.push(place(t))
                }
        } else if (value && ((value.kind === "focus" && !p.owner) || (value.kind === "preview" && value.shape.text))) return
        const authorized = (q: Peer) => q.shown ?? { board: q.board, perspective: q.perspective }
        for (const [peer, q] of peers) {
            if (valid(q) && q.perspective && ((moved && value && "action" in value && value.action === "move") || !value))
                previewLight(peer, q, p.member, id, m.session, moved, leads)
            if (!valid(q) || q.member === p.member) continue
            if (q.revalidating) {
                // O encerramento de um gesto que este destinatário já vê espera a aprovação; o resto não sai.
                const shown = !value && q.gesturesSeen?.get(p.member)
                if (shown) (q.heldEnds ??= new Map()).set(p.member, { session: shown, sequence: m.sequence })
                continue
            }
            const view = authorized(q).perspective
            const items = moved && allowedPositions(authorized(q).board, moved).filter((t) => !view || view.sees(t.position))
            let session = m.session
            if (!value || (items && !items.length)) {
                // Outra aba pode ter substituído o gesto sem ficar visível para este destinatário.
                const shown = q.gesturesSeen?.get(p.member)
                if (!shown) continue
                session = shown
                q.gesturesSeen?.delete(p.member)
            }
            if (
                value &&
                "kind" in value &&
                ((view && !visibleVisual(view, value)) || (authorized(p).perspective && !visibleVisual(authorized(p).perspective!, value)))
            )
                continue
            if (!pulse && value && (!items || items.length)) (q.gesturesSeen ??= new Map()).set(p.member, session)
            const name = gestures.current.get(p.member)?.name
            link.send(peer, {
                type: "frame",
                member: p.member,
                session,
                sequence: m.sequence,
                items,
                visual: moved ? undefined : value,
                ...(name && !moved ? { name } : {}),
            })
        }
    }
    try {
        const start = await check(s, first)
        scale = start.size ?? 0
        const board = await execute(s, first, "drawings")
        for (const d of board.items) drawings.set(d.id, d)
        meta.set("version", s.version)
        meta.set("revision", board.revision)
        await link.flush()
        if ((await check(s, first)).revision !== start.revision || closed) throw missing()
    } catch (e) {
        link.close()
        throw e
    }
    listeners.add(refresh)
    presentations.add(present)
    soundListeners.add(hear)
    playbackListeners.add(play)
    tableListeners.add(relayed)
    departures.add(depart)
    lifetime.timer = setInterval(() => {
        if (peers.size) idle = Date.now()
        if (Date.now() - idle > 35000) link.close()
        for (const [id, p] of peers) {
            pruneLights(id, p)
            if (p.actor.expires <= Date.now() || (!p.active && p.until <= Date.now()) || Date.now() - p.checked >= 10000) drop(id)
            else if (Date.now() - p.checked >= 5000) void verify(p).catch(() => drop(id))
        }
    }, 1000)
    return async (a: Identity, clientId: number, cursor: boolean) => {
        const current = await check(s, a)
        const board = await execute(s, a, "tokens")
        if (closed || peers.size >= 128) throw missing()
        const g = await link.grant(clientId, false)
        if (closed || peers.size >= 128 || a.expires <= Date.now()) {
            link.revoke(g.id)
            throw missing()
        }
        peers.set(g.id, { ...current, cursor, diceSince: 0, generation: 0, actor: a, board, active: false, checked: Date.now(), until: g.until })
        return g
    }
}
const globalRooms = globalThis as typeof globalThis & { __campaignRooms?: Map<string, ReturnType<typeof open>> }
const rooms = (globalRooms.__campaignRooms ??= new Map<string, ReturnType<typeof open>>())
export async function admit(s: Scope, a: Identity, clientId: number, cursor: boolean) {
    await check(s, a)
    const key = JSON.stringify(s)
    let room = rooms.get(key)
    if (!room) {
        if (rooms.size >= 64) throw missing()
        const remove = () => {
            if (rooms.get(key) === room) rooms.delete(key)
        }
        room = open(s, a, remove).catch((e) => {
            remove()
            throw e
        })
        rooms.set(key, room)
    }
    return (await room)(a, clientId, cursor)
}
