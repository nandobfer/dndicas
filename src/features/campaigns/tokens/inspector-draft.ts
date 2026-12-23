import { presets } from "../vision/presets"
import { light, normal, sight, type Light, type Sight } from "../vision/schema"
import { command, references, type Command, type View } from "./schema"

export type Patch = Extract<Command, { action: "edit" }>["patch"]

export const savedLight = (t: View, unit: "m" | "ft"): Light => t.light ?? { ...presets(unit).Tocha, enabled: false }
export function savedSight(t: View): Sight {
    if (!t.sight) return { ...normal, shared: t.kind !== "npc", enabled: t.kind !== "npc" }
    // Autorização de quem não controla mais o NPC: o servidor recusaria o comando inteiro.
    return t.sight.member === t.responsible ? t.sight : { ...t.sight, member: undefined }
}

/** Igualdade de valores simples ou objetos rasos, sem depender da ordem das chaves gravadas. */
export function same(a: unknown, b: unknown) {
    const plain = (v: unknown) =>
        JSON.stringify(
            v && typeof v === "object"
                ? Object.entries(v)
                      .filter(([, x]) => x !== undefined)
                      .sort(([x], [y]) => x.localeCompare(y))
                : v,
        )
    return plain(a) === plain(b)
}

/** Só o que muda em pelo menos um dos tokens: campo devolvido ao valor salvo sai do comando. */
export function changes(draft: Patch, items: View[], unit: "m" | "ft"): Patch {
    const saved = (t: View, key: string) =>
        key === "light"
            ? savedLight(t, unit)
            : key === "sight"
              ? savedSight(t)
              : key === "elevation"
                ? (t.elevation ?? 0)
                : t[key as keyof View]
    return Object.fromEntries(
        Object.entries(draft).filter(([key, value]) => items.some((t) => !same(saved(t, key), value))),
    )
}

/** Erros por campo (`"light.bright"`, `"name"`…), pelo mesmo schema que o servidor usa no comando. */
export function draftErrors(patch: Patch, items: View[]) {
    const errors: Record<string, string> = {}
    const result = command.safeParse({ action: "edit", targets: references(items), patch })
    for (const issue of result.error?.issues ?? []) {
        const [root, ...path] = issue.path
        if (root !== "patch" || !path.length) continue
        const key = path.join(".")
        errors[key] ??=
            key === "name"
                ? "Informe um nome de até 120 caracteres."
                : key === "light"
                  ? "Informe luz plena ou penumbra maior que zero."
                  : issue.code === "too_small"
                    ? issue.inclusive === false
                        ? `Use um valor maior que ${issue.minimum}.`
                        : `O mínimo é ${issue.minimum}.`
                    : issue.code === "too_big"
                      ? `O máximo é ${issue.maximum}.`
                      : "Informe um número."
    }
    return errors
}

/** Ao desligar, valores inválidos voltam ao salvo: os campos somem e não poderiam mais ser corrigidos. */
export const switchLight = (value: Light, saved: Light, enabled: boolean): Light =>
    enabled || light.safeParse({ ...value, enabled }).success ? { ...value, enabled } : { ...saved, enabled }
export const switchSight = (value: Sight, saved: Sight, enabled: boolean): Sight =>
    enabled || sight.safeParse({ ...value, enabled }).success ? { ...value, enabled } : { ...saved, enabled }
