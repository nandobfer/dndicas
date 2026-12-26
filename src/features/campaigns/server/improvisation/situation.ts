import { createHash } from "node:crypto"
import type { ClientSession } from "mongoose"
import { plainText } from "@/features/maddox/combat-options"
import { conditions as CONDITION_LABELS } from "../../combat/schema"
import { ALTERNATIVE_LABELS, OUTCOME_LABELS } from "../../encounters/constants"
import { factKey, TIME_LIMITS, type TimeSituation } from "../../improvisation/time"
import { MemberModel } from "../../models"
import { CombatFacts } from "../../models/combat-facts"
import { Combats } from "../../models/combats"
import { encounters, type EncounterDoc } from "../../models/encounters"
import { plays, type PlayDoc } from "../../models/plays"
import { Characters } from "../../models/preparation"
import { paceScenes, readPacing, timeOf } from "../../play/pacing"
import type { PlayNote } from "../../play/types"
import type { PlanContent } from "../../plan/types"
import { knowledgeFor } from "../journal/knowledge-view"
import type { Master } from "../materials/access"
import { loadNotes, routeIn, usedScript } from "../plays/access"
import { paceOf } from "../plays/pacing"
import { readScript } from "../session-prep/versions"
import { playRoute } from "../session-routes/access"

/** A partida como está agora, para improvisar dentro do tempo (DND-176). Sempre lida no servidor: o modelo não informa nada daqui. Só o mestre recebe. */

const FIGHTS = 10
const KNOWN = 40
/** Recursos na leitura do grupo inteiro, divididos entre as fichas e com o nome cortado, e caracteres por página de um personagem: as duas cabem na saída da ferramenta. */
const CHARGES = { party: 80, name: 80, page: 20_000 }
const clip = (text: string, max: number = TIME_LIMITS.factText) => {
    const line = text.replace(/\s+/g, " ").trim()
    return line.length > max ? `${line.slice(0, max - 1)}…` : line
}
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16)

const SHEET = "memberId conditions sheet.name sheet.level sheet.hpCurrent sheet.hpMax sheet.hpTemp sheet.exhaustion sheet.spellSlots sheet.resourceCharges"
/** Personagens de quem está na campanha. */
export async function partyOf(campaignId: string, session?: ClientSession) {
    const members = await MemberModel.find({ campaignId, status: "joined" }).select("_id").session(session ?? null).lean()
    return Characters.find({ campaignId, active: true, memberId: { $in: members.map((row) => String(row._id)) } }).select(SHEET).sort({ _id: 1 }).session(session ?? null).lean()
}
type Party = Awaited<ReturnType<typeof partyOf>>

export interface Situation extends TimeSituation {
    play: PlayDoc | null
    /** Cenas da sessão, como o plano está agora. */
    scenes: { id: string; title: string }[]
    /** As que o caminho de duração deixa de fora (DND-175). */
    out: ReadonlySet<string>
    members: Party
    /** Muda com o que faria o modelo improvisar outra coisa: cena em jogo, marcas e pistas. Anotação nova não invalida a leitura dele. */
    token: string
}

