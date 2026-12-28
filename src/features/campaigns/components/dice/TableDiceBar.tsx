import { useState, useEffect, useLayoutEffect, useRef } from "react"
import { AnimatePresence, motion } from "framer-motion"
import { ChevronDown, History } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { registerTableDice } from "@/features/dice-roller/components/table-dice-fab"
import { useTableLayout } from "../../hooks/useTableLayout"
import { onInsets, readInset } from "../../table/insets"
import { closeDock, offerDock, showDock, useDock } from "../../table/dock"
import type { TableDice } from "../../hooks/useCampaignDice"
import { TableDicePicker } from "./TableDicePicker"
import { TableDiceComposition } from "./TableDiceComposition"
import { TableDiceModifierEditor } from "./TableDiceModifierEditor"
import { TableDiceStandby } from "./TableDiceStandby"
import { destinationColors } from "../../dice/destination"

const panel =
    "pointer-events-auto max-w-full overflow-y-auto overscroll-contain rounded-2xl border bg-slate-950/75 p-1.5 shadow-xl backdrop-blur-xl"

type Props = { d: TableDice; active: boolean; history: boolean; toggleHistory: () => void }

export function TableDiceBar({ d, active, history, toggleHistory }: Props) {
    const { compact } = useTableLayout(),
        docked = useDock().panel === "dice"
    const [folded, collapse] = useState(true),
        [editor, open] = useState<number | null>(null)
    // Em tela pequena quem abre os dados é o dock, e o botão flutuante sai da tela.
    const fold = compact ? !docked : folded
    const toggle = (closed: boolean) => {
        if (!compact) collapse(closed)
        else if (closed) closeDock("dice")
        else showDock("dice")
    }
    useEffect(() => {
        const withdraw = offerDock("dice")
        return () => {
            withdraw()
            closeDock("dice")
        }
    }, [])
    const ref = useRef<HTMLDivElement>(null),
        [height, measure] = useState(0)
    useLayoutEffect(() => {
        const bar = ref.current!
        const viewport = bar.parentElement?.offsetParent
        const resize = () => {
            measure(bar.offsetHeight)
            const used = bar.offsetHeight + (parseFloat(getComputedStyle(bar.parentElement!).bottom) || 0) + 16
            const space = (viewport?.clientHeight || window.innerHeight) - used - readInset(bar, "--table-top")
            bar.style.setProperty("--editor-space", `${Math.max(100, space)}px`)
            if (viewport instanceof HTMLElement) viewport.style.setProperty("--dice-space", `${used}px`)
        }
        const observer = new ResizeObserver(resize)
        observer.observe(bar)
        if (viewport) observer.observe(viewport)
        const off = onInsets(resize)
        resize()
        return () => {
            observer.disconnect()
            off()
        }
    }, [])
    const sheet = useRef<HTMLDivElement>(null),
        folder = useRef<HTMLButtonElement>(null),
        origin = useRef<DOMRect | null>(null)
    useLayoutEffect(() => {
        // A barra cresce do centro do botão de dados e volta a ele, onde quer que a ordem salva o tenha posto.
        function aim(button: DOMRect) {
            const bar = sheet.current
            if (!bar) return
            // A posição vem do elemento pai porque a própria barra já pode estar reduzida pela animação.
            const box = ref.current!.getBoundingClientRect()
            const x = button.left + button.width / 2 - box.left - bar.offsetLeft,
                y = button.top + button.height / 2 - box.top - bar.offsetTop
            bar.style.transformOrigin = `${x}px ${y}px`
        }
        if (fold && compact) return
        if (fold)
            return registerTableDice({
                expand(button) {
                    origin.current = button.getBoundingClientRect()
                    collapse(false)
                },
                shown(button) {
                    // Ao entrar na mesa já recolhida não há barra de onde voltar: o foco fica onde está.
                    if (!sheet.current) return
                    aim(button.getBoundingClientRect())
                    button.focus({ preventScroll: true })
                },
            })
        if (!origin.current) return
        aim(origin.current)
        origin.current = null
        folder.current?.focus({ preventScroll: true })
    }, [fold, compact])
    useLayoutEffect(() => {
        open(null)
    }, [d.draft, fold, history])
    const parts = d.draft.parts
    const tone = destinationColors[d.to.visibility].panel
    const status = (d.pending || d.error) && (
        <div role="status" className="px-2 text-xs text-amber-200">
            {d.error || "Aguardando confirmação da rolagem…"}
            {d.pending && d.error && (
                <Button size="sm" onClick={d.retry}>
                    Tentar novamente
                </Button>
            )}
        </div>
    )
    return (
        // `--dice-bottom` deixa livres o canto dos botões flutuantes, medido da borda da tela, e a barra de janelas.
        <div className="contents [--dice-bottom:max(calc(var(--safe-bottom)_+_5.5rem),calc(var(--table-bottom,0px)_+_0.5rem))] [html[data-table-compact]_&]:[--dice-bottom:calc(var(--table-bottom,0px)_+_var(--table-mode)_+_0.5rem)]">
            <div
                className="absolute right-[calc(var(--table-right,0px)_+_0.5rem)] w-[31rem] max-w-[calc(100%_-_var(--toolbar-space,4rem)_-_0.5rem)]"
                style={{
                    top: active ? `min(60%, calc(100% - var(--dice-bottom) - ${height + 100}px))` : "calc(var(--table-top, 0px) + 12px)",
                    bottom: `calc(var(--dice-bottom) + ${height + 10}px)`,
                    visibility: editor !== null || history ? "hidden" : "visible",
                }}
            >
                <AnimatePresence>{!fold && !!d.terms.length && <TableDiceStandby d={d} />}</AnimatePresence>
            </div>
            <div className="pointer-events-none absolute bottom-[var(--dice-bottom)] left-[var(--toolbar-space,4rem)] right-[calc(var(--table-right,0px)_+_0.5rem)] z-10 flex max-h-[50%] justify-end text-white">
                <div ref={ref} className="relative flex w-[31rem] max-w-full min-w-0 flex-col items-end">
                    {editor !== null && (
                        <TableDiceModifierEditor
                            key={editor}
                            part={parts[editor]}
                            close={() => open(null)}
                            save={(p) => {
                                d.edit({ ...d.draft, parts: editor < 0 ? [...parts, p] : parts.map((old, i) => (i === editor ? p : old)) })
                                open(null)
                            }}
                        />
                    )}
                    {/* Sem `popLayout`: fora do fluxo, a barra desceria sobre os botões ao recolher. */}
                    <AnimatePresence initial={false}>
                        {!fold && (
                            <motion.div
                                key="bar"
                                ref={sheet}
                                initial={{ opacity: 0, scale: 0.2 }}
                                animate={{ opacity: 1, scale: 1 }}
                                exit={{ opacity: 0, scale: 0.2 }}
                                transition={{ duration: 0.2, ease: "easeOut" }}
                                className="flex min-h-0 w-full flex-col"
                            >
                                <motion.div
                                    layout="size"
                                    transition={{ duration: 0.2 }}
                                    className={`${panel} ${tone}`}
                                    data-destination={d.to.visibility}
                                    onKeyDown={(e) => {
                                        if (e.key === "Escape") open(null)
                                    }}
                                >
                                    {!!d.terms.length && <TableDiceComposition d={d} open={open} editing={editor !== null} />}
                                    <div className="flex items-center gap-1 pt-1">
                                        <TableDicePicker d={d} />
                                        <div className="flex flex-col border-l border-white/20 pl-1 sm:flex-row">
                                            <Button
                                                variant="ghost"
                                                size="icon"
                                                aria-label="Histórico de dados"
                                                title="Histórico de dados"
                                                aria-expanded={history}
                                                onClick={toggleHistory}
                                            >
                                                <History />
                                            </Button>
                                            <Button
                                                ref={folder}
                                                variant="ghost"
                                                size="icon"
                                                aria-label="Recolher dados"
                                                title="Recolher dados"
                                                onClick={() => toggle(true)}
                                            >
                                                <ChevronDown />
                                            </Button>
                                        </div>
                                    </div>
                                    {d.draft.dice.length === 20 && <small>Limite de 20 dados.</small>}
                                    {status}
                                </motion.div>
                            </motion.div>
                        )}
                    </AnimatePresence>
                    {/* No celular, sobe para não cobrir o botão de dados, que volta ao topo da coluna. */}
                    {fold && status && <div className={`${panel} ${tone} ${compact ? "mr-16" : "max-sm:mb-16"}`}>{status}</div>}
                </div>
            </div>
        </div>
    )
}
