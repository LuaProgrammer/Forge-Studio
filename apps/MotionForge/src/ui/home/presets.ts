// The size presets of New Composition. Add one here.
export interface CompPreset { name: string; w: number; h: number; fps?: number; duration?: number; mine?: boolean }

export const PRESET_TABS: { id: string; name: string; presets: CompPreset[] }[] = [
  { id: 'roblox', name: 'Roblox', presets: [
    { name: 'UI effect', w: 256, h: 256 }, { name: 'Icon', w: 512, h: 512 }, { name: 'Small icon', w: 128, h: 128 }, { name: 'Button', w: 400, h: 120 },
    { name: 'Radial menu', w: 800, h: 800 }, { name: 'HUD 1080p', w: 1920, h: 1080 }, { name: 'Game icon', w: 1024, h: 1024 }, { name: 'Badge', w: 512, h: 512 },
  ] },
  { id: 'sprites', name: 'Sprites & UI', presets: [
    { name: 'Sprite 32', w: 32, h: 32 }, { name: 'Sprite 64', w: 64, h: 64 }, { name: 'Sprite 128', w: 128, h: 128 }, { name: 'Sprite 256', w: 256, h: 256 },
    { name: 'Sprite 512', w: 512, h: 512 }, { name: 'Sprite 1024', w: 1024, h: 1024 }, { name: 'Loading bar', w: 256, h: 64 }, { name: 'Wide bar', w: 512, h: 128 }, { name: 'Small bar', w: 128, h: 32 },
  ] },
  { id: 'video', name: 'Video', presets: [
    { name: 'HD', w: 1280, h: 720 }, { name: 'Full HD', w: 1920, h: 1080 }, { name: 'QHD (2K)', w: 2560, h: 1440 }, { name: '4K UHD', w: 3840, h: 2160 },
    { name: 'Square', w: 1080, h: 1080 }, { name: 'Vertical', w: 1080, h: 1920 },
  ] },
];
