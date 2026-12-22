import { X } from "lucide-react"
import { motion, useIsPresent } from "framer-motion"
import { DiceEngineThumbnail } from "@/features/dice-roller/components/dice-engine-thumbnail"
import { useTableDicePreview } from "../../hooks/useTableDicePreview"
import type { TableDice } from "../../hooks/useCampaignDice"

export function TableDiceStandby({ d }: { d: TableDice }) {
    const { host, groups, status, highlight } = useTableDicePreview(d)
    const present = useIsPresent()
    return (
        <motion.div inert={!present} exit={{ opacity: 0, scale: 0.85 }} transition={{ duration: 0.16 }} className="absolute inset-0 z-[2]">
            <div ref={host} data-preview={status} className="absolute inset-0 drop-shadow-[0_5px_5px_rgba(0,0,0,.45)]" />
            {groups.map(({ id, die, x, y, width, height }) => (
                <div
                    key={id}
                    data-unit={id}
                    onMouseEnter={() => highlight(id)}
                    onMouseLeave={() => highlight("")}
                    className="group pointer-events-auto absolute"
                    style={{ width, height, left: x - width / 2, top: y - height / 2 }}
                >
                    <button
                        aria-label={`Jogar dados · ${die}${d.destination.suffix}`}
                        title={d.destination.suffix ? `Jogar${d.destination.suffix}` : undefined}
                        disabled={!d.enabled || !!d.destination.blocked}
                        onClick={d.launch}
                        className="absolute inset-0 flex items-center justify-center rounded-xl cursor-pointer"
                    >
                        {status !== "ready" &&
                            Array.from({ length: die === "d20" && d.draft.mode !== "normal" ? 2 : 1 }, (_, i) => (
                                <span key={i} className="h-full flex-1">
                                    <DiceEngineThumbnail die={die} color={d.color} />
                                </span>
                            ))}
                    </button>
                    <button
                        aria-label={`Remover ${die}`}
                        data-small-target
                        disabled={d.submitting}
                        className="absolute top-0 right-0 grid size-7 max-h-[50%] max-w-[50%] place-items-center before:absolute before:-inset-2 before:content-[''] [@media(hover:hover)]:before:hidden rounded-full border border-white/25 bg-slate-950/85 text-white transition-opacity [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                        onClick={() => d.changeDice(d.draft.dice.filter((u) => u.id !== id))}
                    >
                        <X size={14} />
                    </button>
                </div>
            ))}
            {status === "failed" && (
                <span role="status" className="absolute bottom-0 rounded bg-black/80 p-1 text-xs text-white">
                    Prévia 3D indisponível. Usando miniaturas.
                </span>
            )}
        </motion.div>
    )
}
