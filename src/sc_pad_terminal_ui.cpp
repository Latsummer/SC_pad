#include "sc_pad_terminal_ui.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "lvgl.h"

LV_FONT_DECLARE(sc_pad_font_jetbrains_mono_12)
LV_FONT_DECLARE(sc_pad_font_jetbrains_mono_16)
LV_FONT_DECLARE(sc_pad_font_jetbrains_mono_20)
LV_FONT_DECLARE(sc_pad_font_jetbrains_mono_bold_26)
LV_FONT_DECLARE(sc_pad_font_noto_sans_sc_16)

namespace sc_pad {
namespace terminal {
namespace {

constexpr uint32_t kBg = 0x03080d;
constexpr uint32_t kPanel = 0x0d1a25;
constexpr uint32_t kPanelRaised = 0x112331;
constexpr uint32_t kPanelOff = 0x08121a;
constexpr uint32_t kLine = 0x284252;
constexpr uint32_t kLineDim = 0x1a303d;
constexpr uint32_t kText = 0xe7f3f7;
constexpr uint32_t kMuted = 0x78919e;
constexpr uint32_t kDim = 0x526a77;
constexpr uint32_t kCyan = 0x51d7ea;
constexpr uint32_t kGreen = 0x63e6ab;
constexpr uint32_t kAmber = 0xffb31a;
constexpr uint32_t kRed = 0xff334d;
constexpr uint32_t kInk = 0x04202a;
constexpr uint32_t kTrack = 0x1b2f3d;

constexpr int kWidth = 1024;
constexpr int kHeight = 600;
constexpr uint32_t kProcessTimeoutMs = 30000;
constexpr uint32_t kAlertFlashPeriodMs = 180;
constexpr uint32_t kTransitionFlashPeriodMs = 360;

enum class CardTone {
    Off,
    Neutral,
    On,
    Transition,
};

struct ShieldWidget {
    uint8_t faces;
    uint8_t values[4];
    uint8_t hull;
};

struct AlertWidget {
    uint8_t state;
};

struct VitalWidget {
    uint8_t value;
};

struct ControlCard {
    Action action;
    lv_obj_t *card = nullptr;
    lv_obj_t *icon = nullptr;
    uint32_t icon_color = kCyan;
    lv_obj_t *name_cn = nullptr;
    lv_obj_t *badge = nullptr;
    lv_obj_t *badge_text = nullptr;
    lv_obj_t *badge_sub = nullptr;
};

struct ProcessState {
    bool active = false;
    uint8_t baseline = 255;
    uint8_t intermediate = 255;
    uint8_t target = 255;
    uint32_t deadline = 0;
    bool settled = false;
    uint8_t settled_baseline = 255;
};

struct Ui {
    ActionCallback callback = nullptr;
    void *user_data = nullptr;
    TerminalState state;
    View view = View::Ship;
    bool has_suggested_view = false;
    uint8_t last_suggested_view = 0;
    bool alert_flash_phase = false;
    bool transition_flash_phase = false;
    uint32_t atc_feedback_until = 0;

    lv_obj_t *root = nullptr;
    lv_obj_t *topbar = nullptr;
    lv_obj_t *page_title = nullptr;
    lv_obj_t *ship_mode = nullptr;
    lv_obj_t *walk_mode = nullptr;
    lv_obj_t *ship_mode_label = nullptr;
    lv_obj_t *walk_mode_label = nullptr;
    lv_obj_t *connection_box = nullptr;
    lv_obj_t *connection_dot = nullptr;
    lv_obj_t *connection_label = nullptr;
    lv_obj_t *ship_view = nullptr;
    lv_obj_t *walk_view = nullptr;

    ShieldWidget shield{};
    lv_obj_t *shield_canvas = nullptr;
    lv_obj_t *shield_mode = nullptr;
    lv_obj_t *shield_label_box[4] = {};
    lv_obj_t *shield_label_value[4] = {};
    lv_obj_t *shield_overall_box = nullptr;
    lv_obj_t *shield_overall_value = nullptr;
    lv_obj_t *hull_value = nullptr;
    lv_obj_t *alert_count = nullptr;
    AlertWidget alerts[10] = {};
    lv_obj_t *alert_objects[10] = {};
    lv_obj_t *alert_labels[10] = {};

    ControlCard cards[9] = {};
    ControlCard power[4] = {};

    VitalWidget vitals[4] = {};
    lv_obj_t *vital_objects[4] = {};
    lv_obj_t *vital_values[4] = {};
    lv_obj_t *vitals_summary = nullptr;
    lv_obj_t *environment_status = nullptr;
    lv_obj_t *env_values[6] = {};
    lv_obj_t *walk_mode_badge = nullptr;
    lv_obj_t *player_name = nullptr;
    lv_obj_t *crime_status = nullptr;
    lv_obj_t *locomotion_chip = nullptr;
    lv_obj_t *locomotion_label = nullptr;
    lv_obj_t *intoxication_chip = nullptr;
    lv_obj_t *intoxication_label = nullptr;
    lv_obj_t *uec_value = nullptr;
    lv_obj_t *location_levels = nullptr;
    lv_obj_t *location_parents = nullptr;
    lv_obj_t *location_primary = nullptr;
    lv_obj_t *jurisdiction_value = nullptr;
    lv_obj_t *armistice_led = nullptr;
    lv_obj_t *armistice_value = nullptr;
    lv_obj_t *contract_status = nullptr;
    lv_obj_t *contract_empty = nullptr;
    lv_obj_t *contract_details = nullptr;
    lv_obj_t *contract_title = nullptr;
    lv_obj_t *contract_giver = nullptr;
    lv_obj_t *contract_progress_label = nullptr;
    lv_obj_t *contract_objective = nullptr;
    lv_obj_t *contract_bar = nullptr;

