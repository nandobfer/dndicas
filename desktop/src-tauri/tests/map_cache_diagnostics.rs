//! Contagem local: quantidades, sem dizer de quem.

mod cache_support;

use cache_support::*;

#[test]
fn informa_ocupacao_e_motivos_uma_vez_cada() {
    let lab = Lab::new();
    let cache = lab.open();
    let empty = cache.status();
    assert!(empty.available && empty.limit.is_some());
    assert_eq!((empty.files, empty.bytes), (0, 0));

    save(&cache, "a:image", "\"1\"", MAP).unwrap();
    save(&cache, "a:image", "\"2\"", MAP).unwrap();
    assert_eq!(cache.status().bytes, std::fs::metadata(lab.files().remove(0)).unwrap().len());
    cache.clear();
    cache.clear();
    let status = cache.status();
    assert_eq!((status.discards.replaced, status.discards.cleared, status.discards.revoked), (1, 1, 0));
    assert_eq!(status.faults, Default::default());
}

#[test]
fn a_resposta_so_tem_numeros_e_a_disponibilidade() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "cena:image", "\"1\"", MAP).unwrap();
    let value = serde_json::to_value(cache.status()).unwrap();
    let mut keys: Vec<_> = value.as_object().unwrap().keys().cloned().collect();
    keys.sort();
    assert_eq!(keys, ["available", "bytes", "discards", "faults", "files", "late", "limit", "pending"]);
    let text = value.to_string();
    assert!(!text.contains("cena") && !text.contains("ana") && !text.contains("mesa"));
}

#[test]
fn sem_o_espaco_livre_o_limite_fica_indisponivel_e_o_resto_continua() {
    let lab = Lab::new();
    let cache = lab.open();
    save(&cache, "a:image", "\"1\"", MAP).unwrap();
    lab.free.store(UNKNOWN, std::sync::atomic::Ordering::SeqCst);
    cache.maintain();
    assert_eq!((cache.status().limit, cache.status().files), (None, 1));
}
