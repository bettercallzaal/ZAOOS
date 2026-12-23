/**
 * ZOEBOT: Zaal's own group with ZOE, only the two of them in it (ORD-2535).
 *
 * In that group a typed line or a voice note from Zaal gets the same turn as in
 * his DM. That turn can use his private memory, so it runs only while the group
 * really holds two members. If someone is added, or Telegram cannot say how many
 * are there, ZOE does not answer from private memory. Button taps still save.
 */
import { groupIds } from './env';

export const ZOEBOT_NOT_PRIVATE =
  'Someone else may be in this group, so I am not answering here. Buttons still work. Ask me in our DM.';

/** True only for the configured ZOEBOT group. False when none is configured. */
export function isZoebotChat(chatId: number): boolean {
  const id = groupIds().zoebotGroup;
  return id !== 0 && chatId === id;
}

/** True only when Telegram says the group holds at most Zaal and ZOE. */
export async function zoebotIsPrivate(memberCount: () => Promise<number>): Promise<boolean> {
  try {
    const n = await memberCount();
    return Number.isInteger(n) && n >= 1 && n <= 2;
  } catch {
    return false;
  }
}

export const ZOEBOT_NOT_SAVED = 'I could not save that answer. Please send it again.';

/** Runs the save and says whether it worked, so ZOE never says "got it" for a lost answer. */
export async function saveZoebotAnswer(save: () => Promise<unknown>): Promise<boolean> {
  try {
    await save();
    return true;
  } catch (e) {
    console.error('[zoe/zoebot] answer not saved:', (e as Error)?.message);
    return false;
  }
}
