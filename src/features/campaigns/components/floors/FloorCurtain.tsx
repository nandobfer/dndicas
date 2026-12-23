import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import type { Table } from "../../scenes/schema"
import { useFloorChange } from "../../hooks/useCampaignFloors"

const CURTAIN_MS = 900
/** Cortina curta com o nome do andar. Com movimento reduzido, a troca é direta e só o leitor de tela anuncia. */
export function FloorCurtain({ table }: { table: Table | undefined }) {
    const reduced = useReducedMotion(),
        floor = useFloorChange(table, CURTAIN_MS)
    return (
        <>
            <p role="status" className="sr-only">
                {floor && `Você está em ${floor.name}.`}
            </p>
            {!reduced && (
                <AnimatePresence>
                    {floor && (
                        <motion.div
                            key={floor.id}
                            aria-hidden
                            data-testid="floor-curtain"
                            initial={{ opacity: 1 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={{ duration: 0.3, ease: "easeOut" }}
                            className="pointer-events-none absolute inset-0 z-30 grid place-items-center rounded-2xl bg-slate-950"
                        >
                            <motion.span initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="px-4 text-center text-2xl font-semibold text-white">
                                {floor.name}
                            </motion.span>
                        </motion.div>
                    )}
                </AnimatePresence>
            )}
        </>
    )
}
