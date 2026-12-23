import type { ReactNode } from "react"
import { AnimatePresence, motion } from "framer-motion"

/** Lista em que os itens entram, saem e trocam de lugar com transição. */
export function AnimatedList<T>({
    items,
    keyOf,
    label,
    className = "space-y-2",
    children,
}: {
    items: readonly T[]
    keyOf: (item: T) => string
    label?: string
    className?: string
    children: (item: T, index: number) => ReactNode
}) {
    return (
        <ul aria-label={label} className={`relative ${className}`}>
            <AnimatePresence initial={false} mode="popLayout">
                {items.map((item, index) => (
                    <motion.li
                        key={keyOf(item)}
                        layout="position"
                        initial={{ opacity: 0, y: -6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.18, ease: "easeOut" }}
                        className="min-w-0"
                    >
                        {children(item, index)}
                    </motion.li>
                ))}
            </AnimatePresence>
        </ul>
    )
}
