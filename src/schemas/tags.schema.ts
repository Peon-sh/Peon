import { z } from 'zod';
import { displayNameSchema } from '@/lib/validation/display-name';

export const createTagSchema = z.object({
  name: displayNameSchema(80),
});

export type CreateTagInput = z.infer<typeof createTagSchema>;
