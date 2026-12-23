import { EyeOff, Hammer, Layers, Lock, Package, PawPrint, ShieldHalf, Unlink } from "lucide-react"
import { StaticMemberAvatar } from "@/features/campaign-shared/components/visuals"
import { layers, type View } from "../../tokens/schema"
import { WindowSection, WindowState } from "../window"
export const titles = { decoration: "Decoração", objects: "Objetos", creatures: "Criaturas", master: "Mestre" }
const icons = { decoration: Hammer, objects: Package, creatures: PawPrint, master: ShieldHalf }

export function TokenLayers({ items, owner, select }: { items: View[]; owner: boolean; select: (id: string) => void }) {
    return (
        <WindowState empty={!items.length && { icon: Layers, title: "Nenhum token nesta cena" }}>
            <div className="space-y-3">
                {[...layers]
                    .reverse()
                    .filter((l) => owner || l !== "master")
                    .map((l) => {
                        const tokens = items.filter((t) => t.layer === l).reverse()
                        return (
                            <WindowSection
                                key={l}
                                title={titles[l]}
                                Icon={icons[l]}
                                aside={<span className="text-xs tabular-nums text-muted-foreground">{tokens.length || "Vazia"}</span>}
                            >
                                {!!tokens.length && (
                                    <ul className="space-y-1">
                                        {tokens.map((t) => {
                                            const states = [
                                                t.hidden && { label: "Oculto", Icon: EyeOff },
                                                t.locked && { label: "Bloqueado", Icon: Lock },
                                                t.missing && { label: "Sem vínculo", Icon: Unlink },
                                            ].filter((s) => !!s)
                                            return (
                                                <li key={t.id}>
                                                    <button
                                                        type="button"
                                                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-ring"
                                                        onClick={() => select(t.id)}
                                                    >
                                                        <StaticMemberAvatar imageUrl={t.image ?? null} color={t.color} name={t.name} className="size-7 shrink-0" />
                                                        <span className="min-w-0 flex-1">
                                                            <span className="block truncate" title={t.name}>
                                                                {t.name}
                                                            </span>
                                                            {!!states.length && (
                                                                <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                                                                    {states.map(({ label, Icon }) => (
                                                                        <span key={label} className="inline-flex items-center gap-1">
                                                                            <Icon className="size-3" aria-hidden />
                                                                            {label}
                                                                        </span>
                                                                    ))}
                                                                </span>
                                                            )}
                                                        </span>
                                                    </button>
                                                </li>
                                            )
                                        })}
                                    </ul>
                                )}
                            </WindowSection>
                        )
                    })}
            </div>
        </WindowState>
    )
}
