// Private function run by Vercel Schedules at 8 pm and 9 pm IST on weekdays (see vercel.json).
// scheduledAt is the slot's time without Vercel's jitter, so it says which of the two checks this is.
import { handleSchedule } from '@vercel/schedules';
import { checkSlot } from '../server/market.mjs';

export const POST = handleSchedule(async (meta) => {
  await checkSlot(meta.scheduledAt);
});
