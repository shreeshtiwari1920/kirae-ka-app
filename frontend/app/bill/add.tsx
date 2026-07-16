import { useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ScrollView, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

export default function AddBill() {
  const { tenantId } = useLocalSearchParams<{ tenantId: string }>();
  const router = useRouter();
  const today = new Date();
  const first = new Date(today.getFullYear(), today.getMonth(), 1).toISOString().slice(0, 10);
  const last = new Date(today.getFullYear(), today.getMonth() + 1, 0).toISOString().slice(0, 10);

  const [from, setFrom] = useState(first);
  const [to, setTo] = useState(last);
  const [rent, setRent] = useState('');
  const [lateFee, setLateFee] = useState('0');
  const [grace, setGrace] = useState('5');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async () => {
    setSaving(true); setErr(null);
    try {
      await api(`/tenants/${tenantId}/bills`, {
        method: 'POST',
        body: {
          period_from: from,
          period_to: to,
          rent_amt: parseFloat(rent),
          late_fee: parseFloat(lateFee) || 0,
          grace_period_days: parseInt(grace) || 5,
        },
      });
      router.back();
    } catch (e: any) { setErr(e.message); } finally { setSaving(false); }
  };

  return (
    <SafeAreaView style={styles.c} edges={['top']} testID="add-bill-screen">
      <View style={styles.header}>
        <Pressable onPress={() => router.back()}><Ionicons name="close" size={26} color={theme.color.onSurface} /></Pressable>
        <Text style={styles.headerTitle}>New Bill</Text>
        <View style={{ width: 26 }} />
      </View>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.md, paddingBottom: 120 }} keyboardShouldPersistTaps="handled">
          <View style={{ flexDirection: 'row', gap: theme.spacing.md }}>
            <F label="Period from" testID="bill-from" style={{ flex: 1 }} value={from} onChangeText={setFrom} placeholder="YYYY-MM-DD" />
            <F label="Period to" testID="bill-to" style={{ flex: 1 }} value={to} onChangeText={setTo} placeholder="YYYY-MM-DD" />
          </View>
          <F label="Rent amount (₹)" testID="bill-rent" value={rent} onChangeText={setRent} placeholder="9000" keyboardType="numeric" />
          <F label="Late fee (₹)" testID="bill-late" value={lateFee} onChangeText={setLateFee} placeholder="0" keyboardType="numeric" />
          <F label="Grace period (days)" testID="bill-grace" value={grace} onChangeText={setGrace} placeholder="5" keyboardType="numeric" />
          {err ? <Text style={styles.err}>{err}</Text> : null}
        </ScrollView>
      </KeyboardAvoidingView>
      <View style={styles.footer}>
        <Pressable testID="save-bill-btn" disabled={!rent || saving} onPress={submit} style={[styles.save, (!rent || saving) && { opacity: 0.5 }]}>
          {saving ? <ActivityIndicator color={theme.color.onBrandPrimary} /> : <Text style={styles.saveText}>Create Bill</Text>}
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

function F(props: any) {
  return (
    <View style={[styles.field, props.style]}>
      <Text style={styles.label}>{props.label}</Text>
      <TextInput {...props} style={styles.input} placeholderTextColor={theme.color.muted} />
    </View>
  );
}

const styles = StyleSheet.create({
  c: { flex: 1, backgroundColor: theme.color.surface },
  header: { flexDirection: 'row', alignItems: 'center', padding: theme.spacing.lg, justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: theme.color.border, backgroundColor: theme.color.surfaceSecondary },
  headerTitle: { fontSize: 18, fontWeight: '700', color: theme.color.onSurface },
  field: { backgroundColor: theme.color.surfaceSecondary, padding: theme.spacing.md, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border },
  label: { fontSize: 11, color: theme.color.muted, marginBottom: 4 },
  input: { fontSize: 16, color: theme.color.onSurface, paddingVertical: 4 },
  footer: { padding: theme.spacing.lg, borderTopWidth: 1, borderTopColor: theme.color.border, backgroundColor: theme.color.surfaceSecondary },
  save: { backgroundColor: theme.color.brand, paddingVertical: 14, borderRadius: theme.radius.md, alignItems: 'center' },
  saveText: { color: theme.color.onBrandPrimary, fontWeight: '600', fontSize: 16 },
  err: { color: theme.color.error, textAlign: 'center', marginTop: theme.spacing.md },
});
