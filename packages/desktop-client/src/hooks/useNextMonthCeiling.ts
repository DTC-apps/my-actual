import { useEffect, useEffectEvent } from 'react';

import { listen, send } from '@actual-app/core/platform/client/connection';
import type { ServerEvents } from '@actual-app/core/types/server-events';
import { useQuery } from '@tanstack/react-query';

// Everything the automations read: balances, budgeted amounts, schedules and
// the automations themselves
const RELEVANT_TABLES = new Set([
  'accounts',
  'categories',
  'category_groups',
  'category_mapping',
  'preferences',
  'rules',
  'schedules',
  'schedules_next_date',
  'transactions',
  'zero_budget_months',
  'zero_budgets',
]);

type UseNextMonthCeilingParams = {
  month: string;
  enabled?: boolean;
};

export function useNextMonthCeiling({
  month,
  enabled = true,
}: UseNextMonthCeilingParams) {
  const result = useQuery({
    queryKey: ['next-month-ceiling', month],
    queryFn: () => send('budget/get-next-month-ceiling', { month }),
    enabled,
    // The budget can change while nothing is mounted to hear about it
    staleTime: 0,
    // It runs again after the next change, and an old figure is misleading
    // while retries are waiting
    retry: false,
  });

  async function refetch() {
    // Without data yet, this waits for the first load rather than replacing
    // it, and that load may have missed the change
    const isFirstLoad = result.isLoading;
    await result.refetch();
    if (isFirstLoad) {
      await result.refetch();
    }
  }

  const onSyncEvent = useEffectEvent((event: ServerEvents['sync-event']) => {
    if (
      enabled &&
      (event.type === 'applied' || event.type === 'success') &&
      event.tables.some(table => RELEVANT_TABLES.has(table))
    ) {
      void refetch();
    }
  });
  useEffect(() => listen('sync-event', onSyncEvent), []);

  return result;
}
