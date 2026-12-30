import { edit } from "../../table/editor/schema"
import { loggerFor } from "@/lib/logger"
import { visibleVisual, visibleShape, type Perspective, type Sight } from "../vision-projection"
import { fragments, memoryDelta } from "../../vision/reconciliation"
import { sceneDelta, type Glimpse, type Revealed } from "../../vision/scene"
import { encodeDrawings } from "./vision-drawings"
import { performance } from "node:perf_hooks"
import { readBarrierGeometry } from "../barrier-scenes"
import type { Segment } from "../../barriers/schema"
import { RoomCollision } from "../engine/collision"
import { commitTable } from "../table-commands"
import { controller } from "@/features/hocuspocus/server/controller"
import { resolveAccess, requirePermissions } from "@/features/perfix/server/access"
import { currentSessionVersion } from "@/features/auth/auth-options"
import { requireCampaignMember, missing } from "../access"
import { requireFloor, sequenceOf } from "../floors/access"
import { departures, shareTable, tableListeners, type TableNotice } from "../floors/hub"
import { tokenService } from "../tokens"
import { drawingService } from "../drawings"
import { Gestures, advance, cutTrail, packet, staleCut } from "./gestures"
import { Drags, type Lead, type Route } from "./drags"
import { reveal } from "./glimpses"
import type { Board, View } from "../../tokens/schema"
import type { Drawing } from "../../drawings/schema"
import { command } from "../../drawings/schema"
import { followers, leaders } from "../../tokens/groups"
import { add } from "../../maps/geometry"
import { DomainError } from "@/lib/api/route"
import { ZodError } from "zod"
import { MOVE_BLOCKED } from "../../barriers/blocked"
import { commitRoll, rollPosition } from "../dice-rolls"
import { canReadRoll } from "../dice-access"
import { cancelCheck, checkViews, dismissCheck, openCheck, openInitiative, type CheckChange } from "../checks"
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
import { requirePlayable } from "../adventures/playable"
import { campaignFailure, countBytes, countCampaign, countLost, countRoomClosed, countRoomOpened, recoveryProof } from "../telemetry"
import type { CampaignRoomClose } from "../../telemetry-catalog"

