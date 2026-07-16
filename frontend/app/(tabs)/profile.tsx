import { useState, useEffect } from 'react';
import { View, Text, StyleSheet, Pressable, TextInput, ActivityIndicator, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/src/contexts/AuthContext';
import { theme } from '@/src/theme';

export default function Profile() {
  const { user, logout, updateProfile } = useAuth();
  const router = useRouter();
  const [name, setName] = useState(user?.name || '');
  const [vpa, setVpa] = useState(user?.upi_vpa || '');
  const [saving, setSaving] = useState(false);
  const [ok, setOk] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    setName(user?.name || '');
    setVpa(user?.upi_vpa || '');
  }, [user]);

  const save = async () => {
    setSaving(true); setErr(null); setOk(false);
    try {
      await updateProfile({ name, upi_vpa: vpa });
      setOk(true);
      setTimeout(() => setOk(false), 2500);
    } catch (e: any) {
      setErr(e.message);
    } finally { setSaving(false); }
  };

  const doLogout = async () => {
    await logout();
    router.replace('/login');
  };

  return (
    <SafeAreaView style={styles.c} edges={['top']} testID="profile-screen">
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={{ padding: theme.spacing.lg, paddingBottom: 140 }}>
          <View style={styles.header}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{(user?.name || 'U').charAt(0).toUpperCase()}</Text>
            </View>
            <Text style={styles.name}>{user?.name}</Text>
            <Text style={styles.email}>{user?.phone}</Text>
            <View style={styles.roleBadge}>
              <Text style={styles.roleText}>{user?.role === 'owner' ? 'Owner' : 'Tenant'}</Text>
            </View>
          </View>

          <Text style={styles.sectionTitle}>Profile</Text>
          <View style={styles.card}>
            <Text style={styles.label}>Name</Text>
            <TextInput
              testID="profile-name-input"
              value={name}
              onChangeText={setName}
              style={styles.input}
              placeholder="Your name"
              placeholderTextColor={theme.color.muted}
            />
          </View>

          {user?.role === 'owner' ? (
            <>
              <Text style={styles.sectionTitle}>Payment Setup</Text>
              <View style={styles.card}>
                <Text style={styles.label}>Your UPI ID (VPA)</Text>
                <TextInput
                  testID="profile-vpa-input"
                  value={vpa}
                  onChangeText={setVpa}
                  autoCapitalize="none"
                  keyboardType="email-address"
                  style={styles.input}
                  placeholder="e.g. yourname@okhdfc"
                  placeholderTextColor={theme.color.muted}
                />
                <Text style={styles.hint}>Tenants will use this to pay you via UPI apps.</Text>
              </View>
            </>
          ) : null}

          {err ? <Text style={styles.err} testID="profile-error">{err}</Text> : null}
          {ok ? <Text style={styles.okMsg} testID="profile-saved">Saved.</Text> : null}
          <Pressable testID="save-profile-btn" onPress={save} disabled={saving} style={({ pressed }) => [styles.saveBtn, pressed && { opacity: 0.9 }]}>
            {saving ? <ActivityIndicator color={theme.color.onBrandPrimary} /> : <Text style={styles.saveText}>Save</Text>}
          </Pressable>

          <Pressable testID="logout-btn" onPress={doLogout} style={({ pressed }) => [styles.logoutBtn, pressed && { opacity: 0.9 }]}>
            <Ionicons name="log-out-outline" size={18} color={theme.color.error} />
            <Text style={styles.logoutText}>Sign out</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  c: { flex: 1, backgroundColor: theme.color.surface },
  header: { alignItems: 'center', paddingVertical: theme.spacing.xl, gap: 4 },
  avatar: { width: 80, height: 80, borderRadius: 40, backgroundColor: theme.color.brand, alignItems: 'center', justifyContent: 'center', marginBottom: theme.spacing.md },
  avatarText: { fontSize: 32, fontWeight: '700', color: theme.color.onBrandPrimary },
  name: { fontSize: 20, fontWeight: '700', color: theme.color.onSurface },
  email: { fontSize: 13, color: theme.color.muted },
  roleBadge: { backgroundColor: theme.color.brandTertiary, paddingHorizontal: 12, paddingVertical: 4, borderRadius: theme.radius.pill, marginTop: theme.spacing.sm },
  roleText: { color: theme.color.brand, fontWeight: '600', fontSize: 12 },
  sectionTitle: { fontSize: 12, fontWeight: '600', color: theme.color.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginTop: theme.spacing.lg, marginBottom: theme.spacing.sm },
  card: { backgroundColor: theme.color.surfaceSecondary, padding: theme.spacing.lg, borderRadius: theme.radius.md, borderWidth: 1, borderColor: theme.color.border, gap: theme.spacing.sm },
  label: { fontSize: 12, color: theme.color.muted },
  input: { fontSize: 16, color: theme.color.onSurface, borderBottomWidth: 1, borderBottomColor: theme.color.border, paddingVertical: 8 },
  hint: { fontSize: 11, color: theme.color.muted, marginTop: 4 },
  saveBtn: { backgroundColor: theme.color.brand, paddingVertical: 14, borderRadius: theme.radius.md, alignItems: 'center', marginTop: theme.spacing.lg },
  saveText: { color: theme.color.onBrandPrimary, fontWeight: '600', fontSize: 16 },
  logoutBtn: { flexDirection: 'row', gap: 8, backgroundColor: 'transparent', paddingVertical: 14, borderRadius: theme.radius.md, alignItems: 'center', justifyContent: 'center', marginTop: theme.spacing.lg, borderWidth: 1, borderColor: theme.color.error },
  logoutText: { color: theme.color.error, fontWeight: '600' },
  err: { color: theme.color.error, textAlign: 'center', marginTop: theme.spacing.md },
  okMsg: { color: theme.color.success, textAlign: 'center', marginTop: theme.spacing.md },
});
