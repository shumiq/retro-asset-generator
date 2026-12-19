/**
 * Static reference data for the retro asset pipeline.
 *
 * Ported from a companion retro asset pipeline's skills and conventions
 * (specs/conventions.json, specs/manifest.json, skills/retro-*), so the
 * plugin, skills and sidecar script can generate assets standalone.
 */
// ---------------------------------------------------------------- rules
/** Lowercase snake_case, ASCII only: e.g. item_coin, chr_hero_walk_down_0. */
export const NAME_RE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
/** #RRGGBB or #RRGGBBAA */
export const COLOR_RE = /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
export const DEFAULT_SCALE = 4;
export const MIN_SCALE = 1;
export const MAX_SCALE = 32;
export const MIN_PALETTE_KEYS = 1;
export const MAX_PALETTE_KEYS = 256;
export const MAX_GRID_SIZE = 512;
export const MAX_OUTPUT_DIM = 4096;
export const SAMPLE_RATE = 22050;
export const MIN_SAMPLE_RATE = 8000;
export const MAX_SAMPLE_RATE = 96000;
export const SAMPLE_CHANNELS = 1;
export const MAX_CHANNELS = 2;
export const SAMPLE_BITS = 16;
export const WAVE_TYPES = ["square", "pulse", "triangle", "saw", "sine", "noise"];
export const DEFAULT_WAVE = "square";
export const SFX_DURATION_MIN = 0.02;
export const SFX_DURATION_MAX = 60.0;
export const SFX_VOLUME_MIN = 0.0;
export const SFX_VOLUME_MAX = 1.0;
export const MAX_SFX_LAYERS = 16;
export const FREQ_CURVES = ["linear", "exponential"];
// ---------------------------------------------------------------- palette
export const ART_DIRECTION = "Full-color game art at any palette size (including full 32-bit RGBA pixels, not just a fixed retro palette). Readable silhouettes over busy tiles. Sweetie 16 is an optional preset, not a requirement.";
export const LOGICAL_TILE_SIZE = 32;
/** Sweetie 16 palette plus transparent '.' (keys match the project conventions). */
export const PALETTE = {
    ".": "#00000000",
    K: "#1a1c2c",
    P: "#5d275d",
    R: "#b13e53",
    O: "#ef7d57",
    Y: "#ffcd75",
    L: "#a7f070",
    G: "#38b764",
    T: "#257179",
    B: "#3b5dc9",
    b: "#29366f",
    C: "#41a6f6",
    c: "#73eff7",
    W: "#f4f4f4",
    S: "#94b0c2",
    s: "#566c86",
    d: "#333c57",
};
export const PALETTE_ROLES = {
    ".": "transparent",
    K: "outline / darkest",
    P: "purple - deep shadow, magic, poison",
    R: "red - HP, danger, roofs, enemy accents",
    O: "orange - warm accents, skin shadow, fire",
    Y: "yellow - gold, lit windows, fire highlight, skin light",
    L: "lime - foliage highlight",
    G: "green - grass, foliage, slime",
    T: "teal - deep water, shadowed foliage",
    B: "blue - water mid-tone, magic",
    b: "dark blue - deep water, night, dungeon",
    C: "light blue - water highlight, ice, sky",
    c: "cyan - magic glow, UI highlight",
    W: "white - bright highlight, text",
    S: "light gray - stone highlight, metal light",
    s: "gray - stone, metal mid",
    d: "dark gray - stone shadow, night overlay",
};
/** Standalone alternative palettes from the retro-asset-spec skill. */
export const PRESET_PALETTES = [
    {
        name: "PICO-8-ish Arcade",
        colors: {
            outline: "#1d2b53",
            shadow: "#7e2553",
            mid: "#ab5236",
            warm: "#ff77a8",
            gold: "#ffec27",
            highlight: "#fff1e8",
        },
    },
    {
        name: "Game Boy Pocket",
        colors: {
            darkest: "#0f380f",
            dark: "#306230",
            light: "#8bac0f",
            brightest: "#9bbc0f",
        },
    },
    {
        name: "Sci-Fi / Neon",
        colors: {
            outline: "#141026",
            hull: "#3b4d7a",
            trim: "#67d5f6",
            core: "#ff5e7e",
            glow: "#f7ff9e",
        },
    },
];
// ---------------------------------------------------------------- grids
export const GRIDS = {
    tile: "32x32",
    prop_small: "32x32",
    prop_large: "64x64",
    character: "32x48",
    portrait: "64x64",
    emote: "32x32",
    item: "32x32",
    skill_icon: "32x32",
    ui_widget: "32x32",
    ui_cursor: "16x16",
    ui_panel: "96x64",
    hud_pip: "16x16",
    hud_bar: "32x16",
    vfx_small: "32x32",
    vfx_large: "64x64",
    particle: "16x16",
    overlay: "32x32",
};
export const ANIMATION = {
    directions: ["down", "left", "right", "up"],
    walkFramesPerDirection: 3,
    walkFrameRoles: ["0 = neutral / idle", "1 = left step", "2 = right step"],
    anchor: "bottom-center (feet)",
    enemyStates: ["idle", "move", "attack", "hurt", "death"],
    frameNaming: "<base>_<dir>_<frame> for directional sets; <base>_<state>_<frame> or <base>_<frame> for enemies and effects",
};
// ---------------------------------------------------------------- naming
export const PREFIXES = {
    tile_: "terrain / floor / wall tiles",
    prop_: "static or animated map objects",
    bg_: "parallax / background layers",
    overlay_: "screen-space overlay tiles (rain, snow, fog, shadows)",
    chr_: "player / party character frames",
    npc_: "non-player character frames",
    enemy_: "enemies and bosses",
    boss_: "boss frames (large grid)",
    portrait_: "dialogue / menu portraits",
    emote_: "overworld emote bubbles",
    item_: "inventory, equipment, quest item icons (items category)",
    icon_: "skill / status icons (ui category)",
    ui_: "panels, buttons, cursors, menus (ui category)",
    hud_: "health pips, resource bars, gameplay HUD widgets (hud category)",
    font_: "bitmap fonts (ui category, custom pipeline)",
    marker_: "world-space prompts and quest markers",
    vfx_: "combat / magic effect frames",
    particle_: "particle sprites",
    transition_: "screen transitions",
    sfx_: "sound effects (WAV)",
    bgm_: "music tracks",
    amb_: "ambience loops",
};
export const NAMING = {
    case: "lowercase snake_case, ASCII only",
    pattern: "<prefix>_<subject>[_<variant>][_<state>][_<dir>][_<frame>]",
    prefixes: PREFIXES,
};
// ---------------------------------------------------------------- metadata
export const PRIORITIES = {
    mvp: "Needed for the first playable vertical slice.",
    core: "Needed for the full core loop (complete game).",
    polish: "Extra variety, late-game zones, juice.",
};
export const STATUSES = {
    planned: "Named and scoped only.",
    spec: "Parameters / grid / palette defined and ready to generate.",
    wip: "In progress or partially generated.",
    done: "Generated or imported, verified in engine.",
};
export const PIPELINES = {
    "retro-generator": "Produce directly from this JSON via the generator (pixel-grid sprites and/or procedural SFX).",
    custom: "Needs a different generator, engine code, or hand export.",
    external: "Source from a CC0/licensed pack or compose outside this pipeline.",
};
export const CATEGORIES = [
    {
        id: "world",
        title: "World - tiles, props, backgrounds, overlays",
        pipeline: "retro-generator",
        assetsDir: "specs/assets/world",
        outputDir: "public/assets/world",
        naming: "tile_* | prop_* | bg_* | overlay_*",
        defaultGrid: "32x32",
        notes: "Each tile/prop is its own asset spec file and its own PNG (animated sets are one spec file with multiple frames). bg_* parallax layers are custom pipeline.",
    },
    {
        id: "characters",
        title: "Characters - player, NPCs, enemies, portraits, emotes",
        pipeline: "retro-generator",
        assetsDir: "specs/assets/characters",
        outputDir: "public/assets/characters",
        naming: "chr_* | npc_* | enemy_* | boss_* | portrait_* | emote_*",
        defaultGrid: "32x48",
        notes: "Humanoids are 32x48 logical pixels, anchored at the feet (bottom-center). Directional sets use 3 frames per direction (0 = neutral/idle, 1 = left step, 2 = right step) in direction order down, left, right, up. Every frame is a separate PNG named <base>_<dir>_<frame>.",
    },
    {
        id: "items",
        title: "Items - inventory, equipment, quest item icons",
        pipeline: "retro-generator",
        assetsDir: "specs/assets/items",
        outputDir: "public/assets/items",
        naming: "item_*",
        defaultGrid: "32x32",
        notes: "Inventory, equipment and quest item icons (32x32).",
    },
    {
        id: "ui",
        title: "UI - panels, buttons, cursors, menus, skill/status icons, fonts, markers",
        pipeline: "retro-generator",
        assetsDir: "specs/assets/ui",
        outputDir: "public/assets/ui",
        naming: "ui_* | icon_* | marker_* | font_*",
        defaultGrid: "32x32",
        notes: "Panels are 96x64, skill/status icons and world markers 32x32, cursors 16x16. Fonts are custom pipeline.",
    },
    {
        id: "hud",
        title: "HUD - health pips, resource bars and gameplay overlays",
        pipeline: "retro-generator",
        assetsDir: "specs/assets/hud",
        outputDir: "public/assets/hud",
        naming: "hud_*",
        defaultGrid: "16x16",
        notes: "HUD widgets drawn during gameplay: HP pips (16x16) and MP/XP/stamina bars (32x16 frame + fill, stretched by the engine).",
    },
    {
        id: "effects",
        title: "Effects - VFX, particles, transitions",
        pipeline: "retro-generator",
        assetsDir: "specs/assets/effects",
        outputDir: "public/assets/fx",
        naming: "vfx_* | particle_* | transition_*",
        defaultGrid: "32x32",
        notes: "VFX frames are additive/blended in the engine; draw them on transparent '.' background with bright cores. Each frame is its own PNG named <base>_<frame>. Particles are 16x16; transitions are usually engine shaders rather than sprites.",
    },
    {
        id: "audio-sfx",
        title: "Audio - sound effects",
        pipeline: "retro-generator",
        assetsDir: "specs/assets/audio-sfx",
        outputDir: "public/assets/sfx",
        naming: "sfx_<subject>[_<variant>]",
        defaultGrid: null,
        notes: "Assets with status 'spec' already have synth parameters in their own 'sfx' payload and are ready to generate. Assets with status 'planned' need parameters designed first.",
    },
    {
        id: "audio-bgm",
        title: "Audio - music and ambience",
        pipeline: "external",
        assetsDir: "specs/assets/audio-bgm",
        outputDir: "public/assets/bgm",
        naming: "bgm_<scene>[_<variant>] | amb_<environment>",
        defaultGrid: null,
        notes: "NOT supported by the generator. Source CC0/licensed tracks or compose outside this pipeline, then drop OGG/MP3 files at each asset's 'target' path.",
    },
    {
        id: "data",
        title: "Data - maps, tables, dialogue, config",
        pipeline: "custom",
        assetsDir: "specs/assets/data",
        outputDir: "public/data",
        naming: "snake_case asset name; 'target' holds the output path under public/data/",
        defaultGrid: null,
        notes: "NOT generated by the generator. Hand-authored or exported from tools (e.g. Tiled for maps) and placed at each asset's 'target' path under public/data/.",
    },
];
export const CATEGORY_BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));
// ---------------------------------------------------------------- sfx role presets
export const SFX_ROLE_PRESETS = [
    { role: "pickup / reward", guidance: "ascending pitch", wave: "square or triangle", durationSeconds: "0.08-0.18" },
    { role: "jump / dash", guidance: "fast upward sweep", wave: "square or triangle", durationSeconds: "0.10-0.20" },
    { role: "shot / laser", guidance: "rapid downward sweep", wave: "saw or square", durationSeconds: "0.08-0.15" },
    { role: "hit / damage", guidance: "low-mid crunch", wave: "noise or saw", durationSeconds: "0.12-0.22" },
    { role: "explosion", guidance: "wide downward noise sweep", wave: "noise", durationSeconds: "0.30-0.60" },
    { role: "UI click / confirm", guidance: "short steady or two-step tone", wave: "square or triangle", durationSeconds: "0.03-0.08" },
];
export const SFX_RULES = {
    waves: [...WAVE_TYPES],
    frequencyCurves: [...FREQ_CURVES],
    durationSeconds: [SFX_DURATION_MIN, SFX_DURATION_MAX],
    volume: [SFX_VOLUME_MIN, SFX_VOLUME_MAX],
    frequencyHz: "positive; freq_end defaults to freq_start; noise uses seed (default 42)",
    sampleRate: SAMPLE_RATE,
    sampleRateRange: [MIN_SAMPLE_RATE, MAX_SAMPLE_RATE],
    channels: "1 (mono, default) or 2 (stereo) with pan -1..1",
    bitDepth: SAMPLE_BITS,
    envelope: "optional ADSR { attack, decay, sustain, release } in seconds / 0..1 level; default legacy 5 ms attack + linear decay",
    modulation: "optional vibrato { rate, depth } (Hz deviation) and tremolo { rate, depth } (0..1)",
    pulse: "wave 'pulse' supports duty 0..1 (default 0.5)",
    layers: `optional layers[] (max ${MAX_SFX_LAYERS}) of voices with offset, duration, volume, pan, wave, frequencies, envelope, modulation, seed; mixed and clamped to [-1, 1]`,
    synthesis: "Legacy single-voice specs stay byte-identical (linear sweep, ~5 ms attack, linear decay, seed 42). Extended voices support pulse duty, exponential sweeps, ADSR, vibrato, tremolo, stereo pan and layered mixing.",
};
export const SPRITE_RULES = [
    "Every grid row must have identical character length (or pixels rows must have identical cell counts).",
    "Every non-'.' character must exist in the sprite's palette.",
    "Palette sprites accept any number of colors (1-256 single-character keys) with any #RRGGBB/#RRGGBBAA values.",
    "For arbitrary full-RGB/RGBA pixels without a palette, use pixels: array of rows of #RRGGBB/#RRGGBBAA color strings.",
    "Keep identical dimensions and anchor points across all frames of an animation.",
];
export const SPEC_FORMAT = {
    assetSpecPattern: "specs/assets/<category>/<name>.json",
    oneAssetPerFile: true,
    metadataKeys: ["name", "category", "priority", "status", "grid", "frames", "role", "pipeline", "notes"],
    payloadKeys: ["output_dir", "sprites", "sfx"],
    nonGeneratorKeys: ["pipeline", "target"],
    rule: "Generator-backed assets carry output_dir plus sprites[] (sprite assets) or sfx[] (audio-sfx assets) in their own file. " +
        "Assets that are custom/external (pipeline override or category pipeline) carry 'target' instead and no payload.",
};
/** Reference tables returned by the list_conventions tool. */
export function conventionsReference() {
    return {
        version: 1,
        artDirection: ART_DIRECTION,
        logicalTileSize: LOGICAL_TILE_SIZE,
        defaultScale: DEFAULT_SCALE,
        palette: Object.keys(PALETTE).map((key) => ({
            key,
            hex: PALETTE[key],
            role: PALETTE_ROLES[key],
        })),
        presetPalettes: PRESET_PALETTES,
        spriteRules: SPRITE_RULES,
        sfxRules: SFX_RULES,
        sfxRolePresets: SFX_ROLE_PRESETS,
        grids: GRIDS,
        animation: ANIMATION,
        naming: NAMING,
        priorities: PRIORITIES,
        statuses: STATUSES,
        pipelines: PIPELINES,
        categories: CATEGORIES,
        specFormat: SPEC_FORMAT,
    };
}
//# sourceMappingURL=constants.js.map