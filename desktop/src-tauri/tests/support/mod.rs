//! Chaves descartáveis e manifestos assinados para os testes das atualizações.
#![allow(dead_code)]

use base64::{engine::general_purpose::STANDARD, Engine};
use dndicas_desktop::update::{channel::Distribution, manifest::PLATFORM};
use minisign::KeyPair;
use semver::Version;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

pub const PACKAGE: &[u8] = b"instalador de mentira";
pub const TEST_MANIFEST: &str = "https://teste.dndicas.com.br/desktop/atualizacao.json";

pub struct Signer {
    pair: KeyPair,
}

impl Signer {
    pub fn new() -> Self {
        Self { pair: KeyPair::generate_unencrypted_keypair(minisign::KeyAlgorithm::Ed25519).unwrap() }
    }

    pub fn key(&self) -> String {
        STANDARD.encode(self.pair.pk.to_box().unwrap().to_string())
    }

    pub fn sign(&self, bytes: &[u8], version: &str) -> String {
        let comment = format!("timestamp:1\tfile:pacote.exe\tversion:{version}");
        STANDARD.encode(minisign::sign(None, &self.pair.sk, bytes, Some(&comment), Some("teste")).unwrap().to_string())
    }

    pub fn distribution(&self, channel: &str) -> Distribution {
        let address = if channel == "teste" { TEST_MANIFEST } else { "" };
        Distribution::parse(channel, &self.key(), address).unwrap().unwrap()
    }

    pub fn signed(&self, distribution: &Distribution, version: &str) -> Value {
        json!({
            "schema": 1,
            "channel": distribution.channel.code(),
            "identifier": distribution.channel.identifier(),
            "platform": PLATFORM,
            "version": version,
            "notes": "Novidades",
            "published": "2026-12-29T12:00:00Z",
            "url": distribution.package(&Version::parse(version).unwrap()).unwrap().as_str(),
            "signature": self.sign(PACKAGE, version),
            "size": PACKAGE.len(),
            "sha256": Sha256::digest(PACKAGE).iter().map(|byte| format!("{byte:02x}")).collect::<String>(),
        })
    }

    /// Manifesto com a parte externa igual à assinada.
    pub fn seal(&self, signed: &Value) -> Value {
        let text = signed.to_string();
        json!({
            "version": signed["version"], "notes": signed["notes"], "pub_date": signed["published"],
            "platforms": { PLATFORM: { "url": signed["url"], "signature": signed["signature"] } },
            "dndicas": { "proof": self.sign(text.as_bytes(), "manifesto"), "signed": text },
        })
    }

    pub fn manifest(&self, distribution: &Distribution, version: &str) -> Value {
        self.seal(&self.signed(distribution, version))
    }
}

pub fn version(text: &str) -> Version {
    Version::parse(text).unwrap()
}
