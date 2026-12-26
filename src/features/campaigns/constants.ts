export const CAMPAIGNS_PLAY_PERMISSION = "campaigns.play"
export const CAMPAIGN_COLORS = ["#60a5fa", "#fbbf24", "#34d399", "#f472b6", "#a78bfa", "#fb7185", "#22d3ee", "#fb923c"]
export const CAMPAIGN_EVENTS = {
    recording:'campaigns.recording.changed', recordingHistory:'campaigns.recording.history.changed', recordingRevoked:'campaigns.recording.access.revoked',
    media:'campaigns.media.changed', generation:'campaigns.media.generation.changed', shared:'campaigns.media.shared', mediaRevoked:'campaigns.media.revoked',
    sound: 'campaigns.sound.changed',
    playback: 'campaigns.playback.changed',
    floors: 'campaigns.floors.changed',
    drawings:'campaigns.drawings.changed',
    journal: 'campaigns.journal.changed',
    analysis: 'campaigns.analysis.changed',
    plan: 'campaigns.plan.changed',
    materials: 'campaigns.materials.changed',
    structure: 'campaigns.structure.changed',
    history: 'campaigns.history.changed',
    chapters: 'campaigns.chapters.changed',
    sessionPrep: 'campaigns.session-prep.changed',
    /** Elenco da sessão: fichas, retratos e andamento, só do mestre. */
    cast: 'campaigns.cast.changed',
    /** Plano dos encontros: posições, reforços e desfecho, só do mestre. */
    encounters: 'campaigns.encounters.changed',
    scenePrep: 'campaigns.scene-prep.changed',
    /** Rascunhos do Battlemaps e etapas em andamento, só do mestre. */
    battlemaps: 'campaigns.battlemaps.changed',
    play: 'campaigns.play.changed',
    /** Rascunhos improvisados durante a partida: só do mestre. */
    improvisations: 'campaigns.improvisations.changed',
    /** Entregas da sessão, só do mestre. */
    rewards: 'campaigns.rewards.changed',
    /** "Você recebeu algo novo na ficha": só para quem recebeu, sem dizer o quê. */
    received: 'campaigns.rewards.received',
    /** Conferência da sessão e "Preparar tudo", só do mestre. */
    ready: 'campaigns.ready.changed',
    oneShot: 'campaigns.oneshot.changed',
    atlas: 'campaigns.atlas.changed',
    /** Divergências entre o plano e a história: só do mestre. */
    divergences: 'campaigns.divergences.changed',
    /** Arcos, tempo da história e relógios: só do mestre. */
    arcs: 'campaigns.arcs.changed',
    /** Ajustes da preparação futura: só do mestre. */
    reconcile: 'campaigns.reconcile.changed',
    /** Verificação de coerência e simulação: só do mestre. */
    coherence: 'campaigns.coherence.changed',
    /** A decisão sobre a história e os textos do final: só do mestre. */
    conclusion: 'campaigns.conclusion.changed',
    /** Andamento de uma cópia de preparação: só de quem a pediu. */
    copies: 'campaigns.copies.changed',
    tools:'campaigns.tools.changed',
    tokens: 'campaigns.tokens.changed',
    preview: 'campaigns.tokens.preview',
    cancelled: 'campaigns.tokens.cancelled',
    scenes: 'campaigns.scenes.changed',
    table: 'campaigns.table.changed',
    maps: 'campaigns.maps.changed',
    characters: 'campaigns.characters.changed',
    npcs: 'campaigns.npcs.changed',
    /** Banco de personagens preparados. Mudança em rascunho avisa só o mestre. */
    pregens: 'campaigns.pregens.changed',
    control: 'campaigns.control.changed',
    /** Apresentação da aventura: a publicação avisa o grupo; rascunho e sugestão, só o mestre. */
    presentation: 'campaigns.presentation.changed',
    /** Quem está pronto mudou. */
    readiness: 'campaigns.readiness.changed',
    changed: "campaigns.campaign.changed",
    members: "campaigns.members.changed",
    color: "campaigns.member.color-changed",
    revoked: "campaigns.access.revoked",
} as const
