import { UserRound, UserRoundX } from "lucide-react"
import type { ReadinessMember } from "../../readiness/types"
import { ReadinessBadge } from "./ReadinessBadge"

/** Personagem e prontidão de um participante. As fichas só chegam para o mestre, que as abre daqui. */
export function MemberSignals({ member, openSheet }: { member: ReadinessMember; openSheet: (id: string) => void }) {
    const { characters, ready } = member
    return (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            {characters?.map(({ id, name, level }) => (
                <button
                    key={id}
                    type="button"
                    aria-label={`Abrir a ficha de ${name}`}
                    onClick={() => openSheet(id)}
                    className="inline-flex min-h-7 min-w-0 max-w-full items-center gap-1 rounded-full bg-white/10 px-2.5 py-0.5 text-xs font-semibold text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60 motion-reduce:transition-none"
                >
                    <UserRound className="size-3.5 shrink-0" aria-hidden />
                    <span className="truncate">{name}</span>
                    {level !== null && <span className="shrink-0 font-normal text-white/70">nível {level}</span>}
                </button>
            ))}
            {characters?.length === 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-200">
                    <UserRoundX className="size-3.5" aria-hidden /> Sem personagem
                </span>
            )}
            <ReadinessBadge ready={ready} />
        </div>
    )
}
