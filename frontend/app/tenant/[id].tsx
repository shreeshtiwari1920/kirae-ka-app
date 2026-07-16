import { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, Linking, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { api } from '@/src/api/client';
import { theme, fmtINR } from '@/src/theme';

function Pill({ status }: { status: string }) {
  const map: Record<string, { bg: string; fg: string; label: string }> = {
    pending: { bg: '#FFF4E5', fg: theme.color.warning, label: 'Pending' },
    marked_paid: { bg: '#E5F0FF', fg: '#0A66C2', label: 'Awaiting' },
    confirmed: { bg: '#E7F7EC', fg: theme.color.success, label: 'Confirmed' },
    paid_online: { bg: theme.color.brandTertiary, fg: theme.color.brand, label: 'Paid Online' },
  };
  const s = map[status] || { bg: theme.color.surfaceTertiary, fg: theme.color.muted, label: status };
  return (
    <View style={{ backgroundColor: s.bg, paddingHorizontal: 8, paddingVertical: 3, borderRadius: theme.radius.pill }}>
      <Text style={{ color: s.fg, fontSize: 10, fontWeight: '600' }}>{s.label}</Text>
    </View>
  );
}

export default function TenantDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [tenant, setTenant] = useState<any>(null);
  const [bills, setBills] = useState<any[]>([]);
  const [elec, setElec] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const [t, b, e] = await Promise.all([
        api(`/tenants/${id}`),
        api(`/tenants/${id}/bills`),
        api(`/tenants/${id}/electricity`),
      ]);
      setTenant(t.tenant);
      setBills(b.bills);
      setElec(e.entries);
    } catch (e: any) {
      console.warn(e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [id]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const confirmBill = async (billId: string) => {
    setConfirmingId(billId);
    try {
      await api(`/bills/${billId}/confirm`, { method: 'POST' });
      await load();
    } catch (e: any) { console.warn(e); } finally { setConfirmingId(null); }
  };

  const whatsappRemind = () => {
    if (!tenant) return;
    const pending = bills.filter((b) => b.payment_status === 'pending').reduce((s, b) => s + b.total_amt, 0);
    const eOut = elec[0]?.outstanding || 0;
    const total = pending + eOut;
    const text = encodeURIComponent(`Hi ${tenant.name}, this is a friendly reminder that ${fmtINR(total)} is currently due on KiraeKa. Thank you!`);
    // Strip leading + for wa.me
    const waPhone = (tenant.phone || '').replace(/[^0-9]/g, '');
    Linking.openURL(`https://wa.me/${waPhone}?text=${text}`);
  };

  const deleteTenant = async () => {
    try {
      await api(`/tenants/${id}`, { method: 'DELETE' });
      router.back();
    } catch (e: any) { console.warn(e); }
  };

  if (loading) return <SafeAreaView style={styles.c}><View style={styles.center}><ActivityIndicator color={theme.color.brand} /></View></SafeAreaView>;
  if (!tenant) return <SafeAreaView style={styles.c}><Text>Not found</Text></SafeAreaView>;

  return (
    <SafeAreaView style={styles.c} edges={['top']} testID="tenant-detail">
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} testID="back-btn"><Ionicons name="chevron-back" size={26} color={theme.color.onSurface} /></Pressable>
        <Text style={styles.headerTitle}>{tenant.name}</Text>
        <View style={{ flexDirection: 'row', gap: theme.spacing.md }}>
          <Pressable onPress={() => router.push(`/tenant/edit?id=${id}`)} testID="edit-tenant-btn"><Ionicons name="create-outline" size={22} color={theme.color.brand} /></Pressable>
          <Pressable onPress={deleteTenant} testID="delete-tenant-btn"><Ionicons name="trash-outline" size={22} color={theme.color.error} /></Pressable>
        </View>
      </View>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.md, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}>
        <View style={styles.summary}>
          <View style={{ flex: 1 }}>
            <Text style={styles.sumLabel}>Room</Text>
            <Text style={styles.sumVal}>{tenant.room_number}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.sumLabel}>Rent / mo</Text>
            <Text style={styles.sumVal}>{fmtINR(tenant.monthly_rent)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.sumLabel}>Due</Text>
            <Text style={[styles.sumVal, { color: tenant.pending_amount > 0 ? theme.color.warning : theme.color.success }]}>{fmtINR(tenant.pending_amount)}</Text>
          </View>
        </View>

        <View style={styles.actionRow}>
          <Pressable testID="add-bill-btn" onPress={() => router.push(`/bill/add?tenantId=${id}`)} style={styles.actionBtn}>
            <Ionicons name="receipt-outline" size={18} color={theme.color.brand} />
            <Text style={styles.actionText}>Add Bill</Text>
          </Pressable>
          <Pressable testID="add-electricity-btn" onPress={() => router.push(`/electricity/add?tenantId=${id}`)} style={styles.actionBtn}>
            <Ionicons name="flash-outline" size={18} color={theme.color.brand} />
            <Text style={styles.actionText}>Add Reading</Text>
          </Pressable>
        </View>

        {tenant.pending_amount > 0 ? (
          <Pressable testID="whatsapp-remind-btn" onPress={whatsappRemind} style={styles.waBtn}>
            <Ionicons name="logo-whatsapp" size={18} color="#FFF" />
            <Text style={styles.waText}>Send WhatsApp Reminder</Text>
          </Pressable>
        ) : null}

        <Text style={styles.sectionTitle}>Bills</Text>
        {bills.length === 0 ? (
          <Text style={styles.emptyText}>No bills yet</Text>
        ) : bills.map((b) => (
          <View key={b.bill_id} style={styles.billRow} testID={`owner-bill-${b.bill_id}`}>
            <View style={{ flex: 1 }}>
              <Text style={styles.billPeriod}>{b.period_from} → {b.period_to}</Text>
              <Text style={styles.billAmt}>{fmtINR(b.total_amt)}</Text>
              <View style={{ marginTop: 6 }}><Pill status={b.payment_status} /></View>
            </View>
            {b.payment_status === 'marked_paid' ? (
              <Pressable testID={`confirm-bill-${b.bill_id}`} disabled={confirmingId === b.bill_id} onPress={() => confirmBill(b.bill_id)} style={styles.confirmBtn}>
                {confirmingId === b.bill_id ? <ActivityIndicator color="#FFF" /> : <Text style={styles.confirmText}>Confirm</Text>}
              </Pressable>
            ) : null}
          </View>
        ))}

        <Text style={styles.sectionTitle}>Electricity</Text>
        {elec.length === 0 ? (
          <Text style={styles.emptyText}>No readings yet</Text>
        ) : elec.map((e) => (
          <View key={e.entry_id} style={styles.elecRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.billPeriod}>{new Date(e.created_at).toLocaleDateString()}</Text>
              <Text style={styles.elecText}>{e.previous_reading} → {e.current_reading} · {e.units_consumed} units</Text>
              <Text style={styles.elecText}>Bill {fmtINR(e.bill_amount)} · Paid {fmtINR(e.amount_paid)}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={styles.sumLabel}>Outstanding</Text>
              <Text style={[styles.sumVal, { color: e.outstanding > 0 ? theme.color.warning : theme.color.success }]}>{fmtINR(e.outstanding)}</Text>
            </View>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  c: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', padding: theme.spacing.lg, backgroundColor: theme.color.surfaceSecondary, borderBottomWidth: 1, borderBottomColor: theme.color.border, justifyContent: 'space-between' },
  headerTitle: { fontSize: 18, fontWeight: '700', color: theme.color.onSurface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  summary: { flexDirection: 'row', backgroundColor: theme.color.surfaceSecondary, padding: theme.spacing.lg, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border, gap: theme.spacing.md },
  sumLabel: { fontSize: 11, color: theme.color.muted, marginBottom: 4 },
  sumVal: { fontSize: 16, fontWeight: '700', color: theme.color.onSurface },
  actionRow: { flexDirection: 'row', gap: theme.spacing.md },
  actionBtn: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.brandTertiary, paddingVertical: 12, borderRadius: theme.radius.md },
  actionText: { color: theme.color.brand, fontWeight: '600' },
  waBtn: { flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: '#25D366', paddingVertical: 12, borderRadius: theme.radius.md },
  waText: { color: '#FFF', fontWeight: '600' },
  sectionTitle: { fontSize: 12, fontWeight: '600', color: theme.color.muted, textTransform: 'uppercase', marginTop: theme.spacing.md },
  billRow: { flexDirection: 'row', backgroundColor: theme.color.surfaceSecondary, padding: theme.spacing.md, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border, alignItems: 'center', gap: theme.spacing.md },
  billPeriod: { fontSize: 12, color: theme.color.muted },
  billAmt: { fontSize: 18, fontWeight: '700', color: theme.color.onSurface, marginTop: 2 },
  confirmBtn: { backgroundColor: theme.color.brand, paddingHorizontal: 16, paddingVertical: 10, borderRadius: theme.radius.md },
  confirmText: { color: theme.color.onBrandPrimary, fontWeight: '600', fontSize: 13 },
  elecRow: { flexDirection: 'row', backgroundColor: theme.color.surfaceSecondary, padding: theme.spacing.md, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border, alignItems: 'center' },
  elecText: { fontSize: 13, color: theme.color.onSurface, marginTop: 2 },
  emptyText: { color: theme.color.muted, textAlign: 'center', paddingVertical: theme.spacing.md, fontSize: 13 },
});
