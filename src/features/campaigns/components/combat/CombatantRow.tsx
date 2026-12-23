import { useEffect, useRef, useState } from "react"
import { ArrowDown, ArrowUp, Dices, FileText, GripVertical, MoreVertical, Plus, UserMinus } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/opex/dropdown-menu"
import { ArmorClassBadge, HpSummary, InitiativeAvatar, InitiativeBadge } from "@/features/campaign-shared/components/initiative"
import type { ActorView, Command } from "../../combat/schema"
import { CommandButton } from "../window"
import { Summary } from "./CombatantStateEditor"

const DRAG = "application/x-initiative"

/**
 * Iniciativa editável. O valor sai ao deixar o campo ou no Enter; com outro comando em andamento, ele espera a vez em vez
 * de ser recusado, e uma atualização recebida não apaga o que está sendo digitado. A fila guarda o número confirmado: o
 * texto pode continuar mudando durante a espera sem alterar o que será enviado.
 */
function InitiativeField({ name, value, busy, commit }: { name: string; value: number | null; busy: boolean; commit: (total: number) => unknown }) {
    const [draft, type] = useState<string>(),
        [confirmed, queue] = useState<{ text: string; total: number }>()
    const latest = useRef({ value, commit })
    useEffect(() => {
        latest.current = { value, commit }
    })
    useEffect(() => {
        if (!confirmed || busy) return
        queue(undefined)
        const { text, total } = confirmed
        const clear = () => type((now) => (now === text ? undefined : now))
        if (total === latest.current.value) return clear()
        void Promise.resolve(latest.current.commit(total)).then(clear, clear)
    }, [confirmed, busy])
    const save = () => {
        if (draft === undefined) return
        if (/^-?\d{1,3}$/.test(draft)) queue({ text: draft, total: Number(draft) })
        else type(undefined)
    }
    return (
        <input
            aria-label={`Iniciativa de ${name}`}
            type="text"
            inputMode="numeric"
            placeholder="INI"
            value={draft ?? value ?? ""}
            onChange={(e) => type(e.target.value.replace(/[^\d-]/g, "").replace(/(?!^)-/g, ""))}
            onBlur={save}
            onKeyDown={(e) => {
                if (e.key !== "Enter") return
                e.preventDefault()
                save()
            }}
            className="h-10 w-14 shrink-0 rounded-lg border border-blue-300/20 bg-blue-500/10 px-1 text-center text-sm font-black text-blue-50 outline-none placeholder:text-blue-100/35 focus:border-blue-200/50 focus-visible:ring-2 focus-visible:ring-ring"
        />
    )
}

