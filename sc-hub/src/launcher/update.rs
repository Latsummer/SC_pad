use semver::Version;
use serde_json::Value;
use std::{sync::mpsc, time::Duration};

const PREFIX: &str = "sc-hub-v";
const GITHUB_API: &str = "https://api.github.com/repos/Latsummer/SC_pad/releases?per_page=20";

pub(super) fn current() -> Option<Version> {
    Version::parse(option_env!("RELEASE_TAG")?.strip_prefix(PREFIX)?).ok()
}

pub(super) struct Release {
    pub version: Version,
    pub notes: String,
}

impl Release {
    pub fn page(&self, cnb: bool) -> String {
        let repo = if cnb {
            "cnb.cool/latsummer/SC_pad/-"
        } else {
            "github.com/Latsummer/SC_pad"
        };
        format!("https://{repo}/releases/tag/{PREFIX}{}", self.version)
    }
}

fn latest(json: &str) -> Option<Release> {
    let releases: Value = serde_json::from_str(json).ok()?;
    releases
        .as_array()?
        .iter()
        .filter_map(|item| {
            let tag = item["tag_name"].as_str()?;
            let version = Version::parse(tag.strip_prefix(PREFIX)?).ok()?;
            if item["draft"] == true || item["prerelease"] == true || !version.pre.is_empty() {
                return None;
            }
            let filename = format!("{tag}-windows-x64.zip");
            if !item["assets"].as_array()?.iter().any(|asset| {
                [
                    asset.as_str(),
                    asset["name"].as_str(),
                    asset["browser_download_url"].as_str(),
                ]
                .into_iter()
                .flatten()
                .any(|path| {
                    path.split(['?', '#'])
                        .next()
                        .and_then(|p| p.rsplit('/').next())
                        == Some(filename.as_str())
                })
            }) {
                return None;
            }
            let notes = item["body"]
                .as_str()
                .unwrap_or_default()
                .lines()
                .map(|line| line.split_once(" ([`").map_or(line, |(text, _)| text))
                .filter(|line| line.starts_with("- "))
                .map(note)
                .collect::<Vec<_>>()
                .join("\n");
            Some(Release { version, notes })
        })
        .max_by(|a, b| a.version.cmp(&b.version))
}

fn note(line: &str) -> String {
    let text = line.trim().trim_start_matches("- ");
    let text = text
        .split_once("(sc-hub): ")
        .map_or(text, |(_, detail)| detail);
    format!("• {text}")
}

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(5)))
        .max_redirects(0)
        .user_agent("SC-Hub-Update-Check")
        .build()
        .into()
}

fn read(agent: &ureq::Agent, url: &str) -> Option<String> {
    let mut response = agent.get(url).call().ok()?;
    if !response.status().is_success() {
        return None;
    }
    response
        .body_mut()
        .with_config()
        .limit(1024 * 1024)
        .read_to_string()
        .ok()
}

fn fetch(url: &str) -> Option<Release> {
    latest(&read(&agent(), url)?)
}

const GITHUB: &str = "https://github.com/Latsummer/SC_pad/releases";

// Anonymous GitHub API requests can hit a shared IP's rate limit. Confirm both
// the stable tag and ZIP using public HEAD requests without downloading the ZIP.
fn public_release() -> Option<Release> {
    let agent = agent();
    let res = agent.head(format!("{GITHUB}/latest")).call().ok()?;
    let url = res.headers().get("location")?.to_str().ok()?;
    let tag = url.strip_prefix(&format!("{GITHUB}/tag/"))?;
    let version = Version::parse(tag.strip_prefix(PREFIX)?).ok()?;
    if !version.pre.is_empty() {
        return None;
    }
    let res = agent
        .head(format!("{GITHUB}/download/{tag}/{tag}-windows-x64.zip"))
        .call()
        .ok()?;
    if !matches!(res.status().as_u16(), 200 | 302) {
        return None;
    }
    // Notes are optional and only displayed as plain text. Match our release_notes.py list.
    let feed = read(&agent, &format!("{GITHUB}.atom")).unwrap_or_default();
    let notes = feed
        .split("<entry>")
        .find(|entry| entry.contains(&format!("href=\"{url}\"")))
        .unwrap_or_default()
        .lines()
        .filter_map(|line| {
            let item = line.trim().strip_prefix("&lt;li&gt;")?;
            Some(note(item.split_once(" (&lt;a ").map_or(
                item.trim_end_matches("&lt;/li&gt;"),
                |(text, _)| text,
            )))
        })
        .collect::<Vec<_>>()
        .join("\n");
    Some(Release { version, notes })
}
pub(super) struct Check {
    pub release: Release,
    pub cnb: bool,
    pub github: bool,
}

