use std::io;

use tokio::net::TcpStream;

use super::{http::write_response, Surface};

const OBSERVER_INDEX_HTML: &str = include_str!("../../observer/index.html");
const OBSERVER_APP_JS: &str = include_str!("../../observer/app.js");
const OBSERVER_STYLES_CSS: &str = include_str!("../../observer/styles.css");
const CONTROL_INDEX_HTML: &str = include_str!("../../control/index.html");
const CONTROL_APP_JS: &str = include_str!("../../control/app.js");
const CONTROL_STYLES_CSS: &str = include_str!("../../control/styles.css");
pub(super) const RSI_INDEX_HTML: &str = include_str!("../../web/index.html");
const RSI_APP_JS: &str = include_str!("../../web/app.js");
const RSI_STYLES_CSS: &str = include_str!("../../web/styles.css");
const RSI_THEME_CSS: &str = include_str!("../../web/themes/rsi.css");
const ORIGIN_CSS: &str = include_str!("../../web/themes/origin.css");
const RSI_MK2_CSS: &str = include_str!("../../web/themes/rsi-mk2.css");
const WALK_HOLO_CSS: &str = include_str!("../../web/themes/walk-holo.css");
const RSI_REVEAL_CSS: &str = include_str!("../../web/rsi-reveal.css");
const SDR_GAMUT_CSS: &str = include_str!("../../web/themes/sdr-wide-gamut.css");
const COMPACT_SHIP_CSS: &str = include_str!("../../web/themes/compact-ship.css");
const SCREEN_WAKE_JS: &str = include_str!("../../web/screen-wake.js");
const SCREEN_WAKE_MP4: &[u8] = include_bytes!("../../web/assets/screen-wake.mp4");
const SCREEN_WAKE_WEBM: &[u8] = include_bytes!("../../web/assets/screen-wake.webm");
const ORIGIN_LOGO_SVG: &str = include_str!("../../web/assets/origin-logo.svg");
const RSI_LOGO_SVG: &str = include_str!("../../web/assets/rsi-logo.svg");
const RSI_THREE_CORE_JS: &str = include_str!("../../web/vendor/three.core.js");
const RSI_THREE_MODULE_JS: &str = include_str!("../../web/vendor/three.module.min.js");

