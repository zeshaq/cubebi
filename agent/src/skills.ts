import type { Config } from './config.js';
import { applicableItems } from './rules.js';

type Identity = { groups: string[]; country: string | null };

export function visibleSkills(config: Config, identity: Identity) {
  return applicableItems(config.skills, identity).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
}

export function skillMenu(config: Config, identity: Identity) {
  return visibleSkills(config, identity).map(({ name, header: { title, description } }) =>
    ({ name, title, description }));
}
