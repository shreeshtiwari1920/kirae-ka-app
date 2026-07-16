import { useCallback, useState } from 'react';
import { View, Text, StyleSheet, Pressable, ScrollView, ActivityIndicator, Linking, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/src/contexts/AuthContext';
import { api } from '@/src/api/client';
import { theme, fmtINR } from '@/src/theme';

export default function BillDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const [bill, setBill] = useState<any>(null);
  const [tenant, setTenant] = useState<any>(null);
  const [ownerVpa, setOwnerVpa] = useState<string | null>(null);
  const [ownerName, setOwnerName] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api(`/bills/${id}`);
      setBill(res.bill); setTenant(res.tenant); setOwnerVpa(res.owner_vpa); setOwnerName(res.owner_name);
    } catch (e: any) { console.warn(e); } finally { setLoading(false); }
  }, [id]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const isTenant = user?.role === 'tenant';
  const isOwner = user?.role === 'owner';

  const payUpi = async () => {
    if (!ownerVpa) {
      setNotice('Your owner hasn\'t set up their UPI ID yet. Ask them to add it in Profile.');
      return;
    }
    const url = `upi://pay?pa=${encodeURIComponent(ownerVpa)}&pn=${encodeURIComponent('KiraeKa Owner')}&am=${bill.total_amt}&cu=INR&tn=${encodeURIComponent('Rent ' + bill.period_from)}`;
    try {
      const supported = await Linking.canOpenURL(url);
      if (supported) {
        await Linking.openURL(url);
      } else {
        setNotice('No UPI app found on this device. Pay from your bank app and then tap "I\'ve paid" below.');
      }
    } catch {
      setNotice('Could not open UPI app.');
    }
  };

  const markPaid = async () => {
    setActing('mark');
    try { await api(`/bills/${bill.bill_id}/mark-paid`, { method: 'POST' }); await load(); } catch (e: any) { setNotice(e.message); } finally { setActing(null); }
  };

  const confirm = async () => {
    setActing('confirm');
    try { await api(`/bills/${bill.bill_id}/confirm`, { method: 'POST' }); await load(); } catch (e: any) { setNotice(e.message); } finally { setActing(null); }
  };

  if (loading) return <SafeAreaView style={styles.c}><View style={styles.center}><ActivityIndicator color={theme.color.brand} /></View></SafeAreaView>;
  if (!bill) return <SafeAreaView style={styles.c}><Text>Not found</Text></SafeAreaView>;

  const canPay = bill.payment_status === 'pending';
  const canMarkPaid = bill.payment_status === 'pending' && isTenant;
  const canConfirm = bill.payment_status === 'marked_paid' && isOwner;

  return (
    <SafeAreaView style={styles.c} edges={['top']} testID="bill-detail-screen">
      <View style={styles.header}>
        <Pressable onPress={() => router.back()}><Ionicons name="chevron-back" size={26} color={theme.color.onSurface} /></Pressable>
        <Text style={styles.headerTitle}>Bill</Text>
        <View style={{ width: 26 }} />
      </View>
      <ScrollView contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.md }}>
        <View style={styles.hero}>
          <Text style={styles.heroLabel}>Total amount</Text>
          <Text style={styles.heroAmt} testID="bill-total-amount">{fmtINR(bill.total_amt)}</Text>
          <Text style={styles.heroPeriod}>{bill.period_from} → {bill.period_to}</Text>
          <View style={styles.statusRow}>
            <StatusChip status={bill.payment_status} />
          </View>
        </View>

        <View style={styles.metaCard}>
          <MetaRow label="Rent" value={fmtINR(bill.rent_amt)} />
          <MetaRow label="Late fee" value={fmtINR(bill.late_fee)} />
          <MetaRow label="Grace period" value={`${bill.grace_period_days} days`} />
          {tenant ? <MetaRow label="Tenant" value={`${tenant.name} · Room ${tenant.room_number}`} /> : null}
          {bill.confirmed_at ? <MetaRow label="Confirmed" value={new Date(bill.confirmed_at).toLocaleString()} /> : null}
          {bill.paid_at ? <MetaRow label="Paid online" value={new Date(bill.paid_at).toLocaleString()} /> : null}
        </View>

        {notice ? <Text style={styles.notice} testID="bill-notice">{notice}</Text> : null}

        {isTenant && canPay ? (
          <View style={{ gap: theme.spacing.md }}>
            <Pressable testID="pay-upi-btn" onPress={payUpi} style={[styles.payBtn]}>
              <Ionicons name="phone-portrait-outline" size={20} color={theme.color.onBrandPrimary} />
              <View style={{ flex: 1 }}>
                <Text style={styles.payBtnTitle}>Pay via UPI</Text>
                <Text style={styles.payBtnSub}>Opens your UPI app · Zero fees</Text>
              </View>
            </Pressable>
            <Pressable testID="mark-paid-btn" disabled={acting === 'mark'} onPress={markPaid} style={styles.markPaidBtn}>
              {acting === 'mark' ? <ActivityIndicator color={theme.color.onSurface} /> : <Text style={styles.markPaidText}>I&apos;ve paid — awaiting confirmation</Text>}
            </Pressable>
          </View>
        ) : null}

        {isTenant && bill.payment_status === 'marked_paid' ? (
          <View style={styles.infoCard}>
            <Ionicons name="hourglass-outline" size={20} color={theme.color.warning} />
            <Text style={styles.infoText}>Waiting for owner to confirm your payment.</Text>
          </View>
        ) : null}

        {canConfirm ? (
          <Pressable testID="owner-confirm-btn" disabled={acting === 'confirm'} onPress={confirm} style={styles.payBtn}>
            {acting === 'confirm' ? <ActivityIndicator color={theme.color.onBrandPrimary} /> : (
              <>
                <Ionicons name="checkmark-circle" size={20} color={theme.color.onBrandPrimary} />
                <Text style={styles.payBtnTitle}>Confirm Payment Received</Text>
              </>
            )}
          </Pressable>
        ) : null}

        {(bill.payment_status === 'confirmed' || bill.payment_status === 'paid_online') ? (
          <View style={{ gap: theme.spacing.md }}>
            <View style={styles.successCard}>
              <Ionicons name="checkmark-circle" size={28} color={theme.color.success} />
              <Text style={styles.successText}>This bill is fully settled.</Text>
            </View>
            <Pressable
              testID="share-receipt-btn"
              onPress={() => {
                const confirmedDate = bill.confirmed_at || bill.paid_at || bill.created_at;
                const dateStr = new Date(confirmedDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
                const tName = tenant?.name || 'Tenant';
                const oName = ownerName || 'Owner';
                const receipt = `*Rent Receipt · KiraeKa*\n\n*Amount:* ${fmtINR(bill.total_amt)}\n*Period:* ${bill.period_from} to ${bill.period_to}\n*Tenant:* ${tName}${tenant?.room_number ? ` (Room ${tenant.room_number})` : ''}\n*Owner:* ${oName}\n*Confirmed on:* ${dateStr}\n*Status:* ✅ CONFIRMED\n\nGenerated by KiraeKa.`;
                Linking.openURL(`https://wa.me/?text=${encodeURIComponent(receipt)}`);
              }}
              style={styles.shareBtn}
            >
              <Ionicons name="logo-whatsapp" size={20} color="#FFF" />
              <Text style={styles.shareBtnText}>Share Receipt on WhatsApp</Text>
            </Pressable>
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function MetaRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.metaRow}>
      <Text style={styles.metaLabel}>{label}</Text>
      <Text style={styles.metaValue}>{value}</Text>
    </View>
  );
}

