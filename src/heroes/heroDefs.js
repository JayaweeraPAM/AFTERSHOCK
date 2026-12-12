// The three original playable superheroes. Each one is a costume (procedural suit shader, see
// HeroCostume.js) on an existing realistic rigged body, plus its own power set (Flyer / Swinger / Storm).
export const HEROES = {
  aegis: {
    id: 'aegis',
    name: 'Aegis',
    kind: 'flyer',
    look: 'hero_aegis',
    base: 'male_adult_14',
    height: 1.9,
    title: 'Flying powerhouse',
    color: '#ffb02e',
    help: 'X fly/land · Space/C up/down · Shift boost · LMB super punch / throw car · RMB heat vision · E grab car · Q slam',
  },
  tether: {
    id: 'tether',
    name: 'Arachnix',
    kind: 'swinger',
    look: 'hero_tether',
    base: 'sports_male_01',
    height: 1.8,
    title: 'Web-swinger',
    color: '#e8343a',
    help: 'Space (air) / RMB hold swing · walk into walls to crawl · LMB web shot / combo · E pull · Q web-zip · C dive kick',
  },
  voltline: {
    id: 'voltline',
    name: 'Voltline',
    kind: 'storm',
    look: 'hero_voltline',
    base: 'sports_female_01',
    height: 1.74,
    title: 'Lightning',
    color: '#5fd8ff',
    help: 'LMB chain lightning · RMB hold charge strike · Q storm burst · C shockwave · Space (air) fly (energy)',
  },
};

export const HERO_IDS = Object.keys(HEROES);
export const heroByLook = (look) => Object.values(HEROES).find((h) => h.look === look) || null;
