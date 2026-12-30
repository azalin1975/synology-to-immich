import { AppError } from './app-error.js';

/** Connects to the Immich accounts of these people, which all have to be different. */
export async function connectAccounts(people, signal) {
  await Promise.all(people.map(({ immich }) => immich.connect(signal)));
  const seen = new Map();
  for (const { name, immich } of people) {
    if (seen.has(immich.id)) {
      throw new AppError('same-immich-account', { first: seen.get(immich.id), second: name });
    }
    seen.set(immich.id, name);
  }
}
