import { z } from 'zod';

/**
 * A boolean query-string parameter. `z.coerce.boolean()` is wrong here because
 * it is just `Boolean(value)`, so the string "false" becomes true. This maps
 * true/1/yes to true and false/0/no/"" to false; anything else is a validation
 * error rather than a silent guess.
 */
export const booleanParam = () =>
  z.preprocess((value) => {
    if (typeof value === 'string') {
      const text = value.trim().toLowerCase();
      if (['true', '1', 'yes'].includes(text)) return true;
      if (['false', '0', 'no', ''].includes(text)) return false;
    }
    return value;
  }, z.boolean({ invalid_type_error: 'Use true or false.' }));
