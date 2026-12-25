"use client"

import { useEffect, useState, type RefObject } from "react"
import type { Editor } from "@tiptap/react"
import { ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, Columns2, Rows2, Trash2 } from "lucide-react"
import { GlassTooltipProvider, SimpleGlassTooltip } from "@/components/ui/glass-tooltip"
import { cn } from "@/core/utils"

/** Ações de linhas e colunas, junto da célula em foco. O contêiner precisa ser `relative`. */
export const TableBubbleMenu = ({ editor, containerRef }: { editor: Editor | null; containerRef: RefObject<HTMLDivElement | null> }) => {
    const [isVisible, setIsVisible] = useState(false)
    const [pos, setPos] = useState({ top: 0, left: 0 })

    useEffect(() => {
        if (!editor) return

        const handleSelectionUpdate = () => {
            const inTable = editor.isActive("tableCell") || editor.isActive("tableHeader")
            if (!inTable || !editor.isFocused) {
                setIsVisible(false)
                return
            }
            const { from } = editor.state.selection
            const coords = editor.view.coordsAtPos(from)
            const containerRect = containerRef.current?.getBoundingClientRect()
            // Dentro de uma área com `transform: scale`, as medidas da tela saem escaladas e a posição do menu não.
            const scale = (containerRect?.width ?? 0) / (containerRef.current?.offsetWidth || 1) || 1
            const rawLeft = (coords.left - (containerRect?.left ?? 0)) / scale
            const containerWidth = containerRect ? containerRect.width / scale : 400
            const MENU_HALF_WIDTH = 120 // half of estimated ~240px menu width
            const clampedLeft = Math.max(MENU_HALF_WIDTH, Math.min(rawLeft, containerWidth - MENU_HALF_WIDTH))
            setPos({
                top: (coords.top - (containerRect?.top ?? 0)) / scale - 46,
                left: clampedLeft,
            })
            setIsVisible(true)
        }

        const handleBlur = () => setIsVisible(false)

        editor.on("selectionUpdate", handleSelectionUpdate)
        editor.on("focus", handleSelectionUpdate)
        editor.on("blur", handleBlur)

        return () => {
            editor.off("selectionUpdate", handleSelectionUpdate)
            editor.off("focus", handleSelectionUpdate)
            editor.off("blur", handleBlur)
        }
    }, [editor, containerRef])

    if (!isVisible || !editor) return null

    const btnClass = "h-7 w-7 p-0 hover:bg-white/10 rounded transition-colors flex items-center justify-center cursor-pointer"
    const divider = <div className="w-px h-5 bg-white/15 mx-0.5 self-center" />

    return (
        <GlassTooltipProvider>
            <div
                style={{
                    position: "absolute",
                    top: pos.top,
                    left: pos.left,
                    zIndex: 50,
                    transform: "translateX(-50%)",
                    pointerEvents: "auto",
                }}
                onMouseDown={(e) => e.preventDefault()}
            >
                <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-black/80 backdrop-blur-md p-1 shadow-2xl">
                    <SimpleGlassTooltip content="Adicionar coluna à esquerda">
                        <button type="button" aria-label="Adicionar coluna à esquerda" className={btnClass} onClick={() => editor.chain().focus().addColumnBefore().run()}>
                            <ArrowLeftToLine className="h-3.5 w-3.5 text-white/70" />
                        </button>
                    </SimpleGlassTooltip>

                    <SimpleGlassTooltip content="Adicionar coluna à direita">
                        <button type="button" aria-label="Adicionar coluna à direita" className={btnClass} onClick={() => editor.chain().focus().addColumnAfter().run()}>
                            <ArrowRightToLine className="h-3.5 w-3.5 text-white/70" />
                        </button>
                    </SimpleGlassTooltip>

                    <SimpleGlassTooltip content="Remover coluna">
                        <button type="button" aria-label="Remover coluna" className={btnClass} onClick={() => editor.chain().focus().deleteColumn().run()}>
                            <Columns2 className="h-3.5 w-3.5 text-white/50" />
                        </button>
                    </SimpleGlassTooltip>

                    {divider}

                    <SimpleGlassTooltip content="Adicionar linha acima">
                        <button type="button" aria-label="Adicionar linha acima" className={btnClass} onClick={() => editor.chain().focus().addRowBefore().run()}>
                            <ArrowUpToLine className="h-3.5 w-3.5 text-white/70" />
                        </button>
                    </SimpleGlassTooltip>

                    <SimpleGlassTooltip content="Adicionar linha abaixo">
                        <button type="button" aria-label="Adicionar linha abaixo" className={btnClass} onClick={() => editor.chain().focus().addRowAfter().run()}>
                            <ArrowDownToLine className="h-3.5 w-3.5 text-white/70" />
                        </button>
                    </SimpleGlassTooltip>

                    <SimpleGlassTooltip content="Remover linha">
                        <button type="button" aria-label="Remover linha" className={btnClass} onClick={() => editor.chain().focus().deleteRow().run()}>
                            <Rows2 className="h-3.5 w-3.5 text-white/50" />
                        </button>
                    </SimpleGlassTooltip>

                    {divider}

                    <SimpleGlassTooltip content="Excluir tabela">
                        <button type="button" aria-label="Excluir tabela" className={cn(btnClass, "hover:bg-red-500/20")}
                            onClick={() => editor.chain().focus().deleteTable().run()}
                        >
                            <Trash2 className="h-3.5 w-3.5 text-red-400/70" />
                        </button>
                    </SimpleGlassTooltip>
                </div>
            </div>
        </GlassTooltipProvider>
    )
}
