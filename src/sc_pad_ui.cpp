#include "sc_pad_ui.h"

#include <initializer_list>

#include "lvgl.h"
#include "sc_pad_theme.h"
#include "sc_pad_neumorphic.h"

LV_FONT_DECLARE(sc_pad_font_source_han_22)
LV_FONT_DECLARE(sc_pad_font_jetbrains_mono_12)
LV_FONT_DECLARE(sc_pad_font_jetbrains_mono_16)
LV_FONT_DECLARE(sc_pad_font_jetbrains_mono_20)
// Elapsed readout inside the AFK master button: this is the only place the
// panel needs a genuinely large face, so it borrows LVGL's Montserrat.
LV_FONT_DECLARE(lv_font_montserrat_48)

namespace sc_pad {
namespace {

using namespace theme;

constexpr int kScreenWidth = 1024;
constexpr int kHeaderHeight = 64;
// The navigation occupies the full lower chin. Its controls are centered in
// this area, while the divider sits slightly below the action grid.
constexpr int kNavTop = 508;
constexpr int kNavHeight = 92;
constexpr int kActionCount = 12;

enum class ButtonBehavior {
    // A panel-local state changes immediately after the command is sent.
    LocalToggle,
    // Sends one command and returns to its idle presentation.
    Momentary,
    // Runs a visible process, then changes the panel-local state.
    ProcessAndToggle,
    // Runs a visible process but has no final local state (for example, ATC).
    Request,
};

enum class ProcessEffect {
    Pulse,
    Steady,
};

enum class PanelPage : uint8_t {
    Flight,
    Ship,
    Mining,
    AntiAfk,
    System,
};

struct ProcessSpec {
    uint16_t duration_ms;
    uint16_t update_interval_ms;
    ProcessEffect effect;
};

struct ActionSpec {
    Command command;
    const char *number;
    const char *inactive_label;
    const char *active_label;
    ButtonBehavior behavior;
    const ProcessSpec *process = nullptr;
    bool visible = true;
    bool initially_active = false;
};

// The visual layers are entirely inside a button's original bounds. They are
// shared by every full-size control page so the physical treatment stays
// consistent without moving labels or altering hit targets.
struct PhysicalButtonLayers {
    lv_obj_t *face = nullptr;
    lv_obj_t *leading_bevel = nullptr;
    lv_obj_t *trailing_bevel = nullptr;
    lv_obj_t *state_ring = nullptr;
};

struct ActionRuntime {
    const ActionSpec *spec = nullptr;
    lv_obj_t *button = nullptr;
    lv_obj_t *label = nullptr;
    PhysicalButtonLayers layers;
    lv_timer_t *timer = nullptr;
};

// This model outlives LVGL objects. Rebuilding the view for a new theme must
// never change the panel's local command state or discard an active process.
struct ActionState {
    bool active = false;
    bool processing = false;
    uint16_t process_elapsed_ms = 0;
    bool initialized = false;
};

struct NavigationRuntime {
    PanelPage page = PanelPage::Flight;
    bool available = false;
    lv_obj_t *button = nullptr;
};

struct ThemeSelectionRuntime {
    uint8_t index = 0;
};

enum class MiningControl : uint8_t {
    LaserDecrease,
    LaserIncrease,
    Module1,
    Module2,
    Module3,
    CollectMode,
    ExitMining,
};

struct MiningState {
    bool modules[3] = {};
    bool collect_mode = false;
};

struct MiningControlRuntime {
    MiningControl control = MiningControl::LaserDecrease;
    Command command = Command::LaserPowerDecrease;
    lv_obj_t *button = nullptr;
    lv_obj_t *label = nullptr;
    PhysicalButtonLayers layers;
};

struct ShipControlRuntime {
    Command command = Command::ShieldUp;
    lv_obj_t *button = nullptr;
    PhysicalButtonLayers layers;
};

enum class AfkControl : uint8_t {
    MasterToggle,
    Interval1Min,
    Interval5Min,
    Interval10Min,
    KeySpace,
    KeyQ,
    KeyE,
    KeyW,
    KeyA,
    KeyS,
    KeyD,
    TestFire,
};

struct AfkControlRuntime {
    AfkControl control = AfkControl::MasterToggle;
    lv_obj_t *button = nullptr;
    lv_obj_t *label = nullptr;
    PhysicalButtonLayers layers;
};

// Panel-local anti-idle state. Survives page rebuilds so the guard keeps
// running while the operator browses other pages.
struct AfkState {
    bool enabled = false;
    // 0 = up to 1 min, 1 = up to 5 min, 2 = up to 10 min.
    int interval_index = 1;
    // SPACE, Q, E, W, A, S, D.
    bool key_pool[7] = {true, true, true, true, true, true, true};
    // Start of the current guard run, used by the elapsed readout inside the
    // master button. Reset on every start, never persisted.
    uint32_t started_ms = 0;
};

// Maps the AFK GUARD key pool order (SPACE, Q, E, W, A, S, D) to commands.
constexpr Command kAfkKeyCommands[7] = {
    Command::AfkSpace, Command::AfkQ, Command::AfkE, Command::AfkW,
    Command::AfkA, Command::AfkS, Command::AfkD,
};

// Random fire delay per interval preset, [min, max] milliseconds. Ranges are
// deliberately asymmetric so the cadence never looks periodic.
constexpr uint32_t kAfkIntervalRanges[3][2] = {
    {30ul * 1000, 60ul * 1000},
    {2ul * 60 * 1000, 5ul * 60 * 1000},
    {5ul * 60 * 1000, 10ul * 60 * 1000},
};

struct PageTransition {
    bool active = false;
    PanelPage target = PanelPage::Flight;
    uint16_t elapsed_ms = 0;
    lv_obj_t *source_button = nullptr;
    lv_timer_t *timer = nullptr;
};

// A long, low-frequency pulse reads as a mechanical operation rather than a
// tap acknowledgement. Future actions can select their own process profile.
constexpr ProcessSpec kGearProcess = {4000, 400, ProcessEffect::Pulse};
constexpr ProcessSpec kDoorsProcess = {2600, 350, ProcessEffect::Pulse};
constexpr ProcessSpec kAtcRequestProcess = {2200, 300, ProcessEffect::Pulse};
// Leaving the seat is acknowledged as a short request, then returns to idle.
constexpr ProcessSpec kExitSeatProcess = {2000, 400, ProcessEffect::Pulse};
constexpr ProcessSpec kReqACTProcess = {6000, 500, ProcessEffect::Pulse};

const ActionSpec kActions[kActionCount] = {
    // The landing gear starts engaged: a ship leaving the hangar always has
    // its gear down, so the button reads "Gear Down" and appears pressed.
    {Command::Gear, "01", "Gear UP", "Gear Down", ButtonBehavior::ProcessAndToggle, &kGearProcess, true, true},
    {Command::Doors, "02", "ALL Doors CLOSE", "ALL Doors OPEN", ButtonBehavior::ProcessAndToggle, &kDoorsProcess},
    {Command::MiningMode, "03", "Miner MODE", nullptr, ButtonBehavior::Momentary},
    {Command::MissileMode, "04", "Missile MODE", "Missile ON", ButtonBehavior::LocalToggle},
    {Command::Lights, "05", "Light OFF", "Light ON", ButtonBehavior::LocalToggle},
    {Command::Quantum, "06", "Quantum OFF", "Quantum ON", ButtonBehavior::LocalToggle},
    {Command::Scan, "07", "Scan MODE", "Scan ON", ButtonBehavior::LocalToggle},
    {Command::Map, "08", "MAP", nullptr, ButtonBehavior::Momentary},
    {Command::Power, "09", "Power OFF", "Power ON", ButtonBehavior::LocalToggle},
    {Command::Engines, "10", "Engine OFF", "Engine ON", ButtonBehavior::LocalToggle},
    {Command::RequestAtc, "11", "Request ATC", nullptr, ButtonBehavior::Request, &kReqACTProcess},
    {Command::ExitSeat, "12", "离席", nullptr, ButtonBehavior::Request, &kExitSeatProcess},
};

const char *kNavLabels[] = {"FLIGHT", "SHIP", "MINING", "ANTI-AFK", "SYSTEM"};

CommandCallback command_callback = nullptr;
void *command_user_data = nullptr;
ActionRuntime action_runtime[kActionCount];
ActionState action_state[kActionCount];
NavigationRuntime navigation_runtime[5];
ThemeSelectionRuntime theme_selection_runtime[kThemeCount];
MiningState mining_state;
MiningControlRuntime mining_controls[7];
ShipControlRuntime ship_controls[11];
AfkControlRuntime afk_controls[12];
AfkState afk_state;
lv_obj_t *afk_status_label = nullptr;
lv_obj_t *afk_master_detail = nullptr;
lv_obj_t *afk_next_label = nullptr;
// Large elapsed-time readout hosted inside the AFK master button.
lv_obj_t *afk_elapsed_label = nullptr;
// The scheduler timer outlives page rebuilds: it only writes to
// afk_next_label behind a null check and never touches freed objects.
lv_timer_t *afk_timer = nullptr;
uint32_t afk_next_fire_ms = 0;
uint32_t afk_rng_state = 0;
// Header pill mirroring the guard state on every page.
lv_obj_t *afk_indicator = nullptr;
lv_obj_t *afk_indicator_dot = nullptr;
lv_obj_t *afk_indicator_label = nullptr;
PageTransition page_transition;

ActionState &state_for(ActionRuntime &runtime)
{
    return action_state[&runtime - action_runtime];
}

lv_style_t style_action;
lv_style_t style_action_pressed;
lv_style_t style_action_active;
lv_style_t style_action_transition;
lv_style_t style_flight_action;
lv_style_t style_flight_action_pressed;
lv_style_t style_flight_action_active;
lv_style_t style_flight_action_transition;
lv_style_t style_flight_face;
lv_style_t style_flight_face_pressed;
lv_style_t style_flight_face_active;
lv_style_t style_flight_face_active_pressed;
lv_style_t style_flight_face_transition;
lv_style_t style_flight_bevel_leading;
lv_style_t style_flight_bevel_leading_pressed;
lv_style_t style_flight_bevel_leading_active;
lv_style_t style_flight_bevel_leading_active_pressed;
lv_style_t style_flight_bevel_leading_transition;
lv_style_t style_flight_bevel_trailing;
lv_style_t style_flight_bevel_trailing_pressed;
lv_style_t style_flight_bevel_trailing_active;
lv_style_t style_flight_bevel_trailing_active_pressed;
lv_style_t style_flight_bevel_trailing_transition;
lv_style_t style_flight_state_ring;
lv_style_t style_flight_state_ring_pressed;
lv_style_t style_flight_state_ring_active;
lv_style_t style_flight_state_ring_active_pressed;
lv_style_t style_flight_state_ring_transition;
lv_style_t style_nav;
lv_style_t style_nav_active;

// The on-screen ATTACH state. It is deliberately not persisted: every boot
// starts attached. Enforcing the gate is the firmware's job (see its command
// dispatcher); this flag only drives the header button and attach_enabled().
bool attach_mode = true;
#if SC_PAD_ENABLE_DYNAMIC_ROTATION
bool orientation_180 = false;
#endif
int current_theme = 0;
PanelPage current_page = PanelPage::Flight;
bool styles_initialized = false;
lv_obj_t *page_title = nullptr;
lv_obj_t *attach_mode_button = nullptr;
lv_obj_t *attach_mode_label = nullptr;

const Theme &theme()
{
    return kThemes[current_theme];
}

bool use_neumorphic_ui()
{
    return true;
}

int channel_luminance(uint32_t rgb)
{
    const uint32_t r = (rgb >> 16) & 0xFF;
    const uint32_t g = (rgb >> 8) & 0xFF;
    const uint32_t b = rgb & 0xFF;
    return static_cast<int>((r * 299 + g * 587 + b * 114) / 1000);
}

// Brand primaries are picked for logos and print, not for 12 px labels. Blend
// the accent toward white on dark surfaces (toward black on light ones) until
// it clears a minimum luminance gap, keeping every theme's numbers, headings
// and indicators readable without hand-tuning each palette.
lv_color_t accent_on(uint32_t background_rgb)
{
    int r = static_cast<int>((theme().primary >> 16) & 0xFF);
    int g = static_cast<int>((theme().primary >> 8) & 0xFF);
    int b = static_cast<int>(theme().primary & 0xFF);
    const int background_luminance = channel_luminance(background_rgb);
    const int target = background_luminance < 128 ? 255 : 0;
    for (int step = 0; step < 6; ++step) {
        int gap = channel_luminance(
                      (static_cast<uint32_t>(r) << 16) |
                      (static_cast<uint32_t>(g) << 8) |
                      static_cast<uint32_t>(b)) -
                  background_luminance;
        if (gap < 0) {
            gap = -gap;
        }
        if (gap >= 110) {
            break;
        }
        r += (target - r) / 4;
        g += (target - g) / 4;
        b += (target - b) / 4;
    }
    return color((static_cast<uint32_t>(r) << 16) |
                 (static_cast<uint32_t>(g) << 8) |
                 static_cast<uint32_t>(b));
}

// Checked fills stay in the theme family but gain some primary, so the active
// state reads as lit rather than muddy on the darker palettes.
lv_color_t active_fill()
{
    return lv_color_mix(color(theme().primary), color(theme().local_state_surface), 64);
}

// Baked lighting masks are pure black/white. On light surfaces a
// full-strength black drop shadow reads as dirt, so fade the shadow layer
// instead of re-baking per-theme masks. The white highlight half of the mask
// is invisible on light surfaces anyway, so fading costs nothing there.
lv_opa_t shadow_mask_opa()
{
    return channel_luminance(theme().screen) > 128 ? LV_OPA_40 : LV_OPA_COVER;
}

void set_shadow_mask(lv_obj_t *object, int width, int height)
{
    lv_obj_set_style_bg_img_src(object, sc_pad_neu_image(width, height, SC_PAD_NEU_SHADOW), 0);
    lv_obj_set_style_bg_img_opa(object, shadow_mask_opa(), 0);
}

void init_styles()
{
    const Theme &palette = theme();

    if (styles_initialized) {
        lv_style_reset(&style_action);
        lv_style_reset(&style_action_pressed);
        lv_style_reset(&style_action_active);
        lv_style_reset(&style_action_transition);
        lv_style_reset(&style_flight_action);
        lv_style_reset(&style_flight_action_pressed);
        lv_style_reset(&style_flight_action_active);
        lv_style_reset(&style_flight_action_transition);
        lv_style_reset(&style_flight_face);
        lv_style_reset(&style_flight_face_pressed);
        lv_style_reset(&style_flight_face_active);
        lv_style_reset(&style_flight_face_active_pressed);
        lv_style_reset(&style_flight_face_transition);
        lv_style_reset(&style_flight_bevel_leading);
        lv_style_reset(&style_flight_bevel_leading_pressed);
        lv_style_reset(&style_flight_bevel_leading_active);
        lv_style_reset(&style_flight_bevel_leading_active_pressed);
        lv_style_reset(&style_flight_bevel_leading_transition);
        lv_style_reset(&style_flight_bevel_trailing);
        lv_style_reset(&style_flight_bevel_trailing_pressed);
        lv_style_reset(&style_flight_bevel_trailing_active);
        lv_style_reset(&style_flight_bevel_trailing_active_pressed);
        lv_style_reset(&style_flight_bevel_trailing_transition);
        lv_style_reset(&style_flight_state_ring);
        lv_style_reset(&style_flight_state_ring_pressed);
        lv_style_reset(&style_flight_state_ring_active);
        lv_style_reset(&style_flight_state_ring_active_pressed);
        lv_style_reset(&style_flight_state_ring_transition);
        lv_style_reset(&style_nav);
        lv_style_reset(&style_nav_active);
    }

    lv_style_init(&style_action);
    lv_style_set_radius(&style_action, palette.action_radius);
    lv_style_set_bg_opa(&style_action, LV_OPA_COVER);
    lv_style_set_bg_color(&style_action, color(palette.surface));
    lv_style_set_border_width(&style_action, palette.action_border_width);
    lv_style_set_border_color(&style_action, color(palette.border));
    // The panel uses solid surfaces and borders only: shadows look like a
    // transient full-screen blur on lower-refresh touch displays.
    lv_style_set_shadow_width(&style_action, 0);
    lv_style_set_pad_all(&style_action, 0);

    // Avoid transform/zoom effects here. They can leave invalid regions on this
    // RGB display configuration. Color and border feedback are deterministic.
    lv_style_init(&style_action_pressed);
    lv_style_set_bg_color(&style_action_pressed, color(palette.surface_pressed));
    lv_style_set_border_color(&style_action_pressed, color(palette.border));
    lv_style_set_border_width(&style_action_pressed, palette.action_border_width);
    lv_style_set_shadow_width(&style_action_pressed, 0);

    // This is a panel-local state, never a claim about the in-game state.
    lv_style_init(&style_action_active);
    lv_style_set_bg_color(&style_action_active, active_fill());
    lv_style_set_border_color(&style_action_active, color(palette.border));
    lv_style_set_border_width(&style_action_active, palette.action_border_width);
    lv_style_set_shadow_width(&style_action_active, 0);

    // Applied and removed by a timer to create the transition flash.
    lv_style_init(&style_action_transition);
    lv_style_set_bg_color(&style_action_transition, color(palette.progress_border));
    lv_style_set_bg_opa(&style_action_transition, LV_OPA_COVER);
    lv_style_set_border_color(&style_action_transition, color(palette.border));
    lv_style_set_border_opa(&style_action_transition, LV_OPA_COVER);
    lv_style_set_border_width(&style_action_transition, palette.action_border_width);
    lv_style_set_shadow_width(&style_action_transition, 0);

    // Flight established the panel's restrained physical language. Every
    // full-size control now shares this fixed 4 px recess around a themed
    // inner face, with no shadow, blur, transform, or layout change. A
    // transparent state ring completes all four edges without changing the
    // button's hit area.
    constexpr int kFlightStateRingWidth = 3;
    const lv_color_t flight_fill_default = color(palette.surface);
    const lv_color_t flight_fill_pressed = lv_color_darken(flight_fill_default, LV_OPA_20);
    const lv_color_t flight_fill_active = active_fill();
    const lv_color_t flight_fill_active_pressed = lv_color_darken(flight_fill_active, LV_OPA_20);
    const lv_color_t flight_fill_transition = color(palette.progress_border);
    const auto reflected_edge = [](lv_color_t fill) {
        return lv_color_lighten(fill, LV_OPA_30);
    };
    const auto shaded_edge = [](lv_color_t fill) {
        return lv_color_darken(fill, LV_OPA_60);
    };
    const auto surrounding_reflection = [](lv_color_t fill) {
        return lv_color_darken(fill, LV_OPA_70);
    };
    lv_style_init(&style_flight_action);
    lv_style_set_radius(&style_flight_action, palette.action_radius);
    lv_style_set_bg_opa(&style_flight_action, LV_OPA_COVER);
    lv_style_set_bg_color(&style_flight_action, shaded_edge(flight_fill_default));
    lv_style_set_border_width(&style_flight_action, palette.action_border_width);
    lv_style_set_border_color(&style_flight_action, surrounding_reflection(flight_fill_default));
    lv_style_set_shadow_width(&style_flight_action, 0);
    lv_style_set_pad_all(&style_flight_action, 0);

    lv_style_init(&style_flight_action_pressed);
    lv_style_set_bg_color(&style_flight_action_pressed, shaded_edge(flight_fill_pressed));
    lv_style_set_border_width(&style_flight_action_pressed, palette.action_border_width);
    lv_style_set_border_color(&style_flight_action_pressed, surrounding_reflection(flight_fill_pressed));
    lv_style_set_shadow_width(&style_flight_action_pressed, 0);

    lv_style_init(&style_flight_action_active);
    lv_style_set_bg_color(&style_flight_action_active, shaded_edge(flight_fill_active));
    lv_style_set_border_width(&style_flight_action_active, palette.action_border_width);
    lv_style_set_border_color(&style_flight_action_active, surrounding_reflection(flight_fill_active));
    lv_style_set_shadow_width(&style_flight_action_active, 0);

    lv_style_init(&style_flight_action_transition);
    lv_style_set_bg_color(&style_flight_action_transition, shaded_edge(flight_fill_transition));
    lv_style_set_border_width(&style_flight_action_transition, palette.action_border_width);
    lv_style_set_border_color(&style_flight_action_transition, surrounding_reflection(flight_fill_transition));
    lv_style_set_shadow_width(&style_flight_action_transition, 0);

    lv_style_init(&style_flight_face);
    lv_style_set_radius(&style_flight_face, LV_MAX(0, palette.action_radius - 4));
    lv_style_set_bg_opa(&style_flight_face, LV_OPA_COVER);
    lv_style_set_bg_color(&style_flight_face, flight_fill_default);
    // The one-pixel inner seam is theme-derived but deliberately subdued. It
    // reads as a fine assembly line rather than a second accent-colored frame.
    lv_style_set_border_width(&style_flight_face, 1);
    lv_style_set_border_color(&style_flight_face, reflected_edge(flight_fill_default));
    lv_style_set_border_opa(&style_flight_face, LV_OPA_COVER);
    lv_style_set_shadow_width(&style_flight_face, 0);

    lv_style_init(&style_flight_face_pressed);
    lv_style_set_bg_color(&style_flight_face_pressed, flight_fill_pressed);
    lv_style_set_border_color(&style_flight_face_pressed, reflected_edge(flight_fill_pressed));
    lv_style_set_border_opa(&style_flight_face_pressed, LV_OPA_COVER);

    lv_style_init(&style_flight_face_active);
    lv_style_set_bg_color(&style_flight_face_active, flight_fill_active);
    lv_style_set_border_color(&style_flight_face_active, reflected_edge(flight_fill_active));
    lv_style_set_border_opa(&style_flight_face_active, LV_OPA_COVER);

    lv_style_init(&style_flight_face_active_pressed);
    lv_style_set_bg_color(&style_flight_face_active_pressed, flight_fill_active_pressed);
    lv_style_set_border_color(&style_flight_face_active_pressed, reflected_edge(flight_fill_active_pressed));
    lv_style_set_border_opa(&style_flight_face_active_pressed, LV_OPA_COVER);

    lv_style_init(&style_flight_face_transition);
    lv_style_set_bg_color(&style_flight_face_transition, flight_fill_transition);
    lv_style_set_border_color(&style_flight_face_transition, reflected_edge(flight_fill_transition));
    lv_style_set_border_opa(&style_flight_face_transition, LV_OPA_COVER);

    lv_style_init(&style_flight_bevel_leading);
    lv_style_set_bg_opa(&style_flight_bevel_leading, LV_OPA_TRANSP);
    lv_style_set_border_side(&style_flight_bevel_leading, LV_BORDER_SIDE_TOP | LV_BORDER_SIDE_LEFT);
    lv_style_set_border_width(&style_flight_bevel_leading, 3);
    lv_style_set_border_color(&style_flight_bevel_leading, reflected_edge(flight_fill_default));
    lv_style_set_shadow_width(&style_flight_bevel_leading, 0);

    lv_style_init(&style_flight_bevel_leading_pressed);
    lv_style_set_border_color(&style_flight_bevel_leading_pressed, reflected_edge(flight_fill_pressed));

    lv_style_init(&style_flight_bevel_leading_active);
    lv_style_set_border_color(&style_flight_bevel_leading_active, reflected_edge(flight_fill_active));

    lv_style_init(&style_flight_bevel_leading_active_pressed);
    lv_style_set_border_color(&style_flight_bevel_leading_active_pressed, reflected_edge(flight_fill_active_pressed));

    lv_style_init(&style_flight_bevel_leading_transition);
    lv_style_set_border_color(&style_flight_bevel_leading_transition, reflected_edge(flight_fill_transition));

    lv_style_init(&style_flight_bevel_trailing);
    lv_style_set_bg_opa(&style_flight_bevel_trailing, LV_OPA_TRANSP);
    lv_style_set_border_side(&style_flight_bevel_trailing, LV_BORDER_SIDE_BOTTOM | LV_BORDER_SIDE_RIGHT);
    lv_style_set_border_width(&style_flight_bevel_trailing, 3);
    lv_style_set_border_color(&style_flight_bevel_trailing, shaded_edge(flight_fill_default));
    lv_style_set_shadow_width(&style_flight_bevel_trailing, 0);

    lv_style_init(&style_flight_bevel_trailing_pressed);
    lv_style_set_border_color(&style_flight_bevel_trailing_pressed, shaded_edge(flight_fill_pressed));

    lv_style_init(&style_flight_bevel_trailing_active);
    lv_style_set_border_color(&style_flight_bevel_trailing_active, shaded_edge(flight_fill_active));

    lv_style_init(&style_flight_bevel_trailing_active_pressed);
    lv_style_set_border_color(&style_flight_bevel_trailing_active_pressed, shaded_edge(flight_fill_active_pressed));

    lv_style_init(&style_flight_bevel_trailing_transition);
    lv_style_set_border_color(&style_flight_bevel_trailing_transition, shaded_edge(flight_fill_transition));

    lv_style_init(&style_flight_state_ring);
    lv_style_set_radius(&style_flight_state_ring, palette.action_radius);
    lv_style_set_bg_opa(&style_flight_state_ring, LV_OPA_TRANSP);
    lv_style_set_border_side(&style_flight_state_ring, LV_BORDER_SIDE_FULL);
    lv_style_set_border_width(&style_flight_state_ring, kFlightStateRingWidth);
    lv_style_set_border_color(&style_flight_state_ring, surrounding_reflection(flight_fill_default));
    lv_style_set_shadow_width(&style_flight_state_ring, 0);

    lv_style_init(&style_flight_state_ring_pressed);
    lv_style_set_border_color(&style_flight_state_ring_pressed, surrounding_reflection(flight_fill_pressed));

    lv_style_init(&style_flight_state_ring_active);
    lv_style_set_border_color(&style_flight_state_ring_active, surrounding_reflection(flight_fill_active));

    lv_style_init(&style_flight_state_ring_active_pressed);
    lv_style_set_border_color(&style_flight_state_ring_active_pressed, surrounding_reflection(flight_fill_active_pressed));

    lv_style_init(&style_flight_state_ring_transition);
    lv_style_set_border_color(&style_flight_state_ring_transition, surrounding_reflection(flight_fill_transition));

    lv_style_init(&style_nav);
    lv_style_set_radius(&style_nav, palette.control_radius / 2);
    lv_style_set_bg_opa(&style_nav, LV_OPA_TRANSP);
    lv_style_set_border_width(&style_nav, 0);
    lv_style_set_text_color(&style_nav, color(palette.muted_text));
    lv_style_set_text_font(&style_nav, &sc_pad_font_jetbrains_mono_16);
    lv_style_set_shadow_width(&style_nav, 0);

    lv_style_init(&style_nav_active);
    lv_style_set_bg_opa(&style_nav_active, LV_OPA_COVER);
    lv_style_set_bg_color(&style_nav_active, color(palette.accent_surface));
    lv_style_set_border_width(&style_nav_active, 1);
    lv_style_set_border_color(&style_nav_active, color(palette.primary));
    lv_style_set_text_color(&style_nav_active, color(palette.text));

    styles_initialized = true;
}

void send_command(Command command)
{
    if (command_callback == nullptr) {
        return;
    }

    command_callback(command, command_user_data);
}

void send_command(ActionRuntime &runtime)
{
    send_command(runtime.spec->command);
}

bool contains_non_ascii(const char *text)
{
    for (const unsigned char *character = reinterpret_cast<const unsigned char *>(text);
         *character != '\0';
         ++character) {
        if (*character > 0x7F) {
            return true;
        }
    }
    return false;
}

void update_action_text(ActionRuntime &runtime)
{
    const ActionState &state = state_for(runtime);
    const char *label = runtime.spec->inactive_label;
    if (state.active && runtime.spec->active_label != nullptr) {
        label = runtime.spec->active_label;
    }
    lv_label_set_text(runtime.label, label);
    lv_obj_set_style_text_font(
        runtime.label,
        contains_non_ascii(label) ? &sc_pad_font_source_han_22 : &sc_pad_font_jetbrains_mono_20,
        LV_STATE_DEFAULT);
}

void set_visual_state(lv_obj_t *object, lv_state_t state, bool enabled)
{
    if (object == nullptr) {
        return;
    }

    if (enabled) {
        lv_obj_add_state(object, state);
    } else {
        lv_obj_clear_state(object, state);
    }
}

// Each flash holds a bright ignition briefly, then eases back to its themed
// highlight. Object-owned animations are removed by LVGL when a page is rebuilt.
constexpr uint16_t kFlashPeakHoldMs = 120;
constexpr uint16_t kFlashDecayMs = 180;
constexpr uint8_t kFlashPeakWhiteMix = LV_OPA_70;

lv_color_t flash_fill(int32_t white_mix)
{
    return lv_color_lighten(color(theme().progress_border), white_mix);
}

void flash_shell_cb(void *object, int32_t white_mix)
{
    auto *button = static_cast<lv_obj_t *>(object);
    const lv_color_t fill = flash_fill(white_mix);
    lv_obj_set_style_bg_color(button, lv_color_darken(fill, LV_OPA_60), LV_STATE_USER_1);
    lv_obj_set_style_border_color(button, lv_color_darken(fill, LV_OPA_70), LV_STATE_USER_1);
}

void flash_face_cb(void *object, int32_t white_mix)
{
    auto *face = static_cast<lv_obj_t *>(object);
    const lv_color_t fill = flash_fill(white_mix);
    lv_obj_set_style_bg_color(face, fill, LV_STATE_USER_1);
    lv_obj_set_style_border_color(face, lv_color_lighten(fill, LV_OPA_30), LV_STATE_USER_1);
}

void flash_leading_cb(void *object, int32_t white_mix)
{
    lv_obj_set_style_border_color(static_cast<lv_obj_t *>(object),
                                 lv_color_lighten(flash_fill(white_mix), LV_OPA_30), LV_STATE_USER_1);
}

void flash_trailing_cb(void *object, int32_t white_mix)
{
    lv_obj_set_style_border_color(static_cast<lv_obj_t *>(object),
                                 lv_color_darken(flash_fill(white_mix), LV_OPA_60), LV_STATE_USER_1);
}

void flash_ring_cb(void *object, int32_t white_mix)
{
    lv_obj_set_style_border_color(static_cast<lv_obj_t *>(object),
                                 lv_color_darken(flash_fill(white_mix), LV_OPA_70), LV_STATE_USER_1);
}

void animate_flash(lv_obj_t *object, lv_anim_exec_xcb_t callback, bool enabled)
{
    if (object == nullptr) {
        return;
    }
    lv_anim_del(object, callback);
    if (!enabled) {
        return;
    }

    lv_anim_t animation;
    lv_anim_init(&animation);
    lv_anim_set_var(&animation, object);
    lv_anim_set_exec_cb(&animation, callback);
    lv_anim_set_values(&animation, kFlashPeakWhiteMix, 0);
    lv_anim_set_delay(&animation, kFlashPeakHoldMs);
    lv_anim_set_time(&animation, kFlashDecayMs);
    lv_anim_set_path_cb(&animation, lv_anim_path_ease_out);
    lv_anim_set_early_apply(&animation, true);
    lv_anim_start(&animation);
}

void sync_physical_button_layers(PhysicalButtonLayers &layers, lv_obj_t *button)
{
    if (button == nullptr || layers.face == nullptr) {
        return;
    }

    const bool checked = lv_obj_has_state(button, LV_STATE_CHECKED);
    const bool transitioning = lv_obj_has_state(button, LV_STATE_USER_1);
    const bool flash_changed = transitioning != lv_obj_has_state(layers.face, LV_STATE_USER_1);
    for (lv_obj_t *layer : {layers.face, layers.leading_bevel, layers.trailing_bevel, layers.state_ring}) {
        set_visual_state(layer, LV_STATE_CHECKED, checked);
        set_visual_state(layer, LV_STATE_USER_1, transitioning);
    }
    // Labels have their own colors, so mirror the flash state onto them.
    // Their default theme colors remain intact for the unlit phase.
    for (uint32_t i = 0; i < lv_obj_get_child_cnt(button); ++i) {
        lv_obj_t *child = lv_obj_get_child(button, i);
        if (lv_obj_check_type(child, &lv_label_class)) {
            set_visual_state(child, LV_STATE_USER_1, transitioning);
            if (use_neumorphic_ui()) {
                set_visual_state(child, LV_STATE_CHECKED, checked);
            }
        }
    }
    if (flash_changed) {
        animate_flash(button, flash_shell_cb, transitioning);
        animate_flash(layers.face, flash_face_cb, transitioning);
        animate_flash(layers.leading_bevel, flash_leading_cb, transitioning);
        animate_flash(layers.trailing_bevel, flash_trailing_cb, transitioning);
        animate_flash(layers.state_ring, flash_ring_cb, transitioning);
    }
}

void create_physical_button_layers(
    lv_obj_t *button,
    PhysicalButtonLayers &layers,
    int width,
    int height)
{
    if (use_neumorphic_ui()) {
        layers.face = lv_obj_create(button);
        lv_obj_remove_style_all(layers.face);
        lv_obj_set_pos(layers.face, 4, 4);
        lv_obj_set_size(layers.face, width - 8, height - 8);
        lv_obj_clear_flag(layers.face, LV_OBJ_FLAG_CLICKABLE | LV_OBJ_FLAG_SCROLLABLE);
        lv_obj_set_style_bg_opa(layers.face, LV_OPA_COVER, 0);
        // Share baked lighting masks across all twelve buttons. Color still
        // comes from LVGL, so the existing flash animation remains live.
        for (lv_state_t state : {LV_STATE_DEFAULT, LV_STATE_PRESSED, LV_STATE_CHECKED, LV_STATE_USER_1}) {
            lv_obj_set_style_bg_opa(button, LV_OPA_TRANSP, state);
            lv_obj_set_style_border_width(button, 0, state);
            lv_obj_set_style_border_width(layers.face, 0, state);
        }
        set_shadow_mask(button, width, height);
        lv_obj_set_style_radius(layers.face, LV_MAX(8, theme().action_radius + 4), 0);
        lv_obj_set_style_bg_color(layers.face, color(theme().surface), 0);
        lv_obj_set_style_bg_color(layers.face, color(theme().surface_pressed), LV_STATE_PRESSED);
        lv_obj_set_style_bg_color(layers.face, active_fill(), LV_STATE_CHECKED);
        lv_obj_set_style_bg_color(layers.face, color(theme().surface_pressed), LV_STATE_CHECKED | LV_STATE_PRESSED);
        lv_obj_set_style_bg_img_src(layers.face, sc_pad_neu_image(width - 8, height - 8, SC_PAD_NEU_RAISED), 0);
        lv_obj_set_style_bg_img_src(layers.face, sc_pad_neu_image(width - 8, height - 8, SC_PAD_NEU_INSET), LV_STATE_PRESSED);
        lv_obj_set_style_bg_img_src(layers.face, sc_pad_neu_image(width - 8, height - 8, SC_PAD_NEU_INSET), LV_STATE_CHECKED);
        lv_obj_set_style_bg_img_src(layers.face, sc_pad_neu_image(width - 8, height - 8, SC_PAD_NEU_INSET), LV_STATE_USER_1);
        return;
    }

    constexpr int kBevelInset = 4;
    const int inner_width = width - kBevelInset * 2;
    const int inner_height = height - kBevelInset * 2;

    layers.face = lv_obj_create(button);
    lv_obj_set_pos(layers.face, kBevelInset, kBevelInset);
    lv_obj_set_size(layers.face, inner_width, inner_height);
    lv_obj_clear_flag(layers.face, LV_OBJ_FLAG_CLICKABLE | LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_pad_all(layers.face, 0, 0);
    lv_obj_add_style(layers.face, &style_flight_face, LV_STATE_DEFAULT);
    lv_obj_add_style(layers.face, &style_flight_face_active, LV_STATE_CHECKED);
    lv_obj_add_style(layers.face, &style_flight_face_active_pressed, LV_STATE_CHECKED | LV_STATE_PRESSED);
    lv_obj_add_style(layers.face, &style_flight_face_transition, LV_STATE_USER_1);
    lv_obj_add_style(layers.face, &style_flight_face_pressed, LV_STATE_PRESSED);

    layers.leading_bevel = lv_obj_create(button);
    lv_obj_set_pos(layers.leading_bevel, kBevelInset, kBevelInset);
    lv_obj_set_size(layers.leading_bevel, inner_width, inner_height);
    lv_obj_clear_flag(layers.leading_bevel, LV_OBJ_FLAG_CLICKABLE | LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_radius(layers.leading_bevel, LV_MAX(0, theme().action_radius - kBevelInset), 0);
    lv_obj_set_style_pad_all(layers.leading_bevel, 0, 0);
    lv_obj_add_style(layers.leading_bevel, &style_flight_bevel_leading, LV_STATE_DEFAULT);
    lv_obj_add_style(layers.leading_bevel, &style_flight_bevel_leading_pressed, LV_STATE_PRESSED);
    lv_obj_add_style(layers.leading_bevel, &style_flight_bevel_leading_active, LV_STATE_CHECKED);
    lv_obj_add_style(layers.leading_bevel, &style_flight_bevel_leading_active_pressed, LV_STATE_CHECKED | LV_STATE_PRESSED);
    lv_obj_add_style(layers.leading_bevel, &style_flight_bevel_leading_transition, LV_STATE_USER_1);

    layers.trailing_bevel = lv_obj_create(button);
    lv_obj_set_pos(layers.trailing_bevel, kBevelInset, kBevelInset);
    lv_obj_set_size(layers.trailing_bevel, inner_width, inner_height);
    lv_obj_clear_flag(layers.trailing_bevel, LV_OBJ_FLAG_CLICKABLE | LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_radius(layers.trailing_bevel, LV_MAX(0, theme().action_radius - kBevelInset), 0);
    lv_obj_set_style_pad_all(layers.trailing_bevel, 0, 0);
    lv_obj_add_style(layers.trailing_bevel, &style_flight_bevel_trailing, LV_STATE_DEFAULT);
    lv_obj_add_style(layers.trailing_bevel, &style_flight_bevel_trailing_pressed, LV_STATE_PRESSED);
    lv_obj_add_style(layers.trailing_bevel, &style_flight_bevel_trailing_active, LV_STATE_CHECKED);
    lv_obj_add_style(layers.trailing_bevel, &style_flight_bevel_trailing_active_pressed, LV_STATE_CHECKED | LV_STATE_PRESSED);
    lv_obj_add_style(layers.trailing_bevel, &style_flight_bevel_trailing_transition, LV_STATE_USER_1);

    layers.state_ring = lv_obj_create(button);
    lv_obj_set_pos(layers.state_ring, 0, 0);
    lv_obj_set_size(layers.state_ring, width, height);
    lv_obj_clear_flag(layers.state_ring, LV_OBJ_FLAG_CLICKABLE | LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_pad_all(layers.state_ring, 0, 0);
    lv_obj_add_style(layers.state_ring, &style_flight_state_ring, LV_STATE_DEFAULT);
    lv_obj_add_style(layers.state_ring, &style_flight_state_ring_active, LV_STATE_CHECKED);
    lv_obj_add_style(layers.state_ring, &style_flight_state_ring_active_pressed, LV_STATE_CHECKED | LV_STATE_PRESSED);
    lv_obj_add_style(layers.state_ring, &style_flight_state_ring_transition, LV_STATE_USER_1);
    lv_obj_add_style(layers.state_ring, &style_flight_state_ring_pressed, LV_STATE_PRESSED);


}

void physical_button_feedback_event_cb(lv_event_t *event)
{
    auto *layers = static_cast<PhysicalButtonLayers *>(lv_event_get_user_data(event));
    if (layers == nullptr) {
        return;
    }

    const lv_event_code_t code = lv_event_get_code(event);
    if (code == LV_EVENT_PRESSED) {
        for (lv_obj_t *layer : {layers->face, layers->leading_bevel, layers->trailing_bevel, layers->state_ring}) {
            set_visual_state(layer, LV_STATE_PRESSED, true);
        }
    } else if (code == LV_EVENT_RELEASED || code == LV_EVENT_PRESS_LOST) {
        for (lv_obj_t *layer : {layers->face, layers->leading_bevel, layers->trailing_bevel, layers->state_ring}) {
            set_visual_state(layer, LV_STATE_PRESSED, false);
        }
    } else {
        return;
    }

    lv_obj_invalidate(lv_event_get_target(event));
}

void sync_flight_button_layers(ActionRuntime &runtime)
{
    sync_physical_button_layers(runtime.layers, runtime.button);
}

void sync_flight_button_layers(lv_obj_t *button)
{
    for (ActionRuntime &runtime : action_runtime) {
        if (runtime.button == button) {
            sync_flight_button_layers(runtime);
            return;
        }
    }
    for (MiningControlRuntime &runtime : mining_controls) {
        if (runtime.button == button) {
            sync_physical_button_layers(runtime.layers, runtime.button);
            return;
        }
    }
}

void apply_active_state(ActionRuntime &runtime)
{
    if (state_for(runtime).active) {
        lv_obj_add_state(runtime.button, LV_STATE_CHECKED);
    } else {
        lv_obj_clear_state(runtime.button, LV_STATE_CHECKED);
    }
    sync_flight_button_layers(runtime);
    update_action_text(runtime);
}

void apply_process_presentation(ActionRuntime &runtime)
{
    const ActionState &state = state_for(runtime);
    const ProcessSpec &process = *runtime.spec->process;
    const bool visible = process.effect == ProcessEffect::Steady ||
                         (state.process_elapsed_ms / process.update_interval_ms) % 2 == 0;

    if (visible) {
        lv_obj_add_state(runtime.button, LV_STATE_USER_1);
    } else {
        lv_obj_clear_state(runtime.button, LV_STATE_USER_1);
    }
    sync_flight_button_layers(runtime);
    // Request a full-button redraw after both fill and border properties have
    // changed, so they reach the display in the same refresh.
    lv_obj_invalidate(runtime.button);
    update_action_text(runtime);
}

void process_timer_cb(lv_timer_t *timer)
{
    auto *runtime = static_cast<ActionRuntime *>(timer->user_data);
    ActionState &state = state_for(*runtime);
    const ProcessSpec &process = *runtime->spec->process;
    state.process_elapsed_ms += process.update_interval_ms;

    if (state.process_elapsed_ms >= process.duration_ms) {
        lv_obj_clear_state(runtime->button, LV_STATE_USER_1);
        sync_flight_button_layers(*runtime);
        state.processing = false;
        if (runtime->spec->behavior == ButtonBehavior::ProcessAndToggle) {
            state.active = !state.active;
        }
        runtime->timer = nullptr;
        lv_timer_del(timer);
        if (runtime->spec->behavior == ButtonBehavior::ProcessAndToggle) {
            apply_active_state(*runtime);
        } else {
            update_action_text(*runtime);
        }
        return;
    }

    apply_process_presentation(*runtime);
}

void resume_process(ActionRuntime &runtime)
{
    if (runtime.spec->process == nullptr) {
        return;
    }

    apply_process_presentation(runtime);
    runtime.timer = lv_timer_create(
        process_timer_cb,
        runtime.spec->process->update_interval_ms,
        &runtime);
}

void start_process(ActionRuntime &runtime)
{
    ActionState &state = state_for(runtime);
    if (state.processing || runtime.spec->process == nullptr) {
        return;
    }

    state.processing = true;
    state.process_elapsed_ms = 0;
    resume_process(runtime);
}

void create_ui_impl();
void select_page(PanelPage page);

constexpr uint16_t kPageTransitionDurationMs = 2000;
constexpr uint16_t kPageTransitionPulseMs = 300;

void cancel_page_transition()
{
    if (page_transition.source_button != nullptr) {
        lv_obj_clear_state(page_transition.source_button, LV_STATE_USER_1);
        sync_flight_button_layers(page_transition.source_button);
    }
    if (page_transition.timer != nullptr) {
        lv_timer_del(page_transition.timer);
    }
    page_transition = {};
}

void page_transition_timer_cb(lv_timer_t *timer)
{
    page_transition.elapsed_ms += kPageTransitionPulseMs;
    if (page_transition.elapsed_ms >= kPageTransitionDurationMs) {
        lv_obj_clear_state(page_transition.source_button, LV_STATE_USER_1);
        sync_flight_button_layers(page_transition.source_button);
        lv_obj_invalidate(page_transition.source_button);
        const PanelPage target = page_transition.target;
        page_transition.timer = nullptr;
        page_transition.active = false;
        lv_timer_del(timer);
        select_page(target);
        return;
    }

    const bool highlighted =
        (page_transition.elapsed_ms / kPageTransitionPulseMs) % 2 == 0;
    if (highlighted) {
        lv_obj_add_state(page_transition.source_button, LV_STATE_USER_1);
    } else {
        lv_obj_clear_state(page_transition.source_button, LV_STATE_USER_1);
    }
    sync_flight_button_layers(page_transition.source_button);
    lv_obj_invalidate(page_transition.source_button);
}

void start_page_transition(PanelPage target, lv_obj_t *source_button)
{
    if (page_transition.active || source_button == nullptr) {
        return;
    }

    page_transition.active = true;
    page_transition.target = target;
    page_transition.elapsed_ms = 0;
    page_transition.source_button = source_button;
    lv_obj_add_state(source_button, LV_STATE_USER_1);
    sync_flight_button_layers(source_button);
    lv_obj_invalidate(source_button);
    page_transition.timer = lv_timer_create(
        page_transition_timer_cb,
        kPageTransitionPulseMs,
        nullptr);
}

void rebuild_ui(void *)
{
    cancel_page_transition();
    for (ActionRuntime &runtime : action_runtime) {
        if (runtime.timer != nullptr) {
            lv_timer_del(runtime.timer);
        }
        runtime = {};
    }
    for (MiningControlRuntime &runtime : mining_controls) {
        runtime = {};
    }
    for (ShipControlRuntime &runtime : ship_controls) {
        runtime = {};
    }
    for (AfkControlRuntime &runtime : afk_controls) {
        runtime = {};
    }
    afk_status_label = nullptr;
    afk_master_detail = nullptr;
    afk_next_label = nullptr;
    afk_elapsed_label = nullptr;
    afk_indicator = nullptr;
    afk_indicator_dot = nullptr;
    afk_indicator_label = nullptr;
    for (NavigationRuntime &runtime : navigation_runtime) {
        runtime = {};
    }
    lv_obj_clean(lv_scr_act());
    create_ui_impl();
}

void theme_choice_event_cb(lv_event_t *event)
{
    if (lv_event_get_code(event) != LV_EVENT_CLICKED) {
        return;
    }

    const auto *selection = static_cast<const ThemeSelectionRuntime *>(lv_event_get_user_data(event));
    current_theme = selection->index;
    lv_async_call(rebuild_ui, nullptr);
}

void attach_mode_event_cb(lv_event_t *event)
{
    if (lv_event_get_code(event) != LV_EVENT_CLICKED) {
        return;
    }

    attach_mode = !attach_mode;
    if (attach_mode) {
        lv_obj_add_state(attach_mode_button, LV_STATE_CHECKED);
        lv_label_set_text(attach_mode_label, "ATTACH ON");
        lv_obj_set_style_text_color(attach_mode_label, accent_on(theme().accent_surface), LV_STATE_DEFAULT);
    } else {
        lv_obj_clear_state(attach_mode_button, LV_STATE_CHECKED);
        lv_label_set_text(attach_mode_label, "ATTACH OFF");
        lv_obj_set_style_text_color(attach_mode_label, color(theme().text), LV_STATE_DEFAULT);
    }

}

void action_event_cb(lv_event_t *event)
{
    if (lv_event_get_code(event) != LV_EVENT_CLICKED) {
        return;
    }

    auto *runtime = static_cast<ActionRuntime *>(lv_event_get_user_data(event));
    if (runtime == nullptr) {
        return;
    }

    if (page_transition.active || state_for(*runtime).processing) {
        return;
    }

    const int action_index = static_cast<int>(runtime - action_runtime);
    if (action_index == 2) {
        send_command(*runtime);
        start_page_transition(PanelPage::Mining, runtime->button);
        return;
    }

    send_command(*runtime);

    switch (runtime->spec->behavior) {
        case ButtonBehavior::Momentary:
            break;
        case ButtonBehavior::LocalToggle:
            state_for(*runtime).active = !state_for(*runtime).active;
            apply_active_state(*runtime);
            break;
        case ButtonBehavior::ProcessAndToggle:
        case ButtonBehavior::Request:
            start_process(*runtime);
            break;
    }
}

const char *page_title_text(PanelPage page)
{
    switch (page) {
        case PanelPage::Flight:
            return "FLIGHT";
        case PanelPage::Ship:
            return "SHIP";
        case PanelPage::Mining:
            return "MINING";
        case PanelPage::AntiAfk:
            return "ANTI-AFK";
        case PanelPage::System:
            return "SYSTEM";
    }
    return "FLIGHT";
}

void select_page(PanelPage page)
{
    if (current_page == page) {
        return;
    }

    current_page = page;
    // Construct only the selected page. Keeping all pages alive exceeds the
    // fixed LVGL heap on the target even though hidden objects are invisible.
    lv_async_call(rebuild_ui, nullptr);
}

void navigation_event_cb(lv_event_t *event)
{
    if (lv_event_get_code(event) != LV_EVENT_CLICKED) {
        return;
    }

    auto *runtime = static_cast<NavigationRuntime *>(lv_event_get_user_data(event));
    if (!page_transition.active && runtime != nullptr && runtime->available) {
        select_page(runtime->page);
    }
}

lv_obj_t *create_content_page(lv_obj_t *screen)
{
    lv_obj_t *page = lv_obj_create(screen);
    lv_obj_set_pos(page, 0, kHeaderHeight);
    lv_obj_set_size(page, kScreenWidth, kNavTop - kHeaderHeight);
    lv_obj_clear_flag(page, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_radius(page, 0, 0);
    lv_obj_set_style_bg_opa(page, LV_OPA_TRANSP, 0);
    lv_obj_set_style_border_width(page, 0, 0);
    lv_obj_set_style_pad_all(page, 0, 0);
    return page;
}

void update_afk_indicator();

void create_header(lv_obj_t *screen)
{
    const Theme &palette = theme();
    lv_obj_t *header = lv_obj_create(screen);
    lv_obj_set_pos(header, 0, 0);
    lv_obj_set_size(header, kScreenWidth, kHeaderHeight);
    lv_obj_clear_flag(header, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_radius(header, 0, 0);
    lv_obj_set_style_bg_color(header, color(palette.header), 0);
    lv_obj_set_style_bg_opa(header, LV_OPA_COVER, 0);
    lv_obj_set_style_border_side(header, LV_BORDER_SIDE_BOTTOM, 0);
    lv_obj_set_style_border_width(header, 1, 0);
    lv_obj_set_style_border_color(header, color(palette.border), 0);
    if (use_neumorphic_ui()) {
        lv_obj_set_style_bg_grad_dir(header, LV_GRAD_DIR_NONE, 0);
        lv_obj_set_style_border_color(header, color(palette.border), 0);
    }

    // Several official marks are intentionally black. A compact, brand-tinted
    // plate keeps their native artwork legible without recoloring it.
    lv_obj_t *logo_plate = lv_obj_create(header);
    lv_obj_set_size(logo_plate, 144, 54);
    lv_obj_align(logo_plate, LV_ALIGN_LEFT_MID, 6, 0);
    lv_obj_set_style_radius(logo_plate, palette.control_radius, 0);
    lv_obj_set_style_bg_color(logo_plate, color(palette.logo_surface), 0);
    lv_obj_set_style_bg_opa(logo_plate, LV_OPA_COVER, 0);
    lv_obj_set_style_border_color(logo_plate, color(palette.logo_border), 0);
    lv_obj_set_style_border_width(logo_plate, 1, 0);
    if (use_neumorphic_ui()) {
        // Keep the brand-tinted plate: several official marks are black
        // artwork and vanish if the plate collapses into the header color.
        lv_obj_set_style_border_color(logo_plate, color(palette.border), 0);
    }

    lv_obj_t *accent = lv_obj_create(header);
    lv_obj_set_size(accent, 4, 38);
    lv_obj_align(accent, LV_ALIGN_LEFT_MID, 158, 0);
    lv_obj_set_style_radius(accent, 2, 0);
    lv_obj_set_style_bg_color(accent, accent_on(palette.header), 0);
    lv_obj_set_style_bg_opa(accent, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(accent, 0, 0);

    page_title = lv_label_create(header);
    lv_label_set_text(page_title, page_title_text(current_page));
    lv_obj_align(page_title, LV_ALIGN_LEFT_MID, 178, 0);
    lv_obj_set_style_text_color(page_title, color(palette.text), 0);
    lv_obj_set_style_text_font(page_title, &sc_pad_font_jetbrains_mono_16, 0);

    // Guard-state pill next to the title, visible from every page.
    afk_indicator = lv_obj_create(header);
    lv_obj_set_size(afk_indicator, 96, 34);
    lv_obj_align(afk_indicator, LV_ALIGN_LEFT_MID, 330, 0);
    lv_obj_clear_flag(afk_indicator, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_radius(afk_indicator, palette.control_radius, 0);
    lv_obj_set_style_bg_opa(afk_indicator, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(afk_indicator, 1, 0);
    lv_obj_set_style_shadow_width(afk_indicator, 0, 0);
    lv_obj_set_style_pad_all(afk_indicator, 0, 0);

    afk_indicator_dot = lv_obj_create(afk_indicator);
    lv_obj_set_pos(afk_indicator_dot, 14, 14);
    lv_obj_set_size(afk_indicator_dot, 6, 6);
    lv_obj_set_style_radius(afk_indicator_dot, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_opa(afk_indicator_dot, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(afk_indicator_dot, 0, 0);

    afk_indicator_label = lv_label_create(afk_indicator);
    lv_obj_align(afk_indicator_label, LV_ALIGN_CENTER, 6, 0);
    lv_obj_set_style_text_font(afk_indicator_label, &sc_pad_font_jetbrains_mono_12, 0);
    update_afk_indicator();

    lv_obj_t *logo = lv_img_create(header);
    lv_img_set_src(logo, palette.logo);
    lv_obj_align(logo, LV_ALIGN_LEFT_MID, 12, 0);

    attach_mode_button = lv_btn_create(header);
    lv_obj_set_size(attach_mode_button, 154, 34);
    lv_obj_align(attach_mode_button, LV_ALIGN_RIGHT_MID, -166, 0);
    lv_obj_set_style_radius(attach_mode_button, palette.control_radius, LV_STATE_DEFAULT);
    lv_obj_set_style_bg_color(attach_mode_button, color(palette.surface), LV_STATE_DEFAULT);
    lv_obj_set_style_bg_opa(attach_mode_button, LV_OPA_COVER, LV_STATE_DEFAULT);
    lv_obj_set_style_border_color(attach_mode_button, color(palette.border), LV_STATE_DEFAULT);
    lv_obj_set_style_border_width(attach_mode_button, 1, LV_STATE_DEFAULT);
    lv_obj_set_style_shadow_width(attach_mode_button, 0, LV_STATE_DEFAULT);
    lv_obj_set_style_bg_color(attach_mode_button, color(palette.accent_surface), LV_STATE_CHECKED);
    lv_obj_set_style_border_color(attach_mode_button, color(palette.primary), LV_STATE_CHECKED);
    lv_obj_set_style_border_width(attach_mode_button, 1, LV_STATE_CHECKED);
    lv_obj_set_style_bg_color(attach_mode_button, color(palette.surface_pressed), LV_STATE_PRESSED);
    lv_obj_add_event_cb(attach_mode_button, attach_mode_event_cb, LV_EVENT_CLICKED, nullptr);

    attach_mode_label = lv_label_create(attach_mode_button);
    lv_label_set_text(attach_mode_label, attach_mode ? "ATTACH ON" : "ATTACH OFF");
    lv_obj_center(attach_mode_label);
    lv_obj_set_style_text_color(attach_mode_label, attach_mode ? accent_on(palette.accent_surface) : color(palette.text), LV_STATE_DEFAULT);
    lv_obj_set_style_text_font(attach_mode_label, &sc_pad_font_jetbrains_mono_12, LV_STATE_DEFAULT);
    if (attach_mode) {
        lv_obj_add_state(attach_mode_button, LV_STATE_CHECKED);
    }

    lv_obj_t *status = lv_obj_create(header);
    lv_obj_set_size(status, 134, 34);
    lv_obj_align(status, LV_ALIGN_RIGHT_MID, -20, 0);
    lv_obj_clear_flag(status, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_radius(status, palette.control_radius, 0);
    lv_obj_set_style_bg_color(status, color(palette.accent_surface), 0);
    lv_obj_set_style_bg_opa(status, LV_OPA_COVER, 0);
    lv_obj_set_style_border_color(status, color(palette.border), 0);
    lv_obj_set_style_border_width(status, 1, 0);
    lv_obj_set_style_pad_all(status, 0, 0);

    lv_obj_t *dot = lv_obj_create(status);
    lv_obj_set_pos(dot, 64, 24);
    lv_obj_set_size(dot, 6, 6);
    lv_obj_set_style_radius(dot, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(dot, color(palette.primary), 0);
    lv_obj_set_style_bg_opa(dot, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(dot, 0, 0);

    lv_obj_t *status_label = lv_label_create(status);
    lv_label_set_text(status_label, "USB HID");
    lv_obj_set_pos(status_label, 0, 4);
    lv_obj_set_width(status_label, 134);
    lv_obj_set_style_text_align(status_label, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_set_style_text_color(status_label, color(palette.text), 0);
    lv_obj_set_style_text_font(status_label, &sc_pad_font_jetbrains_mono_12, 0);
}

void create_action_button(lv_obj_t *screen, int index)
{
    constexpr int button_width = 233;
    constexpr int button_height = 132;
    constexpr int horizontal_gap = 14;
    constexpr int vertical_gap = 12;
    constexpr int start_x = 24;
    constexpr int start_y = 18;

    const ActionSpec &spec = kActions[index];
    ActionRuntime &runtime = action_runtime[index];
    runtime.spec = &spec;

    // Apply a spec's default state once; later rebuilds (theme/page changes)
    // must preserve whatever the operator has toggled since boot.
    ActionState &state = state_for(runtime);
    if (!state.initialized) {
        state.active = spec.initially_active;
        state.initialized = true;
    }

    const int column = index % 4;
    const int row = index / 4;

    lv_obj_t *button = lv_btn_create(screen);
    runtime.button = button;
    lv_obj_set_pos(
        button,
        start_x + column * (button_width + horizontal_gap),
        start_y + row * (button_height + vertical_gap));
    lv_obj_set_size(button, button_width, button_height);
    lv_obj_add_style(button, &style_flight_action, LV_STATE_DEFAULT);
    lv_obj_add_style(button, &style_flight_action_active, LV_STATE_CHECKED);
    lv_obj_add_style(button, &style_flight_action_transition, LV_STATE_USER_1);
    lv_obj_add_style(button, &style_flight_action_pressed, LV_STATE_PRESSED);
    create_physical_button_layers(button, runtime.layers, button_width, button_height);
    lv_obj_add_event_cb(button, physical_button_feedback_event_cb, LV_EVENT_ALL, &runtime.layers);
    lv_obj_add_event_cb(button, action_event_cb, LV_EVENT_CLICKED, &runtime);

    lv_obj_t *number = lv_label_create(button);
    lv_label_set_text(number, spec.number);
    lv_obj_set_pos(number, 15, 13);
    lv_obj_set_style_text_color(number, accent_on(theme().surface), 0);
    lv_obj_set_style_text_color(number, lv_color_black(), LV_STATE_USER_1);
    lv_obj_set_style_text_font(number, &sc_pad_font_jetbrains_mono_12, 0);

    runtime.label = lv_label_create(button);
    lv_obj_center(runtime.label);
    lv_obj_set_style_text_color(runtime.label, color(theme().text), 0);
    lv_obj_set_style_text_color(runtime.label, lv_color_black(), LV_STATE_USER_1);

    if (use_neumorphic_ui()) {
        lv_obj_set_style_text_color(number, color(theme().local_state_text), LV_STATE_CHECKED);
        lv_obj_set_style_text_color(runtime.label, color(theme().local_state_text), LV_STATE_CHECKED);
    }

    if (state_for(runtime).processing) {
        resume_process(runtime);
    } else {
        apply_active_state(runtime);
    }
}

lv_obj_t *create_control_section(lv_obj_t *page, int x, const char *title)
{
    lv_obj_t *section = lv_obj_create(page);
    lv_obj_set_pos(section, x, 18);
    lv_obj_set_size(section, 479, 424);
    lv_obj_clear_flag(section, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_radius(section, theme().action_radius, 0);
    lv_obj_set_style_bg_color(section, color(theme().accent_surface), 0);
    lv_obj_set_style_bg_opa(section, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(section, 1, 0);
    lv_obj_set_style_border_color(section, color(theme().border), 0);
    lv_obj_set_style_shadow_width(section, 0, 0);
    lv_obj_set_style_pad_all(section, 0, 0);
    if (use_neumorphic_ui()) {
        // Sections become shallow recessed wells; their controls provide the
        // stronger relief, keeping the hierarchy readable on a small LCD.
        lv_obj_set_style_bg_color(section, color(theme().screen), 0);
        lv_obj_set_style_border_color(section, color(theme().border), 0);
        lv_obj_set_style_border_width(section, 1, 0);
    }

    lv_obj_t *heading = lv_label_create(section);
    lv_label_set_text(heading, title);
    lv_obj_set_pos(heading, 16, 17);
    lv_obj_set_style_text_color(heading, accent_on(theme().screen), 0);
    lv_obj_set_style_text_font(heading, &sc_pad_font_jetbrains_mono_12, 0);
    return section;
}

void create_ship_control_button(
    lv_obj_t *section,
    int index,
    Command command,
    const char *label,
    int x,
    int y,
    int width,
    int height)
{
    ShipControlRuntime &runtime = ship_controls[index];
    runtime.command = command;
    lv_obj_t *button = lv_btn_create(section);
    runtime.button = button;
    lv_obj_set_pos(button, x, y);
    lv_obj_set_size(button, width, height);
    lv_obj_add_style(button, &style_flight_action, LV_STATE_DEFAULT);
    lv_obj_add_style(button, &style_flight_action_pressed, LV_STATE_PRESSED);
    create_physical_button_layers(button, runtime.layers, width, height);
    lv_obj_add_event_cb(button, physical_button_feedback_event_cb, LV_EVENT_ALL, &runtime.layers);
    lv_obj_add_event_cb(
        button,
        [](lv_event_t *event) {
            if (lv_event_get_code(event) != LV_EVENT_CLICKED) {
                return;
            }
            const auto *control = static_cast<const ShipControlRuntime *>(lv_event_get_user_data(event));
            if (control != nullptr) {
                send_command(control->command);
            }
        },
        LV_EVENT_CLICKED,
        &runtime);

    lv_obj_t *button_label = lv_label_create(button);
    lv_label_set_text(button_label, label);
    lv_obj_center(button_label);
    lv_obj_set_style_text_color(button_label, color(theme().text), 0);
    lv_obj_set_style_text_color(button_label, lv_color_black(), LV_STATE_USER_1);
    lv_obj_set_style_text_font(button_label, &sc_pad_font_jetbrains_mono_16, 0);
}

void create_ship_page(lv_obj_t *page)
{
    auto create_panel = [](lv_obj_t *parent, int x, int y, int width, int height, const char *title) {
        lv_obj_t *panel = lv_obj_create(parent);
        lv_obj_set_pos(panel, x, y);
        lv_obj_set_size(panel, width, height);
        lv_obj_clear_flag(panel, LV_OBJ_FLAG_SCROLLABLE);
        lv_obj_set_style_radius(panel, theme().action_radius, 0);
        lv_obj_set_style_bg_color(panel, color(theme().accent_surface), 0);
        lv_obj_set_style_bg_opa(panel, LV_OPA_COVER, 0);
        lv_obj_set_style_border_width(panel, 1, 0);
        lv_obj_set_style_border_color(panel, color(theme().border), 0);
        lv_obj_set_style_shadow_width(panel, 0, 0);
        lv_obj_set_style_pad_all(panel, 0, 0);
        if (use_neumorphic_ui()) {
            lv_obj_set_style_bg_color(panel, color(theme().screen), 0);
        }

        lv_obj_t *heading = lv_label_create(panel);
        lv_label_set_text(heading, title);
        lv_obj_set_pos(heading, 14, 10);
        lv_obj_set_style_text_color(heading, accent_on(theme().screen), 0);
        lv_obj_set_style_text_font(heading, &sc_pad_font_jetbrains_mono_12, 0);
        return panel;
    };

    auto create_text = [](lv_obj_t *parent, const char *text, int x, int y, const lv_font_t *font, lv_color_t text_color) {
        lv_obj_t *label = lv_label_create(parent);
        lv_label_set_text(label, text);
        lv_obj_set_pos(label, x, y);
        lv_obj_set_style_text_color(label, text_color, 0);
        lv_obj_set_style_text_font(label, font, 0);
        return label;
    };

    // The top strip carries only compact indicators. The telemetry view will
    // replace these demo values without changing the visual hierarchy.
    lv_obj_t *status = create_panel(page, 24, 14, 976, 46, "SHIP");
    create_text(status, "ONLINE", 90, 13, &sc_pad_font_jetbrains_mono_16, color(theme().primary));
    create_text(status, "SCM", 232, 13, &sc_pad_font_jetbrains_mono_16, color(theme().text));
    create_text(status, "GEAR DOWN", 310, 13, &sc_pad_font_jetbrains_mono_16, color(theme().text));
    create_text(status, "LIGHTS ON", 478, 13, &sc_pad_font_jetbrains_mono_16, color(theme().text));
    create_text(status, "DOORS LOCKED", 638, 13, &sc_pad_font_jetbrains_mono_16, color(theme().text));
    create_text(status, "ALERT CLEAR", 830, 13, &sc_pad_font_jetbrains_mono_16, color(theme().primary));

    lv_obj_t *shields = create_panel(page, 24, 74, 590, 330, "SHIELD STATUS");
    create_text(shields, "BUBBLE SHIELD", 18, 42, &sc_pad_font_jetbrains_mono_12, color(theme().muted_text));
    create_text(shields, "100%", 18, 62, &sc_pad_font_jetbrains_mono_20, color(theme().primary));
    create_text(shields, "QUADRANT DATA", 460, 42, &sc_pad_font_jetbrains_mono_12, color(theme().muted_text));
    create_text(shields, "4 FACES", 474, 60, &sc_pad_font_jetbrains_mono_12, color(theme().primary));

    // A simple top-down hull silhouette keeps the direction model legible.
    lv_obj_t *hull = lv_obj_create(shields);
    lv_obj_set_pos(hull, 244, 100);
    lv_obj_set_size(hull, 118, 145);
    lv_obj_clear_flag(hull, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_radius(hull, 18, 0);
    lv_obj_set_style_bg_color(hull, color(theme().screen), 0);
    lv_obj_set_style_bg_opa(hull, LV_OPA_COVER, 0);
    lv_obj_set_style_border_width(hull, 2, 0);
    lv_obj_set_style_border_color(hull, color(theme().primary), 0);
    lv_obj_set_style_pad_all(hull, 0, 0);
    create_text(hull, "SHIP", 31, 42, &sc_pad_font_jetbrains_mono_16, color(theme().text));
    create_text(hull, "100%", 25, 72, &sc_pad_font_jetbrains_mono_20, color(theme().primary));
    create_text(hull, "HULL", 38, 103, &sc_pad_font_jetbrains_mono_12, color(theme().muted_text));

    create_text(shields, "FRONT", 280, 66, &sc_pad_font_jetbrains_mono_12, color(theme().muted_text));
    create_text(shields, "100%", 280, 82, &sc_pad_font_jetbrains_mono_12, color(theme().primary));
    create_text(shields, "LEFT", 144, 145, &sc_pad_font_jetbrains_mono_12, color(theme().muted_text));
    create_text(shields, "100%", 144, 184, &sc_pad_font_jetbrains_mono_12, color(theme().primary));
    create_text(shields, "RIGHT", 401, 145, &sc_pad_font_jetbrains_mono_12, color(theme().muted_text));
    create_text(shields, "100%", 401, 184, &sc_pad_font_jetbrains_mono_12, color(theme().primary));
    create_text(shields, "REAR", 280, 246, &sc_pad_font_jetbrains_mono_12, color(theme().muted_text));
    create_text(shields, "100%", 280, 264, &sc_pad_font_jetbrains_mono_12, color(theme().primary));
    create_text(shields, "UP", 497, 83, &sc_pad_font_jetbrains_mono_12, color(theme().muted_text));
    create_text(shields, "DOWN", 486, 217, &sc_pad_font_jetbrains_mono_12, color(theme().muted_text));

    create_ship_control_button(shields, 0, Command::ShieldUp, "+", 510, 99, 54, 32);
    create_ship_control_button(shields, 1, Command::ShieldFront, "+", 276, 54, 54, 28);
    create_ship_control_button(shields, 2, Command::ShieldLeft, "+", 174, 158, 54, 32);
    create_ship_control_button(shields, 3, Command::ResetShields, "RESET", 474, 42, 76, 28);
    create_ship_control_button(shields, 4, Command::ShieldRight, "+", 368, 158, 54, 32);
    create_ship_control_button(shields, 5, Command::ShieldRear, "+", 276, 292, 54, 28);
    create_ship_control_button(shields, 6, Command::ShieldDown, "+", 510, 233, 54, 32);

    lv_obj_t *readouts = create_panel(page, 632, 74, 368, 330, "SYSTEM READOUT");
    create_text(readouts, "ALERTS", 16, 42, &sc_pad_font_jetbrains_mono_12, color(theme().muted_text));
    lv_obj_t *alert_led = lv_obj_create(readouts);
    lv_obj_set_pos(alert_led, 16, 66);
    lv_obj_set_size(alert_led, 14, 14);
    lv_obj_set_style_radius(alert_led, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_color(alert_led, color(theme().primary), 0);
    lv_obj_set_style_border_width(alert_led, 0, 0);
    create_text(readouts, "CLEAR", 40, 62, &sc_pad_font_jetbrains_mono_16, color(theme().primary));
    create_text(readouts, "No active annunciators", 16, 88, &sc_pad_font_jetbrains_mono_12, color(theme().muted_text));
    create_text(readouts, "HULL", 16, 116, &sc_pad_font_jetbrains_mono_12, color(theme().muted_text));
    create_text(readouts, "100%", 286, 112, &sc_pad_font_jetbrains_mono_20, color(theme().primary));
    create_text(readouts, "POWER", 16, 145, &sc_pad_font_jetbrains_mono_12, color(theme().muted_text));
    create_text(readouts, "WEAPONS  33%", 16, 168, &sc_pad_font_jetbrains_mono_12, color(theme().text));
    create_text(readouts, "ENGINES  33%", 16, 190, &sc_pad_font_jetbrains_mono_12, color(theme().text));
    create_text(readouts, "SHIELDS  34%", 16, 212, &sc_pad_font_jetbrains_mono_12, color(theme().text));
    create_text(readouts, "QUANTUM", 16, 240, &sc_pad_font_jetbrains_mono_12, color(theme().muted_text));
    create_text(readouts, "READY", 286, 236, &sc_pad_font_jetbrains_mono_16, color(theme().primary));
    create_text(readouts, "ETA  --:--", 16, 264, &sc_pad_font_jetbrains_mono_12, color(theme().text));
    create_text(readouts, "VTOL OFF   LANDED YES", 16, 286, &sc_pad_font_jetbrains_mono_12, color(theme().muted_text));

    // Keep the established command surface available, but make it subordinate
    // to the telemetry readouts instead of turning the whole page into a grid.
    create_ship_control_button(readouts, 7, Command::PowerWeapons, "WPN +", 16, 306, 76, 24);
    create_ship_control_button(readouts, 8, Command::PowerEngines, "ENG +", 102, 306, 76, 24);
    create_ship_control_button(readouts, 9, Command::PowerShields, "SHD +", 188, 306, 76, 24);
    create_ship_control_button(readouts, 10, Command::ResetPower, "RESET", 274, 306, 78, 24);
}

void create_system_page(lv_obj_t *page)
{
    lv_obj_t *themes = create_control_section(page, 24, "MANUFACTURER THEME");
    lv_obj_t *current = lv_label_create(themes);
    lv_label_set_text_fmt(current, "CURRENT: %s", theme().short_name);
    lv_obj_set_pos(current, 15, 44);
    lv_obj_set_style_text_color(current, color(theme().muted_text), 0);
    lv_obj_set_style_text_font(current, &sc_pad_font_jetbrains_mono_12, 0);

    for (int i = 0; i < kThemeCount; ++i) {
        const Theme &candidate = kThemes[i];
        ThemeSelectionRuntime &selection = theme_selection_runtime[i];
        selection.index = static_cast<uint8_t>(i);

        lv_obj_t *choice = lv_btn_create(themes);
        lv_obj_set_pos(choice, 15, 69 + i * 47);
        lv_obj_set_size(choice, 449, 38);
        lv_obj_set_style_radius(choice, candidate.control_radius, 0);
        lv_obj_set_style_bg_color(choice, color(candidate.accent_surface), 0);
        lv_obj_set_style_bg_opa(choice, LV_OPA_COVER, 0);
        lv_obj_set_style_border_color(choice, color(candidate.primary), 0);
        lv_obj_set_style_border_width(choice, i == current_theme ? 2 : 1, 0);
        lv_obj_set_style_shadow_width(choice, 0, 0);
        lv_obj_set_style_pad_all(choice, 0, 0);
        lv_obj_set_style_bg_color(choice, color(candidate.surface_pressed), LV_STATE_PRESSED);
        if (use_neumorphic_ui()) {
            lv_obj_set_style_bg_color(choice, color(candidate.surface), 0);
            set_shadow_mask(choice, 449, 38);
            lv_obj_set_style_bg_img_src(choice, sc_pad_neu_image(441, 30, SC_PAD_NEU_INSET), LV_STATE_PRESSED);
            lv_obj_set_style_border_color(choice, color(i == current_theme ? candidate.primary : candidate.border), 0);
        }
        lv_obj_add_event_cb(choice, theme_choice_event_cb, LV_EVENT_CLICKED, &selection);

        lv_obj_t *name = lv_label_create(choice);
        lv_label_set_text(name, candidate.short_name);
        lv_obj_align(name, LV_ALIGN_LEFT_MID, 14, 0);
        lv_obj_set_style_text_color(name, color(candidate.text), 0);
        lv_obj_set_style_text_font(name, &sc_pad_font_jetbrains_mono_16, 0);

        lv_obj_t *state = lv_label_create(choice);
        lv_label_set_text(state, i == current_theme ? "ACTIVE" : "SELECT");
        lv_obj_align(state, LV_ALIGN_RIGHT_MID, -14, 0);
        lv_obj_set_style_text_color(state, color(i == current_theme ? candidate.primary : candidate.muted_text), 0);
        lv_obj_set_style_text_font(state, &sc_pad_font_jetbrains_mono_12, 0);
    }

    lv_obj_t *section = create_control_section(page, 521, "PANEL SETTINGS");
#if SC_PAD_ENABLE_DYNAMIC_ROTATION
    lv_obj_t *description = lv_label_create(section);
    lv_label_set_text(description, "ROTATES DISPLAY AND TOUCH 180 DEG\nSAVED AFTER RESTART");
    lv_obj_set_pos(description, 16, 51);
    lv_obj_set_style_text_color(description, color(theme().muted_text), 0);
    lv_obj_set_style_text_font(description, &sc_pad_font_jetbrains_mono_12, 0);

    lv_obj_t *orientation_button = lv_btn_create(section);
    lv_obj_set_size(orientation_button, 449, 190);
    lv_obj_align(orientation_button, LV_ALIGN_CENTER, 0, 45);
    lv_obj_add_style(orientation_button, &style_action, LV_STATE_DEFAULT);
    lv_obj_add_style(orientation_button, &style_action_pressed, LV_STATE_PRESSED);
    if (use_neumorphic_ui()) {
        set_shadow_mask(orientation_button, 449, 190);
    }
    lv_obj_add_event_cb(
        orientation_button,
        [](lv_event_t *event) {
            if (lv_event_get_code(event) == LV_EVENT_CLICKED) {
                // Orientation is local hardware configuration: it must work
                // even while ATTACH is off and never produces a HID key.
                send_command(Command::ToggleOrientation);
            }
        },
        LV_EVENT_CLICKED,
        nullptr);

    lv_obj_t *button_title = lv_label_create(orientation_button);
    lv_label_set_text(button_title, orientation_180 ? "RETURN TO 0 DEG" : "ROTATE 180 DEG");
    lv_obj_align(button_title, LV_ALIGN_CENTER, 0, -18);
    lv_obj_set_style_text_color(button_title, color(theme().text), 0);
    lv_obj_set_style_text_font(button_title, &sc_pad_font_jetbrains_mono_20, 0);

    lv_obj_t *button_detail = lv_label_create(orientation_button);
    lv_label_set_text(
        button_detail,
        orientation_180 ? "CURRENT: 180 DEG | USB EDGE: RIGHT" : "CURRENT: 0 DEG | USB EDGE: LEFT");
    lv_obj_align(button_detail, LV_ALIGN_CENTER, 0, 26);
    lv_obj_set_style_text_color(button_detail, color(theme().muted_text), 0);
    lv_obj_set_style_text_font(button_detail, &sc_pad_font_jetbrains_mono_12, 0);
#else
    lv_obj_t *status = lv_label_create(section);
    lv_label_set_text(status, "DISPLAY ORIENTATION FIXED");
    lv_obj_align(status, LV_ALIGN_CENTER, 0, -12);
    lv_obj_set_style_text_color(status, color(theme().text), 0);
    lv_obj_set_style_text_font(status, &sc_pad_font_jetbrains_mono_20, 0);

    lv_obj_t *detail = lv_label_create(section);
    lv_label_set_text(detail, "SYSTEM CONTROLS RESERVED");
    lv_obj_align(detail, LV_ALIGN_CENTER, 0, 26);
    lv_obj_set_style_text_color(detail, color(theme().muted_text), 0);
    lv_obj_set_style_text_font(detail, &sc_pad_font_jetbrains_mono_12, 0);
#endif
}

void update_mining_presentation()
{
    for (int i = 0; i < 3; ++i) {
        lv_obj_t *button = mining_controls[2 + i].button;
        if (mining_state.modules[i]) {
            lv_obj_add_state(button, LV_STATE_CHECKED);
        } else {
            lv_obj_clear_state(button, LV_STATE_CHECKED);
        }
        sync_physical_button_layers(mining_controls[2 + i].layers, button);
    }

    MiningControlRuntime &collect = mining_controls[5];
    lv_label_set_text(collect.label, mining_state.collect_mode ? "COLLECT ON" : "COLLECT MODE");
    if (mining_state.collect_mode) {
        lv_obj_add_state(collect.button, LV_STATE_CHECKED);
    } else {
        lv_obj_clear_state(collect.button, LV_STATE_CHECKED);
    }
    sync_physical_button_layers(collect.layers, collect.button);
}

void mining_control_event_cb(lv_event_t *event)
{
    if (lv_event_get_code(event) != LV_EVENT_CLICKED) {
        return;
    }

    auto *runtime = static_cast<MiningControlRuntime *>(lv_event_get_user_data(event));
    if (runtime == nullptr) {
        return;
    }

    if (page_transition.active) {
        return;
    }

    send_command(runtime->command);

    switch (runtime->control) {
        case MiningControl::LaserDecrease:
        case MiningControl::LaserIncrease:
            // Deliberately no local power estimate: the game does not report
            // its current laser setting back to this panel.
            break;
        case MiningControl::Module1:
        case MiningControl::Module2:
        case MiningControl::Module3: {
            const int module = static_cast<int>(runtime->control) - static_cast<int>(MiningControl::Module1);
            mining_state.modules[module] = !mining_state.modules[module];
            break;
        }
        case MiningControl::CollectMode:
            mining_state.collect_mode = !mining_state.collect_mode;
            break;
        case MiningControl::ExitMining:
            start_page_transition(PanelPage::Flight, runtime->button);
            return;
    }

    update_mining_presentation();
}

void create_mining_button(
    lv_obj_t *section,
    int index,
    MiningControl control,
    Command command,
    const char *label,
    int x,
    int y,
    int width,
    int height,
    bool primary = false)
{
    MiningControlRuntime &runtime = mining_controls[index];
    runtime.control = control;
    runtime.command = command;
    runtime.button = lv_btn_create(section);
    lv_obj_set_pos(runtime.button, x, y);
    lv_obj_set_size(runtime.button, width, height);
    lv_obj_add_style(runtime.button, &style_flight_action, LV_STATE_DEFAULT);
    lv_obj_add_style(runtime.button, &style_flight_action_active, LV_STATE_CHECKED);
    lv_obj_add_style(runtime.button, &style_flight_action_transition, LV_STATE_USER_1);
    lv_obj_add_style(runtime.button, &style_flight_action_pressed, LV_STATE_PRESSED);
    create_physical_button_layers(runtime.button, runtime.layers, width, height);
    lv_obj_add_event_cb(runtime.button, physical_button_feedback_event_cb, LV_EVENT_ALL, &runtime.layers);
    lv_obj_add_event_cb(runtime.button, mining_control_event_cb, LV_EVENT_CLICKED, &runtime);

    runtime.label = lv_label_create(runtime.button);
    lv_label_set_text(runtime.label, label);
    lv_obj_center(runtime.label);
    lv_obj_set_style_text_color(runtime.label, color(theme().text), 0);
    lv_obj_set_style_text_color(runtime.label, lv_color_black(), LV_STATE_USER_1);
    lv_obj_set_style_text_color(runtime.label, color(theme().local_state_text), LV_STATE_CHECKED);
    lv_obj_set_style_text_font(
        runtime.label,
        primary ? &sc_pad_font_jetbrains_mono_20 : &sc_pad_font_jetbrains_mono_16,
        0);
}

void create_mining_page(lv_obj_t *page)
{
    constexpr int kSectionWidth = 479;
    constexpr int kSectionGap = 18;
    constexpr int kControlWidth = 137;
    constexpr int kAuxiliaryHeight = 56;
    constexpr int kPrimaryHeight = 222;

    lv_obj_t *laser = create_control_section(page, 24, "LASER POWER");
    create_mining_button(laser, 5, MiningControl::CollectMode, Command::CollectMode, "COLLECT MODE", 15, 65, 449, kAuxiliaryHeight);
    create_mining_button(laser, 0, MiningControl::LaserDecrease, Command::LaserPowerDecrease, "POWER -", 15, 142, 213, kPrimaryHeight, true);
    create_mining_button(laser, 1, MiningControl::LaserIncrease, Command::LaserPowerIncrease, "POWER +", 251, 142, 213, kPrimaryHeight, true);

    lv_obj_t *modules = create_control_section(page, 24 + kSectionWidth + kSectionGap, "MINING MODULES");
    create_mining_button(modules, 6, MiningControl::ExitMining, Command::ExitMining, "EXIT MINING", 15, 65, 449, kAuxiliaryHeight);
    create_mining_button(modules, 2, MiningControl::Module1, Command::MiningModule1, "MODULE 1", 15, 142, kControlWidth, kPrimaryHeight);
    create_mining_button(modules, 3, MiningControl::Module2, Command::MiningModule2, "MODULE 2", 171, 142, kControlWidth, kPrimaryHeight);
    create_mining_button(modules, 4, MiningControl::Module3, Command::MiningModule3, "MODULE 3", 327, 142, kControlWidth, kPrimaryHeight);

    update_mining_presentation();
}

uint32_t afk_random()
{
    // xorshift32, seeded from the boot tick and stirred by every AFK control
    // press. The goal is a non-obvious cadence, not cryptographic quality.
    if (afk_rng_state == 0) {
        afk_rng_state = lv_tick_get() ^ 0x9E3779B9u;
        if (afk_rng_state == 0) {
            afk_rng_state = 0x2545F491u;
        }
    }
    afk_rng_state ^= afk_rng_state << 13;
    afk_rng_state ^= afk_rng_state >> 17;
    afk_rng_state ^= afk_rng_state << 5;
    return afk_rng_state;
}

bool afk_pool_empty()
{
    for (bool key_enabled : afk_state.key_pool) {
        if (key_enabled) {
            return false;
        }
    }
    return true;
}

void schedule_afk_fire()
{
    const auto &range = kAfkIntervalRanges[afk_state.interval_index];
    const uint32_t span = range[1] - range[0] + 1;
    afk_next_fire_ms = lv_tick_get() + range[0] + afk_random() % span;
}

void afk_fire_random_key()
{
    if (afk_pool_empty()) {
        return;
    }
    uint8_t pick = static_cast<uint8_t>(afk_random() % 7);
    while (!afk_state.key_pool[pick]) {
        pick = static_cast<uint8_t>((pick + 1) % 7);
    }
    send_command(kAfkKeyCommands[pick]);
}

void update_afk_countdown()
{
    if (afk_next_label == nullptr) {
        return;
    }
    if (!afk_state.enabled) {
        lv_label_set_text(afk_next_label, "NEXT KEY IN --:--");
        return;
    }
    if (afk_pool_empty()) {
        lv_label_set_text(afk_next_label, "KEY POOL EMPTY");
        return;
    }
    int32_t remaining_ms = static_cast<int32_t>(afk_next_fire_ms - lv_tick_get());
    if (remaining_ms < 0) {
        remaining_ms = 0;
    }
    const uint32_t total_s = (static_cast<uint32_t>(remaining_ms) + 999) / 1000;
    lv_label_set_text_fmt(
        afk_next_label,
        "NEXT KEY IN %u:%02u",
        static_cast<unsigned>(total_s / 60),
        static_cast<unsigned>(total_s % 60));
}

// Elapsed guard time shown inside the master button. It survives page
// rebuilds through AfkState::started_ms and is driven by the one-second guard
// timer; when the guard is off it reads 00:00.
void update_afk_elapsed()
{
    if (afk_elapsed_label == nullptr) {
        return;
    }
    uint32_t elapsed_s = 0;
    if (afk_state.enabled) {
        elapsed_s = (lv_tick_get() - afk_state.started_ms) / 1000;
    }
    const uint32_t hours = elapsed_s / 3600;
    const uint32_t minutes = (elapsed_s / 60) % 60;
    const uint32_t seconds = elapsed_s % 60;
    if (hours > 0) {
        lv_label_set_text_fmt(
            afk_elapsed_label,
            "%u:%02u:%02u",
            static_cast<unsigned>(hours),
            static_cast<unsigned>(minutes),
            static_cast<unsigned>(seconds));
    } else {
        lv_label_set_text_fmt(
            afk_elapsed_label,
            "%02u:%02u",
            static_cast<unsigned>(minutes),
            static_cast<unsigned>(seconds));
    }
}

void afk_timer_cb(lv_timer_t *)
{
    if (!afk_state.enabled) {
        return;
    }
    if (!afk_pool_empty() &&
        static_cast<int32_t>(lv_tick_get() - afk_next_fire_ms) >= 0) {
        afk_fire_random_key();
        schedule_afk_fire();
    }
    update_afk_elapsed();
    update_afk_countdown();
}

void set_afk_enabled(bool enabled)
{
    afk_state.enabled = enabled;
    if (enabled) {
        afk_state.started_ms = lv_tick_get();
        schedule_afk_fire();
        if (afk_timer == nullptr) {
            afk_timer = lv_timer_create(afk_timer_cb, 1000, nullptr);
        }
    } else if (afk_timer != nullptr) {
        lv_timer_del(afk_timer);
        afk_timer = nullptr;
    }
}

// Mirrors the guard state into the header pill. Safe to call on any page: the
// header is rebuilt with the page, so the pointers are null-checked.
void update_afk_indicator()
{
    if (afk_indicator == nullptr) {
        return;
    }
    const Theme &palette = theme();
    const bool on = afk_state.enabled;
    const lv_color_t accent = accent_on(palette.accent_surface);
    lv_obj_set_style_bg_color(afk_indicator, color(on ? palette.accent_surface : palette.surface), 0);
    lv_obj_set_style_border_color(afk_indicator, on ? accent : color(palette.border), 0);
    lv_obj_set_style_bg_color(afk_indicator_dot, on ? accent : color(palette.muted_text), 0);
    lv_obj_set_style_text_color(afk_indicator_label, on ? accent : color(palette.muted_text), 0);
    lv_label_set_text(afk_indicator_label, on ? "AFK ON" : "AFK");
}

void update_afk_presentation()
{
    AfkControlRuntime &master = afk_controls[0];
    lv_label_set_text(master.label, afk_state.enabled ? "AFK GUARD ON" : "AFK GUARD OFF");
    set_visual_state(master.button, LV_STATE_CHECKED, afk_state.enabled);
    sync_physical_button_layers(master.layers, master.button);

    if (afk_master_detail != nullptr) {
        lv_label_set_text(
            afk_master_detail,
            afk_state.enabled ? "RANDOM KEY EVERY FEW MINUTES" : "TAP TO START ANTI-IDLE");
    }
    if (afk_status_label != nullptr) {
        lv_label_set_text(afk_status_label, afk_state.enabled ? "STATUS: ACTIVE" : "STATUS: STANDBY");
    }
    update_afk_elapsed();
    update_afk_countdown();

    for (int i = 0; i < 3; ++i) {
        AfkControlRuntime &runtime = afk_controls[1 + i];
        set_visual_state(runtime.button, LV_STATE_CHECKED, afk_state.interval_index == i);
        sync_physical_button_layers(runtime.layers, runtime.button);
    }
    for (int i = 0; i < 7; ++i) {
        AfkControlRuntime &runtime = afk_controls[4 + i];
        set_visual_state(runtime.button, LV_STATE_CHECKED, afk_state.key_pool[i]);
        sync_physical_button_layers(runtime.layers, runtime.button);
    }
    update_afk_indicator();
}

void afk_control_event_cb(lv_event_t *event)
{
    if (lv_event_get_code(event) != LV_EVENT_CLICKED) {
        return;
    }

    auto *runtime = static_cast<AfkControlRuntime *>(lv_event_get_user_data(event));
    if (runtime == nullptr || page_transition.active) {
        return;
    }

    afk_rng_state ^= lv_tick_get();
    switch (runtime->control) {
        case AfkControl::MasterToggle:
            set_afk_enabled(!afk_state.enabled);
            break;
        case AfkControl::Interval1Min:
            afk_state.interval_index = 0;
            if (afk_state.enabled) {
                schedule_afk_fire();
            }
            break;
        case AfkControl::Interval5Min:
            afk_state.interval_index = 1;
            if (afk_state.enabled) {
                schedule_afk_fire();
            }
            break;
        case AfkControl::Interval10Min:
            afk_state.interval_index = 2;
            if (afk_state.enabled) {
                schedule_afk_fire();
            }
            break;
        case AfkControl::TestFire:
            // One immediate pulse from the pool, to verify the host receives
            // the anti-idle keys without waiting for the next interval.
            afk_fire_random_key();
            break;
        default: {
            const int key_index =
                static_cast<int>(runtime->control) - static_cast<int>(AfkControl::KeySpace);
            afk_state.key_pool[key_index] = !afk_state.key_pool[key_index];
            break;
        }
    }

    update_afk_presentation();
}

void create_afk_button(
    lv_obj_t *section,
    int index,
    AfkControl control,
    const char *label,
    int x,
    int y,
    int width,
    int height,
    bool primary = false)
{
    AfkControlRuntime &runtime = afk_controls[index];
    runtime.control = control;
    runtime.button = lv_btn_create(section);
    lv_obj_set_pos(runtime.button, x, y);
    lv_obj_set_size(runtime.button, width, height);
    lv_obj_add_style(runtime.button, &style_flight_action, LV_STATE_DEFAULT);
    lv_obj_add_style(runtime.button, &style_flight_action_active, LV_STATE_CHECKED);
    lv_obj_add_style(runtime.button, &style_flight_action_transition, LV_STATE_USER_1);
    lv_obj_add_style(runtime.button, &style_flight_action_pressed, LV_STATE_PRESSED);
    create_physical_button_layers(runtime.button, runtime.layers, width, height);
    lv_obj_add_event_cb(runtime.button, physical_button_feedback_event_cb, LV_EVENT_ALL, &runtime.layers);
    lv_obj_add_event_cb(runtime.button, afk_control_event_cb, LV_EVENT_CLICKED, &runtime);

    runtime.label = lv_label_create(runtime.button);
    lv_label_set_text(runtime.label, label);
    lv_obj_center(runtime.label);
    lv_obj_set_style_text_color(runtime.label, color(theme().text), 0);
    lv_obj_set_style_text_color(runtime.label, lv_color_black(), LV_STATE_USER_1);
    lv_obj_set_style_text_color(runtime.label, color(theme().local_state_text), LV_STATE_CHECKED);
    lv_obj_set_style_text_font(
        runtime.label,
        primary ? &sc_pad_font_jetbrains_mono_20 : &sc_pad_font_jetbrains_mono_16,
        0);
}

void create_afk_section_label(lv_obj_t *section, const char *text, int x, int y)
{
    lv_obj_t *label = lv_label_create(section);
    lv_label_set_text(label, text);
    lv_obj_set_pos(label, x, y);
    lv_obj_set_style_text_color(label, color(theme().muted_text), 0);
    lv_obj_set_style_text_font(label, &sc_pad_font_jetbrains_mono_12, 0);
}

void create_antiafk_page(lv_obj_t *page)
{
    lv_obj_t *guard = create_control_section(page, 24, "AFK GUARD");

    afk_status_label = lv_label_create(guard);
    lv_obj_set_pos(afk_status_label, 16, 51);
    lv_obj_set_style_text_color(afk_status_label, color(theme().muted_text), 0);
    lv_obj_set_style_text_font(afk_status_label, &sc_pad_font_jetbrains_mono_12, 0);

    create_afk_button(guard, 0, AfkControl::MasterToggle, "AFK GUARD OFF", 15, 65, 449, 190, true);
    lv_obj_align(afk_controls[0].label, LV_ALIGN_CENTER, 0, -62);

    // The elapsed readout is the focal point of the guard card, so it uses the
    // only large face the panel ships and sits between the title and the hint.
    afk_elapsed_label = lv_label_create(afk_controls[0].button);
    lv_obj_align(afk_elapsed_label, LV_ALIGN_CENTER, 0, -2);
    lv_label_set_text(afk_elapsed_label, "00:00");
    lv_obj_set_style_text_color(afk_elapsed_label, color(theme().text), 0);
    lv_obj_set_style_text_color(afk_elapsed_label, color(theme().local_state_text), LV_STATE_CHECKED);
    lv_obj_set_style_text_color(afk_elapsed_label, lv_color_black(), LV_STATE_USER_1);
    lv_obj_set_style_text_font(afk_elapsed_label, &lv_font_montserrat_48, 0);

    afk_master_detail = lv_label_create(afk_controls[0].button);
    lv_obj_align(afk_master_detail, LV_ALIGN_CENTER, 0, 58);
    lv_obj_set_style_text_color(afk_master_detail, color(theme().muted_text), 0);
    lv_obj_set_style_text_color(afk_master_detail, color(theme().local_state_text), LV_STATE_CHECKED);
    lv_obj_set_style_text_color(afk_master_detail, lv_color_black(), LV_STATE_USER_1);
    lv_obj_set_style_text_font(afk_master_detail, &sc_pad_font_jetbrains_mono_12, 0);

    afk_next_label = lv_label_create(guard);
    lv_obj_set_pos(afk_next_label, 16, 270);
    lv_obj_set_style_text_color(afk_next_label, color(theme().muted_text), 0);
    lv_obj_set_style_text_font(afk_next_label, &sc_pad_font_jetbrains_mono_12, 0);

    create_afk_button(guard, 11, AfkControl::TestFire, "TEST FIRE", 15, 300, 449, 56);

    lv_obj_t *settings = create_control_section(page, 521, "INTERVAL & KEY POOL");
    create_afk_section_label(settings, "RANDOM INTERVAL, UP TO", 16, 51);
    constexpr int kIntervalWidth = 143;
    constexpr int kIntervalGap = 10;
    create_afk_button(settings, 1, AfkControl::Interval1Min, "1 MIN", 15, 69, kIntervalWidth, 56);
    create_afk_button(settings, 2, AfkControl::Interval5Min, "5 MIN", 15 + (kIntervalWidth + kIntervalGap), 69, kIntervalWidth, 56);
    create_afk_button(settings, 3, AfkControl::Interval10Min, "10 MIN", 15 + 2 * (kIntervalWidth + kIntervalGap), 69, kIntervalWidth, 56);

    create_afk_section_label(settings, "KEY POOL", 16, 150);
    constexpr int kChipWidth = 104;
    constexpr int kChipHeight = 64;
    constexpr int kChipGap = 7;
    constexpr int kChipColumnX[] = {15, 126, 237, 348};
    create_afk_button(settings, 4, AfkControl::KeySpace, "SPACE", kChipColumnX[0], 170, kChipWidth, kChipHeight);
    create_afk_button(settings, 5, AfkControl::KeyQ, "Q", kChipColumnX[1], 170, kChipWidth, kChipHeight);
    create_afk_button(settings, 6, AfkControl::KeyE, "E", kChipColumnX[2], 170, kChipWidth, kChipHeight);
    create_afk_button(settings, 7, AfkControl::KeyW, "W", kChipColumnX[3], 170, kChipWidth, kChipHeight);
    create_afk_button(settings, 8, AfkControl::KeyA, "A", kChipColumnX[0], 170 + kChipHeight + kChipGap, kChipWidth, kChipHeight);
    create_afk_button(settings, 9, AfkControl::KeyS, "S", kChipColumnX[1], 170 + kChipHeight + kChipGap, kChipWidth, kChipHeight);
    create_afk_button(settings, 10, AfkControl::KeyD, "D", kChipColumnX[2], 170 + kChipHeight + kChipGap, kChipWidth, kChipHeight);

    create_afk_section_label(
        settings,
        "ONE RANDOM KEY FROM THE POOL\nIS SENT EACH INTERVAL",
        16,
        336);

    update_afk_presentation();
}

void create_navigation(lv_obj_t *screen)
{
    const Theme &palette = theme();
    lv_obj_t *nav_bg = lv_obj_create(screen);
    lv_obj_set_pos(nav_bg, 0, kNavTop);
    lv_obj_set_size(nav_bg, kScreenWidth, kNavHeight);
    lv_obj_clear_flag(nav_bg, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_radius(nav_bg, 0, 0);
    lv_obj_set_style_bg_color(nav_bg, color(palette.nav), 0);
    lv_obj_set_style_bg_opa(nav_bg, LV_OPA_COVER, 0);
    lv_obj_set_style_border_side(nav_bg, LV_BORDER_SIDE_TOP, 0);
    lv_obj_set_style_border_width(nav_bg, 1, 0);
    lv_obj_set_style_border_color(nav_bg, color(palette.border), 0);
    // LVGL objects have default content padding. Remove it so navigation
    // buttons can be aligned against the full bar rather than drifting down.
    lv_obj_set_style_pad_all(nav_bg, 0, 0);
    if (use_neumorphic_ui()) {
        lv_obj_set_style_bg_color(nav_bg, color(palette.nav), 0);
        lv_obj_set_style_border_color(nav_bg, color(palette.border), 0);
    }

    for (int i = 0; i < 5; ++i) {
        lv_obj_t *nav_button = lv_btn_create(nav_bg);
        NavigationRuntime &runtime = navigation_runtime[i];
        runtime.button = nav_button;
        runtime.available = true;
        runtime.page = i == 1 ? PanelPage::Ship
                               : (i == 2 ? PanelPage::Mining
                                         : (i == 3 ? PanelPage::AntiAfk
                                                   : (i == 4 ? PanelPage::System : PanelPage::Flight)));
        lv_obj_set_size(nav_button, 192, 60);
        lv_obj_align(nav_button, LV_ALIGN_LEFT_MID, 12 + i * 200, 0);
        lv_obj_add_style(nav_button, &style_nav, LV_STATE_DEFAULT);
        if (runtime.available && runtime.page == current_page) {
            lv_obj_add_style(nav_button, &style_nav_active, LV_STATE_DEFAULT);
            if (use_neumorphic_ui()) {
                lv_obj_set_style_radius(nav_button, 16, 0);
                lv_obj_set_style_bg_color(nav_button, color(palette.accent_surface), 0);
                lv_obj_set_style_bg_grad_dir(nav_button, LV_GRAD_DIR_NONE, 0);
                lv_obj_set_style_border_color(nav_button, color(palette.border), 0);
                lv_obj_set_style_text_color(nav_button, accent_on(palette.accent_surface), 0);
            }
        }
        lv_obj_add_event_cb(nav_button, navigation_event_cb, LV_EVENT_CLICKED, &runtime);

        lv_obj_t *label = lv_label_create(nav_button);
        lv_label_set_text(label, kNavLabels[i]);
        lv_obj_center(label);
    }
}

void create_ui_impl()
{
    lv_obj_t *screen = lv_scr_act();
    lv_obj_clear_flag(screen, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_set_style_bg_color(screen, color(theme().screen), 0);
    lv_obj_set_style_bg_opa(screen, LV_OPA_COVER, 0);

    init_styles();
    create_header(screen);

    lv_obj_t *page = create_content_page(screen);
    switch (current_page) {
        case PanelPage::Flight:
            for (int i = 0; i < kActionCount; ++i) {
                if (kActions[i].visible) {
                    create_action_button(page, i);
                }
            }
            break;
        case PanelPage::Ship:
            create_ship_page(page);
            break;
        case PanelPage::Mining:
            create_mining_page(page);
            break;
        case PanelPage::AntiAfk:
            create_antiafk_page(page);
            break;
        case PanelPage::System:
            create_system_page(page);
            break;
    }

    create_navigation(screen);
}

} // namespace

void create_ui(CommandCallback callback, void *user_data)
{
    command_callback = callback;
    command_user_data = user_data;
    create_ui_impl();
}

void set_orientation_180(bool enabled)
{
#if SC_PAD_ENABLE_DYNAMIC_ROTATION
    orientation_180 = enabled;
#else
    (void)enabled;
#endif
}

void set_theme_index(int index)
{
    if (index < 0 || index >= theme::kThemeCount) {
        return;
    }
    current_theme = index;
}

int theme_index()
{
    return current_theme;
}

bool attach_enabled()
{
    return attach_mode;
}

} // namespace sc_pad
