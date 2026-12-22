export const CAMPAIGNS_PLAY_PERMISSION = "campaigns.play"
export const CAMPAIGN_COLORS = ["#60a5fa", "#fbbf24", "#34d399", "#f472b6", "#a78bfa", "#fb7185", "#22d3ee", "#fb923c"]
export const CAMPAIGN_EVENTS = {
    recording:'campaigns.recording.changed', recordingHistory:'campaigns.recording.history.changed', recordingRevoked:'campaigns.recording.access.revoked',
    media:'campaigns.media.changed', generation:'campaigns.media.generation.changed', shared:'campaigns.media.shared', mediaRevoked:'campaigns.media.revoked',
    sound: 'campaigns.sound.changed',
    drawings:'campaigns.drawings.changed',
    journal: 'campaigns.journal.changed',
    analysis: 'campaigns.analysis.changed',
    tools:'campaigns.tools.changed',
    tokens: 'campaigns.tokens.changed',
    preview: 'campaigns.tokens.preview',
    cancelled: 'campaigns.tokens.cancelled',
    scenes: 'campaigns.scenes.changed',
    table: 'campaigns.table.changed',
    maps: 'campaigns.maps.changed',
    characters: 'campaigns.characters.changed',
    npcs: 'campaigns.npcs.changed',
    control: 'campaigns.control.changed',
    changed: "campaigns.campaign.changed",
    members: "campaigns.members.changed",
    color: "campaigns.member.color-changed",
    revoked: "campaigns.access.revoked",
} as const
