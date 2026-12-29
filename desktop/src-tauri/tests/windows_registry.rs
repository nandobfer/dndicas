use dndicas_desktop::contracts::Refusal;
use dndicas_desktop::scope::AppScope;
use dndicas_desktop::windows::{Kind, Registry, MAX_OPEN, TICKET_MS};
use url::Url;

fn scope() -> AppScope {
    AppScope::parse("https://exemplo.com.br/dndicas").unwrap()
}

fn surface(ticket: &str) -> Url {
    Url::parse(&format!("https://exemplo.com.br/dndicas/desktop/janela?pedido={ticket}")).unwrap()
}

#[test]
fn a_autorizacao_vale_uma_vez() {
    let mut registry = Registry::default();
    let ticket = registry.prepare(Kind::Sheet, "conta:campanha", "ficha:1", 0).unwrap();
    let entry = registry.claim(&scope(), &surface(&ticket.ticket), 1).unwrap();
    assert_eq!((entry.id, entry.label()), (ticket.id, format!("auxiliar-{}", ticket.id)));
    assert_eq!(registry.claim(&scope(), &surface(&ticket.ticket), 2), None);
    assert_eq!(registry.open().len(), 1);
}

#[test]
fn a_autorizacao_vence() {
    let mut registry = Registry::default();
    let ticket = registry.prepare(Kind::Journal, "c", "diario", 0).unwrap();
    assert_eq!(registry.claim(&scope(), &surface(&ticket.ticket), TICKET_MS), None);
    assert!(registry.prepare(Kind::Journal, "c", "diario", TICKET_MS).is_ok());
}

#[test]
fn so_o_endereco_exato_da_superficie_abre_janela() {
    let mut registry = Registry::default();
    let ticket = registry.prepare(Kind::Shield, "c", "escudo", 0).unwrap().ticket;
    for address in [
        format!("https://exemplo.com.br/desktop/janela?pedido={ticket}"),
        format!("https://exemplo.com.br/dndicas/desktop/janela/x?pedido={ticket}"),
        format!("https://exemplo.com.br.outro.com/dndicas/desktop/janela?pedido={ticket}"),
        format!("http://exemplo.com.br/dndicas/desktop/janela?pedido={ticket}"),
        format!("https://a@exemplo.com.br/dndicas/desktop/janela?pedido={ticket}"),
        format!("https://exemplo.com.br/dndicas/desktop/janela?pedido={ticket}&url=https://outro.com"),
        "https://exemplo.com.br/dndicas/desktop/janela".into(),
        "https://exemplo.com.br/dndicas/desktop/janela?pedido=".into(),
        "about:blank".into(),
    ] {
        assert_eq!(registry.claim(&scope(), &Url::parse(&address).unwrap(), 1), None, "{address}");
    }
    assert!(registry.claim(&scope(), &surface(&ticket), 1).is_some(), "as recusas não gastam a autorização");
}

#[test]
fn uma_janela_por_conteudo_e_limite_de_abertas() {
    let mut registry = Registry::default();
    let ticket = registry.prepare(Kind::Sheet, "c", "ficha:0", 0).unwrap();
    assert_eq!(registry.prepare(Kind::Sheet, "c", "ficha:0", 1), Err(Refusal::Stale));
    let entry = registry.claim(&scope(), &surface(&ticket.ticket), 1).unwrap();
    assert_eq!(registry.prepare(Kind::Sheet, "c", "ficha:0", 2), Err(Refusal::Stale));
    for index in 1..MAX_OPEN {
        registry.prepare(Kind::Sheet, "c", &format!("ficha:{index}"), 2).unwrap();
    }
    assert_eq!(registry.prepare(Kind::Sheet, "c", "mais-uma", 2), Err(Refusal::TooMany));
    assert_eq!(registry.closed(entry.id), Some(entry.clone()));
    assert_eq!(registry.closed(entry.id), None);
    assert!(registry.prepare(Kind::Sheet, "c", "ficha:0", 3).is_ok());
}

#[test]
fn identificador_fora_do_formato_e_recusado() {
    let mut registry = Registry::default();
    for key in ["", "../x", "a b", "ç", &"a".repeat(161)] {
        assert_eq!(registry.prepare(Kind::Sheet, "c", key, 0), Err(Refusal::Invalid));
        assert_eq!(registry.prepare(Kind::Sheet, key, "ficha", 0), Err(Refusal::Invalid));
    }
}

#[test]
fn sem_a_pagina_principal_nada_fica_aberto_nem_autorizado() {
    let mut registry = Registry::default();
    let first = registry.prepare(Kind::Sheet, "c", "a", 0).unwrap();
    let second = registry.prepare(Kind::Sheet, "c", "b", 0).unwrap();
    registry.claim(&scope(), &surface(&first.ticket), 0).unwrap();
    assert_eq!(registry.orphan().len(), 1);
    assert!(registry.open().is_empty());
    assert_eq!(registry.claim(&scope(), &surface(&second.ticket), 0), None);
}
