import * as db from '#server/db';
import { loadMappings } from '#server/db/mappings';
import { createSchedule } from '#server/schedules/app';
import * as sheet from '#server/sheet';
import {
  getRules,
  loadRules,
  updateRule,
} from '#server/transactions/transaction-rules';
import * as monthUtils from '#shared/months';
import type { Template } from '#types/models/templates';

import {
  getSheetValue,
  holdForNextMonth,
  setBudget,
  setCategoryCarryover,
} from './actions';
import * as budget from './base';
import { CategoryTemplateContext } from './category-template-context';
import {
  dryRunCategoryTemplate,
  getNextMonthCeiling,
  overwriteTemplate,
  storeTemplates,
} from './goal-template';

// Runs against a real database and spreadsheet, so the ceiling is checked
// against what applying the automations really budgets.

const MONTH = '2024-01';
const NEXT_MONTH = '2024-02';
const NEXT_SHEET = 'budget202402';

vi.mock('#shared/months', async () => {
  const actualModule =
    await vi.importActual<typeof monthUtils>('#shared/months');
  return { ...actualModule, currentDay: vi.fn(actualModule.currentDay) };
});

let originalCurrentMonth: string | null;

function setToday(day: string) {
  vi.mocked(monthUtils.currentDay).mockReturnValue(day);
  global.currentMonth = monthUtils.getMonth(day);
}

beforeEach(async () => {
  originalCurrentMonth = global.currentMonth;
  await global.emptyDatabase()();
  await loadMappings();
  await loadRules();
  setToday('2024-01-10');

  await db.insertAccount({ id: 'checking', name: 'Checking' });
  await db.insertCategoryGroup({ id: 'income', name: 'Income', is_income: 1 });
  await db.insertCategory({
    id: 'salary',
    name: 'Salary',
    cat_group: 'income',
    is_income: 1,
  });
  await db.insertCategoryGroup({ id: 'everyday', name: 'Everyday' });
  await sheet.loadSpreadsheet(db);
});

afterEach(async () => {
  vi.mocked(monthUtils.currentDay).mockReset();
  global.currentMonth = originalCurrentMonth;
  await global.emptyDatabase()();
});

async function setUp(categories: Record<string, Template[]>, income = 500000) {
  for (const id of Object.keys(categories)) {
    await db.insertCategory({ id, name: id, cat_group: 'everyday' });
  }
  await budget.createBudget([
    '2023-10',
    '2023-11',
    '2023-12',
    MONTH,
    NEXT_MONTH,
    '2024-03',
  ]);
  await addTransaction('salary', income);
  await storeTemplates({
    categoriesWithTemplates: Object.entries(categories).map(
      ([id, templates]) => ({ id, templates }),
    ),
    settings: { source: 'ui' },
  });
  await sheet.waitOnSpreadsheet();
}

async function addTransaction(
  category: string,
  amount: number,
  date = '2024-01-05',
) {
  await db.insertTransaction({ account: 'checking', category, amount, date });
  await sheet.waitOnSpreadsheet();
}

async function budgetAmount(category: string, amount: number, month = MONTH) {
  await setBudget({ category, month, amount });
  await sheet.waitOnSpreadsheet();
}

async function ceilingOf(category: string) {
  const { categories } = await getNextMonthCeiling({ month: MONTH });
  return categories.find(c => c.id === category)?.amount;
}

function monthly(amount: number): Template {
  return {
    type: 'periodic',
    amount,
    period: { period: 'month', amount: 1 },
    starting: '2024-01-01',
    directive: 'template',
    priority: 1,
  };
}

function cap(amount: number, options: Partial<Template> = {}): Template {
  return {
    type: 'limit',
    amount,
    hold: false,
    period: 'monthly',
    directive: 'template',
    priority: null,
    ...options,
  } as Template;
}

const refill: Template = { type: 'refill', directive: 'template', priority: 1 };

function saveBy(amount: number, month: string): Template {
  return { type: 'by', amount, month, directive: 'template', priority: 1 };
}

