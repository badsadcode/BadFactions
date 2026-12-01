/**
 * POPIÓŁ items and recipes. Items that correspond to a BadFactions resource (`res`) can be traded
 * with any settlement at the simulation's live prices; the rest have a fixed value.
 */
import type { Weapon } from '../tactics/rules';

export interface ItemDef {
  id: string;
  name: string;
  /** icon id in public/assets/icons */
  icon: string;
  weight: number;
  /** sim resource this item counts as when traded (1 item = 1 unit) */
  res?: string;
  /** value in talony when there's no resource price */
  value?: number;
  /** eating/drinking/using it */
  use?: { food?: number; water?: number; health?: number; energy?: number; sick?: number; text: string };
  weapon?: Weapon & { ammoItem?: string };
  description: string;
}

export const ITEMS: Record<string, ItemDef> = {};
const def = (d: ItemDef) => { ITEMS[d.id] = d; };

// food & drink
def({ id: 'canned_food', name: 'Canned food', icon: 'canned_food', weight: 0.4, res: 'food', use: { food: 35, text: 'You eat cold beans out of the tin. Gourmet.' }, description: 'Pre-war tinned something. The label fell off years ago.' });
def({ id: 'water_bottle', name: 'Clean water', icon: 'water_bottle', weight: 0.5, res: 'water', use: { water: 40, text: 'Clean water. You almost cry.' }, description: 'A bottle of water you can drink without regretting it.' });
def({ id: 'dirty_water', name: 'Dirty water', icon: 'dirty_water', weight: 0.5, value: 1, use: { water: 30, sick: 25, text: 'It tastes like the Vistula. Because it is.' }, description: 'From a puddle, a radiator, or the river. Boil it first.' });
def({ id: 'rat_meat', name: 'Rat meat', icon: 'rat_meat', weight: 0.3, value: 1, use: { food: 15, sick: 20, text: 'Raw rat. Bold choice.' }, description: 'Cook it. Please.' });
def({ id: 'cooked_meat', name: 'Roasted rat', icon: 'cooked_meat', weight: 0.3, value: 3, use: { food: 30, text: 'Roasted rat. Tastes like chicken, if chicken was a rat.' }, description: 'Crispy. Protein. Do not ask.' });
def({ id: 'mushrooms', name: 'Mushrooms', icon: 'mushrooms', weight: 0.2, value: 2, use: { food: 12, sick: 5, text: 'Probably the edible kind.' }, description: 'From a damp basement. Probably edible.' });
def({ id: 'herbs', name: 'Herbs', icon: 'herbs', weight: 0.1, value: 3, use: { health: 4, text: 'Bitter. You feel slightly better. Or think you do.' }, description: 'Plantain, chamomile, nettles. Grandma knew what to do with them.' });
def({ id: 'vodka', name: 'Vodka', icon: 'vodka', weight: 0.6, res: 'vodka', use: { energy: 15, health: 2, sick: -10, text: 'Na zdrowie. The world gets warmer and blurrier.' }, description: 'Disinfectant, painkiller, currency, morale. A national resource.' });
def({ id: 'cigarettes', name: 'Cigarettes', icon: 'cigarettes', weight: 0.05, value: 6, use: { energy: 5, text: 'You smoke. The end of the world, so why not.' }, description: 'Still sealed. Worth more than you are.' });

// medical
def({ id: 'bandage', name: 'Bandage', icon: 'bandage', weight: 0.1, value: 6, use: { health: 15, text: 'You wrap the wound tight.' }, description: 'Clean-ish cloth strips.' });
def({ id: 'medkit', name: 'Medkit', icon: 'medkit', weight: 0.8, res: 'meds', use: { health: 45, text: 'Proper medicine. You feel human again.' }, description: 'A real first-aid kit. Also used in combat (heal).' });
def({ id: 'antibiotics', name: 'Antibiotics', icon: 'antibiotics', weight: 0.05, value: 35, use: { sick: -60, health: 5, text: 'The fever breaks.' }, description: 'Expired in 2031. Still the best thing in your pocket.' });

