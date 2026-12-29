mod support;

use dndicas_desktop::update::{
    channel::{Channel, Distribution},
    diagnostics::Failure,
    manifest::{read, Release, Verdict, MAX_MANIFEST, PLATFORM},
};
use serde_json::{json, Value};
use support::{version, Signer, PACKAGE, TEST_MANIFEST};
use url::Url;

fn check(manifest: &Value, distribution: &Distribution, installed: &str) -> Result<Verdict, Failure> {
    read(manifest.to_string().as_bytes(), distribution, &version(installed))
}
fn newer(verdict: Result<Verdict, Failure>) -> Release {
    match verdict {
        Ok(Verdict::Newer(release)) => *release,
        other => panic!("esperava uma versão nova: {other:?}"),
    }
}

#[test]
fn cada_canal_aceita_so_as_proprias_versoes_superiores() {
    let signer = Signer::new();
    for (channel, installed, good, bad) in
        [("estavel", "0.2.0", "0.2.1", "0.3.0-beta.1"), ("beta", "0.3.0-beta.1", "0.3.0-beta.2", "0.3.0")]
    {
        let distribution = signer.distribution(channel);
        assert_eq!(newer(check(&signer.manifest(&distribution, good), &distribution, installed)).version, version(good));
        assert_eq!(check(&signer.manifest(&distribution, bad), &distribution, installed), Err(Failure::Incompatible), "{channel}");
        assert_eq!(check(&signer.manifest(&distribution, installed), &distribution, installed), Ok(Verdict::Same));
    }
    assert!(!Channel::Stable.accepts(&version("0.2.0+9")) && !Channel::Beta.accepts(&version("0.3.0-beta")));
}

#[test]
fn versao_anterior_legitima_nunca_e_oferecida() {
    let signer = Signer::new();
    let distribution = signer.distribution("estavel");
    assert_eq!(check(&signer.manifest(&distribution, "0.1.9"), &distribution, "0.2.0"), Ok(Verdict::Older));
    assert_eq!(check(&signer.manifest(&distribution, "0.9.0"), &distribution, "0.10.0"), Ok(Verdict::Older));
}

#[test]
fn chaves_e_canais_nao_se_misturam() {
    let (real, test) = (Signer::new(), Signer::new());
    let (stable, testing) = (real.distribution("estavel"), test.distribution("teste"));
    assert_eq!(check(&real.manifest(&stable, "0.3.0"), &testing, "0.2.0"), Err(Failure::Signature));
    assert_eq!(check(&test.manifest(&stable, "0.3.0"), &stable, "0.2.0"), Err(Failure::Signature));
    // Nem com a mesma chave um canal aceita o manifesto do outro.
    let beta = real.distribution("beta");
    assert_eq!(check(&real.manifest(&beta, "0.3.0-beta.1"), &stable, "0.2.0"), Err(Failure::Incompatible));
}

#[test]
fn manifesto_truncado_sem_prova_ou_grande_demais_e_recusado() {
    let signer = Signer::new();
    let distribution = signer.distribution("estavel");
    let mut manifest = signer.manifest(&distribution, "0.3.0");
    let text = manifest.to_string();
    assert_eq!(read(&text.as_bytes()[..text.len() / 2], &distribution, &version("0.2.0")), Err(Failure::Manifest));
    assert_eq!(read(&vec![b' '; MAX_MANIFEST + 1], &distribution, &version("0.2.0")), Err(Failure::Manifest));
    manifest["dndicas"]["proof"] = json!("");
    assert_eq!(check(&manifest, &distribution, "0.2.0"), Err(Failure::Signature));
    manifest.as_object_mut().unwrap().remove("dndicas");
    assert_eq!(check(&manifest, &distribution, "0.2.0"), Err(Failure::Manifest));
}

#[test]
fn pacote_antigo_nao_se_passa_por_versao_nova() {
    let signer = Signer::new();
    let distribution = signer.distribution("estavel");
    let original = signer.manifest(&distribution, "0.1.0");
    // Só a parte externa mudou: a assinatura do pacote antigo continua legítima.
    let mut outside = original.clone();
    outside["version"] = json!("9.0.0");
    assert_eq!(check(&outside, &distribution, "0.2.0"), Err(Failure::Manifest));
    // Mexer no texto assinado invalida a prova.
    let mut inside = outside.clone();
    inside["dndicas"]["signed"] = json!(original["dndicas"]["signed"].as_str().unwrap().replace("0.1.0", "9.0.0"));
    assert_eq!(check(&inside, &distribution, "0.2.0"), Err(Failure::Signature));
}

