import { AlertTriangle, CheckCircle2, CircleDashed, Hand, Loader2, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import type { PlaceState } from "../../../scene-prep/constants"
import type { PlaceDto } from "../../../scene-prep/dto"
import { summaryOf, type PlaceSummary } from "../../../scene-prep/view"

export const STATE_ICONS: Record<PlaceState, LucideIcon> = { idle: CircleDashed, queued: Loader2, waiting: Hand, done: CheckCircle2, failed: AlertTriangle }
const TONES: Record<PlaceSummary["state"], string> = { idle: "text-white/60", queued: "text-sky-200", waiting: "text-amber-200", done: "text-emerald-200", ready: "text-emerald-200", failed: "text-red-300" }

/** Em que pé está o lugar de uma cena, em uma linha. */
export function PlaceBadge({ place, className }: { place: PlaceDto; className?: string }) {
    const { state, text } = summaryOf(place)
    const Icon = STATE_ICONS[state === "ready" ? "done" : state]
    return (
        <span data-testid="place-status" data-state={state} className={cn("flex items-start gap-1.5 text-xs", TONES[state], className)}>
            <Icon className={cn("mt-px size-3.5 shrink-0", state === "queued" && "animate-spin motion-reduce:animate-none")} aria-hidden />
            <span className="min-w-0 break-words">{text}</span>
        </span>
    )
}
