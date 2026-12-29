import { useContext, useLayoutEffect, useRef, useState } from "react"
import { AnimatePresence, motion } from "framer-motion"
import type { WindowSize } from "@/components/ui/glass-window-bounds"
import { CallContext, type Person } from "./CampaignCallProvider"
import { CallPanel } from "./CallPanel"

type Tight = { /** Avisa quando não cabe a lista de pedidos de travessia em volta do painel. */ onTight?: (tight: boolean) => void }

/** Vídeos da chamada sobre a mesa. Só o painel recebe o ponteiro: o resto da área é do mapa. */
export function TableCallOverlay({ onTight }: Tight) {
    const c = useContext(CallContext)
    return <AnimatePresence>{c?.snapshot && !c.prefs.hidden && !!c.people.length && <Overlay key="call" people={c.people} onTight={onTight} />}</AnimatePresence>
}
/** Mede a área livre da mesa. As margens estão no `globals.css`. `people` vem por prop para a saída mostrar quem estava na chamada. */
function Overlay({ people, onTight }: { people: Person[] } & Tight) {
    const ref = useRef<HTMLDivElement>(null)
    const [area, resize] = useState<WindowSize>()
    useLayoutEffect(() => {
        const el = ref.current!
        const measure = () =>
            resize((before) =>
                before?.width === el.clientWidth && before.height === el.clientHeight ? before : { width: el.clientWidth, height: el.clientHeight },
            )
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(el)
        return () => observer.disconnect()
    }, [])
    return (
        <motion.div
            ref={ref}
            data-call-overlay
            className="pointer-events-none absolute z-10"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
        >
            {!!area?.width && !!area.height && <CallPanel people={people} area={area} onTight={onTight} />}
        </motion.div>
    )
}
