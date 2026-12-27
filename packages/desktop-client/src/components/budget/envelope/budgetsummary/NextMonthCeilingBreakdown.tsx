import React from 'react';
import type { CSSProperties } from 'react';
import { Trans } from 'react-i18next';

import { AlignedText } from '@actual-app/components/aligned-text';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import type { NextMonthCeiling } from '@actual-app/core/server/budget/goal-template';

import { FinancialText } from '#components/FinancialText';
import { PrivacyFilter } from '#components/PrivacyFilter';
import { useFormat } from '#hooks/useFormat';

type NextMonthCeilingBreakdownProps = {
  data: NextMonthCeiling;
  style?: CSSProperties;
};

export function NextMonthCeilingBreakdown({
  data,
  style,
}: NextMonthCeilingBreakdownProps) {
  const format = useFormat();
  const categories = data.categories
    .filter(category => category.amount > 0 || category.dependsOnIncome)
    .sort((a, b) => b.amount - a.amount);
  const hasIncomeCategory = data.categories.some(c => c.dependsOnIncome);

  return (
    <View style={{ gap: 10, lineHeight: 1.4, ...style }}>
      {categories.length > 0 && (
        <View style={{ maxHeight: 260, overflowY: 'auto', display: 'block' }}>
          {categories.map(category => (
            <AlignedText
              key={category.id}
              style={{ padding: '3px 0' }}
              left={
                <>
                  {category.name}
                  {category.dependsOnIncome && '*'}
                </>
              }
              right={
                <PrivacyFilter>
                  <FinancialText>
                    {format(category.amount, 'financial')}
                  </FinancialText>
                </PrivacyFilter>
              }
            />
          ))}
        </View>
      )}
      <View
        style={{
          display: 'block',
          color: theme.pageTextLight,
          fontSize: 12,
          '& p': { margin: 0 },
          '& p + p': { marginTop: 6 },
        }}
      >
        <p>
          <Trans>
            Assumes you spend everything left in capped categories, keep your
            savings, and don&apos;t overspend.
          </Trans>
        </p>
        {hasIncomeCategory && (
          <p>
            <Trans>
              * Based on income so far. This can grow as more income arrives.
            </Trans>
          </p>
        )}
        {data.uncountedCategories > 0 && (
          <p>
            <Trans count={data.uncountedCategories}>
              {{ count: data.uncountedCategories }} categories without a set
              amount are not counted.
            </Trans>
          </p>
        )}
      </View>
      {data.failed.length > 0 && (
        <View style={{ display: 'block', fontSize: 12 }}>
          <Text style={{ color: theme.errorText }}>
            <Trans>Not counted because of an error:</Trans>
          </Text>
          {data.failed.map(({ id, name, message }) => (
            <View key={id} style={{ display: 'block' }}>
              {name}: {message}
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
