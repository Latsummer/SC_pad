use super::{update, Action, LauncherApp, UpdateState};
use eframe::egui::{self, pos2, vec2, Align2, Color32 as Color, FontId, Rect, Stroke, StrokeKind};

const BG: Color = Color::from_rgb(12, 20, 32);
const LINE: Color = Color::from_rgb(40, 59, 78);
const TEXT: Color = Color::from_rgb(233, 242, 252);
const SUB: Color = Color::from_rgb(147, 172, 194);
const ACCENT: Color = Color::from_rgb(110, 218, 255);
const GREEN: Color = Color::from_rgb(94, 225, 179);

fn button(ui: &mut egui::Ui, rect: Rect, title: &str, primary: bool, enabled: bool) -> bool {
    let response = ui.allocate_rect(
        rect,
        if enabled {
            egui::Sense::click()
        } else {
            egui::Sense::hover()
        },
    );
    let hover = response.hovered() && enabled;
    let pressed = response.is_pointer_button_down_on();
    let fill = if !enabled {
        LINE
    } else if primary {
        if pressed {
            Color::from_rgb(60, 171, 222)
        } else if hover {
            Color::from_rgb(145, 228, 255)
        } else {
            ACCENT
        }
    } else if pressed {
        LINE
    } else if hover {
        Color::from_rgb(38, 57, 77)
    } else {
        Color::from_rgb(23, 36, 52)
    };
    let color = if !enabled {
        SUB
    } else if primary {
        BG
    } else {
        TEXT
    };
    let border = if response.has_focus() {
        TEXT
    } else if primary {
        fill
    } else {
        LINE
    };
    let p = ui.painter();
    p.rect(
        rect,
        8.,
        fill,
        Stroke::new(1.0_f32, border),
        StrokeKind::Inside,
    );
    let center = rect.center() + vec2(0., if pressed { 4. } else { 3. });
    p.text(
        center,
        Align2::CENTER_CENTER,
        title,
        FontId::proportional(15.),
        color,
    );
    if enabled {
        response
            .on_hover_cursor(egui::CursorIcon::PointingHand)
            .clicked()
    } else {
        if title.starts_with("Git") {
            response.on_hover_text(if title.contains("下载") {
                "此版本暂未提供下载"
            } else {
                "Download unavailable"
            });
        }
        false
    }
}

impl LauncherApp {
    fn t<'a>(&self, zh: &'a str, en: &'a str) -> &'a str {
        if self.localized {
            zh
        } else {
            en
        }
    }

    pub(super) fn draw(
        &self,
        ctx: &egui::Context,
        url: Option<&str>,
        error: Option<&str>,
    ) -> Option<Action> {
        let mut action = None;
        egui::CentralPanel::default()
            .frame(egui::Frame::NONE.fill(BG))
            .show(ctx, |ui| {
                let p = ui.painter().clone();
                let rect = |x, y, w, h| Rect::from_min_size(pos2(x, y), vec2(w, h));
                let label = |x, y, s: &str, size, c| {
                    p.text(
                        pos2(x, y),
                        Align2::LEFT_CENTER,
                        s,
                        FontId::proportional(size),
                        c,
                    )
                };
                p.image(
                    self.logo.id(),
                    rect(25., 23., 54., 54.),
                    Rect::from_min_max(pos2(0., 0.), pos2(1., 1.)),
                    Color::WHITE,
                );
                label(93., 43., "SC Hub", 25., TEXT);
                label(93., 70., &self.version, 14., SUB);
                let (status, tone) = if self.exit_requested {
                    (self.t("正在退出", "Stopping"), SUB)
                } else if error.is_some() {
                    (self.t("启动失败", "Failed"), Color::LIGHT_RED)
                } else if url.is_some() {
                    (self.t("服务运行中", "Running"), GREEN)
                } else {
                    (self.t("正在启动", "Starting"), ACCENT)
                };
                let r = p.text(
                    pos2(453., 52.),
                    Align2::RIGHT_CENTER,
                    status,
                    FontId::proportional(14.),
                    tone,
                );
                p.circle_filled(pos2(r.left() - 12., 49.), 4., tone);
                p.line_segment(
                    [pos2(26., 96.), pos2(454., 96.)],
                    Stroke::new(1.0_f32, LINE),
                );
                if let Some(msg) = error {
                    ui.put(
                        rect(26., 101., 428., 48.),
                        egui::Label::new(egui::RichText::new(msg).color(Color::LIGHT_RED)).wrap(),
                    );
                } else {
                    label(26., 125., self.t("本地控制面", "Control URL"), 14., SUB);
                    p.text(
                        pos2(454., 125.),
                        Align2::RIGHT_CENTER,
                        url.unwrap_or("..."),
                        FontId::proportional(14.),
                        TEXT,
                    );
                }
                if button(
                    ui,
                    rect(26., 150., 172., 44.),
                    self.t("打开控制面板", "Open Control Panel"),
                    true,
                    url.is_some() && error.is_none() && !self.exit_requested,
                ) {
                    action = Some(Action::Open);
                }
                let checking = matches!(self.check, UpdateState::Checking { manual: true, .. });
                if button(
                    ui,
                    rect(208., 150., 128., 44.),
                    if checking {
                        self.t("正在检查…", "Checking…")
                    } else {
                        self.t("检查更新", "Check Update")
                    },
                    false,
                    !checking && !self.exit_requested,
                ) {
                    action = Some(Action::Update);
                }
                let hide = self.has_tray() && error.is_none();
                let close_label = if hide {
                    self.t("关闭窗口", "Close")
                } else {
                    self.t("退出程序", "Quit")
                };
                if button(
                    ui,
                    rect(346., 150., 108., 44.),
                    close_label,
                    false,
                    !self.exit_requested,
                ) {
                    action = Some(if hide { Action::Close } else { Action::Quit });
                }
                if hide {
                    let hint = if cfg!(target_os = "macos") {
                        self.t(
                            "关闭窗口后仍在后台运行，可从菜单栏退出",
                            "Close to hide. Quit from the menu bar.",
                        )
                    } else {
                        self.t(
                            "关闭窗口后仍在后台运行，可从系统托盘退出",
                            "Close to hide. Quit from the system tray.",
                        )
                    };
                    p.text(
                        pos2(240., 230.),
                        Align2::CENTER_CENTER,
                        hint,
                        FontId::proportional(13.),
                        SUB,
                    );
                }
                if !matches!(
                    self.check,
                    UpdateState::Idle | UpdateState::Checking { manual: false, .. }
                ) && self.draw_update(ui)
                {
                    action = Some(Action::Dismiss);
                }
            });
        action
    }

