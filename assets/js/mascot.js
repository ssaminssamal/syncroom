// ═══════════════════════════════════════════════════════════
//  SyncRoom signature mascot — Sync the round blue bird
//  큰 둥근 머리 · 둥근 눈 · 깃털 귀 · 노란 글로우
// ═══════════════════════════════════════════════════════════
let _uid = 0;

export function mascotSVG(opts = {}) {
  const id = 'sr' + (++_uid).toString(36);
  const cls = opts.class ? ` class="${opts.class}"` : '';
  return `<svg${cls} viewBox="0 0 128 128" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="SyncRoom 마스코트 싱크">
  <defs>
    <radialGradient id="${id}g" cx="50%" cy="48%" r="52%">
      <stop offset="0%" stop-color="#FFD166" stop-opacity=".72"/>
      <stop offset="52%" stop-color="#FFD166" stop-opacity=".2"/>
      <stop offset="100%" stop-color="#FFD166" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${id}h" cx="36%" cy="27%" r="84%">
      <stop offset="0%" stop-color="#9CC6FF"/>
      <stop offset="40%" stop-color="#4D93FF"/>
      <stop offset="100%" stop-color="#1C4FC4"/>
    </radialGradient>
    <linearGradient id="${id}f" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#8FC0FF"/>
      <stop offset="100%" stop-color="#2F6FED"/>
    </linearGradient>
    <linearGradient id="${id}b" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#FFE08F"/>
      <stop offset="100%" stop-color="#F0B23A"/>
    </linearGradient>
  </defs>
  <circle cx="64" cy="62" r="62" fill="url(#${id}g)"/>
  <!-- 깃털 귀 -->
  <path d="M41 35 C30 25 29 12 39 9 C49 12 55 22 53 36 Z" fill="url(#${id}f)" stroke="#1C4FC4" stroke-opacity=".35" stroke-width="1.2"/>
  <path d="M87 35 C98 25 99 12 89 9 C79 12 73 22 75 36 Z" fill="url(#${id}f)" stroke="#1C4FC4" stroke-opacity=".35" stroke-width="1.2"/>
  <path d="M43 30 C37 24 36 17 40 14 M85 30 C91 24 92 17 88 14" fill="none" stroke="#FFD166" stroke-width="1.6" stroke-linecap="round" opacity=".85"/>
  <!-- 얼굴(큰 둥근 머리) -->
  <ellipse cx="64" cy="68" rx="41" ry="38" fill="url(#${id}h)"/>
  <ellipse cx="49" cy="46" rx="15" ry="7" fill="#FFFFFF" opacity=".22" transform="rotate(-22 49 46)"/>
  <!-- 볼 -->
  <ellipse cx="35" cy="83" rx="6" ry="3.2" fill="#FFD166" opacity=".55"/>
  <ellipse cx="93" cy="83" rx="6" ry="3.2" fill="#FFD166" opacity=".55"/>
  <!-- 둥근 눈 -->
  <ellipse cx="47" cy="65" rx="11" ry="12.5" fill="#FFFFFF"/>
  <ellipse cx="81" cy="65" rx="11" ry="12.5" fill="#FFFFFF"/>
  <circle cx="49.5" cy="67" r="6.4" fill="#0C1424"/>
  <circle cx="83.5" cy="67" r="6.4" fill="#0C1424"/>
  <circle cx="47" cy="62.5" r="2.5" fill="#FFFFFF"/>
  <circle cx="81" cy="62.5" r="2.5" fill="#FFFFFF"/>
  <circle cx="52" cy="70.5" r="1.2" fill="#FFFFFF" opacity=".75"/>
  <circle cx="86" cy="70.5" r="1.2" fill="#FFFFFF" opacity=".75"/>
  <!-- 노란 부리 -->
  <path d="M56.5 79.5 Q64 75.5 71.5 79.5 Q64 90.5 56.5 79.5 Z" fill="url(#${id}b)" stroke="#D9982A" stroke-width="1"/>
  <!-- 발 -->
  <ellipse cx="49" cy="104" rx="8.5" ry="4.6" fill="url(#${id}b)"/>
  <ellipse cx="79" cy="104" rx="8.5" ry="4.6" fill="url(#${id}b)"/>
  <!-- 골드 스파크 -->
  <path d="M103 15 L106 22.5 L113.5 25.5 L106 28.5 L103 36 L100 28.5 L92.5 25.5 L100 22.5 Z" fill="#FFD166"/>
</svg>`;
}

// Standalone icon artwork (used for PWA icons / favicon)
export function iconSVG(size = 512, { rounded = true, padding = 0 } = {}) {
  const r = Math.round(size * 0.22);
  const s = size - padding * 2;
  const scale = (s / 128).toFixed(4);
  const bg = rounded
    ? `<rect x="0" y="0" width="${size}" height="${size}" rx="${r}" fill="#0A101C"/>
       <rect x="1" y="1" width="${size - 2}" height="${size - 2}" rx="${r - 1}" fill="none" stroke="#4D93FF" stroke-opacity=".28" stroke-width="2"/>
       <radialGradient id="icbg" cx="50%" cy="30%" r="70%"><stop offset="0%" stop-color="#4D93FF" stop-opacity=".28"/><stop offset="70%" stop-color="#4D93FF" stop-opacity="0"/></radialGradient>
       <rect x="0" y="0" width="${size}" height="${size}" rx="${r}" fill="url(#icbg)"/>`
    : `<rect x="0" y="0" width="${size}" height="${size}" fill="#0A101C"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
  ${bg}
  <g transform="translate(${padding} ${padding}) scale(${scale})">${mascotInner()}</g>
</svg>`;
}

// inner artwork without outer <svg>
function mascotInner() {
  const full = mascotSVG();
  return full.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
}
