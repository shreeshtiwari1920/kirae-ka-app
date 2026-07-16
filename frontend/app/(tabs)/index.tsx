import { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, FlatList, Pressable, ActivityIndicator, RefreshControl, Image, Linking } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/src/contexts/AuthContext';
import { api } from '@/src/api/client';
import { theme, fmtINR } from '@/src/theme';

function StatusPill({ status }: { status: string }) {
  const map: Record<string, { bg: string; fg: string; label: string }> = {
    pending: { bg: '#FFF4E5', fg: theme.color.warning, label: 'Pending' },
    marked_paid: { bg: '#E5F0FF', fg: '#0A66C2', label: 'Awaiting Confirmation' },
    confirmed: { bg: '#E7F7EC', fg: theme.color.success, label: 'Confirmed' },
    paid_online: { bg: theme.color.brandTertiary, fg: theme.color.brand, label: 'Paid Online' },
  };
  const s = map[status] || { bg: theme.color.surfaceTertiary, fg: theme.color.muted, label: status };
  return (
    <View style={{ backgroundColor: s.bg, paddingHorizontal: 10, paddingVertical: 4, borderRadius: theme.radius.pill }}>
      <Text style={{ color: s.fg, fontSize: 11, fontWeight: '600' }}>{s.label}</Text>
    </View>
  );
}

