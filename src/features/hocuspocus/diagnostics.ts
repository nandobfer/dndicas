export const messages = {
    CONFIG: "Confira o ambiente e os endereços configurados na integração.",
    NAMESPACE: "O namespace não corresponde ao ambiente desta implantação.",
    KEY: "Credencial do controlador inválida ou recusada. Confira a chave do namespace no cofre.",
    NETWORK: "Falha de DNS ou rede interna. Confira o endereço e a rede hocuspocus-network.",
    HEALTH: "Serviço indisponível. Confira a saúde do Hocuspocus.",
    PROTOCOL: "Protocolo incompatível. Confira a versão do Hocuspocus.",
    INTERNAL: "O WebSocket interno fechou antes da sincronização. Confira /internal e a disponibilidade do serviço.",
    SYNC: "Tempo esgotado na sincronização do controlador. Confira a resposta ready e o documento.",
    GRANT: "Ingresso recusado. Confira a origem cadastrada e a disponibilidade da sala.",
    ORIGIN: "Origem recusada. Confira a origem da implantação e o cabeçalho Origin.",
    TLS: "Falha de TLS no endereço público. Confira o certificado, o domínio e a cadeia de confiança.",
    PROXY: "O proxy público não confirmou o upgrade WebSocket. Confira /ws e os cabeçalhos Upgrade e Connection.",
    PUBLIC: "O navegador não conectou. Confira a rede local, o certificado, a origem e o proxy /ws.",
    AUTH: "O serviço recusou a conexão sem indicar a causa. Confira o ingresso, sua validade e a origem encaminhada pelo proxy.",
    TIMEOUT: "Tempo esgotado aguardando a resposta de diagnóstico pelo WebSocket.",
}
export type DiagnosticCode = keyof typeof messages
export class DiagnosticError extends Error {
    constructor(readonly code: DiagnosticCode) {
        super(messages[code])
    }
}
