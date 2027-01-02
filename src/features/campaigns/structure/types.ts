import type { MaterialRef } from "../materials/types"
import type { PlanLevels } from "../plan/schema"
import type { EndingOutcome } from "../plan/constants"
import type { MilestoneBeat, StorySection, StructureAlert, StructureItemStatus, StructureKind, StructureOrigin } from "./constants"

/** Ponto de um material com a citação que foi encontrada nele. */
export type SourceRef = MaterialRef & { quote: string }

/** Trecho de texto (Markdown com os links do diário) e de onde ele veio. */
export interface Segment {
    interviewRefs?: { interview: string; revision: string; code: string; quote: string }[]
    text: string
    origin: StructureOrigin
    sources: SourceRef[]
}
export type Clause = Segment & { id: string }
export type Choice = Clause & { target: string | null }

/** Quanto um marco da one-shot ocupa da mesa (DND-169). Ausente nas campanhas convencionais e nas propostas anteriores. */
export interface MilestoneTime {
    /** Nulo: ninguém estimou. */
    minutes: number | null
    /** Essencial. O resto entra se der tempo. */
    required: boolean
    beat: MilestoneBeat | null
}

/** Conteúdo de um item. Cada tipo usa só os campos que fazem sentido para ele; os demais ficam vazios. */
export interface StructureContent {
    title: string
    segments: Segment[]
    /** Posição entre os itens do mesmo tipo (e do mesmo capítulo, nos marcos). */
    order: number
    /** Capítulo do marco. */
    parent: string | null
    levels: PlanLevels | null
    arcs: string[]
    involved: string[]
    requires: string[]
    conditions: Clause[]
    choices: Choice[]
    consequences: Clause[]
    motivation: Segment | null
    aliases: string[]
    steps: string[]
    reward: string
    location: string | null
    relations: { id: string; label: string }[]
    time?: MilestoneTime
    outcome?: EndingOutcome | null
}

/**
 * Item da proposta. O `id` nasce com ele e é o mesmo depois da aprovação (entrada do diário ou item do plano): dá para
 * navegar pela proposta antes de aprovar, e repetir a aprovação não duplica nada.
 */
export interface StructureItem {
    id: string
    kind: StructureKind
    section: StorySection | null
    machine: StructureContent
    /** Só os campos que o mestre mudou. */
    edit: Partial<StructureContent> | null
    /** Aprovado e as fontes trouxeram algo novo: só os campos que mudaram. */
    update: Partial<StructureContent> | null
    /** Editado e a versão da IA mudou depois: a tela mostra a novidade ao lado. */
    news: boolean
    alerts: StructureAlert[]
    status: StructureItemStatus
    locked: boolean
    /** Fichas: registro existente, `new` ou `null` enquanto o mestre não escolhe entre homônimos. */
    target: string | null
    options: string[]
    /** O mestre escolheu o destino. Sem isso, o vínculo é automático e só vale enquanto não houver outro registro tão provável. */
    picked?: boolean
    /** Nomes lidos nas fontes que estão contados aqui, sem ficha própria. */
    holds?: string[]
    /** O mestre pediu esta ficha: ela não sai da proposta porque a IA contou a pessoa em outro lugar. */
    included?: true
    /** Tirado da one-shot para outra hora: fica como os rejeitados, mas aparece em Reservado. */
    reserved?: true
}

export const emptyContent = (title: string, order = 0): StructureContent => ({
    title,
    segments: [],
    order,
    parent: null,
    levels: null,
    arcs: [],
    involved: [],
    requires: [],
    conditions: [],
    choices: [],
    consequences: [],
    motivation: null,
    aliases: [],
    steps: [],
    reward: "",
    location: null,
    relations: [],
})

/** O que vale agora: a versão da IA com as mudanças do mestre por cima. */
export const effective = ({ machine, edit }: Pick<StructureItem, "machine" | "edit">): StructureContent => ({ ...machine, ...edit })
/** O que passa a valer quando a atualização sugerida é aplicada. */
export const updated = (item: Pick<StructureItem, "machine" | "edit" | "update">): StructureContent => ({ ...effective(item), ...item.update })
