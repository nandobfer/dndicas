"use client"

import { useEffect, useRef } from "react"
import { ExternalLink, GitBranch, History, Pencil, Trash2, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { evolutionOf, linkAudience, pairKey } from "../../network/graph"
import { withNetworkReturn } from "../../network/links"
import type { NetworkLinkDto, NetworkMomentDto, NetworkNodeDto } from "../../network/types"
import { DirectionIcon } from "./NetworkList"
import { useNetwork } from "./network-context"
import { audienceText, LinkMarks, linkText, NatureIcon, NodePortrait, sessionText } from "./network-ui"
import { NodeTrigger } from "./NodeTrigger"

/** Uma ponta do tempo: abre a sessão de origem ou mostra a rede como estava nela. */
function Moment({ label, moment, missing }: { label: string; moment: NetworkMomentDto | null; missing: string }) {
    const { data, spot, go, place, windowed } = useNetwork()
    const session = moment && data.sessions.find((item) => item.id === moment.session)
    if (!moment || !session)
        return (
            <p className="text-xs text-white/50">
                {label}: {missing}
            </p>
        )
    const text = sessionText(session)
    return (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-white/70">
            <span>
                {label}: {text}
            </span>
            <a href={windowed ? moment.link : withNetworkReturn(moment.link, place, spot)} {...(windowed ? { target: "_blank", rel: "noreferrer" } : {})} className="inline-flex min-h-6 items-center gap-1 rounded text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary" aria-label={`Abrir a origem: ${text}`}>
                <ExternalLink className="size-3" aria-hidden /> Abrir a sessão
            </a>
            {spot.at !== moment.session && (
                <button type="button" onClick={() => go({ at: moment.session })} className="inline-flex min-h-6 items-center gap-1 rounded text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary" aria-label={`Ver a rede como estava em ${text}`}>
                    <History className="size-3" aria-hidden /> Ver como estava
                </button>
            )}
        </div>
    )
}

function LinkCard({ link }: { link: NetworkLinkDto }) {
    const { all, members, canEdit, ask, editEntry } = useNetwork()
    const [from, to] = [all.get(link.from)!, all.get(link.to)!]
    const text = linkText(link)
    return (
        <li className={cn("space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-3", link.ended && "bg-transparent")} data-testid={`network-link-${link.id}`}>
            <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-white">
                <NatureIcon link={link} />
                <span className="min-w-0 break-words">{text}</span>
                <LinkMarks link={link} />
            </p>
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-white/70">
                {from.title} <DirectionIcon link={link} from={link.from} /> {to.title}
                <span className="sr-only">{link.mutual ? "(nos dois sentidos)" : "(neste sentido)"}</span>
            </p>
            {link.context && <p className="whitespace-pre-wrap break-words text-sm text-white/85">{link.context}</p>}
            {link.detail ? (
                <p className="text-xs text-white/50">Vem da ficha de {from.title}.</p>
            ) : (
                <>
                    <Moment label="Começou" moment={link.since} missing="início não registrado" />
                    {link.ended && <Moment label="Terminou" moment={link.until} missing="data não informada" />}
                </>
            )}
            {from.master && to.master && <p className="text-xs text-white/50">{audienceText(linkAudience(from.master.visibility, to.master.visibility, Boolean(link.hidden)), members)}</p>}
            {canEdit && (
                <div className="flex flex-wrap gap-1.5">
                    {link.detail ? (
                        editEntry && (
                            <Button size="sm" variant="outline" onClick={() => editEntry(link.from)}>
                                <Pencil aria-hidden /> Editar {from.title}
                            </Button>
                        )
                    ) : (
                        <>
                            <Button size="sm" variant="outline" onClick={() => ask({ type: "edit", link })} aria-label={`Editar vínculo: ${text}`}>
                                <Pencil aria-hidden /> Editar
                            </Button>
                            {!link.ended && (
                                <Button size="sm" variant="outline" onClick={() => ask({ type: "change", link })} aria-label={`Registrar mudança: ${text}`}>
                                    <GitBranch aria-hidden /> Registrar mudança
                                </Button>
                            )}
                            <Button size="icon" variant="ghost" onClick={() => ask({ type: "remove", link })} aria-label={`Excluir vínculo: ${text}`}>
                                <Trash2 aria-hidden />
                            </Button>
                        </>
                    )}
                </div>
            )}
        </li>
    )
}

function End({ node }: { node: NetworkNodeDto }) {
    return (
        <NodeTrigger node={node}>
            <button type="button" className="flex min-h-11 min-w-0 items-center gap-2 rounded-lg text-left outline-none hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-primary">
                <NodePortrait node={node} className="size-9" />
                <span className="min-w-0 break-words text-sm font-semibold">{node.title}</span>
            </button>
        </NodeTrigger>
    )
}

/** Tudo o que há entre duas entidades, na ordem em que aconteceu. Os encerrados entram mesmo com o filtro desligado: são a história. */
export function RelationPanel({ pair, className }: { pair: string; className?: string }) {
    const { data, all, go, spot } = useNetwork()
    const heading = useRef<HTMLHeadingElement>(null)
    const origin = useRef<Element | null>(null)
    useEffect(() => {
        origin.current = document.activeElement
        heading.current?.focus({ preventScroll: true })
        heading.current?.scrollIntoView({ block: "nearest" })
    }, [pair])
    const close = () => {
        go({ pair: null })
        if (origin.current instanceof HTMLElement && origin.current.isConnected) origin.current.focus()
    }
    const [a, b] = pair.split("-").map((id) => all.get(id))
    const links = evolutionOf(data.links.filter((link) => pairKey(link.from, link.to) === pair), data.sessions)
    return (
        <section
            aria-labelledby="network-panel-title"
            data-testid="network-panel"
            className={cn("flex min-h-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-zinc-950 text-sm text-white", className)}
            onKeyDown={(event) => {
                if (event.key !== "Escape" || event.defaultPrevented) return
                event.stopPropagation()
                close()
            }}
        >
            <header className="flex items-start gap-2 border-b border-white/10 p-3">
                <div className="min-w-0 flex-1 space-y-1">
                    <h4 id="network-panel-title" ref={heading} tabIndex={-1} className="text-base font-semibold outline-none">
                        {a && b ? `${a.title} e ${b.title}` : "Vínculo"}
                    </h4>
                    {a && b && (
                        <div className="flex flex-wrap gap-x-4">
                            <End node={a} />
                            <End node={b} />
                        </div>
                    )}
                </div>
                <Button size="icon" variant="ghost" className="shrink-0" aria-label="Fechar o vínculo" onClick={close}>
                    <X aria-hidden />
                </Button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
                {links.length ? (
                    <ol aria-label="Evolução do vínculo" className="space-y-2">
                        {links.map((link) => (
                            <LinkCard key={link.id} link={link} />
                        ))}
                    </ol>
                ) : (
                    <p className="text-white/60">{spot.at ? "Nenhum vínculo registrado entre as duas até esta sessão." : "Nenhum vínculo entre estas duas entidades."}</p>
                )}
            </div>
        </section>
    )
}
