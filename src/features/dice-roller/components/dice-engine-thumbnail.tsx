import { resolveDiceAppearance } from "../visual/dice-appearance"
import type { DiceType } from "../types"
export function DiceEngineThumbnail({ die, color }: { die: DiceType; color: string }) {
    const { foreground } = resolveDiceAppearance(color)
    return (
        <span aria-hidden className="relative block size-full drop-shadow-md">
            {(die === "d100" ? [die, "d10"] : [die]).map((type, i) => (
                <span
                    key={type}
                    className={die === "d100" ? `absolute size-[68%] ${i ? "bottom-0 right-0" : "left-0 top-0"}` : "absolute inset-0"}
                >
                    {Object.entries({ body: color, shade: "#000", ink: foreground }).map(([layer, backgroundColor]) => (
                        <span
                            key={layer}
                            className="absolute inset-0"
                            style={{ backgroundColor, mask: `url(/dice/engine/${type}-${layer}.png) center/contain no-repeat` }}
                        />
                    ))}
                </span>
            ))}
        </span>
    )
}
