import type { SyntheticEvent } from "react"
import { motion } from "framer-motion"
import { useSortable } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { ChevronDown, ChevronUp } from "lucide-react"
import type { WindowRect } from "@/components/ui/glass-window-bounds"
import { cn } from "@/lib/utils"
import { useCall, type Person } from "./CampaignCallProvider"
import { CallParticipant } from "./CallParticipant"

/** O menu do participante sai em portal, mas os eventos dele sobem até o cartão: sem isto, ajustar o volume trocaria a pessoa de lugar. */
const grabs = ({ target, currentTarget }: SyntheticEvent) => target instanceof Element && currentTarget.contains(target) && !target.closest("button")

/** Cartão da lista de vídeos: arrastar o próprio cartão muda a ordem. No teclado, a ordem muda pelo menu do participante. */
export function CallPanelItem({ person, rect, small, transition }: { person: Person; rect: WindowRect; small: boolean; transition?: string }) {
    const { set } = useCall(),
        { id, name } = person.member
    const { setNodeRef, listeners, transform, transition: sorting, isDragging } = useSortable({ id })
    const start = Object.fromEntries(
        Object.entries(listeners ?? {}).map(([event, listen]) => [event, (e: SyntheticEvent) => void (grabs(e) && listen(e))]),
    )
    const action = `${small ? "Expandir" : "Recolher"} vídeo de ${name}`
    return (
        <div
            ref={setNodeRef}
            data-call-card={id}
            {...start}
            className={cn(
                "group/card absolute cursor-grab select-none [-webkit-touch-callout:none] motion-reduce:!transition-none",
                isDragging ? "z-10 cursor-grabbing opacity-90" : "focus-within:z-10",
            )}
            style={{
                left: rect.x,
                top: rect.y,
                width: rect.width,
                height: rect.height,
                transform: CSS.Translate.toString(transform),
                transition: [sorting, ...(transition ? ["left", "top", "width", "height"].map((side) => `${side} ${transition}`) : [])].filter(Boolean).join(", ") || "none",
            }}
        >
            <motion.div className="size-full" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                <CallParticipant person={person} small={small}>
                    <button
                        type="button"
                        aria-label={action}
                        title={action}
                        className={cn(
                            "absolute top-1 grid place-items-center rounded bg-black/70 p-1 hover:bg-primary",
                            small
                                ? "right-8 [html[data-table-large]_&]:right-11 [html[data-table-large]_&]:top-0"
                                : "right-1 opacity-0 transition-opacity motion-reduce:transition-none group-hover/card:opacity-100 group-focus-within/card:opacity-100 [@media(hover:none)]:opacity-100 [html[data-table-large]_&]:opacity-100",
                        )}
                        onClick={() => set((latest) => ({ ...latest, small: { ...latest.small, [id]: !small } }))}
                    >
                        {small ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
                    </button>
                </CallParticipant>
            </motion.div>
        </div>
    )
}
