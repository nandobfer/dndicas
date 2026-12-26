import { createHash } from "node:crypto"
import type { ClientSession } from "mongoose"
import { getMonsterXp } from "@/features/monsters/utils/monster-calculations"
import { resolveBlockingSegments } from "../../barriers/geometry"
import { spatialIndex } from "../../barriers/collision"
import { seedsOf } from "../../cast/match"
import { tokenSide } from "../../cast/token-size"
import type { Fight } from "../../combat/schema"
import { emptyFight } from "../../combat/rules"
import { emptyPlan, encounterScene, fights, formation } from "../../encounters/lineup"
import { apart, centerOf, checkPlacement, extentOf, footprint, isProblem, landings, type Issue, type Piece, type Walls } from "../../encounters/placement"
import type { Hero, Unit, Wave } from "../../encounters/types"
import type { Point } from "../../maps/geometry"
import type { Dimensions, Grid } from "../../maps/schema"
import { CampaignModel, MemberModel } from "../../models"
import { castMembers, type CastMemberDoc } from "../../models/cast"
import { Combats } from "../../models/combats"
import { encounters, type EncounterDoc } from "../../models/encounters"
import { MapAssets, MapVersions } from "../../models/maps"
import { Characters, Npcs } from "../../models/preparation"
import { Scenes } from "../../models/scenes"
import { sessionBlocks } from "../../models/session-prep"
import { Tokens, type Row } from "../../models/tokens"
import type { PrepContentOf } from "../../session-prep/schema"
import type { Token } from "../../tokens/schema"
import { visible } from "../../tokens/permissions"
import { loadBarriers } from "../barrier-scenes"
import { pairPlayed } from "../cast/played"
import { syncCast } from "../cast/sync"
import { userLabels } from "../dto"
import { floorsOf, type Floor } from "../floors/access"
import type { Master } from "../materials/access"
import { contentOf } from "../plan/plan"
import { planDocOf } from "../chapters/round"
import { loadPlay } from "../plays/access"
import { blockMissing } from "../session-prep/access"
import { loadPrepVersion } from "../session-prep/versions"

/** Junta roteiro, elenco, plano e mesa de um encontro (DND-137). A mesma leitura serve à tela e à transação de início. */

