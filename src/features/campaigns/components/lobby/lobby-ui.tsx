import type { ReactNode } from "react"
import type { LucideIcon } from "lucide-react"

/** Bloco do lobby: título, ação à direita e conteúdo. */
export function LobbySection({ title, icon: Icon, actions, children }: { title: string; icon: LucideIcon; actions?: ReactNode; children: ReactNode }) {
    return (
        <section aria-label={title} className="min-w-0 space-y-4 rounded-2xl border border-white/10 bg-black/20 p-5">
            <div className="flex flex-wrap items-center gap-2">
                <h2 className="mr-auto flex min-w-0 items-center gap-2 text-base font-semibold text-white">
                    <Icon className="size-4 shrink-0 text-primary" aria-hidden /> {title}
                </h2>
                {actions}
            </div>
            {children}
        </section>
    )
}
