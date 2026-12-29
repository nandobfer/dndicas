//! Endereço do site, definido só na compilação (`DNDICAS_DESKTOP_URL`). `build.rs` valida com este mesmo módulo.

use url::Url;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppScope {
    origin: Url,
    /// `""` ou `/segmento[/segmento...]`.
    base: String,
}

impl AppScope {
    pub fn parse(raw: &str) -> Result<Self, String> {
        let url = Url::parse(raw.trim()).map_err(|error| format!("endereço inválido: {error}"))?;
        if url.scheme() != "https" || url.domain().is_none() {
            return Err("use um endereço HTTPS com domínio".into());
        }
        if !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() {
            return Err("o endereço não pode ter credenciais, consulta nem fragmento".into());
        }
        let base = url.path().trim_end_matches('/').to_string();
        // O prefixo também vira padrão de URL do Tauri, em que outros símbolos têm significado próprio.
        if base.contains("//") || !base.chars().all(|c| c.is_ascii_alphanumeric() || "/-_.~".contains(c)) {
            return Err("o prefixo aceita só letras, números, '-', '_', '.' e '~'".into());
        }
        let mut origin = url;
        origin.set_path("/");
        Ok(Self { origin, base })
    }

    pub fn host(&self) -> &str {
        self.origin.host_str().unwrap_or_default()
    }

    /// Mesmo esquema, domínio e porta, sem credenciais e dentro do prefixo de publicação.
    pub fn contains(&self, url: &Url) -> bool {
        url.origin() == self.origin.origin()
            && url.username().is_empty()
            && url.password().is_none()
            && url.path().strip_prefix(self.base.as_str()).is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
    }

    /// `path` começa com `/` e é escrito pelo próprio aplicativo.
    fn at(&self, path: &str) -> Url {
        let mut url = self.origin.clone();
        url.set_path(&format!("{}{path}", self.base));
        url
    }

    pub fn home(&self) -> Url {
        self.at("/")
    }

    /// Página de autorização aberta no navegador padrão.
    pub fn external_auth(&self, reference: &str) -> Url {
        let mut url = self.at("/desktop/auth");
        url.query_pairs_mut().append_pair("pedido", reference);
        url
    }

    /// Superfície das janelas auxiliares, sem a autorização.
    pub fn window_surface(&self) -> Url {
        self.at("/desktop/janela")
    }

    /// Padrões das capacidades remotas do Tauri. Com prefixo, a raiz sem barra final precisa de um padrão próprio.
    pub fn remote_patterns(&self) -> Vec<String> {
        let root = format!("{}{}", self.origin.as_str().trim_end_matches('/'), self.base);
        if self.base.is_empty() {
            vec![format!("{root}/*")]
        } else {
            vec![root.clone(), format!("{root}/*")]
        }
    }
}