type Session = ClientSession | null
export interface Script {
    content: PrepContentOf<"encounter">
    place: { id: string; title: string } | null
    /** Cena da mesa ligada à cena do roteiro. */
    sceneId: string | null
    members: CastMemberDoc[]
    linked: Set<string>
    /** Versão do roteiro em jogo no Escudo: as criaturas dela valem mesmo que o roteiro de agora as tenha perdido. */
    frozen: boolean
}
/** O encontro como está na versão que a partida usa. Nulo: a partida não tem roteiro guardado, e vale o de agora. */
async function readPlayScript(master: Master, sessionId: string, blockId: string, playId: string): Promise<Script | null> {
    const { campaignId } = master
    const play = await loadPlay(campaignId, playId)
    if (play.sessionId !== sessionId) throw blockMissing()
    const { version } = play.versions.at(-1)!
    if (version === null) return null
    const { scenes, blocks } = await loadPrepVersion(campaignId, sessionId, version)
    const block = blocks.find((row) => row.id === blockId && !row.removed)
    if (block?.content.kind !== "encounter") throw blockMissing()
    const content = contentOf(await planDocOf(campaignId))
    // A sessão pode ter saído do plano, ou a cena ter ido para outra com o seu elenco: ele continua guardado.
    const synced = content.nodes.some((node) => node.id === sessionId && node.kind === "session") ? (await syncCast(master, sessionId)).members : []
    const others = await castMembers().find({ campaignId, _id: { $nin: synced.map((doc) => doc._id) }, $or: [{ sessionId }, { "places.blockId": blockId }, { "played.play": playId }] }).sort({ listed: -1, order: 1, _id: 1 }).toArray()
    const seeds = seedsOf(blocks).filter((seed) => seed.places.some((place) => place.blockId === blockId && place.kind === "encounter"))
    const scene = scenes.find((row) => row.id === block.sceneId)
    // As cenas da mesa ligadas são as de agora, como no resto do Escudo.
    const links = scenes.map((row) => (content.nodes.find((node) => node.id === row.id) ?? row).sceneId ?? null)
    return {
        content: block.content,
        place: scene ? { id: scene.id, title: scene.title } : null,
        sceneId: scene ? links[scenes.indexOf(scene)]! : null,
        members: pairPlayed(playId, seeds, [...synced, ...others]).map(({ member }) => member),
        linked: new Set(links.flatMap((id) => id ?? [])),
        frozen: true,
    }
}
/** Confere o elenco com o roteiro antes de tudo: quem entrou ou saiu do bloco já aparece certo aqui. Com `playId`, vale a versão em jogo. */
export async function readEncounterScript(master: Master, sessionId: string, blockId: string, playId: string | null = null): Promise<Script> {
    const played = playId && (await readPlayScript(master, sessionId, blockId, playId))
    if (played) return played
    const { members, scenes } = await syncCast(master, sessionId)
    const block = await sessionBlocks().findOne({ _id: blockId, campaignId: master.campaignId, removed: { $ne: true } })
    const scene = scenes.find((row) => row.id === block?.sceneId)
    if (!block || block.content.kind !== "encounter" || (block.sceneId ? !scene : block.sessionId !== sessionId)) throw blockMissing()
    return {
        content: block.content,
        place: scene ? { id: scene.id, title: scene.title } : null,
        sceneId: scene?.sceneId ?? null,
        members: members.filter((doc) => doc.places.some((place) => place.blockId === blockId && place.kind === "encounter")),
        linked: new Set(scenes.flatMap((row) => row.sceneId ?? [])),
        frozen: false,
    }
}

export interface SceneState extends Dimensions {
    id: string
    name: string
    grid: Grid
    mapId: string
    mapVersionId: string
    floor: Floor | null
    mapKey: string
    walls: Walls
    /** Muda a cada alteração publicada de paredes e portas. */
    wallStamp: string
    rows: Row[]
}
export const mapKeyOf = (sceneId: string, mapVersionId: string, { size, x, y, rotation }: Grid) => [sceneId, mapVersionId, size, x, y, rotation].join(":")

/** A cena e o mapa em que o encontro aconteceria. Nulo: um dos dois não existe mais, e não dá para iniciar nela. */
async function sceneMap(campaignId: string, sceneId: string, floors: readonly Floor[], session: Session) {
    const scene = await Scenes.findOne({ campaignId, _id: sceneId }).session(session).lean()
    if (!scene) return null
    const floor = floors.find((row) => row.sceneId === sceneId) ?? null
    // Na mesa vale o que foi publicado; fora dela, o que a cena vai publicar.
    const { mapId, mapVersionId, grid } = floor ?? scene
    const version = await MapVersions.findOne({ campaignId, _id: mapVersionId }).select({ assetId: 1 }).session(session).lean()
    const map = version && (await MapAssets.findOne({ campaignId, _id: version.assetId }).select({ width: 1, height: 1 }).session(session).lean())
    return map && { scene, floor, mapId, mapVersionId, grid, map }
}
/** Das cenas pedidas, as que ainda servem a um encontro. */
export async function usableScenes(campaignId: string, ids: readonly string[]): Promise<Set<string>> {
    const unique = [...new Set(ids)]
    if (!unique.length) return new Set()
    const campaign = await CampaignModel.findById(campaignId).select("table").lean()
    const floors = campaign ? floorsOf(campaign) : []
    const found = await Promise.all(unique.map((id) => sceneMap(campaignId, id, floors, null)))
    return new Set(unique.filter((_, i) => found[i]))
}
async function loadScene(campaignId: string, sceneId: string, floors: readonly Floor[], session: Session): Promise<SceneState | null> {
    const found = await sceneMap(campaignId, sceneId, floors, session)
    if (!found) return null
    const { scene, floor, mapId, mapVersionId, grid, map } = found
    const barriers = await loadBarriers({ campaignId, sceneId }, session ?? undefined)
    const segments = resolveBlockingSegments(floor ? barriers.live : (barriers.draft ?? barriers.live))
    const rows = await Tokens.find({ campaignId, sceneId }).select("id live base draft").sort({ _id: 1 }).session(session).lean<Row[]>()
    return { id: sceneId, name: scene.name, width: map.width, height: map.height, grid, mapId, mapVersionId, floor, mapKey: mapKeyOf(sceneId, mapVersionId, grid), walls: segments.length ? spatialIndex(segments) : null, wallStamp: barriers.stamp ?? "", rows }
}

