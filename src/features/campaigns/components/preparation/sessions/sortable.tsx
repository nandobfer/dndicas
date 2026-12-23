"use client"

import { useState, type ReactNode } from "react"
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type Announcements, type DragEndEvent } from "@dnd-kit/core"
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { GripVertical } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"

const HOW = "Aperte espaço para pegar, use as setas para mover, espaço para soltar e Esc para desistir."

/** Lista que o mestre ordena por arraste ou teclado. Mostra a ordem nova enquanto o servidor a confirma. */
export function SortableList<T extends { id: string }>({ items, titleOf, onMove, label, className, children }: { items: readonly T[]; titleOf: (item: T) => string; onMove: (id: string, index: number) => Promise<unknown>; label: string; className?: string; children: (item: T, index: number) => ReactNode }) {
    const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
    const [waiting, setWaiting] = useState<readonly string[] | null>(null)
    const ids = items.map((item) => item.id)
    const byId = new Map(items.map((item) => [item.id, item]))
    const order = waiting && waiting.length === ids.length && waiting.every((id) => byId.has(id)) ? waiting : ids
    const name = (id: string | number) => `“${byId.has(String(id)) ? titleOf(byId.get(String(id))!) : ""}”`
    const at = (id: string | number) => `posição ${order.indexOf(String(id)) + 1} de ${order.length}`
    const announcements: Announcements = {
        onDragStart: ({ active }) => `${name(active.id)} na mão, ${at(active.id)}.`,
        onDragOver: ({ active, over }) => (over ? `${name(active.id)} sobre a ${at(over.id)}.` : undefined),
        onDragEnd: ({ active, over }) => (over ? `${name(active.id)} solto na ${at(over.id)}.` : `${name(active.id)} ficou onde estava.`),
        onDragCancel: ({ active }) => `${name(active.id)} ficou onde estava.`,
    }
    const drop = async ({ active, over }: DragEndEvent) => {
        if (!over || active.id === over.id) return
        const [from, to] = [order.indexOf(String(active.id)), order.indexOf(String(over.id))]
        if (from < 0 || to < 0) return
        setWaiting(arrayMove([...order], from, to))
        await onMove(String(active.id), to)
        setWaiting(null)
    }
    return (
        <DndContext sensors={sensors} collisionDetection={closestCenter} accessibility={{ announcements, screenReaderInstructions: { draggable: HOW } }} onDragEnd={(event) => void drop(event)}>
            <SortableContext items={[...order]} strategy={verticalListSortingStrategy}>
                <ol aria-label={label} className={className}>
                    {order.map((id, i) => children(byId.get(id)!, i))}
                </ol>
            </SortableContext>
        </DndContext>
    )
}

export function SortableItem({ id, title, disabled, className, children, ...rest }: { id: string; title: string; disabled?: boolean; className?: string; children: (handle: ReactNode) => ReactNode }) {
    const { setNodeRef, transform, transition, isDragging, attributes, listeners } = useSortable({ id, disabled, attributes: { roleDescription: "item que se pode mover" } })
    const handle = !disabled && (
        <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 cursor-grab touch-none text-white/50 active:cursor-grabbing pointer-coarse:size-10" aria-label={`Reordenar “${title}”`} {...attributes} {...listeners}>
            <GripVertical aria-hidden />
        </Button>
    )
    return (
        <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform && { ...transform, x: 0 }), transition }} className={cn("motion-reduce:!transition-none", isDragging && "relative z-10 opacity-80", className)} {...rest}>
            {children(handle)}
        </li>
    )
}
