const failures = {
    rede: ["Sem conexão com o Dungeons & Dicas", "Confira a sua internet e tente de novo. Você volta para a página em que estava."],
    indisponivel: ["O Dungeons & Dicas está indisponível", "O site pode estar em atualização. Aguarde um instante e tente de novo."],
    tempo: ["O Dungeons & Dicas demorou para responder", "Confira a sua internet ou tente de novo em instantes."],
    falha: ["A página parou de funcionar", "Tente de novo para voltar à página em que você estava."],
}
const element = (id) => document.getElementById(id)
const retry = element("retry")

function show(code) {
    const [title, description] = failures[code] ?? failures.rede
    element("title").textContent = title
    element("description").textContent = description
    element("loading").hidden = true
    element("failure").hidden = false
    retry.disabled = false
    retry.focus()
}

retry.addEventListener("click", async () => {
    retry.disabled = true
    element("failure").hidden = true
    element("loading").hidden = false
    try {
        await window.__TAURI_INTERNALS__.invoke("desktop_retry")
    } catch {
        show("falha")
    }
})

const code = new URLSearchParams(location.search).get("falha")
if (code) show(code)
