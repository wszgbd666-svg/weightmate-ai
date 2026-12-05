import React from 'react';
import { Alert, Pressable, Text } from 'react-native';
import type { EntityKind } from '@weightmate/shared';
import { Card, Row, SectionHeader } from './ui';
import { useI18n } from '../i18n';
import { useApp } from '../state/AppProvider';
import { useTheme } from '../theme';

/**
 * Shared "recent records" block: a list with per-row delete. Every record type
 * needs a way out — an AI-estimated meal that came out wrong would otherwise sit
 * in the data forever and poison every average downstream.
 */

export interface RecordHistoryItem {
  id: string;
  title: string;
  /** ISO timestamp; formatted here so callers do not repeat locale logic. */
  at: string;
  note?: string;
}

interface Props {
  kind: EntityKind;
  items: RecordHistoryItem[];
  emptyText: string;
  onEdit?: (id: string) => void;
}

export function RecordHistory({ kind, items, emptyText, onEdit }: Props) {
  const { c } = useTheme();
  const { t, language } = useI18n();
  const app = useApp();

  const confirmDelete = (id: string) => {
    Alert.alert(t('common.delete'), t('record.deleteConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: () => void app.removeRecord(kind, id),
      },
    ]);
  };

  return (
    <>
      <SectionHeader title={t('record.history')} />
      <Card>
        {items.length === 0 ? (
          <Text style={{ color: c.textTertiary, fontSize: 13 }}>{emptyText}</Text>
        ) : (
          items.map((item) => (
            <Row key={item.id} style={{ paddingVertical: 6 }}>
              <Pressable
                onPress={onEdit ? () => onEdit(item.id) : undefined}
                disabled={!onEdit}
                style={{ flex: 1 }}
              >
                <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }}>{item.title}</Text>
                <Text style={{ color: c.textTertiary, fontSize: 11 }}>
                  {new Date(item.at).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US', {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                  {item.note ? ` · ${item.note}` : ''}
                </Text>
              </Pressable>
              <Pressable hitSlop={10} onPress={() => confirmDelete(item.id)}>
                <Text style={{ color: c.danger, fontSize: 12 }}>{t('common.delete')}</Text>
              </Pressable>
            </Row>
          ))
        )}
      </Card>
    </>
  );
}
