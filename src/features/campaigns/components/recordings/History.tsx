import { useState, type ReactNode } from "react"
import Link from "next/link"
import { createPortal } from "react-dom"
import { GlassWindow } from "@/components/ui/glass-window"
import { Button } from "@/components/ui/opex/button"
import type { Campaign } from "../../types"
import { campaignRoutes } from "../../routes"
import { useCompactWindows } from "../../hooks/useTableShell"
import { useRecordings } from "../../hooks/useRecordings"
import { clock, labels, media, type Summary } from "../../recordings/types"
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
                initialPosition={{ x: 0, y: 0 }}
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
            <Button variant="outline" size="sm" onClick={() => set(true)}>
                Sessões gravadas
            </Button>
            {open && (
                <WindowBox title="Sessões gravadas" close={() => set(false)}>
                    <List campaign={campaign} />
                </WindowBox>
            )}
        </>
    )
}
function List({ campaign: c }: { campaign: Campaign }) {
    const [pages, set] = useState<number[]>([]),
        before = pages.at(-1)
    const q = useRecordings<{ items: Summary[]; next: number | null }>(c, before ? "?before=" + before : ""),
        data = q.data?.value
    if (q.isError) return <Button onClick={() => q.refetch()}>Tentar carregar sessões novamente</Button>
    if (!data) return <>Carregando sessões…</>
    return (
        <>
            {!data.items.length && <p>Nenhuma sessão disponível.</p>}
            {data.items.map((r) => (
                <article key={r.id} className="space-y-2 rounded-xl border p-3">
                    <strong>{new Date(r.startedAt).toLocaleString("pt-BR")}</strong>
                    <p>
                        {clock(r.duration)} · {r.count} participantes · {labels[r.status]}
                    </p>
                    <p>
                        {media[r.audioStatus]} {r.audioStatus === "available" && "até " + new Date(r.expiresAt).toLocaleDateString("pt-BR")}
                    </p>
                    {c.me.role === "owner" && <p>{r.visibility === "owner" ? "Privada" : "Compartilhada"}</p>}
                    {r.uncertainGap && <p>Lacuna indeterminada</p>}
                    <Button asChild size="sm">
                        <Link href={campaignRoutes.recording(c.id, r.id)}>Abrir sessão</Link>
                    </Button>
                </article>
            ))}
            {before && <Button onClick={() => set(pages.slice(0, -1))}>Anterior</Button>}
            {data.next && <Button onClick={() => set([...pages, data.next!])}>Próxima</Button>}
        </>
    )
}
