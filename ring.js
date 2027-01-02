// Erfolge am Avatar (DECISIONS 38, docs/ERFOLGE-AM-AVATAR.md, Variante C): the ring around a picture.
// Ring colour = level, socket at the top = cup, four stars = goals, flame at the bottom = streak.
// Only markup from fixed values here: everything that comes from the server is checked against these tables.
(function (root) {
  'use strict';

  // openStar: on the white ring open stars are light grey, white ones would be invisible (user decision 20.12.2026).
  // Level 1 to 7: white with a thin black edge, grey, bronze, silver, gold, platinum, Union-Rot
  const RINGS = [
    { name: 'white', bg: '#FFFFFF', rim: ['#FFFFFF', '#E2E8F0'], outline: true, openStar: '#CBD5E1' },
    // Grau, Silber und Platin unterscheiden sich in Helligkeit und Glanz, nicht nur im Ton: dunkel und matt,
    // hell mit starkem Glanz, schillernd (Rückmeldung des Nutzers 13.12.2026)
    { name: 'grey', bg: 'conic-gradient(from 210deg, #4B5563, #7B828C, #555D6A, #868D97, #4B5563)', rim: ['#9CA3AF', '#4B5563'] },
    { name: 'bronze', bg: 'conic-gradient(from 210deg, #6B3410, #E7A35C, #9A4F1A, #F6C99A, #6B3410, #C27A3E, #6B3410)', rim: ['#F6C99A', '#9A4F1A'] },
    { name: 'silver', bg: 'conic-gradient(from 210deg, #64748B, #F1F5F9, #94A3B8, #FFFFFF, #64748B, #CBD5E1, #64748B)', rim: ['#F1F5F9', '#8391A5'] },
    { name: 'gold', bg: 'conic-gradient(from 210deg, #7A5A0B, #F6D77A, #B8860B, #FFF2B3, #8A6A12, #E8C25A, #7A5A0B)', rim: ['#FFF2B3', '#B8860B'] },
    { name: 'platinum', bg: 'conic-gradient(from 210deg, #4338CA, #C7D2FE, #22D3EE, #F5F3FF, #8B5CF6, #A5F3FC, #4338CA)', rim: ['#EDE9FE', '#6D28D9'] },
    { name: 'red', bg: 'conic-gradient(from 210deg, #7A0010, #FF6B7A, #E1031F, #FFC2C8, #9B0215, #F0414F, #7A0010)', rim: ['#FFC2C8', '#B0021A'] }
  ];

  const STAR_GRADIENTS = {
    GOLD: ['#FFF6BF', '#F7C933', '#C2850A'],
    SILVER: ['#E2E8F0', '#A3B1C2', '#5B6B80'],
    BRONZE: ['#FFE0BD', '#E8914A', '#9A4F1A']
  };
  const STAR_ORDER = ['DOUBLE_WEEKS', 'GUESTS', 'TOURNAMENTS', 'HONOR'];
  const STAR_NAMES = { DOUBLE_WEEKS: 'Doppelpack', GUESTS: 'Gastgeber', TOURNAMENTS: 'Turnier', HONOR: 'Ehrenstern' };
  const TIER_NAMES = { BRONZE: 'Bronze', SILVER: 'Silber', GOLD: 'Gold' };

  // Year cup, month cup (crown), Dauerbrenner-Cup (infinity)
  const CUPS = {
    YEAR: { name: 'Jahrescup', dark: '#B8860B', light: '#F6D77A', icon: '<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 21h8"/>' },
    MONTH: { name: 'Monatscup', dark: '#B8860B', light: '#F6D77A', icon: '<path d="M3 8l4 4 5-7 5 7 4-4-2 11H5z"/>' },
    STREAK_CUP: { name: 'Dauerbrenner-Cup', dark: '#0F766E', light: '#2DD4BF', icon: '<path d="M18.2 8.8c-2.6-2.6-5 0-6.2 3.2-1.2 3.2-3.6 5.8-6.2 3.2a3.4 3.4 0 0 1 0-6.4c2.6-2.6 5 0 6.2 3.2 1.2 3.2 3.6 5.8 6.2 3.2a3.4 3.4 0 0 0 0-6.4z"/>' }
  };

  // Flame colour by step 0..6: red from 3 weeks up to violet from 32 (the steps come from the rules)
  const FLAMES = [
    ['#FECACA', '#DC2626', '#FFFFFF'], ['#FED7AA', '#EA580C', '#FFFFFF'], ['#FEF08A', '#EAB308', '#713F12'],
    ['#BBF7D0', '#16A34A', '#FFFFFF'], ['#BAE6FD', '#0284C7', '#FFFFFF'], ['#C7D2FE', '#4338CA', '#FFFFFF'],
    ['#E9D5FF', '#7E22CE', '#FFFFFF']
  ];
  const FLAME_PATH = 'M13 1c1 5 7 8 7 15a8 8 0 0 1-16 0c0-3 1.5-5.5 3.5-7 0 3 1.5 4.5 3 4.5 0-4-1-8.5 2.5-12.5z';
  const FONT = '-apple-system, Segoe UI, Roboto, Arial, sans-serif';

  let counter = 0;

  function starPath(cx, cy, r) {
    const points = [];
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5;
      const rr = i % 2 === 0 ? r : r * 0.45;
      points.push((cx + rr * Math.cos(a)).toFixed(1) + ',' + (cy + rr * Math.sin(a)).toFixed(1));
    }
    return 'M' + points.join(' L') + 'Z';
  }

  function starDefs(uid) {
    return '<defs>' + Object.keys(STAR_GRADIENTS).map(tier => {
      const g = STAR_GRADIENTS[tier];
      return '<linearGradient id="s' + tier + uid + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + g[0] +
        '"/><stop offset="0.45" stop-color="' + g[1] + '"/><stop offset="1" stop-color="' + g[2] + '"/></linearGradient>';
    }).join('') + '</defs>';
  }

  // Dark slate, the same on every metal: the edge that tells a reached star from the ring behind it
  const STAR_CONTOUR = '#334155';
  // Reached: gradient with a dark contour inside a white edge, so a silver star stands out on the silver
  // ring and every star on any ring colour (Pruefbericht 3.12, P1.10). Open: pure white, as if punched out of the ring.
  function ringStar(cx, cy, tier, uid, open) {
    if (STAR_GRADIENTS[tier]) {
      const d = starPath(cx, cy, 7.4);
      return '<path d="' + d + '" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="3.2" stroke-linejoin="round"/>' +
        '<path d="' + d + '" fill="url(#s' + tier + uid + ')" stroke="' + STAR_CONTOUR + '" stroke-width="1" stroke-linejoin="round"/>';
    }
    return '<path d="' + starPath(cx, cy, 6.6) + '" fill="' + (open || '#FFFFFF') + '" stroke-linejoin="round"/>';
  }

  function flameMarkup(number, step, pale, uid) {
    const colors = FLAMES[Math.max(0, Math.min(FLAMES.length - 1, step))];
    const text = String(number);
    return '<defs><linearGradient id="fl' + uid + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + colors[0] +
      '"/><stop offset="0.6" stop-color="' + colors[1] + '"/></linearGradient></defs>' +
      '<path d="' + FLAME_PATH + '" fill="url(#fl' + uid + ')"' + (pale ? ' fill-opacity="0.5"' : '') +
      ' stroke="#FFFFFF" stroke-width="2.6" stroke-linejoin="round" paint-order="stroke"/>' +
      '<text x="12" y="22" text-anchor="middle" font-family="' + FONT + '" font-size="' + (text.length > 1 ? 11 : 12) +
      '" font-weight="900" fill="' + (pale ? '#7C2D12' : colors[2]) + '">' + text + '</text>';
  }

  function levelOf(achv) {
    const n = Number(achv && achv.level);
    return Number.isInteger(n) && n >= 1 ? Math.min(n, RINGS.length) : 1;
  }

  // The ring data in plain words, for screen readers and the title
  function describe(achv) {
    if (!achv) return '';
    const parts = [achv.levelName ? String(achv.levelName) : 'Level ' + levelOf(achv)];
    if (CUPS[achv.cup]) parts.push('Platz 1 im ' + CUPS[achv.cup].name);
    const stars = (Array.isArray(achv.stars) ? achv.stars : []).map((tier, i) => TIER_NAMES[tier] ? STAR_NAMES[STAR_ORDER[i]] + ' ' + TIER_NAMES[tier] : '').filter(Boolean);
    if (stars.length) parts.push('Sterne: ' + stars.join(', '));
    const streak = Number(achv.streak) || 0;
    if (streak > 0 && Number(achv.flameStep) >= 0) parts.push('Serie ' + streak + ' Wochen' + (achv.pale ? ' mit Joker' : ''));
    return parts.join(', ');
  }

  /**
   * The ring as markup around a picture. inner: the markup of the picture (photo, mascot or initials), drawn
   * as a circle of 40/64 of the size. size in px. Returns '' without achv, then the plain circle stays.
   */
  function html(achv, inner, size) {
    if (!achv) return '';
    const uid = 'r' + (++counter);
    const ring = RINGS[levelOf(achv) - 1];
    const px = Math.round(size);
    const pad = Math.round(px * 12 / 64);
    const innerPx = px - 2 * pad;
    const outline = ring.outline ? 'box-shadow:0 0 0 1.5px #0F172A;' : '';
    const svg = ['<svg class="ring-marks" width="' + px + '" height="' + px + '" viewBox="0 0 64 64" aria-hidden="true" focusable="false">'];
    svg.push(starDefs(uid));
    const stars = Array.isArray(achv.stars) ? achv.stars : [];
    [210, 330, 150, 30].forEach((deg, i) => {
      const a = deg * Math.PI / 180;
      svg.push(ringStar(32 + 26 * Math.cos(a), 32 + 26 * Math.sin(a), stars[i], uid, ring.openStar));
    });
    svg.push('<defs><linearGradient id="rim' + uid + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + ring.rim[0] +
      '"/><stop offset="0.5" stop-color="' + ring.rim[1] + '"/><stop offset="1" stop-color="' + ring.rim[0] + '"/></linearGradient></defs>');
    const cup = CUPS[achv.cup];
    if (cup) {
      svg.push('<defs><linearGradient id="cup' + uid + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + cup.light +
        '"/><stop offset="1" stop-color="' + cup.dark + '"/></linearGradient></defs>');
      svg.push('<circle cx="32" cy="5" r="8.6" fill="url(#cup' + uid + ')" stroke="url(#rim' + uid + ')" stroke-width="2.4"/>');
      svg.push('<g transform="translate(26.5 -0.5) scale(0.46)" fill="none" stroke="#FFFFFF" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">' + cup.icon + '</g>');
    } else {
      svg.push('<defs><linearGradient id="emp' + uid + '" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="' + ring.rim[0] +
        '"/><stop offset="1" stop-color="' + ring.rim[1] + '"/></linearGradient></defs>');
      svg.push('<circle cx="32" cy="5" r="8.6" fill="url(#emp' + uid + ')" stroke="url(#rim' + uid + ')" stroke-width="2.4"/>');
      svg.push('<circle cx="32" cy="5" r="6.6" fill="none" stroke="#0F172A" stroke-opacity="0.18" stroke-width="1.2"/>');
    }
    const streak = Math.floor(Number(achv.streak) || 0);
    const step = Number(achv.flameStep);
    if (streak > 0 && Number.isInteger(step) && step >= 0) {
      svg.push('<g transform="translate(22.4 45) scale(0.8)">' + flameMarkup(Math.min(streak, 99), step, achv.pale === true, uid) + '</g>');
    }
    svg.push('</svg>');
    return '<span class="ring" style="width:' + px + 'px;height:' + px + 'px">' +
      '<span class="ring-metal" style="padding:' + pad + 'px;background:' + ring.bg + ';' + outline + '">' +
      '<span class="ring-inner" style="width:' + innerPx + 'px;height:' + innerPx + 'px;font-size:' + Math.round(px * 0.25) + 'px;' + outline + '">' + inner + '</span>' +
      '</span>' + svg.join('') + '</span>';
  }

  // A star on its own, large, for the list of goals: reached in its metal, open light grey on white
  function starIcon(tier, size) {
    const uid = 'g' + (++counter);
    const body = STAR_GRADIENTS[tier]
      ? starDefs(uid) + '<path d="' + starPath(24, 24, 19) + '" fill="url(#s' + tier + uid + ')" stroke="' + STAR_CONTOUR + '" stroke-width="1.6" stroke-linejoin="round"/>'
      : '<path d="' + starPath(24, 24, 18) + '" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>';
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 48 48" aria-hidden="true" focusable="false">' + body + '</svg>';
  }

  function flameIcon(number, step, pale, size) {
    const uid = 'f' + (++counter);
    return '<svg width="' + Math.round(size * 24 / 28) + '" height="' + size + '" viewBox="0 0 24 28" aria-hidden="true" focusable="false" style="overflow:visible">' +
      flameMarkup(number, step, pale, uid) + '</svg>';
  }

  root.BmsRing = Object.freeze({ html: html, describe: describe, starIcon: starIcon, flameIcon: flameIcon, levelOf: levelOf,
    CUPS: CUPS, STAR_ORDER: STAR_ORDER, STAR_NAMES: STAR_NAMES, TIER_NAMES: TIER_NAMES, RINGS: RINGS,
    // For pictures drawn on a canvas (web/urkunden.js): the same colours and shapes, no markup
    STAR_GRADIENTS: STAR_GRADIENTS, STAR_CONTOUR: STAR_CONTOUR, FLAMES: FLAMES, FLAME_PATH: FLAME_PATH, starPath: starPath });
})(typeof window !== 'undefined' ? window : globalThis);