/** `sessionId`: a sessão do pedido. Uma partida de outra sessão não conta. As leituras são em sequência porque podem estar numa transação. */
export async function loadSituation(campaignId: string, sessionId: string | null, content: PlanContent, session?: ClientSession): Promise<Situation> {
    const open = await plays().findOne({ campaignId, status: "open" }, { session })
    const play = open && open.sessionId === sessionId ? open : null
    const script = sessionId && content.nodes.some((node) => node.id === sessionId && node.kind === "session") ? await readScript(campaignId, sessionId, content, session) : { scenes: [], blocks: [] }
    const used = play && (await usedScript(play, session))
    const chosen = play ? used!.route : sessionId ? await playRoute(campaignId, sessionId, content, session) : undefined
    const route = routeIn({ ...script, route: chosen })
    const estimates = new Map(paceScenes(script.scenes, script.blocks, route).map(({ id, minutes, required }) => [id, { minutes, required }]))
    const members = await partyOf(campaignId, session)
    const fight = (await Combats.findOne({ campaignId }).session(session ?? null).lean())?.fight
    const base = {
        play,
        playId: play?._id ?? null,
        scenes: script.scenes.map(({ id, title }) => ({ id, title })),
        estimates,
        out: new Set(route?.flatMap((scene) => (scene.out ? [scene.id] : []))),
        members,
        party: digest(members.map(({ _id, conditions, sheet }) => [String(_id), conditions, sheet.hpCurrent, sheet.hpTemp, sheet.exhaustion, sheet.spellSlots, sheet.resourceCharges])),
        fight: fight?.status === "running" ? fight.encounter : null,
    }
    if (!play || !used) return { ...base, sceneId: null, reading: null, played: 0, resolved: new Set(), facts: new Map(), notes: 0, token: digest([sessionId]) }

    const notes = await loadNotes(campaignId, play._id, session)
    const ended = await CombatFacts.find({ campaignId, kind: "end", at: { $gte: new Date(play.startedAt) } }).sort({ at: -1 }).limit(FIGHTS).session(session ?? null).lean()
    const settled = await encounters().find({ campaignId, sessionId: play.sessionId!, "outcome.at": { $gte: new Date(play.startedAt) } }, { session, projection: { outcome: 1, "started.combat": 1 } }).toArray()
    const now = Date.now()
    const pace = paceOf(play)!
    const reading = readPacing({ pace, marks: play.scenes, scenes: paceScenes(used.scenes, used.blocks, routeIn(used)), endedAt: null }, now)
    return {
        ...base,
        sceneId: play.current.sceneId,
        reading: pace.settings?.on ? reading : null,
        played: timeOf(pace, now).total,
        resolved: new Set(Object.entries(play.scenes).flatMap(([id, { mark }]) => (mark === "done" || mark === "skipped" ? [id] : []))),
        facts: factsOf(play, used, notes, ended, settled),
        notes: notes.length,
        token: digest([play._id, play.current.sceneId, Object.entries(play.scenes).map(([id, { mark }]) => [id, mark]).sort(), Object.entries(play.clues).flatMap(([id, { found }]) => (found ? [id] : [])).sort()]),
    }
}

const SCENE_FACTS = { done: "foi concluída", postponed: "ficou para depois", skipped: "foi pulada" } as const
/** O que aconteceu na partida, na ordem em que se soube. Cada fato tem uma chave: é ela que o modelo cita e que o servidor confere. A versão sai do texto inteiro, não do que é mostrado. */
function factsOf(play: PlayDoc, script: Awaited<ReturnType<typeof usedScript>>, notes: readonly PlayNote[], ended: readonly { encounter: string; round: number; at: Date; actors?: { name: string }[] }[], settled: readonly Pick<EncounterDoc, "_id" | "outcome" | "started">[]): ReadonlyMap<string, string> {
    const sceneTitle = (id: string) => script.scenes.find((scene) => scene.id === id)?.title
    const rows = [
        ...Object.entries(play.scenes).flatMap(([id, { mark, at }]) => {
            const title = sceneTitle(id)
            return mark && title ? [{ key: `cena:${id}`, text: `“${title}” ${SCENE_FACTS[mark]}`, at }] : []
        }),
        ...Object.entries(play.clues).flatMap(([id, { found, at }]) => {
            const block = script.blocks.find((row) => row.id === id)
            return found && block ? [{ key: `pista:${id}`, text: `Pista “${block.content.title || "sem nome"}” descoberta`, at }] : []
        }),
        ...notes.map(({ id, text, at }) => ({ key: `nota:${id}`, text, at })),
        ...settled.flatMap(({ _id, outcome }) => {
            const block = script.blocks.find((row) => row.id === _id)
            return outcome ? [{ key: `encontro:${_id}`, text: `Encontro “${block?.content.title || "sem nome"}”: ${OUTCOME_LABELS[outcome.kind].toLowerCase()}${outcome.note ? `. ${outcome.note}` : ""}`, at: outcome.at.getTime() }] : []
        }),
        // O desfecho do encontro já conta a luta dele.
        ...ended.filter(({ encounter }) => !settled.some((row) => row.started?.combat === encounter)).map(({ encounter, round, at, actors }) => ({ key: `combate:${encounter}`, text: `Combate encerrado na rodada ${round}${actors?.length ? `: ${actors.map((actor) => actor.name).filter(Boolean).join(", ")}` : ""}`, at: at.getTime() })),
    ]
    return new Map(rows.sort((a, b) => a.at - b.at).map(({ key, text }) => [factKey(key, digest(text).slice(0, 8)), clip(text)]))
}

/** As saídas que o mestre já preparou para os encontros da sessão (DND-177): resolver sem luta parte delas. */
export async function preparedExits(campaignId: string, sessionId: string, title: (blockId: string) => string | undefined) {
    const docs = await encounters().find({ campaignId, sessionId, outcome: null, "alternatives.0": { $exists: true } }, { projection: { alternatives: 1 } }).toArray()
    return docs.flatMap(({ _id, alternatives = [] }) => {
        const encounter = title(_id)
        return encounter === undefined ? [] : alternatives.map((row) => ({ bloco: _id, encontro: encounter, tipo: ALTERNATIVE_LABELS[row.kind], titulo: row.title, quando: row.condition, como: row.how, depois: row.consequences }))
    })
}

