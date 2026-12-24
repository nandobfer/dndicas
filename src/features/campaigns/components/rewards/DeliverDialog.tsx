"use client"

import { useId, useState } from "react"
import { Gift, Loader2 } from "lucide-react"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalFooter, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Checkbox } from "@/core/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import type { RewardActions } from "../../hooks/useCampaignRewards"
import { PREP_LIMITS } from "../../session-prep/constants"
import { REWARD_TYPE_LABELS, type Coins } from "../../rewards/constants"
import type { RewardDto, RewardLineDto, RewardsDto } from "../../rewards/dto"
import { addCoins, coinsText, hasCoins, noCoins, splitCoins, takeCoins } from "../../rewards/rules"
import { CoinFields } from "./CoinFields"

const NOBODY = "none"
type Counts = Record<string, Record<string, number>>

/** Quem recebe o quê, conferido antes de mudar qualquer ficha. O que sobra continua por entregar. */
export function DeliverDialog({ reward, party, actions, onClose }: { reward: RewardDto; party: RewardsDto["party"]; actions: RewardActions; onClose: () => void }) {
    const id = useId()
    const planned = party.filter((person) => reward.recipients.includes(person.id))
    const [chosen, choose] = useState<string[]>(() => (planned.length ? planned : party).map((person) => person.id))
    const [counts, setCounts] = useState<Counts>({})
    const [names, setNames] = useState<Record<string, string>>({})
    const [split, setSplit] = useState<"equal" | "manual">("equal")
    const [manual, setManual] = useState<Record<string, Coins>>({})
    const people = party.filter((person) => chosen.includes(person.id))

    const items = reward.lines.filter((line) => line.total && !line.total.coins && (line.type === "narrative" ? party.some((person) => !held(line, person.id)) : line.remaining.count > 0))
    const coinsLine = reward.lines.find((line) => line.total && hasCoins(line.remaining.coins))
    const total = coinsLine?.remaining.coins ?? noCoins()

    const countOf = (line: RewardLineDto, person: string) => {
        if (line.type === "narrative") return held(line, person) ? 0 : (counts[line.id]?.[person] ?? 1)
        // Uma pessoa só leva tudo; para mais gente, partes iguais, e a sobra o mestre decide.
        return counts[line.id]?.[person] ?? (people.length === 1 ? line.remaining.count : Math.floor(line.remaining.count / people.length))
    }
    const setCount = (line: RewardLineDto, person: string, count: number) => setCounts((now) => ({ ...now, [line.id]: { ...now[line.id], [person]: count } }))
    const givenOf = (line: RewardLineDto) => people.reduce((sum, person) => sum + countOf(line, person.id), 0)
    const equal = splitCoins(total, people.length)
    const coinsOf = (person: string) => (split === "equal" ? equal.share : (manual[person] ?? noCoins()))
    const given = people.reduce((sum, person) => addCoins(sum, coinsOf(person.id)), noCoins())
    const rest = takeCoins(total, given)
    const over = items.filter((line) => line.type !== "narrative" && givenOf(line) > line.remaining.count)

    const shares = people
        .map((person) => ({
            characterId: person.id,
            items: items.flatMap((line) => (countOf(line, person.id) > 0 ? [{ id: line.id, count: countOf(line, person.id) }] : [])),
            coins: hasCoins(coinsOf(person.id)) ? coinsOf(person.id) : null,
        }))
        .filter((share) => share.items.length || share.coins)
    const custom = Object.fromEntries(items.flatMap((line) => (names[line.id]?.trim() && names[line.id]!.trim() !== line.name && givenOf(line) > 0 ? [[line.id, names[line.id]!.trim()]] : [])))
    const seen = { blockId: reward.blockId, revision: reward.revision }
    const deliver = async () => {
        if ((await actions.deliver(seen, { shares, names: custom })) === "saved") onClose()
    }
    const keep = async () => {
        if ((await actions.recipients(seen, chosen)) === "saved") onClose()
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && !actions.busy && onClose()}>
            <GlassModalContent size="lg" data-testid="reward-deliver">
                <GlassModalHeader>
                    <GlassModalTitle>Entregar “{reward.title || "Recompensa"}”</GlassModalTitle>
                    <GlassModalDescription>Itens e moedas entram na ficha de quem recebe. Você pode transferir ou desfazer depois.</GlassModalDescription>
                </GlassModalHeader>
                <div className="mt-4 max-h-[60dvh] space-y-4 overflow-y-auto pr-1 text-sm">
                    <fieldset className="space-y-1.5">
                        <legend className="text-xs font-semibold text-white/80">Quem recebe</legend>
                        {!party.length && <p className="text-white/60">Nenhum personagem ativo na mesa.</p>}
                        {party.map((person) => (
                            <div key={person.id} className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
                                <Checkbox id={`${id}-${person.id}`} checked={chosen.includes(person.id)} onCheckedChange={(on) => choose(on ? [...chosen, person.id] : chosen.filter((other) => other !== person.id))} />
                                <label htmlFor={`${id}-${person.id}`} className="cursor-pointer">
                                    {person.name} <span className="text-xs text-white/50">{person.player}</span>
                                </label>
                            </div>
                        ))}
                    </fieldset>
                    {people.length > 0 &&
                        items.map((line) => (
                            <section key={line.id} aria-label={line.name} className="space-y-2 rounded-xl border border-white/10 p-3">
                                <p className="font-medium text-white">
                                    {line.name} <span className="text-xs font-normal text-white/60">{line.type === "narrative" ? REWARD_TYPE_LABELS.narrative : `${line.remaining.count} por entregar`}</span>
                                </p>
                                {line.type === "narrative" ? (
                                    <p className="text-xs text-white/60">Fica registrado para {people.filter((person) => !held(line, person.id)).map((person) => person.name).join(", ") || "ninguém: todos já receberam"}. Não muda a ficha.</p>
                                ) : line.remaining.count === 1 ? (
                                    <Select value={people.find((person) => countOf(line, person.id) > 0)?.id ?? NOBODY} onValueChange={(value) => setCounts((now) => ({ ...now, [line.id]: Object.fromEntries(party.map((person) => [person.id, person.id === value ? 1 : 0])) }))}>
                                        <SelectTrigger aria-label={`Quem recebe ${line.name}`}>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value={NOBODY}>Ninguém por enquanto</SelectItem>
                                            {people.map((person) => (
                                                <SelectItem key={person.id} value={person.id}>
                                                    {person.name}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                ) : (
                                    <ul className="space-y-1.5">
                                        {people.map((person) => (
                                            <li key={person.id} className="flex items-center gap-2">
                                                <span className="min-w-0 flex-1 truncate">{person.name}</span>
                                                <Input type="number" inputMode="numeric" min={0} max={line.remaining.count} className="w-20 shrink-0" aria-label={`${line.name} para ${person.name}`} value={countOf(line, person.id)} onChange={(event) => setCount(line, person.id, Math.min(PREP_LIMITS.count, Math.max(0, Math.trunc(Number(event.target.value)) || 0)))} />
                                            </li>
                                        ))}
                                    </ul>
                                )}
                                {line.type !== "narrative" && (
                                    <>
                                        <p role="status" className={over.includes(line) ? "text-xs text-red-300" : "text-xs text-white/60"}>
                                            {over.includes(line) ? `São só ${line.remaining.count} por entregar.` : givenOf(line) < line.remaining.count ? `Sobram ${line.remaining.count - givenOf(line)} por entregar.` : "Tudo distribuído."}
                                        </p>
                                        <Input aria-label={`Nome de ${line.name} na ficha`} placeholder={`Nome na ficha: ${line.name}`} maxLength={PREP_LIMITS.title} value={names[line.id] ?? ""} onChange={(event) => setNames((now) => ({ ...now, [line.id]: event.target.value }))} />
                                    </>
                                )}
                            </section>
                        ))}
                    {people.length > 0 && coinsLine && (
                        <section aria-label="Moedas" className="space-y-2 rounded-xl border border-white/10 p-3">
                            <p className="font-medium text-white">
                                Moedas <span className="text-xs font-normal text-white/60">{coinsText(total)} por entregar</span>
                            </p>
                            <OptionTabs aria-label="Divisão das moedas" value={split} options={[{ value: "equal", label: "Partes iguais" }, { value: "manual", label: "Eu divido" }]} onChange={setSplit} />
                            {split === "equal" ? (
                                <p>{hasCoins(equal.share) ? `${coinsText(equal.share)} para cada um.` : "Não dá para dividir em partes iguais. Divida você."}</p>
                            ) : (
                                people.map((person) => <CoinFields key={person.id} label={person.name} value={manual[person.id] ?? null} onChange={(coins) => setManual((now) => ({ ...now, [person.id]: coins }))} />)
                            )}
                            <p role="status" className={rest ? "text-xs text-white/60" : "text-xs text-red-300"}>
                                {!rest ? "Você distribuiu mais do que há." : hasCoins(rest) ? `Sobram ${coinsText(rest)} por entregar.` : "Tudo distribuído."}
                            </p>
                        </section>
                    )}
                </div>
                <GlassModalFooter>
                    <Button variant="ghost" className="mr-auto" disabled={actions.busy} onClick={() => void keep()}>
                        Só guardar para quem é
                    </Button>
                    <Button variant="ghost" disabled={actions.busy} onClick={onClose}>
                        Cancelar
                    </Button>
                    <Button disabled={actions.busy || !shares.length || over.length > 0 || !rest} onClick={() => void deliver()}>
                        {actions.busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Gift aria-hidden />} Entregar
                    </Button>
                </GlassModalFooter>
            </GlassModalContent>
        </GlassModal>
    )
}
const held = (line: RewardLineDto, person: string) => line.holders.some((holder) => holder.characterId === person)
