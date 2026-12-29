import { expect, it } from "vitest"
import { CAMPAIGN_BROWSER_OPERATIONS } from "@/features/campaigns/telemetry-catalog"
import { TELEMETRY_CATALOG } from "@/features/telemetry/catalog"

it("os indicadores do desktop ficam no computador: o catálogo publicado não os conhece (DND-193)", () => {
    expect(JSON.stringify([TELEMETRY_CATALOG, CAMPAIGN_BROWSER_OPERATIONS])).not.toMatch(/desktop/i)
})