// -------------------- Owner Home --------------------
function OwnerHome() {
  const router = useRouter();
  const [tenants, setTenants] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setErr(null);
      const res = await api('/tenants');
      setTenants(res.tenants);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const total = tenants.reduce((s, t) => s + (t.pending_amount || 0), 0);

  const renderItem = ({ item }: { item: any }) => (
    <Pressable
      testID={`tenant-card-${item.tenant_id}`}
      onPress={() => router.push(`/tenant/${item.tenant_id}`)}
      style={({ pressed }) => [styles.tenantRow, pressed && { opacity: 0.8 }]}
    >
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>{item.name.charAt(0).toUpperCase()}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={styles.tenantName}>{item.name}</Text>
        <Text style={styles.tenantSub}>Room {item.room_number} · {item.status === 'active' ? 'Active' : 'Invited'}</Text>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={[styles.pending, { color: item.pending_amount > 0 ? theme.color.warning : theme.color.success }]}>
          {fmtINR(item.pending_amount || 0)}
        </Text>
        <Text style={styles.pendingLabel}>{item.pending_amount > 0 ? 'due' : 'clear'}</Text>
      </View>
    </Pressable>
  );

  return (
    <SafeAreaView style={styles.c} edges={['top']} testID="owner-home">
      <View style={styles.header}>
        <View>
          <Text style={styles.headerLabel}>Total Outstanding</Text>
          <Text style={styles.headerAmount} testID="owner-total-outstanding">{fmtINR(total)}</Text>
        </View>
        <View style={styles.headerRight}>
          <Text style={styles.headerHint}>{tenants.length} tenants</Text>
        </View>
      </View>

      {loading ? (
        <View style={styles.center}><ActivityIndicator color={theme.color.brand} /></View>
      ) : (
        <FlatList
          data={tenants}
          keyExtractor={(t) => t.tenant_id}
          renderItem={renderItem}
          contentContainerStyle={{ padding: theme.spacing.lg, paddingBottom: 120, gap: theme.spacing.md }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
          ListEmptyComponent={
            <View style={styles.empty} testID="empty-tenants">
              <Image source={{ uri: 'https://images.unsplash.com/photo-1745545830367-dff0b7961a4e?crop=entropy&cs=srgb&fm=jpg&ixid=M3w3NTY2NzZ8MHwxfHNlYXJjaHwyfHxlbXB0eSUyMGhvdXNlJTIwaWxsdXN0cmF0aW9uJTIwbWluaW1hbGlzdHxlbnwwfHx8fDE3ODQyMjU4NDl8MA&ixlib=rb-4.1.0&q=85' }} style={styles.emptyImg} />
              <Text style={styles.emptyTitle}>No tenants yet</Text>
              <Text style={styles.emptyDesc}>Tap the + button to add your first tenant.</Text>
            </View>
          }
          ListHeaderComponent={err ? <Text style={styles.err}>{err}</Text> : null}
        />
      )}

      <Pressable
        testID="add-tenant-fab"
        onPress={() => router.push('/tenant/add')}
        style={({ pressed }) => [styles.fab, pressed && { opacity: 0.9 }]}
      >
        <Ionicons name="add" size={26} color={theme.color.onBrandPrimary} />
        <Text style={styles.fabText}>Add tenant</Text>
      </Pressable>
    </SafeAreaView>
  );
}

// -------------------- Tenant Home --------------------
function TenantHome() {
  const { user } = useAuth();
  const router = useRouter();
  const [bills, setBills] = useState<any[]>([]);
  const [elec, setElec] = useState<any[]>([]);
  const [tenant, setTenant] = useState<any>(null);
  const [ownerVpa, setOwnerVpa] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [elecActing, setElecActing] = useState(false);
  const [elecNotice, setElecNotice] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'bills' | 'electricity'>('bills');

  const load = useCallback(async () => {
    if (!user?.linked_tenant_id) {
      setLoading(false);
      return;
    }
    try {
      setErr(null);
      const [tRes, bRes, eRes] = await Promise.all([
        api(`/tenants/${user.linked_tenant_id}`),
        api(`/tenants/${user.linked_tenant_id}/bills`),
        api(`/tenants/${user.linked_tenant_id}/electricity`),
      ]);
      setTenant(tRes.tenant);
      setBills(bRes.bills);
      setElec(eRes.entries);
      // Peek owner VPA via any bill (if exists) — fallback null
      if (bRes.bills.length > 0) {
        try {
          const bd = await api(`/bills/${bRes.bills[0].bill_id}`);
          setOwnerVpa(bd.owner_vpa || null);
        } catch {}
      }
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!user?.linked_tenant_id) {
    return (
      <SafeAreaView style={styles.c} testID="tenant-waiting">
        <View style={[styles.center, { padding: theme.spacing.xl }]}>
          <Ionicons name="hourglass-outline" size={48} color={theme.color.muted} />
          <Text style={[styles.emptyTitle, { marginTop: theme.spacing.lg }]}>Waiting for invitation</Text>
          <Text style={styles.emptyDesc}>Ask your owner to add you using the phone number {user?.phone}.</Text>
        </View>
      </SafeAreaView>
    );
  }

  const pendingBills = bills.filter((b) => b.payment_status === 'pending' || b.payment_status === 'marked_paid');
  const elecOutstanding = elec[0]?.outstanding || 0;
  const totalDue = pendingBills.reduce((s, b) => s + b.total_amt, 0) + elecOutstanding;

  const payElectricityUpi = async () => {
    setElecNotice(null);
    if (!ownerVpa) {
      setElecNotice('Your owner hasn\'t set up their UPI ID yet. Ask them to add it in Profile.');
      return;
    }
    if (elecOutstanding <= 0) return;
    const url = `upi://pay?pa=${encodeURIComponent(ownerVpa)}&pn=${encodeURIComponent('KiraeKa Owner')}&am=${elecOutstanding}&cu=INR&tn=${encodeURIComponent('Electricity dues')}`;
    try {
      const supported = await Linking.canOpenURL(url);
      if (supported) await Linking.openURL(url);
      else setElecNotice('No UPI app found on this device. Pay from your bank app and then tap "I\'ve paid" below.');
    } catch { setElecNotice('Could not open UPI app.'); }
  };

  const markElectricityPaid = async () => {
    if (!user?.linked_tenant_id) return;
    setElecActing(true); setElecNotice(null);
    try {
      await api(`/tenants/${user.linked_tenant_id}/electricity/mark-paid`, { method: 'POST' });
      await load();
      setElecNotice('Marked as paid. Your owner will verify shortly.');
    } catch (e: any) { setElecNotice(e.message); } finally { setElecActing(false); }
  };

  const renderHeader = () => (
    <View style={{ gap: theme.spacing.md, marginBottom: theme.spacing.md }}>
      <View style={styles.tenantHero} testID="tenant-hero">
        <Text style={styles.heroLabel}>Total Due</Text>
        <Text style={styles.heroAmount}>{fmtINR(totalDue)}</Text>
        <View style={{ height: 1, backgroundColor: theme.color.brandSecondary, opacity: 0.3, marginVertical: theme.spacing.md }} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <View>
            <Text style={styles.heroBreakdownLabel}>Rent pending</Text>
            <Text style={styles.heroBreakdownVal}>{fmtINR(pendingBills.reduce((s, b) => s + b.total_amt, 0))}</Text>
          </View>
          <View>
            <Text style={styles.heroBreakdownLabel}>Electricity</Text>
            <Text style={styles.heroBreakdownVal}>{fmtINR(elecOutstanding)}</Text>
          </View>
        </View>
      </View>
      <View style={styles.segmentedControl} testID="tenant-subtabs">
        <Pressable
          testID="subtab-bills"
          onPress={() => setActiveTab('bills')}
          style={[styles.segmentBtn, activeTab === 'bills' && styles.segmentBtnActive]}
        >
          <Text style={[styles.segmentText, activeTab === 'bills' && styles.segmentTextActive]}>
            Bills{pendingBills.length > 0 ? ` · ${pendingBills.length}` : ''}
          </Text>
        </Pressable>
        <Pressable
          testID="subtab-electricity"
          onPress={() => setActiveTab('electricity')}
          style={[styles.segmentBtn, activeTab === 'electricity' && styles.segmentBtnActive]}
        >
          <Text style={[styles.segmentText, activeTab === 'electricity' && styles.segmentTextActive]}>
            Electricity{elecOutstanding > 0 ? ' · Due' : ''}
          </Text>
        </Pressable>
      </View>
      {err ? <Text style={styles.err}>{err}</Text> : null}
      {activeTab === 'electricity' && elecOutstanding > 0 ? (
        <View style={styles.elecCard} testID="tenant-electricity-card">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: theme.spacing.sm, marginBottom: theme.spacing.sm }}>
            <Ionicons name="flash" size={18} color={theme.color.warning} />
            <Text style={styles.elecCardTitle}>Electricity Dues</Text>
          </View>
          <Text style={styles.elecCardAmount}>{fmtINR(elecOutstanding)}</Text>
          <Text style={styles.elecCardSub}>outstanding at ₹{tenant?.rate_per_unit}/unit</Text>
          {elecNotice ? <Text style={styles.notice}>{elecNotice}</Text> : null}
          <View style={{ flexDirection: 'row', gap: theme.spacing.sm, marginTop: theme.spacing.md }}>
            <Pressable testID="pay-electricity-upi-btn" onPress={payElectricityUpi} style={styles.elecPayBtn}>
              <Ionicons name="phone-portrait-outline" size={16} color={theme.color.onBrandPrimary} />
              <Text style={styles.elecPayText}>Pay via UPI</Text>
            </Pressable>
            <Pressable testID="mark-electricity-paid-btn" disabled={elecActing} onPress={markElectricityPaid} style={styles.elecMarkBtn}>
              {elecActing ? <ActivityIndicator size="small" color={theme.color.onSurface} /> : <Text style={styles.elecMarkText}>I&apos;ve paid</Text>}
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );

  return (
    <SafeAreaView style={styles.c} edges={['top']} testID="tenant-home">
      {activeTab === 'bills' ? (
        <FlatList
          data={bills}
          keyExtractor={(b) => b.bill_id}
          contentContainerStyle={{ padding: theme.spacing.lg, paddingBottom: 40, gap: theme.spacing.md }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
          ListHeaderComponent={loading ? <ActivityIndicator color={theme.color.brand} /> : renderHeader()}
          renderItem={({ item }) => (
            <Pressable
              testID={`bill-row-${item.bill_id}`}
              onPress={() => router.push(`/bill/${item.bill_id}`)}
              style={({ pressed }) => [styles.billCard, pressed && { opacity: 0.85 }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={styles.billPeriod}>{item.period_from} → {item.period_to}</Text>
                <Text style={styles.billAmount}>{fmtINR(item.total_amt)}</Text>
              </View>
              <View style={{ alignItems: 'flex-end', gap: 8 }}>
                <StatusPill status={item.payment_status} />
                <Ionicons name="chevron-forward" size={18} color={theme.color.info} />
              </View>
            </Pressable>
          )}
          ListEmptyComponent={!loading ? (
            <View style={styles.empty} testID="empty-bills">
              <Ionicons name="receipt-outline" size={48} color={theme.color.muted} />
              <Text style={styles.emptyTitle}>No bills yet</Text>
              <Text style={styles.emptyDesc}>Your owner hasn&apos;t created any bills yet.</Text>
            </View>
          ) : null}
        />
      ) : (
        <FlatList
          data={elec}
          keyExtractor={(e) => e.entry_id}
          contentContainerStyle={{ padding: theme.spacing.lg, paddingBottom: 40, gap: theme.spacing.md }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
          ListHeaderComponent={loading ? <ActivityIndicator color={theme.color.brand} /> : renderHeader()}
          renderItem={({ item }) => (
            <View style={styles.elecHistoryRow} testID={`elec-row-${item.entry_id}`}>
              <View style={{ flex: 1 }}>
                <Text style={styles.billPeriod}>{new Date(item.created_at).toLocaleDateString()}</Text>
                <Text style={styles.elecHistoryTitle}>
                  {item.units_consumed > 0
                    ? `${item.units_consumed} units at ₹${item.rate_per_unit}/u`
                    : 'Payment settlement'}
                </Text>
                <Text style={styles.elecHistorySub}>
                  Bill {fmtINR(item.bill_amount)} · Paid {fmtINR(item.amount_paid)}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.elecHistoryLabel}>Balance</Text>
                <Text style={[styles.elecHistoryVal, { color: item.outstanding > 0 ? theme.color.warning : theme.color.success }]}>
                  {fmtINR(item.outstanding)}
                </Text>
              </View>
            </View>
          )}
          ListEmptyComponent={!loading ? (
            <View style={styles.empty} testID="empty-electricity">
              <Ionicons name="flash-outline" size={48} color={theme.color.muted} />
              <Text style={styles.emptyTitle}>No electricity readings yet</Text>
              <Text style={styles.emptyDesc}>Your owner will log the first reading soon.</Text>
            </View>
          ) : null}
        />
      )}
    </SafeAreaView>
  );
}

export default function Home() {
  const { user } = useAuth();
  if (user?.role === 'tenant') return <TenantHome />;
  return <OwnerHome />;
}

const styles = StyleSheet.create({
  c: { flex: 1, backgroundColor: theme.color.surface },
  header: {
    paddingHorizontal: theme.spacing.lg,
    paddingBottom: theme.spacing.md,
    paddingTop: theme.spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: theme.color.border,
    backgroundColor: theme.color.surfaceSecondary,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
  },
  headerLabel: { fontSize: 12, color: theme.color.muted, marginBottom: 2 },
  headerAmount: { fontSize: 28, fontWeight: '700', color: theme.color.onSurface },
  headerRight: { alignItems: 'flex-end' },
  headerHint: { fontSize: 13, color: theme.color.muted },
  tenantRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: theme.color.surfaceSecondary, padding: theme.spacing.lg, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border, gap: theme.spacing.md },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: theme.color.brandTertiary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 18, fontWeight: '700', color: theme.color.brand },
  tenantName: { fontSize: 16, fontWeight: '600', color: theme.color.onSurface },
  tenantSub: { fontSize: 12, color: theme.color.muted, marginTop: 2 },
  pending: { fontSize: 16, fontWeight: '700' },
  pendingLabel: { fontSize: 11, color: theme.color.muted, marginTop: 2 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  empty: { alignItems: 'center', padding: theme.spacing['2xl'], gap: theme.spacing.sm },
  emptyImg: { width: 160, height: 160, borderRadius: theme.radius.lg, marginBottom: theme.spacing.md, opacity: 0.9 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: theme.color.onSurface },
  emptyDesc: { fontSize: 14, color: theme.color.muted, textAlign: 'center' },
  fab: { position: 'absolute', right: theme.spacing.lg, bottom: 110, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: theme.color.brand, paddingHorizontal: 20, paddingVertical: 14, borderRadius: theme.radius.pill, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  fabText: { color: theme.color.onBrandPrimary, fontWeight: '600' },
  err: { color: theme.color.error, textAlign: 'center', padding: theme.spacing.md },
  tenantHero: { backgroundColor: theme.color.brand, padding: theme.spacing.xl, borderRadius: theme.radius.lg },
  heroLabel: { fontSize: 13, color: '#C8D4C7' },
  heroAmount: { fontSize: 40, fontWeight: '700', color: theme.color.onBrandPrimary, marginTop: 4 },
  heroBreakdownLabel: { fontSize: 11, color: '#C8D4C7', marginBottom: 2 },
  heroBreakdownVal: { fontSize: 15, color: theme.color.onBrandPrimary, fontWeight: '600' },
  sectionTitle: { fontSize: 13, fontWeight: '600', color: theme.color.muted, marginTop: theme.spacing.md, textTransform: 'uppercase', letterSpacing: 0.5 },
  billCard: { flexDirection: 'row', backgroundColor: theme.color.surfaceSecondary, padding: theme.spacing.lg, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border, alignItems: 'center' },
  billPeriod: { fontSize: 12, color: theme.color.muted },
  billAmount: { fontSize: 18, fontWeight: '700', color: theme.color.onSurface, marginTop: 4 },
  segmentedControl: { flexDirection: 'row', backgroundColor: theme.color.surfaceTertiary, borderRadius: theme.radius.pill, padding: 4 },
  segmentBtn: { flex: 1, paddingVertical: 10, borderRadius: theme.radius.pill, alignItems: 'center' },
  segmentBtnActive: { backgroundColor: theme.color.surfaceSecondary, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  segmentText: { fontSize: 13, color: theme.color.muted, fontWeight: '600' },
  segmentTextActive: { color: theme.color.brand },
  elecHistoryRow: { flexDirection: 'row', backgroundColor: theme.color.surfaceSecondary, padding: theme.spacing.md, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border, alignItems: 'center' },
  elecHistoryTitle: { fontSize: 15, fontWeight: '600', color: theme.color.onSurface, marginTop: 2 },
  elecHistorySub: { fontSize: 12, color: theme.color.muted, marginTop: 2 },
  elecHistoryLabel: { fontSize: 11, color: theme.color.muted },
  elecHistoryVal: { fontSize: 15, fontWeight: '700', marginTop: 2 },
  elecCard: { backgroundColor: theme.color.surfaceSecondary, padding: theme.spacing.lg, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.warning },
  elecCardTitle: { fontSize: 14, fontWeight: '700', color: theme.color.onSurface },
  elecCardAmount: { fontSize: 26, fontWeight: '700', color: theme.color.onSurface },
  elecCardSub: { fontSize: 12, color: theme.color.muted, marginTop: 2 },
  elecPayBtn: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.color.brand, paddingVertical: 12, borderRadius: theme.radius.md },
  elecPayText: { color: theme.color.onBrandPrimary, fontWeight: '600', fontSize: 13 },
  elecMarkBtn: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 12, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border, backgroundColor: theme.color.surface },
  elecMarkText: { color: theme.color.onSurface, fontWeight: '600', fontSize: 13 },
  notice: { color: theme.color.warning, fontSize: 12, marginTop: theme.spacing.sm },
});
