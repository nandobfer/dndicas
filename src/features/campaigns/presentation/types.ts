import type { CampaignFormat } from "../format/constants"
import type { CampaignDefaults } from "../format/schema"
import type { PresentationDraft } from "./schema"

/** O que o convidado e o jogador leem. Nada além destes campos sai do servidor para eles. */
export interface PublicPresentation extends Pick<CampaignDefaults, "sessions" | "minutes" | "level" | "players"> {
    synopsis: string
    style: string
    format: CampaignFormat
}
/** O previsto de agora, de onde os dados são copiados ao publicar. */
export type PresentationForecast = Pick<PublicPresentation, "format" | "sessions" | "minutes" | "level" | "players">

export interface MasterPresentation {
    /** Revisão do rascunho; 0 antes do primeiro salvamento. */
    revision: number
    canEdit: boolean
    draft: PresentationDraft
    forecast: PresentationForecast
    /** O rascunho tem mudanças que ninguém vê ainda. */
    pending: boolean
    /** O previsto mudou depois da publicação. */
    outdated: boolean
    suggestion: Pick<PresentationDraft, "synopsis" | "style"> | null
    /** Por que a IA não pode ajudar agora; nulo: pode. */
    unavailable: string | null
    /** Qual geração está em curso: parar vale só para ela. */
    generation: string | null
    failure: string | null
}
export interface PresentationDto {
    published: PublicPresentation | null
    /** Só para o mestre. */
    master?: MasterPresentation
    /** Só na resposta de salvar: a revisão gravada por aquele pedido. `master.revision` já pode ser de outra janela. */
    saved?: number
}
/** Quem foi convidado sabe como poderá ter um personagem, sem ver o banco. */
export interface InviteCharacters {
    create: boolean
    link: boolean
    /** Preparados livres agora; nulo: o mestre não oferece. */
    pregens: number | null
}
