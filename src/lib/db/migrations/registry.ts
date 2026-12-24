/**
 * Lista das migrações do app, na ordem de execução. Importado dinamicamente por
 * `runMigrations()` para evitar ciclos de import com os modelos.
 */
import { registerMigrations } from "./index"
import { dropLegacyClerkIndex } from "./drop-legacy-clerk-index"
import { migratePerfix } from "./migrate-perfix"
import { grantCampaignsPlay } from "./grant-campaigns-play"
import { grantCampaignsJournalAgent } from "./grant-campaigns-journal-agent"
import { opexJournalRefsCampaigns } from "./opex-journal-refs-campaigns"
import { grantMaddoxPlay } from "./grant-maddox-play"
import { grantMaddoxOpex } from "./grant-maddox-opex"
import { grantMemories } from "./grant-memories"
import { migrateGoogleAuthToAuth } from "./google-auth-to-auth"
import { seedIntegrationsFromEnv } from "./seed-integrations-from-env"
import { migrateAiApiKeysToKeyRing } from "./ai-api-key-to-key-ring"
import { migratePerfixIntegrationPermissions } from "./perfix-integration-permissions"
import { repairIntegrationIndexes } from "./repair-integration-indexes"
import { ensureAiUsageIndexes } from "./ensure-ai-usage-indexes"
import { ensureAiConsumptionIndexes } from "./ensure-ai-consumption-indexes"
import { ensureOpexIndexes } from "./ensure-opex-indexes"
import { ensureMaddoxIndexes } from "./ensure-maddox-indexes"
import { ensureCampaignIndexes } from "./ensure-campaign-indexes"
import { journalEntryRefs } from "./journal-entry-refs"
import { journalLiveEntries } from "./journal-live-entries"
import { ensureOpexFeedbackIndexes } from "./ensure-opex-feedback-indexes"
import { sheetExperienceNumber } from "./sheet-experience-number"
import { sheetArmorClassBonuses } from "./sheet-armor-class-bonuses"
import { reclassifyOpexMemoriesOnce } from "./reclassify-opex-memories"
import { releaseImageQuotaWaits } from "./release-image-quota-waits"

registerMigrations(
    { name: "drop-legacy-clerk-index", run: () => dropLegacyClerkIndex() },
    { name: "migrate-perfix", run: migratePerfix },
    { name: "grant-maddox-play", run: () => grantMaddoxPlay() },
    { name: "grant-campaigns-play", run: () => grantCampaignsPlay() },
    { name: "grant-campaigns-journal-agent", run: () => grantCampaignsJournalAgent() },
    { name: "grant-maddox-opex", run: () => grantMaddoxOpex() },
    { name: "grant-memories", run: () => grantMemories() },
    // DND-79: pontes para a biblioteca `@nandobfer/integracoes` (antes do seed, para o banco vencer o `.env`).
    { name: "google-auth-to-auth", run: async () => void (await migrateGoogleAuthToAuth()) },
    { name: "seed-integrations-from-env", run: () => seedIntegrationsFromEnv() },
    { name: "ai-api-key-to-key-ring", run: async () => void (await migrateAiApiKeysToKeyRing()) },
    { name: "perfix-integration-permissions", run: async () => void (await migratePerfixIntegrationPermissions()) },
    { name: "repair-integration-indexes", run: () => repairIntegrationIndexes() },
    { name: "ensure-ai-usage-indexes", run: () => ensureAiUsageIndexes() },
    { name: "ensure-ai-consumption-indexes", run: () => ensureAiConsumptionIndexes() },
    { name: "ensure-opex-indexes", run: () => ensureOpexIndexes() },
    { name: "opex-journal-refs-campaigns", run: () => opexJournalRefsCampaigns() },
    { name: "ensure-maddox-indexes", run: () => ensureMaddoxIndexes() },
    { name: "ensure-campaign-indexes", run: ensureCampaignIndexes },
    { name: "journal-entry-refs", run: async () => void (await journalEntryRefs()) },
    { name: "journal-live-entries", run: async () => void (await journalLiveEntries()) },
    { name: "ensure-opex-feedback-indexes", run: () => ensureOpexFeedbackIndexes() },
    { name: "sheet-experience-number", run: () => sheetExperienceNumber() },
    { name: "sheet-armor-class-bonuses", run: () => sheetArmorClassBonuses() },
    { name: "reclassify-opex-memories", run: () => reclassifyOpexMemoriesOnce() },
    { name: "release-image-quota-waits", run: async () => void (await releaseImageQuotaWaits()) },
)
