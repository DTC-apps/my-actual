import {
  clearServer,
  initServer,
  serverPush,
} from '@actual-app/core/platform/client/connection';
import type { NextMonthCeiling as CeilingData } from '@actual-app/core/server/budget/goal-template';
import { currentMonth, nextMonth } from '@actual-app/core/shared/months';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import {
  configureTestAppStore,
  createTestQueryClient,
  TestProviders,
} from '#mocks';
import { mergeSyncedPrefs } from '#prefs/prefsSlice';

import { NextMonthCeiling } from './NextMonthCeiling';

vi.mock(
  '@actual-app/core/platform/client/connection',
  () => import('#mocks/connection'),
);

const DATA: CeilingData = {
  ceiling: 58000,
  toSpare: 45000,
  categories: [
    { id: 'fun', name: 'Fun', amount: 8000, dependsOnIncome: false },
    { id: 'tithe', name: 'Tithe', amount: 50000, dependsOnIncome: true },
    { id: 'wages', name: 'Wages share', amount: 0, dependsOnIncome: true },
    { id: 'saved', name: 'Fully saved', amount: 0, dependsOnIncome: false },
  ],
  uncountedCategories: 3,
  failed: [{ id: 'rent', name: 'Rent', message: 'Schedule does not exist' }],
};

function renderCeiling({
  data = {},
  month = currentMonth(),
  isFlagOn = true,
}: {
  data?: Partial<CeilingData>;
  month?: string;
  isFlagOn?: boolean;
} = {}) {
  let current = { ...DATA, ...data };
  const getCeiling = vi.fn(async () => current);
  initServer({
    'budget/get-next-month-ceiling': getCeiling,
    query: async () => ({ data: [], dependencies: [] }),
  });
  const client = createTestQueryClient();
  const store = configureTestAppStore({ queryClient: client });
  store.dispatch(
    mergeSyncedPrefs({ 'flags.goalTemplatesEnabled': String(isFlagOn) }),
  );
  const { container } = render(
    <TestProviders queryClient={client} store={store}>
      <NextMonthCeiling month={month} />
    </TestProviders>,
  );
  return {
    container,
    getCeiling,
    update: (next: Partial<CeilingData>) => {
      current = { ...current, ...next };
    },
  };
}

describe('NextMonthCeiling', () => {
  afterEach(() => clearServer());

  it('shows the ceiling and what is to spare', async () => {
    renderCeiling();
    const button = await screen.findByRole('button');
    expect(button).toHaveTextContent('February needs up to 580.00');
    expect(button).toHaveTextContent('450.00 to spare');
  });

  it('shows how much is missing', async () => {
    renderCeiling({ data: { toSpare: -12000 } });
    expect(await screen.findByRole('button')).toHaveTextContent('120.00 short');
  });

  it('breaks the ceiling down by category, largest first', async () => {
    renderCeiling();
    await userEvent.click(await screen.findByRole('button'));

    const text = (await screen.findByRole('dialog')).textContent ?? '';
    expect(text.indexOf('Tithe*500.00')).toBeGreaterThan(-1);
    expect(text.indexOf('Fun80.00')).toBeGreaterThan(text.indexOf('Tithe'));
    expect(text).toContain('Wages share*0.00');
    expect(text).not.toContain('Fully saved');
    expect(text).toContain('Based on income so far');
    expect(text).toContain('3 categories without a set amount');
    expect(text).toContain('Rent: Schedule does not exist');
  });

  it('updates when the budget changes', async () => {
    const { update } = renderCeiling();
    await screen.findByText('450.00');

    update({ toSpare: 30000 });
    serverPush('sync-event', { type: 'applied', tables: ['zero_budgets'] });
    expect(await screen.findByText('300.00')).toBeInTheDocument();
  });

  it('says when categories are left out because of errors', async () => {
    const { update } = renderCeiling();
    const button = await screen.findByRole('button');
    expect(button).toHaveTextContent('Not counted because of errors: 1');

    update({ failed: [] });
    serverPush('sync-event', { type: 'applied', tables: ['categories'] });
    await waitFor(() => expect(button).not.toHaveTextContent('Not counted'));
  });

  it('hides an old figure when it can no longer be worked out', async () => {
    const { container, getCeiling } = renderCeiling();
    await screen.findByText('450.00');

    getCeiling.mockRejectedValue(new Error('Something is broken'));
    serverPush('sync-event', { type: 'applied', tables: ['zero_budgets'] });
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('picks up a change that arrives during the first load', async () => {
    const { getCeiling, update } = renderCeiling();
    const firstLoad: Array<(data: CeilingData) => void> = [];
    getCeiling.mockImplementationOnce(
      () => new Promise(resolve => firstLoad.push(resolve)),
    );
    await waitFor(() => expect(getCeiling).toHaveBeenCalledOnce());

    update({ toSpare: 30000 });
    serverPush('sync-event', { type: 'success', tables: ['transactions'] });
    // Let the event through before the first load finishes
    await new Promise(resolve => setTimeout(resolve, 0));
    firstLoad.forEach(finish => finish(DATA));

    expect(await screen.findByText('300.00')).toBeInTheDocument();
  });

  it.each([
    { name: 'another month', props: { month: nextMonth(currentMonth()) } },
    { name: 'automations turned off', props: { isFlagOn: false } },
  ])('is hidden for $name', async ({ props }) => {
    const { container, getCeiling } = renderCeiling(props);
    expect(container).toBeEmptyDOMElement();
    expect(getCeiling).not.toHaveBeenCalled();
  });

  it('is hidden when no category has an automation', async () => {
    const { container, getCeiling } = renderCeiling({
      data: { ceiling: 0, categories: [], failed: [] },
    });
    await waitFor(() => expect(getCeiling).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