    ProcessState gear_process;
    ProcessState door_process;
    ProcessState quantum_process;
};

Ui ui;
lv_timer_t *animation_timer = nullptr;
lv_font_t mono12_with_cjk;
lv_font_t mono20_with_cjk;
lv_font_t mono26_bold_with_cjk;

void initialize_terminal_fonts()
{
    mono12_with_cjk = sc_pad_font_jetbrains_mono_12;
    mono12_with_cjk.fallback = &sc_pad_font_noto_sans_sc_16;
    mono20_with_cjk = sc_pad_font_jetbrains_mono_20;
    mono20_with_cjk.fallback = &sc_pad_font_noto_sans_sc_16;
    mono26_bold_with_cjk = sc_pad_font_jetbrains_mono_bold_26;
    mono26_bold_with_cjk.fallback = &sc_pad_font_noto_sans_sc_16;
}

lv_color_t color(uint32_t value)
{
    return lv_color_hex(value);
}

const lv_font_t *mono12()
{
    return &mono12_with_cjk;
}

const lv_font_t *mono16()
{
    return &sc_pad_font_jetbrains_mono_16;
}

const lv_font_t *mono20()
{
    return &mono20_with_cjk;
}

const lv_font_t *mono26_bold()
{
    return &mono26_bold_with_cjk;
}

const lv_font_t *sans()
{
    return &sc_pad_font_noto_sans_sc_16;
}

void clear_object_style(lv_obj_t *object)
{
    lv_obj_set_style_bg_opa(object, LV_OPA_TRANSP, 0);
    lv_obj_set_style_border_width(object, 0, 0);
    lv_obj_set_style_outline_width(object, 0, 0);
    lv_obj_set_style_shadow_width(object, 0, 0);
    lv_obj_set_style_pad_all(object, 0, 0);
    lv_obj_clear_flag(object, LV_OBJ_FLAG_SCROLLABLE);
}

lv_obj_t *make_object(lv_obj_t *parent, lv_coord_t x, lv_coord_t y,
                      lv_coord_t width, lv_coord_t height)
{
    lv_obj_t *object = lv_obj_create(parent);
    lv_obj_set_pos(object, x, y);
    lv_obj_set_size(object, width, height);
    clear_object_style(object);
    return object;
}

void set_box_style(lv_obj_t *object, uint32_t background, uint32_t border,
                   lv_coord_t radius, lv_coord_t border_width)
{
    lv_obj_set_style_bg_color(object, color(background), 0);
    lv_obj_set_style_bg_opa(object, LV_OPA_COVER, 0);
    lv_obj_set_style_border_color(object, color(border), 0);
    lv_obj_set_style_border_width(object, border_width, 0);
    lv_obj_set_style_radius(object, radius, 0);
}

lv_obj_t *make_box(lv_obj_t *parent, lv_coord_t x, lv_coord_t y,
                   lv_coord_t width, lv_coord_t height, uint32_t background,
                   uint32_t border, lv_coord_t radius, lv_coord_t border_width)
{
    lv_obj_t *object = make_object(parent, x, y, width, height);
    set_box_style(object, background, border, radius, border_width);
    return object;
}

lv_obj_t *make_label(lv_obj_t *parent, const char *text, const lv_font_t *font,
                     uint32_t text_color, lv_coord_t x, lv_coord_t y,
                     lv_coord_t width, lv_coord_t height,
                     lv_text_align_t align = LV_TEXT_ALIGN_LEFT)
{
    lv_obj_t *label = lv_label_create(parent);
    lv_obj_set_pos(label, x, y);
    lv_obj_set_size(label, width, height);
    lv_obj_set_style_text_font(label, font, 0);
    lv_obj_set_style_text_color(label, color(text_color), 0);
    lv_obj_set_style_text_align(label, align, 0);
    lv_obj_set_style_bg_opa(label, LV_OPA_TRANSP, 0);
    lv_label_set_long_mode(label, LV_LABEL_LONG_CLIP);
    lv_label_set_text(label, text);
    return label;
}

lv_obj_t *make_centered_label(lv_obj_t *parent, const char *text,
                              const lv_font_t *font, uint32_t text_color,
                              lv_coord_t width,
                              lv_text_align_t align = LV_TEXT_ALIGN_CENTER)
{
    lv_obj_t *label = make_label(parent, text, font, text_color, 0, 0,
                                 width, LV_SIZE_CONTENT, align);
    lv_obj_align(label, LV_ALIGN_CENTER, 0, 0);
    return label;
}

void set_label_text(lv_obj_t *label, const char *text)
{
    if (label != nullptr) {
        lv_label_set_text(label, text);
    }
}

void set_label_color(lv_obj_t *label, uint32_t text_color)
{
    if (label != nullptr) {
        lv_obj_set_style_text_color(label, color(text_color), 0);
    }
}

void set_hidden(lv_obj_t *object, bool hidden)
{
    if (hidden) {
        lv_obj_add_flag(object, LV_OBJ_FLAG_HIDDEN);
    } else {
        lv_obj_clear_flag(object, LV_OBJ_FLAG_HIDDEN);
    }
}

lv_color_t shield_color(uint8_t percent)
{
    float ratio = percent > 100 ? 1.0f : percent / 100.0f;
    if (ratio < 0.0f) {
        ratio = 0.0f;
    }
    float powered = 1.0f;
    for (int index = 0; index < 2; ++index) {
        powered *= ratio;
    }
    powered *= ratio;
    powered = ratio * powered <= 1.0f ? ratio * powered : 1.0f;
    uint16_t hue = static_cast<uint16_t>(188.0f * powered + 0.5f);
    uint8_t saturation = static_cast<uint8_t>(78.0f + (1.0f - ratio) * 14.0f + 0.5f);
    uint8_t value = static_cast<uint8_t>(88.0f - (1.0f - ratio) * 8.0f + 0.5f);
    return lv_color_hsv_to_rgb(hue, saturation, value);
}

uint8_t percent_or_unknown(uint8_t value)
{
    return value <= 100 ? value : 0;
}

bool is_known_percent(uint8_t value)
{
    return value <= 100;
}

void format_uec(int64_t value, char *output, size_t capacity)
{
    char raw[32];
    snprintf(raw, sizeof(raw), "%lld", static_cast<long long>(value));
    size_t length = strlen(raw);
    size_t cursor = 0;
    if (cursor + 1 < capacity) {
        output[cursor++] = value < 0 ? '-' : raw[0];
    }
    size_t start = value < 0 ? 1 : 0;
    for (size_t index = start; index < length && cursor + 1 < capacity; ++index) {
        size_t remaining = length - index;
        if (index > start && remaining % 3 == 0 && cursor + 1 < capacity) {
            output[cursor++] = ',';
        }
        if (cursor + 1 < capacity) {
            output[cursor++] = raw[index];
        }
    }
    output[cursor] = '\0';
}

void format_temperature(int16_t decicelsius, char *output, size_t capacity)
{
    if (decicelsius == INT16_MIN) {
        snprintf(output, capacity, "--");
        return;
    }
    const bool negative = decicelsius < 0;
    const int absolute = negative ? -static_cast<int>(decicelsius)
                                  : static_cast<int>(decicelsius);
    snprintf(output, capacity, "%s%d.%d C", negative ? "-" : "",
             absolute / 10, absolute % 10);
}

void format_scaled(int32_t milli, const char *unit, char *output, size_t capacity)
{
    if (milli == INT32_MIN) {
        snprintf(output, capacity, "--");
        return;
    }
    const bool negative = milli < 0;
    const uint64_t absolute = negative ? static_cast<uint64_t>(-static_cast<int64_t>(milli))
                                       : static_cast<uint64_t>(milli);
    snprintf(output, capacity, "%s%llu.%03llu%s", negative ? "-" : "",
             static_cast<unsigned long long>(absolute / 1000),
             static_cast<unsigned long long>(absolute % 1000), unit);
}

void format_balance(int32_t milli, char *output, size_t capacity)
{
    if (milli == INT32_MIN) {
        snprintf(output, capacity, "--");
        return;
    }
    const bool negative = milli < 0;
    const uint64_t absolute =
        negative ? static_cast<uint64_t>(-static_cast<int64_t>(milli))
                 : static_cast<uint64_t>(milli);
    snprintf(output, capacity, "%s%llu.%02llu G", negative ? "-" : "",
             static_cast<unsigned long long>(absolute / 1000),
             static_cast<unsigned long long>((absolute % 1000) / 10));
}

void format_pressure(int32_t milli, char *output, size_t capacity)
{
    if (milli == INT32_MIN) {
        snprintf(output, capacity, "--");
        return;
    }
    const bool negative = milli < 0;
    const uint64_t absolute =
        negative ? static_cast<uint64_t>(-static_cast<int64_t>(milli))
                 : static_cast<uint64_t>(milli);
    snprintf(output, capacity, "%s%llu.%02llu atm", negative ? "-" : "",
             static_cast<unsigned long long>(absolute / 1000),
             static_cast<unsigned long long>((absolute % 1000) / 10));
}

const char *gear_name(uint8_t value)
{
    switch (static_cast<Gear>(value)) {
        case Gear::Retracted:
            return "RETRACTED";
        case Gear::Deploying:
            return "DEPLOYING";
        case Gear::Deployed:
            return "DEPLOYED";
        case Gear::Retracting:
            return "RETRACTING";
        default:
            return "--";
    }
}

const char *quantum_name(uint8_t value)
{
    switch (static_cast<Quantum>(value)) {
        case Quantum::Idle:
            return "IDLE";
        case Quantum::Aligning:
            return "ALIGNING";
        case Quantum::Cooldown:
            return "COOLDOWN";
        case Quantum::Traveling:
            return "TRAVELING";
        case Quantum::Ready:
            return "READY";
        case Quantum::Off:
            return "OFF";
        default:
            return "--";
    }
}

constexpr float kShieldExponent = 2.7f;
constexpr float kShieldRadius = 77.0f;
constexpr float kShieldMaxSpan = 70.0f;

lv_point_t shield_point(const lv_point_t &center, float angle_degrees)
{
    const float radians = angle_degrees * 0.017453292519943295f;
    const float cosine = cosf(radians);
    const float sine = sinf(radians);
    const float power = 2.0f / kShieldExponent;
    const float x = fabsf(cosine) < 0.0001f
                        ? 0.0f
                        : kShieldRadius * (cosine < 0.0f ? -1.0f : 1.0f) *
                              powf(fabsf(cosine), power);
    const float y = fabsf(sine) < 0.0001f
                        ? 0.0f
                        : kShieldRadius * (sine < 0.0f ? -1.0f : 1.0f) *
                              powf(fabsf(sine), power);
    return {
        static_cast<lv_coord_t>(lroundf(center.x + x)),
        static_cast<lv_coord_t>(lroundf(center.y + y)),
    };
}

void draw_shield_path(lv_draw_ctx_t *draw_ctx, const lv_point_t &center,
                      float center_angle, float span, lv_color_t arc_color,
                      lv_coord_t width, lv_opa_t opacity, bool round_joins)
{
    const int steps = static_cast<int>(ceilf(span / 3.0f));
    if (steps < 2) {
        return;
    }
    lv_point_t previous = shield_point(center, center_angle - span / 2.0f);
    for (int step = 1; step <= steps; ++step) {
        const float angle =
            center_angle - span / 2.0f + span * step / steps;
        const lv_point_t current = shield_point(center, angle);
        lv_draw_line_dsc_t line;
        lv_draw_line_dsc_init(&line);
        line.color = arc_color;
        line.width = width;
        line.opa = opacity;
        line.round_start = round_joins || step == 1;
        line.round_end = round_joins || step == steps;
        lv_draw_line(draw_ctx, &line, &previous, &current);
        previous = current;
    }
}

void draw_shield(lv_event_t *event)
{
    lv_obj_t *object = lv_event_get_target(event);
    lv_draw_ctx_t *draw_ctx = lv_event_get_draw_ctx(event);
    lv_area_t coords;
    lv_obj_get_coords(object, &coords);
    const lv_coord_t width = lv_area_get_width(&coords);
    const lv_coord_t height = lv_area_get_height(&coords);
    lv_point_t center = {
        static_cast<lv_coord_t>(coords.x1 + width / 2),
        static_cast<lv_coord_t>(coords.y1 + 148),
    };
    const uint8_t faces = ui.shield.faces;
    const float centers[4] = {270.0f, 90.0f, 180.0f, 0.0f};
    const uint8_t draw_count = faces >= 2 && faces <= 4 ? faces : (faces == 1 ? 4 : 0);

    for (uint8_t index = 0; index < draw_count; ++index) {
        const uint8_t raw = faces == 1 ? ui.shield.values[0] : ui.shield.values[index];
        if (!is_known_percent(raw) || raw == 0) {
            continue;
        }
        const uint8_t percent = percent_or_unknown(raw);
        const float span = kShieldMaxSpan * percent / 100.0f;
        if (span < 1.0f) {
            continue;
        }
        lv_color_t arc_color = shield_color(percent);
        draw_shield_path(draw_ctx, center, centers[index], span, arc_color,
                         14, 28, false);
        draw_shield_path(draw_ctx, center, centers[index], span, arc_color,
                         10, 52, false);
        draw_shield_path(draw_ctx, center, centers[index], span, arc_color,
                         6, LV_OPA_COVER, true);
    }

    const lv_coord_t bar_width = 96;
    const lv_coord_t bar_height = 5;
    const lv_coord_t bar_x = center.x - bar_width / 2;
    const lv_coord_t bar_y = center.y + 24;
    lv_area_t track = {
        bar_x,
        bar_y,
        static_cast<lv_coord_t>(bar_x + bar_width - 1),
        static_cast<lv_coord_t>(bar_y + bar_height - 1),
    };
    lv_draw_rect_dsc_t track_dsc;
    lv_draw_rect_dsc_init(&track_dsc);
    track_dsc.bg_color = color(kTrack);
    track_dsc.bg_opa = LV_OPA_COVER;
    track_dsc.radius = LV_RADIUS_CIRCLE;
    lv_draw_rect(draw_ctx, &track_dsc, &track);

    if (is_known_percent(ui.shield.hull) && ui.shield.hull > 0) {
        const lv_coord_t fill_width =
            static_cast<lv_coord_t>((bar_width * ui.shield.hull + 99) / 100);
        lv_area_t fill = {
            bar_x,
            bar_y,
            static_cast<lv_coord_t>(bar_x + fill_width - 1),
            static_cast<lv_coord_t>(bar_y + bar_height - 1),
        };
        lv_draw_rect_dsc_t fill_dsc;
        lv_draw_rect_dsc_init(&fill_dsc);
        fill_dsc.bg_color = shield_color(ui.shield.hull);
        fill_dsc.bg_opa = LV_OPA_COVER;
        fill_dsc.radius = LV_RADIUS_CIRCLE;
        fill_dsc.shadow_color = fill_dsc.bg_color;
        fill_dsc.shadow_width = 7;
        fill_dsc.shadow_opa = 128;
        lv_draw_rect(draw_ctx, &fill_dsc, &fill);
    }
}

void draw_vital(lv_event_t *event)
{
    lv_obj_t *object = lv_event_get_target(event);
    VitalWidget *widget = static_cast<VitalWidget *>(lv_event_get_user_data(event));
    lv_draw_ctx_t *draw_ctx = lv_event_get_draw_ctx(event);
    lv_area_t coords;
    lv_obj_get_coords(object, &coords);
    lv_point_t center = {
        static_cast<lv_coord_t>(coords.x1 + lv_area_get_width(&coords) / 2),
        static_cast<lv_coord_t>(coords.y1 + lv_area_get_height(&coords) / 2),
    };
    const lv_coord_t radius =
        static_cast<lv_coord_t>((LV_MIN(lv_area_get_width(&coords),
                                       lv_area_get_height(&coords)) - 8) / 2);

    lv_draw_arc_dsc_t track;
    lv_draw_arc_dsc_init(&track);
    track.color = color(kTrack);
    track.width = 6;
    track.opa = LV_OPA_COVER;
    track.rounded = 1;
    lv_draw_arc(draw_ctx, &track, &center, radius, 180, 540);

    if (!is_known_percent(widget->value) || widget->value == 0) {
        return;
    }
    const uint16_t end = static_cast<uint16_t>(180 + (360 * widget->value + 50) / 100);
    lv_color_t arc_color = shield_color(widget->value);
    lv_draw_arc_dsc_t glow;
    lv_draw_arc_dsc_init(&glow);
    glow.color = arc_color;
    glow.width = 12;
    glow.opa = 38;
    glow.rounded = 1;
    lv_draw_arc(draw_ctx, &glow, &center, radius, 180, end);

    lv_draw_arc_dsc_t arc;
    lv_draw_arc_dsc_init(&arc);
    arc.color = arc_color;
    arc.width = 6;
    arc.opa = LV_OPA_COVER;
    arc.rounded = 1;
    lv_draw_arc(draw_ctx, &arc, &center, radius, 180, end);
}

void polygon_points(const lv_area_t &area, lv_coord_t inset,
                    lv_point_t points[8], lv_coord_t cut)
{
    const lv_coord_t x1 = static_cast<lv_coord_t>(area.x1 + inset);
    const lv_coord_t y1 = static_cast<lv_coord_t>(area.y1 + inset);
    const lv_coord_t x2 = static_cast<lv_coord_t>(area.x2 - inset);
    const lv_coord_t y2 = static_cast<lv_coord_t>(area.y2 - inset);
    points[0] = {static_cast<lv_coord_t>(x1 + cut), y1};
    points[1] = {static_cast<lv_coord_t>(x2 - cut), y1};
    points[2] = {x2, static_cast<lv_coord_t>(y1 + cut)};
    points[3] = {x2, static_cast<lv_coord_t>(y2 - cut)};
    points[4] = {static_cast<lv_coord_t>(x2 - cut), y2};
    points[5] = {static_cast<lv_coord_t>(x1 + cut), y2};
    points[6] = {x1, static_cast<lv_coord_t>(y2 - cut)};
    points[7] = {x1, static_cast<lv_coord_t>(y1 + cut)};
}

struct AlertPaint {
    uint32_t fill;
    uint32_t border;
    uint32_t text;
    bool glow;
};

AlertPaint alert_paint(uint8_t state, bool flash_on)
{
    switch (static_cast<AnnunciatorState>(state)) {
        case AnnunciatorState::Nominal:
            return {0x0b202b, 0x3ba9bc, kText, false};
        case AnnunciatorState::MinorOn:
            return {kAmber, 0xffe08a, 0x241500, true};
        case AnnunciatorState::MinorFlashing:
            return flash_on ? AlertPaint{kAmber, 0xfff0b5, 0x241500, true}
                            : AlertPaint{0x36250a, 0x8f5f18, 0xbb8127, false};
        case AnnunciatorState::MajorOn:
            return {0xff213b, 0xffc2c8, 0xffffff, true};
        case AnnunciatorState::MajorFlashing:
            return flash_on ? AlertPaint{0xff1735, 0xffd4d8, 0xffffff, true}
                            : AlertPaint{0x35101a, 0x7c2533, 0xa34b58, false};
        case AnnunciatorState::Off:
            return {0x07111a, kLineDim, kDim, false};
        default:
            return {0x07111a, 0x203845, 0x637c89, false};
    }
}

void draw_alert_button(lv_event_t *event)
{
    lv_obj_t *object = lv_event_get_target(event);
    AlertWidget *widget = static_cast<AlertWidget *>(lv_event_get_user_data(event));
    lv_draw_ctx_t *draw_ctx = lv_event_get_draw_ctx(event);
    lv_area_t area;
    lv_obj_get_coords(object, &area);
    AlertPaint paint = alert_paint(widget->state, ui.alert_flash_phase);
    const lv_coord_t cut = 7;

    if (paint.glow) {
        lv_point_t glow_points[8];
        polygon_points(area, 0, glow_points, cut);
        lv_draw_rect_dsc_t glow_dsc;
        lv_draw_rect_dsc_init(&glow_dsc);
        glow_dsc.bg_color = color(paint.border);
        glow_dsc.bg_opa = 48;
        glow_dsc.radius = 0;
        lv_draw_polygon(draw_ctx, &glow_dsc, glow_points, 8);
    }

    lv_point_t points[8];
    polygon_points(area, 2, points, cut);
    lv_draw_rect_dsc_t fill_dsc;
    lv_draw_rect_dsc_init(&fill_dsc);
    fill_dsc.bg_color = color(paint.fill);
    fill_dsc.bg_opa = LV_OPA_COVER;
    fill_dsc.radius = 0;
    lv_draw_polygon(draw_ctx, &fill_dsc, points, 8);

    lv_draw_line_dsc_t line_dsc;
    lv_draw_line_dsc_init(&line_dsc);
    line_dsc.color = color(paint.border);
    line_dsc.width = paint.glow ? 2 : 1;
    line_dsc.opa = LV_OPA_COVER;
    line_dsc.round_start = 1;
    line_dsc.round_end = 1;
    for (int index = 0; index < 8; ++index) {
        lv_draw_line(draw_ctx, &line_dsc, &points[index], &points[(index + 1) % 8]);
    }
}

void draw_icon_line(lv_draw_ctx_t *draw_ctx, lv_color_t draw_color, lv_coord_t width,
                    lv_coord_t x1, lv_coord_t y1, lv_coord_t x2, lv_coord_t y2)
{
    lv_point_t start = {x1, y1};
    lv_point_t end = {x2, y2};
    lv_draw_line_dsc_t line;
    lv_draw_line_dsc_init(&line);
    line.color = draw_color;
    line.width = width;
    line.opa = LV_OPA_COVER;
    line.round_start = 1;
    line.round_end = 1;
    lv_draw_line(draw_ctx, &line, &start, &end);
}

void draw_icon_dot(lv_draw_ctx_t *draw_ctx, lv_color_t draw_color, lv_coord_t cx,
                   lv_coord_t cy, lv_coord_t radius)
{
    lv_area_t area = {
        static_cast<lv_coord_t>(cx - radius),
        static_cast<lv_coord_t>(cy - radius),
        static_cast<lv_coord_t>(cx + radius),
        static_cast<lv_coord_t>(cy + radius),
    };
    lv_draw_rect_dsc_t dot;
    lv_draw_rect_dsc_init(&dot);
    dot.bg_color = draw_color;
    dot.bg_opa = LV_OPA_COVER;
    dot.radius = LV_RADIUS_CIRCLE;
    lv_draw_rect(draw_ctx, &dot, &area);
}

void draw_icon_circle(lv_draw_ctx_t *draw_ctx, lv_color_t draw_color, lv_coord_t cx,
                      lv_coord_t cy, lv_coord_t radius, lv_coord_t width)
{
    lv_point_t center = {cx, cy};
    lv_draw_arc_dsc_t arc;
    lv_draw_arc_dsc_init(&arc);
    arc.color = draw_color;
    arc.width = width;
    arc.opa = LV_OPA_COVER;
    arc.rounded = 1;
    lv_draw_arc(draw_ctx, &arc, &center, radius, 0, 360);
}

void draw_control_icon(lv_event_t *event)
{
    ControlCard *control = static_cast<ControlCard *>(lv_event_get_user_data(event));
    if (control == nullptr || control->icon != nullptr) {
        return;
    }
    lv_obj_t *object = lv_event_get_target(event);
    lv_draw_ctx_t *draw_ctx = lv_event_get_draw_ctx(event);
    lv_area_t area;
    lv_obj_get_coords(object, &area);
    const lv_coord_t cx = static_cast<lv_coord_t>(area.x1 + 29);
    const lv_coord_t cy =
        static_cast<lv_coord_t>(area.y1 + lv_area_get_height(&area) / 2);
    const lv_color_t ink = color(control->icon_color);

    switch (control->action) {
        case Action::GearToggle:
            draw_icon_line(draw_ctx, ink, 2, cx, cy - 11, cx, cy + 7);
            draw_icon_line(draw_ctx, ink, 2, cx - 6, cy + 1, cx, cy + 7);
            draw_icon_line(draw_ctx, ink, 2, cx + 6, cy + 1, cx, cy + 7);
            draw_icon_line(draw_ctx, ink, 2, cx - 8, cy + 11, cx + 8, cy + 11);
            break;
        case Action::LightsToggle:
            draw_icon_line(draw_ctx, ink, 2, cx - 8, cy - 6, cx + 8, cy - 6);
            draw_icon_line(draw_ctx, ink, 2, cx - 8, cy, cx + 8, cy);
            draw_icon_line(draw_ctx, ink, 2, cx - 8, cy + 6, cx + 8, cy + 6);
            break;
        case Action::CoupledToggle:
            draw_icon_line(draw_ctx, ink, 2, cx - 9, cy - 4, cx + 8, cy - 4);
            draw_icon_line(draw_ctx, ink, 2, cx + 3, cy - 8, cx + 8, cy - 4);
            draw_icon_line(draw_ctx, ink, 2, cx + 3, cy, cx + 8, cy - 4);
            draw_icon_line(draw_ctx, ink, 2, cx + 9, cy + 5, cx - 8, cy + 5);
            draw_icon_line(draw_ctx, ink, 2, cx - 3, cy + 1, cx - 8, cy + 5);
            draw_icon_line(draw_ctx, ink, 2, cx - 3, cy + 9, cx - 8, cy + 5);
            break;
        case Action::CruiseToggle:
            draw_icon_line(draw_ctx, ink, 2, cx - 8, cy - 8, cx - 1, cy);
            draw_icon_line(draw_ctx, ink, 2, cx - 1, cy, cx - 8, cy + 8);
            draw_icon_line(draw_ctx, ink, 2, cx + 1, cy - 8, cx + 8, cy);
            draw_icon_line(draw_ctx, ink, 2, cx + 8, cy, cx + 1, cy + 8);
            break;
        case Action::DoorToggle: {
            lv_area_t door = {
                static_cast<lv_coord_t>(cx - 7),
                static_cast<lv_coord_t>(cy - 11),
                static_cast<lv_coord_t>(cx + 7),
                static_cast<lv_coord_t>(cy + 11),
            };
            lv_draw_rect_dsc_t frame;
            lv_draw_rect_dsc_init(&frame);
            frame.bg_opa = LV_OPA_TRANSP;
            frame.border_color = ink;
            frame.border_width = 2;
            frame.border_opa = LV_OPA_COVER;
            frame.radius = 3;
            lv_draw_rect(draw_ctx, &frame, &door);
            draw_icon_dot(draw_ctx, ink, cx + 3, cy + 1, 2);
            break;
        }
        case Action::QuantumToggle:
            draw_icon_circle(draw_ctx, ink, cx, cy, 10, 2);
            draw_icon_circle(draw_ctx, ink, cx, cy, 4, 2);
            draw_icon_dot(draw_ctx, ink, cx, cy, 1);
            break;
        case Action::MissileMode:
            draw_icon_line(draw_ctx, ink, 2, cx - 7, cy + 7, cx + 7, cy - 7);
            draw_icon_line(draw_ctx, ink, 2, cx + 1, cy - 7, cx + 7, cy - 7);
            draw_icon_line(draw_ctx, ink, 2, cx + 7, cy - 1, cx + 7, cy - 7);
            draw_icon_line(draw_ctx, ink, 2, cx - 7, cy + 7, cx - 3, cy + 7);
            draw_icon_line(draw_ctx, ink, 2, cx - 7, cy + 7, cx - 7, cy + 3);
            break;
        case Action::ExtractionMode:
            draw_icon_line(draw_ctx, ink, 2, cx, cy - 10, cx + 9, cy);
            draw_icon_line(draw_ctx, ink, 2, cx + 9, cy, cx, cy + 10);
            draw_icon_line(draw_ctx, ink, 2, cx, cy + 10, cx - 9, cy);
            draw_icon_line(draw_ctx, ink, 2, cx - 9, cy, cx, cy - 10);
            draw_icon_dot(draw_ctx, ink, cx, cy, 2);
            break;
        case Action::RequestHangar:
            draw_icon_line(draw_ctx, ink, 2, cx - 10, cy - 1, cx, cy - 10);
            draw_icon_line(draw_ctx, ink, 2, cx, cy - 10, cx + 10, cy - 1);
            draw_icon_line(draw_ctx, ink, 2, cx - 7, cy - 1, cx - 7, cy + 10);
            draw_icon_line(draw_ctx, ink, 2, cx + 7, cy - 1, cx + 7, cy + 10);
            draw_icon_line(draw_ctx, ink, 2, cx - 10, cy + 10, cx + 10, cy + 10);
            draw_icon_line(draw_ctx, ink, 2, cx - 3, cy + 10, cx - 3, cy + 3);
            draw_icon_line(draw_ctx, ink, 2, cx - 3, cy + 3, cx + 3, cy + 3);
            draw_icon_line(draw_ctx, ink, 2, cx + 3, cy + 3, cx + 3, cy + 10);
            break;
        default:
            break;
    }
}

uint8_t display_gear(const ProcessState &process, uint8_t raw)
{
    if (process.active) {
        return process.intermediate;
    }
    if (process.settled) {
        return process.target;
    }
    return raw;
}

uint8_t display_door(const ProcessState &process, uint8_t raw)
{
    if (process.active) {
        return process.intermediate;
    }
    if (process.settled) {
        return process.target;
    }
    return raw;
}

uint8_t display_quantum(const ProcessState &process, uint8_t raw)
{
    if (process.active) {
        return process.intermediate;
    }
    if (process.settled) {
        return process.target;
    }
    return raw;
}

void reconcile_process(ProcessState &process, uint8_t raw)
{
    if (process.active) {
        if (raw == process.target) {
            process.active = false;
        } else if (raw == process.baseline || raw == process.intermediate) {
            // Keep the local transition alive while telemetry still reports
            // either the old state or its expected in-between state.
        } else {
            process.active = false;
        }
    }
    if (process.settled && raw != process.settled_baseline) {
        process.settled = false;
    }
}

void start_process(ProcessState &process, uint8_t baseline, uint8_t intermediate,
                   uint8_t target, uint32_t now)
{
    process = {};
    process.active = true;
    process.baseline = baseline;
    process.intermediate = intermediate;
    process.target = target;
    process.deadline = now + kProcessTimeoutMs;
}

void settle_expired(ProcessState &process, uint32_t now)
{
    if (!process.active || static_cast<int32_t>(now - process.deadline) < 0) {
        return;
    }
    process.active = false;
    process.settled = true;
    process.settled_baseline = process.baseline;
}

void set_card_tone(ControlCard &control, CardTone tone, const char *state,
                   const char *substate = nullptr)
{
    uint32_t card_bg = kPanelOff;
    uint32_t card_border = kLineDim;
    uint32_t icon_color = kDim;
    uint32_t title_color = kMuted;
    uint32_t badge_bg = 0x060f16;
    uint32_t badge_border = kLineDim;
    uint32_t badge_color = kDim;

    if (tone == CardTone::Neutral) {
        card_bg = kPanelRaised;
        card_border = 0x2e596a;
        icon_color = kCyan;
        title_color = kText;
        badge_bg = 0x0a1d28;
        badge_border = kCyan;
        badge_color = kCyan;
    } else if (tone == CardTone::On) {
        card_bg = 0x0e3542;
        card_border = kCyan;
        icon_color = 0xe4fcff;
        title_color = 0xf2fdff;
        badge_bg = kCyan;
        badge_border = kCyan;
        badge_color = kInk;
    } else if (tone == CardTone::Transition) {
        if (ui.transition_flash_phase) {
            card_bg = 0x15566a;
            card_border = 0xc6fbff;
            icon_color = 0xffffff;
            title_color = 0xffffff;
            badge_bg = 0xc6fbff;
            badge_border = 0xffffff;
            badge_color = kInk;
        } else {
            card_bg = 0x092532;
            card_border = 0x347e91;
            icon_color = kCyan;
            title_color = 0xa5dce8;
            badge_bg = 0x08202b;
            badge_border = kCyan;
            badge_color = kCyan;
        }
    }

    set_box_style(control.card, card_bg, card_border, 13, 1);
    control.icon_color = icon_color;
    set_label_color(control.name_cn, title_color);
    set_box_style(control.badge, badge_bg, badge_border, 7, 1);
    set_label_color(control.badge_text, badge_color);
    set_label_text(control.badge_text, state);
    if (control.badge_sub != nullptr) {
        set_label_color(control.badge_sub, tone == CardTone::Off ? kDim
                                                               : (substate != nullptr &&
                                                                          strcmp(substate, "UNLOCKED") == 0
                                                                      ? kAmber
                                                                      : kGreen));
        set_label_text(control.badge_sub, substate != nullptr ? substate : "");
    }
    lv_obj_invalidate(control.card);
}

void render_annunciators()
{
    int active_count = 0;
    bool has_major = false;
    for (int index = 0; index < 10; ++index) {
        AlertPaint paint = alert_paint(ui.alerts[index].state, ui.alert_flash_phase);
        set_label_color(ui.alert_labels[index], paint.text);
        lv_obj_invalidate(ui.alert_objects[index]);
        AnnunciatorState state = static_cast<AnnunciatorState>(ui.alerts[index].state);
        if (state == AnnunciatorState::MinorFlashing ||
            state == AnnunciatorState::MinorOn ||
            state == AnnunciatorState::MajorFlashing ||
            state == AnnunciatorState::MajorOn) {
            ++active_count;
        }
        if (state == AnnunciatorState::MajorFlashing ||
            state == AnnunciatorState::MajorOn) {
            has_major = true;
        }
    }
    char count[24];
    snprintf(count, sizeof(count), "%d ACTIVE", active_count);
    set_label_text(ui.alert_count, count);
    set_label_color(ui.alert_count,
                    active_count == 0 ? kMuted : (has_major ? kRed : kAmber));
}

void render_connection()
{
    const Connection connection = static_cast<Connection>(ui.state.connection);
    const char *text = "OFFLINE";
    uint32_t led = kRed;
    uint32_t border = 0x4d2029;
    uint32_t label_color = 0xff7183;
    if (connection == Connection::Live) {
        text = "LIVE";
        led = kGreen;
        border = 0x244a42;
        label_color = kGreen;
    } else if (connection == Connection::Mock) {
        text = "MOCK DATA";
        led = kCyan;
        border = 0x244a58;
        label_color = kCyan;
    } else if (connection == Connection::Connecting) {
        text = "CONNECTING";
        led = kAmber;
        border = 0x4c3c20;
        label_color = kAmber;
    }
    set_label_text(ui.connection_label, text);
    set_label_color(ui.connection_label, label_color);
    set_box_style(ui.connection_box, 0x08141d, border, 15, 1);
    lv_obj_set_style_bg_color(ui.connection_dot, color(led), 0);
    lv_obj_set_style_shadow_color(ui.connection_dot, color(led), 0);
}

void render_mode_buttons()
{
    const bool ship = ui.view == View::Ship;
    set_box_style(ui.ship_mode, ship ? kCyan : kPanelRaised,
                  ship ? kCyan : kLine, 8, 1);
    set_box_style(ui.walk_mode, ship ? kPanelRaised : kCyan,
                  ship ? kLine : kCyan, 8, 1);
    set_label_color(ui.ship_mode_label, ship ? kInk : kMuted);
    set_label_color(ui.walk_mode_label, ship ? kMuted : kInk);
    set_label_text(ui.page_title, ship ? "SHIP" : "WALK");
    set_hidden(ui.ship_view, !ship);
    set_hidden(ui.walk_view, ship);
}

void render_ship()
{
    const uint8_t raw_faces = ui.state.shield_faces;
    const uint8_t faces = raw_faces >= 1 && raw_faces <= 4 ? raw_faces : 0;
    ui.shield.faces = faces;
    for (int index = 0; index < 4; ++index) {
        ui.shield.values[index] = ui.state.shield_values[index];
    }
    ui.shield.hull = ui.state.hull;

    char faces_text[24];
    if (faces == 1) {
        snprintf(faces_text, sizeof(faces_text), "BUBBLE");
    } else if (faces > 1) {
        snprintf(faces_text, sizeof(faces_text), "%u FACES", faces);
    } else {
        snprintf(faces_text, sizeof(faces_text), "-- FACES");
    }
    set_label_text(ui.shield_mode, faces_text);

    if (faces == 1) {
        for (int index = 0; index < 4; ++index) {
            set_hidden(ui.shield_label_box[index], true);
        }
        set_hidden(ui.shield_overall_box, false);
        uint8_t value = ui.state.shield_values[0];
        if (is_known_percent(value)) {
            char text[12];
            snprintf(text, sizeof(text), "%u%%", value);
            set_label_text(ui.shield_overall_value, text);
            lv_obj_set_style_text_color(ui.shield_overall_value, shield_color(value), 0);
        } else {
            set_label_text(ui.shield_overall_value, "--");
            set_label_color(ui.shield_overall_value, kMuted);
        }
    } else {
        set_hidden(ui.shield_overall_box, true);
        for (int index = 0; index < 4; ++index) {
            const bool visible = faces > 1 && index < faces;
            set_hidden(ui.shield_label_box[index], !visible);
            if (!visible) {
                continue;
            }
            uint8_t value = ui.state.shield_values[index];
            if (is_known_percent(value)) {
                char text[12];
                snprintf(text, sizeof(text), "%u%%", value);
                set_label_text(ui.shield_label_value[index], text);
                lv_obj_set_style_text_color(
                    ui.shield_label_value[index], shield_color(value), 0);
            } else {
                set_label_text(ui.shield_label_value[index], "--");
                set_label_color(ui.shield_label_value[index], kMuted);
            }
        }
    }
    if (is_known_percent(ui.state.hull)) {
        char text[12];
        snprintf(text, sizeof(text), "%u%%", ui.state.hull);
        set_label_text(ui.hull_value, text);
        lv_obj_set_style_text_color(ui.hull_value, shield_color(ui.state.hull), 0);
    } else {
        set_label_text(ui.hull_value, "--");
        set_label_color(ui.hull_value, kMuted);
    }
    lv_obj_invalidate(ui.shield_canvas);

    for (int index = 0; index < 10; ++index) {
        ui.alerts[index].state = ui.state.annunciators[index];
    }
    render_annunciators();

    const uint8_t gear = display_gear(ui.gear_process, ui.state.gear);
    switch (static_cast<Gear>(gear)) {
        case Gear::Deployed:
            set_card_tone(ui.cards[0], CardTone::On, gear_name(gear));
            break;
        case Gear::Retracted:
            set_card_tone(ui.cards[0], CardTone::Off, gear_name(gear));
            break;
        case Gear::Deploying:
        case Gear::Retracting:
            set_card_tone(ui.cards[0], CardTone::Transition, gear_name(gear));
            break;
        default:
            set_card_tone(ui.cards[0], CardTone::Off, gear_name(gear));
            break;
    }

    if (ui.state.lights <= 1) {
        set_card_tone(ui.cards[1], ui.state.lights ? CardTone::On : CardTone::Off,
                      ui.state.lights ? "ON" : "OFF");
    } else {
        set_card_tone(ui.cards[1], CardTone::Off, "--");
    }
    if (ui.state.coupled <= 1) {
        set_card_tone(ui.cards[2], ui.state.coupled ? CardTone::On : CardTone::Off,
                      ui.state.coupled ? "ON" : "OFF");
    } else {
        set_card_tone(ui.cards[2], CardTone::Off, "--");
    }
    if (ui.state.cruise <= 1) {
        set_card_tone(ui.cards[3], ui.state.cruise ? CardTone::On : CardTone::Off,
                      ui.state.cruise ? "ON" : "OFF");
    } else {
        set_card_tone(ui.cards[3], CardTone::Off, "--");
    }

    const uint8_t door = display_door(ui.door_process, ui.state.door_open);
    const char *door_sub = ui.state.door_lock == 1 ? "LOCKED"
                           : ui.state.door_lock == 0 ? "UNLOCKED"
                                                     : "--";
    if (ui.door_process.active) {
        set_card_tone(ui.cards[4], CardTone::Transition, door > 0 ? "OPENING" : "CLOSING",
                      door_sub);
    } else if (door == 1) {
        set_card_tone(ui.cards[4], CardTone::On, "OPEN", door_sub);
    } else if (door == 0) {
        set_card_tone(ui.cards[4], CardTone::Off, "CLOSED", door_sub);
    } else {
        set_card_tone(ui.cards[4], CardTone::Off, "--", door_sub);
    }

    const uint8_t mode = ui.state.operator_mode;
    const uint8_t quantum = display_quantum(ui.quantum_process, ui.state.quantum);
    switch (static_cast<Quantum>(quantum)) {
        case Quantum::Traveling:
            set_card_tone(ui.cards[5], CardTone::On, "TRAVELING");
            break;
        case Quantum::Aligning:
        case Quantum::Cooldown:
            set_card_tone(ui.cards[5], CardTone::Transition, quantum_name(quantum));
            break;
        case Quantum::Off:
            set_card_tone(ui.cards[5], CardTone::Off, "OFF");
            break;
        case Quantum::Ready:
            set_card_tone(ui.cards[5], CardTone::On, quantum_name(quantum));
            break;
        case Quantum::Idle:
            set_card_tone(ui.cards[5], CardTone::Neutral, quantum_name(quantum));
            break;
        default:
            set_card_tone(ui.cards[5], CardTone::Off, "--");
            break;
    }

    const bool missile = mode == static_cast<uint8_t>(OperatorMode::Missile);
    set_card_tone(ui.cards[6], missile ? CardTone::On : CardTone::Off,
                  missile ? "ON" : "OFF");
    const bool mining = mode == static_cast<uint8_t>(OperatorMode::Mining);
    const bool salvage = mode == static_cast<uint8_t>(OperatorMode::Salvage);
    set_card_tone(ui.cards[7], (mining || salvage) ? CardTone::On : CardTone::Off,
                  mining ? "MINING" : salvage ? "SALVAGE" : "OFF");
    const bool atc_feedback =
        ui.atc_feedback_until != 0 &&
        static_cast<int32_t>(ui.atc_feedback_until - lv_tick_get()) > 0;
    set_card_tone(ui.cards[8],
                  atc_feedback ? CardTone::On : CardTone::Neutral,
                  atc_feedback ? "REQUESTED" : "ATC");

    for (int index = 0; index < 4; ++index) {
        const bool on = (ui.state.power_bits & (1U << index)) != 0;
        set_card_tone(ui.power[index], on ? CardTone::On : CardTone::Off,
                      on ? "ON" : "OFF");
        lv_obj_set_style_bg_color(ui.power[index].icon, color(on ? kCyan : 0x263b48), 0);
        lv_obj_set_style_shadow_width(ui.power[index].icon, on ? 8 : 0, 0);
        lv_obj_set_style_shadow_color(ui.power[index].icon, color(kCyan), 0);
    }
}

uint32_t vitals_state_color(bool known, int health, int oxygen, int hunger, int thirst)
{
    if (!known) {
        return kMuted;
    }
    if (health >= 0 && health < 30) return kRed;
    if (oxygen >= 0 && oxygen < 20) return kRed;
    if (thirst >= 0 && thirst < 20) return kRed;
    if (hunger >= 0 && hunger < 15) return kRed;
    if ((health >= 0 && health < 60) || (oxygen >= 0 && oxygen < 40) ||
        (hunger >= 0 && hunger < 35) || (thirst >= 0 && thirst < 30)) {
        return kAmber;
    }
    return kGreen;
}

void render_walk()
{
    char text[160];
    int health = is_known_percent(ui.state.health) ? ui.state.health : -1;
    int oxygen = is_known_percent(ui.state.oxygen) ? ui.state.oxygen : -1;
    int hunger = is_known_percent(ui.state.hunger) ? ui.state.hunger : -1;
    int thirst = is_known_percent(ui.state.thirst) ? ui.state.thirst : -1;
    const uint8_t raw_values[4] = {
        ui.state.health, ui.state.oxygen, ui.state.hunger, ui.state.thirst};
    for (int index = 0; index < 4; ++index) {
        ui.vitals[index].value = raw_values[index];
        if (is_known_percent(raw_values[index])) {
            snprintf(text, sizeof(text), "%u%%", raw_values[index]);
            set_label_text(ui.vital_values[index], text);
            lv_obj_set_style_text_color(ui.vital_values[index],
                                        shield_color(raw_values[index]), 0);
        } else {
            set_label_text(ui.vital_values[index], "--");
            set_label_color(ui.vital_values[index], kMuted);
        }
        lv_obj_invalidate(ui.vital_objects[index]);
    }
    const bool any_vital = health >= 0 || oxygen >= 0 || hunger >= 0 || thirst >= 0;
    const uint32_t vital_color =
        vitals_state_color(any_vital, health, oxygen, hunger, thirst);
    set_label_text(ui.vitals_summary,
                   !any_vital ? "NO DATA"
                              : vital_color == kRed ? "CRITICAL"
                                                    : vital_color == kAmber ? "CAUTION" : "STABLE");
    set_label_color(ui.vitals_summary, vital_color);

    format_temperature(ui.state.body_temperature_dc, text, sizeof(text));
    set_label_text(ui.env_values[0], text);
    set_label_color(ui.env_values[0],
                    ui.state.body_temperature_dc != INT16_MIN &&
                            (ui.state.body_temperature_dc < 350 ||
                             ui.state.body_temperature_dc > 380)
                        ? kAmber
                        : kText);
    format_temperature(ui.state.external_temperature_dc, text, sizeof(text));
    set_label_text(ui.env_values[1], text);
    set_label_color(ui.env_values[1],
                    ui.state.external_temperature_dc != INT16_MIN &&
                            (ui.state.external_temperature_dc <= -200 ||
                             ui.state.external_temperature_dc >= 500)
                        ? kAmber
                        : kText);
    if (ui.state.breathable <= 1) {
        set_label_text(ui.env_values[2], ui.state.breathable ? "BREATHABLE" : "SUIT ONLY");
        set_label_color(ui.env_values[2], ui.state.breathable ? kGreen : kAmber);
    } else {
        set_label_text(ui.env_values[2], "--");
        set_label_color(ui.env_values[2], kMuted);
    }
    if (ui.state.gravity_mg == INT32_MIN) {
        set_label_text(ui.env_values[3], "--");
        set_label_color(ui.env_values[3], kMuted);
    } else {
        format_balance(ui.state.gravity_mg, text, sizeof(text));
        set_label_text(ui.env_values[3], text);
        set_label_color(ui.env_values[3], ui.state.gravity_mg <= 50 ? kAmber : kText);
    }
    if (ui.state.pressure_ma == INT32_MIN) {
        set_label_text(ui.env_values[4], "--");
        set_label_color(ui.env_values[4], kMuted);
    } else {
        format_pressure(ui.state.pressure_ma, text, sizeof(text));
        set_label_text(ui.env_values[4], text);
        set_label_color(ui.env_values[4], ui.state.pressure_ma <= 50 ? kAmber : kText);
    }
    if (ui.state.radiation_milli == INT32_MIN) {
        set_label_text(ui.env_values[5], "--");
        set_label_color(ui.env_values[5], kMuted);
    } else {
        format_scaled(ui.state.radiation_milli, "", text, sizeof(text));
        set_label_text(ui.env_values[5], text);
        set_label_color(ui.env_values[5], ui.state.radiation_milli > 0 ? kAmber : kGreen);
    }
    const bool env_known = ui.state.body_temperature_dc != INT16_MIN ||
                           ui.state.external_temperature_dc != INT16_MIN ||
                           ui.state.breathable <= 1 || ui.state.gravity_mg != INT32_MIN ||
                           ui.state.pressure_ma != INT32_MIN ||
                           ui.state.radiation_milli != INT32_MIN;
    const bool env_caution =
        ui.state.breathable == 0 ||
        (ui.state.gravity_mg != INT32_MIN && ui.state.gravity_mg <= 50) ||
        (ui.state.pressure_ma != INT32_MIN && ui.state.pressure_ma <= 50) ||
        (ui.state.radiation_milli != INT32_MIN && ui.state.radiation_milli > 0) ||
        (ui.state.external_temperature_dc != INT16_MIN &&
         (ui.state.external_temperature_dc <= -1000 ||
          ui.state.external_temperature_dc >= 500));
    set_label_text(ui.environment_status,
                   !env_known ? "NO DATA" : env_caution ? "CAUTION" : "NOMINAL");
    set_label_color(ui.environment_status,
                    !env_known ? kMuted : env_caution ? kAmber : kGreen);

    set_label_text(ui.player_name, ui.state.player_name);
    if (ui.state.crime_known) {
        snprintf(text, sizeof(text), "CRIME STAT %d", ui.state.crime_stat);
        set_label_text(ui.crime_status, text);
        set_label_color(ui.crime_status, ui.state.crime_stat > 0 ? kRed : kGreen);
    } else {
        set_label_text(ui.crime_status, "CRIME STAT --");
        set_label_color(ui.crime_status, kMuted);
    }
    if (ui.state.uec_known) {
        format_uec(ui.state.uec_balance, text, sizeof(text));
        set_label_text(ui.uec_value, text);
    } else {
        set_label_text(ui.uec_value, "--");
    }

    char locomotion[16];
    snprintf(locomotion, sizeof(locomotion), "%s", ui.state.locomotion);
    for (size_t index = 0; locomotion[index] != '\0'; ++index) {
        if (locomotion[index] == '_') {
            locomotion[index] = ' ';
        }
    }
    set_label_text(ui.walk_mode_badge, locomotion);
    set_label_text(ui.locomotion_label, locomotion);
    const bool on_foot = strcmp(ui.state.locomotion, "ON_FOOT") == 0;
    const bool eva = strcmp(ui.state.locomotion, "EVA") == 0;
    const bool seated = strcmp(ui.state.locomotion, "SEATED") == 0;
    const uint32_t locomotion_color = eva ? kAmber : (on_foot ? kCyan : (seated ? kGreen : kMuted));
    set_label_color(ui.walk_mode_badge, locomotion_color);
    set_label_color(ui.locomotion_label, locomotion_color);
    set_box_style(ui.locomotion_chip, 0x0a1d28, locomotion_color, 7, 1);

    static const char *intoxication_names[4] = {
        "SOBER", "MILD", "INTOXICATED", "OVERDOSE"};
    uint32_t intoxication_color = kMuted;
    const char *intoxication_text = "UNKNOWN";
    if (ui.state.intoxication <= 3) {
        intoxication_text = intoxication_names[ui.state.intoxication];
        intoxication_color = ui.state.intoxication == 0
                                 ? kGreen
                                 : (ui.state.intoxication == 1 ? kAmber : kRed);
    }
    set_label_text(ui.intoxication_label, intoxication_text);
    set_label_color(ui.intoxication_label, intoxication_color);
    set_box_style(ui.intoxication_chip, 0x0a1d28, intoxication_color, 7, 1);

    set_label_text(ui.location_parents, ui.state.location_parents);
    set_label_text(ui.location_primary, ui.state.location_primary);
    const int levels = strcmp(ui.state.location_parents, "—") == 0 ? 1 : 2;
    snprintf(text, sizeof(text), "%d LEVEL%s", levels, levels == 1 ? "" : "S");
    set_label_text(ui.location_levels, text);
    set_label_text(ui.jurisdiction_value, ui.state.jurisdiction);
    if (ui.state.armistice <= 1) {
        set_label_text(ui.armistice_value, ui.state.armistice ? "YES" : "NO");
        set_label_color(ui.armistice_value, ui.state.armistice ? kGreen : kMuted);
        lv_obj_set_style_bg_color(ui.armistice_led,
                                  color(ui.state.armistice ? kGreen : 0x263b48), 0);
        lv_obj_set_style_shadow_width(ui.armistice_led, ui.state.armistice ? 7 : 0, 0);
        lv_obj_set_style_shadow_color(ui.armistice_led, color(kGreen), 0);
    } else {
        set_label_text(ui.armistice_value, "--");
        set_label_color(ui.armistice_value, kMuted);
        lv_obj_set_style_bg_color(ui.armistice_led, color(0x263b48), 0);
        lv_obj_set_style_shadow_width(ui.armistice_led, 0, 0);
    }

    if (ui.state.contract_known == 0) {
        set_hidden(ui.contract_empty, false);
        set_hidden(ui.contract_details, true);
        set_label_text(ui.contract_status, "NONE");
        set_label_color(ui.contract_status, kMuted);
    } else {
        set_hidden(ui.contract_empty, true);
        set_hidden(ui.contract_details, false);
        const bool pending = ui.state.contract_pending != 0 || ui.state.contract_known == 2;
        set_label_text(ui.contract_status, pending ? "SYNCING" : "ACTIVE");
        set_label_color(ui.contract_status, pending ? kAmber : kGreen);
        set_label_text(ui.contract_title, ui.state.contract_title);
        set_label_text(ui.contract_giver, ui.state.contract_giver);
        set_label_text(ui.contract_objective, ui.state.contract_objective);
        snprintf(text, sizeof(text), "%u / %u", ui.state.contract_completed,
                 ui.state.contract_total);
        set_label_text(ui.contract_progress_label, text);
        int progress = 0;
        if (ui.state.contract_total > 0) {
            progress = static_cast<int>(
                (100U * ui.state.contract_completed) / ui.state.contract_total);
            if (progress > 100) {
                progress = 100;
            }
        }
        lv_bar_set_value(ui.contract_bar, progress, LV_ANIM_OFF);
    }
}

void render_all()
{
    render_mode_buttons();
    render_connection();
    render_ship();
    render_walk();
}

void show_view(View view)
{
    ui.view = view;
    render_mode_buttons();
}

void mode_button_cb(lv_event_t *event)
{
    const intptr_t value = reinterpret_cast<intptr_t>(lv_event_get_user_data(event));
    show_view(value == 1 ? View::Walk : View::Ship);
}

void apply_action(Action action)
{
    const uint32_t now = lv_tick_get();
    if (action == Action::RequestHangar) {
        ui.atc_feedback_until = now + 1400;
    }
    if (action == Action::GearToggle) {
        uint8_t baseline = display_gear(ui.gear_process, ui.state.gear);
        if (baseline == static_cast<uint8_t>(Gear::Deployed)) {
            start_process(ui.gear_process, baseline,
                          static_cast<uint8_t>(Gear::Retracting),
                          static_cast<uint8_t>(Gear::Retracted), now);
        } else if (baseline == static_cast<uint8_t>(Gear::Retracted)) {
            start_process(ui.gear_process, baseline,
                          static_cast<uint8_t>(Gear::Deploying),
                          static_cast<uint8_t>(Gear::Deployed), now);
        }
    } else if (action == Action::DoorToggle) {
        uint8_t baseline = display_door(ui.door_process, ui.state.door_open);
        if (baseline == 1 || baseline == 0) {
            uint8_t target = baseline == 1 ? 0 : 1;
            start_process(ui.door_process, baseline, target, target, now);
        }
    } else if (action == Action::QuantumToggle) {
        uint8_t baseline = display_quantum(ui.quantum_process, ui.state.quantum);
        if (baseline == static_cast<uint8_t>(Quantum::Traveling)) {
            start_process(ui.quantum_process, baseline,
                          static_cast<uint8_t>(Quantum::Cooldown),
                          static_cast<uint8_t>(Quantum::Ready), now);
        } else if (baseline == static_cast<uint8_t>(Quantum::Ready)) {
            start_process(ui.quantum_process, baseline,
                          static_cast<uint8_t>(Quantum::Aligning),
                          static_cast<uint8_t>(Quantum::Traveling), now);
        } else if (baseline == static_cast<uint8_t>(Quantum::Idle)) {
            start_process(ui.quantum_process, baseline,
                          static_cast<uint8_t>(Quantum::Aligning),
                          static_cast<uint8_t>(Quantum::Ready), now);
        }
    }
    if (ui.callback != nullptr) {
        ui.callback(action, ui.user_data);
    }
    render_ship();
}

void control_click_cb(lv_event_t *event)
{
    ControlCard *control = static_cast<ControlCard *>(lv_event_get_user_data(event));
    apply_action(control->action);
}

void animation_timer_cb(lv_timer_t *)
{
    const uint32_t now = lv_tick_get();
    bool need_ship_render = false;
    const bool new_alert_phase = ((now / kAlertFlashPeriodMs) & 1U) != 0;
    if (new_alert_phase != ui.alert_flash_phase) {
        ui.alert_flash_phase = new_alert_phase;
        if (ui.view == View::Ship) {
            render_annunciators();
            need_ship_render = true;
        }
    }
    const bool new_transition_phase =
        ((now / kTransitionFlashPeriodMs) & 1U) != 0;
    if (new_transition_phase != ui.transition_flash_phase) {
        ui.transition_flash_phase = new_transition_phase;
        if (ui.view == View::Ship) {
            need_ship_render = true;
        }
    }

    const bool gear_before = ui.gear_process.active;
    const bool door_before = ui.door_process.active;
    const bool quantum_before = ui.quantum_process.active;
    settle_expired(ui.gear_process, now);
    settle_expired(ui.door_process, now);
    settle_expired(ui.quantum_process, now);
    if (ui.atc_feedback_until != 0 &&
        static_cast<int32_t>(now - ui.atc_feedback_until) >= 0) {
        ui.atc_feedback_until = 0;
        need_ship_render = true;
    }
    if (gear_before != ui.gear_process.active ||
        door_before != ui.door_process.active ||
        quantum_before != ui.quantum_process.active) {
        need_ship_render = true;
    }
    if (need_ship_render && ui.view == View::Ship) {
        render_ship();
    }
}

ControlCard create_control_card(lv_obj_t *parent, Action action, const char *icon,
                                const char *name_cn,
                                lv_coord_t x, lv_coord_t y, lv_coord_t width,
                                lv_coord_t height, bool door_badge = false,
                                bool power_button = false)
{
    ControlCard control;
    control.action = action;
    control.card = make_box(parent, x, y, width, height, kPanelRaised, kLine, 13, 1);
    lv_obj_add_flag(control.card, LV_OBJ_FLAG_CLICKABLE);
    lv_obj_set_style_bg_color(control.card, color(kPanelRaised), LV_STATE_PRESSED);
    lv_obj_set_style_border_color(control.card, color(kCyan), LV_STATE_PRESSED);

    if (power_button) {
        control.icon = make_box(control.card, 12, 26, 9, 9, kTrack, 0x395463, 4, 1);
        control.name_cn = make_label(control.card, name_cn, sans(), kText, 28,
                                     (height - 18) / 2, 58, 18);
        control.badge = make_box(control.card, width - 43, 18, 35, 25, 0x060f16,
                                 kLineDim, 6, 1);
        control.badge_text =
            make_centered_label(control.badge, "OFF", mono12(), kDim, 35);
        control.badge_sub = nullptr;
    } else {
        control.icon = nullptr;
        control.name_cn = make_label(control.card, name_cn, sans(), kText, 48,
                                     (height - 20) / 2,
                                     width - 48 - 86, 20);
        if (door_badge) {
            control.badge = make_box(control.card, width - 86, 20, 76, 42, 0x0a1d28,
                                     kCyan, 7, 1);
            control.badge_text = make_label(control.badge, "--", mono12(), kCyan, 0, 7,
                                            76, 14, LV_TEXT_ALIGN_CENTER);
            control.badge_sub = make_label(control.badge, "--", mono12(), kGreen, 0, 22,
                                           76, 14, LV_TEXT_ALIGN_CENTER);
        } else {
            control.badge = make_box(control.card, width - 86, height / 2 - 14, 76, 28,
                                     0x0a1d28, kCyan, 7, 1);
            control.badge_text =
                make_centered_label(control.badge, "--", mono12(), kCyan, 76);
            control.badge_sub = nullptr;
        }
    }
    return control;
}

void bind_control(ControlCard *control)
{
    lv_obj_add_event_cb(control->card, control_click_cb, LV_EVENT_CLICKED, control);
    if (control->icon == nullptr) {
        lv_obj_add_event_cb(control->card, draw_control_icon, LV_EVENT_DRAW_MAIN, control);
    }
}

void build_topbar()
{
    ui.topbar = make_box(ui.root, 12, 8, 1000, 54, kPanel, kLine, 14, 1);
    make_box(ui.topbar, 16, 9, 36, 36, kCyan, kCyan, 10, 0);
    make_label(ui.topbar, "SC", mono16(), kInk, 16, 18, 36, 18, LV_TEXT_ALIGN_CENTER);
    make_label(ui.topbar, "SC PAD / TELEMETRY PROTOTYPE", mono12(), kCyan,
               64, 8, 310, 15);
    ui.page_title = make_label(ui.topbar, "SHIP", mono20(), kText, 64, 21, 180, 26);

    ui.ship_mode = make_box(ui.topbar, 720, 10, 64, 34, kCyan, kCyan, 8, 1);
    lv_obj_add_flag(ui.ship_mode, LV_OBJ_FLAG_CLICKABLE);
    ui.ship_mode_label =
        make_centered_label(ui.ship_mode, "SHIP", mono12(), kInk, 64);
    lv_obj_add_event_cb(ui.ship_mode, mode_button_cb, LV_EVENT_CLICKED,
                        reinterpret_cast<void *>(static_cast<intptr_t>(0)));

    ui.walk_mode = make_box(ui.topbar, 790, 10, 64, 34, kPanelRaised, kLine, 8, 1);
    lv_obj_add_flag(ui.walk_mode, LV_OBJ_FLAG_CLICKABLE);
    ui.walk_mode_label =
        make_centered_label(ui.walk_mode, "WALK", mono12(), kMuted, 64);
    lv_obj_add_event_cb(ui.walk_mode, mode_button_cb, LV_EVENT_CLICKED,
                        reinterpret_cast<void *>(static_cast<intptr_t>(1)));

    ui.connection_box = make_box(ui.topbar, 884, 12, 102, 30, 0x08141d, kLine, 15, 1);
    ui.connection_dot = make_box(ui.connection_box, 11, 10, 9, 9, kRed, kRed, 4, 0);
    lv_obj_set_style_shadow_width(ui.connection_dot, 6, 0);
    ui.connection_label =
        make_label(ui.connection_box, "OFFLINE", mono12(), kRed, 27, 8, 70, 15);
}

void build_ship_view()
{
    ui.ship_view = make_object(ui.root, 12, 70, 1000, 520);
    lv_obj_t *status = make_box(ui.ship_view, 0, 0, 496, 520, kPanel, kLine, 14, 1);
    make_label(status, "飞船状态", sans(), kCyan, 14, 6, 82, 20);
    ui.shield_mode = make_label(status, "-- FACES", mono12(), kMuted, 378, 9, 104, 15,
                                LV_TEXT_ALIGN_RIGHT);
    make_box(status, 0, 32, 496, 1, kLine, kLine, 0, 0);

    ui.shield_canvas = make_object(status, 0, 33, 496, 309);
    lv_obj_set_style_bg_opa(ui.shield_canvas, LV_OPA_TRANSP, 0);
    lv_obj_add_event_cb(ui.shield_canvas, draw_shield, LV_EVENT_DRAW_MAIN, nullptr);

    const char *segment_captions[4] = {"FRONT", "BACK", "LEFT", "RIGHT"};
    const lv_coord_t segment_x[4] = {178, 178, 50, 342};
    const lv_coord_t segment_y[4] = {16, 247, 126, 126};
    const lv_coord_t segment_w[4] = {140, 140, 104, 104};
    const lv_text_align_t segment_align[4] = {
        LV_TEXT_ALIGN_CENTER, LV_TEXT_ALIGN_CENTER, LV_TEXT_ALIGN_RIGHT, LV_TEXT_ALIGN_LEFT};
    for (int index = 0; index < 4; ++index) {
        lv_obj_t *box =
            make_object(ui.shield_canvas, segment_x[index], segment_y[index],
                        segment_w[index], 42);
        ui.shield_label_box[index] = box;
        make_label(box, segment_captions[index], mono12(), kMuted, 0, 0,
                   segment_w[index], 14, segment_align[index]);
        ui.shield_label_value[index] =
            make_label(box, "--", mono20(), kMuted, 0, 15, segment_w[index], 25,
                       segment_align[index]);
    }
    ui.shield_overall_box = make_object(ui.shield_canvas, 178, 252, 140, 42);
    make_label(ui.shield_overall_box, "OVERALL", mono12(), kMuted, 0, 0, 140, 14,
               LV_TEXT_ALIGN_CENTER);
    ui.shield_overall_value =
        make_label(ui.shield_overall_box, "--", mono20(), kMuted, 0, 15, 140, 25,
                   LV_TEXT_ALIGN_CENTER);

    make_label(ui.shield_canvas, "船体", sans(), kMuted, 188, 118, 120, 18,
               LV_TEXT_ALIGN_CENTER);
    ui.hull_value =
        make_label(ui.shield_canvas, "--", mono26_bold(), kMuted, 188, 139, 120, 29,
                   LV_TEXT_ALIGN_CENTER);

    make_label(status, "告警", sans(), kCyan, 14, 347, 46, 20);
    ui.alert_count = make_label(status, "0 ACTIVE", mono12(), kMuted, 376, 351, 106, 15,
                                LV_TEXT_ALIGN_RIGHT);

    const char *alert_names[10] = {
        "电源", "武器", "推进", "护盾", "冷却", "量子", "雷达", "近距", "命中", "导弹"};
    constexpr lv_coord_t kAlertWidth = 68;
    constexpr lv_coord_t kAlertHeight = 56;
    constexpr lv_coord_t kAlertGapX = 10;
    constexpr lv_coord_t kAlertGapY = 8;
    constexpr lv_coord_t kAlertColumns = 5;
    constexpr lv_coord_t kAlertGridWidth =
        kAlertColumns * kAlertWidth + (kAlertColumns - 1) * kAlertGapX;
    const lv_coord_t grid_x = (496 - kAlertGridWidth) / 2;
    const lv_coord_t grid_y = 388;
    for (int index = 0; index < 10; ++index) {
        const int column = index % kAlertColumns;
        const int row = index / kAlertColumns;
        lv_obj_t *button =
            make_object(status,
                        grid_x + column * (kAlertWidth + kAlertGapX),
                        grid_y + row * (kAlertHeight + kAlertGapY),
                        kAlertWidth, kAlertHeight);
        ui.alert_objects[index] = button;
        ui.alert_labels[index] =
            make_label(button, alert_names[index], sans(), kDim, 0, 18,
                       kAlertWidth, 20,
                       LV_TEXT_ALIGN_CENTER);
        lv_obj_add_event_cb(button, draw_alert_button, LV_EVENT_DRAW_MAIN,
                            &ui.alerts[index]);
    }

    lv_obj_t *controls = make_object(ui.ship_view, 506, 0, 494, 520);
    const char *names_cn[9] = {
        "起落架", "灯光", "耦合", "定速巡航", "舱门", "量子", "导弹", "采矿 / 打捞", "请求机库"};
    const Action actions[9] = {
        Action::GearToggle, Action::LightsToggle, Action::CoupledToggle,
        Action::CruiseToggle, Action::DoorToggle, Action::QuantumToggle,
        Action::MissileMode, Action::ExtractionMode, Action::RequestHangar};
    for (int index = 0; index < 8; ++index) {
        const int row = index / 2;
        const int column = index % 2;
        ui.cards[index] =
            create_control_card(controls, actions[index], "", names_cn[index],
                                column * 250, row * 90, 244, 82,
                                index == 4, false);
    }
    ui.cards[8] =
        create_control_card(controls, actions[8], "", names_cn[8],
                            0, 360, 494, 82, false, false);
    for (int index = 0; index < 9; ++index) {
        bind_control(&ui.cards[index]);
    }

    const char *power_cn[4] = {"总电源", "护盾", "引擎", "武器"};
    const Action power_actions[4] = {
        Action::MasterPowerToggle, Action::ShieldPowerToggle,
        Action::EnginePowerToggle, Action::WeaponPowerToggle};
    for (int index = 0; index < 4; ++index) {
        ui.power[index] =
            create_control_card(controls, power_actions[index], "", power_cn[index],
                                index * 125, 450, 119, 62, false, true);
        bind_control(&ui.power[index]);
    }
}

void build_walk_view()
{
    ui.walk_view = make_object(ui.root, 12, 70, 1000, 520);
    lv_obj_t *status = make_box(ui.walk_view, 0, 0, 495, 520, kPanel, kLine, 14, 1);
    make_label(status, "角色状态", sans(), kCyan, 14, 6, 84, 20);
    ui.walk_mode_badge =
        make_label(status, "ON FOOT", mono12(), kCyan, 364, 9, 118, 15, LV_TEXT_ALIGN_RIGHT);
    make_box(status, 0, 32, 495, 1, kLine, kLine, 0, 0);
    make_label(status, "生命体征", sans(), kCyan, 14, 39, 84, 20);
    ui.vitals_summary =
        make_label(status, "STABLE", mono12(), kGreen, 334, 43, 148, 15, LV_TEXT_ALIGN_RIGHT);

    const char *vital_captions[4] = {"生命", "氧气", "饱食", "水分"};
    for (int index = 0; index < 4; ++index) {
        const lv_coord_t cell_x = 13 + index * 119;
        lv_obj_t *ring = make_object(status, cell_x, 80, 112, 112);
        lv_obj_add_event_cb(ring, draw_vital, LV_EVENT_DRAW_MAIN, &ui.vitals[index]);
        ui.vital_objects[index] = ring;
        ui.vital_values[index] =
            make_centered_label(ring, "--", mono20(), kMuted, 112);
        make_label(status, vital_captions[index], sans(), kText, cell_x - 3, 198, 118, 20,
                   LV_TEXT_ALIGN_CENTER);
    }

    make_box(status, 0, 260, 495, 1, kLine, kLine, 0, 0);
    make_label(status, "环境与体征", sans(), kCyan, 14, 267, 100, 20);
    ui.environment_status =
        make_label(status, "NOMINAL", mono12(), kGreen, 340, 271, 142, 15, LV_TEXT_ALIGN_RIGHT);

    const char *env_cn[6] = {"体温", "外部温度", "大气", "重力", "气压", "辐射"};
    for (int index = 0; index < 6; ++index) {
        const int column = index % 3;
        const int row = index / 3;
        lv_obj_t *cell =
            make_box(status, 12 + column * 159, 296 + row * 111, 151, 103,
                     kPanelRaised, kLine, 11, 1);
        make_label(cell, env_cn[index], sans(), kMuted, 10, 20, 131, 20);
        ui.env_values[index] =
            make_label(cell, "--", mono20(), kText, 10, 53, 131, 28);
    }

    lv_obj_t *identity = make_box(ui.walk_view, 505, 0, 495, 150, kPanel, kLine, 14, 1);
    make_label(identity, "身份与资产", sans(), kCyan, 14, 6, 100, 20);
    ui.crime_status =
        make_label(identity, "CRIME STAT --", mono12(), kMuted, 318, 9, 162, 15,
                   LV_TEXT_ALIGN_RIGHT);
    make_box(identity, 0, 32, 495, 1, kLine, kLine, 0, 0);
    make_label(identity, "角色", sans(), kMuted, 16, 42, 240, 18);
    ui.player_name = make_label(identity, "—", mono20(), kText, 16, 63, 250, 26);
    ui.locomotion_chip = make_box(identity, 16, 101, 100, 28, 0x0a1d28, kCyan, 7, 1);
    ui.locomotion_label =
        make_centered_label(ui.locomotion_chip, "UNKNOWN", mono12(), kCyan, 100);
    ui.intoxication_chip = make_box(identity, 122, 101, 112, 28, 0x0a1d28, kGreen, 7, 1);
    ui.intoxication_label =
        make_centered_label(ui.intoxication_chip, "SOBER", mono12(), kGreen, 112);
    make_box(identity, 290, 44, 1, 86, kLine, kLine, 0, 0);
    make_label(identity, "UEC 余额", sans(), kMuted, 308, 42, 172, 20);
    ui.uec_value = make_label(identity, "—", mono20(), kCyan, 308, 68, 172, 28);

    lv_obj_t *location = make_box(ui.walk_view, 505, 160, 495, 190, kPanel, kLine, 14, 1);
    make_label(location, "位置", sans(), kCyan, 14, 6, 56, 20);
    ui.location_levels =
        make_label(location, "--", mono12(), kMuted, 360, 9, 120, 15, LV_TEXT_ALIGN_RIGHT);
    make_box(location, 0, 32, 495, 1, kLine, kLine, 0, 0);
    ui.location_parents = make_label(location, "—", mono12(), kMuted, 16, 42, 463, 16);
    ui.location_primary = make_label(location, "LOCATION UNKNOWN", mono20(), kText,
                                     16, 60, 463, 27);
    lv_obj_t *jurisdiction =
        make_box(location, 16, 112, 221, 62, kPanelOff, kLine, 10, 1);
    make_label(jurisdiction, "司法辖区", sans(), kMuted, 10, 8, 201, 19);
    ui.jurisdiction_value = make_label(jurisdiction, "—", sans(), kText, 10, 34, 201, 20);
    lv_obj_t *armistice =
        make_box(location, 253, 112, 226, 62, kPanelOff, kLine, 10, 1);
    make_label(armistice, "停战区", sans(), kMuted, 10, 8, 206, 19);
    ui.armistice_led = make_box(armistice, 11, 42, 8, 8, 0x263b48, 0x395463, 4, 1);
    lv_obj_set_style_shadow_width(ui.armistice_led, 7, 0);
    lv_obj_set_style_shadow_color(ui.armistice_led, color(kGreen), 0);
    ui.armistice_value = make_label(armistice, "—", mono16(), kMuted, 27, 34, 180, 20);

    lv_obj_t *contract = make_box(ui.walk_view, 505, 360, 495, 160, kPanel, kLine, 14, 1);
    make_label(contract, "追踪合同", sans(), kCyan, 14, 6, 84, 20);
    ui.contract_status =
        make_label(contract, "NONE", mono12(), kMuted, 370, 9, 110, 15, LV_TEXT_ALIGN_RIGHT);
    make_box(contract, 0, 32, 495, 1, kLine, kLine, 0, 0);

    ui.contract_empty = make_object(contract, 0, 33, 495, 126);
    make_label(ui.contract_empty, "未追踪合同", sans(), 0x8fa8b5, 16, 38, 300, 20);
    ui.contract_details = make_object(contract, 0, 33, 495, 126);
    ui.contract_title = make_label(ui.contract_details, "—", sans(), kText, 16, 8, 360, 20);
    ui.contract_giver = make_label(ui.contract_details, "—", sans(), kCyan, 16, 32, 360, 19);
    lv_obj_t *progress_box =
        make_box(ui.contract_details, 397, 8, 82, 26, 0x0a1d28, 0x367d8c, 6, 1);
    ui.contract_progress_label =
        make_centered_label(progress_box, "0 / 0", mono12(), kCyan, 82);
    ui.contract_objective =
        make_label(ui.contract_details, "—", sans(), 0xb9ccd5, 16, 64, 463, 19);
    ui.contract_bar = lv_bar_create(ui.contract_details);
    lv_obj_set_pos(ui.contract_bar, 16, 98);
    lv_obj_set_size(ui.contract_bar, 463, 6);
    lv_bar_set_range(ui.contract_bar, 0, 100);
    lv_obj_set_style_bg_color(ui.contract_bar, color(kTrack), LV_PART_MAIN);
    lv_obj_set_style_bg_opa(ui.contract_bar, LV_OPA_COVER, LV_PART_MAIN);
    lv_obj_set_style_radius(ui.contract_bar, LV_RADIUS_CIRCLE, LV_PART_MAIN);
    lv_obj_set_style_bg_color(ui.contract_bar, color(kCyan), LV_PART_INDICATOR);
    lv_obj_set_style_bg_opa(ui.contract_bar, LV_OPA_COVER, LV_PART_INDICATOR);
    lv_obj_set_style_radius(ui.contract_bar, LV_RADIUS_CIRCLE, LV_PART_INDICATOR);
}

TerminalState initialState(TerminalState state)
{
    return state;
}

} // namespace

void create_terminal_ui(ActionCallback callback, void *user_data)
{
    initialize_terminal_fonts();
    ui = Ui();
    ui.callback = callback;
    ui.user_data = user_data;
    ui.state = TerminalState();
    ui.state.connection = static_cast<uint8_t>(Connection::Offline);

    ui.root = lv_scr_act();
    lv_obj_clean(ui.root);
    lv_obj_clear_flag(ui.root, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_bg_color(ui.root, color(kBg), 0);
    lv_obj_set_style_bg_opa(ui.root, LV_OPA_COVER, 0);
    lv_obj_set_style_pad_all(ui.root, 0, 0);

    build_topbar();
    build_ship_view();
    build_walk_view();
    if (animation_timer != nullptr) {
        lv_timer_del(animation_timer);
    }
    animation_timer = lv_timer_create(animation_timer_cb, 80, nullptr);
    render_all();
}

void update_terminal_ui(const TerminalState &state)
{
    const uint8_t previous_connection = ui.state.connection;
    ui.state = initialState(state);
    if (previous_connection == static_cast<uint8_t>(Connection::Offline) &&
        ui.state.connection != static_cast<uint8_t>(Connection::Offline)) {
        ui.gear_process = {};
        ui.door_process = {};
        ui.quantum_process = {};
    }
    reconcile_process(ui.gear_process, ui.state.gear);
    reconcile_process(ui.door_process, ui.state.door_open);
    reconcile_process(ui.quantum_process, ui.state.quantum);

    const bool connected =
        ui.state.connection == static_cast<uint8_t>(Connection::Live) ||
        ui.state.connection == static_cast<uint8_t>(Connection::Mock);
    if (connected) {
        const uint8_t suggested =
            ui.state.suggested_view <= static_cast<uint8_t>(View::Walk)
                ? ui.state.suggested_view
                : static_cast<uint8_t>(View::Ship);
        if (!ui.has_suggested_view || suggested != ui.last_suggested_view) {
            ui.view = suggested == static_cast<uint8_t>(View::Walk)
                          ? View::Walk
                          : View::Ship;
            ui.last_suggested_view = suggested;
            ui.has_suggested_view = true;
        }
    } else {
        ui.has_suggested_view = false;
    }
    render_all();
}

} // namespace terminal
} // namespace sc_pad
