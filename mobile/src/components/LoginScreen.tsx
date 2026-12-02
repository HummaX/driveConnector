import React, { useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Lock, Server, User } from 'lucide-react-native';
import { UserSession } from '../types';
import { api } from '../services/api';
import { getServerUrl } from '../services/serverConfig';
import { BrandLogo } from './BrandLogo';

interface LoginScreenProps {
  serverOnline: boolean | null;
  onOpenServerSetup: () => void;
  onSuccess: (user: UserSession) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  serverOnline,
  onOpenServerSetup,
  onSuccess,
}) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const serverUrl = getServerUrl();

  const handleSubmit = async () => {
    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      setErrorMsg('Enter both your username and password.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const user = await api.login(cleanUser, password);
      onSuccess(user);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to sign in. Check credentials or server URL.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.card}>
        <View style={styles.brandCenter}>
          <View style={styles.logoWrap}>
            <BrandLogo size={30} />
          </View>
          <Text style={styles.title}>Cloud Cinema</Text>
          <Text style={styles.subtitle}>
            Sign in with your account to stream, download, and unlock the website.
          </Text>
        </View>

        <TouchableOpacity onPress={onOpenServerSetup} style={styles.serverBar}>
          <View
            style={[
              styles.dot,
              serverOnline === true ? styles.dotOk : serverOnline === false ? styles.dotErr : styles.dotIdle,
            ]}
          />
          <Server size={14} color="#a1a1aa" />
          <Text numberOfLines={1} style={styles.serverText}>
            {serverUrl}
          </Text>
          <Text style={styles.serverChange}>Change</Text>
        </TouchableOpacity>

        <View style={styles.field}>
          <Text style={styles.label}>Username</Text>
          <View style={styles.inputRow}>
            <User size={15} color="#71717a" />
            <TextInput
              value={username}
              onChangeText={setUsername}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="Enter your username"
              placeholderTextColor="#52525b"
              style={styles.input}
              returnKeyType="next"
            />
          </View>
        </View>

        <View style={styles.field}>
          <Text style={styles.label}>Password</Text>
          <View style={styles.inputRow}>
            <Lock size={15} color="#71717a" />
            <TextInput
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoCapitalize="none"
              placeholder="Enter your password"
              placeholderTextColor="#52525b"
              style={styles.input}
              returnKeyType="done"
              onSubmitEditing={handleSubmit}
            />
          </View>
        </View>

        {errorMsg ? (
          <View style={styles.errBox}>
            <Text style={styles.errText}>{errorMsg}</Text>
          </View>
        ) : null}

        <TouchableOpacity
          onPress={handleSubmit}
          disabled={submitting}
          style={[styles.submitBtn, submitting && { opacity: 0.6 }]}
        >
          {submitting ? (
            <ActivityIndicator size="small" color="#09090b" />
          ) : (
            <Text style={styles.submitText}>Sign In</Text>
          )}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#09090b',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    backgroundColor: '#111114',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    padding: 22,
    gap: 14,
  },
  brandCenter: { alignItems: 'center', gap: 6, marginBottom: 4 },
  logoWrap: {
    width: 54,
    height: 54,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  title: { color: '#fafafa', fontSize: 22, fontWeight: '800' },
  subtitle: { color: '#a1a1aa', fontSize: 12, textAlign: 'center', lineHeight: 18 },
  serverBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.05)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  dotOk: { backgroundColor: '#22c55e' },
  dotErr: { backgroundColor: '#ef4444' },
  dotIdle: { backgroundColor: '#71717a' },
  serverText: { flex: 1, color: '#e4e4e7', fontSize: 12 },
  serverChange: { color: '#fafafa', fontSize: 11, fontWeight: '700' },
  field: { gap: 6 },
  label: { color: '#d4d4d8', fontSize: 12, fontWeight: '600' },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#09090b',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 12,
    height: 44,
  },
  input: { flex: 1, color: '#fafafa', fontSize: 14 },
  errBox: {
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.4)',
    borderRadius: 12,
    padding: 10,
  },
  errText: { color: '#fca5a5', fontSize: 12 },
  submitBtn: {
    height: 46,
    borderRadius: 12,
    backgroundColor: '#fafafa',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  submitText: { color: '#09090b', fontSize: 14, fontWeight: '800' },
});
