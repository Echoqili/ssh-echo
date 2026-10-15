//! Validated ProxyJump routing. Jump specifications use SSH-agent authentication;
//! target credentials are never reused implicitly on an intermediary host.
use crate::{Error, Result};
use super::{HostConfig, client::SshClient};

pub async fn connect_through_jumps(target: &HostConfig, jumps: &[HostConfig]) -> Result<SshClient> {
    let mut target_client = SshClient::new(target.clone());
    target_client.connect_with_jumps(jumps).await?;
    Ok(target_client)
}

pub fn has_jump(config: &HostConfig) -> bool {
    config.proxy_jump.as_deref().is_some_and(|value| !value.trim().eq_ignore_ascii_case("none"))
}

/// Invalid or empty specifications must never silently become a direct route.
pub fn parse_proxy_jump(value: &str) -> Result<Vec<JumpSpec>> {
    if value.trim().eq_ignore_ascii_case("none") { return Ok(Vec::new()); }
    value.split(',').map(|part| JumpSpec::parse(part.trim())
        .ok_or_else(|| Error::Ssh("ProxyJump: invalid hop specification; expected [user@]host[:port] or [user@][IPv6]:port".into())))
        .collect()
}

#[derive(Debug, Clone)]
pub struct JumpSpec { pub user: String, pub host: String, pub port: u16 }
impl JumpSpec {
    pub fn parse(value: &str) -> Option<Self> {
        if value.is_empty() || value.eq_ignore_ascii_case("none") || value.chars().any(char::is_whitespace) || value.contains(',') { return None; }
        let (user, rest) = match value.split_once('@') {
            Some((user, rest)) if !user.is_empty() && !rest.contains('@') => (user.to_string(), rest),
            Some(_) => return None,
            None => (whoami::username(), value),
        };
        let (host, port) = if let Some(bracketed) = rest.strip_prefix('[') {
            let (host, suffix) = bracketed.split_once(']')?;
            host.parse::<std::net::Ipv6Addr>().ok()?;
            let port = if suffix.is_empty() { 22 } else { suffix.strip_prefix(':')?.parse::<u16>().ok()? };
            (host.to_string(), port)
        } else {
            if rest.contains(['[', ']']) { return None; }
            match rest.split_once(':') {
                Some((host, port)) => (host.to_string(), port.parse::<u16>().ok()?),
                None => (rest.to_string(), 22),
            }
        };
        if host.is_empty() || port == 0 { return None; }
        Some(Self { user, host, port })
    }
    pub fn to_host_config(&self) -> HostConfig {
        HostConfig {
            name: format!("{}@{}", self.user, self.host), host:self.host.clone(), port:self.port, user:self.user.clone(),
            auth_method:"agent".into(), password:None, identity_file:None, identity_passphrase:None,
            timeout:30, proxy_jump:None, group:Some("jump".into()), tags:vec!["jump".into()],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bracketed_ipv6_and_none_are_explicit() {
        let hops = parse_proxy_jump("alice@[::1]:2222,bob@host").unwrap();
        assert_eq!(hops[0].host, "::1");
        assert_eq!(hops[0].port, 2222);
        assert_eq!(hops[1].port, 22);
        for value in ["", " ", "host,,other", "host,none", "host:bad", "[::1", "[not-ipv6]:22"] {
            assert!(parse_proxy_jump(value).is_err(), "invalid chain accepted: {value}");
        }
        assert!(parse_proxy_jump(" NONE ").unwrap().is_empty());
    }

    #[test]
    fn test_parse_single() {
        let jumps = parse_proxy_jump("user@jump.example.com:2222").unwrap();
        assert_eq!(jumps.len(), 1);
        assert_eq!(jumps[0].user, "user");
        assert_eq!(jumps[0].host, "jump.example.com");
        assert_eq!(jumps[0].port, 2222);
    }

    #[test]
    fn test_parse_multi() {
        let jumps = parse_proxy_jump("a@b:22,c@d:2222").unwrap();
        assert_eq!(jumps.len(), 2);
        assert_eq!(jumps[1].user, "c");
        assert_eq!(jumps[1].port, 2222);
    }

    #[test]
    fn test_parse_none() {
        let jumps = parse_proxy_jump("none").unwrap();
        assert!(jumps.is_empty());
    }

    #[test]
    fn test_jump_spec_defaults_to_agent_auth() {
        let jump = JumpSpec::parse("user@jump.example.com:2222").unwrap();
        let config = jump.to_host_config();

        assert_eq!(config.auth_method, "agent");
        assert_eq!(config.identity_file, None);
    }
}

#[cfg(test)]
mod validation_regressions {
    use super::*;
    #[test]
    fn invalid_jump_is_never_normalized_to_a_different_destination() {
        for value in ["@host", "user@", "host:bad", "host:0", "host:65536", "host,,other", "host,none", "a@b@c", "::1"] {
            assert!(JumpSpec::parse(value).is_none(), "invalid jump accepted: {value}");
        }
    }
}
