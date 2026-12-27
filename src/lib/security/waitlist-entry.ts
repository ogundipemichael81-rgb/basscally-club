import { z } from "zod";

const answer = (max: number) => z.string().trim().max(max).nullish().transform((value) => value || null);

/** What the waitlist form may send. Anything longer or of another type is refused. */
export const waitlistEntrySchema = z.object({
  email: z.string().trim().toLowerCase().max(320).pipe(z.email()),
  experienceLevel: answer(100),
  styleInterest: answer(200),
  note: answer(1000),
});

/** A form is a few hundred characters; this is far above that. */
export const WAITLIST_MAX_BYTES = 20_000;