fn manifest(json: &str) -> Option<Check> {
    let data: Value = serde_json::from_str(json).ok()?;
    let version = Version::parse(data["version"].as_str()?).ok()?;
    let github = data["github"].as_bool()?;
    let cnb = data["cnb"].as_bool()?;
    if !version.pre.is_empty() || !version.build.is_empty() || !(github || cnb) {
        return None;
    }
    let notes = data["notes"]
        .as_array()?
        .iter()
        .map(|line| line.as_str().map(note))
        .collect::<Option<Vec<_>>>()?
        .join("\n");
    Some(Check {
        release: Release { version, notes },
        github,
        cnb,
    })
}

fn cnb_mirrored(version: &Version) -> bool {
    let tag = format!("{PREFIX}{version}");
    let url = format!(
        "https://cnb.cool/latsummer/SC_pad/-/releases/download/{tag}/{tag}-windows-x64.zip"
    );
    agent()
        .head(url)
        .call()
        .is_ok_and(|response| matches!(response.status().as_u16(), 200 | 302))
}

fn check() -> Option<Check> {
    let url = "https://scmainer.top/sc-hub/latest.json";
    if let Some(result) = read(&agent(), url).and_then(|body| manifest(&body)) {
        return Some(result);
    }
    let release = fetch(GITHUB_API).or_else(public_release)?;
    let cnb = cnb_mirrored(&release.version);
    Some(Check {
        release,
        github: true,
        cnb,
    })
}

pub(super) fn start(ctx: eframe::egui::Context) -> mpsc::Receiver<Option<Check>> {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(check());
        ctx.request_repaint();
    });
    rx
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_stable_hub_versions_with_a_windows_zip_are_offered() {
        let list = serde_json::json!(["sc-hub-v0.9.1","sc-hub-v0.10.1","sc-hub-v2.0.0-rc.1",
            "sc-hub-v3.0.0","other-v4.0.0","sc-hub-v5.0.0","sc-hub-v6.0.0"].map(|tag|
            serde_json::json!({"tag_name":tag,"draft":tag=="sc-hub-v3.0.0","prerelease":tag=="sc-hub-v5.0.0",
                "assets":[{"name":if tag=="sc-hub-v6.0.0" {String::new()} else {format!("{tag}-windows-x64.zip")}}]})));
        assert_eq!(
            latest(&list.to_string()).unwrap().version,
            Version::new(0, 10, 1)
        );
        assert!(latest("[]").is_none());
        assert!(latest("bad").is_none());
    }

    #[test]
    fn github_asset_urls_only_identify_the_file() {
        let json = r#"[{"tag_name":"sc-hub-v0.4.1","assets":["https://example.org/sc-hub-v0.4.1-windows-x64.zip?download=1"]}]"#;
        assert_eq!(
            latest(json).unwrap().page(false),
            "https://github.com/Latsummer/SC_pad/releases/tag/sc-hub-v0.4.1"
        );
        assert_eq!(
            latest(json).unwrap().page(true),
            "https://cnb.cool/latsummer/SC_pad/-/releases/tag/sc-hub-v0.4.1"
        );
        assert!(latest(&json.replace(".zip", ".zip.exe")).is_none());
    }

    #[test]
    fn site_manifest_requires_a_stable_downloadable_version() {
        let json = r#"{"version":"0.4.1","notes":["feat(sc-hub): 更新"],"github":true,"cnb":true,"gitee":false}"#;
        let result = manifest(json).unwrap();
        assert!(result.github && result.cnb);
        assert_eq!(result.release.notes, "• 更新");
        assert!(manifest(&json.replace("\"github\":true", "\"github\":false")).is_some());
        assert!(manifest(&json.replace("\"cnb\":true", "\"cnb\":false")).is_some());
        assert!(manifest(
            &json
                .replace("\"github\":true", "\"github\":false")
                .replace("\"cnb\":true", "\"cnb\":false")
        )
        .is_none());
        assert!(manifest(&json.replace("0.4.1", "0.4.2-rc.1")).is_none());
        assert!(manifest(&json.replace("\"cnb\":true", "\"cnb\":\"true\"")).is_none());
        assert!(manifest("<html>404</html>").is_none());
    }
}