// materials
def({ id: 'scrap_metal', name: 'Scrap metal', icon: 'scrap_metal', weight: 1, res: 'scrap', description: 'Bent sheet, pipe offcuts, bolts.' });
def({ id: 'cloth', name: 'Cloth', icon: 'cloth', weight: 0.3, res: 'cloth', description: 'Curtains, shirts, a flag nobody salutes any more.' });
def({ id: 'wood', name: 'Wood', icon: 'wood', weight: 1, value: 1, description: 'Floorboards and furniture. Burns nicely.' });
def({ id: 'nails', name: 'Nails', icon: 'nails', weight: 0.2, value: 2, description: 'A handful of rusty nails.' });
def({ id: 'duct_tape', name: 'Duct tape', icon: 'duct_tape', weight: 0.2, value: 5, description: 'Holds the world together.' });
def({ id: 'gunpowder', name: 'Gunpowder', icon: 'gunpowder', weight: 0.2, value: 5, description: 'From fireworks and pulled cartridges.' });
def({ id: 'electronics', name: 'Electronics', icon: 'electronics', weight: 0.3, value: 8, description: 'Circuit boards, wires, a cracked phone.' });
def({ id: 'battery', name: 'Battery', icon: 'battery', weight: 0.3, value: 6, description: 'Might still hold a charge.' });
def({ id: 'fuel_can', name: 'Fuel', icon: 'fuel_can', weight: 1.5, res: 'fuel', description: 'Siphoned petrol. Smells like freedom.' });
def({ id: 'rope', name: 'Rope', icon: 'rope', weight: 0.5, value: 3, description: 'Washing line, climbing rope, a bit of both.' });
def({ id: 'matches', name: 'Matches', icon: 'matches', weight: 0.05, value: 2, description: 'Fire on demand.' });
def({ id: 'pot', name: 'Cooking pot', icon: 'pot', weight: 1, value: 4, description: 'For boiling water and rat.' });
def({ id: 'filter', name: 'Gas mask filter', icon: 'filter', weight: 0.3, value: 15, description: 'Keeps the bad air out, for a while.' });
def({ id: 'map_scrap', name: 'Map scrap', icon: 'map_scrap', weight: 0.05, value: 4, description: 'A torn tourist map. Someone marked a cache on it.' });
def({ id: 'lockpick', name: 'Lockpicks', icon: 'lockpick', weight: 0.05, value: 10, description: 'Better loot from locked places.' });
def({ id: 'radio', name: 'Radio', icon: 'radio', weight: 1, value: 25, description: 'Lets you hear the city talk: the news feed reaches further.' });
def({ id: 'gas_mask', name: 'Gas mask', icon: 'gas_mask', weight: 1, value: 30, description: 'Cuts the sickness you pick up while scavenging.' });
def({ id: 'armor_vest', name: 'Armour vest', icon: 'armor_vest', weight: 4, value: 70, description: '+4 max health in battle.' });
def({ id: 'backpack', name: 'Backpack', icon: 'backpack', weight: 1, value: 30, description: '+15 kg carrying capacity.' });

// ammo & money
def({ id: 'ammo_pistol', name: 'Pistol rounds', icon: 'ammo_pistol', weight: 0.02, res: 'ammo', description: '9 mm. The most common currency after talony.' });
def({ id: 'ammo_rifle', name: 'Rifle rounds', icon: 'ammo_rifle', weight: 0.03, res: 'ammo', description: '7.62. For things that need to stop.' });
def({ id: 'ammo_shells', name: 'Shotgun shells', icon: 'ammo_shells', weight: 0.04, res: 'ammo', description: '12 gauge. Close and personal.' });
def({ id: 'talony', name: 'Talony', icon: 'coins', weight: 0, res: 'talony', description: 'Ration coupons from the old emergency. Everybody still takes them.' });

