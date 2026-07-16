import { useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ScrollView, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { api } from '@/src/api/client';
import { theme } from '@/src/theme';

export default function AddTenant() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [room, setRoom] = useState('');
  const [rent, setRent] = useState('');
  const [rate, setRate] = useState('8');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const canSave = name && email && room && rent && rate;

  const submit = async () => {
    setErr(null); setSaving(true);
    try {
      await api('/tenants', {
        method: 'POST',
        body: {
          name, email, room_number: room,
          monthly_rent: parseFloat(rent),
          rate_per_unit: parseFloat(rate),
        },
      });
      router.back();
    } catch (e: any) { setErr(e.message); } finally { setSaving(false); }
  };

  return (
    <SafeAreaView style={styles.c} edges={['top']} testID="add-tenant-screen">
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} testID="cancel-btn"><Ionicons name="close" size={26} color={theme.color.onSurface} /></Pressable>
        <Text style={styles.headerTitle}>Add Tenant</Text>
        <View style={{ width: 26 }} />
      </View>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: theme.spacing.lg, gap: theme.spacing.md, paddingBottom: 120 }} keyboardShouldPersistTaps="handled">
          <Field label="Full name" testID="tenant-name" value={name} onChangeText={setName} placeholder="Rahul Sharma" />
          <Field label="Email (used to link their account)" testID="tenant-email" value={email} onChangeText={setEmail} placeholder="tenant@gmail.com" keyboardType="email-address" autoCapitalize="none" />
          <Field label="Room number" testID="tenant-room" value={room} onChangeText={setRoom} placeholder="101" />
          <Field label="Monthly rent (₹)" testID="tenant-rent" value={rent} onChangeText={setRent} placeholder="9000" keyboardType="numeric" />
          <Field label="Electricity rate (₹/unit)" testID="tenant-rate" value={rate} onChangeText={setRate} placeholder="8" keyboardType="decimal-pad" />
          {err ? <Text style={styles.err}>{err}</Text> : null}
        </ScrollView>
      </KeyboardAvoidingView>
      <View style={styles.footer}>
        <Pressable testID="save-tenant-btn" disabled={!canSave || saving} onPress={submit} style={[styles.save, (!canSave || saving) && { opacity: 0.5 }]}>
          {saving ? <ActivityIndicator color={theme.color.onBrandPrimary} /> : <Text style={styles.saveText}>Add Tenant</Text>}
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

function Field(props: any) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{props.label}</Text>
      <TextInput
        {...props}
        placeholderTextColor={theme.color.muted}
        style={styles.input}
      />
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
