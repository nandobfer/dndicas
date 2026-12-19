import * as React from "react"
import { ScrollText, Skull } from "lucide-react"
import { cn } from "@/core/utils"
import { GlassImage } from "@/components/ui/glass-image"
import { rarityColors } from "@/lib/config/colors"
import { getHpBarColor, hpPercent } from "@/features/monsters/utils/hp-bar-utils"

export function HpSummary({ current, max, temp = 0, testId }: { current: number; max: number; temp?: number; testId: string }) {
    return (
        <div className="w-56 max-w-full shrink-0" data-testid={`${testId}-track`}>
            <div className="mb-1 text-xs font-medium text-white/60">
                {current}/{max} PV
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                <div
                    data-testid={testId}
                    className="h-full rounded-full transition-all"
                    style={{ width: `${hpPercent(current, max)}%`, backgroundColor: getHpBarColor(current, max) }}
                />
            </div>
            {temp > 0 && (
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-cyan-950/40">
                    <div
                        data-testid={`${testId}-temp`}
                        className="h-full rounded-full transition-all"
                        style={{ width: `${hpPercent(temp, max)}%`, backgroundColor: rarityColors.divine }}
                    />
                </div>
            )}
        </div>
    )
}
export function ArmorClassBadge({ value, tone = "neutral" }: { value: React.ReactNode; tone?: "neutral" | "player" }) {
    return (
        <span
            className={cn(
                "rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest",
                tone === "player" ? "border-blue-300/20 bg-blue-500/10 text-blue-100/70" : "border-white/10 bg-white/[0.04] text-white/45",
            )}
        >
            CA {value}
        </span>
    )
}
export function InitiativeAvatar({ image, name, player }: { image?: string | null; name: string; player: boolean }) {
    if (image)
        return <GlassImage src={image} alt={name} className="h-12 w-12 rounded-lg" imageClassName="object-cover" enableExpand={false} />
    return (
        <div
            className={cn(
                "flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border",
                player ? "border-blue-300/20 bg-blue-500/10" : "border-white/10 bg-white/[0.04]",
            )}
        >
            {player ? <ScrollText className="h-5 w-5 text-blue-200/75" /> : <Skull className="h-5 w-5 text-white/35" />}
        </div>
    )
}
export function PlayerInitiativeInput({
    sheet,
    value,
    onCommit,
}: {
    sheet: { _id: string; name: string }
    value: number | null
    onCommit: (id: string, n: number) => void
}) {
    const [draft, set] = React.useState(value === null ? "" : String(value))
    const save = () => {
        if (/^-?\d+$/.test(draft)) onCommit(sheet._id, Number(draft))
    }
    return (
        <input
            aria-label={`Iniciativa de ${sheet.name}`}
            type="text"
            inputMode="numeric"
            value={draft}
            placeholder="INI"
            onChange={(e) => set(e.target.value.replace(/[^\d-]/g, "").replace(/(?!^)-/g, ""))}
            onBlur={save}
            onKeyDown={(e) => {
                if (e.key === "Enter") {
                    e.preventDefault()
                    save()
                }
            }}
            className="h-9 w-20 rounded-lg border border-blue-300/20 bg-blue-500/10 px-2 text-center text-sm font-black text-blue-50 outline-none [appearance:textfield] placeholder:text-blue-100/35 focus:border-blue-200/50"
        />
    )
}
export function InitiativeBadge({ value }: { value: number }) {
    return (
        <div className="flex h-10 w-16 shrink-0 items-center justify-center rounded-xl border border-amber-300/20 bg-amber-500/10 text-lg font-black text-amber-100">
            {value}
        </div>
    )
}