/** Nível de desafio e XP da ficha; nulo quando ela não diz. */
export function challengeOf(statBlock: unknown): { cr: string | null; xp: number | null } {
    const { challengeRating, experienceOverride } = (statBlock ?? {}) as { challengeRating?: unknown; experienceOverride?: number }
    const cr = challengeRating === undefined || challengeRating === "" ? null : String(challengeRating)
    return { cr, xp: cr === null ? null : typeof experienceOverride === "number" ? experienceOverride : getMonsterXp(cr) || null }
}

const sideOf = (token: Token, grid: Grid) => {
    const { width, height } = footprint(token, grid)
    return Math.max(width, height)
}
const refOf = (token: Token | null | undefined) => (token?.kind === "npc" ? `npc:${token.npcId}` : token?.kind === "character" ? `character:${token.characterId}` : null)
/** O token de cada ficha na cena: o da mesa e, sem ele, o que só está na preparação. */
function tokensOf(rows: readonly Row[]) {
    const live = new Map<string, Token>(), draft = new Map<string, Token>()
    for (const row of rows) {
        const key = refOf(row.live)
        if (key && !live.has(key)) live.set(key, row.live!)
        const next = row.live ? null : refOf(row.draft)
        if (next && !draft.has(next)) draft.set(next, row.draft!)
    }
    return { live, draft }
}