pub(super) async fn try_serve(
    stream: &mut TcpStream,
    path: &str,
    surface: Surface,
) -> io::Result<bool> {
    if matches!(path, "/" | "/index.html") && surface == Surface::Display {
        return Ok(false);
    }

    match path {
        "/" | "/index.html" | "/control/" if surface == Surface::Control => {
            write_response(
                stream,
                "200 OK",
                "text/html; charset=utf-8",
                CONTROL_INDEX_HTML.as_bytes(),
                true,
            )
            .await?;
        }
        "/control.js" if surface == Surface::Control => {
            write_response(
                stream,
                "200 OK",
                "text/javascript; charset=utf-8",
                CONTROL_APP_JS.as_bytes(),
                true,
            )
            .await?;
        }
        "/control.css" if surface == Surface::Control => {
            write_response(
                stream,
                "200 OK",
                "text/css; charset=utf-8",
                CONTROL_STYLES_CSS.as_bytes(),
                true,
            )
            .await?;
        }
        "/assets/argo-carriage.webp"
        | "/assets/crusader-sky.webp"
        | "/assets/argo-wheel.webp"
        | "/assets/argo-rail.webp"
        | "/assets/origin-reveal-logo.webp"
            if surface == Surface::Display =>
        {
            let bytes: &[u8] = match path {
                "/assets/crusader-sky.webp" => include_bytes!("../../web/assets/crusader-sky.webp"),
                "/assets/argo-wheel.webp" => include_bytes!("../../web/assets/argo-wheel.webp"),
                "/assets/argo-rail.webp" => include_bytes!("../../web/assets/argo-rail.webp"),
                "/assets/origin-reveal-logo.webp" => {
                    include_bytes!("../../web/assets/origin-reveal-logo.webp")
                }
                _ => include_bytes!("../../web/assets/argo-carriage.webp"),
            };
            write_response(stream, "200 OK", "image/webp", bytes, true).await?;
        }
        path if surface == Surface::Display
            && path.starts_with("/assets/ships/")
            && path.ends_with(".webp") =>
        {
            let Some(bytes) = ship_asset(path) else {
                return Ok(false);
            };
            write_response(stream, "200 OK", "image/webp", bytes, true).await?;
        }
        "/app.js"
        | "/ship-model.js"
        | "/ship-projection.js"
        | "/assets/ships/catalog.js"
        | "/origin-glass.js"
        | "/theme-init.js"
        | "/ship-presentation.js"
        | "/rsi-reveal.js"
        | "/aegis-field.js"
        | "/aegis-reveal.js"
        | "/gatac-engrave.js"
        | "/gatac-reveal.js"
        | "/argo-rail.js"
        | "/misc-emblem.js"
        | "/kruger-reveal.js"
        | "/anvil-reveal.js"
        | "/crusader-reveal.js"
        | "/mirai-reveal.js"
        | "/misc-reveal.js"
        | "/argo-reveal.js"
        | "/drake-reveal.js"
        | "/origin-reveal.js"
        | "/quantum-flight.js"
        | "/screen-wake.js"
            if surface == Surface::Display =>
        {
            write_response(
                stream,
                "200 OK",
                "text/javascript; charset=utf-8",
                match path {
                    "/ship-model.js" => include_bytes!("../../web/ship-model.js"),
                    "/ship-projection.js" => include_bytes!("../../web/ship-projection.js"),
                    "/assets/ships/catalog.js" => {
                        include_bytes!("../../web/assets/ships/catalog.js")
                    }
                    "/theme-init.js" => include_bytes!("../../web/theme-init.js"),
                    "/ship-presentation.js" => include_bytes!("../../web/ship-presentation.js"),
                    "/quantum-flight.js" => include_bytes!("../../web/quantum-flight.js"),
                    "/rsi-reveal.js" => include_bytes!("../../web/rsi-reveal.js"),
                    "/aegis-field.js" => include_bytes!("../../web/aegis-field.js"),
                    "/aegis-reveal.js" => include_bytes!("../../web/aegis-reveal.js"),
                    "/gatac-engrave.js" => include_bytes!("../../web/gatac-engrave.js"),
                    "/gatac-reveal.js" => include_bytes!("../../web/gatac-reveal.js"),
                    "/argo-rail.js" => include_bytes!("../../web/argo-rail.js"),
                    "/misc-emblem.js" => include_bytes!("../../web/misc-emblem.js"),
                    "/kruger-reveal.js" => include_bytes!("../../web/kruger-reveal.js"),
                    "/anvil-reveal.js" => include_bytes!("../../web/anvil-reveal.js"),
                    "/crusader-reveal.js" => include_bytes!("../../web/crusader-reveal.js"),
                    "/mirai-reveal.js" => include_bytes!("../../web/mirai-reveal.js"),
                    "/misc-reveal.js" => include_bytes!("../../web/misc-reveal.js"),
                    "/argo-reveal.js" => include_bytes!("../../web/argo-reveal.js"),
                    "/drake-reveal.js" => include_bytes!("../../web/drake-reveal.js"),
                    "/origin-reveal.js" => include_bytes!("../../web/origin-reveal.js"),
                    "/origin-glass.js" => include_bytes!("../../web/origin-glass.js"),
                    "/screen-wake.js" => SCREEN_WAKE_JS.as_bytes(),
                    _ => RSI_APP_JS.as_bytes(),
                },
                true,
            )
            .await?;
        }
        "/apple-touch-icon.png" if surface == Surface::Display => {
            write_response(
                stream,
                "200 OK",
                "image/png",
                include_bytes!("../../icons/sc-hub.png"),
                true,
            )
            .await?;
        }
        "/styles.css" if surface == Surface::Display => {
            write_response(
                stream,
                "200 OK",
                "text/css; charset=utf-8",
                RSI_STYLES_CSS.as_bytes(),
                true,
            )
            .await?;
        }
        "/themes/rsi.css"
        | "/themes/aegis.css"
        | "/themes/gatac.css"
        | "/themes/kruger.css"
        | "/themes/anvil.css"
        | "/themes/crusader.css"
        | "/themes/mirai.css"
        | "/themes/misc.css"
        | "/themes/argo.css"
        | "/themes/drake.css"
        | "/themes/origin.css"
        | "/themes/rsi-mk2.css"
        | "/themes/walk-holo.css"
        | "/themes/sdr-wide-gamut.css"
        | "/themes/compact-ship.css"
        | "/themes/theme-picker.css"
        | "/rsi-reveal.css"
        | "/drake-reveal.css"
        | "/origin-reveal.css"
            if surface == Surface::Display =>
        {
            write_response(
                stream,
                "200 OK",
                "text/css; charset=utf-8",
                match path {
                    "/themes/aegis.css" => include_str!("../../web/themes/aegis.css"),
                    "/themes/gatac.css" => include_str!("../../web/themes/gatac.css"),
                    "/themes/kruger.css" => include_str!("../../web/themes/kruger.css"),
                    "/themes/anvil.css" => include_str!("../../web/themes/anvil.css"),
                    "/themes/crusader.css" => include_str!("../../web/themes/crusader.css"),
                    "/themes/mirai.css" => include_str!("../../web/themes/mirai.css"),
                    "/themes/misc.css" => include_str!("../../web/themes/misc.css"),
                    "/themes/argo.css" => include_str!("../../web/themes/argo.css"),
                    "/themes/drake.css" => include_str!("../../web/themes/drake.css"),
                    "/themes/origin.css" => ORIGIN_CSS,
                    "/themes/rsi-mk2.css" => RSI_MK2_CSS,
                    "/themes/walk-holo.css" => WALK_HOLO_CSS,
                    "/rsi-reveal.css" => RSI_REVEAL_CSS,
                    "/drake-reveal.css" => include_str!("../../web/drake-reveal.css"),
                    "/origin-reveal.css" => include_str!("../../web/origin-reveal.css"),
                    "/themes/sdr-wide-gamut.css" => SDR_GAMUT_CSS,
                    "/themes/compact-ship.css" => COMPACT_SHIP_CSS,
                    "/themes/theme-picker.css" => include_str!("../../web/themes/theme-picker.css"),
                    _ => RSI_THEME_CSS,
                }
                .as_bytes(),
                true,
            )
            .await?;
        }
        "/assets/shared-icons.svg"
        | "/assets/sc-logo-aegis.svg"
        | "/assets/sc-logo-gatac.svg"
        | "/assets/kruger.svg"
        | "/assets/anvil.svg"
        | "/assets/crusader.svg"
        | "/assets/mirai.svg"
        | "/assets/misc.svg"
        | "/assets/misc-white.svg"
        | "/assets/argo.svg"
        | "/assets/drake-mark.svg"
        | "/assets/origin-logo.svg"
        | "/assets/rsi-logo.svg"
            if surface == Surface::Display =>
        {
            write_response(
                stream,
                "200 OK",
                "image/svg+xml; charset=utf-8",
                match path {
                    "/assets/shared-icons.svg" => {
                        include_bytes!("../../web/assets/shared-icons.svg")
                    }
                    "/assets/sc-logo-aegis.svg" => {
                        include_bytes!("../../web/assets/sc-logo-aegis.svg")
                    }
                    "/assets/sc-logo-gatac.svg" => {
                        include_bytes!("../../web/assets/sc-logo-gatac.svg")
                    }
                    "/assets/kruger.svg" => include_bytes!("../../web/assets/kruger.svg"),
                    "/assets/anvil.svg" => include_bytes!("../../web/assets/anvil.svg"),
                    "/assets/crusader.svg" => include_bytes!("../../web/assets/crusader.svg"),
                    "/assets/mirai.svg" => include_bytes!("../../web/assets/mirai.svg"),
                    "/assets/misc.svg" => include_bytes!("../../web/assets/misc.svg"),
                    "/assets/misc-white.svg" => {
                        include_bytes!("../../web/assets/misc-white.svg")
                    }
                    "/assets/argo.svg" => include_bytes!("../../web/assets/argo.svg"),
                    "/assets/drake-mark.svg" => {
                        include_bytes!("../../web/assets/drake-mark.svg")
                    }
                    "/assets/origin-logo.svg" => ORIGIN_LOGO_SVG.as_bytes(),
                    _ => RSI_LOGO_SVG.as_bytes(),
                },
                false,
            )
            .await?;
        }
        "/assets/screen-wake.mp4" if surface == Surface::Display => {
            write_response(stream, "200 OK", "video/mp4", SCREEN_WAKE_MP4, false).await?;
        }
        "/assets/screen-wake.webm" if surface == Surface::Display => {
            write_response(stream, "200 OK", "video/webm", SCREEN_WAKE_WEBM, false).await?;
        }
        "/assets/rsi-logo-revealed.svg" if surface == Surface::Display => {
            let revealed_logo = RSI_LOGO_SVG.replace("fill:#808285", "fill:#e7f1fa");
            write_response(
                stream,
                "200 OK",
                "image/svg+xml; charset=utf-8",
                revealed_logo.as_bytes(),
                false,
            )
            .await?;
        }
        "/vendor/three.core.js" if surface == Surface::Display => {
            write_response(
                stream,
                "200 OK",
                "text/javascript; charset=utf-8",
                RSI_THREE_CORE_JS.as_bytes(),
                false,
            )
            .await?;
        }
        "/vendor/three.module.min.js" if surface == Surface::Display => {
            write_response(
                stream,
                "200 OK",
                "text/javascript; charset=utf-8",
                RSI_THREE_MODULE_JS.as_bytes(),
                false,
            )
            .await?;
        }
        "/observer" | "/observer/" | "/observer/index.html" if surface == Surface::Control => {
            write_response(
                stream,
                "200 OK",
                "text/html; charset=utf-8",
                OBSERVER_INDEX_HTML.as_bytes(),
                true,
            )
            .await?;
        }
        "/observer/app.js" if surface == Surface::Control => {
            write_response(
                stream,
                "200 OK",
                "text/javascript; charset=utf-8",
                OBSERVER_APP_JS.as_bytes(),
                true,
            )
            .await?;
        }
        "/observer/styles.css" if surface == Surface::Control => {
            write_response(
                stream,
                "200 OK",
                "text/css; charset=utf-8",
                OBSERVER_STYLES_CSS.as_bytes(),
                true,
            )
            .await?;
        }
        _ => return Ok(false),
    }
    Ok(true)
}

include!(concat!(env!("OUT_DIR"), "/ship_assets.rs"));
