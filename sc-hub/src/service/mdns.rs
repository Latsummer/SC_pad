//! Only the LAN display is advertised. The control listener stays on loopback.
use mdns_sd::{DaemonEvent, IfKind, Receiver, ServiceDaemon, ServiceInfo};
use std::net::{IpAddr, Ipv4Addr};
use std::time::{Duration, Instant};

const HOST: &str = "sc-hub.local.";

#[derive(Default)]
pub(super) struct Discovery {
    endpoint: Option<(Ipv4Addr, u16)>,
    registration: Option<Registration>,
    retry_at: Option<Instant>,
    hostname: Option<String>,
}

struct Registration {
    daemon: ServiceDaemon,
    events: Receiver<DaemonEvent>,
    fullname: String,
    name: String,
    started: Instant,
}

fn display_service(ip: Ipv4Addr, port: u16) -> mdns_sd::Result<ServiceInfo> {
    let mut info = ServiceInfo::new(
        "_http._tcp.local.",
        "SC Hub",
        HOST,
        IpAddr::V4(ip),
        port,
        None,
    )?;
    info.set_interfaces(vec![IfKind::Addr(IpAddr::V4(ip))]);
    Ok(info)
}

impl Registration {
    fn start(ip: Ipv4Addr, port: u16) -> mdns_sd::Result<Self> {
        let info = display_service(ip, port)?;
        let daemon = ServiceDaemon::new()?;
        let registration = Self {
            events: daemon.monitor()?,
            daemon,
            name: HOST.to_owned(),
            started: Instant::now(),
            fullname: info.get_fullname().to_owned(),
        };
        registration.daemon.register(info)?;
        Ok(registration)
    }
}

impl Drop for Registration {
    fn drop(&mut self) {
        let _ = self.daemon.unregister(&self.fullname);
        let _ = self.daemon.shutdown();
    }
}

impl Discovery {
    pub(super) async fn refresh(&mut self, host: Option<&str>, port: u16) -> Option<&str> {
        let endpoint = host
            .and_then(|s| s.parse::<Ipv4Addr>().ok())
            .map(|ip| (ip, port));
        if self.endpoint != endpoint {
            *self = Self {
                endpoint,
                ..Self::default()
            };
        }
        let (ip, port) = endpoint?;
        if self.registration.is_none() && self.retry_at.is_none_or(|t| Instant::now() >= t) {
            match tokio::task::spawn_blocking(move || Registration::start(ip, port)).await {
                Ok(Ok(registration)) => {
                    self.registration = Some(registration);
                    self.retry_at = None;
                }
                Ok(Err(err)) => self.failed(err),
                Err(err) => self.failed(err),
            }
        }
        self.hostname.as_deref()
    }

    fn failed(&mut self, err: impl std::fmt::Display) {
        eprintln!("展示页 mDNS 发布失败，仍可用 IP 访问：{err}");
        self.registration = None;
        self.hostname = None;
        self.retry_at = Some(Instant::now() + Duration::from_secs(30));
    }

    pub(super) fn poll(&mut self) -> bool {
        let Some(reg) = &mut self.registration else {
            return self.retry_at.is_some_and(|t| Instant::now() >= t);
        };
        let previous = self.hostname.clone();
        while let Ok(event) = reg.events.try_recv() {
            if let Err(err) = update_name(&mut reg.name, &mut self.hostname, event) {
                self.failed(err);
                return true;
            }
        }
        if reg.events.is_disconnected()
            || (self.hostname.is_none() && reg.started.elapsed() > Duration::from_secs(10))
        {
            self.failed("未收到地址发布确认");
            return true;
        }
        previous != self.hostname
    }
}

// A DNS-SD instance name can also change. Only the A record host belongs in the URL.
fn update_name(
    pending: &mut String,
    published: &mut Option<String>,
    event: DaemonEvent,
) -> mdns_sd::Result<()> {
    match event {
        DaemonEvent::NameChange(change) if change.original == HOST => {
            *pending = change.new_name;
            *published = None;
        }
        DaemonEvent::Announce(..) => *published = Some(pending.trim_end_matches('.').to_owned()),
        DaemonEvent::Error(err) => return Err(err),
        _ => {}
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn service_only_advertises_the_selected_display_endpoint() {
        let ip = Ipv4Addr::new(192, 168, 1, 9);
        let info = display_service(ip, 28892).unwrap();
        assert_eq!(info.get_hostname(), HOST);
        assert_eq!(info.get_port(), 28892);
        assert_eq!(info.get_addresses().len(), 1);
        assert!(info.get_addresses().contains(&IpAddr::V4(ip)));
    }

    #[test]
    fn conflict_waits_for_announcement_of_the_new_hostname() {
        let mut pending = HOST.to_owned();
        let mut published = None;
        let rename = DaemonEvent::NameChange(mdns_sd::DnsNameChange {
            original: HOST.to_owned(),
            new_name: "sc-hub-2.local.".to_owned(),
            rr_type: mdns_sd::RRType::A,
            intf_name: "en0".to_owned(),
        });
        update_name(&mut pending, &mut published, rename).unwrap();
        assert!(published.is_none());
        update_name(
            &mut pending,
            &mut published,
            DaemonEvent::Announce(String::new(), String::new()),
        )
        .unwrap();
        assert_eq!(published.as_deref(), Some("sc-hub-2.local"));
    }

    #[tokio::test]
    async fn unbound_display_withdraws_a_renamed_host() {
        let mut discovery = Discovery {
            endpoint: Some((Ipv4Addr::LOCALHOST, 28892)),
            hostname: Some("sc-hub-2.local".into()),
            ..Discovery::default()
        };
        assert!(discovery.refresh(None, 28892).await.is_none());
        assert!(discovery.endpoint.is_none());
    }
}
