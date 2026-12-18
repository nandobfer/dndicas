"use client"
import type { ReactNode, ComponentProps } from "react"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
export function CampaignFormDialog({
    open,
    onOpenChange,
    onSubmit,
    title,
    description,
    children,
    full = false,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    onSubmit: ComponentProps<"form">["onSubmit"]
    title: ReactNode
    description: ReactNode
    children: ReactNode
    full?: boolean
}) {
    return (
        <GlassModal open={open} onOpenChange={onOpenChange}>
            <GlassModalContent size={full ? "full" : "md"}>
                <form onSubmit={onSubmit} className="space-y-5" noValidate>
                    <GlassModalHeader>
                        <GlassModalTitle className="flex items-center gap-2">{title}</GlassModalTitle>
                        <GlassModalDescription>{description}</GlassModalDescription>
                    </GlassModalHeader>
                    {children}
                </form>
            </GlassModalContent>
        </GlassModal>
    )
}
export function CampaignNameField({ id, error, ...props }: ComponentProps<typeof Input> & { id: string; error?: string }) {
    return (
        <Field id={id} label="Nome da campanha" error={error}>
            <Input id={id} {...props} />
        </Field>
    )
}