#[test]
fn cada_divergencia_da_parte_externa_e_recusada() {
    let signer = Signer::new();
    let distribution = signer.distribution("estavel");
    let good = signer.manifest(&distribution, "0.3.0");
    for (pointer, value) in [
        ("/notes", json!("outras")),
        ("/pub_date", json!("2020-01-01T00:00:00Z")),
        ("/platforms/windows-x86_64/url", json!("https://exemplo.com/a.exe")),
        ("/platforms/windows-x86_64/signature", json!("outra")),
    ] {
        let mut manifest = good.clone();
        *manifest.pointer_mut(pointer).unwrap() = value;
        assert_eq!(check(&manifest, &distribution, "0.2.0"), Err(Failure::Manifest), "{pointer}");
    }
    let mut extra = good.clone();
    extra["platforms"]["windows-x86_64-nsis"] = good["platforms"][PLATFORM].clone();
    assert_eq!(check(&extra, &distribution, "0.2.0"), Err(Failure::Incompatible));
}

#[test]
fn identidade_plataforma_e_endereco_assinados_tambem_sao_conferidos() {
    let signer = Signer::new();
    let distribution = signer.distribution("estavel");
    for (field, value, failure) in [
        ("identifier", json!("br.com.dndicas.desktop.teste"), Failure::Incompatible),
        ("platform", json!("windows-aarch64"), Failure::Incompatible),
        ("schema", json!(2), Failure::Incompatible),
        ("url", json!("https://github.com/outro/dndicas/releases/download/x/a.exe"), Failure::Manifest),
        ("url", json!("http://github.com/nandobfer/dndicas/releases/download/x/a.exe"), Failure::Manifest),
        ("size", json!(0), Failure::Manifest),
        ("size", json!(u64::MAX), Failure::Manifest),
        ("sha256", json!("abc"), Failure::Manifest),
        ("version", json!("nova"), Failure::Manifest),
    ] {
        let mut signed = signer.signed(&distribution, "0.3.0");
        signed[field] = value;
        assert_eq!(check(&signer.seal(&signed), &distribution, "0.2.0"), Err(failure), "{field}");
    }
}

#[test]
fn pacote_adulterado_ou_de_outra_chave_e_recusado() {
    let (signer, other) = (Signer::new(), Signer::new());
    let distribution = signer.distribution("estavel");
    let mut release = newer(check(&signer.manifest(&distribution, "0.3.0"), &distribution, "0.2.0"));
    assert_eq!(release.check_package(PACKAGE, &distribution.key), Ok(()));
    assert_eq!(release.check_package(b"instalador de mentirA", &distribution.key), Err(Failure::Signature));
    assert_eq!(release.check_package(&PACKAGE[1..], &distribution.key), Err(Failure::Signature));
    release.signature = other.sign(PACKAGE, "0.3.0");
    assert_eq!(release.check_package(PACKAGE, &distribution.key), Err(Failure::Signature));
    release.signature.clear();
    assert_eq!(release.check_package(PACKAGE, &distribution.key), Err(Failure::Signature));
}

#[test]
fn a_compilacao_so_aceita_distribuicoes_completas() {
    let key = Signer::new().key();
    assert!(Distribution::parse("teste", "", "").unwrap().is_none());
    assert!(Distribution::parse("teste", &key, TEST_MANIFEST).unwrap().is_some());
    for (channel, key, address) in [
        ("latest", key.as_str(), ""),
        ("estavel", "", ""),
        ("beta", "", ""),
        ("estavel", &key, TEST_MANIFEST),
        ("teste", &key, ""),
        ("teste", "", TEST_MANIFEST),
        ("teste", &key, "http://teste.dndicas.com.br/atualizacao.json"),
        ("teste", &key, "https://eu:senha@teste.dndicas.com.br/atualizacao.json"),
        ("teste", &key, "https://teste.dndicas.com.br/latest.json"),
    ] {
        assert!(Distribution::parse(channel, key, address).is_err(), "{channel} {address}");
    }
}

#[test]
fn redirecionamento_so_para_a_entrega_do_github() {
    let signer = Signer::new();
    let (stable, test) = (signer.distribution("estavel"), signer.distribution("teste"));
    let url = |text: &str| Url::parse(text).unwrap();
    for good in ["https://github.com/a", "https://release-assets.githubusercontent.com/a?b=c", "https://objects.githubusercontent.com/a"] {
        assert!(stable.may_redirect(&url(good)), "{good}");
        assert!(!test.may_redirect(&url(good)), "{good}");
    }
    for bad in [
        "http://github.com/a",
        "https://github.com.exemplo.com/a",
        "https://eu@github.com/a",
        "https://github.com:8443/a",
        "https://raw.githubusercontent.com/a",
        "https://127.0.0.1/a",
    ] {
        assert!(!stable.may_redirect(&url(bad)), "{bad}");
    }
    assert!(test.may_redirect(&url("https://teste.dndicas.com.br/outro")));
}