function StatusChip({ status }: { status: string }) {
  const map: Record<string, { bg: string; fg: string; label: string }> = {
    pending: { bg: '#FFF4E5', fg: theme.color.warning, label: 'Pending' },
    marked_paid: { bg: '#E5F0FF', fg: '#0A66C2', label: 'Awaiting Confirmation' },
    confirmed: { bg: '#E7F7EC', fg: theme.color.success, label: 'Confirmed' },
    paid_online: { bg: theme.color.brandTertiary, fg: theme.color.brand, label: 'Paid Online' },
  };
  const s = map[status] || { bg: '#EEE', fg: '#333', label: status };
  return (
    <View style={{ backgroundColor: s.bg, paddingHorizontal: 12, paddingVertical: 6, borderRadius: theme.radius.pill, alignSelf: 'flex-start' }}>
      <Text style={{ color: s.fg, fontSize: 12, fontWeight: '600' }}>{s.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  c: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', padding: theme.spacing.lg, justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: theme.color.border, backgroundColor: theme.color.surfaceSecondary },
  headerTitle: { fontSize: 18, fontWeight: '700', color: theme.color.onSurface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  hero: { backgroundColor: theme.color.brand, borderRadius: theme.radius.lg, padding: theme.spacing.xl, alignItems: 'flex-start' },
  heroLabel: { fontSize: 13, color: '#C8D4C7' },
  heroAmt: { fontSize: 44, fontWeight: '700', color: theme.color.onBrandPrimary, marginVertical: 4 },
  heroPeriod: { fontSize: 13, color: '#C8D4C7' },
  statusRow: { marginTop: theme.spacing.md },
  metaCard: { backgroundColor: theme.color.surfaceSecondary, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border, padding: theme.spacing.lg, gap: theme.spacing.sm },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between' },
  metaLabel: { color: theme.color.muted, fontSize: 13 },
  metaValue: { color: theme.color.onSurface, fontSize: 14, fontWeight: '600' },
  payBtn: { flexDirection: 'row', gap: theme.spacing.md, alignItems: 'center', backgroundColor: theme.color.brand, padding: theme.spacing.lg, borderRadius: theme.radius.md, minHeight: 60 },
  payBtnTitle: { color: theme.color.onBrandPrimary, fontSize: 16, fontWeight: '700' },
  payBtnSub: { color: '#C8D4C7', fontSize: 12, marginTop: 2 },
  payBtnSecondary: { flexDirection: 'row', gap: theme.spacing.md, alignItems: 'center', backgroundColor: theme.color.brandTertiary, padding: theme.spacing.lg, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.brand, minHeight: 60 },
  payBtnTitle2: { color: theme.color.brand, fontSize: 16, fontWeight: '700' },
  payBtnSub2: { color: theme.color.brand, fontSize: 12, marginTop: 2, opacity: 0.7 },
  markPaidBtn: { paddingVertical: theme.spacing.md, alignItems: 'center', borderWidth: 1, borderColor: theme.color.border, borderRadius: theme.radius.md, backgroundColor: theme.color.surfaceSecondary },
  markPaidText: { color: theme.color.onSurface, fontWeight: '500', fontSize: 14 },
  notice: { color: theme.color.warning, backgroundColor: '#FFF4E5', padding: theme.spacing.md, borderRadius: theme.radius.md, fontSize: 13 },
  infoCard: { flexDirection: 'row', gap: theme.spacing.md, backgroundColor: '#FFF4E5', padding: theme.spacing.lg, borderRadius: theme.radius.md, alignItems: 'center' },
  infoText: { color: theme.color.onSurface, fontSize: 14, flex: 1 },
  successCard: { flexDirection: 'row', gap: theme.spacing.md, backgroundColor: '#E7F7EC', padding: theme.spacing.lg, borderRadius: theme.radius.md, alignItems: 'center' },
  successText: { color: theme.color.onSurface, fontSize: 15, fontWeight: '600' },
  shareBtn: { flexDirection: 'row', gap: theme.spacing.sm, backgroundColor: '#25D366', padding: theme.spacing.lg, borderRadius: theme.radius.md, alignItems: 'center', justifyContent: 'center' },
  shareBtnText: { color: '#FFF', fontSize: 15, fontWeight: '700' },
});
