fn main() {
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
