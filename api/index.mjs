// Vercel Function: every /api/* request is rewritten here (see vercel.json) and handled by the same code the Mac runs.
import { handle } from '../server/app.mjs';

export default async function handler(req, res) {
  await handle(req, res);
}
