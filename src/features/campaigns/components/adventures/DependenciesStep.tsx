"use client"

import { CircleCheck } from "lucide-react"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { countTexts, itemKindLabel, lostText, sizeText } from "../../adventures/labels"
import type { CopyItemDto, CopyRefDto } from "../../adventures/types"
import type { useCopyPreview } from "../../hooks/useAdventures"
import { CheckRow, PlainRow, RefList } from "./copy-ui"

const noteOf = ({ type, kind }: Pick<CopyRefDto, "type" | "kind">) => itemKindLabel(type, kind)
const nameOf = (item: CopyRefDto) => item.title || noteOf(item)
type Toggle = (id: string, on: boolean) => void

export function DependenciesStep({
    preview: { data, isPlaceholderData },
    items,
    without,
    onWithout,
    extras,
    onExtra,
    current,
    onCurrent,
}: {
    preview: ReturnType<typeof useCopyPreview>
    items: readonly CopyItemDto[]
    without: ReadonlySet<string>
    onWithout: Toggle
    extras: ReadonlySet<string>
    onExtra: Toggle
    current: ReadonlySet<string>
    onCurrent: Toggle
}) {
    if (!data)
        return (
            <div role="status" aria-label="Conferindo o que a escolha precisa" className="space-y-3">
                <Skeleton className="h-5 w-72" />
                <Skeleton className="h-28 w-full rounded-xl" />
                <Skeleton className="h-28 w-full rounded-xl" />
            </div>
        )
    // O que foi dispensado continua à vista, para o mestre poder voltar atrás.
    const dropped = items.filter((item) => without.has(item.id))
    const needed = [...data.needed.filter((item) => !without.has(item.id) && !extras.has(item.id)), ...dropped]
    const born = new Set(items.filter((item) => item.born).map((item) => item.id))
    const added = items.filter((item) => extras.has(item.id) && !born.has(item.id))
    const recommended = [...added, ...data.recommended.filter((item) => !extras.has(item.id) && !without.has(item.id))]
    const asText = data.asText.filter((item) => !without.has(item.id))
    const lists = [needed, recommended, asText, data.dropped, data.unplaced, data.changed, data.reused, data.filled, data.sameNames, data.players]
    return (
        <div className="space-y-3" aria-busy={isPlaceholderData}>
            <p role="status" className="text-sm text-white/80">
                {[...countTexts(data.counts), sizeText(data.bytes)].join(" · ")}
            </p>
            {data.lost > 0 && <p className="text-sm text-amber-200">{lostText(data.lost)}</p>}
            {lists.every((rows) => !rows.length) && (
                <p className="flex items-center gap-2 text-sm text-emerald-200">
                    <CircleCheck className="size-4 shrink-0" aria-hidden /> Nada falta e nada precisa da sua decisão.
                </p>
            )}
            {needed.length > 0 && (
                <RefList title="Vai junto" text="O que você escolheu usa estes itens. Sem eles, as citações viram texto e o que dependia deles fica por preparar.">
                    {needed.map((item) => (
                        <CheckRow key={item.id} label={nameOf(item)} note={noteOf(item)} checked={!without.has(item.id)} onChange={(on) => onWithout(item.id, !on)} />
                    ))}
                </RefList>
            )}
            {recommended.length > 0 && (
                <RefList title="Recomendado" text="Citados no que você escolheu. Marque para levar também.">
                    {recommended.map((item) => (
                        <CheckRow key={item.id} label={nameOf(item)} note={noteOf(item)} checked={extras.has(item.id)} onChange={(on) => onExtra(item.id, on)} />
                    ))}
                </RefList>
            )}
            {data.dropped.length > 0 && (
                <RefList title="Não vai sem o mapa" text="Estes itens usam um mapa que ficou de fora.">
                    {data.dropped.map((item) => (
                        <PlainRow key={item.id} label={nameOf(item)} note={noteOf(item)} />
                    ))}
                </RefList>
            )}
            {data.unplaced.length > 0 && (
                <RefList title="Fica por preparar" text="O mapa ou a cena da mesa destes itens não vai. Depois da cópia, escolha outro para eles.">
                    {data.unplaced.map((item) => (
                        <PlainRow key={item.id} label={nameOf(item)} note={noteOf(item)} />
                    ))}
                </RefList>
            )}
            {data.changed.length > 0 && (
                <RefList title="Mudou com o jogo" text="Vai o texto de antes da primeira partida. Marque para levar o texto de agora.">
                    {data.changed.map((item) => (item.lost ? <PlainRow key={item.id} label={nameOf(item)} note="Sem cópia de antes do jogo: vai o texto atual" /> : <CheckRow key={item.id} label={nameOf(item)} note={noteOf(item)} checked={current.has(item.id)} onChange={(on) => onCurrent(item.id, on)} />))}
                </RefList>
            )}
            {data.players.length > 0 && (
                <RefList title="Citam personagens dos jogadores" text="Os personagens não vão. Depois da cópia, confira se estes textos ainda fazem sentido para o outro grupo.">
                    {data.players.map((item) => (
                        <PlainRow key={item.id} label={nameOf(item)} note={noteOf(item)} />
                    ))}
                </RefList>
            )}
            {asText.length > 0 && (
                <RefList title="Ficará como texto" text="Citados por outros registros e fora da escolha: o nome continua escrito, sem link.">
                    {asText.map((item) => (
                        <PlainRow key={item.id} label={nameOf(item)} note={noteOf(item)} />
                    ))}
                </RefList>
            )}
            {data.filled.length > 0 && (
                <RefList title="Vai ser completado" text="Em outra cópia, veio só o lugar destes itens. Agora entra o que falta, e o que você mudou neles continua.">
                    {data.filled.map((item) => (
                        <PlainRow key={item.id} label={nameOf(item)} note={noteOf(item)} />
                    ))}
                </RefList>
            )}
            {data.reused.length > 0 && (
                <RefList title="Já está na campanha" text="Veio em outra cópia: é o mesmo item, e não entra de novo.">
                    {data.reused.map((item) => (
                        <PlainRow key={item.id} label={nameOf(item)} note={noteOf(item)} />
                    ))}
                </RefList>
            )}
            {data.sameNames.length > 0 && (
                <RefList title="Nome igual ao de outro registro" text="A campanha tem um registro com o mesmo nome, mas não é o mesmo. Os dois vão existir.">
                    {data.sameNames.map((item) => (
                        <PlainRow key={item.id} label={nameOf(item)} note={noteOf(item)} />
                    ))}
                </RefList>
            )}
        </div>
    )
}
