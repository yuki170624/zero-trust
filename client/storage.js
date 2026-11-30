/**
 * localStorage 保存ラッパー（スキン・コイン・ニックネームのみ保存。メモリフォールバック付き）
 */
const STORAGE_KEY = 'zero_trust_profile_v1';

const memoryFallback = {
  nickname: 'Operator',
  coins: 300,
  ownedSkins: ['hacker-classic', 'defender-navy'],
  equippedHackerSkin: 'hacker-classic',
  equippedDefenderSkin: 'defender-navy',
};

export function loadProfile() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...memoryFallback, ownedSkins: [...memoryFallback.ownedSkins] };
    const parsed = JSON.parse(raw);
    return {
      nickname: parsed.nickname || 'Operator',
      coins: typeof parsed.coins === 'number' ? parsed.coins : 300,
      ownedSkins: Array.isArray(parsed.ownedSkins) ? parsed.ownedSkins : ['hacker-classic', 'defender-navy'],
      equippedHackerSkin: parsed.equippedHackerSkin || 'hacker-classic',
      equippedDefenderSkin: parsed.equippedDefenderSkin || 'defender-navy',
    };
  } catch {
    return { ...memoryFallback, ownedSkins: [...memoryFallback.ownedSkins] };
  }
}

export function saveProfile(profile) {
  Object.assign(memoryFallback, profile);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // プライベートモード等ではメモリのみ維持
  }
}

export const SKINS = [
  { id: 'hacker-classic', name: 'Terminal Green (初期)', rarity: 'COMMON', team: 'HACKER', vars: { '--bg-desktop': '#060a06', '--bg-panel': '#0b120b', '--bg-header': '#111d11', '--fg-primary': '#22c55e', '--fg-diagram': '#f8fafc', '--border-color': '#22c55e' } },
  { id: 'defender-navy', name: 'Deep Navy & Cyan (初期)', rarity: 'COMMON', team: 'DEFENDER', vars: { '--bg-desktop': '#0b1426', '--bg-panel': '#101d36', '--bg-header': '#17284a', '--fg-primary': '#38bdf8', '--fg-diagram': '#f8fafc', '--border-color': '#38bdf8' } },
  { id: 'win11-slate', name: 'Windows 11 Dark Slate', rarity: 'COMMON', team: 'ANY', vars: { '--bg-desktop': '#111827', '--bg-panel': '#1f2937', '--bg-header': '#374151', '--fg-primary': '#60a5fa', '--fg-diagram': '#f9fafb', '--border-color': '#60a5fa' } },
  { id: 'amber-crt', name: 'Amber Monitor 1984', rarity: 'COMMON', team: 'ANY', vars: { '--bg-desktop': '#120b02', '--bg-panel': '#1c1204', '--bg-header': '#291a06', '--fg-primary': '#f59e0b', '--fg-diagram': '#fef3c7', '--border-color': '#f59e0b' } },
  { id: 'arctic-blue', name: 'Arctic SOC', rarity: 'COMMON', team: 'ANY', vars: { '--bg-desktop': '#08121a', '--bg-panel': '#0e1e2b', '--bg-header': '#152c3f', '--fg-primary': '#2dd4bf', '--fg-diagram': '#f0fdfa', '--border-color': '#2dd4bf' } },
  { id: 'cobalt-ops', name: 'Cobalt Operations', rarity: 'COMMON', team: 'ANY', vars: { '--bg-desktop': '#090d1f', '--bg-panel': '#101736', '--bg-header': '#18224f', '--fg-primary': '#818cf8', '--fg-diagram': '#eef2ff', '--border-color': '#818cf8' } },
  { id: 'graphite-pro', name: 'Graphite Workstation', rarity: 'COMMON', team: 'ANY', vars: { '--bg-desktop': '#121212', '--bg-panel': '#1e1e1e', '--bg-header': '#2a2a2a', '--fg-primary': '#a3e635', '--fg-diagram': '#f5f5f5', '--border-color': '#a3e635' } },
  { id: 'crimson-breach', name: 'Crimson Breach', rarity: 'RARE', team: 'ANY', vars: { '--bg-desktop': '#140608', '--bg-panel': '#210a0d', '--bg-header': '#330f14', '--fg-primary': '#f87171', '--fg-diagram': '#fef2f2', '--border-color': '#f87171' } },
  { id: 'emerald-vault', name: 'Emerald Vault', rarity: 'RARE', team: 'ANY', vars: { '--bg-desktop': '#04120c', '--bg-panel': '#081f15', '--bg-header': '#0d3021', '--fg-primary': '#34d399', '--fg-diagram': '#ecfdf5', '--border-color': '#34d399' } },
  { id: 'steel-blue', name: 'Federal Blue', rarity: 'RARE', team: 'ANY', vars: { '--bg-desktop': '#0a131f', '--bg-panel': '#112033', '--bg-header': '#192e4a', '--fg-primary': '#7dd3fc', '--fg-diagram': '#f0f9ff', '--border-color': '#7dd3fc' } },
  { id: 'sandstone-os', name: 'Sandstone Terminal', rarity: 'RARE', team: 'ANY', vars: { '--bg-desktop': '#14110e', '--bg-panel': '#211c17', '--bg-header': '#302921', '--fg-primary': '#fb923c', '--fg-diagram': '#fff7ed', '--border-color': '#fb923c' } },
  { id: 'violet-cipher', name: 'Violet Cipher', rarity: 'EPIC', team: 'ANY', vars: { '--bg-desktop': '#10091c', '--bg-panel': '#1b0f2e', '--bg-header': '#281745', '--fg-primary': '#c084fc', '--fg-diagram': '#faf5ff', '--border-color': '#c084fc' } },
  { id: 'mint-matrix', name: 'Mint Mainframe', rarity: 'EPIC', team: 'ANY', vars: { '--bg-desktop': '#051412', '--bg-panel': '#0a2420', '--bg-header': '#103630', '--fg-primary': '#5eead4', '--fg-diagram': '#f0fdfa', '--border-color': '#5eead4' } },
  { id: 'zero-day-gold', name: 'Zero-Day Gold Edition', rarity: 'LEGENDARY', team: 'ANY', vars: { '--bg-desktop': '#120f05', '--bg-panel': '#1f1a09', '--bg-header': '#30280e', '--fg-primary': '#facc15', '--fg-diagram': '#fefce8', '--border-color': '#facc15' } },
  { id: 'sovereign-white', name: 'Sovereign Ice', rarity: 'LEGENDARY', team: 'ANY', vars: { '--bg-desktop': '#09111e', '--bg-panel': '#0f1d33', '--bg-header': '#162b4d', '--fg-primary': '#e0f2fe', '--fg-diagram': '#ffffff', '--border-color': '#38bdf8' } },
];