// weapons
def({ id: 'knife', name: 'Kitchen knife', icon: 'knife', weight: 0.3, value: 8, weapon: { name: 'Knife', damage: [2, 4], range: 1, clip: 1, melee: true }, description: 'Melee. Better than harsh language.' });
def({ id: 'pipe_club', name: 'Pipe club', icon: 'pipe_club', weight: 1.2, value: 6, weapon: { name: 'Pipe club', damage: [2, 5], range: 1, clip: 1, melee: true }, description: 'Melee. A plumbing solution.' });
def({ id: 'crowbar', name: 'Crowbar', icon: 'crowbar', weight: 1.5, value: 12, weapon: { name: 'Crowbar', damage: [3, 5], range: 1, clip: 1, melee: true }, description: 'Melee. Also opens doors and crates (better scavenging).' });
def({ id: 'pistol', name: 'Pistol', icon: 'pistol', weight: 0.9, value: 60, weapon: { name: 'P-64 pistol', damage: [2, 4], range: 7, clip: 6, ammoItem: 'ammo_pistol' }, description: 'An old militia pistol. Six shots, then pray.' });
def({ id: 'shotgun', name: 'Shotgun', icon: 'shotgun', weight: 3, value: 110, weapon: { name: 'Shotgun', damage: [4, 7], range: 4, clip: 2, closeBonus: 20, ammoItem: 'ammo_shells' }, description: 'Devastating up close, useless at range.' });
def({ id: 'rifle', name: 'Rifle', icon: 'rifle', weight: 3.5, value: 160, weapon: { name: 'Kałasznikow', damage: [3, 6], range: 11, clip: 5, ammoItem: 'ammo_rifle' }, description: 'The rifle of every army that ever passed through here.' });
def({ id: 'molotov', name: 'Molotov', icon: 'molotov', weight: 0.7, value: 10, description: 'Thrown in battle: hits a target and everyone next to it.' });

export const FISTS: Weapon & { ammoItem?: string } = { name: 'Fists', damage: [1, 2], range: 1, clip: 1, melee: true };

export interface Recipe { id: string; out: string; n: number; needs: Record<string, number>; hours: number; tool?: string; text: string }

export const RECIPES: Recipe[] = [
  { id: 'boil', out: 'water_bottle', n: 2, needs: { dirty_water: 2, wood: 1, matches: 1 }, tool: 'pot', hours: 1, text: 'Boil dirty water (needs a pot)' },
  { id: 'roast', out: 'cooked_meat', n: 2, needs: { rat_meat: 2, wood: 1, matches: 1 }, hours: 1, text: 'Roast rats over a fire' },
  { id: 'bandage', out: 'bandage', n: 2, needs: { cloth: 2, vodka: 1 }, hours: 0.5, text: 'Tear and disinfect bandages' },
  { id: 'medkit', out: 'medkit', n: 1, needs: { bandage: 2, antibiotics: 1, herbs: 2 }, hours: 1, text: 'Assemble a medkit' },
  { id: 'pipe', out: 'pipe_club', n: 1, needs: { scrap_metal: 2, duct_tape: 1 }, hours: 1, text: 'Wrap a pipe club' },
  { id: 'molotov', out: 'molotov', n: 1, needs: { vodka: 1, cloth: 1, fuel_can: 1 }, hours: 0.5, text: 'Make a Molotov cocktail' },
  { id: 'shells', out: 'ammo_shells', n: 6, needs: { gunpowder: 2, scrap_metal: 1 }, tool: 'pot', hours: 2, text: 'Reload shotgun shells' },
  { id: 'rounds', out: 'ammo_pistol', n: 10, needs: { gunpowder: 2, scrap_metal: 1, nails: 1 }, hours: 2, text: 'Hand-load pistol rounds' },
  { id: 'vest', out: 'armor_vest', n: 1, needs: { scrap_metal: 6, cloth: 3, duct_tape: 2 }, hours: 4, text: 'Bolt together an armour vest' },
  { id: 'filter', out: 'filter', n: 1, needs: { cloth: 2, scrap_metal: 1, battery: 1 }, hours: 1, text: 'Improvise a mask filter' },
  { id: 'radio', out: 'radio', n: 1, needs: { electronics: 3, battery: 2, scrap_metal: 1 }, hours: 3, text: 'Solder together a radio' },
  { id: 'backpack', out: 'backpack', n: 1, needs: { cloth: 4, rope: 1 }, hours: 2, text: 'Sew a backpack' },
];