    fn draw_update(&self, ui: &mut egui::Ui) -> bool {
        let p = ui.painter().clone();
        p.line_segment(
            [pos2(26., 258.), pos2(454., 258.)],
            Stroke::new(1.0_f32, LINE),
        );
        let heading = match &self.check {
            UpdateState::Ready(info) => {
                let status = match update::current() {
                    Some(v) if v >= info.release.version => self.t("已是最新版本", "Up to date"),
                    Some(_) => self.t("发现新版本", "Update available"),
                    None => self.t("最新稳定版", "Latest stable release"),
                };
                format!("{status}  v{}", info.release.version)
            }
            UpdateState::Failed => self
                .t(
                    "检查失败，请检查网络后重试",
                    "Check failed. Please try again.",
                )
                .to_owned(),
            _ => self.t("正在查询发行版…", "Checking releases…").to_owned(),
        };
        p.text(
            pos2(26., 289.),
            Align2::LEFT_CENTER,
            heading,
            FontId::proportional(16.),
            ACCENT,
        );
        if let UpdateState::Ready(info) = &self.check {
            ui.scope_builder(
                egui::UiBuilder::new()
                    .max_rect(Rect::from_min_size(pos2(26., 322.), vec2(428., 104.))),
                |ui| {
                    egui::ScrollArea::vertical()
                        .max_height(104.)
                        .show(ui, |ui| {
                            let notes = if info.release.notes.is_empty() {
                                self.t(
                                    "请前往发行页查看更新说明。",
                                    "See the release page for details.",
                                )
                            } else {
                                &info.release.notes
                            };
                            ui.spacing_mut().item_spacing.y = 6.;
                            for line in notes.lines() {
                                ui.horizontal_top(|ui| {
                                    let (r, _) =
                                        ui.allocate_exact_size(vec2(6., 18.), egui::Sense::hover());
                                    ui.painter()
                                        .circle_filled(r.center() - vec2(0., 2.), 2., SUB);
                                    ui.add(
                                        egui::Label::new(
                                            egui::RichText::new(line.trim_start_matches("• "))
                                                .size(14.)
                                                .color(TEXT),
                                        )
                                        .wrap(),
                                    );
                                });
                            }
                        });
                },
            );
            for (available, gitee, x, title) in [
                (
                    info.gitee,
                    true,
                    26.,
                    self.t("Gitee 下载（国内推荐）", "Gitee · China"),
                ),
                (
                    info.github,
                    false,
                    246.,
                    self.t("GitHub 下载", "GitHub Download"),
                ),
            ] {
                let rect = Rect::from_min_size(pos2(x, 448.), vec2(208., 42.));
                if button(ui, rect, title, gitee, available) {
                    crate::service::open_control_page(&info.release.page(gitee));
                }
            }
        }
        button(
            ui,
            Rect::from_min_size(pos2(382., 270.), vec2(72., 32.)),
            self.t("收起", "Hide"),
            false,
            true,
        )
    }
}
