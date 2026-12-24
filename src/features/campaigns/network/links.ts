import { JOURNAL_ENTRY_KINDS, type JournalEntryKind } from "../journal/constants"
import { isRelationType } from "../journal/relations"
import { campaignRoutes } from "../routes"
import type { NatureFilter } from "./graph"

/** Onde a pessoa está na rede (DND-139): vira a URL da Preparação e do Diário, e é o que o "Voltar à rede" devolve. */
export type NetworkMode = "mapa" | "lista"
export interface NetworkSpot {
    /** Entidade no centro. */
    focus: string | null
    /** Par com o painel aberto (`pairKey`). */
    pair: string | null
    /** Destino do caminho a partir do foco. */
    to: string | null
    /** Sessão mostrada; `null` = hoje. */
    at: string | null
    kinds: JournalEntryKind[]
    natures: NatureFilter[]
    ended: boolean
    /** O caminho pode passar por ligações não confirmadas. */
    doubtful: boolean
    /** Sem escolha, a tela decide pelo tamanho. */
    mode: NetworkMode | null
}
export const NETWORK_START: NetworkSpot = { focus: null, pair: null, to: null, at: null, kinds: [], natures: [], ended: false, doubtful: false, mode: null }

const OBJECT_ID = /^[a-f0-9]{24}$/
const isNature = (value: string): value is NatureFilter => value === "none" || value === "detail" || isRelationType(value)

/** Lê `?foco=&vinculo=&ate=&sessao=&tipos=&naturezas=&encerrados=&duvidosos=&modo=`; o que não vale é ignorado. */
export function parseNetwork(params: URLSearchParams): NetworkSpot {
    const id = (name: string) => (OBJECT_ID.test(params.get(name) ?? "") ? params.get(name) : null)
    const list = (name: string) => [...new Set((params.get(name) ?? "").split(",").filter(Boolean))]
    const pair = params.get("vinculo") ?? ""
    const at = params.get("sessao") ?? ""
    const mode = params.get("modo")
    return {
        focus: id("foco"),
        pair: /^[a-f0-9]{24}-[a-f0-9]{24}$/.test(pair) ? pair : null,
        to: id("ate"),
        at: /^[\w-]{1,80}$/.test(at) ? at : null,
        kinds: list("tipos").filter((kind): kind is JournalEntryKind => (JOURNAL_ENTRY_KINDS as readonly string[]).includes(kind)),
        natures: list("naturezas").filter(isNature),
        ended: params.get("encerrados") === "sim",
        doubtful: params.get("duvidosos") === "sim",
        mode: mode === "mapa" || mode === "lista" ? mode : null,
    }
}

const NAMES = ["foco", "vinculo", "ate", "sessao", "tipos", "naturezas", "encerrados", "duvidosos", "modo"] as const
/** Escreve a posição nos parâmetros, sem mexer nos demais. */
export function writeNetwork(params: URLSearchParams, spot: NetworkSpot): URLSearchParams {
    for (const name of NAMES) params.delete(name)
    const values: Record<(typeof NAMES)[number], string | null> = {
        foco: spot.focus,
        vinculo: spot.pair,
        ate: spot.to,
        sessao: spot.at,
        tipos: spot.kinds.join(",") || null,
        naturezas: spot.natures.join(",") || null,
        encerrados: spot.ended ? "sim" : null,
        duvidosos: spot.doubtful ? "sim" : null,
        modo: spot.mode,
    }
    for (const name of NAMES) if (values[name]) params.set(name, values[name])
    return params
}
/** Trocar de centro, de vínculo ou de sessão cria um passo no histórico; filtros, não. */
export const isNetworkStep = (before: NetworkSpot, next: NetworkSpot) => (["focus", "pair", "to", "at"] as const).some((field) => before[field] !== next[field])

/** De qual rede a pessoa saiu. */
export const NETWORK_PLACES = ["preparacao", "diario"] as const
export type NetworkPlace = (typeof NETWORK_PLACES)[number]

/** Acrescenta ao link da sessão a posição da rede, para o "Voltar à rede" (`?volta=&rede=`). */
export function withNetworkReturn(link: string, place: NetworkPlace, spot: NetworkSpot): string {
    const [path, query] = link.split("?")
    const params = new URLSearchParams(query)
    params.set("volta", place)
    params.set("rede", writeNetwork(new URLSearchParams(), spot).toString())
    return `${path}?${params}`
}

/** Endereço da rede numa posição. */
export function networkHref(campaignId: string, place: NetworkPlace, spot: NetworkSpot): string {
    const params = new URLSearchParams(place === "diario" ? { aba: "rede" } : { area: "rede" })
    return `${place === "diario" ? campaignRoutes.journal(campaignId) : campaignRoutes.preparation(campaignId)}?${writeNetwork(params, spot)}`
}

/** O caminho de volta que veio na URL. A posição é relida campo a campo: nada da URL vira endereço diretamente. */
export function networkReturn(campaignId: string, params: URLSearchParams): string | null {
    const place = params.get("volta")
    return (NETWORK_PLACES as readonly unknown[]).includes(place) && params.has("rede") ? networkHref(campaignId, place as NetworkPlace, parseNetwork(new URLSearchParams(params.get("rede") ?? ""))) : null
}