const chargesOf = ({ sheet }: Party[number]) =>
    ((sheet.resourceCharges ?? []) as { id: string; name: string; total: number; used: number }[]).flatMap(({ id, name, total, used }) => (total > 0 && plainText(name) ? [{ id, nome: plainText(name), restam: `${Math.max(0, total - used)} de ${total}` }] : []))

/** Como o grupo está: vida, condições e o que resta de magias e recursos. O que não cabe aqui é dito, e sai por `chargesView`. */
export function partyView(members: Party) {
    const each = Math.max(1, Math.floor(CHARGES.party / Math.max(1, members.length)))
    return members.map((member) => {
        const { _id, conditions, sheet } = member
        const charges = chargesOf(member)
        const shown = charges.slice(0, each).map(({ nome, restam }) => ({ nome: clip(nome, CHARGES.name), restam }))
        // Dois nomes cortados podem parecer o mesmo recurso: isso também manda ler a ficha dele.
        const left = [charges.length > each && `${charges.length - each} fora desta lista`, shown.some(({ nome }, at) => nome !== charges[at]!.nome) && "nomes cortados"].filter(Boolean)
        return {
            id: String(_id),
            personagem: sheet.name,
            nivel: sheet.level ?? null,
            ...(sheet.hpMax ? { vida: `${sheet.hpCurrent ?? 0} de ${sheet.hpMax}${sheet.hpTemp ? ` (+${sheet.hpTemp} temporários)` : ""}` } : {}),
            ...(conditions?.length ? { condicoes: conditions.map((name) => CONDITION_LABELS[name as keyof typeof CONDITION_LABELS] ?? name) } : {}),
            ...(sheet.exhaustion ? { exaustao: sheet.exhaustion } : {}),
            espacosDeMagia: Object.entries((sheet.spellSlots ?? {}) as Record<string, { total: number; used: number }>).flatMap(([level, { total, used }]) => (total ? [`nível ${level}: ${Math.max(0, total - used)} de ${total}`] : [])),
            recursos: shown,
            ...(left.length ? { maisRecursos: `${left.join(" e ")}: leia todos com \`personagem\` e \`pagina\`` } : {}),
        }
    })
}
/** Os recursos de uma ficha, com o nome inteiro e o id de cada um, em páginas pelo tamanho. Nulo: o personagem não está no grupo. */
export function chargesView(members: Party, id: string, page: number) {
    const member = members.find((row) => String(row._id) === id)
    if (!member) return null
    const charges = chargesOf(member)
    const pages: (typeof charges)[] = [[]]
    let size = 0
    for (const row of charges) {
        const length = JSON.stringify(row).length + 1
        if (size && size + length > CHARGES.page) {
            pages.push([])
            size = 0
        }
        pages.at(-1)!.push(row)
        size += length
    }
    return { id, personagem: member.sheet.name, pagina: page, paginas: pages.length, total: charges.length, recursos: pages[page - 1] ?? [] }
}

/** O que cada jogador sabe, pelo mesmo caminho que ele lê o diário. As mais recentes primeiro; o que vários sabem vem uma vez só. */
export async function knowledgeView(master: Master, members: Party) {
    const known = new Map<string, { texto: string; quem: string[]; since: number }>()
    const users = new Map((await MemberModel.find({ campaignId: master.campaignId, _id: { $in: members.map((row) => row.memberId) } }).select("userId").lean()).map((row) => [String(row._id), row.userId]))
    for (const { memberId, sheet } of members) {
        const userId = users.get(memberId)
        if (!userId) continue
        const rows = [...(await knowledgeFor({ ...master, ownerId: master.userId, name: sheet.name, userId, memberId, owner: false, inspected: true })).values()].flat()
        for (const { dto, since } of rows) {
            const text = [dto.identity?.name, dto.text].filter(Boolean).join(": ")
            if (!text) continue
            const row = known.get(dto.id) ?? { texto: clip(text), quem: [], since }
            row.quem.push(sheet.name)
            known.set(dto.id, row)
        }
    }
    return [...known.values()].sort((a, b) => b.since - a.since).slice(0, KNOWN).map(({ texto, quem }) => ({ texto, quem: quem.length === members.length ? "todos" : quem }))
}