export interface EncounterState {
    doc: EncounterDoc
    fresh: boolean
    units: Unit[]
    heroes: Hero[]
    /** Nome do token de cada criatura, como o Elenco o põe na cena. */
    labels: Map<string, string>
    /** Fichas de um jogador: a iniciativa é dele. */
    delegated: Set<string>
    scene: SceneState | null
    lost: boolean
    floors: Floor[]
    /** Publicação da mesa: muda quando o mestre publica uma cena. */
    table: number
    fight: Fight
    /** O combate aberto é só deste encontro: resolver pode encerrá-lo. */
    ends: boolean
}
export async function loadEncounter(master: Master, sessionId: string, blockId: string, script: Script, session: Session = null): Promise<EncounterState> {
    const { campaignId } = master
    const stored = await encounters().findOne({ _id: blockId, campaignId }, session ? { session } : {})
    const doc: EncounterDoc = stored ? { ...stored, sceneId: encounterScene(stored, script.sceneId) } : { _id: blockId, campaignId, sessionId, revision: 0, ...emptyPlan(script.sceneId), started: null, outcome: null, runs: [], updatedAt: 0 }
    const campaign = await CampaignModel.findById(campaignId).select("table").session(session).lean()
    const floors = campaign ? floorsOf(campaign) : []
    const scene = doc.sceneId ? await loadScene(campaignId, doc.sceneId, floors, session) : null
    const { live, draft } = tokensOf(scene?.rows ?? [])
    // Quem está em outro andar da mesa já está em jogo: não ganha um segundo token.
    const others = floors.filter((row) => row.sceneId !== doc.sceneId).map((row) => row.sceneId)
    const elsewhere = new Set((others.length && scene?.floor ? await Tokens.find({ campaignId, sceneId: { $in: others } }).select("live").session(session).lean<Row[]>() : []).flatMap((row) => refOf(row.live) ?? []))

    // Na transação valem as vagas de agora, e não as lidas antes dela.
    const cast = session ? await castMembers().find({ campaignId, _id: { $in: script.members.map((member) => member._id) } }, { session }).toArray() : script.members
    // Na mesma ordem da leitura da tela: o lugar de quem não tem posição depende dela.
    const rank = new Map(script.members.map((member, i) => [member._id, i]))
    cast.sort((a, b) => rank.get(a._id)! - rank.get(b._id)!)
    const slots = cast.flatMap((member) => member.slots.map((slot) => ({ member, slot })))
    const npcs = new Map(
        (await Npcs.find({ campaignId, active: true, _id: { $in: slots.flatMap(({ slot }) => slot.npcId ?? []) } }).select("statBlock hpCurrent hpMax conditions controllerMemberId sourceKind sourceId").session(session).lean()).map((row) => [String(row._id), row]),
    )
    const plans = new Map(doc.units.map((row) => [row.key, row]))
    const labels = new Map<string, string>()
    const delegated = new Set<string>()
    const units = slots.map(({ member, slot }): Unit => {
        const key = `${member._id}:${slot.n}`
        const npc = slot.npcId ? npcs.get(slot.npcId) : undefined
        const block = (npc?.statBlock ?? {}) as { name?: string; size?: string }
        const plan = plans.get(key)
        plans.delete(key)
        const total = member.slots.length
        const name = block.name || (total > 1 ? `${member.name} ${slot.n}` : member.name)
        labels.set(key, (member.token.name ? (total > 1 ? `${member.token.name} ${slot.n}` : member.token.name) : name).slice(0, 120))
        if (npc?.controllerMemberId) delegated.add(key)
        const { cr, xp } = challengeOf(npc?.statBlock)
        const mark = npc && `npc:${slot.npcId}`
        const token = mark ? live.get(mark) : undefined, prepared = mark ? draft.get(mark) : undefined
        const own = token ?? prepared
        return {
            key,
            castId: member._id,
            slot: slot.n,
            name,
            npcId: npc ? slot.npcId : null,
            listed: script.frozen || member.listed,
            out: plan?.out ?? false,
            waveId: plan?.waveId ?? null,
            side: plan?.side ?? (npc?.controllerMemberId ? "ally" : "enemy"),
            hidden: plan?.hidden ?? prepared?.hidden ?? member.token.hidden,
            // Na mesa vale onde a ficha está; na preparação, o que o mestre marcou para o encontro.
            position: token?.position ?? plan?.position ?? prepared?.position ?? null,
            size: own ? sideOf(own, scene!.grid) : member.token.side ?? tokenSide(block.size),
            kin: npc?.sourceKind === "monster" && npc.sourceId ? `monster:${npc.sourceId}` : `cast:${member._id}`,
            cr,
            xp,
            hp: npc ? { current: npc.hpCurrent, max: npc.hpMax } : null,
            conditions: npc?.conditions ?? [],
            lit: !!own?.light?.enabled,
            tokenId: token?.id ?? null,
            draftId: prepared?.id ?? null,
            veiled: !!token && !visible(token),
            elsewhere: !token && !!mark && elsewhere.has(mark),
        }
    })
    // Saiu do roteiro ou perdeu a vaga: fora da conta, sem perder o que o mestre marcou.
    for (const plan of plans.values()) {
        const [castId, slot] = plan.key.split(":") as [string, string]
        units.push({ key: plan.key, castId, slot: Number(slot), name: plan.name, npcId: null, listed: false, out: plan.out, waveId: plan.waveId, side: plan.side ?? "enemy", hidden: plan.hidden ?? true, position: null, size: 1, kin: `cast:${castId}`, cr: null, xp: null, hp: null, conditions: [], lit: false, tokenId: null, draftId: null, veiled: false, elsewhere: false })
    }

    const members = await MemberModel.find({ campaignId, status: "joined" }).select("userId").session(session).lean()
    const owners = new Map(members.map((row) => [String(row._id), row.userId]))
    const people = session ? null : await userLabels([...owners.values()])
    const characters = await Characters.find({ campaignId, active: true, memberId: { $in: [...owners.keys()] } }).select("memberId conditions sheet.name sheet.level sheet.hpMax sheet.hpCurrent sheet.exhaustion").sort({ _id: 1 }).session(session).lean()
    const heroes = characters.map((row): Hero => {
        const id = String(row._id), mark = `character:${id}`
        const plan = doc.party.find((entry) => entry.characterId === id)
        const token = live.get(mark), prepared = draft.get(mark)
        const own = token ?? prepared
        const { name, level, hpMax, hpCurrent, exhaustion } = row.sheet
        return {
            characterId: id,
            name: name || "Personagem sem nome",
            owner: people?.get(owners.get(row.memberId)!)?.name ?? null,
            level: level ?? null,
            out: plan?.out ?? false,
            hp: hpMax && hpCurrent != null ? { current: hpCurrent, max: hpMax } : null,
            exhaustion: exhaustion ?? 0,
            conditions: row.conditions ?? [],
            position: token?.position ?? plan?.position ?? prepared?.position ?? null,
            size: own ? sideOf(own, scene!.grid) : 1,
            tokenId: token?.id ?? null,
            draftId: prepared?.id ?? null,
            elsewhere: !token && elsewhere.has(mark),
        }
    })

    const fight = (await Combats.findOne({ campaignId }).session(session).lean())?.fight ?? emptyFight()
    const mine = isMine(doc, fight)
    const shared = mine && !doc.started!.joined && (await encounters().countDocuments({ campaignId, _id: { $ne: blockId }, "started.combat": fight.encounter, outcome: null }, session ? { session } : {})) > 0
    return { doc, fresh: !stored, units, heroes, labels, delegated, scene, lost: !!doc.sceneId && !scene, floors, table: campaign?.table?.version ?? 0, fight, ends: mine && !doc.started!.joined && !shared }
}

