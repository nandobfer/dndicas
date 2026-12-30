"use client"

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react"
import { createPortal } from "react-dom"
import { usePortalHost, viewOf } from "@/components/ui/portal-host"
import type { Editor } from "@tiptap/react"
import { ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, Columns2, Rows2, Trash2 } from "lucide-react"
import { GlassTooltipProvider, SimpleGlassTooltip } from "@/components/ui/glass-tooltip"
import { cn } from "@/core/utils"
import { onAnchorMove } from "../utils/anchor-move"

const GAP = 8

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

/** Parte da tela em que o conteúdo aparece, descontado o que as áreas de rolagem em volta escondem. */
function visibleArea(element: HTMLElement) {
    const area = { left: 0, top: 0, right: viewOf(element).innerWidth, bottom: viewOf(element).innerHeight }
    for (let node = element.parentElement; node && node !== node.ownerDocument.body; node = node.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(node)
        if (!/auto|scroll/.test(`${overflowX} ${overflowY}`)) continue
        const { left, top, right, bottom } = node.getBoundingClientRect()
        area.left = Math.max(area.left, left)
        area.top = Math.max(area.top, top)
        area.right = Math.min(area.right, right)
        area.bottom = Math.min(area.bottom, bottom)
    }
    return area
}

/** Ações de linhas e colunas, junto da célula em foco. Fica fora do editor: a rolagem e a escala em volta dele não o cortam nem encolhem. */
export const TableBubbleMenu = ({ editor, containerRef }: { editor: Editor | null; containerRef: RefObject<HTMLDivElement | null> }) => {
    const [isVisible, setIsVisible] = useState(false)
    const host = usePortalHost()
    const menuRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        if (!editor) return

        const handleSelectionUpdate = () => {
            const inTable = editor.isActive("tableCell") || editor.isActive("tableHeader")
            setIsVisible(inTable && editor.isFocused)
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
    }, [editor])

    useLayoutEffect(() => {
        if (!editor || !isVisible) return

        const place = () => {
            const menu = menuRef.current
            if (!menu || !containerRef.current) return
            const area = visibleArea(containerRef.current)
            // Sem largura para uma linha só, os botões quebram em mais linhas. A altura é medida depois disso.
            menu.style.maxWidth = `${area.right - area.left}px`
            const cell = editor.view.coordsAtPos(editor.state.selection.from)
            const { offsetWidth: width, offsetHeight: height } = menu
            const above = cell.top - height - GAP
            const top = above >= area.top ? above : cell.bottom + GAP
            menu.style.left = `${clamp(cell.left - width / 2, area.left, area.right - width)}px`
            menu.style.top = `${clamp(top, area.top, area.bottom - height)}px`
            // Com a célula fora da área visível, o menu ficaria solto sobre outro conteúdo.
            const outside = cell.bottom <= area.top || cell.top >= area.bottom || cell.right < area.left || cell.left > area.right
            menu.style.visibility = outside ? "hidden" : "visible"
        }

        place()
        editor.on("selectionUpdate", place)
        window.addEventListener("scroll", place, true)
        window.addEventListener("resize", place)
        const release = onAnchorMove(place)

        return () => {
            editor.off("selectionUpdate", place)
            window.removeEventListener("scroll", place, true)
            window.removeEventListener("resize", place)
            release()
        }
    }, [editor, containerRef, isVisible])

    if (!isVisible || !editor) return null

    const btnClass = "h-7 w-7 p-0 hover:bg-white/10 rounded transition-colors flex items-center justify-center cursor-pointer"
    const divider = <div className="w-px h-5 bg-white/15 mx-0.5 self-center" />

    return createPortal(
        <GlassTooltipProvider>
            <div
                ref={menuRef}
                role="group"
                aria-label="Ações da tabela"
                data-touch-targets
                style={{ position: "fixed", top: 0, left: 0, width: "max-content", zIndex: 9999, pointerEvents: "auto" }}
                onMouseDown={(e) => e.preventDefault()}
            >
                <div className="flex flex-wrap items-center gap-0.5 rounded-lg border border-white/10 bg-black/80 backdrop-blur-md p-1 shadow-2xl">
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
        </GlassTooltipProvider>,
        host ?? document.body,
    )
}
