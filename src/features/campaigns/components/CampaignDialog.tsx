"use client"
import { useState, useEffect } from "react"
import { Loader2, Swords } from "lucide-react"
import { CampaignFormDialog, CampaignNameField } from "@/features/campaign-shared/components/CampaignFormDialog"
import { Button } from "@/components/ui/opex/button"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { Textarea } from "@/components/ui/opex/textarea"
import { useSaveCampaign } from "../hooks/useCampaigns"
import { EMPTY_DEFAULTS } from "../format/schema"
import { changedDefaults, choose, draftOf, readDraft, sameDefaults, type FormatChoice, type FormatErrors } from "../format/view"
import { campaignSchema, type CampaignEdit, type CampaignInput } from "../schemas"
import type { Campaign } from "../types"
import { NewCampaignStart } from "./adventures/NewCampaignStart"
import { FormatFields } from "./FormatFields"

export function CampaignDialog({ campaign, start, close, saved, copy }: { campaign?: Campaign; start?: FormatChoice; close: () => void; saved: (id: string) => void; copy?: (choice: FormatChoice) => void }) {
    const [name, setName] = useState(campaign?.name ?? ""),
        [description, setDescription] = useState(campaign?.description ?? "")
    const [file, setFile] = useState<File | null>(),
        [preview, setPreview] = useState(campaign?.coverUrl)
    const [nameError, setNameError] = useState<string>(),
        [fileError, setFileError] = useState<string>()
    const adventure = campaign?.kind === "adventure"
    /** Como estava ao abrir: só vai no pedido o que o mestre mudou aqui. */
    const [before] = useState(() => draftOf(campaign))
    const [format, setFormat] = useState(start?.draft ?? before)
    /** Usar uma aventura (DND-182) mantém o que ele escolheu aqui e traz dela o resto. */
    const [choice, setChoice] = useState<FormatChoice>(start ?? { draft: before, touched: [] })
    const [formatErrors, setFormatErrors] = useState<FormatErrors | null>(null)
    const save = useSaveCampaign(campaign?.id)
    useEffect(() => {
        if (file === undefined) return
        if (!file) {
            setPreview(null)
            return
        }
        const url = URL.createObjectURL(file)
        setPreview(url)
        return () => URL.revokeObjectURL(url)
    }, [file])
    return (
        <CampaignFormDialog
            open
            onOpenChange={(open) => {
                if (!open && !save.isPending) close()
            }}
            title={
                <>
                    <Swords className="size-5 text-primary" />
                    {campaign ? (adventure ? "Editar aventura" : "Editar campanha") : "Nova campanha"}
                </>
            }
            description={campaign ? `Atualize a apresentação da ${adventure ? "aventura" : "campanha"}.` : "Você será o mestre. Convide os jogadores no lobby."}
            onSubmit={(event) => {
                event.preventDefault()
                if (save.isPending || fileError) return
                const parsed = campaignSchema.safeParse({ name, description })
                if (!parsed.success) {
                    setNameError(parsed.error.issues[0].message)
                    return
                }
                const input: CampaignInput | CampaignEdit = { ...parsed.data }
                if (!adventure) {
                    const { value, errors } = readDraft(format)
                    if (errors) {
                        setFormatErrors(errors)
                        return
                    }
                    const known = readDraft(before).value
                    if (!campaign || value.format !== known?.format) input.format = value.format
                    const planned = known?.defaults ?? EMPTY_DEFAULTS
                    if (!sameDefaults(value.defaults, planned)) input.defaults = campaign ? changedDefaults(value.defaults, planned) : value.defaults
                }
                save.mutate({ input, file }, { onSuccess: saved })
            }}
        >
            {copy && <NewCampaignStart value="blank" onChange={(value) => value === "copy" && copy(choice)} />}
            {!adventure && (
                <FormatFields
                    value={format}
                    errors={formatErrors}
                    note={campaign && "Mudar o formato não apaga nada."}
                    onChange={(next, fields) => {
                        setFormat(next)
                        setChoice(choose(choice, next, fields))
                        setFormatErrors(null)
                    }}
                />
            )}
            <CampaignNameField
                id="campaign-name"
                required
                maxLength={80}
                autoFocus
                value={name}
                onChange={(e) => {
                    setName(e.target.value)
                    setNameError(undefined)
                }}
                error={nameError}
            />
            <Field id="campaign-description" label="Descrição">
                <Textarea id="campaign-description" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
            </Field>
            <Field id="campaign-cover" label="Capa" error={fileError}>
                <Input
                    id="campaign-cover"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => {
                        const next = e.target.files?.[0]
                        if (!next) return
                        e.target.value = ""
                        if (next.size > 5242880 || !["image/png", "image/jpeg", "image/webp"].includes(next.type)) {
                            setFileError("Escolha uma imagem PNG, JPEG ou WebP de até 5 MB.")
                            return
                        }
                        setFileError(undefined)
                        setFile(next)
                    }}
                />
            </Field>
            {preview && (
                <div className="flex items-center gap-3">
                    <img className="h-20 min-w-0 flex-1 rounded-lg object-cover" src={preview} alt="Prévia da capa" />
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                            setFile(campaign?.coverUrl ? null : undefined)
                            setPreview(null)
                            setFileError(undefined)
                        }}
                    >
                        Remover capa
                    </Button>
                </div>
            )}
            {fileError && !preview && <Button type="button" variant="outline" onClick={() => setFileError(undefined)}>Continuar sem capa</Button>}
            <p className="text-sm text-muted-foreground">Sistema: D&amp;D</p>
            <div className="flex justify-end gap-2">
                <Button disabled={save.isPending} type="button" variant="outline" onClick={close}>
                    Cancelar
                </Button>
                <Button disabled={save.isPending} type="submit">
                    {save.isPending && <Loader2 className="animate-spin" />}
                    {campaign ? "Salvar alterações" : "Criar campanha"}
                </Button>
            </div>
        </CampaignFormDialog>
    )
}
