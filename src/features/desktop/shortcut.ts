/** Combinação do atalho global, como o aplicativo a aceita: `Ctrl+Alt+Shift+Tecla`, nessa ordem. O Rust confere de novo (`audio.rs`). */
export const DEFAULT_SHORTCUT = "Ctrl+Shift+KeyM"

const ALONE = "F(?:[1-9]|1\\d|2[0-4])|Insert|Pause|ScrollLock"
const TYPED = "Key[A-Z]|Digit\\d|Numpad\\d|Space|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right)"
// Uma tecla de escrita registrada sozinha deixaria de funcionar em todos os outros programas.
const PATTERN = new RegExp(`^(?:(?:Ctrl\\+)?(?:Alt\\+)?(?:Shift\\+)?(?:${ALONE})|(?:Ctrl\\+(?:Alt\\+)?|Alt\\+)(?:Shift\\+)?(?:${TYPED}))$`)
export const isShortcut = (text: string) => PATTERN.test(text)

type Press = Pick<KeyboardEvent, "code" | "keyCode" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey">
/** `null` quando a combinação não serve. */
export function shortcutOf({ code, keyCode, ctrlKey, altKey, shiftKey, metaKey }: Press): string | null {
    if (metaKey) return null
    // O Windows registra a letra do teclado em uso; `code` é a posição física, que muda de letra conforme o teclado.
    const key = code.startsWith("Key") && keyCode >= 65 && keyCode <= 90 ? `Key${String.fromCharCode(keyCode)}` : code
    const text = [ctrlKey && "Ctrl", altKey && "Alt", shiftKey && "Shift", key].filter(Boolean).join("+")
    return isShortcut(text) ? text : null
}

const NAMES: Record<string, string> = { Space: "Espaço", ArrowUp: "Seta para cima", ArrowDown: "Seta para baixo", ArrowLeft: "Seta para a esquerda", ArrowRight: "Seta para a direita" }
export const shortcutLabel = (shortcut: string) =>
    shortcut
        .split("+")
        .map((part) => NAMES[part] ?? part.replace(/^(Key|Digit)/, "").replace(/^Numpad/, "Num "))
        .join(" + ")
