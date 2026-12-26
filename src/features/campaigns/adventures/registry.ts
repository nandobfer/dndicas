/**
 * O que a cópia de uma preparação faz com cada coleção das campanhas (DND-146). Toda coleção `campaign_*` precisa estar aqui: um teste
 * falha quando surge uma sem decisão, para que nada do que um grupo viveu passe a outro por esquecimento.
 *
 * - `copy`: vai, limpa do que veio do jogo.
 * - `reset`: não vai; no destino, começa como numa campanha nova.
 * - `never`: é de um grupo, de uma pessoa ou de uma execução. A cópia só pode lê-la para saber o que tirar.
 */
export const COPY_RULES = {
    // Plano e Diário
    campaign_plans: "copy",
    campaign_plan_versions: "never",
    campaign_journal_entries: "copy",
    campaign_journal_entry_versions: "never",
    campaign_journal_state: "reset",
    campaign_journal_notes: "never",
    campaign_journal_moments: "never",
    // Quem descobriu o quê, e o que cada NPC sabe do grupo (DND-142)
    campaign_journal_knowledge: "never",

    // Roteiro, encontros e elenco
    campaign_session_preps: "copy",
    campaign_session_blocks: "copy",
    campaign_session_versions: "never",
    campaign_encounters: "copy",
    // Só o andamento da IA: as saídas escritas estão no encontro.
    campaign_encounter_runs: "reset",
    // Caminhos de duração (DND-175): os caminhos vão, e a escolha do grupo volta ao Previsto (DND-179)
    campaign_session_routes: "copy",
    campaign_session_route_runs: "reset",
    campaign_cast_members: "copy",
    campaign_cast_occurrences: "copy",
    campaign_distributions: "reset",
    campaign_npcs: "copy",
    campaign_characters: "never",
    // Personagens preparados (DND-168): o modelo vai com a vaga livre; quem o ocupou e a cópia jogada, não (DND-179)
    campaign_pregens: "copy",
    campaign_pregen_batches: "never",
    campaign_pregen_drafts: "never",
    // Apresentação do lobby (DND-171): foi escrita para aquele grupo
    campaign_presentations: "reset",
    campaign_hp_previews: "never",
    campaign_scene_descriptions: "copy",
    campaign_scene_preps: "copy",
    campaign_scene_inspections: "reset",
    campaign_wall_reviews: "reset",

    // Mapas, cenas e atlas
    campaign_maps: "copy",
    campaign_map_versions: "copy",
    campaign_map_assets: "copy",
    campaign_map_playbacks: "reset",
    campaign_battlemap_versions: "copy",
    campaign_scenes: "copy",
    campaign_scene_barriers: "copy",
    campaign_scene_tokens: "copy",
    campaign_token_assets: "copy",
    campaign_places: "copy",
    campaign_passages: "copy",
    // Só a disputa de edição da hierarquia: os lugares estão nos nós.
    campaign_atlases: "reset",
    campaign_atlas_nodes: "copy",
    campaign_atlas_marks: "copy",
    campaign_atlas_journeys: "never",
    campaign_atlas_assemblies: "reset",
    campaign_atlas_placements: "reset",
    campaign_atlas_pages: "reset",

    // Materiais, mídia e som
    campaign_materials: "copy",
    campaign_material_versions: "copy",
    campaign_material_parts: "copy",
    campaign_material_marks: "copy",
    campaign_material_conflicts: "copy",
    campaign_media_assets: "copy",
    campaign_media_shares: "never",
    campaign_image_generations: "never",
    campaign_sound_tracks: "copy",
    campaign_sound_states: "reset",

    // Arcos, tempo e relógios (DND-141): a intenção de cada arco vai no plano. Calendário, datas e relógios começam do zero no destino.
    campaign_calendars: "reset",
    campaign_story_dates: "reset",
    campaign_clocks: "reset",
    campaign_time_spans: "never",
    campaign_story_moves: "never",
    campaign_arc_runs: "never",
    campaign_arc_readings: "never",

    // Andamento da IA na preparação: o resultado já está no plano, no Diário e no roteiro
    campaign_structures: "reset",
    campaign_structure_stages: "reset",
    campaign_structure_items: "reset",
    campaign_identifications: "reset",
    campaign_chapter_preps: "reset",
    campaign_chapter_parts: "reset",
    campaign_histories: "never",
    campaign_conclusions: "never",
    campaign_conclusion_items: "never",
    campaign_history_items: "never",
    campaign_ready_marks: "reset",
    campaign_ready_runs: "reset",
    campaign_one_shot_runs: "reset",

    // O que o grupo viveu
    campaign_members: "never",
    campaign_plays: "never",
    campaign_play_notes: "never",
    // Improvisos da partida (DND-144): o que o mestre incorporou já está no plano, no Diário e no roteiro
    campaign_improvisations: "never",
    campaign_rewards: "never",
    campaign_reward_moves: "never",
    campaign_combats: "never",
    campaign_combat_operations: "never",
    campaign_combat_facts: "never",
    campaign_check_requests: "never",
    campaign_dice_rolls: "never",
    campaign_divergence_runs: "never",
    campaign_divergence_readings: "never",
    campaign_divergence_decisions: "never",
    campaign_reconcile_runs: "never",
    campaign_reconcile_items: "never",
    campaign_reconcile_guards: "never",
    campaign_reconcile_applications: "never",
    campaign_reconcile_shelf: "never",
    campaign_reconcile_requests: "never",
    // Coerência (DND-143): o que foi verificado, ignorado ou suposto vale só para esta campanha
    campaign_coherence_runs: "never",
    campaign_coherence_checks: "never",
    campaign_coherence_readings: "never",
    campaign_coherence_decisions: "never",
    campaign_simulations: "never",
    campaign_recording_sessions: "never",
    campaign_recording_participants: "never",
    campaign_recording_segments: "never",
    campaign_recording_events: "never",
    campaign_recording_transcripts: "never",
    campaign_recording_tracks: "never",
    campaign_recording_chunks: "never",
    campaign_recording_lines: "never",
    campaign_recording_edits: "never",
    campaign_session_analyses: "never",
    campaign_session_analysis_stages: "never",
    campaign_session_analysis_items: "never",
    campaign_session_analysis_versions: "never",

    // O que ficou na mesa
    campaign_scene_operations: "never",
    campaign_scene_drawings: "never",
    campaign_drawing_operations: "never",
    campaign_scene_explorations: "never",
    campaign_scene_exploration_tiles: "never",
    campaign_table_operations: "never",
    campaign_table_operation_changes: "never",
    campaign_token_operations: "never",
    campaign_floor_seats: "never",
    campaign_floor_transitions: "never",
    campaign_counted_outcomes: "never",

    // A própria cópia
    campaign_copies: "never",
    campaign_copy_docs: "never",
    campaign_copy_origins: "never",
    // Nomes do primeiro grupo e trechos que mudaram com o jogo: a cópia grava os do destino, com os ids dele (DND-179)
    campaign_copy_groups: "never",
    campaign_timing_revisions: "never",
} as const satisfies Record<`campaign_${string}`, "copy" | "reset" | "never">

export type CampaignCollection = keyof typeof COPY_RULES
export type CopiedCollection = { [K in CampaignCollection]: (typeof COPY_RULES)[K] extends "copy" ? K : never }[CampaignCollection]
export const isCopied = (name: string): name is CopiedCollection => (COPY_RULES as Record<string, string>)[name] === "copy"
