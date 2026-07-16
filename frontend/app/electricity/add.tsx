import { useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ScrollView, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

export default function AddElectricity() {
  const { tenantId } = useLocalSearchParams<{ tenantId: string }>();
  const router = useRouter();
  const [reading, setReading] = useState('');
  const [paid, setPaid] = useState('0');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async () => {
    setSaving(true); setErr(null);
    try {
      await api(`/tenants/${tenantId}/electricity`, {
        method: 'POST',
        body: {
          current_reading: parseFloat(reading),
          amount_paid: parseFloat(paid) || 0,
          note: note || null,
        },
      });
      router.back();
    } catch (e: any) { setErr(e.message); } finally { setSaving(false); }
  };

  return (
    <SafeAreaView style={styles.c} edges={['top']} testID="add-electricity-screen">
      <View style={styles.header}>
        <Pressable onPress={() => router.back()}><Ionicons name="close" size={26} color={theme.color.onSurface} /></Pressable>
        <Text style={styles.headerTitle}>Electricity Reading</Text>
        <View style={{ width: 26 }} />
      </View>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.md, paddingBottom: 120 }} keyboardShouldPersistTaps="handled">
          <F label="Current meter reading" testID="elec-reading" value={reading} onChangeText={setReading} placeholder="e.g. 1245" keyboardType="numeric" />
          <F label="Amount paid this cycle (₹)" testID="elec-paid" value={paid} onChangeText={setPaid} placeholder="0" keyboardType="numeric" />
          <F label="Note (optional)" testID="elec-note" value={note} onChangeText={setNote} placeholder="e.g. Meter checked on 25th" />
          {err ? <Text style={styles.err}>{err}</Text> : null}
        </ScrollView>
      </KeyboardAvoidingView>
      <View style={styles.footer}>
        <Pressable testID="save-elec-btn" disabled={!reading || saving} onPress={submit} style={[styles.save, (!reading || saving) && { opacity: 0.5 }]}>
          {saving ? <ActivityIndicator color={theme.color.onBrandPrimary} /> : <Text style={styles.saveText}>Save Reading</Text>}
        </Pressable>
      </View>
    </SafeAreaView>
  );
}
function F(props: any) {
  return (
    <View style={styles.field}>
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
  err: { color: theme.color.error, textAlign: 'center' },
});
