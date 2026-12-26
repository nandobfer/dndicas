import type { AdventureInfo } from "./adventures/types"
import type { CharacterOptions } from "./character-options"
import type { CampaignKind } from "./adventures/constants"
import type { CampaignFormat } from "./format/constants"
import type { CampaignDefaults } from "./format/schema"
import type { InviteCharacters, PublicPresentation } from "./presentation/types"

export interface CampaignMember {
    id: string
    userId: string
    role: "owner" | "player"
    name: string
    avatarUrl: string | null
    primaryColor: string
}

export interface Campaign {
    id: string
    name: string
    description: string
    system: "dnd"
    coverUrl: string | null
    ownerName: string
    status: "active" | "archived"
    members: CampaignMember[]
    me: CampaignMember
    accessVersion: number
    /** O que os jogadores podem fazer com personagens. Leia com `characterOptionsOf`. */
    characterOptions?: CharacterOptions
    updatedAt: string
    /** Ausente: campanha. Uma aventura só aparece para o dono e nunca vai à mesa (DND-146). */
    kind?: CampaignKind
    /** Ausente nas aventuras (DND-167). */
    format?: CampaignFormat
    /** O mestre concluiu a história (DND-173). Só para ele. */
    concluded?: true
    /** O previsto para o jogo, só para o dono da campanha. */
    defaults?: CampaignDefaults
    /** Só nas aventuras, para o dono. */
    adventure?: AdventureInfo
    /** De onde a preparação veio, só para o dono. */
    origin?: { id: string; name: string }
}

export interface InvitePreview {
    campaignId: string
    name: string
    ownerName: string
    memberCount: number
    alreadyMember: boolean
    /** O que o mestre publicou; nulo: ainda nada. */
    presentation: PublicPresentation | null
    characters: InviteCharacters
}
