import { it, expect } from "vitest"
import { CAMPAIGN_COLORS } from "@/features/campaigns/constants"
import { luminance, resolveDiceAppearance } from "@/features/dice-roller/visual/dice-appearance"
import { DICE_BOX_CONFIG } from "@/features/dice-roller/visual/config"
const colors = [...CAMPAIGN_COLORS, "#ffffff", "#000000", "#100235", "#757575", "#767676", "#777777", "#fdfdf0"]
it.each(colors)("contraste para %s", (color) => {
    const theme = resolveDiceAppearance(color)
    expect(theme.background).toBe(color)
    const l = luminance(color)
    expect(theme.foreground === "#ffffff" ? 1.05 / (l + 0.05) : (l + 0.05) / 0.05).toBeGreaterThanOrEqual(4.5)
})
it("isola as chaves do tema da mesa", () => {
    expect(new Set(colors.map((c) => resolveDiceAppearance(c).name)).size).toBe(colors.length)
    expect(DICE_BOX_CONFIG.theme_customColorset.name).toBe("dndicas")
})
