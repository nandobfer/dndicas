import type { StructureDto } from "../structure/dto"
import type { CastControl, CastImage, CastPlace, CastSheet, CastSlot, CastToken, CastTrace, SheetIssue } from "./types"

/** O que a tela do elenco recebe (DND-135), só o mestre. Montado campo a campo no servidor. */

export interface CastSheetDto extends Pick<CastSlot, "n" | "state" | "npcId"> {
    name: string
    hp: { current: number; max: number; temp: number } | null
    image: string | null
    /** Cenas em que esta ficha já tem token, no rascunho ou na mesa. */
    scenes: string[]
}
export interface CastOptionDto {
    id: string
    name: string
}
/** Consumo de uma tentativa. `usd`: o que foi registrado, nulo sem registro; `unknown`: pedidos que saíram sem custo conhecido. */
export interface CastSpentDto {
    stage: "sheet" | "image"
    attempt: number
    usd: number | null
    unknown: number
}
export interface CastMemberDto {
    id: string
    revision: number
    name: string
    places: CastPlace[]
    listed: boolean
    /** Pessoa única da história: ganha registro no mundo. */
    person: boolean
    keep: boolean
    count: number
    scripted: number
    /** Registro do mundo ligado ou citado. */
    entry: CastOptionDto | null
    /** Falta decidir quem é ou de onde vem a ficha. */
    doubt: { entries: CastOptionDto[]; creatures: CastOptionDto[] } | null
    sheet: Omit<CastSheet, "failure" | "task"> & { failure: string | null; rewriting: boolean; creature: string | null }
    image: Omit<CastImage, "failure" | "attempt"> & { failure: string | null; url: string | null; /** A criatura escolhida tem retrato no catálogo. */ catalog: boolean }
    token: CastToken & { side: number | null; size: number }
    control: CastControl
    hp: "average" | "roll"
    sheets: CastSheetDto[]
    trace: CastTrace[]
    /** Observações sobre a ficha. Nenhuma impede de jogar. */
    warnings: string[]
    /** Conflitos que esperam o mestre. */
    issues: SheetIssue[]
    /** `available`: "Preparar" ainda pode tentar acertar sozinho; `tried`: já tentou, e outra tentativa é um novo pedido. */
    fix: { available: boolean; tried: boolean }
    /** Versão nova do que o mestre tinha mudado na ficha, por campo. */
    suggestion: string[]
    review: boolean
    /** Nulo: não deu para ler agora. */
    spent: CastSpentDto[] | null
    busy: boolean
}
export interface CastDto {
    campaignId: string
    sessionId: string
    canEdit: boolean
    ai: { available: boolean; reason: string | null }
    members: CastMemberDto[]
    scenes: (CastOptionDto & { /** Cenas do roteiro ligadas a este mapa. */ linked: boolean; /** Aberta na mesa agora. */ open: boolean })[]
    players: CastOptionDto[]
    sources: StructureDto["sources"]
}
export interface CastEstimateDto {
    participants: number
    sheets: number
    records: number
    /** Fichas que a IA escreve, e quanto deve custar; nulo sem preço conhecido. */
    writes: number
    usd: number | null
    /** Fichas prontas com contas a acertar. */
    fixes: number
    images: number
    /** O gerador de imagens está no ar. */
    generator: boolean
}
export interface CastPlacedDto {
    cast: CastDto
    placed: number
    skipped: number
    /** Levados à cena da mesa, mas reservados por um encontro: continuam na preparação dele. */
    held: number
}
