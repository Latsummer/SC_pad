use std::{env, fs, path::PathBuf};

fn main() {
    embed_ship_assets();
    println!("cargo:rerun-if-changed=icons/sc-hub.ico");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        winresource::WindowsResource::new()
            .set_icon("icons/sc-hub.ico")
            .set("ProductName", "SC Hub")
            .set("FileDescription", "SC Hub")
            .compile()
            .expect("failed to embed the SC Hub Windows icon");
    }
}

// Compile an exact allowlist, without reading the user's filesystem at runtime.
fn embed_ship_assets() {
    let dir = "web/assets/ships";
    println!("cargo:rerun-if-changed={dir}");
    let mut routes = Vec::new();
    for entry in fs::read_dir(dir).expect("read ship assets") {
        let name = entry.unwrap().file_name().into_string().unwrap();
        let Some(id) = name.strip_suffix(".webp") else {
            continue;
        };
        assert!(id.parse::<u32>().is_ok(), "invalid ship asset {name}");
        routes.push(format!(
            r#""/assets/ships/{name}" => Some(include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/{dir}/{name}"))),"#
        ));
    }
    routes.sort();
    let source = format!(
        "fn ship_asset(path: &str) -> Option<&'static [u8]> {{ match path {{ {} _ => None }} }}",
        routes.join("\n")
    );
    let output = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    fs::write(output.join("ship_assets.rs"), source).expect("write ship asset routes");
}