type Board = Pick<EncounterState, "scene" | "doc" | "units" | "heroes">
/** Estas criaturas, estes personagens e as outras criaturas que já ocupam o mapa, cada um com o tamanho do token que tem. */
function piecesOf(units: readonly Unit[], heroes: readonly Hero[], { scene, doc, ...all }: Board): (Piece & { tokenId: string | null })[] {
    if (!scene) return []
    const party = heroes.filter((row) => !row.out && row.position)
    const foes = formation(units, doc.waves).filter((row) => row.position)
    // Na mesa, quem ficou fora do encontro também ocupa lugar.
    const own = new Set((scene.floor ? [...foes, ...party] : [...all.units, ...all.heroes]).flatMap((row) => row.tokenId ?? row.draftId ?? []))
    const shapes = new Map(scene.rows.flatMap((row) => {
        const token = row.live ?? row.draft
        return token ? [[row.id, token] as const] : []
    }))
    const body = ({ size, tokenId, draftId }: Pick<Unit | Hero, "size" | "tokenId" | "draftId">) => ({ size, tokenId, shape: shapes.get(tokenId ?? draftId ?? "") })
    const strangers = scene.rows.flatMap((row) => {
        const token = scene.floor || row.draft === undefined ? row.live : row.draft
        return !token || own.has(token.id) || (token.kind !== "npc" && token.kind !== "character") ? [] : [{ key: `token:${token.id}`, tokenId: token.id, name: token.name, position: token.position, size: sideOf(token, scene.grid), shape: token, hero: false, hidden: !visible(token), lit: false }]
    })
    const pieces = [
        ...party.map((row) => ({ settled: !!row.tokenId, piece: { key: row.characterId, name: row.name, position: row.position!, ...body(row), hero: true, hidden: false, lit: false } })),
        ...foes.map((row) => ({ settled: !!row.tokenId, piece: { key: row.key, name: row.name, position: row.position!, ...body(row), hero: false, hidden: row.tokenId ? row.veiled : row.hidden, lit: row.lit } })),
    ]
    // Quem ainda vai entrar por último: a sobreposição é apontada nele, e não em quem já está na mesa.
    pieces.sort((a, b) => Number(b.settled) - Number(a.settled))
    return [...strangers, ...pieces.map(({ piece }) => piece)]
}
const check = (pieces: readonly Piece[], { scene, doc }: Board) => (scene ? checkPlacement({ pieces, areas: doc.areas, map: scene, walls: scene.walls }).filter((issue) => !issue.key.startsWith("token:")) : [])
/** Confere estas criaturas e estes personagens entre si e com as outras criaturas que já ocupam o mapa. */
export const issuesOf = (units: readonly Unit[], heroes: readonly Hero[], state: Board): Issue[] => check(piecesOf(units, heroes, state), state)

