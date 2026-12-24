import { OptionTabs } from "@/components/ui/opex/option-tabs"

const OPTIONS = [
    { value: "blank", label: "Começar do zero" },
    { value: "copy", label: "Usar uma aventura" },
] as const
export type NewCampaignMode = (typeof OPTIONS)[number]["value"]

export function NewCampaignStart({ value, onChange }: { value: NewCampaignMode; onChange: (value: NewCampaignMode) => void }) {
    return <OptionTabs aria-label="Como começar a campanha" options={OPTIONS} value={value} onChange={onChange} />
}
