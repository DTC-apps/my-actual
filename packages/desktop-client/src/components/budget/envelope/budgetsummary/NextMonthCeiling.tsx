import React, { useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { Dialog } from 'react-aria-components';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { Popover } from '@actual-app/components/popover';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import * as monthUtils from '@actual-app/core/shared/months';
import type { TransObjectLiteral } from '@actual-app/core/types/util';

import { FinancialText } from '#components/FinancialText';
import { PrivacyFilter } from '#components/PrivacyFilter';
import { useFeatureFlag } from '#hooks/useFeatureFlag';
import { useFormat } from '#hooks/useFormat';
import { useLocale } from '#hooks/useLocale';
import { useNextMonthCeiling } from '#hooks/useNextMonthCeiling';

import { NextMonthCeilingBreakdown } from './NextMonthCeilingBreakdown';

type NextMonthCeilingProps = {
  month: string;
  /** Show the breakdown below the totals instead of in a popover */
  isBreakdownInline?: boolean;
  style?: CSSProperties;
};

/**
 * The most next month's automations can ask for, and how much that leaves to
 * spare. Only shown for the current month: before that the answer is known,
 * and after it there are months in between that haven't been budgeted.
 */
export function NextMonthCeiling({
  month,
  isBreakdownInline = false,
  style,
}: NextMonthCeilingProps) {
  const { t } = useTranslation();
  const locale = useLocale();
  const format = useFormat();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [isOpen, setIsOpen] = useState(false);

  const isGoalTemplatesEnabled = useFeatureFlag('goalTemplatesEnabled');
  const isEnabled =
    isGoalTemplatesEnabled && month === monthUtils.currentMonth();
  const { data, isError } = useNextMonthCeiling({ month, enabled: isEnabled });

  // An old figure could be badly out of date, so show nothing instead
  if (!isEnabled || !data || isError) return null;
  if (data.categories.length === 0 && data.failed.length === 0) return null;

  const monthName = monthUtils.format(
    monthUtils.nextMonth(month),
    'MMMM',
    locale,
  );
  const ceiling = format(data.ceiling, 'financial');
  const difference = format(Math.abs(data.toSpare), 'financial');

  const totals = (
    <PrivacyFilter>
      <View style={{ alignItems: 'center', lineHeight: 1.5 }}>
        <View style={{ display: 'block' }}>
          <Trans>
            {{ monthName }} needs up to{' '}
            <FinancialText style={{ fontWeight: 600 }}>
              {{ ceiling } as TransObjectLiteral}
            </FinancialText>
          </Trans>
        </View>
        <View
          style={{
            display: 'block',
            color: data.toSpare < 0 ? theme.toBudgetNegative : undefined,
          }}
        >
          {data.toSpare < 0 ? (
            <Trans>
              <FinancialText>
                {{ difference } as TransObjectLiteral}
              </FinancialText>{' '}
              short
            </Trans>
          ) : (
            <Trans>
              <FinancialText>
                {{ difference } as TransObjectLiteral}
              </FinancialText>{' '}
              to spare
            </Trans>
          )}
        </View>
        {data.failed.length > 0 && (
          <View style={{ display: 'block', color: theme.errorText }}>
            <Trans>
              Not counted because of errors: {{ count: data.failed.length }}
            </Trans>
          </View>
        )}
      </View>
    </PrivacyFilter>
  );

  if (isBreakdownInline) {
    return (
      <View style={style}>
        {totals}
        <NextMonthCeilingBreakdown data={data} style={{ marginTop: 10 }} />
      </View>
    );
  }

  return (
    <View style={{ alignItems: 'center', ...style }}>
      <Button
        ref={triggerRef}
        variant="bare"
        onPress={() => setIsOpen(open => !open)}
      >
        {totals}
      </Button>
      <Popover
        triggerRef={triggerRef}
        placement="bottom"
        isOpen={isOpen}
        onOpenChange={setIsOpen}
        style={{ width: 300, maxWidth: '90vw' }}
      >
        <Dialog
          aria-label={t('What {{monthName}} needs', { monthName })}
          style={{ outline: 'none' }}
        >
          <NextMonthCeilingBreakdown data={data} style={{ padding: 15 }} />
        </Dialog>
      </Popover>
    </View>
  );
}