type Identity = { id: string; realUserId: string; viewAs: string; expires: number; sessionVersion: unknown }
type Scope = { id: string; sceneId: string; version: number; accessVersion: number }
/** Intervalo mínimo entre duas buscas do que os arrastes em curso revelam. */
const GLIMPSE_INTERVAL = 100
type Peer = {
    /** Gesto que este destinatário acompanha de cada membro. `drag`: arraste de tokens, que um lote pode encerrar. */
    gesturesSeen?: Map<string, { session: string; drag: boolean }>
    /** Quadros de gesto já enviados a este destinatário, por autor: a ordem que ele usa para descartar os atrasados. */
    deliveries?: Map<string, number>
    /** Percepção com os arrastes em curso, refeita quando a perspectiva ou algum arraste muda. */
    sight?: { base: Perspective; version: number; view: Sight }
    /** O que este destinatário recebeu por causa de um arraste ainda não gravado. */
    glimpse?: Glimpse
    map?: { mapId: string; mapVersionId: string }
    visibleDrawings?: Drawing[]
    perspective?: Perspective
    as?: string
    /** Nomes de autoria por token selecionado (`""` sem token), refeitos a cada reconstrução. */
    names?: Map<string, { value?: string; settled?: boolean; promise: Promise<string | undefined> }>
    cursorSequence?: number
    generation: number
    cursor: boolean
    actor: Identity
    member: string
    owner: boolean
    active: boolean
    until: number
    board: Board
    /** Quadro já calculado da reconstrução em curso, antes da segunda conferência do acesso: os quadros de movimento validam e filtram por ele. */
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
type Position = Pick<View, "id" | "position" | "revision"> & Partial<Pick<View, "size" | "rotation">>
const round = (ms: number) => Math.round(ms * 100) / 100
/** Medição de uma reconstrução: só tempos e contagens, nunca o conteúdo do mapa. */
function measurement(m: Record<string, number | undefined>) {
    return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v !== undefined && k.endsWith("Ms") ? round(v) : v]))
}
/** Lotação não é falta de acesso: quem chama pode tentar de novo. */
const full = () => new DomainError(503, "A mesa está cheia agora. Tente de novo em instantes.", "TABLE_FULL")
async function check(s: Scope, a: Identity) {
    if (a.expires <= Date.now() || (await currentSessionVersion(a.realUserId)) !== (a.sessionVersion ?? 0)) throw missing()
    const access = await resolveAccess(a.realUserId, a.viewAs)
    requirePermissions(access, "campaigns.play")
    const { campaign, member } = await requireCampaignMember(s.id, a.id)
    requirePlayable(campaign)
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
export function allowedPositions(known: { id: string }[], items: Position[]) {
    return items.filter((i) => known.some((t) => t.id === i.id))
}
async function open(s: Scope, first: Identity, remove: () => void) {
    const log = loggerFor({ module: "campaign-vision", campaignId: s.id })
    let scale = 0,
        stamp = ""
    const solid = new RoomCollision()
    async function syncGeometry(board: Board) {
        const next = board.barriers?.stamp ?? ""
        if (stamp === next) return
        const row = await readBarrierGeometry({ campaignId: s.id, sceneId: s.sceneId })
        if (row.stamp !== next) throw missing()
        if (setGeometry(next, row.segments)) lookSoon()
    }
    /**
     * Troca as paredes da colisão e confere de novo o caminho de cada arraste de jogador. O que não passa mais deixa de
     * valer na hora, sem esperar o cancelamento. Informa se algum saiu.
     */
    function setGeometry(next: string, segments: Segment[]) {
        solid.set(segments)
        stamp = next
        return drags.prune((_, { route }) => !route || solid.prefix(route.group, route.path, scale) === route.path.length)
    }
    const peers = new Map<string, Peer>(),
        gestures = new Gestures(),
        drags = new Drags()
    let looked = 0,
        looking: ReturnType<typeof setTimeout> | undefined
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
        if (!closed && s.id === id) chain = chain.then(() => distribute()).catch(fail)
    }
    /** Outros andares da mesma campanha: a luta é uma só, e cada sala a projeta para quem está nela. */
    function refreshElsewhere() {
        for (const listener of listeners) if (listener !== refresh) listener(s.id)
    }
    /**
     * A cena mudou por fora da sala (editor do mestre). Os quadros de movimento esperam a geometria nova, e um arraste em curso continua
     * se o caminho dele ainda vale. Se algo falhar, a sala fecha e todos releem ao reconectar.
     */
    function resync() {
        settling++
        chain = chain
            .then(async () => {
                if (closed) return
                const row = await readBarrierGeometry({ campaignId: s.id, sceneId: s.sceneId })
                if (row.stamp !== stamp && setGeometry(row.stamp, row.segments)) lookSoon()
                await Promise.all([distribute(), ...[...peers].map(([id, q]) => (valid(q) ? rebuild(id, q) : undefined))])
                refreshElsewhere()
            })
            .catch(fail)
            .finally(() => {
                if (--settling === 0) releaseFrames()
            })
    }
    /** Rolagem ou teste gravado em outro andar, ou mudança desta cena feita por fora da sala. */
    const relayed = (notice: TableNotice) => {
        if (closed || notice.campaignId !== s.id) return
        if (notice.kind === "scene") {
            if (notice.sceneId === s.sceneId) resync()
            return
        }
        chain = chain
            .then(() => (notice.kind === "roll" ? announce("", notice.saved) : informCheck(notice.change, "")))
            .catch((err: unknown) => log.warn({ err }, "campaign.floors.relay-failed"))
    }
    const present: Parameters<typeof presentations.add>[0]=(campaignId,message,members)=>{
      if(closed||campaignId!==s.id)return
      chain=chain.then(async()=>{
        const {Shares}=await import('../../models/media')
        const {JournalEntries}=await import('../../models/journal')
        const {journalVisibilityFilter}=await import('../journal/visibility')
        for(const [id,q] of peers){
          if(!valid(q)||q.as||q.owner||q.actor.realUserId!==q.actor.id||(members&&!members.includes(q.member)))continue
          try{await verify(q)
          const allowed=message.type==='document-present'
            ?await JournalEntries.exists({...journalVisibilityFilter({campaignId,memberId:q.member,owner:false}),_id:message.entryId})
            :await Shares.exists({_id:message.shareId,campaignId,revision:message.revision,presentationId:message.presentationId,revokedAt:null,recipients:q.member})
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
        // não espera a entrega: os quadros de movimento só aguardam o estado de colisão confirmado.
        settling = 0,
        chain = Promise.resolve(),
        bytes = 0
    const waiting: [{ type: string; id: string }, ReturnType<typeof packet.parse>][] = []
    function releaseFrames() {
        for (const [event, message] of waiting.splice(0)) {
            pending--
            if (!closed) void handle(event, message).catch(fail)
        }
    }
    let counted = false
    /** Falha técnica: a sala fecha para todos se recuperarem. O registro diz qual, sem a mensagem, que pode trazer dados da campanha. */
    function fail(error: unknown) {
        if (closed) return
        const { name, code } = (error ?? {}) as { name?: string; code?: unknown }
        log.error({ reason: name, code }, "campaign.table.room-failed")
        link.close("failure")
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
                // nem a entrega dela. Com comando ou troca de perspectiva ainda sem estado espacial aplicado, o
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
                    void handle(event, message).catch(fail)
                    return
                }
                if (message.type === "frame") {
                    if (!settling) void handle(event, message).catch(fail)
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
                .catch(fail)
                .finally(() => {
                    if (finishing) committing.delete(finishing)
                    settle()
                    pending--
                    if (spatial) spatialWrites--
                })
        },
        (reason: CampaignRoomClose = "failure") => {
            closed = true
            solid.close()
            if (counted) countRoomClosed(reason)
            listeners.delete(refresh)
            presentations.delete(present)
            soundListeners.delete(hear)
            playbackListeners.delete(play)
            tableListeners.delete(relayed)
            departures.delete(depart)
            clearInterval(lifetime.timer)
            clearTimeout(looking)
            remove()
        },
        countBytes,
    )
    /** Percepção do destinatário com os arrastes em curso. Sem perspectiva própria, ele é o mestre e vê tudo. */
    function sight(q: Peer): Sight | undefined {
        const base = (q.shown ?? q).perspective
        if (!base) return
        if (q.sight?.base !== base || q.sight.version !== drags.version)
            q.sight = { base, version: drags.version, view: base.during(drags.moves()) ?? base }
        return q.sight.view
    }
    /** Tokens e desenhos que só aparecem por causa dos arrastes em curso. */
    function glimpseOf(q: Peer): Glimpse | undefined {
        const view = sight(q)
        if (!view || !q.perspective) return
        const own = new Map(drags.get(q.member)?.moved.map((t) => [t.id, t]))
        const items = view.revealed().map(({ groupId: _, ...t }): Revealed => {
            // Quem arrasta não recebe os próprios quadros: o acompanhante revelado segue o token que o conduz.
            const lead = own.get(t.id)?.lead
            return lead ? { ...t, lead: { id: lead.id, offset: add(t.position, lead.position, -1) } } : t
        })
        if (!q.as)
            reveal(
                { campaignId: s.id, sceneId: s.sceneId },
                q.member,
                items.map((t) => t.id),
            )
        const known = new Set(q.visibleDrawings)
        const shapes = view === q.perspective ? [] : [...drawings.values()].filter((d) => !known.has(d) && visibleShape(view, d.shape))
        return items.length || shapes.length ? { items, drawings: shapes } : undefined
    }
    /** A posição de um token revelado em movimento segue pelos quadros: só a entrada ou saída de algo pede envio. */
    const glimpseSignature = (glimpse?: Glimpse) =>
        JSON.stringify([glimpse?.items.map(({ position: _, ...t }) => t) ?? [], glimpse?.drawings.map((d) => [d.id, d.revision]) ?? []])
    function sendGlimpse(id: string, q: Peer, glimpse?: Glimpse) {
        const same = glimpseSignature(q.glimpse) === glimpseSignature(glimpse)
        q.glimpse = glimpse
        if (same) return
        const text = JSON.stringify(glimpse ?? { items: [], drawings: [] })
        for (let i = 0; i < text.length; i += 32000)
            link.send(id, { type: "glimpse", first: i === 0, last: i + 32000 >= text.length, chunk: text.slice(i, i + 32000) })
    }
    function look() {
        clearTimeout(looking)
        looking = undefined
        looked = Date.now()
        // Uma reconstrução em curso leva o revelado no próprio lote.
        for (const [id, q] of peers) if (!closed && valid(q) && q.perspective && !q.shown) sendGlimpse(id, q, glimpseOf(q))
    }
    /** No máximo uma busca por intervalo, sempre com uma última na posição final. */
    function lookSoon() {
        if (looking) return
        const wait = looked + GLIMPSE_INTERVAL - Date.now()
        if (wait <= 0) look()
        else looking = setTimeout(look, wait)
    }
    /** Encerra os arrastes expirados, substituídos, de quem saiu ou de quem entrou em "Ver como". */
    function pruneDrags() {
        const removed = drags.prune((member, drag) => {
            const gesture = gestures.current.get(member),
                sender = peers.get(drag.connection)
            return (
                !!sender &&
                valid(sender) &&
                !sender.as &&
                gesture?.connection === drag.connection &&
                gesture.session === drag.session &&
                !gesture.cancelled &&
                gesture.until > Date.now()
            )
        })
        if (removed) look()
    }
    const drawings = new Map<string, Drawing>(),
        meta = link.doc.getMap("metadata")
    link.doc.on("update", (update: Uint8Array) => {
        bytes += update.length
        if (bytes > 12 * 1024 * 1024) link.close("limit")
    })
    const fresh = (p: Peer) => Date.now() < Math.min(p.actor.expires, p.checked + 10000)
    const valid = (p: Peer) => p.active && fresh(p) && ((p.owner && !p.as) || !!p.perspective)
    function roster() {
        const members = Array.from(peers)
            .filter(([, p]) => valid(p))
            .map(([id, p]) => ({ id, member: p.member }))
        for (const { id } of members) {
            const { diceSince, actor } = peers.get(id)!
            link.send(id, { type: "roster", members, diceSince, proof: recoveryProof(s.id, actor.id) })
        }
    }
    function drop(id: string) {
        watching.delete(id)
        peers.delete(id)
        pruneDrags()
        gestures.orders.delete(id)
        link.revoke(id)
        roster()
    }
    /** Quem perdeu o acesso sai sozinho. Só uma falha técnica chega à sala inteira. `false`: a conexão foi encerrada. */
    async function only(id: string, run: () => Promise<unknown>) {
        try {
            await run()
            return true
        } catch (error) {
            if (!(error instanceof DomainError)) throw error
            drop(id)
            return false
        }
    }
    /** Fora da fila: um cursor ou gesto que chegue depois da troca de andar já não encontra a conexão. */
    function depart(campaignId: string, memberId: string, sceneId: string) {
        if (closed || campaignId !== s.id || sceneId === s.sceneId) return
        for (const [id, q] of [...peers]) if (q.member === memberId) drop(id)
    }
    /** Só o que sai conta: a numeração não denuncia um gesto que este destinatário não vê. */
    function sendFrame(id: string, q: Peer, frame: { member: string; session: string; sequence: number } & Record<string, unknown>) {
        const delivery = (q.deliveries?.get(frame.member) ?? 0) + 1
        ;(q.deliveries ??= new Map()).set(frame.member, delivery)
        link.send(id, { type: "frame", ...frame, delivery, generation: q.generation })
    }
    function releaseEnds(id: string, p: Peer) {
        const ends = p.heldEnds
        p.heldEnds = undefined
        for (const [member, end] of ends ?? []) {
            if (p.gesturesSeen?.get(member)?.session !== end.session) continue
            p.gesturesSeen.delete(member)
            sendFrame(id, p, { member, session: end.session, sequence: end.sequence })
        }
    }
    /**
     * Gestos que o lote substitui para este destinatário. Um arraste ainda em curso continua acompanhado e recebe o
     * próprio encerramento depois. Devolve as sessões dos arrastes que terminam no lote.
     */
    function endGestures(p: Peer) {
        const ended: string[] = []
        for (const [member, { session, drag }] of p.gesturesSeen ?? []) {
            const current = drags.get(member)
            if (
                current?.session === session &&
                (p.perspective
                    ? p.perspective.holds(current.moved)
                    : current.moved.some((m) => p.board.items.some((t) => t.id === m.id && t.revision === m.revision)))
            )
                continue
            p.gesturesSeen!.delete(member)
            if (drag) ended.push(session)
        }
        return ended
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
        const from = sight(p)
        if (from && !visibleShape(from, shape)) return
        const recipients = [...peers].filter(([, q]) => {
            const view = sight(q)
            return valid(q) && q.member !== p.member && (!view || visibleShape(view, shape))
        })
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
    /** `ready`: chamado quando o quadro autoritativo do destinatário está calculado, antes das esperas até o envio. */
    async function rebuild(id: string, p: Peer, operation?: string, scene?: RoomScene, drawingSequence?: number, ready?: () => void) {
        p.names?.clear()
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
            Object.assign(board.vision, { scene: p.perspective.scene(sourceKey), walls: p.perspective.walls(), voids: p.perspective.voids() })
        const sameScope = previous && previous.vision?.as === board.vision?.as && oldView?.scopeKey === p.perspective?.scopeKey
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
        if (!board.vision) return deliver(id, p)
        const visible =
            sameScope && !operation && p.visibleDrawings
                ? p.visibleDrawings
                : [...drawings.values()].filter((d) => !p.perspective || visibleShape(p.perspective, d.shape))
        const changed =
            !previous ||
            previous.vision?.as !== board.vision.as ||
            visible.length !== p.visibleDrawings?.length ||
            visible.some((d, i) => p.visibleDrawings?.[i] !== d)
        p.visibleDrawings = visible
        const document = changed ? encodeDrawings(visible) : undefined
        // Um arraste em curso continua revelando o mesmo, agora sobre o estado novo.
        const glimpse = glimpseOf(p)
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
            JSON.stringify(previous.barriers) === JSON.stringify(board.barriers) &&
            JSON.stringify(previous.vision) === JSON.stringify(board.vision) &&
            JSON.stringify(previous.passages) === JSON.stringify(board.passages) &&
            !operation
        )
            return sendGlimpse(id, p, glimpse)
        p.glimpse = glimpse
        const generation = ++p.generation
        const ended = endGestures(p)
        const batch = {
            replace,
            board: {
                ...board,
                items,
                vision: {
                    ...board.vision,
                    memory: memoryDelta(replace ? undefined : previous?.vision?.memory, board.vision.memory),
                    ...sceneDelta(replace ? undefined : previous?.vision, board.vision),
                },
            },
            order,
            revoked,
            document,
            glimpse: p.glimpse,
            ...(ended.length ? { ended } : {}),
            operation,
            revision: Number(meta.get("revision")),
        }
        const chunks = fragments(batch, generation)
        if (
            previous &&
            p.perspective &&
            // O navegador troca luz, tokens e desenhos juntos: só cobre quem passa a ver por outros olhos ou deixa de ver.
            (oldView?.observerIds !== p.perspective.observerIds || (board.vision.empty && !previous.vision?.empty))
        )
            link.send(id, { type: "cover" })
        const sending = performance.now()
        for (const part of chunks) link.send(id, part)
        const sendMs = performance.now() - sending
        log.info(
            measurement({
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
            const started = performance.now()
            const seconds = () => (performance.now() - started) / 1000
            try {
                // A entrada e os lançamentos passam pela mesma fila. Congele o corte no join, não na emissão do token.
                const { campaignId } = await verify(p)
                p.diceSince = await rollPosition(campaignId, { memberId: p.member, owner: p.owner })
                await rebuild(id, p)
                p.active = true
                roster()
                greetSound(id, p)
                countCampaign("table.join", "ok", seconds())
            } catch (error) {
                countCampaign("table.join", campaignFailure(error), seconds())
                drop(id)
            }
            return
        }
        if (!m || m.type === "sound" || m.type === "playback" || !valid(p)) return discard?.()
        if (m.type === "lost") return countLost(p.actor.id, m.count)
        if (m.type === "observe") {
            if (!p.owner) return drop(id)
            p.active = false
            p.perspective = undefined
            // Cursores à espera do nome não podem sair depois da troca de perspectiva.
            p.cursorSequence = (p.cursorSequence ?? 0) + 1
            p.as = m.member
            pruneDrags()
            if (!(await only(id, () => rebuild(id, p)))) return
            p.active = true
            await distribute(id)
            return
        }
        if (p.as && m.type !== "combat-watch") {
            if (m.type === "combat") link.send(id, { type: "combat-refused", operation: m.operation })
            if (m.type === "dice-roll" || m.type === "sheet-roll") link.send(id, { type: "dice-refused", operation: m.operation })
            if (m.type === "check-open" || m.type === "check-initiative" || m.type === "check-cancel" || m.type === "check-roll" || m.type === "check-dismiss")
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
                            point: point && sight(q)?.sees(point) === false ? null : point,
                            ...(name ? { name } : {}),
                        })
            }
            if (known.settled) relay(known.value)
            else void known.promise.then(relay)
            return
        }
        if (m.type === "combat-watch") {
            if (!(await only(id, () => verify(p)))) return
            watching.set(id, "")
            await distribute(id, undefined, m.requestId)
            return
        }
        if (m.type === "combat") {
            if (!(await only(id, () => verify(p)))) return
            if (closed || !valid(p) || peers.get(id) !== p) return
            const { operation, cmd, revision } = m
            let confirmed: number
            try {
                confirmed = await commitCombat(s, p.actor, { operation, cmd, revision })
            } catch (error) {
                if (error instanceof DomainError || error instanceof ZodError) link.send(id, { type: "combat-refused", operation })
                else fail(error)
                return
            }
            await distribute()
            refreshElsewhere()
            if (!(await only(id, () => verify(p)))) return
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
                else fail(error)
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
        if (m.type === "check-open" || m.type === "check-initiative" || m.type === "check-cancel" || m.type === "check-roll" || m.type === "check-dismiss") {
            const { type: kind, ...input } = m
            const { operation } = input
            let change: CheckChange | undefined, saved: Awaited<ReturnType<typeof commitRoll>> | undefined
            try {
                await verify(p)
                if (closed || !valid(p) || peers.get(id) !== p) return
                if (kind === "check-roll") saved = await commitRoll(s, p.actor, input)
                else change = await { "check-open": openCheck, "check-initiative": openInitiative, "check-cancel": cancelCheck, "check-dismiss": dismissCheck }[kind](s, p.actor, input)
            } catch (error) {
                if (error instanceof DomainError || error instanceof ZodError) link.send(id, { type: "check-refused", operation })
                else fail(error)
                return
            }
            // A resposta de iniciativa preenche a ordem do combate, que a mesa inteira acompanha.
            if (saved?.ordered) {
                await distribute()
                refreshElsewhere()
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
                    if (result.drawingRevision !== Number(meta.get("revision")) + 1) return fail(new Error("Revisão dos desenhos fora de ordem"))
                    for (const { id, after } of result.updates)
                        if (after) drawings.set(id, after)
                        else drawings.delete(id)
                    meta.set("revision", result.drawingRevision)
                }
                if (result.refreshTokens || result.refreshBarriers || result.moved?.length || result.updates?.length) {
                    const spatial = result.refreshTokens || result.refreshBarriers || result.moved?.length
                    // Antes de montar qualquer perspectiva: nenhuma pode partir de um arraste que a parede nova barraria.
                    if (scene && scene.stamp !== stamp) setGeometry(scene.stamp, scene.segments)
                    // Preencha o cache antes de o mestre consultar as fontes ausentes e o combate consumir as mesmas vistas.
                    if (scene)
                        for (const q of peers.values()) if (valid(q) && q.perspective) scene.previous.set(q.as ?? q.member, q.perspective)
                    // Os quadros de movimento seguem assim que todo destinatário tem o quadro novo, sem esperar a entrega.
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
                                        [q.visibleDrawings, q.glimpse?.drawings].some((list) => list?.some((d) => d.id === id)) ||
                                        (after && visibleShape(sight(q)!, after.shape)),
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
                else fail(error)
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
            if (session) pruneDrags()
            if (session) link.send(id, { type: "reserved", requestId: m.requestId, session, ...(name ? { name } : {}) })
            return
        }
        const pulse = m.type === "frame" && "kind" in m.value && ["focus", "ping"].includes(m.value.kind)
        if (!gestures.accept(p.member, id, m.session, m.sequence, m.type === "cancel" || pulse)) return
        const value = m.type === "frame" ? m.value : null
        let moved: Position[] | undefined
        // Quem conduz cada acompanhante fica fora de `moved`, cujos itens são enviados aos observadores.
        const leads = new Map<string, Lead>()
        let route: Route | undefined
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
            let delta = add(value.position, group[0].position, -1)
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
                    (path, start) => solid.prefix(group, path, scale, start),
                )
                if (!verdict) return
                if (verdict.blocked) {
                    const { count, tip } = gesture.trail!
                    link.send(id, { type: "obstructed", session: m.session, sequence: m.sequence, count, delta: count ? tip : undefined })
                    if (!count && !drags.get(p.member)) return
                    // Quem arrasta volta à última ponta aceita: a percepção e a tela dos demais voltam junto.
                    delta = tip
                } else link.send(id, { type: "allowed", session: m.session, sequence: m.sequence, delta, count: gesture.trail!.count })
            }
            if (!p.owner) route = { group, path: [...((stamp && gesture.trail?.path) || []), delta] }
            const place = (t: Position) => ({ id: t.id, revision: t.revision, position: add(t.position, delta) })
            moved = group.map(place)
            // O quadro do jogador não traz os membros ocultos: eles vêm da perspectiva, que só existe no servidor.
            for (const lead of group)
                for (const t of p.perspective ? p.perspective.carried([lead]) : followers(items, [lead])) {
                    leads.set(t.id, place(lead))
                    moved.push(place(t))
                }
        } else if (value && ((value.kind === "focus" && !p.owner) || (value.kind === "preview" && value.shape.text))) return
        const dragging = moved && value && "action" in value && value.action === "move"
        // O revelado sai antes do quadro: ele traz o token que o quadro move e, no fim, some antes de voltar à origem.
        if (dragging) {
            drags.set(p.member, { connection: id, session: m.session, moved: moved!.map((t) => ({ ...t, lead: leads.get(t.id) })), route })
            lookSoon()
        } else if (!value && drags.end(p.member)) look()
        for (const [peer, q] of peers) {
            if (!valid(q) || q.member === p.member) continue
            if (q.revalidating) {
                // O encerramento de um gesto que este destinatário já vê espera a aprovação; o resto não sai.
                const shown = !value && q.gesturesSeen?.get(p.member)?.session
                if (shown) (q.heldEnds ??= new Map()).set(p.member, { session: shown, sequence: m.sequence })
                continue
            }
            const view = sight(q)
            const confirmed = (q.shown ?? q).board.items,
                known = moved && allowedPositions([...confirmed, ...(q.glimpse?.items ?? [])], moved)
            const items = view ? known?.filter((t) => view.shows(t.id, t.position)) : known
            const unseen = (t: Position) => !items!.some((i) => i.id === t.id)
            // Um token que sai da visão some até o fim do gesto; a luz dele, ou a de um token oculto, segue sem identificação.
            // A de um token só revelado também: a cena confirmada do destinatário não liga essa luz ao token.
            const gone = dragging && view ? known!.filter(unseen).map((t) => t.id) : [],
                sources =
                    dragging && view
                        ? moved!.filter((t) => (unseen(t) || !confirmed.some((i) => i.id === t.id)) && view.emits(t.id)).map((t) => ({ key: sourceKey(t.id), position: t.position }))
                        : []
            const shows = !items || items.length || gone.length || sources.length
            let session = m.session
            if (!value || !shows) {
                // Outra aba pode ter substituído o gesto sem ficar visível para este destinatário.
                const shown = q.gesturesSeen?.get(p.member)?.session
                if (!shown) continue
                session = shown
                q.gesturesSeen?.delete(p.member)
            }
            const from = sight(p)
            if (value && "kind" in value && ((view && !visibleVisual(view, value)) || (from && !visibleVisual(from, value)))) continue
            if (!pulse && value && shows) (q.gesturesSeen ??= new Map()).set(p.member, { session, drag: !!dragging })
            const name = gestures.current.get(p.member)?.name
            sendFrame(peer, q, {
                member: p.member,
                session,
                sequence: m.sequence,
                items,
                ...(gone.length ? { gone } : {}),
                ...(sources.length ? { sources } : {}),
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
        link.close("failure")
        throw e
    }
    counted = true
    countRoomOpened()
    listeners.add(refresh)
    presentations.add(present)
    soundListeners.add(hear)
    playbackListeners.add(play)
    tableListeners.add(relayed)
    departures.add(depart)
    lifetime.timer = setInterval(() => {
        if (peers.size) idle = Date.now()
        if (Date.now() - idle > 35000) link.close("empty")
        pruneDrags()
        for (const [id, p] of peers) {
            if (p.actor.expires <= Date.now() || (!p.active && p.until <= Date.now()) || Date.now() - p.checked >= 10000) drop(id)
            else if (Date.now() - p.checked >= 5000) void verify(p).catch(() => drop(id))
        }
    }, 1000)
    return async (a: Identity, clientId: number, cursor: boolean) => {
        const current = await check(s, a)
        const board = await execute(s, a, "tokens")
        if (closed) throw missing()
        if (peers.size >= 128) throw full()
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
async function admitted(s: Scope, a: Identity, clientId: number, cursor: boolean) {
    await check(s, a)
    const key = JSON.stringify(s)
    let room = rooms.get(key)
    if (!room) {
        if (rooms.size >= 64) throw full()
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
/** Abre ou reutiliza a sala e emite o acesso. A entrada só conta quando a pessoa recebe a mesa (`join`); a recusa conta aqui. */
export async function admit(s: Scope, a: Identity, clientId: number, cursor: boolean) {
    try {
        return await admitted(s, a, clientId, cursor)
    } catch (error) {
        countCampaign("table.join", campaignFailure(error))
        throw error
    }
}
