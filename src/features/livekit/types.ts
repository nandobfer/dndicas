export interface CampaignCallAccess {
    serverUrl: string
    token: string
    identity: string
    expiresAt: string
    accessVersion: number
    participants: { identity: string; memberId: string }[]
}
