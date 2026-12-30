"use client";

import * as React from "react";
import { useForm, Controller, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Sparkles, Link, AlignLeft, Info, Languages } from "lucide-react";
import { cn } from "@/core/utils";
import { GlassModal, GlassModalContent, GlassModalHeader, GlassModalTitle, GlassModalDescription } from "@/components/ui/glass-modal";
import { GlassInput } from "@/components/ui/glass-input";
import { GlassStatusSwitch } from "@/components/ui/glass-status-switch"
import { GlassConfirmClosing } from "@/components/ui/glass-confirm-closing"
import { createTraitSchema } from "../api/validation"
import { Trait, CreateTraitInput, UpdateTraitInput } from "../types/traits.types"
import { RichTextEditor } from "@/features/rules/components/rich-text-editor"
import { z } from "zod";
import { ChargesFormSection } from "@/features/shared/charges/charges-form-section";
import { useUpdateHold } from "@/features/desktop/update-activity"

export interface TraitFormModalProps {
    isOpen: boolean
    onClose: () => void
    onSubmit: (data: CreateTraitInput | UpdateTraitInput) => Promise<void>
    trait?: Trait | null
    isSubmitting?: boolean
}

type TraitFormValues = z.input<typeof createTraitSchema>

export function TraitFormModal({ isOpen, onClose, onSubmit, trait, isSubmitting = false }: TraitFormModalProps) {
    const isEditMode = !!trait
    const [showConfirmClose, setShowConfirmClose] = React.useState(false)

    const {
        register,
        handleSubmit,
        setValue,
        getFieldState,
        control,
        reset,
        formState: { errors, isDirty, submitCount }
    } = useForm<TraitFormValues>({
        resolver: zodResolver(createTraitSchema),
        defaultValues: {
            name: trait?.name || "",
            originalName: trait?.originalName || "",
            description: trait?.description || "",
            charges: trait?.charges || undefined,
            source: trait?.source || "LDJ pág. ",
            status: trait?.status || "active"
        }
    })
    useUpdateHold("editing", isOpen && isDirty)

    const watchedStatus = useWatch({ control, name: "status" })

    // Reset form when modal opens/closes or trait changes
    React.useEffect(() => {
        if (isOpen) {
            setShowConfirmClose(false)
            reset({
                name: trait?.name || "",
                originalName: trait?.originalName || "",
                description: trait?.description || "",
                charges: trait?.charges || undefined,
                source: trait?.source || "LDJ pág. ",
                status: trait?.status || "active"
            })
        }
    }, [isOpen, trait, reset])

    const handleFormSubmit = async (data: TraitFormValues) => {
        const cleanedData = {
            ...data,
            originalName: data.originalName?.trim() || undefined,
            charges: data.charges
                ? data.charges.mode === "fixed"
                    ? { mode: "fixed" as const, value: data.charges.value }
                    : data.charges.mode === "proficiency"
                        ? { mode: "proficiency" as const }
                        : data.charges.mode === "attribute"
                            ? { mode: "attribute" as const, attribute: data.charges.attribute }
                    : { mode: "byLevel" as const, values: data.charges.values }
                : undefined,
        }
        await onSubmit(cleanedData as CreateTraitInput | UpdateTraitInput)
        setShowConfirmClose(false)
    }

    const handleCloseAttempt = () => {
        if (isDirty) {
            setShowConfirmClose(true)
        } else {
            onClose()
        }
    }

    return (
        <>
            <GlassModal open={isOpen} onOpenChange={(open) => !open && handleCloseAttempt()}>
                <GlassModalContent size="xl">
                    <GlassModalHeader>
                        <GlassModalTitle>{isEditMode ? "Editar Habilidade" : "Nova Habilidade"}</GlassModalTitle>
                        <GlassModalDescription>
                            {isEditMode ? "Atualize as informações da habilidade" : "Crie um novo registro no catálogo de habilidades"}
                        </GlassModalDescription>
                    </GlassModalHeader>

                    <form onSubmit={handleSubmit(handleFormSubmit)} className="space-y-6 mt-4">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            {/* Name */}
                            <GlassInput
                                id="name"
                                label="Nome da Habilidade"
                                placeholder="Ex: Fúria Bárbara"
                                icon={<Sparkles />}
                                error={errors.name?.message}
                                {...register("name")}
                            />

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <GlassInput
                                    id="source"
                                    label="Fonte / Referência"
                                    placeholder="Ex: PHB pg. 48"
                                    icon={<Link />}
                                    error={errors.source?.message}
                                    {...register("source")}
                                />
                                <GlassInput
                                    id="originalName"
                                    label="Nome em Inglês"
                                    placeholder="Ex: Barbarian Rage"
                                    icon={<Languages />}
                                    error={errors.originalName?.message}
                                    {...register("originalName")}
                                />
                            </div>
                        </div>

                        {/* Status Switch */}
                        <GlassStatusSwitch
                            entityLabel="Status da Habilidade"
                            description="Habilidades inativas não aparecem nas buscas públicas"
                            checked={watchedStatus === "active"}
                            onCheckedChange={(checked) => setValue("status", checked ? "active" : "inactive")}
                            disabled={isSubmitting}
                        />

                        {/* Rich Text Description */}
                        <div className="space-y-2">
                            <label className="text-sm font-medium text-white/80 flex items-center gap-2">
                                <AlignLeft className="h-4 w-4" />
                                Descrição <span className="text-rose-400">*</span>
                            </label>
                            <Controller
                                name="description"
                                control={control}
                                render={({ field }) => (
                                    <RichTextEditor
                                        value={field.value || ""}
                                        onChange={field.onChange}
                                        placeholder="Descreva a habilidade detalhadamente... (Suporta imagens S3 e formatação)"
                                        className={errors.description ? "border-rose-500/50" : ""}
                                        disabled={isSubmitting}
                                        excludeId={trait?._id}
                                    />
                                )}
                            />
                            {errors.description && (
                                <p className="text-xs text-rose-400 animate-slide-down flex items-center gap-1 mt-1">
                                    <Info className="h-3 w-3" />
                                    {errors.description.message}
                                </p>
                            )}
                        </div>

                        <ChargesFormSection
                            control={control}
                            register={register}
                            setValue={setValue}
                            getFieldState={getFieldState}
                            errors={errors}
                            submitCount={submitCount}
                            disabled={isSubmitting}
                            initialCharges={trait?.charges}
                        />

                        {/* Actions */}
                        <div className="flex justify-end gap-3 pt-6 border-t border-white/10">
                            <button
                                type="button"
                                onClick={handleCloseAttempt}
                                disabled={isSubmitting}
                                className={cn(
                                    "px-4 py-2 rounded-lg text-sm font-medium transition-colors",
                                    "text-white/60 hover:text-white hover:bg-white/10",
                                    "disabled:opacity-50 disabled:cursor-not-allowed"
                                )}
                            >
                                Cancelar
                            </button>
                            <button
                                type="submit"
                                disabled={isSubmitting}
                                className={cn(
                                    "px-4 py-2 rounded-lg text-sm font-medium transition-colors",
                                    "bg-primary text-primary-foreground hover:bg-primary/90",
                                    "disabled:opacity-50 disabled:cursor-not-allowed",
                                    "flex items-center gap-2"
                                )}
                            >
                                {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" />}
                                {isEditMode ? "Salvar Alterações" : "Criar Habilidade"}
                            </button>
                        </div>
                    </form>
                </GlassModalContent>
            </GlassModal>

            <GlassConfirmClosing
                isOpen={showConfirmClose}
                onClose={() => setShowConfirmClose(false)}
                onConfirmExit={() => {
                    setShowConfirmClose(false)
                    onClose()
                }}
                onSaveAndExit={handleSubmit(handleFormSubmit)}
                isSaving={isSubmitting}
            />
        </>
    )
}
