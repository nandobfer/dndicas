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
    updatedAt: string
}

export interface InvitePreview {
    campaignId: string
    name: string
    ownerName: string
    memberCount: number
    alreadyMember: boolean
}