/** loot tables per place type: [item, weight, min, max] */
export const LOOT: Record<string, [string, number, number, number][]> = {
  flats: [['canned_food', 6, 1, 2], ['dirty_water', 5, 1, 2], ['cloth', 5, 1, 3], ['wood', 5, 1, 3], ['vodka', 3, 1, 1], ['cigarettes', 2, 1, 2], ['matches', 3, 1, 2], ['pot', 1, 1, 1], ['talony', 4, 2, 9], ['knife', 1, 1, 1], ['bandage', 2, 1, 1], ['rat_meat', 3, 1, 2], ['battery', 2, 1, 1], ['electronics', 2, 1, 1]],
  shop: [['canned_food', 8, 1, 3], ['water_bottle', 5, 1, 2], ['vodka', 4, 1, 2], ['cigarettes', 4, 1, 3], ['matches', 3, 1, 3], ['duct_tape', 2, 1, 1], ['battery', 3, 1, 2], ['talony', 3, 3, 12]],
  pharmacy: [['bandage', 6, 1, 3], ['antibiotics', 3, 1, 1], ['medkit', 2, 1, 1], ['herbs', 3, 1, 2], ['vodka', 1, 1, 1], ['water_bottle', 2, 1, 1]],
  garage: [['scrap_metal', 8, 1, 3], ['fuel_can', 4, 1, 1], ['duct_tape', 4, 1, 2], ['nails', 5, 1, 3], ['rope', 3, 1, 1], ['crowbar', 1, 1, 1], ['battery', 3, 1, 2], ['wood', 3, 1, 2]],
  police: [['ammo_pistol', 6, 3, 10], ['pistol', 1, 1, 1], ['ammo_shells', 3, 2, 5], ['armor_vest', 1, 1, 1], ['bandage', 3, 1, 2], ['talony', 3, 5, 15], ['lockpick', 2, 1, 1]],
  military: [['ammo_rifle', 6, 4, 12], ['ammo_shells', 3, 2, 6], ['rifle', 1, 1, 1], ['gunpowder', 4, 1, 3], ['gas_mask', 2, 1, 1], ['filter', 3, 1, 2], ['canned_food', 4, 1, 3], ['medkit', 2, 1, 1], ['armor_vest', 1, 1, 1]],
  factory: [['scrap_metal', 9, 2, 4], ['nails', 5, 1, 4], ['gunpowder', 2, 1, 2], ['electronics', 3, 1, 2], ['fuel_can', 2, 1, 1], ['rope', 2, 1, 1], ['duct_tape', 2, 1, 1]],
  school: [['cloth', 5, 1, 2], ['wood', 5, 1, 3], ['electronics', 3, 1, 2], ['battery', 3, 1, 1], ['canned_food', 3, 1, 1], ['map_scrap', 3, 1, 1], ['bandage', 2, 1, 1]],
  church: [['wood', 4, 1, 2], ['cloth', 4, 1, 3], ['vodka', 3, 1, 2], ['canned_food', 3, 1, 2], ['water_bottle', 2, 1, 2], ['talony', 3, 3, 10]],
  park: [['herbs', 6, 1, 3], ['mushrooms', 6, 1, 3], ['wood', 6, 2, 4], ['dirty_water', 4, 1, 2], ['rat_meat', 3, 1, 2]],
  hospital: [['medkit', 3, 1, 1], ['antibiotics', 3, 1, 2], ['bandage', 6, 1, 3], ['gas_mask', 1, 1, 1], ['filter', 2, 1, 1], ['electronics', 2, 1, 2]],
  station: [['canned_food', 4, 1, 2], ['cigarettes', 3, 1, 2], ['talony', 4, 3, 12], ['map_scrap', 3, 1, 1], ['rope', 2, 1, 1], ['scrap_metal', 4, 1, 2], ['vodka', 2, 1, 1]],
};
