import { useCallback, useEffect, useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ScrollView, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

export default function EditTenant() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [room, setRoom] = useState('');
  const [rent, setRent] = useState('');
  const [rate, setRate] = useState('');
  const [initialRate, setInitialRate] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api(`/tenants/${id}`);
      const t = res.tenant;
      setName(t.name);
      setPhone(t.phone);
      setRoom(t.room_number);
      setRent(String(t.monthly_rent));
      setRate(String(t.rate_per_unit));
      setInitialRate(String(t.rate_per_unit));
    } catch (e: any) { setErr(e.message); } finally { setLoading(false); }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const submit = async () => {
    setErr(null); setSaving(true);
    try {
      await api(`/tenants/${id}`, {
        method: 'PATCH',
        body: {
          name, phone, room_number: room,
          monthly_rent: parseFloat(rent),
          rate_per_unit: parseFloat(rate),
        },
      });
      router.back();
    } catch (e: any) { setErr(e.message); } finally { setSaving(false); }
  };

  const rateChanged = rate !== initialRate && initialRate !== '';

  if (loading) {
    return <SafeAreaView style={styles.c}><View style={styles.center}><ActivityIndicator color={theme.color.brand} /></View></SafeAreaView>;
  }

  return (
    <SafeAreaView style={styles.c} edges={['top', 'bottom']} testID="edit-tenant-screen">
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} testID="cancel-btn"><Ionicons name="close" size={26} color={theme.color.onSurface} /></Pressable>
        <Text style={styles.headerTitle}>Edit Tenant</Text>
        <View style={{ width: 26 }} />
      </View>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.md }} keyboardShouldPersistTaps="handled">
          <F label="Full name" testID="edit-name" value={name} onChangeText={setName} />
          <F label="Phone number" testID="edit-phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
          <F label="Room number" testID="edit-room" value={room} onChangeText={setRoom} />
          <F label="Monthly rent (₹)" testID="edit-rent" value={rent} onChangeText={setRent} keyboardType="numeric" />
          <F label="Electricity rate (₹/unit)" testID="edit-rate" value={rate} onChangeText={setRate} keyboardType="decimal-pad" />
          {rateChanged ? (
            <View style={styles.info} testID="rate-change-notice">
              <Ionicons name="information-circle-outline" size={18} color={theme.color.brand} />
              <Text style={styles.infoText}>New rate applies only to future electricity readings. Existing readings keep their original rate.</Text>
            </View>
          ) : null}
          {err ? <Text style={styles.err}>{err}</Text> : null}
          <Pressable testID="save-edit-tenant-btn" disabled={saving} onPress={submit} style={[styles.save, saving && { opacity: 0.5 }]}>
            {saving ? <ActivityIndicator color={theme.color.onBrandPrimary} /> : <Text style={styles.saveText}>Save Changes</Text>}
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function F(props: any) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{props.label}</Text>
      <TextInput {...props} placeholderTextColor={theme.color.muted} style={styles.input} />
    </View>
  );
}

const styles = StyleSheet.create({
  c: { flex: 1, backgroundColor: theme.color.surface },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', padding: theme.spacing.lg, justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: theme.color.border, backgroundColor: theme.color.surfaceSecondary },
  headerTitle: { fontSize: 18, fontWeight: '700', color: theme.color.onSurface },
  field: { backgroundColor: theme.color.surfaceSecondary, padding: theme.spacing.md, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border },
  label: { fontSize: 11, color: theme.color.muted, marginBottom: 4 },
  input: { fontSize: 16, color: theme.color.onSurface, paddingVertical: 4 },
  save: { backgroundColor: theme.color.brand, paddingVertical: 16, borderRadius: theme.radius.md, alignItems: 'center', marginTop: theme.spacing.md },
  saveText: { color: theme.color.onBrandPrimary, fontWeight: '600', fontSize: 16 },
  err: { color: theme.color.error, textAlign: 'center', marginTop: theme.spacing.md },
  info: { flexDirection: 'row', gap: theme.spacing.sm, backgroundColor: theme.color.brandTertiary, padding: theme.spacing.md, borderRadius: theme.radius.md, alignItems: 'flex-start' },
  infoText: { fontSize: 12, color: theme.color.brand, flex: 1, lineHeight: 16 },
});
