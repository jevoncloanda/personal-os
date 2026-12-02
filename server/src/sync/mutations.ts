import { budgets, events, libraryItems } from '../db/sync-schema.js';
import type { MutationContext } from './changes.js';
import { requireDomain } from './conflict.js';
import type { Operation } from './contract.js';
import { deleteEntry, putAccount, putBudget, putCategory, putEntry } from './money.js';
import type { RecordData } from './records.js';
import {
  deleteCompletion, deleteReminder, putCompletion, putEvent, putReminder,
} from './schedule.js';
import { mutatePayment, putSubscription } from './subscriptions.js';

async function putLibrary(
  context: MutationContext,
  id: string,
  data: RecordData['libraryItems'],
) {
  const {
    kind, progress, total, season, episode, totalSeasons, platform, hoursPlayedMinutes,
    completionPercent, author, isbn, startedEpochDay, completedEpochDay, provider, providerId,
  } = data;
  requireDomain((total === null || progress <= total) &&
    (season === null || totalSeasons === null || season <= totalSeasons) &&
    (kind === 'SERIES' || (season === null && episode === null && totalSeasons === null)) &&
    (kind === 'GAME' || (platform === '' && hoursPlayedMinutes === null && completionPercent === null)) &&
    (kind === 'BOOK' || (author === '' && isbn === '')) &&
    (startedEpochDay === null || completedEpochDay === null || completedEpochDay >= startedEpochDay) &&
    ((provider === null && providerId === null) ||
      (kind === 'BOOK' && provider === 'openlibrary' && providerId !== null)),
  'invalid_library_metadata');
  await context.tx.insert(libraryItems).values({ userId: context.userId, id, ...data })
    .onConflictDoUpdate({ target: [libraryItems.userId, libraryItems.id], set: data });
  return context.publish('libraryItems', id, data);
}

export async function mutate(context: MutationContext, operation: Operation) {
  const { kind, id, action } = operation;
  if (kind === 'subscriptionPayments') return mutatePayment(context, operation);

  await context.expect(kind, id, operation.expectedRevision,
    kind === 'reminderCompletions' && action === 'put');
  if (action === 'delete') {
    switch (kind) {
      case 'entries': return deleteEntry(context, id);
      case 'reminders': return deleteReminder(context, id);
      case 'reminderCompletions': return deleteCompletion(context, id);
      case 'budgets':
        await context.tx.delete(budgets).where(context.row(budgets, id));
        break;
      case 'events':
        await context.tx.delete(events).where(context.row(events, id));
        break;
      case 'libraryItems':
        await context.tx.delete(libraryItems).where(context.row(libraryItems, id));
        break;
    }
    return context.publish(kind, id, null);
  }

  switch (operation.kind) {
    case 'accounts': return putAccount(context, id, operation.data);
    case 'categories': return putCategory(context, id, operation.data);
    case 'entries': return putEntry(context, id, operation.data);
    case 'budgets': return putBudget(context, id, operation.data);
    case 'subscriptions': return putSubscription(context, id, operation.data);
    case 'events': return putEvent(context, id, operation.data);
    case 'reminders': return putReminder(context, id, operation.data);
    case 'reminderCompletions': return putCompletion(context, id, operation.data);
    case 'libraryItems': return putLibrary(context, id, operation.data);
  }
}
