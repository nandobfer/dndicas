use dndicas_desktop::navigation::{classify, external_link, may_ask, Destination, LinkGate, LinkRefusal, Permission};
use dndicas_desktop::scope::AppScope;
use url::Url;

fn scope() -> AppScope {
    AppScope::parse("https://dndicas.com.br").unwrap()
}

fn url(raw: &str) -> Url {
    Url::parse(raw).unwrap()
}

#[test]
fn recusa_endereco_de_compilacao_inseguro() {
    for raw in [
        "http://dndicas.com.br",
        "https://192.168.0.1",
        "https://ana:senha@dndicas.com.br",
        "https://dndicas.com.br/?a=1",
        "https://dndicas.com.br/#a",
        "https://dndicas.com.br/*",
        "https://dndicas.com.br/a//b",
        "dndicas.com.br",
        "",
    ] {
        assert!(AppScope::parse(raw).is_err(), "{raw}");
    }
}

#[test]
fn so_a_origem_exata_carrega_na_janela() {
    let scope = scope();
    for raw in ["https://dndicas.com.br/", "https://dndicas.com.br:443/campanhas/1?mesa=1#a", "https://DNDICAS.com.br/sign-in"] {
        assert_eq!(classify(&scope, &url(raw)), Destination::Site, "{raw}");
    }
    for raw in [
        "http://dndicas.com.br/",
        "https://dndicas.com.br:8443/",
        "https://dndicas.com.br.exemplo.com/",
        "https://www.dndicas.com.br/",
        "https://dndicas.com.br@exemplo.com/",
        "https://ana@dndicas.com.br/",
        "https://accounts.google.com/o/oauth2",
        "http://localhost:3000/",
        "file:///C:/Windows/win.ini",
        "javascript:alert(1)",
        "data:text/html,oi",
        "about:blank",
        "ms-settings:privacy",
    ] {
        assert_eq!(classify(&scope, &url(raw)), Destination::Blocked, "{raw}");
    }
}

#[test]
fn o_prefixo_de_publicacao_faz_parte_da_origem() {
    let scope = AppScope::parse("https://exemplo.com:8443/dev/mesa/").unwrap();
    for raw in ["https://exemplo.com:8443/dev/mesa", "https://exemplo.com:8443/dev/mesa/campanhas"] {
        assert_eq!(classify(&scope, &url(raw)), Destination::Site, "{raw}");
    }
    for raw in [
        "https://exemplo.com:8443/dev/mesa-falsa",
        "https://exemplo.com:8443/dev/mesa/../outro",
        "https://exemplo.com:8443/",
        "https://exemplo.com/dev/mesa",
    ] {
        assert_eq!(classify(&scope, &url(raw)), Destination::Blocked, "{raw}");
    }
    assert_eq!(scope.home().as_str(), "https://exemplo.com:8443/dev/mesa/");
    assert_eq!(scope.external_auth("abc").as_str(), "https://exemplo.com:8443/dev/mesa/desktop/auth?pedido=abc");
    assert_eq!(scope.remote_patterns(), ["https://exemplo.com:8443/dev/mesa", "https://exemplo.com:8443/dev/mesa/*"]);
}

#[test]
fn reconhece_a_tela_local() {
    let scope = scope();
    assert_eq!(classify(&scope, &url("http://tauri.localhost/index.html?falha=rede")), Destination::Bootstrap);
    for raw in ["http://tauri.localhost:3000/", "https://tauri.localhost/", "http://tauri.localhost.exemplo.com/"] {
        assert_eq!(classify(&scope, &url(raw)), Destination::Blocked, "{raw}");
    }
}

#[test]
fn links_externos_saem_so_por_https_publico() {
    let scope = scope();
    for raw in ["https://www.dndbeyond.com/spells?a=1", "https://dndicas.com.br/termos", "https://ajuda.dndicas.com.br/"] {
        assert!(external_link(&scope, raw).is_ok(), "{raw}");
    }
    for (raw, reason) in [
        ("http://exemplo.com", LinkRefusal::Scheme),
        ("file:///C:/Windows/System32/calc.exe", LinkRefusal::Scheme),
        ("javascript:alert(1)", LinkRefusal::Scheme),
        ("ms-msdt:/id", LinkRefusal::Scheme),
        ("\\\\servidor\\pasta", LinkRefusal::Invalid),
        ("https://exemplo.com/\r\n", LinkRefusal::Invalid),
        ("https://dndicas.com.br@exemplo.com/", LinkRefusal::Credentials),
        ("https://localhost/", LinkRefusal::Host),
        ("https://127.0.0.1/", LinkRefusal::Host),
        ("https://2130706433/", LinkRefusal::Host),
        ("https://[::1]/", LinkRefusal::Host),
        ("https://roteador/", LinkRefusal::Host),
        ("https://servidor.local/", LinkRefusal::Host),
        ("https://exemplo.com:8443/", LinkRefusal::Host),
        ("https://dndicas.com.br.exemplo.com/", LinkRefusal::Lookalike),
        ("https://falso-dndicas.com.br/", LinkRefusal::Lookalike),
    ] {
        assert_eq!(external_link(&scope, raw), Err(reason), "{raw}");
    }
    assert_eq!(external_link(&scope, &format!("https://exemplo.com/{}", "a".repeat(5000))), Err(LinkRefusal::Invalid));
}

#[test]
fn abertura_em_serie_e_contida() {
    let mut gate = LinkGate::default();
    assert!((0..LinkGate::LIMIT).all(|_| gate.allow(1_000)));
    assert!(!gate.allow(1_000 + LinkGate::WINDOW_MS - 1));
    assert!(gate.allow(1_000 + LinkGate::WINDOW_MS));
}

#[test]
fn so_o_site_pede_camera_e_microfone() {
    let scope = scope();
    assert!(may_ask(&scope, "https://dndicas.com.br/", Permission::Media));
    assert!(may_ask(&scope, "https://dndicas.com.br", Permission::Clipboard));
    assert!(!may_ask(&scope, "https://dndicas.com.br/", Permission::Other));
    for origin in ["https://exemplo.com/", "http://dndicas.com.br/", "https://dndicas.com.br:8443/", "lixo"] {
        assert!(!may_ask(&scope, origin, Permission::Media), "{origin}");
    }
}
