"use client"

import type { StructureItemDto } from "../../../structure/dto"
import { titleOf } from "../../../structure/view"
import { useStructure } from "./structure-context"

/** Botão invisível sobre o cartão: abre o item sem engolir os links do texto. */
const opener = "rounded text-left font-semibold text-white outline-none underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-primary/60"

export function OpenTitle({ item }: { item: StructureItemDto }) {
    const { open } = useStructure()
    return (
        <button type="button" data-proposal={item.id} className={opener} onClick={() => open(item.id)}>
            {titleOf(item)}
        </button>
    )
}