/** Quem este pedido leva para a mesa e onde. A janela confere e a transação grava exatamente isto. */
export interface Arrival {
    units: Unit[]
    heroes: Hero[]
    /** Só os que ainda não estão na mesa. */
    absent: { units: Unit[]; heroes: Hero[] }
    spots: Map<string, Point>
    problems: Issue[]
    /** Impressão do que a confirmação mostra: combate, cena publicada, quem entra, onde e com que problemas. */
    stamp: string
}
export function arrivalOf(state: EncounterState, entering: readonly Unit[], heroes: readonly Hero[], wave: Pick<Wave, "id" | "entryId"> | null = null): Arrival {
    const { scene, doc, fight } = state
    const units = entering.filter((unit) => unit.npcId)
    const absent = { units: units.filter((unit) => !unit.tokenId && !unit.elsewhere), heroes: heroes.filter((hero) => !hero.tokenId && !hero.elsewhere) }
    const entry = wave && doc.areas.find((area) => area.id === wave.entryId)
    const spots = scene
        ? landings({ heroes: absent.heroes.map(({ characterId, size, position }) => ({ key: characterId, size, position })), foes: absent.units, map: scene, party: doc.areas.find((area) => area.kind === "party"), entry: entry ? centerOf(entry) : null })
        : new Map<string, Point>()
    const at = absent.units.map((unit) => ({ ...unit, position: spots.get(unit.key) ?? null }))
    const group = absent.heroes.map((hero) => ({ ...hero, position: spots.get(hero.characterId) ?? null }))
    const present = formation(state.units, doc.waves).filter((unit) => unit.tokenId)
    const pieces = piecesOf([...present, ...at], [...state.heroes.filter((hero) => hero.tokenId), ...group], state)
    const problems = check(pieces, state).filter((issue) => isProblem(issue) && spots.has(issue.key))
    const shown = [
        scene && [scene.id, scene.mapKey, !!scene.floor, state.table],
        fight.status === "ended" ? null : [fight.encounter, isMine(doc, fight)],
        wave?.id ?? null,
        units.map((unit) => [unit.key, unit.npcId, unit.tokenId, unit.draftId, unit.elsewhere, fights(unit), !unit.tokenId && unit.hidden, spots.get(unit.key) ?? null]),
        heroes.map((hero) => [hero.characterId, hero.tokenId, hero.draftId, hero.elsewhere, spots.get(hero.characterId) ?? null]),
        problems,
        // Aceitar uma sobreposição vale para os tokens que estavam lá, e não para outro de mesmo nome.
        pieces.filter((piece) => spots.has(piece.key)).map((piece) => [piece.key, extentOf(piece, scene!.grid), pieces.filter((other) => other !== piece && !apart(other, piece, scene!.grid)).map((other) => [other.tokenId ?? other.key, other.position, extentOf(other, scene!.grid)])]),
        // Aceitar uma colisão vale para as paredes que estavam lá.
        problems.length ? scene!.wallStamp : null,
    ]
    return { units, heroes: [...heroes], absent, spots, problems, stamp: createHash("sha256").update(JSON.stringify(shown)).digest("hex") }
}
/** Este encontro está no combate aberto, por tê-lo criado ou por ter entrado nele. */
export function isMine(doc: Pick<EncounterDoc, "started">, fight: Fight) {
    return fight.status !== "ended" && doc.started?.combat === fight.encounter
}