export type CombatantRowProps = {
    row: ActorView
    /** Nome de quem joga com a ficha. */
    player?: string
    /** Lugar na ordem, só na lista do combate e para o mestre. */
    place?: { index: number; last: boolean; tied: boolean; accepts: (key: string) => boolean }
    owner: boolean
    /** Falso com o encontro encerrado: ninguém entra nem sai. */
    joinable: boolean
    busy: boolean
    rollable: boolean
    rollsDisabled?: boolean
    suffix?: string
    send: (cmd: Command) => unknown
    open: () => void
    roll: () => void
}
export function CombatantRow({ row: a, player, place, owner, joinable, busy, rollable, rollsDisabled, suffix = "", send, open, roll }: CombatantRowProps) {
    const [over, hover] = useState(false)
    const key = a.key!,
        inFight = a.initiative !== undefined,
        name = `${a.name}${a.number ? ` #${a.number}` : ""}`,
        openLabel = a.kind === "character" ? "Abrir ficha" : "Abrir NPC",
        rollLabel = `Rolar iniciativa${suffix}`
    // A rolagem pendente fica à vista; quem já tem iniciativa rola de novo pelo menu.
    const due = rollable && a.initiative === null,
        join = owner && joinable && !inFight
    const movable = !!place && !busy
    return (
        <article
            aria-current={a.active ? "step" : undefined}
            className={`space-y-2 rounded-xl border p-2.5 transition-colors ${a.active ? "border-amber-300 bg-amber-400/10" : over ? "border-primary bg-primary/20" : "border-white/10 bg-white/5"}`}
            draggable={movable}
            onDragStart={(e) => e.dataTransfer.setData(DRAG, key)}
            onDragOver={(e) => {
                if (!movable || !e.dataTransfer.types.includes(DRAG)) return
                e.preventDefault()
                hover(true)
            }}
            onDragLeave={() => hover(false)}
            onDrop={(e) => {
                hover(false)
                if (!place || !movable) return
                e.preventDefault()
                const moved = e.dataTransfer.getData(DRAG)
                if (place.accepts(moved)) send({ action: "move", key: moved, index: place.index })
            }}
        >
            <div className="flex items-center gap-2">
                {place ? (
                    <>
                        <GripVertical className="-mx-1 hidden size-4 shrink-0 cursor-grab text-white/40 [@media(hover:hover)]:block" aria-hidden />
                        <InitiativeField
                            name={a.name}
                            value={a.initiative ?? null}
                            busy={busy}
                            commit={(total) => send({ action: "initiative", key, total })}
                        />
                    </>
                ) : (
                    a.initiative != null && <InitiativeBadge value={a.initiative} />
                )}
                <InitiativeAvatar image={a.image} name={a.name} player={a.kind === "character"} />
                <div className="min-w-0 flex-1">
                    {key ? (
                        <button
                            type="button"
                            title={openLabel}
                            className="block max-w-full truncate rounded text-left text-sm font-bold outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                            onClick={open}
                        >
                            {name}
                        </button>
                    ) : (
                        <strong className="block truncate text-sm">{name}</strong>
                    )}
                    <span className="block text-xs text-slate-200">
                        {[a.active && "Vez atual", player, a.floor && `Em ${a.floor}`, !a.public && "Sem token público", place?.tied && "Empate"]
                            .filter(Boolean)
                            .join(" · ")}
                    </span>
                </div>
                {key && (
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button type="button" size="icon" variant="ghost" className="size-8 shrink-0" aria-label={`Ações de ${name}`}>
                                <MoreVertical aria-hidden />
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="max-w-[min(20rem,90vw)]">
                            <DropdownMenuItem onSelect={open}>
                                <FileText aria-hidden /> {openLabel}
                            </DropdownMenuItem>
                            {rollable && (
                                <DropdownMenuItem disabled={busy || rollsDisabled} onSelect={roll}>
                                    <Dices aria-hidden /> {rollLabel}
                                </DropdownMenuItem>
                            )}
                            {owner && joinable && (
                                <DropdownMenuItem
                                    disabled={busy}
                                    className={inFight ? "text-red-300 focus:text-red-200" : undefined}
                                    onSelect={() => send({ action: inFight ? "remove" : "add", key })}
                                >
                                    {inFight ? <UserMinus aria-hidden /> : <Plus aria-hidden />}
                                    {inFight ? "Remover do combate" : "Adicionar ao combate"}
                                </DropdownMenuItem>
                            )}
                        </DropdownMenuContent>
                    </DropdownMenu>
                )}
            </div>
            {(a.hp || a.ca != null || place) && (
                <div className="flex flex-wrap items-center gap-2">
                    {a.hp && (
                        <div className="min-w-0 max-w-56 flex-1 basis-28">
                            <HpSummary {...a.hp} testId={`pv-${a.id}`} />
                        </div>
                    )}
                    {a.ca != null && <ArmorClassBadge value={a.ca} />}
                    {place && (
                        <div className="ml-auto flex shrink-0">
                            <CommandButton
                                size="icon"
                                variant="ghost"
                                className="size-8"
                                aria-label={`Subir ${a.name}`}
                                title="Subir na ordem"
                                busy={busy}
                                disabled={!place.index}
                                onClick={() => send({ action: "move", key, index: place.index - 1 })}
                            >
                                <ArrowUp aria-hidden />
                            </CommandButton>
                            <CommandButton
                                size="icon"
                                variant="ghost"
                                className="size-8"
                                aria-label={`Descer ${a.name}`}
                                title="Descer na ordem"
                                busy={busy}
                                disabled={place.last}
                                onClick={() => send({ action: "move", key, index: place.index + 1 })}
                            >
                                <ArrowDown aria-hidden />
                            </CommandButton>
                        </div>
                    )}
                </div>
            )}
            <Summary row={a} />
            {(due || join) && (
                <div className="flex flex-wrap gap-2">
                    {due && (
                        <CommandButton variant="secondary" busy={busy} disabled={rollsDisabled} onClick={roll}>
                            <Dices aria-hidden />
                            <span>{rollLabel}</span>
                        </CommandButton>
                    )}
                    {join && (
                        <CommandButton variant="outline" busy={busy} onClick={() => send({ action: "add", key })}>
                            <Plus aria-hidden /> Adicionar ao combate
                        </CommandButton>
                    )}
                </div>
            )}
        </article>
    )
}
