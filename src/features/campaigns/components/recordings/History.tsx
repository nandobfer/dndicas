import { useState, type ReactNode } from "react"
import Link from "next/link"
import { createPortal } from "react-dom"
import { AnimatePresence } from "framer-motion"
import { LibraryBig } from "lucide-react"
import { GlassWindow } from "@/components/ui/glass-window"
import { WINDOW_OPEN_TOP } from "@/components/ui/glass-window-bounds"
import { Button } from "@/components/ui/opex/button"
import type { Campaign } from "../../types"
import { campaignRoutes } from "../../routes"
import { useCompactWindows } from "../../hooks/useTableShell"
import { useRecordings } from "../../hooks/useRecordings"
import { clock, labels, media, type Summary } from "../../recordings/types"
import { TableWindow, WindowFooter, WindowSkeleton, WindowState } from "../window"
const position = { x: 0, y: WINDOW_OPEN_TOP }

/** Janela das páginas de sessão e de análise, que ficam fora da mesa. Na mesa, use `TableWindow`. */
export function WindowBox({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
    const docked = useCompactWindows()
    return createPortal(
        <div
            data-touch-targets
            className={`pointer-events-none fixed inset-0 z-[52] ${docked ? "safe-window-layer" : ""}`}
            onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === "Escape") close()
            }}
        >
            <GlassWindow
                docked={docked}
                id={"sessions-" + title}
                title={title}
                onClose={close}
                onMinimize={close}
                onFocus={() => {}}
                zIndex={1}
                initialPosition={position}
                initialSize={{ width: "min(520px,94vw)", height: "min(425px,82dvh)" }}
                minSize={{ width: 280, height: 200 }}
            >
                <div role="dialog" aria-label={title} className="space-y-4 overflow-auto rounded-xl bg-background/90 p-4 text-sm">
                    {children}
                </div>
            </GlassWindow>
        </div>,
        document.body,
    )
}
export function History({ campaign }: { campaign: Campaign }) {
    const [open, set] = useState(false)
    return (
        <>
            <Button type="button" variant="outline" size="sm" aria-haspopup="dialog" aria-expanded={open} onClick={() => set(true)}>
                <LibraryBig aria-hidden />
                Sessões gravadas
            </Button>
            <AnimatePresence>
                {open && (
                    <TableWindow key="sessions" front title="Sessões gravadas" size="sessions" close={() => set(false)}>
                        <List campaign={campaign} />
                    </TableWindow>
                )}
            </AnimatePresence>
        </>
    )
}
function List({ campaign: c }: { campaign: Campaign }) {
    const [pages, set] = useState<number[]>([]),
        before = pages.at(-1)
    const q = useRecordings<{ items: Summary[]; next: number | null }>(c, before ? "?before=" + before : ""),
        data = q.data?.value
    return (
        <>
            <WindowState
                error={q.isError && "Não foi possível carregar as sessões."}
                retry={() => void q.refetch()}
                loading={!data}
                skeleton={<WindowSkeleton label="Carregando sessões…" className="h-24" />}
                empty={!data?.items.length && { icon: LibraryBig, title: "Nenhuma sessão disponível" }}
            >
                <ul className="space-y-2">
                    {data?.items.map((r) => (
                        <li key={r.id} className="flex items-end gap-3 rounded-xl border border-white/10 bg-white/5 p-3">
                            <div className="mr-auto min-w-0 space-y-0.5 text-xs text-muted-foreground">
                                <h3 className="text-sm font-semibold text-foreground">{new Date(r.startedAt).toLocaleString("pt-BR")}</h3>
                                <p>
                                    {clock(r.duration)} · {r.count} participantes · {labels[r.status]}
                                </p>
                                <p>
                                    {media[r.audioStatus]} {r.audioStatus === "available" && "até " + new Date(r.expiresAt).toLocaleDateString("pt-BR")}
                                </p>
                                {c.me.role === "owner" && <p>{r.visibility === "owner" ? "Privada" : "Compartilhada"}</p>}
                                {r.uncertainGap && <p className="text-amber-300">Lacuna indeterminada</p>}
                            </div>
                            <Button asChild size="sm" variant="outline">
                                <Link data-touch-target href={campaignRoutes.recording(c.id, r.id)}>Abrir sessão</Link>
                            </Button>
                        </li>
                    ))}
                </ul>
            </WindowState>
            {!!(before || data?.next) && (
                <WindowFooter sticky>
                    {before && (
                        <Button type="button" size="sm" variant="outline" onClick={() => set(pages.slice(0, -1))}>
                            Anterior
                        </Button>
                    )}
                    {data?.next && (
                        <Button type="button" size="sm" variant="outline" onClick={() => set([...pages, data.next!])}>
                            Próxima
                        </Button>
                    )}
                </WindowFooter>
            )}
        </>
    )
}
