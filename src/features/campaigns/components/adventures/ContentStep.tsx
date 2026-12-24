"use client"

import { CheckTree } from "@/components/ui/opex/check-tree/CheckTree"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import type { CheckBranch } from "@/lib/check-tree"
import { itemKindLabel, levelsText } from "../../adventures/labels"
import type { CopyItemDto } from "../../adventures/types"
import { CheckRow, RefList } from "./copy-ui"

export function ContentStep({
    tree,
    items,
    whole,
    onWhole,
    marked,
    onMarked,
    extras,
    onExtra,
}: {
    tree: readonly CheckBranch[]
    items: readonly CopyItemDto[]
    whole: boolean
    onWhole: (whole: boolean) => void
    marked: ReadonlySet<string>
    onMarked: (marked: ReadonlySet<string>) => void
    extras: ReadonlySet<string>
    onExtra: (id: string, on: boolean) => void
}) {
    const byId = new Map(items.map((item) => [item.id, item]))
    const born = items.filter((item) => item.born)
    const levels = (id: string) => {
        const range = byId.get(id)?.levels
        return range ? <Tag>{levelsText(range)}</Tag> : null
    }
    return (
        <div className="space-y-4">
            <OptionTabs
                aria-label="O que levar"
                className="max-w-md"
                value={whole ? "all" : "pick"}
                onChange={(value) => onWhole(value === "all")}
                options={[
                    { value: "all", label: "Toda a preparação" },
                    { value: "pick", label: "Escolher itens" },
                ]}
            />
            {whole ? (
                <>
                    <p className="text-sm text-white/70">Vai tudo o que está preparado. Jogadores, fichas pessoais, notas, partidas e gravações nunca são copiados.</p>
                    {born.length > 0 && (
                        <RefList title="Nasceram durante o jogo" text="Você os criou depois da primeira partida. Marque os que fazem parte da aventura.">
                            {born.map((item) => (
                                <CheckRow key={item.id} checked={extras.has(item.id)} onChange={(on) => onExtra(item.id, on)} label={item.title} note={itemKindLabel(item.type, item.kind)} />
                            ))}
                        </RefList>
                    )}
                </>
            ) : (
                <>
                    <p className="text-sm text-white/70">Capítulos, sessões e cenas levam o que têm dentro. No próximo passo você confere o que mais eles usam.</p>
                    <CheckTree
                        tree={tree}
                        selected={marked}
                        onChange={onMarked}
                        searchPlaceholder="Buscar na preparação…"
                        emptyText="Nada encontrado com esta busca."
                        className="max-h-[45vh] overflow-y-auto"
                        renderLeafMeta={(id) => (
                            <>
                                {levels(id)}
                                {byId.get(id)?.born && <Tag>Nasceu no jogo</Tag>}
                            </>
                        )}
                        renderModuleMeta={levels}
                    />
                </>
            )}
        </div>
    )
}

const Tag = ({ children }: { children: string }) => <span className="rounded-full border border-white/15 px-1.5 py-0.5 text-[10px] text-white/70">{children}</span>
