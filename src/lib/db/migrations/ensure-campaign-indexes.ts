import {Assets,Shares,Jobs} from '@/features/campaigns/models/media'
import {Versions} from '@/features/campaigns/models/battlemaps'
import { Memories, Parts } from "@/features/campaigns/models/exploration"
import { TableOps, Changes } from "@/features/campaigns/models/table-operations"
import { Drawings, DrawingOps } from "@/features/campaigns/models/drawings"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Tokens, TokenOps, TokenAssets } from "@/features/campaigns/models/tokens"
import { Scenes, SceneOperations } from "@/features/campaigns/models/scenes"
import { Maps, MapVersions, MapAssets } from "@/features/campaigns/models/maps"
import { Characters, HpPreviews, Npcs } from "@/features/campaigns/models/preparation"
import { Pregens } from "@/features/campaigns/models/pregens"
import { countedOutcomeIndexes } from "@/features/campaigns/models/counted-outcomes"
import { CombatFacts } from "@/features/campaigns/models/combat-facts"
import { FloorSeats, Passages, Places, Transitions } from "@/features/campaigns/models/floors"
import { MapPlaybacks } from "@/features/campaigns/models/map-playback"
import { SoundStates, SoundTracks } from "@/features/campaigns/models/sound"
import { analysisIndexes } from "@/features/campaigns/models/session-analysis"
import { materialIndexes } from "@/features/campaigns/models/materials"
import { historyIndexes } from "@/features/campaigns/models/history"
import { structureIndexes } from "@/features/campaigns/models/structure"
import { chapterIndexes } from "@/features/campaigns/models/chapters"
import { encounterRunIndexes } from "@/features/campaigns/models/encounter-runs"
import { sessionRouteIndexes } from "@/features/campaigns/models/session-routes"
import { encounterIndexes } from "@/features/campaigns/models/encounters"
import { rewardIndexes } from "@/features/campaigns/models/rewards"
import { readyIndexes } from "@/features/campaigns/models/ready"
import { oneShotIndexes } from "@/features/campaigns/models/oneshot"
import { castIndexes } from "@/features/campaigns/models/cast"
import { pregenDraftIndexes } from "@/features/campaigns/models/pregen-drafts"
import { distributionIndexes } from "@/features/campaigns/models/cast-distribution"
import { arcIndexes } from "@/features/campaigns/models/arcs"
import { coherenceIndexes } from "@/features/campaigns/models/coherence"
import { conclusionIndexes } from "@/features/campaigns/models/conclusion"
import { divergenceIndexes } from "@/features/campaigns/models/divergences"
import { reconcileIndexes } from "@/features/campaigns/models/reconcile"
import { sessionPrepIndexes } from "@/features/campaigns/models/session-prep"
import { sceneDescriptionIndexes } from "@/features/campaigns/models/scene-description"
import { presentationIndexes } from "@/features/campaigns/models/presentation"
import { wallReviewIndexes } from "@/features/campaigns/models/wall-review"
import { scenePrepIndexes } from "@/features/campaigns/models/scene-prep"
import { assemblyIndexes } from "@/features/campaigns/models/atlas-assembly"
import { atlasIndexes } from "@/features/campaigns/models/atlas"
import { adventureIndexes } from "@/features/campaigns/models/adventures"
import { timingIndexes } from "@/features/campaigns/models/timing"
import { playIndexes } from "@/features/campaigns/models/plays"
import { improvisationIndexes } from "@/features/campaigns/models/improvisations"
import { CampaignPlans, CampaignPlanVersions } from "@/features/campaigns/models/plan"
import { JournalEntries, JournalNotes, JournalStates, JournalVersions } from "@/features/campaigns/models/journal"
import { JournalMoments } from "@/features/campaigns/models/journal-moments"
import { JournalKnowledge } from "@/features/campaigns/models/knowledge"

/** Garante a unicidade mesmo quando os modelos são carregados antes da conexão. */
export async function ensureCampaignIndexes(): Promise<void> {
    await Promise.all([
        CampaignModel.createIndexes(),
        Versions.createIndexes(),
        Assets.createIndexes(), Shares.createIndexes(), Jobs.createIndexes(),
        Memories.createIndexes(),
        Parts.createIndexes(),
        Barriers.createIndexes(),
        Drawings.createIndexes(),
        DrawingOps.createIndexes(),
        TableOps.createIndexes(),
        Changes.createIndexes(),
        Tokens.createIndexes(),
        TokenOps.createIndexes(),
        TokenAssets.createIndexes(),
        Scenes.createIndexes(),
        SceneOperations.createIndexes(),
        Maps.createIndexes(),
        MapVersions.createIndexes(),
        MapAssets.createIndexes(),
        MemberModel.createIndexes(),
        Characters.createIndexes(),
        Pregens.createIndexes(),
        Npcs.createIndexes(),
        HpPreviews.createIndexes(),
        JournalEntries.createIndexes(), JournalVersions.createIndexes(), JournalStates.createIndexes(), JournalNotes.createIndexes(), JournalMoments.createIndexes(), JournalKnowledge.createIndexes(),
        CampaignPlans.createIndexes(), CampaignPlanVersions.createIndexes(),
        SoundStates.createIndexes(), SoundTracks.createIndexes(),
        MapPlaybacks.createIndexes(),
        Places.createIndexes(), Passages.createIndexes(), FloorSeats.createIndexes(), Transitions.createIndexes(),
        CombatFacts.createIndexes(), analysisIndexes(), countedOutcomeIndexes(),
        materialIndexes(), structureIndexes(), historyIndexes(), chapterIndexes(), sessionPrepIndexes(), castIndexes(), pregenDraftIndexes(), distributionIndexes(), encounterIndexes(), encounterRunIndexes(), sessionRouteIndexes(), scenePrepIndexes(), sceneDescriptionIndexes(), presentationIndexes(), wallReviewIndexes(), playIndexes(), improvisationIndexes(), rewardIndexes(), readyIndexes(), oneShotIndexes(), atlasIndexes(), divergenceIndexes(), arcIndexes(), reconcileIndexes(), coherenceIndexes(), conclusionIndexes(), assemblyIndexes(), adventureIndexes(), timingIndexes(),
    ])
}
import { Barriers } from "@/features/campaigns/models/barriers"
