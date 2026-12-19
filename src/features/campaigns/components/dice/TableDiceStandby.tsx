import { useId } from "react"
import { X } from "lucide-react"
import { diceAssetRegistry } from "@/features/dice-roller/components/dice-asset-registry"
import type { DiceType } from "@/features/dice-roller/types"
import type { TableDice } from "../../hooks/useCampaignDice"
import { authorStyle } from "./author-style"

export function Die({ die, color }: { die: DiceType; color: string }) {
    const asset = diceAssetRegistry[die],
        gradientId = useId()
    return (
        <svg aria-hidden viewBox={asset.viewBox} className="size-full drop-shadow-md">
            <defs>
                <linearGradient id={gradientId} x2="1" y2="1">
                    <stop stopColor="white" stopOpacity=".55" />
                    <stop offset="1" stopColor={color} />
                </linearGradient>
            </defs>
            {asset.render({ color, gradientId })}
        </svg>
    )
}
export function TableDiceStandby({ d }: { d: TableDice }) {
    return (
        <div className="absolute inset-x-16 top-[32%] z-10 flex max-h-[36%] -translate-y-1/2 flex-wrap justify-center gap-2 overflow-y-auto py-2 sm:top-1/2">
            {d.draft.dice.map((die, i) => (
                <div key={i} className="pointer-events-auto relative">
                    <button
                        aria-label={`Jogar dados · ${die}`}
                        disabled={!d.enabled}
                        onClick={d.launch}
                        className="grid size-16 place-items-center rounded-full bg-slate-950/65 p-1 shadow-lg hover:bg-slate-950/90 md:size-20"
                    >
                        <Die die={die} color={d.color} />
                        <strong style={authorStyle(d.color)} className="absolute rounded-md px-1 text-sm">
                            {die}
                        </strong>
                    </button>
                    <button
                        aria-label={`Remover ${die}`}
                        className="absolute -right-1 -top-1 grid size-6 place-items-center rounded-full border border-white/30 bg-slate-950 text-white"
                        onClick={() => d.changeDice(d.draft.dice.filter((_, j) => j !== i))}
                    >
                        <X size={14} />
                    </button>
                </div>
            ))}
        </div>
    )
}
