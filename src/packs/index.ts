/**
 * The built-in theme packs. A pack is pure data: add your own JSON file and register it here.
 * (JSON imports are typed loosely, hence the cast; validateScenario checks the content at runtime.)
 */
import type { ThemePack } from '../engine/types';
import postapoc from './postapoc.json';
import fantasy from './fantasy.json';
import modern from './modern.json';

export const PACKS: Record<string, ThemePack> = {
  postapoc: postapoc as unknown as ThemePack,
  fantasy: fantasy as unknown as ThemePack,
  modern: modern as unknown as ThemePack,
};