async function createRent() {
  await createSchedule({
    schedule: { id: 'rent-schedule', name: 'Rent' },
    conditions: [
      { op: 'is', field: 'account', value: 'checking' },
      { op: 'is', field: 'amount', value: -10000 },
      {
        op: 'is',
        field: 'date',
        value: {
          start: '2024-01-25',
          frequency: 'monthly',
          interval: 1,
          patterns: [],
          skipWeekend: false,
          weekendSolveMode: 'after',
          endMode: 'never',
        },
      },
    ],
  });
}

const rent: Template = {
  type: 'schedule',
  name: 'Rent',
  directive: 'template',
  priority: 1,
};

describe('getNextMonthCeiling', () => {
  it.each([
    { balance: 0, neededNow: 8000 },
    { balance: 6000, neededNow: 6000 },
    { balance: 12000, neededNow: 0 },
    { balance: 20000, neededNow: -8000 },
  ])(
    'counts a capped amount in full with $balance left over',
    async ({ balance, neededNow }) => {
      const templates = [monthly(80), cap(120)];
      await setUp({ fun: templates });
      await budgetAmount('fun', balance);

      expect(await ceilingOf('fun')).toBe(8000);

      // The editor's own projection still goes by the current balance
      const projection = await dryRunCategoryTemplate({
        month: NEXT_MONTH,
        categoryId: 'fun',
        templates,
      });
      expect(projection.budgeted).toBeCloseTo(neededNow);
    },
  );

  it.each([
    { name: 'refill', templates: [refill, cap(120)], expected: 12000 },
    {
      name: 'amount above the cap',
      templates: [monthly(200), cap(120)],
      expected: 12000,
    },
    {
      name: 'cap that holds the excess',
      templates: [monthly(80), cap(120, { hold: true })],
      expected: 8000,
    },
    {
      // Mondays in February 2024: 5, 12, 19 and 26
      name: 'weekly cap',
      templates: [
        monthly(80),
        cap(10, { period: 'weekly', start: '2024-01-01' }),
      ],
      expected: 4000,
    },
  ])('assumes the balance is spent: $name', async ({ templates, expected }) => {
    await setUp({ fun: templates });
    await budgetAmount('fun', 15000);
    expect(await ceilingOf('fun')).toBe(expected);
  });

  it('keeps carried-over overspending', async () => {
    await setUp({ fun: [refill, cap(120)] });
    await addTransaction('fun', -3000);
    expect(await ceilingOf('fun')).toBe(12000);

    await setCategoryCarryover({
      startMonth: MONTH,
      category: 'fun',
      flag: true,
    });
    await sheet.waitOnSpreadsheet();
    expect(await ceilingOf('fun')).toBe(15000);
  });

  it('leaves savings in place, with or without a cap', async () => {
    await setUp({
      insurance: [saveBy(1200, '2024-04')],
      holiday: [saveBy(1200, '2024-04'), cap(1200)],
    });
    await budgetAmount('insurance', 90000);
    await budgetAmount('holiday', 90000);

    // 300 still to save over February, March and April
    expect(await ceilingOf('insurance')).toBe(10000);
    expect(await ceilingOf('holiday')).toBe(10000);
  });

  it('counts a scheduled bill still due this month, with or without a cap', async () => {
    await createRent();
    await setUp({ rent: [rent], cappedRent: [rent, cap(150)] });
    await budgetAmount('rent', 10000);
    await budgetAmount('cappedRent', 10000);

    // The 100 in each category pays January's rent, not February's
    expect(await ceilingOf('rent')).toBe(10000);
    expect(await ceilingOf('cappedRent')).toBe(10000);
  });

  it('leaves out categories without an amount of their own', async () => {
    await setUp({
      fun: [monthly(80)],
      none: [],
      leftovers: [
        { type: 'remainder', weight: 1, directive: 'template', priority: null },
      ],
      dream: [{ type: 'goal', amount: 5000, directive: 'goal' }],
    });

    const result = await getNextMonthCeiling({ month: MONTH });
    expect(result.categories.map(c => c.id)).toEqual(['fun']);
    expect(result.ceiling).toBe(8000);
    expect(result.uncountedCategories).toBe(3);
  });

  it('does not count leftover money a category would also take', async () => {
    await setUp({
      fun: [
        monthly(80),
        { type: 'remainder', weight: 1, directive: 'template', priority: null },
      ],
    });
    expect(await ceilingOf('fun')).toBe(8000);
  });

  it('counts everything even when there is no money for it yet', async () => {
    await setUp({ fun: [monthly(80)], food: [monthly(400)] }, 0);
    const result = await getNextMonthCeiling({ month: MONTH });
    expect(result.ceiling).toBe(48000);
    expect(result.toSpare).toBe(-48000);
  });

  it('marks percentages of income', async () => {
    await setUp({
      fun: [monthly(80)],
      tithe: [
        {
          type: 'percentage',
          percent: 10,
          previous: true,
          category: 'all income',
          directive: 'template',
          priority: 1,
        },
      ],
    });
    const { categories } = await getNextMonthCeiling({ month: MONTH });
    expect(categories).toHaveLength(2);
    expect(categories).toEqual(
      expect.arrayContaining([
        { id: 'fun', name: 'fun', amount: 8000, dependsOnIncome: false },
        { id: 'tithe', name: 'tithe', amount: 50000, dependsOnIncome: true },
      ]),
    );
  });

  it.each([
    { name: 'plain', adjustment: {}, expected: 20000 },
    {
      name: 'adjusted',
      adjustment: { adjustment: 10, adjustmentType: 'percent' as const },
      expected: 22000,
    },
  ])(
    'covers this month in an average: $name',
    async ({ adjustment, expected }) => {
      await setUp({
        food: [
          {
            type: 'average',
            numMonths: 3,
            directive: 'template',
            priority: 1,
            ...adjustment,
          },
        ],
      });
      for (const month of ['2023-10', '2023-11', '2023-12']) {
        await budgetAmount('food', 10000, month);
        await addTransaction('food', -10000, `${month}-15`);
      }
      await budgetAmount('food', 40000);
      await addTransaction('food', -5000);

      // 100, 100 and the whole 400 budgeted for January
      expect(await ceilingOf('food')).toBe(expected);

      await addTransaction('food', -35000);
      expect(await ceilingOf('food')).toBe(expected);

      setToday('2024-02-01');
      await overwriteTemplate({ month: NEXT_MONTH });
      await sheet.waitOnSpreadsheet();
      expect(await getSheetValue(NEXT_SHEET, 'budget-food')).toBe(expected);
    },
  );

  it.each([
    // Spending before the last 4 weeks of January keeps all 4 weeks counted
    { name: 'with earlier spending', earlier: 10000, expected: 50000 },
    // A first transaction in the last week makes that the only week
    { name: 'without any spending', earlier: 0, expected: 200000 },
  ])(
    'covers this month in a weekly average: $name',
    async ({ earlier, expected }) => {
      await setUp({
        food: [
          {
            type: 'weeklyAverage',
            numWeeks: 4,
            // February 2024 has 5 of these
            weekday: 'thursday',
            directive: 'template',
            priority: 1,
          },
        ],
      });
      if (earlier > 0) {
        await budgetAmount('food', earlier, '2023-12');
        await addTransaction('food', -earlier, '2023-12-15');
      }
      await budgetAmount('food', 40000);
      expect(await ceilingOf('food')).toBe(expected);

      await addTransaction('food', -40000, '2024-01-30');
      expect(await ceilingOf('food')).toBe(expected);

      setToday('2024-02-01');
      // The test setup loads actions.ts before currentDay is mocked, so it
      // only sees a new day through the clock
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(2024, 1, 1) });
      global.IS_TESTING = false;
      try {
        await overwriteTemplate({ month: NEXT_MONTH });
      } finally {
        global.IS_TESTING = true;
        vi.useRealTimers();
      }
      await sheet.waitOnSpreadsheet();
      expect(await getSheetValue(NEXT_SHEET, 'budget-food')).toBe(expected);
    },
  );

  it('counts a schedule without an amount as 0, as applying does', async () => {
    await createRent();
    await setUp({ fun: [monthly(80)], rent: [rent] });
    // A schedule's rule allows its amount condition to be deleted
    const [rule] = getRules().filter(r => r.conditions.length === 3);
    await updateRule({
      id: rule.id,
      conditions: rule
        .serialize()
        .conditions.filter(
          (cond: { field: string }) => cond.field !== 'amount',
        ),
    });

    const result = await getNextMonthCeiling({ month: MONTH });
    expect(result.ceiling).toBe(8000);
    expect(result.failed).toEqual([]);
  });

  it('leaves out a target that has passed by next month', async () => {
    await setUp({ fun: [monthly(80)], trip: [saveBy(1200, MONTH)] });

    const result = await getNextMonthCeiling({ month: MONTH });
    expect(result.categories.map(({ id }) => id)).toEqual(['fun']);
    expect(result.uncountedCategories).toBe(1);
    expect(result.failed).toEqual([]);
  });

  it('still counts the rest when categories fail at different stages', async () => {
    const average: Template = {
      type: 'average',
      numMonths: 3,
      directive: 'template',
      priority: 1,
    };
    await setUp({ fun: [monthly(80)], rent: [rent], food: [average] });
    const runAverage = vi
      .spyOn(CategoryTemplateContext, 'runAverage')
      .mockRejectedValue(new Error('Cannot average'));

    const result = await getNextMonthCeiling({ month: MONTH });
    runAverage.mockRestore();
    expect(result.categories.map(({ id }) => id)).toEqual(['fun']);
    expect(result.ceiling).toBe(8000);
    expect(result.uncountedCategories).toBe(0);
    expect(result.failed.map(({ id, message }) => [id, message])).toEqual([
      ['rent', 'Schedule Rent does not exist'],
      ['food', 'Cannot average'],
    ]);
  });

  it('still counts the rest when one category fails', async () => {
    await setUp({ fun: [monthly(80)], rent: [rent] });

    const result = await getNextMonthCeiling({ month: MONTH });
    expect(result.ceiling).toBe(8000);
    expect(result.failed).toEqual([
      { id: 'rent', name: 'rent', message: 'Schedule Rent does not exist' },
    ]);
  });

  it('counts nothing when every automation fails', async () => {
    await setUp({ rent: [rent] });

    const result = await getNextMonthCeiling({ month: MONTH });
    expect(result.categories).toEqual([]);
    expect(result.ceiling).toBe(0);
    expect(result.failed).toHaveLength(1);
  });

  it('works out what is to spare', async () => {
    await setUp({ fun: [monthly(80)], other: [] }, 100000);
    await budgetAmount('fun', 20000);
    const toSpare = async () =>
      (await getNextMonthCeiling({ month: MONTH })).toSpare;

    // 1,000 income less the 200 budgeted and the 80 ceiling
    expect(await toSpare()).toBe(72000);

    // Budgeting ahead for a counted category takes nothing extra
    await budgetAmount('fun', 5000, NEXT_MONTH);
    expect(await toSpare()).toBe(72000);

    // Budgeting ahead for one that isn't counted does
    await budgetAmount('other', 1000, NEXT_MONTH);
    expect(await toSpare()).toBe(71000);

    // As does overspending, which next month has to cover
    await addTransaction('other', -2000);
    expect(await toSpare()).toBe(69000);

    // Holding money for next month only moves it
    await holdForNextMonth({ month: MONTH, amount: 30000 });
    await sheet.waitOnSpreadsheet();
    expect(await toSpare()).toBe(69000);
  });

  it('is what gets budgeted once the capped balance is spent', async () => {
    await setUp({
      fun: [monthly(80), cap(120)],
      food: [refill, cap(400)],
      insurance: [saveBy(1200, '2024-04')],
    });
    await budgetAmount('fun', 12000);
    await budgetAmount('food', 40000);
    await budgetAmount('insurance', 90000);

    const messagesBefore = await db.all('SELECT * FROM messages_crdt');
    const { ceiling, toSpare } = await getNextMonthCeiling({ month: MONTH });
    expect(await db.all('SELECT * FROM messages_crdt')).toEqual(messagesBefore);

    await addTransaction('fun', -12000);
    await addTransaction('food', -40000);
    expect(await getNextMonthCeiling({ month: MONTH })).toMatchObject({
      ceiling,
      toSpare,
    });

    await overwriteTemplate({ month: NEXT_MONTH });
    await sheet.waitOnSpreadsheet();
    expect(await getSheetValue(NEXT_SHEET, 'total-budgeted')).toBe(-ceiling);
    expect(await getSheetValue(NEXT_SHEET, 'to-budget')).toBe(toSpare);
  });
});
