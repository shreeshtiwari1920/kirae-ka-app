import { useCallback, useState } from 'react';
import { View, Text, StyleSheet, FlatList, ActivityIndicator, Pressable, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

function relTime(iso: string) {
  const d = new Date(iso);
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

const ICONS: Record<string, string> = {
  bill_created: 'receipt-outline',
  payment_marked: 'time-outline',
  payment_confirmed: 'checkmark-circle-outline',
  payment_online: 'card-outline',
  electricity_updated: 'flash-outline',
};

export default function Notifications() {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api('/notifications');
      setItems(res.notifications);
      try { await api('/notifications/read-all', { method: 'POST' }); } catch {}
    } catch {} finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  return (
    <SafeAreaView style={styles.c} edges={['top']} testID="notifications-screen">
      <View style={styles.header}>
        <Text style={styles.title}>Notifications</Text>
      </View>
      {loading ? (
        <View style={styles.center}><ActivityIndicator color={theme.color.brand} /></View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(n) => n.notif_id}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
          contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.sm, paddingBottom: 120 }}
          renderItem={({ item }) => (
            <View style={styles.row} testID={`notif-${item.notif_id}`}>
              <View style={styles.iconWrap}>
                <Ionicons name={(ICONS[item.type] as any) || 'notifications-outline'} size={20} color={theme.color.brand} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.msg}>{item.message}</Text>
                <Text style={styles.time}>{relTime(item.created_at)}</Text>
              </View>
              {!item.read ? <View style={styles.dot} /> : null}
            </View>
          )}
          ListEmptyComponent={
            <View style={styles.empty} testID="empty-notifications">
              <Ionicons name="notifications-off-outline" size={48} color={theme.color.muted} />
              <Text style={styles.emptyTitle}>All caught up</Text>
              <Text style={styles.emptyDesc}>You&apos;ll see payment updates here.</Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  c: { flex: 1, backgroundColor: theme.color.surface },
  header: { padding: theme.spacing.lg, borderBottomWidth: 1, borderBottomColor: theme.color.border, backgroundColor: theme.color.surfaceSecondary },
  title: { fontSize: 24, fontWeight: '700', color: theme.color.onSurface },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.color.surfaceSecondary, padding: theme.spacing.md, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border, gap: theme.spacing.md },
  iconWrap: { width: 40, height: 40, borderRadius: 20, backgroundColor: theme.color.brandTertiary, alignItems: 'center', justifyContent: 'center' },
  msg: { fontSize: 14, color: theme.color.onSurface },
  time: { fontSize: 11, color: theme.color.muted, marginTop: 2 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.color.brand },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  empty: { alignItems: 'center', padding: theme.spacing['2xl'], gap: theme.spacing.sm, marginTop: theme.spacing['3xl'] },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: theme.color.onSurface, marginTop: theme.spacing.md },
  emptyDesc: { fontSize: 14, color: theme.color.muted, textAlign: 'center' },
});
