import { useContext, type ReactNode } from "react"
import { Dices, Files, Phone, Shapes, Swords } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { toggleDock, useDock, type DockPanel, type Offer } from "../../table/dock"
import { CallContext } from "../call/CampaignCallProvider"
import { CallMicrophone } from "../call/CallMicrophone"

const tab = "h-full min-w-0 flex-auto flex-col gap-0.5 rounded-xl px-0 py-1 text-[10px] leading-none tracking-tight min-[390px]:text-[11px]"

function Tab({ panel, label, detail, disabled, children }: { panel: DockPanel; label: string; detail?: string; disabled?: boolean; children: ReactNode }) {
    const open = useDock().panel === panel
    return (
        <Button
            size="sm"
            variant={open ? "default" : "ghost"}
            className={tab}
            aria-expanded={open}
            aria-label={detail ? `${label} · ${detail}` : label}
            disabled={disabled}
            onClick={() => toggleDock(panel)}
        >
            {children}
            <span className="max-w-full truncate">
                {label}
                {detail && ` ${detail}`}
            </span>
        </Button>
    )
}

/** Acesso rápido da mesa em tela pequena: embaixo em retrato, na lateral com o celular deitado. */
export function TableDock({ side }: { side: boolean }) {
    const { offers } = useDock(),
        call = useContext(CallContext)
    const offered = (name: Offer) => ({ panel: name, detail: offers[name], disabled: offers[name] === undefined })
    return (
        <nav
            aria-label="Acesso rápido da mesa"
            className={`absolute z-30 flex gap-0.5 bg-slate-950/75 text-white backdrop-blur-xl ${side ? "inset-y-0 left-0 w-[var(--table-left)] flex-col border-r border-white/15 pb-[calc(var(--safe-bottom)_+_0.25rem)] pl-[calc(var(--safe-left)_+_0.25rem)] pr-1 pt-[calc(var(--table-top)_+_0.25rem)]" : "inset-x-0 bottom-0 h-[var(--table-base)] border-t border-white/15 pb-[calc(var(--safe-bottom)_+_0.25rem)] pl-[calc(var(--safe-left)_+_0.25rem)] pr-[calc(var(--safe-right)_+_0.25rem)] pt-1"}`}
        >
            <Tab {...offered("tools")} label="Ferramentas">
                <Shapes />
            </Tab>
            <Tab {...offered("sheets")} label="Fichas">
                <Files />
            </Tab>
            <Tab {...offered("fight")} label="Combate">
                <Swords />
            </Tab>
            <Tab {...offered("dice")} label="Dados">
                <Dices />
            </Tab>
            {call && (
                <Tab panel="call" label="Chamada">
                    <Phone className={call.joined ? "text-emerald-400" : undefined} />
                </Tab>
            )}
            {/* O microfone fica fora de painel recolhível: falar não pode depender de abrir a chamada. */}
            {call?.joined && call.me && <CallMicrophone className={tab} caption />}
        </nav>
    )
}
